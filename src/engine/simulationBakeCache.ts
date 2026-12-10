import * as THREE from 'three';
import { deflateSync, inflateSync } from 'fflate';

export const SHARED_SIMULATION_BAKE_CACHE_KEY = 'kinetixSimulationBakeCache';
export const SHARED_SIMULATION_BAKE_VERSION = 2;
export const MAX_SIMULATION_BAKE_RAW_BYTES = 128 * 1024 * 1024;

export interface SimulationBakeLayoutEntry {
  path: number[];
  positionCapacity: number;
  normalCapacity: number;
  instanceMatrixCapacity: number;
  instanceColorCapacity: number;
  indexedGeometry: boolean;
}

export interface SharedSimulationBakeCache {
  version: 2;
  fps: number;
  frameCount: number;
  duration: number;
  sourceHash: string;
  entries: SimulationBakeLayoutEntry[];
  /** Float32 offsets into the decompressed variable-length frame stream. */
  frameOffsets: number[];
  rawByteLength: number;
  compressedBase64: string;
}

export interface SimulationBakeCaptureLayout {
  /** Worst-case payload estimate per frame. */
  stride: number;
  entries: SimulationBakeLayoutEntry[];
}

interface CapturedSimulationEntry {
  visible: number;
  drawStart: number;
  drawCount: number;
  instanceCount: number;
  position: Float32Array;
  normal: Float32Array;
  instanceMatrix: Float32Array;
  instanceColor: Float32Array;
}

interface DecodedBakeEntry extends CapturedSimulationEntry {}

const decodedFrames = new WeakMap<object, Float32Array>();

function getObjectPath(root: THREE.Object3D, object: THREE.Object3D): number[] | null {
  const path: number[] = [];
  let current: THREE.Object3D | null = object;
  while (current && current !== root) {
    const parent: THREE.Object3D | null = current.parent;
    if (!parent) return null;
    const index = parent.children.indexOf(current);
    if (index < 0) return null;
    path.push(index);
    current = parent;
  }
  if (current !== root) return null;
  return path.reverse();
}

function resolveObjectPath(root: THREE.Object3D, path: number[]): THREE.Object3D | null {
  let current: THREE.Object3D = root;
  for (const index of path) {
    const next = current.children[index];
    if (!next) return null;
    current = next;
  }
  return current;
}

function captureAttribute(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
  requestedLength: number,
): Float32Array {
  if (!attribute || requestedLength <= 0) return new Float32Array(0);
  const source = attribute.array as ArrayLike<number>;
  const length = Math.min(requestedLength, source.length);
  const captured = new Float32Array(length);
  for (let index = 0; index < length; index++) captured[index] = Number(source[index]) || 0;
  return captured;
}

function activeGeometryLength(geometry: THREE.BufferGeometry, capacity: number): number {
  if (!capacity) return 0;
  // Indexed geometry addresses the complete vertex buffer even when only part
  // of the index buffer is currently in the draw range.
  if (geometry.index) return capacity;
  const { start, count } = geometry.drawRange;
  if (!Number.isFinite(count)) return capacity;
  return Math.min(capacity, Math.max(0, Math.ceil(start + count)));
}

export function createSimulationBakeCaptureLayout(root: THREE.Object3D): SimulationBakeCaptureLayout {
  const entries: SimulationBakeLayoutEntry[] = [];
  let stride = 0;
  root.traverse((object) => {
    const path = getObjectPath(root, object);
    if (!path || object.userData.kinetixSimulationBakeDynamic !== true) return;
    const mesh = object as THREE.Mesh;
    const instanced = object as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    // Instanced geometry itself is static: only its matrices and optional
    // per-instance colors are stored. This is crucial for large SPH particle sets.
    const positionCapacity = mesh.isMesh && !instanced.isInstancedMesh
      ? geometry?.getAttribute('position')?.array.length ?? 0 : 0;
    const normalCapacity = mesh.isMesh && !instanced.isInstancedMesh
      ? geometry?.getAttribute('normal')?.array.length ?? 0 : 0;
    const instanceMatrixCapacity = instanced.isInstancedMesh
      ? instanced.instanceMatrix.array.length : 0;
    const instanceColorCapacity = instanced.isInstancedMesh && instanced.instanceColor
      ? instanced.instanceColor.array.length : 0;
    if (positionCapacity + normalCapacity + instanceMatrixCapacity + instanceColorCapacity === 0) return;
    entries.push({
      path,
      positionCapacity,
      normalCapacity,
      instanceMatrixCapacity,
      instanceColorCapacity,
      indexedGeometry: Boolean(geometry?.index),
    });
    stride += 8 + positionCapacity + normalCapacity + instanceMatrixCapacity + instanceColorCapacity;
  });
  return { stride, entries };
}

export function estimateSimulationBakeRawBytes(layout: SimulationBakeCaptureLayout, frameCount: number): number {
  return Math.max(0, layout.stride * Math.max(0, Math.floor(frameCount)) * Float32Array.BYTES_PER_ELEMENT);
}

/** Capture only active solver-owned geometry for this frame, not unused buffer capacity. */
export function captureSimulationBakeFrame(
  root: THREE.Object3D,
  layout: SimulationBakeCaptureLayout,
  maxBytes = Number.POSITIVE_INFINITY,
): Float32Array | null {
  const entries: CapturedSimulationEntry[] = [];
  let totalFloats = 0;
  for (const entry of layout.entries) {
    const object = resolveObjectPath(root, entry.path);
    if (!object) return null;
    const mesh = object as THREE.Mesh;
    const instanced = object as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    const drawStart = geometry?.drawRange.start ?? 0;
    const drawCount = geometry?.drawRange.count ?? Infinity;
    const positionLength = geometry && entry.positionCapacity
      ? activeGeometryLength(geometry, entry.positionCapacity) : 0;
    const normalLength = geometry && entry.normalCapacity
      ? activeGeometryLength(geometry, entry.normalCapacity) : 0;
    const matrixLength = instanced.isInstancedMesh
      ? Math.min(entry.instanceMatrixCapacity, instanced.count * 16) : 0;
    const colorLength = instanced.isInstancedMesh && instanced.instanceColor
      ? Math.min(entry.instanceColorCapacity, instanced.count * 3) : 0;
    const entryFloats = 8 + positionLength + normalLength + matrixLength + colorLength;
    if ((totalFloats + entryFloats) * Float32Array.BYTES_PER_ELEMENT > maxBytes) {
      throw new RangeError('SIMULATION_BAKE_MEMORY_LIMIT');
    }
    const captured: CapturedSimulationEntry = {
      visible: object.visible ? 1 : 0,
      drawStart,
      drawCount: Number.isFinite(drawCount) ? drawCount : -1,
      instanceCount: instanced.isInstancedMesh ? instanced.count : 0,
      position: captureAttribute(geometry?.getAttribute('position'), positionLength),
      normal: captureAttribute(geometry?.getAttribute('normal'), normalLength),
      instanceMatrix: captureAttribute(instanced.isInstancedMesh ? instanced.instanceMatrix : undefined, matrixLength),
      instanceColor: captureAttribute(instanced.isInstancedMesh ? instanced.instanceColor ?? undefined : undefined, colorLength),
    };
    totalFloats += entryFloats;
    entries.push(captured);
  }

  const frame = new Float32Array(totalFloats);
  let cursor = 0;
  for (const entry of entries) {
    frame[cursor++] = entry.visible;
    frame[cursor++] = entry.drawStart;
    frame[cursor++] = entry.drawCount;
    frame[cursor++] = entry.position.length;
    frame[cursor++] = entry.normal.length;
    frame[cursor++] = entry.instanceMatrix.length;
    frame[cursor++] = entry.instanceColor.length;
    frame[cursor++] = entry.instanceCount;
    frame.set(entry.position, cursor); cursor += entry.position.length;
    frame.set(entry.normal, cursor); cursor += entry.normal.length;
    frame.set(entry.instanceMatrix, cursor); cursor += entry.instanceMatrix.length;
    frame.set(entry.instanceColor, cursor); cursor += entry.instanceColor.length;
  }
  return frame;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function createSharedSimulationBakeCache(
  layout: SimulationBakeCaptureLayout,
  frames: Float32Array[],
  fps: number,
  duration: number,
  sourceHash: string,
): SharedSimulationBakeCache {
  const frameOffsets: number[] = [];
  const totalFloats = frames.reduce((sum, frame) => sum + frame.length, 0);
  const packed = new Float32Array(totalFloats);
  let offset = 0;
  for (const frame of frames) {
    frameOffsets.push(offset);
    packed.set(frame, offset);
    offset += frame.length;
  }
  const rawBytes = new Uint8Array(packed.buffer);
  const compressed = deflateSync(rawBytes, { level: 6 });
  return {
    version: SHARED_SIMULATION_BAKE_VERSION,
    fps,
    frameCount: frames.length,
    duration,
    sourceHash,
    entries: layout.entries.map((entry) => ({ ...entry, path: [...entry.path] })),
    frameOffsets,
    rawByteLength: rawBytes.byteLength,
    compressedBase64: bytesToBase64(compressed),
  };
}

function isCache(value: unknown): value is SharedSimulationBakeCache {
  const cache = value as Partial<SharedSimulationBakeCache> | null;
  const frameOffsets = cache?.frameOffsets;
  const rawByteLength = cache?.rawByteLength;
  return Boolean(cache && cache.version === SHARED_SIMULATION_BAKE_VERSION &&
    Number.isFinite(cache.fps) && Number(cache.fps) > 0 &&
    Number.isInteger(cache.frameCount) && Number(cache.frameCount) > 0 &&
    Array.isArray(cache.entries) && Array.isArray(frameOffsets) &&
    typeof rawByteLength === 'number' &&
    Number.isInteger(rawByteLength) && rawByteLength > 0 &&
    frameOffsets.length === cache.frameCount &&
    rawByteLength % Float32Array.BYTES_PER_ELEMENT === 0 &&
    frameOffsets.every((offset, index) =>
      Number.isInteger(offset) && offset >= 0 &&
      offset < rawByteLength / Float32Array.BYTES_PER_ELEMENT &&
      (index === 0 || offset > frameOffsets[index - 1])) &&
    frameOffsets[0] === 0 &&
    typeof cache.sourceHash === 'string' &&
    typeof cache.compressedBase64 === 'string');
}

export function hasValidSharedSimulationBake(object: THREE.Object3D, sourceHash: string): boolean {
  const cache = object.userData[SHARED_SIMULATION_BAKE_CACHE_KEY];
  return isCache(cache) && cache.sourceHash === sourceHash;
}

function getDecodedFrames(cache: SharedSimulationBakeCache): Float32Array | null {
  const existing = decodedFrames.get(cache);
  if (existing) return existing;
  try {
    const inflated = inflateSync(base64ToBytes(cache.compressedBase64));
    if (inflated.byteLength !== cache.rawByteLength || inflated.byteLength % 4 !== 0) return null;
    const aligned = new Uint8Array(inflated.byteLength);
    aligned.set(inflated);
    const frames = new Float32Array(aligned.buffer);
    decodedFrames.set(cache, frames);
    return frames;
  } catch {
    return null;
  }
}

function decodeFrame(cache: SharedSimulationBakeCache, frames: Float32Array, frameIndex: number): DecodedBakeEntry[] | null {
  let cursor = cache.frameOffsets[frameIndex];
  const frameEnd = frameIndex + 1 < cache.frameOffsets.length
    ? cache.frameOffsets[frameIndex + 1]
    : frames.length;
  const decoded: DecodedBakeEntry[] = [];
  for (const entry of cache.entries) {
    if (cursor + 8 > frameEnd) return null;
    const visible = frames[cursor++];
    const drawStart = frames[cursor++];
    const drawCount = frames[cursor++];
    const positionLength = frames[cursor++];
    const normalLength = frames[cursor++];
    const matrixLength = frames[cursor++];
    const colorLength = frames[cursor++];
    const instanceCount = frames[cursor++];
    const validLength = (length: number, capacity: number) =>
      Number.isInteger(length) && length >= 0 && length <= capacity;
    if (!validLength(positionLength, entry.positionCapacity) ||
        !validLength(normalLength, entry.normalCapacity) ||
        !validLength(matrixLength, entry.instanceMatrixCapacity) ||
        !validLength(colorLength, entry.instanceColorCapacity) ||
        !Number.isInteger(instanceCount) || instanceCount < 0 ||
        !Number.isFinite(visible) || !Number.isFinite(drawStart) || !Number.isFinite(drawCount)) return null;
    const required = positionLength + normalLength + matrixLength + colorLength;
    if (cursor + required > frameEnd) return null;
    const position = frames.subarray(cursor, cursor + positionLength); cursor += positionLength;
    const normal = frames.subarray(cursor, cursor + normalLength); cursor += normalLength;
    const instanceMatrix = frames.subarray(cursor, cursor + matrixLength); cursor += matrixLength;
    const instanceColor = frames.subarray(cursor, cursor + colorLength); cursor += colorLength;
    decoded.push({ visible, drawStart, drawCount, instanceCount, position, normal, instanceMatrix, instanceColor });
  }
  return cursor === frameEnd ? decoded : null;
}

function applyInterpolatedArray(
  target: { readonly length: number; [index: number]: number },
  first: Float32Array,
  second: Float32Array,
  blend: number,
  requestedLength: number,
): void {
  const length = Math.min(target.length, Math.max(0, requestedLength));
  for (let index = 0; index < length; index++) {
    const a = index < first.length ? first[index] : undefined;
    const b = index < second.length ? second[index] : undefined;
    target[index] = a !== undefined && b !== undefined
      ? a + (b - a) * blend
      : a !== undefined ? a : b ?? 0;
  }
}

/** Apply a baked simulation pose at arbitrary time, interpolating variable-sized frame samples. */
export function applySharedSimulationBakeFrame(
  object: THREE.Object3D,
  time: number,
  sourceHash: string,
): boolean {
  const raw = object.userData[SHARED_SIMULATION_BAKE_CACHE_KEY];
  if (!isCache(raw) || raw.sourceHash !== sourceHash) return false;
  const cache = raw;
  const frames = getDecodedFrames(cache);
  if (!frames) return false;
  const position = THREE.MathUtils.clamp(Math.max(0, time) * cache.fps, 0, cache.frameCount - 1);
  const firstFrame = Math.floor(position);
  const secondFrame = Math.min(cache.frameCount - 1, firstFrame + 1);
  const blend = position - firstFrame;
  const first = decodeFrame(cache, frames, firstFrame);
  const second = firstFrame === secondFrame ? first : decodeFrame(cache, frames, secondFrame);
  if (!first || !second || first.length !== cache.entries.length || second.length !== cache.entries.length) return false;

  // Preflight every object/attribute before mutating any mesh.
  for (let index = 0; index < cache.entries.length; index++) {
    const entry = cache.entries[index];
    const target = resolveObjectPath(object, entry.path);
    if (!target) return false;
    const mesh = target as THREE.Mesh;
    const instanced = target as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    if (entry.positionCapacity && geometry?.getAttribute('position')?.array.length !== entry.positionCapacity) return false;
    if (entry.normalCapacity && geometry?.getAttribute('normal')?.array.length !== entry.normalCapacity) return false;
    if (entry.instanceMatrixCapacity && (!instanced.isInstancedMesh || instanced.instanceMatrix.array.length < entry.instanceMatrixCapacity)) return false;
    if (entry.instanceColorCapacity && (!instanced.isInstancedMesh || !instanced.instanceColor || instanced.instanceColor.array.length < entry.instanceColorCapacity)) return false;
    if (first[index].position.length > entry.positionCapacity || second[index].position.length > entry.positionCapacity) return false;
    const maxInstances = entry.instanceMatrixCapacity / 16;
    if (first[index].instanceCount > maxInstances || second[index].instanceCount > maxInstances) return false;
  }

  for (let index = 0; index < cache.entries.length; index++) {
    const entry = cache.entries[index];
    const sampleA = first[index];
    const sampleB = second[index];
    const target = resolveObjectPath(object, entry.path)!;
    const mesh = target as THREE.Mesh;
    const instanced = target as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    const interpolate = (a: number, b: number) => a + (b - a) * blend;
    target.visible = interpolate(sampleA.visible, sampleB.visible) >= 0.5;
    const drawStart = Math.max(0, Math.round(interpolate(sampleA.drawStart, sampleB.drawStart)));
    const rawDrawCount = interpolate(sampleA.drawCount, sampleB.drawCount);
    geometry?.setDrawRange(drawStart, rawDrawCount < 0 ? Infinity : Math.max(0, Math.round(rawDrawCount)));

    if (sampleA.position.length || sampleB.position.length) {
      const attr = geometry?.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!attr) return false;
      const activeLength = entry.indexedGeometry
        ? entry.positionCapacity
        : Math.min(entry.positionCapacity, Math.max(sampleA.position.length, sampleB.position.length));
      applyInterpolatedArray(attr.array, sampleA.position, sampleB.position, blend, activeLength);
      attr.needsUpdate = true;
    }
    if (sampleA.normal.length || sampleB.normal.length) {
      const attr = geometry?.getAttribute('normal') as THREE.BufferAttribute | undefined;
      if (!attr) return false;
      const activeLength = entry.indexedGeometry
        ? entry.normalCapacity
        : Math.min(entry.normalCapacity, Math.max(sampleA.normal.length, sampleB.normal.length));
      applyInterpolatedArray(attr.array, sampleA.normal, sampleB.normal, blend, activeLength);
      attr.needsUpdate = true;
    }
    if (instanced.isInstancedMesh) {
      if (sampleA.instanceMatrix.length || sampleB.instanceMatrix.length) {
        applyInterpolatedArray(
          instanced.instanceMatrix.array,
          sampleA.instanceMatrix,
          sampleB.instanceMatrix,
          blend,
          Math.max(sampleA.instanceMatrix.length, sampleB.instanceMatrix.length),
        );
        instanced.instanceMatrix.needsUpdate = true;
      }
      if (instanced.instanceColor && (sampleA.instanceColor.length || sampleB.instanceColor.length)) {
        applyInterpolatedArray(
          instanced.instanceColor.array,
          sampleA.instanceColor,
          sampleB.instanceColor,
          blend,
          Math.max(sampleA.instanceColor.length, sampleB.instanceColor.length),
        );
        instanced.instanceColor.needsUpdate = true;
      }
      instanced.count = Math.round(interpolate(sampleA.instanceCount, sampleB.instanceCount));
      if (sampleA.instanceMatrix.length || sampleB.instanceMatrix.length) instanced.computeBoundingSphere();
    }
    if (geometry && (sampleA.position.length || sampleB.position.length)) {
      if (!entry.normalCapacity) geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
    }
  }
  object.updateMatrixWorld(true);
  return true;
}

export function clearSharedSceneSimulationBakeCaches(root: THREE.Object3D): number {
  let removed = 0;
  root.traverse((object) => {
    if (object.userData[SHARED_SIMULATION_BAKE_CACHE_KEY] === undefined) return;
    delete object.userData[SHARED_SIMULATION_BAKE_CACHE_KEY];
    removed++;
  });
  return removed;
}

export function getSharedSceneSimulationBakeCacheInfo(
  root: THREE.Object3D,
  sourceHash: string,
): { total: number; valid: number; frameCount: number; fps: number; duration: number } {
  let total = 0;
  let valid = 0;
  let frameCount = 0;
  let fps = 0;
  let duration = 0;
  root.traverse((object) => {
    const cache = object.userData[SHARED_SIMULATION_BAKE_CACHE_KEY];
    if (!cache) return;
    total++;
    if (!isCache(cache) || cache.sourceHash !== sourceHash) return;
    valid++;
    frameCount = Math.max(frameCount, cache.frameCount);
    fps = Math.max(fps, cache.fps);
    duration = Math.max(duration, cache.duration);
  });
  return { total, valid, frameCount, fps, duration };
}

const CACHE_PROPERTY_TOKEN = '"kinetixSimulationBakeCache"';

function scanStringEnd(source: string, start: number): number {
  let index = start + 1;
  while (index < source.length) {
    if (source.charCodeAt(index) === 92) { index += 2; continue; }
    if (source[index] === '"') return index + 1;
    index++;
  }
  return source.length;
}

function isJsonWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function skipJsonWhitespace(source: string, start: number): number {
  let index = start;
  while (index < source.length && isJsonWhitespace(source.charCodeAt(index))) index++;
  return index;
}

function scanJsonValueEnd(source: string, start: number): number {
  const valueStart = skipJsonWhitespace(source, start);
  const first = source[valueStart];
  if (first === '"') return scanStringEnd(source, valueStart);
  if (first !== '{' && first !== '[') {
    let index = valueStart;
    while (index < source.length && source[index] !== ',' && source[index] !== '}' && source[index] !== ']') index++;
    return index;
  }
  const stack: string[] = [first === '{' ? '}' : ']'];
  let index = valueStart + 1;
  while (index < source.length && stack.length) {
    const char = source[index];
    if (char === '"') {
      index = scanStringEnd(source, index);
      continue;
    }
    if (char === '{') stack.push('}');
    else if (char === '[') stack.push(']');
    else if (char === '}' || char === ']') {
      if (stack[stack.length - 1] === char) stack.pop();
    }
    index++;
  }
  return index;
}

function stripSimulationBakeProperties(source: string): string {
  const parts: string[] = [];
  let copiedUntil = 0;
  let index = 0;
  let changed = false;
  while (index < source.length) {
    if (source[index] !== '"') { index++; continue; }
    const stringEnd = scanStringEnd(source, index);
    const token = source.slice(index, stringEnd);
    if (token !== CACHE_PROPERTY_TOKEN) { index = stringEnd; continue; }
    const colon = skipJsonWhitespace(source, stringEnd);
    if (source[colon] !== ':') { index = stringEnd; continue; }
    const valueEnd = scanJsonValueEnd(source, colon + 1);
    let from = index;
    let to = skipJsonWhitespace(source, valueEnd);
    if (source[to] === ',') {
      to = skipJsonWhitespace(source, to + 1);
    } else {
      let previous = index - 1;
      while (previous >= 0 && isJsonWhitespace(source.charCodeAt(previous))) previous--;
      if (source[previous] === ',') from = previous;
    }
    parts.push(source.slice(copiedUntil, from));
    copiedUntil = to;
    index = to;
    changed = true;
  }
  return changed ? parts.join('') + source.slice(copiedUntil) : source;
}

function fingerprintText(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ (code + index), 0x85ebca6b) >>> 0;
  }
  return value.length.toString(36) + ':' + first.toString(16).padStart(8, '0') + second.toString(16).padStart(8, '0');
}

function fingerprintValue(value: unknown): string {
  if (value === undefined) return '';
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string' ? fingerprintText(serialized) : '';
  } catch { return '[unserializable]'; }
}

/** Hash simulation scene, collider transforms, track visibility and sequence timing. */
export function createSharedSceneSimulationBakeSourceHash(
  sharedSceneDocument: string,
  composition: unknown,
  tracks: unknown,
  clips: unknown,
): string {
  const sceneDocument = stripSimulationBakeProperties(sharedSceneDocument);
  const compositionState = composition as {
    width?: number; height?: number; fps?: number; duration?: number;
  } | null;
  const trackState = Array.isArray(tracks) ? tracks.map((track) => {
    const item = track as { id?: string; kind?: string; visible?: boolean; solo?: boolean };
    return [item.id, item.kind, item.visible !== false, Boolean(item.solo)];
  }) : [];
  const clipState = Array.isArray(clips) ? clips.map((clip) => {
    const item = clip as Record<string, unknown>;
    return {
      id: item.id,
      assetId: item.assetId,
      trackId: item.trackId,
      name: item.name,
      kind: item.kind,
      start: item.start,
      duration: item.duration,
      sourceIn: item.sourceIn,
      speed: item.speed,
      speedRamp: fingerprintValue(item.speedRamp),
      reversed: item.reversed,
      enabled: item.enabled,
      is3D: item.is3D,
      parentId: item.parentId,
      transform: fingerprintValue(item.transform),
      keyframes: fingerprintValue(item.keyframes),
      expressions: fingerprintValue(item.expressions),
      motionPath: fingerprintValue(item.motionPath),
      shape: fingerprintValue(item.shapeProps),
      text: fingerprintValue(item.textProps),
      solid: fingerprintValue(item.solidProps),
      camera: fingerprintValue(item.cameraProps),
      light: fingerprintValue(item.lightProps),
    };
  }) : [];
  const context = JSON.stringify({
    composition: {
      width: compositionState?.width,
      height: compositionState?.height,
      fps: compositionState?.fps,
      duration: compositionState?.duration,
    },
    tracks: trackState,
    clips: clipState,
  });
  return fingerprintText(sceneDocument + context);
}
