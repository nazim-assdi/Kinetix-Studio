import { contextBridge, ipcRenderer } from 'electron';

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
      api: string;
      version: string;
      loaded: boolean;
      described: boolean;
      contextsDescribed: number;
      instancesCreated: number;
      renderSmokePassed: boolean;
      status: string;
    }>;
    note?: string;
  }> => ipcRenderer.invoke('kinetix:scan-openfx-plugins', searchPath),
  getGpuCapabilities: (): Promise<{
    nativeHostAvailable: boolean;
    nativeBridgeAvailable: boolean;
    nativeGpu: Record<string, unknown> | null;
    ffmpeg: { available: boolean; executable: string | null; hardwareEncoders: string[]; preferredH264Encoder: string | null; softwareFallback: boolean; note?: string };
    webGpuApiAvailable: boolean;
  }> => ipcRenderer.invoke('kinetix:get-gpu-capabilities'),
});
