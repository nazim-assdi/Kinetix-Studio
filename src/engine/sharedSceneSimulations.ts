import * as THREE from 'three';
import {
  createClothRig,
  createFEMSoftBody,
  createFluidRig,
  createHairRig,
  createSoftBodyRig,
  type SceneSimulationRig,
  type SceneSimulationType,
} from './sceneSimulations3d';

export type SharedSceneSimulationKind = SceneSimulationType;
export type SharedSceneSimulationSettings = Record<string, number>;
export interface SharedSceneSimulationConfig {
  version: 1;
  type: SharedSceneSimulationKind;
  settings: SharedSceneSimulationSettings;
}

const LABELS: Record<SharedSceneSimulationKind, string> = {
  cloth: 'Cloth Simulation',
  'soft-body': 'PBD Soft Body',
  'fem-soft-body': 'Tetrahedral FEM Soft Body',
  fluid: 'SPH Liquid',
  hair: 'Physical Hair / Fur',
};

function createRig(type: SharedSceneSimulationKind, enableGpu = true) {
  switch (type) {
    case 'cloth': return createClothRig(2.4, 2.1, 22, 20);
    case 'soft-body': return createSoftBodyRig(0.78, 2);
    case 'fem-soft-body': return createFEMSoftBody();
    case 'fluid': return createFluidRig(240, { enableGpu });
    case 'hair': return createHairRig(360, 7);
  }
}

function readConfig(object: THREE.Object3D): SharedSceneSimulationConfig | null {
  const raw = object.userData.kinetixSimulationConfig as Partial<SharedSceneSimulationConfig> | undefined;
  if (!raw || raw.version !== 1 || !raw.type || !(raw.type in LABELS)) return null;
  const settings = raw.settings && typeof raw.settings === 'object'
    ? Object.fromEntries(Object.entries(raw.settings).filter((entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1])))
    : {};
  return { version: 1, type: raw.type, settings };
}

/** Create a simulation as a normal, serializable object in the shared Kinetix scene. */
export function createSharedSceneSimulation(
  type: SharedSceneSimulationKind,
  id: string,
  settings?: SharedSceneSimulationSettings,
  options: { enableGpu?: boolean } = {},
): THREE.Group {
  const { root, rig } = createRig(type, options.enableGpu !== false);
  if (settings) {
    for (const [key, value] of Object.entries(settings)) {
      if (Number.isFinite(value) && key in rig.settings) rig.settings[key] = value;
    }
  }
  root.name = LABELS[type];
  root.userData = {
    ...root.userData,
    kinetixObject: true,
    kinetixKind: 'simulation',
    kinetixId: id,
    kinetixSimulationConfig: {
      version: 1,
      type,
      settings: { ...rig.settings },
    } satisfies SharedSceneSimulationConfig,
    kinetixSimulation: rig,
  };
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
  return root;
}

/**
 * Rebuild runtime solvers after a project scene is parsed. Solver instances and
 * typed-array state are intentionally runtime-only; only their type and settings
 * are stored in the project document.
 */
export function hydrateSharedSceneSimulations(scene: THREE.Object3D): number {
  const candidates: THREE.Object3D[] = [];
  scene.traverse((object) => {
    if (object.userData.kinetixObject === true &&
      object.userData.kinetixSimulationConfig && !object.userData.kinetixSimulation) {
      candidates.push(object);
    }
  });
  let hydrated = 0;
  for (const source of candidates) {
    const config = readConfig(source);
    const parent = source.parent;
    if (!config || !parent) continue;
    const originalIndex = parent.children.indexOf(source);
    const restored = createSharedSceneSimulation(config.type, String(source.userData.kinetixId ?? ''), config.settings, {
      enableGpu: !source.userData.kinetixSimulationBakeCache,
    });
    restored.name = source.name || LABELS[config.type];
    restored.position.copy(source.position);
    restored.quaternion.copy(source.quaternion);
    restored.scale.copy(source.scale);
    restored.visible = source.visible;
    restored.renderOrder = source.renderOrder;
    restored.matrixAutoUpdate = source.matrixAutoUpdate;
    restored.userData = {
      ...source.userData,
      ...restored.userData,
      kinetixSimulationConfig: {
        version: 1,
        type: config.type,
        settings: { ...(restored.userData.kinetixSimulation as SceneSimulationRig).settings },
      } satisfies SharedSceneSimulationConfig,
    };
    parent.add(restored);
    parent.remove(source);
    if (originalIndex >= 0) {
      const insertedIndex = parent.children.indexOf(restored);
      parent.children.splice(insertedIndex, 1);
      parent.children.splice(Math.min(originalIndex, parent.children.length), 0, restored);
    }
    hydrated += 1;
  }
  return hydrated;
}

/**
 * Replace a runtime solver with a clean instance at time zero. Baking uses the
 * CPU SPH path so the stored frames do not depend on WebGPU adapter timing.
 */
export function rebuildSharedSceneSimulation(
  source: THREE.Object3D,
  options: { enableGpu?: boolean } = {},
): THREE.Group | null {
  const config = readConfig(source);
  const parent = source.parent;
  if (!config || !parent) return null;
  const id = String(source.userData.kinetixId ?? '');
  const originalIndex = parent.children.indexOf(source);
  const restored = createSharedSceneSimulation(config.type, id, config.settings, options);
  restored.uuid = source.uuid;
  restored.name = source.name || LABELS[config.type];
  restored.position.copy(source.position);
  restored.quaternion.copy(source.quaternion);
  restored.scale.copy(source.scale);
  restored.visible = source.visible;
  restored.renderOrder = source.renderOrder;
  restored.matrixAutoUpdate = source.matrixAutoUpdate;
  restored.userData = {
    ...source.userData,
    ...restored.userData,
    kinetixSimulationConfig: {
      version: 1,
      type: config.type,
      settings: { ...(restored.userData.kinetixSimulation as SceneSimulationRig).settings },
    } satisfies SharedSceneSimulationConfig,
  };
  delete restored.userData.kinetixSimulationBakeCache;
  parent.add(restored);
  parent.remove(source);
  if (originalIndex >= 0) {
    const insertedIndex = parent.children.indexOf(restored);
    parent.children.splice(insertedIndex, 1);
    parent.children.splice(Math.min(originalIndex, parent.children.length), 0, restored);
  }
  disposeSharedSceneSimulations(source);
  return restored;
}

/** Keep project metadata in sync with live controls without serializing solver internals. */
export function syncSharedSceneSimulationSettings(object: THREE.Object3D): void {
  const rig = object.userData.kinetixSimulation as SceneSimulationRig | undefined;
  if (!rig) return;
  object.userData.kinetixSimulationConfig = {
    version: 1,
    type: rig.type,
    settings: { ...rig.settings },
  } satisfies SharedSceneSimulationConfig;
}

/** Release native/GPU resources before removing a simulation from the scene. */
export function disposeSharedSceneSimulations(root: THREE.Object3D): void {
  root.traverse((object) => {
    const rig = object.userData.kinetixSimulation as SceneSimulationRig | undefined;
    if (!rig) return;
    try { rig.dispose(); } catch { /* Continue disposing the rest of the scene. */ }
    delete object.userData.kinetixSimulation;
  });
}
