import { CityGrid, GRID_SIZE, coordToKey } from '../simulation/core';

export const TRAFFIC_POOL_SIZE = 150;
export const THAI_LANE_OFFSET = 0.16;

export interface TrafficCarSlot {
  active: boolean;
  cellX: number;
  cellY: number;
  dirX: number; // -1, 0, 1
  dirZ: number; // -1, 0, 1
  nextCellX: number;
  nextCellY: number;
  nextDirX: number;
  nextDirZ: number;
  t: number; // 0..1 along current Bezier segment
  speed: number;
  p0x: number;
  p0z: number;
  p1x: number;
  p1z: number;
  p2x: number;
  p2z: number;
  worldX: number;
  worldZ: number;
  yaw: number;
  tintHex: number;
}

const CAR_TINTS = [0xe2e8f0, 0xf59e0b, 0xef4444, 0x38bdf8, 0x94a3b8, 0x10b981];
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], // North (-Z)
  [1, 0],  // East (+X)
  [0, 1],  // South (+Z)
  [-1, 0], // West (-X)
];

/**
 * Computes Thai left-hand drive lateral offset vector (dz, -dx) for travel direction (dx, dz).
 */
export function getThaiLeftLaneOffset(dx: number, dz: number, offset = THAI_LANE_OFFSET): { ox: number; oz: number } {
  return {
    ox: dz * offset || 0,
    oz: -dx * offset || 0,
  };
}

export class VisualTrafficPool {
  readonly slots: TrafficCarSlot[];
  private readonly spawnKeys = new Int32Array(2048);
  private readonly spawnCumWeights = new Float32Array(2048);
  private spawnCandidateCount = 0;
  private rngState = 0x9e3779b9;
  private spawnCooldown = 0;

  constructor(poolSize = TRAFFIC_POOL_SIZE) {
    this.slots = Array.from({ length: poolSize }, (_, i) => ({
      active: false,
      cellX: 0,
      cellY: 0,
      dirX: 1,
      dirZ: 0,
      nextCellX: 0,
      nextCellY: 0,
      nextDirX: 1,
      nextDirZ: 0,
      t: 0,
      speed: 3.4,
      p0x: 0,
      p0z: 0,
      p1x: 0,
      p1z: 0,
      p2x: 0,
      p2z: 0,
      worldX: 0,
      worldZ: 0,
      yaw: 0,
      tintHex: CAR_TINTS[i % CAR_TINTS.length],
    }));
  }

  private nextRand(): number {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) % 100000) / 100000;
  }

  /**
   * Collects road cells inside viewport bounds, preferring a subtle outer rim so cars
   * enter cleanly just off-screen, weighted by statistical road traffic load.
   */
  private refreshSpawnCandidates(
    grid: CityGrid,
    centerX: number,
    centerZ: number,
    viewHalfSpan: number,
  ): void {
    const outerHalf = viewHalfSpan + 5;
    const innerHalf = Math.max(4, viewHalfSpan - 4);
    const minX = Math.max(1, Math.floor(centerX - outerHalf));
    const maxX = Math.min(GRID_SIZE - 2, Math.ceil(centerX + outerHalf));
    const minY = Math.max(1, Math.floor(centerZ - outerHalf));
    const maxY = Math.min(GRID_SIZE - 2, Math.ceil(centerZ + outerHalf));

    let count = 0;
    let totalW = 0;

    // First pass: prefer viewport rim roads
    for (let y = minY; y <= maxY && count < 2048; y++) {
      for (let x = minX; x <= maxX && count < 2048; x++) {
        if (!grid.isRoad(x, y)) continue;
        const onRim =
          Math.abs(x + 0.5 - centerX) >= innerHalf ||
          Math.abs(y + 0.5 - centerZ) >= innerHalf;
        const load = grid.traffic[coordToKey(x, y)];
        const weight = (1 + load * 0.28) * (onRim ? 2.4 : 0.65);
        totalW += weight;
        this.spawnKeys[count] = coordToKey(x, y);
        this.spawnCumWeights[count] = totalW;
        count++;
      }
    }
    this.spawnCandidateCount = count;
  }

  private pickWeightedRoadCell(): { x: number; y: number } | null {
    if (this.spawnCandidateCount === 0) return null;
    const total = this.spawnCumWeights[this.spawnCandidateCount - 1];
    if (total <= 0) return null;
    const r = this.nextRand() * total;
    let lo = 0;
    let hi = this.spawnCandidateCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.spawnCumWeights[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const key = this.spawnKeys[lo];
    return { x: key % GRID_SIZE, y: Math.floor(key / GRID_SIZE) };
  }

  private setupNextSegment(
    grid: CityGrid,
    slot: TrafficCarSlot,
    fromCellX: number,
    fromCellY: number,
    inDirX: number,
    inDirZ: number,
  ): boolean {
    const validDirs: Array<readonly [number, number]> = [];
    for (let i = 0; i < 4; i++) {
      const [dx, dz] = DIRS[i];
      if (dx === -inDirX && dz === -inDirZ) continue; // avoid immediate U-turn unless dead end
      if (grid.isRoad(fromCellX + dx, fromCellY + dz)) {
        validDirs.push(DIRS[i]);
      }
    }

    let outDirX = inDirX;
    let outDirZ = inDirZ;
    if (validDirs.length > 0) {
      // Prefer continuing straight (60%) when available, otherwise pick a turn
      const hasStraight = validDirs.some(([dx, dz]) => dx === inDirX && dz === inDirZ);
      if (hasStraight && (validDirs.length === 1 || this.nextRand() < 0.62)) {
        outDirX = inDirX;
        outDirZ = inDirZ;
      } else {
        const pick = validDirs[Math.floor(this.nextRand() * validDirs.length)];
        outDirX = pick[0];
        outDirZ = pick[1];
      }
    } else if (grid.isRoad(fromCellX - inDirX, fromCellY - inDirZ)) {
      // Dead end: turn around smoothly
      outDirX = -inDirX;
      outDirZ = -inDirZ;
    } else {
      return false;
    }

    const leftIn = getThaiLeftLaneOffset(inDirX, inDirZ);
    const leftOut = getThaiLeftLaneOffset(outDirX, outDirZ);
    const cx = fromCellX + 0.5;
    const cz = fromCellY + 0.5;

    // Quadratic Bezier across the cell from incoming edge to outgoing edge
    slot.cellX = fromCellX;
    slot.cellY = fromCellY;
    slot.dirX = inDirX;
    slot.dirZ = inDirZ;
    slot.nextDirX = outDirX;
    slot.nextDirZ = outDirZ;
    slot.nextCellX = fromCellX + outDirX;
    slot.nextCellY = fromCellY + outDirZ;

    slot.p0x = cx - inDirX * 0.5 + leftIn.ox;
    slot.p0z = cz - inDirZ * 0.5 + leftIn.oz;
    slot.p2x = cx + outDirX * 0.5 + leftOut.ox;
    slot.p2z = cz + outDirZ * 0.5 + leftOut.oz;

    if (inDirX === outDirX && inDirZ === outDirZ) {
      slot.p1x = (slot.p0x + slot.p2x) * 0.5;
      slot.p1z = (slot.p0z + slot.p2z) * 0.5;
    } else {
      slot.p1x = cx + (leftIn.ox + leftOut.ox) * 0.65;
      slot.p1z = cz + (leftIn.oz + leftOut.oz) * 0.65;
    }

    slot.t = 0;
    return true;
  }

  private trySpawnCar(grid: CityGrid): boolean {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.active) continue;

      const cell = this.pickWeightedRoadCell();
      if (!cell) return false;

      // Pick an initial connected road direction
      const dirs: Array<readonly [number, number]> = [];
      for (let d = 0; d < 4; d++) {
        const [dx, dz] = DIRS[d];
        if (grid.isRoad(cell.x + dx, cell.y + dz)) {
          dirs.push(DIRS[d]);
        }
      }
      if (dirs.length === 0) return false;
      const pick = dirs[Math.floor(this.nextRand() * dirs.length)];
      if (!this.setupNextSegment(grid, slot, cell.x, cell.y, pick[0], pick[1])) {
        return false;
      }

      slot.active = true;
      slot.t = this.nextRand() * 0.4;
      slot.speed = 2.8 + this.nextRand() * 2.2;
      this.evaluateSlotTransform(slot);
      return true;
    }
    return false;
  }

  private evaluateSlotTransform(slot: TrafficCarSlot): void {
    const t = slot.t;
    const omt = 1 - t;
    slot.worldX = omt * omt * slot.p0x + 2 * omt * t * slot.p1x + t * t * slot.p2x;
    slot.worldZ = omt * omt * slot.p0z + 2 * omt * t * slot.p1z + t * t * slot.p2z;

    const tx = 2 * omt * (slot.p1x - slot.p0x) + 2 * t * (slot.p2x - slot.p1x);
    const tz = 2 * omt * (slot.p1z - slot.p0z) + 2 * t * (slot.p2z - slot.p1z);
    if (tx * tx + tz * tz > 1e-6) {
      // Vehicle mesh faces +Z natively; atan2(tx, tz) aligns +Z nose with travel tangent
      slot.yaw = Math.atan2(tx, tz);
    }
  }

  step(
    grid: CityGrid,
    dt: number,
    centerX: number,
    centerZ: number,
    viewHalfSpan: number,
  ): number {
    const despawnHalf = viewHalfSpan + 9;
    let activeCount = 0;

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active) continue;

      slot.t += slot.speed * dt;
      while (slot.t >= 1) {
        slot.t -= 1;
        const nx = slot.nextCellX;
        const ny = slot.nextCellY;
        if (
          Math.abs(nx + 0.5 - centerX) > despawnHalf ||
          Math.abs(ny + 0.5 - centerZ) > despawnHalf ||
          !grid.isRoad(nx, ny)
        ) {
          slot.active = false;
          break;
        }
        const ok = this.setupNextSegment(grid, slot, nx, ny, slot.nextDirX, slot.nextDirZ);
        if (!ok) {
          slot.active = false;
          break;
        }
      }

      if (slot.active) {
        this.evaluateSlotTransform(slot);
        activeCount++;
      }
    }

    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0 || activeCount < 40) {
      this.spawnCooldown = 0.2;
      this.refreshSpawnCandidates(grid, centerX, centerZ, viewHalfSpan);
      const targetActive = Math.min(this.slots.length, Math.max(45, Math.round(viewHalfSpan * 3.8)));
      for (let attempts = 0; attempts < 14 && activeCount < targetActive; attempts++) {
        if (this.trySpawnCar(grid)) activeCount++;
        else break;
      }
    }

    return activeCount;
  }
}
