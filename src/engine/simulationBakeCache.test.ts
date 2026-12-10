import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { parseShared3DScene, serializeShared3DScene } from './shared3dScene';
import {
  SHARED_SIMULATION_BAKE_CACHE_KEY,
  applySharedSimulationBakeFrame,
  captureSimulationBakeFrame,
  createSharedSceneSimulationBakeSourceHash,
  createSharedSimulationBakeCache,
  createSimulationBakeCaptureLayout,
  estimateSimulationBakeRawBytes,
  getSharedSceneSimulationBakeCacheInfo,
} from './simulationBakeCache';

function createFixture() {
  const root = new THREE.Group();
  root.name = 'Bake Test Scene';
  const simulation = new THREE.Group();
  simulation.name = 'Cloth Test';
  simulation.userData.kinetixObject = true;
  simulation.userData.kinetixId = 'bake-cloth-test';
  simulation.userData.kinetixSimulationConfig = {
    version: 1, type: 'cloth', settings: { gravity: 9.81 },
  };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(72), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(72), 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  mesh.userData.kinetixSimulationBakeDynamic = true;
  simulation.add(mesh);
  const instancedGeometry = new THREE.SphereGeometry(0.1, 5, 4);
  const instanced = new THREE.InstancedMesh(instancedGeometry, new THREE.MeshBasicMaterial(), 2);
  instanced.userData.kinetixSimulationBakeDynamic = true;
  instanced.setColorAt(0, new THREE.Color('#ff0000'));
  instanced.setColorAt(1, new THREE.Color('#00ff00'));
  simulation.add(instanced);
  root.add(simulation);
  return { root, simulation, mesh, instanced };
}

test('simulation bake cache captures geometry and instance states and interpolates exact frame data', () => {
  const { simulation, mesh, instanced } = createFixture();
  const layout = createSimulationBakeCaptureLayout(simulation);
  assert.ok(layout.stride > 0);
  assert.ok(layout.entries.length >= 2);
  assert.ok(estimateSimulationBakeRawBytes(layout, 2) > 0);
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const normal = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
  position.array[0] = 0;
  normal.array[0] = 0;
  mesh.geometry.setDrawRange(0, 12);
  const firstMatrix = new THREE.Matrix4().makeTranslation(0, 0, 0);
  instanced.setMatrixAt(0, firstMatrix);
  instanced.instanceMatrix.needsUpdate = true;
  const firstFrame = captureSimulationBakeFrame(simulation, layout);
  assert.ok(firstFrame);
  assert.equal(firstFrame.length, 16 + 12 + 12 + 32 + 6);

  position.array[0] = 2;
  normal.array[0] = 1;
  mesh.geometry.setDrawRange(0, 18);
  const secondMatrix = new THREE.Matrix4().makeTranslation(4, 6, 8);
  instanced.setMatrixAt(0, secondMatrix);
  instanced.instanceMatrix.needsUpdate = true;
  const secondFrame = captureSimulationBakeFrame(simulation, layout);
  assert.ok(secondFrame);
  assert.ok(secondFrame.length > firstFrame.length);

  const sourceHash = 'test-source-hash';
  simulation.userData[SHARED_SIMULATION_BAKE_CACHE_KEY] =
    createSharedSimulationBakeCache(layout, [firstFrame, secondFrame], 30, 1 / 30, sourceHash);

  position.array[0] = -20;
  position.needsUpdate = true;
  instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-20, -20, -20));
  instanced.instanceMatrix.needsUpdate = true;

  assert.equal(applySharedSimulationBakeFrame(simulation, 1 / 60, sourceHash), true);
  assert.ok(Math.abs(position.array[0] - 1) < 1e-5);
  assert.equal(mesh.geometry.drawRange.count, 15);
  const restoredMatrix = new THREE.Matrix4();
  instanced.getMatrixAt(0, restoredMatrix);
  const restoredPosition = new THREE.Vector3().setFromMatrixPosition(restoredMatrix);
  assert.ok(restoredPosition.distanceTo(new THREE.Vector3(2, 3, 4)) < 1e-5);
  assert.equal(applySharedSimulationBakeFrame(simulation, 1, 'different-source'), false);
});

test('bake cache survives shared scene project serialization and cache blobs do not invalidate their own source hash', () => {
  const { root, simulation } = createFixture();
  const layout = createSimulationBakeCaptureLayout(simulation);
  const frame = captureSimulationBakeFrame(simulation, layout);
  assert.ok(frame);
  const context = { width: 1920, height: 1080, fps: 30, duration: 2 };
  const tracks = [{ id: 'video-1', visible: true, solo: false }];
  const clips = [{ id: 'model-1', start: 0, duration: 2, kind: 'file' }];
  const initialDocument = serializeShared3DScene(root);
  const sourceHash = createSharedSceneSimulationBakeSourceHash(initialDocument, context, tracks, clips);
  const cacheDocumentRoot = parseShared3DScene(initialDocument);
  assert.ok(cacheDocumentRoot);
  cacheDocumentRoot.children[0].userData[SHARED_SIMULATION_BAKE_CACHE_KEY] =
    createSharedSimulationBakeCache(layout, [frame], 30, 0, sourceHash);

  // The real bake path attaches blobs to a freshly parsed project document,
  // then serializes it; this must not change the cache's source fingerprint.
  const savedDocument = serializeShared3DScene(cacheDocumentRoot);
  const restored = parseShared3DScene(savedDocument);
  assert.ok(restored);
  const restoredSimulation = restored.children[0];
  assert.equal(
    createSharedSceneSimulationBakeSourceHash(savedDocument, context, tracks, clips),
    sourceHash,
  );
  assert.deepEqual(
    getSharedSceneSimulationBakeCacheInfo(restored, sourceHash),
    { total: 1, valid: 1, frameCount: 1, fps: 30, duration: 0 },
  );
  assert.equal(applySharedSimulationBakeFrame(restoredSimulation, 0, sourceHash), true);
  assert.notEqual(
    createSharedSceneSimulationBakeSourceHash(savedDocument, context, [{ ...tracks[0], visible: false }], clips),
    sourceHash,
  );
});

test('bake cache source hash changes when shared scene objects change', () => {
  const { root, simulation } = createFixture();
  const document = serializeShared3DScene(root);
  const hashA = createSharedSceneSimulationBakeSourceHash(document, {}, [], []);
  simulation.position.x = 1.25;
  const changed = serializeShared3DScene(root);
  const hashB = createSharedSceneSimulationBakeSourceHash(changed, {}, [], []);
  assert.notEqual(hashA, hashB);
});
