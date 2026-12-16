import test from 'node:test';
import assert from 'node:assert/strict';
import { CityGrid, PlaceRoadCommand, SimulationCore, coordToKey } from '../simulation/core';
import {
  TRAFFIC_POOL_SIZE,
  VisualTrafficPool,
  getThaiLeftLaneOffset,
} from './trafficSystem';

test('VisualTrafficPool pre-allocates 150 slots and uses Thai left-hand lane offset', () => {
  const pool = new VisualTrafficPool();
  assert.equal(pool.slots.length, TRAFFIC_POOL_SIZE);
  assert.equal(TRAFFIC_POOL_SIZE, 150);

  // Moving East (+X = +1, Z = 0): Thai left-hand side is North (-Z)
  const eastLeft = getThaiLeftLaneOffset(1, 0, 0.16);
  assert.equal(eastLeft.ox, 0);
  assert.equal(eastLeft.oz, -0.16);

  // Moving North (X = 0, -Z = -1): Thai left-hand side is West (-X)
  const northLeft = getThaiLeftLaneOffset(0, -1, 0.16);
  assert.equal(northLeft.ox, -0.16);
  assert.equal(northLeft.oz, 0);
});

test('VisualTrafficPool spawns weighted cars on roads and despawns outside viewport', () => {
  const grid = new CityGrid();
  const sim = new SimulationCore(grid);
  sim.enqueueCommand(new PlaceRoadCommand(10, 20, 40, 20));
  sim.enqueueCommand(new PlaceRoadCommand(25, 10, 25, 35));
  sim.processCommandQueue();
  sim.flushEndOfFrame(true);

  // Boost traffic weight along central road
  for (let x = 15; x <= 35; x++) {
    grid.traffic[coordToKey(x, 20)] = 200;
  }

  const pool = new VisualTrafficPool(150);
  const active1 = pool.step(grid, 0.05, 25, 20, 14);
  assert.ok(active1 > 0, 'Expected active cars to spawn on visible road network');

  // Move camera far away (center 110, 110 with small viewHalfSpan) -> existing cars on (10..40, 20) must despawn
  const gridOnlyFarRemoved = new CityGrid();
  for (let s = 0; s < 30; s++) {
    pool.step(gridOnlyFarRemoved, 0.25, 110, 110, 8);
  }
  const remainingActive = pool.slots.filter((s) => s.active).length;
  assert.equal(remainingActive, 0, 'Expected cars outside viewport to despawn cleanly back to pool');
});
