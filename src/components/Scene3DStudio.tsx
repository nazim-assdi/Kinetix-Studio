import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { FontLoader, type Font } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { createOpenTypeTextGeometry, getOpenTypeFontName } from '../engine/opentypeTextGeometry';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { KINETIX_3D_VIEWPORT_PROFILE } from '../engine/scene3dViewportProfile';
import {
  applySharedSceneKeyframes,
  getSharedSceneChannelKeys,
  getSharedScenePropertyKeys,
  parseShared3DScene,
  removeSharedScenePropertyKeyframe,
  serializeShared3DScene,
  upsertSharedSceneChannelKeyframe,
  upsertSharedSceneKeyframe,
  upsertSharedScenePropertyKeyframe,
  updateSharedSceneChannelKeyframe,
  updateSharedScenePropertyKeyframe,
  type SharedSceneTransformChannel,
} from '../engine/shared3dScene';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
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
import { subdivideBufferGeometry } from '../engine/procedural3d';
import { CAMERA_STUDIO_PRESETS, getCameraStudioPresets, type CameraStudioPreset } from '../data/cameraStudioLibrary';
import { createClothRig, createSoftBodyRig, createFEMSoftBody, createFluidRig, createHairRig, type SceneSimulationRig, type HairGroomController, type HairGroomBrushMode } from '../engine/sceneSimulations3d';
import { createVolumetricFluidRig, type VolumeEmitterMode, type VolumeEmitterSettings, type VolumeFluidRig } from '../engine/volumetricFluid3d';
import { SceneViewportPostFX3D, applyCelShading, applyLowPolyShading, applyMorphShape, applyProceduralSurfaceRelief, voxelizeMesh } from '../engine/scenePostEffects3d';
import { ProceduralGraphEditor } from './ProceduralGraphEditor';
import { BezierCurveEditor3D, type BezierPoints } from './BezierCurveEditor3D';
import { Scene3DAnimationTimeline } from './Scene3DAnimationTimeline';
import {
  Box, Circle, Cylinder, Cone, CircleDot, Layers, Lightbulb, Camera, Download,
  Upload, X, Plus, Trash2, Copy, Eye, EyeOff, Grid3X3, Axis3D, Move3D,
  Rotate3D, Scaling, Play, Pause, KeyRound, Home, RefreshCw, Save, FolderOpen,
  ChevronDown, SlidersHorizontal, Sun, Focus, Cuboid, Type, Undo2, Redo2, GitBranch, Brush, Activity, Waves, Sparkles, LibraryBig, Search, CloudDownload,
} from 'lucide-react';

type MeshKind = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane' | 'torus-knot' | 'capsule' | 'dodecahedron' | 'icosahedron' | 'octahedron';
type SculptMaskTool = 'brush' | 'blur' | 'smudge' | 'rectangle' | 'lasso' | 'ellipse' | 'curve' | 'line' | 'face-set';
type SceneKind = 'mesh' | 'text' | 'group' | 'light' | 'camera' | 'model' | 'volume' | 'simulation';
type TransformProperty = SharedSceneTransformChannel;
type TransformKey = {
  time: number;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  easing?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bezier';
  bezier?: BezierPoints;
  easingByProperty?: Partial<Record<'position' | 'rotation' | 'scale', 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bezier'>>;
  bezierByProperty?: Partial<Record<'position' | 'rotation' | 'scale', BezierPoints>>;
  /** Vertical field of view in degrees, animated from cinema focal length presets. */
  fov?: number;
};
type SceneEntry = { id: string; name: string; kind: SceneKind; visible: boolean; depth: number };
type PolyHavenLibraryModel = {
  id: string;
  name: string;
  category: string;
  description?: string;
  tags: string[];
  authors: Record<string, unknown>;
  polycount: number | null;
  thumbnailUrl?: string;
  bytes: number;
  file: string;
  sourceUrl: string;
  license: 'CC0-1.0';
};
type PolyHavenLibraryManifest = { total: number; assets: PolyHavenLibraryModel[] };

const POLYHAVEN_RELEASE_TAG = 'kinetix-polyhaven-500-models-6';
const POLYHAVEN_RELEASE_BASE = 'https://github.com/nazim-assdi/Kinetix-Studio/releases/download/' + POLYHAVEN_RELEASE_TAG;
const POLYHAVEN_MANIFEST_URL = POLYHAVEN_RELEASE_BASE + '/Kinetix-PolyHaven-3D-manifest.json';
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
type StudioTextSettings = {
  text: string;
  size: number;
  depth: number;
  bevelSize: number;
  bevelSegments: number;
  fontData?: string;
  fontFamily?: string;
};

const DEFAULT_GEOMETRY: MeshGeometryParams = { width: 1.5, height: 1.5, depth: 1.5, radius: 0.72, segments: 48 };

const KIND_LABELS: Record<SceneKind, string> = {
  mesh: 'Mesh', text: '3D Text', group: 'Group', light: 'Light', camera: 'Camera', model: 'Imported Model', volume: '3D Particle Volume', simulation: '3D Simulation',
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

function createEditablePhysicalMaterial(source: THREE.Material): THREE.MeshPhysicalMaterial {
  const standard = source as THREE.MeshStandardMaterial;
  const physicalSource = source as THREE.MeshPhysicalMaterial;
  const upgraded = new THREE.MeshPhysicalMaterial({
    color: standard.color?.clone() ?? new THREE.Color(0xffffff),
    roughness: Number.isFinite(standard.roughness) ? standard.roughness : 0.55,
    metalness: Number.isFinite(standard.metalness) ? standard.metalness : 0,
    clearcoat: Number.isFinite(physicalSource.clearcoat) ? physicalSource.clearcoat : 0,
    clearcoatRoughness: Number.isFinite(physicalSource.clearcoatRoughness) ? physicalSource.clearcoatRoughness : 0.1,
    emissive: standard.emissive?.clone() ?? new THREE.Color(0x000000),
    emissiveIntensity: Number.isFinite(standard.emissiveIntensity) ? standard.emissiveIntensity : 1,
    map: standard.map ?? null,
    alphaMap: standard.alphaMap ?? null,
    aoMap: standard.aoMap ?? null,
    aoMapIntensity: standard.aoMapIntensity ?? 1,
    lightMap: standard.lightMap ?? null,
    lightMapIntensity: standard.lightMapIntensity ?? 1,
    emissiveMap: standard.emissiveMap ?? null,
    roughnessMap: standard.roughnessMap ?? null,
    metalnessMap: standard.metalnessMap ?? null,
    normalMap: standard.normalMap ?? null,
    normalScale: standard.normalScale?.clone() ?? new THREE.Vector2(1, 1),
    bumpMap: standard.bumpMap ?? null,
    bumpScale: standard.bumpScale ?? 1,
    displacementMap: standard.displacementMap ?? null,
    displacementScale: standard.displacementScale ?? 1,
    displacementBias: standard.displacementBias ?? 0,
    envMap: standard.envMap ?? null,
    transparent: source.transparent,
    opacity: source.opacity,
    side: source.side,
    depthWrite: source.depthWrite,
    depthTest: source.depthTest,
    alphaTest: source.alphaTest,
    blending: source.blending,
    vertexColors: Boolean(standard.vertexColors),
    flatShading: Boolean(standard.flatShading),
  });
  upgraded.name = source.name;
  upgraded.userData = { ...source.userData };
  upgraded.needsUpdate = true;
  return upgraded;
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

/**
 * Collect visible triangle meshes for deformable-surface collision.
 * Solid Cloth/Soft Body/FEM rigs can collide with one another; each rig skips
 * its own descendant meshes. Fluid and hair meshes are excluded from this CPU
 * triangle-contact path because their surface counts and motion patterns differ.
 * The triangle BVH is geometry-cached by triangleCollision3d.
 */
function collectTriangleColliderMeshes(scene: THREE.Scene): THREE.Mesh[] {
  const colliders: THREE.Mesh[] = [];
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh ||
      (mesh as THREE.SkinnedMesh).isSkinnedMesh || !mesh.visible || !mesh.geometry?.getAttribute('position')) return;
    let ancestor: THREE.Object3D | null = mesh;
    while (ancestor && ancestor !== scene) {
      const simulation = ancestor.userData.kinetixSimulation as SceneSimulationRig | undefined;
      if (!ancestor.visible || ancestor.userData.kinetixStudioHelper ||
        ancestor.userData.kinetixVolumeRig || ancestor.userData.kinetixParticleEmitter ||
        simulation?.type === 'fluid' || simulation?.type === 'hair') return;
      ancestor = ancestor.parent;
    }
    const position = mesh.geometry.getAttribute('position');
    const triangleCount = Math.floor((mesh.geometry.index?.count ?? position.count) / 3);
    if (triangleCount > 0) colliders.push(mesh);
  });
  return colliders;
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

function applyKeyframes(scene: THREE.Scene, time: number): void {
  applySharedSceneKeyframes(scene, time);
}

function buildAnimationClips(scene: THREE.Scene): THREE.AnimationClip[] {
  const tracks: THREE.KeyframeTrack[] = [];
  let duration = 0;
  const axes = [
    { channel: 'positionX', path: '.position[x]', radians: false },
    { channel: 'positionY', path: '.position[y]', radians: false },
    { channel: 'positionZ', path: '.position[z]', radians: false },
    { channel: 'rotationX', path: '.rotation[x]', radians: true },
    { channel: 'rotationY', path: '.rotation[y]', radians: true },
    { channel: 'rotationZ', path: '.rotation[z]', radians: true },
  ] as const;
  scene.traverse((object) => {
    axes.forEach(({ channel, path, radians }) => {
      const keys = getSharedSceneChannelKeys(object, channel);
      if (keys.length < 2) return;
      const times = keys.map((key) => key.time);
      duration = Math.max(duration, times[times.length - 1] ?? 0);
      const values = keys.map((key) => radians
        ? THREE.MathUtils.degToRad(key.value as number)
        : key.value as number);
      tracks.push(new THREE.NumberKeyframeTrack(object.name + path, times, values));
    });
    const scales = getSharedScenePropertyKeys(object, 'scale');
    if (scales.length >= 2) {
      const times = scales.map((key) => key.time);
      duration = Math.max(duration, times[times.length - 1] ?? 0);
      tracks.push(new THREE.VectorKeyframeTrack(object.name + '.scale', times, scales.flatMap((key) => key.value)));
    }
  });
  return tracks.length ? [new THREE.AnimationClip('Kinetix Scene Animation', Math.max(0.1, duration), tracks)] : [];
}

function disposeObject(object: THREE.Object3D): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  object.traverse((node) => {
    const disposeUsd = node.userData.kinetixUsdDispose;
    if (typeof disposeUsd === 'function') {
      try { disposeUsd(); } catch { /* Ignore USD worker cleanup errors. */ }
      delete node.userData.kinetixUsdDispose;
    }

    const simulation = node.userData.kinetixSimulation as SceneSimulationRig | undefined;
    simulation?.dispose();
    delete node.userData.kinetixSimulation;
    const volumeRig = node.userData.kinetixVolumeRig as VolumeFluidRig | undefined;
    volumeRig?.dispose();
    delete node.userData.kinetixVolumeRig;

    const goboTexture = node.userData.kinetixGoboTexture as THREE.Texture | undefined;
    if (goboTexture && !disposedTextures.has(goboTexture)) {
      disposedTextures.add(goboTexture);
      goboTexture.dispose();
    }

    const renderable = node as THREE.Mesh;
    if (renderable.geometry && !disposedGeometries.has(renderable.geometry)) {
      disposedGeometries.add(renderable.geometry);
      renderable.geometry.dispose();
    }
    const material = renderable.material;
    if (Array.isArray(material)) {
      material.forEach((item) => {
        if (!disposedMaterials.has(item)) {
          disposedMaterials.add(item);
          item.dispose();
        }
      });
    } else if (material && !disposedMaterials.has(material)) {
      disposedMaterials.add(material);
      material.dispose();
    }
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

function createLocalFileLoadingManager(files: readonly File[]): { manager: THREE.LoadingManager; release: () => void } {
  const manager = new THREE.LoadingManager();
  const resourceUrls: string[] = [];
  const resourceByName = new Map<string, string>();
  const normalize = (value: string) => {
    let decoded = value;
    try { decoded = decodeURIComponent(value); } catch { /* Keep the original URI when it is not encoded. */ }
    return decoded.replace(/\\/g, '/').replace(/^(\.\/)+/, '').split(/[?#]/, 1)[0].toLowerCase();
  };
  for (const file of files) {
    const objectUrl = URL.createObjectURL(file);
    resourceUrls.push(objectUrl);
    const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const normalized = normalize(relativePath);
    resourceByName.set(normalized, objectUrl);
    const basename = normalized.split('/').pop();
    if (basename) resourceByName.set(basename, objectUrl);
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    resourceUrls.forEach((url) => URL.revokeObjectURL(url));
  };
  manager.setURLModifier((url) => {
    const normalized = normalize(url);
    const basename = normalized.split('/').pop();
    return resourceByName.get(normalized) ?? (basename ? resourceByName.get(basename) : undefined) ?? url;
  });
  manager.onLoad = release;
  window.setTimeout(release, 5 * 60 * 1000);
  return { manager, release };
}

interface SvgMeshRequest {
  name: string;
  markup: string;
  depth: number;
  bevel: number;
  requestId: number;
}

interface Scene3DStudioProps {
  isOpen: boolean;
  onClose: () => void;
  pendingSvgAsset?: SvgMeshRequest | null;
  sharedSceneDocument?: string;
  sharedSceneSelectedObjectId?: string | null;
  onSharedSceneSelect?: (id: string | null) => void;
  onSceneDocumentChange?: (document: string) => void;
}

export const Scene3DStudio: React.FC<Scene3DStudioProps> = ({ isOpen, onClose, pendingSvgAsset, sharedSceneDocument = '', sharedSceneSelectedObjectId = null, onSharedSceneSelect, onSceneDocumentChange }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const sharedSceneDocumentRef = useRef(sharedSceneDocument);
  sharedSceneDocumentRef.current = sharedSceneDocument;
  const lastPublishedSceneDocumentRef = useRef(sharedSceneDocument);
  const animationMixersRef = useRef<Map<THREE.Object3D, { mixer: THREE.AnimationMixer; clips: THREE.AnimationClip[] }>>(new Map());
  const helperSceneRef = useRef<THREE.Scene | null>(null);
  const gizmoSceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const viewportPostFxRef = useRef<SceneViewportPostFX3D | null>(null);
  const keyLightRef = useRef<THREE.DirectionalLight | null>(null);
  const viewportFxConfigRef = useRef({ ambientOcclusion: false, godRays: false, bloom: false, vignette: false, chromaticAberration: false, colorGrade: false });
  const orbitRef = useRef<OrbitControls | null>(null);
  const transformRef = useRef<TransformControls | null>(null);
  const selectedRef = useRef<THREE.Object3D | null>(null);
  const lastSvgMeshRequestRef = useRef<number | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const environmentTextureRef = useRef<THREE.Texture | null>(null);
  const roomEnvironmentTextureRef = useRef<THREE.Texture | null>(null);
  const environmentSourceTextureRef = useRef<THREE.Texture | null>(null);
  const pmremGeneratorRef = useRef<THREE.PMREMGenerator | null>(null);
  const environmentFileInputRef = useRef<HTMLInputElement>(null);
  const goboImageInputRef = useRef<HTMLInputElement>(null);
  const goboMaterialsRef = useRef<Set<THREE.Material>>(new Set());
  const goboShadersRef = useRef<Map<THREE.Material, { uniforms: Record<string, { value: unknown }> }>>(new Map());
  const goboProjectorCamerasRef = useRef([new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()]);
  const goboFallbackTextureRef = useRef<THREE.DataTexture | null>(null);
  const axesRef = useRef<THREE.AxesHelper | null>(null);
  const selectionHelperRef = useRef<THREE.BoxHelper | null>(null);
  const playingRef = useRef(false);
  const pathTracerRef = useRef<{
    renderer: any; tracer: any; controls: OrbitControls; canvas: HTMLCanvasElement;
    hiddenObjects: Map<THREE.Object3D, boolean>;
    restoreMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
    convertedMaterials: Set<THREE.Material>;
  } | null>(null);
  const temporalBlurRef = useRef<{ targets: THREE.WebGLRenderTarget[]; scene: THREE.Scene; camera: THREE.OrthographicCamera; material: THREE.ShaderMaterial; width: number; height: number; samples: 4 | 8 } | null>(null);
  const motionBlurConfigRef = useRef({ enabled: false, shutterAngle: 180, samples: 4 as 4 | 8 });
  const timeRef = useRef(0);
  const autoKeyRef = useRef(false);
  const timelineDurationRef = useRef(10);
  const lastFrameRef = useRef(0);
  const lastUiRef = useRef(0);
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerRef = useRef(new THREE.Vector2());
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const sculptDragRef = useRef(false);
  const previousSculptPointRef = useRef<THREE.Vector3 | null>(null);
  const hairGroomDragRef = useRef(false);
  const previousHairGroomPointRef = useRef<THREE.Vector3 | null>(null);
  const sculptLevelsRef = useRef<WeakMap<THREE.Mesh, THREE.BufferGeometry[]>>(new WeakMap());
  const physicsWorldRef = useRef<RAPIER.World | null>(null);
  const physicsBodiesRef = useRef<Map<THREE.Object3D, { body: RAPIER.RigidBody; localCenter: THREE.Vector3 }>>(new Map());
  const physicsFrameRef = useRef<number | null>(null);
  const physicsInitTokenRef = useRef(0);
  const physicsStartingRef = useRef(false);
  const stopPhysicsRef = useRef<(() => void) | null>(null);
  const [physicsActive, setPhysicsActive] = useState(false);
  const [isPathTracing, setIsPathTracing] = useState(false);
  const [pathTraceSamples, setPathTraceSamples] = useState(0);
  const [motionBlurEnabled, setMotionBlurEnabled] = useState(false);
  const [shutterAngle, setShutterAngle] = useState(180);
  const [motionBlurSamples, setMotionBlurSamples] = useState<4 | 8>(4);
  const [ambientOcclusionEnabled, setAmbientOcclusionEnabled] = useState(false);
  const [godRaysEnabled, setGodRaysEnabled] = useState(false);
  const [bloomEnabled, setBloomEnabled] = useState(false);
  const [vignetteEnabled, setVignetteEnabled] = useState(false);
  const [chromaticAberrationEnabled, setChromaticAberrationEnabled] = useState(false);
  const [colorGradeEnabled, setColorGradeEnabled] = useState(false);
  const [celShadingEnabled, setCelShadingEnabled] = useState(false);
  const [lowPolyEnabled, setLowPolyEnabled] = useState(false);
  const [voxelEnabled, setVoxelEnabled] = useState(false);
  const [surfaceReliefAmount, setSurfaceReliefAmount] = useState(0);
  const [morphShape, setMorphShape] = useState<'sphere' | 'cube' | 'cylinder'>('sphere');
  const [morphWeight, setMorphWeight] = useState(0);
  const [curveEditorOpen, setCurveEditorOpen] = useState(false);
  const [curvePoints, setCurvePoints] = useState<BezierPoints>([0.42, 0, 0.58, 1]);
  const [curveEditorTarget, setCurveEditorTarget] = useState<{ property: TransformProperty; time: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showPolyHavenLibrary, setShowPolyHavenLibrary] = useState(false);
  const [polyHavenModels, setPolyHavenModels] = useState<PolyHavenLibraryModel[]>([]);
  const [polyHavenSearch, setPolyHavenSearch] = useState('');
  const [polyHavenCategory, setPolyHavenCategory] = useState('All categories');
  const [polyHavenPage, setPolyHavenPage] = useState(0);
  const [polyHavenLoading, setPolyHavenLoading] = useState(false);
  const [polyHavenManifestError, setPolyHavenManifestError] = useState('');
  const [polyHavenLoadingId, setPolyHavenLoadingId] = useState<string | null>(null);
  const [polyHavenProgress, setPolyHavenProgress] = useState(0);
  const [polyHavenRetry, setPolyHavenRetry] = useState(0);
  const textFontInputRef = useRef<HTMLInputElement>(null);
  const custom3DFontRef = useRef<{ data: string; family: string; fileName: string } | null>(null);
  const fontRef = useRef<Font | null>(null);
  const [entries, setEntries] = useState<SceneEntry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cameraPresetCategory, setCameraPresetCategory] = useState<CameraStudioPreset['category']>('Camera Move');
  const [selectedCameraPresetId, setSelectedCameraPresetId] = useState('dolly-push-balanced');
  const [inspector, setInspector] = useState<InspectorSnapshot | null>(null);
  const cameraPresetItems = useMemo(() => getCameraStudioPresets(cameraPresetCategory), [cameraPresetCategory]);
  const selectedCameraPreset = useMemo(() => cameraPresetItems.find((preset) => preset.id === selectedCameraPresetId) ?? cameraPresetItems[0] ?? null, [cameraPresetItems, selectedCameraPresetId]);
  const polyHavenCategories = useMemo(
    () => ['All categories', ...Array.from(new Set(polyHavenModels.map((model) => model.category || 'Uncategorised'))).sort((a, b) => a.localeCompare(b))],
    [polyHavenModels]
  );
  const filteredPolyHavenModels = useMemo(() => {
    const query = polyHavenSearch.trim().toLowerCase();
    return polyHavenModels.filter((model) => {
      const matchesCategory = polyHavenCategory === 'All categories' || model.category === polyHavenCategory;
      const searchable = [model.name, model.category, model.id, model.description, ...model.tags].filter(Boolean).join(' ').toLowerCase();
      return matchesCategory && (!query || searchable.includes(query));
    });
  }, [polyHavenModels, polyHavenSearch, polyHavenCategory]);
  const polyHavenPageSize = 24;
  const polyHavenPageCount = Math.max(1, Math.ceil(filteredPolyHavenModels.length / polyHavenPageSize));
  const safePolyHavenPage = Math.min(polyHavenPage, polyHavenPageCount - 1);
  const visiblePolyHavenModels = filteredPolyHavenModels.slice(safePolyHavenPage * polyHavenPageSize, (safePolyHavenPage + 1) * polyHavenPageSize);
  useEffect(() => {
    if (!showPolyHavenLibrary || polyHavenModels.length > 0) return;
    let cancelled = false;
    setPolyHavenLoading(true);
    setPolyHavenManifestError('');
    fetch(POLYHAVEN_MANIFEST_URL, { cache: 'force-cache' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Poly Haven library manifest returned HTTP ' + response.status);
        return response.json() as Promise<PolyHavenLibraryManifest>;
      })
      .then((manifest) => {
        if (cancelled) return;
        if (!manifest || !Array.isArray(manifest.assets) || manifest.assets.length !== 500) {
          throw new Error('The published Poly Haven library manifest is incomplete.');
        }
        setPolyHavenModels(manifest.assets);
      })
      .catch((cause) => {
        if (!cancelled) setPolyHavenManifestError(cause instanceof Error ? cause.message : 'Could not load the Poly Haven library.');
      })
      .finally(() => {
        if (!cancelled) setPolyHavenLoading(false);
      });
    return () => { cancelled = true; };
  }, [showPolyHavenLibrary, polyHavenModels.length, polyHavenRetry]);

  const [error, setError] = useState('');
  const [status, setStatus] = useState('Ready');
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
  const [environmentName, setEnvironmentName] = useState('Studio Room');
  const [environmentIntensity, setEnvironmentIntensity] = useState(0.9);
  const [environmentRotation, setEnvironmentRotation] = useState(0);
  const [showEnvironmentBackground, setShowEnvironmentBackground] = useState(false);
  const [environmentBlur, setEnvironmentBlur] = useState(0);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showProceduralGraph, setShowProceduralGraph] = useState(false);
  const [sculptMode, setSculptMode] = useState(false);
  const [sculptBrushMode, setSculptBrushMode] = useState<SculptBrushMode>('inflate');
  const [sculptRadius, setSculptRadius] = useState(0.35);
  const [sculptStrength, setSculptStrength] = useState(0.25);
  const [hairGroomMode, setHairGroomMode] = useState(false);
  const [hairGroomTool, setHairGroomTool] = useState<HairGroomBrushMode>('comb');
  const [hairGroomRadius, setHairGroomRadius] = useState(0.42);
  const [hairGroomStrength, setHairGroomStrength] = useState(0.65);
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
  useEffect(() => { motionBlurConfigRef.current = { enabled: motionBlurEnabled, shutterAngle, samples: motionBlurSamples }; }, [motionBlurEnabled, shutterAngle, motionBlurSamples]);
  useEffect(() => { viewportFxConfigRef.current = { ambientOcclusion: ambientOcclusionEnabled, godRays: godRaysEnabled, bloom: bloomEnabled, vignette: vignetteEnabled, chromaticAberration: chromaticAberrationEnabled, colorGrade: colorGradeEnabled }; }, [ambientOcclusionEnabled, godRaysEnabled, bloomEnabled, vignetteEnabled, chromaticAberrationEnabled, colorGradeEnabled]);

  const refreshScene = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (!playingRef.current) {
      const nextDocument = serializeShared3DScene(scene);
      if (nextDocument !== lastPublishedSceneDocumentRef.current) {
        lastPublishedSceneDocumentRef.current = nextDocument;
        onSceneDocumentChange?.(nextDocument);
      }
    }
    setEntries(collectSceneEntries(scene));
    const selected = selectedRef.current;
    if (selected) setInspector(readSnapshot(selected));
    else setInspector(null);
    if (selected) {
      const propertyKeyCount = (
        ['positionX', 'positionY', 'positionZ', 'rotationX', 'rotationY', 'rotationZ'] as const
      ).reduce((sum, channel) => sum + getSharedSceneChannelKeys(selected, channel).length, 0)
        + getSharedScenePropertyKeys(selected, 'scale').length;
      setKeyframeCount(propertyKeyCount);
    } else setKeyframeCount(0);
  }, [onSceneDocumentChange]);

  const selectObject = useCallback((object: THREE.Object3D | null) => {
    selectedRef.current = object;
    const nextId = object ? String(object.userData.kinetixId) : null;
    setSelectedId(nextId);
    onSharedSceneSelect?.(nextId);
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
  }, [refreshScene, onSharedSceneSelect]);

  const findById = useCallback((id: string): THREE.Object3D | null => {
    let found: THREE.Object3D | null = null;
    sceneRef.current?.traverse((object) => {
      if (object.userData.kinetixId === id) found = object;
    });
    return found;
  }, []);

  const ensureGoboMaterial = useCallback((material: THREE.Material) => {
    goboMaterialsRef.current.add(material);
    if (material.userData.kinetixGoboPatched) return;
    const standard = material as THREE.MeshStandardMaterial;
    if (!(standard as THREE.MeshStandardMaterial & { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial) return;
    const originalCompile = material.onBeforeCompile.bind(material);
    const originalCacheKey = material.customProgramCacheKey.bind(material);
    material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
      originalCompile.call(this, shader, renderer);
      const fallback = goboFallbackTextureRef.current;
      shader.uniforms.kinetixGoboMap0 = { value: fallback };
      shader.uniforms.kinetixGoboMap1 = { value: fallback };
      shader.uniforms.kinetixGoboMatrix0 = { value: new THREE.Matrix4() };
      shader.uniforms.kinetixGoboMatrix1 = { value: new THREE.Matrix4() };
      shader.uniforms.kinetixGoboEnabled0 = { value: 0 };
      shader.uniforms.kinetixGoboEnabled1 = { value: 0 };
      shader.uniforms.kinetixGoboIntensity0 = { value: 1 };
      shader.uniforms.kinetixGoboIntensity1 = { value: 1 };
      const vertexCommon = `
        uniform mat4 kinetixGoboMatrix0;
        uniform mat4 kinetixGoboMatrix1;
        varying vec4 vKinetixGoboClip0;
        varying vec4 vKinetixGoboClip1;
      `;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n' + vertexCommon);
      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n' +
        'vKinetixGoboClip0 = kinetixGoboMatrix0 * worldPosition;\n' +
        'vKinetixGoboClip1 = kinetixGoboMatrix1 * worldPosition;'
      );
      const fragmentCommon = `
        uniform sampler2D kinetixGoboMap0;
        uniform sampler2D kinetixGoboMap1;
        uniform float kinetixGoboEnabled0;
        uniform float kinetixGoboEnabled1;
        uniform float kinetixGoboIntensity0;
        uniform float kinetixGoboIntensity1;
        varying vec4 vKinetixGoboClip0;
        varying vec4 vKinetixGoboClip1;
      `;
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + fragmentCommon);
      const projectionCode = `
        float kinetixCookie = 1.0;
        if (kinetixGoboEnabled0 > 0.5 && vKinetixGoboClip0.w > 0.0) {
          vec3 p = vKinetixGoboClip0.xyz / max(0.00001, vKinetixGoboClip0.w);
          vec2 uv = p.xy * 0.5 + 0.5;
          if (p.z >= -1.0 && p.z <= 1.0 && uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
            float mask = texture2D(kinetixGoboMap0, uv).r;
            kinetixCookie *= mix(1.0, mask, clamp(kinetixGoboIntensity0, 0.0, 1.0));
          }
        }
        if (kinetixGoboEnabled1 > 0.5 && vKinetixGoboClip1.w > 0.0) {
          vec3 p = vKinetixGoboClip1.xyz / max(0.00001, vKinetixGoboClip1.w);
          vec2 uv = p.xy * 0.5 + 0.5;
          if (p.z >= -1.0 && p.z <= 1.0 && uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
            float mask = texture2D(kinetixGoboMap1, uv).r;
            kinetixCookie *= mix(1.0, mask, clamp(kinetixGoboIntensity1, 0.0, 1.0));
          }
        }
        outgoingLight *= kinetixCookie;
      `;
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', projectionCode + '\n#include <opaque_fragment>');
      goboShadersRef.current.set(this, shader as unknown as { uniforms: Record<string, { value: unknown }> });
    };
    material.customProgramCacheKey = () => originalCacheKey() + '|kinetix-image-gobo-v1';
    material.userData.kinetixGoboPatched = true;
    material.needsUpdate = true;
  }, []);

  const updateGoboProjectors = useCallback((scene: THREE.Scene) => {
    const projectors: THREE.SpotLight[] = [];
    scene.traverse((object) => {
      const spot = object as THREE.SpotLight;
      if (spot.isSpotLight && spot.userData.kinetixGoboTexture) projectors.push(spot);
    });
    const fallback = goboFallbackTextureRef.current;
    for (let index = 0; index < 2; index++) {
      const light = projectors[index];
      const camera = goboProjectorCamerasRef.current[index];
      let texture: THREE.Texture | null = null;
      let intensity = 1;
      let enabled = 0;
      const matrix = new THREE.Matrix4();
      if (light) {
        texture = light.userData.kinetixGoboTexture as THREE.Texture;
        intensity = Number(light.userData.kinetixGoboIntensity ?? 1);
        const position = light.getWorldPosition(new THREE.Vector3());
        const target = light.target.getWorldPosition(new THREE.Vector3());
        camera.position.copy(position);
        camera.up.set(0, 1, 0);
        camera.lookAt(target);
        camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(light.angle * 2), 5, 170);
        camera.aspect = 1;
        camera.near = 0.01;
        camera.far = Math.max(0.1, light.distance || 1000);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
        matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        enabled = 1;
      }
      for (const material of goboMaterialsRef.current) {
        const shader = goboShadersRef.current.get(material);
        if (!shader) continue;
        shader.uniforms[`kinetixGoboMap${index}`].value = texture ?? fallback;
        (shader.uniforms[`kinetixGoboMatrix${index}`].value as THREE.Matrix4).copy(matrix);
        shader.uniforms[`kinetixGoboIntensity${index}`].value = intensity;
        shader.uniforms[`kinetixGoboEnabled${index}`].value = enabled;
      }
    }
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
    ensureGoboMaterial(material);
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
  }, [ensureGoboMaterial, markObject, selectObject]);

  const addGroup = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const group = new THREE.Group();
    markObject(group, 'group', 'Group');
    scene.add(group);
    selectObject(group);
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  const addVolumeEmitter = useCallback((mode: VolumeEmitterMode) => {
    const scene = sceneRef.current;
    if (!scene) return;
    const settings: VolumeEmitterSettings = {
      mode,
      rise: mode === 'smoke' ? 2.9 : 2.1,
      spread: mode === 'explosion' ? 1.4 : mode === 'smoke' ? 1.25 : 0.9,
      turbulence: mode === 'smoke' ? 0.72 : 0.48,
      size: mode === 'smoke' ? 2.0 : 1.25,
      density: mode === 'smoke' ? 0.78 : 0.9,
      buoyancy: mode === 'smoke' ? 1.45 : 3.4,
      dissipation: mode === 'smoke' ? 0.82 : mode === 'fire' ? 1.15 : 1.8,
      vorticity: mode === 'smoke' ? 1.25 : 0.85,
      particleCount: mode === 'explosion' ? 520 : mode === 'fire' ? 220 : 120,
      gravity: 9.81,
      drag: mode === 'smoke' ? 0.72 : 0.34,
      restitution: 0.32,
    };
    const { root, rig } = createVolumetricFluidRig(settings);
    const label = mode === 'fire' ? '3D Fire Volume' : mode === 'smoke' ? '3D Smoke Volume' : '3D Explosion Burst';
    markObject(root, 'volume', label);
    root.userData.kinetixParticleEmitter = true;
    root.userData.kinetixVolumeSettings = settings;
    root.userData.kinetixVolumeRig = rig;
    const selected = selectedRef.current;
    const parent = selected && selected.userData.kinetixKind === 'group' ? selected : scene;
    parent.add(root);
    selectObject(root);
    setStatus(label + ' added · 3D fluid solver ready · press Play');
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  const addSceneSimulation = useCallback((type: 'cloth' | 'soft-body' | 'fem' | 'fluid' | 'hair') => {
    const scene = sceneRef.current;
    if (!scene) return;
    const result = type === 'cloth' ? createClothRig()
      : type === 'soft-body' ? createSoftBodyRig()
      : type === 'fem' ? createFEMSoftBody()
      : type === 'fluid' ? createFluidRig()
      : createHairRig();
    const names = { cloth: '3D Cloth', 'soft-body': 'PBD Soft Body', fem: 'Tetrahedral FEM Soft Body', fluid: 'SPH Liquid', hair: 'Physical Hair Groom' };
    markObject(result.root, 'simulation', names[type]);
    result.root.userData.kinetixSimulation = result.rig;
    result.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    const selected = selectedRef.current;
    const parent = selected && selected.userData.kinetixKind === 'group' ? selected : scene;
    parent.add(result.root);
    selectObject(result.root);
    setStatus(names[type] + ' created · press Play to simulate');
    setShowAddMenu(false);
  }, [markObject, selectObject]);

  const addLight = useCallback((kind: 'ambient' | 'directional' | 'point' | 'spot' | 'area' | 'dome') => {
    const scene = sceneRef.current;
    if (!scene) return;
    let light: THREE.Light;
    if (kind === 'ambient') {
      light = new THREE.AmbientLight('#ffffff', 0.7);
    } else if (kind === 'dome') {
      light = new THREE.HemisphereLight('#DDEBFF', '#394456', 1.1);
    } else if (kind === 'area') {
      RectAreaLightUniformsLib.init();
      const area = new THREE.RectAreaLight('#ffffff', 3, 4, 3);
      area.position.set(2, 4, 3);
      const shadowSamples: THREE.SpotLight[] = [];
      const sampleOffsets = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      sampleOffsets.forEach(([x, y]) => {
        const proxy = new THREE.SpotLight('#ffffff', 0.45, 40, Math.PI * 0.36, 0.72, 2);
        proxy.position.set(x * area.width * 0.22, y * area.height * 0.22, 0);
        proxy.target.position.set(proxy.position.x, proxy.position.y, -24);
        proxy.castShadow = true;
        proxy.shadow.mapSize.set(512, 512);
        proxy.shadow.bias = -0.00015;
        proxy.shadow.normalBias = 0.025;
        proxy.shadow.radius = 4;
        area.add(proxy);
        area.add(proxy.target);
        shadowSamples.push(proxy);
      });
      area.userData.kinetixShadowProxies = shadowSamples;
      light = area;
    } else if (kind === 'directional') {
      const directional = new THREE.DirectionalLight('#ffffff', 2.4);
      directional.position.set(4, 7, 5);
      directional.castShadow = true;
      directional.shadow.mapSize.set(2048, 2048);
      directional.shadow.bias = -0.00015;
      directional.shadow.normalBias = 0.025;
      directional.shadow.radius = 3;
      light = directional;
    } else if (kind === 'spot') {
      const spot = new THREE.SpotLight('#ffffff', 70, 25, Math.PI / 5, 0.3, 2);
      spot.position.set(3, 5, 4);
      spot.castShadow = true;
      spot.shadow.mapSize.set(1024, 1024);
      spot.shadow.bias = -0.00015;
      spot.shadow.normalBias = 0.025;
      spot.shadow.radius = 3;
      light = spot;
    } else {
      const point = new THREE.PointLight('#ffffff', 35, 20, 2);
      point.position.set(2, 3, 2);
      point.castShadow = true;
      point.shadow.mapSize.set(1024, 1024);
      point.shadow.bias = -0.00015;
      point.shadow.normalBias = 0.025;
      point.shadow.radius = 2;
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
      const settings: StudioTextSettings = {
        text: 'Kinetix 3D', size: 0.72, depth: 0.22, bevelSize: 0.012, bevelSegments: 3,
        ...(custom3DFontRef.current ? { fontData: custom3DFontRef.current.data, fontFamily: custom3DFontRef.current.family } : {}),
      };
      let geometry = settings.fontData
        ? createOpenTypeTextGeometry(settings.text, settings.fontData, {
            fontSize: settings.size, depth: settings.depth, bevelSize: settings.bevelSize,
            bevelSegments: settings.bevelSegments, lineHeight: settings.size * 1.18,
          })
        : null;
      if (!geometry) {
        if (settings.fontData) throw new Error('The imported font does not contain every glyph in “Kinetix 3D”. Choose another font or clear the custom font.');
        if (!fontRef.current) {
          setStatus('Loading default 3D font...');
          const response = await fetch('/fonts/helvetiker_regular.typeface.json');
          if (!response.ok) throw new Error('The default 3D fallback font could not be loaded.');
          const data = await response.json();
          fontRef.current = new FontLoader().parse(data);
        }
        geometry = new TextGeometry(settings.text, {
          font: fontRef.current, size: settings.size, depth: settings.depth, curveSegments: 12,
          bevelEnabled: true, bevelThickness: 0.025, bevelSize: settings.bevelSize, bevelSegments: settings.bevelSegments,
        });
        geometry.computeBoundingBox();
        const bounds = geometry.boundingBox;
        if (bounds) geometry.translate(-(bounds.min.x + bounds.max.x) * 0.5, -(bounds.min.y + bounds.max.y) * 0.5, 0);
      }
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      geometry.computeVertexNormals();
      const textMaterial = new THREE.MeshPhysicalMaterial({
        color: '#E7F0FF', metalness: 0.32, roughness: 0.28, clearcoat: 0.35,
        emissive: '#101D32', emissiveIntensity: 0.22,
      });
      ensureGoboMaterial(textMaterial);
      const mesh = new THREE.Mesh(geometry, textMaterial);
      markObject(mesh, 'text', '3D Text');
      mesh.userData.kinetixTextSettings = settings;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = true;
      mesh.position.y = 0.1;
      scene.add(mesh);
      selectObject(mesh);
      refreshScene();
      setStatus(settings.fontFamily ? `Editable OpenType text mesh created · ${settings.fontFamily}` : 'Editable 3D text mesh created');

      // Newly-created text should be immediately visible, even when the user
      // previously orbited or zoomed far away from the scene origin.
      window.requestAnimationFrame(() => {
        if (sceneRef.current !== scene || selectedRef.current !== mesh) return;
        const camera = cameraRef.current;
        const orbit = orbitRef.current;
        if (!camera || !orbit) return;
        mesh.updateWorldMatrix(true, false);
        const bounds = new THREE.Box3().setFromObject(mesh);
        const center = bounds.isEmpty() ? mesh.getWorldPosition(new THREE.Vector3()) : bounds.getCenter(new THREE.Vector3());
        const size = bounds.isEmpty() ? new THREE.Vector3(1, 1, 1) : bounds.getSize(new THREE.Vector3());
        const radius = Math.max(size.x, size.y, size.z, 0.5) * 1.65;
        const direction = camera.position.clone().sub(orbit.target).normalize();
        if (direction.lengthSq() < 1e-6) direction.set(1, 0.7, 1).normalize();
        orbit.target.copy(center);
        camera.position.copy(center).add(direction.multiplyScalar(radius));
        camera.near = Math.max(0.01, radius / 1000);
        camera.far = Math.max(4000, radius * 100);
        camera.updateProjectionMatrix();
        orbit.update();
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create 3D text.');
    }
    setShowAddMenu(false);
  }, [ensureGoboMaterial, markObject, selectObject]);

  useEffect(() => {
    if (!isOpen || !mountRef.current || rendererRef.current) return;
    let renderer: THREE.WebGLRenderer | null = null;
    try {
      const activeRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
      renderer = activeRenderer;
      activeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, KINETIX_3D_VIEWPORT_PROFILE.pixelRatioMax));
      activeRenderer.outputColorSpace = THREE.SRGBColorSpace;
      activeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      activeRenderer.toneMappingExposure = KINETIX_3D_VIEWPORT_PROFILE.toneMappingExposure;
      activeRenderer.shadowMap.enabled = shadows;
      activeRenderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(background);
      const pmremGenerator = new THREE.PMREMGenerator(activeRenderer);
      pmremGeneratorRef.current = pmremGenerator;
      const roomEnvironment = new RoomEnvironment();
      const environmentTexture = pmremGenerator.fromScene(roomEnvironment, KINETIX_3D_VIEWPORT_PROFILE.environment.blur).texture;
      roomEnvironment.dispose();
      scene.environment = environmentTexture;
      environmentTextureRef.current = environmentTexture;
      roomEnvironmentTextureRef.current = environmentTexture;
      const whiteGobo = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
      whiteGobo.colorSpace = THREE.NoColorSpace;
      whiteGobo.needsUpdate = true;
      goboFallbackTextureRef.current = whiteGobo;
      const cameraProfile = KINETIX_3D_VIEWPORT_PROFILE.camera;
      const camera = new THREE.PerspectiveCamera(cameraProfile.fov, 1, cameraProfile.near, cameraProfile.far);
      camera.position.set(...cameraProfile.position);
      camera.lookAt(...cameraProfile.target);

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

      const lightProfile = KINETIX_3D_VIEWPORT_PROFILE.lighting;
      const hemisphere = new THREE.HemisphereLight(
        lightProfile.hemisphere.skyColor,
        lightProfile.hemisphere.groundColor,
        lightProfile.hemisphere.intensity,
      );
      scene.add(hemisphere);
      const keyLight = new THREE.DirectionalLight(lightProfile.key.color, lightProfile.key.intensity);
      keyLight.position.set(...lightProfile.key.position);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(lightProfile.key.shadowMapSize, lightProfile.key.shadowMapSize);
      keyLight.shadow.camera.near = lightProfile.key.shadowNear;
      keyLight.shadow.camera.far = lightProfile.key.shadowFar;
      keyLight.shadow.camera.left = -lightProfile.key.shadowBounds;
      keyLight.shadow.camera.right = lightProfile.key.shadowBounds;
      keyLight.shadow.camera.top = lightProfile.key.shadowBounds;
      keyLight.shadow.camera.bottom = -lightProfile.key.shadowBounds;
      keyLight.shadow.bias = lightProfile.key.shadowBias;
      keyLight.shadow.normalBias = lightProfile.key.shadowNormalBias;
      scene.add(keyLight);
      keyLightRef.current = keyLight;

      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(
          KINETIX_3D_VIEWPORT_PROFILE.lighting.ground.size,
          KINETIX_3D_VIEWPORT_PROFILE.lighting.ground.size,
        ),
        new THREE.MeshStandardMaterial({
          color: KINETIX_3D_VIEWPORT_PROFILE.lighting.ground.color,
          roughness: KINETIX_3D_VIEWPORT_PROFILE.lighting.ground.roughness,
          metalness: KINETIX_3D_VIEWPORT_PROFILE.lighting.ground.metalness,
        })
      );
      ground.name = 'Studio Ground';
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = KINETIX_3D_VIEWPORT_PROFILE.lighting.ground.y;
      ground.receiveShadow = true;
      ground.userData.kinetixStudioHelper = true;
      scene.add(ground);
      const restoredSharedScene = parseShared3DScene(sharedSceneDocumentRef.current);
      if (restoredSharedScene) [...restoredSharedScene.children].forEach((object) => scene.add(object));
      lastPublishedSceneDocumentRef.current = sharedSceneDocumentRef.current;

      const orbit = new OrbitControls(camera, activeRenderer.domElement);
      orbit.enableDamping = true;
      orbit.dampingFactor = cameraProfile.dampingFactor;
      orbit.minDistance = cameraProfile.minDistance;
      orbit.maxDistance = cameraProfile.maxDistance;
      orbit.target.set(...cameraProfile.target);

      const transform = new TransformControls(camera, activeRenderer.domElement);
      transform.setMode('translate');
      transform.setSpace('local');
      transform.addEventListener('dragging-changed', (event) => {
        const dragging = (event as unknown as { value: boolean }).value;
        orbit.enabled = !dragging;
        if (!dragging && autoKeyRef.current && selectedRef.current) {
          const object = selectedRef.current;
          const time = Math.max(0, Math.round(timeRef.current * 30) / 30);
          upsertSharedSceneKeyframe(object, time);
          setKeyframeCount((
            ['positionX', 'positionY', 'positionZ', 'rotationX', 'rotationY', 'rotationZ'] as const
          ).reduce((sum, channel) => sum + getSharedSceneChannelKeys(object, channel).length, 0)
            + getSharedScenePropertyKeys(object, 'scale').length);
          refreshScene();
        }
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
      try { viewportPostFxRef.current = new SceneViewportPostFX3D(activeRenderer, scene, camera); }
      catch { viewportPostFxRef.current = null; }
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
        viewportPostFxRef.current?.setSize(width, height);
        const pathTrace = pathTracerRef.current;
        if (pathTrace) {
          pathTrace.renderer.setSize(width, height, false);
          pathTrace.tracer.setSize(width, height);
        }
      };
      const observer = new ResizeObserver(resize);
      observer.observe(mountRef.current);
      resize();

      let alive = true;
      const renderTemporalBlur = (activeRenderer: THREE.WebGLRenderer, frameDelta: number) => {
        let resources = temporalBlurRef.current;
        const size = new THREE.Vector2();
        activeRenderer.getDrawingBufferSize(size);
        const width = Math.max(1, Math.floor(size.x));
        const height = Math.max(1, Math.floor(size.y));
        const sampleCount = motionBlurConfigRef.current.samples;
        if (!resources || resources.width !== width || resources.height !== height || resources.samples !== sampleCount) {
          resources?.targets.forEach((target) => target.dispose());
          resources?.material.dispose();
          resources?.scene.traverse((object) => {
            const renderable = object as THREE.Mesh;
            renderable.geometry?.dispose();
            const mat = renderable.material;
            if (Array.isArray(mat)) mat.forEach((entry) => entry.dispose());
            else if (mat) mat.dispose();
          });
          const targets = Array.from({ length: sampleCount }, () => new THREE.WebGLRenderTarget(width, height, {
            minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat, type: THREE.HalfFloatType, depthBuffer: true,
          }));
          const uniforms: Record<string, { value: THREE.Texture }> = {};
          const samplers = targets.map((target, index) => {
            uniforms['t' + index] = { value: target.texture };
            return 'texture2D(t' + index + ', vUv)';
          });
          const material = new THREE.ShaderMaterial({
            uniforms,
            vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }',
            fragmentShader: 'uniform ' + targets.map((_, index) => 'sampler2D t' + index).join('; uniform ') + '; varying vec2 vUv; void main(){ vec4 c=' + samplers.join('+') + '; gl_FragColor=c/' + sampleCount.toFixed(1) + '; }',
            depthTest: false, depthWrite: false, toneMapped: false,
          });
          const compositeScene = new THREE.Scene();
          compositeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
          resources = {
            targets, scene: compositeScene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
            material, width, height, samples: sampleCount,
          };
          temporalBlurRef.current = resources;
        }
        const exposure = THREE.MathUtils.clamp(motionBlurConfigRef.current.shutterAngle / 360, 0.05, 1);
        const frameTime = Math.max(1 / 240, frameDelta);
        activeRenderer.autoClear = true;
        resources.targets.forEach((target, index) => {
          const sampleTime = Math.max(0, timeRef.current - exposure * frameTime + (index + 0.5) * exposure * frameTime / resources.samples);
          applyKeyframes(scene, sampleTime);
          activeRenderer.setRenderTarget(target);
          activeRenderer.clear(true, true, true);
          activeRenderer.render(scene, camera);
        });
        applyKeyframes(scene, timeRef.current);
        activeRenderer.setRenderTarget(null);
        activeRenderer.autoClear = false;
        activeRenderer.clear(true, true, true);
        activeRenderer.render(resources.scene, resources.camera);
        activeRenderer.clearDepth();
        activeRenderer.render(helperScene, camera);
        activeRenderer.render(gizmoScene, camera);
        activeRenderer.autoClear = true;
        activeRenderer.setRenderTarget(null);
      };
      const tick = (now: number) => {
        if (!alive || !rendererRef.current || !sceneRef.current || !cameraRef.current) return;
        let frameDelta = 0;
        if (playingRef.current && !pathTracerRef.current) {
          frameDelta = lastFrameRef.current ? Math.min(0.06, (now - lastFrameRef.current) / 1000) : 0;
          let nextTime = timeRef.current + frameDelta;
          if (nextTime > timelineDurationRef.current) nextTime = 0;
          timeRef.current = nextTime;
          applyKeyframes(scene, nextTime);
          animationMixersRef.current.forEach(({ mixer }) => mixer.setTime(nextTime));
          const triangleColliders = collectTriangleColliderMeshes(scene);
          scene.traverse((object) => {
            const rig = object.userData.kinetixSimulation as SceneSimulationRig | undefined;
            if (rig) rig.step(frameDelta, undefined, triangleColliders);
            const volumeRig = object.userData.kinetixVolumeRig as VolumeFluidRig | undefined;
            if (volumeRig) volumeRig.step(frameDelta);
          });
          if (now - lastUiRef.current > 90) {
            lastUiRef.current = now;
            setCurrentTime(nextTime);
            refreshScene();
          }
        }
        lastFrameRef.current = now;
        if (pathTracerRef.current) {
          pathTracerRef.current.controls.update();
          pathTracerRef.current.tracer.renderSample();
          if (now - lastUiRef.current > 800) {
            lastUiRef.current = now;
            const activePathTrace = pathTracerRef.current;
            if (activePathTrace) {
              void activePathTrace.tracer.getSampleCountsAsync().then((counts: { avg: number }) => {
                if (pathTracerRef.current === activePathTrace) setPathTraceSamples(Math.round(counts.avg));
              }).catch(() => { /* Ignore optional GPU readback failures. */ });
            }
          }
          requestAnimationFrame(tick);
          return;
        }
        orbit.update();
        updateGoboProjectors(scene);
        const activeRenderer = rendererRef.current;
        if (playingRef.current && motionBlurConfigRef.current.enabled && frameDelta > 0) {
          renderTemporalBlur(activeRenderer, frameDelta);
        } else {
          activeRenderer.autoClear = true;
          activeRenderer.clear(true, true, true);
          const postFx = viewportPostFxRef.current;
          if (postFx) {
            postFx.render(camera, {
              ...viewportFxConfigRef.current,
              lightWorldPosition: keyLightRef.current?.position,
            });
          } else {
            activeRenderer.render(scene, camera);
          }
          activeRenderer.clearDepth();
          activeRenderer.render(helperScene, camera);
          activeRenderer.render(gizmoScene, camera);
          activeRenderer.autoClear = true;
        }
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
      const pathTrace = pathTracerRef.current;
      if (pathTrace) {
        try { pathTrace.controls.dispose(); } catch { /* ignore */ }
        try { pathTrace.tracer.dispose(); } catch { /* ignore */ }
        try { pathTrace.renderer.dispose(); } catch { /* ignore */ }
        if (pathTrace.canvas.parentElement) pathTrace.canvas.parentElement.removeChild(pathTrace.canvas);
        pathTrace.restoreMaterials.forEach((material, mesh) => { mesh.material = material; });
        pathTrace.convertedMaterials.forEach((material) => material.dispose());
        pathTrace.hiddenObjects.forEach((visible, object) => { object.visible = visible; });
        pathTracerRef.current = null;
      }
      animationMixersRef.current.forEach(({ mixer }, root) => {
        mixer.stopAllAction();
        mixer.uncacheRoot(root);
      });
      animationMixersRef.current.clear();
      viewportPostFxRef.current?.dispose();
      viewportPostFxRef.current = null;
      keyLightRef.current = null;
      const blurResources = temporalBlurRef.current;
      if (blurResources) {
        blurResources.targets.forEach((target) => target.dispose());
        blurResources.material.dispose();
        blurResources.scene.traverse((object) => {
          const mesh = object as THREE.Mesh;
          mesh.geometry?.dispose();
          const mat = mesh.material;
          if (Array.isArray(mat)) mat.forEach((entry) => entry.dispose()); else if (mat) mat.dispose();
        });
        temporalBlurRef.current = null;
      }
      transformRef.current?.dispose();
      orbitRef.current?.dispose();
      selectionHelperRef.current?.dispose();
      sceneRef.current?.traverse((object) => {
        const texture = object.userData.kinetixGoboTexture as THREE.Texture | undefined;
        texture?.dispose();
        const volumeRig = object.userData.kinetixVolumeRig as VolumeFluidRig | undefined;
        volumeRig?.dispose();
        const simulation = object.userData.kinetixSimulation as SceneSimulationRig | undefined;
        simulation?.dispose();
      });
      environmentTextureRef.current?.dispose();
      if (roomEnvironmentTextureRef.current && roomEnvironmentTextureRef.current !== environmentTextureRef.current) {
        roomEnvironmentTextureRef.current.dispose();
      }
      environmentSourceTextureRef.current?.dispose();
      pmremGeneratorRef.current?.dispose();
      goboFallbackTextureRef.current?.dispose();
      environmentTextureRef.current = null;
      roomEnvironmentTextureRef.current = null;
      environmentSourceTextureRef.current = null;
      pmremGeneratorRef.current = null;
      goboFallbackTextureRef.current = null;
      goboMaterialsRef.current.clear();
      goboShadersRef.current.clear();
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
  }, [isOpen, refreshScene, updateGoboProjectors]);

  useEffect(() => {
    if (!isOpen || !sceneRef.current || lastPublishedSceneDocumentRef.current === sharedSceneDocument) return;
    const scene = sceneRef.current;
    const roots: THREE.Object3D[] = [];
    scene.traverse((object) => {
      if (object.userData.kinetixObject !== true) return;
      let parent = object.parent;
      while (parent && parent !== scene) {
        if (parent.userData.kinetixObject === true) return;
        parent = parent.parent;
      }
      roots.push(object);
    });
    roots.forEach((object) => object.parent?.remove(object));
    const restored = parseShared3DScene(sharedSceneDocument);
    if (restored) [...restored.children].forEach((object) => scene.add(object));
    lastPublishedSceneDocumentRef.current = sharedSceneDocument;
    selectObject(sharedSceneSelectedObjectId ? findById(sharedSceneSelectedObjectId) : null);
  }, [isOpen, sharedSceneDocument, sharedSceneSelectedObjectId, selectObject, findById]);

  useEffect(() => {
    if (!isOpen || !sceneRef.current || selectedId === sharedSceneSelectedObjectId) return;
    selectObject(sharedSceneSelectedObjectId ? findById(sharedSceneSelectedObjectId) : null);
  }, [isOpen, selectedId, sharedSceneSelectedObjectId, findById, selectObject]);

  useEffect(() => {
    playingRef.current = isPlaying;
    lastFrameRef.current = 0;
  }, [isPlaying]);

  useEffect(() => {
    timeRef.current = currentTime;
    if (!isPlaying && sceneRef.current) {
      applyKeyframes(sceneRef.current, currentTime);
      animationMixersRef.current.forEach(({ mixer }) => mixer.setTime(currentTime));
      refreshScene();
    }
  }, [currentTime, isPlaying, refreshScene]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const source = environmentSourceTextureRef.current;
    scene.background = showEnvironmentBackground && source ? source : new THREE.Color(background);
    scene.backgroundIntensity = environmentIntensity;
    scene.environmentIntensity = environmentIntensity;
    scene.backgroundBlurriness = environmentBlur;
    scene.environmentRotation.set(0, THREE.MathUtils.degToRad(environmentRotation), 0);
    scene.backgroundRotation.set(0, THREE.MathUtils.degToRad(environmentRotation), 0);
  }, [background, environmentBlur, environmentIntensity, environmentRotation, showEnvironmentBackground]);

  useEffect(() => {
    transformRef.current?.setSpace(spaceMode);
  }, [spaceMode]);

  useEffect(() => {
    // Keep orbit gestures out of sculpt, mask and hair-groom brush strokes.
    if (orbitRef.current) orbitRef.current.enabled = !sculptMode && !maskMode && !hairGroomMode;
  }, [sculptMode, maskMode, hairGroomMode]);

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
    const scene = sceneRef.current;
    if (!scene) return;
    if (wireframe && !isPathTracing) {
      const wireframeMaterial = new THREE.MeshBasicMaterial({
        color: '#A7C5E8',
        wireframe: true,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      scene.overrideMaterial = wireframeMaterial;
      return () => {
        if (scene.overrideMaterial === wireframeMaterial) scene.overrideMaterial = null;
        wireframeMaterial.dispose();
      };
    }
    scene.overrideMaterial = null;
  }, [isOpen, isPathTracing, wireframe]);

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

  const applyCameraStudioPreset = useCallback((preset: CameraStudioPreset | null) => {
    const camera = selectedRef.current as THREE.PerspectiveCamera | null;
    if (!preset) return;
    if (!camera?.isPerspectiveCamera) {
      setStatus('Select a Perspective Camera first');
      return;
    }
    const startTime = Math.max(0, currentTime);
    const sensorHeightMm = 24;
    const focalToFov = (focalLengthMm: number) =>
      THREE.MathUtils.radToDeg(2 * Math.atan(sensorHeightMm / (2 * Math.max(4, focalLengthMm))));
    const basePosition = camera.position.clone();
    const baseRotation = camera.quaternion.clone();
    const duration = Math.max(0.05, preset.duration ?? 2.5);
    const existing = (camera.userData.transformKeys as TransformKey[] | undefined) ?? [];

    const addRecipeKeyframes = (recipe: NonNullable<CameraStudioPreset['keyframes']>) => {
      const keys: TransformKey[] = recipe.map((frame): TransformKey => {
        const offset = new THREE.Vector3(...frame.position).applyQuaternion(baseRotation);
        const rotationOffset = new THREE.Quaternion().setFromEuler(new THREE.Euler(
          THREE.MathUtils.degToRad(frame.rotationDegrees[0]),
          THREE.MathUtils.degToRad(frame.rotationDegrees[1]),
          THREE.MathUtils.degToRad(frame.rotationDegrees[2]),
          'XYZ'
        ));
        return {
          time: startTime + frame.time,
          position: [
            basePosition.x + offset.x,
            basePosition.y + offset.y,
            basePosition.z + offset.z,
          ] as [number, number, number],
          quaternion: baseRotation.clone().multiply(rotationOffset).toArray() as [number, number, number, number],
          scale: [camera.scale.x, camera.scale.y, camera.scale.z] as [number, number, number],
          easing: 'bezier',
          bezier: preset.easing ?? [0.25, 0.1, 0.25, 1],
          fov: focalToFov(frame.focalLengthMm),
        };
      });
      const endTime = startTime + duration;
      const kept = existing.filter((key) => key.time < startTime - 0.0001 || key.time > endTime + 0.0001);
      camera.userData.transformKeys = [...kept, ...keys].sort((a, b) => a.time - b.time);
      const retainedPositionKeys = getSharedScenePropertyKeys(camera, 'position')
        .filter((propertyKey) => propertyKey.time < startTime - 0.0001 || propertyKey.time > endTime + 0.0001);
      const retainedRotationKeys = getSharedScenePropertyKeys(camera, 'rotation')
        .filter((propertyKey) => propertyKey.time < startTime - 0.0001 || propertyKey.time > endTime + 0.0001);
      const retainedScaleKeys = getSharedScenePropertyKeys(camera, 'scale')
        .filter((propertyKey) => propertyKey.time < startTime - 0.0001 || propertyKey.time > endTime + 0.0001);
      camera.userData.transformTracks = {
        ...((camera.userData.transformTracks as Record<string, unknown> | undefined) ?? {}),
        position: retainedPositionKeys,
        rotation: retainedRotationKeys,
        scale: retainedScaleKeys,
      };
      const retainedAxisTracks = { ...((camera.userData.transformAxisTracks as Record<string, unknown> | undefined) ?? {}) };
      (['positionX', 'positionY', 'positionZ', 'rotationX', 'rotationY', 'rotationZ'] as const).forEach((channel) => {
        retainedAxisTracks[channel] = getSharedSceneChannelKeys(camera, channel)
          .filter((propertyKey) => propertyKey.time < startTime - 0.0001 || propertyKey.time > endTime + 0.0001);
      });
      camera.userData.transformAxisTracks = retainedAxisTracks;
      keys.forEach((key) => {
        upsertSharedScenePropertyKeyframe(camera, key.time, 'position', key.position);
        upsertSharedScenePropertyKeyframe(camera, key.time, 'rotation', key.quaternion);
        upsertSharedScenePropertyKeyframe(camera, key.time, 'scale', key.scale);
        upsertSharedSceneChannelKeyframe(camera, key.time, 'positionX', key.position[0]);
        upsertSharedSceneChannelKeyframe(camera, key.time, 'positionY', key.position[1]);
        upsertSharedSceneChannelKeyframe(camera, key.time, 'positionZ', key.position[2]);
        const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(...key.quaternion), 'XYZ');
        upsertSharedSceneChannelKeyframe(camera, key.time, 'rotationX', THREE.MathUtils.radToDeg(euler.x));
        upsertSharedSceneChannelKeyframe(camera, key.time, 'rotationY', THREE.MathUtils.radToDeg(euler.y));
        upsertSharedSceneChannelKeyframe(camera, key.time, 'rotationZ', THREE.MathUtils.radToDeg(euler.z));
      });
      setKeyframeCount((
        ['positionX', 'positionY', 'positionZ', 'rotationX', 'rotationY', 'rotationZ'] as const
      ).reduce((sum, channel) => sum + getSharedSceneChannelKeys(camera, channel).length, 0)
        + getSharedScenePropertyKeys(camera, 'scale').length);
    };

    if (preset.category === 'Camera Move' || preset.category === 'Camera Transition') {
      if (preset.keyframes?.length) addRecipeKeyframes(preset.keyframes);
      camera.userData.kinetixCameraMotion = { presetId: preset.id, name: preset.name, duration, startTime };
      setStatus('Applied camera animation: ' + preset.name);
    } else if (preset.category === 'Camera Shot') {
      const focalLength = preset.focalLengthMm ?? 50;
      camera.fov = focalToFov(focalLength);
      camera.updateProjectionMatrix();
      camera.userData.kinetixCameraShot = {
        presetId: preset.id,
        name: preset.name,
        focalLengthMm: focalLength,
        aperture: preset.aperture ?? 2.8,
        framing: preset.framing ?? 'custom',
        ...(preset.parameters ?? {}),
      };
      setStatus('Applied camera framing: ' + preset.name);
    } else if (preset.category === 'Camera Effect') {
      const effects = (camera.userData.kinetixCameraEffects ?? {}) as Record<string, unknown>;
      camera.userData.kinetixCameraEffects = {
        ...effects,
        [preset.effectId ?? preset.id]: { presetId: preset.id, name: preset.name, ...(preset.parameters ?? {}) },
      };
      switch (preset.effectId) {
        case 'chromatic-aberration': setChromaticAberrationEnabled(true); break;
        case 'vignette': setVignetteEnabled(true); break;
        case 'motion-blur': setMotionBlurEnabled(true); break;
        case 'lens-flare': setBloomEnabled(true); setGodRaysEnabled(true); break;
        case 'camera-shake':
        case 'handheld-jitter':
        case 'film-gate-weave': {
          const amount = Number(preset.parameters?.amount ?? 0.5);
          const frequency = Number(preset.parameters?.frequencyHz ?? 4);
          const shakeDuration = 2;
          const steps = Math.max(4, Math.round(frequency * shakeDuration));
          const recipe = Array.from({ length: steps + 1 }, (_, index) => {
            const t = (index / steps) * shakeDuration;
            const falloff = 1 - index / (steps + 1);
            return {
              time: t,
              position: [
                Math.sin(index * 2.17) * amount * 0.08 * falloff,
                Math.cos(index * 1.73) * amount * 0.05 * falloff,
                0,
              ] as [number, number, number],
              rotationDegrees: [
                Math.cos(index * 1.91) * amount * 1.4 * falloff,
                Math.sin(index * 1.37) * amount * 1.8 * falloff,
                Math.sin(index * 2.41) * amount * 0.45 * falloff,
              ] as [number, number, number],
              focalLengthMm: 50,
            };
          });
          addRecipeKeyframes(recipe);
          break;
        }
        default:
          break;
      }
      setStatus('Applied camera effect: ' + preset.name);
    } else if (preset.category === 'Camera Rig') {
      camera.userData.kinetixCameraRig = { presetId: preset.id, name: preset.name, ...(preset.parameters ?? {}) };
      setStatus('Applied camera rig profile: ' + preset.name);
    }
    refreshScene();
  }, [currentTime, refreshScene]);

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
      const sourceMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const editableMaterials = sourceMaterials.map((source) => {
        const physical = (source as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
          ? source as THREE.MeshPhysicalMaterial
          : createEditablePhysicalMaterial(source);
        ensureGoboMaterial(physical);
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
        physical.needsUpdate = true;
        return physical;
      });
      mesh.material = Array.isArray(mesh.material) ? editableMaterials : editableMaterials[0];
    });
    refreshScene();
  }, [ensureGoboMaterial, refreshScene]);

  const loadEnvironmentFile = useCallback(async (file: File) => {
    const scene = sceneRef.current;
    const generator = pmremGeneratorRef.current;
    if (!scene || !generator) {
      setError('The 3D renderer is not ready to load an environment.');
      return;
    }
    const extension = file.name.toLowerCase().split('.').pop();
    if (!['hdr', 'exr', 'png', 'jpg', 'jpeg', 'webp', 'avif'].includes(extension ?? '')) {
      setError('Use an HDR, EXR or equirectangular PNG/JPG/WebP image.');
      return;
    }
    const url = URL.createObjectURL(file);
    setError('');
    setStatus('Preparing HDRI environment · ' + file.name);
    let texture: THREE.Texture | null = null;
    try {
      if (extension === 'hdr') texture = await new RGBELoader().loadAsync(url);
      else if (extension === 'exr') texture = await new EXRLoader().loadAsync(url);
      else {
        texture = await new THREE.TextureLoader().loadAsync(url);
        texture.colorSpace = THREE.SRGBColorSpace;
      }
      texture.mapping = THREE.EquirectangularReflectionMapping;
      texture.needsUpdate = true;
      const generated = generator.fromEquirectangular(texture).texture;
      const oldEnvironment = environmentTextureRef.current;
      if (oldEnvironment && oldEnvironment !== roomEnvironmentTextureRef.current) oldEnvironment.dispose();
      environmentSourceTextureRef.current?.dispose();
      environmentSourceTextureRef.current = texture;
      environmentTextureRef.current = generated;
      scene.environment = generated;
      scene.background = texture;
      scene.environmentIntensity = environmentIntensity;
      scene.backgroundIntensity = environmentIntensity;
      scene.environmentRotation.set(0, THREE.MathUtils.degToRad(environmentRotation), 0);
      scene.backgroundRotation.set(0, THREE.MathUtils.degToRad(environmentRotation), 0);
      setEnvironmentName(file.name);
      setShowEnvironmentBackground(true);
      setStatus('HDRI environment active · ' + file.name);
    } catch (cause) {
      texture?.dispose();
      setError(cause instanceof Error ? cause.message : 'Could not decode this HDRI file.');
      setStatus('HDRI import failed');
    } finally {
      URL.revokeObjectURL(url);
    }
  }, [environmentIntensity, environmentRotation]);

  const clearEnvironmentFile = useCallback(() => {
    const scene = sceneRef.current;
    const current = environmentTextureRef.current;
    if (current && current !== roomEnvironmentTextureRef.current) current.dispose();
    environmentSourceTextureRef.current?.dispose();
    environmentSourceTextureRef.current = null;
    environmentTextureRef.current = roomEnvironmentTextureRef.current;
    if (scene) {
      scene.environment = roomEnvironmentTextureRef.current;
      scene.background = new THREE.Color(background);
      scene.backgroundBlurriness = 0;
      scene.environmentIntensity = environmentIntensity;
      scene.backgroundIntensity = environmentIntensity;
    }
    setEnvironmentName('Studio Room');
    setShowEnvironmentBackground(false);
    setStatus('Restored built-in studio environment');
  }, [background, environmentIntensity]);

  const loadGoboImage = useCallback(async (file: File) => {
    const light = selectedRef.current as THREE.SpotLight | null;
    const scene = sceneRef.current;
    if (!scene || !light?.isSpotLight) {
      setError('Select a Spot Light before importing an image gobo.');
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const texture = await new THREE.TextureLoader().loadAsync(url);
      URL.revokeObjectURL(url);
      texture.colorSpace = THREE.NoColorSpace;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      texture.flipY = true;
      texture.needsUpdate = true;
      const previous = light.userData.kinetixGoboTexture as THREE.Texture | undefined;
      previous?.dispose();
      light.userData.kinetixGoboTexture = texture;
      light.userData.kinetixGoboIntensity = 1;
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach(ensureGoboMaterial);
      });
      setError('');
      setStatus('Image gobo projected from ' + file.name);
    } catch (cause) {
      URL.revokeObjectURL(url);
      setError(cause instanceof Error ? cause.message : 'Could not load the gobo texture.');
      setStatus('Gobo import failed');
    }
  }, [ensureGoboMaterial]);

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
    const scene = sceneRef.current;
    if (!object || !scene) return;
    if (physicsWorldRef.current || physicsStartingRef.current) stopPhysicsRef.current?.();
    object.traverse((node) => {
      const playback = animationMixersRef.current.get(node);
      if (playback) {
        playback.mixer.stopAllAction();
        playback.mixer.uncacheRoot(node);
        animationMixersRef.current.delete(node);
      }
      const light = node as THREE.Object3D & {
        isDirectionalLight?: boolean;
        isSpotLight?: boolean;
        target?: THREE.Object3D;
      };
      if ((light.isDirectionalLight || light.isSpotLight) && light.target?.parent === scene) {
        scene.remove(light.target);
      }
    });
    object.parent?.remove(object);
    disposeObject(object);
    selectObject(null);
    setStatus('Object deleted');
  }, [selectObject]);

  const duplicateSelected = useCallback(() => {
    const object = selectedRef.current;
    const scene = sceneRef.current;
    if (!object || !scene) return;
    const sourceVolumeRig = object.userData.kinetixVolumeRig as VolumeFluidRig | undefined;
    const sourceSimulation = object.userData.kinetixSimulation as SceneSimulationRig | undefined;
    const sourceAnimation = animationMixersRef.current.get(object);
    let clone: THREE.Object3D;
    if (sourceVolumeRig) {
      const settingsCopy = { ...(object.userData.kinetixVolumeSettings as VolumeEmitterSettings) };
      const created = createVolumetricFluidRig(settingsCopy);
      clone = created.root;
      clone.userData.kinetixParticleEmitter = true;
      clone.userData.kinetixVolumeSettings = settingsCopy;
      clone.userData.kinetixVolumeRig = created.rig;
      clone.position.copy(object.position);
      clone.quaternion.copy(object.quaternion);
      clone.scale.copy(object.scale);
    } else if (sourceSimulation) {
      const created = sourceSimulation.type === 'cloth' ? createClothRig()
        : sourceSimulation.type === 'soft-body' ? createSoftBodyRig()
        : sourceSimulation.type === 'fem-soft-body' ? createFEMSoftBody()
        : sourceSimulation.type === 'fluid' ? createFluidRig()
        : createHairRig();
      clone = created.root;
      Object.assign(created.rig.settings, sourceSimulation.settings);
      clone.userData.kinetixSimulation = created.rig;
      clone.position.copy(object.position);
      clone.quaternion.copy(object.quaternion);
      clone.scale.copy(object.scale);
    } else {
      clone = cloneSkeleton(object);
    }

    if (sourceAnimation && !sourceVolumeRig && !sourceSimulation) {
      const mixer = new THREE.AnimationMixer(clone);
      sourceAnimation.clips.forEach((clip) => mixer.clipAction(clip).play());
      animationMixersRef.current.set(clone, { mixer, clips: sourceAnimation.clips });
      mixer.setTime(timeRef.current);
    }
    clone.traverse((node) => {
      if (node.userData.kinetixObject) node.userData.kinetixId = createId();
      const renderable = node as THREE.Mesh | THREE.Points;
      const isMesh = (renderable as THREE.Mesh).isMesh;
      const isPoints = (renderable as THREE.Points).isPoints;
      if (!isMesh && !isPoints) return;
      if (renderable.geometry) renderable.geometry = renderable.geometry.clone();
      if (Array.isArray(renderable.material)) renderable.material = renderable.material.map((item) => item.clone());
      else if (renderable.material) renderable.material = renderable.material.clone();
      if (isMesh) {
        const materials = Array.isArray(renderable.material) ? renderable.material : renderable.material ? [renderable.material] : [];
        materials.forEach(ensureGoboMaterial);
      }
    });
    markObject(clone, object.userData.kinetixKind as SceneKind, object.name + ' Copy');
    clone.position.x += 0.7;
    clone.position.z += 0.35;
    (object.parent ?? scene).add(clone);
    selectObject(clone);
    setStatus(sourceVolumeRig || sourceSimulation ? 'Independent simulation duplicated' : 'Object duplicated');
  }, [ensureGoboMaterial, markObject, selectObject]);

  const recordKeyframe = useCallback(() => {
    const object = selectedRef.current;
    if (!object) return;
    upsertSharedSceneKeyframe(object, currentTime);
    refreshScene();
    setStatus('Transform keyframe recorded at ' + currentTime.toFixed(2) + 's');
  }, [currentTime, refreshScene]);

  const openCurveEditor = useCallback((property?: TransformProperty, time?: number) => {
    const object = selectedRef.current;
    if (!object) return;
    if (property && typeof time === 'number') {
      const selectedTrackKey = getSharedSceneChannelKeys(object, property)
        .find((key) => Math.abs(key.time - time) <= 0.015);
      if (!selectedTrackKey) return;
      setCurveEditorTarget({ property, time });
      setCurvePoints(selectedTrackKey.bezier
        ? [...selectedTrackKey.bezier] as BezierPoints
        : [0.42, 0, 0.58, 1]);
    } else {
      setCurveEditorTarget(null);
      const keys = (object.userData.transformKeys as TransformKey[] | undefined) ?? [];
      const existing = keys.find((key) => key.easing === 'bezier' && key.bezier)?.bezier;
      setCurvePoints(existing ? [...existing] as BezierPoints : [0.42, 0, 0.58, 1]);
    }
    setCurveEditorOpen(true);
  }, []);

  const applyCurveToSelectedKeys = useCallback(() => {
    const object = selectedRef.current;
    if (!object) return;
    if (curveEditorTarget) {
      updateSharedSceneChannelKeyframe(object, curveEditorTarget.time, curveEditorTarget.property, {
        easing: 'bezier',
        bezier: [...curvePoints] as BezierPoints,
      });
      setCurveEditorOpen(false);
      setCurveEditorTarget(null);
      refreshScene();
      setStatus(curveEditorTarget.property + ' Bezier easing updated at ' + curveEditorTarget.time.toFixed(2) + 's');
      return;
    }
    const keys = (object.userData.transformKeys as TransformKey[] | undefined) ?? [];
    object.userData.transformKeys = keys.map((key, index) => index < keys.length - 1
      ? { ...key, easing: 'bezier' as const, bezier: [...curvePoints] as BezierPoints }
      : key);
    setCurveEditorOpen(false);
    refreshScene();
    setStatus('Bezier curve applied to ' + Math.max(0, keys.length - 1) + ' animation segment(s)');
  }, [curveEditorTarget, curvePoints, refreshScene]);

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
    object.updateWorldMatrix(true, false);
    const bounds = new THREE.Box3().setFromObject(object);
    const center = bounds.isEmpty() ? object.getWorldPosition(new THREE.Vector3()) : bounds.getCenter(new THREE.Vector3());
    const size = bounds.isEmpty() ? new THREE.Vector3(1, 1, 1) : bounds.getSize(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z, 0.5) * 1.65;
    const direction = camera.position.clone().sub(orbit.target).normalize();
    if (direction.lengthSq() < 1e-6) direction.set(1, 0.7, 1).normalize();
    orbit.target.copy(center);
    camera.position.copy(center).add(direction.multiplyScalar(radius));
    camera.near = Math.max(0.01, radius / 1000);
    camera.far = Math.max(4000, radius * 100);
    camera.updateProjectionMatrix();
    orbit.update();
  }, []);

  const importPolyHavenModel = useCallback((model: PolyHavenLibraryModel) => {
    const scene = sceneRef.current;
    if (!scene || polyHavenLoadingId) return;
    const fileName = model.file.split('/').pop() || (model.id + '.glb');
    const modelUrl = POLYHAVEN_RELEASE_BASE + '/' + encodeURIComponent(fileName);
    setError('');
    setPolyHavenLoadingId(model.id);
    setPolyHavenProgress(0);
    setStatus('Downloading Poly Haven model: ' + model.name + '…');
    new GLTFLoader().load(
      modelUrl,
      (gltf) => {
        const root = gltf.scene;
        markObject(root, 'model', model.name);
        root.userData.kinetixSource = 'Poly Haven';
        root.userData.kinetixSourceId = model.id;
        root.userData.kinetixSourceUrl = model.sourceUrl;
        root.userData.kinetixLicense = model.license;
        root.userData.kinetixAuthor = model.authors;
        root.userData.kinetixPolycount = model.polycount;
        root.traverse((node) => {
          const mesh = node as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            materials.forEach(ensureGoboMaterial);
          }
        });
        scene.add(root);
        selectObject(root);
        setPolyHavenLoadingId(null);
        setPolyHavenProgress(100);
        setShowPolyHavenLibrary(false);
        setStatus('Imported Poly Haven model: ' + model.name + (gltf.animations.length ? ' · ' + gltf.animations.length + ' animation clip(s)' : ''));
        window.requestAnimationFrame(() => frameSelection());
      },
      (event) => {
        if (event.lengthComputable && event.total > 0) setPolyHavenProgress(Math.min(99, Math.round(event.loaded / event.total * 100)));
      },
      (cause) => {
        const message = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : 'Could not download or parse this Poly Haven model.';
        setError(message);
        setStatus('Poly Haven model import failed');
        setPolyHavenLoadingId(null);
        setPolyHavenProgress(0);
      }
    );
  }, [frameSelection, ensureGoboMaterial, markObject, polyHavenLoadingId, selectObject]);

  const importModel = useCallback(async (file: File, companionFiles: File[] = [file]) => {
    const scene = sceneRef.current;
    if (!scene) return;
    setError('');
    setStatus('Loading ' + file.name + '...');
    const attachImportedModel = (root: THREE.Object3D, animations: THREE.AnimationClip[] = [], disposeUsd?: () => void) => {
      if (disposeUsd) root.userData.kinetixUsdDispose = disposeUsd;
      if (sceneRef.current !== scene) {
        disposeObject(root);
        return;
      }
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Imported Model';
      markObject(root, 'model', name);
      if (animations.length) {
        const mixer = new THREE.AnimationMixer(root);
        animations.forEach((clip) => mixer.clipAction(clip).play());
        animationMixersRef.current.set(root, { mixer, clips: animations });
        mixer.setTime(timeRef.current);
      }
      root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (node !== root && !node.userData.kinetixObject) {
          node.userData.kinetixObject = true;
          node.userData.kinetixId = createId();
          node.userData.kinetixKind = 'mesh' satisfies SceneKind;
        }
        mesh.castShadow = shadows;
        mesh.receiveShadow = shadows;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        materials.forEach(ensureGoboMaterial);
      });
      scene.add(root);
      selectObject(root);
      setStatus(animations.length ? 'Imported ' + file.name + ' · ' + animations.length + ' animation clip(s) ready' : 'Imported model: ' + file.name);
    };
    try {
      const extension = file.name.toLowerCase().split('.').pop();
      if (file.name.toLowerCase().endsWith('.k4dscene.json')) {
        if (file.size > 1024 * 1024 * 1024) throw new Error('Cinema 4D scene JSON files must be smaller than 1 GB.');
        setStatus('Validating Cinema 4D scene data...');
        const payload = JSON.parse(await file.text()) as {
          format?: string; version?: number; documentName?: string; fps?: number;
          startFrame?: number; endFrame?: number; meshCount?: number; vertexCount?: number;
          meshes?: Array<{
            name?: string; positions?: number[]; uvs?: number[]; indices?: number[];
            material?: { name?: string; color?: number[]; roughness?: number; metalness?: number };
            sourceMatrix?: number[];
          }>;
          fieldBakes?: unknown[]; loadedPlugins?: unknown[]; warnings?: string[];
        };
        if (payload.format !== 'kinetix-cinema4d-scene' || payload.version !== 1) {
          throw new Error('This is not a supported Kinetix Cinema 4D scene export (format version 1).');
        }
        if (!Array.isArray(payload.meshes) || payload.meshes.length === 0 || payload.meshes.length > 12000) {
          throw new Error('The Cinema 4D scene has no mesh data or exceeds the 12,000-mesh import limit.');
        }
        const root = new THREE.Group();
        root.name = String(payload.documentName || file.name).slice(0, 120);
        let vertexTotal = 0;
        for (const item of payload.meshes) {
          if (!Array.isArray(item.positions) || item.positions.length < 9 || item.positions.length % 3 !== 0) continue;
          const vertexCount = item.positions.length / 3;
          vertexTotal += vertexCount;
          if (vertexTotal > 8_000_000) throw new Error('The Cinema 4D scene exceeds the 8-million vertex import budget.');
          if (!item.positions.every(Number.isFinite)) throw new Error('A Cinema 4D mesh contains invalid vertex coordinates.');
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(item.positions, 3));
          if (Array.isArray(item.uvs) && item.uvs.length === vertexCount * 2 && item.uvs.every(Number.isFinite)) {
            geometry.setAttribute('uv', new THREE.Float32BufferAttribute(item.uvs, 2));
          }
          if (Array.isArray(item.indices) && item.indices.length >= 3 && item.indices.length <= 24_000_000) {
            const validIndices = item.indices.every((value) => Number.isInteger(value) && value >= 0 && value < vertexCount);
            if (!validIndices) throw new Error('A Cinema 4D mesh contains an out-of-range face index.');
            const maxIndex = item.indices.reduce((maximum, value) => Math.max(maximum, value), 0);
            geometry.setIndex(maxIndex > 65535 ? new THREE.Uint32BufferAttribute(item.indices, 1) : new THREE.Uint16BufferAttribute(item.indices, 1));
          }
          geometry.computeVertexNormals();
          geometry.computeBoundingSphere();

          const rawColor = item.material?.color;
          const rgb = Array.isArray(rawColor) && rawColor.length >= 3
            ? rawColor.slice(0, 3).map((value) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0.72)))
            : [0.72, 0.74, 0.78];
          const material = new THREE.MeshStandardMaterial({
            color: new THREE.Color(rgb[0], rgb[1], rgb[2]),
            roughness: Math.max(0.04, Math.min(1, item.material?.roughness ?? 0.72)),
            metalness: Math.max(0, Math.min(1, item.material?.metalness ?? 0)),
          });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.name = String(item.name || 'Cinema 4D Mesh').slice(0, 240);
          if (Array.isArray(item.sourceMatrix) && item.sourceMatrix.length === 16 && item.sourceMatrix.every(Number.isFinite)) {
            mesh.matrix.fromArray(item.sourceMatrix);
            mesh.matrixAutoUpdate = false;
            mesh.matrixWorldNeedsUpdate = true;
          }
          root.add(mesh);
        }
        if (root.children.length === 0) throw new Error('No valid polygon meshes were found in the Cinema 4D scene.');
        root.userData.kinetixCinema4D = {
          documentName: payload.documentName ?? file.name,
          fps: payload.fps ?? 30,
          startFrame: payload.startFrame ?? 0,
          endFrame: payload.endFrame ?? 0,
          fieldBakes: Array.isArray(payload.fieldBakes) ? payload.fieldBakes : [],
          loadedPlugins: Array.isArray(payload.loadedPlugins) ? payload.loadedPlugins : [],
          warnings: Array.isArray(payload.warnings) ? payload.warnings.slice(0, 200) : [],
        };
        attachImportedModel(root);
        const warningCount = root.userData.kinetixCinema4D.warnings.length;
        const fieldCount = root.userData.kinetixCinema4D.fieldBakes.length;
        setStatus('Cinema 4D scene imported · ' + root.children.length + ' mesh(es) · ' + vertexTotal.toLocaleString() + ' vertices · ' + fieldCount + ' FieldList bake(s) · ' + warningCount + ' warning(s)');
        return;
      }
      if (extension === 'usd' || extension === 'usda' || extension === 'usdc' || extension === 'usdz') {
        setStatus('Composing OpenUSD stage in WebAssembly...');
        const { loadUsd } = await import('@huggingface/usd-web-viewer');
        const loaded = await loadUsd(file.name, {
          files: new Map(companionFiles.map((resourceFile) => [resourceFile.name, resourceFile])),
          textures: 'preview',
          maxTextureSize: 2048,
          maxTriangles: 20_000_000,
          maxInstances: 100_000,
        });
        try {
          await loaded.complete;
          attachImportedModel(loaded.root, [], loaded.dispose);
          setStatus('OpenUSD stage imported · ' + file.name);
        } catch (cause) {
          loaded.dispose();
          throw cause;
        }
        return;
      }
      if (extension === 'obj') {
        const matchingMtl = companionFiles.find((candidate) =>
          candidate !== file && candidate.name.toLowerCase() === file.name.replace(/\.obj$/i, '.mtl').toLowerCase()
        );
        if (matchingMtl) {
          const localFiles = createLocalFileLoadingManager(companionFiles);
          const materials = new MTLLoader(localFiles.manager).parse(await matchingMtl.text(), '');
          materials.preload();
          const root = new OBJLoader(localFiles.manager).setMaterials(materials).parse(await file.text());
          attachImportedModel(root);
          
        } else {
          const root = new OBJLoader().parse(await file.text());
          attachImportedModel(root);
        }
        return;
      }
      if (extension === 'fbx') {
        const localFiles = createLocalFileLoadingManager(companionFiles);
        const root = new FBXLoader(localFiles.manager).parse(await file.arrayBuffer(), '');
        const animations = (root as THREE.Group & { animations?: THREE.AnimationClip[] }).animations ?? [];
        attachImportedModel(root, animations);
        
        return;
      }
      if (extension !== 'glb' && extension !== 'gltf') {
        throw new Error('Supported formats are USD, USDA, USDC, USDZ, GLB, glTF, OBJ and FBX.');
      }
      const data = extension === 'gltf' ? await file.text() : await file.arrayBuffer();
      const localFiles = createLocalFileLoadingManager(companionFiles);
      const manager = localFiles.manager;
      const releaseResources = localFiles.release;
      try {
        new GLTFLoader(manager).parse(data, '', (gltf) => {
          attachImportedModel(gltf.scene, gltf.animations);
          releaseResources();
        }, (cause) => {
          releaseResources();
          setError(cause instanceof Error ? cause.message : 'Could not parse this glTF model. Check that its .bin and texture files were selected together.');
          setStatus('Import failed');
        });
      } catch (cause) {
        releaseResources();
        throw cause;
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open this model.');
      setStatus('Import failed');
    }
  }, [ensureGoboMaterial, markObject, selectObject, shadows]);


  useEffect(() => {
    const request = pendingSvgAsset;
    const scene = sceneRef.current;
    if (!isOpen || !request || !scene || lastSvgMeshRequestRef.current === request.requestId) return;
    lastSvgMeshRequestRef.current = request.requestId;
    setError('');
    setStatus('Converting SVG paths to editable 3D geometry…');
    try {
      if (request.markup.length > 4 * 1024 * 1024) {
        throw new Error('SVG mesh source is larger than the 4 MB safety limit.');
      }
      const parsed = new SVGLoader().parse(request.markup);
      if (!parsed.paths.length || parsed.paths.length > 500) {
        throw new Error('The SVG must contain between 1 and 500 paths for 3D conversion.');
      }
      const root = new THREE.Group();
      root.name = (request.name || 'Graphic Studio Mesh').slice(0, 100);
      const depth = THREE.MathUtils.clamp(Number(request.depth) || 5, 0.1, 24);
      const requestedBevel = THREE.MathUtils.clamp(Number(request.bevel) || 0, 0, 2.5);
      const bevelSize = Math.min(requestedBevel, depth * 0.28);
      let meshCount = 0;

      for (const path of parsed.paths) {
        const style = (path.userData?.style ?? {}) as {
          fill?: string; fillOpacity?: number; stroke?: string; strokeOpacity?: number;
          strokeWidth?: number; strokeLineJoin?: 'round' | 'bevel' | 'miter' | 'miter-limit';
          strokeLineCap?: 'round' | 'square' | 'butt'; strokeMiterLimit?: number;
        };
        const fillValue = (style.fill ?? path.color?.getStyle?.() ?? '#5B8DEF').trim();
        if (fillValue.toLowerCase() !== 'none' && fillValue.toLowerCase() !== 'transparent') {
          const shapes = SVGLoader.createShapes(path);
          for (const shape of shapes) {
            if (meshCount >= 2000) throw new Error('The SVG generates too many 3D shapes (limit: 2,000).');
            const geometry = new THREE.ExtrudeGeometry(shape, {
              depth,
              bevelEnabled: bevelSize > 0,
              bevelThickness: bevelSize,
              bevelSize,
              bevelSegments: bevelSize > 0 ? 2 : 1,
              curveSegments: 8,
              steps: 1,
            });
            geometry.computeVertexNormals();
            const material = new THREE.MeshStandardMaterial({
              color: fillValue,
              roughness: 0.58,
              metalness: 0.04,
              transparent: (style.fillOpacity ?? 1) < 1,
              opacity: THREE.MathUtils.clamp(style.fillOpacity ?? 1, 0, 1),
              side: THREE.DoubleSide,
            });
            const mesh = new THREE.Mesh(geometry, material);
            mesh.name = 'SVG Fill ' + (meshCount + 1);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            root.add(mesh);
            meshCount++;
          }
        }

        const strokeValue = style.stroke;
        if (strokeValue && strokeValue.toLowerCase() !== 'none' && strokeValue.toLowerCase() !== 'transparent') {
          const strokeStyle = SVGLoader.getStrokeStyle(
            THREE.MathUtils.clamp(style.strokeWidth ?? 1, 0.1, 64),
            strokeValue,
            style.strokeLineJoin ?? 'round',
            style.strokeLineCap ?? 'round',
            style.strokeMiterLimit ?? 4,
          );
          for (const subPath of path.subPaths) {
            const geometry = SVGLoader.pointsToStroke(subPath.getPoints(8), strokeStyle);
            if (!geometry) continue;
            const material = new THREE.MeshStandardMaterial({
              color: strokeValue,
              roughness: 0.62,
              metalness: 0.02,
              transparent: (style.strokeOpacity ?? 1) < 1,
              opacity: THREE.MathUtils.clamp(style.strokeOpacity ?? 1, 0, 1),
              side: THREE.DoubleSide,
            });
            const mesh = new THREE.Mesh(geometry, material);
            mesh.position.z = depth + 0.025;
            mesh.name = 'SVG Stroke ' + (meshCount + 1);
            root.add(mesh);
            meshCount++;
          }
        }
      }

      if (!meshCount) throw new Error('No filled shapes or visible strokes could be converted from this SVG.');
      root.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(root);
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const scale = 4 / Math.max(size.x, size.y, size.z, 1);
      root.scale.set(scale, -scale, scale);
      root.position.set(-center.x * scale, center.y * scale, -center.z * scale);
      root.updateMatrixWorld(true);
      markObject(root, 'model', root.name);
      scene.add(root);
      selectObject(root);
      setStatus('SVG converted to ' + meshCount + ' editable 3D mesh object(s). Adjust materials, transforms and lighting in 3D Studio.');
    } catch (cause) {
      lastSvgMeshRequestRef.current = null;
      setError(cause instanceof Error ? cause.message : 'Could not convert this SVG to 3D geometry.');
      setStatus('SVG to 3D conversion failed');
    }
  }, [isOpen, pendingSvgAsset, markObject, selectObject]);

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
    const exporter = new GLTFExporter();
    const timelineAnimations = buildAnimationClips(scene);
    const importedAnimations = Array.from(animationMixersRef.current.values()).flatMap((entry) => entry.clips);
    const animations = [...timelineAnimations, ...importedAnimations];
    try {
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
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'GLB export failed.');
      setStatus('Export failed');
    }
  }, []);

  const stopPathTracing = useCallback(() => {
    const active = pathTracerRef.current;
    if (!active) return;
    pathTracerRef.current = null;
    try { active.controls.dispose(); } catch { /* Already disposed. */ }
    try { active.tracer.dispose(); } catch { /* GPU device may already be lost. */ }
    try { active.renderer.dispose(); } catch { /* GPU device may already be lost. */ }
    active.restoreMaterials.forEach((material, mesh) => { mesh.material = material; });
    active.convertedMaterials.forEach((material) => material.dispose());
    if (active.canvas.parentElement) active.canvas.parentElement.removeChild(active.canvas);
    if (rendererRef.current) rendererRef.current.domElement.style.display = 'block';
    if (orbitRef.current) orbitRef.current.enabled = true;
    active.hiddenObjects.forEach((visible, object) => { object.visible = visible; });
    setIsPathTracing(false);
    setPathTraceSamples(0);
    setStatus('Real-time viewport restored');
  }, []);

  const startPathTracing = useCallback(async () => {
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const mount = mountRef.current;
    const webglRenderer = rendererRef.current;
    if (!scene || !camera || !mount || !webglRenderer || pathTracerRef.current) return;
    setError('');
    setStatus('Initialising WebGPU path tracing...');
    setIsPlaying(false);
    let gpuRenderer: any = null;
    let tracer: any = null;
    let controls: OrbitControls | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let hiddenObjects = new Map<THREE.Object3D, boolean>();
    const restoreMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const convertedMaterials = new Set<THREE.Material>();
    const toPathTraceMaterial = (material: THREE.Material): THREE.Material => {
      const source = material as THREE.Material & {
        color?: THREE.Color; map?: THREE.Texture | null; alphaMap?: THREE.Texture | null;
        emissive?: THREE.Color; emissiveMap?: THREE.Texture | null;
        roughness?: number; metalness?: number; opacity?: number; transparent?: boolean;
        side?: THREE.Side; vertexColors?: boolean; alphaTest?: number;
      };
      if ((material as THREE.MeshStandardMaterial).isMeshStandardMaterial ||
          (material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) return material;
      const proxy = new THREE.MeshStandardMaterial({
        color: source.color?.isColor ? source.color.clone() : new THREE.Color('#B8C3D2'),
        map: source.map ?? null,
        alphaMap: source.alphaMap ?? null,
        emissive: source.emissive?.isColor ? source.emissive.clone() : new THREE.Color('#000000'),
        emissiveMap: source.emissiveMap ?? null,
        roughness: typeof source.roughness === 'number' ? source.roughness : 0.62,
        metalness: typeof source.metalness === 'number' ? source.metalness : 0,
        opacity: typeof source.opacity === 'number' ? source.opacity : 1,
        transparent: Boolean(source.transparent),
        alphaTest: typeof source.alphaTest === 'number' ? source.alphaTest : 0,
        side: source.side ?? THREE.FrontSide,
        vertexColors: Boolean(source.vertexColors),
      });
      proxy.name = material.name ? material.name + ' · Path Trace PBR Proxy' : 'Path Trace PBR Proxy';
      convertedMaterials.add(proxy);
      return proxy;
    };
    try {
      const [{ WebGPURenderer }, { WebGPUPathTracer }] = await Promise.all([
        import('three/webgpu'), import('three-gpu-pathtracer/webgpu'),
      ]);
      canvas = document.createElement('canvas');
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.outline = 'none';
      gpuRenderer = new WebGPURenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
      gpuRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
      gpuRenderer.setSize(Math.max(1, mount.clientWidth), Math.max(1, mount.clientHeight), false);
      await gpuRenderer.init();
      hiddenObjects = new Map<THREE.Object3D, boolean>();
      scene.traverse((object) => {
        const renderable = object as THREE.Mesh;
        if (!renderable.isMesh) {
          if (object.type === 'Points' || object.type === 'LineSegments' || object.type === 'Line') {
            hiddenObjects.set(object, object.visible);
            object.visible = false;
          }
          return;
        }
        const materials = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
        const unsupported = materials.some((material) =>
          !(material as THREE.MeshStandardMaterial).isMeshStandardMaterial &&
          !(material as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial
        );
        if (unsupported) {
          restoreMaterials.set(renderable, renderable.material);
          renderable.material = Array.isArray(renderable.material)
            ? renderable.material.map(toPathTraceMaterial)
            : toPathTraceMaterial(renderable.material);
        }
      });
      tracer = new WebGPUPathTracer(gpuRenderer);
      tracer.maxBounces = 8;
      tracer.maxSamples = 128;
      tracer.frameBudget = 85000;
      tracer.setScene(scene, camera);
      controls = new OrbitControls(camera, canvas);
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.addEventListener('change', () => tracer.updateCamera());
      webglRenderer.domElement.style.display = 'none';
      mount.appendChild(canvas);
      if (orbitRef.current) orbitRef.current.enabled = false;
      pathTracerRef.current = { renderer: gpuRenderer, tracer, controls, canvas, hiddenObjects, restoreMaterials, convertedMaterials };
      setIsPathTracing(true);
      setPathTraceSamples(0);
      setStatus('Path tracing running · multi-bounce GI · custom mesh materials mapped to PBR proxies');
    } catch (cause) {
      setError(cause instanceof Error ? 'Path tracing could not start: ' + cause.message : 'Path tracing requires a WebGPU-compatible graphics device.');
      setStatus('Real-time rendering remains active');
      try { controls?.dispose(); } catch { /* Ignore partial controls setup. */ }
      try { tracer?.dispose(); } catch { /* Ignore partial tracer setup. */ }
      try { gpuRenderer?.dispose(); } catch { /* Ignore partial renderer setup. */ }
      if (canvas?.parentElement) canvas.parentElement.removeChild(canvas);
      restoreMaterials.forEach((material, mesh) => { mesh.material = material; });
      convertedMaterials.forEach((material) => material.dispose());
      hiddenObjects.forEach((visible, object) => { object.visible = visible; });
      webglRenderer.domElement.style.display = 'block';
    }
  }, []);

  const stopPhysics = useCallback(() => {
    physicsInitTokenRef.current += 1;
    physicsStartingRef.current = false;
    if (physicsFrameRef.current !== null) cancelAnimationFrame(physicsFrameRef.current);
    physicsFrameRef.current = null;
    physicsBodiesRef.current.clear();
    physicsWorldRef.current?.free();
    physicsWorldRef.current = null;
    setPhysicsActive(false);
    setStatus('Physics simulation stopped');
  }, []);
  stopPhysicsRef.current = stopPhysics;

  const startPhysics = useCallback(async () => {
    if (physicsStartingRef.current) return;
    if (physicsWorldRef.current) { stopPhysics(); return; }
    const scene = sceneRef.current;
    if (!scene) return;
    const initToken = ++physicsInitTokenRef.current;
    physicsStartingRef.current = true;
    try {
      setError('');
      setStatus('Initializing Rapier 3D physics...');
      await RAPIER.init();
      if (initToken !== physicsInitTokenRef.current || sceneRef.current !== scene) return;

      const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      world.createCollider(RAPIER.ColliderDesc.cuboid(100, 0.05, 100).setTranslation(0, -1, 0));
      const bodies = new Map<THREE.Object3D, { body: RAPIER.RigidBody; localCenter: THREE.Vector3 }>();
      scene.updateMatrixWorld(true);
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || !mesh.visible) return;

        let ancestor = mesh.parent;
        let excludedByAncestor = false;
        while (ancestor && ancestor !== scene) {
          if (!ancestor.visible || ancestor.userData.kinetixStudioHelper || ancestor.userData.kinetixSimulation
            || ancestor.userData.kinetixVolumeRig || ancestor.userData.kinetixParticleEmitter) {
            excludedByAncestor = true;
            break;
          }
          ancestor = ancestor.parent;
        }
        if (excludedByAncestor || object.userData.kinetixStudioHelper
          || object.userData.kinetixSimulation || object.userData.kinetixVolumeRig
          || object.userData.kinetixParticleEmitter) return;

        if (!mesh.matrixAutoUpdate) {
          mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
          mesh.matrixAutoUpdate = true;
        }
        mesh.updateWorldMatrix(true, false);
        mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox;
        if (!bounds) return;
        const localCenter = bounds.getCenter(new THREE.Vector3());
        const localSize = bounds.getSize(new THREE.Vector3());
        if (localSize.lengthSq() < 1e-8) return;
        const worldScale = mesh.getWorldScale(new THREE.Vector3());
        const half = localSize.multiply(worldScale).multiplyScalar(0.5);
        const halfX = Math.max(0.025, Math.abs(half.x));
        const halfY = Math.max(0.025, Math.abs(half.y));
        const halfZ = Math.max(0.025, Math.abs(half.z));
        const worldCenter = mesh.localToWorld(localCenter.clone());
        const rotation = mesh.getWorldQuaternion(new THREE.Quaternion());
        const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(worldCenter.x, worldCenter.y, worldCenter.z)
          .setRotation({ x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w })
          .setLinearDamping(0.08)
          .setAngularDamping(0.12)
          .setCcdEnabled(true);
        const body = world.createRigidBody(bodyDesc);
        world.createCollider(RAPIER.ColliderDesc.cuboid(halfX, halfY, halfZ).setFriction(0.65).setRestitution(0.08), body);
        bodies.set(mesh, { body, localCenter });
      });

      if (initToken !== physicsInitTokenRef.current || sceneRef.current !== scene) {
        world.free();
        return;
      }
      if (bodies.size === 0) {
        world.free();
        setError('Add a visible mesh or import a 3D model before starting physics.');
        setStatus('No physics-ready mesh objects found');
        return;
      }

      physicsWorldRef.current = world;
      physicsBodiesRef.current = bodies;
      let previousTime = 0;
      let accumulator = 0;
      const fixedStep = 1 / 60;
      const tick = (now: number) => {
        if (physicsWorldRef.current !== world || sceneRef.current !== scene) return;
        const delta = previousTime ? Math.min(0.05, (now - previousTime) / 1000) : fixedStep;
        previousTime = now;
        accumulator += delta;
        while (accumulator >= fixedStep) {
          world.step();
          accumulator -= fixedStep;
        }
        bodies.forEach(({ body: rigidBody, localCenter }, object) => {
          const translation = rigidBody.translation();
          const rotationData = rigidBody.rotation();
          const worldRotation = new THREE.Quaternion(rotationData.x, rotationData.y, rotationData.z, rotationData.w).normalize();
          const worldCenter = new THREE.Vector3(translation.x, translation.y, translation.z);
          const worldScale = object.getWorldScale(new THREE.Vector3());
          const worldOrigin = worldCenter.sub(localCenter.clone().multiply(worldScale).applyQuaternion(worldRotation));
          const parent = object.parent;
          if (parent) {
            parent.updateWorldMatrix(true, false);
            object.position.copy(parent.worldToLocal(worldOrigin));
            const parentWorldRotation = parent.getWorldQuaternion(new THREE.Quaternion());
            object.quaternion.copy(parentWorldRotation.invert().multiply(worldRotation));
          } else {
            object.position.copy(worldOrigin);
            object.quaternion.copy(worldRotation);
          }
          object.updateMatrixWorld(true);
        });
        if (now - lastUiRef.current > 80) {
          lastUiRef.current = now;
          refreshScene();
        }
        physicsFrameRef.current = requestAnimationFrame(tick);
      };
      setPhysicsActive(true);
      setStatus('Rapier rigid-body simulation running · ' + bodies.size + ' bodies');
      physicsFrameRef.current = requestAnimationFrame(tick);
    } catch (cause) {
      if (initToken !== physicsInitTokenRef.current || sceneRef.current !== scene) return;
      stopPhysics();
      setError(cause instanceof Error ? 'Physics initialization failed: ' + cause.message : 'Physics engine could not start.');
    } finally {
      if (initToken === physicsInitTokenRef.current) physicsStartingRef.current = false;
    }
  }, [refreshScene, stopPhysics]);

  useEffect(() => () => {
    physicsInitTokenRef.current += 1;
    physicsStartingRef.current = false;
    if (physicsFrameRef.current !== null) cancelAnimationFrame(physicsFrameRef.current);
    physicsFrameRef.current = null;
    physicsBodiesRef.current.clear();
    physicsWorldRef.current?.free();
    physicsWorldRef.current = null;
  }, []);

  useEffect(() => {
    if (isOpen) return;
    if (physicsWorldRef.current || physicsStartingRef.current) stopPhysics();
    playingRef.current = false;
    setIsPlaying(false);
    setPhysicsActive(false);
    setIsPathTracing(false);
    setPathTraceSamples(0);
    setSculptMode(false);
    setHairGroomMode(false);
    setMaskMode(false);
    setShowAddMenu(false);
    setShowProceduralGraph(false);
    setCurveEditorOpen(false);
    setShowPolyHavenLibrary(false);
    selectObject(null);
  }, [isOpen, selectObject, stopPhysics]);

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

  const applyHairGroomAtPointer = useCallback((clientX: number, clientY: number) => {
    const mount = mountRef.current;
    const camera = cameraRef.current;
    const selected = selectedRef.current;
    const groom = selected?.userData.kinetixHairGroom as HairGroomController | undefined;
    if (!mount || !camera || !selected || !groom) return;
    const rect = mount.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerRef.current.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycasterRef.current.setFromCamera(pointerRef.current, camera);
    selected.updateWorldMatrix(true, true);
    const hit = raycasterRef.current.intersectObject(selected, true).find((entry) => entry.object.visible);
    if (!hit) return;
    const localPoint = selected.worldToLocal(hit.point.clone());
    const previous = previousHairGroomPointRef.current;
    const direction = previous ? localPoint.clone().sub(previous) : new THREE.Vector3(0, 0, -1);
    const changed = groom.applyBrush(localPoint, direction, hairGroomRadius, hairGroomStrength, hairGroomTool);
    previousHairGroomPointRef.current = localPoint;
    if (changed > 0) {
      setStatus(`Hair groom · ${hairGroomTool} · ${changed.toLocaleString()} guide points · ${groom.guideCount} physical guides`);
    }
  }, [hairGroomRadius, hairGroomStrength, hairGroomTool]);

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

  const updateSelectedTextGeometry = useCallback((patch: Partial<StudioTextSettings>) => {
    const object = selectedRef.current as THREE.Mesh | null;
    const current = object?.userData.kinetixTextSettings as StudioTextSettings | undefined;
    if (!object?.isMesh || !current) return;
    const next = { ...current, ...patch };
    let geometry = next.fontData
      ? createOpenTypeTextGeometry(next.text, next.fontData, {
          fontSize: next.size, depth: next.depth, bevelSize: next.bevelSize,
          bevelSegments: next.bevelSegments, lineHeight: next.size * 1.18,
        })
      : null;
    if (!geometry) {
      if (next.fontData) {
        setError('This font does not contain all characters in the text. The previous mesh has been kept.');
        return;
      }
      if (!fontRef.current) {
        setError('The default 3D font has not loaded. Create a new text object first.');
        return;
      }
      geometry = new TextGeometry(next.text || ' ', {
        font: fontRef.current, size: next.size, depth: next.depth, curveSegments: 12,
        bevelEnabled: next.bevelSize > 0, bevelThickness: Math.min(next.depth * 0.35, next.bevelSize * 0.8),
        bevelSize: next.bevelSize, bevelSegments: next.bevelSegments,
      });
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      if (bounds) geometry.translate(-(bounds.min.x + bounds.max.x) * 0.5, -(bounds.min.y + bounds.max.y) * 0.5, -bounds.min.z);
    }
    const previous = object.geometry;
    object.geometry = geometry;
    object.userData.kinetixTextSettings = next;
    previous.dispose();
    object.updateMatrixWorld(true);
    if (selectionHelperRef.current) selectionHelperRef.current.update();
    setError('');
    setStatus('3D text geometry rebuilt · mesh remains sculptable');
    refreshScene();
  }, [refreshScene]);

  const importStudioTextFont = useCallback(async (file: File) => {
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error('Font files must be 12 MB or smaller.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 0x8000)));
      }
      const extension = file.name.toLowerCase().split('.').pop();
      if (!['ttf', 'otf', 'woff'].includes(extension ?? '')) throw new Error('Choose a TTF, OTF or WOFF font file.');
      const mime = extension === 'woff' ? 'font/woff' : extension === 'otf' ? 'font/otf' : 'font/ttf';
      const data = `data:${mime};base64,${btoa(binary)}`;
      const parsedName = getOpenTypeFontName(data);
      const family = `Kinetix3D_${parsedName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${file.size}`;
      if (typeof FontFace !== 'undefined' && document.fonts) {
        const face = await new FontFace(family, `url(${data})`).load();
        document.fonts.add(face);
      }
      custom3DFontRef.current = { data, family, fileName: file.name };
      const selected = selectedRef.current as THREE.Mesh | null;
      if (selected?.userData.kinetixTextSettings) {
        updateSelectedTextGeometry({ fontData: data, fontFamily: family });
      }
      setError('');
      setStatus(`Font imported · ${file.name} · subsequent text uses real vector outlines`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not import this font file.');
    }
  }, [updateSelectedTextGeometry]);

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

  const selectedMesh = inspector?.kind === 'mesh' || inspector?.kind === 'model' || inspector?.kind === 'text';
  const selectedTextSettings = selectedRef.current?.userData.kinetixTextSettings as StudioTextSettings | undefined;
  const selectedVolumeEmitter = selectedRef.current?.userData.kinetixParticleEmitter ? selectedRef.current : null;
  const selectedVolumeSettings = (selectedVolumeEmitter?.userData.kinetixVolumeSettings as VolumeEmitterSettings | undefined) ?? null;
  const selectedVolumeBackend = (selectedVolumeEmitter?.userData.kinetixVolumeRig as VolumeFluidRig | undefined)?.backend ?? 'CPU stable-fluids';
  const updateVolumeEmitterSetting = (field: keyof VolumeEmitterSettings, value: number | VolumeEmitterMode) => {
    if (!selectedVolumeEmitter || !selectedVolumeSettings) return;
    const next = { ...selectedVolumeSettings, [field]: value } as VolumeEmitterSettings;
    selectedVolumeEmitter.userData.kinetixVolumeSettings = next;
    const rig = selectedVolumeEmitter.userData.kinetixVolumeRig as VolumeFluidRig | undefined;
    if (rig) {
      Object.assign(rig.settings, next);
      rig.step(0);
    }
    if (field === 'mode') {
      const label = value === 'fire' ? '3D Fire Volume' : value === 'smoke' ? '3D Smoke Volume' : '3D Explosion Burst';
      selectedVolumeEmitter.name = label;
    }
    refreshScene();
  };
  const selectedSimulation = selectedRef.current?.userData.kinetixSimulation as SceneSimulationRig | undefined;
  const selectedHairGroom = selectedRef.current?.userData.kinetixHairGroom as HairGroomController | undefined;
  const updateSimulationSetting = (field: keyof SceneSimulationRig['settings'], value: number) => {
    if (!selectedSimulation) return;
    selectedSimulation.settings[field] = value;
    refreshScene();
  };
  const selectedPrimitive = inspector?.geometryKind !== null && inspector?.geometryKind !== undefined;
  const isLight = inspector?.kind === 'light';
  const selectedThreeLight = selectedRef.current as (THREE.Light & {
    isSpotLight?: boolean;
    isPointLight?: boolean;
    isRectAreaLight?: boolean;
    isHemisphereLight?: boolean;
    castShadow?: boolean;
    shadow?: {
      bias: number;
      normalBias: number;
      radius: number;
      intensity: number;
      mapSize: { width: number; height: number; set(width: number, height: number): void };
      map?: { dispose(): void } | null;
    };
    angle?: number;
    penumbra?: number;
    distance?: number;
    decay?: number;
    width?: number;
    height?: number;
    groundColor?: THREE.Color;
  }) | null;
  const selectedAreaShadowProxies = (selectedThreeLight?.userData.kinetixShadowProxies as THREE.SpotLight[] | undefined) ?? [];
  const shadowControlType = {} as THREE.Light & {
    castShadow: boolean;
    shadow: {
      bias: number;
      normalBias: number;
      radius: number;
      intensity: number;
      mapSize: { width: number; height: number; set(width: number, height: number): void };
      map?: { dispose(): void } | null;
    };
  };
  const selectedShadowLights = selectedThreeLight?.isRectAreaLight
    ? selectedAreaShadowProxies as typeof shadowControlType[]
    : selectedThreeLight?.shadow
      ? [selectedThreeLight as unknown as typeof shadowControlType]
      : [];
  const selectedShadowLight = selectedShadowLights[0] ?? null;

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
      <header className={'flex h-12 shrink-0 items-center justify-between border-b border-[#263242] bg-[#101720] px-3' + (typeof window !== 'undefined' && window.kinetixDesktop ? ' pr-[156px]' : '')}>
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            data-testid="close-3d-studio"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            }}
            title="Close 3D Studio and return to Kinetix"
            aria-label="Close 3D Studio and return to Kinetix Editor"
            className="flex shrink-0 items-center gap-1.5 rounded border border-[#3B506B] bg-[#17263A] px-2.5 py-1.5 text-[10px] font-semibold text-[#C8DCF5] hover:border-[#6595C8] hover:bg-[#203B58] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7CB7F3]"
          >
            <X className="h-3.5 w-3.5" />
            <span>Back to Editor</span>
          </button>
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#405777] bg-[#17263A] text-[#9CC7FF]"><Cuboid className="h-4 w-4" /></div>
          <div className="min-w-0">
            <div className="text-xs font-semibold tracking-wide">KINETIX 3D STUDIO</div>
            <div className="text-[9px] text-[#7E91AA]">Real-time mesh workspace · PBR · GLB</div>
          </div>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-1.5 overflow-x-auto [&>*]:shrink-0">
          <button type="button" onClick={() => setShowProceduralGraph(true)} className="flex items-center gap-1.5 rounded border border-[#3C5A79] bg-[#182A3D] px-2.5 py-1.5 text-[11px] text-[#D6E7FA] hover:bg-[#243F5B]"><GitBranch className="h-3.5 w-3.5" />Procedural Nodes</button>
          <button type="button" onClick={() => isPathTracing ? stopPathTracing() : void startPathTracing()} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (isPathTracing ? 'border-[#A7794E] bg-[#3A2A1C] text-[#FFE1B6]' : 'border-[#5D4F83] bg-[#211C35] text-[#D8D0FF] hover:bg-[#30264D]')}><Sparkles className="h-3.5 w-3.5" />{isPathTracing ? 'Stop Path Trace' : 'Path Trace'}</button>
          <button type="button" onClick={() => textFontInputRef.current?.click()} className="flex items-center gap-1.5 rounded border border-[#34445A] px-2.5 py-1.5 text-[11px] text-[#C9D8EA] hover:bg-[#202D3D]" title={custom3DFontRef.current?.fileName ?? 'Import a TTF, OTF or WOFF font for editable 3D text'}><Type className="h-3.5 w-3.5" />{custom3DFontRef.current ? 'Replace Text Font' : 'Import Text Font'}</button>
          <input ref={textFontInputRef} type="file" accept=".ttf,.otf,.woff,font/ttf,font/otf,font/woff" className="hidden" onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = '';
            if (file) void importStudioTextFont(file);
          }} />
          <button type="button" onClick={() => void importAlembic()} className="flex items-center gap-1.5 rounded border border-[#34445A] px-2.5 py-1.5 text-[11px] text-[#C9D8EA] hover:bg-[#202D3D]"><Upload className="h-3.5 w-3.5" />Import ABC</button>
          <button type="button" onClick={() => void startPhysics()} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (physicsActive ? 'border-[#9A5A5A] bg-[#351D24] text-[#FFD0D0]' : 'border-[#3B7961] bg-[#173329] text-[#C6F2DF] hover:bg-[#204A3A]')}><Activity className="h-3.5 w-3.5" />{physicsActive ? 'Stop Physics' : 'Simulate Physics'}</button>
          <span className="rounded border border-[#3B4A61] bg-[#121D29] px-2 py-1 text-[9px] text-[#9FB2CA]">{isPathTracing ? 'Path samples ' + pathTraceSamples : motionBlurEnabled ? '3D shutter blur ON' : 'Real-time PBR'}</span>
          <button type="button" onClick={() => {
            const next = !sculptMode;
            setMaskMode(false);
            setHairGroomMode(false);
            setSculptMode(next);
            previousSculptPointRef.current = null;
            if (next) transformRef.current?.detach();
            else if (selectedRef.current) transformRef.current?.attach(selectedRef.current);
          }} disabled={!selectedId} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (sculptMode ? 'border-[#A7794E] bg-[#3A2A1C] text-[#FFE1B6]' : 'border-[#34445A] text-[#C9D8EA] hover:bg-[#202D3D]') + ' disabled:opacity-40'}><Brush className="h-3.5 w-3.5" />{sculptMode ? 'Exit Sculpt' : 'Sculpt'}</button>
          <button type="button" onClick={() => {
            setMaskMode(false);
            setSculptMode(false);
            const next = !hairGroomMode;
            setHairGroomMode(next);
            hairGroomDragRef.current = false;
            previousHairGroomPointRef.current = null;
            if (next) transformRef.current?.detach();
            else if (selectedRef.current) transformRef.current?.attach(selectedRef.current);
          }} disabled={!selectedHairGroom} title="Comb, curl, lengthen or cut editable hair guides" className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (hairGroomMode ? 'border-[#4C8C78] bg-[#17372F] text-[#C5F3E5]' : 'border-[#34445A] text-[#C9D8EA] hover:bg-[#202D3D]') + ' disabled:opacity-40'}><Waves className="h-3.5 w-3.5" />{hairGroomMode ? 'Exit Groom' : 'Groom Hair'}</button>
          <button type="button" onClick={() => {
            const next = !maskMode;
            setMaskMode(next);
            setSculptMode(false);
            setHairGroomMode(false);
            maskDragRef.current = false;
            maskShapeStartRef.current = null;
            maskShapePointsRef.current = [];
            if (next) transformRef.current?.detach();
            else if (selectedRef.current) transformRef.current?.attach(selectedRef.current);
          }} disabled={!selectedId} className={'flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] ' + (maskMode ? 'border-[#A34E58] bg-[#3C2028] text-[#FFD9DE]' : 'border-[#34445A] text-[#C9D8EA] hover:bg-[#202D3D]') + ' disabled:opacity-40'}><Brush className="h-3.5 w-3.5" />{maskMode ? 'Exit Mask' : 'Mask'}</button>
          <button type="button" onClick={subdivideSelectedMesh} disabled={!selectedId} title="Add one subdivision level to selected mesh" className="rounded border border-[#34445A] px-2.5 py-1.5 text-[11px] text-[#C9D8EA] hover:bg-[#202D3D] disabled:opacity-40">Subdivide</button>
          <div className="flex items-center gap-1 rounded border border-[#34445A] bg-[#121D29] px-1 py-0.5">
            <button type="button" onClick={() => changeSculptLevel(-1)} disabled={!selectedId || sculptLevelInfo.current <= 0} className="rounded px-1.5 py-1 text-[10px] text-[#B8C9DC] hover:bg-[#26384C] disabled:opacity-35">−</button>
            <span className="min-w-[48px] text-center font-mono text-[9px] text-[#A9BED5]">LOD {sculptLevelInfo.current + 1}/{sculptLevelInfo.count}</span>
            <button type="button" onClick={() => changeSculptLevel(1)} disabled={!selectedId || sculptLevelInfo.current >= sculptLevelInfo.count - 1} className="rounded px-1.5 py-1 text-[10px] text-[#B8C9DC] hover:bg-[#26384C] disabled:opacity-35">+</button>
          </div>
          {hairGroomMode && <>
            <select aria-label="Hair grooming brush" value={hairGroomTool} onChange={(event) => setHairGroomTool(event.target.value as HairGroomBrushMode)} className="max-w-[100px] rounded border border-[#3B7467] bg-[#142B26] px-2 py-1.5 text-[10px] text-[#CBF2E5]">
              <option value="comb">Comb Guides</option><option value="length">Lengthen / Shape</option><option value="curl">Curl / Wave</option><option value="cut">Cut / Trim</option>
            </select>
            <label className="flex items-center gap-1 text-[9px] text-[#BCE5D8]">Radius <input aria-label="Hair groom brush radius" type="range" min="0.08" max="1.4" step="0.02" value={hairGroomRadius} onChange={(event) => setHairGroomRadius(Number(event.target.value))} className="w-14 accent-[#68BFA0]" /></label>
            <label className="flex items-center gap-1 text-[9px] text-[#BCE5D8]">Strength <input aria-label="Hair groom brush strength" type="range" min="0.05" max="1" step="0.01" value={hairGroomStrength} onChange={(event) => setHairGroomStrength(Number(event.target.value))} className="w-14 accent-[#68BFA0]" /></label>
          </>}
          {sculptMode && <>
            <select value={sculptBrushMode} onChange={(event) => setSculptBrushMode(event.target.value as SculptBrushMode)} className="max-w-[105px] rounded border border-[#5E4B35] bg-[#251D15] px-2 py-1.5 text-[10px] text-[#F4D8B2]">
              <option value="inflate">Inflate</option><option value="deflate">Deflate</option><option value="smooth">Smooth</option><option value="flatten">Flatten</option><option value="grab">Grab</option>
            </select>
            <label className="flex items-center gap-1 text-[9px] text-[#D6C0A1]">Size <input aria-label="Sculpt brush size" type="range" min="0.05" max="2" step="0.05" value={sculptRadius} onChange={(event) => setSculptRadius(Number(event.target.value))} className="w-14 accent-[#D49A5A]" /></label>
            <label className="flex items-center gap-1 text-[9px] text-[#D6C0A1]">Strength <input aria-label="Sculpt brush strength" type="range" min="0.01" max="1" step="0.01" value={sculptStrength} onChange={(event) => setSculptStrength(Number(event.target.value))} className="w-14 accent-[#D49A5A]" /></label>
          </>}
          <button type="button" onClick={() => setShowPolyHavenLibrary(true)} className="flex items-center gap-1.5 rounded border border-[#416A91] bg-[#172B40] px-2.5 py-1.5 text-[11px] font-medium text-[#D5E9FF] hover:bg-[#203C59]" title="Browse and import individual models from the 500-model Poly Haven CC0 collection"><LibraryBig className="h-3.5 w-3.5" />3D Asset Library</button>
          <button type="button" onClick={() => fileInputRef.current?.click()} className="flex items-center gap-1.5 rounded border border-[#34445A] px-2.5 py-1.5 text-[11px] text-[#C9D8EA] hover:bg-[#202D3D]" title="Import one or multiple GLB, glTF, OBJ or FBX files; Poly Haven CC0 models are supported"><Upload className="h-3.5 w-3.5" />Import 3D Models</button>
          <span className="hidden xl:inline text-[9px] text-[#7F9BBA]" title="CC0 high-fidelity model source">Powered by Poly Haven · CC0</span>
          <button type="button" onClick={exportSceneObj} className="rounded border border-[#34445A] px-2 py-1.5 text-[10px] text-[#C9D8EA] hover:bg-[#202D3D]">OBJ</button>
          <button type="button" onClick={exportScene} className="flex items-center gap-1.5 rounded border border-[#4776A9] bg-[#1A3554] px-2.5 py-1.5 text-[11px] font-semibold text-[#DCEBFF] hover:bg-[#24476D]"><Download className="h-3.5 w-3.5" />Export GLB</button>
          <input ref={fileInputRef} type="file" multiple accept=".glb,.gltf,.obj,.fbx,.usd,.usda,.usdc,.usdz,.k4dscene.json,.bin,.mtl,.png,.jpg,.jpeg,.webp,.avif,.hdr,.exr" className="hidden" onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length > 100) {
              setError('Import up to 100 3D files at a time, including companion .bin, .mtl and texture files.');
              return;
            }
            const modelFiles = files.filter((file) =>
              /\.(glb|gltf|obj|fbx|usd|usda|usdc|usdz)$/i.test(file.name) || file.name.toLowerCase().endsWith('.k4dscene.json')
            );
            if (modelFiles.length === 0) {
              setError('Select a supported 3D model or scene file. Companion .bin, .mtl and texture files are loaded with their model.');
              return;
            }
            for (const file of modelFiles) void importModel(file, files);
          }} />
        </div>
      </header>

      {showPolyHavenLibrary && (
        <div className="absolute inset-x-0 top-12 bottom-[116px] z-[135] flex justify-end bg-black/45" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !polyHavenLoadingId) setShowPolyHavenLibrary(false);
        }}>
          <section className="flex h-full w-full max-w-[760px] flex-col border-l border-[#31435A] bg-[#0D151F] shadow-2xl" aria-label="Poly Haven 3D Asset Library">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#26364A] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#42648A] bg-[#172D43] text-[#9CCBFF]"><LibraryBig className="h-4 w-4" /></div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#E7F1FD]">Poly Haven 3D Library</div>
                  <div className="text-[10px] text-[#8196B0]">500 CC0 models · Import one model at a time</div>
                </div>
              </div>
              <button type="button" onClick={() => setShowPolyHavenLibrary(false)} disabled={Boolean(polyHavenLoadingId)} className="rounded p-2 text-[#A9BBD0] hover:bg-[#26364A] disabled:opacity-40" aria-label="Close asset library"><X className="h-4 w-4" /></button>
            </div>
            <div className="grid shrink-0 grid-cols-1 gap-2 border-b border-[#26364A] p-3 sm:grid-cols-[1fr_190px]">
              <label className="relative block">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#7D94B0]" />
                <input type="search" value={polyHavenSearch} onChange={(event) => { setPolyHavenSearch(event.target.value); setPolyHavenPage(0); }} placeholder="Search 500 models, tags, categories…" className="w-full rounded-md border border-[#344A63] bg-[#111D2A] py-2 pl-8 pr-3 text-xs text-[#E2ECF8] outline-none placeholder:text-[#71849A] focus:border-[#659DDE]" />
              </label>
              <select value={polyHavenCategory} onChange={(event) => { setPolyHavenCategory(event.target.value); setPolyHavenPage(0); }} className="rounded-md border border-[#344A63] bg-[#111D2A] px-2.5 py-2 text-xs text-[#D6E4F4] outline-none focus:border-[#659DDE]">
                {polyHavenCategories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              {polyHavenLoading && (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                  <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#38516D] border-t-[#8FC1FF]" />
                  <span className="text-xs text-[#B9C9DD]">Loading model catalogue…</span>
                </div>
              )}
              {!polyHavenLoading && polyHavenManifestError && (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                  <div className="text-sm font-semibold text-[#F0C2C2]">Could not load model catalogue</div>
                  <p className="max-w-md text-xs leading-5 text-[#9DADBF]">{polyHavenManifestError}</p>
                  <button type="button" onClick={() => { setPolyHavenManifestError(''); setPolyHavenRetry((value) => value + 1); }} className="rounded-md border border-[#47698E] bg-[#172D43] px-3 py-2 text-xs text-[#D8E9FA] hover:bg-[#203C59]">Retry</button>
                </div>
              )}
              {!polyHavenLoading && !polyHavenManifestError && polyHavenModels.length > 0 && (
                <>
                  <div className="flex shrink-0 items-center justify-between px-4 py-2 text-[10px] text-[#879CB5]">
                    <span>{filteredPolyHavenModels.length.toLocaleString()} models found</span>
                    <span>Page {safePolyHavenPage + 1} / {polyHavenPageCount}</span>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                    {visiblePolyHavenModels.length === 0 ? (
                      <div className="py-16 text-center text-xs text-[#8FA1B6]">No models match this search.</div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {visiblePolyHavenModels.map((model) => (
                          <article key={model.id} className="flex min-w-0 overflow-hidden rounded-lg border border-[#293B51] bg-[#121E2B]">
                            <div className="relative h-[116px] w-[116px] shrink-0 overflow-hidden bg-[#1A2735]">
                              {model.thumbnailUrl ? <img src={model.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-[#57708D]"><Cuboid className="h-8 w-8" /></div>}
                              <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[8px] text-white">CC0</span>
                            </div>
                            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 p-2.5">
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-[#E2ECF8]" title={model.name}>{model.name}</div>
                                <div className="mt-1 truncate text-[10px] text-[#91A6BE]">{model.category}</div>
                                <div className="mt-1 text-[9px] text-[#738BA5]">{model.polycount ? model.polycount.toLocaleString() + ' polygons' : '3D model'} · {(model.bytes / 1024 / 1024).toFixed(1)} MB</div>
                              </div>
                              <button type="button" onClick={() => importPolyHavenModel(model)} disabled={Boolean(polyHavenLoadingId)} className="flex items-center justify-center gap-1.5 rounded border border-[#416C99] bg-[#1A3857] px-2 py-1.5 text-[10px] font-semibold text-[#DCEBFA] hover:bg-[#244A70] disabled:cursor-not-allowed disabled:opacity-40">
                                {polyHavenLoadingId === model.id ? <><CloudDownload className="h-3 w-3 animate-pulse" />{polyHavenProgress ? polyHavenProgress + '%' : 'Loading…'}</> : <><CloudDownload className="h-3 w-3" />Import to Scene</>}
                              </button>
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[#26364A] px-3 py-2.5">
                    <div className="text-[9px] text-[#7F93AA]">Powered by Poly Haven · CC0-1.0</div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" disabled={safePolyHavenPage === 0 || Boolean(polyHavenLoadingId)} onClick={() => setPolyHavenPage((page) => Math.max(0, page - 1))} className="rounded border border-[#344A63] px-2.5 py-1.5 text-[10px] text-[#C4D4E7] hover:bg-[#213449] disabled:opacity-35">Previous</button>
                      <button type="button" disabled={safePolyHavenPage >= polyHavenPageCount - 1 || Boolean(polyHavenLoadingId)} onClick={() => setPolyHavenPage((page) => Math.min(polyHavenPageCount - 1, page + 1))} className="rounded border border-[#416C99] bg-[#19344F] px-2.5 py-1.5 text-[10px] text-[#DCEBFA] hover:bg-[#244A70] disabled:opacity-35">Next</button>
                    </div>
                  </div>
                </>
              )}
            </div>
            {polyHavenLoadingId && (
              <div className="shrink-0 border-t border-[#26364A] bg-[#111D2A] px-4 py-2">
                <div className="flex items-center justify-between gap-2 text-[10px] text-[#B9C9DD]">
                  <span className="truncate">Downloading selected GLB model…</span><span className="font-mono">{polyHavenProgress || '…'}{polyHavenProgress ? '%' : ''}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#26364A]"><div className="h-full rounded-full bg-[#78B5F5] transition-all" style={{ width: polyHavenProgress + '%' }} /></div>
              </div>
            )}
            <div className="shrink-0 border-t border-[#26364A] px-4 py-2 text-[9px] leading-4 text-[#7489A2]">
              Models are downloaded individually when selected. They are not all loaded into RAM or bundled into the installer.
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
                <option value="lasso">Lasso</option>
                <option value="ellipse">Circle / Ellipse</option>
                <option value="curve">Curve (closed path)</option>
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
              <option value="cavity">Cavity Mask</option><option value="curvature">Edge / Curvature</option><option value="ambient-occlusion">Ambient Occlusion (approx.)</option><option value="topology">Topology / Valence</option><option value="normal">Normal / Slope</option><option value="noise">Noise / Alpha Pattern</option><option value="attribute">Attribute / Vertex Color</option><option value="field">Radial Field Mask</option>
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
                  : entry.kind === 'volume' ? <Activity className="h-3.5 w-3.5 shrink-0 text-[#F3A34C]" />
                  : entry.kind === 'simulation' ? <Waves className="h-3.5 w-3.5 shrink-0 text-[#70C4E8]" />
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
                {(['ambient','dome','directional','point','spot','area'] as const).map((kind) => (
                  <button key={kind} type="button" onClick={() => addLight(kind)} className="rounded px-2 py-1.5 text-left text-[11px] capitalize text-[#D5E2F2] hover:bg-[#26384C]">{kind} light</button>
                ))}
                <div className="col-span-2 my-1 border-t border-[#2D3A4B]" />
                {([
                  ['cloth', 'Cloth / Fabric'], ['soft-body', 'PBD Soft Body'], ['fem', 'FEM Soft Body'], ['fluid', '3D Fluid / Liquid'], ['hair', 'Hair / Fur Groom'],
                ] as const).map(([type, label]) => (
                  <button key={type} type="button" onClick={() => addSceneSimulation(type)} className="rounded px-2 py-1.5 text-left text-[11px] text-[#BBDCF2] hover:bg-[#203D54]">{label}</button>
                ))}
                <div className="col-span-2 my-1 border-t border-[#2D3A4B]" />
                {(['fire','smoke','explosion'] as const).map((mode) => (
                  <button key={mode} type="button" onClick={() => addVolumeEmitter(mode)} className="rounded px-2 py-1.5 text-left text-[11px] capitalize text-[#F4C58B] hover:bg-[#3C2C1E]">3D {mode} volume</button>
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
            <button type="button" onClick={() => setAmbientOcclusionEnabled((value) => !value)} title="Screen-space ambient occlusion" className={'rounded px-2 py-1.5 text-[9px] font-semibold ' + (ambientOcclusionEnabled ? 'bg-[#315A48] text-[#D5F5E6]' : 'text-[#91A4BA] hover:bg-[#253446]')}>AO</button>
            <button type="button" onClick={() => setGodRaysEnabled((value) => !value)} title="Screen-space volumetric light shafts" className={'rounded px-2 py-1.5 text-[9px] font-semibold ' + (godRaysEnabled ? 'bg-[#65502E] text-[#FFE8BD]' : 'text-[#91A4BA] hover:bg-[#253446]')}>God Rays</button>
            <button type="button" onClick={() => setBloomEnabled((value) => !value)} title="Cinematic highlight bloom" className={'rounded px-2 py-1.5 text-[9px] font-semibold ' + (bloomEnabled ? 'bg-[#65502E] text-[#FFE8BD]' : 'text-[#91A4BA] hover:bg-[#253446]')}>Bloom</button>
            <button type="button" onClick={() => setVignetteEnabled((value) => !value)} title="Lens vignette" className={'rounded px-2 py-1.5 text-[9px] font-semibold ' + (vignetteEnabled ? 'bg-[#65502E] text-[#FFE8BD]' : 'text-[#91A4BA] hover:bg-[#253446]')}>Vignette</button>
            <button type="button" onClick={() => setChromaticAberrationEnabled((value) => !value)} title="RGB chromatic aberration" className={'rounded px-2 py-1.5 text-[9px] font-semibold ' + (chromaticAberrationEnabled ? 'bg-[#65502E] text-[#FFE8BD]' : 'text-[#91A4BA] hover:bg-[#253446]')}>RGB</button>
            <button type="button" onClick={() => setColorGradeEnabled((value) => !value)} title="Cinematic color grade" className={'rounded px-2 py-1.5 text-[9px] font-semibold ' + (colorGradeEnabled ? 'bg-[#65502E] text-[#FFE8BD]' : 'text-[#91A4BA] hover:bg-[#253446]')}>Grade</button>
            <button type="button" onClick={() => { const target = selectedRef.current; if (!target) return; const next = !celShadingEnabled; if (applyCelShading(target, next) > 0) setCelShadingEnabled(next); }} disabled={!selectedId} title="Toggle cel-shaded toon lighting on selected mesh" className={'rounded px-2 py-1.5 text-[9px] font-semibold disabled:opacity-35 ' + (celShadingEnabled ? 'bg-[#315A48] text-[#D5F5E6]' : 'text-[#91A4BA] hover:bg-[#253446]')}>Cel</button>
            <button type="button" onClick={() => { const target = selectedRef.current; if (!target) return; const next = !lowPolyEnabled; if (applyLowPolyShading(target, next) > 0) setLowPolyEnabled(next); }} disabled={!selectedId} title="Toggle faceted low-poly shading" className={'rounded px-2 py-1.5 text-[9px] font-semibold disabled:opacity-35 ' + (lowPolyEnabled ? 'bg-[#315A48] text-[#D5F5E6]' : 'text-[#91A4BA] hover:bg-[#253446]')}>Low Poly</button>
            <button type="button" onClick={() => { const target = selectedRef.current; if (!target) return; const next = surfaceReliefAmount > 0 ? 0 : 1.2; if (applyProceduralSurfaceRelief(target, next) > 0) setSurfaceReliefAmount(next); }} disabled={!selectedId} title="Apply procedural bump and vertex displacement maps to selected mesh" className={'rounded px-2 py-1.5 text-[9px] font-semibold disabled:opacity-35 ' + (surfaceReliefAmount > 0 ? 'bg-[#315A48] text-[#D5F5E6]' : 'text-[#91A4BA] hover:bg-[#253446]')}>Relief</button>
            <button type="button" onClick={() => { const target = selectedRef.current as THREE.Mesh | null; if (!target?.isMesh || (target as THREE.InstancedMesh).isInstancedMesh) return; const next = !voxelEnabled; if (voxelizeMesh(target, next, 20)) setVoxelEnabled(next); }} disabled={!selectedId} title="Convert selected mesh surface to an instanced voxel style" className={'rounded px-2 py-1.5 text-[9px] font-semibold disabled:opacity-35 ' + (voxelEnabled ? 'bg-[#315A48] text-[#D5F5E6]' : 'text-[#91A4BA] hover:bg-[#253446]')}>Voxel</button>
            <select aria-label="3D morph target shape" value={morphShape} onChange={(event) => { const shape = event.target.value as 'sphere' | 'cube' | 'cylinder'; setMorphShape(shape); if (selectedRef.current) applyMorphShape(selectedRef.current, shape, morphWeight); }} disabled={!selectedId} className="max-w-[74px] rounded border border-[#344255] bg-[#111A26] px-1.5 py-1 text-[9px] text-[#B9C9DA] disabled:opacity-35"><option value="sphere">To Sphere</option><option value="cube">To Cube</option><option value="cylinder">To Cylinder</option></select>
            <label className="flex items-center gap-1 rounded border border-[#344255] px-1.5 py-1 text-[9px] text-[#9FB2CA]" title="Morph selected mesh to target shape"><span>Morph</span><input aria-label="3D morph amount" type="range" min="0" max="1" step="0.01" value={morphWeight} disabled={!selectedId} onChange={(event) => { const value = Number(event.target.value); setMorphWeight(value); if (selectedRef.current) applyMorphShape(selectedRef.current, morphShape, value); }} className="w-14 accent-[#83B7EB] disabled:opacity-35" /></label>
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
                  event.currentTarget.setPointerCapture(event.pointerId);
                  if (maskTool === 'face-set') applyMaskFaceAtPointer(event.clientX, event.clientY);
                }
                return;
              }
              if (hairGroomMode) {
                hairGroomDragRef.current = true;
                previousHairGroomPointRef.current = null;
                event.currentTarget.setPointerCapture(event.pointerId);
                applyHairGroomAtPointer(event.clientX, event.clientY);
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
              else if (maskMode && maskShapeStartRef.current && (maskTool === 'lasso' || maskTool === 'curve')) {
                const points = maskShapePointsRef.current;
                const last = points[points.length - 1];
                if (!last || Math.hypot(event.clientX - last.x, event.clientY - last.y) >= 4) points.push({ x: event.clientX, y: event.clientY });
              } else if (hairGroomDragRef.current) applyHairGroomAtPointer(event.clientX, event.clientY);
              else if (sculptDragRef.current) applySculptAtPointer(event.clientX, event.clientY);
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
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                return;
              }
              if (hairGroomDragRef.current) {
                hairGroomDragRef.current = false;
                previousHairGroomPointRef.current = null;
                pointerDownRef.current = null;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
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
            }}
            onPointerCancel={(event) => {
              pointerDownRef.current = null;
              maskDragRef.current = false;
              maskShapeStartRef.current = null;
              maskShapePointsRef.current = [];
              hairGroomDragRef.current = false;
              previousHairGroomPointRef.current = null;
              sculptDragRef.current = false;
              previousSculptPointRef.current = null;
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            }} />
          {sculptMode && <div className="pointer-events-none absolute bottom-12 left-3 z-20 rounded border border-[#765A3D] bg-[#2A2118]/90 px-2.5 py-1.5 text-[10px] text-[#F4D9B6]">Sculpt: {sculptBrushMode} · drag on the selected mesh · BVH accelerated</div>}
          {hairGroomMode && <div className="pointer-events-none absolute bottom-12 left-3 z-20 rounded border border-[#3B7467] bg-[#142B26]/95 px-2.5 py-1.5 text-[10px] text-[#C7F0E2]">Hair Groom: {hairGroomTool} · drag over the strands · {selectedHairGroom?.guideCount ?? 0} editable guides</div>}
          {maskMode && <div className="pointer-events-none absolute bottom-12 left-3 z-20 rounded border border-[#765A5D] bg-[#2A1C25]/90 px-2.5 py-1.5 text-[10px] text-[#F4D9E1]">Mask: {maskTool} · {maskPaintMode} · red overlay = masked · drag on selected mesh</div>}
          {error && <div className="absolute bottom-3 left-3 right-3 z-20 rounded border border-[#8D4A4A] bg-[#381D22]/95 px-3 py-2 text-[11px] text-[#FFC5C5]">{error}</div>}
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

              {selectedTextSettings && <div className="border-t border-[#2A3747] pt-3 space-y-2.5">
                <div className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#BFD8F4]">Editable 3D Text Mesh</div>
                <label className="block text-[10px] text-[#A3B4C9]">Text Content
                  <input key={selectedId} type="text" value={selectedTextSettings.text}
                    aria-label="Edit 3D text content"
                    onChange={(event) => updateSelectedTextGeometry({ text: event.currentTarget.value })}
                    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                    className="mt-1 w-full rounded border border-[#34445A] bg-[#111821] px-2 py-1.5 text-[11px] text-white" />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[9px] text-[#A3B4C9]">Font Size · {selectedTextSettings.size.toFixed(2)}
                    <input type="number" min="0.08" max="8" step="0.02" defaultValue={selectedTextSettings.size}
                      onBlur={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value > 0 && value !== selectedTextSettings.size) updateSelectedTextGeometry({ size: value }); }}
                      className="mt-1 w-full rounded border border-[#34445A] bg-[#111821] px-2 py-1.5 text-[10px] text-white" />
                  </label>
                  <label className="block text-[9px] text-[#A3B4C9]">Extrusion · {selectedTextSettings.depth.toFixed(2)}
                    <input type="number" min="0.01" max="3" step="0.01" defaultValue={selectedTextSettings.depth}
                      onBlur={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value > 0 && value !== selectedTextSettings.depth) updateSelectedTextGeometry({ depth: value }); }}
                      className="mt-1 w-full rounded border border-[#34445A] bg-[#111821] px-2 py-1.5 text-[10px] text-white" />
                  </label>
                  <label className="block text-[9px] text-[#A3B4C9]">Bevel · {selectedTextSettings.bevelSize.toFixed(3)}
                    <input type="number" min="0" max="0.35" step="0.005" defaultValue={selectedTextSettings.bevelSize}
                      onBlur={(event) => { const value = Number(event.target.value); if (Number.isFinite(value) && value >= 0 && value !== selectedTextSettings.bevelSize) updateSelectedTextGeometry({ bevelSize: value }); }}
                      className="mt-1 w-full rounded border border-[#34445A] bg-[#111821] px-2 py-1.5 text-[10px] text-white" />
                  </label>
                  <label className="block text-[9px] text-[#A3B4C9]">Bevel Segments
                    <input type="number" min="1" max="8" step="1" defaultValue={selectedTextSettings.bevelSegments}
                      onBlur={(event) => { const value = Math.round(Number(event.target.value)); if (Number.isFinite(value) && value >= 1 && value <= 8 && value !== selectedTextSettings.bevelSegments) updateSelectedTextGeometry({ bevelSegments: value }); }}
                      className="mt-1 w-full rounded border border-[#34445A] bg-[#111821] px-2 py-1.5 text-[10px] text-white" />
                  </label>
                </div>
                <div className="text-[9px] leading-4 text-[#7F93AB]">{selectedTextSettings.fontFamily ? `OpenType vector mesh · ${custom3DFontRef.current?.fileName ?? 'embedded font'}` : 'Default 3D font mesh'} · Select Sculpt to deform the generated mesh, or export it as GLB/OBJ.</div>
              </div>}
              <div className="border-t border-[#2A3747] pt-3">
                <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Transform · Position</div>
                {axisFields('position', inspector.position)}
                <div className="mb-2 mt-3 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Rotation · Degrees</div>
                {axisFields('rotation', inspector.rotation)}
                <div className="mb-2 mt-3 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Scale</div>
                {axisFields('scale', inspector.scale)}
              </div>

              {selectedVolumeEmitter && selectedVolumeSettings && <div className="border-t border-[#2A3747] pt-3 space-y-2.5">
                <div className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#E6B67E]">3D Particle Volume · Animated</div>
                <label className="block text-[10px] text-[#A3B4C9]">Emitter Type
                  <select value={selectedVolumeSettings.mode} onChange={(event) => updateVolumeEmitterSetting('mode', event.target.value as VolumeEmitterMode)} className="mt-1 w-full rounded border border-[#4C3A2B] bg-[#1E1A16] px-2 py-1.5 text-[11px] text-[#F8D7B0]">
                    <option value="fire">Fire</option><option value="smoke">Smoke</option><option value="explosion">Explosion Burst</option>
                  </select>
                </label>
                {([
                  ['rise', 'Rise / Emitter Energy', 0.3, 5, 0.05],
                  ['spread', 'Emitter Spread', 0.1, 3.5, 0.05],
                  ['turbulence', 'Turbulence / Wind', 0, 2, 0.01],
                  ['size', 'Feature Scale', 0.3, 3.5, 0.05],
                  ['density', 'Volume Density', 0.05, 1.8, 0.01],
                  ['buoyancy', 'Thermal Buoyancy', 0.1, 5, 0.05],
                  ['dissipation', 'Density Dissipation', 0.1, 4, 0.05],
                  ['vorticity', 'Vorticity Confinement', 0, 2, 0.05],
                  ['particleCount', 'Secondary Particle Count', 0, 520, 10],
                  ['gravity', 'Particle Gravity', 0, 18, 0.1],
                  ['drag', 'Particle Air Resistance', 0, 5, 0.05],
                  ['restitution', 'Ground Bounce / Restitution', 0, 0.95, 0.01],
                ] as const).map(([field, label, min, max, step]) => (
                  <label key={field} className="block text-[9px] text-[#A3B4C9]">{label} · {field === 'particleCount' ? selectedVolumeSettings[field].toFixed(0) : selectedVolumeSettings[field].toFixed(2)}
                    <input type="range" min={min} max={max} step={step} value={selectedVolumeSettings[field]} onChange={(event) => updateVolumeEmitterSetting(field, Number(event.target.value))} className="mt-1 w-full accent-[#D99A56]" />
                  </label>
                ))}
                <p className="text-[9px] leading-4 text-[#8E9AAF]">Compute backend: <span className="text-[#A9D8FF]">{selectedVolumeBackend}</span>. The WebGPU path uses parallel 3D advection, diffusion, pressure projection and vorticity passes; unsupported devices automatically use the CPU stable-fluid solver. 3D ray-marching renders the volume; secondary embers, ash and debris use ballistic particle physics. Press Play to simulate.</p>
              </div>}

              {selectedSimulation && <div className="border-t border-[#2A3747] pt-3 space-y-2.5">
                <div className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#B7D5F2]">{selectedSimulation.type === 'cloth' ? 'Cloth / Fabric Solver' : selectedSimulation.type === 'soft-body' ? 'PBD Soft Body Solver' : selectedSimulation.type === 'fem-soft-body' ? 'Corotational Tetrahedral FEM Solver' : selectedSimulation.type === 'fluid' ? '3D SPH Liquid Solver' : 'Physical Hair / Fur Groom Solver'}</div>
                {([
                  ['gravity', 'Gravity', 0, 25, 0.1],
                  ['wind', 'Wind Force', -12, 12, 0.1],
                  ['stiffness', selectedSimulation.type === 'fluid' ? 'Pressure Stiffness' : selectedSimulation.type === 'fem-soft-body' ? 'Elastic Stiffness Multiplier' : 'Spring Stiffness', 0.05, 1.5, 0.01],
                  ['damping', 'Damping', 0.9, 0.999, 0.001],
                ] as const).map(([field, label, min, max, step]) => (
                  <label key={field} className="block text-[9px] text-[#A3B4C9]">{label} · {selectedSimulation.settings[field].toFixed(3)}
                    <input type="range" min={min} max={max} step={step} value={selectedSimulation.settings[field]} onChange={(event) => updateSimulationSetting(field, Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
                  </label>
                ))}
                {selectedSimulation.type === 'fem-soft-body' && <div className="space-y-2">
                  <label className="block text-[9px] text-[#A3B4C9]">Young's Modulus · {Math.round(selectedSimulation.settings.youngsModulus ?? 1800)} Pa
                    <input type="range" min="100" max="12000" step="100" value={selectedSimulation.settings.youngsModulus ?? 1800} onChange={(event) => updateSimulationSetting('youngsModulus', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
                  </label>
                  <label className="block text-[9px] text-[#A3B4C9]">Poisson Ratio · {(selectedSimulation.settings.poissonRatio ?? 0.34).toFixed(2)}
                    <input type="range" min="0.05" max="0.45" step="0.01" value={selectedSimulation.settings.poissonRatio ?? 0.34} onChange={(event) => updateSimulationSetting('poissonRatio', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
                  </label>
                  <label className="block text-[9px] text-[#A3B4C9]">Material Density · {(selectedSimulation.settings.density ?? 1.1).toFixed(2)}
                    <input type="range" min="0.2" max="5" step="0.1" value={selectedSimulation.settings.density ?? 1.1} onChange={(event) => updateSimulationSetting('density', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
                  </label>
                </div>}
                {selectedSimulation.type === 'hair' && <div className="space-y-2">
                  <label className="block text-[9px] text-[#A3B4C9]">Guide Clumping · {Number(selectedSimulation.settings.clump ?? 0.22).toFixed(2)}
                    <input type="range" min="0" max="1" step="0.01" value={selectedSimulation.settings.clump ?? 0.22} onChange={(event) => updateSimulationSetting('clump', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
                  </label>
                  <label className="block text-[9px] text-[#A3B4C9]">Curl · {Number(selectedSimulation.settings.curl ?? 0.32).toFixed(2)}
                    <input type="range" min="0" max="1.5" step="0.01" value={selectedSimulation.settings.curl ?? 0.32} onChange={(event) => updateSimulationSetting('curl', Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
                  </label>
                  <div className="text-[9px] text-[#9CB4CB]">{selectedHairGroom?.guideCount ?? 0} physical guides · {selectedHairGroom?.segmentsPerGuide ?? 0} segments per guide</div>
                </div>}
                <p className="text-[9px] leading-4 text-[#8E9AAF]">{selectedSimulation.backend ? `Compute backend: ${selectedSimulation.backend}. ` : ''}{selectedSimulation.type === 'fluid' ? '3D SPH liquid: GPU density, pressure and viscosity compute with CPU contact/foam and surface reconstruction; automatic CPU solver fallback. Press Play to run.' : selectedSimulation.type === 'cloth' ? 'Pinned fabric grid with structural, shear and bend constraints, Verlet integration and floor collision.' : selectedSimulation.type === 'soft-body' ? 'Deformable triangular spring mesh with edge and long-range brace constraints plus floor collision.' : selectedSimulation.type === 'fem-soft-body' ? 'Corotational linear-elastic tetrahedra, polar rotation removal, lumped nodal mass, gravity, adaptive explicit substeps and AABB contact. This is a real FEM solver, but it is not an implicit Newton/Krylov or fracture-capable production solver.' : 'Pinned multi-segment physical guides with spring/bend constraints, clumping, gravity, wind and interactive comb, length, curl and cut brushes.'}</p>
              </div>}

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

              {inspector.kind === 'camera' && <div className="border-t border-[#2A3747] pt-3 space-y-2.5">
                <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Camera · Perspective Lens</div>
                <div className="grid grid-cols-3 gap-2">
                  {numberField('FOV °', inspector.cameraFov, (value) => setCameraValue('fov', value), 1)}
                  {numberField('Near Clip', inspector.cameraNear, (value) => setCameraValue('near', value), 0.01)}
                  {numberField('Far Clip', inspector.cameraFar, (value) => setCameraValue('far', value), 1)}
                </div>
                <div className="border-t border-[#2A3747] pt-2.5">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#8EA3BD]">Camera Studio Presets</span>
                    <span className="text-[9px] text-[#71849B]">{CAMERA_STUDIO_PRESETS.length} ready</span>
                  </div>
                  <select
                    value={cameraPresetCategory}
                    onChange={(event) => {
                      const next = event.target.value as CameraStudioPreset['category'];
                      const first = getCameraStudioPresets(next)[0];
                      setCameraPresetCategory(next);
                      if (first) setSelectedCameraPresetId(first.id);
                    }}
                    className="mb-1.5 w-full rounded border border-[#34445A] bg-[#111A25] px-2 py-1.5 text-[10px] text-[#DCE7F5]"
                    aria-label="Camera preset category"
                  >
                    <option value="Camera Move">Camera Moves (80)</option>
                    <option value="Camera Shot">Camera Shots (40)</option>
                    <option value="Camera Transition">Camera Transitions (64)</option>
                    <option value="Camera Effect">Camera Effects (48)</option>
                    <option value="Camera Rig">Camera Rigs (12)</option>
                  </select>
                  <select
                    value={selectedCameraPreset?.id ?? ''}
                    onChange={(event) => setSelectedCameraPresetId(event.target.value)}
                    className="w-full rounded border border-[#34445A] bg-[#111A25] px-2 py-1.5 text-[10px] text-[#DCE7F5]"
                    aria-label="Camera preset"
                  >
                    {cameraPresetItems.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
                  </select>
                  {selectedCameraPreset && <p className="mt-1.5 text-[9px] leading-4 text-[#8294AA]">{selectedCameraPreset.description}</p>}
                  <button
                    type="button"
                    disabled={!selectedCameraPreset}
                    onClick={() => applyCameraStudioPreset(selectedCameraPreset)}
                    className="mt-2 w-full rounded border border-[#365F8E] bg-[#19304A] px-2.5 py-2 text-[10px] font-semibold text-[#D7E9FF] hover:bg-[#24466A] disabled:opacity-40"
                  >
                    Apply to Selected Camera
                  </button>
                  <p className="mt-1 text-[8px] leading-3.5 text-[#65778F]">Moves and transitions create native camera transform/FOV keyframes at the current scene time. Lens effects enable the matching viewport post-effects when supported.</p>
                </div>
              </div>}
              {isLight && <div className="border-t border-[#2A3747] pt-3 space-y-2.5">
                <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Light · Photometrics &amp; Shadows</div>
                <label className="mb-2 flex items-center justify-between text-[11px] text-[#B5C4D7]">Light Color<input type="color" value={inspector.color} onChange={(event) => {
                  const light = selectedRef.current as THREE.Light | null;
                  if (light) {
                    light.color.set(event.target.value);
                    const proxies = light.userData.kinetixShadowProxies as THREE.SpotLight[] | undefined;
                    proxies?.forEach((proxy) => proxy.color.set(event.target.value));
                    refreshScene();
                  }
                }} className="h-7 w-12 cursor-pointer rounded border border-[#34465B] bg-transparent" /></label>
                {numberField('Intensity', inspector.intensity, (value) => {
                  const light = selectedRef.current as THREE.Light | null;
                  if (light) {
                    light.intensity = Math.max(0, value);
                    const proxies = light.userData.kinetixShadowProxies as THREE.SpotLight[] | undefined;
                    proxies?.forEach((proxy) => { proxy.intensity = Math.max(0.05, value * 0.15); });
                    refreshScene();
                  }
                })}
                {selectedThreeLight?.isSpotLight && <>
                  <div className="rounded border border-[#34465B] bg-[#111821] p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-[#BFD7F2]">Image Gobo Projection</span>
                      <span className="text-[9px] text-[#7E91A8]">Spotlight Cookie</span>
                    </div>
                    <input ref={goboImageInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/avif"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void loadGoboImage(file);
                      }} className="hidden" />
                    <button type="button" onClick={() => goboImageInputRef.current?.click()}
                      className="w-full rounded border border-[#3B5877] bg-[#172A40] px-2 py-1.5 text-left text-[10px] text-[#D6E7FA] hover:bg-[#203B58]">
                      Import Image Gobo
                    </button>
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[9px] text-[#A3B4C9]">{selectedThreeLight.userData.kinetixGoboTexture ? 'Custom image active' : 'No image assigned'}</span>
                      {selectedThreeLight.userData.kinetixGoboTexture && <button type="button" onClick={() => {
                        const texture = selectedThreeLight.userData.kinetixGoboTexture as THREE.Texture;
                        texture.dispose();
                        delete selectedThreeLight.userData.kinetixGoboTexture;
                        delete selectedThreeLight.userData.kinetixGoboIntensity;
                        refreshScene();
                      }} className="rounded px-2 py-1 text-[9px] text-[#FCA5A5] hover:bg-[#3A2229]">Remove</button>}
                    </div>
                    {selectedThreeLight.userData.kinetixGoboTexture && (
                      <label className="block text-[9px] text-[#A3B4C9]">Gobo Strength · {Math.round(Number(selectedThreeLight.userData.kinetixGoboIntensity ?? 1) * 100)}%
                        <input type="range" min="0" max="1" step="0.01" value={Number(selectedThreeLight.userData.kinetixGoboIntensity ?? 1)}
                          onChange={(event) => {
                            selectedThreeLight.userData.kinetixGoboIntensity = Number(event.target.value);
                            refreshScene();
                          }} className="mt-1 w-full accent-[#72A9EE]" />
                      </label>
                    )}
                    <p className="text-[9px] leading-4 text-[#7F91A8]">The uploaded image is projected through the spotlight frustum onto standard/PBR mesh surfaces in real time.</p>
                  </div>
                  {numberField('Cone Angle · Degrees', (selectedThreeLight.angle ?? Math.PI / 5) * 180 / Math.PI, (value) => {
                    selectedThreeLight.angle = value * Math.PI / 180;
                    refreshScene();
                  }, 1)}
                  {numberField('Cone Feather · Penumbra', selectedThreeLight.penumbra ?? 0.3, (value) => {
                    selectedThreeLight.penumbra = value;
                    refreshScene();
                  }, 0.01)}
                  {numberField('Range', selectedThreeLight.distance ?? 0, (value) => {
                    selectedThreeLight.distance = value;
                    refreshScene();
                  }, 1)}
                </>}
                {selectedThreeLight?.isPointLight && <>
                  {numberField('Range', selectedThreeLight.distance ?? 0, (value) => {
                    selectedThreeLight.distance = value;
                    refreshScene();
                  }, 1)}
                  {numberField('Decay', selectedThreeLight.decay ?? 2, (value) => {
                    selectedThreeLight.decay = value;
                    refreshScene();
                  }, 0.1)}
                </>}
                {selectedThreeLight?.isRectAreaLight && <>
                  {numberField('Area Width', selectedThreeLight.width ?? 4, (value) => {
                    selectedThreeLight.width = Math.max(0.05, value);
                    selectedAreaShadowProxies.forEach((proxy, index) => {
                      const x = index % 2 === 0 ? -1 : 1;
                      proxy.position.x = x * (selectedThreeLight.width ?? 4) * 0.22;
                      proxy.target.position.x = proxy.position.x;
                    });
                    refreshScene();
                  })}
                  {numberField('Area Height', selectedThreeLight.height ?? 3, (value) => {
                    selectedThreeLight.height = Math.max(0.05, value);
                    selectedAreaShadowProxies.forEach((proxy, index) => {
                      const y = index < 2 ? -1 : 1;
                      proxy.position.y = y * (selectedThreeLight.height ?? 3) * 0.22;
                      proxy.target.position.y = proxy.position.y;
                    });
                    refreshScene();
                  })}
                  <p className="text-[9px] leading-4 text-[#7F91A8]">Four shadow-casting spotlight samples approximate a soft rectangular source. Shadow maps are real-time; softness is increased by PCF filtering.</p>
                </>}
                {selectedThreeLight?.isHemisphereLight && (
                  <label className="flex items-center justify-between text-[10px] text-[#A3B4C9]">Ground Color<input type="color"
                    value={'#' + (selectedThreeLight.groundColor?.getHexString() ?? '394456')}
                    onChange={(event) => {
                      selectedThreeLight.groundColor?.set(event.target.value);
                      refreshScene();
                    }} className="h-6 w-10 cursor-pointer rounded border border-[#34465B] bg-transparent" /></label>
                )}
                {selectedShadowLights.length > 0 && selectedShadowLight && <>
                  <label className="flex items-center justify-between text-[10px] text-[#A3B4C9]">
                    Cast Shadows
                    <input type="checkbox" checked={selectedShadowLights.some((shadowLight) => shadowLight.castShadow)} onChange={(event) => {
                      selectedShadowLights.forEach((shadowLight) => { shadowLight.castShadow = event.target.checked; });
                      refreshScene();
                    }} />
                  </label>
                  <label className="block text-[10px] text-[#A3B4C9]">Shadow Map Resolution
                    <select value={selectedShadowLight.shadow.mapSize.width} onChange={(event) => {
                      const resolution = Number(event.target.value);
                      selectedShadowLights.forEach((shadowLight) => {
                        shadowLight.shadow.map?.dispose();
                        shadowLight.shadow.map = null;
                        shadowLight.shadow.mapSize.set(resolution, resolution);
                      });
                      refreshScene();
                    }} className="mt-1 w-full rounded border border-[#34465B] bg-[#111821] px-2 py-1.5 text-xs text-[#D8E4F4]">
                      <option value={512}>512 × 512 · Fast</option>
                      <option value={1024}>1024 × 1024</option>
                      <option value={2048}>2048 × 2048 · High</option>
                      <option value={4096}>4096 × 4096 · Ultra</option>
                    </select>
                  </label>
                  {numberField('Shadow Darkness (%)', selectedShadowLight.shadow.intensity * 100, (value) => {
                    selectedShadowLights.forEach((shadowLight) => { shadowLight.shadow.intensity = Math.max(0, Math.min(100, value)) / 100; });
                    refreshScene();
                  }, 1)}
                  {numberField('Shadow Bias', selectedShadowLight.shadow.bias, (value) => {
                    selectedShadowLights.forEach((shadowLight) => { shadowLight.shadow.bias = value; });
                    refreshScene();
                  }, 0.00001)}
                  {numberField('Normal Bias', selectedShadowLight.shadow.normalBias, (value) => {
                    selectedShadowLights.forEach((shadowLight) => { shadowLight.shadow.normalBias = value; });
                    refreshScene();
                  }, 0.001)}
                  {numberField('Shadow Softness · PCF Radius', selectedShadowLight.shadow.radius, (value) => {
                    selectedShadowLights.forEach((shadowLight) => { shadowLight.shadow.radius = value; });
                    refreshScene();
                  }, 0.25)}
                  <p className="text-[9px] leading-4 text-[#7F91A8]">Area sources use four live shadow-map samples. Higher map sizes increase GPU memory and render cost; global shadow rendering must be enabled.</p>
                </>}
              </div>}
            </>}
            <div className="border-t border-[#2A3747] pt-3 space-y-2.5">
              <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">HDRI Environment</div>
              <input ref={environmentFileInputRef} type="file" accept=".hdr,.exr,.png,.jpg,.jpeg,.webp,.avif,image/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void loadEnvironmentFile(file);
                }} className="hidden" />
              <button type="button" onClick={() => environmentFileInputRef.current?.click()}
                className="w-full rounded border border-[#3B5877] bg-[#172A40] px-2.5 py-2 text-left text-[10px] text-[#D6E7FA] hover:bg-[#203B58]">
                Import HDR / EXR / Equirectangular Image
              </button>
              <div className="flex items-center justify-between gap-2 text-[10px] text-[#A3B4C9]">
                <span className="min-w-0 truncate">{environmentName}</span>
                {environmentSourceTextureRef.current && <button type="button" onClick={clearEnvironmentFile} className="shrink-0 rounded px-2 py-1 text-[#FCA5A5] hover:bg-[#3A2229]">Reset</button>}
              </div>
              <label className="block text-[10px] text-[#A3B4C9]">Environment Intensity · {environmentIntensity.toFixed(2)}×
                <input type="range" min="0" max="3" step="0.05" value={environmentIntensity} onChange={(event) => setEnvironmentIntensity(Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
              </label>
              <label className="block text-[10px] text-[#A3B4C9]">Environment Rotation · {environmentRotation}°
                <input type="range" min="0" max="360" step="1" value={environmentRotation} onChange={(event) => setEnvironmentRotation(Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
              </label>
              <label className="block text-[10px] text-[#A3B4C9]">Background Blur · {environmentBlur.toFixed(2)}
                <input type="range" min="0" max="1" step="0.01" value={environmentBlur} onChange={(event) => setEnvironmentBlur(Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
              </label>
              <label className="flex items-center gap-2 text-[10px] text-[#A3B4C9]">
                <input type="checkbox" checked={showEnvironmentBackground} onChange={(event) => setShowEnvironmentBackground(event.target.checked)} />
                Show HDRI as viewport background
              </label>
              <div className="border-t border-[#2A3747] pt-3">
                <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BD]">Scene Settings</div>
              <label className="flex items-center justify-between text-[11px] text-[#B5C4D7]">Viewport Background<input type="color" value={background} onChange={(event) => setBackground(event.target.value)} className="h-7 w-12 cursor-pointer rounded border border-[#34465B] bg-transparent" /></label>
              <label className="mt-2 flex items-center gap-2 text-[10px] text-[#A3B4C9]"><input type="checkbox" checked={shadows} onChange={(event) => setShadows(event.target.checked)} />Real-time shadows</label>
              <label className="mt-2 flex items-center gap-2 text-[10px] text-[#A3B4C9]"><input type="checkbox" checked={motionBlurEnabled} onChange={(event) => setMotionBlurEnabled(event.target.checked)} />True 3D shutter-sampled motion blur</label>
              {motionBlurEnabled && <label className="mt-1 block text-[10px] text-[#A3B4C9]">Shutter Angle · {shutterAngle}°
                <input type="range" min="45" max="360" step="15" value={shutterAngle} onChange={(event) => setShutterAngle(Number(event.target.value))} className="mt-1 w-full accent-[#72A9EE]" />
              </label>}
              {motionBlurEnabled && <label className="mt-2 block text-[10px] text-[#A3B4C9]">Temporal Quality
                <select value={motionBlurSamples} onChange={(event) => setMotionBlurSamples(Number(event.target.value) as 4 | 8)} className="mt-1 w-full rounded border border-[#34465B] bg-[#111821] px-2 py-1.5 text-[10px] text-[#D7E2F0]">
                  <option value={4}>4 samples · Faster</option>
                  <option value={8}>8 samples · Smoother</option>
                </select>
              </label>}
              <p className="mt-1 text-[9px] leading-4 text-[#8496AC]">Accumulates 4 or 8 full 3D shutter-time renders per frame. Eight samples improve temporal stability but cost more GPU time and memory; this is not a velocity-buffer per-pixel pass.</p>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <ProceduralGraphEditor isOpen={showProceduralGraph} onClose={() => setShowProceduralGraph(false)} onApply={applyProceduralGeometry} />
      <BezierCurveEditor3D isOpen={curveEditorOpen} points={curvePoints} onChange={setCurvePoints} onApply={applyCurveToSelectedKeys} onClose={() => setCurveEditorOpen(false)} />

      <Scene3DAnimationTimeline
        entries={entries}
        selectedId={selectedId}
        getObject={findById}
        onSelectObject={(id) => selectObject(findById(id))}
        currentTime={currentTime}
        onSeek={setCurrentTime}
        isPlaying={isPlaying}
        onTogglePlay={() => setIsPlaying((value) => !value)}
        onRefresh={refreshScene}
        onAutoKeyChange={(enabled) => { autoKeyRef.current = enabled; }}
        onDurationChange={(duration) => { timelineDurationRef.current = duration; }}
        onOpenCurveEditor={(property, time) => openCurveEditor(property, time)}
      />
    </div>
  );
};
