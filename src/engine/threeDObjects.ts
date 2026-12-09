import * as THREE from 'three';

export type KinetixPrimitiveKind = 'cube' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane';

const PRIMITIVE_LABELS: Record<KinetixPrimitiveKind, string> = {
  cube: 'Cube',
  sphere: 'Sphere',
  cylinder: 'Cylinder',
  cone: 'Cone',
  torus: 'Torus',
  plane: 'Plane',
};

/** Build a lightweight, editable Three.js primitive for the Kinetix Orbit viewport. */
export function createKinetixPrimitive(
  kind: KinetixPrimitiveKind,
  id: string,
  color = '#83A9D7',
): THREE.Mesh {
  let geometry: THREE.BufferGeometry;
  switch (kind) {
    case 'cube':
      geometry = new THREE.BoxGeometry(1, 1, 1);
      break;
    case 'sphere':
      geometry = new THREE.SphereGeometry(0.62, 32, 24);
      break;
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(0.48, 0.48, 1, 32);
      break;
    case 'cone':
      geometry = new THREE.ConeGeometry(0.58, 1.15, 32);
      break;
    case 'torus':
      geometry = new THREE.TorusGeometry(0.5, 0.16, 16, 48);
      break;
    case 'plane':
      geometry = new THREE.PlaneGeometry(1.5, 1.5);
      break;
  }

  const material = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.38,
    metalness: 0.12,
    clearcoat: 0.18,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = PRIMITIVE_LABELS[kind];
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (kind === 'plane') {
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.015;
  } else {
    mesh.position.y = kind === 'torus' ? 0.65 : kind === 'sphere' ? 0.62 : 0.5;
  }
  mesh.userData = {
    kinetixObject: true,
    kinetixId: id,
    kinetixKind: kind,
  };
  return mesh;
}
