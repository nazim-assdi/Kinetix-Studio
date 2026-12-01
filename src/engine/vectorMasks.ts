export type VectorMaskPrimitive = 'rectangle' | 'rounded-rectangle' | 'ellipse' | 'polygon' | 'stroke' | 'linear' | 'radial' | 'noise';
export type VectorMaskOperation = 'replace' | 'union' | 'subtract' | 'intersect' | 'add' | 'multiply';

export interface VectorMaskNode {
  id: string;
  name: string;
  enabled: boolean;
  primitive: VectorMaskPrimitive;
  operation: VectorMaskOperation;
  center: [number, number];
  size: [number, number];
  rotation: number;
  feather: number;
  strength: number;
  strokeWidth?: number;
  points?: Array<[number, number]>;
  noiseScale?: number;
  noiseSeed?: number;
}

export interface VectorMaskGraph {
  nodes: VectorMaskNode[];
  defaultValue: number;
  inverted: boolean;
  selectedNodeId?: string;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const smoothstep = (a: number, b: number, value: number) => {
  const t = clamp01((value - a) / Math.max(1e-8, b - a));
  return t * t * (3 - 2 * t);
};

function rotate(point: [number, number], center: [number, number], radians: number): [number, number] {
  const x = point[0] - center[0], y = point[1] - center[1];
  const c = Math.cos(radians), s = Math.sin(radians);
  return [x * c + y * s, -x * s + y * c];
}

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function polygonContains(x: number, y: number, points: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    const crosses = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function valueNoise(x: number, y: number, seed: number): number {
  const hash = (ix: number, iy: number) => {
    const value = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453;
    return value - Math.floor(value);
  };
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = smoothstep(0, 1, x - ix), fy = smoothstep(0, 1, y - iy);
  const a = hash(ix, iy) * (1 - fx) + hash(ix + 1, iy) * fx;
  const b = hash(ix, iy + 1) * (1 - fx) + hash(ix + 1, iy + 1) * fx;
  return a * (1 - fy) + b * fy;
}

function evaluateNode(node: VectorMaskNode, x: number, y: number): number {
  const local = rotate([x, y], node.center, node.rotation * Math.PI / 180);
  const halfX = Math.max(1e-6, Math.abs(node.size[0]) / 2);
  const halfY = Math.max(1e-6, Math.abs(node.size[1]) / 2);
  const px = local[0], py = local[1];
  let distance = 0;
  if (node.primitive === 'rectangle' || node.primitive === 'rounded-rectangle') {
    const qx = Math.abs(px) - halfX, qy = Math.abs(py) - halfY;
    const radius = node.primitive === 'rounded-rectangle' ? Math.min(halfX, halfY) * 0.18 : 0;
    distance = Math.hypot(Math.max(qx + radius, 0), Math.max(qy + radius, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    return clamp01(1 - smoothstep(-node.feather, Math.max(1e-5, node.feather), distance));
  }
  if (node.primitive === 'ellipse') {
    const normalized = Math.hypot(px / halfX, py / halfY);
    distance = (normalized - 1) * Math.min(halfX, halfY);
    return clamp01(1 - smoothstep(-node.feather, Math.max(1e-5, node.feather), distance));
  }
  if (node.primitive === 'polygon') {
    const points = node.points && node.points.length >= 3
      ? node.points
      : [
          [node.center[0] - halfX, node.center[1] - halfY] as [number, number],
          [node.center[0] + halfX, node.center[1] - halfY] as [number, number],
          [node.center[0] + halfX, node.center[1] + halfY] as [number, number],
          [node.center[0] - halfX, node.center[1] + halfY] as [number, number],
        ];
    const worldPoints = points.map((point) => rotate(point, node.center, node.rotation * Math.PI / 180));
    let edgeDistance = Infinity;
    for (let i = 0; i < worldPoints.length; i++) {
      const a = worldPoints[i], b = worldPoints[(i + 1) % worldPoints.length];
      edgeDistance = Math.min(edgeDistance, segmentDistance(px, py, a[0], a[1], b[0], b[1]));
    }
    const signed = polygonContains(px, py, worldPoints) ? -edgeDistance : edgeDistance;
    return clamp01(1 - smoothstep(-node.feather, Math.max(1e-5, node.feather), signed));
  }
  if (node.primitive === 'stroke') {
    const points = node.points && node.points.length >= 2
      ? node.points
      : [
          [node.center[0] - halfX, node.center[1]] as [number, number],
          [node.center[0] + halfX, node.center[1]] as [number, number],
        ];
    let nearest = Infinity;
    for (let i = 0; i < points.length - 1; i++) {
      const a = rotate(points[i], node.center, node.rotation * Math.PI / 180);
      const b = rotate(points[i + 1], node.center, node.rotation * Math.PI / 180);
      nearest = Math.min(nearest, segmentDistance(px, py, a[0], a[1], b[0], b[1]));
    }
    distance = nearest - Math.max(0.0005, (node.strokeWidth ?? 0.025) / 2);
    return clamp01(1 - smoothstep(-node.feather, Math.max(1e-5, node.feather), distance));
  }
  if (node.primitive === 'linear') return clamp01(0.5 + px / Math.max(1e-6, Math.abs(node.size[0])));
  if (node.primitive === 'radial') return clamp01(1 - Math.hypot(px / halfX, py / halfY));
  const scale = Math.max(0.01, node.noiseScale ?? 8);
  return valueNoise(px * scale + 17, py * scale - 31, node.noiseSeed ?? 13);
}

export function createVectorMaskGraph(): VectorMaskGraph {
  return {
    nodes: [{
      id: 'vector-ellipse', name: 'Ellipse Vector', enabled: true, primitive: 'ellipse',
      operation: 'replace', center: [0.5, 0.5], size: [0.7, 0.7], rotation: 0,
      feather: 0.005, strength: 1,
    }],
    defaultValue: 0,
    inverted: false,
    selectedNodeId: 'vector-ellipse',
  };
}

export function evaluateVectorMaskGraph(graph: VectorMaskGraph, x: number, y: number): number {
  let value = clamp01(graph.defaultValue);
  for (const node of graph.nodes) {
    if (!node.enabled) continue;
    const sampled = evaluateNode(node, x, y);
    const amount = clamp01(node.strength);
    if (node.operation === 'replace') value += (sampled - value) * amount;
    else if (node.operation === 'union') value = Math.max(value, sampled * amount);
    else if (node.operation === 'add') value = Math.min(1, value + sampled * amount);
    else if (node.operation === 'subtract') value *= 1 - sampled * amount;
    else if (node.operation === 'intersect') value = Math.min(value, value + (sampled - value) * amount);
    else value *= 1 - amount + sampled * amount;
  }
  value = clamp01(value);
  return graph.inverted ? 1 - value : value;
}

export function evaluateVectorMaskTile(graph: VectorMaskGraph, width: number, height: number): Float32Array {
  const safeWidth = Math.max(1, Math.min(8192, Math.round(width)));
  const safeHeight = Math.max(1, Math.min(8192, Math.round(height)));
  const values = new Float32Array(safeWidth * safeHeight);
  for (let y = 0; y < safeHeight; y++) for (let x = 0; x < safeWidth; x++) {
    values[y * safeWidth + x] = evaluateVectorMaskGraph(graph, (x + 0.5) / safeWidth, (y + 0.5) / safeHeight);
  }
  return values;
}

export function parseVectorMaskGraph(input: unknown): VectorMaskGraph {
  if (!input || typeof input !== 'object') throw new Error('Vector mask graph must be a JSON object.');
  const root = input as Record<string, unknown>;
  if (!Array.isArray(root.nodes) || root.nodes.length > 256) throw new Error('Vector mask graph must contain no more than 256 nodes.');
  const primitives: VectorMaskPrimitive[] = ['rectangle','rounded-rectangle','ellipse','polygon','stroke','linear','radial','noise'];
  const operations: VectorMaskOperation[] = ['replace','union','subtract','intersect','add','multiply'];
  const finite = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const vector2 = (value: unknown, label: string): [number, number] => {
    if (!Array.isArray(value) || value.length !== 2 || value.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
      throw new Error('Vector mask ' + label + ' must be a finite XY pair.');
    }
    return [value[0], value[1]];
  };
  const nodes = root.nodes.map((entry, index): VectorMaskNode => {
    if (!entry || typeof entry !== 'object') throw new Error('Vector mask node ' + (index + 1) + ' is invalid.');
    const node = entry as Record<string, unknown>;
    const primitive = node.primitive as VectorMaskPrimitive, operation = node.operation as VectorMaskOperation;
    if (!primitives.includes(primitive) || !operations.includes(operation)) throw new Error('Vector mask node ' + (index + 1) + ' has an unsupported primitive or operation.');
    if (typeof node.id !== 'string' || !node.id || typeof node.name !== 'string') throw new Error('Vector mask nodes require a stable ID and name.');
    const points = node.points === undefined ? undefined : (() => {
      if (!Array.isArray(node.points) || node.points.length > 8192) throw new Error('Vector mask path point list is invalid.');
      return node.points.map((point) => vector2(point, 'path point'));
    })();
    const normalized: VectorMaskNode = {
      id: node.id, name: node.name.slice(0, 120), enabled: node.enabled !== false,
      primitive, operation, center: vector2(node.center, 'center'), size: vector2(node.size, 'size'),
      rotation: finite(node.rotation, 0), feather: Math.max(0, Math.min(0.25, finite(node.feather, 0.005))),
      strength: clamp01(finite(node.strength, 1)),
    };
    if (points !== undefined) normalized.points = points;
    if (node.strokeWidth !== undefined) normalized.strokeWidth = Math.max(0.0001, Math.min(1, finite(node.strokeWidth, 0.025)));
    if (node.noiseScale !== undefined) normalized.noiseScale = Math.max(0.01, Math.min(256, finite(node.noiseScale, 8)));
    if (node.noiseSeed !== undefined) normalized.noiseSeed = Math.trunc(finite(node.noiseSeed, 13));
    return normalized;
  });
  const selectedNodeId = typeof root.selectedNodeId === 'string' && nodes.some((node) => node.id === root.selectedNodeId)
    ? root.selectedNodeId
    : nodes[0]?.id;
  return { nodes, defaultValue: clamp01(finite(root.defaultValue, 0)), inverted: root.inverted === true, selectedNodeId };
}
