import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createSharedSceneSimulation,
  disposeSharedSceneSimulations,
  hydrateSharedSceneSimulations,
  syncSharedSceneSimulationSettings,
} from './sharedSceneSimulations';
import type { SceneSimulationRig, SceneSimulationType } from './sceneSimulations3d';
import { parseShared3DScene, serializeShared3DScene } from './shared3dScene';

const types: SceneSimulationType[] = ['cloth', 'soft-body', 'fem-soft-body', 'fluid', 'hair'];

test('shared-scene simulation registry creates and steps each supported solver', () => {
  for (const [index, type] of types.entries()) {
    const object = createSharedSceneSimulation(type, 'simulation-test-' + index);
    const rig = object.userData.kinetixSimulation as SceneSimulationRig | undefined;
    assert.ok(rig, type + ' should attach a runtime solver');
    assert.equal(rig.type, type);
    assert.equal(object.userData.kinetixSimulationConfig?.type, type);
    assert.ok(object.children.length > 0, type + ' should create visible scene geometry');
    rig.step(1 / 60);
    syncSharedSceneSimulationSettings(object);
    assert.ok(object.userData.kinetixSimulationConfig.settings, 'solver settings should remain serializable');
    disposeSharedSceneSimulations(object);
  }
});

test('simulation configuration survives project scene serialization and rehydrates its solver', () => {
  const source = new THREE.Group();
  const simulation = createSharedSceneSimulation('fem-soft-body', 'persistent-fem');
  const rig = simulation.userData.kinetixSimulation as SceneSimulationRig;
  rig.settings.youngsModulus = 4200;
  syncSharedSceneSimulationSettings(simulation);
  source.add(simulation);

  const document = serializeShared3DScene(source);
  assert.ok(document.length > 0);
  disposeSharedSceneSimulations(source);

  const restored = parseShared3DScene(document);
  assert.ok(restored);
  assert.equal(hydrateSharedSceneSimulations(restored), 1);
  const restoredRigs: SceneSimulationRig[] = [];
  let restoredId = '';
  restored.traverse((object) => {
    if (object.userData.kinetixId === 'persistent-fem') {
      restoredRigs.push(object.userData.kinetixSimulation as SceneSimulationRig);
      restoredId = String(object.userData.kinetixId);
    }
  });
  const restoredRig = restoredRigs[0];
  assert.equal(restoredId, 'persistent-fem');
  assert.ok(restoredRig);
  assert.equal(restoredRig.type, 'fem-soft-body');
  assert.equal(restoredRig.settings.youngsModulus, 4200);
  disposeSharedSceneSimulations(restored);
});
