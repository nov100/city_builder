import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ATLAS_CELLS, getAtlasUvRect } from './proceduralTextures';
import { ZoneType } from '../simulation/core';

interface BoxPartSpec {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number; // bottom Y of this part
  z: number;
  wallTile: readonly [number, number];
  roofTile: readonly [number, number];
  /** Window UV scale factor: 0 means no night windows (roof/trim/equipment) */
  windowUvScale: number;
  /** Ambient occlusion darkening at base & top */
  aoBottom: number;
  aoTop: number;
  cullBottom?: boolean;
}

/**
 * Creates a single box part with:
 * - Atlas UV on `uv`
 * - Night window grid UV on `uv1` (0 on top face or non-window trim)
 * - Baked Vertex Color AO on `color`
 * - Bottom face culled when `cullBottom` is true (Spec 01 §4)
 */
function buildTexturedBoxPart(spec: BoxPartSpec): THREE.BufferGeometry {
  const hw = spec.w * 0.5;
  const hd = spec.d * 0.5;
  const y0 = spec.y;
  const y1 = spec.y + spec.h;

  const wallRect = getAtlasUvRect(spec.wallTile[0], spec.wallTile[1]);
  const roofRect = getAtlasUvRect(spec.roofTile[0], spec.roofTile[1]);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const uv1s: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const pushFace = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    normal: [number, number, number],
    rect: { u0: number; v0: number; u1: number; v1: number },
    isWall: boolean,
    ao0: number,
    ao1: number,
  ) => {
    const baseIdx = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    normals.push(...normal, ...normal, ...normal, ...normal);

    uvs.push(rect.u0, rect.v0, rect.u1, rect.v0, rect.u1, rect.v1, rect.u0, rect.v1);

    const ws = isWall ? spec.windowUvScale : 0;
    uv1s.push(0, 0, ws, 0, ws, ws, 0, ws);

    colors.push(ao0, ao0, ao0, ao0, ao0, ao0, ao1, ao1, ao1, ao1, ao1, ao1);

    indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3);
  };

  // +Z front
  pushFace(
    [spec.x - hw, y0, spec.z + hd],
    [spec.x + hw, y0, spec.z + hd],
    [spec.x + hw, y1, spec.z + hd],
    [spec.x - hw, y1, spec.z + hd],
    [0, 0, 1],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // -Z back
  pushFace(
    [spec.x + hw, y0, spec.z - hd],
    [spec.x - hw, y0, spec.z - hd],
    [spec.x - hw, y1, spec.z - hd],
    [spec.x + hw, y1, spec.z - hd],
    [0, 0, -1],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // +X right
  pushFace(
    [spec.x + hw, y0, spec.z + hd],
    [spec.x + hw, y0, spec.z - hd],
    [spec.x + hw, y1, spec.z - hd],
    [spec.x + hw, y1, spec.z + hd],
    [1, 0, 0],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // -X left
  pushFace(
    [spec.x - hw, y0, spec.z - hd],
    [spec.x - hw, y0, spec.z + hd],
    [spec.x - hw, y1, spec.z + hd],
    [spec.x - hw, y1, spec.z - hd],
    [-1, 0, 0],
    wallRect,
    true,
    spec.aoBottom,
    spec.aoTop,
  );
  // +Y roof
  pushFace(
    [spec.x - hw, y1, spec.z + hd],
    [spec.x + hw, y1, spec.z + hd],
    [spec.x + hw, y1, spec.z - hd],
    [spec.x - hw, y1, spec.z - hd],
    [0, 1, 0],
    roofRect,
    false,
    spec.aoTop,
    spec.aoTop,
  );

  // Optional bottom face (culled for LOD2 and grounded base blocks)
  if (!spec.cullBottom) {
    pushFace(
      [spec.x - hw, y0, spec.z - hd],
      [spec.x + hw, y0, spec.z - hd],
      [spec.x + hw, y0, spec.z + hd],
      [spec.x - hw, y0, spec.z + hd],
      [0, -1, 0],
      roofRect,
      false,
      spec.aoBottom,
      spec.aoBottom,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1s, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

function mergeBuildingParts(parts: BoxPartSpec[]): THREE.BufferGeometry {
  const geos = parts.map(buildTexturedBoxPart);
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export type BuildingGeometryBank = Record<ZoneType, [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry]>;

/**
 * Generates normalized height=1.0 geometries for Zones R, C, I across LOD 0, 1, 2.
 * Instanced scale Y sets the exact building height per instance.
 */
export function createBuildingGeometryBank(): BuildingGeometryBank {
  // === RESIDENTIAL (R) ===
  const rLod0 = mergeBuildingParts([
    // Ground podium / lobby with darker base AO
    { w: 0.78, h: 0.16, d: 0.78, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 0, aoBottom: 0.50, aoTop: 0.80, cullBottom: true },
    // Main residential tower
    { w: 0.70, h: 0.68, d: 0.70, x: 0, y: 0.16, z: 0, wallTile: ATLAS_CELLS.RES_WALL, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 1, aoBottom: 0.72, aoTop: 0.98, cullBottom: true },
    // Balcony/cornice ledges
    { w: 0.75, h: 0.04, d: 0.75, x: 0, y: 0.50, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.68, aoTop: 0.92, cullBottom: true },
    { w: 0.74, h: 0.05, d: 0.74, x: 0, y: 0.84, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 0, aoBottom: 0.78, aoTop: 1.0, cullBottom: true },
    // Penthouse + AC unit + water tank
    { w: 0.42, h: 0.11, d: 0.42, x: 0, y: 0.89, z: 0, wallTile: ATLAS_CELLS.RES_WARM_WALL, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 0.5, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
    { w: 0.14, h: 0.07, d: 0.14, x: -0.18, y: 0.89, z: 0.18, wallTile: ATLAS_CELLS.ROOF_EQUIP, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.75, aoTop: 0.98, cullBottom: true },
  ]);

  const rLod1 = mergeBuildingParts([
    { w: 0.74, h: 0.84, d: 0.74, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.RES_WALL, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 1, aoBottom: 0.55, aoTop: 0.98, cullBottom: true },
    { w: 0.44, h: 0.16, d: 0.44, x: 0, y: 0.84, z: 0, wallTile: ATLAS_CELLS.RES_WARM_WALL, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 0, aoBottom: 0.78, aoTop: 1.0, cullBottom: true },
  ]);

  // LOD 2: 5-face box (10 triangles, bottom culled)
  const rLod2 = mergeBuildingParts([
    { w: 0.74, h: 1.0, d: 0.74, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.RES_WALL, roofTile: ATLAS_CELLS.RES_ROOF, windowUvScale: 1, aoBottom: 0.55, aoTop: 1.0, cullBottom: true },
  ]);

  // === COMMERCIAL (C) ===
  const cLod0 = mergeBuildingParts([
    // Podium atrium
    { w: 0.84, h: 0.14, d: 0.84, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 0.4, aoBottom: 0.50, aoTop: 0.82, cullBottom: true },
    // Lower glass shaft
    { w: 0.72, h: 0.48, d: 0.72, x: 0, y: 0.14, z: 0, wallTile: ATLAS_CELLS.COM_GLASS, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.75, aoTop: 0.98, cullBottom: true },
    // Setback mechanical floor trim
    { w: 0.75, h: 0.04, d: 0.75, x: 0, y: 0.62, z: 0, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 0, aoBottom: 0.70, aoTop: 0.95, cullBottom: true },
    // Upper tower
    { w: 0.58, h: 0.26, d: 0.58, x: 0, y: 0.66, z: 0, wallTile: ATLAS_CELLS.COM_FIN_GLASS, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.82, aoTop: 1.0, cullBottom: true },
    // Crown mechanical + spire + AC chillers
    { w: 0.30, h: 0.05, d: 0.30, x: 0.08, y: 0.92, z: -0.06, wallTile: ATLAS_CELLS.ROOF_EQUIP, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.80, aoTop: 1.0, cullBottom: true },
    { w: 0.05, h: 0.14, d: 0.05, x: -0.12, y: 0.92, z: 0.12, wallTile: ATLAS_CELLS.TRIM_CORNICE, roofTile: ATLAS_CELLS.TRIM_CORNICE, windowUvScale: 0, aoBottom: 0.85, aoTop: 1.0, cullBottom: true },
  ]);

  const cLod1 = mergeBuildingParts([
    { w: 0.74, h: 0.66, d: 0.74, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.COM_GLASS, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.55, aoTop: 0.96, cullBottom: true },
    { w: 0.58, h: 0.34, d: 0.58, x: 0, y: 0.66, z: 0, wallTile: ATLAS_CELLS.COM_FIN_GLASS, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.80, aoTop: 1.0, cullBottom: true },
  ]);

  const cLod2 = mergeBuildingParts([
    { w: 0.72, h: 1.0, d: 0.72, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.COM_GLASS, roofTile: ATLAS_CELLS.COM_ROOF, windowUvScale: 1, aoBottom: 0.55, aoTop: 1.0, cullBottom: true },
  ]);

  // === INDUSTRIAL (I) ===
  const iLod0 = mergeBuildingParts([
    // Wide factory hall
    { w: 0.88, h: 0.58, d: 0.84, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.IND_WALL, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.50, aoTop: 0.95, cullBottom: true },
    // Sawtooth / monitor roof bay
    { w: 0.72, h: 0.16, d: 0.30, x: 0, y: 0.58, z: -0.14, wallTile: ATLAS_CELLS.IND_VENT, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
    { w: 0.72, h: 0.16, d: 0.30, x: 0, y: 0.58, z: 0.18, wallTile: ATLAS_CELLS.IND_VENT, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0, aoBottom: 0.74, aoTop: 0.98, cullBottom: true },
    // Exhaust stacks
    { w: 0.12, h: 0.42, d: 0.12, x: 0.28, y: 0.58, z: -0.26, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.72, aoTop: 0.98, cullBottom: true },
    { w: 0.10, h: 0.34, d: 0.10, x: 0.12, y: 0.58, z: -0.26, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.72, aoTop: 0.98, cullBottom: true },
  ]);

  const iLod1 = mergeBuildingParts([
    { w: 0.88, h: 0.65, d: 0.84, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.IND_WALL, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.54, aoTop: 0.96, cullBottom: true },
    { w: 0.14, h: 0.35, d: 0.14, x: 0.26, y: 0.65, z: -0.22, wallTile: ATLAS_CELLS.TRIM_DETAIL, roofTile: ATLAS_CELLS.ROOF_EQUIP, windowUvScale: 0, aoBottom: 0.76, aoTop: 1.0, cullBottom: true },
  ]);

  const iLod2 = mergeBuildingParts([
    { w: 0.86, h: 0.85, d: 0.84, x: 0, y: 0, z: 0, wallTile: ATLAS_CELLS.IND_WALL, roofTile: ATLAS_CELLS.IND_ROOF, windowUvScale: 0.8, aoBottom: 0.54, aoTop: 1.0, cullBottom: true },
  ]);

  return {
    R: [rLod0, rLod1, rLod2],
    C: [cLod0, cLod1, cLod2],
    I: [iLod0, iLod1, iLod2],
  };
}

/**
 * Multi-part tree geometry (trunk + 2 canopy tiers) with baked vertex colors, bottom-center pivot.
 */
export function createTreeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.055, 0.08, 0.36, 6).toNonIndexed();
  trunk.translate(0, 0.18, 0);
  addVertexColor(trunk, 0.42, 0.28, 0.18);
  parts.push(trunk);

  const c1 = new THREE.DodecahedronGeometry(0.27, 0);
  c1.scale(1.0, 0.85, 1.0);
  c1.translate(0, 0.48, 0);
  addVertexColor(c1, 0.85, 0.92, 0.85);
  parts.push(c1);

  const c2 = new THREE.DodecahedronGeometry(0.20, 0);
  c2.translate(0.04, 0.68, -0.03);
  addVertexColor(c2, 1.0, 1.0, 1.0);
  parts.push(c2);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!merged) {
    throw new Error('Failed to merge tree geometry parts');
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Multi-part vehicle geometry (chassis + cabin + wheels silhouette) for road traffic.
 */
export function createVehicleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const body = new THREE.BoxGeometry(0.22, 0.09, 0.42);
  body.translate(0, 0.075, 0);
  addVertexColor(body, 0.92, 0.92, 0.95);
  parts.push(body);

  const cabin = new THREE.BoxGeometry(0.18, 0.08, 0.22);
  cabin.translate(0, 0.155, -0.02);
  addVertexColor(cabin, 0.25, 0.35, 0.48);
  parts.push(cabin);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Streetlight pole + arm geometry (non-emissive pole; lamp head is a separate emissive instanced mesh).
 */
export function createStreetLightPoleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pole = new THREE.CylinderGeometry(0.02, 0.028, 0.68, 5);
  pole.translate(0, 0.34, 0);
  parts.push(pole);

  const arm = new THREE.BoxGeometry(0.18, 0.022, 0.028);
  arm.translate(0.08, 0.67, 0);
  parts.push(arm);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function addVertexColor(geo: THREE.BufferGeometry, r: number, g: number, b: number): void {
  const count = geo.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = r;
    cols[i * 3 + 1] = g;
    cols[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
}
