import type { BuildingRecord, CityGrid, GridCoord } from './core';
import { BuildingState, CellFlags, GRID_SIZE, Terrain, coordToKey } from './core';

export type FacilityType =
  | 'coalPlant'
  | 'windTurbine'
  | 'waterPump'
  | 'sewagePlant'
  | 'fireStation'
  | 'policeStation'
  | 'hospital'
  | 'school';

export type ServiceLayerKind = 'fire' | 'police' | 'health' | 'education';

export interface FacilitySpec {
  type: FacilityType;
  label: string;
  shortLabel: string;
  cost: number;
  width: number;
  depth: number;
  height: number;
  tintHex: number;
  powerMW: number;
  waterCapacity: number;
  sewageCapacity: number;
  requiresRoad: boolean;
  serviceLayer?: ServiceLayerKind;
  serviceRadius?: number;
  serviceStrength?: number;
  pollutionRadius?: number;
  pollutionAmount?: number;
}

export const FACILITY_CATALOG: Record<FacilityType, FacilitySpec> = {
  coalPlant: {
    type: 'coalPlant',
    label: 'โรงไฟฟ้าถ่านหิน',
    shortLabel: 'ถ่านหิน 200MW',
    cost: 600,
    width: 2,
    depth: 2,
    height: 2.6,
    tintHex: 0x475569,
    powerMW: 200,
    waterCapacity: 0,
    sewageCapacity: 0,
    requiresRoad: false,
    pollutionRadius: 10,
    pollutionAmount: 140,
  },
  windTurbine: {
    type: 'windTurbine',
    label: 'กังหันลม',
    shortLabel: 'ลม 20MW',
    cost: 250,
    width: 1,
    depth: 1,
    height: 3.1,
    tintHex: 0xf8fafc,
    powerMW: 20,
    waterCapacity: 0,
    sewageCapacity: 0,
    requiresRoad: false,
    pollutionRadius: 0,
    pollutionAmount: 0,
  },
  waterPump: {
    type: 'waterPump',
    label: 'สถานีสูบน้ำ',
    shortLabel: 'ปั๊มน้ำ',
    cost: 350,
    width: 1,
    depth: 1,
    height: 1.4,
    tintHex: 0x0284c7,
    powerMW: 0,
    waterCapacity: 140,
    sewageCapacity: 0,
    requiresRoad: true,
  },
  sewagePlant: {
    type: 'sewagePlant',
    label: 'โรงบำบัดน้ำเสีย',
    shortLabel: 'บำบัดน้ำ',
    cost: 400,
    width: 2,
    depth: 2,
    height: 1.2,
    tintHex: 0x0d9488,
    powerMW: 0,
    waterCapacity: 0,
    sewageCapacity: 120,
    requiresRoad: true,
    pollutionRadius: 5,
    pollutionAmount: 20,
  },
  fireStation: {
    type: 'fireStation',
    label: 'สถานีดับเพลิง',
    shortLabel: 'ดับเพลิง',
    cost: 450,
    width: 2,
    depth: 2,
    height: 1.5,
    tintHex: 0xdc2626,
    powerMW: 0,
    waterCapacity: 0,
    sewageCapacity: 0,
    requiresRoad: true,
    serviceLayer: 'fire',
    serviceRadius: 15,
    serviceStrength: 220,
  },
  policeStation: {
    type: 'policeStation',
    label: 'สถานีตำรวจ',
    shortLabel: 'ตำรวจ',
    cost: 400,
    width: 1,
    depth: 1,
    height: 1.6,
    tintHex: 0x2563eb,
    powerMW: 0,
    waterCapacity: 0,
    sewageCapacity: 0,
    requiresRoad: true,
    serviceLayer: 'police',
    serviceRadius: 15,
    serviceStrength: 220,
  },
  hospital: {
    type: 'hospital',
    label: 'โรงพยาบาล',
    shortLabel: 'โรงพยาบาล',
    cost: 700,
    width: 2,
    depth: 2,
    height: 2.3,
    tintHex: 0xe2e8f0,
    powerMW: 0,
    waterCapacity: 0,
    sewageCapacity: 0,
    requiresRoad: true,
    serviceLayer: 'health',
    serviceRadius: 20,
    serviceStrength: 230,
  },
  school: {
    type: 'school',
    label: 'โรงเรียน',
    shortLabel: 'โรงเรียน',
    cost: 350,
    width: 1,
    depth: 1,
    height: 1.4,
    tintHex: 0xd97706,
    powerMW: 0,
    waterCapacity: 0,
    sewageCapacity: 0,
    requiresRoad: true,
    serviceLayer: 'education',
    serviceRadius: 12,
    serviceStrength: 210,
  },
};

export const WATER_MAX_ROAD_DISTANCE = 40;

export interface PowerNetworkSummary {
  totalSupplyMW: number;
  totalDemandMW: number;
  poweredCount: number;
  blackoutCount: number;
  networkCount: number;
}

export interface WaterSewageSummary {
  waterSupply: number;
  waterUsed: number;
  wateredCount: number;
  unwateredCount: number;
  sewageProduced: number;
  treatmentCapacity: number;
  sewageOverflow: number;
}

/**
 * Reusable pre-allocated BFS buffers (zero GC allocation during recalculations).
 * Spec 03 §2: Queue and visited allocated once and reused.
 */
export class UtilityScratchBuffers {
  readonly cellCount = GRID_SIZE * GRID_SIZE;
  readonly queue = new Int32Array(this.cellCount);
  readonly visited = new Uint8Array(this.cellCount);
  readonly dist = new Int16Array(this.cellCount);
  readonly parentRoad = new Int32Array(this.cellCount);
  readonly trafficLoadAccum = new Float32Array(this.cellCount);
  /** Building stamp array indexed by buildingId up to 65535 */
  readonly buildingStamp = new Uint32Array(65536);
  currentStamp = 1;

  nextStamp(): number {
    this.currentStamp++;
    if (this.currentStamp >= 0xffffffff) {
      this.buildingStamp.fill(0);
      this.currentStamp = 1;
    }
    return this.currentStamp;
  }
}

export function isPowerPlantBuilding(b: BuildingRecord): boolean {
  return b.facilityType === 'coalPlant' || b.facilityType === 'windTurbine';
}

export function getBuildingPowerDemandMW(b: BuildingRecord): number {
  if (b.state === BuildingState.Abandoned || b.state === BuildingState.Ruined) return 0;
  if (isPowerPlantBuilding(b)) return 0;
  if (b.facilityType) return 2;
  const area = b.width * b.depth;
  return Math.max(1, area * b.level);
}

export function getBuildingWaterDemand(b: BuildingRecord): number {
  if (b.state === BuildingState.Abandoned || b.state === BuildingState.Ruined) return 0;
  if (b.facilityType === 'waterPump' || b.facilityType === 'sewagePlant' || b.facilityType === 'windTurbine') {
    return 0;
  }
  if (b.facilityType) return 1;
  const area = b.width * b.depth;
  return Math.max(1, Math.ceil(area * b.level * 0.5));
}

function cellConductsPower(grid: CityGrid, idx: number): boolean {
  return (grid.flags[idx] & (CellFlags.Road | CellFlags.PowerLine)) !== 0 || grid.buildingIds[idx] !== 0;
}

/**
 * Spec 03 §2: Event-driven Power Grid BFS.
 * Evaluates each connected component separately:
 * - Conductors = Road, PowerLine, PowerPlant, or any Building (adjacent buildings conduct).
 * - Plants inside the same connected component sum supply once each.
 * - Consumers are served in BFS nearest-first order until MW supply runs out; remainder blackout.
 */
export function recalculatePowerGrid(
  grid: CityGrid,
  scratch: UtilityScratchBuffers,
): PowerNetworkSummary {
  const size = grid.size;
  const count = grid.cellCount;

  // 1. Clear Power flag on all cells & reset visited
  for (let i = 0; i < count; i++) {
    grid.flags[i] &= ~CellFlags.Power;
  }
  scratch.visited.fill(0);

  let totalSupplyMW = 0;
  let totalDemandMW = 0;
  let poweredCount = 0;
  let blackoutCount = 0;
  let networkCount = 0;

  const plants: BuildingRecord[] = [];
  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined) {
      b.hasPower = false;
      continue;
    }
    if (isPowerPlantBuilding(b)) {
      plants.push(b);
      b.hasPower = true;
    } else {
      b.hasPower = false;
      totalDemandMW += getBuildingPowerDemandMW(b);
    }
  }

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];
  const networkCells: number[] = [];
  const networkConsumers: BuildingRecord[] = [];

  for (let pIdx = 0; pIdx < plants.length; pIdx++) {
    const startPlant = plants[pIdx];
    const startKey = coordToKey(startPlant.x, startPlant.y);
    if (scratch.visited[startKey]) continue;

    networkCount++;
    networkCells.length = 0;
    networkConsumers.length = 0;
    let networkSupply = 0;

    const supplyStamp = scratch.nextStamp();
    const consumerStamp = scratch.nextStamp();

    let head = 0;
    let tail = 0;
    scratch.visited[startKey] = 1;
    scratch.queue[tail++] = startKey;

    while (head < tail) {
      const i = scratch.queue[head++];
      networkCells.push(i);

      const bId = grid.buildingIds[i];
      if (bId !== 0) {
        const b = grid.buildingsById.get(bId);
        if (b && b.state !== BuildingState.Ruined) {
          if (isPowerPlantBuilding(b)) {
            if (scratch.buildingStamp[bId] !== supplyStamp) {
              scratch.buildingStamp[bId] = supplyStamp;
              const spec = b.facilityType ? FACILITY_CATALOG[b.facilityType] : null;
              networkSupply += spec ? spec.powerMW : 20;
            }
          } else {
            if (scratch.buildingStamp[bId] !== consumerStamp) {
              scratch.buildingStamp[bId] = consumerStamp;
              networkConsumers.push(b);
            }
          }
        }
      }

      const cx = i % size;
      const cy = (i - cx) / size;
      for (let dir = 0; dir < 4; dir++) {
        const nx = cx + dx4[dir];
        const ny = cy + dy4[dir];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;
        if (!scratch.visited[nIdx] && cellConductsPower(grid, nIdx)) {
          scratch.visited[nIdx] = 1;
          scratch.queue[tail++] = nIdx;
        }
      }
    }

    totalSupplyMW += networkSupply;

    if (networkSupply > 0) {
      for (let k = 0; k < networkCells.length; k++) {
        const cellIdx = networkCells[k];
        if ((grid.flags[cellIdx] & (CellFlags.Road | CellFlags.PowerLine)) !== 0) {
          grid.flags[cellIdx] |= CellFlags.Power;
        }
      }
    }

    let remainingMW = networkSupply;
    for (let k = 0; k < networkConsumers.length; k++) {
      const b = networkConsumers[k];
      const demand = getBuildingPowerDemandMW(b);
      if (remainingMW >= demand) {
        remainingMW -= demand;
        b.hasPower = true;
        for (let dy = 0; dy < b.depth; dy++) {
          for (let dx = 0; dx < b.width; dx++) {
            grid.flags[coordToKey(b.x + dx, b.y + dy)] |= CellFlags.Power;
          }
        }
      } else {
        b.hasPower = false;
      }
    }
  }

  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined || isPowerPlantBuilding(b)) continue;
    if (b.hasPower) poweredCount++;
    else blackoutCount++;
  }

  return {
    totalSupplyMW,
    totalDemandMW,
    poweredCount,
    blackoutCount,
    networkCount,
  };
}

/**
 * Collects unique road tile indices adjacent to a building footprint.
 */
export function getAdjacentRoadKeys(grid: CityGrid, b: BuildingRecord): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const tryPush = (x: number, y: number) => {
    if (!grid.isRoad(x, y)) return;
    const key = coordToKey(x, y);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  };
  for (let dx = 0; dx < b.width; dx++) {
    tryPush(b.x + dx, b.y - 1);
    tryPush(b.x + dx, b.y + b.depth);
  }
  for (let dy = 0; dy < b.depth; dy++) {
    tryPush(b.x - 1, b.y + dy);
    tryPush(b.x + b.width, b.y + dy);
  }
  return out;
}

/**
 * Spec 03 §3: Water Supply (road-network BFS <= 40 road tiles) & Sewage Overflow.
 */
export function recalculateWaterAndSewage(
  grid: CityGrid,
  scratch: UtilityScratchBuffers,
): WaterSewageSummary {
  const size = grid.size;
  const count = grid.cellCount;

  for (let i = 0; i < count; i++) {
    grid.flags[i] &= ~CellFlags.Water;
  }
  scratch.visited.fill(0);
  scratch.dist.fill(-1);

  const pumps: BuildingRecord[] = [];
  const sewagePlants: BuildingRecord[] = [];
  let totalTreatmentCapacity = 0;

  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined) {
      b.hasWater = false;
      continue;
    }
    if (b.facilityType === 'waterPump') {
      pumps.push(b);
      b.hasWater = true;
    } else if (b.facilityType === 'sewagePlant') {
      sewagePlants.push(b);
      totalTreatmentCapacity += FACILITY_CATALOG.sewagePlant.sewageCapacity;
      b.hasWater = true;
    } else {
      b.hasWater = false;
    }
  }

  let totalWaterSupply = 0;
  let totalWaterUsed = 0;

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];

  // Map road cell -> adjacent buildings (built cleanly without changing existing grid)
  const componentStamp = scratch.nextStamp();
  const consumerStamp = scratch.nextStamp();

  // Multi-pump BFS per connected road component so pumps on same road network pool quota cleanly
  for (let pIdx = 0; pIdx < pumps.length; pIdx++) {
    const rootPump = pumps[pIdx];
    const rootRoads = getAdjacentRoadKeys(grid, rootPump);
    if (rootRoads.length === 0) {
      rootPump.hasWater = false;
      continue;
    }
    if (scratch.buildingStamp[rootPump.id] === componentStamp) continue;

    // Step A: Find all road-connected pumps in this road network component
    let head = 0;
    let tail = 0;
    for (const rk of rootRoads) {
      if (!scratch.visited[rk]) {
        scratch.visited[rk] = 1;
        scratch.queue[tail++] = rk;
      }
    }

    const networkPumps: BuildingRecord[] = [rootPump];
    scratch.buildingStamp[rootPump.id] = componentStamp;
    const compRoads: number[] = [];

    while (head < tail) {
      const roadIdx = scratch.queue[head++];
      compRoads.push(roadIdx);
      const rx = roadIdx % size;
      const ry = (roadIdx - rx) / size;

      for (let dir = 0; dir < 4; dir++) {
        const nx = rx + dx4[dir];
        const ny = ry + dy4[dir];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;
        const adjId = grid.buildingIds[nIdx];
        if (adjId !== 0 && scratch.buildingStamp[adjId] !== componentStamp) {
          const adjB = grid.buildingsById.get(adjId);
          if (adjB && adjB.facilityType === 'waterPump' && adjB.state !== BuildingState.Ruined) {
            scratch.buildingStamp[adjId] = componentStamp;
            networkPumps.push(adjB);
          }
        }
        if ((grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
          scratch.visited[nIdx] = 1;
          scratch.queue[tail++] = nIdx;
        }
      }
    }

    // Reset visited ONLY for compRoads so Step B runs exact multi-source distance <= 40
    for (let k = 0; k < compRoads.length; k++) {
      scratch.visited[compRoads[k]] = 0;
    }

    let compSupply = 0;
    head = 0;
    tail = 0;
    for (const np of networkPumps) {
      compSupply += FACILITY_CATALOG.waterPump.waterCapacity;
      const adj = getAdjacentRoadKeys(grid, np);
      for (const rk of adj) {
        if (!scratch.visited[rk]) {
          scratch.visited[rk] = 1;
          scratch.dist[rk] = 0;
          scratch.queue[tail++] = rk;
        }
      }
    }

    totalWaterSupply += compSupply;
    let remainingQuota = compSupply;
    const orderedConsumers: BuildingRecord[] = [];

    while (head < tail) {
      const roadIdx = scratch.queue[head++];
      const d = scratch.dist[roadIdx];
      if (d > WATER_MAX_ROAD_DISTANCE) continue;

      grid.flags[roadIdx] |= CellFlags.Water;

      const rx = roadIdx % size;
      const ry = (roadIdx - rx) / size;
      for (let dir = 0; dir < 4; dir++) {
        const nx = rx + dx4[dir];
        const ny = ry + dy4[dir];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;

        const bId = grid.buildingIds[nIdx];
        if (bId !== 0 && scratch.buildingStamp[bId] !== consumerStamp) {
          const b = grid.buildingsById.get(bId);
          if (b && b.state !== BuildingState.Ruined && b.facilityType !== 'waterPump' && b.facilityType !== 'sewagePlant') {
            scratch.buildingStamp[bId] = consumerStamp;
            orderedConsumers.push(b);
          }
        }

        if (d < WATER_MAX_ROAD_DISTANCE && (grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
          scratch.visited[nIdx] = 1;
          scratch.dist[nIdx] = d + 1;
          scratch.queue[tail++] = nIdx;
        }
      }
    }

    for (let k = 0; k < orderedConsumers.length; k++) {
      const b = orderedConsumers[k];
      const demand = getBuildingWaterDemand(b);
      if (remainingQuota >= demand) {
        remainingQuota -= demand;
        totalWaterUsed += demand;
        b.hasWater = true;
        for (let dy = 0; dy < b.depth; dy++) {
          for (let dx = 0; dx < b.width; dx++) {
            grid.flags[coordToKey(b.x + dx, b.y + dy)] |= CellFlags.Water;
          }
        }
      } else {
        b.hasWater = false;
      }
    }
  }

  let wateredCount = 0;
  let unwateredCount = 0;
  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined || getBuildingWaterDemand(b) === 0) continue;
    if (b.hasWater) wateredCount++;
    else unwateredCount++;
  }

  // Sewage ~80% of water used
  const sewageProduced = Math.round(totalWaterUsed * 0.8);
  const sewageOverflow = Math.max(0, sewageProduced - totalTreatmentCapacity);

  // Add proportional pollution around sewage discharge points (or waterfront) if overflowing
  if (sewageOverflow > 0) {
    const dischargePoints: GridCoord[] =
      sewagePlants.length > 0
        ? sewagePlants.map((sp) => ({ x: sp.x, y: sp.y }))
        : [{ x: 64, y: 88 }];
    const perSourceOverflow = sewageOverflow / dischargePoints.length;
    const radius = Math.min(14, 4 + Math.ceil(perSourceOverflow / 15));
    const maxBoost = Math.min(180, Math.round(perSourceOverflow * 2.5));

    for (const pt of dischargePoints) {
      const r2 = radius * radius;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 > r2) continue;
          const nx = pt.x + dx;
          const ny = pt.y + dy;
          if (!grid.inBounds(nx, ny)) continue;
          const k = 1 - Math.sqrt(d2) / (radius + 1);
          const idx = coordToKey(nx, ny);
          grid.pollution[idx] = Math.min(255, grid.pollution[idx] + Math.round(maxBoost * k));
        }
      }
    }
  }

  return {
    waterSupply: totalWaterSupply,
    waterUsed: totalWaterUsed,
    wateredCount,
    unwateredCount,
    sewageProduced,
    treatmentCapacity: totalTreatmentCapacity,
    sewageOverflow,
  };
}

/**
 * Spec 03 §4: Radius-based public service layers + pollution/crime/landValue refresh.
 * Formula: k = 1 - sqrt(d2) / (r + 1); coverage[i] = min(255, coverage[i] + strength * k).
 */
export function recalculateServicesAndEnvironment(
  grid: CityGrid,
  serviceBudgetPct: number,
): void {
  const budgetScale = Math.max(0.25, Math.min(1.5, serviceBudgetPct / 100));

  grid.fireCoverage.fill(0);
  grid.policeCoverage.fill(0);
  grid.healthCoverage.fill(0);
  grid.educationCoverage.fill(0);

  // Reset pollution to baseline before applying current polluters (Industrial, CoalPlant)
  grid.pollution.fill(0);

  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined) continue;
    const cx = Math.floor(b.x + b.width * 0.5);
    const cy = Math.floor(b.y + b.depth * 0.5);

    if (b.facilityType) {
      const spec = FACILITY_CATALOG[b.facilityType];
      if (spec.serviceLayer && spec.serviceRadius && spec.serviceStrength) {
        const layer =
          spec.serviceLayer === 'fire'
            ? grid.fireCoverage
            : spec.serviceLayer === 'police'
              ? grid.policeCoverage
              : spec.serviceLayer === 'health'
                ? grid.healthCoverage
                : grid.educationCoverage;
        applyRadialLayer(layer, cx, cy, spec.serviceRadius, spec.serviceStrength * budgetScale);
      }
      if (spec.pollutionRadius && spec.pollutionAmount) {
        applyPollutionLayer(grid.pollution, cx, cy, spec.pollutionRadius, spec.pollutionAmount);
      }
    } else if (b.zone === 'I') {
      applyPollutionLayer(grid.pollution, cx, cy, 6, 28 * b.level);
    }
  }

  // Precompute park proximity bonus & waterfront proximity bonus (lightweight O(parks + grid))
  const parkBonusArr = new Uint8Array(grid.cellCount);
  for (const parkKey of grid.parks) {
    const px = parkKey % GRID_SIZE;
    const py = (parkKey - px) / GRID_SIZE;
    const pr = 4;
    for (let dy = -pr; dy <= pr; dy++) {
      for (let dx = -pr; dx <= pr; dx++) {
        const nx = px + dx;
        const ny = py + dy;
        if (nx < 0 || ny < 0 || nx >= GRID_SIZE || ny >= GRID_SIZE) continue;
        const d = Math.hypot(dx, dy);
        if (d <= pr) {
          const idx = coordToKey(nx, ny);
          const boost = Math.round(28 * (1 - d / pr));
          if (boost > parkBonusArr[idx]) parkBonusArr[idx] = boost;
        }
      }
    }
  }

  // Recompute baseline crime & landValue modulated by services, parks, water & pollution
  // Spec 04 §7: landValue = 40 + park + school + hospital + nearWater - pollution*0.5 - crime*0.3
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const idx = coordToKey(x, y);
      const baseCrime = grid.terrains[idx] === Terrain.Grass ? 38 : 0;
      const policeDrop = Math.round(grid.policeCoverage[idx] * 0.25);
      grid.crime[idx] = Math.max(0, Math.min(255, baseCrime - policeDrop));

      // Check waterfront proximity along southern river / water tiles (within 10 tiles)
      let waterBonus = 0;
      if (grid.terrains[idx] === Terrain.Grass) {
        const checkR = 10;
        let minWaterDist = checkR + 1;
        for (let wy = Math.max(0, y - checkR); wy <= Math.min(GRID_SIZE - 1, y + checkR); wy += 2) {
          for (let wx = Math.max(0, x - checkR); wx <= Math.min(GRID_SIZE - 1, x + checkR); wx += 2) {
            if (grid.terrains[coordToKey(wx, wy)] === Terrain.Water) {
              const d = Math.hypot(wx - x, wy - y);
              if (d < minWaterDist) minWaterDist = d;
            }
          }
        }
        if (minWaterDist <= checkR) {
          waterBonus = Math.round(45 * (1 - minWaterDist / checkR));
        }
      }

      const schoolBonus = Math.round(grid.educationCoverage[idx] * 0.36);
      const hospitalBonus = Math.round(grid.healthCoverage[idx] * 0.42);
      const parkBonus = parkBonusArr[idx];
      const polPenalty = grid.pollution[idx] * 0.5;
      const crimePenalty = grid.crime[idx] * 0.3;

      const lv = Math.round(
        40 + parkBonus + schoolBonus + hospitalBonus + waterBonus - polPenalty - crimePenalty,
      );
      grid.landValue[idx] = Math.max(0, Math.min(255, lv));
    }
  }
}

function applyPollutionLayer(
  layer: Uint8Array,
  cx: number,
  cy: number,
  r: number,
  strength: number,
): void {
  const r2 = r * r;
  const minX = Math.max(0, cx - r);
  const maxX = Math.min(GRID_SIZE - 1, cx + r);
  const minY = Math.max(0, cy - r);
  const maxY = Math.min(GRID_SIZE - 1, cy + r);

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2) {
        const d = Math.sqrt(d2);
        const k = Math.max(0, 1 - d / r);
        const idx = coordToKey(x, y);
        layer[idx] = Math.min(255, Math.round(layer[idx] + strength * k));
      }
    }
  }
}

function applyRadialLayer(
  layer: Uint8Array,
  cx: number,
  cy: number,
  r: number,
  strength: number,
): void {
  const r2 = r * r;
  const minX = Math.max(0, cx - r);
  const maxX = Math.min(GRID_SIZE - 1, cx + r);
  const minY = Math.max(0, cy - r);
  const maxY = Math.min(GRID_SIZE - 1, cy + r);

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2) {
        const k = 1 - Math.sqrt(d2) / (r + 1);
        const idx = coordToKey(x, y);
        layer[idx] = Math.min(255, Math.round(layer[idx] + strength * k));
      }
    }
  }
}

/**
 * Spec 03 §5: Finds the nearest road-connected Fire Station and returns the road path
 * from that Fire Station's adjacent road to the burning building's adjacent road.
 * Returns null if no Fire Station can reach the building via roads.
 */
export function findNearestFireStationRoadPath(
  grid: CityGrid,
  target: BuildingRecord,
  scratch: UtilityScratchBuffers,
): { station: BuildingRecord; path: GridCoord[] } | null {
  const targetRoads = getAdjacentRoadKeys(grid, target);
  if (targetRoads.length === 0) return null;

  const size = grid.size;
  scratch.visited.fill(0);
  scratch.parentRoad.fill(-1);

  const stationByRoadKey = new Map<number, BuildingRecord>();
  for (const b of grid.buildingsById.values()) {
    if (b.facilityType === 'fireStation' && b.state !== BuildingState.Ruined) {
      const adj = getAdjacentRoadKeys(grid, b);
      for (const rk of adj) {
        if (!stationByRoadKey.has(rk)) {
          stationByRoadKey.set(rk, b);
        }
      }
    }
  }
  if (stationByRoadKey.size === 0) return null;

  // BFS outward from target building's adjacent roads until hitting a Fire Station road
  let head = 0;
  let tail = 0;
  for (const rk of targetRoads) {
    scratch.visited[rk] = 1;
    scratch.parentRoad[rk] = -1;
    scratch.queue[tail++] = rk;
  }

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];

  while (head < tail) {
    const roadIdx = scratch.queue[head++];
    const hitStation = stationByRoadKey.get(roadIdx);
    if (hitStation) {
      // Trace parentRoad backwards from station road -> target road so path runs Station -> Target!
      const path: GridCoord[] = [];
      let cur = roadIdx;
      while (cur !== -1) {
        path.push({ x: cur % size, y: Math.floor(cur / size) });
        cur = scratch.parentRoad[cur];
      }
      return { station: hitStation, path };
    }

    const rx = roadIdx % size;
    const ry = (roadIdx - rx) / size;
    for (let dir = 0; dir < 4; dir++) {
      const nx = rx + dx4[dir];
      const ny = ry + dy4[dir];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const nIdx = ny * size + nx;
      if ((grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
        scratch.visited[nIdx] = 1;
        scratch.parentRoad[nIdx] = roadIdx;
        scratch.queue[tail++] = nIdx;
      }
    }
  }

  return null;
}
