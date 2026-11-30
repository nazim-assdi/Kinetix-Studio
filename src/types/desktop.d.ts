export {};

declare global {
  interface Window {
    kinetixDesktop?: {
      hasGeminiApiKey: () => Promise<boolean>;
      saveGeminiApiKey: (key: string) => Promise<boolean>;
      removeGeminiApiKey: () => Promise<boolean>;
      listSystemFonts: () => Promise<string[]>;
      startNativeRender: (options: {
        width: number; height: number; fps: number; duration: number; projectName: string;
        quality: 'compact' | 'balanced' | 'master' | 'fast';
      }) => Promise<{
        renderId: string; fileName: string; width: number; height: number; fps: number; duration: number;
      }>;
      writeRenderChunk: (renderId: string, stream: 'video' | 'audio', bytes: ArrayBuffer) => Promise<boolean>;
      endRenderStream: (renderId: string, stream: 'video' | 'audio') => Promise<boolean>;
      finishNativeRender: (renderId: string) => Promise<{
        id: string; name: string; width: number; height: number; fps: number;
        duration: number; size: number; src: string;
      }>;
      cancelNativeRender: (renderId: string) => Promise<boolean>;
      revealRenderedMedia: (renderId: string) => Promise<boolean>;
    };
  }
}
