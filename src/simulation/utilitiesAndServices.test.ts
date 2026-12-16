import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BuildingState,
  BulldozeBuildingCommand,
  CellFlags,
  CityGrid,
  PlaceBuildingCommand,
  PlaceFacilityCommand,
  PlacePowerLineCommand,
  PlaceRoadCommand,
  SimulationCore,
  coordToKey,
} from './core';
import { WATER_MAX_ROAD_DISTANCE } from './utilitiesAndServices';

function createCleanSim(): SimulationCore {
  return new SimulationCore(new CityGrid());
}

test('two disconnected power grids never share supply across empty grass', () => {
  const sim = createCleanSim();

  // Grid A: Wind Turbine (20 MW) + Road + House A
  sim.enqueueCommand(new PlaceFacilityCommand(10, 10, 'windTurbine'));
  sim.enqueueCommand(new PlaceRoadCommand(11, 10, 13, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 13, y: 11, zone: 'R' }));

  // Grid B (disconnected by empty grass): Road + House B
  sim.enqueueCommand(new PlaceRoadCommand(20, 10, 22, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 22, y: 11, zone: 'R' }));

  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const houseA = sim.grid.getBuildingAt(13, 11)!;
  const houseB = sim.grid.getBuildingAt(22, 11)!;
  assert.equal(houseA.hasPower, true);
  assert.equal(houseB.hasPower, false);
  assert.equal(sim.powerSummary.totalSupplyMW, 20);
  assert.equal(sim.powerSummary.blackoutCount, 1);
});

test('two power plants on the same connected line sum each plant once (including 2x2 coal plants)', () => {
  const sim = createCleanSim();

  // Coal Plant (2x2 = 200 MW) at (10,10..11,11) + Road + Wind Turbine (20 MW) at (15,11)
  sim.enqueueCommand(new PlaceFacilityCommand(10, 10, 'coalPlant'));
  sim.enqueueCommand(new PlaceRoadCommand(12, 10, 15, 10));
  sim.enqueueCommand(new PlaceFacilityCommand(15, 11, 'windTurbine'));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 13, y: 11, zone: 'C' }));

  sim.processCommandQueue();
  sim.flushEndOfFrame();

  // Must be exactly 200 + 20 = 220 MW (not 4*200 + 20)
  assert.equal(sim.powerSummary.totalSupplyMW, 220);
  assert.equal(sim.powerSummary.networkCount, 1);
  assert.equal(sim.grid.getBuildingAt(13, 11)!.hasPower, true);
});

test('bulldozing a road segment in the middle immediately cuts power to the far end', () => {
  const sim = createCleanSim();

  // Plant at (10,10) -> Road (11,10)..(14,10) -> House at (14,11)
  sim.enqueueCommand(new PlaceFacilityCommand(10, 10, 'windTurbine'));
  sim.enqueueCommand(new PlaceRoadCommand(11, 10, 14, 10));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 14, y: 11, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const house = sim.grid.getBuildingAt(14, 11)!;
  assert.equal(house.hasPower, true);

  // Bulldoze middle road tile (12, 10)
  sim.enqueueCommand(new BulldozeBuildingCommand(12, 10, 12, 10));
  sim.processCommandQueue();
  assert.equal(sim.powerDirty, true);
  sim.flushEndOfFrame();
  assert.equal(sim.powerDirty, false);

  assert.equal(house.hasPower, false);
  assert.equal((sim.grid.flags[coordToKey(14, 10)] & CellFlags.Power) !== 0, false);

  // Reconnect with a PowerLine pole and verify power returns
  sim.enqueueCommand(new PlacePowerLineCommand(12, 10));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.equal(house.hasPower, true);
});

test('water pump serves buildings within 40 road tiles and sewage overflow adds pollution', () => {
  const sim = createCleanSim();

  // Long road from x=10 to x=60 along y=10
  sim.enqueueCommand(new PlaceRoadCommand(10, 10, 60, 10));
  // Water Pump at (10, 11) adjacent to road (10, 10)
  sim.enqueueCommand(new PlaceFacilityCommand(10, 11, 'waterPump'));
  // Near building at x=15 (road dist = 5 <= 40)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 15, y: 11, zone: 'R', width: 2, depth: 2 }));
  // Far building at x=56 (road dist = 46 > 40)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 56, y: 11, zone: 'R', width: 1, depth: 1 }));

  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(WATER_MAX_ROAD_DISTANCE, 40);
  const nearB = sim.grid.getBuildingAt(15, 11)!;
  const farB = sim.grid.getBuildingAt(56, 11)!;
  assert.equal(nearB.hasWater, true);
  assert.equal(farB.hasWater, false);

  // Sewage produced is ~80% of waterUsed, no treatment plant => overflow > 0 adds pollution
  assert.ok(sim.waterSummary.waterUsed > 0);
  assert.equal(sim.waterSummary.sewageProduced, Math.round(sim.waterSummary.waterUsed * 0.8));
  assert.equal(sim.waterSummary.sewageOverflow, sim.waterSummary.sewageProduced);
  assert.ok(sim.grid.pollution[coordToKey(64, 88)] > 0);
});

test('radius services update fire/police/health/education layers and react to serviceBudget changes', () => {
  const sim = createCleanSim();

  sim.enqueueCommand(new PlaceRoadCommand(30, 30, 35, 30));
  sim.enqueueCommand(new PlaceFacilityCommand(30, 31, 'fireStation')); // 2x2 at 30..31, 31..32, radius 15
  sim.enqueueCommand(new PlaceFacilityCommand(32, 31, 'policeStation')); // 1x1, radius 15
  sim.enqueueCommand(new PlaceFacilityCommand(33, 31, 'hospital')); // 2x2, radius 20
  sim.enqueueCommand(new PlaceFacilityCommand(35, 31, 'school')); // 1x1, radius 12
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const insideIdx = coordToKey(32, 33);
  const farOutsideIdx = coordToKey(90, 90);
  assert.ok(sim.grid.fireCoverage[insideIdx] > 100);
  assert.ok(sim.grid.policeCoverage[insideIdx] > 100);
  assert.ok(sim.grid.healthCoverage[insideIdx] > 100);
  assert.ok(sim.grid.educationCoverage[insideIdx] > 100);
  assert.equal(sim.grid.fireCoverage[farOutsideIdx], 0);
  assert.ok(sim.grid.landValue[insideIdx] > sim.grid.landValue[farOutsideIdx]);
  assert.ok(sim.grid.crime[insideIdx] < sim.grid.crime[farOutsideIdx]);

  const baseHealth = sim.grid.healthCoverage[coordToKey(42, 32)];
  sim.setServiceBudget(50);
  assert.equal(sim.servicesDirty, true);
  sim.flushEndOfFrame();
  assert.equal(sim.servicesDirty, false);
  assert.ok(sim.grid.healthCoverage[coordToKey(42, 32)] < baseHealth);
});

test('fire incident dispatches fire truck along road when reachable, or burns to Ruined when isolated', () => {
  // Case A: Connected Fire Station extinguishes fire
  const simA = createCleanSim();
  simA.autoGrowthEnabled = false;
  simA.enqueueCommand(new PlaceRoadCommand(10, 10, 20, 10));
  simA.enqueueCommand(new PlaceFacilityCommand(10, 11, 'fireStation'));
  simA.enqueueCommand(new PlaceBuildingCommand({ x: 20, y: 11, zone: 'C' }));
  simA.processCommandQueue();
  simA.flushEndOfFrame();

  const targetA = simA.grid.getBuildingAt(20, 11)!;
  const fireA = simA.runFireCheck({ forced: true, targetId: targetA.id });
  assert.ok(fireA !== null);
  assert.equal(fireA.hasFireDispatch, true);
  assert.ok(fireA.truckPath.length > 0);

  for (let i = 0; i < 30; i++) {
    simA.tick(0.5);
  }
  assert.equal(targetA.onFire, false);
  assert.equal(targetA.state, BuildingState.Active);

  // Case B: Isolated building with no Fire Station road connection burns down to Ruined
  const simB = createCleanSim();
  simB.autoGrowthEnabled = false;
  simB.enqueueCommand(new PlaceBuildingCommand({ x: 40, y: 40, zone: 'I' }));
  simB.processCommandQueue();
  simB.flushEndOfFrame();

  const targetB = simB.grid.getBuildingAt(40, 40)!;
  const fireB = simB.runFireCheck({ forced: true, targetId: targetB.id });
  assert.ok(fireB !== null);
  assert.equal(fireB.hasFireDispatch, false);
  assert.equal(fireB.truckPath.length, 0);

  for (let i = 0; i < 20; i++) {
    simB.tick(0.5);
  }
  assert.equal(targetB.onFire, false);
  assert.equal(targetB.state, BuildingState.Ruined);
  assert.equal(targetB.hasPower, false);
});
