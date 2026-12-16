import { computeRoadMask } from './roadAutotile';
import {
  ABANDON_GRACE_SEC,
  CONSTRUCTION_DURATION_SEC,
  CityEconomyStats,
  SIM_CYCLE_SECONDS,
  SIM_TICK_SECONDS,
  TRAFFIC_RECALC_COOLDOWN_SEC,
  TaxRates,
  applyBuildingStatsDelta,
  canBuildingUpgrade,
  computeBudgetCycle,
  computeCityHappiness,
  computeTargetRciDemand,
  createEmptyCityStats,
  deriveEconomyAggregates,
  rebuildCityStatsFromGrid,
  recalculateTrafficGrid,
} from './economyAndTraffic';
import {
  FACILITY_CATALOG,
  FacilityType,
  PowerNetworkSummary,
  UtilityScratchBuffers,
  WaterSewageSummary,
  findNearestFireStationRoadPath,
  recalculatePowerGrid,
  recalculateServicesAndEnvironment,
  recalculateWaterAndSewage,
} from './utilitiesAndServices';

export const GRID_SIZE = 128;
export const CHUNK_SIZE = 16;
export const CHUNKS_PER_AXIS = 8; // 8 * 16 = 128
export const TOTAL_CHUNKS = CHUNKS_PER_AXIS * CHUNKS_PER_AXIS; // 64 chunks

export const enum Terrain {
  Grass = 0,
  Water = 1,
  Mountain = 2,
}

export const enum Zone {
  None = 0,
  Residential = 1,
  Commercial = 2,
  Industrial = 3,
}

export const enum CellFlags {
  None = 0,
  Road = 1,
  Power = 2,
  Water = 4,
  PowerLine = 8,
}

export const enum BuildingState {
  Constructing = 0,
  Active = 1,
  Abandoned = 2,
  Ruined = 3,
}

export type ZoneType = 'R' | 'C' | 'I';
export type CellTerrain = 'land' | 'road' | 'water' | 'park' | 'mountain';

export interface GridCoord {
  x: number;
  y: number;
}

export interface BuildingRecord {
  id: number;
  typeId: number;
  x: number;
  y: number;
  /** Footprint width in tiles (1, 2, or 3) */
  width: number;
  /** Footprint depth in tiles (1, 2, or 3) */
  depth: number;
  /** Vertical 3D building height */
  height: number;
  level: number;
  state: BuildingState;
  zone: ZoneType;
  residents: number;
  jobs: number;
  variant: number;
  tintHex: number;
  seed: number;
  hasPower: boolean;
  hasWater: boolean;
  hasRoadAccess: boolean;
  facilityType?: FacilityType;
  onFire?: boolean;
  badConditionSec?: number;
  lastEvaluatedAtSec?: number;
  constructRemainingSec?: number;
  pendingLevel?: number;
  overlayState: number;
}

export interface TreeRecord {
  x: number;
  y: number;
  scale: number;
  tintHex: number;
  seed: number;
}

export interface StreetLightRecord {
  x: number;
  y: number;
  facingX: number;
  facingY: number;
}

export interface VehicleRecord {
  id: number;
  axis: 'x' | 'y';
  laneCoord: number;
  pos: number;
  dir: 1 | -1;
  speed: number;
  tintHex: number;
}

export interface DemandState {
  R: number; // 0..100
  C: number;
  I: number;
}

export interface CellChangedEvent {
  coord: GridCoord;
}

export interface ChunkDirtyEvent {
  chunkIndices: number[];
}

export function zoneEnumToType(z: Zone): ZoneType | null {
  if (z === Zone.Residential) return 'R';
  if (z === Zone.Commercial) return 'C';
  if (z === Zone.Industrial) return 'I';
  return null;
}

export function zoneTypeToEnum(z: ZoneType): Zone {
  if (z === 'R') return Zone.Residential;
  if (z === 'C') return Zone.Commercial;
  return Zone.Industrial;
}

export function coordToKey(x: number, y: number): number {
  return y * GRID_SIZE + x;
}

export function getChunkIndex(x: number, y: number): number {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  return cy * CHUNKS_PER_AXIS + cx;
}

export class SimulationEventBus {
  private cellChangedListeners = new Set<(e: CellChangedEvent) => void>();
  private chunkDirtyListeners = new Set<(e: ChunkDirtyEvent) => void>();
  private roadDirtyListeners = new Set<(coords: GridCoord[]) => void>();
  private zoneDirtyListeners = new Set<(coords: GridCoord[]) => void>();
  private statsUpdatedListeners = new Set<() => void>();

  onCellChanged(fn: (e: CellChangedEvent) => void): () => void {
    this.cellChangedListeners.add(fn);
    return () => this.cellChangedListeners.delete(fn);
  }

  onChunkDirty(fn: (e: ChunkDirtyEvent) => void): () => void {
    this.chunkDirtyListeners.add(fn);
    return () => this.chunkDirtyListeners.delete(fn);
  }

  onRoadDirty(fn: (coords: GridCoord[]) => void): () => void {
    this.roadDirtyListeners.add(fn);
    return () => this.roadDirtyListeners.delete(fn);
  }

  onZoneDirty(fn: (coords: GridCoord[]) => void): () => void {
    this.zoneDirtyListeners.add(fn);
    return () => this.zoneDirtyListeners.delete(fn);
  }

  onStatsUpdated(fn: () => void): () => void {
    this.statsUpdatedListeners.add(fn);
    return () => this.statsUpdatedListeners.delete(fn);
  }

  publishCellChanged(coord: GridCoord): void {
    this.cellChangedListeners.forEach((fn) => fn(coord ? { coord } : { coord: { x: 0, y: 0 } }));
  }

  publishChunkDirty(chunkIndices: number[]): void {
    const evt: ChunkDirtyEvent = { chunkIndices };
    this.chunkDirtyListeners.forEach((fn) => fn(evt));
  }

  publishRoadDirty(coords: GridCoord[]): void {
    this.roadDirtyListeners.forEach((fn) => fn(coords));
  }

  publishZoneDirty(coords: GridCoord[]): void {
    this.zoneDirtyListeners.forEach((fn) => fn(coords));
  }

  publishStatsUpdated(): void {
    this.statsUpdatedListeners.forEach((fn) => fn());
  }
}

export interface ICityCommand {
  canExecute(sim: SimulationCore): boolean;
  execute(sim: SimulationCore): void;
  undo(sim: SimulationCore): void;
}

/**
 * Compact 128x128 City Grid (~10 bytes/cell across typed arrays = ~160 KB).
 * Spec 02 §1, §3, §4, §5, §6.
 */
export class CityGrid {
  readonly size = GRID_SIZE;
  readonly cellCount = GRID_SIZE * GRID_SIZE;

  // Compact contiguous typed arrays (index = y * GRID_SIZE + x)
  readonly terrains = new Uint8Array(this.cellCount);
  readonly zones = new Uint8Array(this.cellCount);
  readonly flags = new Uint8Array(this.cellCount);
  readonly pollution = new Uint8Array(this.cellCount);
  readonly landValue = new Uint8Array(this.cellCount);
  readonly crime = new Uint8Array(this.cellCount);
  readonly fire = new Uint8Array(this.cellCount);
  readonly fireCoverage = new Uint8Array(this.cellCount);
  readonly policeCoverage = new Uint8Array(this.cellCount);
  readonly healthCoverage = new Uint8Array(this.cellCount);
  readonly educationCoverage = new Uint8Array(this.cellCount);
  readonly traffic = new Uint8Array(this.cellCount);
  readonly buildingIds = new Uint16Array(this.cellCount);

  /** Building registry keyed by buildingId (1..65535) */
  readonly buildingsById = new Map<number, BuildingRecord>();
  /** Dense array of active buildings for O(1) round-robin cursor iteration */
  readonly buildingList: BuildingRecord[] = [];
  /** Chunk building list keyed by anchor chunkIndex */
  readonly chunkBuildings: BuildingRecord[][] = Array.from({ length: TOTAL_CHUNKS }, () => []);

  /** Incremental candidate lists per zone (Spec 02 §3): cells that are zoned, empty, and road-adjacent */
  readonly candidates: Record<ZoneType, Set<number>> = {
    R: new Set<number>(),
    C: new Set<number>(),
    I: new Set<number>(),
  };

  readonly trees: TreeRecord[] = [];
  readonly streetLights: StreetLightRecord[] = [];
  readonly vehicles: VehicleRecord[] = [];
  readonly parks = new Set<number>();

  nextBuildingId = 1;

  constructor() {
    // Baseline land value = 85 across map (higher near center/waterfront)
    this.landValue.fill(85);
  }

  /** Compatibility accessor for existing Step 01 checks */
  get buildings(): Map<number, BuildingRecord> {
    return this.buildingsById;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.size && y < this.size;
  }

  isRoad(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return (this.flags[coordToKey(x, y)] & CellFlags.Road) !== 0;
  }

  hasPowerLine(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    return (this.flags[coordToKey(x, y)] & CellFlags.PowerLine) !== 0;
  }

  getRoadMask(x: number, y: number): number {
    return computeRoadMask(x, y, this.size, this.size, (cx, cy) => this.isRoad(cx, cy));
  }

  getTerrainEnum(x: number, y: number): Terrain {
    if (!this.inBounds(x, y)) return Terrain.Water;
    return this.terrains[coordToKey(x, y)] as Terrain;
  }

  getZoneEnum(x: number, y: number): Zone {
    if (!this.inBounds(x, y)) return Zone.None;
    return this.zones[coordToKey(x, y)] as Zone;
  }

  getTerrain(x: number, y: number): CellTerrain {
    if (!this.inBounds(x, y)) return 'water';
    const key = coordToKey(x, y);
    if ((this.flags[key] & CellFlags.Road) !== 0) return 'road';
    const t = this.terrains[key];
    if (t === Terrain.Water) return 'water';
    if (t === Terrain.Mountain) return 'mountain';
    if (this.parks.has(key)) return 'park';
    return 'land';
  }

  setTerrain(x: number, y: number, type: CellTerrain): void {
    if (!this.inBounds(x, y)) return;
    const key = coordToKey(x, y);
    if (type === 'water') {
      this.terrains[key] = Terrain.Water;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.delete(key);
    } else if (type === 'mountain') {
      this.terrains[key] = Terrain.Mountain;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.delete(key);
    } else if (type === 'road') {
      this.terrains[key] = Terrain.Grass;
      this.flags[key] |= CellFlags.Road | CellFlags.Power | CellFlags.Water;
      this.zones[key] = Zone.None;
      this.parks.delete(key);
    } else if (type === 'park') {
      this.terrains[key] = Terrain.Grass;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.add(key);
    } else {
      this.terrains[key] = Terrain.Grass;
      this.flags[key] &= ~CellFlags.Road;
      this.parks.delete(key);
    }
    this.refreshCandidatesAround(x, y);
  }

  hasRoadNeighbor4(x: number, y: number): boolean {
    return (
      this.isRoad(x, y + 1) ||
      this.isRoad(x + 1, y) ||
      this.isRoad(x, y - 1) ||
      this.isRoad(x - 1, y)
    );
  }

  hasFootprintRoadAccess(x: number, y: number, width: number, depth: number): boolean {
    for (let dx = 0; dx < width; dx++) {
      if (this.isRoad(x + dx, y - 1) || this.isRoad(x + dx, y + depth)) return true;
    }
    for (let dy = 0; dy < depth; dy++) {
      if (this.isRoad(x - 1, y + dy) || this.isRoad(x + width, y + dy)) return true;
    }
    return false;
  }

  refreshCandidateCell(x: number, y: number): void {
    if (!this.inBounds(x, y)) return;
    const key = coordToKey(x, y);
    this.candidates.R.delete(key);
    this.candidates.C.delete(key);
    this.candidates.I.delete(key);

    if (this.terrains[key] !== Terrain.Grass) return;
    if ((this.flags[key] & CellFlags.Road) !== 0) return;
    if (this.buildingIds[key] !== 0) return;
    if (!this.hasRoadNeighbor4(x, y)) return;

    const zt = zoneEnumToType(this.zones[key] as Zone);
    if (zt) {
      this.candidates[zt].add(key);
    }
  }

  refreshCandidatesAround(x: number, y: number): void {
    this.refreshCandidateCell(x, y);
    this.refreshCandidateCell(x, y + 1);
    this.refreshCandidateCell(x + 1, y);
    this.refreshCandidateCell(x, y - 1);
    this.refreshCandidateCell(x - 1, y);
  }

  getBuildingAt(x: number, y: number): BuildingRecord | undefined {
    if (!this.inBounds(x, y)) return undefined;
    const id = this.buildingIds[coordToKey(x, y)];
    if (id === 0) return undefined;
    return this.buildingsById.get(id);
  }

  canPlaceBuildingFootprint(x: number, y: number, width: number, depth: number): boolean {
    if (x < 0 || y < 0 || x + width > this.size || y + depth > this.size) return false;
    for (let dy = 0; dy < depth; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const key = coordToKey(x + dx, y + dy);
        if (this.terrains[key] !== Terrain.Grass) return false;
        if ((this.flags[key] & CellFlags.Road) !== 0) return false;
        if (this.buildingIds[key] !== 0) return false;
      }
    }
    return true;
  }

  addBuilding(
    record: Omit<BuildingRecord, 'id' | 'typeId' | 'width' | 'depth' | 'level' | 'state' | 'residents' | 'jobs' | 'hasRoadAccess' | 'hasWater'> &
      Partial<Pick<BuildingRecord, 'id' | 'typeId' | 'width' | 'depth' | 'level' | 'state' | 'residents' | 'jobs' | 'hasRoadAccess' | 'hasWater'>>,
  ): BuildingRecord {
    const id = record.id ?? this.nextBuildingId++;
    if (id >= this.nextBuildingId) {
      this.nextBuildingId = id + 1;
    }

    const width = record.width ?? 1;
    const depth = record.depth ?? 1;
    const level = record.level ?? Math.max(1, Math.min(3, width));

    // Remove any overlapping buildings cleanly first
    for (let dy = 0; dy < depth; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const existing = this.getBuildingAt(record.x + dx, record.y + dy);
        if (existing) {
          this.removeBuildingById(existing.id);
        }
      }
    }

    const area = width * depth;
    const isFacility = Boolean(record.facilityType);
    const full: BuildingRecord = {
      id,
      typeId: record.typeId ?? (record.variant + level * 4),
      x: record.x,
      y: record.y,
      width,
      depth,
      height: record.height,
      level,
      state: record.state ?? BuildingState.Active,
      zone: record.zone,
      residents: record.residents ?? (!isFacility && record.zone === 'R' ? 24 * area * level : 0),
      jobs: record.jobs ?? (!isFacility && record.zone !== 'R' ? 12 * area * level : 0),
      variant: record.variant,
      tintHex: record.tintHex,
      seed: record.seed,
      hasPower: record.hasPower,
      hasWater: record.hasWater ?? true,
      hasRoadAccess: record.hasRoadAccess ?? this.hasFootprintRoadAccess(record.x, record.y, width, depth),
      facilityType: record.facilityType,
      onFire: record.onFire ?? false,
      badConditionSec: record.badConditionSec ?? 0,
      lastEvaluatedAtSec: record.lastEvaluatedAtSec ?? 0,
      constructRemainingSec: record.constructRemainingSec ?? 0,
      pendingLevel: record.pendingLevel ?? level,
      overlayState: record.overlayState,
    };

    const zoneEnum = zoneTypeToEnum(full.zone);
    for (let dy = 0; dy < depth; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const cx = full.x + dx;
        const cy = full.y + dy;
        const key = coordToKey(cx, cy);
        this.buildingIds[key] = full.id;
        if (!isFacility) {
          this.zones[key] = zoneEnum;
        }
        this.parks.delete(key);
        this.refreshCandidateCell(cx, cy);
      }
    }

    this.buildingsById.set(full.id, full);
    this.buildingList.push(full);
    const chunkIdx = getChunkIndex(full.x, full.y);
    this.chunkBuildings[chunkIdx].push(full);
    return full;
  }

  removeBuildingAt(x: number, y: number): BuildingRecord | undefined {
    const existing = this.getBuildingAt(x, y);
    if (!existing) return undefined;
    return this.removeBuildingById(existing.id);
  }

  removeBuildingById(id: number): BuildingRecord | undefined {
    const existing = this.buildingsById.get(id);
    if (!existing) return undefined;

    for (let dy = 0; dy < existing.depth; dy++) {
      for (let dx = 0; dx < existing.width; dx++) {
        const cx = existing.x + dx;
        const cy = existing.y + dy;
        if (this.inBounds(cx, cy)) {
          const key = coordToKey(cx, cy);
          if (this.buildingIds[key] === existing.id) {
            this.buildingIds[key] = 0;
          }
          this.refreshCandidateCell(cx, cy);
        }
      }
    }

    this.buildingsById.delete(id);
    const listIdx = this.buildingList.indexOf(existing);
    if (listIdx !== -1) {
      const last = this.buildingList.length - 1;
      if (listIdx !== last) {
        this.buildingList[listIdx] = this.buildingList[last];
      }
      this.buildingList.pop();
    }
    const chunkIdx = getChunkIndex(existing.x, existing.y);
    const list = this.chunkBuildings[chunkIdx];
    const idx = list.indexOf(existing);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
    return existing;
  }

  /**
   * Updates road-access flags on buildings adjacent to (x, y) when a road is added/removed.
   */
  updateNeighborBuildingRoadAccess(x: number, y: number): BuildingRecord[] {
    const affected = new Map<number, BuildingRecord>();
    const dirs = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ];
    for (const [dx, dy] of dirs) {
      const b = this.getBuildingAt(x + dx, y + dy);
      if (b && !affected.has(b.id)) {
        b.hasRoadAccess = this.hasFootprintRoadAccess(b.x, b.y, b.width, b.depth);
        affected.set(b.id, b);
      }
    }
    return Array.from(affected.values());
  }

  /**
   * Spec 02 §4: Lot Merging.
   * Checks 3x3 (landValue >= 180) first, then 2x2 (landValue >= 120).
   * - All cells must share the same Zone.
   * - Existing buildings overlapping the box must be completely inside the box (never cut in half).
   * - At least one side must touch a Road.
   */
  tryFindMergeLot(
    anchorX: number,
    anchorY: number,
    zone: ZoneType,
  ): { x: number; y: number; width: number; depth: number; avgLandValue: number; containedBuildings: BuildingRecord[] } | null {
    const targetZone = zoneTypeToEnum(zone);
    const sizes: Array<{ w: number; d: number; minLandValue: number }> = [
      { w: 3, d: 3, minLandValue: 180 },
      { w: 2, d: 2, minLandValue: 120 },
    ];

    for (const { w, d, minLandValue } of sizes) {
      // Try offsets so anchorX, anchorY can sit at any corner/cell of the candidate box
      for (let oy = 0; oy < d; oy++) {
        for (let ox = 0; ox < w; ox++) {
          const x0 = anchorX - ox;
          const y0 = anchorY - oy;
          if (x0 < 0 || y0 < 0 || x0 + w > this.size || y0 + d > this.size) continue;
          if (!this.hasFootprintRoadAccess(x0, y0, w, d)) continue;

          let valid = true;
          let lvSum = 0;
          const containedMap = new Map<number, BuildingRecord>();

          for (let dy = 0; dy < d && valid; dy++) {
            for (let dx = 0; dx < w; dx++) {
              const cx = x0 + dx;
              const cy = y0 + dy;
              const key = coordToKey(cx, cy);
              if (
                this.terrains[key] !== Terrain.Grass ||
                (this.flags[key] & CellFlags.Road) !== 0 ||
                this.zones[key] !== targetZone
              ) {
                valid = false;
                break;
              }
              lvSum += this.landValue[key];

              const bId = this.buildingIds[key];
              if (bId !== 0) {
                const b = this.buildingsById.get(bId);
                if (!b || b.facilityType || b.state === BuildingState.Ruined) {
                  valid = false;
                  break;
                }
                // Rule: Existing building must fit COMPLETELY inside [x0..x0+w, y0..y0+d]
                if (b.x < x0 || b.y < y0 || b.x + b.width > x0 + w || b.y + b.depth > y0 + d) {
                  valid = false;
                  break;
                }
                // Don't merge into an already equal/larger lot
                if (b.width >= w && b.depth >= d) {
                  valid = false;
                  break;
                }
                containedMap.set(b.id, b);
              }
            }
          }

          if (!valid) continue;
          const avgLandValue = lvSum / (w * d);
          if (avgLandValue < minLandValue) continue;

          return {
            x: x0,
            y: y0,
            width: w,
            depth: d,
            avgLandValue,
            containedBuildings: Array.from(containedMap.values()),
          };
        }
      }
    }

    return null;
  }
}

export interface FireIncident {
  buildingId: number;
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
  remainingSec: number;
  totalDurationSec: number;
  hasFireDispatch: boolean;
  truckPath: GridCoord[];
  truckProgress: number; // 0..1 along truckPath
}

export class SimulationCore {
  readonly events = new SimulationEventBus();
  readonly grid: CityGrid;

  funds = 25000;
  demand: DemandState = { R: 10, C: 0, I: 0 };
  taxes: TaxRates = { R: 9, C: 9, I: 9 };
  techLevel = 1.0;
  stats: CityEconomyStats = createEmptyCityStats();
  autoGrowthEnabled = true;
  serviceBudgetPct = 100;
  simSpeedMultiplier = 1;
  rngSeed = 20260412;

  powerDirty = false;
  waterDirty = false;
  servicesDirty = false;
  trafficDirty = false;
  trafficCooldownSec = 0;
  avgTrafficLoad = 0;

  powerSummary: PowerNetworkSummary = {
    totalSupplyMW: 0,
    totalDemandMW: 0,
    poweredCount: 0,
    blackoutCount: 0,
    networkCount: 0,
  };
  waterSummary: WaterSewageSummary = {
    waterSupply: 0,
    waterUsed: 0,
    wateredCount: 0,
    unwateredCount: 0,
    sewageProduced: 0,
    treatmentCapacity: 0,
    sewageOverflow: 0,
  };

  readonly activeFires = new Map<number, FireIncident>();
  fireCheckIntervalSec = 60;
  private fireTimer = 0;

  private readonly scratch = new UtilityScratchBuffers();
  private readonly commandQueue: ICityCommand[] = [];
  private readonly undoBuffer: (ICityCommand | null)[];
  private undoHead = 0;
  private undoCount = 0;

  private readonly dirtyChunks = new Set<number>();
  private readonly dirtyRoads = new Map<number, GridCoord>();
  private readonly dirtyZones = new Map<number, GridCoord>();
  private isStatsDirty = false;
  private growthTimer = 0;
  private simTimeSec = 0;
  private roundRobinTimer = 0;
  private roundRobinCursor = 0;
  private budgetTimer = 0;
  private growthSeedCounter = 1;

  constructor(grid?: CityGrid, maxUndoHistory = 100) {
    this.grid = grid ?? createInitialCityGrid(500);
    this.undoBuffer = new Array<ICityCommand | null>(maxUndoHistory).fill(null);
    this.recalculateAllUtilities();
    this.rebuildIncrementalStats();
    this.avgTrafficLoad = recalculateTrafficGrid(this.grid, this.scratch);
    this.refreshEconomyState(1.0);
  }

  get undoAvailableCount(): number {
    return this.undoCount;
  }

  getSimTimeSec(): number {
    return this.simTimeSec;
  }

  setSimTimeSec(sec: number): void {
    this.simTimeSec = Math.max(0, sec);
  }

  getGrowthSeedCounter(): number {
    return this.growthSeedCounter;
  }

  setGrowthSeedCounter(val: number): void {
    this.growthSeedCounter = Math.max(1, Math.floor(val));
  }

  clearUndoHistory(): void {
    this.undoBuffer.fill(null);
    this.undoHead = 0;
    this.undoCount = 0;
    this.commandQueue.length = 0;
  }

  markAllForReload(): void {
    for (let i = 0; i < TOTAL_CHUNKS; i++) {
      this.dirtyChunks.add(i);
    }
    this.dirtyRoads.set(0, { x: 0, y: 0 });
    this.dirtyZones.set(0, { x: 0, y: 0 });
    this.markAllUtilitiesDirty();
    this.isStatsDirty = true;
  }

  enqueueCommand(command: ICityCommand): void {
    this.commandQueue.push(command);
  }

  tryUndo(): boolean {
    if (this.undoCount <= 0) return false;
    this.undoHead = (this.undoHead - 1 + this.undoBuffer.length) % this.undoBuffer.length;
    this.undoCount--;
    const cmd = this.undoBuffer[this.undoHead];
    this.undoBuffer[this.undoHead] = null;
    if (!cmd) return false;
    cmd.undo(this);
    return true;
  }

  markChunkDirty(chunkIndex: number): void {
    if (chunkIndex >= 0 && chunkIndex < TOTAL_CHUNKS) {
      this.dirtyChunks.add(chunkIndex);
    }
  }

  markRoadDirty(x: number, y: number): void {
    if (this.grid.inBounds(x, y)) {
      this.dirtyRoads.set(coordToKey(x, y), { x, y });
    }
  }

  markZoneDirty(x: number, y: number): void {
    if (this.grid.inBounds(x, y)) {
      this.dirtyZones.set(coordToKey(x, y), { x, y });
    }
  }

  markStatsDirty(): void {
    this.isStatsDirty = true;
  }

  markPowerDirty(): void {
    this.powerDirty = true;
  }

  markWaterDirty(): void {
    this.waterDirty = true;
  }

  markServicesDirty(): void {
    this.servicesDirty = true;
  }

  markTrafficDirty(): void {
    this.trafficDirty = true;
  }

  markAllUtilitiesDirty(): void {
    this.powerDirty = true;
    this.waterDirty = true;
    this.servicesDirty = true;
    this.trafficDirty = true;
  }

  setServiceBudget(pct: number): void {
    const clamped = Math.max(50, Math.min(150, Math.round(pct)));
    if (clamped === this.serviceBudgetPct) return;
    this.serviceBudgetPct = clamped;
    this.servicesDirty = true;
    this.isStatsDirty = true;
  }

  setTaxRate(zone: ZoneType, pct: number): void {
    const clamped = Math.max(0, Math.min(25, Math.round(pct)));
    if (this.taxes[zone] === clamped) return;
    this.taxes[zone] = clamped;
    this.refreshEconomyState(0.35);
    this.isStatsDirty = true;
  }

  setSimSpeed(mult: number): void {
    this.simSpeedMultiplier = Math.max(1, Math.min(8, mult));
    this.isStatsDirty = true;
  }

  rebuildIncrementalStats(): void {
    this.stats = rebuildCityStatsFromGrid(this.grid, this.techLevel);
  }

  refreshEconomyState(lerpFactor = 0.2): void {
    deriveEconomyAggregates(this.stats);
    this.stats.happiness = computeCityHappiness(this.grid, this.stats, this.taxes);
    const target = computeTargetRciDemand(this.stats, this.taxes);
    const clampD = (v: number) => (Number.isFinite(v) ? Math.max(-100, Math.min(100, v)) : 0);
    this.demand.R = clampD(this.demand.R + (target.R - this.demand.R) * lerpFactor);
    this.demand.C = clampD(this.demand.C + (target.C - this.demand.C) * lerpFactor);
    this.demand.I = clampD(this.demand.I + (target.I - this.demand.I) * lerpFactor);

    const budget = computeBudgetCycle(this.grid, this.stats, this.taxes, this.serviceBudgetPct);
    this.stats.taxIncome = budget.taxIncome;
    this.stats.upkeepCost = budget.upkeepCost;
    this.stats.netIncome = budget.netIncome;
  }

  recalculatePower(): void {
    const prevPower = new Map<number, boolean>();
    for (const b of this.grid.buildingsById.values()) {
      prevPower.set(b.id, b.hasPower);
    }
    this.powerSummary = recalculatePowerGrid(this.grid, this.scratch);
    this.powerDirty = false;
    let factoryChanged = false;
    for (const b of this.grid.buildingsById.values()) {
      if (prevPower.get(b.id) !== b.hasPower) {
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        if (b.zone === 'I' && !b.facilityType) factoryChanged = true;
      }
    }
    if (factoryChanged) {
      this.rebuildIncrementalStats();
    }
    this.isStatsDirty = true;
  }

  recalculateWater(): void {
    const prevWater = new Map<number, boolean>();
    for (const b of this.grid.buildingsById.values()) {
      prevWater.set(b.id, b.hasWater);
    }
    this.waterSummary = recalculateWaterAndSewage(this.grid, this.scratch);
    this.waterDirty = false;
    let factoryChanged = false;
    for (const b of this.grid.buildingsById.values()) {
      if (prevWater.get(b.id) !== b.hasWater) {
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        if (b.zone === 'I' && !b.facilityType) factoryChanged = true;
      }
    }
    if (factoryChanged) {
      this.rebuildIncrementalStats();
    }
    this.isStatsDirty = true;
  }

  recalculateServices(): void {
    recalculateServicesAndEnvironment(this.grid, this.serviceBudgetPct);
    this.servicesDirty = false;
    if (this.waterSummary.sewageOverflow > 0) {
      this.waterDirty = true;
    }
    this.isStatsDirty = true;
  }

  recalculateAllUtilities(): void {
    this.recalculateServices();
    this.recalculatePower();
    this.recalculateWater();
  }

  processCommandQueue(): void {
    while (this.commandQueue.length > 0) {
      const cmd = this.commandQueue.shift()!;
      if (cmd.canExecute(this)) {
        cmd.execute(this);
        this.pushUndo(cmd);
      }
    }
  }

  /**
   * Advances simulation time: construction timers, round-robin evaluation (30s cycle / 2s tick),
   * statistical RCI demand & tax budget, candidate growth, traffic BFS (<= once per 5s), and fire checks.
   */
  tick(rawDt: number): void {
    const dt = Math.max(0, rawDt) * this.simSpeedMultiplier;
    if (dt <= 0) return;

    this.simTimeSec += dt;
    this.stepConstructions(dt);

    if (this.trafficCooldownSec > 0) {
      this.trafficCooldownSec = Math.max(0, this.trafficCooldownSec - dt);
    }

    this.roundRobinTimer += dt;
    while (this.roundRobinTimer >= SIM_TICK_SECONDS) {
      this.roundRobinTimer -= SIM_TICK_SECONDS;
      this.runRoundRobinTick();
      this.refreshEconomyState(0.2);
      this.isStatsDirty = true;
    }

    this.budgetTimer += dt;
    while (this.budgetTimer >= 10) {
      this.budgetTimer -= 10;
      const budget = computeBudgetCycle(this.grid, this.stats, this.taxes, this.serviceBudgetPct);
      this.stats.taxIncome = budget.taxIncome;
      this.stats.upkeepCost = budget.upkeepCost;
      this.stats.netIncome = budget.netIncome;
      this.funds += budget.netIncome;
      this.isStatsDirty = true;
    }

    if (this.autoGrowthEnabled) {
      this.growthTimer += dt;
      while (this.growthTimer >= 1.4) {
        this.growthTimer -= 1.4;
        this.runGrowthTick();
      }
    }

    this.fireTimer += dt;
    while (this.fireTimer >= this.fireCheckIntervalSec) {
      this.fireTimer -= this.fireCheckIntervalSec;
      this.runFireCheck();
    }

    this.stepActiveFires(dt);
  }

  private stepConstructions(dt: number): void {
    const list = this.grid.buildingList;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.state !== BuildingState.Constructing) continue;
      b.constructRemainingSec = (b.constructRemainingSec ?? 0) - dt;
      if (b.constructRemainingSec <= 0) {
        const nextLvl = Math.min(3, b.pendingLevel ?? b.level + 1);
        b.state = BuildingState.Active;
        b.constructRemainingSec = 0;
        b.level = nextLvl;
        b.height += 0.95;
        const area = b.width * b.depth;
        if (b.zone === 'R') {
          b.residents = 24 * area * b.level;
        } else {
          b.jobs = 12 * area * b.level;
        }
        applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        this.markPowerDirty();
        this.markWaterDirty();
        this.markTrafficDirty();
        this.markStatsDirty();
      }
    }
  }

  /**
   * Spec 04 §6: Round-robin evaluation across buildingList (30s full cycle, 2s tick).
   */
  runRoundRobinTick(): void {
    const list = this.grid.buildingList;
    if (list.length === 0) return;

    const batch = Math.ceil((list.length * SIM_TICK_SECONDS) / SIM_CYCLE_SECONDS);
    for (let k = 0; k < batch && list.length > 0; k++) {
      this.roundRobinCursor = (this.roundRobinCursor + 1) % list.length;
      const b = list[this.roundRobinCursor];
      if (b) {
        this.evaluateBuilding(b);
      }
    }
  }

  private evaluateBuilding(b: BuildingRecord): void {
    if (b.facilityType || b.state === BuildingState.Ruined || b.state === BuildingState.Constructing) {
      return;
    }

    const elapsed = Math.max(0, this.simTimeSec - (b.lastEvaluatedAtSec ?? 0));
    b.lastEvaluatedAtSec = this.simTimeSec;

    const idx = coordToKey(b.x, b.y);
    const pol = this.grid.pollution[idx];
    const zoneDemand = this.demand[b.zone];
    const badCondition =
      !b.hasPower ||
      !b.hasWater ||
      !b.hasRoadAccess ||
      zoneDemand < -30 ||
      (b.zone === 'R' && pol > 180);

    if (b.state === BuildingState.Active) {
      if (badCondition) {
        b.badConditionSec = (b.badConditionSec ?? 0) + elapsed;
        if (b.badConditionSec > ABANDON_GRACE_SEC) {
          applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
          b.state = BuildingState.Abandoned;
          b.badConditionSec = 0;
          this.markChunkDirty(getChunkIndex(b.x, b.y));
          this.markPowerDirty();
          this.markWaterDirty();
          this.markTrafficDirty();
          this.markStatsDirty();
        }
      } else {
        b.badConditionSec = 0;
        if (b.level < 3) {
          const nextLevel = (b.level + 1) as 2 | 3;
          if (canBuildingUpgrade(this.grid, b, nextLevel, zoneDemand)) {
            applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
            b.state = BuildingState.Constructing;
            b.constructRemainingSec = CONSTRUCTION_DURATION_SEC;
            b.pendingLevel = nextLevel;
            this.markChunkDirty(getChunkIndex(b.x, b.y));
            this.markStatsDirty();
          }
        }
      }
    } else if (b.state === BuildingState.Abandoned && !badCondition && zoneDemand >= 0) {
      b.state = BuildingState.Active;
      b.badConditionSec = 0;
      applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
      this.markChunkDirty(getChunkIndex(b.x, b.y));
      this.markPowerDirty();
      this.markWaterDirty();
      this.markTrafficDirty();
      this.markStatsDirty();
    }
  }

  /**
   * Spec 03 §5: Every 60s picks 1 building; p = baseRisk * (1 - fireCoverage/255).
   */
  runFireCheck(options?: { forced?: boolean; roll?: number; targetId?: number }): FireIncident | null {
    const candidates: BuildingRecord[] = [];
    for (const b of this.grid.buildingsById.values()) {
      if (b.state === BuildingState.Active && !b.facilityType && !b.onFire) {
        candidates.push(b);
      }
    }
    if (candidates.length === 0) return null;

    let target: BuildingRecord | undefined;
    if (options?.targetId !== undefined) {
      target = this.grid.buildingsById.get(options.targetId);
    } else {
      const idx = (this.growthSeedCounter * 41 + Math.floor(this.fireTimer * 13)) % candidates.length;
      target = candidates[idx];
      this.growthSeedCounter++;
    }
    if (!target || target.state !== BuildingState.Active || target.onFire) return null;

    const cov = this.grid.fireCoverage[coordToKey(target.x, target.y)];
    const baseRisk = target.zone === 'I' ? 0.55 : target.zone === 'C' ? 0.35 : 0.25;
    const probability = baseRisk * (1 - cov / 255);
    const roll = options?.roll ?? ((this.growthSeedCounter * 37) % 100) / 100;
    if (!options?.forced && roll >= probability) {
      return null;
    }

    const dispatch = findNearestFireStationRoadPath(this.grid, target, this.scratch);
    const hasFireDispatch = dispatch !== null;
    const truckPath = dispatch ? dispatch.path : [];
    const totalDurationSec = hasFireDispatch
      ? Math.max(4, Math.min(12, 3 + truckPath.length * 0.25))
      : 8;

    target.onFire = true;
    const incident: FireIncident = {
      buildingId: target.id,
      x: target.x,
      y: target.y,
      width: target.width,
      depth: target.depth,
      height: target.height,
      remainingSec: totalDurationSec,
      totalDurationSec,
      hasFireDispatch,
      truckPath,
      truckProgress: 0,
    };
    this.activeFires.set(target.id, incident);
    this.markChunkDirty(getChunkIndex(target.x, target.y));
    this.markStatsDirty();
    return incident;
  }

  stepActiveFires(dt: number): void {
    if (this.activeFires.size === 0) return;

    for (const [id, fire] of this.activeFires.entries()) {
      const b = this.grid.buildingsById.get(id);
      if (!b || b.state === BuildingState.Ruined) {
        this.activeFires.delete(id);
        continue;
      }

      fire.remainingSec -= dt;
      if (fire.hasFireDispatch) {
        const elapsed = fire.totalDurationSec - Math.max(0, fire.remainingSec);
        fire.truckProgress = Math.min(1, elapsed / Math.max(0.1, fire.totalDurationSec * 0.72));
      }

      if (fire.remainingSec <= 0) {
        b.onFire = false;
        this.activeFires.delete(id);
        if (!fire.hasFireDispatch) {
          // No Fire Station road connection: building burns down to ruins
          applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
          b.state = BuildingState.Ruined;
          b.hasPower = false;
          b.hasWater = false;
          b.residents = 0;
          b.jobs = 0;
          b.tintHex = 0x292524;
          b.height = Math.max(0.45, b.height * 0.35);
          this.markAllUtilitiesDirty();
        }
        this.markChunkDirty(getChunkIndex(b.x, b.y));
        this.markStatsDirty();
      }
    }
  }

  /**
   * Spec 02 §3 & §4:
   * Spawns up to clamp(floor(demand / 20), 0, 5) buildings per zone from candidate lists,
   * and upgrades/merges 3x3 or 2x2 lots where landValue qualifies.
   */
  runGrowthTick(): number {
    let spawned = 0;
    const zones: ZoneType[] = ['R', 'C', 'I'];

    for (const zone of zones) {
      const dVal = this.demand[zone];
      if (dVal <= 0) continue;
      const budget = Math.max(0, Math.min(5, Math.floor(dVal / 20)));
      const candSet = this.grid.candidates[zone];
      if (candSet.size === 0 || budget === 0) continue;

      const candList = Array.from(candSet);
      for (let i = 0; i < budget && candList.length > 0; i++) {
        const pickIdx = (this.growthSeedCounter * 73 + i * 19) % candList.length;
        const key = candList.splice(pickIdx, 1)[0];
        this.growthSeedCounter++;

        const cx = key % GRID_SIZE;
        const cy = Math.floor(key / GRID_SIZE);

        if (!this.grid.canPlaceBuildingFootprint(cx, cy, 1, 1)) {
          this.grid.refreshCandidateCell(cx, cy);
          continue;
        }
        if (!this.grid.hasRoadNeighbor4(cx, cy)) {
          this.grid.refreshCandidateCell(cx, cy);
          continue;
        }

        // Check lot merging first (3x3 then 2x2)
        const merge = this.grid.tryFindMergeLot(cx, cy, zone);
        const frac = ((cx * 17 + cy * 31 + this.growthSeedCounter * 13) % 100) / 100;

        if (merge) {
          const affectedChunks = new Set<number>();
          for (const prevB of merge.containedBuildings) {
            affectedChunks.add(getChunkIndex(prevB.x, prevB.y));
            applyBuildingStatsDelta(this.stats, prevB, -1, this.techLevel);
            this.grid.removeBuildingById(prevB.id);
          }
          const heightBonus = merge.width === 3 ? 2.4 : 1.3;
          const b = this.grid.addBuilding({
            x: merge.x,
            y: merge.y,
            width: merge.width,
            depth: merge.depth,
            level: merge.width,
            zone,
            variant: Math.floor(frac * 4),
            height: pickHeightForZone(zone, frac) + heightBonus,
            tintHex: pickTintForZone(zone, frac),
            seed: Math.round(frac * 10000) / 100,
            hasPower: true,
            overlayState: 0,
          });
          applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
          affectedChunks.add(getChunkIndex(b.x, b.y));
          affectedChunks.forEach((c) => this.markChunkDirty(c));
          spawned++;
        } else {
          const b = this.grid.addBuilding({
            x: cx,
            y: cy,
            width: 1,
            depth: 1,
            level: 1,
            zone,
            variant: Math.floor(frac * 4),
            height: pickHeightForZone(zone, frac),
            tintHex: pickTintForZone(zone, frac),
            seed: Math.round(frac * 10000) / 100,
            hasPower: true,
            overlayState: 0,
          });
          applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
          this.markChunkDirty(getChunkIndex(b.x, b.y));
          spawned++;
        }
      }
    }

    if (spawned > 0) {
      this.markAllUtilitiesDirty();
      this.markStatsDirty();
    }
    return spawned;
  }

  /**
   * Attempts to upgrade an existing building by +1 level if it still has road access.
   */
  tryUpgradeBuilding(x: number, y: number): boolean {
    const b = this.grid.getBuildingAt(x, y);
    if (!b || b.facilityType) return false;
    b.hasRoadAccess = this.grid.hasFootprintRoadAccess(b.x, b.y, b.width, b.depth);
    if (!b.hasRoadAccess || b.state === BuildingState.Abandoned || b.state === BuildingState.Ruined || b.level >= 3) {
      return false;
    }
    applyBuildingStatsDelta(this.stats, b, -1, this.techLevel);
    b.level += 1;
    b.height += 0.9;
    const area = b.width * b.depth;
    if (b.zone === 'R') b.residents = 24 * area * b.level;
    else b.jobs = 12 * area * b.level;
    applyBuildingStatsDelta(this.stats, b, 1, this.techLevel);
    this.markChunkDirty(getChunkIndex(b.x, b.y));
    this.markPowerDirty();
    this.markWaterDirty();
    this.markTrafficDirty();
    this.markStatsDirty();
    return true;
  }

  /**
   * Spec 03 §1 & Spec 04 §8: Event-Driven LateUpdate recalculation of dirty networks, layers & throttled traffic BFS.
   */
  flushEndOfFrame(forceTraffic = false): void {
    if (this.servicesDirty) {
      this.recalculateServices();
    }
    if (this.powerDirty) {
      this.recalculatePower();
    }
    if (this.waterDirty) {
      this.recalculateWater();
    }
    if (this.trafficDirty && (forceTraffic || this.trafficCooldownSec <= 0)) {
      this.avgTrafficLoad = recalculateTrafficGrid(this.grid, this.scratch);
      this.trafficDirty = false;
      this.trafficCooldownSec = TRAFFIC_RECALC_COOLDOWN_SEC;
      this.isStatsDirty = true;
    }

    if (this.dirtyRoads.size > 0) {
      const coords = Array.from(this.dirtyRoads.values());
      this.dirtyRoads.clear();
      this.events.publishRoadDirty(coords);
      this.isStatsDirty = true;
    }
    if (this.dirtyZones.size > 0) {
      const coords = Array.from(this.dirtyZones.values());
      this.dirtyZones.clear();
      this.events.publishZoneDirty(coords);
      this.isStatsDirty = true;
    }
    if (this.dirtyChunks.size > 0) {
      const indices = Array.from(this.dirtyChunks);
      this.dirtyChunks.clear();
      this.events.publishChunkDirty(indices);
      this.isStatsDirty = true;
    }
    if (this.isStatsDirty) {
      this.isStatsDirty = false;
      this.refreshEconomyState(0.2);
      this.events.publishStatsUpdated();
    }
  }

  private pushUndo(cmd: ICityCommand): void {
    this.undoBuffer[this.undoHead] = cmd;
    this.undoHead = (this.undoHead + 1) % this.undoBuffer.length;
    if (this.undoCount < this.undoBuffer.length) {
      this.undoCount++;
    }
  }
}

interface ZoneCellBackup {
  x: number;
  y: number;
  prevZone: number;
  prevPark: boolean;
}

/**
 * Spec 02 §2: Drag-rectangle zone painting command.
 * Skips roads, water, mountains, and existing buildings; stores exact cell backups for Undo.
 */
export class PaintZoneCommand implements ICityCommand {
  private readonly x0: number;
  private readonly y0: number;
  private readonly x1: number;
  private readonly y1: number;
  private readonly targetZone: Zone;
  private backups: ZoneCellBackup[] = [];
  private totalCost = 0;

  constructor(x0: number, y0: number, x1: number, y1: number, zone: ZoneType | null) {
    this.x0 = Math.max(0, Math.min(x0, x1));
    this.y0 = Math.max(0, Math.min(y0, y1));
    this.x1 = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    this.y1 = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
    this.targetZone = zone ? zoneTypeToEnum(zone) : Zone.None;
  }

  static previewCost(grid: CityGrid, x0: number, y0: number, x1: number, y1: number): { validTiles: number; cost: number } {
    const minX = Math.max(0, Math.min(x0, x1));
    const minY = Math.max(0, Math.min(y0, y1));
    const maxX = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    const maxY = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
    let validTiles = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const key = coordToKey(x, y);
        if (
          grid.terrains[key] === Terrain.Grass &&
          (grid.flags[key] & CellFlags.Road) === 0 &&
          grid.buildingIds[key] === 0
        ) {
          validTiles++;
        }
      }
    }
    return { validTiles, cost: validTiles * 10 };
  }

  canExecute(sim: SimulationCore): boolean {
    const preview = PaintZoneCommand.previewCost(sim.grid, this.x0, this.y0, this.x1, this.y1);
    return preview.validTiles > 0;
  }

  execute(sim: SimulationCore): void {
    this.backups = [];
    let changed = 0;
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.terrains[key] !== Terrain.Grass ||
          (sim.grid.flags[key] & CellFlags.Road) !== 0 ||
          sim.grid.buildingIds[key] !== 0
        ) {
          continue;
        }
        const prevZone = sim.grid.zones[key];
        const prevPark = sim.grid.parks.has(key);
        if (prevZone === this.targetZone && !prevPark) continue;

        this.backups.push({ x, y, prevZone, prevPark });
        sim.grid.zones[key] = this.targetZone;
        if (this.targetZone !== Zone.None) {
          sim.grid.parks.delete(key);
        }
        sim.grid.refreshCandidateCell(x, y);
        sim.markZoneDirty(x, y);
        changed++;
      }
    }
    this.totalCost = changed * 10;
    sim.funds -= this.totalCost;
    sim.markStatsDirty();
  }

  undo(sim: SimulationCore): void {
    for (const b of this.backups) {
      const key = coordToKey(b.x, b.y);
      sim.grid.zones[key] = b.prevZone;
      if (b.prevPark) sim.grid.parks.add(key);
      else sim.grid.parks.delete(key);
      sim.grid.refreshCandidateCell(b.x, b.y);
      sim.markZoneDirty(b.x, b.y);
    }
    sim.funds += this.totalCost;
    sim.markStatsDirty();
  }
}

interface RoadCellBackup {
  x: number;
  y: number;
  prevFlags: number;
  prevZone: number;
  prevPark: boolean;
}

/**
 * Spec 02 §5 & §6: Places road tiles (conducting power & water) and updates only tile + 4 neighbors.
 */
export class PlaceRoadCommand implements ICityCommand {
  private readonly x0: number;
  private readonly y0: number;
  private readonly x1: number;
  private readonly y1: number;
  private backups: RoadCellBackup[] = [];
  private cost = 0;

  constructor(x0: number, y0: number, x1: number, y1: number) {
    this.x0 = Math.max(0, Math.min(x0, x1));
    this.y0 = Math.max(0, Math.min(y0, y1));
    this.x1 = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    this.y1 = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
  }

  canExecute(sim: SimulationCore): boolean {
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.terrains[key] === Terrain.Grass &&
          (sim.grid.flags[key] & CellFlags.Road) === 0 &&
          sim.grid.buildingIds[key] === 0
        ) {
          return true;
        }
      }
    }
    return false;
  }

  execute(sim: SimulationCore): void {
    this.backups = [];
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.terrains[key] !== Terrain.Grass ||
          (sim.grid.flags[key] & CellFlags.Road) !== 0 ||
          sim.grid.buildingIds[key] !== 0
        ) {
          continue;
        }
        this.backups.push({
          x,
          y,
          prevFlags: sim.grid.flags[key],
          prevZone: sim.grid.zones[key],
          prevPark: sim.grid.parks.has(key),
        });
        sim.grid.flags[key] |= CellFlags.Road | CellFlags.Power | CellFlags.Water;
        sim.grid.zones[key] = Zone.None;
        sim.grid.parks.delete(key);
        sim.grid.refreshCandidatesAround(x, y);
        sim.grid.updateNeighborBuildingRoadAccess(x, y);

        this.markRoadAndNeighbors(sim, x, y);
        sim.markZoneDirty(x, y);
      }
    }
    this.cost = this.backups.length * 15;
    sim.stats.roadTileCount += this.backups.length;
    sim.funds -= this.cost;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
  }

  undo(sim: SimulationCore): void {
    for (const b of this.backups) {
      const key = coordToKey(b.x, b.y);
      sim.grid.flags[key] = b.prevFlags;
      sim.grid.zones[key] = b.prevZone;
      if (b.prevPark) sim.grid.parks.add(b.x * 1 + b.y * GRID_SIZE);
      sim.grid.refreshCandidatesAround(b.x, b.y);
      sim.grid.updateNeighborBuildingRoadAccess(b.x, b.y);
      this.markRoadAndNeighbors(sim, b.x, b.y);
      sim.markZoneDirty(b.x, b.y);
    }
    sim.stats.roadTileCount = Math.max(0, sim.stats.roadTileCount - this.backups.length);
    sim.funds += this.cost;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
  }

  private markRoadAndNeighbors(sim: SimulationCore, x: number, y: number): void {
    sim.markRoadDirty(x, y);
    sim.markRoadDirty(x, y + 1);
    sim.markRoadDirty(x + 1, y);
    sim.markRoadDirty(x, y - 1);
    sim.markRoadDirty(x - 1, y);
  }
}

export class PlacePowerLineCommand implements ICityCommand {
  private readonly x: number;
  private readonly y: number;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  canExecute(sim: SimulationCore): boolean {
    if (!sim.grid.inBounds(this.x, this.y)) return false;
    const key = coordToKey(this.x, this.y);
    return (
      sim.grid.terrains[key] === Terrain.Grass &&
      (sim.grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) === 0 &&
      sim.grid.buildingIds[key] === 0
    );
  }

  execute(sim: SimulationCore): void {
    const key = coordToKey(this.x, this.y);
    sim.grid.flags[key] |= CellFlags.PowerLine | CellFlags.Power;
    sim.funds -= 5;
    sim.markRoadDirty(this.x, this.y);
    sim.markPowerDirty();
    sim.markStatsDirty();
  }

  undo(sim: SimulationCore): void {
    const key = coordToKey(this.x, this.y);
    sim.grid.flags[key] &= ~(CellFlags.PowerLine | CellFlags.Power);
    sim.funds += 5;
    sim.markRoadDirty(this.x, this.y);
    sim.markPowerDirty();
    sim.markStatsDirty();
  }
}

export class PlaceFacilityCommand implements ICityCommand {
  private placedRecord: BuildingRecord | null = null;
  private readonly x: number;
  private readonly y: number;
  private readonly facilityType: FacilityType;

  constructor(x: number, y: number, facilityType: FacilityType) {
    this.x = x;
    this.y = y;
    this.facilityType = facilityType;
  }

  canExecute(sim: SimulationCore): boolean {
    const spec = FACILITY_CATALOG[this.facilityType];
    if (!sim.grid.canPlaceBuildingFootprint(this.x, this.y, spec.width, spec.depth)) {
      return false;
    }
    if (spec.requiresRoad && !sim.grid.hasFootprintRoadAccess(this.x, this.y, spec.width, spec.depth)) {
      return false;
    }
    return true;
  }

  execute(sim: SimulationCore): void {
    const spec = FACILITY_CATALOG[this.facilityType];
    const zone: ZoneType =
      this.facilityType === 'coalPlant' || this.facilityType === 'windTurbine' || this.facilityType === 'sewagePlant'
        ? 'I'
        : 'C';
    this.placedRecord = sim.grid.addBuilding({
      x: this.x,
      y: this.y,
      width: spec.width,
      depth: spec.depth,
      level: 1,
      zone,
      variant: 0,
      height: spec.height,
      tintHex: spec.tintHex,
      seed: ((this.x * 17 + this.y * 31) % 97) + 1,
      hasPower: true,
      hasWater: true,
      facilityType: this.facilityType,
      overlayState: 0,
    });
    applyBuildingStatsDelta(sim.stats, this.placedRecord, 1, sim.techLevel);
    sim.funds -= spec.cost;
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }

  undo(sim: SimulationCore): void {
    if (!this.placedRecord) return;
    const spec = FACILITY_CATALOG[this.facilityType];
    applyBuildingStatsDelta(sim.stats, this.placedRecord, -1, sim.techLevel);
    sim.grid.removeBuildingById(this.placedRecord.id);
    sim.funds += spec.cost;
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }
}

export class PlaceBuildingCommand implements ICityCommand {
  private placedRecord: BuildingRecord | null = null;
  private readonly x: number;
  private readonly y: number;
  private readonly zone: ZoneType;
  private readonly variant: number;
  private readonly width: number;
  private readonly depth: number;
  private readonly height: number;
  private readonly tintHex: number;
  private readonly seed: number;

  constructor(params: {
    x: number;
    y: number;
    zone: ZoneType;
    width?: number;
    depth?: number;
    variant?: number;
    height?: number;
    tintHex?: number;
    seed?: number;
  }) {
    this.x = params.x;
    this.y = params.y;
    this.zone = params.zone;
    this.width = params.width ?? 1;
    this.depth = params.depth ?? 1;
    const hash = Math.abs(Math.sin(params.x * 12.9898 + params.y * 78.233) * 43758.5453);
    const frac = hash - Math.floor(hash);
    this.variant = params.variant ?? Math.floor(frac * 4);
    this.height = params.height ?? pickHeightForZone(params.zone, frac);
    this.tintHex = params.tintHex ?? pickTintForZone(params.zone, frac);
    this.seed = params.seed ?? Math.round(frac * 10000) / 100;
  }

  canExecute(sim: SimulationCore): boolean {
    return sim.grid.canPlaceBuildingFootprint(this.x, this.y, this.width, this.depth);
  }

  execute(sim: SimulationCore): void {
    this.placedRecord = sim.grid.addBuilding({
      x: this.x,
      y: this.y,
      width: this.width,
      depth: this.depth,
      zone: this.zone,
      variant: this.variant,
      height: this.height,
      tintHex: this.tintHex,
      seed: this.seed,
      hasPower: true,
      overlayState: 0,
    });
    applyBuildingStatsDelta(sim.stats, this.placedRecord, 1, sim.techLevel);
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }

  undo(sim: SimulationCore): void {
    if (!this.placedRecord) return;
    applyBuildingStatsDelta(sim.stats, this.placedRecord, -1, sim.techLevel);
    sim.grid.removeBuildingById(this.placedRecord.id);
    sim.markChunkDirty(getChunkIndex(this.x, this.y));
    sim.markZoneDirty(this.x, this.y);
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }
}

export class BulldozeBuildingCommand implements ICityCommand {
  private removedBuildings: BuildingRecord[] = [];
  private removedRoads: RoadCellBackup[] = [];
  private removedZones: ZoneCellBackup[] = [];
  private readonly x0: number;
  private readonly y0: number;
  private readonly x1: number;
  private readonly y1: number;

  constructor(x0: number, y0: number, x1 = x0, y1 = y0) {
    this.x0 = Math.max(0, Math.min(x0, x1));
    this.y0 = Math.max(0, Math.min(y0, y1));
    this.x1 = Math.min(GRID_SIZE - 1, Math.max(x0, x1));
    this.y1 = Math.min(GRID_SIZE - 1, Math.max(y0, y1));
  }

  canExecute(sim: SimulationCore): boolean {
    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        if (
          sim.grid.buildingIds[key] !== 0 ||
          (sim.grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) !== 0 ||
          sim.grid.zones[key] !== Zone.None
        ) {
          return true;
        }
      }
    }
    return false;
  }

  execute(sim: SimulationCore): void {
    this.removedBuildings = [];
    this.removedRoads = [];
    this.removedZones = [];
    const seenIds = new Set<number>();

    for (let y = this.y0; y <= this.y1; y++) {
      for (let x = this.x0; x <= this.x1; x++) {
        const key = coordToKey(x, y);
        const bId = sim.grid.buildingIds[key];
        if (bId !== 0 && !seenIds.has(bId)) {
          seenIds.add(bId);
          sim.activeFires.delete(bId);
          const removed = sim.grid.removeBuildingById(bId);
          if (removed) {
            applyBuildingStatsDelta(sim.stats, removed, -1, sim.techLevel);
            this.removedBuildings.push(removed);
            sim.markChunkDirty(getChunkIndex(removed.x, removed.y));
          }
        }

        if ((sim.grid.flags[key] & (CellFlags.Road | CellFlags.PowerLine)) !== 0) {
          const wasRoad = (sim.grid.flags[key] & CellFlags.Road) !== 0;
          if (wasRoad) {
            sim.stats.roadTileCount = Math.max(0, sim.stats.roadTileCount - 1);
          }
          this.removedRoads.push({
            x,
            y,
            prevFlags: sim.grid.flags[key],
            prevZone: sim.grid.zones[key],
            prevPark: sim.grid.parks.has(key),
          });
          sim.grid.flags[key] &= ~(CellFlags.Road | CellFlags.PowerLine | CellFlags.Power | CellFlags.Water);
          sim.grid.refreshCandidatesAround(x, y);
          sim.grid.updateNeighborBuildingRoadAccess(x, y);
          sim.markRoadDirty(x, y);
          sim.markRoadDirty(x, y + 1);
          sim.markRoadDirty(x + 1, y);
          sim.markRoadDirty(x, y - 1);
          sim.markRoadDirty(x - 1, y);
        }

        if (sim.grid.zones[key] !== Zone.None) {
          this.removedZones.push({
            x,
            y,
            prevZone: sim.grid.zones[key],
            prevPark: sim.grid.parks.has(key),
          });
          sim.grid.zones[key] = Zone.None;
          sim.grid.refreshCandidateCell(x, y);
          sim.markZoneDirty(x, y);
        }
      }
    }
    sim.funds -= (this.removedBuildings.length + this.removedRoads.length) * 5;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x0, y: this.y0 });
  }

  undo(sim: SimulationCore): void {
    for (const z of this.removedZones) {
      const key = coordToKey(z.x, z.y);
      sim.grid.zones[key] = z.prevZone;
      sim.grid.refreshCandidateCell(z.x, z.y);
      sim.markZoneDirty(z.x, z.y);
    }
    for (const r of this.removedRoads) {
      const key = coordToKey(r.x, r.y);
      sim.grid.flags[key] = r.prevFlags;
      if ((r.prevFlags & CellFlags.Road) !== 0) {
        sim.stats.roadTileCount++;
      }
      sim.grid.refreshCandidatesAround(r.x, r.y);
      sim.grid.updateNeighborBuildingRoadAccess(r.x, r.y);
      sim.markRoadDirty(r.x, r.y);
      sim.markRoadDirty(r.x, r.y + 1);
      sim.markRoadDirty(r.x + 1, r.y);
      sim.markRoadDirty(r.x, r.y - 1);
      sim.markRoadDirty(r.x - 1, r.y);
    }
    for (const b of this.removedBuildings) {
      const restored = sim.grid.addBuilding(b);
      applyBuildingStatsDelta(sim.stats, restored, 1, sim.techLevel);
      sim.markChunkDirty(getChunkIndex(b.x, b.y));
    }
    sim.funds += (this.removedBuildings.length + this.removedRoads.length) * 5;
    sim.markAllUtilitiesDirty();
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x0, y: this.y0 });
  }
}

export class TogglePowerCommand implements ICityCommand {
  private readonly x: number;
  private readonly y: number;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }

  canExecute(sim: SimulationCore): boolean {
    return sim.grid.getBuildingAt(this.x, this.y) !== undefined;
  }

  execute(sim: SimulationCore): void {
    const b = sim.grid.getBuildingAt(this.x, this.y);
    if (!b) return;
    b.hasPower = !b.hasPower;
    sim.markChunkDirty(getChunkIndex(b.x, b.y));
    sim.markStatsDirty();
    sim.events.publishCellChanged({ x: this.x, y: this.y });
  }

  undo(sim: SimulationCore): void {
    this.execute(sim);
  }
}

const RES_TINTS = [0xd97757, 0xc26d53, 0x8d99ae, 0xe09f67, 0x6b9080, 0xbc6c25];
const COM_TINTS = [0x38bdf8, 0x0284c7, 0x64748b, 0x818cf8, 0x2dd4bf, 0x475569];
const IND_TINTS = [0x94a3b8, 0xd97706, 0x78716c, 0xb45309, 0x57534e];

export function pickTintForZone(zone: ZoneType, frac: number): number {
  const palette = zone === 'R' ? RES_TINTS : zone === 'C' ? COM_TINTS : IND_TINTS;
  const idx = Math.min(palette.length - 1, Math.floor(frac * palette.length));
  return palette[idx];
}

export function pickHeightForZone(zone: ZoneType, frac: number): number {
  if (zone === 'C') return 2.2 + frac * 4.4;
  if (zone === 'R') return 1.1 + frac * 2.0;
  return 0.85 + frac * 1.1;
}

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds the 128x128 city map (64 chunks of 16x16) with river, mountain ridge,
 * autotiled roads, pre-zoned expansion avenues, land-value gradients, and 500 buildings
 * (including landmark 2x2 & 3x3 downtown towers!).
 */
export function createInitialCityGrid(targetBuildings = 500): CityGrid {
  const grid = new CityGrid();
  const rng = createRng(20260412);

  // 1. Winding river along the southern waterfront
  for (let x = 0; x < GRID_SIZE; x++) {
    const riverCenter = 90 + Math.round(Math.sin(x * 0.065) * 5 + Math.cos(x * 0.03) * 3);
    for (let y = riverCenter; y < GRID_SIZE; y++) {
      grid.setTerrain(x, y, 'water');
    }
  }

  // 2. Land Value gradient (high near downtown core & waterfront)
  const coreX = 64;
  const coreY = 58;
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const key = coordToKey(x, y);
      const distCore = Math.hypot(x - coreX, y - coreY);
      const lv = Math.max(40, Math.min(240, Math.round(215 - distCore * 3.2)));
      grid.landValue[key] = lv;
    }
  }

  // 3. Road grid every 6 tiles (5x5 city blocks)
  const majorRoadsX = new Set<number>();
  const majorRoadsY = new Set<number>();
  for (let i = 10; i < GRID_SIZE - 8; i += 6) {
    majorRoadsX.add(i);
    if (i < 88) majorRoadsY.add(i);
  }

  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      if (grid.getTerrainEnum(x, y) === Terrain.Water) continue;
      if (majorRoadsX.has(x) || majorRoadsY.has(y)) {
        grid.setTerrain(x, y, 'road');
      }
    }
  }

  // 4. Landmark 3x3 & 2x2 downtown skyscrapers + Starter Power, Water & Civic Services
  let placed = 0;
  const megaLots: Array<{ x: number; y: number; w: number; d: number; z: ZoneType; h: number }> = [
    { x: 59, y: 53, w: 3, d: 3, z: 'C', h: 7.4 },
    { x: 65, y: 53, w: 2, d: 2, z: 'C', h: 6.2 },
    { x: 59, y: 59, w: 2, d: 2, z: 'C', h: 5.8 },
    { x: 65, y: 59, w: 3, d: 3, z: 'C', h: 6.9 },
  ];
  for (const lot of megaLots) {
    if (grid.canPlaceBuildingFootprint(lot.x, lot.y, lot.w, lot.d)) {
      grid.addBuilding({
        x: lot.x,
        y: lot.y,
        width: lot.w,
        depth: lot.d,
        level: lot.w,
        zone: lot.z,
        variant: 0,
        height: lot.h,
        tintHex: 0x38bdf8,
        seed: Math.round(rng() * 10000) / 100,
        hasPower: true,
        overlayState: 0,
      });
      placed++;
    }
  }

  const starterFacilities: Array<{ x: number; y: number; type: FacilityType }> = [
    // Power (3x Coal = 600MW + 2x Wind = 40MW => 640MW total)
    { x: 95, y: 71, type: 'coalPlant' },
    { x: 89, y: 71, type: 'coalPlant' },
    { x: 89, y: 41, type: 'coalPlant' },
    { x: 41, y: 29, type: 'windTurbine' },
    { x: 47, y: 29, type: 'windTurbine' },
    // Water Pumps (4x140 = 560 kL) & Sewage Plants (3x120 = 360 kL)
    { x: 41, y: 77, type: 'waterPump' },
    { x: 65, y: 77, type: 'waterPump' },
    { x: 53, y: 41, type: 'waterPump' },
    { x: 77, y: 41, type: 'waterPump' },
    { x: 47, y: 77, type: 'sewagePlant' },
    { x: 77, y: 77, type: 'sewagePlant' },
    { x: 95, y: 77, type: 'sewagePlant' },
    // Public Services (Fire, Police, Hospital, School)
    { x: 47, y: 53, type: 'fireStation' },
    { x: 71, y: 53, type: 'fireStation' },
    { x: 53, y: 53, type: 'policeStation' },
    { x: 71, y: 65, type: 'policeStation' },
    { x: 53, y: 65, type: 'hospital' },
    { x: 47, y: 65, type: 'school' },
    { x: 71, y: 47, type: 'school' },
  ];
  for (const fac of starterFacilities) {
    const spec = FACILITY_CATALOG[fac.type];
    if (grid.canPlaceBuildingFootprint(fac.x, fac.y, spec.width, spec.depth)) {
      const zone: ZoneType =
        fac.type === 'coalPlant' || fac.type === 'windTurbine' || fac.type === 'sewagePlant' ? 'I' : 'C';
      grid.addBuilding({
        x: fac.x,
        y: fac.y,
        width: spec.width,
        depth: spec.depth,
        level: 1,
        zone,
        variant: 0,
        height: spec.height,
        tintHex: spec.tintHex,
        seed: Math.round(rng() * 10000) / 100,
        hasPower: true,
        hasWater: true,
        facilityType: fac.type,
        overlayState: 0,
      });
      placed++;
    }
  }

  // 5. Collect remaining buildable slots sorted around downtown core
  const candidateSlots: { x: number; y: number; dist: number }[] = [];
  for (let y = 12; y < 86; y++) {
    for (let x = 14; x < 114; x++) {
      if (grid.getTerrain(x, y) !== 'land') continue;
      if (grid.getBuildingAt(x, y)) continue;
      const dist = Math.hypot(x - coreX, y - coreY);
      if (dist <= 46) {
        candidateSlots.push({ x, y, dist });
      }
    }
  }

  candidateSlots.sort((a, b) => a.dist - b.dist + (rng() - 0.5) * 8);

  const isConnectedToStarterGrid = (x: number, y: number): boolean => {
    return (
      grid.isRoad(x, y + 1) ||
      grid.isRoad(x + 1, y) ||
      grid.isRoad(x, y - 1) ||
      grid.isRoad(x - 1, y) ||
      grid.getBuildingAt(x, y + 1) !== undefined ||
      grid.getBuildingAt(x + 1, y) !== undefined ||
      grid.getBuildingAt(x, y - 1) !== undefined ||
      grid.getBuildingAt(x - 1, y) !== undefined
    );
  };

  let remainingSlots = candidateSlots;
  for (let pass = 0; pass < 4 && placed < targetBuildings && remainingSlots.length > 0; pass++) {
    const deferred: { x: number; y: number; dist: number }[] = [];
    for (let i = 0; i < remainingSlots.length && placed < targetBuildings; i++) {
      const slot = remainingSlots[i];
      if (grid.getTerrain(slot.x, slot.y) !== 'land' || grid.getBuildingAt(slot.x, slot.y)) continue;

      if (pass === 0 && rng() < 0.16) {
        grid.setTerrain(slot.x, slot.y, 'park');
        continue;
      }

      if (!isConnectedToStarterGrid(slot.x, slot.y)) {
        deferred.push(slot);
        continue;
      }

      let zone: ZoneType;
      if (slot.dist < 13) {
        zone = rng() < 0.26 ? 'C' : 'R';
      } else if (slot.x >= 76 || slot.y >= 68) {
        zone = rng() < 0.55 ? 'I' : 'R';
      } else if (slot.dist < 28) {
        const p = rng();
        zone = p < 0.16 ? 'C' : p < 0.72 ? 'R' : 'I';
      } else {
        zone = rng() < 0.72 ? 'R' : 'I';
      }

      const r1 = rng();
      const r2 = rng();
      const coreBonus = Math.max(0, 1 - slot.dist / 26);
      const baseHeight = pickHeightForZone(zone, r1);
      const height = zone === 'C' ? baseHeight + coreBonus * 2.5 : baseHeight;

      grid.addBuilding({
        x: slot.x,
        y: slot.y,
        width: 1,
        depth: 1,
        level: 1,
        zone,
        variant: Math.floor(r2 * 4),
        height,
        tintHex: pickTintForZone(zone, rng()),
        seed: Math.round(rng() * 10000) / 100,
        hasPower: true,
        overlayState: 0,
      });
      placed++;
    }
    remainingSlots = deferred;
  }

  // 6. Add a few ready-to-grow empty zoned blocks along the outer avenues so Auto Growth works right away!
  for (let y = 23; y <= 27; y++) {
    for (let x = 23; x <= 27; x++) {
      const key = coordToKey(x, y);
      if (grid.terrains[key] === Terrain.Grass && !grid.isRoad(x, y) && grid.buildingIds[key] === 0) {
        grid.zones[key] = Zone.Residential;
        grid.refreshCandidateCell(x, y);
      }
    }
  }
  for (let y = 71; y <= 75; y++) {
    for (let x = 71; x <= 75; x++) {
      const key = coordToKey(x, y);
      if (grid.terrains[key] === Terrain.Grass && !grid.isRoad(x, y) && grid.buildingIds[key] === 0) {
        grid.zones[key] = Zone.Commercial;
        grid.refreshCandidateCell(x, y);
      }
    }
  }

  // 7. Trees, Streetlights & Vehicles
  const treeTints = [0x3f7d44, 0x4b8f4c, 0x2f6b3a, 0x5c9e52];
  for (let y = 8; y < 86; y += 2) {
    for (let x = 8; x < GRID_SIZE - 8; x += 2) {
      const t = grid.getTerrain(x, y);
      if ((t === 'park' || (t === 'land' && !grid.getBuildingAt(x, y))) && rng() < 0.30) {
        if (grid.trees.length < 380) {
          grid.trees.push({
            x: x + (rng() - 0.5) * 0.35,
            y: y + (rng() - 0.5) * 0.35,
            scale: 0.85 + rng() * 0.3,
            tintHex: treeTints[Math.floor(rng() * treeTints.length)],
            seed: rng() * 100,
          });
        }
      }
    }
  }

  for (const rx of majorRoadsX) {
    if (rx < 24 || rx > 104) continue;
    for (let y = 20; y < 84; y += 6) {
      if (grid.isRoad(rx, y) && !majorRoadsY.has(y)) {
        grid.streetLights.push({ x: rx + 0.44, y, facingX: -1, facingY: 0 });
      }
    }
  }

  const carTints = [0xe2e8f0, 0xf59e0b, 0xef4444, 0x38bdf8, 0x94a3b8];
  let carId = 1;
  for (const ry of majorRoadsY) {
    if (ry < 22 || ry > 84) continue;
    for (let k = 0; k < 3; k++) {
      grid.vehicles.push({
        id: carId++,
        axis: 'x',
        laneCoord: ry + (k % 2 === 0 ? 0.18 : -0.18),
        pos: 14 + rng() * 92,
        dir: k % 2 === 0 ? 1 : -1,
        speed: 3.2 + rng() * 2.2,
        tintHex: carTints[Math.floor(rng() * carTints.length)],
      });
    }
  }
  for (const rx of majorRoadsX) {
    if (rx < 22 || rx > 104) continue;
    for (let k = 0; k < 2; k++) {
      grid.vehicles.push({
        id: carId++,
        axis: 'y',
        laneCoord: rx + (k % 2 === 0 ? 0.18 : -0.18),
        pos: 16 + rng() * 68,
        dir: k % 2 === 0 ? 1 : -1,
        speed: 2.8 + rng() * 2.0,
        tintHex: carTints[Math.floor(rng() * carTints.length)],
      });
    }
  }

  return grid;
}
