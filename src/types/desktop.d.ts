export {};

declare global {
  interface Window {
    kinetixDesktop?: {
      hasGeminiApiKey: () => Promise<boolean>;
      getGeminiApiKey: () => Promise<string | null>;
      saveGeminiApiKey: (key: string) => Promise<boolean>;
      removeGeminiApiKey: () => Promise<boolean>;
      listSystemFonts: () => Promise<string[]>;
      renderOpenFxFrame: (args: {
        identifier: string;
        context?: 'filter' | 'transition';
        width: number;
        height: number;
        fps: number;
        timeSeconds: number;
        pixelAspect?: number;
        pixelFormat?: 'RGBA8' | 'RGBA16F' | 'RGBA32F';
        rgba?: ArrayBuffer | Uint8Array;
        inputs?: Array<{
          name: string;
          frames: Array<{ timeSeconds: number; rgba: ArrayBuffer | Uint8Array }>;
        }>;
        parameters?: Record<string, number | boolean>;
      }) => Promise<{ width: number; height: number; format: 'RGBA8'; pixelFormat: 'RGBA8' | 'RGBA16F' | 'RGBA32F'; context: 'filter' | 'transition'; rgba: ArrayBuffer }>;
      scanOpenFxPlugins: () => Promise<{
          cancelled: boolean;
          host?: string;
          helperReady?: boolean;
          discoveryOnly?: boolean;
          plugins: Array<{
            identifier: string;
            label: string;
            vendor: string;
            version: { major: number; minor: number; patch: number };
            api: string;
            apiVersion: number;
            contexts: string[];
            pixelFormats: string[];
            pixelFormatsByContext?: Record<string, string[]>;
            parameters: Array<{
              name: string;
              label: string;
              type: string;
              editable: boolean;
              secret: boolean;
              default?: number;
              min?: number;
              max?: number;
              options?: string[];
            }>;
            trustedByUser: boolean;
          }>;
          warning: string;
          diagnostics?: string;
        }>;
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
