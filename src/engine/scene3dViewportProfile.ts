import type { ViewportOrbitState } from '../types/editor';

/**
 * Shared viewport profile for Scene3DStudio and the Timeline Orbit renderer.
 * Keep camera, tone mapping, environment and key lighting in one place so
 * both workspaces display the same Three.js scene with the same baseline.
 */
export const KINETIX_3D_VIEWPORT_PROFILE = Object.freeze({
  background: '#101722',
  pixelRatioMax: 1.5,
  toneMappingExposure: 1.05,
  camera: Object.freeze({
    fov: 48,
    near: 0.01,
    far: 4000,
    position: [6, 4.2, 7] as const,
    target: [0, 0.35, 0] as const,
    minDistance: 0.35,
    maxDistance: 500,
    dampingFactor: 0.065,
  }),
  environment: Object.freeze({
    preset: 'room',
    intensity: 0.9,
    blur: 0.04,
  }),
  lighting: Object.freeze({
    hemisphere: Object.freeze({
      skyColor: 0xddeaff,
      groundColor: 0x252b35,
      intensity: 1.2,
    }),
    key: Object.freeze({
      color: 0xffffff,
      intensity: 2.1,
      position: [4, 8, 5] as const,
      shadowMapSize: 2048,
      shadowNear: 0.1,
      shadowFar: 50,
      shadowBounds: 12,
      shadowBias: -0.00015,
      shadowNormalBias: 0.025,
    }),
    ground: Object.freeze({
      color: '#111A26',
      roughness: 0.92,
      metalness: 0.02,
      size: 200,
      y: -1,
    }),
  }),
  /** Timeline transform coordinates are composition pixels, Studio units are meters. */
  timelineUnitsPerPixel: 0.001,
});

const cameraOffsetX = KINETIX_3D_VIEWPORT_PROFILE.camera.position[0] - KINETIX_3D_VIEWPORT_PROFILE.camera.target[0];
const cameraOffsetY = KINETIX_3D_VIEWPORT_PROFILE.camera.position[1] - KINETIX_3D_VIEWPORT_PROFILE.camera.target[1];
const cameraOffsetZ = KINETIX_3D_VIEWPORT_PROFILE.camera.position[2] - KINETIX_3D_VIEWPORT_PROFILE.camera.target[2];
const defaultRadius = Math.hypot(cameraOffsetX, cameraOffsetY, cameraOffsetZ);

export const KINETIX_DEFAULT_ORBIT_VIEW: ViewportOrbitState = Object.freeze({
  yaw: Math.atan2(cameraOffsetX, cameraOffsetZ) * 180 / Math.PI,
  pitch: Math.asin(cameraOffsetY / defaultRadius) * 180 / Math.PI,
  zoom: 1,
  panX: 0,
  panY: 0,
});

export const KINETIX_DEFAULT_CAMERA_RADIUS = defaultRadius;

export interface KinetixOrbitCameraPose {
  target: [number, number, number];
  position: [number, number, number];
}

/** Resolve the settled camera pose shared by live Orbit preview and final export. */
export function resolveKinetixOrbitCameraPose(orbit: ViewportOrbitState): KinetixOrbitCameraPose {
  const radius = KINETIX_DEFAULT_CAMERA_RADIUS / Math.max(0.2, Math.min(15, orbit.zoom));
  const yaw = (orbit.yaw * Math.PI) / 180;
  const pitch = (Math.max(-82, Math.min(82, orbit.pitch)) * Math.PI) / 180;
  const target: [number, number, number] = [
    orbit.panX * KINETIX_3D_VIEWPORT_PROFILE.timelineUnitsPerPixel,
    KINETIX_3D_VIEWPORT_PROFILE.camera.target[1] - orbit.panY * KINETIX_3D_VIEWPORT_PROFILE.timelineUnitsPerPixel,
    KINETIX_3D_VIEWPORT_PROFILE.camera.target[2],
  ];
  const direction: [number, number, number] = [
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch),
  ];
  return {
    target,
    position: [
      target[0] + direction[0] * radius,
      target[1] + direction[1] * radius,
      target[2] + direction[2] * radius,
    ],
  };
}
// OrbitControls applies dampingFactor to the residual rotation delta once per
// frame. Convert that discrete 60 Hz decay to an exponential time constant so
// the custom Timeline orbit interpolator has the same perceived damping.
export const KINETIX_ORBIT_DAMPING_SECONDS =
  -1 / (60 * Math.log(1 - KINETIX_3D_VIEWPORT_PROFILE.camera.dampingFactor));

/** File assets are timeline-capable 3D models only for formats with a supported browser loader. */
export function isSupported3DModelExtension(extension?: string): boolean {
  const normalized = (extension ?? '').trim().toLowerCase().replace(/^\./, '');
  return normalized === 'glb' || normalized === 'gltf' || normalized === 'fbx' || normalized === 'obj';
}

export function isSupported3DModelFileName(fileName?: string): boolean {
  const extension = fileName?.split('.').pop();
  return isSupported3DModelExtension(extension);
}
