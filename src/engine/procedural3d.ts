import * as THREE from 'three';

export type ProceduralNodeType =
  | 'box' | 'sphere' | 'cylinder'
  | 'transform' | 'subdivide' | 'noise' | 'attribute'
  | 'cloner' | 'merge' | 'output';

export type ProceduralNode = {
  id: string;
  type: ProceduralNodeType;
  name: string;
  params: Record<string, number>;
  position: { x: number; y: number };
};

export type ProceduralConnection = {
  id: string;
  from: string;
  to: string;
};

export type ProceduralGraph = {
  version: 1;
  nodes: ProceduralNode[];
  connections: ProceduralConnection[];
};

export type ProceduralNodeResult = {
  geometry: THREE.BufferGeometry;
  instances?: THREE.Matrix4[];
};

export type ProceduralEvaluation = {
  geometry: THREE.BufferGeometry;
  instances: THREE.Matrix4[];
  order: string[];
  warnings: string[];
  vertexCount: number;
  triangleCount: number;
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function createProceduralId(prefix = 'node'): string {
  return prefix + '-' + Math.random().toString(36).slice(2, 10);
}

export function createDefaultProceduralGraph(): ProceduralGraph {
  return {
    version: 1,
    nodes: [
      { id: 'source-box', type: 'box', name: 'Box', params: { width: 1.5, height: 1.5, depth: 1.5 }, position: { x: 40, y: 100 } },
      { id: 'transform-main', type: 'transform', name: 'Transform', params: { x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 }, position: { x: 280, y: 100 } },
      { id: 'output-main', type: 'output', name: 'Output', params: {}, position: { x: 540, y: 100 } },
    ],
    connections: [
      { id: 'link-box-transform', from: 'source-box', to: 'transform-main' },
      { id: 'link-transform-output', from: 'transform-main', to: 'output-main' },
    ],
  };
}

export function topologicalOrder(graph: ProceduralGraph): string[] {
  const ids = new Set(graph.nodes.map((node) => node.id));
  if (ids.size !== graph.nodes.length) throw new Error('Procedural graph contains duplicate node IDs.');
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  graph.nodes.forEach((node) => {
    incoming.set(node.id, 0);
    outgoing.set(node.id, []);
  });
  for (const connection of graph.connections) {
    if (!ids.has(connection.from) || !ids.has(connection.to)) {
      throw new Error('A procedural wire references a missing node.');
    }
    if (connection.from === connection.to) throw new Error('A node cannot connect to itself.');
    outgoing.get(connection.from)!.push(connection.to);
    incoming.set(connection.to, (incoming.get(connection.to) ?? 0) + 1);
  }
  const queue = graph.nodes.filter((node) => incoming.get(node.id) === 0).map((node) => node.id);
  const ordered: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    ordered.push(id);
    for (const next of outgoing.get(id) ?? []) {
      const count = (incoming.get(next) ?? 0) - 1;
      incoming.set(next, count);
      if (count === 0) queue.push(next);
    }
  }
  if (ordered.length !== graph.nodes.length) {
    throw new Error('Procedural graph has a cycle. Disconnect a wire to make the graph executable.');
  }
  return ordered;
}

function incomingResults(
  graph: ProceduralGraph,
  nodeId: string,
  results: Map<string, ProceduralNodeResult>
): ProceduralNodeResult[] {
  return graph.connections
    .filter((connection) => connection.to === nodeId)
    .map((connection) => results.get(connection.from))
    .filter((result): result is ProceduralNodeResult => Boolean(result));
}

function requireInput(node: ProceduralNode, inputs: ProceduralNodeResult[]): ProceduralNodeResult {
  if (!inputs.length) throw new Error(node.name + ' needs a geometry input.');
  return inputs[0];
}

function cloneGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  return geometry.clone();
}

export function subdivideBufferGeometry(source: THREE.BufferGeometry, levels: number): THREE.BufferGeometry {
  let geometry = source.toNonIndexed();
  const iterations = clamp(Math.round(levels), 1, 3);
  for (let level = 0; level < iterations; level++) {
    const position = geometry.getAttribute('position');
    const preservedNames = Object.keys(geometry.attributes).filter((name) => name !== 'position' && name !== 'normal');
    const vertices: number[] = [];
    const attributes: Record<string, number[]> = Object.fromEntries(preservedNames.map((name) => [name, []]));

    type VertexSample = { position: [number, number, number]; attributes: Record<string, number[]> };
    const sampleVertex = (vertexIndex: number): VertexSample => {
      const sampleAttributes: Record<string, number[]> = {};
      for (const name of preservedNames) {
        const attribute = geometry.getAttribute(name);
        const values: number[] = [];
        for (let component = 0; component < attribute.itemSize; component++) {
          values.push(attribute.getComponent(vertexIndex, component));
        }
        sampleAttributes[name] = values;
      }
      return {
        position: [position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)],
        attributes: sampleAttributes,
      };
    };
    const midpoint = (a: VertexSample, b: VertexSample): VertexSample => {
      const sampleAttributes: Record<string, number[]> = {};
      for (const name of preservedNames) {
        sampleAttributes[name] = a.attributes[name].map((value, index) => (value + b.attributes[name][index]) * 0.5);
      }
      return {
        position: [
          (a.position[0] + b.position[0]) * 0.5,
          (a.position[1] + b.position[1]) * 0.5,
          (a.position[2] + b.position[2]) * 0.5,
        ],
        attributes: sampleAttributes,
      };
    };

    for (let index = 0; index < position.count; index += 3) {
      const a = sampleVertex(index);
      const b = sampleVertex(index + 1);
      const c = sampleVertex(index + 2);
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      for (const sample of [a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca]) {
        vertices.push(...sample.position);
        for (const name of preservedNames) attributes[name].push(...sample.attributes[name]);
      }
    }

    const next = new THREE.BufferGeometry();
    next.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    for (const name of preservedNames) {
      const original = geometry.getAttribute(name);
      next.setAttribute(name, new THREE.Float32BufferAttribute(attributes[name], original.itemSize, original.normalized));
    }
    geometry.groups.forEach((group) => next.addGroup(group.start * 4, group.count * 4, group.materialIndex));
    next.computeVertexNormals();
    geometry.dispose();
    geometry = next;
  }
  return geometry;
}

function mergeGeometries(sources: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const vertices: number[] = [];
  for (const source of sources) {
    const geometry = source.toNonIndexed();
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      vertices.push(position.getX(i), position.getY(i), position.getZ(i));
    }
    geometry.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  merged.computeVertexNormals();
  return merged;
}

export function buildClonerMatrices(params: Record<string, number>): THREE.Matrix4[] {
  const countX = clamp(Math.round(params.countX ?? 5), 1, 100);
  const countY = clamp(Math.round(params.countY ?? 1), 1, 100);
  const countZ = clamp(Math.round(params.countZ ?? 5), 1, 100);
  const maxInstances = clamp(Math.round(params.maxInstances ?? 50000), 1, 50000);
  const spacing = Math.max(0.01, params.spacing ?? 1.5);
  const effector = params.effector ?? 0;
  const amplitude = params.amplitude ?? 0.5;
  const frequency = params.frequency ?? 1;
  const matrices: THREE.Matrix4[] = [];
  const centerX = (countX - 1) / 2;
  const centerY = (countY - 1) / 2;
  const centerZ = (countZ - 1) / 2;
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const dummy = new THREE.Object3D();
  for (let z = 0; z < countZ && matrices.length < maxInstances; z++) {
    for (let y = 0; y < countY && matrices.length < maxInstances; y++) {
      for (let x = 0; x < countX && matrices.length < maxInstances; x++) {
        const index = matrices.length;
        const px = (x - centerX) * spacing;
        const py = (y - centerY) * spacing;
        const pz = (z - centerZ) * spacing;
        const radial = Math.hypot(px, pz);
        const wave = Math.sin((px + pz) * frequency + y * 0.65) * amplitude;
        const random = Math.sin(index * 127.1 + 311.7) * 0.5 + Math.sin(index * 78.233 + 13.37) * 0.5;
        const normalizedDistance = Math.min(1, radial / Math.max(1, spacing * Math.max(countX, countZ) * 0.5));
        const fieldWeight = Math.pow(1 - normalizedDistance, 2);
        const offset = effector === 1 ? wave
          : effector === 2 ? amplitude * fieldWeight
          : effector === 3 ? random * amplitude
          : 0;
        position.set(px, py + offset, pz);
        const angle = effector === 2 ? fieldWeight * amplitude * 0.35
          : effector === 1 ? wave * 0.12 : 0;
        quaternion.setFromEuler(new THREE.Euler(angle, 0, -angle));
        const size = effector === 3 ? 0.9 + Math.abs(random) * 0.2 : 1;
        scale.setScalar(size);
        dummy.position.copy(position);
        dummy.quaternion.copy(quaternion);
        dummy.scale.copy(scale);
        dummy.updateMatrix();
        matrices.push(dummy.matrix.clone());
      }
    }
  }
  return matrices;
}

export function evaluateProceduralGraph(graph: ProceduralGraph): ProceduralEvaluation {
  const order = topologicalOrder(graph);
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const results = new Map<string, ProceduralNodeResult>();
  const warnings: string[] = [];
  for (const id of order) {
    const node = nodes.get(id)!;
    const inputs = incomingResults(graph, id, results);
    const p = node.params;
    let result: ProceduralNodeResult;
    switch (node.type) {
      case 'box':
        result = { geometry: new THREE.BoxGeometry(
          Math.max(0.01, p.width ?? 1.5),
          Math.max(0.01, p.height ?? 1.5),
          Math.max(0.01, p.depth ?? 1.5)
        ) };
        break;
      case 'sphere':
        result = { geometry: new THREE.SphereGeometry(
          Math.max(0.01, p.radius ?? 0.75),
          clamp(Math.round(p.widthSegments ?? 32), 8, 128),
          clamp(Math.round(p.heightSegments ?? 16), 4, 96)
        ) };
        break;
      case 'cylinder':
        result = { geometry: new THREE.CylinderGeometry(
          Math.max(0.01, p.radiusTop ?? 0.75),
          Math.max(0.01, p.radiusBottom ?? 0.75),
          Math.max(0.01, p.height ?? 1.5),
          clamp(Math.round(p.radialSegments ?? 32), 8, 128)
        ) };
        break;
      case 'transform': {
        const input = requireInput(node, inputs);
        const geometry = cloneGeometry(input.geometry);
        const matrix = new THREE.Matrix4().compose(
          new THREE.Vector3(p.x ?? 0, p.y ?? 0, p.z ?? 0),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(
            THREE.MathUtils.degToRad(p.rotationX ?? 0),
            THREE.MathUtils.degToRad(p.rotationY ?? 0),
            THREE.MathUtils.degToRad(p.rotationZ ?? 0)
          )),
          new THREE.Vector3(p.scaleX ?? p.scale ?? 1, p.scaleY ?? p.scale ?? 1, p.scaleZ ?? p.scale ?? 1)
        );
        geometry.applyMatrix4(matrix);
        geometry.computeVertexNormals();
        result = { geometry, instances: input.instances };
        break;
      }
      case 'subdivide': {
        const input = requireInput(node, inputs);
        result = { geometry: subdivideBufferGeometry(input.geometry, p.levels ?? 1), instances: input.instances };
        break;
      }
      case 'noise': {
        const input = requireInput(node, inputs);
        const geometry = cloneGeometry(input.geometry);
        const position = geometry.getAttribute('position');
        const strength = p.strength ?? 0.15;
        const frequency = p.frequency ?? 2;
        const seed = p.seed ?? 1;
        geometry.computeVertexNormals();
        const normal = new THREE.Vector3();
        for (let i = 0; i < position.count; i++) {
          const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
          const n = Math.sin(x * frequency + seed * 1.13) *
            Math.cos(y * frequency * 0.91 - seed * 0.73) *
            Math.sin(z * frequency * 1.07 + seed * 0.37);
          normal.fromBufferAttribute(geometry.getAttribute('normal'), i);
          position.setXYZ(i, x + normal.x * n * strength, y + normal.y * n * strength, z + normal.z * n * strength);
        }
        position.needsUpdate = true;
        geometry.computeVertexNormals();
        result = { geometry, instances: input.instances };
        break;
      }
      case 'attribute': {
        const input = requireInput(node, inputs);
        const geometry = cloneGeometry(input.geometry);
        const position = geometry.getAttribute('position');
        const colors = new Float32Array(position.count * 3);
        const hue = ((p.hue ?? 0.56) % 1 + 1) % 1;
        const saturation = clamp(p.saturation ?? 0.68, 0, 1);
        const brightness = clamp(p.brightness ?? 0.82, 0, 1);
        const gradient = clamp(p.verticalGradient ?? 1, 0, 3);
        geometry.computeBoundingBox();
        const minY = geometry.boundingBox?.min.y ?? -1;
        const maxY = geometry.boundingBox?.max.y ?? 1;
        const heightRange = Math.max(0.0001, maxY - minY);
        const color = new THREE.Color();
        for (let i = 0; i < position.count; i++) {
          const height = clamp((position.getY(i) - minY) / heightRange, 0, 1);
          const lift = Math.pow(height, gradient);
          color.setHSL((hue + lift * 0.12) % 1, saturation, clamp(brightness * (0.42 + lift * 0.48), 0.02, 0.98));
          colors[i * 3] = color.r;
          colors[i * 3 + 1] = color.g;
          colors[i * 3 + 2] = color.b;
        }
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        result = { geometry, instances: input.instances };
        break;
      }
      case 'cloner': {
        const input = requireInput(node, inputs);
        result = { geometry: cloneGeometry(input.geometry), instances: buildClonerMatrices(p) };
        break;
      }
      case 'merge':
        if (inputs.length < 2) throw new Error('Merge needs at least two geometry inputs.');
        result = { geometry: mergeGeometries(inputs.map((input) => input.geometry)) };
        break;
      case 'output': {
        if (!inputs.length) throw new Error('Output is not connected to a geometry node.');
        const geometries = inputs.map((input) => input.geometry);
        const geometry = geometries.length === 1 ? cloneGeometry(geometries[0]) : mergeGeometries(geometries);
        const instances = inputs.flatMap((input) => input.instances ?? []);
        result = { geometry, instances: instances.length ? instances : undefined };
        break;
      }
    }
    results.set(id, result);
  }
  const outputNode = [...graph.nodes].reverse().find((node) => node.type === 'output');
  if (!outputNode) throw new Error('Add an Output node to finish the procedural graph.');
  const finalResult = results.get(outputNode.id);
  if (!finalResult) throw new Error('The Output node could not be evaluated.');
  const position = finalResult.geometry.getAttribute('position');
  const triangleCount = finalResult.geometry.index
    ? finalResult.geometry.index.count / 3
    : position.count / 3;
  if (position.count > 2_000_000) warnings.push('High polygon count: reduce subdivision levels for faster viewport interaction.');
  return {
    geometry: finalResult.geometry,
    instances: finalResult.instances ?? [],
    order,
    warnings,
    vertexCount: position.count,
    triangleCount,
  };
}

export function connectProceduralNodes(graph: ProceduralGraph, from: string, to: string): ProceduralGraph {
  if (!graph.nodes.some((node) => node.id === from) || !graph.nodes.some((node) => node.id === to)) {
    throw new Error('Select two valid nodes before connecting them.');
  }
  if (graph.connections.some((connection) => connection.from === from && connection.to === to)) return graph;
  const next = {
    ...graph,
    connections: [...graph.connections, { id: createProceduralId('wire'), from, to }],
  };
  topologicalOrder(next);
  return next;
}

export function addProceduralNode(graph: ProceduralGraph, type: ProceduralNodeType): ProceduralGraph {
  const templates: Record<ProceduralNodeType, { name: string; params: Record<string, number> }> = {
    box: { name: 'Box', params: { width: 1.5, height: 1.5, depth: 1.5 } },
    sphere: { name: 'Sphere', params: { radius: 0.75, widthSegments: 32, heightSegments: 16 } },
    cylinder: { name: 'Cylinder', params: { radiusTop: 0.75, radiusBottom: 0.75, height: 1.5, radialSegments: 32 } },
    transform: { name: 'Transform', params: { x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 } },
    subdivide: { name: 'Subdivide', params: { levels: 1 } },
    noise: { name: 'Noise', params: { strength: 0.15, frequency: 2, seed: 1 } },
    attribute: { name: 'Vertex Attribute', params: { hue: 0.56, saturation: 0.68, brightness: 0.82, verticalGradient: 1 } },
    cloner: { name: 'Cloner', params: { countX: 5, countY: 1, countZ: 5, spacing: 1.5, effector: 1, amplitude: 0.5, frequency: 1, maxInstances: 50000 } },
    merge: { name: 'Merge', params: {} },
    output: { name: 'Output', params: {} },
  };
  if (type === 'output' && graph.nodes.some((node) => node.type === 'output')) {
    throw new Error('The graph already has an Output node.');
  }
  const template = templates[type];
  const node: ProceduralNode = {
    id: createProceduralId(type),
    type,
    name: template.name,
    params: { ...template.params },
    position: { x: 40 + graph.nodes.length * 26, y: 80 + graph.nodes.length * 30 },
  };

  const output = graph.nodes.find((item) => item.type === 'output');
  const outputWire = output
    ? graph.connections.find((connection) => connection.to === output.id)
    : undefined;
  const currentSource = outputWire?.from ?? graph.nodes.filter((item) => item.type !== 'output').at(-1)?.id;
  let nodes = [...graph.nodes, node];
  let connections = [...graph.connections];

  if (type === 'output') {
    if (currentSource) {
      connections.push({ id: createProceduralId('wire'), from: currentSource, to: node.id });
    }
    return { ...graph, nodes, connections };
  }

  const isPrimitive = type === 'box' || type === 'sphere' || type === 'cylinder';
  if (output) {
    connections = connections.filter((connection) => connection.to !== output.id);
    if (!currentSource) {
      connections.push({ id: createProceduralId('wire'), from: node.id, to: output.id });
    } else if (isPrimitive) {
      const mergeNode: ProceduralNode = {
        id: createProceduralId('merge'),
        type: 'merge',
        name: 'Merge',
        params: {},
        position: { x: Math.max(node.position.x, graph.nodes.find((item) => item.id === currentSource)?.position.x ?? 0) + 210, y: node.position.y + 90 },
      };
      nodes = [...nodes, mergeNode];
      connections.push(
        { id: createProceduralId('wire'), from: currentSource, to: mergeNode.id },
        { id: createProceduralId('wire'), from: node.id, to: mergeNode.id },
        { id: createProceduralId('wire'), from: mergeNode.id, to: output.id }
      );
    } else {
      connections.push(
        { id: createProceduralId('wire'), from: currentSource, to: node.id },
        { id: createProceduralId('wire'), from: node.id, to: output.id }
      );
    }
  } else if (currentSource && !isPrimitive) {
    connections.push({ id: createProceduralId('wire'), from: currentSource, to: node.id });
  }

  const next = { ...graph, nodes, connections };
  topologicalOrder(next);
  return next;
}
