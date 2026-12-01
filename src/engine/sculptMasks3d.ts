import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export type MaskPaintMode = 'add' | 'remove' | 'blur' | 'smudge';
export type SculptMaskGenerator = 'cavity' | 'curvature' | 'ambient-occlusion' | 'topology' | 'normal' | 'noise' | 'attribute' | 'field' | 'linear-field' | 'radial-field';
export type SculptMaskOperation = 'invert' | 'clear' | 'fill' | 'blur' | 'sharpen' | 'grow' | 'shrink';

type GeometryWithBVH = THREE.BufferGeometry & { boundsTree?: MeshBVH };
const MASK_ATTRIBUTE = 'kinetixMask';

export function ensureSculptMask(geometry: THREE.BufferGeometry): THREE.BufferAttribute {
  const existing = geometry.getAttribute(MASK_ATTRIBUTE);
  if (existing && existing.count === geometry.getAttribute('position')?.count) {
    return existing as THREE.BufferAttribute;
  }
  const count = geometry.getAttribute('position')?.count ?? 0;
  const attribute = new THREE.Float32BufferAttribute(new Float32Array(count), 1);
  geometry.setAttribute(MASK_ATTRIBUTE, attribute);
  return attribute;
}

export function getSculptMaskValues(geometry: THREE.BufferGeometry): Float32Array {
  const attribute = ensureSculptMask(geometry);
  return Float32Array.from({ length: attribute.count }, (_, index) => attribute.getX(index));
}

export function paintSculptMaskBrush(
  geometry: THREE.BufferGeometry,
  options: {
    center: THREE.Vector3;
    radius: number;
    strength: number;
    mode?: MaskPaintMode;
    backface?: boolean;
    viewDirection?: THREE.Vector3;
  }
): number {
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) return 0;
  const mask = ensureSculptMask(geometry);
  const neighbors = buildVertexNeighbors(geometry, position.count);
  const treeGeometry = geometry as GeometryWithBVH;
  const tree = treeGeometry.boundsTree ?? new MeshBVH(geometry);
  treeGeometry.boundsTree = tree;
  const radius = Math.max(0.0001, options.radius);
  const strength = THREE.MathUtils.clamp(options.strength, 0, 1);
  const mode = options.mode ?? 'add';
  const brushSphere = new THREE.Sphere(options.center, radius);
  const index = geometry.index;
  const normalAttribute = geometry.getAttribute('normal');
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const view = options.viewDirection?.clone().normalize() ?? new THREE.Vector3(0, 0, 1);
  const seen = new Set<number>();
  let touched = 0;

  tree.shapecast({
    intersectsBounds: (box) => box.intersectsSphere(brushSphere),
    intersectsTriangle: (_triangle, triangleIndex) => {
      const resolved = tree.resolveTriangleIndex(triangleIndex);
      const offset = resolved * 3;
      const ids = index
        ? [index.getX(offset), index.getX(offset + 1), index.getX(offset + 2)]
        : [offset, offset + 1, offset + 2];
      a.fromBufferAttribute(position, ids[0]);
      b.fromBufferAttribute(position, ids[1]);
      c.fromBufferAttribute(position, ids[2]);
      const faceNormal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      if (options.backface && faceNormal.dot(view) <= 0) return false;

      for (const vertexIndex of ids) {
        if (seen.has(vertexIndex)) continue;
        seen.add(vertexIndex);
        const vertex = new THREE.Vector3().fromBufferAttribute(position, vertexIndex);
        const distance = vertex.distanceTo(options.center);
        if (distance >= radius) continue;
        const falloff = Math.pow(1 - distance / radius, 2);
        const amount = strength * falloff;
        const current = mask.getX(vertexIndex);
        const adjacent = neighbors[vertexIndex] ?? [];
        const neighborAverage = mode === 'blur' || mode === 'smudge'
          ? (adjacent.length ? adjacent.reduce((sum, neighbor) => sum + mask.getX(neighbor), 0) / adjacent.length : current)
          : current;
        let next = current;
        if (mode === 'add') next = THREE.MathUtils.lerp(current, 1, amount);
        else if (mode === 'remove') next = THREE.MathUtils.lerp(current, 0, amount);
        else if (mode === 'blur') next = THREE.MathUtils.lerp(current, neighborAverage, amount);
        else if (mode === 'smudge') next = THREE.MathUtils.lerp(current, neighborAverage, amount * 0.75);
        if (Math.abs(next - current) > 1e-5) {
          mask.setX(vertexIndex, THREE.MathUtils.clamp(next, 0, 1));
          touched += 1;
        }
      }
      return false;
    },
  });

  if (touched) mask.needsUpdate = true;
  return touched;
}

export function applyProjectedMaskShape(
  geometry: THREE.BufferGeometry,
  objectMatrixWorld: THREE.Matrix4,
  camera: THREE.Camera,
  viewport: { left: number; top: number; width: number; height: number },
  points: Array<{ x: number; y: number }>,
  options: { mode?: 'add' | 'remove'; backface?: boolean; lineHalfPlane?: boolean; curveHalfPlane?: boolean } = {}
): number {
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0 || points.length < 2 || viewport.width <= 0 || viewport.height <= 0) return 0;
  const mask = ensureSculptMask(geometry);
  const projected = new THREE.Vector3();
  const world = new THREE.Vector3();
  const normalAttr = geometry.getAttribute('normal');
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(objectMatrixWorld);
  const cameraWorld = new THREE.Vector3();
  camera.getWorldPosition(cameraWorld);
  const mode = options.mode ?? 'add';
  let touched = 0;
  const boundary = points.map((point) => ({ x: point.x, y: point.y }));
  const polygon = options.curveHalfPlane && boundary.length >= 3
    ? (() => {
        const start = boundary[0];
        const nextStart = boundary[1];
        const end = boundary[boundary.length - 1];
        const previousEnd = boundary[boundary.length - 2];
        const startDx = nextStart.x - start.x;
        const startDy = nextStart.y - start.y;
        const endDx = end.x - previousEnd.x;
        const endDy = end.y - previousEnd.y;
        const startLength = Math.max(1, Math.hypot(startDx, startDy));
        const endLength = Math.max(1, Math.hypot(endDx, endDy));
        const reach = Math.hypot(viewport.width, viewport.height) * 2;
        const startNormal = { x: -startDy / startLength, y: startDx / startLength };
        const endNormal = { x: -endDy / endLength, y: endDx / endLength };
        return [
          ...boundary,
          { x: end.x + endNormal.x * reach, y: end.y + endNormal.y * reach },
          { x: start.x + startNormal.x * reach, y: start.y + startNormal.y * reach },
        ];
      })()
    : boundary;
  const lineA = boundary[0], lineB = boundary[1];

  for (let index = 0; index < position.count; index++) {
    world.fromBufferAttribute(position, index).applyMatrix4(objectMatrixWorld);
    projected.copy(world).project(camera);
    if (projected.z < -1 || projected.z > 1) continue;
    const screen = {
      x: viewport.left + (projected.x + 1) * 0.5 * viewport.width,
      y: viewport.top + (1 - projected.y) * 0.5 * viewport.height,
    };
    let inside = false;
    if (options.lineHalfPlane) {
      const side = (lineB.x - lineA.x) * (screen.y - lineA.y) - (lineB.y - lineA.y) * (screen.x - lineA.x);
      inside = side >= 0;
    } else {
      inside = pointInPolygon(screen, polygon);
    }
    if (!inside) continue;

    if (options.backface && normalAttr) {
      const normal = new THREE.Vector3().fromBufferAttribute(normalAttr, index).applyMatrix3(normalMatrix).normalize();
      const toCamera = cameraWorld.clone().sub(world).normalize();
      if (normal.dot(toCamera) <= 0) continue;
    }
    const current = mask.getX(index);
    const next = mode === 'remove' ? 0 : 1;
    if (Math.abs(current - next) > 1e-5) {
      mask.setX(index, next);
      touched += 1;
    }
  }
  if (touched) mask.needsUpdate = true;
  return touched;
}

function pointInPolygon(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    const intersects = ((a.y > point.y) !== (b.y > point.y)) &&
      (point.x < ((b.x - a.x) * (point.y - a.y)) / ((b.y - a.y) || 1e-9) + a.x);
    if (intersects) inside = !inside;
  }
  return inside;
}

export function applyFaceSetMask(geometry: THREE.BufferGeometry, faceIndex: number, wholeGroup = true): number {
  const position = geometry.getAttribute('position');
  if (!position || faceIndex < 0) return 0;
  const mask = ensureSculptMask(geometry);
  const index = geometry.index;
  const group = wholeGroup
    ? geometry.groups.find((entry) => faceIndex * 3 >= entry.start && faceIndex * 3 < entry.start + entry.count)
    : undefined;
  const start = group?.start ?? faceIndex * 3;
  const end = group ? group.start + group.count : start + 3;
  const touched = new Set<number>();
  for (let offset = start; offset < end; offset++) {
    const vertexIndex = index ? index.getX(offset) : offset;
    if (vertexIndex >= 0 && vertexIndex < position.count) {
      mask.setX(vertexIndex, 1);
      touched.add(vertexIndex);
    }
  }
  if (touched.size) mask.needsUpdate = true;
  return touched.size;
}

export function generateProceduralSculptMask(
  geometry: THREE.BufferGeometry,
  generator: SculptMaskGenerator,
  options: { threshold?: number; strength?: number; axis?: THREE.Vector3; scale?: number; aoSamples?: number } = {}
): number {
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) return 0;
  const mask = ensureSculptMask(geometry);
  const normals = geometry.getAttribute('normal');
  if (!normals) geometry.computeVertexNormals();
  const normalAttribute = geometry.getAttribute('normal');
  const neighbors = buildVertexNeighbors(geometry, position.count);
  const axis = options.axis?.clone().normalize() ?? new THREE.Vector3(0, 1, 0);
  const threshold = THREE.MathUtils.clamp(options.threshold ?? 0.35, 0, 1);
  const strength = THREE.MathUtils.clamp(options.strength ?? 1, 0, 1);
  const scale = Math.max(0.001, options.scale ?? 4);
  const averageNormal = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  const aoSamples = Math.max(4, Math.min(48, Math.round(options.aoSamples ?? 16)));
  const geometryWithBvh = geometry as GeometryWithBVH;
  const aoBvh = generator === 'ambient-occlusion'
    ? (geometryWithBvh.boundsTree ?? new MeshBVH(geometry))
    : null;
  if (aoBvh) geometryWithBvh.boundsTree = aoBvh;
  const aoReference = new THREE.Vector3();
  const aoTangent = new THREE.Vector3();
  const aoBitangent = new THREE.Vector3();
  const aoOrigin = new THREE.Vector3();
  const aoDirection = new THREE.Vector3();
  const aoRay = new THREE.Ray();
  let touched = 0;

  for (let index = 0; index < position.count; index++) {
    normal.fromBufferAttribute(normalAttribute, index).normalize();
    let value = 0;
    const adjacent = neighbors[index];
    if (generator === 'normal') {
      value = THREE.MathUtils.clamp((normal.dot(axis) - threshold) / Math.max(0.001, 1 - threshold), 0, 1);
    } else if (generator === 'noise') {
      vertex.fromBufferAttribute(position, index);
      const noise = Math.sin(vertex.x * 12.9898 * scale + vertex.y * 78.233 + vertex.z * 37.719) * 43758.5453;
      value = (noise - Math.floor(noise));
      value = value >= threshold ? 1 : 0;
    } else if (generator === 'field' || generator === 'radial-field') {
      // Spherical falloff field centered at the mesh-local origin.
      vertex.fromBufferAttribute(position, index);
      value = THREE.MathUtils.clamp(1 - vertex.length() / scale, 0, 1);
    } else if (generator === 'linear-field') {
      vertex.fromBufferAttribute(position, index);
      value = THREE.MathUtils.clamp(0.5 + vertex.dot(axis) / (2 * scale), 0, 1);
    } else if (generator === 'attribute') {
      // Prefer source vertex color luminance, then the U coordinate as a scalar attribute.
      const sourceColors = geometry.userData.kinetixMaskBaseColorArray as Float32Array | undefined;
      const color = geometry.getAttribute('color');
      const uv = geometry.getAttribute('uv');
      if (sourceColors || color) {
        const offset = index * 3;
        const red = sourceColors ? sourceColors[offset] : color!.getX(index);
        const green = sourceColors ? sourceColors[offset + 1] : color!.getY(index);
        const blue = sourceColors ? sourceColors[offset + 2] : color!.getZ(index);
        value = (red * 0.2126 + green * 0.7152 + blue * 0.0722);
      } else if (uv) {
        value = uv.getX(index);
      }
    } else if (generator === 'topology') {
      const valence = adjacent.length;
      value = valence <= 4 || valence >= 8 ? 1 : 0;
    } else {
      averageNormal.set(0, 0, 0);
      for (const neighbor of adjacent) averageNormal.add(new THREE.Vector3().fromBufferAttribute(normalAttribute, neighbor).normalize());
      if (adjacent.length) averageNormal.multiplyScalar(1 / adjacent.length).normalize();
      const curvature = adjacent.length ? THREE.MathUtils.clamp((1 - normal.dot(averageNormal)) * 2.5, 0, 1) : 0;
      if (generator === 'curvature') value = curvature;
      else if (generator === 'cavity') value = curvature;
      else if (generator === 'ambient-occlusion') {
        // Cosine-weighted hemisphere rays against the mesh BVH produce a real per-vertex occlusion mask.
        if (aoBvh) {
          aoReference.set(Math.abs(normal.y) < 0.9 ? 0 : 1, Math.abs(normal.y) < 0.9 ? 1 : 0, 0);
          aoTangent.crossVectors(aoReference, normal).normalize();
          aoBitangent.crossVectors(normal, aoTangent).normalize();
          aoOrigin.copy(vertex.fromBufferAttribute(position, index)).addScaledVector(normal, Math.max(0.0005, scale * 0.0002));
          let occlusion = 0;
          for (let sample = 0; sample < aoSamples; sample++) {
            const cosine = Math.sqrt((sample + 0.5) / aoSamples);
            const sine = Math.sqrt(Math.max(0, 1 - cosine * cosine));
            const angle = sample * 2.399963229728653;
            aoDirection.copy(normal).multiplyScalar(cosine)
              .addScaledVector(aoTangent, Math.cos(angle) * sine)
              .addScaledVector(aoBitangent, Math.sin(angle) * sine)
              .normalize();
            aoRay.origin.copy(aoOrigin);
            aoRay.direction.copy(aoDirection);
            const hit = aoBvh.raycastFirst(aoRay, THREE.DoubleSide);
            if (hit && hit.distance > 0 && hit.distance < scale) {
              occlusion += 1 - hit.distance / scale;
            }
          }
          value = THREE.MathUtils.clamp((occlusion / aoSamples) * 1.65, 0, 1);
        } else {
          value = curvature;
        }
      }
    }
    value = value >= threshold ? 1 : value;
    const next = THREE.MathUtils.lerp(mask.getX(index), value, strength);
    if (Math.abs(next - mask.getX(index)) > 1e-5) {
      mask.setX(index, next);
      touched += 1;
    }
  }
  if (touched) mask.needsUpdate = true;
  return touched;
}

export function applyBitmapSculptMask(
  geometry: THREE.BufferGeometry,
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  invert = false
): number {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  if (!position || !uv || width <= 0 || height <= 0 || rgba.length < width * height * 4) return 0;
  const mask = ensureSculptMask(geometry);
  let touched = 0;
  for (let index = 0; index < position.count; index++) {
    const u = THREE.MathUtils.clamp(uv.getX(index), 0, 0.999999);
    const v = THREE.MathUtils.clamp(1 - uv.getY(index), 0, 0.999999);
    const x = Math.floor(u * width), y = Math.floor(v * height);
    const offset = (y * width + x) * 4;
    const luminance = (rgba[offset] * 0.2126 + rgba[offset + 1] * 0.7152 + rgba[offset + 2] * 0.0722) / 255;
    const next = invert ? 1 - luminance : luminance;
    if (Math.abs(mask.getX(index) - next) > 1e-5) {
      mask.setX(index, next);
      touched += 1;
    }
  }
  if (touched) mask.needsUpdate = true;
  return touched;
}

export function applyColorIdSculptMask(
  geometry: THREE.BufferGeometry,
  target: THREE.Color,
  tolerance = 0.12
): number {
  const position = geometry.getAttribute('position');
  const color = geometry.getAttribute('color');
  const baseColors = geometry.userData.kinetixMaskBaseColorArray as Float32Array | undefined;
  if (!position || (!color && !baseColors) || (color && color.itemSize < 3)) return 0;
  const mask = ensureSculptMask(geometry);
  const threshold = THREE.MathUtils.clamp(tolerance, 0.001, 1.5);
  let touched = 0;
  const sample = new THREE.Color();
  for (let index = 0; index < position.count; index++) {
    const offset = index * 3;
    sample.setRGB(
      baseColors ? baseColors[offset] : color!.getX(index),
      baseColors ? baseColors[offset + 1] : color!.getY(index),
      baseColors ? baseColors[offset + 2] : color!.getZ(index)
    );
    const distance = Math.hypot(sample.r - target.r, sample.g - target.g, sample.b - target.b);
    const next = distance <= threshold ? 1 : 0;
    if (mask.getX(index) !== next) {
      mask.setX(index, next);
      touched += 1;
    }
  }
  if (touched) mask.needsUpdate = true;
  return touched;
}

export function processSculptMask(
  geometry: THREE.BufferGeometry,
  operation: SculptMaskOperation,
  strength = 1
): number {
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) return 0;
  const mask = ensureSculptMask(geometry);
  const amount = THREE.MathUtils.clamp(strength, 0, 1);
  if (operation === 'clear' || operation === 'fill') {
    const value = operation === 'fill' ? 1 : 0;
    let changed = 0;
    for (let index = 0; index < mask.count; index++) {
      if (Math.abs(mask.getX(index) - value) > 1e-5) changed += 1;
      mask.setX(index, value);
    }
    mask.needsUpdate = true;
    return changed;
  }
  if (operation === 'invert') {
    for (let index = 0; index < mask.count; index++) mask.setX(index, 1 - mask.getX(index));
    mask.needsUpdate = true;
    return mask.count;
  }

  const neighbors = buildVertexNeighbors(geometry, position.count);
  const source = Float32Array.from({ length: mask.count }, (_, index) => mask.getX(index));
  let changed = 0;
  for (let index = 0; index < mask.count; index++) {
    const current = source[index];
    const adjacent = neighbors[index];
    let next = current;
    if (operation === 'blur') {
      if (adjacent.length) {
        const average = adjacent.reduce((sum, neighbor) => sum + source[neighbor], 0) / adjacent.length;
        next = THREE.MathUtils.lerp(current, average, amount);
      }
    } else if (operation === 'sharpen') {
      const delta = current - 0.5;
      next = THREE.MathUtils.clamp(0.5 + delta * (1 + amount * 3), 0, 1);
    } else if (operation === 'grow') {
      const maxNeighbor = adjacent.reduce((max, neighbor) => Math.max(max, source[neighbor]), current);
      next = THREE.MathUtils.lerp(current, maxNeighbor, amount);
    } else if (operation === 'shrink') {
      const minNeighbor = adjacent.reduce((min, neighbor) => Math.min(min, source[neighbor]), current);
      next = THREE.MathUtils.lerp(current, minNeighbor, amount);
    }
    if (Math.abs(next - current) > 1e-5) changed += 1;
    mask.setX(index, next);
  }
  if (changed) mask.needsUpdate = true;
  return changed;
}

function buildVertexNeighbors(geometry: THREE.BufferGeometry, vertexCount: number): number[][] {
  const index = geometry.index;
  if (index) {
    const links = Array.from({ length: vertexCount }, () => new Set<number>());
    for (let offset = 0; offset + 2 < index.count; offset += 3) {
      const a = index.getX(offset);
      const b = index.getX(offset + 1);
      const c = index.getX(offset + 2);
      if (a >= vertexCount || b >= vertexCount || c >= vertexCount) continue;
      links[a].add(b); links[a].add(c);
      links[b].add(a); links[b].add(c);
      links[c].add(a); links[c].add(b);
    }
    return links.map((set) => Array.from(set));
  }

  // Non-indexed meshes duplicate each triangle's corner vertices. Weld those
  // duplicates by position so mask blur/grow/shrink can cross triangle seams.
  const position = geometry.getAttribute('position');
  const keys: string[] = new Array(vertexCount);
  const verticesByKey = new Map<string, number[]>();
  const adjacentKeys = new Map<string, Set<string>>();
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const key = [
      Math.round(position.getX(vertex) * 1e6),
      Math.round(position.getY(vertex) * 1e6),
      Math.round(position.getZ(vertex) * 1e6),
    ].join(':');
    keys[vertex] = key;
    const members = verticesByKey.get(key) ?? [];
    members.push(vertex);
    verticesByKey.set(key, members);
  }

  for (let offset = 0; offset + 2 < vertexCount; offset += 3) {
    const a = keys[offset], b = keys[offset + 1], c = keys[offset + 2];
    const add = (from: string, to: string) => {
      const neighbors = adjacentKeys.get(from) ?? new Set<string>();
      neighbors.add(to);
      adjacentKeys.set(from, neighbors);
    };
    add(a, b); add(a, c);
    add(b, a); add(b, c);
    add(c, a); add(c, b);
  }

  return keys.map((key) => {
    const neighbors = new Set<number>();
    for (const adjacentKey of adjacentKeys.get(key) ?? []) {
      for (const member of verticesByKey.get(adjacentKey) ?? []) neighbors.add(member);
    }
    return Array.from(neighbors);
  });
}
