import { contextBridge, ipcRenderer, sharedTexture } from 'electron';

// Electron converts native shared handles to VideoFrames. Transfer those frames
// into the page world where the existing WebGPU compositor can import them.
sharedTexture.setSharedTextureReceiver(async ({ importedSharedTexture }, metadata: {
  type?: string; clipId?: string; effectId?: string; timeSeconds?: number;
  width?: number; height?: number; frameId?: string; renderPath?: string;
  instanceReused?: boolean;
}) => {
  if (metadata?.type !== 'kinetix-native-ofx-frame') {
    importedSharedTexture.release();
    return;
  }
  const frame = importedSharedTexture.getVideoFrame();
  importedSharedTexture.release();
  window.postMessage({
    type: 'kinetix-native-ofx-frame',
    clipId: metadata.clipId,
    effectId: metadata.effectId,
    timeSeconds: metadata.timeSeconds,
    width: metadata.width,
    height: metadata.height,
    frameId: metadata.frameId,
    renderPath: metadata.renderPath,
    instanceReused: metadata.instanceReused,
    frame,
  }, window.location.origin, [frame]);
});

contextBridge.exposeInMainWorld('kinetixDesktop', {
  hasGeminiApiKey: (): Promise<boolean> => ipcRenderer.invoke('kinetix:has-gemini-key'),
  saveGeminiApiKey: (key: string): Promise<boolean> => ipcRenderer.invoke('kinetix:save-gemini-key', key),
  removeGeminiApiKey: (): Promise<boolean> => ipcRenderer.invoke('kinetix:remove-gemini-key'),
  transcodeWithFfmpeg: (data: ArrayBuffer): Promise<{ data: ArrayBuffer; extension: 'mp4'; encoder: string }> => ipcRenderer.invoke('kinetix:ffmpeg-transcode', { data }),
  scanOpenFxPlugins: (searchPath?: string): Promise<{
    ok: boolean;
    pluginBinariesScanned: number;
    pluginsDescribed: number;
    renderingEnabled: boolean;
    timelineIntegrationEnabled: boolean;
    searchPath?: string;
    plugins: Array<{
      path: string;
      identifier: string;
      filterContextSupported: boolean;
      api: string;
      version: string;
      loaded: boolean;
      described: boolean;
      contextsDescribed: number;
      instancesCreated: number;
      renderSmokePassed: boolean;
      status: string;
      parameters: Array<{ name: string; label: string; type: 'double' | 'integer' | 'boolean' | 'choice'; defaultValue: number; minimum: number; maximum: number; displayMinimum: number; displayMaximum: number; increment: number; options: string[] }>;
    }>;
    note?: string;
  }> => ipcRenderer.invoke('kinetix:scan-openfx-plugins', searchPath),
  destroyOpenFxInstance: (clipId: string, effectId: string): Promise<{ destroyed: boolean }> =>
    ipcRenderer.invoke('kinetix:destroy-openfx-instance', { clipId, effectId }),
  renderOpenFxFrame: (args: {
    clipId: string;
    effectId: string;
    identifier: string;
    pluginPath: string;
    width: number;
    height: number;
    fps: number;
    timeSeconds: number;
    rgba: ArrayBuffer | Uint8Array;
    parameters?: Record<string, number | boolean>;
  }): Promise<{
    accepted: boolean;
    frameId: string;
    timeSeconds: number;
    renderPath: 'openfx-opengl-shared-texture' | 'cpu-upload-to-shared-texture' | string;
    instanceReused: boolean;
  }> => ipcRenderer.invoke('kinetix:render-openfx-frame', args),
  getGpuCapabilities: (): Promise<{
    nativeHostAvailable: boolean;
    nativeBridgeAvailable: boolean;
    nativeGpu: Record<string, unknown> | null;
    ffmpeg: { available: boolean; executable: string | null; hardwareEncoders: string[]; preferredH264Encoder: string | null; softwareFallback: boolean; note?: string };
    webGpuApiAvailable: boolean;
  }> => ipcRenderer.invoke('kinetix:get-gpu-capabilities'),
});
