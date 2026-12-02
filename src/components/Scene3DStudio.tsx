import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { FontLoader, type Font } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshBVH } from 'three-mesh-bvh';
import RAPIER from '@dimforge/rapier3d-compat';
import { applySculptBrush, type SculptBrushMode } from '../engine/sculpt3d';
import {
  applyBitmapSculptMask,
  applyColorIdSculptMask,
  applyFaceSetMask,
  applyProjectedMaskShape,
  ensureSculptMask,
  generateProceduralSculptMask,
  getSculptMaskValues,
  paintSculptMaskBrush,
  processSculptMask,
  type MaskPaintMode,
  type SculptMaskGenerator,
  type SculptMaskOperation,
} from '../engine/sculptMasks3d';
import {
  applyFieldStackToParticles,
  applyFieldStackToVertexBuffer,
  applyFieldStackToVolume,
  createDefaultFieldStack,
  createFieldLayer,
  createParticleSimulation,
  createVolumeMaskGrid,
  parseFieldStackPreset,
  stepParticleSimulation,
  stepVolumeSimulation,
  type FieldLayer,
  type FieldShape,
  type FieldStack,
  type ParticleSimulationState,
} from '../engine/fieldStack';
import { createPyroVolumeGrid, stepPyroVolumeSimulation, type PyroVolumeGrid } from '../engine/volumePyro';
import { SparsePyroVolumeGrid, stepSparsePyroVolumeSimulation, copyDenseMaskToSparseGrid } from '../engine/volumeSparseGrid';
import { createFlipParticleState, stepMacApicParticleSimulation, type FlipParticleState } from '../engine/volumeFlip';
import { VolumeGpuCompute, isVolumeGpuComputeAvailable, runVolumeGpuHardwareSelfTest, type VolumeGpuOptions } from '../engine/volumeGpuCompute';
import { createVolumeRaymarchVisual, updateVolumeRaymarchVisual, createSparseVolumeRaymarchVisual, updateSparseVolumeRaymarchVisual, disposeVolumeRaymarchVisual, setVolumeRaymarchShading, DEFAULT_VOLUME_SHADING, type VolumeRaymarchVisual, type VolumeShadingOptions } from '../engine/volumeRaymarch';
import { applyCinema4DBakeToVertices, applyCinema4DBakeToVolume, parseCinema4DFieldBake } from '../engine/fieldBake';
import { encodeSparsePyroCache, decodeSparsePyroCache } from '../engine/volumeCache';
import { subdivideBufferGeometry } from '../engine/procedural3d';
import type { ProjectAsset } from '../types/editor';
import { ProceduralGraphEditor } from './ProceduralGraphEditor';
import { BezierCurveEditor3D, type BezierPoints } from './BezierCurveEditor3D';
import {
  Box, Circle, Cylinder, Cone, CircleDot, Layers, Lightbulb, Camera, Download,
  Upload, X, Plus, Trash2, Copy, Eye, EyeOff, Grid3X3, Axis3D, Move3D,
  Rotate3D, Scaling, Play, Pause, KeyRound, Home, RefreshCw, Save, FolderOpen,
  ChevronDown, SlidersHorizontal, Sun, Focus, Cuboid, Type, Undo2, Redo2, GitBranch, Brush, Activity,
} from 'lucide-react';

type MeshKind = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane' | 'torus-knot' | 'capsule' | 'dodecahedron' | 'icosahedron' | 'octahedron';
type SculptMaskTool = 'brush' | 'blur' | 'smudge' | 'rectangle' | 'pen' | 'lasso' | 'ellipse' | 'curve' | 'line' | 'face-set';
type SceneKind = 'mesh' | 'text' | 'group' | 'light' | 'camera' | 'model';
type TransformKey = {
  time: number;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  easing?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bezier';
  bezier?: BezierPoints;
};
type SceneEntry = { id: string; name: string; kind: SceneKind; visible: boolean; depth: number };
type InspectorSnapshot = {
  id: string;
  name: string;
  kind: SceneKind;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  opacity: number;
  emissive: string;
  intensity: number;
  geometryKind: MeshKind | null;
  geometry: { width: number; height: number; depth: number; radius: number; segments: number };
  cameraFov: number;
  cameraNear: number;
  cameraFar: number;
};
type MeshGeometryParams = { width: number; height: number; depth: number; radius: number; segments: number };
type ParticleSystemVisual = {
  group: THREE.Group;
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  state: ParticleSimulationState;
};
type VolumeSystemVisual = {
  group: THREE.Group;
  raymarch: VolumeRaymarchVisual;
  grid: PyroVolumeGrid;
  sparseGrid: SparsePyroVolumeGrid | null;
  gpu: VolumeGpuCompute | null;
  gpuBusy: boolean;
  gpuFailed: boolean;
  solver: 'eulerian' | 'flip';
  flip: FlipParticleState | null;
};

function updateParticleSystemVisual(system: ParticleSystemVisual): void {
  const geometry = system.points.geometry;
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute;
  const colors = geometry.getAttribute('color') as THREE.BufferAttribute;
  for (let index = 0; index < system.state.mask.length; index++) {
    const amount = THREE.MathUtils.clamp(system.state.mask[index], 0, 1);
    const offset = index * 3;
    colors.array[offset] = 0.18 + amount * 0.82;
    colors.array[offset + 1] = 0.5 - amount * 0.39;
    colors.array[offset + 2] = 0.92 - amount * 0.8;
  }
  positions.needsUpdate = true;
  colors.needsUpdate = true;
  geometry.computeBoundingSphere();
}

function updateVolumeSystemVisual(system: VolumeSystemVisual): void {
  if (system.sparseGrid) updateSparseVolumeRaymarchVisual(system.raymarch, system.sparseGrid);
  else if (!system.gpu) updateVolumeRaymarchVisual(system.raymarch, system.grid);
}


function createSparsePyroProxy(sparse: SparsePyroVolumeGrid): PyroVolumeGrid {
  const [nx, ny, nz] = sparse.dimensions;
  const count = nx * ny * nz;
  const proxy = {
    dimensions: [...sparse.dimensions] as [number, number, number],
    origin: [...sparse.origin] as [number, number, number],
    voxelSize: [...sparse.voxelSize] as [number, number, number],
    density: new Float32Array(count),
    // Scalar/velocity fields are kept only in brick storage while sparse CPU mode is active.
    temperature: new Float32Array(0),
    fuel: new Float32Array(0),
    flame: new Float32Array(0),
    velocityX: new Float32Array(0),
    velocityY: new Float32Array(0),
    velocityZ: new Float32Array(0),
    pressure: new Float32Array(0),
    divergence: new Float32Array(0),
    active: new Uint8Array(0),
    mask: new Float32Array(count),
    elapsed: sparse.elapsed,
  } as PyroVolumeGrid;
  syncSparsePyroProxy(sparse, proxy);
  return proxy;
}

function syncSparsePyroProxy(sparse: SparsePyroVolumeGrid, proxy: PyroVolumeGrid): void {
  const [nx, ny, nz] = sparse.dimensions;
  if (proxy.density.length !== nx * ny * nz || proxy.mask.length !== nx * ny * nz) {
    throw new Error('Sparse Pyro metadata proxy dimensions do not match the active brick grid.');
  }
  proxy.density.fill(0);
  proxy.mask.fill(0);
  sparse.forEachActiveVoxel((x, y, z, values) => {
    const index = (z * ny + y) * nx + x;
    proxy.density[index] = values.density;
    proxy.mask[index] = values.mask;
  });
  proxy.elapsed = sparse.elapsed;
}

function activateSparseCpuVolume(system: VolumeSystemVisual, shading: VolumeShadingOptions): void {
  if (system.sparseGrid) return;
  const extent = Math.max(
    (system.grid.dimensions[0] - 1) * system.grid.voxelSize[0],
    (system.grid.dimensions[1] - 1) * system.grid.voxelSize[1],
    (system.grid.dimensions[2] - 1) * system.grid.voxelSize[2],
    0.1
  );
  const sparse = SparsePyroVolumeGrid.fromDense(system.grid, { brickSize: 8, activationThreshold: 1e-5 });
  const proxy = createSparsePyroProxy(sparse);
  const raymarch = createSparseVolumeRaymarchVisual(sparse, extent);
  setVolumeRaymarchShading(raymarch, shading);
  system.group.remove(system.raymarch.mesh);
  disposeVolumeRaymarchVisual(system.raymarch);
  system.raymarch = raymarch;
  system.sparseGrid = sparse;
  system.grid = proxy;
  system.group.add(raymarch.mesh);
  system.gpu?.dispose();
  system.gpu = null;
  system.gpuBusy = false;
  system.gpuFailed = false;
}


const DEFAULT_GEOMETRY: MeshGeometryParams = { width: 1.5, height: 1.5, depth: 1.5, radius: 0.72, segments: 48 };
const KIND_LABELS: Record<SceneKind, string> = {
  mesh: 'Mesh', text: '3D Text', group: 'Group', light: 'Light', camera: 'Camera', model: 'Imported Model',
};

function restoreSculptMaskPreview(mesh: THREE.Mesh): void {
  const geometry = mesh.geometry;
  const base = geometry.userData.kinetixMaskBaseColorArray as Float32Array | undefined;
  if (!base) return;
  if (geometry.userData.kinetixMaskHadColor) {
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(base.slice(), 3));
  } else {
    geometry.deleteAttribute('color');
  }
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const originalFlags = geometry.userData.kinetixMaskMaterialVertexColors as boolean[] | undefined;
  materials.forEach((material, index) => {
    const colorMaterial = material as THREE.Material & { vertexColors?: boolean };
    colorMaterial.vertexColors = originalFlags?.[index] ?? false;
    colorMaterial.needsUpdate = true;
  });
  delete geometry.userData.kinetixMaskBaseColorArray;
  delete geometry.userData.kinetixMaskHadColor;
  delete geometry.userData.kinetixMaskMaterialVertexColors;
}

function updateSculptMaskPreview(mesh: THREE.Mesh): number {
  const geometry = mesh.geometry;
  const mask = geometry.getAttribute('kinetixMask') as THREE.BufferAttribute | undefined;
  if (!mask || mask.count !== geometry.getAttribute('position')?.count) {
    restoreSculptMaskPreview(mesh);
    return 0;
  }
  let masked = 0;
  for (let index = 0; index < mask.count; index++) if (mask.getX(index) > 0.01) masked += 1;
  if (!masked) {
    restoreSculptMaskPreview(mesh);
    return 0;
  }

  const existing = geometry.getAttribute('color');
  if (!geometry.userData.kinetixMaskBaseColorArray) {
    const base = new Float32Array(mask.count * 3);
    for (let index = 0; index < mask.count; index++) {
      base[index * 3] = existing ? existing.getX(index) : 1;
      base[index * 3 + 1] = existing ? existing.getY(index) : 1;
      base[index * 3 + 2] = existing ? existing.getZ(index) : 1;
    }
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    geometry.userData.kinetixMaskBaseColorArray = base;
    geometry.userData.kinetixMaskHadColor = Boolean(existing);
    geometry.userData.kinetixMaskMaterialVertexColors = materials.map((material) =>
      Boolean((material as THREE.Material & { vertexColors?: boolean }).vertexColors)
    );
  }

  const base = geometry.userData.kinetixMaskBaseColorArray as Float32Array;
  const colors = new Float32Array(mask.count * 3);
  for (let index = 0; index < mask.count; index++) {
    const amount = THREE.MathUtils.clamp(mask.getX(index), 0, 1);
    const offset = index * 3;
    colors[offset] = THREE.MathUtils.lerp(base[offset], 1, amount);
    colors[offset + 1] = THREE.MathUtils.lerp(base[offset + 1], 0.08, amount);
    colors[offset + 2] = THREE.MathUtils.lerp(base[offset + 2], 0.06, amount);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  materials.forEach((material) => {
    const colorMaterial = material as THREE.Material & { vertexColors?: boolean };
    colorMaterial.vertexColors = true;
    colorMaterial.needsUpdate = true;
  });
  return masked;
}

function createId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'k3d-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function createGeometry(kind: MeshKind, p: MeshGeometryParams): THREE.BufferGeometry {
  const w = Math.max(0.05, p.width);
  const h = Math.max(0.05, p.height);
  const d = Math.max(0.05, p.depth);
  const r = Math.max(0.025, p.radius);
  const segments = Math.max(8, Math.min(128, Math.round(p.segments)));
  switch (kind) {
    case 'sphere': return new THREE.SphereGeometry(r, segments, Math.max(8, Math.round(segments / 2)));
    case 'cylinder': return new THREE.CylinderGeometry(r, r, h, segments, 1);
    case 'cone': return new THREE.ConeGeometry(r, h, segments, 1);
    case 'torus': return new THREE.TorusGeometry(r, Math.max(0.025, r * 0.25), 16, segments);
    case 'plane': return new THREE.PlaneGeometry(w, h, Math.min(64, segments), Math.min(64, segments));
    case 'torus-knot': return new THREE.TorusKnotGeometry(r, r * 0.22, segments * 4, 12, 2, 3);
    case 'capsule': return new THREE.CapsuleGeometry(r * 0.65, h, 8, segments);
    case 'dodecahedron': return new THREE.DodecahedronGeometry(r, 0);
    case 'icosahedron': return new THREE.IcosahedronGeometry(r, 0);
    case 'octahedron': return new THREE.OctahedronGeometry(r, 0);
    default: return new THREE.BoxGeometry(w, h, d, 1, 1, 1);
  }
}

function getEditableMaterial(object: THREE.Object3D): THREE.Material | null {
  let found: THREE.Material | null = null;
  object.traverse((node) => {
    if (found || !(node as THREE.Mesh).isMesh) return;
    const material = (node as THREE.Mesh).material;
    found = Array.isArray(material) ? material[0] ?? null : material;
  });
  return found;
}

function readSnapshot(object: THREE.Object3D): InspectorSnapshot {
  const material = getEditableMaterial(object);
  const physical = material as THREE.MeshPhysicalMaterial | null;
  const light = object as THREE.Light;
  const params = (object.userData.geometryParams ?? DEFAULT_GEOMETRY) as MeshGeometryParams;
  return {
    id: object.userData.kinetixId as string,
    name: object.name,
    kind: object.userData.kinetixKind as SceneKind,
    position: [object.position.x, object.position.y, object.position.z],
    rotation: [THREE.MathUtils.radToDeg(object.rotation.x), THREE.MathUtils.radToDeg(object.rotation.y), THREE.MathUtils.radToDeg(object.rotation.z)],
    scale: [object.scale.x, object.scale.y, object.scale.z],
    color: physical?.color?.getHexString ? '#' + physical.color.getHexString() : (light.color?.getHexString ? '#' + light.color.getHexString() : '#d7e2f0'),
    roughness: typeof physical?.roughness === 'number' ? physical.roughness : 0.55,
    metalness: typeof physical?.metalness === 'number' ? physical.metalness : 0,
    clearcoat: typeof physical?.clearcoat === 'number' ? physical.clearcoat : 0,
    opacity: typeof physical?.opacity === 'number' ? physical.opacity : 1,
    emissive: physical?.emissive?.getHexString ? '#' + physical.emissive.getHexString() : '#000000',
    intensity: typeof light.intensity === 'number' ? light.intensity : 1,
    geometryKind: (object.userData.geometryKind as MeshKind | undefined) ?? null,
    geometry: { ...DEFAULT_GEOMETRY, ...params },
    cameraFov: (object as THREE.PerspectiveCamera).isPerspectiveCamera ? (object as THREE.PerspectiveCamera).fov : 50,
    cameraNear: (object as THREE.PerspectiveCamera).near ?? 0.01,
    cameraFar: (object as THREE.PerspectiveCamera).far ?? 2000,
  };
}

function collectSceneEntries(scene: THREE.Scene): SceneEntry[] {
  const entries: SceneEntry[] = [];
  scene.traverse((object) => {
    if (!object.userData.kinetixObject) return;
    let depth = 0;
    let parent = object.parent;
    while (parent && parent !== scene) {
      depth += 1;
      parent = parent.parent;
    }
    entries.push({
      id: String(object.userData.kinetixId),
      name: object.name || 'Object',
      kind: object.userData.kinetixKind as SceneKind,
      visible: object.visible,
      depth,
    });
  });
  return entries;
}

function bezierCoordinate(t: number, a: number, b: number): number {
  const inverse = 1 - t;
  return 3 * inverse * inverse * t * a + 3 * inverse * t * t * b + t * t * t;
}

function bezierProgress(x: number, points: BezierPoints): number {
  const [x1, y1, x2, y2] = points;
  let low = 0;
  let high = 1;
  let parameter = THREE.MathUtils.clamp(x, 0, 1);
  for (let iteration = 0; iteration < 12; iteration++) {
    const estimate = bezierCoordinate(parameter, x1, x2);
    if (Math.abs(estimate - x) < 0.0005) break;
    if (estimate < x) low = parameter;
    else high = parameter;
    parameter = (low + high) * 0.5;
  }
  return bezierCoordinate(parameter, y1, y2);
}

function easeKeyframeProgress(progress: number, key: TransformKey): number {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  if (key.easing === 'ease-in') return t * t;
  if (key.easing === 'ease-out') return 1 - Math.pow(1 - t, 2);
  if (key.easing === 'ease-in-out') return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  if (key.easing === 'bezier') return bezierProgress(t, key.bezier ?? [0.42, 0, 0.58, 1]);
  return t;
}

function applyKeyframes(scene: THREE.Scene, time: number): void {
  scene.traverse((object) => {
    const keys = object.userData.transformKeys as TransformKey[] | undefined;
    if (!keys?.length) return;
    const sorted = [...keys].sort((a, b) => a.time - b.time);
    let before = sorted[0];
    let after = sorted[sorted.length - 1];
    for (let i = 0; i < sorted.length - 1; i++) {
      if (time >= sorted[i].time && time <= sorted[i + 1].time) {
        before = sorted[i];
        after = sorted[i + 1];
        break;
      }
      if (time < sorted[0].time) after = sorted[0];
      if (time > sorted[sorted.length - 1].time) before = sorted[sorted.length - 1];
    }
    const span = Math.max(0.000001, after.time - before.time);
    const linearT = THREE.MathUtils.clamp((time - before.time) / span, 0, 1);
    const t = easeKeyframeProgress(linearT, before);
    object.position.set(
      THREE.MathUtils.lerp(before.position[0], after.position[0], t),
      THREE.MathUtils.lerp(before.position[1], after.position[1], t),
      THREE.MathUtils.lerp(before.position[2], after.position[2], t)
    );
    const q1 = new THREE.Quaternion(...before.quaternion);
    const q2 = new THREE.Quaternion(...after.quaternion);
    object.quaternion.copy(q1).slerp(q2, t);
    object.scale.set(
      THREE.MathUtils.lerp(before.scale[0], after.scale[0], t),
      THREE.MathUtils.lerp(before.scale[1], after.scale[1], t),
      THREE.MathUtils.lerp(before.scale[2], after.scale[2], t)
    );
  });
}

function buildAnimationClips(scene: THREE.Scene): THREE.AnimationClip[] {
  const tracks: THREE.KeyframeTrack[] = [];
  let duration = 0;
  scene.traverse((object) => {
    const keys = object.userData.transformKeys as TransformKey[] | undefined;
    if (!keys || keys.length < 2) return;
    const sorted = [...keys].sort((a, b) => a.time - b.time);
    const times = sorted.map((key) => key.time);
    duration = Math.max(duration, times[times.length - 1] ?? 0);
    const positions = sorted.flatMap((key) => key.position);
    const rotations = sorted.flatMap((key) => key.quaternion);
    const scales = sorted.flatMap((key) => key.scale);
    tracks.push(new THREE.VectorKeyframeTrack(object.name + '.position', times, positions));
    tracks.push(new THREE.QuaternionKeyframeTrack(object.name + '.quaternion', times, rotations));
    tracks.push(new THREE.VectorKeyframeTrack(object.name + '.scale', times, scales));
  });
  return tracks.length ? [new THREE.AnimationClip('Kinetix Scene Animation', Math.max(0.1, duration), tracks)] : [];
}

function disposeObject(object: THREE.Object3D): void {
  const disposeUsd = object.userData.kinetixUsdDispose;
  if (typeof disposeUsd === 'function') {
    try { disposeUsd(); } catch { /* Ignore USD worker cleanup errors. */ }
    delete object.userData.kinetixUsdDispose;
  }
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else if (material) material.dispose();
  });
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

interface Scene3DStudioProps {
  isOpen: boolean;
  onClose: () => void;
  onCyclesPreviewAdded?: (asset: ProjectAsset) => void;
}

export const Scene3DStudio: React.FC<Scene3DStudioProps> = ({ isOpen, onClose, onCyclesPreviewAdded }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const helperSceneRef = useRef<THREE.Scene | null>(null);
  const gizmoSceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const orbitRef = useRef<OrbitControls | null>(null);
  const transformRef = useRef<TransformControls | null>(null);
  const selectedRef = useRef<THREE.Object3D | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const environmentTextureRef = useRef<THREE.Texture | null>(null);
  const axesRef = useRef<THREE.AxesHelper | null>(null);
  const selectionHelperRef = useRef<THREE.BoxHelper | null>(null);
  const playingRef = useRef(false);
  const timeRef = useRef(0);
  const lastFrameRef = useRef(0);
  const lastUiRef = useRef(0);
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerRef = useRef(new THREE.Vector2());
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const sculptDragRef = useRef(false);
  const previousSculptPointRef = useRef<THREE.Vector3 | null>(null);
  const sculptLevelsRef = useRef<WeakMap<THREE.Mesh, THREE.BufferGeometry[]>>(new WeakMap());
  const physicsWorldRef = useRef<RAPIER.World | null>(null);
  const physicsBodiesRef = useRef<Map<THREE.Object3D, RAPIER.RigidBody>>(new Map());
  const physicsFrameRef = useRef<number | null>(null);
  const [physicsActive, setPhysicsActive] = useState(false);
  const [curveEditorOpen, setCurveEditorOpen] = useState(false);
  const [curvePoints, setCurvePoints] = useState<BezierPoints>([0.42, 0, 0.58, 1]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [cinema4DImportBusy, setCinema4DImportBusy] = useState(false);
  const [volumeCacheBusy, setVolumeCacheBusy] = useState(false);
  const fieldStackInputRef = useRef<HTMLInputElement>(null);
  const cinema4dBakeInputRef = useRef<HTMLInputElement>(null);
  const volumeCacheInputRef = useRef<HTMLInputElement>(null);
  const fontRef = useRef<Font | null>(null);
  const particleVisualsRef = useRef<ParticleSystemVisual[]>([]);
  const volumeVisualsRef = useRef<VolumeSystemVisual[]>([]);
  const cinema4DAnimationsRef = useRef<Array<{ root: THREE.Group; mixer: THREE.AnimationMixer }>>([]);
  const webGpuQaVisualRef = useRef<Array<{ group: THREE.Group; raymarch: VolumeRaymarchVisual }>>([]);
  const runtimeQaReportRef = useRef<Record<string, unknown>>({
    schema: 'kinetix-runtime-qa', version: 1, createdAt: new Date().toISOString(),
  });
  const simulationRunningRef = useRef(false);
  const fieldStackRef = useRef<FieldStack>(createDefaultFieldStack());
  const simulationMaskInfluenceRef = useRef(0.85);
  const [entries, setEntries] = useState<SceneEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspector, setInspector] = useState<InspectorSnapshot | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Ready');
  const [cyclesBusy, setCyclesBusy] = useState(false);
  const [lodBusy, setLodBusy] = useState(false);
  const [autoLodOnImport, setAutoLodOnImport] = useState(false);
  const autoLodQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [cyclesResolution, setCyclesResolution] = useState<'1080p' | '1440p' | '2160p'>('1080p');
  const [cyclesSamples, setCyclesSamples] = useState<512 | 1024>(512);
  const [cyclesFps, setCyclesFps] = useState<24 | 30 | 60>(24);
  const [cyclesProgress, setCyclesProgress] = useState<{
    renderId?: string; stage: string; percent?: number; frame?: number;
    totalFrames?: number; completedFrames?: number; outputDirectory?: string;
  } | null>(null);
  const [showFarmSetup, setShowFarmSetup] = useState(false);
  const [farmWorkersText, setFarmWorkersText] = useState('');
  const [farmToken, setFarmToken] = useState('');
  const [farmBusy, setFarmBusy] = useState(false);
  const [farmProgress, setFarmProgress] = useState<{
    renderId?: string; stage: string; worker?: string; workerStatus?: string;
    frameStart?: number; frameEnd?: number; percent?: number;
    completedFrames?: number; totalFrames?: number; message?: string; outputDirectory?: string;
  } | null>(null);
  const activeFarmRenderIdRef = useRef<string | null>(null);
  const [toolMode, setToolMode] = useState<'select' | 'translate' | 'rotate' | 'scale'>('select');
  const [spaceMode, setSpaceMode] = useState<'local' | 'world'>('local');
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [shadows, setShadows] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [keyframeCount, setKeyframeCount] = useState(0);
  const [background, setBackground] = useState('#101722');
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showProceduralGraph, setShowProceduralGraph] = useState(false);
  const [showFieldStack, setShowFieldStack] = useState(false);
  const [fieldTarget, setFieldTarget] = useState<'mesh' | 'particles' | 'volume'>('mesh');
  const [fieldStack, setFieldStack] = useState<FieldStack>(createDefaultFieldStack);
  const [activeFieldId, setActiveFieldId] = useState('field-sphere');
  const [simulationRunning, setSimulationRunning] = useState(false);
  const [simulationMaskInfluence, setSimulationMaskInfluence] = useState(0.85);
  const [pyroOptions, setPyroOptions] = useState<VolumeGpuOptions>({
    buoyancy: 2.2, weight: 0.35, cooling: 0.42, dissipation: 0.12,
    burnRate: 2.8, ignitionTemperature: 0.28, heatYield: 1.6, sootYield: 0.32,
    velocityDamping: 0.992, vorticity: 0.32, maskInfluence: 0.82,
    pressureIterations: 8, sourceRate: 0.45,
  });
  const pyroOptionsRef = useRef<VolumeGpuOptions>(pyroOptions);
  const [pyroShading, setPyroShading] = useState<VolumeShadingOptions>(DEFAULT_VOLUME_SHADING);
  const pyroShadingRef = useRef<VolumeShadingOptions>(DEFAULT_VOLUME_SHADING);
  const [webGpuQaBusy, setWebGpuQaBusy] = useState(false);
  const [cinema4DQaBusy, setCinema4DQaBusy] = useState(false);
  const [pyroSolver, setPyroSolver] = useState<'eulerian' | 'flip'>('eulerian');
  const pyroSolverRef = useRef<'eulerian' | 'flip'>('eulerian');
  const [flipRatio, setFlipRatioState] = useState(0.92);
  const flipRatioRef = useRef(0.92);
  const [flipParticleCapacity, setFlipParticleCapacity] = useState(2048);
  const flipParticleCapacityRef = useRef(2048);
  const [sculptMode, setSculptMode] = useState(false);
  const [sculptBrushMode, setSculptBrushMode] = useState<SculptBrushMode>('inflate');
  const [sculptRadius, setSculptRadius] = useState(0.35);
  const [sculptStrength, setSculptStrength] = useState(0.25);
  const [maskMode, setMaskMode] = useState(false);
  const [maskTool, setMaskTool] = useState<SculptMaskTool>('brush');
  const [maskPaintMode, setMaskPaintMode] = useState<MaskPaintMode>('add');
  const [maskRadius, setMaskRadius] = useState(0.38);
  const [maskStrength, setMaskStrength] = useState(0.8);
  const [maskBackface, setMaskBackface] = useState(true);
  const [maskGenerator, setMaskGenerator] = useState<SculptMaskGenerator>('cavity');
  const [maskThreshold, setMaskThreshold] = useState(0.35);
  const [maskColorId, setMaskColorId] = useState('#ff0000');
  const [maskVertexCount, setMaskVertexCount] = useState(0);
  const maskDragRef = useRef(false);
  const maskShapeStartRef = useRef<{ x: number; y: number } | null>(null);
  const maskShapePointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const maskImageInputRef = useRef<HTMLInputElement>(null);
  const [sculptLevelInfo, setSculptLevelInfo] = useState({ current: 0, count: 1 });

  const runWebGpuHardwareQa = async () => {
    if (webGpuQaBusy) return;
    setWebGpuQaBusy(true);
    setError('');
    setStatus('Testing hardware WebGPU, sparse CPU Pyro, MAC/APIC and live viewport rendering…');
    const startedAt = performance.now();
    let gpuReport: Awaited<ReturnType<typeof runVolumeGpuHardwareSelfTest>> | null = null;
    let gpuError = '';
    try {
      try {
        gpuReport = await runVolumeGpuHardwareSelfTest();
      } catch (cause) {
        gpuError = cause instanceof Error ? cause.message : String(cause);
      }
      const scene = sceneRef.current;
      if (!scene) throw new Error('The 3D viewport is not active; open Scene 3D Studio and retry.');
      for (const preview of webGpuQaVisualRef.current) {
        scene.remove(preview.group);
        disposeVolumeRaymarchVisual(preview.raymarch);
      }
      webGpuQaVisualRef.current = [];

      const previews: Array<{ group: THREE.Group; raymarch: VolumeRaymarchVisual }> = [];
      const addPreview = (name: string, diagnostic: string, raymarch: VolumeRaymarchVisual, x: number) => {
        setVolumeRaymarchShading(raymarch, pyroShadingRef.current);
        const group = new THREE.Group();
        markObject(group, 'group', name);
        group.userData.kinetixDiagnostic = diagnostic;
        group.add(raymarch.mesh);
        group.position.set(x, 0.55, 0);
        group.scale.setScalar(0.58);
        scene.add(group);
        previews.push({ group, raymarch });
      };

      if (gpuReport) {
        const raymarch = createVolumeRaymarchVisual(gpuReport.volume, 2.4);
        raymarch.data.set(gpuReport.rgba);
        raymarch.texture.needsUpdate = true;
        addPreview('QA · WebGPU Compute', 'Actual WebGPU dispatch → CPU readback → WebGL volume viewport', raymarch, -1.9);
      }

      // Run the exact sparse CPU solver and upload its brick atlas to the live raymarch shader.
      const sparseSeed = gpuReport?.volume ?? createPyroVolumeGrid([16, 24, 16], 2.4);
      const sparse = SparsePyroVolumeGrid.fromDense(sparseSeed, { brickSize: 8, activationThreshold: 1e-5 });
      const sparseStarted = performance.now();
      for (let frame = 0; frame < 3; frame++) {
        stepSparsePyroVolumeSimulation(sparse, 1 / 60, {
          ...pyroOptionsRef.current,
          pressureIterations: 6,
          maskInfluence: simulationMaskInfluenceRef.current,
        });
      }
      const sparseElapsedMs = Math.max(0, performance.now() - sparseStarted);
      const sparseStats = sparse.getStats();
      if (sparseStats.brickCount < 1 || sparseStats.activeVoxels < 1) {
        throw new Error('Sparse CPU Pyro QA did not activate any voxels or allocate a brick.');
      }
      const sparseVisual = createSparseVolumeRaymarchVisual(sparse, 2.4);
      addPreview('QA · Sparse CPU Pyro', 'Three live sparse-brick CPU solver steps rendered through the sparse atlas/page table', sparseVisual, 0);

      // Run the actual CPU staggered MAC/APIC solver and render its deposited scalar channels.
      const apicGrid = createPyroVolumeGrid([16, 24, 16], 2.4);
      const apicState = createFlipParticleState(apicGrid, 512, flipRatioRef.current);
      const apicStarted = performance.now();
      for (let frame = 0; frame < 3; frame++) {
        stepMacApicParticleSimulation(apicState, apicGrid, 1 / 60, {
          ...pyroOptionsRef.current,
          pressureIterations: 8,
          maskInfluence: simulationMaskInfluenceRef.current,
        });
      }
      const apicElapsedMs = Math.max(0, performance.now() - apicStarted);
      const apicFinite = Array.from(apicState.positions).every(Number.isFinite) &&
        Array.from(apicState.velocities).every(Number.isFinite) &&
        Array.from(apicState.affine ?? []).every(Number.isFinite) &&
        Array.from(apicState.macVelocityX ?? []).every(Number.isFinite) &&
        Array.from(apicState.macVelocityY ?? []).every(Number.isFinite) &&
        Array.from(apicState.macVelocityZ ?? []).every(Number.isFinite) &&
        Array.from(apicGrid.density).every(Number.isFinite) &&
        apicGrid.density.some((value) => value > 0);
      if (!apicFinite) throw new Error('MAC/APIC CPU QA returned an invalid or empty simulation state.');
      const apicVisual = createVolumeRaymarchVisual(apicGrid, 2.4);
      addPreview('QA · MAC/APIC FLIP', 'Three CPU staggered-face MAC/APIC particle transfer, pressure projection and raymarch preview', apicVisual, 1.9);

      webGpuQaVisualRef.current = previews;
      refreshScene();
      const reportObject = {
        schema: 'kinetix-runtime-qa', version: 1,
        generatedAt: new Date().toISOString(),
        target: {
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
          platform: typeof navigator !== 'undefined' ? navigator.platform : 'unknown',
          hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? null : null,
          devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : null,
          viewport: rendererRef.current ? {
            width: rendererRef.current.domElement.width,
            height: rendererRef.current.domElement.height,
          } : null,
        },
        graphics: gpuReport ? {
          status: 'passed', adapter: gpuReport.adapter, architecture: gpuReport.architecture,
          features: gpuReport.features, limits: gpuReport.limits,
          grid: gpuReport.grid, activeVoxels: gpuReport.activeVoxels,
          outputBytes: gpuReport.outputBytes, elapsedMs: gpuReport.elapsedMs,
        } : { status: 'failed-or-unavailable', error: gpuError },
        sparseCpuPyro: {
          status: 'passed', frames: 3, elapsedMs: sparseElapsedMs,
          brickSize: sparse.brickSize, brickCount: sparseStats.brickCount,
          activeVoxels: sparseStats.activeVoxels, allocatedBytes: sparseStats.allocatedBytes,
          denseEquivalentBytes: sparseStats.denseBytes, occupancy: sparseStats.occupancy,
          raymarch: '3D texture atlas + page table',
        },
        macApicCpu: {
          status: 'passed', frames: 3, elapsedMs: apicElapsedMs,
          particleCount: apicState.count, faceVelocityBytes:
            (apicState.macVelocityX?.byteLength ?? 0) +
            (apicState.macVelocityY?.byteLength ?? 0) +
            (apicState.macVelocityZ?.byteLength ?? 0),
          affineTransfer: Boolean(apicState.affine?.length),
          pressureIterations: 8, finiteState: apicFinite,
        },
        viewport: { status: 'preview-created', previews: previews.map((item) => item.group.name), screenshot: 'Export with the QA Report button after visually inspecting these previews.' },
        elapsedMs: Math.max(0, performance.now() - startedAt),
      };
      runtimeQaReportRef.current = {
        ...runtimeQaReportRef.current,
        generatedAt: reportObject.generatedAt,
        target: reportObject.target,
        volumeQa: reportObject,
      };
      setError(gpuReport ? '' : 'WebGPU hardware test did not pass: ' + gpuError + ' Sparse CPU and MAC/APIC previews were still generated.');
      setStatus(
        (gpuReport ? 'WebGPU hardware passed · ' + gpuReport.adapter : 'WebGPU unavailable · CPU paths tested') +
        ' · Sparse CPU passed (' + sparseStats.brickCount + ' bricks, ' + sparseStats.activeVoxels + ' voxels)' +
        ' · MAC/APIC passed (' + apicState.count.toLocaleString() + ' particles)' +
        ' · three previews are shown side-by-side. Inspect the viewport, then export the QA Report.'
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Hardware/render QA failed.';
      runtimeQaReportRef.current = {
        ...runtimeQaReportRef.current,
        generatedAt: new Date().toISOString(),
        volumeQa: { status: 'failed', error: message },
      };
      setError(message);
      setStatus('Hardware / render QA failed');
    } finally {
      setWebGpuQaBusy(false);
    }
  };

  const runCinema4DRuntimeQa = async () => {
    const runner = window.kinetixDesktop?.testCinema4DRuntime;
    if (!runner) {
      setError('Cinema 4D runtime QA is available in the Kinetix desktop build.');
      return;
    }
    if (cinema4DQaBusy) return;
    setCinema4DQaBusy(true);
    setError('');
    setStatus('Launching installed Cinema 4D c4dpy: evaluating a cube, generating UVW and running native material BakeTexture…');
    try {
      const report = await runner();
      if (!report) {
        setStatus('Cinema 4D runtime QA cancelled');
        return;
      }
      runtimeQaReportRef.current = {
        ...runtimeQaReportRef.current,
        generatedAt: new Date().toISOString(),
        cinema4dRuntime: {
          status: 'passed', hostVersion: report.hostVersion,
          pluginCount: report.pluginCount, pluginNames: report.pluginNames,
          testPolygonCount: report.testPolygonCount,
          materialBake: report.materialBake,
          warnings: report.warnings,
        },
      };
      setStatus(
        'Cinema 4D QA passed · host ' + report.hostVersion +
        ' · ' + report.pluginCount + ' plug-ins discovered · ' +
        report.testPolygonCount + ' test polygons · native material bake ' +
        report.materialBake.resolution + '×' + report.materialBake.resolution +
        ' (' + report.materialBake.bytes.toLocaleString() + ' bytes)'
      );
      setError(report.warnings.length ? report.warnings.slice(0, 3).join(' · ') : '');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Cinema 4D runtime/material bake QA failed.';
      runtimeQaReportRef.current = {
        ...runtimeQaReportRef.current,
        generatedAt: new Date().toISOString(),
        cinema4dRuntime: { status: 'failed', error: message },
      };
      setError(message);
      setStatus('Cinema 4D runtime / material bake QA failed');
    } finally {
      setCinema4DQaBusy(false);
    }
  };

  const exportRuntimeQaReport = () => {
    const canvas = rendererRef.current?.domElement;
    const nav = typeof navigator !== 'undefined'
      ? navigator as Navigator & { deviceMemory?: number }
      : null;
    let webglInfo: Record<string, unknown> | null = null;
    const activeRenderer = rendererRef.current;
    if (activeRenderer) {
      const gl = activeRenderer.getContext();
      const debugInfo = gl.getExtension('WEBGL_debug_renderer_info') as
        { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number } | null;
      webglInfo = {
        context: activeRenderer.capabilities.isWebGL2 ? 'WebGL2' : 'WebGL',
        vendor: debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL)) : null,
        renderer: debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)),
        maxTextureSize: activeRenderer.capabilities.maxTextureSize,
        maxTextures: activeRenderer.capabilities.maxTextures,
      };
    }
    const baseReport = {
      ...runtimeQaReportRef.current,
      exportedAt: new Date().toISOString(),
      target: {
        ...((runtimeQaReportRef.current.target as Record<string, unknown> | undefined) ?? {}),
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        platform: typeof navigator !== 'undefined' ? navigator.platform : 'unknown',
        hardwareConcurrency: nav?.hardwareConcurrency ?? null,
        deviceMemoryGiB: nav?.deviceMemory ?? null,
        devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : null,
        webgl: webglInfo,
      },
      note: 'The screenshot is a visual inspection aid. Hardware/runtime pass statuses only appear after their corresponding local test buttons have completed.',
    };
    downloadBlob(new Blob([JSON.stringify(baseReport, null, 2)], { type: 'application/json;charset=utf-8' }), 'Kinetix-Runtime-QA-Report.json');
    if (canvas) {
      try {
        const scene = sceneRef.current;
        const camera = cameraRef.current;
        const renderer = rendererRef.current;
        if (scene && camera && renderer) renderer.render(scene, camera);
        // Read synchronously while the just-rendered WebGL drawing buffer is still available.
        const dataUrl = canvas.toDataURL('image/png');
        const encoded = dataUrl.split(',')[1];
        if (!encoded) throw new Error('The WebGL canvas returned an empty screenshot.');
        const binary = window.atob(encoded);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
        const pngBuffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(pngBuffer).set(bytes);
        downloadBlob(new Blob([pngBuffer], { type: 'image/png' }), 'Kinetix-Runtime-QA-Viewport.png');
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'Viewport screenshot could not be captured.';
        setError('QA JSON was exported, but viewport PNG capture failed: ' + message);
      }
    }
    setStatus('Exported Kinetix Runtime QA JSON and current 3D viewport screenshot');
  };

  const updatePyroOption = (key: keyof VolumeGpuOptions, value: number) => {
    const next = { ...pyroOptionsRef.current, [key]: value };
    pyroOptionsRef.current = next;
    setPyroOptions(next);
  };

  const updatePyroShading = (patch: Partial<VolumeShadingOptions>) => {
    const next = { ...pyroShadingRef.current, ...patch };
    pyroShadingRef.current = next;
    setPyroShading(next);
    volumeVisualsRef.current.forEach((system) => setVolumeRaymarchShading(system.raymarch, next));
  };

  const refreshScene = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    setEntries(collectSceneEntries(scene));
    const selected = selectedRef.current;
    if (selected) setInspector(readSnapshot(selected));
    else setInspector(null);
    if (selected) {
      const keys = selected.userData.transformKeys as TransformKey[] | undefined;
      setKeyframeCount(keys?.length ?? 0);
    } else setKeyframeCount(0);
  }, []);

  const selectObject = useCallback((object: THREE.Object3D | null) => {
    selectedRef.current = object;
    setSelectedId(object ? String(object.userData.kinetixId) : null);
    if (object && (object as THREE.Mesh).isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) {
      const mesh = object as THREE.Mesh;
      setMaskVertexCount(updateSculptMaskPreview(mesh));
    } else setMaskVertexCount(0);
    if (object && (object as THREE.Mesh).isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) {
      const mesh = object as THREE.Mesh;
      const levels = sculptLevelsRef.current.get(mesh) ?? [mesh.geometry];
      const currentLevel = Math.max(0, levels.indexOf(mesh.geometry));
      setSculptLevelInfo({ current: currentLevel, count: levels.length });
    } else setSculptLevelInfo({ current: 0, count: 1 });
    const transform = transformRef.current;
    if (transform) {
      if (object) transform.attach(object);
      else transform.detach();
    }
    const helperScene = gizmoSceneRef.current;
    if (helperScene && selectionHelperRef.current) {
      helperScene.remove(selectionHelperRef.current);
      selectionHelperRef.current.dispose();
      selectionHelperRef.current = null;
    }
    if (object && helperScene && !(object as THREE.Light).isLight && !(object as THREE.Camera).isCamera) {
      const helper = new THREE.BoxHelper(object, 0x72a9ff);
      selectionHelperRef.current = helper;
      helperScene.add(helper);
    }
    refreshScene();
  }, [refreshScene]);

  const findById = useCallback((id: string): THREE.Object3D | null => {
    let found: THREE.Object3D | null = null;
    sceneRef.current?.traverse((object) => {
      if (object.userData.kinetixId === id) found = object;
    });
    return found;
  }, []);

  const markObject = useCallback((object: THREE.Object3D, kind: SceneKind, name: string) => {
    object.name = name;
    object.userData.kinetixObject = true;
    object.userData.kinetixId = createId();
    object.userData.kinetixKind = kind;
  }, []);

  const addMesh = useCallback((kind: MeshKind) => {
    const scene = sceneRef.current;
    if (!scene) return;
    const params = { ...DEFAULT_GEOMETRY };
    const material = new THREE.MeshPhysicalMaterial({
      color: '#8aa9d5', roughness: 0.38, metalness: 0.12, clearcoat: 0.18,
    });
    const mesh = new THREE.Mesh(createGeometry(kind, params), material);
    const label = kind.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
    markObject(mesh, 'mesh', label);
    mesh.userData.geometryKind = kind;
    mesh.userData.geometryParams = params;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.y = kind === 'plane' ? 0 : 0.15;
    const selected = selectedRef.current;
    const parent = selected && selected.userData.kinetixKind === 'group' ? selected : scene;
    parent.add(mesh);
    selectObject(mesh);
    setStatus('Added ' + label);
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  const addGroup = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const group = new THREE.Group();
    markObject(group, 'group', 'Group');
    scene.add(group);
    selectObject(group);
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  const addLight = useCallback((kind: 'ambient' | 'directional' | 'point' | 'spot') => {
    const scene = sceneRef.current;
    if (!scene) return;
    let light: THREE.Light;
    if (kind === 'ambient') light = new THREE.AmbientLight('#ffffff', 0.7);
    else if (kind === 'directional') {
      const directional = new THREE.DirectionalLight('#ffffff', 2.4);
      directional.position.set(4, 7, 5);
      directional.castShadow = true;
      directional.shadow.mapSize.set(2048, 2048);
      light = directional;
    } else if (kind === 'spot') {
      const spot = new THREE.SpotLight('#ffffff', 70, 25, Math.PI / 5, 0.3, 2);
      spot.position.set(3, 5, 4);
      spot.castShadow = true;
      light = spot;
    } else {
      const point = new THREE.PointLight('#ffffff', 35, 20, 2);
      point.position.set(2, 3, 2);
      light = point;
    }
    markObject(light, 'light', kind.charAt(0).toUpperCase() + kind.slice(1) + ' Light');
    scene.add(light);
    if ((light as THREE.DirectionalLight).isDirectionalLight || (light as THREE.SpotLight).isSpotLight) {
      const target = (light as THREE.DirectionalLight | THREE.SpotLight).target;
      scene.add(target);
    }
    selectObject(light);
    setStatus('Added ' + kind + ' light');
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  const addCamera = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 2000);
    camera.position.set(4, 3, 6);
    camera.lookAt(0, 0, 0);
    markObject(camera, 'camera', 'Perspective Camera');
    scene.add(camera);
    selectObject(camera);
    setStatus('Added Perspective Camera');
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  const addText = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene) return;
    try {
      if (!fontRef.current) {
        setStatus('Loading bundled 3D font...');
        const response = await fetch('/fonts/helvetiker_regular.typeface.json');
        if (!response.ok) throw new Error('The bundled 3D font could not be loaded.');
        const data = await response.json();
        fontRef.current = new FontLoader().parse(data);
      }
      const geometry = new TextGeometry('Kinetix 3D', {
        font: fontRef.current, size: 0.72, depth: 0.22, curveSegments: 12,
        bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.012, bevelSegments: 3,
      });
      geometry.computeBoundingBox();
      const width = geometry.boundingBox ? geometry.boundingBox.max.x - geometry.boundingBox.min.x : 0;
      geometry.translate(-width / 2, 0, 0);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({
        color: '#c1d8ff', metalness: 0.48, roughness: 0.24, clearcoat: 0.45,
      }));
      markObject(mesh, 'text', '3D Text');
      mesh.castShadow = true;
      mesh.position.y = 0.1;
      scene.add(mesh);
      selectObject(mesh);
      setStatus('Added editable 3D text');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create 3D text.');
    }
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  useEffect(() => {
    if (!isOpen || !mountRef.current || rendererRef.current) return;
    let renderer: THREE.WebGLRenderer | null = null;
    try {
      const activeRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
      renderer = activeRenderer;
      activeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      activeRenderer.outputColorSpace = THREE.SRGBColorSpace;
      activeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      activeRenderer.toneMappingExposure = 1.05;
      activeRenderer.shadowMap.enabled = shadows;
      activeRenderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(background);
      const pmremGenerator = new THREE.PMREMGenerator(activeRenderer);
      const roomEnvironment = new RoomEnvironment();
      const environmentTexture = pmremGenerator.fromScene(roomEnvironment, 0.04).texture;
      roomEnvironment.dispose();
      scene.environment = environmentTexture;
      environmentTextureRef.current = environmentTexture;
      pmremGenerator.dispose();
      const camera = new THREE.PerspectiveCamera(48, 1, 0.01, 4000);
      camera.position.set(6, 4.2, 7);
      camera.lookAt(0, 0.3, 0);

      activeRenderer.domElement.style.display = 'block';
      activeRenderer.domElement.style.width = '100%';
      activeRenderer.domElement.style.height = '100%';
      activeRenderer.domElement.style.outline = 'none';
      mountRef.current.appendChild(activeRenderer.domElement);

      const helperScene = new THREE.Scene();
      const gizmoScene = new THREE.Scene();
      const grid = new THREE.GridHelper(30, 60, 0x49627e, 0x263548);
      grid.position.y = -0.002;
      helperScene.add(grid);
      const axes = new THREE.AxesHelper(2.2);
      helperScene.add(axes);

      const hemisphere = new THREE.HemisphereLight(0xddeaff, 0x252b35, 1.2);
      scene.add(hemisphere);
      const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
      keyLight.position.set(4, 8, 5);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 0.1;
      keyLight.shadow.camera.far = 50;
      keyLight.shadow.camera.left = -12;
      keyLight.shadow.camera.right = 12;
      keyLight.shadow.camera.top = 12;
      keyLight.shadow.camera.bottom = -12;
      scene.add(keyLight);

      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(200, 200),
        new THREE.MeshStandardMaterial({ color: '#111A26', roughness: 0.92, metalness: 0.02 })
      );
      ground.name = 'Studio Ground';
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -1;
      ground.receiveShadow = true;
      ground.userData.kinetixStudioHelper = true;
      scene.add(ground);

      const orbit = new OrbitControls(camera, activeRenderer.domElement);
      orbit.enableDamping = true;
      orbit.dampingFactor = 0.065;
      orbit.minDistance = 0.35;
      orbit.maxDistance = 500;
      orbit.target.set(0, 0.35, 0);

      const transform = new TransformControls(camera, activeRenderer.domElement);
      transform.setMode('translate');
      transform.setSpace('local');
      transform.addEventListener('dragging-changed', (event) => {
        orbit.enabled = !(event as unknown as { value: boolean }).value;
      });
      transform.addEventListener('objectChange', () => {
        if (selectionHelperRef.current) selectionHelperRef.current.update();
        refreshScene();
      });
      gizmoScene.add(transform.getHelper());

      sceneRef.current = scene;
      helperSceneRef.current = helperScene;
      gizmoSceneRef.current = gizmoScene;
      cameraRef.current = camera;
      rendererRef.current = activeRenderer;
      orbitRef.current = orbit;
      transformRef.current = transform;
      gridRef.current = grid;
      axesRef.current = axes;

      const resize = () => {
        if (!mountRef.current || !rendererRef.current || !cameraRef.current) return;
        const width = Math.max(1, mountRef.current.clientWidth);
        const height = Math.max(1, mountRef.current.clientHeight);
        cameraRef.current.aspect = width / height;
        cameraRef.current.updateProjectionMatrix();
        rendererRef.current.setSize(width, height, false);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mountRef.current);
      resize();

      let alive = true;
      const tick = (now: number) => {
        if (!alive || !rendererRef.current || !sceneRef.current || !cameraRef.current) return;
        const frameDelta = lastFrameRef.current ? Math.min(0.05, (now - lastFrameRef.current) / 1000) : 0;
        particleVisualsRef.current = particleVisualsRef.current.filter((system) => Boolean(system.group.parent));
        volumeVisualsRef.current = volumeVisualsRef.current.filter((system) => {
          if (system.group.parent) return true;
          system.gpu?.dispose();
          disposeVolumeRaymarchVisual(system.raymarch);
          return false;
        });
        if (simulationRunningRef.current && frameDelta > 0) {
          for (const system of particleVisualsRef.current) {
            stepParticleSimulation(system.state, frameDelta, { maskInfluence: simulationMaskInfluenceRef.current });
            applyFieldStackToParticles(system.state, fieldStackRef.current, 'replace');
            updateParticleSystemVisual(system);
          }
          for (const system of volumeVisualsRef.current) {
            if (system.gpuFailed) continue;
            if (system.solver === 'eulerian' && system.sparseGrid) syncSparsePyroProxy(system.sparseGrid, system.grid);
            applyFieldStackToVolume(system.grid, fieldStackRef.current, 'replace');
            if (system.solver === 'eulerian' && system.sparseGrid) {
              copyDenseMaskToSparseGrid(system.sparseGrid, system.grid.mask);
              system.sparseGrid = stepSparsePyroVolumeSimulation(system.sparseGrid, frameDelta, {
                ...pyroOptionsRef.current,
                maskInfluence: simulationMaskInfluenceRef.current,
              });
              updateVolumeSystemVisual(system);
              continue;
            }
            if (system.solver === 'flip' && system.flip) {
              stepMacApicParticleSimulation(system.flip, system.grid, frameDelta, {
                ...pyroOptionsRef.current,
                maskInfluence: simulationMaskInfluenceRef.current,
              });
              updateVolumeSystemVisual(system);
              continue;
            }
            if (system.gpu) {
              if (system.gpuBusy) continue;
              system.gpuBusy = true;
              const gpu = system.gpu;
              void gpu.stepAndReadback(frameDelta, system.grid.mask, {
                ...pyroOptionsRef.current,
                maskInfluence: simulationMaskInfluenceRef.current,
              }).then((rgba) => {
                if (!system.group.parent || rgba.length !== system.raymarch.data.length) return;
                system.raymarch.data.set(rgba);
                system.raymarch.texture.needsUpdate = true;
              }).catch((cause) => {
                const message = cause instanceof Error ? cause.message : String(cause);
                activateSparseCpuVolume(system, pyroShadingRef.current);
                setStatus('WebGPU device failed; switched to sparse-brick CPU Pyro and sparse-atlas raymarch. ' + message);
              }).finally(() => {
                system.gpuBusy = false;
              });
            } else {
              stepPyroVolumeSimulation(system.grid, frameDelta, {
                ...pyroOptionsRef.current,
                maskInfluence: simulationMaskInfluenceRef.current,
              });
              updateVolumeSystemVisual(system);
            }
          }
        }
        cinema4DAnimationsRef.current = cinema4DAnimationsRef.current.filter(({ root, mixer }) => {
          if (root.parent) return true;
          mixer.stopAllAction();
          mixer.uncacheRoot(root);
          return false;
        });
        if (playingRef.current) {
          for (const { mixer } of cinema4DAnimationsRef.current) mixer.update(frameDelta);
          let nextTime = timeRef.current + frameDelta;
          if (nextTime > 10) nextTime = 0;
          timeRef.current = nextTime;
          applyKeyframes(scene, nextTime);
          if (now - lastUiRef.current > 90) {
            lastUiRef.current = now;
            setCurrentTime(nextTime);
            refreshScene();
          }
        }
        lastFrameRef.current = now;
        orbit.update();
        rendererRef.current.autoClear = false;
        rendererRef.current.clear();
        rendererRef.current.render(helperScene, camera);
        rendererRef.current.render(scene, camera);
        rendererRef.current.clearDepth();
        rendererRef.current.render(gizmoScene, camera);
        rendererRef.current.autoClear = true;
        requestAnimationFrame(tick);
      };
      const rafId = requestAnimationFrame(tick);
      (activeRenderer as THREE.WebGLRenderer & { __kinetixCleanup?: () => void }).__kinetixCleanup = () => {
        alive = false;
        cancelAnimationFrame(rafId);
        observer.disconnect();
      };

      setError('');
      refreshScene();
    } catch (cause) {
      setError(cause instanceof Error
        ? '3D viewport could not start: ' + cause.message
        : '3D viewport is unavailable on this graphics device.');
    }
    return () => {
      const renderer = rendererRef.current as (THREE.WebGLRenderer & { __kinetixCleanup?: () => void }) | null;
      renderer?.__kinetixCleanup?.();
      simulationRunningRef.current = false;
      particleVisualsRef.current = [];
      volumeVisualsRef.current.forEach((system) => {
        system.gpu?.dispose();
        disposeVolumeRaymarchVisual(system.raymarch);
      });
      volumeVisualsRef.current = [];
      cinema4DAnimationsRef.current.forEach(({ root, mixer }) => { mixer.stopAllAction(); mixer.uncacheRoot(root); });
      cinema4DAnimationsRef.current = [];
      for (const preview of webGpuQaVisualRef.current) {
        sceneRef.current?.remove(preview.group);
        disposeVolumeRaymarchVisual(preview.raymarch);
      }
      webGpuQaVisualRef.current = [];
      transformRef.current?.dispose();
      orbitRef.current?.dispose();
      selectionHelperRef.current?.dispose();
      environmentTextureRef.current?.dispose();
      environmentTextureRef.current = null;
      renderer?.dispose();
      if (renderer?.domElement.parentElement) renderer.domElement.parentElement.removeChild(renderer.domElement);
      rendererRef.current = null;
      sceneRef.current = null;
      helperSceneRef.current = null;
      gizmoSceneRef.current = null;
      cameraRef.current = null;
      orbitRef.current = null;
      transformRef.current = null;
      selectedRef.current = null;
      selectionHelperRef.current = null;
    };
  }, [isOpen, refreshScene]);

  useEffect(() => {
    playingRef.current = isPlaying;
    lastFrameRef.current = 0;
  }, [isPlaying]);

  useEffect(() => {
    fieldStackRef.current = fieldStack;
    if (sceneRef.current) sceneRef.current.userData.kinetixFieldStack = fieldStack;
  }, [fieldStack]);

  useEffect(() => {
    simulationRunningRef.current = simulationRunning;
  }, [simulationRunning]);

  useEffect(() => {
    if (isOpen) return;
    simulationRunningRef.current = false;
    setSimulationRunning(false);
  }, [isOpen]);

  useEffect(() => {
    simulationMaskInfluenceRef.current = simulationMaskInfluence;
  }, [simulationMaskInfluence]);

  useEffect(() => {
    timeRef.current = currentTime;
    if (!isPlaying && sceneRef.current) {
      applyKeyframes(sceneRef.current, currentTime);
      refreshScene();
    }
  }, [currentTime, isPlaying, refreshScene]);

  useEffect(() => {
    if (sceneRef.current) sceneRef.current.background = new THREE.Color(background);
  }, [background]);

  useEffect(() => {
    transformRef.current?.setSpace(spaceMode);
  }, [spaceMode]);

  useEffect(() => {
    // Free the primary pointer gesture for sculpt and mask strokes/selections.
    if (orbitRef.current) orbitRef.current.enabled = !sculptMode && !maskMode;
  }, [sculptMode, maskMode]);

  useEffect(() => {
    if (gridRef.current) gridRef.current.visible = showGrid;
    if (axesRef.current) axesRef.current.visible = showAxes;
  }, [showGrid, showAxes]);

  useEffect(() => {
    if (rendererRef.current) rendererRef.current.shadowMap.enabled = shadows;
    sceneRef.current?.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = shadows;
        mesh.receiveShadow = shadows;
      }
    });
  }, [shadows]);

  useEffect(() => {
    sceneRef.current?.traverse((object) => {
      const material = (object as THREE.Mesh).material;
      if (!material) return;
      const materials = Array.isArray(material) ? material : [material];
      materials.forEach((item) => {
        if ('wireframe' in item) (item as THREE.MeshBasicMaterial).wireframe = wireframe;
      });
    });
  }, [wireframe]);

  const setSelectedTransform = useCallback((axis: 0 | 1 | 2, field: 'position' | 'rotation' | 'scale', value: number) => {
    const object = selectedRef.current;
    if (!object) return;
    if (field === 'position') object.position.setComponent(axis, value);
    else if (field === 'scale') object.scale.setComponent(axis, Math.max(0.001, value));
    else {
      const radians = THREE.MathUtils.degToRad(value);
      if (axis === 0) object.rotation.set(radians, object.rotation.y, object.rotation.z);
      else if (axis === 1) object.rotation.set(object.rotation.x, radians, object.rotation.z);
      else object.rotation.set(object.rotation.x, object.rotation.y, radians);
    }
    object.updateMatrixWorld(true);
    if (selectionHelperRef.current) selectionHelperRef.current.update();
    refreshScene();
  }, [refreshScene]);

  const setCameraValue = useCallback((field: 'fov' | 'near' | 'far', value: number) => {
    const camera = selectedRef.current as THREE.PerspectiveCamera | null;
    if (!camera?.isPerspectiveCamera) return;
    if (field === 'fov') camera.fov = THREE.MathUtils.clamp(value, 5, 150);
    else if (field === 'near') camera.near = Math.max(0.001, Math.min(value, camera.far - 0.01));
    else camera.far = Math.max(camera.near + 0.01, value);
    camera.updateProjectionMatrix();
    refreshScene();
  }, [refreshScene]);

  const setGeometryValue = useCallback((field: keyof MeshGeometryParams, value: number) => {
    const object = selectedRef.current;
    if (!object || !object.userData.geometryKind) return;
    const current = { ...DEFAULT_GEOMETRY, ...(object.userData.geometryParams ?? {}) } as MeshGeometryParams;
    current[field] = field === 'segments' ? Math.round(THREE.MathUtils.clamp(value, 8, 128)) : Math.max(0.025, value);
    object.userData.geometryParams = current;
    const mesh = object as THREE.Mesh;
    mesh.geometry.dispose();
    mesh.geometry = createGeometry(object.userData.geometryKind as MeshKind, current);
    if (selectionHelperRef.current) selectionHelperRef.current.update();
    refreshScene();
  }, [refreshScene]);

  const updateMaterial = useCallback((field: 'color' | 'roughness' | 'metalness' | 'clearcoat' | 'opacity' | 'emissive', value: string | number) => {
    const object = selectedRef.current;
    if (!object) return;
    object.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((material) => {
        const physical = material as THREE.MeshPhysicalMaterial;
        if (field === 'color') physical.color.set(String(value));
        else if (field === 'emissive') physical.emissive.set(String(value));
        else if (field === 'roughness') physical.roughness = THREE.MathUtils.clamp(Number(value), 0, 1);
        else if (field === 'metalness') physical.metalness = THREE.MathUtils.clamp(Number(value), 0, 1);
        else if (field === 'clearcoat') physical.clearcoat = THREE.MathUtils.clamp(Number(value), 0, 1);
        else if (field === 'opacity') {
          physical.opacity = THREE.MathUtils.clamp(Number(value), 0, 1);
          physical.transparent = physical.opacity < 0.999;
          physical.depthWrite = physical.opacity >= 0.999;
        }
        material.needsUpdate = true;
      });
    });
    refreshScene();
  }, [refreshScene]);

  const renameSelected = useCallback((name: string) => {
    if (!selectedRef.current) return;
    selectedRef.current.name = name.trim().slice(0, 80) || 'Object';
    refreshScene();
  }, [refreshScene]);

  const toggleSelectedVisibility = useCallback(() => {
    const object = selectedRef.current;
    if (!object) return;
    object.visible = !object.visible;
    refreshScene();
  }, [refreshScene]);

  const deleteSelected = useCallback(() => {
    const object = selectedRef.current;
    if (!object || !sceneRef.current) return;
    const contains = (root: THREE.Object3D, candidate: THREE.Object3D) => {
      let current: THREE.Object3D | null = candidate;
      while (current) {
        if (current === root) return true;
        current = current.parent;
      }
      return false;
    };
    particleVisualsRef.current = particleVisualsRef.current.filter((system) => !contains(object, system.group));
    volumeVisualsRef.current = volumeVisualsRef.current.filter((system) => !contains(object, system.group));
    object.parent?.remove(object);
    disposeObject(object);
    if (!particleVisualsRef.current.length && !volumeVisualsRef.current.length) {
      simulationRunningRef.current = false;
      setSimulationRunning(false);
    }
    selectObject(null);
    setStatus('Object deleted');
  }, [selectObject]);

  const duplicateSelected = useCallback(() => {
    const object = selectedRef.current;
    const scene = sceneRef.current;
    if (!object || !scene) return;
    const clone = object.clone(true);
    clone.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) {
        if (Array.isArray(mesh.material)) mesh.material = mesh.material.map((item) => item.clone());
        else mesh.material = mesh.material.clone();
      }
    });
    markObject(clone, object.userData.kinetixKind as SceneKind, object.name + ' Copy');
    clone.position.x += 0.7;
    clone.position.z += 0.35;
    scene.add(clone);
    selectObject(clone);
    setStatus('Object duplicated');
  }, [markObject, selectObject]);

  const recordKeyframe = useCallback(() => {
    const object = selectedRef.current;
    if (!object) return;
    const key: TransformKey = {
      time: currentTime,
      position: [object.position.x, object.position.y, object.position.z],
      quaternion: [object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w],
      scale: [object.scale.x, object.scale.y, object.scale.z],
      easing: 'bezier',
      bezier: [0.42, 0, 0.58, 1],
    };
    const previous = (object.userData.transformKeys as TransformKey[] | undefined) ?? [];
    const next = previous.filter((item) => Math.abs(item.time - currentTime) > 0.015);
    next.push(key);
    object.userData.transformKeys = next.sort((a, b) => a.time - b.time);
    refreshScene();
    setStatus('Transform keyframe recorded at ' + currentTime.toFixed(2) + 's');
  }, [currentTime, refreshScene]);

  const openCurveEditor = useCallback(() => {
    const object = selectedRef.current;
    if (!object) return;
    const keys = (object.userData.transformKeys as TransformKey[] | undefined) ?? [];
    const existing = keys.find((key) => key.easing === 'bezier' && key.bezier)?.bezier;
    setCurvePoints(existing ? [...existing] as BezierPoints : [0.42, 0, 0.58, 1]);
    setCurveEditorOpen(true);
  }, []);

  const applyCurveToSelectedKeys = useCallback(() => {
    const object = selectedRef.current;
    if (!object) return;
    const keys = (object.userData.transformKeys as TransformKey[] | undefined) ?? [];
    object.userData.transformKeys = keys.map((key, index) => index < keys.length - 1
      ? { ...key, easing: 'bezier' as const, bezier: [...curvePoints] as BezierPoints }
      : key);
    setCurveEditorOpen(false);
    refreshScene();
    setStatus('Bezier curve applied to ' + Math.max(0, keys.length - 1) + ' animation segment(s)');
  }, [curvePoints, refreshScene]);

  const setView = useCallback((view: 'perspective' | 'top' | 'front' | 'right') => {
    const camera = cameraRef.current;
    const orbit = orbitRef.current;
    if (!camera || !orbit) return;
    const target = orbit.target.clone();
    if (view === 'top') {
      camera.position.set(target.x, target.y + 12, target.z + 0.001);
      camera.up.set(0, 0, -1);
    } else if (view === 'front') {
      camera.position.set(target.x, target.y, target.z + 12);
      camera.up.set(0, 1, 0);
    } else if (view === 'right') {
      camera.position.set(target.x + 12, target.y, target.z);
      camera.up.set(0, 1, 0);
    } else {
      camera.position.set(target.x + 6, target.y + 4.2, target.z + 7);
      camera.up.set(0, 1, 0);
    }
    camera.lookAt(target);
    orbit.update();
  }, []);

  const frameSelection = useCallback(() => {
    const object = selectedRef.current;
    const camera = cameraRef.current;
    const orbit = orbitRef.current;
    if (!object || !camera || !orbit) return;
    const bounds = new THREE.Box3().setFromObject(object);
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z, 1) * 1.65;
    const direction = camera.position.clone().sub(orbit.target).normalize();
    orbit.target.copy(center);
    camera.position.copy(center).add(direction.multiplyScalar(radius));
    camera.near = Math.max(0.01, radius / 1000);
    camera.far = Math.max(4000, radius * 100);
    camera.updateProjectionMatrix();
    orbit.update();
  }, []);

  const importModel = useCallback(async (file: File) => {
    const scene = sceneRef.current;
    if (!scene) return;
    setError('');
    setStatus('Loading ' + file.name + '...');
    const attachImportedModel = (root: THREE.Object3D, animationCount = 0, disposeUsd?: () => void) => {
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Imported Model';
      const embeddedFieldStack = root.userData.kinetixFieldStack;
      if (embeddedFieldStack) {
        try {
          const restored = parseFieldStackPreset(embeddedFieldStack);
          fieldStackRef.current = restored;
          setFieldStack(restored);
          setActiveFieldId(restored.layers[0]?.id ?? '');
        } catch {
          setStatus('Imported model · embedded Field Stack metadata was invalid and ignored');
        }
      }
      markObject(root, 'model', name);
      if (disposeUsd) root.userData.kinetixUsdDispose = disposeUsd;
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });
      scene.add(root);
      selectObject(root);
      setStatus(animationCount ? 'Imported ' + file.name + ' · ' + animationCount + ' animation clip(s)' : 'Imported model: ' + file.name);
      if (autoLodOnImport) {
        autoLodQueueRef.current = autoLodQueueRef.current.then(async () => {
          const desktop = window.kinetixDesktop;
          if (!desktop?.generateGlbLods) {
            setError('Auto LOD requires the installed Kinetix desktop build and Blender 4.x/5.x.');
            return;
          }
          setLodBusy(true);
          setError('');
          setStatus('Auto LOD · exporting ' + name + ' as a separate GLB…');
          try {
            const exporter = new GLTFExporter();
            const modelGlb = await new Promise<ArrayBuffer>((resolve, reject) => {
              exporter.parse(
                root,
                (result) => result instanceof ArrayBuffer
                  ? resolve(result)
                  : reject(new Error('The automatic LOD exporter requires a binary GLB.')),
                (cause) => reject(cause instanceof Error ? cause : new Error(String(cause))),
                { binary: true, onlyVisible: true, trs: false }
              );
            });
            const result = await desktop.generateGlbLods(
              modelGlb,
              [0.5, 0.25, 0.125],
              { automatic: true, assetName: name }
            );
            if (result) {
              setStatus('Imported ' + name + ' · automatic LOD0–LOD3 saved to ' + result.outputDirectory);
            }
          } catch (cause) {
            const message = cause instanceof Error ? cause.message : 'Automatic LOD generation failed.';
            setError('Model imported successfully, but Auto LOD failed: ' + message);
            setStatus('Model imported · Auto LOD failed');
          } finally {
            setLodBusy(false);
          }
        }).catch((cause) => {
          setError(cause instanceof Error ? cause.message : 'Automatic LOD queue failed.');
          setLodBusy(false);
        });
      }
    };
    try {
      const extension = file.name.toLowerCase().split('.').pop();
      if (extension === 'usd' || extension === 'usda' || extension === 'usdc' || extension === 'usdz') {
        setStatus('Composing OpenUSD stage in WebAssembly...');
        const { loadUsd } = await import('@huggingface/usd-web-viewer');
        const loaded = await loadUsd(file.name, {
          files: new Map([[file.name, file]]),
          textures: 'preview',
          maxTextureSize: 2048,
          maxTriangles: 20_000_000,
          maxInstances: 100_000,
        });
        try {
          await loaded.complete;
          attachImportedModel(loaded.root, 0, loaded.dispose);
          setStatus('OpenUSD stage imported · ' + file.name);
        } catch (cause) {
          loaded.dispose();
          throw cause;
        }
        return;
      }
      if (extension === 'obj') {
        const root = new OBJLoader().parse(await file.text());
        attachImportedModel(root);
        return;
      }
      if (extension === 'fbx') {
        const root = new FBXLoader().parse(await file.arrayBuffer(), '');
        attachImportedModel(root);
        return;
      }
      if (extension !== 'glb' && extension !== 'gltf') {
        throw new Error('Supported formats are USD, USDA, USDC, USDZ, GLB, glTF, OBJ and FBX.');
      }
      const data = extension === 'gltf' ? await file.text() : await file.arrayBuffer();
      new GLTFLoader().parse(data, '', (gltf) => {
        attachImportedModel(gltf.scene, gltf.animations.length);
      }, (cause) => {
        setError(cause instanceof Error ? cause.message : 'Could not parse this glTF model.');
        setStatus('Import failed');
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open this model.');
      setStatus('Import failed');
    }
  }, [markObject, selectObject, autoLodOnImport]);

  const importAlembic = useCallback(async () => {
    const scene = sceneRef.current;
    const desktop = window.kinetixDesktop;
    if (!scene || !desktop?.importAlembic) {
      setError('Alembic import is available in the installed Kinetix desktop app.');
      return;
    }
    setError('');
    setStatus('Choose an Alembic archive...');
    try {
      const imported = await desktop.importAlembic();
      if (!imported) {
        setStatus('Alembic import cancelled');
        return;
      }
      const root = new THREE.Group();
      root.name = imported.fileName.replace(/\\.[^.]+$/, '') || 'Alembic Scene';
      for (const record of imported.meshes) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(record.positions), 3));
        if (record.normals?.length) {
          geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(record.normals), 3));
        } else {
          geometry.computeVertexNormals();
        }
        if (record.uvs?.length) {
          geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(record.uvs), 2));
        }
        geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(record.indices), 1));
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();

        const mesh = new THREE.Mesh(
          geometry,
          new THREE.MeshPhysicalMaterial({ color: '#9BACBF', roughness: 0.48, metalness: 0.08 })
        );
        mesh.name = record.name;
        if (record.transform?.length === 16) {
          mesh.matrix.fromArray(record.transform);
          mesh.matrixAutoUpdate = false;
          mesh.matrixWorldNeedsUpdate = true;
        }
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        root.add(mesh);
      }
      markObject(root, 'model', root.name);
      root.userData.alembicStaticSampleTime = imported.info.startTime;
      root.userData.alembicFps = imported.info.fps;
      root.userData.alembicHasAnimation = imported.info.hasAnimation;
      scene.add(root);
      selectObject(root);
      setStatus('Alembic imported · ' + imported.meshes.length + ' meshes · ' + imported.info.fps + ' fps sample');
      if (imported.info.hasAnimation) {
        setError('Alembic contains animation. The current importer brings in its start-frame geometry; animated vertex/transform playback is not yet connected to the 3D timeline.');
      } else if (imported.warnings.length) {
        setError(imported.warnings.slice(0, 3).join(' · '));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Alembic import failed.');
      setStatus('Alembic import failed');
    }
  }, [markObject, selectObject]);

  const exportScene = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    setStatus('Building GLB scene...');
    setError('');
    scene.userData.kinetixFieldStack = fieldStackRef.current;
    const exporter = new GLTFExporter();
    const animations = buildAnimationClips(scene);
    exporter.parse(scene, (result) => {
      const blob = result instanceof ArrayBuffer
        ? new Blob([result], { type: 'model/gltf-binary' })
        : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' });
      downloadBlob(blob, 'Kinetix-3D-Scene.glb');
      setStatus('GLB export complete');
    }, (cause) => {
      setError(cause instanceof Error ? cause.message : 'GLB export failed.');
      setStatus('Export failed');
    }, { binary: true, onlyVisible: true, animations, trs: false });
  }, []);


  const generateSceneLodSet = useCallback(async () => {
    if (lodBusy) return;
    const scene = sceneRef.current;
    const desktop = window.kinetixDesktop;
    if (!scene) return;
    if (!desktop?.generateGlbLods) {
      setError('GLB LOD generation is available in the installed Kinetix desktop build.');
      return;
    }
    setLodBusy(true);
    setError('');
    setStatus('Exporting source GLB for non-destructive LOD generation...');
    const helperVisibility: Array<{ object: THREE.Object3D; visible: boolean }> = [];
    try {
      scene.userData.kinetixFieldStack = fieldStackRef.current;
      scene.traverse((object) => {
        if (object.userData.kinetixStudioHelper) {
          helperVisibility.push({ object, visible: object.visible });
          object.visible = false;
        }
      });
      const exporter = new GLTFExporter();
      const animations = buildAnimationClips(scene);
      const glb = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
          scene,
          (result) => result instanceof ArrayBuffer
            ? resolve(result)
            : reject(new Error('The LOD generator requires a binary GLB scene.')),
          (cause) => reject(cause instanceof Error ? cause : new Error(String(cause))),
          { binary: true, onlyVisible: true, animations, trs: false }
        );
      });
      setStatus('Blender is building LOD0–LOD3 and verifying mesh hashes...');
      const result = await desktop.generateGlbLods(glb, [0.5, 0.25, 0.125]);
      if (!result) {
        setStatus('LOD generation cancelled.');
        return;
      }
      const details = result.levels.map((level) => 'LOD' + level.level + (typeof level.triangles === 'number' ? ' · ' + level.triangles.toLocaleString() + ' triangles' : '')).join(' · ');
      setStatus('GLB LOD set created · ' + details + ' · ' + result.outputDirectory);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'GLB LOD generation failed.';
      setError(message);
      setStatus('LOD generation failed');
    } finally {
      helperVisibility.forEach(({ object, visible }) => { object.visible = visible; });
      setLodBusy(false);
    }
  }, [lodBusy]);

  const renderSceneWithCycles = useCallback(async () => {
    if (cyclesBusy) return;
    const scene = sceneRef.current;
    const desktop = window.kinetixDesktop;
    if (!scene) return;
    if (!desktop?.renderCyclesScene) {
      setError('Cycles rendering is available in the installed Kinetix desktop build. Install Blender 4.x/5.x to use the offline PBR renderer.');
      return;
    }

    setCyclesBusy(true);
    setCyclesProgress({ stage: 'starting', percent: 0 });
    setError('');
    setStatus('Preparing a clean GLB scene and animation for Blender Cycles...');
    const helperVisibility: Array<{ object: THREE.Object3D; visible: boolean }> = [];
    let unsubscribeProgress: (() => void) | null = null;
    try {
      unsubscribeProgress = desktop.onCyclesRenderProgress?.((progress) => {
        setCyclesProgress(progress);
        if (progress.stage === 'frame' || progress.stage === 'resume-skip') {
          const frame = progress.frame ?? progress.completedFrames ?? 0;
          const total = progress.totalFrames ?? 1;
          const percent = progress.percent ?? 0;
          setStatus('Cycles EXR sequence · frame ' + frame + '/' + total + ' · ' + percent + '%');
        } else if (progress.stage === 'starting') {
          setStatus('Blender Cycles starting · preparing frame sequence...');
        } else if (progress.stage === 'complete') {
          setStatus('Cycles EXR sequence complete · ' + (progress.totalFrames ?? 0) + ' frames');
        } else if (progress.stage === 'error') {
          setStatus('Cycles render stopped · completed frames can be resumed');
        }
      }) ?? null;

      scene.userData.kinetixFieldStack = fieldStackRef.current;
      scene.traverse((object) => {
        if (object.userData.kinetixStudioHelper) {
          helperVisibility.push({ object, visible: object.visible });
          object.visible = false;
        }
      });

      const exporter = new GLTFExporter();
      const animations = buildAnimationClips(scene);
      const durationSeconds = animations.reduce((duration, animation) => Math.max(duration, animation.duration), 0);
      const renderFps = cyclesFps;
      const renderWidth = cyclesResolution === '2160p' ? 3840 : cyclesResolution === '1440p' ? 2560 : 1920;
      const renderHeight = cyclesResolution === '2160p' ? 2160 : cyclesResolution === '1440p' ? 1440 : 1080;
      const inferredEndFrame = durationSeconds > 0
        ? Math.max(1, Math.ceil(durationSeconds * renderFps) + 1)
        : 1;
      const glb = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
          scene,
          (result) => {
            if (result instanceof ArrayBuffer) resolve(result);
            else reject(new Error('The Cycles bridge requires a binary GLB scene export.'));
          },
          (cause) => reject(cause instanceof Error ? cause : new Error(String(cause))),
          { binary: true, onlyVisible: true, animations, trs: false }
        );
      });

      setStatus('Rendering animation with Blender Cycles · ' + renderWidth + '×' + renderHeight + ' · ' + cyclesSamples + ' adaptive samples · ' + renderFps + ' FPS · multilayer EXR...');
      const result = await desktop.renderCyclesScene(glb, {
        width: renderWidth,
        height: renderHeight,
        samples: cyclesSamples,
        fps: renderFps,
        frameStart: 1,
        frameEnd: inferredEndFrame,
      });
      if (!result) {
        setStatus('Cycles render cancelled.');
        return;
      }
      if (result.previewAsset && onCyclesPreviewAdded) {
        onCyclesPreviewAdded({
          ...result.previewAsset,
          duration: result.previewAsset.duration,
        });
      }
      const sizeMb = (result.size / (1024 * 1024)).toFixed(1);
      if (result.previewWarning) {
        setStatus(
          'Cycles EXR master saved · ' + result.totalFrames + ' frames · ' +
          result.renderDevice + ' · ' + sizeMb + ' MB. ' + result.previewWarning
        );
      } else {
        setStatus(
          'Cycles EXR master + MP4 preview saved · ' + result.totalFrames + ' frames · ' +
          result.renderDevice + ' · Blender ' + result.blenderVersion +
          ' · ' + sizeMb + ' MB · ' + result.colourPipeline +
          ' · ' + result.sequenceDirectory
        );
      }
      setCyclesProgress({
        renderId: result.renderId, stage: 'complete', percent: 100,
        completedFrames: result.totalFrames, totalFrames: result.totalFrames,
        outputDirectory: result.sequenceDirectory,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Blender Cycles render failed.';
      if (/cancelled by the user/i.test(message)) {
        setStatus('Cycles render cancelled · completed frames can be resumed using the same sequence name.');
      } else {
        setError(message);
        setStatus('Cycles render failed');
      }
    } finally {
      unsubscribeProgress?.();
      helperVisibility.forEach(({ object, visible }) => { object.visible = visible; });
      setCyclesBusy(false);
    }
  }, [cyclesBusy, cyclesFps, cyclesResolution, cyclesSamples]);

  const renderSceneOnFarm = useCallback(async () => {
    if (farmBusy || cyclesBusy) return;
    const scene = sceneRef.current;
    const desktop = window.kinetixDesktop;
    if (!scene) return;
    if (!desktop?.renderCyclesFarm) {
      setError('Network Cycles Farm is available in the installed Kinetix desktop build. Update Kinetix Editor first.');
      return;
    }
    const workers = farmWorkersText
      .split(/[\r\n,;]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    const token = farmToken.trim();
    if (workers.length < 1) {
      setError('Enter at least one worker URL. Start the authenticated Blender worker on that PC first.');
      return;
    }
    if (token.length < 24) {
      setError('The worker bearer token must be at least 24 characters.');
      return;
    }
    if (new Set(workers).size !== workers.length) {
      setError('Remove duplicate worker URLs before starting the farm.');
      return;
    }

    const renderId = window.crypto.randomUUID();
    const renderWidth = cyclesResolution === '2160p' ? 3840 : cyclesResolution === '1440p' ? 2560 : 1920;
    const renderHeight = cyclesResolution === '2160p' ? 2160 : cyclesResolution === '1440p' ? 1440 : 1080;
    const helperVisibility: Array<{ object: THREE.Object3D; visible: boolean }> = [];
    let unsubscribeProgress: (() => void) | null = null;
    activeFarmRenderIdRef.current = renderId;
    setFarmBusy(true);
    setFarmProgress({ renderId, stage: 'starting', percent: 0 });
    setError('');
    setStatus('Preparing the 3D Studio GLB scene for distributed Cycles rendering…');
    try {
      unsubscribeProgress = desktop.onCyclesFarmProgress?.((progress) => {
        if (progress.renderId !== renderId) return;
        setFarmProgress((current) => ({
          ...(current ?? { renderId, stage: 'worker' }),
          ...progress,
          renderId,
          // Worker percent is chunk-local; keep the overall job frame count from
          // the initial event and label the current chunk explicitly in the UI.
          totalFrames: current?.totalFrames,
          workerStatus: progress.status,
        }));
        if (progress.stage === 'worker') {
          setStatus(
            'Network Farm · ' + (progress.worker ?? 'worker') + ' · frames ' +
            (progress.frameStart ?? '?') + '–' + (progress.frameEnd ?? '?') +
            ' · ' + (progress.percent ?? 0) + '%'
          );
        } else if (progress.stage === 'complete') {
          setStatus('Network Cycles Farm complete · ' + (progress.totalFrames ?? 0) + ' frames');
        } else {
          setStatus(progress.message ?? 'Network Cycles Farm is starting…');
        }
      }) ?? null;

      scene.userData.kinetixFieldStack = fieldStackRef.current;
      scene.traverse((object) => {
        if (object.userData.kinetixStudioHelper) {
          helperVisibility.push({ object, visible: object.visible });
          object.visible = false;
        }
      });

      const exporter = new GLTFExporter();
      const animations = buildAnimationClips(scene);
      const durationSeconds = animations.reduce((duration, animation) => Math.max(duration, animation.duration), 0);
      const renderFps = cyclesFps;
      const frameEnd = durationSeconds > 0
        ? Math.max(1, Math.ceil(durationSeconds * renderFps) + 1)
        : 1;
      const glb = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
          scene,
          (result) => result instanceof ArrayBuffer
            ? resolve(result)
            : reject(new Error('Network Cycles Farm requires a binary GLB export.')),
          (cause) => reject(cause instanceof Error ? cause : new Error(String(cause))),
          { binary: true, onlyVisible: true, animations, trs: false }
        );
      });
      setStatus('Sending GLB scene to ' + workers.length + ' authenticated worker(s)…');
      const result = await desktop.renderCyclesFarm({
        renderId,
        glb,
        workers,
        token,
        width: renderWidth,
        height: renderHeight,
        samples: cyclesSamples,
        fps: renderFps,
        frameStart: 1,
        frameEnd,
        chunkSize: 8,
      });
      if (!result) {
        setStatus('Network Cycles Farm cancelled before rendering started.');
        return;
      }
      if (result.previewAsset && onCyclesPreviewAdded) {
        onCyclesPreviewAdded({
          ...result.previewAsset,
          duration: result.previewAsset.duration,
        });
      }
      const sizeMb = (result.size / (1024 * 1024)).toFixed(1);
      setFarmProgress({
        renderId,
        stage: 'complete',
        percent: 100,
        completedFrames: result.totalFrames,
        totalFrames: result.totalFrames,
        outputDirectory: result.sequenceDirectory,
        message: result.workerCount + ' worker(s) · ' + result.renderDevice,
      });
      setStatus(
        'Network Cycles Farm complete · ' + result.totalFrames + ' frames · ' +
        result.workerCount + ' worker(s) · ' + result.renderDevice +
        ' · ' + sizeMb + ' MB EXR · preview added to Project Bin'
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Network Cycles Farm failed.';
      if (/cancelled/i.test(message)) {
        setStatus('Network Cycles Farm cancelled · validated worker chunks remain available on disk.');
      } else {
        setError(message);
        setStatus('Network Cycles Farm failed');
      }
      setFarmProgress((current) => current ? { ...current, stage: 'error', message } : null);
    } finally {
      unsubscribeProgress?.();
      helperVisibility.forEach(({ object, visible }) => { object.visible = visible; });
      activeFarmRenderIdRef.current = null;
      setFarmBusy(false);
      // Worker credentials are deliberately transient and are not persisted.
      setFarmToken('');
    }
  }, [
    farmBusy, cyclesBusy, farmWorkersText, farmToken,
    cyclesResolution, cyclesFps, cyclesSamples, onCyclesPreviewAdded,
  ]);

  const cancelNetworkFarm = useCallback(() => {
    const renderId = activeFarmRenderIdRef.current;
    if (!renderId) return;
    void window.kinetixDesktop?.cancelCyclesFarmRender(renderId);
    setStatus('Cancelling Network Cycles Farm coordinator…');
  }, []);

  const stopPhysics = useCallback(() => {
    if (physicsFrameRef.current !== null) cancelAnimationFrame(physicsFrameRef.current);
    physicsFrameRef.current = null;
    physicsBodiesRef.current.clear();
    physicsWorldRef.current?.free();
    physicsWorldRef.current = null;
    setPhysicsActive(false);
    setStatus('Physics simulation stopped');
  }, []);

  const startPhysics = useCallback(async () => {
    if (physicsWorldRef.current) { stopPhysics(); return; }
    const scene = sceneRef.current;
    if (!scene) return;
    try {
      setStatus('Initializing Rapier 3D physics...');
      await RAPIER.init();
      const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      world.createCollider(RAPIER.ColliderDesc.cuboid(100, 0.05, 100).setTranslation(0, -1, 0));
      const bodies = new Map<THREE.Object3D, RAPIER.RigidBody>();
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || object.userData.kinetixStudioHelper || object.parent !== scene) return;
        mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox;
        if (!bounds) return;
        const localSize = bounds.getSize(new THREE.Vector3());
        const worldScale = mesh.getWorldScale(new THREE.Vector3());
        const half = localSize.multiply(worldScale).multiplyScalar(0.5);
        const halfX = Math.max(0.025, Math.abs(half.x));
        const halfY = Math.max(0.025, Math.abs(half.y));
        const halfZ = Math.max(0.025, Math.abs(half.z));
        const position = mesh.getWorldPosition(new THREE.Vector3());
        const rotation = mesh.getWorldQuaternion(new THREE.Quaternion());
        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(position.x, position.y, position.z)
          .setRotation({ x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w })
          .setLinearDamping(0.08)
          .setAngularDamping(0.12)
          .setCcdEnabled(true);
        const body = world.createRigidBody(bodyDesc);
        world.createCollider(RAPIER.ColliderDesc.cuboid(halfX, halfY, halfZ).setFriction(0.65).setRestitution(0.08), body);
        bodies.set(mesh, body);
      });
      physicsWorldRef.current = world;
      physicsBodiesRef.current = bodies;
      let previousTime = 0;
      let accumulator = 0;
      const fixedStep = 1 / 60;
      const tick = (now: number) => {
        if (physicsWorldRef.current !== world) return;
        const delta = previousTime ? Math.min(0.05, (now - previousTime) / 1000) : fixedStep;
        previousTime = now;
        accumulator += delta;
        while (accumulator >= fixedStep) {
          world.step();
          accumulator -= fixedStep;
        }
        bodies.forEach((body, object) => {
          const translation = body.translation();
          const rotation = body.rotation();
          object.position.set(translation.x, translation.y, translation.z);
          object.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
          object.updateMatrixWorld(true);
        });
        if (now % 80 < 17) refreshScene();
        physicsFrameRef.current = requestAnimationFrame(tick);
      };
      setPhysicsActive(true);
      setStatus('Rapier rigid-body simulation running · ' + bodies.size + ' bodies');
      physicsFrameRef.current = requestAnimationFrame(tick);
    } catch (cause) {
      stopPhysics();
      setError(cause instanceof Error ? 'Physics initialization failed: ' + cause.message : 'Physics engine could not start.');
    }
  }, [refreshScene, stopPhysics]);

  useEffect(() => () => {
    if (physicsFrameRef.current !== null) cancelAnimationFrame(physicsFrameRef.current);
    physicsFrameRef.current = null;
    physicsBodiesRef.current.clear();
    physicsWorldRef.current?.free();
    physicsWorldRef.current = null;
  }, []);

  const applyProceduralGeometry = useCallback((geometry: THREE.BufferGeometry, instances: THREE.Matrix4[]) => {
    const scene = sceneRef.current;
    if (!scene) { geometry.dispose(); return; }
    const selectedMaterial = selectedRef.current ? getEditableMaterial(selectedRef.current) : null;
    const sourceMaterial = selectedMaterial?.clone() ?? new THREE.MeshPhysicalMaterial({ color: '#8aa9d5', roughness: 0.38, metalness: 0.12 });
    if (geometry.getAttribute('color')) (sourceMaterial as THREE.Material & { vertexColors?: boolean }).vertexColors = true;
    const object = instances.length
      ? new THREE.InstancedMesh(geometry, sourceMaterial, instances.length)
      : new THREE.Mesh(geometry, sourceMaterial);
    if (object instanceof THREE.InstancedMesh) {
      instances.forEach((matrix, index) => object.setMatrixAt(index, matrix));
      object.instanceMatrix.needsUpdate = true;
      object.computeBoundingSphere();
    }
    markObject(object, 'mesh', instances.length ? 'Procedural Cloner' : 'Procedural Geometry');
    object.userData.proceduralGenerated = true;
    object.castShadow = true;
    object.receiveShadow = true;
    scene.add(object);
    selectObject(object);
    setShowProceduralGraph(false);
    setStatus('Procedural graph applied · ' + geometry.getAttribute('position').count.toLocaleString() + ' vertices');
  }, [markObject, selectObject]);

  const applyMaskBrushAtPointer = useCallback((clientX: number, clientY: number) => {
    const mount = mountRef.current;
    const camera = cameraRef.current;
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!mount || !camera || !selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) {
      setStatus('Select one mesh before painting a mask');
      return;
    }
    const rect = mount.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerRef.current.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    camera.updateMatrixWorld(true);
    selected.updateMatrixWorld(true);
    raycasterRef.current.setFromCamera(pointerRef.current, camera);
    const geometryWithBvh = selected.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
    const tree = geometryWithBvh.boundsTree ?? new MeshBVH(selected.geometry);
    geometryWithBvh.boundsTree = tree;
    const inverse = selected.matrixWorld.clone().invert();
    const localRay = raycasterRef.current.ray.clone().applyMatrix4(inverse);
    const hit = tree.raycastFirst(localRay, THREE.DoubleSide);
    if (!hit) return;
    const cameraLocal = camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse);
    const viewDirection = cameraLocal.sub(hit.point).normalize();
    const touched = paintSculptMaskBrush(selected.geometry, {
      center: hit.point,
      radius: maskRadius / Math.max(0.001, selected.getWorldScale(new THREE.Vector3()).length() / Math.sqrt(3)),
      strength: maskStrength,
      mode: maskTool === 'blur' ? 'blur' : maskTool === 'smudge' ? 'smudge' : maskPaintMode,
      backface: maskBackface,
      viewDirection,
    });
    if (touched > 0) {
      const count = updateSculptMaskPreview(selected);
      setMaskVertexCount(count);
      setStatus('Mask painted · ' + touched.toLocaleString() + ' vertices · ' + count.toLocaleString() + ' masked');
    }
  }, [maskBackface, maskPaintMode, maskRadius, maskStrength, maskTool]);

  const applyMaskShapeFromPointer = useCallback((start: { x: number; y: number }, end: { x: number; y: number }, path: Array<{ x: number; y: number }>) => {
    const mount = mountRef.current;
    const camera = cameraRef.current;
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!mount || !camera || !selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) {
      setStatus('Select one mesh before applying a shape mask');
      return;
    }
    const rect = mount.getBoundingClientRect();
    const left = Math.min(start.x, end.x), right = Math.max(start.x, end.x);
    const top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y);
    let points: Array<{ x: number; y: number }> = [];
    if (maskTool === 'rectangle') {
      points = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
    } else if (maskTool === 'ellipse') {
      const cx = (left + right) / 2, cy = (top + bottom) / 2;
      for (let index = 0; index < 48; index++) {
        const angle = (index / 48) * Math.PI * 2;
        points.push({ x: cx + Math.cos(angle) * (right - left) / 2, y: cy + Math.sin(angle) * (bottom - top) / 2 });
      }
    } else if (maskTool === 'line') {
      points = [start, end];
    } else {
      points = path.length >= 3 ? path : [start, end];
    }
    camera.updateMatrixWorld(true);
    selected.updateMatrixWorld(true);
    const touched = applyProjectedMaskShape(selected.geometry, selected.matrixWorld, camera, rect, points, {
      mode: maskPaintMode === 'remove' ? 'remove' : 'add',
      backface: maskBackface,
      lineHalfPlane: maskTool === 'line',
      curveHalfPlane: maskTool === 'curve',
    });
    const count = updateSculptMaskPreview(selected);
    setMaskVertexCount(count);
    setStatus(touched
      ? (maskTool + ' mask applied · ' + touched.toLocaleString() + ' vertices')
      : 'No mesh vertices inside the mask shape · increase mesh resolution');
  }, [maskBackface, maskPaintMode, maskTool]);

  const applyMaskFaceAtPointer = useCallback((clientX: number, clientY: number) => {
    const mount = mountRef.current;
    const camera = cameraRef.current;
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!mount || !camera || !selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) {
      setStatus('Select a mesh with polygon groups first');
      return;
    }
    const rect = mount.getBoundingClientRect();
    pointerRef.current.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    camera.updateMatrixWorld(true);
    selected.updateMatrixWorld(true);
    raycasterRef.current.setFromCamera(pointerRef.current, camera);
    const hit = raycasterRef.current.intersectObject(selected, false)[0];
    if (!hit || hit.faceIndex == null) return;
    const touched = applyFaceSetMask(selected.geometry, hit.faceIndex, true);
    const count = updateSculptMaskPreview(selected);
    setMaskVertexCount(count);
    setStatus('Polygon / face-set mask · ' + touched.toLocaleString() + ' vertices');
  }, []);

  const runMaskOperation = useCallback((operation: SculptMaskOperation) => {
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) {
      setStatus('Select one mesh to edit its mask');
      return;
    }
    const changed = processSculptMask(selected.geometry, operation, maskStrength);
    const count = updateSculptMaskPreview(selected);
    setMaskVertexCount(count);
    setStatus(operation.charAt(0).toUpperCase() + operation.slice(1) + ' mask · ' + changed.toLocaleString() + ' vertices changed');
  }, [maskStrength]);

  const runMaskGenerator = useCallback(() => {
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) {
      setStatus('Select one mesh to generate a procedural mask');
      return;
    }
    const changed = generateProceduralSculptMask(selected.geometry, maskGenerator, {
      threshold: maskThreshold,
      strength: maskStrength,
      axis: new THREE.Vector3(0, 1, 0),
    });
    const count = updateSculptMaskPreview(selected);
    setMaskVertexCount(count);
    setStatus(maskGenerator + ' mask generated · ' + changed.toLocaleString() + ' vertices');
  }, [maskGenerator, maskStrength, maskThreshold]);

  const importBitmapMask = useCallback(async (file: File) => {
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) {
      setStatus('Select a UV-mapped mesh before importing an image mask');
      return;
    }
    const uv = selected.geometry.getAttribute('uv');
    if (!uv) { setStatus('Image mask requires UV coordinates on the selected mesh'); return; }
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(4096, bitmap.width);
      canvas.height = Math.min(4096, bitmap.height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Canvas image reader is unavailable');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const touched = applyBitmapSculptMask(selected.geometry, canvas.width, canvas.height, image.data);
      bitmap.close();
      const count = updateSculptMaskPreview(selected);
      setMaskVertexCount(count);
      setStatus('Bitmap mask imported · ' + touched.toLocaleString() + ' UV vertices');
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : 'Could not import image mask');
    }
  }, []);

  const runColorIdMask = useCallback(() => {
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) return;
    const touched = applyColorIdSculptMask(selected.geometry, new THREE.Color(maskColorId));
    if (!touched && !selected.geometry.getAttribute('color')) {
      setStatus('Color ID mask requires imported vertex colors / a baked color-ID attribute');
      return;
    }
    const count = updateSculptMaskPreview(selected);
    setMaskVertexCount(count);
    setStatus('Color ID mask applied · ' + touched.toLocaleString() + ' vertices');
  }, [maskColorId]);

  const exportFieldStackPreset = () => {
    const content = JSON.stringify(fieldStackRef.current, null, 2);
    downloadBlob(new Blob([content], { type: 'application/json;charset=utf-8' }), 'Kinetix-Field-Stack.kfield.json');
    setStatus('Field Stack preset exported');
  };

  const importFieldStackPreset = async (file: File) => {
    try {
      const parsed = parseFieldStackPreset(JSON.parse(await file.text()));
      fieldStackRef.current = parsed;
      setFieldStack(parsed);
      setActiveFieldId(parsed.layers[0]?.id ?? '');
      setStatus('Field Stack preset imported · ' + parsed.layers.length + ' ordered layers');
      setError('');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not import the Field Stack preset.';
      setError(message);
      setStatus('Field Stack import failed');
    }
  };

  const getSelectedVolumeSystem = (): VolumeSystemVisual | null => {
    const selected = selectedRef.current;
    return volumeVisualsRef.current.find((system) => system.group === selected) ??
      volumeVisualsRef.current[volumeVisualsRef.current.length - 1] ?? null;
  };

  const savePyroVolumeCache = async () => {
    const system = getSelectedVolumeSystem();
    if (!system) {
      setStatus('Create or select a Pyro Volume before saving a cache');
      return;
    }
    if (system.gpu?.isBusy) {
      setStatus('Wait for the current WebGPU frame before saving the Pyro cache');
      return;
    }
    setVolumeCacheBusy(true);
    try {
      if (system.gpu) await system.gpu.syncToCpuGrid();
      const bytes = encodeSparsePyroCache(system.sparseGrid ? system.sparseGrid.toDense() : system.grid);
      const name = system.group.name.replace(/[^a-z0-9_-]+/gi, '-') || 'Pyro-Volume';
      const blobBuffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(blobBuffer).set(bytes);
      downloadBlob(new Blob([blobBuffer]), name + '.kpyro');
      setStatus('Saved sparse Pyro cache · ' + (bytes.byteLength / 1024).toFixed(1) + ' KB');
      setError('');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not save the Pyro volume cache.';
      setError(message);
      setStatus('Pyro cache export failed');
    } finally {
      setVolumeCacheBusy(false);
    }
  };

  const loadPyroVolumeCache = async (file: File) => {
    setVolumeCacheBusy(true);
    try {
      const restored = decodeSparsePyroCache(await file.arrayBuffer());
      let system = getSelectedVolumeSystem();
      if (!system) {
        setStatus('Add a Pyro Volume first, then load the cache into it');
        return;
      }
      if (system.gpu?.isBusy) throw new Error('Wait for the current WebGPU frame before loading a Pyro cache.');
      system.gpu?.dispose();
      system.gpu = null;
      system.gpuFailed = false;
      system.gpuBusy = false;
      const oldRaymarch = system.raymarch;
      system.group.remove(oldRaymarch.mesh);
      disposeVolumeRaymarchVisual(oldRaymarch);
      system.grid = restored;
      system.sparseGrid = system.solver === 'eulerian' && !isVolumeGpuComputeAvailable()
        ? SparsePyroVolumeGrid.fromDense(restored, { brickSize: 8, activationThreshold: 1e-5 })
        : null;
      if (system.sparseGrid) system.grid = createSparsePyroProxy(system.sparseGrid);
      if (system.solver === 'flip') {
        system.flip = createFlipParticleState(restored, flipParticleCapacityRef.current, flipRatioRef.current);
      }
      const extent = Math.max(
        (restored.dimensions[0] - 1) * restored.voxelSize[0],
        (restored.dimensions[1] - 1) * restored.voxelSize[1],
        (restored.dimensions[2] - 1) * restored.voxelSize[2],
        0.1
      );
      system.raymarch = system.sparseGrid
        ? createSparseVolumeRaymarchVisual(system.sparseGrid, extent)
        : createVolumeRaymarchVisual(restored, extent);
      setVolumeRaymarchShading(system.raymarch, pyroShadingRef.current);
      system.group.add(system.raymarch.mesh);
      updateVolumeSystemVisual(system);
      if (isVolumeGpuComputeAvailable()) {
        const group = system.group;
        setStatus('Pyro cache loaded · preparing WebGPU compute from cached state');
        void VolumeGpuCompute.create(restored).then((gpu) => {
          if (!group.parent) {
            gpu.dispose();
            return;
          }
          system.gpu = gpu;
          system.gpuFailed = false;
          setStatus('Loaded Pyro cache · WebGPU compute solver active');
        }).catch((cause) => {
          const message = cause instanceof Error ? cause.message : String(cause);
          activateSparseCpuVolume(system, pyroShadingRef.current);
          setStatus('Pyro cache loaded · sparse-brick CPU solver active. ' + message);
        });
      } else {
        if (system.solver === 'eulerian' && !system.sparseGrid) activateSparseCpuVolume(system, pyroShadingRef.current);
        setStatus('Loaded Pyro cache · sparse-brick CPU solver active');
      }
      setError('');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not load the Pyro volume cache.';
      setError(message);
      setStatus('Pyro cache import failed');
    } finally {
      setVolumeCacheBusy(false);
    }
  };

  const exportOpenVdbCache = async () => {
    const exporter = window.kinetixDesktop?.exportOpenVdbCache;
    if (!exporter) {
      setError('OpenVDB cache export is available in the Kinetix desktop build.');
      return;
    }
    const system = getSelectedVolumeSystem();
    if (!system) {
      setStatus('Create or select a Pyro Volume before exporting OpenVDB');
      return;
    }
    if (system.gpu?.isBusy) {
      setStatus('Wait for the current WebGPU frame before exporting the volume');
      return;
    }
    setVolumeCacheBusy(true);
    setError('');
    try {
      if (system.gpu) await system.gpu.syncToCpuGrid();
      const bytes = encodeSparsePyroCache(system.sparseGrid ? system.sparseGrid.toDense() : system.grid);
      const result = await exporter(bytes);
      if (!result) {
        setStatus('OpenVDB export cancelled');
        return;
      }
      setStatus('Exported ' + result.fileName + ' · ' + (result.size / 1024).toFixed(1) + ' KB');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not export the OpenVDB volume.';
      setError(message);
      setStatus('OpenVDB export failed');
    } finally {
      setVolumeCacheBusy(false);
    }
  };

  const importOpenVdbCache = async () => {
    const importer = window.kinetixDesktop?.importOpenVdbCache;
    if (!importer) {
      setError('OpenVDB cache import is available in the Kinetix desktop build.');
      return;
    }
    setVolumeCacheBusy(true);
    setError('');
    try {
      const result = await importer();
      if (!result) {
        setStatus('OpenVDB import cancelled');
        return;
      }
      const bytes = new Uint8Array(result.cache);
      const restored = decodeSparsePyroCache(bytes);
      const target = getSelectedVolumeSystem();
      if (!target) {
        setStatus('Add a Pyro Volume first, then import the OpenVDB cache');
        return;
      }
      const copy = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(copy).set(bytes);
      const cacheFile = new File([copy], result.fileName.replace(/\.vdb$/i, '') + '.kpyro', {
        type: 'application/octet-stream',
      });
      await loadPyroVolumeCache(cacheFile);
      setStatus('Imported ' + result.fileName + ' · resampled to ' + restored.dimensions.join('×') + ' Kinetix voxels');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not import the OpenVDB cache.';
      setError(message);
      setStatus('OpenVDB import failed');
    } finally {
      setVolumeCacheBusy(false);
    }
  };

  const importCinema4DScene = async () => {
    const importer = window.kinetixDesktop?.importCinema4DScene;
    if (!importer) {
      setError('Cinema 4D scene import is available in the Kinetix desktop build, not in the browser preview.');
      return;
    }
    const scene = sceneRef.current;
    if (!scene) {
      setError('Open the 3D Studio viewport before importing a Cinema 4D project.');
      return;
    }
    setCinema4DImportBusy(true);
    setError('');
    setStatus('Starting the installed Cinema 4D host to evaluate the .c4d project…');
    try {
      const imported = await importer();
      if (!imported) {
        setStatus('Cinema 4D import cancelled');
        return;
      }
      const root = new THREE.Group();
      markObject(root, 'group', 'Cinema 4D · ' + imported.documentName);
      root.userData.kinetixCinema4D = {
        sourceFile: imported.sourceFile,
        host: imported.host,
        hostVersion: imported.hostVersion,
        fps: imported.fps,
        startFrame: imported.startFrame,
        endFrame: imported.endFrame,
        pluginRuntime: imported.pluginRuntime,
        loadedPlugins: imported.loadedPlugins,
        renderSettings: imported.renderSettings,
        animationTracks: imported.animationTracks,
        fieldBakes: imported.fieldBakes,
        materialBakes: (imported.materialBakes ?? []).map(({ id, width, height, source }) => ({ id, width, height, source })),
        warnings: imported.warnings ?? [],
        fidelity: 'Evaluated geometry, sampled transform animation, common scene metadata, node graph inventory and baked material appearance. Baked textures are not editable source graphs; XPresso, simulation caches, plugin execution and renderer-specific node graphs are not reconstructed losslessly.',
      };
      root.userData.kinetixFieldBakes = imported.fieldBakes;
      root.userData.kinetixMaterialBakeCount = imported.materialBakes?.length ?? 0;
      const firstBake = imported.fieldBakes[0]
        ? parseCinema4DFieldBake(imported.fieldBakes[0])
        : null;
      const materialBakeTextures = new Map<string, THREE.Texture>();
      for (const bakedAsset of imported.materialBakes ?? []) {
        if (!bakedAsset?.id || !bakedAsset.dataUrl) continue;
        const texture = new THREE.TextureLoader().load(bakedAsset.dataUrl);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.name = 'Cinema 4D baked material · ' + bakedAsset.id;
        materialBakeTextures.set(bakedAsset.id, texture);
      }
      const sourceNodes = new Map<string, THREE.Object3D>();
      for (const sourceObject of imported.sceneObjects) {
        let object: THREE.Object3D;
        if (sourceObject.kind === 'light') {
          const color = sourceObject.color
            ? new THREE.Color().setRGB(sourceObject.color[0], sourceObject.color[1], sourceObject.color[2])
            : new THREE.Color('#FFFFFF');
          if (sourceObject.lightType === 'directional') {
            const light = new THREE.DirectionalLight(color, sourceObject.intensity ?? 1);
            const target = new THREE.Object3D();
            target.position.set(0, 0, -1);
            light.add(target);
            light.target = target;
            object = light;
          } else if (sourceObject.lightType === 'spot') {
            const angle = THREE.MathUtils.degToRad(sourceObject.coneAngle ?? 45) * 0.5;
            const light = new THREE.SpotLight(color, sourceObject.intensity ?? 1, 0, angle, 0.25, 2);
            const target = new THREE.Object3D();
            target.position.set(0, 0, -1);
            light.add(target);
            light.target = target;
            object = light;
          } else {
            object = new THREE.PointLight(color, sourceObject.intensity ?? 1, 0);
          }
        } else if (sourceObject.kind === 'camera') {
          const camera = new THREE.PerspectiveCamera(
            sourceObject.fov ?? 50, 16 / 9,
            sourceObject.nearClip ?? 0.1, sourceObject.farClip ?? 10000
          );
          camera.userData.cinema4DSensorWidth = sourceObject.sensorWidth ?? 36;
          camera.userData.cinema4DFocalLength = sourceObject.focalLength ?? 36;
          object = camera;
        } else {
          object = new THREE.Group();
        }
        markObject(object, sourceObject.kind, sourceObject.name);
        object.userData.kinetixCinema4DSourceType = sourceObject.sourceType ?? 'Cinema 4D object';
        object.userData.kinetixCinema4DSourceId = sourceObject.sourceId;
        object.userData.kinetixCinema4DParentId = sourceObject.parentId;
        object.matrixAutoUpdate = false;
        object.matrix.fromArray(sourceObject.matrix);
        object.matrix.decompose(object.position, object.quaternion, object.scale);
        object.matrixAutoUpdate = true;
        sourceNodes.set(sourceObject.sourceId, object);
      }
      for (const sourceObject of imported.sceneObjects) {
        const object = sourceNodes.get(sourceObject.sourceId);
        if (!object) continue;
        const parent = sourceObject.parentId ? sourceNodes.get(sourceObject.parentId) : null;
        (parent && parent !== object ? parent : root).add(object);
      }

      let created = imported.sceneObjects.length;
      let maskedVertices = 0;
      for (const sourceMesh of imported.meshes) {
        if (!sourceMesh.positions || sourceMesh.positions.length < 9 || !sourceMesh.indices?.length) continue;
        const geometry = new THREE.BufferGeometry();
        const localPositions = new Float32Array(sourceMesh.positions);
        geometry.setAttribute('position', new THREE.BufferAttribute(localPositions, 3));
        geometry.setIndex(sourceMesh.indices);
        if (sourceMesh.uvs?.length === localPositions.length / 3 * 2) {
          geometry.setAttribute('uv', new THREE.Float32BufferAttribute(sourceMesh.uvs, 2));
        }
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        const sourceMaterial = sourceMesh.material;
        const emissive = sourceMaterial?.emissive;
        const material = new THREE.MeshStandardMaterial({
          color: sourceMaterial?.bakedColorMapId
            ? new THREE.Color('#FFFFFF')
            : sourceMaterial?.color
              ? new THREE.Color().setRGB(sourceMaterial.color[0], sourceMaterial.color[1], sourceMaterial.color[2])
              : new THREE.Color('#B8C5D8'),
          roughness: sourceMaterial?.roughness ?? 0.72,
          metalness: Math.max(sourceMaterial?.metalness ?? 0, Math.min(1, (sourceMaterial?.reflectanceIntensity ?? 0) * 0.35)),
          emissive: emissive
            ? new THREE.Color().setRGB(emissive[0], emissive[1], emissive[2])
            : new THREE.Color('#000000'),
          emissiveIntensity: sourceMaterial?.emissiveIntensity ?? 0,
          opacity: sourceMaterial?.opacity ?? 1,
          transparent: sourceMaterial?.transparent ?? false,
          map: sourceMaterial?.bakedColorMapId
            ? materialBakeTextures.get(sourceMaterial.bakedColorMapId) ?? null
            : null,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geometry, material);
        markObject(mesh, 'mesh', sourceMesh.name);
        mesh.userData.kinetixCinema4DSource = {
          file: imported.sourceFile,
          sourceId: sourceMesh.sourceId,
          hostType: sourceMesh.sourceType ?? 'Cinema 4D evaluated geometry',
          materialName: sourceMaterial?.name ?? 'Imported Material',
          materialChannels: sourceMaterial?.channelStates ?? {},
          nodeBasedMaterial: sourceMaterial?.nodeBased ?? false,
          shaderInventory: sourceMaterial?.shaderInventory ?? [],
          nodeGraphInventory: sourceMaterial?.nodeGraphInventory ?? [],
          bakedColorMapId: sourceMaterial?.bakedColorMapId ?? null,
          bakeSource: sourceMaterial?.bakeSource ?? null,
          sourceReflectance: sourceMaterial?.reflectanceIntensity ?? 0,
        };
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const parentNode = sourceMesh.sourceId ? sourceNodes.get(sourceMesh.sourceId) : null;
        (parentNode ?? root).add(mesh);
        root.updateMatrixWorld(true);
        if (firstBake) {
          const worldPositions = new Float32Array(localPositions.length);
          const point = new THREE.Vector3();
          for (let index = 0; index < localPositions.length; index += 3) {
            point.fromArray(localPositions, index).applyMatrix4(mesh.matrixWorld);
            point.toArray(worldPositions, index);
          }
          const result = applyCinema4DBakeToVertices(firstBake, worldPositions);
          const vertexMask = ensureSculptMask(geometry);
          for (let index = 0; index < result.mask.length; index++) vertexMask.setX(index, result.mask[index]);
          vertexMask.needsUpdate = true;
          maskedVertices += result.changed;
          updateSculptMaskPreview(mesh);
        }
        created++;
      }
      if (!created) throw new Error('The Cinema 4D host loaded the file but returned no supported scene objects.');
      root.updateMatrixWorld(true);

      const animationTracks: THREE.KeyframeTrack[] = [];
      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      for (const sourceTrack of imported.animationTracks) {
        const target = sourceNodes.get(sourceTrack.sourceId);
        if (!target || sourceTrack.samples.length < 2) continue;
        const times: number[] = [];
        const positions: number[] = [];
        const rotations: number[] = [];
        const scales: number[] = [];
        for (const sample of sourceTrack.samples) {
          matrix.fromArray(sample.matrix).decompose(position, quaternion, scale);
          times.push(sample.time);
          positions.push(position.x, position.y, position.z);
          rotations.push(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
          scales.push(scale.x, scale.y, scale.z);
        }
        const trackName = target.uuid;
        animationTracks.push(
          new THREE.VectorKeyframeTrack(trackName + '.position', times, positions),
          new THREE.QuaternionKeyframeTrack(trackName + '.quaternion', times, rotations),
          new THREE.VectorKeyframeTrack(trackName + '.scale', times, scales),
        );
      }
      if (animationTracks.length) {
        const duration = Math.max(0, (imported.endFrame - imported.startFrame) / Math.max(1, imported.fps));
        const clip = new THREE.AnimationClip('Cinema 4D · ' + imported.documentName, duration, animationTracks);
        root.animations.push(clip);
        const mixer = new THREE.AnimationMixer(root);
        mixer.clipAction(clip).play();
        cinema4DAnimationsRef.current.push({ root, mixer });
      }

      scene.add(root);
      root.updateMatrixWorld(true);
      const bakedMaterialAssignments = imported.meshes.filter((mesh) => Boolean(mesh.material?.bakedColorMapId)).length;
      const nodeBasedMaterialCount = imported.meshes.filter((mesh) => mesh.material?.nodeBased).length;
      const nodeGraphNodeCount = imported.meshes.reduce((sum, mesh) =>
        sum + (mesh.material?.nodeGraphInventory ?? []).reduce((graphSum, graph) => graphSum + graph.nodeCount, 0), 0);
      runtimeQaReportRef.current = {
        ...runtimeQaReportRef.current,
        generatedAt: new Date().toISOString(),
        cinema4dProjectImport: {
          status: 'passed',
          sourceFile: imported.sourceFile,
          documentName: imported.documentName,
          hostVersion: imported.hostVersion,
          meshCount: imported.meshes.length,
          hierarchyNodeCount: imported.sceneObjects.length,
          vertexCount: imported.vertexCount,
          animatedObjectCount: imported.animationTracks.length,
          loadedPluginCount: imported.loadedPlugins.length,
          materialBakeAssets: imported.materialBakes?.length ?? 0,
          bakedMaterialAssignments,
          nodeBasedMaterialCount,
          nodeGraphNodeCount,
          fieldBakeCount: imported.fieldBakes.length,
          warnings: imported.warnings.slice(0, 80),
          renderSettings: imported.renderSettings,
        },
      };
      selectObject(root);
      setFieldTarget('mesh');
      setShowFieldStack(true);
      const render = imported.renderSettings;
      const renderNote = render.width && render.height
        ? ' · source render ' + render.width + '×' + render.height + (render.fps ? ' @ ' + render.fps + ' fps' : '')
        : '';
      setError(imported.warnings.length ? imported.warnings.slice(0, 4).join(' · ') : '');
      setStatus(
        'Imported ' + imported.meshes.length.toLocaleString() + ' meshes · ' +
        imported.sceneObjects.length.toLocaleString() + ' hierarchy nodes · ' +
        imported.animationTracks.length.toLocaleString() + ' animated objects · ' +
        imported.loadedPlugins.length.toLocaleString() + ' host plug-ins · ' +
        imported.fieldBakes.length.toLocaleString() + ' FieldLists · ' +
        (imported.materialBakes?.length ?? 0).toLocaleString() + ' baked material assets · ' +
        bakedMaterialAssignments.toLocaleString() + ' mesh bake assignments' + renderNote +
        ' · ' + maskedVertices.toLocaleString() + ' masked vertices'
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Cinema 4D scene import failed.';
      setError(message);
      setStatus('Cinema 4D import failed');
    } finally {
      setCinema4DImportBusy(false);
    }
  };

  const importCinema4DFieldBake = async (file: File) => {
    try {
      const bake = parseCinema4DFieldBake(JSON.parse(await file.text()));
      if (fieldTarget === 'volume') {
        if (!volumeVisualsRef.current.length) {
          setStatus('Add a Pyro Volume before importing a Cinema 4D Field Bake');
          return;
        }
        let changed = 0;
        volumeVisualsRef.current.forEach((system) => {
          changed += applyCinema4DBakeToVolume(bake, system.grid, 'replace');
          updateVolumeSystemVisual(system);
        });
        setStatus('Cinema 4D Field Bake imported · ' + changed.toLocaleString() + ' volume voxels updated');
        setError('');
        return;
      }
      if (fieldTarget !== 'mesh') {
        setStatus('Choose Mesh or Volume as the Field target before importing a Cinema 4D bake');
        return;
      }
      const mesh = selectedRef.current as THREE.Mesh | null;
      if (!mesh?.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) {
        setStatus('Select one polygon mesh or choose Volume as the Field target');
        return;
      }
      const position = mesh.geometry.getAttribute('position');
      if (!position || position.count === 0) {
        setStatus('The selected mesh has no editable vertices');
        return;
      }
      mesh.updateMatrixWorld(true);
      const worldPositions = new Float32Array(position.count * 3);
      const worldPoint = new THREE.Vector3();
      for (let index = 0; index < position.count; index++) {
        worldPoint.set(position.getX(index), position.getY(index), position.getZ(index));
        mesh.localToWorld(worldPoint);
        worldPositions[index * 3] = worldPoint.x;
        worldPositions[index * 3 + 1] = worldPoint.y;
        worldPositions[index * 3 + 2] = worldPoint.z;
      }
      const existing = getSculptMaskValues(mesh.geometry);
      const result = applyCinema4DBakeToVertices(bake, worldPositions, existing, 'replace');
      const mask = ensureSculptMask(mesh.geometry);
      for (let index = 0; index < result.mask.length; index++) mask.setX(index, result.mask[index]);
      mask.needsUpdate = true;
      const masked = updateSculptMaskPreview(mesh);
      setMaskVertexCount(masked);
      setStatus('Cinema 4D Field Bake imported · ' + result.changed.toLocaleString() + ' mesh vertices updated');
      setError('');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not import the Cinema 4D Field Bake.';
      setError(message);
      setStatus('Cinema 4D Field Bake import failed');
    }
  };

  const updateFieldLayer = (id: string, patch: Partial<FieldLayer>) => {
    setFieldStack((current) => {
      const updated = { ...current, layers: current.layers.map((layer) => layer.id === id ? { ...layer, ...patch } : layer) };
      fieldStackRef.current = updated;
      return updated;
    });
  };

  const addFieldLayer = (shape: FieldShape) => {
    const layer = createFieldLayer(shape, fieldStackRef.current.layers.length + 1);
    setFieldStack((current) => {
      const updated = { ...current, layers: [...current.layers, layer] };
      fieldStackRef.current = updated;
      return updated;
    });
    setActiveFieldId(layer.id);
    setStatus('Added ' + layer.name + ' to Field Stack');
  };

  const removeFieldLayer = (id: string) => {
    const layers = fieldStackRef.current.layers.filter((layer) => layer.id !== id);
    const updated = { ...fieldStackRef.current, layers };
    fieldStackRef.current = updated;
    setFieldStack(updated);
    setActiveFieldId(layers[0]?.id ?? '');
  };

  const moveFieldLayer = (id: string, direction: -1 | 1) => {
    setFieldStack((current) => {
      const index = current.layers.findIndex((layer) => layer.id === id);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= current.layers.length) return current;
      const layers = [...current.layers];
      [layers[index], layers[nextIndex]] = [layers[nextIndex], layers[index]];
      const updated = { ...current, layers };
      fieldStackRef.current = updated;
      return updated;
    });
  };

  const duplicateFieldLayer = (id: string) => {
    const source = fieldStackRef.current.layers.find((layer) => layer.id === id);
    if (!source) return;
    const identity = createFieldLayer(source.shape, fieldStackRef.current.layers.length + 1);
    const duplicate: FieldLayer = { ...source, id: identity.id, name: source.name + ' Copy' };
    const updated = { ...fieldStackRef.current, layers: [...fieldStackRef.current.layers, duplicate] };
    fieldStackRef.current = updated;
    setFieldStack(updated);
    setActiveFieldId(duplicate.id);
  };

  const createParticleSystem = () => {
    const scene = sceneRef.current;
    if (!scene) return;
    const state = createParticleSimulation(560, Date.now() >>> 0);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(state.positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(state.mask.length * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
      size: 0.052,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    }));
    points.name = 'Particle Attributes';
    points.frustumCulled = false;
    const group = new THREE.Group();
    markObject(group, 'group', 'Particle System · ' + state.mask.length + ' particles');
    group.userData.kinetixSimulationType = 'particles';
    group.add(points);
    scene.add(group);
    const visual: ParticleSystemVisual = { group, points, state };
    particleVisualsRef.current.push(visual);
    updateParticleSystemVisual(visual);
    selectObject(group);
    setFieldTarget('particles');
    setShowFieldStack(true);
    setStatus('Created live particle emitter · field masks can drive particle motion');
  };

  const createVolumeSystem = () => {
    const scene = sceneRef.current;
    if (!scene) return;
    let grid = createPyroVolumeGrid([24, 32, 24], 1.8);
    const solver = pyroSolverRef.current;
    const sparseGrid = solver === 'eulerian' && !isVolumeGpuComputeAvailable()
      ? SparsePyroVolumeGrid.fromDense(grid, { brickSize: 8, activationThreshold: 1e-5 })
      : null;
    if (sparseGrid) grid = createSparsePyroProxy(sparseGrid);
    const raymarch = sparseGrid
      ? createSparseVolumeRaymarchVisual(sparseGrid, 1.8)
      : createVolumeRaymarchVisual(grid, 1.8);
    setVolumeRaymarchShading(raymarch, pyroShadingRef.current);
    const group = new THREE.Group();
    markObject(group, 'group', 'Pyro Volume · ' + grid.dimensions.join('×'));
    group.userData.kinetixSimulationType = 'volume';
    group.add(raymarch.mesh);
    scene.add(group);
    const flip = solver === 'flip' ? createFlipParticleState(grid, flipParticleCapacityRef.current, flipRatioRef.current) : null;
    const visual: VolumeSystemVisual = {
      group, raymarch, grid, sparseGrid, gpu: null, gpuBusy: false, gpuFailed: false, solver, flip,
    };
    volumeVisualsRef.current.push(visual);
    updateVolumeSystemVisual(visual);
    selectObject(group);
    setFieldTarget('volume');
    setShowFieldStack(true);
    if (solver === 'eulerian' && isVolumeGpuComputeAvailable()) {
      setStatus('Created Pyro volume · preparing WebGPU compute solver');
      void VolumeGpuCompute.create(grid).then((gpu) => {
        if (!group.parent) {
          gpu.dispose();
          return;
        }
        visual.gpu = gpu;
        setStatus('WebGPU compute solver active · CPU fallback remains available for unsupported devices');
      }).catch((cause) => {
        const message = cause instanceof Error ? cause.message : String(cause);
        activateSparseCpuVolume(visual, pyroShadingRef.current);
        setStatus('WebGPU unavailable · switched to sparse-brick CPU Pyro and sparse-atlas raymarch. ' + message);
      });
    } else {
      setStatus(solver === 'flip'
        ? 'Created Pyro volume · CPU staggered MAC/APIC FLIP with particle affine transfer and pressure projection'
        : 'Created Pyro volume · sparse-brick CPU Eulerian solver with sparse-atlas raymarch');
    }
  };

  const applyVolumeSolverToSelected = async () => {
    const system = getSelectedVolumeSystem();
    if (!system) {
      setStatus('Create or select a Pyro Volume before changing its solver');
      return;
    }
    if (system.gpu?.isBusy || system.gpuBusy) {
      setStatus('Wait for the current WebGPU frame before changing solvers');
      return;
    }
    const solver = pyroSolverRef.current;
    if (system.sparseGrid && (solver === 'flip' || isVolumeGpuComputeAvailable())) {
      system.grid = system.sparseGrid.toDense();
      system.sparseGrid = null;
      const extent = Math.max((system.grid.dimensions[0] - 1) * system.grid.voxelSize[0], (system.grid.dimensions[1] - 1) * system.grid.voxelSize[1], (system.grid.dimensions[2] - 1) * system.grid.voxelSize[2], 0.1);
      const denseRaymarch = createVolumeRaymarchVisual(system.grid, extent);
      setVolumeRaymarchShading(denseRaymarch, pyroShadingRef.current);
      system.group.remove(system.raymarch.mesh);
      disposeVolumeRaymarchVisual(system.raymarch);
      system.raymarch = denseRaymarch;
      system.group.add(denseRaymarch.mesh);
    }
    system.gpu?.dispose();
    system.gpu = null;
    system.gpuFailed = false;
    system.solver = solver;
    system.flip = solver === 'flip' ? createFlipParticleState(system.grid, flipParticleCapacityRef.current, flipRatioRef.current) : null;
    if (solver === 'eulerian' && !isVolumeGpuComputeAvailable()) {
      activateSparseCpuVolume(system, pyroShadingRef.current);
      setStatus('Eulerian sparse-brick CPU solver and sparse-atlas raymarch active');
    } else if (solver === 'eulerian' && isVolumeGpuComputeAvailable()) {
      setStatus('Switching to Eulerian solver · preparing WebGPU compute…');
      try {
        const gpu = await VolumeGpuCompute.create(system.grid);
        if (system.group.parent) system.gpu = gpu;
        else gpu.dispose();
        setStatus('Eulerian WebGPU solver active');
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        activateSparseCpuVolume(system, pyroShadingRef.current);
        setStatus('WebGPU compute unavailable · Eulerian sparse-brick CPU fallback active. ' + message);
      }
    } else if (solver === 'eulerian') {
      activateSparseCpuVolume(system, pyroShadingRef.current);
      setStatus('Eulerian sparse-brick CPU solver and sparse-atlas raymarch active');
    } else {
      setStatus('Staggered MAC/APIC FLIP solver active · ' + system.flip?.count.toLocaleString() + ' CPU particles');
    }
  };

  const applyFieldStackNow = () => {
    const stack = fieldStackRef.current;
    if (fieldTarget === 'mesh') {
      const mesh = selectedRef.current as THREE.Mesh | null;
      if (!mesh?.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) {
        setStatus('Select one polygon mesh before applying the Field Stack');
        return;
      }
      const position = mesh.geometry.getAttribute('position');
      if (!position || position.count === 0) {
        setStatus('The selected mesh has no editable vertices');
        return;
      }
      const copyAttribute = (name: string) => {
        const attribute = mesh.geometry.getAttribute(name);
        if (!attribute) return undefined;
        const values = new Float32Array(attribute.count * attribute.itemSize);
        for (let index = 0; index < attribute.count; index++) {
          for (let component = 0; component < attribute.itemSize; component++) {
            values[index * attribute.itemSize + component] = attribute.getComponent(index, component);
          }
        }
        return values;
      };
      const positions = copyAttribute('position')!;
      const current = getSculptMaskValues(mesh.geometry);
      const result = applyFieldStackToVertexBuffer(positions, stack, current, {
        normals: copyAttribute('normal'),
        colors: copyAttribute('color'),
        uvs: copyAttribute('uv'),
      }, 'replace');
      const mask = ensureSculptMask(mesh.geometry);
      for (let index = 0; index < result.mask.length; index++) mask.setX(index, result.mask[index]);
      mask.needsUpdate = true;
      const masked = updateSculptMaskPreview(mesh);
      setMaskVertexCount(masked);
      setStatus('Field Stack applied to mesh · ' + result.changed.toLocaleString() + ' vertex weights updated');
      return;
    }
    if (fieldTarget === 'particles') {
      if (!particleVisualsRef.current.length) {
        setStatus('Add a Particle System before applying particle attribute masks');
        return;
      }
      let changed = 0;
      particleVisualsRef.current.forEach((system) => {
        changed += applyFieldStackToParticles(system.state, stack, 'replace');
        updateParticleSystemVisual(system);
      });
      setStatus('Particle attribute mask applied · ' + changed.toLocaleString() + ' particle weights updated');
      return;
    }
    if (!volumeVisualsRef.current.length) {
      setStatus('Add a Volume Grid before applying volume attribute masks');
      return;
    }
    let changed = 0;
    volumeVisualsRef.current.forEach((system) => {
      changed += applyFieldStackToVolume(system.grid, stack, 'replace');
      updateVolumeSystemVisual(system);
    });
    setStatus('Volume field mask applied · ' + changed.toLocaleString() + ' voxels updated');
  };

  const toggleSimulation = () => {
    const next = !simulationRunningRef.current;
    simulationRunningRef.current = next;
    setSimulationRunning(next);
    setStatus(next ? 'Particle and voxel simulations running' : 'Particle and voxel simulations paused');
  };

  const clearSelectedMaskPreview = useCallback(() => {
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!selected?.isMesh) return;
    runMaskOperation('clear');
  }, [runMaskOperation]);

  const applySculptAtPointer = useCallback((clientX: number, clientY: number) => {
    const mount = mountRef.current;
    const camera = cameraRef.current;
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!mount || !camera || !selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) {
      setStatus('Select a single mesh object before sculpting');
      return;
    }
    const rect = mount.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerRef.current.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycasterRef.current.setFromCamera(pointerRef.current, camera);
    selected.updateMatrixWorld(true);
    const geometryWithBvh = selected.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
    const boundsTree = geometryWithBvh.boundsTree ?? new MeshBVH(selected.geometry);
    geometryWithBvh.boundsTree = boundsTree;
    const inverse = selected.matrixWorld.clone().invert();
    const localRay = raycasterRef.current.ray.clone().applyMatrix4(inverse);
    const hit = boundsTree.raycastFirst(localRay, THREE.DoubleSide);
    if (!hit) return;
    const localCenter = hit.point.clone();
    const previous = previousSculptPointRef.current;
    const direction = previous ? localCenter.clone().sub(previous).multiplyScalar(2.5) : new THREE.Vector3();
    const worldScale = selected.getWorldScale(new THREE.Vector3());
    const averageScale = Math.max(0.001, (Math.abs(worldScale.x) + Math.abs(worldScale.y) + Math.abs(worldScale.z)) / 3);
    const flattenNormal = hit.face?.normal?.clone() ?? localCenter.clone().normalize();
    const result = applySculptBrush(selected.geometry, {
      center: localCenter,
      radius: sculptRadius / averageScale,
      strength: sculptStrength,
      mode: sculptBrushMode,
      direction,
      flattenNormal,
    });
    previousSculptPointRef.current = localCenter;
    if (result.touchedVertices > 0) {
      if (selectionHelperRef.current) selectionHelperRef.current.update();
      setStatus('Sculpted ' + result.touchedVertices.toLocaleString() + ' vertices · BVH refit');
    }
  }, [sculptBrushMode, sculptRadius, sculptStrength]);

  const subdivideSelectedMesh = useCallback(() => {
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) return;
    const knownLevels = sculptLevelsRef.current.get(selected) ?? [selected.geometry];
    const currentIndex = Math.max(0, knownLevels.indexOf(selected.geometry));
    if (knownLevels.length >= 5) { setStatus('Multi-resolution limit reached · 5 levels'); return; }
    const retained = knownLevels.slice(0, currentIndex + 1);
    knownLevels.slice(currentIndex + 1).forEach((geometry) => geometry.dispose());
    // Restore the source vertex colours before copying attributes to the new resolution level.
    restoreSculptMaskPreview(selected);
    const next = subdivideBufferGeometry(selected.geometry, 1);
    (next as THREE.BufferGeometry & { boundsTree?: MeshBVH }).boundsTree = new MeshBVH(next);
    retained.push(next);
    sculptLevelsRef.current.set(selected, retained);
    selected.geometry = next;
    setSculptLevelInfo({ current: retained.length - 1, count: retained.length });
    setMaskVertexCount(updateSculptMaskPreview(selected));
    if (selectionHelperRef.current) selectionHelperRef.current.update();
    refreshScene();
    const faces = next.index ? next.index.count / 3 : next.getAttribute('position').count / 3;
    setStatus('Sculpt level ' + (retained.length - 1) + ' created · ' + Math.round(faces).toLocaleString() + ' triangles');
  }, [refreshScene]);

  const changeSculptLevel = useCallback((direction: -1 | 1) => {
    const selected = selectedRef.current as THREE.Mesh | null;
    if (!selected?.isMesh || (selected as THREE.InstancedMesh).isInstancedMesh) return;
    const levels = sculptLevelsRef.current.get(selected);
    if (!levels?.length) return;
    const currentIndex = Math.max(0, levels.indexOf(selected.geometry));
    const nextIndex = THREE.MathUtils.clamp(currentIndex + direction, 0, levels.length - 1);
    if (nextIndex === currentIndex) return;
    restoreSculptMaskPreview(selected);
    selected.geometry = levels[nextIndex];
    setSculptLevelInfo({ current: nextIndex, count: levels.length });
    setMaskVertexCount(updateSculptMaskPreview(selected));
    if (selectionHelperRef.current) selectionHelperRef.current.update();
    refreshScene();
    setStatus('Switched to sculpt resolution level ' + nextIndex);
  }, [refreshScene]);

  const exportSceneObj = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    try {
      const exporter = new OBJExporter();
      const objText = exporter.parse(scene);
      downloadBlob(new Blob([objText], { type: 'text/plain;charset=utf-8' }), 'Kinetix-3D-Scene.obj');
      setStatus('OBJ export complete');
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'OBJ export failed.');
    }
  }, []);

  const selectedMesh = inspector?.kind === 'mesh' || inspector?.kind === 'model';
  const selectedPrimitive = inspector?.geometryKind !== null && inspector?.geometryKind !== undefined;
  const isLight = inspector?.kind === 'light';
  const activeField = fieldStack.layers.find((layer) => layer.id === activeFieldId) ?? fieldStack.layers[0] ?? null;

  if (!isOpen) return null;

  const numberField = (label: string, value: number, onChange: (next: number) => void, step = 0.1) => (
    <label className="block min-w-0">
      <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-[#7F8DA2]">{label}</span>
      <input type="number" step={step} value={Number.isFinite(value) ? Number(value.toFixed(3)) : 0}
        onChange={(event) => onChange(Number(event.target.value) || 0)}
        className="w-full rounded border border-[#303B4B] bg-[#111821] px-2 py-1.5 text-xs text-[#EAF1FC] outline-none focus:border-[#65A5FF]" />
    </label>
  );

  const axisFields = (field: 'position' | 'rotation' | 'scale', values: [number, number, number]) => (
    <div className="grid grid-cols-3 gap-2">
      {(['X', 'Y', 'Z'] as const).map((axis, index) => (
        <div key={axis}>{numberField(axis, values[index], (next) => setSelectedTransform(index as 0 | 1 | 2, field, next), field === 'rotation' ? 1 : 0.1)}</div>
      ))}
    </div>
  );

  const addButton = (label: string, icon: React.ReactNode, action: () => void) => (
    <button type="button" onClick={action} className="flex items-center gap-2 rounded border border-[#303B4B] bg-[#151D28] px-2.5 py-2 text-left text-[11px] text-[#D8E4F4] hover:border-[#5797E8] hover:bg-[#1D2A3B]">
      {icon}<span>{label}</span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-[120] flex flex-col bg-[#080B10] text-[#E8EEF8]" role="dialog" aria-modal="true" aria-label="Kinetix 3D Studio">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#263242] bg-[#101720] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-[#405777] bg-[#17263A] text-[#9CC7FF]"><Cuboid className="h-4 w-4" /></div>
          <div className="min-w-0">
            <div className="text-xs font-semibold tracking-wide">KINETIX 3D STUDIO</div>
            <div className="text-[9px] text-[#7E91AA]">Real-time mesh workspace · PBR · GLB</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setShowFieldStack((value) => !value)} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (showFieldStack ? 'border-[#6D83B9] bg-[#26334D] text-[#E4ECFF]' : 'border-[#3C5A79] bg-[#182A3D] text-[#D6E7FA] hover:bg-[#243F5B]')}><Layers className="h-3.5 w-3.5" />Field Stack</button>
          <button type="button" onClick={() => setShowProceduralGraph(true)} className="flex items-center gap-1.5 rounded border border-[#3C5A79] bg-[#182A3D] px-2.5 py-1.5 text-[11px] text-[#D6E7FA] hover:bg-[#243F5B]"><GitBranch className="h-3.5 w-3.5" />Procedural Nodes</button>
          <button type="button" onClick={() => void importAlembic()} className="flex items-center gap-1.5 rounded border border-[#34445A] px-2.5 py-1.5 text-[11px] text-[#C9D8EA] hover:bg-[#202D3D]"><Upload className="h-3.5 w-3.5" />Import ABC</button>
          <button type="button" onClick={() => void startPhysics()} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (physicsActive ? 'border-[#9A5A5A] bg-[#351D24] text-[#FFD0D0]' : 'border-[#3B7961] bg-[#173329] text-[#C6F2DF] hover:bg-[#204A3A]')}><Activity className="h-3.5 w-3.5" />{physicsActive ? 'Stop Physics' : 'Simulate Physics'}</button>
          <button type="button" onClick={() => { setMaskMode(false); setSculptMode((enabled) => !enabled); transformRef.current?.detach(); previousSculptPointRef.current = null; }} disabled={!selectedId} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (sculptMode ? 'border-[#A7794E] bg-[#3A2A1C] text-[#FFE1B6]' : 'border-[#34445A] text-[#C9D8EA] hover:bg-[#202D3D]') + ' disabled:opacity-40'}><Brush className="h-3.5 w-3.5" />{sculptMode ? 'Exit Sculpt' : 'Sculpt'}</button>
          <button type="button" onClick={() => { const next = !maskMode; setMaskMode(next); setSculptMode(false); maskDragRef.current = false; maskShapeStartRef.current = null; transformRef.current?.detach(); }} disabled={!selectedId} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (maskMode ? 'border-[#A34E58] bg-[#3C2028] text-[#FFD9DE]' : 'border-[#34445A] text-[#C9D8EA] hover:bg-[#202D3D]') + ' disabled:opacity-40'}><Brush className="h-3.5 w-3.5" />{maskMode ? 'Exit Mask' : 'Mask'}</button>
          <button type="button" onClick={subdivideSelectedMesh} disabled={!selectedId} title="Add one subdivision level to selected mesh" className="rounded border border-[#34445A] px-2.5 py-1.5 text-[11px] text-[#C9D8EA] hover:bg-[#202D3D] disabled:opacity-40">Subdivide</button>
          <div className="flex items-center gap-1 rounded border border-[#34445A] bg-[#121D29] px-1 py-0.5">
            <button type="button" onClick={() => changeSculptLevel(-1)} disabled={!selectedId || sculptLevelInfo.current <= 0} className="rounded px-1.5 py-1 text-[10px] text-[#B8C9DC] hover:bg-[#26384C] disabled:opacity-35">−</button>
            <span className="min-w-[48px] text-center font-mono text-[9px] text-[#A9BED5]">LOD {sculptLevelInfo.current + 1}/{sculptLevelInfo.count}</span>
            <button type="button" onClick={() => changeSculptLevel(1)} disabled={!selectedId || sculptLevelInfo.current >= sculptLevelInfo.count - 1} className="rounded px-1.5 py-1 text-[10px] text-[#B8C9DC] hover:bg-[#26384C] disabled:opacity-35">+</button>
          </div>
          {sculptMode && <>
            <select value={sculptBrushMode} onChange={(event) => setSculptBrushMode(event.target.value as SculptBrushMode)} className="max-w-[105px] rounded border border-[#5E4B35] bg-[#251D15] px-2 py-1.5 text-[10px] text-[#F4D8B2]">
              <option value="inflate">Inflate</option><option value="deflate">Deflate</option><option value="smooth">Smooth</option><option value="flatten">Flatten</option><option value="grab">Grab</option>
            </select>
            <label className="flex items-center gap-1 text-[9px] text-[#D6C0A1]">Size <input aria-label="Sculpt brush size" type="range" min="0.05" max="2" step="0.05" value={sculptRadius} onChange={(event) => setSculptRadius(Number(event.target.value))} className="w-14 accent-[#D49A5A]" /></label>
            <label className="flex items-center gap-1 text-[9px] text-[#D6C0A1]">Strength <input aria-label="Sculpt brush strength" type="range" min="0.01" max="1" step="0.01" value={sculptStrength} onChange={(event) => setSculptStrength(Number(event.target.value))} className="w-14 accent-[#D49A5A]" /></label>
          </>}
          <button type="button" onClick={() => fileInputRef.current?.click()} className="flex items-center gap-1.5 rounded border border-[#34445A] px-2.5 py-1.5 text-[11px] text-[#C9D8EA] hover:bg-[#202D3D]"><Upload className="h-3.5 w-3.5" />Import GLB / OBJ / FBX</button>
          <button type="button" onClick={() => void generateSceneLodSet()} disabled={lodBusy || cyclesBusy || farmBusy} title="Create a separate, hash-verified GLB LOD set. The current scene is not modified." className="flex items-center gap-1.5 rounded border border-[#486B55] bg-[#17291E] px-2.5 py-1.5 text-[11px] text-[#CDE7D1] hover:bg-[#203D2C] disabled:opacity-45"><Layers className="h-3.5 w-3.5" />{lodBusy ? 'Building LODs…' : 'Generate LODs'}</button>
          <label className="flex items-center gap-1 rounded border border-[#354B5B] bg-[#131F2A] px-1.5 py-1 text-[9px] text-[#B6CCDD]" title="Generate verified LOD0–LOD3 files after each newly imported 3D model">
            <input type="checkbox" checked={autoLodOnImport} disabled={lodBusy || farmBusy || cyclesBusy} onChange={(event) => setAutoLodOnImport(event.target.checked)} className="accent-[#73B6D8]" />
            Auto LOD
          </label>
          <button type="button" onClick={exportSceneObj} className="rounded border border-[#34445A] px-2 py-1.5 text-[10px] text-[#C9D8EA] hover:bg-[#202D3D]">OBJ</button>
          <label className="flex items-center gap-1 text-[9px] text-[#B8CEAE]">EXR <select aria-label="Cycles render resolution" value={cyclesResolution} disabled={cyclesBusy || farmBusy} onChange={(event) => setCyclesResolution(event.target.value as '1080p' | '1440p' | '2160p')} className="rounded border border-[#496848] bg-[#142218] px-1.5 py-1 text-[10px] text-[#E3F2D8]"><option value="1080p">1080p</option><option value="1440p">1440p</option><option value="2160p">4K</option></select></label>
          <label className="flex items-center gap-1 text-[9px] text-[#B8CEAE]">Samples <select aria-label="Cycles render samples" value={cyclesSamples} disabled={cyclesBusy || farmBusy} onChange={(event) => setCyclesSamples(Number(event.target.value) as 512 | 1024)} className="rounded border border-[#496848] bg-[#142218] px-1.5 py-1 text-[10px] text-[#E3F2D8]"><option value={512}>512</option><option value={1024}>1024</option></select></label>
          <label className="flex items-center gap-1 text-[9px] text-[#B8CEAE]">FPS <select aria-label="Cycles render frame rate" value={cyclesFps} disabled={cyclesBusy || farmBusy} onChange={(event) => setCyclesFps(Number(event.target.value) as 24 | 30 | 60)} className="rounded border border-[#496848] bg-[#142218] px-1.5 py-1 text-[10px] text-[#E3F2D8]"><option value={24}>24</option><option value={30}>30</option><option value={60}>60</option></select></label>
          <button type="button" disabled={farmBusy} onClick={() => { if (cyclesBusy && cyclesProgress?.renderId) { void window.kinetixDesktop?.cancelCyclesRender(cyclesProgress.renderId); setStatus("Cancelling Cycles render…"); } else if (!cyclesBusy) { void renderSceneWithCycles(); } }} title="Render an animated 16-bit multilayer EXR sequence with Blender Cycles; click again to cancel" className="flex items-center gap-1.5 rounded border border-[#6F8D56] bg-[#253A25] px-2.5 py-1.5 text-[11px] font-semibold text-[#E3F2D8] hover:bg-[#314B30] disabled:opacity-45"><Sun className="h-3.5 w-3.5" />{cyclesBusy ? "Cancel Cycles · " + (cyclesProgress?.percent ?? 0) + "%" : "Cycles Master EXR"}</button>
          <button type="button" onClick={() => setShowFarmSetup(true)} disabled={cyclesBusy || farmBusy || lodBusy} title="Distribute the current 3D Studio GLB animation across authenticated Cycles workers" className="flex items-center gap-1.5 rounded border border-[#3F6786] bg-[#172C3D] px-2.5 py-1.5 text-[11px] font-semibold text-[#D6ECFA] hover:bg-[#1D4059] disabled:opacity-45"><GitBranch className="h-3.5 w-3.5" />{farmBusy ? 'Farm ' + (farmProgress?.percent ?? 0) + '%' : 'Network Farm'}</button>
          <button type="button" onClick={exportScene} className="flex items-center gap-1.5 rounded border border-[#4776A9] bg-[#1A3554] px-2.5 py-1.5 text-[11px] font-semibold text-[#DCEBFF] hover:bg-[#24476D]"><Download className="h-3.5 w-3.5" />Export GLB</button>
          <button type="button" onClick={onClose} disabled={farmBusy || cyclesBusy} title="Close 3D Studio" className="ml-1 rounded p-1.5 text-[#9DAEC2] hover:bg-[#2A3544] hover:text-white disabled:opacity-40"><X className="h-4 w-4" /></button>
          <input ref={fileInputRef} type="file" accept=".glb,.gltf,.obj,.fbx,.usd,.usda,.usdc,.usdz" className="hidden" onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importModel(file);
            event.currentTarget.value = '';
          }} />
        </div>
      </header>

      {showFarmSetup && (
        <div className="absolute inset-0 z-[160] flex items-center justify-center bg-black/70 p-4">
          <section role="dialog" aria-modal="true" aria-label="Network Cycles render farm" className="w-full max-w-[560px] overflow-hidden rounded-xl border border-[#36536B] bg-[#101A25] shadow-2xl">
            <header className="flex items-center justify-between border-b border-[#293D50] px-4 py-3">
              <div>
                <div className="text-sm font-semibold text-[#E1F2FF]">Network Cycles Render Farm</div>
                <div className="mt-0.5 text-[10px] text-[#8EA9BE]">Distribute this 3D Studio GLB animation across authenticated Blender workers</div>
              </div>
              <button type="button" onClick={() => { if (!farmBusy) { setShowFarmSetup(false); setFarmToken(''); } }} disabled={farmBusy} aria-label="Close Network Cycles Farm" className="rounded p-1.5 text-[#98AFC2] hover:bg-[#203448] disabled:opacity-40"><X className="h-4 w-4" /></button>
            </header>
            <div className="space-y-3 p-4">
              <div>
                <label htmlFor="kinetix-farm-workers" className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-[#9DB4C9]">Worker URLs · one per line</label>
                <textarea
                  id="kinetix-farm-workers"
                  rows={3}
                  disabled={farmBusy}
                  value={farmWorkersText}
                  onChange={(event) => setFarmWorkersText(event.target.value)}
                  placeholder={'http://192.168.1.20:8765\nhttp://192.168.1.21:8765'}
                  className="w-full resize-y rounded border border-[#304A61] bg-[#0B131C] px-3 py-2 font-mono text-[11px] text-[#DBEDFC] outline-none focus:border-[#5B95BE] disabled:opacity-50"
                />
                <p className="mt-1 text-[9px] leading-4 text-[#7791A7]">Start integrations/blender/kinetix_render_worker.py on each worker PC first. Use the same trusted LAN or VPN on every machine.</p>
              </div>
              <div>
                <label htmlFor="kinetix-farm-token" className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-[#9DB4C9]">Shared bearer token</label>
                <input
                  id="kinetix-farm-token"
                  type="password"
                  autoComplete="off"
                  disabled={farmBusy}
                  value={farmToken}
                  onChange={(event) => setFarmToken(event.target.value)}
                  placeholder="At least 24 random characters"
                  className="w-full rounded border border-[#304A61] bg-[#0B131C] px-3 py-2 font-mono text-[11px] text-[#DBEDFC] outline-none focus:border-[#5B95BE] disabled:opacity-50"
                />
                <p className="mt-1 text-[9px] text-[#7791A7]">This token is used for this render only and is not saved in project preferences.</p>
              </div>
              <div className="flex items-center justify-between rounded border border-[#304253] bg-[#0C151F] px-3 py-2 text-[10px] text-[#AFC5D7]">
                <span>{cyclesResolution} · {cyclesSamples} samples · {cyclesFps} FPS · chunk size 8</span>
                <span>{farmWorkersText.split(/[\r\n,;]+/).filter((value) => value.trim()).length} worker(s)</span>
              </div>
              {farmProgress && (
                <div aria-live="polite" className="rounded border border-[#345A70] bg-[#0D1C27] p-3">
                  <div className="mb-1 flex items-center justify-between gap-3 text-[10px] text-[#D1E8F5]">
                    <span>{farmBusy ? 'Distributed rendering' : farmProgress.stage === 'complete' ? 'Render complete' : 'Last farm status'}</span>
                    <span className="font-mono">{farmProgress.worker ? 'Chunk ' + (farmProgress.frameStart ?? '?') + '–' + (farmProgress.frameEnd ?? '?') + ' · ' + (farmProgress.percent ?? 0) + '%' : (farmProgress.percent ?? 0) + '% · ' + (farmProgress.completedFrames ?? 0) + '/' + (farmProgress.totalFrames ?? 0) + ' frames'}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded bg-[#263A49]">
                    <div className="h-full rounded bg-[#6EB4D8] transition-[width]" style={{ width: (farmProgress.percent ?? 0) + '%' }} />
                  </div>
                  <div className="mt-1.5 text-[9px] text-[#91ABBE]">{farmProgress.message ?? (farmProgress.worker ? farmProgress.worker + ' · ' + (farmProgress.workerStatus ?? farmProgress.stage) : farmProgress.stage)}</div>
                  {farmProgress.outputDirectory && <div className="mt-1 truncate font-mono text-[9px] text-[#7795A9]">{farmProgress.outputDirectory}</div>}
                </div>
              )}
              <footer className="flex items-center justify-end gap-2 border-t border-[#293D50] pt-3">
                <button type="button" onClick={() => { if (!farmBusy) { setShowFarmSetup(false); setFarmToken(''); } }} disabled={farmBusy} className="rounded border border-[#344A5E] px-3 py-2 text-[10px] text-[#B9CBDB] hover:bg-[#1C2C3B] disabled:opacity-40">Close</button>
                {farmBusy ? (
                  <button type="button" onClick={cancelNetworkFarm} className="rounded border border-[#874E54] bg-[#3B2228] px-3 py-2 text-[10px] font-semibold text-[#FFD9DE] hover:bg-[#512A32]">Cancel Farm</button>
                ) : (
                  <button type="button" onClick={() => void renderSceneOnFarm()} disabled={!farmWorkersText.trim() || farmToken.trim().length < 24 || cyclesBusy || lodBusy} className="rounded border border-[#4D85A7] bg-[#1A4764] px-3 py-2 text-[10px] font-semibold text-[#E1F4FF] hover:bg-[#235D7F] disabled:opacity-40">Start Distributed Render</button>
                )}
              </footer>
            </div>
          </section>
        </div>
      )}

      {maskMode && (
        <div className="shrink-0 border-b border-[#3A3038] bg-[#17151B] px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#D9AEB5]">Mesh Mask</span>
            <select aria-label="Mask tool" value={maskTool} onChange={(event) => setMaskTool(event.target.value as SculptMaskTool)} className="rounded border border-[#54404B] bg-[#241B23] px-2 py-1.5 text-[10px] text-[#F3DDE1]">
              <optgroup label="Paint">
                <option value="brush">Mask Pen / Brush</option>
                <option value="blur">Blur Brush</option>
                <option value="smudge">Smudge Brush</option>
              </optgroup>
              <optgroup label="Selection & Shape">
                <option value="rectangle">Box / Rectangle</option>
                <option value="pen">Mask Pen / Freehand Polygon</option>
                <option value="lasso">Lasso Mask</option>
                <option value="ellipse">Circle / Ellipse Mask</option>
                <option value="curve">Curve / One-Side Split Mask</option>
                <option value="line">Line / Half-plane</option>
                <option value="face-set">PolyGroup / Face Set / Polygon Fill</option>
              </optgroup>
            </select>
            <select aria-label="Mask operation" value={maskPaintMode} onChange={(event) => setMaskPaintMode(event.target.value as MaskPaintMode)} className="rounded border border-[#54404B] bg-[#241B23] px-2 py-1.5 text-[10px] text-[#F3DDE1]">
              <option value="add">Add Mask</option><option value="remove">Erase Mask</option><option value="blur">Blur Mask Brush</option><option value="smudge">Smudge Mask</option>
            </select>
            <label className="flex items-center gap-1 text-[9px] text-[#D7C0C7]">Size <input aria-label="Mask brush size" type="range" min="0.05" max="2" step="0.05" value={maskRadius} onChange={(event) => setMaskRadius(Number(event.target.value))} className="w-16 accent-[#D47D8B]" /></label>
            <label className="flex items-center gap-1 text-[9px] text-[#D7C0C7]">Strength <input aria-label="Mask strength" type="range" min="0.01" max="1" step="0.01" value={maskStrength} onChange={(event) => setMaskStrength(Number(event.target.value))} className="w-16 accent-[#D47D8B]" /></label>
            <label className="flex items-center gap-1 text-[9px] text-[#D7C0C7]"><input type="checkbox" checked={maskBackface} onChange={(event) => setMaskBackface(event.target.checked)} className="accent-[#D47D8B]" />Backface</label>
            <span className="rounded bg-[#36242C] px-2 py-1 text-[9px] text-[#F0C7D0]">{maskVertexCount.toLocaleString()} masked vertices</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[9px] text-[#BCA8B0]">Auto Mask</span>
            <select aria-label="Procedural mask generator" value={maskGenerator} onChange={(event) => setMaskGenerator(event.target.value as SculptMaskGenerator)} className="rounded border border-[#453541] bg-[#211A23] px-2 py-1.5 text-[10px] text-[#EBDDE7]">
              <option value="cavity">Cavity Mask</option><option value="curvature">Edge / Curvature</option><option value="ambient-occlusion">Ambient Occlusion · BVH Rays</option><option value="topology">Topology / Valence</option><option value="normal">Normal / Slope</option><option value="noise">Noise / Alpha Pattern</option><option value="attribute">Attribute / Vertex Color</option><option value="field">Spherical / Radial Field</option><option value="radial-field">Radial Field (Falloff)</option><option value="linear-field">Linear Field</option>
            </select>
            <label className="flex items-center gap-1 text-[9px] text-[#D7C0C7]">Threshold <input aria-label="Procedural mask threshold" type="range" min="0" max="1" step="0.01" value={maskThreshold} onChange={(event) => setMaskThreshold(Number(event.target.value))} className="w-16 accent-[#D47D8B]" /></label>
            <button type="button" onClick={runMaskGenerator} className="rounded border border-[#694856] bg-[#392733] px-2 py-1.5 text-[10px] text-[#F5D9E1] hover:bg-[#4A3040]">Generate</button>
            <button type="button" onClick={() => runMaskOperation('invert')} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Invert</button>
            <button type="button" onClick={() => runMaskOperation('blur')} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Blur / Smooth</button>
            <button type="button" onClick={() => runMaskOperation('sharpen')} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Sharpen</button>
            <button type="button" onClick={() => runMaskOperation('grow')} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Grow</button>
            <button type="button" onClick={() => runMaskOperation('shrink')} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Shrink</button>
            <button type="button" onClick={() => runMaskOperation('clear')} className="rounded border border-[#6B3C46] px-2 py-1.5 text-[10px] text-[#F0B5C0] hover:bg-[#3A2229]">Clear</button>
            <button type="button" onClick={() => runMaskOperation('clear')} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Black Mask</button>
            <button type="button" onClick={() => runMaskOperation('fill')} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">White Mask</button>
            <button type="button" onClick={() => maskImageInputRef.current?.click()} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Bitmap / Image Mask</button>
            <input ref={maskImageInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importBitmapMask(file); event.currentTarget.value = ''; }} />
            <input aria-label="Color ID mask target" type="color" value={maskColorId} onChange={(event) => setMaskColorId(event.target.value)} className="h-7 w-8 cursor-pointer rounded border border-[#453541] bg-transparent" />
            <button type="button" onClick={runColorIdMask} className="rounded border border-[#453541] px-2 py-1.5 text-[10px] text-[#DCCDD6] hover:bg-[#29202A]">Color ID Mask</button>
            <span className="text-[9px] text-[#8F818A]">AO is a geometry approximation · image masks require UVs · Color ID requires vertex colors.</span>
          </div>
        </div>
      )}

      {showFieldStack && (
        <section className="max-h-[245px] shrink-0 overflow-y-auto border-b border-[#33445C] bg-[#101A28] px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.15em] text-[#B8C9E4]">Layered Field Stack</span>
            <select aria-label="Field Stack target" value={fieldTarget} onChange={(event) => setFieldTarget(event.target.value as 'mesh' | 'particles' | 'volume')} className="rounded border border-[#40536D] bg-[#172437] px-2 py-1.5 text-[10px] text-[#E0EAF8]">
              <option value="mesh">Selected Mesh · Vertex Mask</option>
              <option value="particles">Particle Attributes</option>
              <option value="volume">Volume Voxels · Density Mask</option>
            </select>
            <select aria-label="Add Field Layer" value="" onChange={(event) => { const shape = event.target.value as FieldShape; if (shape) addFieldLayer(shape); }} className="rounded border border-[#40536D] bg-[#172437] px-2 py-1.5 text-[10px] text-[#DCE8F7]">
              <option value="">+ Add Field Layer</option>
              <option value="sphere">Spherical Field</option>
              <option value="linear">Linear Field</option>
              <option value="box">Box Field</option>
              <option value="cylinder">Cylindrical Field</option>
              <option value="cone">Conical Field</option>
              <option value="capsule">Capsule Field</option>
              <option value="torus">Torus Field</option>
              <option value="noise">Noise Field</option>
              <option value="attribute">Vertex / Particle / Volume Attribute</option>
            </select>
            <button type="button" onClick={() => void importCinema4DScene()} disabled={cinema4DImportBusy} className="rounded border border-[#806A3F] bg-[#342B19] px-2.5 py-1.5 text-[10px] text-[#F3DEAE] hover:bg-[#483A21] disabled:opacity-50">{cinema4DImportBusy ? 'Opening .c4d…' : 'Open .c4d Scene'}</button>
            <button type="button" onClick={() => void runCinema4DRuntimeQa()} disabled={cinema4DQaBusy} className="rounded border border-[#805A44] bg-[#33251E] px-2.5 py-1.5 text-[10px] text-[#F4D8C3] hover:bg-[#493226] disabled:opacity-50">{cinema4DQaBusy ? 'Testing C4D…' : 'Test C4D + Bake'}</button>
            <button type="button" onClick={applyFieldStackNow} className="rounded border border-[#547EA8] bg-[#1D4165] px-2.5 py-1.5 text-[10px] font-semibold text-[#E4F1FF] hover:bg-[#295781]">Apply Stack</button>
            <button type="button" onClick={() => fieldStackInputRef.current?.click()} className="rounded border border-[#40536D] bg-[#172437] px-2.5 py-1.5 text-[10px] text-[#DCE8F7] hover:bg-[#233B59]">Import Preset</button>
            <button type="button" onClick={exportFieldStackPreset} className="rounded border border-[#40536D] bg-[#172437] px-2.5 py-1.5 text-[10px] text-[#DCE8F7] hover:bg-[#233B59]">Export Preset</button>
            <button type="button" onClick={() => cinema4dBakeInputRef.current?.click()} className="rounded border border-[#806A3F] bg-[#342B19] px-2.5 py-1.5 text-[10px] text-[#F3DEAE] hover:bg-[#483A21]">Import C4D Bake</button>
            <input ref={fieldStackInputRef} type="file" accept=".json,.kfield.json,application/json" className="hidden" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importFieldStackPreset(file); event.currentTarget.value = ''; }} />
            <input ref={cinema4dBakeInputRef} type="file" accept=".json,.kfield-bake.json,application/json" className="hidden" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importCinema4DFieldBake(file); event.currentTarget.value = ''; }} />
            <button type="button" disabled={volumeCacheBusy} onClick={() => void savePyroVolumeCache()} className="rounded border border-[#466A82] bg-[#172A37] px-2.5 py-1.5 text-[10px] text-[#D7EEFA] hover:bg-[#1C3A4E] disabled:opacity-50">{volumeCacheBusy ? 'Cache…' : 'Save Pyro Cache'}</button>
            <button type="button" disabled={volumeCacheBusy} onClick={() => volumeCacheInputRef.current?.click()} className="rounded border border-[#466A82] bg-[#172A37] px-2.5 py-1.5 text-[10px] text-[#D7EEFA] hover:bg-[#1C3A4E] disabled:opacity-50">Load Pyro Cache</button>
            <input ref={volumeCacheInputRef} type="file" accept=".kpyro,application/octet-stream" className="hidden" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void loadPyroVolumeCache(file); event.currentTarget.value = ''; }} />
            <button type="button" disabled={volumeCacheBusy} onClick={() => void importOpenVdbCache()} className="rounded border border-[#52755F] bg-[#192F25] px-2.5 py-1.5 text-[10px] text-[#D5F1DE] hover:bg-[#234331] disabled:opacity-50">Import OpenVDB</button>
            <button type="button" disabled={volumeCacheBusy} onClick={() => void exportOpenVdbCache()} className="rounded border border-[#52755F] bg-[#192F25] px-2.5 py-1.5 text-[10px] text-[#D5F1DE] hover:bg-[#234331] disabled:opacity-50">Export OpenVDB</button>
            <button type="button" onClick={createParticleSystem} className="rounded border border-[#3C7968] bg-[#17372F] px-2.5 py-1.5 text-[10px] text-[#D2F2E6] hover:bg-[#205040]">Add Particle System</button>
            <select aria-label="Pyro solver type" value={pyroSolver} onChange={(event) => {
              const value = event.target.value as 'eulerian' | 'flip';
              pyroSolverRef.current = value;
              setPyroSolver(value);
            }} className="rounded border border-[#53617D] bg-[#201F32] px-2 py-1.5 text-[10px] text-[#E5E3FF]">
              <option value="eulerian">Eulerian · WebGPU / Sparse CPU</option>
              <option value="flip">CPU MAC / APIC FLIP</option>
            </select>
            <label className="flex items-center gap-1 text-[9px] text-[#DAD5F3]">FLIP {Math.round(flipRatio * 100)}%
              <input aria-label="FLIP PIC blend" type="range" min="0" max="1" step="0.01" value={flipRatio} onChange={(event) => {
                const value = Number(event.target.value);
                flipRatioRef.current = value;
                setFlipRatioState(value);
                volumeVisualsRef.current.forEach((system) => { if (system.flip) system.flip.flipRatio = value; });
              }} className="w-16 accent-[#A99BEA]" />
            </label>
            <label className="flex items-center gap-1 text-[9px] text-[#DAD5F3]">Particles {flipParticleCapacity.toLocaleString()}
              <input aria-label="FLIP particle capacity" type="range" min="512" max="8192" step="256" value={flipParticleCapacity} onChange={(event) => {
                const value = Math.round(Number(event.target.value));
                flipParticleCapacityRef.current = value;
                setFlipParticleCapacity(value);
              }} className="w-20 accent-[#A99BEA]" />
            </label>
            <button type="button" onClick={() => void applyVolumeSolverToSelected()} className="rounded border border-[#5A4D86] bg-[#292440] px-2.5 py-1.5 text-[10px] text-[#E6DFFF] hover:bg-[#383052]">Apply Solver</button>

            <button type="button" onClick={createVolumeSystem} className="rounded border border-[#6B648C] bg-[#29243E] px-2.5 py-1.5 text-[10px] text-[#E6E0FF] hover:bg-[#373052]">Add Volume Grid</button>
            <button type="button" onClick={() => void runWebGpuHardwareQa()} disabled={webGpuQaBusy} className="rounded border border-[#397080] bg-[#142B34] px-2.5 py-1.5 text-[10px] text-[#C9EDF3] hover:bg-[#1B3F4B] disabled:opacity-50">{webGpuQaBusy ? 'Testing GPU…' : 'GPU Visual QA'}</button>
            <button type="button" onClick={exportRuntimeQaReport} className="rounded border border-[#49745D] bg-[#172F25] px-2.5 py-1.5 text-[10px] text-[#D9F4E5] hover:bg-[#214534]">Export QA Report + PNG</button>
            <button type="button" onClick={toggleSimulation} className={'rounded border px-2.5 py-1.5 text-[10px] font-semibold ' + (simulationRunning ? 'border-[#9B6755] bg-[#3B2922] text-[#FFE1D0]' : 'border-[#557A65] bg-[#1A3327] text-[#D6F0E0]')}>
              {simulationRunning ? 'Pause Simulation' : 'Run Simulation'}
            </button>
          </div>

          <details className="mt-2 rounded border border-[#33475A] bg-[#0F1A25] p-2">
            <summary className="cursor-pointer select-none text-[10px] font-semibold uppercase tracking-[0.12em] text-[#BFD5E9]">
              Pyro Solver Controls · Combustion · Turbulence · Pressure · Volume Shading
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 md:grid-cols-3 xl:grid-cols-4">
              {([
                ['buoyancy', 'Buoyancy', 0, 8, 0.05],
                ['weight', 'Smoke Weight', 0, 3, 0.01],
                ['cooling', 'Cooling', 0, 2, 0.01],
                ['dissipation', 'Density Dissipation', 0, 2, 0.01],
                ['burnRate', 'Fuel Burn Rate', 0, 8, 0.05],
                ['ignitionTemperature', 'Ignition Temperature', 0, 1, 0.01],
                ['heatYield', 'Heat Yield', 0, 4, 0.02],
                ['sootYield', 'Soot / Smoke Yield', 0, 2, 0.01],
                ['velocityDamping', 'Velocity Damping', 0.8, 1, 0.001],
                ['vorticity', 'Vorticity / Turbulence', 0, 3, 0.01],
                ['pressureIterations', 'Pressure Iterations', 2, 24, 1],
                ['sourceRate', 'Fuel Source Rate', 0, 3, 0.01],
              ] as Array<[keyof VolumeGpuOptions, string, number, number, number]>).map(([key, label, min, max, step]) => (
                <label key={key} className="block min-w-0 text-[9px] text-[#AFC4D8]">
                  <span className="flex justify-between gap-2"><span>{label}</span><span className="tabular-nums text-[#DCEAF7]">{pyroOptions[key].toFixed(key === 'velocityDamping' ? 3 : 2)}</span></span>
                  <input aria-label={label} type="range" min={min} max={max} step={step} value={pyroOptions[key]} onChange={(event) => updatePyroOption(key, Number(event.target.value))} className="w-full accent-[#73B6D2]" />
                </label>
              ))}
              <label className="block min-w-0 text-[9px] text-[#AFC4D8]">
                <span className="flex justify-between gap-2"><span>Mask Influence</span><span className="tabular-nums">{simulationMaskInfluence.toFixed(2)}</span></span>
                <input aria-label="Pyro mask influence" type="range" min="0" max="1" step="0.01" value={simulationMaskInfluence} onChange={(event) => { const value = Number(event.target.value); setSimulationMaskInfluence(value); simulationMaskInfluenceRef.current = value; }} className="w-full accent-[#73B6D2]" />
              </label>
            </div>
            <div className="mt-3 border-t border-[#293C4D] pt-2">
              <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.12em] text-[#BFD5E9]">Advanced Volume Shading</div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 md:grid-cols-3 xl:grid-cols-4">
                <label className="flex items-center justify-between gap-2 text-[9px] text-[#AFC4D8]">Smoke Tint <input aria-label="Smoke tint" type="color" value={pyroShading.smokeColor} onChange={(event) => updatePyroShading({ smokeColor: event.target.value })} className="h-6 w-8 rounded border border-[#41556B] bg-transparent" /></label>
                <label className="flex items-center justify-between gap-2 text-[9px] text-[#AFC4D8]">Fire Low <input aria-label="Fire low color" type="color" value={pyroShading.fireLowColor} onChange={(event) => updatePyroShading({ fireLowColor: event.target.value })} className="h-6 w-8 rounded border border-[#41556B] bg-transparent" /></label>
                <label className="flex items-center justify-between gap-2 text-[9px] text-[#AFC4D8]">Fire Hot <input aria-label="Fire hot color" type="color" value={pyroShading.fireHighColor} onChange={(event) => updatePyroShading({ fireHighColor: event.target.value })} className="h-6 w-8 rounded border border-[#41556B] bg-transparent" /></label>
                {([
                  ['densityScale', 'Smoke Density', 0.1, 40, 0.1],
                  ['heatScale', 'Heat Opacity', 0, 20, 0.1],
                  ['scattering', 'Scattering', 0, 2, 0.01],
                  ['ambient', 'Ambient Light', 0, 1, 0.01],
                  ['fireEmission', 'Fire Emission', 0, 8, 0.05],
                  ['anisotropy', 'Anisotropy', -0.8, 0.8, 0.01],
                  ['steps', 'Raymarch Steps', 24, 160, 1],
                ] as Array<[keyof VolumeShadingOptions, string, number, number, number]>).map(([key, label, min, max, step]) => (
                  <label key={key} className="block min-w-0 text-[9px] text-[#AFC4D8]">
                    <span className="flex justify-between gap-2"><span>{label}</span><span className="tabular-nums">{Number(pyroShading[key]).toFixed(2)}</span></span>
                    <input aria-label={label} type="range" min={min} max={max} step={step} value={pyroShading[key]} onChange={(event) => updatePyroShading({ [key]: Number(event.target.value) })} className="w-full accent-[#E8A66F]" />
                  </label>
                ))}
              </div>
              <p className="mt-2 text-[9px] leading-4 text-[#8197A9]">Lighting includes a density-gradient normal and short self-shadow approximation. High raymarch steps increase GPU cost; this is not full multiple scattering or deep volumetric lighting.</p>
            </div>
          </details>

          <div className="mt-2 grid grid-cols-[minmax(170px,230px)_minmax(0,1fr)] gap-3">
            <div className="min-w-0">
              <div className="mb-1 text-[9px] uppercase tracking-[0.13em] text-[#8197B4]">Ordered Field Layers · top to bottom</div>
              <div className="max-h-[132px] space-y-1 overflow-y-auto pr-1">
                {fieldStack.layers.map((layer, index) => (
                  <div key={layer.id} className={'flex items-center gap-1 rounded border px-1.5 py-1 ' + (activeFieldId === layer.id ? 'border-[#6A91C4] bg-[#20334C]' : 'border-[#2D3D52] bg-[#121D2B]')}>
                    <button type="button" onClick={() => setActiveFieldId(layer.id)} className="min-w-0 flex-1 truncate text-left text-[10px] text-[#DFE9F7]">{index + 1}. {layer.name}</button>
                    <button type="button" aria-label={layer.enabled ? 'Disable field layer' : 'Enable field layer'} onClick={() => updateFieldLayer(layer.id, { enabled: !layer.enabled })} className={'rounded px-1 text-[9px] ' + (layer.enabled ? 'text-[#A9E2C7]' : 'text-[#72839A]')}>{layer.enabled ? 'ON' : 'OFF'}</button>
                  </div>
                ))}
                {fieldStack.layers.length === 0 && <div className="rounded border border-dashed border-[#3C4D63] p-2 text-[10px] text-[#91A3BA]">Add a field layer to start building the stack.</div>}
              </div>
            </div>

            {activeField ? (
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[10px] font-semibold text-[#D7E4F5]">{activeField.name} · {activeField.shape}</div>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => moveFieldLayer(activeField.id, -1)} title="Move field up in stack" className="rounded border border-[#35475D] px-1.5 py-1 text-[9px] text-[#C5D5E9]">↑</button>
                    <button type="button" onClick={() => moveFieldLayer(activeField.id, 1)} title="Move field down in stack" className="rounded border border-[#35475D] px-1.5 py-1 text-[9px] text-[#C5D5E9]">↓</button>
                    <button type="button" onClick={() => duplicateFieldLayer(activeField.id)} className="rounded border border-[#35475D] px-1.5 py-1 text-[9px] text-[#C5D5E9]">Duplicate</button>
                    <button type="button" onClick={() => removeFieldLayer(activeField.id)} className="rounded border border-[#794A57] px-1.5 py-1 text-[9px] text-[#F3C6CF]">Delete</button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  <select aria-label="Field shape" value={activeField.shape} onChange={(event) => updateFieldLayer(activeField.id, { shape: event.target.value as FieldShape })} className="min-w-0 rounded border border-[#35475D] bg-[#111D2B] px-2 py-1.5 text-[10px] text-[#DDE8F7]">
                    <option value="sphere">Sphere</option><option value="linear">Linear</option><option value="box">Box</option><option value="cylinder">Cylinder</option><option value="cone">Cone</option><option value="capsule">Capsule</option><option value="torus">Torus</option><option value="noise">Noise</option><option value="attribute">Attribute</option>
                  </select>
                  <select aria-label="Field blend mode" value={activeField.blend} onChange={(event) => updateFieldLayer(activeField.id, { blend: event.target.value as FieldLayer['blend'] })} className="min-w-0 rounded border border-[#35475D] bg-[#111D2B] px-2 py-1.5 text-[10px] text-[#DDE8F7]">
                    <option value="replace">Replace</option><option value="add">Add</option><option value="subtract">Subtract</option><option value="multiply">Multiply</option><option value="max">Maximum</option><option value="min">Minimum</option>
                  </select>
                  <select aria-label="Field falloff" value={activeField.falloff} onChange={(event) => updateFieldLayer(activeField.id, { falloff: event.target.value as FieldLayer['falloff'] })} className="min-w-0 rounded border border-[#35475D] bg-[#111D2B] px-2 py-1.5 text-[10px] text-[#DDE8F7]">
                    <option value="linear">Linear Falloff</option><option value="smooth">Smooth</option><option value="smoother">Smoother</option><option value="constant">Constant / Hard</option>
                  </select>
                  {activeField.shape === 'attribute' && (
                    <select aria-label="Field source attribute" value={activeField.sourceAttribute} onChange={(event) => updateFieldLayer(activeField.id, { sourceAttribute: event.target.value })} className="min-w-0 rounded border border-[#35475D] bg-[#111D2B] px-2 py-1.5 text-[10px] text-[#DDE8F7]">
                      {['density','age','ageNormalized','lifetime','speed','normalY','colorLuma','red','green','blue','u','v','xNormalized','yNormalized','zNormalized'].map((attribute) => <option key={attribute} value={attribute}>{attribute}</option>)}
                    </select>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <label className="block text-[9px] text-[#AFC1D8]">Strength · {Math.round(activeField.strength * 100)}%
                    <input aria-label="Field strength" type="range" min="0" max="1" step="0.01" value={activeField.strength} onChange={(event) => updateFieldLayer(activeField.id, { strength: Number(event.target.value) })} className="w-full accent-[#81B1ED]" />
                  </label>
                  <label className="block text-[9px] text-[#AFC1D8]">Offset · {activeField.offset.toFixed(2)}
                    <input aria-label="Field offset" type="range" min="-1" max="1" step="0.01" value={activeField.offset} onChange={(event) => updateFieldLayer(activeField.id, { offset: Number(event.target.value) })} className="w-full accent-[#81B1ED]" />
                  </label>
                  <label className="block text-[9px] text-[#AFC1D8]">Contrast · {activeField.contrast.toFixed(2)}
                    <input aria-label="Field contrast" type="range" min="0.1" max="4" step="0.05" value={activeField.contrast} onChange={(event) => updateFieldLayer(activeField.id, { contrast: Number(event.target.value) })} className="w-full accent-[#81B1ED]" />
                  </label>
                  <label className="block text-[9px] text-[#AFC1D8]">Noise Scale · {activeField.noiseScale.toFixed(1)}
                    <input aria-label="Field noise scale" type="range" min="0.5" max="16" step="0.1" value={activeField.noiseScale} onChange={(event) => updateFieldLayer(activeField.id, { noiseScale: Number(event.target.value) })} className="w-full accent-[#81B1ED]" />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['X','Y','Z'] as const).map((axis, index) => (
                    <label key={'pos-'+axis} className="text-[9px] text-[#8FA5C0]">Position {axis}
                      <input type="number" step="0.1" value={activeField.position[index]} onChange={(event) => updateFieldLayer(activeField.id, { position: activeField.position.map((value, i) => i === index ? Number(event.target.value) || 0 : value) as [number, number, number] })} className="mt-0.5 w-full rounded border border-[#35475D] bg-[#111D2B] px-1.5 py-1 text-[10px] text-[#E0EAF7]" />
                    </label>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['X','Y','Z'] as const).map((axis, index) => (
                    <label key={'scale-'+axis} className="text-[9px] text-[#8FA5C0]">Scale {axis}
                      <input type="number" min="0.01" step="0.1" value={activeField.scale[index]} onChange={(event) => updateFieldLayer(activeField.id, { scale: activeField.scale.map((value, i) => i === index ? Math.max(0.01, Number(event.target.value) || 0.01) : value) as [number, number, number] })} className="mt-0.5 w-full rounded border border-[#35475D] bg-[#111D2B] px-1.5 py-1 text-[10px] text-[#E0EAF7]" />
                    </label>
                  ))}
                </div>
              </div>
            ) : <div className="self-center text-[11px] text-[#8CA0BA]">No Field Layer selected.</div>}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-[#293A50] pt-2">
            <span className="text-[9px] text-[#91A6C0]">Field Stack evaluates in layer order · red preview = high mask weight</span>
            <label className="flex items-center gap-2 text-[9px] text-[#B6C7DB]">Simulation Mask Damping · {Math.round(simulationMaskInfluence * 100)}%
              <input aria-label="Simulation mask damping" type="range" min="0" max="1" step="0.01" value={simulationMaskInfluence} onChange={(event) => setSimulationMaskInfluence(Number(event.target.value))} className="w-24 accent-[#81B1ED]" />
            </label>
            <span className="text-[9px] text-[#7187A2]">Particles: {particleVisualsRef.current.reduce((sum, system) => sum + system.state.mask.length, 0).toLocaleString()} · Volume grids: {volumeVisualsRef.current.length}</span>
          </div>
        </section>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[220px] shrink-0 flex-col border-r border-[#263242] bg-[#0F151E]">
          <div className="flex items-center justify-between border-b border-[#263242] px-3 py-2.5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#9EADC0]">Scene Hierarchy</span>
            <span className="rounded bg-[#1B2B3F] px-1.5 py-0.5 text-[9px] text-[#9BC7FF]">{entries.length} objects</span>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5">
            {entries.length === 0 && <div className="p-3 text-[11px] leading-5 text-[#718197]">Your scene is empty. Add a mesh, light, camera or text to begin.</div>}
            {entries.map((entry) => (
              <button key={entry.id} type="button" onClick={() => selectObject(findById(entry.id))}
                className={'flex w-full items-center gap-2 rounded px-2 py-2 text-left text-[11px] ' + (selectedId === entry.id ? 'bg-[#203750] text-[#E6F1FF]' : 'text-[#A8B6C8] hover:bg-[#1A2634]')}
                style={{ paddingLeft: 8 + Math.min(5, entry.depth) * 12 }}>
                {entry.kind === 'light' ? <Lightbulb className="h-3.5 w-3.5 shrink-0 text-[#E7C77D]" />
                  : entry.kind === 'camera' ? <Camera className="h-3.5 w-3.5 shrink-0 text-[#9EC6F5]" />
                  : entry.kind === 'group' ? <Layers className="h-3.5 w-3.5 shrink-0 text-[#B6A1EF]" />
                  : entry.kind === 'text' ? <Type className="h-3.5 w-3.5 shrink-0 text-[#A9D5C7]" />
                  : entry.kind === 'model' ? <Cuboid className="h-3.5 w-3.5 shrink-0 text-[#D0B2ED]" />
                  : <Box className="h-3.5 w-3.5 shrink-0 text-[#91B7E9]" />}
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {!entry.visible && <EyeOff className="h-3 w-3 shrink-0 text-[#708198]" />}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5 border-t border-[#263242] p-2">
            {addButton('Group', <Layers className="h-3.5 w-3.5" />, addGroup)}
            {addButton('3D Text', <Type className="h-3.5 w-3.5" />, () => void addText())}
            {addButton('Camera', <Camera className="h-3.5 w-3.5" />, addCamera)}
            {addButton('Light', <Lightbulb className="h-3.5 w-3.5" />, () => addLight('directional'))}
          </div>
        </aside>

        <section className="relative flex min-w-0 flex-1 flex-col bg-[#0B1119]">
          <div className="absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1 rounded-lg border border-[#2E3B4D] bg-[#111A26]/95 p-1 shadow-xl backdrop-blur">
            <div className="relative">
              <button type="button" onClick={() => setShowAddMenu((value) => !value)} className="flex items-center gap-1 rounded bg-[#24456A] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#315D8C]"><Plus className="h-3.5 w-3.5" />Add Object<ChevronDown className="h-3 w-3" /></button>
              {showAddMenu && <div className="absolute left-0 top-full mt-1 grid w-[250px] grid-cols-2 gap-1 rounded-lg border border-[#35465C] bg-[#121C29] p-2 shadow-2xl">
                {(['box','sphere','cylinder','cone','torus','plane','torus-knot','capsule','dodecahedron','icosahedron','octahedron'] as MeshKind[]).map((kind) => (
                  <button key={kind} type="button" onClick={() => addMesh(kind)} className="rounded px-2 py-1.5 text-left text-[11px] capitalize text-[#D5E2F2] hover:bg-[#26384C]">{kind.replace('-', ' ')}</button>
                ))}
                <div className="col-span-2 my-1 border-t border-[#2D3A4B]" />
                {(['ambient','directional','point','spot'] as const).map((kind) => (
                  <button key={kind} type="button" onClick={() => addLight(kind)} className="rounded px-2 py-1.5 text-left text-[11px] capitalize text-[#D5E2F2] hover:bg-[#26384C]">{kind} light</button>
                ))}
                <button type="button" onClick={addCamera} className="rounded px-2 py-1.5 text-left text-[11px] text-[#D5E2F2] hover:bg-[#26384C]">Perspective camera</button>
                <button type="button" onClick={() => void addText()} className="rounded px-2 py-1.5 text-left text-[11px] text-[#D5E2F2] hover:bg-[#26384C]">Extruded 3D text</button>
              </div>}
            </div>
            <div className="mx-1 h-5 w-px bg-[#344255]" />
            <button type="button" onClick={() => { setToolMode('translate'); transformRef.current?.setMode('translate'); }} title="Move (W)" className={'rounded p-1.5 ' + (toolMode === 'translate' ? 'bg-[#2A4C70] text-white' : 'text-[#A8B9CD] hover:bg-[#253446]')}><Move3D className="h-4 w-4" /></button>
            <button type="button" onClick={() => { setToolMode('rotate'); transformRef.current?.setMode('rotate'); }} title="Rotate (E)" className={'rounded p-1.5 ' + (toolMode === 'rotate' ? 'bg-[#2A4C70] text-white' : 'text-[#A8B9CD] hover:bg-[#253446]')}><Rotate3D className="h-4 w-4" /></button>
            <button type="button" onClick={() => { setToolMode('scale'); transformRef.current?.setMode('scale'); }} title="Scale (R)" className={'rounded p-1.5 ' + (toolMode === 'scale' ? 'bg-[#2A4C70] text-white' : 'text-[#A8B9CD] hover:bg-[#253446]')}><Scaling className="h-4 w-4" /></button>
            <button type="button" onClick={() => { setToolMode('select'); transformRef.current?.detach(); }} title="Select" className={'rounded p-1.5 ' + (toolMode === 'select' ? 'bg-[#2A4C70] text-white' : 'text-[#A8B9CD] hover:bg-[#253446]')}><Focus className="h-4 w-4" /></button>
            <div className="mx-1 h-5 w-px bg-[#344255]" />
            <button type="button" onClick={() => setSpaceMode((mode) => mode === 'local' ? 'world' : 'local')} title="Toggle Local / World transform space" className="rounded px-2 py-1.5 text-[10px] uppercase text-[#C5D5E9] hover:bg-[#253446]">{spaceMode}</button>
          </div>

          <div className="absolute right-3 top-3 z-10 flex flex-wrap items-center gap-1 rounded-lg border border-[#2E3B4D] bg-[#111A26]/95 p-1 shadow-xl backdrop-blur">
            <button type="button" onClick={() => setView('perspective')} className="rounded px-2 py-1.5 text-[10px] text-[#C2D0E1] hover:bg-[#26384C]">Persp</button>
            <button type="button" onClick={() => setView('top')} className="rounded px-2 py-1.5 text-[10px] text-[#C2D0E1] hover:bg-[#26384C]">Top</button>
            <button type="button" onClick={() => setView('front')} className="rounded px-2 py-1.5 text-[10px] text-[#C2D0E1] hover:bg-[#26384C]">Front</button>
            <button type="button" onClick={() => setView('right')} className="rounded px-2 py-1.5 text-[10px] text-[#C2D0E1] hover:bg-[#26384C]">Right</button>
            <div className="mx-1 h-5 w-px bg-[#344255]" />
            <button type="button" onClick={() => setShowGrid((value) => !value)} title="Toggle grid" className={'rounded p-1.5 ' + (showGrid ? 'bg-[#2A4C70] text-white' : 'text-[#91A4BA]')}><Grid3X3 className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setShowAxes((value) => !value)} title="Toggle axes" className={'rounded p-1.5 ' + (showAxes ? 'bg-[#2A4C70] text-white' : 'text-[#91A4BA]')}><Axis3D className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setWireframe((value) => !value)} title="Toggle wireframe" className={'rounded p-1.5 ' + (wireframe ? 'bg-[#2A4C70] text-white' : 'text-[#91A4BA]')}><Cuboid className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setShadows((value) => !value)} title="Toggle real-time shadows" className={'rounded p-1.5 ' + (shadows ? 'bg-[#2A4C70] text-white' : 'text-[#91A4BA]')}><Sun className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={frameSelection} title="Frame selected object" className="rounded p-1.5 text-[#91A4BA] hover:bg-[#253446]"><Home className="h-3.5 w-3.5" /></button>
          </div>

          <div ref={mountRef} className="min-h-0 flex-1"
            onPointerDown={(event) => {
              pointerDownRef.current = { x: event.clientX, y: event.clientY };
              if (event.button !== 0) return;
              if (maskMode) {
                if (maskTool === 'brush' || maskTool === 'blur' || maskTool === 'smudge') {
                  maskDragRef.current = true;
                  maskShapeStartRef.current = null;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  applyMaskBrushAtPointer(event.clientX, event.clientY);
                } else {
                  maskShapeStartRef.current = { x: event.clientX, y: event.clientY };
                  maskShapePointsRef.current = [{ x: event.clientX, y: event.clientY }];
                  if (maskTool === 'face-set') applyMaskFaceAtPointer(event.clientX, event.clientY);
                }
                return;
              }
              if (sculptMode) {
                sculptDragRef.current = true;
                previousSculptPointRef.current = null;
                event.currentTarget.setPointerCapture(event.pointerId);
                applySculptAtPointer(event.clientX, event.clientY);
              }
            }}
            onPointerMove={(event) => {
              if (maskDragRef.current) applyMaskBrushAtPointer(event.clientX, event.clientY);
              else if (maskMode && maskShapeStartRef.current && (maskTool === 'pen' || maskTool === 'lasso' || maskTool === 'curve')) {
                const points = maskShapePointsRef.current;
                const last = points[points.length - 1];
                if (!last || Math.hypot(event.clientX - last.x, event.clientY - last.y) >= 4) points.push({ x: event.clientX, y: event.clientY });
              } else if (sculptDragRef.current) applySculptAtPointer(event.clientX, event.clientY);
            }}
            onPointerUp={(event) => {
              if (maskDragRef.current) {
                maskDragRef.current = false;
                pointerDownRef.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                return;
              }
              if (maskMode && maskShapeStartRef.current) {
                const start = maskShapeStartRef.current;
                const end = { x: event.clientX, y: event.clientY };
                const pathPoints = maskShapePointsRef.current;
                maskShapeStartRef.current = null;
                maskShapePointsRef.current = [];
                pointerDownRef.current = null;
                if (maskTool !== 'face-set' && Math.hypot(end.x - start.x, end.y - start.y) > 4) {
                  applyMaskShapeFromPointer(start, end, [...pathPoints, end]);
                }
                return;
              }
              if (sculptDragRef.current) {
                sculptDragRef.current = false;
                previousSculptPointRef.current = null;
                pointerDownRef.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                return;
              }
              const start = pointerDownRef.current;
              pointerDownRef.current = null;
              if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
              if (transformRef.current?.dragging || event.button !== 0 || !rendererRef.current || !cameraRef.current || !sceneRef.current) return;
              const rect = event.currentTarget.getBoundingClientRect();
              pointerRef.current.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
              raycasterRef.current.setFromCamera(pointerRef.current, cameraRef.current);
              const targets: THREE.Object3D[] = [];
              sceneRef.current.traverse((object) => {
                if (object.userData.kinetixObject && object.visible) targets.push(object);
              });
              const hit = raycasterRef.current.intersectObjects(targets, true)[0];
              if (hit) {
                let root: THREE.Object3D | null = hit.object;
                while (root && !root.userData.kinetixObject) root = root.parent;
                if (root) selectObject(root);
              }
            }} />
          {sculptMode && <div className="pointer-events-none absolute bottom-12 left-3 z-20 rounded border border-[#765A3D] bg-[#2A2118]/90 px-2.5 py-1.5 text-[10px] text-[#F4D9B6]">Sculpt: {sculptBrushMode} · drag on the selected mesh · BVH accelerated</div>}
          {maskMode && <div className="pointer-events-none absolute bottom-12 left-3 z-20 rounded border border-[#765A5D] bg-[#2A1C25]/90 px-2.5 py-1.5 text-[10px] text-[#F4D9E1]">Mask: {maskTool} · {maskPaintMode} · red overlay = masked · drag on selected mesh</div>}
          {error && <div className="absolute bottom-3 left-3 right-3 z-20 rounded border border-[#8D4A4A] bg-[#381D22]/95 px-3 py-2 text-[11px] text-[#FFC5C5]">{error}</div>}
          {cyclesBusy && <div className="pointer-events-none absolute bottom-12 left-3 z-20 w-[min(420px,calc(100%-24px))] rounded border border-[#496848] bg-[#142218]/95 px-3 py-2 text-[10px] text-[#DDEED7]"><div className="mb-1 flex items-center justify-between gap-3"><span>Cycles EXR sequence</span><span className="font-mono">{cyclesProgress?.percent ?? 0}% · {cyclesProgress?.completedFrames ?? 0}/{cyclesProgress?.totalFrames ?? 0} frames</span></div><div className="h-1.5 overflow-hidden rounded bg-[#324633]"><div className="h-full rounded bg-[#8FCB79] transition-[width]" style={{ width: (cyclesProgress?.percent ?? 0) + "%" }} /></div><div className="mt-1 truncate text-[#AFC7A7]">{cyclesProgress?.outputDirectory ?? "Preparing render…"}</div></div>}
          {!error && <div className="pointer-events-none absolute bottom-3 left-3 rounded border border-[#2D3B4C] bg-[#101925]/85 px-2.5 py-1.5 text-[10px] text-[#8DA1BA]">{status} · Drag orbit · Scroll zoom · Right-drag pan</div>}
        </section>

        <aside className="flex w-[285px] shrink-0 flex-col border-l border-[#263242] bg-[#0F151E]">
          <div className="border-b border-[#263242] px-3 py-2.5">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#9EADC0]"><SlidersHorizontal className="h-3.5 w-3.5" />Inspector</div>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-3">
            {!inspector && <div className="rounded border border-dashed border-[#35465A] p-3 text-[11px] leading-5 text-[#7F91A8]">Select a scene object to edit transforms, mesh geometry and physically based materials.</div>}
            {inspector && <>
              <div>
                <div className="mb-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#70839C]">Object</div>
                <input value={inspector.name} onChange={(event) => renameSelected(event.target.value)} className="w-full rounded border border-[#303B4B] bg-[#111821] px-2.5 py-2 text-xs text-white outline-none focus:border-[#65A5FF]" />
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#8293A9]"><span>{KIND_LABELS[inspector.kind]}</span><span>{inspector.id.slice(0, 8)}</span></div>
                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  <button type="button" onClick={toggleSelectedVisibility} className="flex items-center justify-center gap-1 rounded border border-[#303B4B] px-2 py-1.5 text-[10px] text-[#C5D2E2] hover:bg-[#223145]"><Eye className="h-3 w-3" />{selectedRef.current?.visible ? 'Hide' : 'Show'}</button>
                  <button type="button" onClick={duplicateSelected} className="flex items-center justify-center gap-1 rounded border border-[#303B4B] px-2 py-1.5 text-[10px] text-[#C5D2E2] hover:bg-[#223145]"><Copy className="h-3 w-3" />Clone</button>
                  <button type="button" onClick={deleteSelected} className="flex items-center justify-center gap-1 rounded border border-[#6B3C46] px-2 py-1.5 text-[10px] text-[#F4B4BE] hover:bg-[#3A2229]"><Trash2 className="h-3 w-3" />Delete</button>
                </div>
              </div>

              <div className="border-t border-[#2A3747] pt-3">
                <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Transform · Position</div>
                {axisFields('position', inspector.position)}
                <div className="mb-2 mt-3 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Rotation · Degrees</div>
                {axisFields('rotation', inspector.rotation)}
                <div className="mb-2 mt-3 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Scale</div>
                {axisFields('scale', inspector.scale)}
              </div>

              {selectedMesh && <>
                {selectedPrimitive && <div className="border-t border-[#2A3747] pt-3">
                  <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Geometry</div>
                  <div className="grid grid-cols-2 gap-2">
                    {numberField('Width', inspector.geometry.width, (value) => setGeometryValue('width', value))}
                    {numberField('Height', inspector.geometry.height, (value) => setGeometryValue('height', value))}
                    {numberField('Depth', inspector.geometry.depth, (value) => setGeometryValue('depth', value))}
                    {numberField('Radius', inspector.geometry.radius, (value) => setGeometryValue('radius', value))}
                    {numberField('Segments', inspector.geometry.segments, (value) => setGeometryValue('segments', value), 1)}
                  </div>
                </div>}
                <div className="border-t border-[#2A3747] pt-3">
                  <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">PBR Material</div>
                  <label className="mb-3 flex items-center justify-between text-[11px] text-[#B5C4D7]">Base Color<input type="color" value={inspector.color} onChange={(event) => updateMaterial('color', event.target.value)} className="h-7 w-12 cursor-pointer rounded border border-[#34465B] bg-transparent" /></label>
                  <label className="mb-2 block text-[10px] text-[#A3B4C9]">Roughness · {inspector.roughness.toFixed(2)}<input type="range" min="0" max="1" step="0.01" value={inspector.roughness} onChange={(event) => updateMaterial('roughness', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" /></label>
                  <label className="mb-2 block text-[10px] text-[#A3B4C9]">Metalness · {inspector.metalness.toFixed(2)}<input type="range" min="0" max="1" step="0.01" value={inspector.metalness} onChange={(event) => updateMaterial('metalness', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" /></label>
                  <label className="mb-2 block text-[10px] text-[#A3B4C9]">Clearcoat · {inspector.clearcoat.toFixed(2)}<input type="range" min="0" max="1" step="0.01" value={inspector.clearcoat} onChange={(event) => updateMaterial('clearcoat', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" /></label>
                  <label className="mb-2 block text-[10px] text-[#A3B4C9]">Opacity · {Math.round(inspector.opacity * 100)}%<input type="range" min="0.05" max="1" step="0.01" value={inspector.opacity} onChange={(event) => updateMaterial('opacity', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" /></label>
                  <label className="flex items-center justify-between text-[10px] text-[#A3B4C9]">Emissive Color<input type="color" value={inspector.emissive} onChange={(event) => updateMaterial('emissive', event.target.value)} className="h-6 w-10 cursor-pointer rounded border border-[#34465B] bg-transparent" /></label>
                </div>
              </>}

              {inspector.kind === 'camera' && <div className="border-t border-[#2A3747] pt-3">
                <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Camera · Perspective Lens</div>
                <div className="grid grid-cols-3 gap-2">
                  {numberField('FOV °', inspector.cameraFov, (value) => setCameraValue('fov', value), 1)}
                  {numberField('Near Clip', inspector.cameraNear, (value) => setCameraValue('near', value), 0.01)}
                  {numberField('Far Clip', inspector.cameraFar, (value) => setCameraValue('far', value), 1)}
                </div>
              </div>}
              {isLight && <div className="border-t border-[#2A3747] pt-3">
                <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Light Properties</div>
                <label className="mb-2 flex items-center justify-between text-[11px] text-[#B5C4D7]">Light Color<input type="color" value={inspector.color} onChange={(event) => {
                  const light = selectedRef.current as THREE.Light | null;
                  if (light) { light.color.set(event.target.value); refreshScene(); }
                }} className="h-7 w-12 cursor-pointer rounded border border-[#34465B] bg-transparent" /></label>
                {numberField('Intensity', inspector.intensity, (value) => {
                  const light = selectedRef.current as THREE.Light | null;
                  if (light) { light.intensity = Math.max(0, value); refreshScene(); }
                })}
              </div>}
            </>}
            <div className="border-t border-[#2A3747] pt-3">
              <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Scene Settings</div>
              <label className="flex items-center justify-between text-[11px] text-[#B5C4D7]">Viewport Background<input type="color" value={background} onChange={(event) => setBackground(event.target.value)} className="h-7 w-12 cursor-pointer rounded border border-[#34465B] bg-transparent" /></label>
              <label className="mt-2 flex items-center gap-2 text-[10px] text-[#A3B4C9]"><input type="checkbox" checked={shadows} onChange={(event) => setShadows(event.target.checked)} />Real-time shadows</label>
            </div>
          </div>
        </aside>
      </div>

      <ProceduralGraphEditor isOpen={showProceduralGraph} onClose={() => setShowProceduralGraph(false)} onApply={applyProceduralGeometry} />
      <BezierCurveEditor3D isOpen={curveEditorOpen} points={curvePoints} onChange={setCurvePoints} onApply={applyCurveToSelectedKeys} onClose={() => setCurveEditorOpen(false)} />

      <footer className="flex h-[116px] shrink-0 flex-col border-t border-[#263242] bg-[#0E151E]">
        <div className="flex items-center justify-between border-b border-[#253244] px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9EADC0]">3D Animation Timeline</span>
            <span className="rounded bg-[#1D2B3C] px-1.5 py-0.5 text-[9px] text-[#9BC7FF]">{keyframeCount} selected keyframes</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => setCurrentTime(0)} className="rounded border border-[#34445A] px-2 py-1 text-[10px] text-[#B9C9DC] hover:bg-[#233247]">Start</button>
            <button type="button" onClick={() => setIsPlaying((value) => !value)} className="flex items-center gap-1 rounded border border-[#4776A9] bg-[#1A3554] px-2.5 py-1 text-[10px] font-semibold text-[#DCEBFF] hover:bg-[#24476D]">{isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}{isPlaying ? 'Pause' : 'Play'}</button>
            <button type="button" onClick={recordKeyframe} disabled={!selectedId} className="flex items-center gap-1 rounded border border-[#4B536D] px-2.5 py-1 text-[10px] text-[#D6D9F3] hover:bg-[#282D45] disabled:opacity-40"><KeyRound className="h-3 w-3" />Record Keyframe</button>
            <button type="button" onClick={openCurveEditor} disabled={!selectedId || keyframeCount < 2} className="flex items-center gap-1 rounded border border-[#4B536D] px-2.5 py-1 text-[10px] text-[#D6D9F3] hover:bg-[#282D45] disabled:opacity-40"><GitBranch className="h-3 w-3" />Bezier Graph</button>
          </div>
        </div>
        <div className="flex flex-1 items-center gap-3 px-3">
          <span className="w-12 shrink-0 font-mono text-[11px] text-[#A6C9F4]">{currentTime.toFixed(2)}s</span>
          <input type="range" min="0" max="10" step="0.01" value={currentTime} onChange={(event) => setCurrentTime(Number(event.target.value))} className="w-full accent-[#72A9EE]" />
          <span className="w-10 shrink-0 text-right font-mono text-[10px] text-[#71849A]">10.00s</span>
        </div>
      </footer>
    </div>
  );
};
