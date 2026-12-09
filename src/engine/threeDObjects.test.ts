import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createKinetixPrimitive, type KinetixPrimitiveKind } from './threeDObjects';

test('Kinetix Three.js primitives are identifiable, editable scene objects', () => {
  const kinds: KinetixPrimitiveKind[] = ['cube', 'sphere', 'cylinder', 'cone', 'torus', 'plane'];
  for (const kind of kinds) {
    const mesh = createKinetixPrimitive(kind, 'test-' + kind);
    assert.equal(mesh.isMesh, true);
    assert.equal(mesh.userData.kinetixObject, true);
    assert.equal(mesh.userData.kinetixId, 'test-' + kind);
    assert.equal(mesh.userData.kinetixKind, kind);
    assert.ok(mesh.geometry instanceof THREE.BufferGeometry);
    assert.ok(mesh.material instanceof THREE.MeshPhysicalMaterial);
    assert.equal(mesh.castShadow, true);
    assert.equal(mesh.receiveShadow, true);
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }
});

test('Kinetix plane primitive is placed on the horizontal ground plane', () => {
  const plane = createKinetixPrimitive('plane', 'plane-test');
  assert.ok(Math.abs(plane.rotation.x + Math.PI / 2) < 1e-9);
  assert.equal(plane.position.y, 0.015);
  plane.geometry.dispose();
  (plane.material as THREE.Material).dispose();
});
