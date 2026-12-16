import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BuildingState,
  CityGrid,
  PlaceBuildingCommand,
  PlaceFacilityCommand,
  PlaceRoadCommand,
  SimulationCore,
  coordToKey,
} from './core';
import {
  computeTaxPenalty,
  rebuildCityStatsFromGrid,
} from './economyAndTraffic';

test('empty city has R demand > 0 thanks to baseline attraction', () => {
  const sim = new SimulationCore(new CityGrid());
  assert.equal(sim.stats.totalPopulation, 0);
  assert.equal(sim.stats.totalJobs, 0);
  assert.ok(sim.demand.R > 0, `Expected empty city R demand > 0, got ${sim.demand.R}`);
});

test('tax rate 20% causes R/C/I demand to drop sharply', () => {
  const sim = new SimulationCore(); // 500-building city
  const baselineR = sim.demand.R;
  const baselineC = sim.demand.C;
  const baselineI = sim.demand.I;

  assert.equal(computeTaxPenalty(9), 0);
  assert.equal(computeTaxPenalty(20), 15 + (20 - 12) * 30);

  sim.setTaxRate('R', 20);
  sim.setTaxRate('C', 20);
  sim.setTaxRate('I', 20);

  // Advance several economy ticks so demand lerp converges
  sim.autoGrowthEnabled = false;
  for (let i = 0; i < 15; i++) {
    sim.tick(2);
  }

  assert.ok(sim.demand.R < baselineR - 40, `Expected R demand drop: ${baselineR} -> ${sim.demand.R}`);
  assert.ok(sim.demand.C < baselineC - 40, `Expected C demand drop: ${baselineC} -> ${sim.demand.C}`);
  assert.ok(sim.demand.I < baselineI - 40, `Expected I demand drop: ${baselineI} -> ${sim.demand.I}`);
  assert.ok(sim.demand.R < -30);
});

test('1-hour accelerated simulation (3600s) remains finite with no NaN or wild oscillation', () => {
  const sim = new SimulationCore();
  sim.fireCheckIntervalSec = 60;

  let prevR = sim.demand.R;
  let maxSingleStepJump = 0;

  // Simulate 1800 steps x 2s = 3600s (1 hour)
  for (let step = 0; step < 1800; step++) {
    sim.tick(2);
    sim.flushEndOfFrame();

    assert.equal(Number.isFinite(sim.demand.R), true);
    assert.equal(Number.isFinite(sim.demand.C), true);
    assert.equal(Number.isFinite(sim.demand.I), true);
    assert.equal(Number.isFinite(sim.stats.happiness), true);
    assert.equal(Number.isFinite(sim.funds), true);
    assert.equal(Number.isFinite(sim.stats.totalPopulation), true);

    assert.ok(sim.demand.R >= -100 && sim.demand.R <= 100);
    assert.ok(sim.demand.C >= -100 && sim.demand.C <= 100);
    assert.ok(sim.demand.I >= -100 && sim.demand.I <= 100);
    assert.ok(sim.stats.happiness >= 0 && sim.stats.happiness <= 1);

    if (step > 30) {
      const jump = Math.abs(sim.demand.R - prevR);
      if (jump > maxSingleStepJump) maxSingleStepJump = jump;
    }
    prevR = sim.demand.R;
  }

  assert.ok(maxSingleStepJump < 25, `Expected smooth demand without wild oscillation, max jump=${maxSingleStepJump}`);
});

test('incremental stats match full grid rebuild after building/road changes', () => {
  const sim = new SimulationCore();
  const rebuiltInitial = rebuildCityStatsFromGrid(sim.grid, sim.techLevel);
  assert.equal(sim.stats.totalPopulation, rebuiltInitial.totalPopulation);
  assert.equal(sim.stats.totalJobs, rebuiltInitial.totalJobs);
  assert.equal(sim.stats.roadTileCount, rebuiltInitial.roadTileCount);

  sim.enqueueCommand(new PlaceRoadCommand(10, 88, 12, 88));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 11, y: 87, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  const rebuiltAfter = rebuildCityStatsFromGrid(sim.grid, sim.techLevel);
  assert.equal(sim.stats.totalPopulation, rebuiltAfter.totalPopulation);
  assert.equal(sim.stats.totalJobs, rebuiltAfter.totalJobs);
  assert.equal(sim.stats.roadTileCount, rebuiltAfter.roadTileCount);
});

test('60-second abandonment grace period & 10-second construction upgrade', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.autoGrowthEnabled = false;

  // Road + Power + Water + Hospital + School so landValue >= 90 and services cover (20,21)
  sim.enqueueCommand(new PlaceRoadCommand(18, 20, 28, 20));
  sim.enqueueCommand(new PlaceFacilityCommand(18, 21, 'windTurbine'));
  sim.enqueueCommand(new PlaceFacilityCommand(19, 21, 'waterPump'));
  sim.enqueueCommand(new PlaceFacilityCommand(22, 21, 'hospital'));
  sim.enqueueCommand(new PlaceFacilityCommand(24, 21, 'school'));
  sim.enqueueCommand(new PlaceFacilityCommand(25, 21, 'policeStation'));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 20, y: 21, zone: 'R' }));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 21, y: 21, width: 2, depth: 1, zone: 'C' }));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 26, y: 21, width: 2, depth: 1, zone: 'I' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  const b = grid.getBuildingAt(20, 21)!;
  assert.equal(b.level, 1);
  assert.equal(b.hasPower, true);
  assert.equal(b.hasWater, true);
  assert.ok(grid.landValue[coordToKey(20, 21)] >= 90);

  // Trigger round-robin ticks until building enters Constructing state
  for (let i = 0; i < 20 && b.state === BuildingState.Active; i++) {
    sim.tick(2);
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Constructing);

  // Advance 10s construction duration -> upgrades to Level 2 Active
  for (let i = 0; i < 6; i++) {
    sim.tick(2);
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Active);
  assert.equal(b.level, 2);

  // Set extreme tax so R demand < -30 -> building waits > 60s before becoming Abandoned
  sim.setTaxRate('R', 25);
  for (let i = 0; i < 15; i++) {
    sim.tick(2); // 30s elapsed
    sim.flushEndOfFrame();
  }
  // Must NOT abandon within first 30s (60s grace period)
  assert.notEqual(b.state, BuildingState.Abandoned);

  // Advance past 60s continuous bad conditions (additional 44s => >74s total)
  for (let i = 0; i < 25; i++) {
    sim.tick(2);
    sim.flushEndOfFrame();
  }
  assert.equal(b.state, BuildingState.Abandoned);
});

test('multi-source traffic BFS computes road load and respects 5s throttle', () => {
  const sim = new SimulationCore(new CityGrid());
  sim.autoGrowthEnabled = false;

  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 20, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 10, y: 11, zone: 'R' }));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 20, y: 11, zone: 'C' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame(); // initial traffic cooldown = 0 -> runs immediately

  assert.ok(sim.grid.traffic[coordToKey(15, 10)] > 0, 'Mid-corridor road should carry commuter traffic');
  assert.ok(sim.trafficCooldownSec > 0);
});
