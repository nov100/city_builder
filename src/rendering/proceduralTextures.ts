import * as THREE from 'three';

export interface ProceduralTexturePack {
  buildingAlbedo: THREE.CanvasTexture;
  /** R=Metallic, G=AO, B=EmissionWindowMask, A=Smoothness */
  buildingMask: THREE.CanvasTexture;
  terrainMap: THREE.CanvasTexture;
  roadAtlas: THREE.CanvasTexture;
  zoneAtlas: THREE.CanvasTexture;
  waterNormalA: THREE.DataTexture;
  waterNormalB: THREE.DataTexture;
  blobShadowMap: THREE.CanvasTexture;
  lampGlowMap: THREE.CanvasTexture;
  skyCubemap: THREE.CubeTexture;
  dispose: () => void;
}

/**
 * Atlas layout: 4x4 grid of 256px tiles inside 1024x1024 (scaled cleanly with 12px mipmap padding).
 * Spec 01 §1: Single unified material for R/C/I buildings + Trim_Architecture + padding 8-16px.
 */
export const ATLAS_CELLS = {
  RES_WALL: [0, 0],
  RES_ROOF: [1, 0],
  COM_GLASS: [2, 0],
  COM_ROOF: [3, 0],
  IND_WALL: [0, 1],
  IND_ROOF: [1, 1],
  TRIM_CORNICE: [2, 1],
  TRIM_DETAIL: [3, 1],
  RES_WARM_WALL: [0, 2],
  COM_FIN_GLASS: [1, 2],
  IND_VENT: [2, 2],
  ROOF_EQUIP: [3, 2],
} as const;

export function getAtlasUvRect(col: number, row: number): {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
} {
  // 1024px canvas, 4x4 cells (256px each), 12px padding inside every cell to stop mipmap bleeding
  const cell = 1 / 4;
  const pad = 12 / 1024;
  const u0 = col * cell + pad;
  const u1 = (col + 1) * cell - pad;
  // Canvas Y=0 is top, WebGL UV v=1 is top
  const v1 = 1 - row * cell - pad;
  const v0 = 1 - (row + 1) * cell + pad;
  return { u0, v0, u1, v1 };
}

function drawPaddedTile(
  albedoCtx: CanvasRenderingContext2D,
  maskCtx: CanvasRenderingContext2D,
  col: number,
  row: number,
  drawer: (
    aCtx: CanvasRenderingContext2D,
    mCtx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => void,
): void {
  const cellSize = 256;
  const x = col * cellSize;
  const y = row * cellSize;
  drawer(albedoCtx, maskCtx, x, y, cellSize, cellSize);
}

/**
 * Generates unified Atlas_Building (Albedo + Mask RGBA) with mipmap padding,
 * terrain texture, dual water normal maps, blob shadow, lamp decal, and 128x128 cubemap.
 */
export function createProceduralTexturePack(maxAnisotropy: number): ProceduralTexturePack {
  // 1. Unified Building Albedo & Mask (1024x1024 for fast load + crisp 4x4 atlas with 12px padding)
  const size = 1024;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = size;
  maskCanvas.height = size;
  const mCtx = maskCanvas.getContext('2d')!;

  // Base neutral fill to prevent bleeding
  aCtx.fillStyle = '#64748b';
  aCtx.fillRect(0, 0, size, size);
  // Mask default: R=0 (non-metal), G=255 (no extra AO), B=0 (no emission), A=90 (matte)
  mCtx.fillStyle = 'rgba(0, 255, 0, 0.35)';
  mCtx.fillRect(0, 0, size, size);

  // Tile (0,0): Residential Modern Stucco + Window Grid
  drawPaddedTile(aCtx, mCtx, 0, 0, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#d6cfc2';
    ac.fillRect(x, y, w, h);
    mc.fillStyle = 'rgb(10, 245, 0)';
    mc.fillRect(x, y, w, h);

    const cols = 8;
    const rows = 16;
    const cw = (w - 32) / cols;
    const ch = (h - 32) / rows;
    for (let r = 0; r < rows; r++) {
      // Concrete floor band trim
      ac.fillStyle = '#b9b0a1';
      ac.fillRect(x + 8, y + 16 + r * ch - 1.5, w - 16, 3);
      for (let c = 0; c < cols; c++) {
        const wx = x + 16 + c * cw + 5;
        const wy = y + 16 + r * ch + 3.5;
        const ww = cw - 10;
        const wh = ch - 7;
        ac.fillStyle = '#1e2c3b';
        ac.fillRect(wx, wy, ww, wh);
        // Mask: B=255 (window emission mask), R=70 (glass metalness)
        mc.fillStyle = 'rgb(70, 255, 255)';
        mc.fillRect(wx, wy, ww, wh);
      }
    }
  });

  // Tile (1,0): Residential Roof (concrete parapet + gravel + warm tiles)
  drawPaddedTile(aCtx, mCtx, 1, 0, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#b4533c';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#923f2c';
    ac.lineWidth = 4;
    for (let yy = y + 16; yy < y + h - 12; yy += 18) {
      ac.beginPath();
      ac.moveTo(x + 8, yy);
      ac.lineTo(x + w - 8, yy);
      ac.stroke();
    }
    ac.strokeStyle = '#d6cfc4';
    ac.lineWidth = 18;
    ac.strokeRect(x + 16, y + 16, w - 32, h - 32);
    mc.fillStyle = 'rgb(15, 230, 0)';
    mc.fillRect(x, y, w, h);
  });

  // Tile (2,0): Commercial Curtain-Wall Glass Facade (crisp mullions + spandrels + window mask)
  drawPaddedTile(aCtx, mCtx, 2, 0, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#1b3147';
    ac.fillRect(x, y, w, h);
    mc.fillStyle = 'rgb(150, 240, 0)';
    mc.fillRect(x, y, w, h);

    const cols = 8;
    const rows = 16;
    const cw = (w - 24) / cols;
    const ch = (h - 24) / rows;
    for (let r = 0; r < rows; r++) {
      // Spandrel & aluminum mullion band
      ac.fillStyle = '#4f6275';
      ac.fillRect(x + 10, y + 12 + r * ch - 2, w - 20, 4);
      for (let c = 0; c < cols; c++) {
        const wx = x + 12 + c * cw + 4;
        const wy = y + 12 + r * ch + 3;
        const ww = cw - 8;
        const wh = ch - 6;
        ac.fillStyle = (c + r) % 3 === 0 ? '#2b5876' : '#224560';
        ac.fillRect(wx, wy, ww, wh);
        // R=220 metallic glass, G=255 AO, B=255 emission window mask
        mc.fillStyle = 'rgb(220, 255, 255)';
        mc.fillRect(wx, wy, ww, wh);
      }
    }
  });

  // Tile (3,0): Commercial Helipad / Mechanical Roof
  drawPaddedTile(aCtx, mCtx, 3, 0, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#475569';
    ac.fillRect(x, y, w, h);
    ac.strokeStyle = '#94a3b8';
    ac.lineWidth = 14;
    ac.strokeRect(x + 18, y + 18, w - 36, h - 36);
    // Helipad ring
    ac.strokeStyle = '#e2e8f0';
    ac.lineWidth = 8;
    ac.beginPath();
    ac.arc(x + w / 2, y + h / 2, 62, 0, Math.PI * 2);
    ac.stroke();
    ac.fillStyle = '#e2e8f0';
    ac.fillRect(x + w / 2 - 22, y + h / 2 - 28, 10, 56);
    ac.fillRect(x + w / 2 + 12, y + h / 2 - 28, 10, 56);
    ac.fillRect(x + w / 2 - 14, y + h / 2 - 5, 28, 10);
    mc.fillStyle = 'rgb(90, 225, 0)';
    mc.fillRect(x, y, w, h);
  });

  // Tile (0,1): Industrial Corrugated Metal & High Bay Windows
  drawPaddedTile(aCtx, mCtx, 0, 1, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#7c858e';
    ac.fillRect(x, y, w, h);
    mc.fillStyle = 'rgb(140, 235, 0)';
    mc.fillRect(x, y, w, h);
    // Vertical ribs
    for (let xx = x + 12; xx < x + w - 12; xx += 10) {
      ac.fillStyle = (xx / 10) % 2 === 0 ? '#68717a' : '#8b949e';
      ac.fillRect(xx, y + 12, 5, h - 24);
    }
    // Clerestory industrial window strip
    const cols = 8;
    const cw = (w - 32) / cols;
    for (let c = 0; c < cols; c++) {
      const wx = x + 16 + c * cw + 3;
      const wy = y + 48;
      ac.fillStyle = '#25323d';
      ac.fillRect(wx, wy, cw - 6, 36);
      mc.fillStyle = 'rgb(120, 255, 255)';
      mc.fillRect(wx, wy, cw - 6, 36);
    }
  });

  // Tile (1,1): Industrial Metal Roof + Skylights
  drawPaddedTile(aCtx, mCtx, 1, 1, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#64707d';
    ac.fillRect(x, y, w, h);
    for (let xx = x + 16; xx < x + w - 16; xx += 16) {
      ac.fillStyle = '#535e69';
      ac.fillRect(xx, y + 14, 6, h - 28);
    }
    // Skylight strips
    ac.fillStyle = '#93c5fd';
    ac.fillRect(x + 42, y + 54, w - 84, 34);
    ac.fillRect(x + 42, y + 150, w - 84, 34);
    mc.fillStyle = 'rgb(150, 230, 0)';
    mc.fillRect(x, y, w, h);
  });

  // Tile (2,1): Trim_Architecture — Concrete Cornice, Brick Band, Louvers (horizontal tiling)
  drawPaddedTile(aCtx, mCtx, 2, 1, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#9ca3af';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#d1d5db';
    ac.fillRect(x + 8, y + 20, w - 16, 48);
    ac.fillStyle = '#4b5563';
    for (let xx = x + 16; xx < x + w - 16; xx += 12) {
      ac.fillRect(xx, y + 90, 6, 60);
    }
    ac.fillStyle = '#78716c';
    ac.fillRect(x + 8, y + 170, w - 16, 64);
    mc.fillStyle = 'rgb(60, 220, 0)';
    mc.fillRect(x, y, w, h);
  });

  // Tile (3,1): Trim Detail — Balconies, AC grilles & signage backing
  drawPaddedTile(aCtx, mCtx, 3, 1, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#cbd5e1';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#334155';
    for (let yy = y + 24; yy < y + h - 24; yy += 20) {
      ac.fillRect(x + 24, yy, w - 48, 8);
    }
    mc.fillStyle = 'rgb(120, 210, 0)';
    mc.fillRect(x, y, w, h);
  });

  // Tile (0,2): Residential Warm Brick
  drawPaddedTile(aCtx, mCtx, 0, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#b86b52';
    ac.fillRect(x, y, w, h);
    mc.fillStyle = 'rgb(15, 240, 0)';
    mc.fillRect(x, y, w, h);
    const cols = 8;
    const rows = 16;
    const cw = (w - 32) / cols;
    const ch = (h - 32) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wx = x + 16 + c * cw + 3;
        const wy = y + 16 + r * ch + 2;
        ac.fillStyle = '#1f2937';
        ac.fillRect(wx, wy, cw - 6, ch - 4);
        mc.fillStyle = 'rgb(80, 255, 255)';
        mc.fillRect(wx, wy, cw - 6, ch - 4);
      }
    }
  });

  // Tile (1,2): Commercial Sleek Dark Glass
  drawPaddedTile(aCtx, mCtx, 1, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#16293d';
    ac.fillRect(x, y, w, h);
    mc.fillStyle = 'rgb(210, 250, 0)';
    mc.fillRect(x, y, w, h);
    const cols = 8;
    const rows = 16;
    const cw = (w - 24) / cols;
    const ch = (h - 24) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wx = x + 12 + c * cw + 2;
        const wy = y + 12 + r * ch + 2;
        ac.fillStyle = '#244b6e';
        ac.fillRect(wx, wy, cw - 4, ch - 3);
        mc.fillStyle = 'rgb(235, 255, 255)';
        mc.fillRect(wx, wy, cw - 4, ch - 3);
      }
    }
  });

  // Tile (2,2): Industrial Hazard / Vent Accent
  drawPaddedTile(aCtx, mCtx, 2, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#52525b';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#d97706';
    ac.fillRect(x + 20, y + 20, w - 40, 28);
    mc.fillStyle = 'rgb(130, 220, 0)';
    mc.fillRect(x, y, w, h);
  });

  // Tile (3,2): Rooftop HVAC / Antenna Equipment
  drawPaddedTile(aCtx, mCtx, 3, 2, (ac, mc, x, y, w, h) => {
    ac.fillStyle = '#cbd5e1';
    ac.fillRect(x, y, w, h);
    ac.fillStyle = '#475569';
    ac.beginPath();
    ac.arc(x + w / 2, y + h / 2, 58, 0, Math.PI * 2);
    ac.fill();
    mc.fillStyle = 'rgb(180, 220, 0)';
    mc.fillRect(x, y, w, h);
  });

  const buildingAlbedo = new THREE.CanvasTexture(albedoCanvas);
  buildingAlbedo.colorSpace = THREE.SRGBColorSpace;
  buildingAlbedo.anisotropy = maxAnisotropy;
  buildingAlbedo.wrapS = THREE.ClampToEdgeWrapping;
  buildingAlbedo.wrapT = THREE.ClampToEdgeWrapping;
  buildingAlbedo.needsUpdate = true;

  const buildingMask = new THREE.CanvasTexture(maskCanvas);
  buildingMask.colorSpace = THREE.NoColorSpace;
  buildingMask.anisotropy = maxAnisotropy;
  buildingMask.wrapS = THREE.ClampToEdgeWrapping;
  buildingMask.wrapT = THREE.ClampToEdgeWrapping;
  buildingMask.needsUpdate = true;

  // 2. Terrain micro-variation texture (tileable grass/earth)
  const terrainCanvas = document.createElement('canvas');
  terrainCanvas.width = 256;
  terrainCanvas.height = 256;
  const tCtx = terrainCanvas.getContext('2d')!;
  tCtx.fillStyle = '#4e7a48';
  tCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1800; i++) {
    const px = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    const py = (Math.sin(i * 78.233) * 19341.123) % 1;
    const gx = Math.abs(px) * 256;
    const gy = Math.abs(py) * 256;
    tCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
    tCtx.fillRect(gx, gy, 3, 3);
  }
  const terrainMap = new THREE.CanvasTexture(terrainCanvas);
  terrainMap.colorSpace = THREE.SRGBColorSpace;
  terrainMap.wrapS = THREE.RepeatWrapping;
  terrainMap.wrapT = THREE.RepeatWrapping;
  terrainMap.repeat.set(32, 32);
  terrainMap.anisotropy = maxAnisotropy;

  // 3. Dual-layer tileable water normal maps (128x128)
  const waterNormalA = createWaterNormalTexture(128, 1.0, 2.0);
  const waterNormalB = createWaterNormalTexture(128, 2.0, -1.0);

  // 4. Soft radial Blob Shadow texture (64x64)
  const blobCanvas = document.createElement('canvas');
  blobCanvas.width = 64;
  blobCanvas.height = 64;
  const bCtx = blobCanvas.getContext('2d')!;
  const grad = bCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(10, 15, 28, 0.72)');
  grad.addColorStop(0.55, 'rgba(10, 15, 28, 0.36)');
  grad.addColorStop(1, 'rgba(10, 15, 28, 0)');
  bCtx.fillStyle = grad;
  bCtx.fillRect(0, 0, 64, 64);
  const blobShadowMap = new THREE.CanvasTexture(blobCanvas);
  blobShadowMap.colorSpace = THREE.SRGBColorSpace;

  // 5. Warm Streetlight ground glow decal (64x64)
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 64;
  glowCanvas.height = 64;
  const gCtx = glowCanvas.getContext('2d')!;
  const gGrad = gCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  gGrad.addColorStop(0, 'rgba(255, 214, 130, 0.85)');
  gGrad.addColorStop(0.45, 'rgba(255, 190, 90, 0.35)');
  gGrad.addColorStop(1, 'rgba(255, 175, 70, 0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 64, 64);
  const lampGlowMap = new THREE.CanvasTexture(glowCanvas);
  lampGlowMap.colorSpace = THREE.SRGBColorSpace;

  // 6. Single 128x128 Procedural Sky/City Cubemap for fake glass reflection
  const skyCubemap = createProceduralSkyCubemap(128);

  // 7. Road Autotile Atlas (3x2 grid of 128px tiles = 384x256)
  // Order: 0=isolated, 1=deadend(N=+Z=bottom), 2=straight(N-S), 3=corner(N+E), 4=tee(N+E+S), 5=cross
  const roadAtlas = createRoadAutotileAtlas(maxAnisotropy);

  // 8. Colorblind-friendly Zone Overlay Atlas (R=green+stripes, C=blue+dots, I=yellow+crosshatch)
  const zoneAtlas = createZonePatternAtlas(maxAnisotropy);

  return {
    buildingAlbedo,
    buildingMask,
    terrainMap,
    roadAtlas,
    zoneAtlas,
    waterNormalA,
    waterNormalB,
    blobShadowMap,
    lampGlowMap,
    skyCubemap,
    dispose: () => {
      buildingAlbedo.dispose();
      buildingMask.dispose();
      terrainMap.dispose();
      roadAtlas.dispose();
      zoneAtlas.dispose();
      waterNormalA.dispose();
      waterNormalB.dispose();
      blobShadowMap.dispose();
      lampGlowMap.dispose();
      skyCubemap.dispose();
    },
  };
}

function createRoadAutotileAtlas(maxAnisotropy: number): THREE.CanvasTexture {
  const cell = 128;
  const c = document.createElement('canvas');
  c.width = cell * 3;
  c.height = cell * 2;
  const ctx = c.getContext('2d')!;

  // Sidewalk border background
  ctx.fillStyle = '#64748b';
  ctx.fillRect(0, 0, c.width, c.height);

  const pieces: Array<{ col: number; row: number; n: boolean; e: boolean; s: boolean; w: boolean; cross?: boolean }> = [
    { col: 0, row: 0, n: false, e: false, s: false, w: false }, // 0: isolated
    { col: 1, row: 0, n: true, e: false, s: false, w: false },  // 1: deadend pointing N (+Z = canvas bottom)
    { col: 2, row: 0, n: true, e: false, s: true, w: false },   // 2: straight N-S
    { col: 0, row: 1, n: true, e: true, s: false, w: false },   // 3: corner N+E
    { col: 1, row: 1, n: true, e: true, s: true, w: false },    // 4: tee N+E+S
    { col: 2, row: 1, n: true, e: true, s: true, w: true, cross: true }, // 5: 4-way cross
  ];

  const curb = 16;
  const roadW = cell - curb * 2;

  for (const p of pieces) {
    const ox = p.col * cell;
    const oy = p.row * cell;
    // Sidewalk base
    ctx.fillStyle = '#6b7280';
    ctx.fillRect(ox, oy, cell, cell);

    // Asphalt hub + arms
    ctx.fillStyle = '#27303f';
    ctx.fillRect(ox + curb, oy + curb, roadW, roadW);
    if (p.n) ctx.fillRect(ox + curb, oy + cell / 2, roadW, cell / 2); // +Z = bottom
    if (p.s) ctx.fillRect(ox + curb, oy, roadW, cell / 2);            // -Z = top
    if (p.e) ctx.fillRect(ox + cell / 2, oy + curb, cell / 2, roadW); // +X = right
    if (p.w) ctx.fillRect(ox, oy + curb, cell / 2, roadW);            // -X = left

    // Curb highlights
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 1, oy + 1, cell - 2, cell - 2);

    // Center dashed lane markings
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    const cx = ox + cell / 2;
    const cy = oy + cell / 2;

    if (p.n) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, oy + cell);
      ctx.stroke();
    }
    if (p.s) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, oy);
      ctx.stroke();
    }
    if (p.e) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ox + cell, cy);
      ctx.stroke();
    }
    if (p.w) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(ox, cy);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Crosswalks on T-junction & 4-way cross
    if (p.cross || (p.n && p.e && p.s)) {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
      for (let s = ox + curb + 8; s < ox + cell - curb - 6; s += 12) {
        if (p.n) ctx.fillRect(s, oy + cell - 14, 6, 10);
        if (p.s) ctx.fillRect(s, oy + 4, 6, 10);
      }
      for (let s = oy + curb + 8; s < oy + cell - curb - 6; s += 12) {
        if (p.e) ctx.fillRect(ox + cell - 14, s, 10, 6);
        if (p.w) ctx.fillRect(ox + 4, s, 10, 6);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createZonePatternAtlas(maxAnisotropy: number): THREE.CanvasTexture {
  const cell = 128;
  const c = document.createElement('canvas');
  c.width = cell * 3;
  c.height = cell;
  const ctx = c.getContext('2d')!;

  // 0: Residential (Green + Diagonal Stripes + R)
  ctx.fillStyle = 'rgba(34, 197, 94, 0.42)';
  ctx.fillRect(0, 0, cell, cell);
  ctx.strokeStyle = 'rgba(134, 239, 172, 0.65)';
  ctx.lineWidth = 4;
  for (let i = -cell; i < cell * 2; i += 18) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + cell, cell);
    ctx.stroke();
  }
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, cell - 6, cell - 6);
  drawZoneLetter(ctx, 'R', cell * 0.5, cell * 0.5, '#dcfce7');

  // 1: Commercial (Blue + Dot Grid + C)
  const ox1 = cell;
  ctx.fillStyle = 'rgba(56, 189, 248, 0.44)';
  ctx.fillRect(ox1, 0, cell, cell);
  ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
  for (let y = 16; y < cell; y += 22) {
    for (let x = 16; x < cell; x += 22) {
      ctx.beginPath();
      ctx.arc(ox1 + x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 6;
  ctx.strokeRect(ox1 + 3, 3, cell - 6, cell - 6);
  drawZoneLetter(ctx, 'C', ox1 + cell * 0.5, cell * 0.5, '#e0f2fe');

  // 2: Industrial (Yellow + Crosshatch + I)
  const ox2 = cell * 2;
  ctx.fillStyle = 'rgba(234, 179, 8, 0.44)';
  ctx.fillRect(ox2, 0, cell, cell);
  ctx.strokeStyle = 'rgba(254, 240, 138, 0.65)';
  ctx.lineWidth = 3;
  for (let x = 18; x < cell; x += 22) {
    ctx.beginPath();
    ctx.moveTo(ox2 + x, 6);
    ctx.lineTo(ox2 + x, cell - 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ox2 + 6, x);
    ctx.lineTo(ox2 + cell - 6, x);
    ctx.stroke();
  }
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 6;
  ctx.strokeRect(ox2 + 3, 3, cell - 6, cell - 6);
  drawZoneLetter(ctx, 'I', ox2 + cell * 0.5, cell * 0.5, '#fef9c3');

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function drawZoneLetter(
  ctx: CanvasRenderingContext2D,
  letter: string,
  cx: number,
  cy: number,
  color: string,
): void {
  ctx.save();
  ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
  ctx.fillText(letter, cx + 2, cy + 2);
  ctx.fillStyle = color;
  ctx.fillText(letter, cx, cy);
  ctx.restore();
}

function createWaterNormalTexture(
  size: number,
  freqX: number,
  freqY: number,
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Seamless periodic wave derivatives
      const dx =
        Math.cos(u * tau * 3 * freqX + v * tau * 2) * 0.35 +
        Math.cos(u * tau * 5 - v * tau * 4 * freqY) * 0.25;
      const dy =
        Math.sin(v * tau * 4 * freqY + u * tau * 2) * 0.35 +
        Math.sin(v * tau * 6 + u * tau * 3 * freqX) * 0.25;
      const nx = dx * 0.45;
      const ny = dy * 0.45;
      const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createProceduralSkyCubemap(faceSize: number): THREE.CubeTexture {
  const faces: HTMLCanvasElement[] = [];
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas');
    c.width = faceSize;
    c.height = faceSize;
    const ctx = c.getContext('2d')!;
    if (i === 2) {
      // +Y top sky
      const g = ctx.createLinearGradient(0, 0, faceSize, faceSize);
      g.addColorStop(0, '#7dd3fc');
      g.addColorStop(1, '#bae6fd');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, faceSize, faceSize);
    } else if (i === 3) {
      // -Y ground bounce
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 0, faceSize, faceSize);
    } else {
      // Side horizons with city silhouette reflections
      const g = ctx.createLinearGradient(0, 0, 0, faceSize);
      g.addColorStop(0, '#93c5fd');
      g.addColorStop(0.55, '#e0f2fe');
      g.addColorStop(0.58, '#475569');
      g.addColorStop(1, '#1e293b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, faceSize, faceSize);
      // Subtle distant skyline blocks in cubemap reflection
      ctx.fillStyle = '#334155';
      for (let bx = 4; bx < faceSize; bx += 14) {
        const bh = 12 + ((bx * 37 + i * 19) % 24);
        ctx.fillRect(bx, faceSize * 0.56 - bh, 10, bh);
      }
    }
    faces.push(c);
  }
  const cube = new THREE.CubeTexture(faces);
  cube.colorSpace = THREE.SRGBColorSpace;
  cube.needsUpdate = true;
  return cube;
}
