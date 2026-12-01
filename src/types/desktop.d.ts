export {};

declare global {
  interface Window {
    kinetixDesktop?: {
      hasGeminiApiKey: () => Promise<boolean>;
      getGeminiApiKey: () => Promise<string | null>;
      saveGeminiApiKey: (key: string) => Promise<boolean>;
      removeGeminiApiKey: () => Promise<boolean>;
      listSystemFonts: () => Promise<string[]>;
      importAlembic: () => Promise<{
        fileName: string;
        info: { appName: string; objectCount: number; hasAnimation: boolean; fps: number; startTime: number; endTime: number };
        meshes: Array<{
          name: string; path: string; positions: Float32Array; normals: Float32Array | null;
          uvs: Float32Array | null; indices: Uint32Array; transform: number[];
        }>;
        warnings: string[];
      } | null>;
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
