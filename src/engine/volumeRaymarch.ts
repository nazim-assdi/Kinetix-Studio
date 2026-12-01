import * as THREE from 'three';
import { encodePyroVolumeToRgba, type PyroVolumeGrid } from './volumePyro';

export interface VolumeShadingOptions {
  smokeColor: string;
  fireLowColor: string;
  fireHighColor: string;
  densityScale: number;
  heatScale: number;
  scattering: number;
  ambient: number;
  fireEmission: number;
  anisotropy: number;
  steps: number;
}

export const DEFAULT_VOLUME_SHADING: VolumeShadingOptions = {
  smokeColor: '#9BAFC5',
  fireLowColor: '#FF3B12',
  fireHighColor: '#FFF0B5',
  densityScale: 10.5,
  heatScale: 4.2,
  scattering: 0.72,
  ambient: 0.28,
  fireEmission: 2.2,
  anisotropy: 0.35,
  steps: 112,
};

export interface VolumeRaymarchVisual {
  mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  texture: THREE.Data3DTexture;
  data: Uint8Array;
}

const vertexShader = \`
uniform float uExtent;
out vec3 vLocalPosition;
void main() {
  vLocalPosition = position / max(0.001, uExtent);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
\`;

const fragmentShader = \`
precision highp float;
precision highp sampler3D;
in vec3 vLocalPosition;
out vec4 outColor;
uniform sampler3D uVolume;
uniform float uExtent;
uniform float uDensityScale;
uniform float uHeatScale;
uniform int uSteps;
uniform vec3 uSmokeColor;
uniform vec3 uFireLow;
uniform vec3 uFireHigh;
uniform vec3 uLightDirection;
uniform float uScattering;
uniform float uAmbient;
uniform float uFireEmission;
uniform float uAnisotropy;

float sampleDensity(vec3 uv) {
  return texture(uVolume, clamp(uv, vec3(0.001), vec3(0.999))).r;
}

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

  vec3 lightDir = normalize(uLightDirection);
  vec4 accumulated = vec4(0.0);
  float stepLength = exitDistance / float(uSteps);
  vec3 texel = 1.0 / vec3(textureSize(uVolume, 0));
  for (int stepIndex = 0; stepIndex < 160; stepIndex++) {
    if (stepIndex >= uSteps || accumulated.a > 0.985) break;
    vec3 p = vLocalPosition + rayDir * ((float(stepIndex) + 0.5) * stepLength);
    vec3 uv = clamp(p + 0.5, vec3(0.001), vec3(0.999));
    vec4 sampleValue = texture(uVolume, uv);
    float density = sampleValue.r;
    float heat = sampleValue.g;
    float flame = sampleValue.b;
    if (density < 0.002 && flame < 0.002 && heat < 0.002) continue;

    float opticalDepth = max(0.0, density * uDensityScale + flame * uHeatScale) * stepLength;
    float alpha = 1.0 - exp(-opticalDepth);

    // Density gradient supplies a cheap volume normal for directional lighting.
    float gx = sampleDensity(uv + vec3(texel.x, 0.0, 0.0)) - sampleDensity(uv - vec3(texel.x, 0.0, 0.0));
    float gy = sampleDensity(uv + vec3(0.0, texel.y, 0.0)) - sampleDensity(uv - vec3(0.0, texel.y, 0.0));
    float gz = sampleDensity(uv + vec3(0.0, 0.0, texel.z)) - sampleDensity(uv - vec3(0.0, 0.0, texel.z));
    vec3 normal = normalize(vec3(-gx, -gy, -gz) + vec3(0.0001));
    float diffuse = max(0.0, dot(normal, lightDir));
    float phase = clamp(1.0 + uAnisotropy * pow(max(0.0, dot(-rayDir, lightDir)), 2.0), 0.25, 2.0);

    // Short light march approximates self-shadowing without a full transmittance solver.
    float shadowDepth = 0.0;
    for (int shadowStep = 1; shadowStep <= 5; shadowStep++) {
      vec3 shadowUv = uv + lightDir * texel * float(shadowStep * 2);
      shadowDepth += sampleDensity(shadowUv);
    }
    float shadow = exp(-shadowDepth * uScattering * 0.42);
    float lightAmount = uAmbient + (1.0 - uAmbient) * diffuse * shadow * phase;
    vec3 smoke = uSmokeColor * (0.32 + lightAmount * uScattering);

    // Artist-facing blackbody-style ramp: hot cores approach cream/white, cooler flame stays orange.
    float fireHeat = clamp(heat * 0.72 + flame * 0.42, 0.0, 1.0);
    vec3 fire = mix(uFireLow, uFireHigh, smoothstep(0.16, 0.96, fireHeat));
    float fireMask = clamp(flame * 1.55 + heat * 0.06, 0.0, 1.0);
    vec3 color = mix(smoke, fire, fireMask);
    color += fire * flame * uFireEmission * 0.18;
    float contribution = (1.0 - accumulated.a) * alpha;
    accumulated.rgb += contribution * color;
    accumulated.a += contribution;
  }
  if (accumulated.a < 0.002) discard;
  outColor = accumulated;
}
\`;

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
      uDensityScale: { value: DEFAULT_VOLUME_SHADING.densityScale },
      uHeatScale: { value: DEFAULT_VOLUME_SHADING.heatScale },
      uSteps: { value: DEFAULT_VOLUME_SHADING.steps },
      uSmokeColor: { value: new THREE.Color(DEFAULT_VOLUME_SHADING.smokeColor) },
      uFireLow: { value: new THREE.Color(DEFAULT_VOLUME_SHADING.fireLowColor) },
      uFireHigh: { value: new THREE.Color(DEFAULT_VOLUME_SHADING.fireHighColor) },
      uLightDirection: { value: new THREE.Vector3(-0.45, 0.82, 0.36).normalize() },
      uScattering: { value: DEFAULT_VOLUME_SHADING.scattering },
      uAmbient: { value: DEFAULT_VOLUME_SHADING.ambient },
      uFireEmission: { value: DEFAULT_VOLUME_SHADING.fireEmission },
      uAnisotropy: { value: DEFAULT_VOLUME_SHADING.anisotropy },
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

export function setVolumeRaymarchShading(visual: VolumeRaymarchVisual, options: VolumeShadingOptions): void {
  const uniforms = visual.mesh.material.uniforms;
  uniforms.uDensityScale.value = THREE.MathUtils.clamp(options.densityScale, 0.1, 40);
  uniforms.uHeatScale.value = THREE.MathUtils.clamp(options.heatScale, 0, 20);
  uniforms.uSmokeColor.value.set(options.smokeColor);
  uniforms.uFireLow.value.set(options.fireLowColor);
  uniforms.uFireHigh.value.set(options.fireHighColor);
  uniforms.uScattering.value = THREE.MathUtils.clamp(options.scattering, 0, 2);
  uniforms.uAmbient.value = THREE.MathUtils.clamp(options.ambient, 0, 1);
  uniforms.uFireEmission.value = THREE.MathUtils.clamp(options.fireEmission, 0, 8);
  uniforms.uAnisotropy.value = THREE.MathUtils.clamp(options.anisotropy, -0.8, 0.8);
  uniforms.uSteps.value = Math.round(THREE.MathUtils.clamp(options.steps, 24, 160));
  visual.mesh.material.needsUpdate = true;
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
