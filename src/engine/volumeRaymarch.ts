import * as THREE from 'three';
import { encodePyroVolumeToRgba, type PyroVolumeGrid } from './volumePyro';
import { SparsePyroVolumeGrid } from './volumeSparseGrid';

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
  pageTableTexture: THREE.Data3DTexture | null;
  pageData: Uint8Array | null;
  atlasDimensions: [number, number, number] | null;
  pageDimensions: [number, number, number] | null;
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
uniform vec3 uSmokeColor;
uniform vec3 uFireLow;
uniform vec3 uFireHigh;
uniform vec3 uLightDirection;
uniform float uScattering;
uniform float uAmbient;
uniform float uFireEmission;
uniform float uAnisotropy;
uniform int uSparseMode;
uniform sampler3D uPageTable;
uniform vec3 uGridDimensions;
uniform vec3 uBrickDimensions;
uniform vec3 uAtlasDimensions;
uniform vec3 uAtlasLayout;
uniform int uBrickSize;

vec4 sampleSparseVoxel(ivec3 voxel) {
  ivec3 gridSize = ivec3(uGridDimensions);
  ivec3 bounded = clamp(voxel, ivec3(0), gridSize - ivec3(1));
  ivec3 brick = bounded / uBrickSize;
  vec3 pageUv = (vec3(brick) + 0.5) / uBrickDimensions;
  vec4 page = texture(uPageTable, pageUv);
  if (page.a < 0.5) return vec4(0.0);
  vec3 packed = floor(page.rgb * 255.0 + 0.5);
  int slot = int(packed.r) + int(packed.g) * 256 + int(packed.b) * 65536 - 1;
  int side = int(uAtlasLayout.x);
  int slotsPerLayer = side * side;
  int layer = slot / slotsPerLayer;
  int remainder = slot - layer * slotsPerLayer;
  int slotY = remainder / side;
  int slotX = remainder - slotY * side;
  ivec3 local = bounded - brick * uBrickSize;
  ivec3 atlasVoxel = ivec3(slotX * uBrickSize + local.x, slotY * uBrickSize + local.y, layer * uBrickSize + local.z);
  return texture(uVolume, (vec3(atlasVoxel) + 0.5) / uAtlasDimensions);
}

vec4 sampleVolume(vec3 uv) {
  if (uSparseMode == 0) return texture(uVolume, clamp(uv, vec3(0.001), vec3(0.999)));
  vec3 position = clamp(uv, vec3(0.0), vec3(1.0)) * uGridDimensions - 0.5;
  ivec3 base = ivec3(floor(position));
  vec3 fraction = fract(position);
  vec4 c000 = sampleSparseVoxel(base + ivec3(0,0,0));
  vec4 c100 = sampleSparseVoxel(base + ivec3(1,0,0));
  vec4 c010 = sampleSparseVoxel(base + ivec3(0,1,0));
  vec4 c110 = sampleSparseVoxel(base + ivec3(1,1,0));
  vec4 c001 = sampleSparseVoxel(base + ivec3(0,0,1));
  vec4 c101 = sampleSparseVoxel(base + ivec3(1,0,1));
  vec4 c011 = sampleSparseVoxel(base + ivec3(0,1,1));
  vec4 c111 = sampleSparseVoxel(base + ivec3(1,1,1));
  vec4 x00 = mix(c000, c100, fraction.x);
  vec4 x10 = mix(c010, c110, fraction.x);
  vec4 x01 = mix(c001, c101, fraction.x);
  vec4 x11 = mix(c011, c111, fraction.x);
  return mix(mix(x00, x10, fraction.y), mix(x01, x11, fraction.y), fraction.z);
}

float sampleDensity(vec3 uv) {
  return sampleVolume(uv).r;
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
  vec3 texel = 1.0 / (uSparseMode == 0 ? vec3(textureSize(uVolume, 0)) : uGridDimensions);
  for (int stepIndex = 0; stepIndex < 160; stepIndex++) {
    if (stepIndex >= uSteps || accumulated.a > 0.985) break;
    vec3 p = vLocalPosition + rayDir * ((float(stepIndex) + 0.5) * stepLength);
    vec3 uv = clamp(p + 0.5, vec3(0.001), vec3(0.999));
    vec4 sampleValue = sampleVolume(uv);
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
`;

function createRaymarchVisual(
  texture: THREE.Data3DTexture,
  data: Uint8Array,
  dimensions: [number, number, number],
  extent: number,
  sparse = false,
  pageTableTexture: THREE.Data3DTexture | null = null,
  packed?: { pageData: Uint8Array; atlasDimensions: [number, number, number]; pageDimensions: [number, number, number]; layout: [number, number, number]; brickSize: number }
): VolumeRaymarchVisual {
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
      uSparseMode: { value: sparse ? 1 : 0 },
      uPageTable: { value: pageTableTexture ?? texture },
      uGridDimensions: { value: new THREE.Vector3(...dimensions) },
      uBrickDimensions: { value: new THREE.Vector3(...(packed?.pageDimensions ?? [1, 1, 1])) },
      uAtlasDimensions: { value: new THREE.Vector3(...(packed?.atlasDimensions ?? dimensions)) },
      uAtlasLayout: { value: new THREE.Vector3(...(packed?.layout ?? [1, 1, 1])) },
      uBrickSize: { value: packed?.brickSize ?? 8 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(extent, extent, extent), material);
  mesh.name = sparse ? 'Sparse GPU Volume Raymarch' : 'GPU Volume Raymarch';
  mesh.frustumCulled = false;
  return {
    mesh, texture, data, pageTableTexture,
    pageData: packed?.pageData ?? null,
    atlasDimensions: sparse ? packed?.atlasDimensions ?? null : null,
    pageDimensions: sparse ? packed?.pageDimensions ?? null : null,
  };
}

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
  return createRaymarchVisual(texture, data, [...grid.dimensions], extent);
}

type PackedSparseAtlas = {
  data: Uint8Array;
  pageData: Uint8Array;
  atlasDimensions: [number, number, number];
  pageDimensions: [number, number, number];
  layout: [number, number, number];
};

function packSparseVolumeAtlas(grid: SparsePyroVolumeGrid): PackedSparseAtlas {
  const [nx, ny, nz] = grid.dimensions;
  const size = grid.brickSize;
  const pageDimensions: [number, number, number] = [
    Math.ceil(nx / size), Math.ceil(ny / size), Math.ceil(nz / size),
  ];
  const bricks = grid.getAllocatedBrickCoordinates();
  const count = Math.max(1, bricks.length);
  const side = Math.ceil(Math.sqrt(count));
  const layers = Math.ceil(count / (side * side));
  const atlasDimensions: [number, number, number] = [side * size, side * size, layers * size];
  const data = new Uint8Array(atlasDimensions[0] * atlasDimensions[1] * atlasDimensions[2] * 4);
  const pageData = new Uint8Array(pageDimensions[0] * pageDimensions[1] * pageDimensions[2] * 4);
  const pageIndex = (x: number, y: number, z: number) => (z * pageDimensions[1] + y) * pageDimensions[0] + x;
  for (let slot = 0; slot < bricks.length; slot++) {
    const [bx, by, bz] = bricks[slot];
    const encodedId = slot + 1;
    const p = pageIndex(bx, by, bz) * 4;
    pageData[p] = encodedId & 255;
    pageData[p + 1] = (encodedId >>> 8) & 255;
    pageData[p + 2] = (encodedId >>> 16) & 255;
    pageData[p + 3] = 255;
    const layer = Math.floor(slot / (side * side));
    const remainder = slot - layer * side * side;
    const slotY = Math.floor(remainder / side);
    const slotX = remainder - slotY * side;
    for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const gx = bx * size + x, gy = by * size + y, gz = bz * size + z;
      if (gx >= nx || gy >= ny || gz >= nz) continue;
      const ax = slotX * size + x, ay = slotY * size + y, az = layer * size + z;
      const offset = ((az * atlasDimensions[1] + ay) * atlasDimensions[0] + ax) * 4;
      data[offset] = Math.round(THREE.MathUtils.clamp(grid.getVoxel('density', gx, gy, gz), 0, 1) * 255);
      data[offset + 1] = Math.round(THREE.MathUtils.clamp(grid.getVoxel('temperature', gx, gy, gz), 0, 1) * 255);
      data[offset + 2] = Math.round(THREE.MathUtils.clamp(grid.getVoxel('flame', gx, gy, gz), 0, 1) * 255);
      data[offset + 3] = 255;
    }
  }
  return { data, pageData, atlasDimensions, pageDimensions, layout: [side, side, layers] };
}

function createSparseTexture(data: Uint8Array, dimensions: [number, number, number]): THREE.Data3DTexture {
  const texture = new THREE.Data3DTexture(data, dimensions[0], dimensions[1], dimensions[2]);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.wrapR = THREE.ClampToEdgeWrapping;
  texture.unpackAlignment = 1;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/** Creates a sparse brick-atlas raymarcher: the 3D atlas stores only allocated bricks and a page table resolves voxel addresses. */
export function createSparseVolumeRaymarchVisual(grid: SparsePyroVolumeGrid, extent = 1.8): VolumeRaymarchVisual {
  const packed = packSparseVolumeAtlas(grid);
  const texture = createSparseTexture(packed.data, packed.atlasDimensions);
  const pageTableTexture = createSparseTexture(packed.pageData, packed.pageDimensions);
  return createRaymarchVisual(texture, packed.data, [...grid.dimensions], extent, true, pageTableTexture, {
    pageData: packed.pageData, atlasDimensions: packed.atlasDimensions,
    pageDimensions: packed.pageDimensions, layout: packed.layout, brickSize: grid.brickSize,
  });
}

/** Refreshes the GPU brick atlas without constructing a dense CPU volume. */
export function updateSparseVolumeRaymarchVisual(visual: VolumeRaymarchVisual, grid: SparsePyroVolumeGrid): void {
  if (!visual.pageTableTexture || !visual.pageData || !visual.atlasDimensions || !visual.pageDimensions) {
    throw new Error('The raymarch visual was not created with sparse storage.');
  }
  const packed = packSparseVolumeAtlas(grid);
  const sameAtlas = visual.atlasDimensions.every((v, i) => v === packed.atlasDimensions[i]);
  const samePage = visual.pageDimensions.every((v, i) => v === packed.pageDimensions[i]);
  if (!sameAtlas) {
    visual.texture.dispose();
    visual.texture = createSparseTexture(packed.data, packed.atlasDimensions);
    visual.mesh.material.uniforms.uVolume.value = visual.texture;
    visual.data = packed.data;
  } else {
    // Keep the exact backing array owned by Data3DTexture; replacing only the public
    // reference would leave later updates writing into a detached Uint8Array.
    visual.data.set(packed.data);
    visual.texture.needsUpdate = true;
  }
  if (!samePage) {
    visual.pageTableTexture.dispose();
    visual.pageTableTexture = createSparseTexture(packed.pageData, packed.pageDimensions);
    visual.mesh.material.uniforms.uPageTable.value = visual.pageTableTexture;
    visual.pageData = packed.pageData;
  } else {
    visual.pageData.set(packed.pageData);
    visual.pageTableTexture.needsUpdate = true;
  }
  visual.atlasDimensions = packed.atlasDimensions;
  visual.pageDimensions = packed.pageDimensions;
  const uniforms = visual.mesh.material.uniforms;
  uniforms.uGridDimensions.value.set(...grid.dimensions);
  uniforms.uBrickDimensions.value.set(...packed.pageDimensions);
  uniforms.uAtlasDimensions.value.set(...packed.atlasDimensions);
  uniforms.uAtlasLayout.value.set(...packed.layout);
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
  visual.pageTableTexture?.dispose();
  visual.mesh.geometry.dispose();
  visual.mesh.material.dispose();
}
