import * as THREE from 'three';
import { encodePyroVolumeToRgba, type PyroVolumeGrid } from './volumePyro';

export interface VolumeRaymarchVisual {
  mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  texture: THREE.Data3DTexture;
  data: Uint8Array;
}

const vertexShader = `
uniform float uExtent;
out vec3 vLocalPosition;
void main() {
  vLocalPosition = position / max(0.001, uExtent);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = `
precision highp float;
precision highp sampler3D;
in vec3 vLocalPosition;
out vec4 outColor;
uniform sampler3D uVolume;
uniform float uExtent;
uniform float uDensityScale;
uniform float uHeatScale;
uniform int uSteps;
void main() {
  vec3 cameraLocal = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz / max(0.001, uExtent);
  vec3 rayDir = normalize(vLocalPosition - cameraLocal);
  vec3 safeDirection = vec3(
    abs(rayDir.x) < 0.00001 ? 0.00001 : rayDir.x,
    abs(rayDir.y) < 0.00001 ? 0.00001 : rayDir.y,
    abs(rayDir.z) < 0.00001 ? 0.00001 : rayDir.z
  );
  vec3 invDir = 1.0 / safeDirection;
  vec3 t0 = (vec3(-0.5) - vLocalPosition) * invDir;
  vec3 t1 = (vec3(0.5) - vLocalPosition) * invDir;
  vec3 farT = max(t0, t1);
  float exitDistance = min(farT.x, min(farT.y, farT.z));
  if (exitDistance <= 0.0) discard;
  vec4 accumulated = vec4(0.0);
  float stepLength = exitDistance / float(uSteps);
  for (int stepIndex = 0; stepIndex < 160; stepIndex++) {
    if (stepIndex >= uSteps || accumulated.a > 0.985) break;
    vec3 p = vLocalPosition + rayDir * ((float(stepIndex) + 0.5) * stepLength);
    vec4 sampleValue = texture(uVolume, clamp(p + 0.5, 0.001, 0.999));
    float density = sampleValue.r;
    float heat = sampleValue.g;
    float flame = sampleValue.b;
    float mask = sampleValue.a;
    float opticalDepth = max(0.0, density * uDensityScale + flame * uHeatScale) * stepLength;
    float alpha = 1.0 - exp(-opticalDepth);
    vec3 smoke = mix(vec3(0.50, 0.58, 0.68), vec3(0.92, 0.20, 0.07), mask * 0.78);
    vec3 fire = mix(vec3(1.0, 0.25, 0.035), vec3(1.0, 0.82, 0.28), clamp(heat * 0.8 + flame * 0.35, 0.0, 1.0));
    vec3 color = mix(smoke, fire, clamp(flame * 1.8 + heat * 0.08, 0.0, 1.0));
    accumulated.rgb += (1.0 - accumulated.a) * alpha * color;
    accumulated.a += (1.0 - accumulated.a) * alpha;
  }
  if (accumulated.a < 0.002) discard;
  outColor = accumulated;
}
`;

export function createVolumeRaymarchVisual(grid: PyroVolumeGrid, extent = 1.8): VolumeRaymarchVisual {
  const data = encodePyroVolumeToRgba(grid);
  const texture = new THREE.Data3DTexture(data, grid.dimensions[0], grid.dimensions[1], grid.dimensions[2]);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.wrapR = THREE.ClampToEdgeWrapping;
  texture.unpackAlignment = 1;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uVolume: { value: texture },
      uExtent: { value: extent },
      uDensityScale: { value: 10.5 },
      uHeatScale: { value: 4.2 },
      uSteps: { value: 112 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(extent, extent, extent), material);
  mesh.name = 'GPU Volume Raymarch';
  mesh.frustumCulled = false;
  return { mesh, texture, data };
}

export function updateVolumeRaymarchVisual(visual: VolumeRaymarchVisual, grid: PyroVolumeGrid): void {
  const encoded = encodePyroVolumeToRgba(grid);
  if (visual.data.length !== encoded.length) throw new Error('Volume raymarch resolution changed; recreate the visual before updating it.');
  visual.data.set(encoded);
  visual.texture.needsUpdate = true;
}

export function disposeVolumeRaymarchVisual(visual: VolumeRaymarchVisual): void {
  visual.texture.dispose();
  visual.mesh.geometry.dispose();
  visual.mesh.material.dispose();
}
