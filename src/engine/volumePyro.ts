/**
 * Shared voxel-grid contract for the optional WebGPU pyro compute solver.
 * The scene viewport currently uses the lighter shader-particle emitter for
 * interactive fire/smoke previews; this grid stays independent of that UI.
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
