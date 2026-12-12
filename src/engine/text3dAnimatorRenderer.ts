import * as THREE from 'three';
import { FontLoader, type Font } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { createOpenTypeTextGeometry, getOpenTypeFontFingerprint } from './opentypeTextGeometry';
import { buildCanvasFontShorthand } from './textFonts';

export interface Text3DRenderOptions {
  clipId: string;
  text: string;
  variant: number;
  localTime: number;
  duration: number;
  intensity: number;
  width: number;
  height: number;
  /** Effective canvas pixel scale (1 for full-resolution export). */
  outputScale?: number;
  fontSize: number;
  fontFamily?: string;
  color: string;
  extrusionDepth?: number;
  onReady?: () => void;
}
export type Text3DMode = 'extruded' | 'cube' | 'cylinder' | 'sphere-orbit' | 'camera-flythrough' | 'flip' | 'helix' | 'shatter' | 'orbit' | 'tunnel' | 'ribbon' | 'fold' | 'parallax' | 'isometric';

export function getText3DPreviewAspect(variant: number, width: number, height: number): number {
  const mode = resolveText3DMode(variant);
  if (mode === 'cube' || mode === 'cylinder') return 1.55;
  if (mode === 'sphere-orbit' || mode === 'orbit' || mode === 'helix') return 1.8;
  return THREE.MathUtils.clamp(width / Math.max(1, height), 2.0, 6.2);
}

export function resolveText3DMode(variant: number): Text3DMode {
  switch (variant) {
    case 3: return 'cube';
    case 4: return 'cylinder';
    case 5: return 'sphere-orbit';
    case 6: return 'flip';
    case 7: return 'camera-flythrough';
    case 10: return 'isometric';
    case 15: return 'shatter';
    case 16: return 'fold';
    case 17: return 'helix';
    case 18: return 'tunnel';
    case 20: return 'parallax';
    case 21: return 'orbit';
    case 22: return 'ribbon';
    default: return 'extruded';
  }
}
interface GlyphState {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  index: number;
  basePosition: THREE.Vector3;
  baseRotation: THREE.Euler;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
}
interface SceneState {
  signature: string;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  root: THREE.Group;
  animatedGroup: THREE.Group;
  glyphs: GlyphState[];
  mainMesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]> | null;
  orbitGroup: THREE.Group | null;
  cylinder: THREE.Mesh | null;
  cubeEdges: THREE.LineSegments | null;
  lastUsed: number;
}

interface EditableGeometryState {
  signature: string;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  root: THREE.Group;
  lastUsed: number;
}

export interface Editable3DTextOptions {
  clipId: string;
  text: string;
  fontSize: number;
  lineHeight?: number;
  fontFamily?: string;
  fontWeight?: number;
  fontStyle?: 'normal' | 'italic';
  fontAssetData?: string;
  fontAssetName?: string;
  color: string;
  sideColor: string;
  bevelColor: string;
  extrusionDepth: number;
  extrusionAngle?: number;
  bevelSize: number;
  bevelSegments: number;
  width: number;
  height: number;
  onReady?: () => void;
}

export interface Editable3DShapeOptions {
  clipId: string;
  shapeType: string;
  width: number;
  height: number;
  depth: number;
  cornerRadius?: number;
  sides?: number;
  fillColor: string;
  sideColor: string;
  bevelColor: string;
  bevelSize: number;
  bevelSegments: number;
  strokeColor: string;
  strokeWidth: number;
  onReady?: () => void;
}

function makeEditableScene(aspect: number): EditableGeometryState {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, aspect, 0.05, 100);
  camera.position.set(0, 0, 8);
  camera.lookAt(0, 0, 0);
  scene.add(new THREE.HemisphereLight(0xE8F2FF, 0x253247, 2));
  const key = new THREE.DirectionalLight(0xFFFFFF, 3.5);
  key.position.set(-3, 5, 7);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x8BCBFF, 1.25);
  fill.position.set(4, 1, 3);
  scene.add(fill);
  const rim = new THREE.PointLight(0x8B5CF6, 20, 18, 2);
  rim.position.set(2, -2, -3);
  scene.add(rim);
  const root = new THREE.Group();
  scene.add(root);
  return { signature: '', scene, camera, root, lastUsed: 0 };
}

function makePolygon(points: Array<[number, number]>): THREE.Shape {
  const shape = new THREE.Shape();
  if (!points.length) return shape;
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  return shape;
}

function makeEditableShape(options: Editable3DShapeOptions): THREE.Shape {
  // Timeline geometry is stored in composition pixels; normalize it to the same
  // world-space scale as the 3D text mesh before building the vector outline.
  const halfW = Math.max(0.05, options.width / 200);
  const halfH = Math.max(0.05, options.height / 200);
  const regular = (count: number, inner = 1): Array<[number, number]> =>
    Array.from({ length: count }, (_, index) => {
      const radius = index % 2 === 0 ? 1 : inner;
      const angle = index / count * Math.PI * 2 - Math.PI / 2;
      return [Math.cos(angle) * Math.min(halfW, halfH) * radius, Math.sin(angle) * Math.min(halfW, halfH) * radius];
    });
  const rectangle = () => makePolygon([[-halfW,-halfH],[halfW,-halfH],[halfW,halfH],[-halfW,halfH]]);
  switch (options.shapeType) {
    case 'circle':
    case 'ring': {
      const radius = Math.min(halfW, halfH);
      const shape = new THREE.Shape();
      shape.absarc(0,0,radius,0,Math.PI*2,false);
      if (options.shapeType === 'ring') {
        const hole = new THREE.Path();
        hole.absarc(0,0,radius*0.58,0,Math.PI*2,true);
        shape.holes.push(hole);
      }
      return shape;
    }
    case 'ellipse': {
      const shape = new THREE.Shape();
      shape.absellipse(0,0,halfW,halfH,0,Math.PI*2,false,0);
      return shape;
    }
    case 'triangle': return makePolygon([[0,halfH],[halfW,-halfH],[-halfW,-halfH]]);
    case 'diamond': return makePolygon([[0,halfH],[halfW,0],[0,-halfH],[-halfW,0]]);
    case 'pentagon': return makePolygon(regular(5));
    case 'hexagon': return makePolygon(regular(6));
    case 'heptagon': return makePolygon(regular(7));
    case 'octagon': return makePolygon(regular(8));
    case 'polygon': return makePolygon(regular(Math.max(3,Math.min(32,Math.round(options.sides ?? 6)))));
    case 'star': return makePolygon(regular(10,0.43));
    case 'star-6': return makePolygon(regular(12,0.48));
    case 'burst': return makePolygon(regular(24,0.55));
    case 'arrow': return makePolygon([[-halfW,-halfH*.28],[halfW*.1,-halfH*.28],[halfW*.1,-halfH],[halfW,0],[halfW*.1,halfH], [halfW*.1,halfH*.28],[-halfW,halfH*.28]]);
    case 'chevron': return makePolygon([[-halfW,-halfH],[-halfW*.12,-halfH],[halfW,0],[-halfW*.12,halfH],[-halfW,halfH],[halfW*.05,0]]);
    case 'plus':
    case 'cross': {
      const arm = options.shapeType === 'cross' ? 0.2 : 0.16;
      return makePolygon([[-halfW*arm,-halfH],[halfW*arm,-halfH],[halfW*arm,-halfH*arm],[halfW,-halfH*arm],[halfW,halfH*arm],[halfW*arm,halfH*arm],[halfW*arm,halfH],[-halfW*arm,halfH],[-halfW*arm,halfH*arm],[-halfW,halfH*arm],[-halfW,-halfH*arm],[-halfW*arm,-halfH*arm]]);
    }
    case 'minus': return makePolygon([[-halfW,-halfH*.16],[halfW,-halfH*.16],[halfW,halfH*.16],[-halfW,halfH*.16]]);
    case 'trapezoid': return makePolygon([[-halfW*.65,halfH],[halfW*.65,halfH],[halfW,-halfH],[-halfW,-halfH]]);
    case 'parallelogram': return makePolygon([[-halfW*.65,halfH],[halfW,halfH],[halfW*.65,-halfH],[-halfW,-halfH]]);
    case 'speech-bubble': return makePolygon([[-halfW,-halfH],[halfW,-halfH],[halfW,halfH*.45],[halfW*.12,halfH*.45],[-halfW*.12,halfH],[-halfW*.08,halfH*.45],[-halfW,halfH*.45]]);
    case 'lightning': return makePolygon([[halfW*.12,halfH],[-halfW*.25,halfH*.1],[-halfW*.01,halfH*.1],[-halfW*.18,-halfH],[halfW*.34,-halfH*.12],[halfW*.05,-halfH*.12]]);
    case 'heart': {
      const shape = new THREE.Shape();
      shape.moveTo(0,-halfH*.82);
      shape.bezierCurveTo(-halfW*.12,-halfH*.55,-halfW,-halfH*.08,-halfW*.9,halfH*.3);
      shape.bezierCurveTo(-halfW*.78,halfH*.9,-halfW*.12,halfH*.86,0,halfH*.42);
      shape.bezierCurveTo(halfW*.12,halfH*.86,halfW*.78,halfH*.9,halfW*.9,halfH*.3);
      shape.bezierCurveTo(halfW,-halfH*.08,halfW*.12,-halfH*.55,0,-halfH*.82);
      return shape;
    }
    case 'cloud': {
      const shape = new THREE.Shape();
      shape.moveTo(-halfW*.78,-halfH*.1);
      shape.bezierCurveTo(-halfW*1.05,-halfH*.58,-halfW*.4,-halfH*.9,-halfW*.12,-halfH*.58);
      shape.bezierCurveTo(halfW*.04,-halfH*1.05,halfW*.72,-halfH*.82,halfW*.68,-halfH*.32);
      shape.bezierCurveTo(halfW*1.12,-halfH*.22,halfW*1.05,halfH*.48,halfW*.58,halfH*.48);
      shape.bezierCurveTo(halfW*.2,halfH*.95,-halfW*.58,halfH*.88,-halfW*.78,halfH*.34);
      shape.bezierCurveTo(-halfW*1.02,halfH*.2,-halfW*1.03,-halfH*.06,-halfW*.78,-halfH*.1);
      return shape;
    }
    case 'lower-third':
      return makePolygon([[-halfW,-halfH],[halfW*.92,-halfH],[halfW,halfH*.55],[halfW*.78,halfH],[ -halfW,halfH]]);
    case 'line':
      return makePolygon([[-halfW,-Math.max(0.015,halfH*.12)],[halfW,-Math.max(0.015,halfH*.12)],[halfW,Math.max(0.015,halfH*.12)],[-halfW,Math.max(0.015,halfH*.12)]]);
    case 'rounded-rect': {
      const radius = Math.min(Math.max(0, (options.cornerRadius ?? 28) / 200), halfW, halfH);
      const shape = new THREE.Shape();
      shape.moveTo(-halfW+radius,-halfH);
      shape.lineTo(halfW-radius,-halfH);
      shape.quadraticCurveTo(halfW,-halfH,halfW,-halfH+radius);
      shape.lineTo(halfW,halfH-radius);
      shape.quadraticCurveTo(halfW,halfH,halfW-radius,halfH);
      shape.lineTo(-halfW+radius,halfH);
      shape.quadraticCurveTo(-halfW,halfH,-halfW,halfH-radius);
      shape.lineTo(-halfW,-halfH+radius);
      shape.quadraticCurveTo(-halfW,-halfH,-halfW+radius,-halfH);
      return shape;
    }
    default: return rectangle();
  }
}

const easeOutCubic = (value: number) => 1 - (1 - THREE.MathUtils.clamp(value, 0, 1)) ** 3;

function createMaterial(variant: number, color: string): THREE.MeshPhysicalMaterial {
  if (variant === 12) return new THREE.MeshPhysicalMaterial({ color: 0xB8C5D4, metalness: 1, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06 });
  if (variant === 13) return new THREE.MeshPhysicalMaterial({ color: 0xE0A52D, metalness: 0.92, roughness: 0.24, clearcoat: 0.9 });
  if (variant === 14) return new THREE.MeshPhysicalMaterial({ color: 0xB9E9FF, metalness: 0.12, roughness: 0.08, transmission: 0.72, thickness: 0.7, transparent: true, opacity: 0.8, clearcoat: 1 });
  if (variant === 11) return new THREE.MeshPhysicalMaterial({ color: 0x1BCBFF, emissive: 0x00A8FF, emissiveIntensity: 2.2, metalness: 0.5, roughness: 0.22 });
  if (variant === 25) return new THREE.MeshPhysicalMaterial({ color: 0xA8F5FF, emissive: 0x2A79FF, emissiveIntensity: 1.4, metalness: 0.82, roughness: 0.18, iridescence: 1, iridescenceIOR: 1.8 });
  if (variant === 23) return new THREE.MeshPhysicalMaterial({ color: 0x85817A, metalness: 0.05, roughness: 0.94 });
  if (variant === 24) return new THREE.MeshPhysicalMaterial({ color: 0xA36A34, metalness: 0.08, roughness: 0.68 });
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    metalness: variant === 2 ? 0.82 : variant === 1 ? 0.34 : 0.18,
    roughness: variant === 2 ? 0.2 : 0.38,
    clearcoat: variant === 2 || variant === 10 ? 0.9 : 0.35,
    clearcoatRoughness: 0.2,
  });
}
function fontSupportsText(font: Font, text: string): boolean {
  const glyphs = (font.data as unknown as { glyphs?: Record<string, unknown> }).glyphs ?? {};
  return [...text.replace(/\r?\n/g, ' ')].every((character) => character === ' ' || character === '\t' || Boolean(glyphs[character]));
}

function textGeometry(text: string, font: Font, depth = 0.18): TextGeometry {
  const geometry = new TextGeometry(text || ' ', {
    font, size: 1, depth: Math.max(0.04, depth), curveSegments: 8,
    bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.022, bevelSegments: 3,
  });
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (box) geometry.translate(
    -(box.max.x + box.min.x) * 0.5,
    -(box.max.y + box.min.y) * 0.5,
    -(box.max.z + box.min.z) * 0.5,
  );
  geometry.computeVertexNormals();
  return geometry;
}
function createCpuExtrudedTextFallback(options: Editable3DTextOptions): HTMLCanvasElement | null {
  try {
    const canvas = document.createElement('canvas');
    const width = Math.max(480, Math.min(2048, Math.ceil(options.width * 1.5)));
    const height = Math.max(270, Math.min(1280, Math.ceil(options.height * 1.5)));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const lines = options.text.split(/\r?\n/);
    const family = (options.fontFamily ?? 'Arial').replace(/["\\]/g, '');
    let fontSize = THREE.MathUtils.clamp(options.fontSize * 1.45, 26, 190);
    const weight = Math.round(THREE.MathUtils.clamp(options.fontWeight ?? 700, 100, 900));
    const style = options.fontStyle === 'italic' ? 'italic' : 'normal';
    const maxWidth = width - 72;
    const setFont = () => { context.font = buildCanvasFontShorthand(family, weight, fontSize, style); };
    setFont();
    for (let attempt = 0; attempt < 20; attempt++) {
      const widest = Math.max(0, ...lines.map((line) => context.measureText(line).width));
      if (widest <= maxWidth && lines.length * fontSize * 1.2 <= height - 48) break;
      fontSize *= 0.88;
      setFont();
    }
    const lineHeight = Math.max(fontSize, (options.lineHeight ?? options.fontSize * 1.18) * 1.5);
    const firstY = height * 0.5 - (lines.length - 1) * lineHeight * 0.5;
    const extrusion = THREE.MathUtils.clamp(options.extrusionDepth * 1.35, 1, 54);
    const angle = (options.extrusionAngle ?? 60) * Math.PI / 180;
    const stepCount = Math.round(THREE.MathUtils.clamp(extrusion / 2, 2, 28));
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.shadowBlur = 0;
    // CPU fallback keeps the selected system/imported font and visible depth when
    // WebGL is unavailable; the normal path above remains real editable mesh geometry.
    for (let step = stepCount; step >= 1; step--) {
      const amount = step / stepCount;
      context.fillStyle = options.sideColor || '#334155';
      context.strokeStyle = options.sideColor || '#334155';
      context.lineWidth = Math.max(1, fontSize * 0.015);
      lines.forEach((line, index) => {
        const x = width * 0.5 + Math.cos(angle) * extrusion * amount;
        const y = firstY + index * lineHeight - Math.sin(angle) * extrusion * amount;
        context.strokeText(line, x, y, maxWidth);
        context.fillText(line, x, y, maxWidth);
      });
    }
    context.fillStyle = options.color;
    context.strokeStyle = options.color;
    context.lineWidth = Math.max(1, fontSize * 0.012);
    lines.forEach((line, index) => {
      const y = firstY + index * lineHeight;
      context.strokeText(line, width * 0.5, y, maxWidth);
      context.fillText(line, width * 0.5, y, maxWidth);
    });
    return canvas;
  } catch {
    return null;
  }
}


function splitTextGlyphs(text: string): string[] {
  const intl = Intl as unknown as {
    Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => {
      segment(value: string): Iterable<{ segment: string }>;
    };
  };
  if (intl.Segmenter) {
    return Array.from(new intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (item) => item.segment);
  }
  return Array.from(text);
}

function makeRasterGlyphs(
  root: THREE.Group,
  text: string,
  options: Text3DRenderOptions,
  material: THREE.MeshPhysicalMaterial,
  mode: Text3DMode = 'extruded',
): GlyphState[] {
  const lines = text.split(/\r?\n/);
  const family = (options.fontFamily ?? 'system-ui').replace(/["\\]/g, '');
  const fontPx = 176;
  const advanceContext = document.createElement('canvas').getContext('2d');
  if (!advanceContext) return [];
  advanceContext.font = buildCanvasFontShorthand(family, 800, fontPx);
  const measured = lines.map((line) => splitTextGlyphs(line).map((character) => ({
    character,
    width: Math.max(0, advanceContext.measureText(character).width),
  })));
  const widest = Math.max(1, ...measured.map((line) => line.reduce((sum, item) => sum + item.width, 0)));
  const scale = Math.min(4.1 / widest, 1.08 / Math.max(fontPx, lines.length * fontPx * 1.18));
  const lineHeight = fontPx * 1.18 * scale;
  const glyphs: GlyphState[] = [];
  let globalIndex = 0;
  measured.forEach((line, lineIndex) => {
    const totalWidth = line.reduce((sum, item) => sum + item.width * scale, 0);
    let cursor = -totalWidth * 0.5;
    for (const item of line) {
      const advance = item.width * scale;
      if (!/\s/.test(item.character)) {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const context = canvas.getContext('2d');
        if (context) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.font = buildCanvasFontShorthand(family, 800, fontPx);
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillStyle = '#FFFFFF';
          context.strokeStyle = '#FFFFFF';
          context.lineJoin = 'round';
          context.lineWidth = 1.25;
          context.strokeText(item.character, canvas.width * 0.5, canvas.height * 0.5);
          context.fillText(item.character, canvas.width * 0.5, canvas.height * 0.5);
          const texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.minFilter = THREE.LinearMipmapLinearFilter;
          texture.magFilter = THREE.LinearFilter;
          const glyphMaterial = material.clone();
          glyphMaterial.map = texture;
          glyphMaterial.transparent = true;
          glyphMaterial.alphaTest = 0.01;
          glyphMaterial.side = THREE.DoubleSide;
          const width = Math.max(0.08, advance * 0.96);
          const height = 0.86;
          const geometry = new THREE.PlaneGeometry(width, height);
          const mesh = new THREE.Mesh(geometry, glyphMaterial);
          let position = new THREE.Vector3(
            cursor + advance * 0.5,
            ((lines.length - 1) * 0.5 - lineIndex) * lineHeight,
            0,
          );
          let rotation = new THREE.Euler();
          if (mode === 'cylinder') {
            const angle = globalIndex / Math.max(1, measured.reduce((sum, row) => sum + row.length, 0)) * Math.PI * 2;
            position = new THREE.Vector3(Math.sin(angle) * 1.34, position.y, Math.cos(angle) * 1.34);
            rotation = new THREE.Euler(0, angle, 0);
          } else if (mode === 'sphere-orbit' || mode === 'orbit') {
            const angle = globalIndex / Math.max(1, measured.reduce((sum, row) => sum + row.length, 0) - 1) * Math.PI * 2 - Math.PI;
            position = new THREE.Vector3(Math.cos(angle) * 1.72, Math.sin(angle * 2) * 0.18 + position.y * 0.25, Math.sin(angle) * 1.72);
            rotation = new THREE.Euler(0, -angle, 0);
          } else if (mode === 'helix') {
            const angle = globalIndex * 0.64;
            position = new THREE.Vector3(Math.cos(angle) * 0.82, position.y + (globalIndex - (measured.reduce((sum, row) => sum + row.length, 0) - 1) * 0.5) * 0.16, Math.sin(angle) * 0.82);
            rotation = new THREE.Euler(0, -angle, 0);
          } else if (mode === 'ribbon') {
            const count = Math.max(1, measured.reduce((sum, row) => sum + row.length, 0));
            const t = globalIndex / Math.max(1, count - 1);
            position.y += Math.sin(t * Math.PI * 2) * 0.22;
            position.z = Math.cos(t * Math.PI * 2) * 0.32;
            rotation = new THREE.Euler(0, -Math.sin(t * Math.PI * 2) * 0.52, Math.sin(t * Math.PI * 2) * 0.08);
          }
          mesh.position.copy(position);
          mesh.rotation.copy(rotation);
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          root.add(mesh);
          glyphs.push({
            mesh,
            index: globalIndex,
            basePosition: position.clone(),
            baseRotation: rotation.clone(),
            velocity: new THREE.Vector3(Math.sin(globalIndex * 91.7) * 1.8, Math.cos(globalIndex * 13.3) * 1.5 + 0.5, Math.cos(globalIndex * 31.9) * 1.7),
            spin: new THREE.Vector3(Math.sin(globalIndex * 3.1), Math.cos(globalIndex * 1.9), Math.sin(globalIndex * 6.7)).multiplyScalar(1.8),
          });
        }
      }
      cursor += advance + 0.035;
      globalIndex += 1;
    }
  });
  return glyphs;
}

function makeGlyphs(root: THREE.Group, text: string, font: Font, material: THREE.MeshPhysicalMaterial, mode: Text3DMode): GlyphState[] {
  const chars = splitTextGlyphs(text.replace(/\n/g, ' '));
  const pieces = chars.map((char) => {
    const geometry = textGeometry(char, font, 0.08);
    return { geometry, width: Math.max(0.16, geometry.boundingBox ? geometry.boundingBox.max.x - geometry.boundingBox.min.x : 0.4) };
  });
  const total = pieces.reduce((sum, item) => sum + item.width + 0.075, 0);
  let cursor = -total * 0.5;
  const glyphs: GlyphState[] = [];
  pieces.forEach((piece, index) => {
    const mesh = new THREE.Mesh(piece.geometry, material.clone());
    let position = new THREE.Vector3(cursor + piece.width * 0.5, 0, 0);
    let rotation = new THREE.Euler();
    if (mode === 'cylinder') {
      const angle = index / Math.max(1, chars.length) * Math.PI * 2;
      position = new THREE.Vector3(Math.sin(angle) * 1.34, 0, Math.cos(angle) * 1.34);
      rotation = new THREE.Euler(0, angle, 0);
    } else if (mode === 'sphere-orbit' || mode === 'orbit') {
      const angle = index / Math.max(1, chars.length - 1) * Math.PI * 2 - Math.PI;
      position = new THREE.Vector3(Math.cos(angle) * 1.72, Math.sin(angle * 2) * 0.18, Math.sin(angle) * 1.72);
      rotation = new THREE.Euler(0, -angle, 0);
    } else if (mode === 'helix') {
      const angle = index * 0.64;
      position = new THREE.Vector3(Math.cos(angle) * 0.82, (index - (chars.length - 1) * 0.5) * 0.16, Math.sin(angle) * 0.82);
      rotation = new THREE.Euler(0, -angle, 0);
    } else if (mode === 'ribbon') {
      const t = index / Math.max(1, chars.length - 1);
      position = new THREE.Vector3(cursor + piece.width * 0.5, Math.sin(t * Math.PI * 2) * 0.22, Math.cos(t * Math.PI * 2) * 0.32);
      rotation = new THREE.Euler(0, -Math.sin(t * Math.PI * 2) * 0.52, Math.sin(t * Math.PI * 2) * 0.08);
    }
    mesh.position.copy(position);
    mesh.rotation.copy(rotation);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    glyphs.push({
      mesh, index, basePosition: position.clone(), baseRotation: rotation.clone(),
      velocity: new THREE.Vector3(Math.sin(index * 91.7) * 1.8, Math.cos(index * 13.3) * 1.5 + 0.5, Math.cos(index * 31.9) * 1.7),
      spin: new THREE.Vector3(Math.sin(index * 3.1), Math.cos(index * 1.9), Math.sin(index * 6.7)).multiplyScalar(1.8),
    });
    cursor += piece.width + 0.075;
  });
  return glyphs;
}

export class Text3DAnimatorRenderer {
  private font: Font | null = null;
  private fontPromise: Promise<Font | null> | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly states = new Map<string, SceneState>();
  private readonly editableStates = new Map<string, EditableGeometryState>();
  private useClock = 0;
  private onFontReady: (() => void) | null = null;
  private bokehComposer: EffectComposer | null = null;
  private bokehRenderPass: RenderPass | null = null;
  private bokehPass: BokehPass | null = null;
  private outputWidth = 768;
  private outputHeight = 384;
  private activeAspect = 2;

  private loadFont(): void {
    if (this.fontPromise) return;
    this.fontPromise = new Promise((resolve) => {
      try {
        const url = new URL('fonts/helvetiker_regular.typeface.json', document.baseURI).toString();
        new FontLoader().load(url, (font) => { this.font = font; resolve(font); this.onFontReady?.(); }, undefined, () => resolve(null));
      } catch { resolve(null); }
    });
  }
  private ensureRenderer(): boolean {
    if (this.renderer) return true;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = this.outputWidth;
      canvas.height = this.outputHeight;
      this.renderer = new THREE.WebGLRenderer({
        canvas, alpha: true, antialias: true, premultipliedAlpha: true,
        preserveDrawingBuffer: true, powerPreference: 'high-performance',
      });
      this.renderer.setSize(this.outputWidth, this.outputHeight, false);
      this.renderer.setPixelRatio(1);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.15;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      return true;
    } catch { return false; }
  }

  private buildState(options: Text3DRenderOptions, font: Font): SceneState {
    const scene = new THREE.Scene();
    const cameraFov = 2 * Math.atan(Math.tan(17 * Math.PI / 180) / this.activeAspect) * 180 / Math.PI;
    const camera = new THREE.PerspectiveCamera(cameraFov, this.activeAspect, 0.05, 100);
    camera.position.set(0, 0, 7.6);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.HemisphereLight(0xDCEBFF, 0x1A2638, 1.8));
    const key = new THREE.DirectionalLight(0xFFFFFF, 3.2);
    key.position.set(-3.5, 5, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key);
    const rim = new THREE.PointLight(0x4BBEFF, 80, 16, 2);
    rim.position.set(4, 1.2, -2.2);
    scene.add(rim);
    const warm = new THREE.PointLight(0xFFB45A, 55, 14, 2);
    warm.position.set(-3, -1.5, 2.5);
    scene.add(warm);

    const root = new THREE.Group();
    const animatedGroup = new THREE.Group();
    scene.add(root);
    root.add(animatedGroup);
    const material = createMaterial(options.variant, options.color);
    const mode = resolveText3DMode(options.variant);
    const selectedSystemFont = options.fontFamily?.trim() ?? '';
    const usesNonDefaultSystemFont = Boolean(selectedSystemFont) &&
      !['helvetiker', 'helvetiker regular'].includes(selectedSystemFont.toLowerCase());
    const rasterText = usesNonDefaultSystemFont || !fontSupportsText(font, options.text);
    let mainMesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]> | null = null;
    let orbitGroup: THREE.Group | null = null;
    let cylinder: THREE.Mesh | null = null;
    let cubeEdges: THREE.LineSegments | null = null;
    let glyphs: GlyphState[] = [];

    if (mode === 'cube') {
      const cube = new THREE.Mesh(
        new THREE.BoxGeometry(2.65, 2, 2),
        new THREE.MeshPhysicalMaterial({ color: 0x15283B, metalness: 0.42, roughness: 0.36, transparent: true, opacity: 0.12, side: THREE.DoubleSide }),
      );
      animatedGroup.add(cube);
      cubeEdges = new THREE.LineSegments(new THREE.EdgesGeometry(cube.geometry), new THREE.LineBasicMaterial({ color: 0x65D6FF, transparent: true, opacity: 0.82 }));
      animatedGroup.add(cubeEdges);
      const positions = [
        new THREE.Vector3(0, 0, 1.015), new THREE.Vector3(0, 0, -1.015),
        new THREE.Vector3(1.34, 0, 0), new THREE.Vector3(-1.34, 0, 0),
        new THREE.Vector3(0, 1.015, 0), new THREE.Vector3(0, -1.015, 0),
      ];
      const rotations = [
        new THREE.Euler(0, 0, 0), new THREE.Euler(0, Math.PI, 0),
        new THREE.Euler(0, Math.PI / 2, 0), new THREE.Euler(0, -Math.PI / 2, 0),
        new THREE.Euler(-Math.PI / 2, 0, 0), new THREE.Euler(Math.PI / 2, 0, 0),
      ];
      const prototypeGroup = new THREE.Group();
      const prototypeGlyphs = rasterText
        ? makeRasterGlyphs(prototypeGroup, options.text, options, material.clone(), 'extruded')
        : makeGlyphs(prototypeGroup, options.text, font, material.clone(), 'extruded');
      const faceBounds = new THREE.Box3().setFromObject(prototypeGroup);
      const faceSize = faceBounds.getSize(new THREE.Vector3());
      const faceFit = Math.min(1.88 / Math.max(0.1, faceSize.x), 1.08 / Math.max(0.1, faceSize.y), 1);
      positions.forEach((position, index) => {
        const faceGroup = index === 0 ? prototypeGroup : new THREE.Group();
        const faceGlyphs = index === 0 ? prototypeGlyphs : prototypeGlyphs.map((prototype) => {
          const mesh = prototype.mesh.clone();
          mesh.position.copy(prototype.basePosition);
          mesh.rotation.copy(prototype.baseRotation);
          faceGroup.add(mesh);
          return {
            ...prototype,
            mesh,
            basePosition: prototype.basePosition.clone(),
            baseRotation: prototype.baseRotation.clone(),
            velocity: prototype.velocity.clone(),
            spin: prototype.spin.clone(),
          };
        });
        faceGroup.scale.setScalar(faceFit);
        faceGroup.position.copy(position);
        faceGroup.rotation.copy(rotations[index]);
        animatedGroup.add(faceGroup);
        glyphs.push(...faceGlyphs);
      });
    } else if (mode === 'cylinder') {
      cylinder = new THREE.Mesh(
        new THREE.CylinderGeometry(1.26, 1.26, 1.6, 72),
        new THREE.MeshPhysicalMaterial({ color: 0x102536, metalness: 0.74, roughness: 0.22, transparent: true, opacity: 0.2, wireframe: true }),
      );
      animatedGroup.add(cylinder);
      glyphs = rasterText
        ? makeRasterGlyphs(animatedGroup, options.text, options, material.clone(), 'cylinder')
        : makeGlyphs(animatedGroup, options.text, font, material.clone(), 'cylinder');

    } else if (mode === 'sphere-orbit' || mode === 'orbit') {
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.76, 48, 32),
        new THREE.MeshPhysicalMaterial({ color: 0x12293D, metalness: 0.82, roughness: 0.18, clearcoat: 1, emissive: 0x062B4B, emissiveIntensity: 0.55 }),
      );
      sphere.castShadow = true;
      sphere.receiveShadow = true;
      animatedGroup.add(sphere);
      orbitGroup = new THREE.Group();
      animatedGroup.add(orbitGroup);
      if (mode === 'sphere-orbit') {
        animatedGroup.add(new THREE.Mesh(
          new THREE.TorusGeometry(1.55, 0.016, 8, 128),
          new THREE.MeshBasicMaterial({ color: 0x63D8FF, transparent: true, opacity: 0.62 }),
        ));
      }
      glyphs = rasterText
        ? makeRasterGlyphs(orbitGroup, options.text, options, material.clone(), 'sphere-orbit')
        : makeGlyphs(orbitGroup, options.text, font, material.clone(), 'sphere-orbit');

    } else if (mode === 'helix' || mode === 'ribbon' || mode === 'shatter' || mode === 'fold' || mode === 'parallax') {
      glyphs = rasterText
        ? makeRasterGlyphs(animatedGroup, options.text, options, material.clone(), mode)
        : makeGlyphs(animatedGroup, options.text, font, material.clone(), mode);
    } else {
      const depth = mode === 'flip' ? 0.24 : mode === 'camera-flythrough' ? 0.42 : 0.2;
      if (options.variant === 11) {
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(5.7, 2.1, 0.18),
          new THREE.MeshPhysicalMaterial({ color: 0x071522, metalness: 0.78, roughness: 0.28, emissive: 0x03253C, emissiveIntensity: 0.35 }),
        );
        sign.position.z = -0.22;
        animatedGroup.add(sign);
        const frame = new THREE.LineSegments(new THREE.EdgesGeometry(sign.geometry), new THREE.LineBasicMaterial({ color: 0x34D5FF }));
        frame.position.copy(sign.position);
        animatedGroup.add(frame);
      }
      glyphs = rasterText
        ? makeRasterGlyphs(animatedGroup, options.text, options, material.clone())
        : makeGlyphs(animatedGroup, options.text, font, material.clone(), 'extruded');
      if (options.variant === 9) {
        const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 9), new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.36 }));
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = -1.35;
        floor.receiveShadow = true;
        animatedGroup.add(floor);
      }
    }

    const bounds = new THREE.Box3().setFromObject(animatedGroup);
    const size = bounds.getSize(new THREE.Vector3());
    const horizontalView = 4.6;
    const verticalView = horizontalView / this.activeAspect;
    const fit = Math.min(horizontalView / Math.max(1.8, size.x), verticalView / Math.max(0.8, size.y), 1.3);
    root.scale.setScalar(fit);
    return { signature: '', scene, camera, root, animatedGroup, glyphs, mainMesh, orbitGroup, cylinder, cubeEdges, lastUsed: ++this.useClock };
  }

  private disposeState(state: SceneState): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    state.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry && !geometries.has(mesh.geometry)) {
        geometries.add(mesh.geometry);
        mesh.geometry.dispose();
      }
      const disposeMaterial = (item: THREE.Material) => {
        if (materials.has(item)) return;
        materials.add(item);
        const mapped = item as THREE.Material & { map?: THREE.Texture | null };
        if (mapped.map && !textures.has(mapped.map)) {
          textures.add(mapped.map);
          mapped.map.dispose();
        }
        item.dispose();
      };
      const material = mesh.material;
      if (Array.isArray(material)) material.forEach(disposeMaterial);
      else if (material) disposeMaterial(material);
    });
  }


  private disposeEditableState(state: EditableGeometryState): void {
    state.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose?.();
      const material = mesh.material;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else material?.dispose();
    });
  }

  private cacheEditableState(clipId: string, signature: string, build: () => EditableGeometryState): EditableGeometryState {
    let state = this.editableStates.get(clipId);
    if (!state || state.signature !== signature) {
      if (state) this.disposeEditableState(state);
      state = build();
      state.signature = signature;
      this.editableStates.set(clipId, state);
    }
    state.lastUsed = ++this.useClock;
    while (this.editableStates.size > 48) {
      const oldest = [...this.editableStates.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (!oldest) break;
      this.disposeEditableState(oldest[1]);
      this.editableStates.delete(oldest[0]);
    }
    return state;
  }

  private fitEditableGeometry(state: EditableGeometryState, aspect: number): void {
    state.root.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(state.root);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    state.root.position.sub(center);
    const viewHeight = 2 * 8 * Math.tan(16 * Math.PI / 180);
    const viewWidth = viewHeight * aspect;
    const fit = Math.min(
      viewWidth * 0.84 / Math.max(0.001, size.x),
      viewHeight * 0.72 / Math.max(0.001, size.y),
      1
    );
    state.root.scale.setScalar(fit);
    state.camera.aspect = aspect;
    state.camera.position.set(0, 0, 8);
    state.camera.lookAt(0, 0, 0);
    state.camera.updateProjectionMatrix();
  }

  renderEditableText(options: Editable3DTextOptions): HTMLCanvasElement | null {
    this.onFontReady = options.onReady ?? this.onFontReady;
    const hasCustomFont = Boolean(options.fontAssetData);
    if (!hasCustomFont) this.loadFont();
    this.activeAspect = Math.max(0.6, Math.min(4, options.width / Math.max(1, options.height)));
    let customGeometry: THREE.BufferGeometry | null = null;
    const selectedSystemFont = options.fontFamily?.trim() ?? '';
    const usesNonDefaultSystemFont = Boolean(selectedSystemFont) &&
      !['helvetiker', 'helvetiker regular'].includes(selectedSystemFont.toLowerCase());
    if (!hasCustomFont && (usesNonDefaultSystemFont || !this.font || !fontSupportsText(this.font, options.text))) {
      // The bundled Helvetiker mesh ignores the user's installed family.
      // Raster extrusion keeps the chosen system font visible; imported fonts
      // still use true OpenType vector geometry above.
      return createCpuExtrudedTextFallback(options);
    }
    if (!this.ensureRenderer()) return createCpuExtrudedTextFallback(options);
    this.outputWidth = Math.max(480, Math.min(1280, Math.ceil(options.width)));
    this.outputHeight = Math.max(270, Math.min(720, Math.ceil(this.outputWidth / this.activeAspect)));
    this.renderer!.setSize(this.outputWidth, this.outputHeight, false);
    const depth = Math.max(0.015, Math.min(2.2, options.extrusionDepth / Math.max(32, options.fontSize) * 0.72));
    const bevelSize = Math.max(0, Math.min(0.32, options.bevelSize / Math.max(32, options.fontSize) * 0.72));
    const signature = [
      options.text, options.fontSize, options.lineHeight ?? 0, options.color, options.sideColor, options.bevelColor,
      options.fontFamily ?? '', options.fontWeight ?? 700, options.fontStyle ?? 'normal',
      getOpenTypeFontFingerprint(options.fontAssetData), depth, options.extrusionAngle ?? 60,
      bevelSize, options.bevelSegments, this.activeAspect,
    ].join("|");
    const cached = this.editableStates.get(options.clipId);
    if (hasCustomFont && (!cached || cached.signature !== signature)) {
      customGeometry = createOpenTypeTextGeometry(options.text, options.fontAssetData!, {
        fontSize: Math.max(0.16, Math.min(7.5, options.fontSize / 64)),
        lineHeight: Math.max(0.16, Math.min(7.5, (options.lineHeight ?? options.fontSize * 1.18) / 64)),
        depth,
        bevelSize,
        bevelSegments: options.bevelSegments,
        extrusionAngle: options.extrusionAngle,
      });
      if (!customGeometry) return createCpuExtrudedTextFallback(options);
    }
    const state = this.cacheEditableState(options.clipId, signature, () => {
      const built = makeEditableScene(this.activeAspect);
      const group = new THREE.Group();
      const lines = options.text.split(/\r?\n/);
      const fontSize = Math.max(0.16, Math.min(7.5, options.fontSize / 64));
      const gap = Math.max(fontSize * 0.86, (options.lineHeight ?? options.fontSize * 1.18) / 64);
      const face = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(options.color),
        metalness: 0.24,
        roughness: 0.28,
        clearcoat: 0.82,
        clearcoatRoughness: 0.16,
      });
      const sides = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(options.sideColor || "#334155"),
        metalness: 0.34,
        roughness: 0.34,
        clearcoat: 0.55,
      });
      const addTextMesh = (geometry: THREE.BufferGeometry, y = 0) => {
        // Shear the actual extruded mesh so the back face follows the editable
        // local-plane direction while the front glyph remains in place.
        if (!customGeometry) {
          const angle = ((options.extrusionAngle ?? 60) * Math.PI) / 180;
          const shearX = Math.cos(angle) * 0.42;
          const shearY = Math.sin(angle) * 0.42;
          const positions = geometry.getAttribute('position') as THREE.BufferAttribute;
          for (let vertex = 0; vertex < positions.count; vertex++) {
            const x = positions.getX(vertex);
            const py = positions.getY(vertex);
            const z = positions.getZ(vertex);
            positions.setXYZ(vertex, x + z * shearX, py + z * shearY, z);
          }
          positions.needsUpdate = true;
          geometry.computeVertexNormals();
          geometry.computeBoundingBox();
          const centeredBox = geometry.boundingBox;
          if (centeredBox) {
            const centerX = (centeredBox.min.x + centeredBox.max.x) * 0.5;
            const centerY = (centeredBox.min.y + centeredBox.max.y) * 0.5;
            geometry.translate(-centerX, -centerY, 0);
          }
        }
        const mesh = new THREE.Mesh(geometry, [face, sides]);
        const bevelEdges = new THREE.EdgesGeometry(geometry, 28);
        const bevelAccent = new THREE.LineSegments(bevelEdges, new THREE.LineBasicMaterial({
          color: options.bevelColor || '#F8FAFC',
          transparent: true,
          opacity: 0.42,
        }));
        mesh.add(bevelAccent);
        mesh.position.y = y;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      };
      if (customGeometry) {
        addTextMesh(customGeometry);
      } else {
        lines.forEach((line, index) => {
          const geometry = new TextGeometry(line || " ", {
            font: this.font!,
            size: fontSize,
            depth,
            curveSegments: 10,
            bevelEnabled: bevelSize > 0,
            bevelThickness: Math.min(depth * 0.38, bevelSize * 0.8),
            bevelSize,
            bevelSegments: Math.max(1, Math.min(8, Math.round(options.bevelSegments || 3))),
          });
          addTextMesh(geometry, ((lines.length - 1) * 0.5 - index) * gap);
        });
      }
      built.root.add(group);
      this.fitEditableGeometry(built, this.activeAspect);
      return built;
    });
    state.camera.aspect = this.activeAspect;
    state.camera.updateProjectionMatrix();
    try {
      this.renderer!.setClearColor(0x000000, 0);
      this.renderer!.render(state.scene, state.camera);
      return this.renderer!.domElement;
    } catch {
      return createCpuExtrudedTextFallback(options);
    }
  }

  renderEditableShape(options: Editable3DShapeOptions): HTMLCanvasElement | null {
    this.onFontReady = options.onReady ?? this.onFontReady;
    if (!this.ensureRenderer()) return null;
    this.activeAspect = Math.max(0.6, Math.min(4, options.width / Math.max(1, options.height)));
    this.outputWidth = Math.max(480, Math.min(1280, Math.ceil(options.width)));
    this.outputHeight = Math.max(270, Math.min(720, Math.ceil(this.outputWidth / this.activeAspect)));
    this.renderer!.setSize(this.outputWidth, this.outputHeight, false);
    // Match the 1/200 composition-pixel scale used by the vector outline.
    const depth = Math.max(0.015, Math.min(3, options.depth / 100));
    const bevelSize = Math.max(0, Math.min(0.34, options.bevelSize / 100));
    const signature = [
      options.shapeType, options.width, options.height, depth, options.cornerRadius ?? 0,
      options.sides ?? 0, options.fillColor, options.sideColor, options.bevelColor,
      bevelSize, options.bevelSegments, options.strokeColor, options.strokeWidth, this.activeAspect,
    ].join("|");
    const state = this.cacheEditableState(options.clipId, signature, () => {
      const built = makeEditableScene(this.activeAspect);
      const shape = makeEditableShape(options);
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth,
        steps: 1,
        bevelEnabled: bevelSize > 0,
        bevelSegments: Math.max(1, Math.min(8, Math.round(options.bevelSegments || 3))),
        bevelThickness: Math.min(depth * 0.35, bevelSize * 0.75),
        bevelSize,
        curveSegments: 12,
      });
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      if (box) geometry.translate(
        -(box.min.x + box.max.x) * 0.5,
        -(box.min.y + box.max.y) * 0.5,
        -box.min.z
      );
      const face = new THREE.MeshPhysicalMaterial({
        color: options.fillColor === "transparent" ? "#64748B" : options.fillColor,
        transparent: options.fillColor === "transparent",
        opacity: options.fillColor === "transparent" ? 0 : 1,
        metalness: 0.18,
        roughness: 0.31,
        clearcoat: 0.7,
      });
      const side = new THREE.MeshPhysicalMaterial({
        color: options.sideColor || options.bevelColor || "#334155",
        metalness: 0.32,
        roughness: 0.34,
        clearcoat: 0.48,
      });
      const mesh = new THREE.Mesh(geometry, [face, side]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      built.root.add(mesh);
      const bevelAccentEdges = new THREE.EdgesGeometry(geometry, 28);
      const bevelAccent = new THREE.LineSegments(bevelAccentEdges, new THREE.LineBasicMaterial({
        color: options.bevelColor || '#F8FAFC',
        transparent: true,
        opacity: 0.42,
      }));
      mesh.add(bevelAccent);
      if (options.strokeWidth > 0) {
        const edges = new THREE.EdgesGeometry(geometry, 36);
        const line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({
          color: options.strokeColor || "#0F172A",
          transparent: true,
          opacity: Math.min(1, options.strokeWidth / 3),
        }));
        built.root.add(line);
      }
      this.fitEditableGeometry(built, this.activeAspect);
      return built;
    });
    state.camera.aspect = this.activeAspect;
    state.camera.updateProjectionMatrix();
    try {
      this.renderer!.setClearColor(0x000000, 0);
      this.renderer!.render(state.scene, state.camera);
      return this.renderer!.domElement;
    } catch {
      return null;
    }
  }

  render(options: Text3DRenderOptions): HTMLCanvasElement | null {
    this.onFontReady = options.onReady ?? this.onFontReady;
    this.activeAspect = getText3DPreviewAspect(options.variant, options.width, options.height);
    const outputScale = Math.max(0.5, Math.min(2, options.outputScale ?? 1));
    const visibleWidth = Math.max(1, Math.min(options.width, options.height * this.activeAspect));
    const requestedWidth = Math.ceil((visibleWidth * outputScale * 2) / 64) * 64;
    // Render 3D text at up to 4K texture width instead of stretching a fixed 768px canvas.
    this.outputWidth = Math.max(768, Math.min(4096, requestedWidth));
    this.outputHeight = Math.max(124, Math.min(2048, Math.round(this.outputWidth / this.activeAspect)));
    this.loadFont();
    if (!this.ensureRenderer() || !this.font) return null;
    this.renderer!.setSize(this.outputWidth, this.outputHeight, false);
    if (this.bokehComposer) this.bokehComposer.setSize(this.outputWidth, this.outputHeight);
    const signature = [options.text, options.variant, options.fontSize, options.fontFamily ?? '', options.color, options.extrusionDepth ?? 0, this.activeAspect].join('|');
    let state = this.states.get(options.clipId);
    if (!state || state.signature !== signature) {
      if (state) this.disposeState(state);
      state = this.buildState(options, this.font);
      state.signature = signature;
      this.states.set(options.clipId, state);
    }
    state.lastUsed = ++this.useClock;
    while (this.states.size > 12) {
      const oldest = [...this.states.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (!oldest) break;
      this.disposeState(oldest[1]);
      this.states.delete(oldest[0]);
    }

    const localTime = Math.max(0, Number.isFinite(options.localTime) ? options.localTime : 0);
    const progress = easeOutCubic(localTime / Math.max(0.15, options.duration));
    const intensity = THREE.MathUtils.clamp(options.intensity, 0, 2);
    const mode = resolveText3DMode(options.variant);
    const group = state.animatedGroup;
    group.position.set(0, 0, 0);
    group.rotation.set(0, 0, 0);
    group.scale.set(1, 1, 1);
    state.camera.position.set(0, 0, 7.6);
    state.camera.fov = 34;
    state.camera.lookAt(0, 0, 0);

    if (state.orbitGroup) state.orbitGroup.rotation.y = localTime * 0.9;
    if (state.cylinder) state.cylinder.rotation.y = localTime * 0.7;
    if (state.cubeEdges) state.cubeEdges.rotation.set(localTime * 0.33, localTime * 0.72, localTime * 0.18);

    if (mode === 'cube') group.rotation.set(localTime * 0.33, localTime * 0.72, localTime * 0.18);
    else if (mode === 'cylinder') group.rotation.y = localTime * 0.8;
    else if (mode === 'flip' && state.mainMesh) state.mainMesh.rotation.y = (1 - progress) * Math.PI + Math.sin(localTime * 2.1) * (1 - progress) * 0.08;
    else if (mode === 'camera-flythrough') {
      const t = THREE.MathUtils.clamp(localTime / Math.max(0.4, options.duration), 0, 1);
      state.camera.position.set(Math.sin(t * Math.PI * 2) * 0.22, Math.sin(t * Math.PI) * 0.14, 7.8 - t * 11.2);
      state.camera.lookAt(0, 0, 0);
      state.camera.fov = 34 - Math.sin(t * Math.PI) * 7;
    } else if (mode === 'tunnel') {
      state.camera.position.z = 7.6 - progress * 3.4;
      state.camera.lookAt(0, 0, 0);
    } else if (mode === 'sphere-orbit') {
      if (state.orbitGroup) state.orbitGroup.rotation.y = localTime * 1.25;
      if (state.mainMesh) state.mainMesh.rotation.z = Math.sin(localTime * 1.8) * 0.16;
    } else if (mode === 'orbit') {
      if (state.orbitGroup) state.orbitGroup.rotation.set(0.24 + Math.sin(localTime * 0.7) * 0.16, localTime * 0.9, 0.18);
    } else if (mode === 'helix') group.rotation.y = localTime * 0.8;
    else if (mode === 'isometric') {
      group.rotation.set(-Math.PI / 6, Math.PI / 4 + Math.sin(localTime * 1.4) * 0.035, 0);
    } else if (mode === 'fold') {
      if (state.glyphs.length) {
        for (const glyph of state.glyphs) {
          const stagger = glyph.index * 0.035;
          const fold = easeOutCubic((localTime - stagger) / Math.max(0.22, options.duration));
          glyph.mesh.rotation.y = glyph.baseRotation.y + (1 - fold) * (glyph.index % 2 ? -1 : 1) * Math.PI * 0.72;
          glyph.mesh.position.z = glyph.basePosition.z + Math.sin(fold * Math.PI) * 0.08;
        }
      } else if (state.mainMesh) {
        const fold = easeOutCubic(localTime / Math.max(0.22, options.duration));
        state.mainMesh.rotation.y = (1 - fold) * Math.PI * 0.72;
      }
    } else if (mode === 'parallax') {
      if (state.glyphs.length) {
        for (const glyph of state.glyphs) {
          const phase = localTime * (1.5 + (glyph.index % 5) * 0.16) + glyph.index * 0.7;
          glyph.mesh.position.set(glyph.basePosition.x, glyph.basePosition.y + Math.sin(phase) * 0.14, glyph.basePosition.z + Math.cos(phase * 0.76) * 0.28);
          glyph.mesh.rotation.y = glyph.baseRotation.y + Math.sin(phase) * 0.12;
        }
      } else if (state.mainMesh) {
        state.mainMesh.position.y = Math.sin(localTime * 1.6) * 0.14;
        state.mainMesh.position.z = Math.cos(localTime * 1.2) * 0.22;
      }
    } else if (mode === 'ribbon') {
      group.rotation.y = Math.sin(localTime * 0.8) * 0.28;
      if (state.glyphs.length) {
        for (const glyph of state.glyphs) {
          glyph.mesh.rotation.y = glyph.baseRotation.y + Math.sin(localTime * 2.4 + glyph.index * 0.42) * 0.26 * intensity;
          glyph.mesh.position.z = glyph.basePosition.z + Math.sin(localTime * 2 + glyph.index * 0.55) * 0.12;
        }
      } else if (state.mainMesh) {
        state.mainMesh.rotation.y = Math.sin(localTime * 2.4) * 0.22 * intensity;
        state.mainMesh.position.z = Math.sin(localTime * 2) * 0.12;
      }
    } else if (mode === 'shatter') {
      const amount = THREE.MathUtils.clamp((localTime / Math.max(0.15, options.duration) - 0.18) * 1.45, 0, 1);
      const travel = amount * amount;
      if (state.glyphs.length) {
        for (const glyph of state.glyphs) {
          glyph.mesh.position.copy(glyph.basePosition).addScaledVector(glyph.velocity, travel * 1.8 * intensity);
          glyph.mesh.rotation.set(
            glyph.baseRotation.x + glyph.spin.x * travel,
            glyph.baseRotation.y + glyph.spin.y * travel,
            glyph.baseRotation.z + glyph.spin.z * travel,
          );
        }
      } else if (state.mainMesh) {
        state.mainMesh.position.set(travel * 0.8 * intensity, travel * 0.5 * intensity, travel * -0.65 * intensity);
        state.mainMesh.rotation.set(travel * 0.6, travel * 0.9, travel * 0.4);
      }
    }

    if (state.glyphs.length > 0 && !['fold', 'parallax', 'ribbon', 'shatter'].includes(mode)) {
      const revealDuration = Math.max(0.18, options.duration * 0.62);
      const glyphCount = Math.max(1, ...state.glyphs.map((glyph) => glyph.index + 1));
      for (const glyph of state.glyphs) {
        const stagger = glyph.index / glyphCount * revealDuration * 0.7;
        const reveal = easeOutCubic((localTime - stagger) / revealDuration);
        glyph.mesh.position.copy(glyph.basePosition);
        glyph.mesh.position.y += (1 - reveal) * 0.34;
        glyph.mesh.scale.setScalar(0.62 + reveal * 0.38);
        glyph.mesh.rotation.copy(glyph.baseRotation);
        glyph.mesh.rotation.x += (1 - reveal) * 0.13;
        glyph.mesh.rotation.y += (1 - reveal) * (glyph.index % 2 ? -0.11 : 0.11);
        glyph.mesh.rotation.z += (1 - reveal) * (glyph.index % 2 ? -0.04 : 0.04);
      }
    }

    state.camera.aspect = this.activeAspect;
    state.camera.fov = 2 * Math.atan(Math.tan(17 * Math.PI / 180) / this.activeAspect) * 180 / Math.PI;
    state.camera.updateProjectionMatrix();
    if (options.variant === 8) {
      try {
        if (!this.bokehComposer) {
          this.bokehComposer = new EffectComposer(this.renderer!);
          this.bokehRenderPass = new RenderPass(state.scene, state.camera);
          this.bokehPass = new BokehPass(state.scene, state.camera, {
            focus: 4.2, aperture: 0.0007, maxblur: 0.012,
          });
          this.bokehComposer.addPass(this.bokehRenderPass);
          this.bokehComposer.addPass(this.bokehPass);
          this.bokehComposer.setSize(this.outputWidth, this.outputHeight);
        }
        this.bokehRenderPass!.scene = state.scene;
        this.bokehRenderPass!.camera = state.camera;
        this.bokehPass!.scene = state.scene;
        this.bokehPass!.camera = state.camera;
        const uniforms = this.bokehPass!.uniforms as unknown as { focus: { value: number }; aperture: { value: number }; maxblur: { value: number } };
        uniforms.focus.value = 4.2 - progress * 2.4;
        uniforms.aperture.value = 0.00045 + Math.sin(localTime * 1.6) * 0.00008;
        uniforms.maxblur.value = 0.012;
        this.bokehComposer!.render();
      } catch {
        this.renderer!.render(state.scene, state.camera);
      }
    } else {
      this.renderer!.render(state.scene, state.camera);
    }
    return this.renderer!.domElement;
  }

  dispose(): void {
    for (const state of this.states.values()) this.disposeState(state);
    this.states.clear();
    for (const state of this.editableStates.values()) this.disposeEditableState(state);
    this.editableStates.clear();
    this.bokehComposer?.dispose();
    this.bokehComposer = null;
    this.bokehRenderPass = null;
    this.bokehPass = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.font = null;
    this.fontPromise = null;
  }
}
