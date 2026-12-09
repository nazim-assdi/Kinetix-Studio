test('cloth simulation pins its top edge and deforms under gravity and wind', () => {
  const { root, rig } = createClothRig(2.4, 2.2, 12, 10);
  const mesh = root.children[0] as THREE.Mesh;
  const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pinnedBefore = new THREE.Vector3().fromBufferAttribute(positions, 0);
  const freeIndex = 8 * 12 + 6;
  const freeBefore = new THREE.Vector3().fromBufferAttribute(positions, freeIndex);
  rig.step(1 / 30);
  rig.step(1 / 30);
  const pinnedAfter = new THREE.Vector3().fromBufferAttribute(positions, 0);
  const freeAfter = new THREE.Vector3().fromBufferAttribute(positions, freeIndex);
  assert.ok(pinnedBefore.distanceTo(pinnedAfter) < 1e-6, 'top cloth anchor stays pinned');
  assert.ok(freeBefore.distanceTo(freeAfter) > 1e-5, 'free fabric vertices respond to forces');
  assert.ok(Array.from(positions.array).every(Number.isFinite));
  rig.dispose();
});