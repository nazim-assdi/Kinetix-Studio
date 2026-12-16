import { contextBridge, ipcRenderer, webUtils } from 'electron';

type ProxyProgressUpdate = { assetId: string; progress: number };
type NativeVideoFramePayload = {
  key: string; sessionId: string; sequence: number; pts: number;
  width: number; height: number; rgba?: Uint8Array; sharedBuffer?: SharedArrayBuffer;
};

type RenderStream = 'video' | 'audio';
type OpenFxOverlayCommand = {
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


type AlembicImportResult = {
  fileName: string;
  info: { appName: string; objectCount: number; hasAnimation: boolean; fps: number; startTime: number; endTime: number };
  meshes: Array<{
    name: string; path: string; positions: Float32Array; normals: Float32Array | null;
    uvs: Float32Array | null; indices: Uint32Array; transform: number[];
  }>;
  warnings: string[];
};

contextBridge.exposeInMainWorld('kinetixDesktop', {
  listExtensions: (): Promise<Array<{
    id: string; name: string; version: string; author: string; description: string;
    host: 'kinetix' | 'adobe-uxp' | 'adobe-cep'; sourceFormat: string; hostApps: string[];
    entryPath: string; requestedPermissions: string[]; grantedPermissions: string[];
    enabled: boolean; compatibility: 'native' | 'metadata-only'; compatibilityNote: string; files: string[];
  }>> => ipcRenderer.invoke('kinetix:extensions:list'),
  installExtension: (): Promise<{
    id: string; name: string; version: string; author: string; description: string;
    host: 'kinetix' | 'adobe-uxp' | 'adobe-cep'; sourceFormat: string; hostApps: string[];
    entryPath: string; requestedPermissions: string[]; grantedPermissions: string[];
    enabled: boolean; compatibility: 'native' | 'metadata-only'; compatibilityNote: string; files: string[];
  } | null> => ipcRenderer.invoke('kinetix:extensions:install'),
  setExtensionState: (request: { id: string; enabled: boolean; grantedPermissions: string[] }) =>
    ipcRenderer.invoke('kinetix:extensions:set-state', request),
  removeExtension: (id: string): Promise<boolean> => ipcRenderer.invoke('kinetix:extensions:remove', id),
  loadExtensionPanel: (id: string): Promise<{ id: string; name: string; html: string; permissions: string[] }> =>
    ipcRenderer.invoke('kinetix:extensions:load-panel', id),
  hasGeminiApiKey: (): Promise<boolean> => ipcRenderer.invoke('kinetix:has-gemini-key'),
  saveGeminiApiKey: (key: string): Promise<boolean> => ipcRenderer.invoke('kinetix:save-gemini-key', key),
  removeGeminiApiKey: (): Promise<boolean> => ipcRenderer.invoke('kinetix:remove-gemini-key'),
  listSystemFonts: (): Promise<string[]> => ipcRenderer.invoke('kinetix:list-system-fonts'),
  getFilePath: (file: File): string => webUtils.getPathForFile(file),
  syncNativeVideoDecoder: (request: {
    key: string; sourcePath: string; sourceTime: number; fps: number;
    playbackRate: number; direction: 1 | -1; playing: boolean; maxWidth: number; maxHeight: number;
  }): void => ipcRenderer.send('kinetix:native-video:sync', {
    ...request,
    sharedMemoryAvailable: typeof SharedArrayBuffer !== 'undefined' && crossOriginIsolated,
  }),
  ackNativeVideoFrame: (key: string, sessionId: string, sequence: number): void => {
    ipcRenderer.send('kinetix:native-video:ack', { key, sessionId, sequence });
  },
  stopNativeVideoDecoder: (key: string): void => ipcRenderer.send('kinetix:native-video:stop', key),
  onNativeVideoFrame: (callback: (frame: NativeVideoFramePayload) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, frame: NativeVideoFramePayload) => callback(frame);
    ipcRenderer.on('kinetix:native-video:frame', listener);
    return () => ipcRenderer.removeListener('kinetix:native-video:frame', listener);
  },
  installTemporalRoto: (): Promise<{ installed: true; output: string }> =>
    ipcRenderer.invoke('kinetix:temporal-roto:install'),
  beginTemporalRoto: (request: { width: number; height: number; rgba: Uint8Array; alpha: Uint8Array }) =>
    ipcRenderer.invoke('kinetix:temporal-roto:begin', request) as Promise<{ width: number; height: number; alpha: Uint8Array; device: 'cpu' | 'cuda'; frameIndex: number }>,
  stepTemporalRoto: (request: { width: number; height: number; rgba: Uint8Array; alpha?: Uint8Array }) =>
    ipcRenderer.invoke('kinetix:temporal-roto:step', request) as Promise<{ width: number; height: number; alpha: Uint8Array; device: 'cpu' | 'cuda'; frameIndex: number }>,
  endTemporalRoto: (): Promise<boolean> => ipcRenderer.invoke('kinetix:temporal-roto:close'),
  decodeAudioFile: (sourcePath: string): Promise<{ sampleRate: 48000; channelCount: 2; samples: Float32Array } | null> =>
    ipcRenderer.invoke('kinetix:audio-decode', sourcePath),
  decodeAudioSegment: (request: { sourcePath: string; startSeconds: number; durationSeconds: number }): Promise<{ sampleRate: 16000; samples: Float32Array } | null> =>
    ipcRenderer.invoke('kinetix:audio-decode-segment', request),
  generateProxy: (request: {
    assetId: string; sourcePath: string; duration: number; fps: number;
    width?: number; height?: number; maxHeight?: number;
  }): Promise<{ id: string; fileName: string; size: number; width: number; height: number; fps: number; duration: number; src: string }> =>
    ipcRenderer.invoke('kinetix:proxy-generate', request),
  onProxyProgress: (callback: (update: ProxyProgressUpdate) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, update: ProxyProgressUpdate) => callback(update);
    ipcRenderer.on('kinetix:proxy-progress', listener);
    return () => ipcRenderer.removeListener('kinetix:proxy-progress', listener);
  },
  setAudioStudioActive: (active: boolean): void => {
    ipcRenderer.send('kinetix:audio-studio:set-active', active);
  },
  onAudioStudioCloseRequested: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on('kinetix:audio-studio:close-requested', listener);
    return () => ipcRenderer.removeListener('kinetix:audio-studio:close-requested', listener);
  },
  scanOpenFxPlugins: (): Promise<{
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
  } | null> => ipcRenderer.invoke('kinetix:scan-openfx-plugins'),
  enableOpenFxPlugin: (request: { pluginFolder: string; library: string; identifier: string }): Promise<{ identifier: string; enabled: true } | null> =>
    ipcRenderer.invoke('kinetix:enable-openfx-plugin', request),
  describeOpenFxPlugin: (identifier: string, context?: string): Promise<{
    identifier: string; label: string; context: string; contexts: string[];
    clips: Array<{ name: string; label: string; isOutput: boolean; isOptional: boolean; isMask: boolean }>;
    parameters: Array<{ id: string; label: string; type: string; defaultValue: number; min: number; max: number; step: number }>;
  }> => ipcRenderer.invoke('kinetix:describe-openfx-plugin', identifier, context),
  renderOpenFxFrame: (request: {
    identifier: string; instanceId: string; width: number; height: number; fps: number; duration: number; time: number;
    bytes: Uint8Array; params?: Record<string, number | string>; context?: string;
    inputs?: Array<{ clipName: string; bytes: Uint8Array }>;
  }): Promise<{ bytes: Uint8Array; overlay: OpenFxOverlayCommand[] }> => ipcRenderer.invoke('kinetix:render-openfx-frame', request),
  interactOpenFx: (request: {
    identifier: string; instanceId: string; width: number; height: number; fps: number;
    duration: number; time: number; context?: string; event: 'down' | 'move' | 'up';
    x: number; y: number; pressure: number;
  }): Promise<boolean> => ipcRenderer.invoke('kinetix:interact-openfx', request),
  importAlembic: (): Promise<AlembicImportResult | null> => ipcRenderer.invoke('kinetix:import-alembic'),
  saveProjectFile: (request: { projectName: string; projectJson: string }): Promise<{
    name: string; size: number; folder: string;
  }> => ipcRenderer.invoke('kinetix:project-save-file', request),
  startNativeRender: (options: {
    width: number; height: number; fps: number; duration: number; projectName: string;
    quality: 'compact' | 'balanced' | 'master' | 'max' | 'fast';
    format: 'h264' | 'prores422' | 'prores422hq' | 'prores4444' | 'dnxhrhq' | 'dnxhrhqx' | 'dnxhr444' | 'ffv1';
    hdr10?: boolean;
  }): Promise<{
    renderId:string; fileName:string; width:number; height:number; fps:number; duration:number;
    frameCount:number; timeBaseNumerator:number; timeBaseDenominator:number;
    audioSampleRate:number; audioSampleFrames:number; rgbaFrameBytes:number; videoFrameBytes:number; recommendedQueueFrames:number; videoEncoder:string; hardwareAccelerated:boolean;
  }> => ipcRenderer.invoke('kinetix:render-start', options),
  writeRenderChunk: (renderId: string, stream: RenderStream, bytes: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke('kinetix:render-write-chunk', renderId, stream, bytes),
  endRenderStream: (renderId: string, stream: RenderStream): Promise<boolean> =>
    ipcRenderer.invoke('kinetix:render-end-stream', renderId, stream),
  finishNativeRender: (renderId: string): Promise<{
    id: string; name: string; width: number; height: number; fps: number;
    duration: number; size: number; src: string;
  }> => ipcRenderer.invoke('kinetix:render-finish', renderId),
  cancelNativeRender: (renderId: string): Promise<boolean> =>
    ipcRenderer.invoke('kinetix:render-cancel', renderId),
  revealRenderedMedia: (renderId: string): Promise<boolean> =>
    ipcRenderer.invoke('kinetix:render-reveal', renderId),
});
