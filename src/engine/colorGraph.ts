import type { ColorNode, ColorNodeGraph, ColorNodeKind, ColorWheelGrade } from '../types/editor';

const NODE_LAYOUT: Array<{ kind: ColorNodeKind; label: string; x: number; y: number }> = [
  { kind: 'input', label: 'Media In', x: 18, y: 128 },
  { kind: 'primary', label: 'Primaries', x: 220, y: 34 },
  { kind: 'curves', label: 'Curves & Detail', x: 440, y: 34 },
  { kind: 'secondary', label: 'HSL Secondary', x: 660, y: 34 },
  { kind: 'look', label: 'Look / LUT', x: 880, y: 34 },
  { kind: 'output', label: 'Media Out', x: 1100, y: 128 },
];

const PRIMARY_KEYS: Array<keyof ColorWheelGrade> = [
  'lift', 'gamma', 'gain', 'offset', 'exposureStops', 'pivot', 'temp', 'tint',
  'contrast', 'saturation', 'shadows', 'highlights', 'blacks', 'whites', 'hue',
  'vibrance', 'colorBoost', 'midtoneDetail', 'inputLut', 'inputLutData',
];
const CURVE_KEYS: Array<keyof ColorWheelGrade> = ['rgbCurves', 'lumetriCurves', 'clarity', 'dehaze'];
const SECONDARY_KEYS: Array<keyof ColorWheelGrade> = ['hslSecondary'];
const LOOK_KEYS: Array<keyof ColorWheelGrade> = [
  'lut', 'lutData', 'look', 'lookLutData', 'lookIntensity', 'sharpenAmount',
  'fadedFilm', 'creativeSaturation', 'shadowTint', 'highlightTint',
  'vignetteAmount', 'vignetteMidpoint', 'vignetteFeather', 'vignetteRoundness',
  'curveBlacks', 'curveMidtones', 'curveWhites',
];
function subset(source: ColorWheelGrade | Partial<ColorWheelGrade> | undefined, keys: Array<keyof ColorWheelGrade>): Partial<ColorWheelGrade> {
  const result: Partial<ColorWheelGrade> = {};
  if (!source) return result;
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined) (result as Record<string, unknown>)[key] = value;
  }
  return result;
}

function splitGrade(grade?: ColorWheelGrade): Record<'primary' | 'curves' | 'secondary' | 'look', Partial<ColorWheelGrade>> {
  return {
    primary: subset(grade, PRIMARY_KEYS),
    curves: subset(grade, CURVE_KEYS),
    secondary: subset(grade, SECONDARY_KEYS),
    look: subset(grade, LOOK_KEYS),
  };
}

export function createDefaultColorNodeGraph(grade?: ColorWheelGrade): ColorNodeGraph {
  const split = splitGrade(grade);
  const nodes: ColorNode[] = NODE_LAYOUT.map((layout) => ({
    id: `color-${layout.kind}`,
    kind: layout.kind,
    label: layout.label,
    x: layout.x,
    y: layout.y,
    enabled: layout.kind === 'input' || layout.kind === 'output' ? true : (grade?.enabled ?? true),
    grade: layout.kind === 'primary' || layout.kind === 'curves' || layout.kind === 'secondary' || layout.kind === 'look'
      ? split[layout.kind]
      : undefined,
  }));
  const connections = nodes.slice(0, -1).map((node, index) => ({
    id: `color-edge-${node.id}-${nodes[index + 1].id}`,
    from: node.id,
    to: nodes[index + 1].id,
  }));
  return { nodes, connections };
}

export function wouldCreateColorGraphCycle(graph: ColorNodeGraph, from: string, to: string): boolean {
  if (from === to) return true;
  const adjacency = new Map<string, string[]>();
  graph.connections.forEach((edge) => adjacency.set(edge.from, [...(adjacency.get(edge.from) ?? []), edge.to]));
  const stack = [to], visited = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === from) return true;
    if (visited.has(id)) continue;
    visited.add(id);
    stack.push(...(adjacency.get(id) ?? []));
  }
  return false;
}

export function connectColorNodes(graph: ColorNodeGraph, from: string, to: string): ColorNodeGraph {
  if (!graph.nodes.some((node) => node.id === from) || !graph.nodes.some((node) => node.id === to)) {
    throw new Error('Both color-node ports must exist before connecting them.');
  }
  if (graph.connections.some((edge) => edge.from === from && edge.to === to)) return graph;
  if (wouldCreateColorGraphCycle(graph, from, to)) throw new Error('That color-node connection would create a feedback loop.');
  return { ...graph, connections: [...graph.connections, { id: `color-edge-${from}-${to}-${Date.now()}`, from, to }] };
}

function activePipelineNodeIds(graph: ColorNodeGraph): Set<string> {
  const inputs = graph.nodes.filter((node) => node.kind === 'input');
  const outputs = graph.nodes.filter((node) => node.kind === 'output');
  if (!inputs.length || !outputs.length) return new Set();
  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();
  graph.connections.forEach((edge) => {
    forward.set(edge.from, [...(forward.get(edge.from) ?? []), edge.to]);
    reverse.set(edge.to, [...(reverse.get(edge.to) ?? []), edge.from]);
  });
  const walk = (start: string[], edges: Map<string, string[]>) => {
    const visited = new Set(start), stack = [...start];
    while (stack.length) for (const next of edges.get(stack.pop()!) ?? []) if (!visited.has(next)) { visited.add(next); stack.push(next); }
    return visited;
  };
  const reachable = walk(inputs.map((node) => node.id), forward);
  const reachesOutput = walk(outputs.map((node) => node.id), reverse);
  return new Set([...reachable].filter((id) => reachesOutput.has(id)));
}

/** Evaluates the connected input-to-output colour path into the renderer's clip-grade schema. */
export function evaluateColorNodeGraph(graph: ColorNodeGraph | undefined, fallback?: ColorWheelGrade): ColorWheelGrade | undefined {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.connections)) return fallback;
  if (fallback && fallback.enabled === false) return { ...fallback, enabled: false };
  const activeIds = activePipelineNodeIds(graph);
  const pipeline = graph.nodes.filter((node) => activeIds.has(node.id));
  if (!pipeline.some((node) => node.kind === 'output')) return fallback ? { ...fallback, enabled: false } : undefined;
  const indegree = new Map(pipeline.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  graph.connections.filter((edge) => activeIds.has(edge.from) && activeIds.has(edge.to)).forEach((edge) => {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  });
  const queue = pipeline.filter((node) => (indegree.get(node.id) ?? 0) === 0);
  const ordered: ColorNode[] = [];
  while (queue.length) {
    const node = queue.shift()!;
    ordered.push(node);
    for (const id of outgoing.get(node.id) ?? []) {
      const next = (indegree.get(id) ?? 0) - 1;
      indegree.set(id, next);
      if (next === 0) {
        const match = pipeline.find((item) => item.id === id);
        if (match) queue.push(match);
      }
    }
  }
  if (ordered.length !== pipeline.length) return fallback;

  const neutral: ColorWheelGrade = {
    enabled: false,
    lift: { r: 0, g: 0, b: 0, luma: 0 },
    gamma: { r: 0, g: 0, b: 0, luma: 0 },
    gain: { r: 0, g: 0, b: 0, luma: 0 },
    temp: 0, tint: 0, contrast: 100, saturation: 100, lut: 'None',
  };
  const result: ColorWheelGrade = { ...neutral };
  let enabled = false;
  for (const node of ordered) {
    if (!node.enabled) continue;
    if (!node.grade || node.kind === 'input' || node.kind === 'output') continue;
    const keys = node.kind === 'primary' ? PRIMARY_KEYS
      : node.kind === 'curves' ? CURVE_KEYS
      : node.kind === 'secondary' ? SECONDARY_KEYS
      : node.kind === 'look' ? LOOK_KEYS : [];
    const patch = subset(node.grade, keys);
    Object.assign(result, patch);
    if (Object.keys(patch).length) enabled = true;
  }
  result.enabled = enabled;
  if (!enabled && fallback && !graph.nodes.some((node) => activeIds.has(node.id) && node.enabled)) return { ...fallback, enabled: false };
  return result;
}

export function disconnectColorNodeConnection(graph: ColorNodeGraph, connectionId: string): ColorNodeGraph {
  return { ...graph, connections: graph.connections.filter((connection) => connection.id !== connectionId) };
}

export function updateColorNode(graph: ColorNodeGraph, nodeId: string, patch: Partial<ColorNode>): ColorNodeGraph {
  return { ...graph, nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, ...patch } : node) };
}

export function updateColorNodeGrade(graph: ColorNodeGraph, nodeId: string, grade: ColorWheelGrade): ColorNodeGraph {
  return updateColorNode(graph, nodeId, { grade: { ...grade } });
}

export function removeColorNode(graph: ColorNodeGraph, nodeId: string): ColorNodeGraph {
  const node = graph.nodes.find((item) => item.id === nodeId);
  if (!node || node.kind === 'input' || node.kind === 'output' || node.kind === 'primary') return graph;
  return {
    nodes: graph.nodes.filter((item) => item.id !== nodeId),
    connections: graph.connections.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
  };
}

export const COLOR_NODE_KINDS: Array<{ kind: Exclude<ColorNodeKind, 'input' | 'output'>; label: string }> = [
  { kind: 'primary', label: 'Primaries' },
  { kind: 'curves', label: 'Curves / Detail' },
  { kind: 'secondary', label: 'HSL Secondary' },
  { kind: 'look', label: 'Look / LUT' },
];
