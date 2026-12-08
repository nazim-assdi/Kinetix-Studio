import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KINETIX_3D_VIEWPORT_PROFILE,
  KINETIX_DEFAULT_CAMERA_RADIUS,
  KINETIX_DEFAULT_ORBIT_VIEW,
  KINETIX_ORBIT_DAMPING_SECONDS,
  isSupported3DModelExtension,
  isSupported3DModelFileName,
} from './scene3dViewportProfile';

test('Timeline 3D starts at the exact Scene3DStudio camera pose', () => {
  const camera = KINETIX_3D_VIEWPORT_PROFILE.camera;
  assert.ok(Math.abs(KINETIX_DEFAULT_CAMERA_RADIUS - Math.hypot(6, 3.85, 7)) < 1e-9);
  assert.ok(Math.abs(KINETIX_DEFAULT_ORBIT_VIEW.yaw - Math.atan2(6, 7) * 180 / Math.PI) < 1e-9);
  assert.ok(Math.abs(KINETIX_DEFAULT_ORBIT_VIEW.pitch - Math.asin(3.85 / KINETIX_DEFAULT_CAMERA_RADIUS) * 180 / Math.PI) < 1e-9);
  assert.deepEqual(camera.position, [6, 4.2, 7]);
  assert.deepEqual(camera.target, [0, 0.35, 0]);
  assert.equal(camera.fov, 48);
});

test('Timeline orbit damping matches Three.js OrbitControls decay at 60 Hz', () => {
  const decaySeconds = KINETIX_ORBIT_DAMPING_SECONDS;
  const remainingAfterOneFrame = Math.exp(-(1 / 60) / decaySeconds);
  assert.ok(Math.abs(remainingAfterOneFrame - (1 - KINETIX_3D_VIEWPORT_PROFILE.camera.dampingFactor)) < 1e-9);
});

test('Only supported 3D model formats become Timeline model layers', () => {
  for (const extension of ['glb', 'gltf', 'fbx', 'obj', '.GLB', ' OBJ ']) {
    assert.equal(isSupported3DModelExtension(extension), true, extension);
  }
  for (const extension of ['mtl', 'blend', 'usd', 'usdz', 'png', '', undefined]) {
    assert.equal(isSupported3DModelExtension(extension), false, String(extension));
  }
  assert.equal(isSupported3DModelFileName('creature.high-poly.GLb'), true);
  assert.equal(isSupported3DModelFileName('reference.png'), false);
});
