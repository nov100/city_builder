import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BulldozeBuildingCommand,
  CellFlags,
  CityGrid,
  GRID_SIZE,
  PaintZoneCommand,
  PlaceBuildingCommand,
  PlaceFacilityCommand,
  PlaceRoadCommand,
  SimulationCore,
  TOTAL_CHUNKS,
  Terrain,
  TogglePowerCommand,
  Zone,
  coordToKey,
  createInitialCityGrid,
  getChunkIndex,
} from './core';

test('initial city grid spawns 500 buildings across 64 chunks with compact 128x128 arrays', () => {
  const grid = createInitialCityGrid(500);
  assert.equal(grid.buildingsById.size, 500);
  assert.equal(grid.chunkBuildings.length, TOTAL_CHUNKS);
  assert.equal(TOTAL_CHUNKS, 64);
  assert.equal(grid.terrains.length, GRID_SIZE * GRID_SIZE);
  assert.equal(grid.buildingIds.length, GRID_SIZE * GRID_SIZE);

  const summedFromChunks = grid.chunkBuildings.reduce((acc, list) => acc + list.length, 0);
  assert.equal(summedFromChunks, 500);

  const sim = new SimulationCore(grid);
  assert.equal(sim.powerSummary.blackoutCount, 0);
  assert.ok(sim.powerSummary.totalSupplyMW >= sim.powerSummary.totalDemandMW);
});

test('PaintZoneCommand skips roads/water/buildings and supports full Undo', () => {
  const grid = new CityGrid();
  grid.setTerrain(2, 2, 'road');
  grid.setTerrain(3, 2, 'water');
  grid.addBuilding({ x: 4, y: 2, zone: 'C', variant: 0, height: 2, tintHex: 0x38bdf8, seed: 1, hasPower: true, overlayState: 0 });

  const sim = new SimulationCore(grid);
  const startFunds = sim.funds;

  sim.enqueueCommand(new PaintZoneCommand(2, 2, 4, 3, 'R'));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  // Only (2,3), (3,3), (4,3) are valid grass empty cells (3 tiles * $10 = $30)
  assert.equal(grid.getZoneEnum(2, 2), Zone.None); // Road skipped
  assert.equal(grid.getZoneEnum(3, 2), Zone.None); // Water skipped
  assert.equal(grid.getZoneEnum(4, 2), Zone.Commercial); // Building skipped
  assert.equal(grid.getZoneEnum(2, 3), Zone.Residential);
  assert.equal(grid.getZoneEnum(3, 3), Zone.Residential);
  assert.equal(grid.getZoneEnum(4, 3), Zone.Residential);
  assert.equal(sim.funds, startFunds - 30);

  // Only (2,3) touches road (2,2) so it enters candidate list
  assert.equal(grid.candidates.R.has(coordToKey(2, 3)), true);
  assert.equal(grid.candidates.R.has(coordToKey(4, 3)), false);

  // Undo reverts painted zones & funds
  assert.equal(sim.tryUndo(), true);
  sim.flushEndOfFrame();
  assert.equal(grid.getZoneEnum(2, 3), Zone.None);
  assert.equal(grid.candidates.R.size, 0);
  assert.equal(sim.funds, startFunds);
});

test('road placement on map boundary & bulldozing road stops building upgrade', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);

  // Place road at boundary (0,0) -> (0,2) with connected WindTurbine (1,0) & WaterPump (1,2)
  sim.enqueueCommand(new PlaceRoadCommand(0, 0, 0, 2));
  sim.enqueueCommand(new PlaceFacilityCommand(1, 0, 'windTurbine'));
  sim.enqueueCommand(new PlaceFacilityCommand(1, 2, 'waterPump'));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.equal(grid.isRoad(0, 0), true);
  assert.equal((grid.flags[coordToKey(0, 0)] & CellFlags.Power) !== 0, true);
  assert.equal((grid.flags[coordToKey(0, 0)] & CellFlags.Water) !== 0, true);

  // Place building at (1,1) adjacent to road (0,1)
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 1, y: 1, zone: 'R' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const b = grid.getBuildingAt(1, 1)!;
  assert.equal(b.hasRoadAccess, true);
  assert.equal(sim.tryUpgradeBuilding(1, 1), true);
  assert.equal(b.level, 2);

  // Bulldoze the road next to (1,1) -> building loses road access and cannot upgrade further
  sim.enqueueCommand(new BulldozeBuildingCommand(0, 1, 0, 1));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(b.hasRoadAccess, false);
  assert.equal(sim.tryUpgradeBuilding(1, 1), false);
  assert.equal(b.level, 2);
});

test('lot merging checks 3x3 before 2x2, respects landValue, and never cuts buildings in half', () => {
  const grid = new CityGrid();
  // Road along x=9
  for (let y = 8; y <= 14; y++) {
    grid.setTerrain(9, y, 'road');
  }
  // High land value 3x3 zoned R at (10..12, 10..12)
  for (let y = 10; y <= 12; y++) {
    for (let x = 10; x <= 12; x++) {
      grid.zones[coordToKey(x, y)] = Zone.Residential;
      grid.landValue[coordToKey(x, y)] = 190;
    }
  }

  // Should find 3x3 merge lot first!
  const merge3x3 = grid.tryFindMergeLot(10, 10, 'R');
  assert.ok(merge3x3);
  assert.equal(merge3x3.width, 3);
  assert.equal(merge3x3.depth, 3);

  // Place a 2x2 building at (11,10) overlapping the 3x3 box's edge? No, (11..12, 10..11) is inside (10..12,10..12).
  // Place a 2x2 building at (12,10) -> (12..13, 10..11) which sticks OUTSIDE x=12!
  grid.zones[coordToKey(13, 10)] = Zone.Residential;
  grid.zones[coordToKey(13, 11)] = Zone.Residential;
  grid.addBuilding({ x: 12, y: 10, width: 2, depth: 2, zone: 'R', variant: 0, height: 3, tintHex: 0xd97757, seed: 2, hasPower: true, overlayState: 0 });

  // Anchoring at (10,10): 3x3 (10..12) would cut the 2x2 building at (12..13) in half, so 3x3 must be rejected;
  // it falls back to 2x2 at (10..11, 10..11)!
  const fallback2x2 = grid.tryFindMergeLot(10, 10, 'R');
  assert.ok(fallback2x2);
  assert.equal(fallback2x2.width, 2);
  assert.equal(fallback2x2.depth, 2);
  assert.equal(fallback2x2.x, 10);
  assert.equal(fallback2x2.y, 10);
});

test('bulldozing one cell of a 3x3 building clears all 9 cells and Undo restores all 9', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);

  sim.enqueueCommand(new PlaceBuildingCommand({ x: 20, y: 20, width: 3, depth: 3, zone: 'C' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const bId = grid.buildingIds[coordToKey(20, 20)];
  assert.ok(bId > 0);
  for (let dy = 0; dy < 3; dy++) {
    for (let dx = 0; dx < 3; dx++) {
      assert.equal(grid.buildingIds[coordToKey(20 + dx, 20 + dy)], bId);
    }
  }

  // Bulldoze only the center tile (21, 21)
  sim.enqueueCommand(new BulldozeBuildingCommand(21, 21, 21, 21));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  assert.equal(grid.buildingsById.size, 0);
  for (let dy = 0; dy < 3; dy++) {
    for (let dx = 0; dx < 3; dx++) {
      assert.equal(grid.buildingIds[coordToKey(20 + dx, 20 + dy)], 0);
    }
  }

  // Undo restores all 9 cells
  assert.equal(sim.tryUndo(), true);
  sim.flushEndOfFrame();
  assert.equal(grid.buildingsById.size, 1);
  for (let dy = 0; dy < 3; dy++) {
    for (let dx = 0; dx < 3; dx++) {
      assert.notEqual(grid.buildingIds[coordToKey(20 + dx, 20 + dy)], 0);
    }
  }
});

test('growth tick spawns clamp(demand/20, 0, 5) buildings from candidate list and marks chunk dirty', () => {
  const grid = new CityGrid();
  for (let y = 10; y <= 20; y++) grid.setTerrain(10, y, 'road');
  for (let y = 10; y <= 20; y++) {
    grid.zones[coordToKey(11, y)] = Zone.Residential;
    grid.refreshCandidateCell(11, y);
  }
  const sim = new SimulationCore(grid);
  sim.demand = { R: 60, C: 0, I: 0 }; // 60/20 = 3 buildings

  const dirtyChunks: number[] = [];
  sim.events.onChunkDirty(({ chunkIndices }) => dirtyChunks.push(...chunkIndices));

  const spawned = sim.runGrowthTick();
  sim.flushEndOfFrame();

  assert.equal(spawned, 3);
  assert.equal(grid.buildingsById.size, 3);
  assert.ok(dirtyChunks.includes(getChunkIndex(11, 10)));
});

test('TogglePowerCommand works cleanly on multi-tile building', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.enqueueCommand(new PlaceFacilityCommand(4, 5, 'windTurbine'));
  sim.enqueueCommand(new PlaceBuildingCommand({ x: 5, y: 5, width: 2, depth: 2, zone: 'I' }));
  sim.processCommandQueue();
  sim.flushEndOfFrame();

  const b = grid.getBuildingAt(6, 6)!;
  assert.equal(b.hasPower, true);

  sim.enqueueCommand(new TogglePowerCommand(6, 6));
  sim.processCommandQueue();
  sim.flushEndOfFrame();
  assert.equal(b.hasPower, false);
  assert.equal(grid.terrains[coordToKey(5, 5)], Terrain.Grass);
});
