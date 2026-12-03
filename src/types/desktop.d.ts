export {};

declare global {
  interface Window {
    kinetixDesktop?: {
      hasGeminiApiKey: () => Promise<boolean>;
      saveGeminiApiKey: (key: string) => Promise<boolean>;
      removeGeminiApiKey: () => Promise<boolean>;
      transcodeWithFfmpeg: (data: ArrayBuffer) => Promise<{ data: ArrayBuffer; extension: 'mp4'; encoder: string }>;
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
