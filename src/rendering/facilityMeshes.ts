import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FacilityType } from '../simulation/utilitiesAndServices';

interface ColoredPartSpec {
  geo: THREE.BufferGeometry;
  color: number;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

function bakeParts(parts: ColoredPartSpec[]): THREE.BufferGeometry {
  const converted: THREE.BufferGeometry[] = [];
  const tmpColor = new THREE.Color();

  for (const p of parts) {
    let g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    p.geo.dispose();
    if (p.rx) g.rotateX(p.rx);
    if (p.ry) g.rotateY(p.ry);
    if (p.rz) g.rotateZ(p.rz);
    if (p.x || p.y || p.z) {
      g.translate(p.x ?? 0, p.y ?? 0, p.z ?? 0);
    }

    const posAttr = g.getAttribute('position');
    const colors = new Float32Array(posAttr.count * 3);
    tmpColor.setHex(p.color);
    for (let i = 0; i < posAttr.count; i++) {
      // Subtle vertical AO gradient from base (y=0) upward
      const py = posAttr.getY(i);
      const ao = Math.min(1.0, 0.72 + Math.max(0, py) * 0.14);
      colors[i * 3] = tmpColor.r * ao;
      colors[i * 3 + 1] = tmpColor.g * ao;
      colors[i * 3 + 2] = tmpColor.b * ao;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    converted.push(g);
  }

  const merged = mergeGeometries(converted, false);
  converted.forEach((g) => g.dispose());
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export interface FacilityGeometryBank {
  facilities: Record<FacilityType, THREE.BufferGeometry>;
  windRotor: THREE.BufferGeometry;
  fireTruck: THREE.BufferGeometry;
  smokePuff: THREE.BufferGeometry;
  constructionRig: THREE.BufferGeometry;
  dispose: () => void;
}

export function createFacilityGeometryBank(): FacilityGeometryBank {
  // 1. Coal Power Plant (2x2 footprint centered at 0,0, bottom y=0)
  const coalPlant = bakeParts([
    { geo: new THREE.BoxGeometry(1.86, 0.12, 1.86), color: 0x334155, y: 0.06 },
    { geo: new THREE.BoxGeometry(0.95, 0.95, 1.35), color: 0x64748b, x: -0.36, y: 0.59 },
    { geo: new THREE.BoxGeometry(0.88, 0.12, 1.28), color: 0x1e293b, x: -0.36, y: 1.12 },
    // Two hyperboloid-style tapered cooling towers
    { geo: new THREE.CylinderGeometry(0.24, 0.34, 1.45, 12), color: 0x94a3b8, x: 0.45, y: 0.84, z: -0.38 },
    { geo: new THREE.CylinderGeometry(0.24, 0.34, 1.45, 12), color: 0x94a3b8, x: 0.45, y: 0.84, z: 0.38 },
    // Tall red-banded smokestack
    { geo: new THREE.CylinderGeometry(0.09, 0.14, 2.35, 10), color: 0x475569, x: -0.45, y: 1.29, z: -0.48 },
    { geo: new THREE.CylinderGeometry(0.10, 0.105, 0.25, 10), color: 0xef4444, x: -0.45, y: 2.24, z: -0.48 },
  ]);

  // 2. Wind Turbine tower (1x1 footprint, blades are separate spinning mesh)
  const windTurbine = bakeParts([
    { geo: new THREE.BoxGeometry(0.56, 0.10, 0.56), color: 0x64748b, y: 0.05 },
    { geo: new THREE.CylinderGeometry(0.055, 0.11, 2.4, 10), color: 0xf1f5f9, y: 1.3 },
    { geo: new THREE.BoxGeometry(0.18, 0.16, 0.34), color: 0xe2e8f0, y: 2.52, z: -0.02 },
  ]);

  // Wind Turbine 3-blade rotor centered at origin (mounted at y=2.52, z=0.17)
  const windRotor = bakeParts([
    { geo: new THREE.CylinderGeometry(0.06, 0.06, 0.12, 8), color: 0xcbd5e1, rx: Math.PI / 2 },
    { geo: new THREE.BoxGeometry(0.07, 0.92, 0.025), color: 0xffffff, y: 0.46 },
    { geo: new THREE.BoxGeometry(0.07, 0.92, 0.025), color: 0xffffff, x: 0.40, y: -0.23, rz: (2 * Math.PI) / 3 },
    { geo: new THREE.BoxGeometry(0.07, 0.92, 0.025), color: 0xffffff, x: -0.40, y: -0.23, rz: -(2 * Math.PI) / 3 },
  ]);

  // 3. Water Pump Station (1x1)
  const waterPump = bakeParts([
    { geo: new THREE.BoxGeometry(0.86, 0.10, 0.86), color: 0x475569, y: 0.05 },
    { geo: new THREE.BoxGeometry(0.42, 0.52, 0.68), color: 0x0284c7, x: -0.18, y: 0.36 },
    { geo: new THREE.CylinderGeometry(0.24, 0.24, 0.95, 12), color: 0x38bdf8, x: 0.22, y: 0.58 },
    { geo: new THREE.CylinderGeometry(0.25, 0.25, 0.10, 12), color: 0xe0f2fe, x: 0.22, y: 1.06 },
    { geo: new THREE.CylinderGeometry(0.05, 0.05, 0.34, 8), color: 0x94a3b8, x: 0.02, y: 0.42, rz: Math.PI / 2 },
  ]);

  // 4. Sewage Treatment Plant (2x2)
  const sewagePlant = bakeParts([
    { geo: new THREE.BoxGeometry(1.88, 0.10, 1.88), color: 0x334155, y: 0.05 },
    { geo: new THREE.BoxGeometry(0.62, 0.65, 1.48), color: 0x0f766e, x: -0.52, y: 0.42 },
    // Two circular clarifier tanks with dark-teal water center
    { geo: new THREE.CylinderGeometry(0.42, 0.45, 0.38, 14), color: 0x94a3b8, x: 0.36, y: 0.29, z: -0.42 },
    { geo: new THREE.CylinderGeometry(0.34, 0.34, 0.40, 14), color: 0x14b8a6, x: 0.36, y: 0.30, z: -0.42 },
    { geo: new THREE.CylinderGeometry(0.42, 0.45, 0.38, 14), color: 0x94a3b8, x: 0.36, y: 0.29, z: 0.44 },
    { geo: new THREE.CylinderGeometry(0.34, 0.34, 0.40, 14), color: 0x14b8a6, x: 0.36, y: 0.30, z: 0.44 },
  ]);

  // 5. Fire Station (2x2)
  const fireStation = bakeParts([
    { geo: new THREE.BoxGeometry(1.84, 0.10, 1.84), color: 0x475569, y: 0.05 },
    { geo: new THREE.BoxGeometry(1.56, 0.85, 1.32), color: 0xdc2626, x: 0, y: 0.52, z: -0.1 },
    { geo: new THREE.BoxGeometry(1.64, 0.12, 1.40), color: 0xf8fafc, x: 0, y: 1.0, z: -0.1 },
    // Garage doors
    { geo: new THREE.BoxGeometry(0.48, 0.56, 0.06), color: 0xe2e8f0, x: -0.40, y: 0.38, z: 0.58 },
    { geo: new THREE.BoxGeometry(0.48, 0.56, 0.06), color: 0xe2e8f0, x: 0.35, y: 0.38, z: 0.58 },
    // Hose tower + beacon
    { geo: new THREE.BoxGeometry(0.38, 1.65, 0.38), color: 0xb91c1c, x: 0.52, y: 0.92, z: -0.45 },
    { geo: new THREE.BoxGeometry(0.16, 0.14, 0.16), color: 0xfef08a, x: 0.52, y: 1.82, z: -0.45 },
  ]);

  // 6. Police Station (1x1)
  const policeStation = bakeParts([
    { geo: new THREE.BoxGeometry(0.88, 0.10, 0.88), color: 0x334155, y: 0.05 },
    { geo: new THREE.BoxGeometry(0.76, 0.92, 0.72), color: 0x1d4ed8, y: 0.56 },
    { geo: new THREE.BoxGeometry(0.80, 0.12, 0.76), color: 0xf8fafc, y: 1.08 },
    { geo: new THREE.BoxGeometry(0.24, 0.42, 0.24), color: 0x38bdf8, y: 1.35 },
    { geo: new THREE.CylinderGeometry(0.025, 0.035, 0.45, 6), color: 0x94a3b8, x: 0.22, y: 1.35, z: -0.18 },
  ]);

  // 7. Hospital (2x2)
  const hospital = bakeParts([
    { geo: new THREE.BoxGeometry(1.88, 0.10, 1.88), color: 0x64748b, y: 0.05 },
    { geo: new THREE.BoxGeometry(1.66, 0.65, 1.48), color: 0xf1f5f9, y: 0.42 },
    { geo: new THREE.BoxGeometry(1.12, 1.45, 1.05), color: 0xe2e8f0, x: -0.12, y: 1.45 },
    // Red cross emblem on rooftop & front
    { geo: new THREE.BoxGeometry(0.56, 0.06, 0.16), color: 0xef4444, x: -0.12, y: 2.20 },
    { geo: new THREE.BoxGeometry(0.16, 0.06, 0.56), color: 0xef4444, x: -0.12, y: 2.20 },
    // Ambulance bay canopy
    { geo: new THREE.BoxGeometry(0.68, 0.12, 0.42), color: 0x38bdf8, x: 0.52, y: 0.54, z: 0.66 },
  ]);

  // 8. School (1x1)
  const school = bakeParts([
    { geo: new THREE.BoxGeometry(0.88, 0.08, 0.88), color: 0x64748b, y: 0.04 },
    { geo: new THREE.BoxGeometry(0.80, 0.56, 0.68), color: 0xd97706, y: 0.36 },
    { geo: new THREE.BoxGeometry(0.84, 0.10, 0.72), color: 0x9a3412, y: 0.69 },
    // Bell / clock tower
    { geo: new THREE.BoxGeometry(0.24, 0.55, 0.24), color: 0xfef3c7, y: 1.0 },
    { geo: new THREE.ConeGeometry(0.20, 0.28, 4), color: 0x7c2d12, y: 1.41, ry: Math.PI / 4 },
  ]);

  // 9. Emergency Fire Truck (oriented along +X)
  const fireTruck = bakeParts([
    { geo: new THREE.BoxGeometry(0.46, 0.14, 0.22), color: 0xdc2626, y: 0.11 },
    { geo: new THREE.BoxGeometry(0.15, 0.16, 0.20), color: 0xef4444, x: 0.16, y: 0.19 },
    { geo: new THREE.BoxGeometry(0.32, 0.05, 0.09), color: 0xe2e8f0, x: -0.06, y: 0.21 },
    { geo: new THREE.BoxGeometry(0.06, 0.05, 0.14), color: 0xfef08a, x: 0.16, y: 0.29 },
    { geo: new THREE.BoxGeometry(0.10, 0.07, 0.24), color: 0x0f172a, x: 0.14, y: 0.035 },
    { geo: new THREE.BoxGeometry(0.10, 0.07, 0.24), color: 0x0f172a, x: -0.14, y: 0.035 },
  ]);

  // 10. Low-poly Smoke / Fire puff
  const rawSmokePuff = new THREE.DodecahedronGeometry(0.26, 0);
  const smokePuff = rawSmokePuff.index ? rawSmokePuff.toNonIndexed() : rawSmokePuff;
  smokePuff.computeVertexNormals();

  // 11. Construction Scaffolding + Yellow Tower Crane (normalized 1x1x1 box footprint)
  const constructionRig = bakeParts([
    // 4 corner scaffolding columns
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: -0.43, y: 0.51, z: -0.43 },
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: 0.43, y: 0.51, z: -0.43 },
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: -0.43, y: 0.51, z: 0.43 },
    { geo: new THREE.BoxGeometry(0.05, 1.02, 0.05), color: 0xf97316, x: 0.43, y: 0.51, z: 0.43 },
    // Horizontal scaffold rails
    { geo: new THREE.BoxGeometry(0.90, 0.04, 0.04), color: 0xfb923c, x: 0, y: 0.52, z: 0.43 },
    { geo: new THREE.BoxGeometry(0.90, 0.04, 0.04), color: 0xfb923c, x: 0, y: 0.52, z: -0.43 },
    { geo: new THREE.BoxGeometry(0.04, 0.04, 0.90), color: 0xfb923c, x: 0.43, y: 0.52, z: 0 },
    { geo: new THREE.BoxGeometry(0.04, 0.04, 0.90), color: 0xfb923c, x: -0.43, y: 0.52, z: 0 },
    // Yellow Tower Crane mast + jib + counterweight
    { geo: new THREE.BoxGeometry(0.09, 0.45, 0.09), color: 0xfacc15, x: 0.16, y: 1.22, z: 0.12 },
    { geo: new THREE.BoxGeometry(0.82, 0.07, 0.07), color: 0xfacc15, x: -0.04, y: 1.44, z: 0.12 },
    { geo: new THREE.BoxGeometry(0.16, 0.11, 0.11), color: 0x475569, x: 0.30, y: 1.42, z: 0.12 },
    { geo: new THREE.BoxGeometry(0.02, 0.24, 0.02), color: 0xe2e8f0, x: -0.34, y: 1.30, z: 0.12 },
  ]);

  const facilities: Record<FacilityType, THREE.BufferGeometry> = {
    coalPlant,
    windTurbine,
    waterPump,
    sewagePlant,
    fireStation,
    policeStation,
    hospital,
    school,
  };

  return {
    facilities,
    windRotor,
    fireTruck,
    smokePuff,
    constructionRig,
    dispose: () => {
      Object.values(facilities).forEach((g) => g.dispose());
      windRotor.dispose();
      fireTruck.dispose();
      smokePuff.dispose();
      constructionRig.dispose();
    },
  };
}
