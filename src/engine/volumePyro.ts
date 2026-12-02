/**
 * Shared in-memory contract for the CPU-produced pyro volume state consumed
 * by the WebGPU solver. This module is intentionally type-only: it does not
 * claim to provide a CPU simulation implementation.
 */
export interface PyroVolumeGrid {
  dimensions: readonly [number, number, number];
  voxelSize: readonly [number, number, number];
  density: Float32Array;
  temperature: Float32Array;
  fuel: Float32Array;
  flame: Float32Array;
  velocityX: Float32Array;
  velocityY: Float32Array;
  velocityZ: Float32Array;
  mask: Float32Array;
}
