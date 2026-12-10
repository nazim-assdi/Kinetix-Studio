import * as THREE from 'three';
import { deflateSync, inflateSync } from 'fflate';
import { parseShared3DScene } from './shared3dScene';

export const SHARED_SIMULATION_BAKE_CACHE_KEY = 'kinetixSimulationBakeCache';
export const SHARED_SIMULATION_BAKE_VERSION = 1;
export const MAX_SIMULATION_BAKE_RAW_BYTES = 192 * 1024 * 1024;

export interface SimulationBakeLayoutEntry {
  path: number[];
  offset: number;
  stride: number;
  positionLength: number;
  normalLength: number;
  instanceMatrixLength: number;
  instanceColorLength: number;
}

export interface SharedSimulationBakeCache {
  version: 1;
  fps: number;
  frameCount: number;
  duration: number;
  sourceHash: string;
  stride: number;
  entries: SimulationBakeLayoutEntry[];
  rawByteLength: number;
  compressedBase64: string;
}

export interface SimulationBakeCaptureLayout {
  stride: number;
  entries: SimulationBakeLayoutEntry[];
}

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

function getFloatArray(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined): ArrayLike<number> | null {
  if (!attribute) return null;
  const array = attribute.array as ArrayLike<number>;
  return array && typeof array.length === 'number' ? array : null;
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
    const position = mesh.isMesh && !instanced.isInstancedMesh ? getFloatArray(geometry?.getAttribute('position')) : null;
    const normal = mesh.isMesh && !instanced.isInstancedMesh ? getFloatArray(geometry?.getAttribute('normal')) : null;
    const instanceMatrix = instanced.isInstancedMesh ? getFloatArray(instanced.instanceMatrix) : null;
    const instanceColor = instanced.isInstancedMesh && instanced.instanceColor
      ? getFloatArray(instanced.instanceColor)
      : null;
    const positionLength = position?.length ?? 0;
    const normalLength = normal?.length ?? 0;
    const instanceMatrixLength = instanceMatrix?.length ?? 0;
    const instanceColorLength = instanceColor?.length ?? 0;
    if (positionLength + normalLength + instanceMatrixLength + instanceColorLength === 0) return;
    const entryStride = 3 + positionLength + normalLength + instanceMatrixLength + instanceColorLength;
    entries.push({
      path,
      offset: stride,
      stride: entryStride,
      positionLength,
      normalLength,
      instanceMatrixLength,
      instanceColorLength,
    });
    stride += entryStride;
  });
  return { stride, entries };
}

export function estimateSimulationBakeRawBytes(layout: SimulationBakeCaptureLayout, frameCount: number): number {
  return Math.max(0, layout.stride * Math.max(0, Math.floor(frameCount)) * Float32Array.BYTES_PER_ELEMENT);
}

function writeArray(target: Float32Array, offset: number, values: ArrayLike<number> | null): number {
  if (!values) return offset;
  for (let index = 0; index < values.length; index++) target[offset + index] = Number(values[index]) || 0;
  return offset + values.length;
}

/** Capture the visible simulation geometry state into one packed frame. */
export function captureSimulationBakeFrame(
  root: THREE.Object3D,
  layout: SimulationBakeCaptureLayout,
  target: Float32Array,
  frameIndex: number,
): boolean {
  if (layout.stride <= 0 || target.length < (frameIndex + 1) * layout.stride) return false;
  const baseOffset = frameIndex * layout.stride;
  for (const entry of layout.entries) {
    const object = resolveObjectPath(root, entry.path);
    if (!object) return false;
    const mesh = object as THREE.Mesh;
    const instanced = object as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    const offset = baseOffset + entry.offset;
    target[offset] = object.visible ? 1 : 0;
    target[offset + 1] = geometry?.drawRange.start ?? 0;
    const drawCount = geometry?.drawRange.count ?? Infinity;
    target[offset + 2] = Number.isFinite(drawCount) ? drawCount : -1;
    let writeOffset = offset + 3;
    writeOffset = writeArray(target, writeOffset, entry.positionLength
      ? getFloatArray(geometry?.getAttribute('position'))
      : null);
    writeOffset = writeArray(target, writeOffset, entry.normalLength
      ? getFloatArray(geometry?.getAttribute('normal'))
      : null);
    writeOffset = writeArray(target, writeOffset, entry.instanceMatrixLength && instanced.isInstancedMesh
      ? getFloatArray(instanced.instanceMatrix)
      : null);
    writeOffset = writeArray(target, writeOffset, entry.instanceColorLength && instanced.isInstancedMesh && instanced.instanceColor
      ? getFloatArray(instanced.instanceColor)
      : null);
    if (writeOffset !== offset + entry.stride) return false;
  }
  return true;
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
  frames: Float32Array,
  fps: number,
  duration: number,
  sourceHash: string,
): SharedSimulationBakeCache {
  const rawBytes = new Uint8Array(frames.buffer, frames.byteOffset, frames.byteLength);
  const compressed = deflateSync(rawBytes, { level: 6 });
  return {
    version: SHARED_SIMULATION_BAKE_VERSION,
    fps,
    frameCount: layout.stride > 0 ? Math.floor(frames.length / layout.stride) : 0,
    duration,
    sourceHash,
    stride: layout.stride,
    entries: layout.entries.map((entry) => ({ ...entry, path: [...entry.path] })),
    rawByteLength: rawBytes.byteLength,
    compressedBase64: bytesToBase64(compressed),
  };
}

function isCache(value: unknown): value is SharedSimulationBakeCache {
  const cache = value as Partial<SharedSimulationBakeCache> | null;
  return Boolean(cache && cache.version === SHARED_SIMULATION_BAKE_VERSION &&
    Number.isFinite(cache.fps) && Number(cache.fps) > 0 &&
    Number.isInteger(cache.frameCount) && Number(cache.frameCount) > 0 &&
    Number.isInteger(cache.stride) && Number(cache.stride) > 0 &&
    Array.isArray(cache.entries) && typeof cache.sourceHash === 'string' &&
    typeof cache.compressedBase64 === 'string' &&
    Number.isInteger(cache.rawByteLength) && Number(cache.rawByteLength) > 0);
}

export function hasValidSharedSimulationBake(
  object: THREE.Object3D,
  sourceHash: string,
): boolean {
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
    if (frames.length !== cache.frameCount * cache.stride) return null;
    decodedFrames.set(cache, frames);
    return frames;
  } catch {
    return null;
  }
}

/** Apply a baked simulation pose at arbitrary time, interpolating cache samples. */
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
  for (const entry of cache.entries) {
    const target = resolveObjectPath(object, entry.path);
    if (!target) return false;
    const mesh = target as THREE.Mesh;
    const instanced = target as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    if (entry.positionLength && geometry?.getAttribute('position')?.array.length !== entry.positionLength) return false;
    if (entry.normalLength && geometry?.getAttribute('normal')?.array.length !== entry.normalLength) return false;
    if (entry.instanceMatrixLength && (!instanced.isInstancedMesh || instanced.instanceMatrix.array.length !== entry.instanceMatrixLength)) return false;
    if (entry.instanceColorLength && (!instanced.isInstancedMesh || !instanced.instanceColor || instanced.instanceColor.array.length !== entry.instanceColorLength)) return false;
  }
  const position = THREE.MathUtils.clamp(Math.max(0, time) * cache.fps, 0, cache.frameCount - 1);
  const firstFrame = Math.floor(position);
  const secondFrame = Math.min(cache.frameCount - 1, firstFrame + 1);
  const blend = position - firstFrame;
  for (const entry of cache.entries) {
    const target = resolveObjectPath(object, entry.path);
    if (!target) return false;
    const mesh = target as THREE.Mesh;
    const instanced = target as THREE.InstancedMesh;
    const geometry = mesh.geometry;
    const frameA = firstFrame * cache.stride + entry.offset;
    const frameB = secondFrame * cache.stride + entry.offset;
    const interpolate = (a: number, b: number) => a + (b - a) * blend;
    target.visible = interpolate(frames[frameA], frames[frameB]) >= 0.5;
    const drawStart = Math.max(0, Math.round(interpolate(frames[frameA + 1], frames[frameB + 1])));
    const rawDrawCount = interpolate(frames[frameA + 2], frames[frameB + 2]);
    geometry?.setDrawRange(drawStart, rawDrawCount < 0 ? Infinity : Math.max(0, Math.round(rawDrawCount)));
    let sourceOffset = frameA + 3;
    const positionLength = entry.positionLength;
    const normalLength = entry.normalLength;
    const matrixLength = entry.instanceMatrixLength;
    const colorLength = entry.instanceColorLength;
    if (positionLength) {
      const attribute = geometry?.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!attribute || attribute.array.length !== positionLength) return false;
      const values = attribute.array as unknown as { [index: number]: number };
      for (let index = 0; index < positionLength; index++) {
        values[index] = interpolate(frames[sourceOffset + index], frames[frameB + 3 + index]);
      }
      attribute.needsUpdate = true;
      sourceOffset += positionLength;
    }
    if (normalLength) {
      const attribute = geometry?.getAttribute('normal') as THREE.BufferAttribute | undefined;
      if (!attribute || attribute.array.length !== normalLength) return false;
      const values = attribute.array as unknown as { [index: number]: number };
      const normalFrameB = frameB + 3 + positionLength;
      for (let index = 0; index < normalLength; index++) {
        values[index] = interpolate(frames[sourceOffset + index], frames[normalFrameB + index]);
      }
      attribute.needsUpdate = true;
      sourceOffset += normalLength;
    }
    if (matrixLength) {
      if (!instanced.isInstancedMesh || instanced.instanceMatrix.array.length !== matrixLength) return false;
      const values = instanced.instanceMatrix.array;
      const frameBOffset = frameB + 3 + positionLength + normalLength;
      for (let index = 0; index < matrixLength; index++) {
        values[index] = interpolate(frames[sourceOffset + index], frames[frameBOffset + index]);
      }
      instanced.instanceMatrix.needsUpdate = true;
      sourceOffset += matrixLength;
    }
    if (colorLength) {
      if (!instanced.isInstancedMesh || !instanced.instanceColor || instanced.instanceColor.array.length !== colorLength) return false;
      const values = instanced.instanceColor.array;
      const frameBOffset = frameB + 3 + positionLength + normalLength + matrixLength;
      for (let index = 0; index < colorLength; index++) {
        values[index] = interpolate(frames[sourceOffset + index], frames[frameBOffset + index]);
      }
      instanced.instanceColor.needsUpdate = true;
      sourceOffset += colorLength;
    }
    if (positionLength && !normalLength) geometry?.computeVertexNormals();
    if (geometry && positionLength) {
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
    }
    if (instanced.isInstancedMesh && (matrixLength || colorLength)) {
      instanced.computeBoundingSphere();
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

/**
 * Remove cache blobs directly from the minified Three.js JSON without creating
 * duplicate Object3D trees or materializing multi-megabyte geometry arrays.
 */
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
    const source = typeof item.src === 'string' ? fingerprintText(item.src) : '';
    return {
      id: item.id,
      assetId: item.assetId,
      trackId: item.trackId,
      name: item.name,
      kind: item.kind,
      start: item.start,
      duration: item.duration,
      sourceIn: item.sourceIn,
      source,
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
