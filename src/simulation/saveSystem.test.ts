import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PlaceBuildingCommand,
  PlaceFacilityCommand,
  PlaceRoadCommand,
  SimulationCore,
  coordToKey,
} from './core';
import {
  AtomicSaveManager,
  InMemorySaveStorage,
  SAVE_KEY_BAK,
  SAVE_KEY_MAIN,
  SAVE_KEY_TMP,
  verifySavePacketHeader,
} from './saveSystem';

test('save & load round-trip preserves funds, stats, taxes, buildings, and keeps compressed size compact', async () => {
  const storage = new InMemorySaveStorage();
  const mgr = new AtomicSaveManager(storage);

  const simA = new SimulationCore();
  simA.funds = 42310;
  simA.setTaxRate('R', 11);
  simA.setTaxRate('C', 8);
  simA.setServiceBudget(120);
  simA.enqueueCommand(new PlaceRoadCommand(10, 86, 18, 86));
  simA.enqueueCommand(new PlaceFacilityCommand(10, 87, 'windTurbine'));
  simA.enqueueCommand(new PlaceBuildingCommand({ x: 12, y: 87, zone: 'R' }));
  simA.processCommandQueue();
  simA.flushEndOfFrame(true);

  const res = await mgr.saveAtomic(simA);
  assert.equal(res.ok, true);
  // Spec 05 §5: full city save should comfortably fit within ~50-150 KB
  assert.ok(res.byteLength > 200 && res.byteLength < 150 * 1024, `Unexpected save size: ${res.byteLength} bytes`);

  const simB = new SimulationCore();
  const loadRes = await mgr.loadSafe(simB);
  assert.equal(loadRes.ok, true);
  assert.equal(loadRes.source, 'sav');

  assert.equal(simB.funds, simA.funds);
  assert.equal(simB.taxes.R, 11);
  assert.equal(simB.taxes.C, 8);
  assert.equal(simB.serviceBudgetPct, 120);
  assert.equal(simB.grid.buildingsById.size, simA.grid.buildingsById.size);
  assert.equal(simB.stats.totalPopulation, simA.stats.totalPopulation);
  assert.equal(simB.stats.totalJobs, simA.stats.totalJobs);
  assert.equal(simB.stats.roadTileCount, simA.stats.roadTileCount);
  assert.equal(simB.powerSummary.totalSupplyMW, simA.powerSummary.totalSupplyMW);
  assert.equal(simB.grid.getBuildingAt(12, 87)?.zone, 'R');
  assert.equal(simB.grid.landValue[coordToKey(64, 58)], simA.grid.landValue[coordToKey(64, 58)]);
});

test('interrupted save leaves existing city.sav intact, and corrupted city.sav falls back to city.bak', async () => {
  const storage = new InMemorySaveStorage();
  const mgr = new AtomicSaveManager(storage);

  // Save 1: healthy city with 42000 funds
  const sim1 = new SimulationCore();
  sim1.funds = 42000;
  await mgr.saveAtomic(sim1);

  // Save 2: healthy city with 55000 funds -> rotates 42000 into .bak, 55000 into .sav
  sim1.funds = 55000;
  await mgr.saveAtomic(sim1);

  // Save 3: simulated crash while writing city.tmp -> city.sav must stay 55000!
  sim1.funds = 99999;
  await assert.rejects(mgr.saveAtomic(sim1, { simulateAbortAfterTmpWrite: true }));
  assert.ok(storage.files.has(SAVE_KEY_TMP));

  const simCheckCrash = new SimulationCore();
  const resAfterCrash = await mgr.loadSafe(simCheckCrash);
  assert.equal(resAfterCrash.ok, true);
  assert.equal(resAfterCrash.source, 'sav');
  assert.equal(simCheckCrash.funds, 55000);

  // Corrupt primary city.sav bytes -> loadSafe must detect checksum error and recover city.bak (42000)
  const savBytes = storage.files.get(SAVE_KEY_MAIN)!;
  assert.equal(verifySavePacketHeader(savBytes).valid, true);
  savBytes[savBytes.length - 3] ^= 0xff;
  await storage.setItem(SAVE_KEY_MAIN, savBytes);
  assert.equal(verifySavePacketHeader(savBytes).valid, false);
  assert.ok(storage.files.has(SAVE_KEY_BAK));

  const simRecover = new SimulationCore();
  const resRecover = await mgr.loadSafe(simRecover);
  assert.equal(resRecover.ok, true);
  assert.equal(resRecover.source, 'bak');
  assert.equal(simRecover.funds, 42000);
});
