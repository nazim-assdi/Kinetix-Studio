import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

type ViewportFxOptions = {
  ambientOcclusion: boolean;
  godRays: boolean;
  bloom: boolean;
  vignette: boolean;
  chromaticAberration: boolean;
  colorGrade: boolean;
  lightWorldPosition?: THREE.Vector3;
};

const VignetteShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    offset: { value: 0.82 },
    darkness: { value: 0.34 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float offset; uniform float darkness; varying vec2 vUv;
    void main(){ vec4 color=texture2D(tDiffuse,vUv); vec2 centered=(vUv-0.5)*vec2(1.0,0.86); float edge=smoothstep(offset,1.18,length(centered)*2.0); color.rgb*=1.0-edge*darkness; gl_FragColor=color; }
  `,
};

const ChromaticShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    amount: { value: 0.0022 },
    angle: { value: 0.0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float amount; uniform float angle; varying vec2 vUv;
    void main(){ vec2 axis=normalize(vUv-0.5+vec2(cos(angle),sin(angle))*0.0001); vec2 shift=axis*amount; float r=texture2D(tDiffuse,vUv+shift).r; float g=texture2D(tDiffuse,vUv).g; float b=texture2D(tDiffuse,vUv-shift).b; float a=texture2D(tDiffuse,vUv).a; gl_FragColor=vec4(r,g,b,a); }
  `,
};

const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    exposure: { value: 1.0 },
    contrast: { value: 1.06 },
    saturation: { value: 1.08 },
    temperature: { value: 0.025 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float exposure; uniform float contrast; uniform float saturation; uniform float temperature; varying vec2 vUv;
    void main(){ vec4 source=texture2D(tDiffuse,vUv); vec3 c=source.rgb*exposure; c=(c-0.5)*contrast+0.5; float y=dot(c,vec3(0.2126,0.7152,0.0722)); c=mix(vec3(y),c,saturation); c+=vec3(temperature,-temperature*0.18,-temperature); gl_FragColor=vec4(max(c,vec3(0.0)),source.a); }
  `,
};

const GodRaysShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    lightPosition: { value: new THREE.Vector2(0.5, 0.72) },
    exposure: { value: 0.22 },
    decay: { value: 0.965 },
    density: { value: 0.82 },
    weight: { value: 0.018 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 lightPosition;
    uniform float exposure;
    uniform float decay;
    uniform float density;
    uniform float weight;
    varying vec2 vUv;
    void main() {
      vec2 delta = (vUv - lightPosition) * (density / 32.0);
      vec2 sampleUv = vUv;
      float illumination = 1.0;
      vec3 shafts = vec3(0.0);
      for (int i = 0; i < 32; i++) {
        sampleUv -= delta;
        if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) break;
        vec3 sampleColor = texture2D(tDiffuse, sampleUv).rgb;
        float luminance = dot(sampleColor, vec3(0.2126, 0.7152, 0.0722));
        shafts += sampleColor * smoothstep(0.62, 1.0, luminance) * illumination * weight;
        illumination *= decay;
      }
      vec4 base = texture2D(tDiffuse, vUv);
      gl_FragColor = vec4(base.rgb + shafts * exposure * 4.0, base.a);
    }
  `,
};

export class SceneViewportPostFX3D {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly ssao: SSAOPass;
  private readonly godRays: ShaderPass;
  private readonly bloom: UnrealBloomPass;
  private readonly vignette: ShaderPass;
  private readonly chromatic: ShaderPass;
  private readonly colorGrade: ShaderPass;
  private readonly outputPass: OutputPass;
  private readonly renderPass: RenderPass;
  private readonly projectedLight = new THREE.Vector3();
  private disposed = false;
  private width = 1;
  private height = 1;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.renderer = renderer;
    const size = new THREE.Vector2();
    renderer.getSize(size);
    this.width = Math.max(1, Math.round(size.x));
    this.height = Math.max(1, Math.round(size.y));
    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.ssao = new SSAOPass(scene, camera, this.width, this.height);
    this.ssao.kernelRadius = 12;
    this.ssao.minDistance = 0.005;
    this.ssao.maxDistance = 0.12;
    this.ssao.output = SSAOPass.OUTPUT.Default;
    this.godRays = new ShaderPass(GodRaysShader);
    this.godRays.enabled = false;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), 0.55, 0.38, 0.82);
    this.bloom.enabled = false;
    this.vignette = new ShaderPass(VignetteShader);
    this.vignette.enabled = false;
    this.chromatic = new ShaderPass(ChromaticShader);
    this.chromatic.enabled = false;
    this.colorGrade = new ShaderPass(ColorGradeShader);
    this.colorGrade.enabled = false;
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.ssao);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.godRays);
    this.composer.addPass(this.chromatic);
    this.composer.addPass(this.vignette);
    this.composer.addPass(this.colorGrade);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  setSize(width: number, height: number): void {
    if (this.disposed) return;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.composer.setSize(w, h);
  }

  render(camera: THREE.Camera, options: ViewportFxOptions): void {
    if (this.disposed) return;
    // The active editor camera can change independently of the composer instance.
    this.renderPass.camera = camera;
    this.ssao.camera = camera;
    const useAo = options.ambientOcclusion;
    const useRays = options.godRays;
    this.ssao.enabled = useAo;
    this.godRays.enabled = useRays;
    this.bloom.enabled = options.bloom;
    this.vignette.enabled = options.vignette;
    this.chromatic.enabled = options.chromaticAberration;
    this.colorGrade.enabled = options.colorGrade;
    if (useRays && options.lightWorldPosition) {
      this.projectedLight.copy(options.lightWorldPosition).project(camera);
      const visible = this.projectedLight.z >= -1 && this.projectedLight.z <= 1;
      const uniforms = this.godRays.uniforms;
      (uniforms.lightPosition.value as THREE.Vector2).set(
        THREE.MathUtils.clamp(this.projectedLight.x * 0.5 + 0.5, -0.25, 1.25),
        THREE.MathUtils.clamp(this.projectedLight.y * 0.5 + 0.5, -0.25, 1.25)
      );
      this.godRays.enabled = visible;
    }
    const hasEnabledPostEffect = this.ssao.enabled || this.godRays.enabled || this.bloom.enabled ||
      this.vignette.enabled || this.chromatic.enabled || this.colorGrade.enabled;
    if (!hasEnabledPostEffect) {
      this.renderer.render(this.renderPass.scene, this.renderPass.camera);
      return;
    }
    this.composer.render();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.composer.dispose();
  }
}

let reliefTexture: THREE.DataTexture | null = null;
let toonGradient: THREE.DataTexture | null = null;
let voxelSerial = 0;

function getReliefTexture(): THREE.DataTexture {
  if (reliefTexture) return reliefTexture;
  const size = 192;
  const data = new Uint8Array(size * size);
  const hash = (x: number, y: number): number => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let value = 0;
      let amplitude = 0.55;
      let frequency = 1;
      for (let octave = 0; octave < 4; octave++) {
        const cellX = Math.floor(x / (8 / frequency));
        const cellY = Math.floor(y / (8 / frequency));
        const fx = (x / (8 / frequency)) - cellX;
        const fy = (y / (8 / frequency)) - cellY;
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const a = hash(cellX, cellY);
        const b = hash(cellX + 1, cellY);
        const c = hash(cellX, cellY + 1);
        const d = hash(cellX + 1, cellY + 1);
        const top = THREE.MathUtils.lerp(a, b, sx);
        const bottom = THREE.MathUtils.lerp(c, d, sx);
        value += THREE.MathUtils.lerp(top, bottom, sy) * amplitude;
        amplitude *= 0.5;
        frequency *= 2;
      }
      data[y * size + x] = Math.round(THREE.MathUtils.clamp(value, 0, 1) * 255);
    }
  }
  reliefTexture = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  reliefTexture.wrapS = THREE.RepeatWrapping;
  reliefTexture.wrapT = THREE.RepeatWrapping;
  reliefTexture.repeat.set(3, 3);
  reliefTexture.minFilter = THREE.LinearMipmapLinearFilter;
  reliefTexture.magFilter = THREE.LinearFilter;
  reliefTexture.generateMipmaps = true;
  reliefTexture.colorSpace = THREE.NoColorSpace;
  reliefTexture.needsUpdate = true;
  return reliefTexture;
}

function getToonGradient(): THREE.DataTexture {
  if (toonGradient) return toonGradient;
  toonGradient = new THREE.DataTexture(new Uint8Array([28, 86, 158, 255]), 4, 1, THREE.RedFormat);
  toonGradient.minFilter = THREE.NearestFilter;
  toonGradient.magFilter = THREE.NearestFilter;
  toonGradient.generateMipmaps = false;
  toonGradient.colorSpace = THREE.NoColorSpace;
  toonGradient.needsUpdate = true;
  return toonGradient;
}

export function applyProceduralSurfaceRelief(object: THREE.Object3D, amount: number): number {
  const scale = THREE.MathUtils.clamp(Number.isFinite(amount) ? amount : 0, 0, 2.5);
  let affected = 0;
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const updated = materials.map((material) => {
      const current = material as THREE.MeshStandardMaterial;
      const standard = current.isMeshStandardMaterial
        ? current.clone()
        : new THREE.MeshStandardMaterial({ color: (material as THREE.Material & { color?: THREE.Color }).color ?? 0xffffff });
      if (scale <= 0) {
        standard.bumpMap = null;
        standard.displacementMap = null;
        standard.bumpScale = 0;
        standard.displacementScale = 0;
      } else {
        standard.bumpMap = getReliefTexture();
        standard.bumpScale = scale * 0.12;
        standard.displacementMap = getReliefTexture();
        standard.displacementScale = scale * 0.025;
        standard.displacementBias = -scale * 0.0125;
      }
      standard.needsUpdate = true;
      return standard;
    });
    mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
    affected++;
  });
  return affected;
}

export function applyCelShading(object: THREE.Object3D, enabled: boolean): number {
  let affected = 0;
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const updated = materials.map((material) => {
      if (!enabled && (material as THREE.Material).userData.kinetixCelSource) {
        const source = (material as THREE.Material).userData.kinetixCelSource as THREE.Material;
        return source;
      }
      if (enabled && (material as THREE.Material).userData.kinetixCelMaterial) return material;
      const source = material as THREE.MeshStandardMaterial;
      const toon = new THREE.MeshToonMaterial({
        color: source.color?.clone() ?? new THREE.Color(0xffffff),
        map: source.map ?? null,
        gradientMap: getToonGradient(),
        emissive: source.emissive?.clone() ?? new THREE.Color(0x000000),
        emissiveMap: source.emissiveMap ?? null,
        emissiveIntensity: source.emissiveIntensity ?? 1,
        transparent: source.transparent,
        opacity: source.opacity,
        side: source.side,
        alphaMap: source.alphaMap ?? null,
        alphaTest: source.alphaTest,
        depthWrite: source.depthWrite,
        wireframe: source.wireframe,
      });
      toon.userData.kinetixCelSource = material;
      toon.userData.kinetixCelMaterial = true;
      return toon;
    });
    mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
    affected++;
  });
  return affected;
}

export function applyLowPolyShading(object: THREE.Object3D, enabled: boolean): number {
  let affected = 0;
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const updated = materials.map((material) => {
      const current = material as THREE.MeshStandardMaterial;
      const clone = current.clone();
      clone.flatShading = enabled;
      clone.needsUpdate = true;
      return clone;
    });
    mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
    affected++;
  });
  return affected;
}

function buildMorphTarget(geometry: THREE.BufferGeometry, targetShape: 'sphere' | 'cube' | 'cylinder'): THREE.Float32BufferAttribute | null {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position || position.count < 4) return null;
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (!bounds) return null;
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const half = new THREE.Vector3(Math.max(size.x * 0.5, 1e-5), Math.max(size.y * 0.5, 1e-5), Math.max(size.z * 0.5, 1e-5));
  const target = new Float32Array(position.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).sub(center);
    const nx = v.x / half.x, ny = v.y / half.y, nz = v.z / half.z;
    let tx = nx, ty = ny, tz = nz;
    if (targetShape === 'sphere') {
      const length = Math.max(1e-5, Math.hypot(nx, ny, nz));
      tx = nx / length; ty = ny / length; tz = nz / length;
    } else if (targetShape === 'cube') {
      const edge = Math.max(1e-5, Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz)));
      tx = nx / edge; ty = ny / edge; tz = nz / edge;
    } else {
      const radial = Math.max(1e-5, Math.hypot(nx, nz));
      tx = nx / radial; tz = nz / radial;
    }
    target[i * 3] = center.x + tx * half.x;
    target[i * 3 + 1] = center.y + ty * half.y;
    target[i * 3 + 2] = center.z + tz * half.z;
  }
  return new THREE.Float32BufferAttribute(target, 3);
}

export function applyMorphShape(object: THREE.Object3D, shape: 'sphere' | 'cube' | 'cylinder', weight: number): number {
  const amount = THREE.MathUtils.clamp(Number.isFinite(weight) ? weight : 0, 0, 1);
  let affected = 0;
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
    if (!mesh.userData.kinetixMorphGeometry) mesh.userData.kinetixMorphGeometry = mesh.geometry.clone();
    const base = mesh.userData.kinetixMorphGeometry as THREE.BufferGeometry;
    const morphGeometry = base.clone();
    const morph = buildMorphTarget(morphGeometry, shape);
    if (!morph) { morphGeometry.dispose(); return; }
    morphGeometry.morphAttributes.position = [morph];
    morphGeometry.morphTargetsRelative = false;
    mesh.geometry.dispose();
    mesh.geometry = morphGeometry;
    mesh.updateMorphTargets();
    if (mesh.morphTargetInfluences?.length) mesh.morphTargetInfluences[0] = amount;
    affected++;
  });
  return affected;
}

export function voxelizeMesh(mesh: THREE.Mesh, enabled: boolean, resolution = 18): boolean {
  const current = mesh.userData.kinetixVoxelObject as THREE.InstancedMesh | undefined;
  if (!enabled) {
    if (current) {
      current.parent?.remove(current);
      current.geometry.dispose();
      const material = current.material;
      if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
      else material.dispose();
      mesh.userData.kinetixVoxelObject = undefined;
    }
    mesh.visible = mesh.userData.kinetixVoxelPreviousVisible !== false;
    return true;
  }
  if (current || !mesh.parent || !mesh.geometry.getAttribute('position')) return Boolean(current);
  const geometry = mesh.geometry;
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (!bounds) return false;
  const extent = bounds.getSize(new THREE.Vector3());
  const cell = Math.max(extent.x, extent.y, extent.z, 0.01) / THREE.MathUtils.clamp(Math.round(resolution), 6, 36);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const index = geometry.getIndex();
  const cells = new Map<string, THREE.Vector3>();
  const addTriangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const maxEdge = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const steps = THREE.MathUtils.clamp(Math.ceil(maxEdge / cell * 1.2), 1, 18);
    for (let row = 0; row <= steps; row++) {
      for (let column = 0; column <= steps - row; column++) {
        const u = row / steps;
        const v = column / steps;
        const w = 1 - u - v;
        const point = a.clone().multiplyScalar(w).addScaledVector(b, u).addScaledVector(c, v);
        const ix = Math.floor((point.x - bounds.min.x) / cell);
        const iy = Math.floor((point.y - bounds.min.y) / cell);
        const iz = Math.floor((point.z - bounds.min.z) / cell);
        const key = ix + ':' + iy + ':' + iz;
        if (!cells.has(key)) cells.set(key, new THREE.Vector3(
          bounds.min.x + (ix + 0.5) * cell,
          bounds.min.y + (iy + 0.5) * cell,
          bounds.min.z + (iz + 0.5) * cell
        ));
        if (cells.size >= 12000) return;
      }
    }
  };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const count = index ? index.count / 3 : position.count / 3;
  for (let triangle = 0; triangle < count && cells.size < 12000; triangle++) {
    const ia = index ? index.getX(triangle * 3) : triangle * 3;
    const ib = index ? index.getX(triangle * 3 + 1) : triangle * 3 + 1;
    const ic = index ? index.getX(triangle * 3 + 2) : triangle * 3 + 2;
    a.fromBufferAttribute(position, ia);
    b.fromBufferAttribute(position, ib);
    c.fromBufferAttribute(position, ic);
    addTriangle(a, b, c);
  }
  if (!cells.size) return false;
  const firstMaterial = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const voxelMaterial = firstMaterial instanceof THREE.MeshStandardMaterial
    ? firstMaterial.clone()
    : new THREE.MeshStandardMaterial({ color: 0xb9cce0, roughness: 0.64, metalness: 0.08 });
  const voxelGeometry = new THREE.BoxGeometry(cell * 0.9, cell * 0.9, cell * 0.9);
  const voxel = new THREE.InstancedMesh(voxelGeometry, voxelMaterial, cells.size);
  voxel.name = mesh.name + ' · Voxel';
  voxel.castShadow = mesh.castShadow;
  voxel.receiveShadow = mesh.receiveShadow;
  voxel.position.copy(mesh.position);
  voxel.quaternion.copy(mesh.quaternion);
  voxel.scale.copy(mesh.scale);
  voxel.userData.kinetixId = String(mesh.userData.kinetixId || mesh.uuid) + '-voxel-' + (++voxelSerial);
  voxel.userData.kinetixKind = 'mesh';
  const matrix = new THREE.Matrix4();
  let i = 0;
  for (const point of cells.values()) {
    matrix.makeTranslation(point.x, point.y, point.z);
    voxel.setMatrixAt(i++, matrix);
  }
  voxel.instanceMatrix.needsUpdate = true;
  mesh.parent.add(voxel);
  mesh.userData.kinetixVoxelPreviousVisible = mesh.visible;
  mesh.userData.kinetixVoxelObject = voxel;
  mesh.visible = false;
  return true;
}
