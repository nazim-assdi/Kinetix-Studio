/**
 * Sequence render graph shared by the WebGPU executor and timeline renderer.
 *
 * This compiler validates pass dependencies, rejects missing resources/cycles
 * and plans GPU texture lifetimes. The graph supports RGBA8 source/output
 * surfaces and RGBA16F linear working textures. Canvas2D remains the reference
 * rasterizer for legacy clip content, while this graph drives timeline
 * compositing, supported transitions/adjustments and final frame output.
 */
export type GpuRenderNodeKind =
  | 'source'
  | 'transform'
  | 'camera'
  | 'light'
  | 'mask'
  | 'effect'
  | 'blend'
  | 'transition'
  | 'composite'
  | 'output'
  | 'tone-map';

export type GpuTextureFormat = 'rgba8unorm' | 'rgba16float';

export interface GpuRenderResource {
  id: string;
  width: number;
  height: number;
  format: GpuTextureFormat;
  samples?: number;
  persistent?: boolean;
}

export interface GpuRenderNode {
  id: string;
  kind: GpuRenderNodeKind;
  inputs: string[];
  output: GpuRenderResource;
  label?: string;
  parameters?: {
    opacity?: number;
    mixAmount?: number;
    brightness?: number;
    contrast?: number;
    saturation?: number;
    scaleX?: number;
    scaleY?: number;
    offsetX?: number;
    offsetY?: number;
    feather?: number;
    decodeSrgb?: boolean;
    blendMode?: 'normal' | 'multiply' | 'screen' | 'overlay' | 'add';
    transitionStyle?: 'cross-dissolve' | 'dip-black' | 'dip-white' | 'wipe' | 'push' | 'zoom';
    direction?: 'left' | 'right' | 'up' | 'down';
    toneMap?: 'none' | 'aces';
  };
}

export interface CompiledGpuRenderGraph {
  orderedNodes: GpuRenderNode[];
  outputNodeId: string;
  resourceLifetimes: Array<{ resourceId: string; firstUse: number; lastUse: number; reusable: boolean }>;
  width: number;
  height: number;
}

export interface GpuBackendCapabilities {
  webgpu: boolean;
  webgl2: boolean;
  maxTextureSize?: number;
  float16Renderable?: boolean;
}

export type GpuBackendKind = 'webgpu' | 'webgl2' | 'canvas2d';

export function selectGpuBackend(capabilities: GpuBackendCapabilities): GpuBackendKind {
  if (capabilities.webgpu) return 'webgpu';
  if (capabilities.webgl2) return 'webgl2';
  return 'canvas2d';
}

export function compileGpuRenderGraph(
  nodes: GpuRenderNode[],
  outputNodeId: string
): CompiledGpuRenderGraph {
  if (!Array.isArray(nodes) || nodes.length === 0) throw new Error('The sequence render graph is empty.');
  if (nodes.length > 20_000) throw new Error('The sequence render graph contains too many passes.');

  const byId = new Map<string, GpuRenderNode>();
  const producerByResource = new Map<string, string>();
  for (const node of nodes) {
    if (!node.id || byId.has(node.id)) throw new Error('Render graph node ids must be unique and non-empty.');
    if (!node.output?.id || producerByResource.has(node.output.id)) throw new Error('Render graph resource ids must be unique and non-empty.');
    if (!Number.isInteger(node.output.width) || !Number.isInteger(node.output.height) ||
        node.output.width < 1 || node.output.height < 1) {
      throw new Error('Render graph resources need positive integer dimensions.');
    }
    if (!['rgba8unorm', 'rgba16float'].includes(node.output.format)) throw new Error('Unsupported render graph texture format.');
    if (!Array.isArray(node.inputs) || node.inputs.some((input) => typeof input !== 'string' || !input)) {
      throw new Error('Render graph inputs must be non-empty resource identifiers.');
    }
    byId.set(node.id, node);
    producerByResource.set(node.output.id, node.id);
  }

  const outputNode = byId.get(outputNodeId);
  if (!outputNode || outputNode.kind !== 'output') throw new Error('The requested final pass is not an output node.');

  const dependencies = new Map<string, Set<string>>();
  const downstream = new Map<string, Set<string>>();
  for (const node of nodes) {
    const deps = new Set<string>();
    for (const input of node.inputs) {
      const producer = producerByResource.get(input);
      if (!producer) throw new Error('Render graph input has no producer: ' + input);
      if (producer === node.id) throw new Error('A render graph pass cannot read its own output.');
      deps.add(producer);
      const consumers = downstream.get(producer) ?? new Set<string>();
      consumers.add(node.id);
      downstream.set(producer, consumers);
    }
    if (node.kind === 'source' && deps.size > 0) throw new Error('Source passes cannot depend on other resources.');
    dependencies.set(node.id, deps);
  }

  // Prefer the original plan order whenever dependencies permit it. The
  // timeline planner emits source -> linearize -> composite chains per layer,
  // so this stable priority keeps large source-upload sets from all being
  // materialized before any of their first consumers can release them.
  const nodeOrder = new Map<string, number>(nodes.map((node, index): [string, number] => [node.id, index]));
  const ready = nodes.filter((node) => dependencies.get(node.id)?.size === 0).map((node) => node.id);
  const sortReady = () => ready.sort(
    (left, right) => (nodeOrder.get(left) ?? 0) - (nodeOrder.get(right) ?? 0)
  );
  sortReady();
  const ordered: GpuRenderNode[] = [];
  while (ready.length > 0) {
    const id = ready.shift() as string;
    const node = byId.get(id);
    if (!node) continue;
    ordered.push(node);
    for (const consumer of downstream.get(id) ?? []) {
      const deps = dependencies.get(consumer);
      deps?.delete(id);
      if (deps?.size === 0) {
        ready.push(consumer);
        sortReady();
      }
    }
  }
  if (ordered.length !== nodes.length) throw new Error('The sequence render graph contains a dependency cycle.');

  const positions = new Map<string, number>(ordered.map((node, index): [string, number] => [node.id, index]));
  const lifetimes = ordered.map((node) => {
    const firstUse = positions.get(node.id) ?? 0;
    const consumers = [...(downstream.get(node.id) ?? [])]
      .map((consumer) => positions.get(consumer) ?? firstUse);
    const lastUse = consumers.length ? Math.max(...consumers) : firstUse;
    return {
      resourceId: node.output.id,
      firstUse,
      lastUse,
      reusable: !node.output.persistent && node.kind !== 'output',
    };
  });

  return {
    orderedNodes: ordered,
    outputNodeId,
    resourceLifetimes: lifetimes,
    width: outputNode.output.width,
    height: outputNode.output.height,
  };
}
