import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applySharedSceneKeyframes,
  getSharedSceneChannelKeys,
  getSharedScenePropertyKeys,
  updateSharedSceneChannelKeyframe,
  hasSharedSceneKeyframeAtTime,
  parseShared3DScene,
  removeSharedSceneKeyframeAtTime,
  removeSharedSceneChannelKeyframe,
  removeSharedScenePropertyKeyframe,
  serializeShared3DScene,
  setSharedSceneChannelTangentMode,
  upsertSharedSceneChannelKeyframe,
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


test('Position X/Y/Z and Rotation X/Y/Z use independent scalar keyframe clocks', () => {
  const object = new THREE.Group();
  upsertSharedSceneChannelKeyframe(object, 0, 'positionX', 0);
  upsertSharedSceneChannelKeyframe(object, 2, 'positionX', 20);
  upsertSharedSceneChannelKeyframe(object, 1, 'positionY', 8);
  upsertSharedSceneChannelKeyframe(object, 3, 'positionY', 16);
  upsertSharedSceneChannelKeyframe(object, 0, 'positionZ', -4);
  upsertSharedSceneChannelKeyframe(object, 4, 'positionZ', 4);
  upsertSharedSceneChannelKeyframe(object, 0, 'rotationX', 0);
  upsertSharedSceneChannelKeyframe(object, 2, 'rotationX', 90);
  upsertSharedSceneChannelKeyframe(object, 1, 'rotationY', 30);
  upsertSharedSceneChannelKeyframe(object, 3, 'rotationY', 60);
  upsertSharedSceneChannelKeyframe(object, 0, 'rotationZ', 0);
  upsertSharedSceneChannelKeyframe(object, 4, 'rotationZ', -120);
  (['positionX', 'positionZ', 'rotationX', 'rotationZ'] as const).forEach((channel) => {
    updateSharedSceneChannelKeyframe(object, 0, channel, { easing: 'linear' });
  });

  applySharedSceneKeyframes(object, 1);
  assert.ok(Math.abs(object.position.x - 10) < 0.0001);
  assert.ok(Math.abs(object.position.y - 8) < 0.0001);
  assert.ok(Math.abs(object.position.z + 2) < 0.0001);
  assert.ok(Math.abs(THREE.MathUtils.radToDeg(object.rotation.x) - 45) < 0.0001);
  assert.ok(Math.abs(THREE.MathUtils.radToDeg(object.rotation.y) - 30) < 0.0001);
  assert.ok(Math.abs(THREE.MathUtils.radToDeg(object.rotation.z) + 30) < 0.0001);
});

test('moving or deleting one axis key does not touch sibling axes or Scale', () => {
  const object = new THREE.Group();
  upsertSharedSceneChannelKeyframe(object, 0, 'positionX', 0);
  upsertSharedSceneChannelKeyframe(object, 1, 'positionX', 10);
  upsertSharedSceneChannelKeyframe(object, 0.5, 'positionY', 5);
  upsertSharedSceneChannelKeyframe(object, 0.75, 'rotationZ', 45);
  upsertSharedSceneChannelKeyframe(object, 2, 'scale', [2, 2, 2]);

  const moving = getSharedSceneChannelKeys(object, 'positionX').find((key) => key.time === 1);
  assert.ok(moving);
  removeSharedSceneChannelKeyframe(object, 1, 'positionX');
  upsertSharedSceneChannelKeyframe(object, 1.5, 'positionX', moving.value as number);

  assert.deepEqual(getSharedSceneChannelKeys(object, 'positionX').map((key) => key.time), [0, 1.5]);
  assert.deepEqual(getSharedSceneChannelKeys(object, 'positionY').map((key) => key.time), [0.5]);
  assert.deepEqual(getSharedSceneChannelKeys(object, 'rotationZ').map((key) => key.time), [0.75]);
  assert.deepEqual(getSharedSceneChannelKeys(object, 'scale').map((key) => key.time), [2]);
});

test('legacy position and quaternion keys appear as X/Y/Z channels without losing source values', () => {
  const object = new THREE.Group();
  object.userData.transformKeys = [
    {
      time: 0,
      position: [1, 2, 3],
      quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 6, Math.PI / 3)).toArray(),
      scale: [1, 1, 1],
      easing: 'linear',
    },
    {
      time: 2,
      position: [5, 6, 7],
      quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, Math.PI / 3, Math.PI / 2)).toArray(),
      scale: [2, 2, 2],
      easing: 'linear',
    },
  ];
  assert.deepEqual(getSharedSceneChannelKeys(object, 'positionX').map((key) => key.value), [1, 5]);
  assert.deepEqual(getSharedSceneChannelKeys(object, 'positionY').map((key) => key.value), [2, 6]);
  const rotationY = getSharedSceneChannelKeys(object, 'rotationY').map((key) =>
    Math.round((key.value as number) * 1e6) / 1e6
  );
  assert.deepEqual(rotationY, [30, 60]);
  upsertSharedSceneChannelKeyframe(object, 1, 'positionX', 99);
  assert.deepEqual(getSharedSceneChannelKeys(object, 'positionX').map((key) => key.time), [0, 1, 2]);
  assert.deepEqual(getSharedSceneChannelKeys(object, 'positionY').map((key) => key.time), [0, 2]);
  assert.deepEqual(getSharedSceneChannelKeys(object, 'rotationZ').map((key) => key.time), [0, 2]);
});

test('axis keyframes survive shared-scene project serialization', () => {
  const scene = new THREE.Scene();
  const object = new THREE.Group();
  object.userData = { kinetixObject: true, kinetixId: 'axis-track-object' };
  upsertSharedSceneChannelKeyframe(object, 0.5, 'positionX', 12);
  upsertSharedSceneChannelKeyframe(object, 1.25, 'rotationY', 45);
  scene.add(object);
  const restored = parseShared3DScene(serializeShared3DScene(scene));
  assert.ok(restored);
  let loaded: THREE.Object3D | null = null;
  restored.traverse((entry) => {
    if (entry.userData.kinetixId === 'axis-track-object') loaded = entry;
  });
  assert.ok(loaded);
  assert.deepEqual(getSharedSceneChannelKeys(loaded, 'positionX').map((key) => key.time), [0.5]);
  assert.deepEqual(getSharedSceneChannelKeys(loaded, 'rotationY').map((key) => key.time), [1.25]);
});

test('Bezier tangent edits are stored per axis segment without changing adjacent curves', () => {
  const object = new THREE.Group();
  upsertSharedSceneChannelKeyframe(object, 0, 'positionX', 0);
  upsertSharedSceneChannelKeyframe(object, 1, 'positionX', 10);
  upsertSharedSceneChannelKeyframe(object, 2, 'positionX', 5);
  upsertSharedSceneChannelKeyframe(object, 0, 'positionY', 0);
  upsertSharedSceneChannelKeyframe(object, 1, 'positionY', 20);

  const customCurve: [number, number, number, number] = [0.18, 0.72, 0.64, 1.28];
  assert.equal(updateSharedSceneChannelKeyframe(object, 0, 'positionX', {
    easing: 'bezier',
    bezier: customCurve,
  }), true);

  const xKeys = getSharedSceneChannelKeys(object, 'positionX');
  const yKeys = getSharedSceneChannelKeys(object, 'positionY');
  assert.deepEqual(xKeys[0].bezier, customCurve);
  assert.equal(xKeys[0].easing, 'bezier');
  assert.notDeepEqual(xKeys[1].bezier, customCurve, 'the adjacent Position X segment keeps its own curve');
  assert.notDeepEqual(yKeys[0].bezier, customCurve, 'the Position Y channel is untouched');
});


test('Auto tangent mode derives smooth handles from neighboring keyframes', () => {
  const object = new THREE.Group();
  upsertSharedSceneChannelKeyframe(object, 0, 'positionX', 0);
  upsertSharedSceneChannelKeyframe(object, 1, 'positionX', 10);
  upsertSharedSceneChannelKeyframe(object, 3, 'positionX', 14);

  assert.equal(setSharedSceneChannelTangentMode(object, 1, 'positionX', 'auto'), true);
  const keys = getSharedSceneChannelKeys(object, 'positionX');
  const incoming = keys[0];
  const node = keys[1];
  assert.equal(node.tangentMode, 'auto');
  assert.equal(node.easing, 'bezier');
  assert.equal(incoming.easing, 'bezier');
  assert.ok(incoming.bezier);
  assert.ok(node.bezier);

  const incomingSlope = ((keys[1].value as number) - (keys[0].value as number))
    * (1 - (incoming.bezier as [number, number, number, number])[3])
    / ((keys[1].time - keys[0].time) * (1 - (incoming.bezier as [number, number, number, number])[2]));
  const outgoingSlope = ((keys[2].value as number) - (keys[1].value as number))
    * (node.bezier as [number, number, number, number])[1]
    / ((keys[2].time - keys[1].time) * (node.bezier as [number, number, number, number])[0]);
  assert.ok(Math.abs(incomingSlope - outgoingSlope) < 1e-6, 'incoming and outgoing tangents have the same slope');
});

test('Continuous tangent mode aligns the opposite handle; Broken mode preserves independent handles', () => {
  const object = new THREE.Group();
  upsertSharedSceneChannelKeyframe(object, 0, 'positionY', 0);
  upsertSharedSceneChannelKeyframe(object, 1, 'positionY', 10);
  upsertSharedSceneChannelKeyframe(object, 2, 'positionY', 20);
  updateSharedSceneChannelKeyframe(object, 0, 'positionY', {
    easing: 'bezier',
    bezier: [0.4, 0.15, 0.75, 0.35],
  });
  updateSharedSceneChannelKeyframe(object, 1, 'positionY', {
    easing: 'bezier',
    bezier: [0.2, 0.7, 0.6, 0.9],
  });

  assert.equal(setSharedSceneChannelTangentMode(object, 1, 'positionY', 'continuous'), true);
  let keys = getSharedSceneChannelKeys(object, 'positionY');
  const incoming = keys[0].bezier as [number, number, number, number];
  const outgoing = keys[1].bezier as [number, number, number, number];
  const incomingSlope = (10 * (1 - incoming[3])) / (1 * (1 - incoming[2]));
  const outgoingSlope = (10 * outgoing[1]) / (1 * outgoing[0]);
  assert.ok(Math.abs(incomingSlope - outgoingSlope) < 1e-6);
  assert.equal(keys[1].tangentMode, 'continuous');

  const beforeBroken = keys.map((key) => key.bezier && [...key.bezier]);
  assert.equal(setSharedSceneChannelTangentMode(object, 1, 'positionY', 'broken'), true);
  keys = getSharedSceneChannelKeys(object, 'positionY');
  assert.equal(keys[1].tangentMode, 'broken');
  assert.deepEqual(keys.map((key) => key.bezier), beforeBroken);
});

test('Tangent modes and per-segment handles survive shared-scene serialization', () => {
  const scene = new THREE.Scene();
  const object = new THREE.Group();
  object.userData = { kinetixObject: true, kinetixId: 'tangent-mode-object' };
  upsertSharedSceneChannelKeyframe(object, 0, 'rotationZ', 0);
  upsertSharedSceneChannelKeyframe(object, 1, 'rotationZ', 45);
  upsertSharedSceneChannelKeyframe(object, 2, 'rotationZ', 90);
  setSharedSceneChannelTangentMode(object, 1, 'rotationZ', 'auto');
  scene.add(object);

  const restored = parseShared3DScene(serializeShared3DScene(scene));
  assert.ok(restored);
  let loaded: THREE.Object3D | null = null;
  restored.traverse((entry) => {
    if (entry.userData.kinetixId === 'tangent-mode-object') loaded = entry;
  });
  assert.ok(loaded);
  const keys = getSharedSceneChannelKeys(loaded, 'rotationZ');
  assert.equal(keys[1].tangentMode, 'auto');
  assert.deepEqual(keys[0].bezier, getSharedSceneChannelKeys(object, 'rotationZ')[0].bezier);
  assert.deepEqual(keys[1].bezier, getSharedSceneChannelKeys(object, 'rotationZ')[1].bezier);
});
