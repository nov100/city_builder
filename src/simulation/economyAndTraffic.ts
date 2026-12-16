import type { BuildingRecord, CityGrid } from './core';
import { BuildingState, CellFlags, GRID_SIZE, Terrain, coordToKey } from './core';
import {
  FACILITY_CATALOG,
  UtilityScratchBuffers,
  getAdjacentRoadKeys,
} from './utilitiesAndServices';

export interface TaxRates {
  R: number; // percentage e.g. 9
  C: number;
  I: number;
}

export interface CityEconomyStats {
  totalPopulation: number;
  availableWorkers: number;
  totalJobs: number;
  commercialCapacity: number;
  industrialCapacity: number;
  goodsProduced: number;
  goodsDemanded: number;
  retailFulfillment: number; // 0..1
  happiness: number; // 0..1
  staffRatio: number; // 0..1
  taxIncome: number;
  upkeepCost: number;
  netIncome: number;
  activeFactoryOutputSum: number;
  totalPropertyValueR: number;
  totalPropertyValueC: number;
  totalPropertyValueI: number;
  roadTileCount: number;
  serviceFacilityCount: number;
  powerPlantCount: number;
  waterPumpCount: number;
  sewagePlantCount: number;
}

export interface UpgradeThresholds {
  minLandValue: number;
  maxPollution: number;
  maxCrime: number;
  maxTraffic: number;
}

export const UPGRADE_THRESHOLDS: Record<2 | 3, UpgradeThresholds> = {
  2: { minLandValue: 90, maxPollution: 100, maxCrime: 120, maxTraffic: 200 },
  3: { minLandValue: 160, maxPollution: 60, maxCrime: 80, maxTraffic: 160 },
};

export const CONSTRUCTION_DURATION_SEC = 10;
export const ABANDON_GRACE_SEC = 60;
export const SIM_CYCLE_SECONDS = 30;
export const SIM_TICK_SECONDS = 2;
export const TRAFFIC_RECALC_COOLDOWN_SEC = 5;

export function createEmptyCityStats(): CityEconomyStats {
  return {
    totalPopulation: 0,
    availableWorkers: 0,
    totalJobs: 0,
    commercialCapacity: 0,
    industrialCapacity: 0,
    goodsProduced: 0,
    goodsDemanded: 0,
    retailFulfillment: 1,
    happiness: 0.72,
    staffRatio: 1,
    taxIncome: 0,
    upkeepCost: 0,
    netIncome: 0,
    activeFactoryOutputSum: 0,
    totalPropertyValueR: 0,
    totalPropertyValueC: 0,
    totalPropertyValueI: 0,
    roadTileCount: 0,
    serviceFacilityCount: 0,
    powerPlantCount: 0,
    waterPumpCount: 0,
    sewagePlantCount: 0,
  };
}

export function getBuildingPropertyValue(b: BuildingRecord): number {
  const area = b.width * b.depth;
  const base = b.zone === 'C' ? 140 : b.zone === 'I' ? 120 : 100;
  return area * b.level * base;
}

export function getFactoryRawOutput(b: BuildingRecord, techLevel = 1): number {
  if (b.facilityType || b.zone !== 'I') return 0;
  if (b.state !== BuildingState.Active) return 0;
  if (!b.hasPower || !b.hasWater) return 0;
  const area = b.width * b.depth;
  const baseOutput = 18 * area;
  const levelMultiplier = 1 + (b.level - 1) * 0.65;
  return baseOutput * levelMultiplier * techLevel;
}

/**
 * Incrementally adjusts CityEconomyStats by +1 (sign = 1) or -1 (sign = -1)
 * when a single building is added, removed, upgraded, or changes active state.
 */
export function applyBuildingStatsDelta(
  stats: CityEconomyStats,
  b: BuildingRecord,
  sign: 1 | -1,
  techLevel = 1,
): void {
  if (b.facilityType) {
    if (b.state !== BuildingState.Ruined) {
      if (b.facilityType === 'coalPlant' || b.facilityType === 'windTurbine') {
        stats.powerPlantCount = Math.max(0, stats.powerPlantCount + sign);
      } else if (b.facilityType === 'waterPump') {
        stats.waterPumpCount = Math.max(0, stats.waterPumpCount + sign);
      } else if (b.facilityType === 'sewagePlant') {
        stats.sewagePlantCount = Math.max(0, stats.sewagePlantCount + sign);
      } else {
        stats.serviceFacilityCount = Math.max(0, stats.serviceFacilityCount + sign);
      }
    }
    return;
  }

  if (b.state === BuildingState.Abandoned || b.state === BuildingState.Ruined) {
    return;
  }

  const val = getBuildingPropertyValue(b);
  if (b.zone === 'R') {
    stats.totalPopulation = Math.max(0, stats.totalPopulation + sign * b.residents);
    stats.totalPropertyValueR = Math.max(0, stats.totalPropertyValueR + sign * val);
  } else if (b.zone === 'C') {
    stats.totalJobs = Math.max(0, stats.totalJobs + sign * b.jobs);
    stats.commercialCapacity = Math.max(0, stats.commercialCapacity + sign * b.jobs);
    stats.totalPropertyValueC = Math.max(0, stats.totalPropertyValueC + sign * val);
  } else {
    stats.totalJobs = Math.max(0, stats.totalJobs + sign * b.jobs);
    stats.industrialCapacity = Math.max(0, stats.industrialCapacity + sign * b.jobs);
    stats.totalPropertyValueI = Math.max(0, stats.totalPropertyValueI + sign * val);
    const rawOut = getFactoryRawOutput(b, techLevel);
    stats.activeFactoryOutputSum = Math.max(0, stats.activeFactoryOutputSum + sign * rawOut);
  }
}

/**
 * Rebuilds stats once from scratch (used on initial world load or after bulk utility power/water shifts).
 */
export function rebuildCityStatsFromGrid(grid: CityGrid, techLevel = 1): CityEconomyStats {
  const stats = createEmptyCityStats();
  for (let i = 0; i < grid.cellCount; i++) {
    if ((grid.flags[i] & CellFlags.Road) !== 0) {
      stats.roadTileCount++;
    }
  }
  for (const b of grid.buildingsById.values()) {
    applyBuildingStatsDelta(stats, b, 1, techLevel);
  }
  deriveEconomyAggregates(stats);
  return stats;
}

export function deriveEconomyAggregates(stats: CityEconomyStats): void {
  stats.availableWorkers = stats.totalPopulation * 0.55;
  stats.staffRatio =
    stats.totalJobs <= 0
      ? 1
      : Math.min(1, stats.availableWorkers / Math.max(1, stats.totalJobs));
  stats.goodsProduced = stats.activeFactoryOutputSum * stats.staffRatio;
  stats.goodsDemanded = stats.totalPopulation * 0.45 + stats.commercialCapacity * 0.4;
  stats.retailFulfillment =
    stats.goodsDemanded <= 0
      ? 1
      : Math.min(1, stats.goodsProduced / Math.max(1, stats.goodsDemanded));
}

export function ratioSigned(a: number, b: number): number {
  return (a - b) / Math.max(1, a + b);
}

/**
 * Spec 04 §4: Piecewise tax penalty
 * taxPenalty(t) = (t - 9) * 5         if t <= 12
 *               = 15 + (t - 12) * 30  if t > 12
 */
export function computeTaxPenalty(taxRate: number): number {
  if (taxRate <= 12) {
    return (taxRate - 9) * 5;
  }
  return 15 + (taxRate - 12) * 30;
}

/**
 * Computes city happiness in [0, 1] from tax rates, average pollution, services, and employment.
 */
export function computeCityHappiness(
  grid: CityGrid,
  stats: CityEconomyStats,
  taxes: TaxRates,
): number {
  let resCount = 0;
  let polSum = 0;
  let svcSum = 0;

  for (const b of grid.buildingsById.values()) {
    if (b.facilityType || b.state === BuildingState.Ruined || b.state === BuildingState.Abandoned) continue;
    if (b.zone === 'R') {
      const idx = coordToKey(b.x, b.y);
      polSum += grid.pollution[idx];
      svcSum +=
        (grid.fireCoverage[idx] +
          grid.policeCoverage[idx] +
          grid.healthCoverage[idx] +
          grid.educationCoverage[idx]) *
        0.25;
      resCount++;
    }
  }

  const avgPollution = resCount > 0 ? polSum / resCount : 0;
  const avgServices = resCount > 0 ? svcSum / resCount : 120;
  const avgTax = (taxes.R + taxes.C + taxes.I) / 3;

  const unemployment =
    stats.availableWorkers > 0
      ? Math.max(0, 1 - stats.totalJobs / Math.max(1, stats.availableWorkers))
      : 0;

  const base = 0.68;
  const serviceBoost = Math.min(0.22, (avgServices / 220) * 0.22);
  const pollutionPenalty = Math.min(0.32, (avgPollution / 200) * 0.32);
  const taxEffect = Math.max(-0.35, Math.min(0.14, (9 - avgTax) * 0.028));
  const unemploymentPenalty = Math.min(0.25, unemployment * 0.25);

  const raw = base + serviceBoost + taxEffect - pollutionPenalty - unemploymentPenalty;
  if (!Number.isFinite(raw)) return 0.5;
  return Math.max(0, Math.min(1, raw));
}

export interface DemandTargets {
  R: number;
  C: number;
  I: number;
}

/**
 * Spec 04 §4: RCI Demand targets clamped to [-100, 100].
 * Empty city returns R > 0 thanks to the +10 baseline attraction.
 */
export function computeTargetRciDemand(
  stats: CityEconomyStats,
  taxes: TaxRates,
): DemandTargets {
  const rRaw =
    100 * ratioSigned(stats.totalJobs, stats.availableWorkers) +
    30 * (stats.happiness - 0.5) +
    10 -
    computeTaxPenalty(taxes.R);

  const cRaw =
    100 * ratioSigned(stats.totalPopulation * 0.3, stats.commercialCapacity) -
    computeTaxPenalty(taxes.C);

  const iRaw =
    70 * ratioSigned(stats.goodsDemanded, stats.goodsProduced) +
    30 * ratioSigned(stats.availableWorkers, stats.totalJobs) -
    computeTaxPenalty(taxes.I);

  const clampDemand = (v: number) =>
    Number.isFinite(v) ? Math.max(-100, Math.min(100, v)) : 0;

  return {
    R: clampDemand(rRaw),
    C: clampDemand(cRaw),
    I: clampDemand(iRaw),
  };
}

/**
 * Spec 04 §5: Tax revenue minus road, service, and power/water upkeep.
 */
export function computeBudgetCycle(
  grid: CityGrid,
  stats: CityEconomyStats,
  taxes: TaxRates,
  serviceBudgetPct: number,
): { taxIncome: number; upkeepCost: number; netIncome: number } {
  const taxIncome = Math.round(
    (stats.totalPropertyValueR * (taxes.R / 100) +
      stats.totalPropertyValueC * (taxes.C / 100) +
      stats.totalPropertyValueI * (taxes.I / 100)) *
      0.085,
  );

  let serviceUpkeep = 0;
  let utilityUpkeep = 0;
  for (const b of grid.buildingsById.values()) {
    if (!b.facilityType || b.state === BuildingState.Ruined) continue;
    const spec = FACILITY_CATALOG[b.facilityType];
    if (
      b.facilityType === 'coalPlant' ||
      b.facilityType === 'windTurbine' ||
      b.facilityType === 'waterPump' ||
      b.facilityType === 'sewagePlant'
    ) {
      utilityUpkeep += Math.round(spec.cost * 0.022);
    } else {
      serviceUpkeep += Math.round(spec.cost * 0.028 * (serviceBudgetPct / 100));
    }
  }

  const roadUpkeep = Math.round(stats.roadTileCount * 0.05);
  const upkeepCost = roadUpkeep + serviceUpkeep + utilityUpkeep;
  const netIncome = taxIncome - upkeepCost;

  return { taxIncome, upkeepCost, netIncome };
}

/**
 * Checks whether an active zone building qualifies for upgrade to nextLevel (2 or 3).
 * Spec 04 §7:
 * - Power + Water + Road required
 * - landValue >= 90 (L2) / >= 160 (L3)
 * - pollution (R/C only) < 100 (L2) / < 60 (L3)
 * - crime < 120 (L2) / < 80 (L3)
 * - traffic < 200 (L2) / < 160 (L3)
 */
export function canBuildingUpgrade(
  grid: CityGrid,
  b: BuildingRecord,
  nextLevel: 2 | 3,
  demandValue: number,
): boolean {
  if (b.facilityType || b.state !== BuildingState.Active) return false;
  if (!b.hasPower || !b.hasWater || !b.hasRoadAccess) return false;
  if (demandValue <= 0) return false;

  const th = UPGRADE_THRESHOLDS[nextLevel];
  const idx = coordToKey(b.x, b.y);

  if (grid.landValue[idx] < th.minLandValue) return false;
  if (b.zone !== 'I' && grid.pollution[idx] >= th.maxPollution) return false;
  if (grid.crime[idx] >= th.maxCrime) return false;

  // Check peak adjacent road traffic (0..255)
  const adjRoads = getAdjacentRoadKeys(grid, b);
  let maxTraffic = 0;
  for (let i = 0; i < adjRoads.length; i++) {
    const t = grid.traffic[adjRoads[i]];
    if (t > maxTraffic) maxTraffic = t;
  }
  if (maxTraffic >= th.maxTraffic) return false;

  return true;
}

/**
 * Spec 04 §8: Multi-source BFS from job zones (C & I) across road network to compute
 * road load = adjacent residents/jobs + commuter pass-through R -> C/I traffic,
 * normalized cleanly to Uint8Array [0..255].
 */
export function recalculateTrafficGrid(
  grid: CityGrid,
  scratch: UtilityScratchBuffers,
): number {
  const size = grid.size;
  grid.traffic.fill(0);
  scratch.visited.fill(0);
  scratch.dist.fill(-1);
  scratch.parentRoad.fill(-1);

  const loadAccum = scratch.trafficLoadAccum;
  loadAccum.fill(0);

  let head = 0;
  let tail = 0;
  let roadCount = 0;

  // 1. Add local road load from adjacent buildings & seed BFS from C/I job-adjacent roads
  for (const b of grid.buildingsById.values()) {
    if (b.state === BuildingState.Ruined || b.state === BuildingState.Abandoned) continue;
    const adj = getAdjacentRoadKeys(grid, b);
    if (adj.length === 0) continue;

    const localWeight = b.facilityType
      ? 4
      : b.zone === 'R'
        ? b.residents * 0.45
        : b.jobs * 0.55;

    const perRoad = localWeight / adj.length;
    for (let i = 0; i < adj.length; i++) {
      loadAccum[adj[i]] += perRoad;
    }

    if (!b.facilityType && (b.zone === 'C' || b.zone === 'I')) {
      for (let i = 0; i < adj.length; i++) {
        const rk = adj[i];
        if (!scratch.visited[rk]) {
          scratch.visited[rk] = 1;
          scratch.dist[rk] = 0;
          scratch.parentRoad[rk] = -1;
          scratch.queue[tail++] = rk;
        }
      }
    }
  }

  const dx4 = [0, 1, 0, -1];
  const dy4 = [1, 0, -1, 0];

  // 2. Multi-source BFS outward across roads up to 48 tiles
  while (head < tail) {
    const roadIdx = scratch.queue[head++];
    roadCount++;
    const d = scratch.dist[roadIdx];
    if (d >= 48) continue;

    const rx = roadIdx % size;
    const ry = (roadIdx - rx) / size;
    for (let dir = 0; dir < 4; dir++) {
      const nx = rx + dx4[dir];
      const ny = ry + dy4[dir];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const nIdx = ny * size + nx;
      if ((grid.flags[nIdx] & CellFlags.Road) !== 0 && !scratch.visited[nIdx]) {
        scratch.visited[nIdx] = 1;
        scratch.dist[nIdx] = d + 1;
        scratch.parentRoad[nIdx] = roadIdx;
        scratch.queue[tail++] = nIdx;
      }
    }
  }

  // 3. Trace R commuters back along shortest path to C/I job sources
  for (const b of grid.buildingsById.values()) {
    if (b.facilityType || b.zone !== 'R') continue;
    if (b.state === BuildingState.Ruined || b.state === BuildingState.Abandoned) continue;
    const adj = getAdjacentRoadKeys(grid, b);
    if (adj.length === 0) continue;

    let bestRoad = -1;
    let bestDist = 9999;
    for (let i = 0; i < adj.length; i++) {
      const rk = adj[i];
      const d = scratch.dist[rk];
      if (d >= 0 && d < bestDist) {
        bestDist = d;
        bestRoad = rk;
      }
    }
    if (bestRoad === -1) continue;

    const commuterFlow = Math.max(1, b.residents * 0.25);
    let cur = bestRoad;
    let steps = 0;
    while (cur !== -1 && steps < 48) {
      loadAccum[cur] += commuterFlow;
      cur = scratch.parentRoad[cur];
      steps++;
    }
  }

  // 4. Normalize road loads into 0..255 Uint8Array
  let totalTrafficSum = 0;
  let activeRoads = 0;
  for (let i = 0; i < grid.cellCount; i++) {
    if ((grid.flags[i] & CellFlags.Road) === 0) continue;
    activeRoads++;
    const raw = loadAccum[i];
    // Soft saturation curve so 120 raw load ~ 140/255, 260 raw ~ 225/255
    const norm = raw <= 0 ? 0 : Math.min(255, Math.round((raw / (raw + 95)) * 255));
    grid.traffic[i] = norm;
    totalTrafficSum += norm;
  }

  void Terrain.Grass; // Keep explicit Terrain usage check clean
  return activeRoads > 0 ? Math.round(totalTrafficSum / activeRoads) : roadCount;
}
