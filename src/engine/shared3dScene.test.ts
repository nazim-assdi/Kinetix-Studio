import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applySharedSceneKeyframes, hasSharedSceneKeyframeAtTime, parseShared3DScene, removeSharedSceneKeyframeAtTime, serializeShared3DScene, upsertSharedSceneKeyframe } from './shared3dScene';

test('Shared 3D scene round-trips objects, stable IDs and editable materials', () => {
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 3), new THREE.MeshPhysicalMaterial({ color: '#8aa9d5', roughness: 0.35 }));
  mesh.name = 'Shared Cube';
  mesh.userData = { kinetixObject: true, kinetixId: 'shared-cube-1', kinetixKind: 'mesh' };
  mesh.position.set(2, 3, 4);
  scene.add(mesh);
  const document = serializeShared3DScene(scene);
  assert.equal(serializeShared3DScene(scene), document, 'unchanged objects must serialize deterministically');
  const restored = parseShared3DScene(document);
  let object: THREE.Object3D | undefined;
  restored?.traverse((entry) => { if (entry.userData.kinetixId === 'shared-cube-1') object = entry; });
  assert.ok(restored);
  assert.ok(object);
  assert.equal(object.name, 'Shared Cube');
  assert.deepEqual(object.position.toArray(), [2, 3, 4]);
  assert.equal(((object as THREE.Mesh).material as THREE.MeshPhysicalMaterial).roughness, 0.35);
});

test('Shared 3D scene keyframes evaluate at the Timeline playhead', () => {
  const object = new THREE.Group();
  object.userData.transformKeys = [
    { time: 0, position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1], easing: 'linear' },
    { time: 2, position: [10, 4, -2], quaternion: [0, 0, 0, 1], scale: [3, 3, 3], easing: 'linear' },
  ];
  applySharedSceneKeyframes(object, 1);
  assert.deepEqual(object.position.toArray(), [5, 2, -1]);
  assert.deepEqual(object.scale.toArray(), [2, 2, 2]);
});

test('Shared 3D keyframes can be created, replaced and removed at the playhead', () => {
  const object = new THREE.Group();
  object.position.set(1, 2, 3);
  upsertSharedSceneKeyframe(object, 1);
  assert.equal(hasSharedSceneKeyframeAtTime(object, 1.01), true);
  object.position.set(4, 5, 6);
  const replacement = upsertSharedSceneKeyframe(object, 1.01);
  const keys = object.userData.transformKeys as Array<{ time: number; position: number[] }>;
  assert.equal(keys.length, 1);
  assert.deepEqual(replacement.position, [4, 5, 6]);
  assert.equal(removeSharedSceneKeyframeAtTime(object, 1), true);
  assert.equal(hasSharedSceneKeyframeAtTime(object, 1), false);
  assert.equal(removeSharedSceneKeyframeAtTime(object, 1), false);
});


test('Shared 3D transform sub-tracks evaluate independent easing curves', () => {
  const object = new THREE.Group();
  object.userData.transformKeys = [
    {
      time: 0,
      position: [0, 0, 0],
      quaternion: [0, 0, 0, 1],
      scale: [1, 1, 1],
      easing: 'linear',
      easingByProperty: { position: 'ease-in', rotation: 'ease-out', scale: 'linear' },
    },
    {
      time: 2,
      position: [10, 0, 0],
      quaternion: [0, 0, 1, 0],
      scale: [3, 3, 3],
      easing: 'linear',
    },
  ];
  applySharedSceneKeyframes(object, 1);
  assert.ok(Math.abs(object.position.x - 2.5) < 0.0001, 'Position uses its own ease-in curve');
  assert.ok(Math.abs(object.scale.x - 2) < 0.0001, 'Scale remains linear');
  assert.ok(Math.abs(object.quaternion.z - Math.sin(Math.PI * 0.375)) < 0.0001,
    'Rotation uses its own ease-out curve');
});
