export {};

declare global {
  interface Window {
    kinetixDesktop?: {
      hasGeminiApiKey: () => Promise<boolean>;
      saveGeminiApiKey: (key: string) => Promise<boolean>;
      removeGeminiApiKey: () => Promise<boolean>;
      transcodeWithFfmpeg: (data: ArrayBuffer) => Promise<{ data: ArrayBuffer; extension: 'mp4'; encoder: string }>;
      scanOpenFxPlugins: (searchPath?: string) => Promise<{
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
      }>;
      getGpuCapabilities: () => Promise<{
        nativeHostAvailable: boolean;
        nativeBridgeAvailable: boolean;
        nativeGpu: Record<string, unknown> | null;
        ffmpeg: { available: boolean; executable: string | null; hardwareEncoders: string[]; preferredH264Encoder: string | null; softwareFallback: boolean; note?: string };
        webGpuApiAvailable: boolean | null;
      }>;
    };
  }
}
