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
      }>;
      destroyOpenFxInstance: (clipId: string, effectId: string) => Promise<{ destroyed: boolean }>;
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
      }) => Promise<{
        accepted: boolean;
        frameId: string;
        timeSeconds: number;
        renderPath: string;
        instanceReused: boolean;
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
