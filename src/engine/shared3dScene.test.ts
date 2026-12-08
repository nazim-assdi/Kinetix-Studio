import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applySharedSceneKeyframes,
  getSharedScenePropertyKeys,
  hasSharedSceneKeyframeAtTime,
  parseShared3DScene,
  removeSharedSceneKeyframeAtTime,
  removeSharedScenePropertyKeyframe,
  serializeShared3DScene,
  upsertSharedSceneKeyframe,
  upsertSharedScenePropertyKeyframe,
} from './shared3dScene';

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


test('Position, Rotation and Scale evaluate from independent keyframe clocks', () => {
  const object = new THREE.Group();
  object.userData.transformTracks = {
    position: [
      { time: 0, value: [0, 0, 0], easing: 'linear' },
      { time: 2, value: [20, 0, 0], easing: 'linear' },
    ],
    rotation: [
      { time: 0, value: [0, 0, 0, 1], easing: 'linear' },
      { time: 1, value: [0, 0, 1, 0], easing: 'linear' },
      { time: 3, value: [0, 0, 0, 1], easing: 'linear' },
    ],
    scale: [
      { time: 0, value: [1, 1, 1], easing: 'linear' },
      { time: 4, value: [5, 5, 5], easing: 'linear' },
    ],
  };

  applySharedSceneKeyframes(object, 1);
  assert.deepEqual(object.position.toArray(), [10, 0, 0]);
  assert.ok(Math.abs(object.quaternion.z - 1) < 0.0001, 'Rotation lands on its own 1s key');
  assert.deepEqual(object.scale.toArray(), [2, 2, 2]);
});

test('Adding, retiming and removing one property key does not change the other tracks', () => {
  const object = new THREE.Group();
  upsertSharedScenePropertyKeyframe(object, 0, 'position', [0, 0, 0]);
  upsertSharedScenePropertyKeyframe(object, 2, 'position', [2, 0, 0]);
  upsertSharedScenePropertyKeyframe(object, 1, 'rotation', [0, 0, 0, 1]);
  upsertSharedScenePropertyKeyframe(object, 3, 'scale', [3, 3, 3]);

  const moved = getSharedScenePropertyKeys(object, 'position').find((key) => key.time === 2);
  assert.ok(moved);
  removeSharedScenePropertyKeyframe(object, 2, 'position');
  upsertSharedScenePropertyKeyframe(object, 2.5, 'position', moved.value as [number, number, number]);

  assert.deepEqual(getSharedScenePropertyKeys(object, 'position').map((key) => key.time), [0, 2.5]);
  assert.deepEqual(getSharedScenePropertyKeys(object, 'rotation').map((key) => key.time), [1]);
  assert.deepEqual(getSharedScenePropertyKeys(object, 'scale').map((key) => key.time), [3]);
});

test('Legacy pose keys migrate lazily into independent property tracks without data loss', () => {
  const object = new THREE.Group();
  object.userData.transformKeys = [
    {
      time: 0,
      position: [0, 0, 0],
      quaternion: [0, 0, 0, 1],
      scale: [1, 1, 1],
      easing: 'linear',
    },
    {
      time: 2,
      position: [10, 0, 0],
      quaternion: [0, 0, 1, 0],
      scale: [3, 3, 3],
      easing: 'linear',
    },
  ];

  const legacyPosition = getSharedScenePropertyKeys(object, 'position');
  assert.deepEqual(legacyPosition.map((key) => key.time), [0, 2]);
  upsertSharedScenePropertyKeyframe(object, 1, 'position', [99, 0, 0]);
  assert.deepEqual(getSharedScenePropertyKeys(object, 'position').map((key) => key.time), [0, 1, 2]);
  assert.deepEqual(getSharedScenePropertyKeys(object, 'rotation').map((key) => key.time), [0, 2]);
  assert.deepEqual(getSharedScenePropertyKeys(object, 'scale').map((key) => key.time), [0, 2]);
  assert.equal((object.userData.transformKeys as Array<{ time: number }>).length, 2,
    'legacy snapshots remain intact for older tools');
});



test('Independent transform tracks survive shared-scene project serialization', () => {
  const scene = new THREE.Scene();
  const object = new THREE.Group();
  object.name = 'Animated Independent Object';
  object.userData = {
    kinetixObject: true,
    kinetixId: 'independent-track-object',
    transformTracks: {
      position: [
        { time: 0.25, value: [1, 2, 3], easing: 'ease-in' },
        { time: 1.5, value: [4, 5, 6], easing: 'linear' },
      ],
      rotation: [
        { time: 0.75, value: [0, 0, 0, 1], easing: 'ease-out' },
      ],
      scale: [
        { time: 2.25, value: [2, 2, 2], easing: 'bezier', bezier: [0.3, 0.1, 0.7, 0.9] },
      ],
    },
  };
  scene.add(object);

  const document = serializeShared3DScene(scene);
  const restored = parseShared3DScene(document);
  assert.ok(restored);
  let loaded: THREE.Object3D | null = null;
  restored.traverse((entry) => {
    if (entry.userData.kinetixId === 'independent-track-object') loaded = entry;
  });
  assert.ok(loaded);
  assert.deepEqual(getSharedScenePropertyKeys(loaded, 'position').map((key) => key.time), [0.25, 1.5]);
  assert.deepEqual(getSharedScenePropertyKeys(loaded, 'rotation').map((key) => key.time), [0.75]);
  assert.deepEqual(getSharedScenePropertyKeys(loaded, 'scale').map((key) => key.time), [2.25]);
});
