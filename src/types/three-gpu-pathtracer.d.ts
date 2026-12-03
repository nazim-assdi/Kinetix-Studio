declare module 'three-gpu-pathtracer/webgpu' {
  import type { Scene, Camera } from 'three';
  import type { WebGPURenderer } from 'three/webgpu';
  export class WebGPUPathTracer {
    constructor(renderer: WebGPURenderer);
    maxBounces: number;
    maxSamples: number;
    frameBudget: number;
    renderSample(): void;
    setScene(scene: Scene, camera: Camera): void;
    updateCamera(): void;
    updateTransforms(): void;
    updateMaterials(): void;
    updateLights(): void;
    updateEnvironment(): void;
    reset(): void;
    dispose(): void;
  }
}
