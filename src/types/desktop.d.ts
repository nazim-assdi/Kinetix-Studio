export {};

type NativeOpenFxOverlayCommand = {
  kind: 'primitive' | 'text';
  primitive?: number;
  points?: Array<[number, number]>;
  text?: string;
  position?: [number, number];
  alignment?: number;
  colour: [number, number, number, number];
  lineWidth: number;
  stipple: number;
};

export type KinetixInstalledExtension = {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  host: 'kinetix' | 'adobe-uxp' | 'adobe-cep';
  sourceFormat: string;
  hostApps: string[];
  entryPath: string;
  requestedPermissions: string[];
  grantedPermissions: string[];
  enabled: boolean;
  compatibility: 'native' | 'metadata-only';
  compatibilityNote: string;
  files: string[];
};

export type KinetixExtensionPanelPayload = {
  id: string;
  name: string;
  html: string;
  permissions: string[];
};

declare global {
  interface Window {
    kinetixDesktop?: {
      listExtensions: () => Promise<KinetixInstalledExtension[]>;
      installExtension: () => Promise<KinetixInstalledExtension | null>;
      setExtensionState: (request: { id: string; enabled: boolean; grantedPermissions: string[] }) => Promise<KinetixInstalledExtension>;
      removeExtension: (id: string) => Promise<boolean>;
      loadExtensionPanel: (id: string) => Promise<KinetixExtensionPanelPayload>;

      hasGeminiApiKey: () => Promise<boolean>;
      saveGeminiApiKey: (key: string) => Promise<boolean>;
      removeGeminiApiKey: () => Promise<boolean>;
      listSystemFonts: () => Promise<string[]>;
      getFilePath: (file: File) => string;
      syncNativeVideoDecoder: (request: {
        key: string; sourcePath: string; sourceTime: number; fps: number;
        playbackRate: number; direction: 1 | -1; playing: boolean; maxWidth: number; maxHeight: number;
      }) => void;
      ackNativeVideoFrame: (key: string, sessionId: string, sequence: number) => void;
      stopNativeVideoDecoder: (key: string) => void;
      onNativeVideoFrame: (callback: (frame: {
        key: string; sessionId: string; sequence: number; pts: number;
        width: number; height: number; rgba?: Uint8Array; sharedBuffer?: SharedArrayBuffer;
      }) => void) => () => void;
      installTemporalRoto: () => Promise<{ installed: true; output: string }>;
      beginTemporalRoto: (request: { width: number; height: number; rgba: Uint8Array; alpha: Uint8Array }) =>
        Promise<{ width: number; height: number; alpha: Uint8Array; device: 'cpu' | 'cuda'; frameIndex: number }>;
      stepTemporalRoto: (request: { width: number; height: number; rgba: Uint8Array; alpha?: Uint8Array }) =>
        Promise<{ width: number; height: number; alpha: Uint8Array; device: 'cpu' | 'cuda'; frameIndex: number }>;
      endTemporalRoto: () => Promise<boolean>;
      decodeAudioFile: (sourcePath: string) => Promise<{ sampleRate: 48000; channelCount: 2; samples: Float32Array } | null>;
      decodeAudioSegment: (request: { sourcePath: string; startSeconds: number; durationSeconds: number }) =>
        Promise<{ sampleRate: 16000; samples: Float32Array } | null>;
      generateProxy: (request: {
        assetId: string; sourcePath: string; duration: number; fps: number;
        width?: number; height?: number; maxHeight?: number;
      }) => Promise<{
        id: string; fileName: string; size: number; width: number; height: number; fps: number; duration: number; src: string;
      }>;
      onProxyProgress: (callback: (update: { assetId: string; progress: number }) => void) => () => void;
      setAudioStudioActive: (active: boolean) => void;
      onAudioStudioCloseRequested: (callback: () => void) => () => void;
      scanOpenFxPlugins: () => Promise<{
        scanOnly: true;
        folder: string;
        plugins: Array<{
          library: string;
          api: string;
          identifier: string;
          apiVersion: number;
          versionMajor: number;
          versionMinor: number;
        }>;
        errors: string[];
        candidateCount: number;
        warning: string;
      } | null>;
      enableOpenFxPlugin: (request: { pluginFolder: string; library: string; identifier: string }) =>
        Promise<{ identifier: string; enabled: true } | null>;
      describeOpenFxPlugin: (identifier: string, context?: string) => Promise<{
        identifier: string; label: string; context: string; contexts: string[];
        clips: Array<{ name: string; label: string; isOutput: boolean; isOptional: boolean; isMask: boolean }>;
        parameters: Array<{ id: string; label: string; type: string; defaultValue: number; min: number; max: number; step: number }>;
      }>;
      renderOpenFxFrame: (request: {
        identifier: string; instanceId: string; width: number; height: number; fps: number; duration: number; time: number;
        bytes: Uint8Array; params?: Record<string, number | string>; context?: string;
        inputs?: Array<{ clipName: string; bytes: Uint8Array }>;
      }) => Promise<{ bytes: Uint8Array; overlay: NativeOpenFxOverlayCommand[] }>;
      interactOpenFx: (request: {
        identifier: string; instanceId: string; width: number; height: number; fps: number;
        duration: number; time: number; context?: string; event: 'down' | 'move' | 'up';
        x: number; y: number; pressure: number;
      }) => Promise<boolean>;
      importAlembic: () => Promise<{
        fileName: string;
        info: { appName: string; objectCount: number; hasAnimation: boolean; fps: number; startTime: number; endTime: number };
        meshes: Array<{
          name: string; path: string; positions: Float32Array; normals: Float32Array | null;
          uvs: Float32Array | null; indices: Uint32Array; transform: number[];
        }>;
        warnings: string[];
      } | null>;
      saveProjectFile: (request: { projectName: string; projectJson: string }) => Promise<{
        name: string; size: number; folder: string;
      }>;
      startNativeRender: (options: {
        width: number; height: number; fps: number; duration: number; projectName: string;
        quality: 'compact' | 'balanced' | 'master' | 'max' | 'fast';
        format: 'h264' | 'prores422' | 'prores422hq' | 'prores4444' | 'dnxhrhq' | 'dnxhrhqx' | 'dnxhr444' | 'ffv1';
        hdr10?: boolean;
      }) => Promise<{
        renderId:string; fileName:string; width:number; height:number; fps:number; duration:number;
        frameCount:number; timeBaseNumerator:number; timeBaseDenominator:number;
        audioSampleRate:number; audioSampleFrames:number; rgbaFrameBytes:number; videoFrameBytes:number; recommendedQueueFrames:number; videoEncoder:string; hardwareAccelerated:boolean;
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
