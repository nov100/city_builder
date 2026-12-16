import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNightWindowLit,
  computeNormalizedZoom,
  computeScreenHeightRatio,
  getChunkBounds,
  selectLodLevel,
  updateShadowMode,
} from './lodShadowLogic';

test('shadow hysteresis follows 0.30/0.40 off and 0.35 on thresholds', () => {
  // Close zoom -> real 1024^2 shadow
  const sClose = updateShadowMode(0.20, true);
  assert.equal(sClose.mode, 'real');
  assert.equal(sClose.realShadowActive, true);
  assert.equal(sClose.blobBlend, 0);

  // Crossfade zone (0.30..0.40] while shadow pass is still active
  const sFade = updateShadowMode(0.35, true);
  assert.equal(sFade.mode, 'crossfade');
  assert.equal(sFade.realShadowActive, true);
  assert.ok(sFade.blobBlend > 0.4 && sFade.blobBlend < 0.6);

  // Exceeding 0.40 disables real shadow pass
  const sOff = updateShadowMode(0.41, true);
  assert.equal(sOff.mode, 'blob');
  assert.equal(sOff.realShadowActive, false);
  assert.equal(sOff.blobBlend, 1);

  // Hysteresis band: zooming back in to 0.38 keeps real shadows OFF until <= 0.35
  const sHysteresisHold = updateShadowMode(0.38, false);
  assert.equal(sHysteresisHold.mode, 'blob');
  assert.equal(sHysteresisHold.realShadowActive, false);

  // Crossing <= 0.35 turns real shadows back ON
  const sReEnable = updateShadowMode(0.35, false);
  assert.equal(sReEnable.realShadowActive, true);
  assert.equal(sReEnable.mode, 'crossfade');
});

test('LOD selection matches screen height thresholds (>25%, 8-25%, <8%)', () => {
  assert.equal(selectLodLevel(0.30), 0);
  assert.equal(selectLodLevel(0.251), 0);
  assert.equal(selectLodLevel(0.25), 1);
  assert.equal(selectLodLevel(0.08), 1);
  assert.equal(selectLodLevel(0.079), 2);

  const closeRatio = computeScreenHeightRatio(4, 14, Math.PI / 4);
  const farRatio = computeScreenHeightRatio(4, 90, Math.PI / 4);
  assert.equal(selectLodLevel(closeRatio), 0);
  assert.equal(selectLodLevel(farRatio), 2);
});

test('zoom normalization clamps cleanly to [0..1]', () => {
  assert.equal(computeNormalizedZoom(10, 12, 105), 0);
  assert.equal(computeNormalizedZoom(12, 12, 105), 0);
  assert.equal(computeNormalizedZoom(105, 12, 105), 1);
  assert.equal(computeNormalizedZoom(150, 12, 105), 1);
});

test('chunk bounds cover 16x16 grids across all 64 chunks', () => {
  const first = getChunkBounds(0);
  assert.deepEqual(
    { minX: first.minX, minZ: first.minZ, maxX: first.maxX, maxZ: first.maxZ },
    { minX: 0, minZ: 0, maxX: 16, maxZ: 16 },
  );

  const last = getChunkBounds(63);
  assert.deepEqual(
    { cx: last.cx, cy: last.cy, minX: last.minX, minZ: last.minZ, maxX: last.maxX, maxZ: last.maxZ },
    { cx: 7, cy: 7, minX: 112, minZ: 112, maxX: 128, maxZ: 128 },
  );
});

test('night window hash respects power and night amount', () => {
  assert.equal(computeNightWindowLit(0.2, 0.4, 12.3, 0, true), 0);
  assert.equal(computeNightWindowLit(0.2, 0.4, 12.3, 1, false), 0);

  let litCount = 0;
  for (let i = 0; i < 128; i++) {
    const u = (i % 8) / 8 + 0.05;
    const v = Math.floor(i / 8) / 16 + 0.02;
    litCount += computeNightWindowLit(u, v, 42.5, 1.0, true);
  }
  assert.ok(litCount > 40 && litCount < 115, `Expected ~70% windows lit, got ${litCount}/128`);
});
