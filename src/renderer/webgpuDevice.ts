interface SharedGpuApi {
  requestAdapter(options?: { powerPreference?: 'high-performance' }): Promise<{
    requestDevice(): Promise<unknown>;
  } | null>;
  getPreferredCanvasFormat(): string;
}

export interface SharedWebGpuDevice {
  device: unknown;
  format: string;
}

let sharedDevicePromise: Promise<SharedWebGpuDevice | null> | null = null;

/**
 * Acquire the renderer-wide WebGPU device. The clip compositor and 3D
 * rasterizer share this device so textures, buffers and command work can be
 * transferred between the stages without crossing separate GPU devices.
 */
export async function getSharedWebGpuDevice(): Promise<SharedWebGpuDevice | null> {
  if (typeof navigator === 'undefined') return null;
  const gpu = (navigator as Navigator & { gpu?: SharedGpuApi }).gpu;
  if (!gpu) return null;

  if (!sharedDevicePromise) {
    const pending = (async (): Promise<SharedWebGpuDevice | null> => {
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      return { device, format: gpu.getPreferredCanvasFormat() };
    })();
    sharedDevicePromise = pending;
    void pending.then(
      (result) => {
        if (!result) {
          if (sharedDevicePromise === pending) sharedDevicePromise = null;
          return;
        }
        const lost = (result.device as { lost?: Promise<unknown> }).lost;
        if (lost) {
          void lost.then(() => {
            if (sharedDevicePromise === pending) sharedDevicePromise = null;
          });
        }
      },
      () => {
        if (sharedDevicePromise === pending) sharedDevicePromise = null;
      },
    );
  }

  const pending = sharedDevicePromise;
  try {
    const result = await pending;
    if (!result && sharedDevicePromise === pending) sharedDevicePromise = null;
    return result;
  } catch (error) {
    if (sharedDevicePromise === pending) sharedDevicePromise = null;
    throw error;
  }
}
