import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { FontLoader, type Font } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { createKinetixPrimitive, type KinetixPrimitiveKind } from '../engine/threeDObjects';
import { createSharedSceneSimulation, disposeSharedSceneSimulations, hydrateSharedSceneSimulations, rebuildSharedSceneSimulation, syncSharedSceneSimulationSettings, type SharedSceneSimulationKind } from '../engine/sharedSceneSimulations';
import type { SceneSimulationRig } from '../engine/sceneSimulations3d';
import { collectTriangleColliderMeshes, TriangleColliderBroadPhase } from '../engine/triangleCollision3d';
import { createOpenTypeTextGeometry } from '../engine/opentypeTextGeometry';
import type { CompositionSettings, TimelineClip, TimelineTrack, ViewportOrbitState } from '../types/editor';
import type { MediaCache } from '../renderer/canvasRenderer';
import { resolveWorldTransform } from '../engine/math3d';
import {
  KINETIX_3D_VIEWPORT_PROFILE,
  KINETIX_ORBIT_DAMPING_SECONDS,
  isSupported3DModelFileName,
  resolveKinetixOrbitCameraPose,
} from '../engine/scene3dViewportProfile';
import { getClipSourceElapsedTime } from '../engine/keyframes';
import { applySharedSceneKeyframes, getSharedSceneKeyframeAtTime, hasSharedSceneKeyframeAtTime, parseShared3DScene, removeSharedSceneKeyframeAtTime, serializeShared3DScene, upsertSharedSceneKeyframe } from '../engine/shared3dScene';
import { shouldRenderVisualLayer, shouldUseCameraLayer, shouldUseLightLayer } from '../engine/layerSwitches';
import {
  applySharedSimulationBakeFrame,
  captureSimulationBakeFrame,
  createSharedSceneSimulationBakeSourceHash,
  createSharedSimulationBakeCache,
  createSimulationBakeCaptureLayout,
  getSharedSceneSimulationBakeCacheInfo,
  MAX_SIMULATION_BAKE_RAW_BYTES,
} from '../engine/simulationBakeCache';

interface Timeline3DViewportProps {
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  sharedSceneDocument?: string;
  sharedSceneSelectedObjectId?: string | null;
  onSharedSceneSelect?: (id: string | null) => void;
  onSharedSceneDocumentChange?: (document: string) => void;
  pendingSvgAsset?: { name: string; markup: string; depth: number; bevel: number; requestId: number } | null;
  onSvgAssetConsumed?: (requestId: number) => void;
  playheadTime: number;
  isPlaying: boolean;
  selectedClipId: string | null;
  mediaCache: MediaCache;
  renderTick: number;
  zoomLevel: number;
  orbit: ViewportOrbitState;
  onMediaLoaded: () => void;
  onPointerDown?: (event: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, angle: 'orbit') => void;
  onPointerMove?: (event: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, angle: 'orbit') => void;
  onPointerUp?: (event: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, angle: 'orbit') => void;
  exportMode?: boolean;
  exportSize?: { width: number; height: number };
  exportFrameRequest?: number;
  exportFrameDelta?: number;
  onExportReady?: () => void;
  onExportFrameRendered?: (requestId: number, canvas: HTMLCanvasElement) => void;
}

type ClipObjectRecord = {
  clipId: string;
  root: THREE.Group;
  mesh: THREE.Mesh | null;
  mediaTexture: THREE.Texture | null;
  dynamicVideoTexture: THREE.VideoTexture | null;
  cameraHelper: THREE.CameraHelper | null;
  light: THREE.Light | null;
  modelUrl?: string;
  modelRoot?: THREE.Object3D;
  mixer?: THREE.AnimationMixer;
};

function findKinetixObjectById(root: THREE.Object3D, id: string): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((object) => {
    if (String(object.userData.kinetixId ?? '') === id) found = object;
  });
  return found;
}

function disposeTree(root: THREE.Object3D): void {
  const disposedTextures = new Set<THREE.Texture>();
  root.traverse((object) => {
    const renderable = object as THREE.Mesh;
    if (renderable.geometry) renderable.geometry.dispose();
    const materials = renderable.material
      ? Array.isArray(renderable.material) ? renderable.material : [renderable.material]
      : [];
    materials.forEach((material) => {
      // GLTF/FBX/OBJ materials can own more than a base-color map (normal,
      // roughness, metalness, emissive, alpha, AO, displacement, etc.).
      // Release every direct texture slot once when the timeline model is removed.
      Object.values(material as unknown as Record<string, unknown>).forEach((value) => {
        if (!value || typeof value !== 'object') return;
        const texture = value as THREE.Texture;
        if (texture.isTexture && !disposedTextures.has(texture)) {
          disposedTextures.add(texture);
          texture.dispose();
        }
      });
      material.dispose();
    });
  });
}

function makeTextTexture(clip: TimelineClip): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1536;
  canvas.height = 768;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create the 3D text preview texture.');
  context.clearRect(0, 0, canvas.width, canvas.height);
  const props = clip.textProps;
  if (props?.backgroundEnabled && props.backgroundColor && props.backgroundColor !== 'transparent') {
    context.fillStyle = props.backgroundColor;
    context.fillRect(20, 20, canvas.width - 40, canvas.height - 40);
  }
  const lines = String(props?.text ?? clip.name).split('\n').slice(0, 12);
  const fontSize = Math.max(22, Math.min(220, (props?.fontSize ?? 72) * 1.8));
  const weight = props?.fontWeight ?? 700;
  const family = props?.fontFamily?.trim() || 'Arial';
  context.font = String(weight) + ' ' + fontSize + 'px "' + family.replace(/["\\]/g, '') + '", sans-serif';
  context.textAlign = props?.align === 'left' ? 'left' : props?.align === 'right' ? 'right' : 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  const color = props?.color || '#E7F0FF';
  const lineHeight = fontSize * Math.max(1, Math.min(2, props?.lineHeight ?? 1.18));
  const totalHeight = lineHeight * lines.length;
  const startY = canvas.height / 2 - totalHeight / 2 + lineHeight / 2;
  const x = context.textAlign === 'left' ? 32 : context.textAlign === 'right' ? canvas.width - 32 : canvas.width / 2;
  lines.forEach((line, index) => {
    const y = startY + index * lineHeight;
    if ((props?.strokeWidth ?? 0) > 0 && props?.strokeEnabled !== false) {
      context.strokeStyle = props?.strokeColor || '#172033';
      context.lineWidth = Math.max(1, props?.strokeWidth ?? 1) * 1.7;
      context.strokeText(line, x, y, canvas.width - 64);
    }
    context.fillStyle = color;
    context.fillText(line, x, y, canvas.width - 64);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function makeImageTexture(
  clip: TimelineClip,
  mediaCache: MediaCache,
  onMediaLoaded: () => void,
): THREE.Texture | null {
  if (!clip.src) return null;
  const imageKinds = clip.kind === 'image';
  if (imageKinds) {
    let image = mediaCache.images.get(clip.src);
    if (!image) {
      image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = onMediaLoaded;
      image.onerror = () => undefined;
      image.src = clip.src;
      mediaCache.images.set(clip.src, image);
    }
    if (image.complete && image.naturalWidth > 0) {
      const texture = new THREE.Texture(image);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      return texture;
    }
    return null;
  }
  if (clip.kind === 'video') {
    let video = mediaCache.videos.get(clip.src);
    if (!video) {
      video = document.createElement('video');
      video.src = clip.src;
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.addEventListener('loadeddata', onMediaLoaded, { once: true });
      mediaCache.videos.set(clip.src, video);
    }
    if (video.readyState >= 2 && video.videoWidth > 0) {
      const texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      return texture;
    }
  }
  return null;
}

function makeClipRecord(
  clip: TimelineClip,
  composition: CompositionSettings,
  mediaCache: MediaCache,
  onMediaLoaded: () => void,
  defaultFont: Font | null,
): ClipObjectRecord {
  const root = new THREE.Group();
  root.name = clip.name;
  root.userData.kinetixClipId = clip.id;
  if (clip.kind === 'camera') {
    const camera = new THREE.PerspectiveCamera(
      Math.max(12, Math.min(120, clip.cameraProps?.fov ?? 50)),
      composition.width / Math.max(1, composition.height),
      Math.max(0.01, clip.cameraProps?.nearClip ?? 0.1),
      Math.max(100, clip.cameraProps?.farClip ?? 4000),
    );
    camera.position.z = 120;
    const helper = new THREE.CameraHelper(camera);
    root.add(camera);
    root.add(helper);
    return { clipId: clip.id, root, mesh: null, mediaTexture: null, dynamicVideoTexture: null, cameraHelper: helper, light: null };
  }
  if (clip.kind === 'file' && isSupported3DModelFileName(clip.name)) {
    return {
      clipId: clip.id,
      root,
      mesh: null,
      mediaTexture: null,
      dynamicVideoTexture: null,
      cameraHelper: null,
      light: null,
      modelUrl: clip.src,
    };
  }
  if (clip.kind === 'light') {
    const props = clip.lightProps;
    let light: THREE.Light;
    if (props?.lightType === 'ambient' || props?.lightType === 'dome') {
      light = new THREE.HemisphereLight(props?.color || '#E5F0FF', '#3B4656', Math.max(0, props?.intensity ?? 1));
    } else if (props?.lightType === 'parallel') {
      light = new THREE.DirectionalLight(props?.color || '#FFFFFF', Math.max(0, props?.intensity ?? 1));
      light.castShadow = Boolean(props?.castShadows);
    } else if (props?.lightType === 'spot') {
      const spot = new THREE.SpotLight(
        props?.color || '#FFFFFF',
        Math.max(0, props?.intensity ?? 1),
        Math.max(1, props?.falloff ?? 100),
        THREE.MathUtils.degToRad(Math.max(1, Math.min(89, props?.coneAngle ?? 42))),
        THREE.MathUtils.clamp(props?.coneFeather ?? 0.25, 0, 1),
      );
      spot.position.z = 120;
      spot.target.position.z = -120;
      root.add(spot.target);
      light = spot;
    } else if (props?.lightType === 'area') {
      light = new THREE.PointLight(props?.color || '#FFFFFF', Math.max(0, props?.intensity ?? 1), Math.max(1, props?.falloff ?? 100));
    } else {
      light = new THREE.PointLight(props?.color || '#FFFFFF', Math.max(0, props?.intensity ?? 1), Math.max(1, props?.falloff ?? 100));
    }
    (light as THREE.PointLight | THREE.SpotLight | THREE.DirectionalLight).castShadow = Boolean(props?.castShadows);
    root.add(light);
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(80, 16, 12),
      new THREE.MeshBasicMaterial({ color: props?.color || '#FDE68A' }),
    );
    root.add(marker);
    return { clipId: clip.id, root, mesh: marker, mediaTexture: null, dynamicVideoTexture: null, cameraHelper: null, light };
  }

  let width = 180;
  let height = 100;
  let depth = clip.is3D ? 10 : 1.5;
  if (clip.shapeProps) {
    width = Math.max(1, clip.shapeProps.width);
    height = Math.max(1, clip.shapeProps.height);
    depth = Math.max(1.5, clip.shapeProps.depth ?? 0);
  } else if (clip.textProps) {
    const text = clip.textProps.text || clip.name;
    width = Math.max(180, text.length * (clip.textProps.fontSize ?? 28) * 0.62);
    height = Math.max(48, (clip.textProps.fontSize ?? 28) * 1.5);
    depth = Math.max(1.5, clip.textProps.extrusionDepth ?? 0);
  } else if (clip.solidProps) {
    width = clip.solidProps.width;
    height = clip.solidProps.height;
  }

  const texture = clip.textProps
    ? makeTextTexture(clip)
    : makeImageTexture(clip, mediaCache, onMediaLoaded);
  let material: THREE.MeshPhysicalMaterial;
  const baseColor = clip.shapeProps?.fillColor || clip.solidProps?.color || (clip.textProps ? '#FFFFFF' : clip.colorLabel || '#7894B5');
  if (texture) {
    material = new THREE.MeshPhysicalMaterial({
      color: '#FFFFFF',
      map: texture,
      transparent: true,
      alphaTest: clip.textProps ? 0.012 : 0,
      metalness: clip.textProps ? 0.18 : 0.02,
      roughness: clip.textProps ? 0.3 : 0.72,
      clearcoat: clip.textProps ? 0.25 : 0.04,
      side: THREE.DoubleSide,
    });
  } else {
    material = new THREE.MeshPhysicalMaterial({
      color: baseColor,
      metalness: clip.is3D ? 0.26 : 0.04,
      roughness: clip.shapeProps ? 0.38 : 0.66,
      clearcoat: clip.shapeProps ? 0.25 : 0.04,
      side: THREE.DoubleSide,
    });
  }
  material.transparent = (clip.textProps !== undefined) || (clip.shapeProps?.fillOpacity ?? 100) < 100;
  material.opacity = THREE.MathUtils.clamp((clip.shapeProps?.fillOpacity ?? 100) / 100, 0, 1);
  let geometry: THREE.BufferGeometry;
  if (clip.textProps && (clip.textProps.extrusionDepth ?? 0) > 0.01) {
    const text = clip.textProps.text || clip.name;
    const extrusionDepth = Math.max(0.01, Math.min(500, clip.textProps.extrusionDepth ?? 8));
    const bevelSize = Math.max(0, Math.min(40, clip.textProps.bevelSize ?? 0));
    const bevelSegments = Math.max(1, Math.min(8, Math.round(clip.textProps.bevelSegments ?? 3)));
    const customGeometry = clip.textProps.fontAssetData
      ? createOpenTypeTextGeometry(text, clip.textProps.fontAssetData, {
          fontSize: Math.max(1, clip.textProps.fontSize),
          depth: extrusionDepth,
          bevelSize,
          bevelSegments,
          lineHeight: clip.textProps.fontSize * (clip.textProps.lineHeight ?? 1.18),
          extrusionAngle: clip.textProps.extrusionAngle ?? 60,
        })
      : null;
    if (customGeometry) {
      geometry = customGeometry;
    } else if (defaultFont) {
      geometry = new TextGeometry(text, {
        font: defaultFont,
        size: Math.max(1, clip.textProps.fontSize),
        depth: extrusionDepth,
        curveSegments: 12,
        bevelEnabled: bevelSize > 0,
        bevelThickness: Math.min(extrusionDepth * 0.35, bevelSize * 0.8),
        bevelSize,
        bevelSegments,
      });
      geometry.computeBoundingBox();
      const textBounds = geometry.boundingBox;
      if (textBounds) geometry.translate(
        -(textBounds.min.x + textBounds.max.x) * 0.5,
        -(textBounds.min.y + textBounds.max.y) * 0.5,
        -textBounds.min.z,
      );
      geometry.computeVertexNormals();
    } else {
      geometry = new THREE.PlaneGeometry(width, height);
    }
  } else if (clip.shapeProps && depth > 1.6) {
    geometry = new THREE.BoxGeometry(width, height, depth);
  } else {
    geometry = new THREE.PlaneGeometry(width, height);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.kinetixClipId = clip.id;
  root.add(mesh);
  return {
    clipId: clip.id, root, mesh, mediaTexture: texture,
    dynamicVideoTexture: texture instanceof THREE.VideoTexture ? texture : null,
    cameraHelper: null, light: null,
  };
}

export const Timeline3DViewport: React.FC<Timeline3DViewportProps> = ({
  composition,
  tracks,
  clips,
  sharedSceneDocument = '',
  sharedSceneSelectedObjectId = null,
  onSharedSceneSelect,
  onSharedSceneDocumentChange,
  pendingSvgAsset = null,
  onSvgAssetConsumed,
  playheadTime,
  isPlaying,
  selectedClipId,
  mediaCache,
  renderTick,
  zoomLevel,
  orbit,
  onMediaLoaded,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  exportMode = false,
  exportSize,
  exportFrameRequest = 0,
  exportFrameDelta = 0,
  onExportReady,
  onExportFrameRendered,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRootRef = useRef<HTMLDivElement>(null);
  const toolsPanelRef = useRef<HTMLDivElement>(null);
  const toolsPanelDragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const clipsRootRef = useRef<THREE.Group | null>(null);
  const sharedSceneRootRef = useRef<THREE.Group | null>(null);
  const sharedSelectionHelperRef = useRef<THREE.BoxHelper | null>(null);
  const transformControlsRef = useRef<TransformControls | null>(null);
  const selectedSharedObjectRef = useRef<THREE.Object3D | null>(null);
  const transformDraggingRef = useRef(false);
  const pointerDownRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const autoKeyRef = useRef(true);
  const playheadTimeRef = useRef(playheadTime);
  const isPlayingRef = useRef(isPlaying);
  const documentChangeCallbackRef = useRef(onSharedSceneDocumentChange);
  documentChangeCallbackRef.current = onSharedSceneDocumentChange;
  const clipRecordsRef = useRef<Map<string, ClipObjectRecord>>(new Map());
  const targetOrbitRef = useRef(orbit);
  const currentTargetRef = useRef(new THREE.Vector3());
  const selectedHelperRef = useRef<THREE.BoxHelper | null>(null);
  const rotationRingsRef = useRef<THREE.Group | null>(null);
  const triangleColliderBroadPhaseRef = useRef(new TriangleColliderBroadPhase());
  const frameRequestRef = useRef(0);
  const exportRenderTickRef = useRef<((now: number) => void) | null>(null);
  const lastExportFrameRequestRef = useRef(0);
  const exportSimulationAccumulatorRef = useRef(0);
  const exportModeRef = useRef(exportMode);
  const exportFrameRequestRef = useRef(exportFrameRequest);
  const exportFrameDeltaRef = useRef(exportFrameDelta);
  const exportReadyCallbackRef = useRef(onExportReady);
  const exportFrameCallbackRef = useRef(onExportFrameRendered);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const defaultFontRef = useRef<Font | null>(null);
  const [defaultFontVersion, setDefaultFontVersion] = React.useState(0);
  const [defaultFontReady, setDefaultFontReady] = useState(false);
  exportModeRef.current = exportMode;
  exportFrameRequestRef.current = exportFrameRequest;
  exportFrameDeltaRef.current = exportFrameDelta;
  exportReadyCallbackRef.current = onExportReady;
  exportFrameCallbackRef.current = onExportFrameRendered;
  const [gizmoMode, setGizmoMode] = useState<'translate' | 'rotate' | 'scale'>('translate');
  const [autoKey, setAutoKey] = useState(true);
  const [selectedSharedObjectName, setSelectedSharedObjectName] = useState('');
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showSimulationMenu, setShowSimulationMenu] = useState(false);
  const [show3DTools, setShow3DTools] = useState(false);
  const [toolsPanelPosition, setToolsPanelPosition] = useState({ x: 8, y: 8 });
  const [showSimulationControls, setShowSimulationControls] = useState(false);
  const [simulationControlRevision, setSimulationControlRevision] = useState(0);
  const selectedClipIdRef = useRef(selectedClipId);
  const simulationBakeSourceHash = useMemo(
    () => createSharedSceneSimulationBakeSourceHash(sharedSceneDocument, composition, tracks, clips),
    [sharedSceneDocument, composition, tracks, clips],
  );
  const simulationBakeSourceHashRef = useRef(simulationBakeSourceHash);
  simulationBakeSourceHashRef.current = simulationBakeSourceHash;
  const bakeCancelledRef = useRef(false);
  const simulationBakeRunningRef = useRef(false);
  const bakePlayheadAtStartRef = useRef(playheadTime);
  const [simulationBakeState, setSimulationBakeState] = useState<{
    phase: 'idle' | 'baking' | 'done' | 'error' | 'cancelled';
    progress: number;
    message: string;
    frameCount?: number;
    fps?: number;
  }>({ phase: 'idle', progress: 0, message: '' });
  const simulationBakeInfo = sharedSceneRootRef.current
    ? getSharedSceneSimulationBakeCacheInfo(sharedSceneRootRef.current, simulationBakeSourceHash)
    : { total: 0, valid: 0, frameCount: 0, fps: 0, duration: 0 };

  useEffect(() => { targetOrbitRef.current = orbit; }, [orbit]);
  useEffect(() => { selectedClipIdRef.current = selectedClipId; }, [selectedClipId]);
  useEffect(() => { playheadTimeRef.current = playheadTime; }, [playheadTime]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => {
    if (!simulationBakeRunningRef.current || !isPlaying) return;
    bakeCancelledRef.current = true;
    setSimulationBakeState((current) => current.phase === 'baking'
      ? { ...current, message: 'Cancelling bake because Timeline playback started...' }
      : current);
  }, [isPlaying]);
  useEffect(() => { autoKeyRef.current = autoKey; }, [autoKey]);
  useEffect(() => () => { bakeCancelledRef.current = true; }, []);

  const attachSharedSelection = useCallback((object: THREE.Object3D | null, notify = true) => {
    selectedSharedObjectRef.current = object;
    const id = object ? String(object.userData.kinetixId ?? '') || null : null;
    setSelectedSharedObjectName(object?.name ?? '');
    setShowSimulationControls(Boolean(object?.userData.kinetixSimulation));
    setSimulationControlRevision((revision) => revision + 1);
    const controls = transformControlsRef.current;
    controls?.detach();
    if (object && !isPlayingRef.current) controls?.attach(object);
    const scene = sceneRef.current;
    if (sharedSelectionHelperRef.current) {
      scene?.remove(sharedSelectionHelperRef.current);
      sharedSelectionHelperRef.current.geometry.dispose();
      const oldMaterial = sharedSelectionHelperRef.current.material;
      if (Array.isArray(oldMaterial)) oldMaterial.forEach((entry) => entry.dispose());
      else oldMaterial.dispose();
      sharedSelectionHelperRef.current = null;
    }
    if (object && scene) {
      const helper = new THREE.BoxHelper(object, 0x72a9ff);
      helper.renderOrder = 900;
      helper.material.transparent = true;
      helper.material.opacity = 0.96;
      helper.material.depthTest = false;
      helper.material.depthWrite = false;
      helper.material.toneMapped = false;
      sharedSelectionHelperRef.current = helper;
      scene.add(helper);
    }
    if (notify && id !== sharedSceneSelectedObjectId) onSharedSceneSelect?.(id);
  }, [onSharedSceneSelect, sharedSceneSelectedObjectId]);

  const commitSharedSceneEdit = useCallback(() => {
    const root = sharedSceneRootRef.current;
    if (!root) return;
    root.updateMatrixWorld(true);
    documentChangeCallbackRef.current?.(serializeShared3DScene(root));
  }, []);

  const toggleSharedSceneKeyframe = useCallback(() => {
    const object = selectedSharedObjectRef.current;
    if (!object || isPlayingRef.current) return;
    const time = Math.max(0, Math.round(playheadTimeRef.current * 30) / 30);
    if (getSharedSceneKeyframeAtTime(object, time)) removeSharedSceneKeyframeAtTime(object, time);
    else upsertSharedSceneKeyframe(object, time);
    commitSharedSceneEdit();
  }, [commitSharedSceneEdit]);

  const ensureSharedSceneRoot = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return null;
    let root = sharedSceneRootRef.current;
    if (!root) {
      root = new THREE.Group();
      root.name = 'Kinetix Shared 3D Scene';
      sharedSceneRootRef.current = root;
      scene.add(root);
    }
    return root;
  }, []);

  const addSharedSceneObject = useCallback((object: THREE.Object3D, kind: string, name?: string) => {
    if (isPlayingRef.current) return;
    const root = ensureSharedSceneRoot();
    if (!root) return;
    object.name = name?.trim() || object.name || '3D Object';
    object.userData = {
      ...object.userData,
      kinetixObject: true,
      kinetixId: 'kinetix_' + (typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : Date.now().toString(36) + Math.random().toString(36).slice(2, 9)),
      kinetixKind: kind,
    };
    root.add(object);
    const time = Math.max(0, Math.round(playheadTimeRef.current * 30) / 30);
    if (autoKeyRef.current) upsertSharedSceneKeyframe(object, time);
    attachSharedSelection(object);
    commitSharedSceneEdit();
  }, [ensureSharedSceneRoot, attachSharedSelection, commitSharedSceneEdit]);

  const addPrimitive = useCallback((kind: KinetixPrimitiveKind) => {
    const object = createKinetixPrimitive(
      kind,
      'kinetix_' + (typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : Date.now().toString(36) + Math.random().toString(36).slice(2, 9)),
    );
    addSharedSceneObject(object, kind);
    setShowAddMenu(false);
  }, [addSharedSceneObject]);

  const addSceneSimulation = useCallback((type: SharedSceneSimulationKind) => {
    if (isPlayingRef.current) return;
    const id = 'kinetix_sim_' + (typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 9));
    const object = createSharedSceneSimulation(type, id);
    addSharedSceneObject(object, 'simulation', object.name);
    setShowSimulationMenu(false);
    setShowSimulationControls(true);
  }, [addSharedSceneObject]);

  const updateSimulationSetting = useCallback((field: string, value: number) => {
    const object = selectedSharedObjectRef.current;
    const rig = object?.userData.kinetixSimulation as SceneSimulationRig | undefined;
    if (!object || !rig || isPlayingRef.current || simulationBakeRunningRef.current || !Number.isFinite(value)) return;
    rig.settings[field] = value;
    syncSharedSceneSimulationSettings(object);
    setSimulationControlRevision((revision) => revision + 1);
  }, []);

  const beginToolsPanelDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    const panel = toolsPanelRef.current;
    if (!panel) return;
    event.preventDefault();
    toolsPanelDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: toolsPanelPosition.x,
      originY: toolsPanelPosition.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveToolsPanelDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = toolsPanelDragRef.current;
    const viewport = viewportRootRef.current;
    const panel = toolsPanelRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !viewport || !panel) return;
    const maxX = Math.max(4, viewport.clientWidth - panel.offsetWidth - 4);
    const maxY = Math.max(4, viewport.clientHeight - Math.min(panel.offsetHeight, viewport.clientHeight - 8) - 4);
    setToolsPanelPosition({
      x: THREE.MathUtils.clamp(drag.originX + event.clientX - drag.startX, 4, maxX),
      y: THREE.MathUtils.clamp(drag.originY + event.clientY - drag.startY, 4, maxY),
    });
  };

  const endToolsPanelDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (toolsPanelDragRef.current?.pointerId !== event.pointerId) return;
    toolsPanelDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const deleteSelectedSharedObject = useCallback(() => {
    const object = selectedSharedObjectRef.current;
    if (!object || isPlayingRef.current || !sharedSceneRootRef.current) return;
    object.parent?.remove(object);
    attachSharedSelection(null);
    disposeSharedSceneSimulations(object);
    disposeTree(object);
    commitSharedSceneEdit();
  }, [attachSharedSelection, commitSharedSceneEdit]);

  useEffect(() => {
    let cancelled = false;
    fetch('/fonts/helvetiker_regular.typeface.json')
      .then(async (response) => {
        if (!response.ok) throw new Error('Default 3D font could not be loaded.');
        return response.json();
      })
      .then((fontData) => {
        if (cancelled) return;
        defaultFontRef.current = new FontLoader().parse(fontData);
        setDefaultFontVersion((value) => value + 1);
        setDefaultFontReady(true);
      })
      .catch(() => {
        // Keep the text plane fallback if the bundled font is unavailable.
        if (!cancelled) setDefaultFontReady(true);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    let renderer: THREE.WebGLRenderer | null = null;
    let pmrem: THREE.PMREMGenerator | null = null;
    let environment: THREE.Texture | null = null;
    const profile = KINETIX_3D_VIEWPORT_PROFILE;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(profile.background);
    scene.environmentIntensity = profile.environment.intensity;
    scene.backgroundIntensity = profile.environment.intensity;
    scene.backgroundBlurriness = 0;
    const camera = new THREE.PerspectiveCamera(profile.camera.fov, 16 / 9, profile.camera.near, profile.camera.far);
    camera.position.set(...profile.camera.position);
    camera.lookAt(...profile.camera.target);
    currentTargetRef.current.set(...profile.camera.target);
    const root = new THREE.Group();
    root.name = 'Kinetix Timeline 3D Layers';
    root.scale.setScalar(profile.timelineUnitsPerPixel);
    scene.add(root);

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
        // Export captures the WebGL canvas immediately after each explicit frame.
        // Normal preview keeps the drawing buffer disposable for lower GPU memory use.
        preserveDrawingBuffer: exportMode,
      });
      // Preview uses modest supersampling; export runs at the exact requested
      // output dimensions rather than enlarging a 4K frame to the device pixel ratio.
      renderer.setPixelRatio(exportMode ? 1 : Math.min(Math.max(window.devicePixelRatio || 1, 1.25), profile.pixelRatioMax));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = profile.toneMappingExposure;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      pmrem = new THREE.PMREMGenerator(renderer);
      const room = new RoomEnvironment();
      environment = pmrem.fromScene(room, profile.environment.blur).texture;
      room.dispose();
      scene.environment = environment;

      const groundProfile = profile.lighting.ground;
      const grid = new THREE.GridHelper(30, 60, 0x49627e, 0x263548);
      grid.position.y = groundProfile.y + 0.998;
      scene.add(grid);
      const axes = new THREE.AxesHelper(2.2);
      axes.position.y = groundProfile.y + 1;
      scene.add(axes);
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(groundProfile.size, groundProfile.size),
        new THREE.MeshStandardMaterial({
          color: groundProfile.color,
          roughness: groundProfile.roughness,
          metalness: groundProfile.metalness,
          side: THREE.DoubleSide,
        }),
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = groundProfile.y;
      floor.receiveShadow = true;
      scene.add(floor);

      const hemisphereProfile = profile.lighting.hemisphere;
      scene.add(new THREE.HemisphereLight(
        hemisphereProfile.skyColor,
        hemisphereProfile.groundColor,
        hemisphereProfile.intensity,
      ));
      const keyProfile = profile.lighting.key;
      const keyLight = new THREE.DirectionalLight(keyProfile.color, keyProfile.intensity);
      keyLight.position.set(...keyProfile.position);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(keyProfile.shadowMapSize, keyProfile.shadowMapSize);
      keyLight.shadow.camera.near = keyProfile.shadowNear;
      keyLight.shadow.camera.far = keyProfile.shadowFar;
      keyLight.shadow.camera.left = -keyProfile.shadowBounds;
      keyLight.shadow.camera.right = keyProfile.shadowBounds;
      keyLight.shadow.camera.top = keyProfile.shadowBounds;
      keyLight.shadow.camera.bottom = -keyProfile.shadowBounds;
      keyLight.shadow.bias = keyProfile.shadowBias;
      keyLight.shadow.normalBias = keyProfile.shadowNormalBias;
      scene.add(keyLight);

      const gizmos = new THREE.Group();
      gizmos.name = 'Kinetix 3D Selection Helpers';
      scene.add(gizmos);
      const selection = new THREE.BoxHelper(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)), 0x72a9ff);
      selection.visible = false;
      gizmos.add(selection);
      selectedHelperRef.current = selection;

      const rings = new THREE.Group();
      rings.visible = false;
      const ringDefs = [
        { color: 0xf87171, rotation: [0, 0, 0] as [number, number, number] },
        { color: 0x4ade80, rotation: [Math.PI / 2, 0, 0] as [number, number, number] },
        { color: 0x60a5fa, rotation: [0, Math.PI / 2, 0] as [number, number, number] },
      ];
      ringDefs.forEach((definition) => {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(
            104 * profile.timelineUnitsPerPixel,
            1.8 * profile.timelineUnitsPerPixel,
            8,
            96,
          ),
          new THREE.MeshBasicMaterial({ color: definition.color, depthTest: false }),
        );
        ring.rotation.set(...definition.rotation);
        rings.add(ring);
      });
      gizmos.add(rings);
      rotationRingsRef.current = rings;

      const transformControls = new TransformControls(camera, canvas);
      transformControls.setMode('translate');
      transformControls.setSpace('world');
      transformControls.size = 0.85;
      transformControls.addEventListener('dragging-changed', (event) => {
        const dragging = Boolean((event as unknown as { value: boolean }).value);
        transformDraggingRef.current = dragging;
        if (!dragging) {
          const selected = selectedSharedObjectRef.current;
          if (selected && autoKeyRef.current) upsertSharedSceneKeyframe(selected, Math.max(0, Math.round(playheadTimeRef.current * 30) / 30));
          commitSharedSceneEdit();
        }
      });
      transformControls.addEventListener('objectChange', () => {
        selectedSharedObjectRef.current?.updateMatrixWorld(true);
        sharedSelectionHelperRef.current?.update();
      });
      const transformHelper = transformControls.getHelper();
      transformHelper.visible = !exportMode;
      scene.add(transformHelper);
      transformControlsRef.current = transformControls;

      sceneRef.current = scene;
      cameraRef.current = camera;
      clipsRootRef.current = root;
      rendererRef.current = renderer;

      const resize = () => {
        if (!alive || !canvas.isConnected || !rendererRef.current || !cameraRef.current) return;
        const width = Math.max(1, canvas.clientWidth);
        const height = Math.max(1, canvas.clientHeight);
        cameraRef.current.aspect = width / height;
        cameraRef.current.updateProjectionMatrix();
        rendererRef.current.setSize(width, height, false);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      resize();
      resizeObserverRef.current = observer;

      let lastTime = 0;
      const target = new THREE.Vector3();
      const desiredPosition = new THREE.Vector3();
      const tick = (now: number) => {
        if (!alive || !rendererRef.current || !sceneRef.current || !cameraRef.current) return;
        const delta = lastTime ? Math.min(0.06, (now - lastTime) / 1000) : 1 / 60;
        lastTime = now;
        const cameraPose = resolveKinetixOrbitCameraPose(targetOrbitRef.current);
        target.fromArray(cameraPose.target);
        desiredPosition.fromArray(cameraPose.position);
        const damping = 1 - Math.exp(-delta / KINETIX_ORBIT_DAMPING_SECONDS);
        if (exportModeRef.current) {
          // Export settles the same Orbit camera target immediately. Preview
          // eases toward it over display frames, so the settled pose is identical.
          currentTargetRef.current.copy(target);
          camera.position.copy(desiredPosition);
        } else {
          currentTargetRef.current.lerp(target, damping);
          camera.position.lerp(desiredPosition, damping);
        }
        camera.lookAt(currentTargetRef.current);
        camera.updateMatrixWorld();
        if (selectedHelperRef.current?.visible) selectedHelperRef.current.update();
        sharedSelectionHelperRef.current?.update();
        const markVideoTexturesDirty = () => {
          scene.traverse((object) => {
            const record = object.userData as { kinetixVideoTexture?: THREE.VideoTexture };
            if (record.kinetixVideoTexture) record.kinetixVideoTexture.needsUpdate = true;
          });
        };
        const stepSimulations = (stepDelta: number, simulationTime: number) => {
          const simulationRoot = sharedSceneRootRef.current;
          if (!simulationRoot) return;
          const simulations: THREE.Object3D[] = [];
          simulationRoot.traverse((object) => {
            if (object.userData.kinetixSimulation) simulations.push(object);
          });
          const liveSimulations: THREE.Object3D[] = [];
          // Apply every valid baked pose first so live solvers colliding against
          // a baked simulation see the exact cached geometry for this timestamp.
          for (const object of simulations) {
            if (!applySharedSimulationBakeFrame(object, simulationTime, simulationBakeSourceHashRef.current)) {
              liveSimulations.push(object);
            }
          }
          if (!liveSimulations.length) return;
          const broadPhase = triangleColliderBroadPhaseRef.current;
          broadPhase.update(collectTriangleColliderMeshes(scene));
          for (const object of liveSimulations) {
            const rig = object.userData.kinetixSimulation as SceneSimulationRig;
            rig.step(stepDelta, undefined, broadPhase);
            if (rig.type !== 'fluid' && rig.type !== 'hair') {
              broadPhase.update(collectTriangleColliderMeshes(scene));
            }
          }
        };

        if (exportModeRef.current) {
          const requestId = exportFrameRequestRef.current;
          if (requestId <= lastExportFrameRequestRef.current) return;
          // Reproduce the preview's 60 Hz simulation cadence independently of
          // monitor refresh and chosen output FPS.
          exportSimulationAccumulatorRef.current += Math.max(0, Math.min(0.25, exportFrameDeltaRef.current));
          const fixedStep = 1 / 60;
          let simulationSteps = 0;
          while (exportSimulationAccumulatorRef.current + 1e-8 >= fixedStep && simulationSteps < 16) {
            stepSimulations(fixedStep, playheadTimeRef.current);
            exportSimulationAccumulatorRef.current -= fixedStep;
            simulationSteps += 1;
          }
          markVideoTexturesDirty();
          rendererRef.current.render(scene, camera);
          lastExportFrameRequestRef.current = requestId;
          exportFrameCallbackRef.current?.(requestId, canvas);
          return;
        }

        if (isPlayingRef.current && !simulationBakeRunningRef.current) {
          markVideoTexturesDirty();
          stepSimulations(delta, playheadTimeRef.current);
        }
        rendererRef.current.render(scene, camera);
        frameRequestRef.current = requestAnimationFrame(tick);
      };
      exportRenderTickRef.current = tick;
      if (!exportMode) frameRequestRef.current = requestAnimationFrame(tick);
    } catch (cause) {
      console.error('Kinetix Timeline WebGL 3D viewport failed:', cause);
      if (renderer) renderer.dispose();
    }

    return () => {
      alive = false;
      cancelAnimationFrame(frameRequestRef.current);
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      transformControlsRef.current?.detach();
      transformControlsRef.current?.dispose();
      transformControlsRef.current = null;
      if (sharedSelectionHelperRef.current) {
        sceneRef.current?.remove(sharedSelectionHelperRef.current);
        sharedSelectionHelperRef.current.geometry.dispose();
        const helperMaterial = sharedSelectionHelperRef.current.material;
        if (Array.isArray(helperMaterial)) helperMaterial.forEach((entry) => entry.dispose());
        else helperMaterial.dispose();
        sharedSelectionHelperRef.current = null;
      }
      selectedSharedObjectRef.current = null;
      clipRecordsRef.current.forEach((record) => disposeTree(record.root));
      clipRecordsRef.current.clear();
      if (sceneRef.current) {
        disposeSharedSceneSimulations(sceneRef.current);
        disposeTree(sceneRef.current);
      }
      try { environment?.dispose(); } catch { /* Ignore GPU disposal errors. */}
      try { pmrem?.dispose(); } catch { /* Ignore GPU disposal errors. */ }
      renderer?.dispose();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      clipsRootRef.current = null;
      selectedHelperRef.current = null;
      rotationRingsRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!exportMode || exportFrameRequest <= 0 || exportFrameRequest <= lastExportFrameRequestRef.current) return;
    cancelAnimationFrame(frameRequestRef.current);
    frameRequestRef.current = requestAnimationFrame((now) => exportRenderTickRef.current?.(now));
  }, [exportMode, exportFrameRequest]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    transformControlsRef.current?.detach();
    selectedSharedObjectRef.current = null;
    setSelectedSharedObjectName('');
    if (sharedSelectionHelperRef.current) {
      scene.remove(sharedSelectionHelperRef.current);
      sharedSelectionHelperRef.current.geometry.dispose();
      const oldMaterial = sharedSelectionHelperRef.current.material;
      if (Array.isArray(oldMaterial)) oldMaterial.forEach((entry) => entry.dispose());
      else oldMaterial.dispose();
      sharedSelectionHelperRef.current = null;
    }
    if (sharedSceneRootRef.current) {
      scene.remove(sharedSceneRootRef.current);
      disposeSharedSceneSimulations(sharedSceneRootRef.current);
      disposeTree(sharedSceneRootRef.current);
      sharedSceneRootRef.current = null;
    }
    const sharedRoot = parseShared3DScene(sharedSceneDocument);
    if (sharedRoot) {
      hydrateSharedSceneSimulations(sharedRoot);
      sharedRoot.name = 'Kinetix Shared 3D Scene';
      sharedSceneRootRef.current = sharedRoot;
      scene.add(sharedRoot);
      applySharedSceneKeyframes(sharedRoot, playheadTime);
      sharedRoot.traverse((object) => {
        if (object.userData.kinetixSimulation) {
          applySharedSimulationBakeFrame(object, playheadTime, simulationBakeSourceHashRef.current);
        }
      });
    }
  }, [sharedSceneDocument]);

  useEffect(() => {
    const root = sharedSceneRootRef.current;
    if (!root) {
      attachSharedSelection(null, false);
      return;
    }
    let selected: THREE.Object3D | null = null;
    if (sharedSceneSelectedObjectId) root.traverse((object) => {
      if (object.userData.kinetixId === sharedSceneSelectedObjectId) selected = object;
    });
    attachSharedSelection(selected, false);
  }, [sharedSceneDocument, sharedSceneSelectedObjectId, attachSharedSelection]);

  useEffect(() => {
    const root = sharedSceneRootRef.current;
    if (simulationBakeRunningRef.current && Math.abs(playheadTime - bakePlayheadAtStartRef.current) > 0.0001) {
      bakeCancelledRef.current = true;
      setSimulationBakeState((current) => current.phase === 'baking'
        ? { ...current, message: 'Cancelling bake because the Timeline playhead changed...' }
        : current);
      return;
    }
    if (root) {
      applySharedSceneKeyframes(root, playheadTime);
      root.traverse((object) => {
        if (object.userData.kinetixSimulation) {
          applySharedSimulationBakeFrame(object, playheadTime, simulationBakeSourceHashRef.current);
        }
      });
    }
    sharedSelectionHelperRef.current?.update();
  }, [playheadTime]);

  const previousBakeSourceHashRef = useRef(simulationBakeSourceHash);
  useEffect(() => {
    if (previousBakeSourceHashRef.current === simulationBakeSourceHash) return;
    previousBakeSourceHashRef.current = simulationBakeSourceHash;
    if (simulationBakeRunningRef.current) {
      bakeCancelledRef.current = true;
      setSimulationBakeState((current) => current.phase === 'baking'
        ? { ...current, message: 'Cancelling bake because the scene or Timeline changed...' }
        : current);
      return;
    }
    const root = sharedSceneRootRef.current;
    if (!root) return;
    const info = getSharedSceneSimulationBakeCacheInfo(root, simulationBakeSourceHash);
    if (info.total === 0 || info.valid === info.total) return;
    const selectedId = String(selectedSharedObjectRef.current?.userData.kinetixId ?? '');
    const simulationRoots: THREE.Object3D[] = [];
    root.traverse((object) => {
      if (object.userData.kinetixSimulation) simulationRoots.push(object);
    });
    simulationRoots.forEach((object) => rebuildSharedSceneSimulation(object, { enableGpu: true }));
    if (selectedId) {
      let selected: THREE.Object3D | null = null;
      root.traverse((object) => {
        if (String(object.userData.kinetixId ?? '') === selectedId) selected = object;
      });
      attachSharedSelection(selected, false);
    }
    applySharedSceneKeyframes(root, playheadTimeRef.current);
    root.updateMatrixWorld(true);
    documentChangeCallbackRef.current?.(serializeShared3DScene(root));
    setSimulationControlRevision((revision) => revision + 1);
    setSimulationBakeState({
      phase: 'idle',
      progress: 0,
      message: 'Bake cache invalidated because the scene or timeline changed. Re-bake before final render.',
    });
  }, [simulationBakeSourceHash, attachSharedSelection]);

  useEffect(() => {
    if (!pendingSvgAsset || isPlaying) return;
    try {
      const parsed = new SVGLoader().parse(pendingSvgAsset.markup);
      const shapes = parsed.paths.flatMap((path) => SVGLoader.createShapes(path));
      if (!shapes.length) throw new Error('The selected SVG has no closed filled paths to extrude.');
      const depth = Math.max(0.05, pendingSvgAsset.depth / 30);
      const bevel = Math.max(0, Math.min(0.06, pendingSvgAsset.bevel / 100));
      const geometry = new THREE.ExtrudeGeometry(shapes, {
        depth,
        bevelEnabled: bevel > 0,
        bevelSegments: 2,
        bevelSize: bevel,
        bevelThickness: bevel,
        curveSegments: 12,
      });
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      if (!bounds) throw new Error('The SVG mesh geometry is empty.');
      const size = bounds.getSize(new THREE.Vector3());
      const largestDimension = Math.max(size.x, size.y, size.z, 0.001);
      const unitScale = 1.5 / largestDimension;
      geometry.translate(-(bounds.min.x + bounds.max.x) / 2, -(bounds.min.y + bounds.max.y) / 2, -(bounds.min.z + bounds.max.z) / 2);
      geometry.scale(unitScale, -unitScale, unitScale);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshPhysicalMaterial({
          color: '#A8C5E8',
          roughness: 0.36,
          metalness: 0.12,
          clearcoat: 0.2,
          side: THREE.DoubleSide,
        }),
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.y = 0.5;
      addSharedSceneObject(mesh, 'svg-mesh', pendingSvgAsset.name || 'SVG Mesh');
    } catch (cause) {
      console.warn('Kinetix could not build the SVG extrusion:', cause);
    } finally {
      onSvgAssetConsumed?.(pendingSvgAsset.requestId);
    }
  }, [pendingSvgAsset, isPlaying, addSharedSceneObject, onSvgAssetConsumed]);

  useEffect(() => { transformControlsRef.current?.setMode(gizmoMode); }, [gizmoMode]);
  useEffect(() => {
    const controls = transformControlsRef.current;
    if (!controls) return;
    const bakeBusy = simulationBakeState.phase === 'baking';
    controls.enabled = Boolean(selectedSharedObjectRef.current) && !isPlaying && !bakeBusy;
    if (isPlaying || bakeBusy) controls.detach();
    else if (selectedSharedObjectRef.current) controls.attach(selectedSharedObjectRef.current);
  }, [isPlaying, sharedSceneSelectedObjectId, simulationBakeState.phase]);

  useEffect(() => {
    const root = clipsRootRef.current;
    const scene = sceneRef.current;
    if (!root || !scene) return;
    clipRecordsRef.current.forEach((record) => {
      root.remove(record.root);
      disposeTree(record.root);
    });
    clipRecordsRef.current.clear();
    clips.forEach((clip) => {
      if (['audio', 'adjustment', 'null', 'particles', 'visualizer'].includes(clip.kind)) return;
      const record = makeClipRecord(clip, composition, mediaCache, onMediaLoaded, defaultFontRef.current);
      clipRecordsRef.current.set(clip.id, record);
      root.add(record.root);
    });
  }, [clips, composition, mediaCache, renderTick, onMediaLoaded, defaultFontVersion]);

  useEffect(() => {
    let cancelled = false;
    const recordsForCleanup = [...clipRecordsRef.current.values()].filter((record) => record.modelUrl);
    const loadModels = async () => {
      const records = recordsForCleanup;
      await Promise.all(records.map(async (record) => {
        const sourceClip = clips.find((clip) => clip.id === record.clipId);
        const url = record.modelUrl;
        if (!sourceClip || !url) return;
        const extension = sourceClip.name.split('.').pop()?.toLowerCase();
        try {
          let modelRoot: THREE.Object3D;
          let animations: THREE.AnimationClip[] = [];
          if (extension === 'glb' || extension === 'gltf') {
            const gltf = await new GLTFLoader().loadAsync(url);
            modelRoot = cloneSkeleton(gltf.scene);
            animations = gltf.animations ?? [];
          } else if (extension === 'fbx') {
            const loaded = await new FBXLoader().loadAsync(url);
            modelRoot = loaded;
            animations = (loaded as THREE.Group & { animations?: THREE.AnimationClip[] }).animations ?? [];
          } else if (extension === 'obj') {
            modelRoot = await new OBJLoader().loadAsync(url);
          } else {
            return;
          }
          if (cancelled || clipRecordsRef.current.get(record.clipId) !== record) {
            disposeTree(modelRoot);
            return;
          }
          modelRoot.name = sourceClip.name;
          modelRoot.traverse((node) => {
            const mesh = node as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            if (!record.mesh) record.mesh = mesh;
          });
          record.root.add(modelRoot);
          record.modelRoot = modelRoot;
          if (animations.length) {
            const mixer = new THREE.AnimationMixer(modelRoot);
            animations.forEach((animation) => mixer.clipAction(animation).play());
            mixer.setTime(Math.max(0, getClipSourceElapsedTime(sourceClip, playheadTime)));
            record.mixer = mixer;
          }
          record.root.updateMatrixWorld(true);
          if (selectedClipIdRef.current === record.clipId && selectedHelperRef.current) {
            selectedHelperRef.current.setFromObject(record.root);
            selectedHelperRef.current.visible = true;
          }
        } catch (cause) {
          console.warn('Timeline 3D model preview could not load:', sourceClip.name, cause);
        }
      }));
      if (!cancelled && exportModeRef.current && defaultFontReady) exportReadyCallbackRef.current?.();
    };
    void loadModels();
    return () => {
      cancelled = true;
      recordsForCleanup.forEach((record) => {
        record.mixer?.stopAllAction();
        if (record.modelRoot) record.mixer?.uncacheRoot(record.modelRoot);
        record.mixer = undefined;
        record.modelRoot = undefined;
      });
    };
  }, [clips, composition, mediaCache, renderTick, onMediaLoaded, defaultFontVersion, defaultFontReady]);

  const updateClipRecordsAtTime = useCallback((time: number) => {
    const selectedTrackIds = new Set(
      tracks.filter((track) => track.kind === 'video' && track.visible && (!tracks.some((item) => item.kind === 'video' && item.solo) || track.solo))
        .map((track) => track.id),
    );
    clipRecordsRef.current.forEach((record, clipId) => {
      const clip = clips.find((item) => item.id === clipId);
      const recordRoot = record.root;
      if (!clip) { recordRoot.visible = false; return; }
      const active = selectedTrackIds.has(clip.trackId) &&
        time >= clip.start && time <= clip.start + clip.duration &&
        (clip.kind === 'camera' ? shouldUseCameraLayer(clip, clips) :
          clip.kind === 'light' ? shouldUseLightLayer(clip, clips) :
            shouldRenderVisualLayer(clip, clips));
      recordRoot.visible = active && clip.enabled !== false;
      if (!active) return;
      const world = resolveWorldTransform(clip, clips, time);
      recordRoot.position.set(world.x, -world.y, world.z);
      if (world.orientation) recordRoot.quaternion.set(world.orientation.x, world.orientation.y, world.orientation.z, world.orientation.w);
      else recordRoot.rotation.set(
        THREE.MathUtils.degToRad(-world.rotationX),
        THREE.MathUtils.degToRad(world.rotationY),
        THREE.MathUtils.degToRad(-world.rotation),
        'ZYX',
      );
      const modelUnitCompensation = record.modelUrl ? 1 / KINETIX_3D_VIEWPORT_PROFILE.timelineUnitsPerPixel : 1;
      recordRoot.scale.set(
        ((world.scaleX ?? world.scale) / 100) * modelUnitCompensation,
        ((world.scaleY ?? world.scale) / 100) * modelUnitCompensation,
        ((world.scaleZ ?? world.scale) / 100) * modelUnitCompensation,
      );
      record.mixer?.setTime(Math.max(0, getClipSourceElapsedTime(clip, time)));
      if (record.light && 'intensity' in record.light && clip.lightProps) {
        (record.light as THREE.PointLight).intensity = Math.max(0, clip.lightProps.intensity);
        record.light.color.set(clip.lightProps.color);
      }
      if (record.cameraHelper) {
        const camera = record.root.children.find((child) => (child as THREE.PerspectiveCamera).isPerspectiveCamera) as THREE.PerspectiveCamera | undefined;
        if (camera && clip.cameraProps) {
          camera.fov = Math.max(12, Math.min(120, clip.cameraProps.fov));
          camera.updateProjectionMatrix();
        }
      }
      if (record.mesh) {
        const material = record.mesh.material as THREE.MeshPhysicalMaterial;
        material.opacity = THREE.MathUtils.clamp(world.opacity / 100, 0, 1) *
          ((clip.shapeProps?.fillOpacity ?? 100) / 100);
        material.transparent = material.opacity < 0.999 || Boolean(clip.textProps);
      }
      recordRoot.updateMatrixWorld(true);
    });
    const helper = selectedHelperRef.current;
    const selected = selectedClipId ? clipRecordsRef.current.get(selectedClipId) : null;
    if (helper && selected?.root.visible && (selected.mesh || selected.root.children.length > 0)) {
      helper.setFromObject(selected.root);
      helper.visible = true;
      if (rotationRingsRef.current) {
        selected.root.getWorldPosition(rotationRingsRef.current.position);
        selected.root.getWorldQuaternion(rotationRingsRef.current.quaternion);
        rotationRingsRef.current.visible = true;
      }
    } else {
      if (helper) helper.visible = false;
      if (rotationRingsRef.current) rotationRingsRef.current.visible = false;
    }
  }, [clips, tracks, selectedClipId]);

  useEffect(() => { updateClipRecordsAtTime(playheadTime); }, [updateClipRecordsAtTime, playheadTime]);

  const collectSceneSimulationRoots = useCallback((root: THREE.Object3D) => {
    const simulations: THREE.Object3D[] = [];
    root.traverse((object) => {
      if (object.userData.kinetixSimulation) simulations.push(object);
    });
    return simulations;
  }, []);

  const runSimulationBake = useCallback(async () => {
    if (exportMode || isPlayingRef.current || simulationBakeRunningRef.current) return;
    const scene = sceneRef.current;
    const sharedRoot = sharedSceneRootRef.current;
    if (!scene || !sharedRoot) {
      setSimulationBakeState({ phase: 'error', progress: 0, message: 'The shared 3D scene is not ready.' });
      return;
    }
    const initialRoots = collectSceneSimulationRoots(sharedRoot);
    if (!initialRoots.length) {
      setSimulationBakeState({ phase: 'error', progress: 0, message: 'Add a simulation before baking.' });
      return;
    }

    const duration = Math.max(
      composition.duration,
      ...clips.map((clip) => clip.start + clip.duration),
      0.1,
    );
    const fps = Math.max(1, Math.min(60, Math.round(composition.fps || 30)));
    const frameCount = Math.ceil(duration * fps) + 1;
    const estimatedLayouts = initialRoots.map((object) => createSimulationBakeCaptureLayout(object));
    if (!estimatedLayouts.every((layout) => layout.stride > 8)) {
      setSimulationBakeState({ phase: 'error', progress: 0, message: 'A simulation has no capturable dynamic geometry.' });
      return;
    }

    const selectedId = String(selectedSharedObjectRef.current?.userData.kinetixId ?? '');
    const rebuiltRoots: THREE.Object3D[] = [];
    bakeCancelledRef.current = false;
    simulationBakeRunningRef.current = true;
    bakePlayheadAtStartRef.current = playheadTimeRef.current;
    setSimulationBakeState({ phase: 'baking', progress: 0, message: 'Resetting solvers and preparing a deterministic CPU bake...' });
    try {
      for (const source of initialRoots) {
        syncSharedSceneSimulationSettings(source);
        const rebuilt = rebuildSharedSceneSimulation(source, { enableGpu: false });
        if (!rebuilt) throw new Error(`Could not reset ${source.name || 'a simulation'} for baking.`);
        rebuiltRoots.push(rebuilt);
      }
      if (selectedId) {
        let selected: THREE.Object3D | null = null;
        sharedRoot.traverse((object) => {
          if (String(object.userData.kinetixId ?? '') === selectedId) selected = object;
        });
        attachSharedSelection(selected, false);
      }

      const canonicalInput = sharedSceneDocument.trim()
        ? sharedSceneDocument
        : serializeShared3DScene(sharedRoot);
      const cacheDocumentRoot = parseShared3DScene(canonicalInput);
      if (!cacheDocumentRoot) throw new Error('Could not rebuild the canonical shared 3D scene for cache storage.');
      cacheDocumentRoot.traverse((object) => { delete object.userData.kinetixSimulationBakeCache; });
      for (const runtimeObject of rebuiltRoots) {
        const id = String(runtimeObject.userData.kinetixId ?? '');
        const canonicalObject = findKinetixObjectById(cacheDocumentRoot, id);
        if (!canonicalObject) throw new Error(`Could not find simulation ${id} in the saved project scene.`);
        canonicalObject.userData.kinetixSimulationConfig = JSON.parse(JSON.stringify(runtimeObject.userData.kinetixSimulationConfig));
      }
      const sourceDocument = serializeShared3DScene(cacheDocumentRoot);
      const sourceHash = createSharedSceneSimulationBakeSourceHash(sourceDocument, composition, tracks, clips);
      const bakeEntries = rebuiltRoots.map((object) => ({
        object,
        id: String(object.userData.kinetixId ?? object.uuid),
        layout: createSimulationBakeCaptureLayout(object),
        frames: [] as Float32Array[],
      }));
      const broadPhase = triangleColliderBroadPhaseRef.current;
      let capturedBytes = 0;
      let simulationStep = 0;
      for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
        if (bakeCancelledRef.current) throw new Error('SIMULATION_BAKE_CANCELLED');
        const targetTime = frameIndex / fps;
        const targetStep = Math.round(targetTime * 60);
        while (simulationStep < targetStep) {
          if (bakeCancelledRef.current) throw new Error('SIMULATION_BAKE_CANCELLED');
          const stepTime = (simulationStep + 1) / 60;
          applySharedSceneKeyframes(sharedRoot, stepTime);
          updateClipRecordsAtTime(stepTime);
          sharedRoot.updateMatrixWorld(true);
          scene.updateMatrixWorld(true);
          broadPhase.update(collectTriangleColliderMeshes(scene));
          for (const object of rebuiltRoots) {
            const rig = object.userData.kinetixSimulation as SceneSimulationRig | undefined;
            if (!rig) continue;
            rig.step(1 / 60, undefined, broadPhase);
            if (rig.type !== 'fluid' && rig.type !== 'hair') {
              broadPhase.update(collectTriangleColliderMeshes(scene));
            }
          }
          simulationStep++;
        }
        applySharedSceneKeyframes(sharedRoot, targetTime);
        updateClipRecordsAtTime(targetTime);
        sharedRoot.updateMatrixWorld(true);
        for (const entry of bakeEntries) {
          let capturedFrame: Float32Array | null;
          try {
            capturedFrame = captureSimulationBakeFrame(
              entry.object,
              entry.layout,
              MAX_SIMULATION_BAKE_RAW_BYTES - capturedBytes,
            );
          } catch (cause) {
            if (cause instanceof RangeError && cause.message === 'SIMULATION_BAKE_MEMORY_LIMIT') {
              const limitMb = (MAX_SIMULATION_BAKE_RAW_BYTES / (1024 * 1024)).toFixed(0);
              throw new Error(`Simulation bake reached its ${limitMb} MB memory limit. Shorten the sequence or reduce solver detail.`);
            }
            throw cause;
          }
          if (!capturedFrame) {
            throw new Error(`Could not capture ${entry.object.name || 'simulation'} at frame ${frameIndex + 1}.`);
          }
          capturedBytes += capturedFrame.byteLength;
          if (capturedBytes > MAX_SIMULATION_BAKE_RAW_BYTES) {
            const usedMb = (capturedBytes / (1024 * 1024)).toFixed(1);
            const limitMb = (MAX_SIMULATION_BAKE_RAW_BYTES / (1024 * 1024)).toFixed(0);
            throw new Error(`Simulation bake reached its ${limitMb} MB working-memory limit at ${usedMb} MB. Shorten the sequence or reduce solver detail.`);
          }
          entry.frames.push(capturedFrame);
        }
        if (frameIndex % Math.max(1, Math.floor(fps / 3)) === 0 || frameIndex === frameCount - 1) {
          const progress = Math.round(((frameIndex + 1) / frameCount) * 88);
          setSimulationBakeState({
            phase: 'baking',
            progress,
            message: `Simulating frame ${frameIndex + 1}/${frameCount} · ${fps} fps · ${(capturedBytes / (1024 * 1024)).toFixed(1)} MB · 60 Hz solver`,
          });
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }

      setSimulationBakeState({ phase: 'baking', progress: 92, message: 'Compressing baked simulation frames...' });
      const encodedCaches = new Map<string, ReturnType<typeof createSharedSimulationBakeCache>>();
      for (let index = 0; index < bakeEntries.length; index++) {
        if (bakeCancelledRef.current) throw new Error('SIMULATION_BAKE_CANCELLED');
        const entry = bakeEntries[index];
        const cache = createSharedSimulationBakeCache(
          entry.layout,
          entry.frames,
          fps,
          (frameCount - 1) / fps,
          sourceHash,
        );
        // Release this solver's raw frame arrays as soon as its compressed
        // cache is ready, instead of holding both forms until the whole bake ends.
        entry.frames.length = 0;
        encodedCaches.set(entry.id, cache);
        entry.object.userData.kinetixSimulationBakeCache = cache;
        setSimulationBakeState({
          phase: 'baking',
          progress: 92 + Math.round(((index + 1) / bakeEntries.length) * 4),
          message: `Compressed ${index + 1}/${bakeEntries.length} simulation caches`,
        });
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }

      // The saved source mesh remains at its authored/rest pose; baked frame
      // data lives only in userData, so reloading cannot start at frame N.
      for (const [id, cache] of encodedCaches) {
        const target = findKinetixObjectById(cacheDocumentRoot, id);
        if (!target) throw new Error(`Could not find simulation ${id} in the saved project scene.`);
        target.userData.kinetixSimulationBakeCache = cache;
      }

      applySharedSceneKeyframes(sharedRoot, playheadTimeRef.current);
      for (const object of rebuiltRoots) {
        applySharedSimulationBakeFrame(object, playheadTimeRef.current, sourceHash);
      }
      sharedRoot.updateMatrixWorld(true);
      const bakedDocument = serializeShared3DScene(cacheDocumentRoot);
      if (!bakedDocument) throw new Error('Could not serialize baked simulation caches into the project.');
      documentChangeCallbackRef.current?.(bakedDocument);
      if (selectedId) {
        let selected: THREE.Object3D | null = null;
        sharedRoot.traverse((object) => {
          if (String(object.userData.kinetixId ?? '') === selectedId) selected = object;
        });
        attachSharedSelection(selected, false);
      }
      setSimulationControlRevision((revision) => revision + 1);
      setSimulationBakeState({
        phase: 'done',
        progress: 100,
        frameCount,
        fps,
        message: `Baked ${rebuiltRoots.length} simulations · ${frameCount} frames · ${fps} fps · ready for Preview and Final Render`,
      });
    } catch (cause) {
      const cancelled = bakeCancelledRef.current || (cause instanceof Error && cause.message === 'SIMULATION_BAKE_CANCELLED');
      // A failed/cancelled bake never leaves a half-simulated scene behind.
      const currentRoots = collectSceneSimulationRoots(sharedRoot);
      for (const source of currentRoots) {
        rebuildSharedSceneSimulation(source, { enableGpu: true });
      }
      if (selectedId) {
        let selected: THREE.Object3D | null = null;
        sharedRoot.traverse((object) => {
          if (String(object.userData.kinetixId ?? '') === selectedId) selected = object;
        });
        attachSharedSelection(selected, false);
      }
      applySharedSceneKeyframes(sharedRoot, playheadTimeRef.current);
      sharedRoot.updateMatrixWorld(true);
      documentChangeCallbackRef.current?.(serializeShared3DScene(sharedRoot));
      setSimulationControlRevision((revision) => revision + 1);
      setSimulationBakeState(cancelled
        ? { phase: 'cancelled', progress: 0, message: 'Bake cancelled · live simulation restored.' }
        : {
            phase: 'error', progress: 0,
            message: cause instanceof Error ? cause.message : 'Simulation bake failed.',
          });
    } finally {
      simulationBakeRunningRef.current = false;
    }
  }, [
    exportMode, composition, tracks, clips, collectSceneSimulationRoots,
    updateClipRecordsAtTime, attachSharedSelection,
  ]);

  const clearSimulationBake = useCallback(() => {
    const sharedRoot = sharedSceneRootRef.current;
    if (!sharedRoot || isPlayingRef.current || exportMode || simulationBakeRunningRef.current) return;
    const selectedId = String(selectedSharedObjectRef.current?.userData.kinetixId ?? '');
    const existing = collectSceneSimulationRoots(sharedRoot);
    if (!existing.some((object) => object.userData.kinetixSimulationBakeCache)) return;
    for (const source of existing) {
      rebuildSharedSceneSimulation(source, { enableGpu: true });
    }
    if (selectedId) {
      let selected: THREE.Object3D | null = null;
      sharedRoot.traverse((object) => {
        if (String(object.userData.kinetixId ?? '') === selectedId) selected = object;
      });
      attachSharedSelection(selected, false);
    }
    applySharedSceneKeyframes(sharedRoot, playheadTimeRef.current);
    sharedRoot.updateMatrixWorld(true);
    documentChangeCallbackRef.current?.(serializeShared3DScene(sharedRoot));
    setSimulationControlRevision((revision) => revision + 1);
    setSimulationBakeState({ phase: 'idle', progress: 0, message: 'Bake cache cleared · live solver restored.' });
  }, [exportMode, collectSceneSimulationRoots, attachSharedSelection]);

  useEffect(() => {
    clips.forEach((clip) => {
      if (clip.kind !== 'video' || !clip.src || playheadTime < clip.start || playheadTime > clip.start + clip.duration) return;
      const video = mediaCache.videos.get(clip.src);
      if (!video || video.readyState < 2) return;
      const targetTime = Math.max(0, getClipSourceElapsedTime(clip, playheadTime));
      if (isPlaying && !clip.reversed) {
        video.playbackRate = Math.max(0.1, Math.min(8, clip.speed ?? 1));
        if (video.paused) video.play().catch(() => undefined);
        if (Math.abs(video.currentTime - targetTime) > 0.22) video.currentTime = targetTime;
      } else {
        if (!video.paused) video.pause();
        if (Math.abs(video.currentTime - targetTime) > 0.04) video.currentTime = targetTime;
      }
    });
  }, [clips, playheadTime, isPlaying, mediaCache, renderTick]);

  const sizeStyle = exportMode && exportSize
    ? { width: exportSize.width + 'px', height: exportSize.height + 'px', flex: 'none' as const }
    : {
        width: Math.max(100, zoomLevel) + '%',
        height: Math.max(100, zoomLevel) + '%',
        flex: 'none' as const,
      };
  const pickSharedObject = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const camera = cameraRef.current;
    const root = sharedSceneRootRef.current;
    if (!canvas || !camera || !root || isPlayingRef.current || simulationBakeRunningRef.current) return;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const ndc = new THREE.Vector2(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const intersections = raycaster.intersectObject(root, true);
    let selected: THREE.Object3D | null = null;
    for (const hit of intersections) {
      let candidate: THREE.Object3D | null = hit.object;
      while (candidate && candidate !== root) {
        if (candidate.userData.kinetixObject === true && candidate.userData.kinetixId) {
          selected = candidate;
          break;
        }
        candidate = candidate.parent;
      }
      if (selected) break;
    }
    attachSharedSelection(selected);
  };
  const selectedKeyExists = selectedSharedObjectRef.current
    ? hasSharedSceneKeyframeAtTime(selectedSharedObjectRef.current, Math.max(0, Math.round(playheadTime * 30) / 30))
    : false;
  const selectedSimulation = selectedSharedObjectRef.current?.userData.kinetixSimulation as SceneSimulationRig | undefined;
  const bakeBusy = simulationBakeState.phase === 'baking';
  const simulationTitle = selectedSimulation ? ({
    cloth: 'Cloth / Fabric',
    'soft-body': 'PBD Soft Body',
    'fem-soft-body': 'Tetrahedral FEM',
    fluid: 'SPH Liquid',
    hair: 'Physical Hair / Fur',
  } as const)[selectedSimulation.type] : '';
  void simulationControlRevision;
  return (
    <div ref={viewportRootRef} className="relative shrink-0" style={sizeStyle}>
      <canvas
        ref={canvasRef}
        data-testid="viewport-orbit-webgl"
        onPointerDown={(event) => {
          if (transformDraggingRef.current) return;
          pointerDownRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
          if (canvasRef.current) onPointerDown?.(event, canvasRef.current, 'orbit');
        }}
        onPointerMove={(event) => {
          if (!transformDraggingRef.current && canvasRef.current) onPointerMove?.(event, canvasRef.current, 'orbit');
        }}
        onPointerUp={(event) => {
          const start = pointerDownRef.current;
          pointerDownRef.current = null;
          if (start && start.pointerId === event.pointerId && !transformDraggingRef.current &&
            Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) pickSharedObject(event);
          if (canvasRef.current) onPointerUp?.(event, canvasRef.current, 'orbit');
        }}
        onPointerCancel={(event) => {
          pointerDownRef.current = null;
          if (canvasRef.current) onPointerUp?.(event, canvasRef.current, 'orbit');
        }}
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
        className="block max-w-none max-h-none cursor-grab"
      />
      {!exportMode && (!show3DTools ? (
        <button type="button" onClick={() => setShow3DTools(true)}
          onPointerDown={(event) => event.stopPropagation()}
          title="Open 3D tools · drag the panel after opening"
          className="absolute left-2 top-2 z-30 rounded-md border border-[#45617D] bg-[#0D1722]/95 px-2.5 py-1.5 text-[10px] font-semibold text-[#D8E8FA] shadow-lg backdrop-blur-sm hover:bg-[#19314A]">
          3D Tools
        </button>
      ) : (
        <div ref={toolsPanelRef}
          style={{ left: toolsPanelPosition.x, top: toolsPanelPosition.y }}
          className="absolute z-30 w-[min(360px,calc(100%-16px))] max-w-[calc(100%-8px)]">
          <div className="rounded-md border border-[#35475E] bg-[#0D1722]/95 p-1.5 shadow-xl backdrop-blur-md"
            onPointerDown={(event) => event.stopPropagation()}>
            <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-[#26384B] px-1 pb-1.5">
              <div className="flex min-w-0 cursor-move select-none items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-[#AEC4DC]"
                onPointerDown={beginToolsPanelDrag}
                onPointerMove={moveToolsPanelDrag}
                onPointerUp={endToolsPanelDrag}
                onPointerCancel={endToolsPanelDrag}
                title="Drag this bar to move the tools away from your 3D object">
                <span className="text-[12px] leading-none text-[#718BA7]">⠿</span>
                <span>3D Tools · Drag to Move</span>
              </div>
              <button type="button" onClick={() => { setShow3DTools(false); setShowAddMenu(false); setShowSimulationMenu(false); }}
                className="rounded px-1.5 py-0.5 text-[12px] leading-none text-[#9FB4CB] hover:bg-[#26384B]"
                aria-label="Collapse 3D tools" title="Collapse tools">×</button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <div className="relative">
                <button type="button" disabled={isPlaying || bakeBusy} onClick={() => setShowAddMenu((open) => !open)}
                  aria-expanded={showAddMenu} title="Add a Three.js object to the Kinetix 3D scene"
                  className="rounded bg-[#24517B] px-2 py-1 text-[9px] font-semibold text-white hover:bg-[#326A9F] disabled:opacity-40">+ Add 3D</button>
                {showAddMenu && (
                  <div role="menu" aria-label="Add Three.js primitive" className="absolute left-0 top-full z-50 mt-1 grid w-36 grid-cols-2 gap-1 rounded-md border border-[#35475E] bg-[#101B28] p-1.5 shadow-xl">
                    {([
                      ['cube', 'Cube'], ['sphere', 'Sphere'], ['cylinder', 'Cylinder'],
                      ['cone', 'Cone'], ['torus', 'Torus'], ['plane', 'Plane'],
                    ] as [KinetixPrimitiveKind, string][]).map(([kind, label]) => (
                      <button key={kind} type="button" role="menuitem" onClick={() => addPrimitive(kind)}
                        className="rounded px-2 py-1.5 text-left text-[9px] text-[#D6E5F7] hover:bg-[#244260]">{label}</button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative">
                <button type="button" disabled={isPlaying || bakeBusy} onClick={() => setShowSimulationMenu((open) => !open)}
                  aria-expanded={showSimulationMenu} title="Add a physics simulation to the shared Kinetix 3D scene"
                  className="rounded border border-[#42628A] px-2 py-1 text-[9px] font-semibold text-[#CDE3FB] hover:bg-[#203D58] disabled:opacity-40">+ Add Sim</button>
                {showSimulationMenu && (
                  <div role="menu" aria-label="Add 3D simulation" className="absolute left-0 top-full z-50 mt-1 grid w-44 gap-1 rounded-md border border-[#35475E] bg-[#101B28] p-1.5 shadow-xl">
                    {([
                      ['cloth', 'Cloth / Fabric'],
                      ['soft-body', 'PBD Soft Body'],
                      ['fem-soft-body', 'FEM Soft Body'],
                      ['fluid', 'SPH Liquid'],
                      ['hair', 'Hair / Fur'],
                    ] as [SharedSceneSimulationKind, string][]).map(([kind, label]) => (
                      <button key={kind} type="button" role="menuitem" onClick={() => addSceneSimulation(kind)}
                        className="rounded px-2 py-1.5 text-left text-[9px] text-[#D6E5F7] hover:bg-[#244260]">{label}</button>
                    ))}
                  </div>
                )}
              </div>
              <span className="mx-0.5 h-4 w-px bg-[#35475E]" />
              <span className="max-w-[120px] truncate px-1.5 text-[9px] font-semibold text-[#C8DAF0]">{selectedSharedObjectName || '3D Scene'}</span>
              {selectedSimulation && <button type="button" onClick={() => setShowSimulationControls((open) => !open)}
                aria-expanded={showSimulationControls} className={'rounded px-2 py-1 text-[9px] ' + (showSimulationControls ? 'bg-[#214C3D] text-[#B5F4D1]' : 'text-[#9FB4CB] hover:bg-[#203144]')}>
                Sim Controls
              </button>}
              <span className="mx-0.5 h-4 w-px bg-[#35475E]" />
              {(['translate', 'rotate', 'scale'] as const).map((mode) => (
                <button key={mode} type="button" disabled={!sharedSceneSelectedObjectId || isPlaying || bakeBusy}
                  aria-pressed={gizmoMode === mode} onClick={() => setGizmoMode(mode)}
                  title={mode === 'translate' ? 'Move selected 3D object' : mode === 'rotate' ? 'Rotate selected 3D object' : 'Scale selected 3D object'}
                  className={'rounded px-2 py-1 text-[9px] ' + (gizmoMode === mode ? 'bg-[#24517B] text-white' : 'text-[#9FB4CB] hover:bg-[#203144] disabled:opacity-40')}>
                  {mode === 'translate' ? 'Move' : mode === 'rotate' ? 'Rotate' : 'Scale'}
                </button>
              ))}
              <span className="mx-0.5 h-4 w-px bg-[#35475E]" />
              <button type="button" disabled={!sharedSceneSelectedObjectId || isPlaying} aria-pressed={autoKey}
                onClick={() => setAutoKey((current) => !current)} title="Record a keyframe when the transform drag ends"
                className={'rounded px-2 py-1 text-[9px] ' + (autoKey ? 'bg-[#214C3D] text-[#B5F4D1]' : 'text-[#9FB4CB] hover:bg-[#203144] disabled:opacity-40')}>Auto Key</button>
              <button type="button" disabled={!sharedSceneSelectedObjectId || isPlaying} onClick={toggleSharedSceneKeyframe}
                title={selectedKeyExists ? 'Remove keyframe at the playhead' : 'Add keyframe at the playhead'}
                className={'rounded border px-2 py-1 text-[9px] disabled:opacity-40 ' + (selectedKeyExists ? 'border-[#B58B43] bg-[#3B2E19] text-[#FFE3A1]' : 'border-[#42628A] text-[#C5D9F3] hover:bg-[#203144]')}>
                {selectedKeyExists ? 'Remove Key' : 'Add Key'}
              </button>
              <button type="button" disabled={!sharedSceneSelectedObjectId || isPlaying} onClick={deleteSelectedSharedObject}
                title="Delete selected 3D object" className="rounded border border-[#74404B] px-2 py-1 text-[9px] text-[#F2A6B2] hover:bg-[#3A2029] disabled:opacity-40">Delete</button>
            </div>
          </div>
          {selectedSimulation && showSimulationControls && <div className="mt-2 max-h-[min(62vh,420px)] overflow-y-auto rounded-md border border-[#35475E] bg-[#0D1722]/96 p-3 text-[#C8DAF0] shadow-xl backdrop-blur-md" onPointerDown={(event) => event.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#B7D5F2]">{simulationTitle} Solver</div>
                <div className="mt-0.5 text-[8px] text-[#A2B5CA]">Runs with Timeline playback · settings save with project</div>
              </div>
              <button type="button" onClick={() => setShowSimulationControls(false)} className="rounded px-1.5 py-1 text-[10px] text-[#B0C2D5] hover:bg-[#203144]" aria-label="Close simulation controls">×</button>
            </div>
            <div className="mb-3 rounded border border-[#2D4965] bg-[#111F2E] p-2">
              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                <button type="button" disabled={isPlaying || exportMode || bakeBusy}
                  onClick={() => void runSimulationBake()}
                  title="Bake every simulation in this shared scene from sequence start using the deterministic 60 Hz CPU solver"
                  className="rounded bg-[#245A83] px-2.5 py-1.5 text-[9px] font-semibold text-white hover:bg-[#2E719F] disabled:opacity-40">
                  {simulationBakeState.phase === 'baking' ? 'Baking...' : simulationBakeInfo.valid > 0 ? 'Re-bake All Simulations' : 'Bake All Simulations'}
                </button>
                {simulationBakeState.phase === 'baking' ? (
                  <button type="button" onClick={() => { bakeCancelledRef.current = true; }}
                    className="rounded border border-[#81515B] px-2 py-1.5 text-[9px] text-[#F1BBC3] hover:bg-[#3A242B]">Cancel</button>
                ) : simulationBakeInfo.total > 0 ? (
                  <button type="button" disabled={isPlaying || exportMode || bakeBusy} onClick={clearSimulationBake}
                    className="rounded border border-[#52677E] px-2 py-1.5 text-[9px] text-[#BBD0E6] hover:bg-[#203144] disabled:opacity-40">Clear Bake</button>
                ) : null}
              </div>
              {simulationBakeState.phase === 'baking' && (
                <div className="mb-1 h-1.5 overflow-hidden rounded bg-[#26384A]">
                  <div className="h-full rounded bg-[#62B99A] transition-[width]" style={{ width: simulationBakeState.progress + '%' }} />
                </div>
              )}
              {simulationBakeInfo.valid > 0 ? (
                <div className="text-[8px] text-[#9BE0BE]">
                  {simulationBakeInfo.valid}/{simulationBakeInfo.total} caches valid · {simulationBakeInfo.frameCount} frames · {simulationBakeInfo.fps} fps
                </div>
              ) : simulationBakeInfo.total > 0 ? (
                <div className="text-[8px] text-[#F2C98C]">Bake cache is outdated · re-bake required</div>
              ) : (
                <div className="text-[8px] text-[#8FA7C0]">Not baked · playback uses live physics and can vary with frame timing</div>
              )}
              {simulationBakeState.message && (
                <div className={'mt-1 break-words text-[8px] leading-3 ' + (
                  simulationBakeState.phase === 'error' ? 'text-[#F3A6AE]' :
                  simulationBakeState.phase === 'done' ? 'text-[#9BE0BE]' :
                  simulationBakeState.phase === 'cancelled' ? 'text-[#C9B9A1]' : 'text-[#B3C7DD]'
                )}>{simulationBakeState.message}</div>
              )}
            </div>
            {([
              ['gravity', 'Gravity', 0, 25, 0.1],
              ['wind', 'Wind', -12, 12, 0.1],
              ['stiffness', selectedSimulation.type === 'fluid' ? 'Pressure stiffness' : 'Stiffness', 0.05, 1.5, 0.01],
              ['damping', 'Damping', 0.9, 0.999, 0.001],
            ] as [string, string, number, number, number][]).map(([field, label, min, max, step]) => (
              <label key={field} className="mb-2 block text-[9px] text-[#C4D2E0]">{label} · {Number(selectedSimulation.settings[field] ?? 0).toFixed(field === 'damping' ? 3 : 2)}
                <input type="range" min={min} max={max} step={step} value={THREE.MathUtils.clamp(selectedSimulation.settings[field] ?? min, min, max)} disabled={isPlaying || bakeBusy}
                  onChange={(event) => updateSimulationSetting(field, Number(event.target.value))}
                  onPointerUp={commitSharedSceneEdit} onBlur={commitSharedSceneEdit}
                  className="mt-1 w-full accent-[#72A9EE] disabled:opacity-40" />
              </label>
            ))}
            {selectedSimulation.type === 'fem-soft-body' && <>
              {([
                ['youngsModulus', "Young's modulus", 100, 12000, 100],
                ['poissonRatio', 'Poisson ratio', 0.05, 0.45, 0.01],
                ['density', 'Material density', 0.2, 5, 0.1],
              ] as [string, string, number, number, number][]).map(([field, label, min, max, step]) => (
                <label key={field} className="mb-2 block text-[9px] text-[#C4D2E0]">{label} · {Number(selectedSimulation.settings[field] ?? min).toFixed(field === 'youngsModulus' ? 0 : 2)}
                  <input type="range" min={min} max={max} step={step} value={THREE.MathUtils.clamp(selectedSimulation.settings[field] ?? min, min, max)} disabled={isPlaying || simulationBakeState.phase === 'baking'}
                    onChange={(event) => updateSimulationSetting(field, Number(event.target.value))}
                    onPointerUp={commitSharedSceneEdit} onBlur={commitSharedSceneEdit}
                    className="mt-1 w-full accent-[#72A9EE] disabled:opacity-40" />
                </label>
              ))}
            </>}
            {selectedSimulation.type === 'hair' && <>
              {([
                ['clump', 'Guide clumping', 0, 1, 0.01],
                ['curl', 'Curl', 0, 1.5, 0.01],
              ] as [string, string, number, number, number][]).map(([field, label, min, max, step]) => (
                <label key={field} className="mb-2 block text-[9px] text-[#C4D2E0]">{label} · {Number(selectedSimulation.settings[field] ?? min).toFixed(2)}
                  <input type="range" min={min} max={max} step={step} value={THREE.MathUtils.clamp(selectedSimulation.settings[field] ?? min, min, max)} disabled={isPlaying}
                    onChange={(event) => updateSimulationSetting(field, Number(event.target.value))}
                    onPointerUp={commitSharedSceneEdit} onBlur={commitSharedSceneEdit}
                    className="mt-1 w-full accent-[#72A9EE] disabled:opacity-40" />
                </label>
              ))}
              <div className="text-[8px] text-[#A8BBD0]">{Number(selectedSharedObjectRef.current?.userData.kinetixHairGuideCount ?? 0)} editable guide strands</div>
            </>}
            <p className="mt-2 border-t border-[#26384B] pt-2 text-[8px] leading-4 text-[#A2B5CA]">
              {selectedSimulation.type === 'cloth' ? 'Pinned cloth grid with structural, shear and bend constraints, self-collision and scene mesh contacts.' :
               selectedSimulation.type === 'soft-body' ? 'Deformable spring surface with volume preservation, self-contact and peer surface collision.' :
               selectedSimulation.type === 'fem-soft-body' ? 'Corotational tetrahedral FEM with adaptive explicit substeps. Fracture and implicit offline solving are not included.' :
               selectedSimulation.type === 'fluid' ? '3D SPH liquid with pressure, viscosity, surface reconstruction and foam; WebGPU compute falls back to CPU when unavailable.' :
               'Physical guide strands with spring and bend constraints, wind, gravity, clumping and curl.'}
            </p>
          </div>}
        </div>
      ))}
    </div>
  );
};
