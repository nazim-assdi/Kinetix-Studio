import { contextBridge, ipcRenderer } from 'electron';

type RenderStream = 'video' | 'audio';
type Cinema4DSceneImportResult = {
  format: 'kinetix-cinema4d-scene';
  version: 1;
  sourceFile: string;
  documentName: string;
  host: string;
  hostVersion: number;
  fps: number;
  startFrame: number;
  endFrame: number;
  objectCount: number;
  meshCount: number;
  vertexCount: number;
  pluginRuntime: string;
  loadedPlugins: Array<{ id: number; name: string }>;
  renderSettings: { width?: number; height?: number; fps?: number; format?: number; rendererId?: number; antiAliasing?: number };
  animationTracks: Array<{
    sourceId: string; name: string;
    samples: Array<{ frame: number; time: number; matrix: number[] }>;
  }>;
  sceneObjects: Array<{
    sourceId: string; parentId?: string;
    name: string; kind: 'group' | 'light' | 'camera'; matrix: number[];
    color?: [number, number, number]; intensity?: number; fov?: number; sourceType?: string;
    lightType?: 'point' | 'directional' | 'spot'; coneAngle?: number;
    sensorWidth?: number; focalLength?: number; nearClip?: number; farClip?: number;
  }>;
  meshes: Array<{
    name: string; sourceId?: string; positions: number[]; uvs?: number[]; indices: number[];
    material?: {
      name: string; color: [number, number, number]; roughness?: number; metalness?: number;
      emissive?: [number, number, number]; emissiveIntensity?: number; opacity?: number;
      transparent?: boolean; reflectanceColor?: [number, number, number]; reflectanceIntensity?: number;
      channelStates?: Record<string, boolean>; nodeBased?: boolean;
      shaderInventory?: Array<{ name: string; type: number }>;
      nodeGraphInventory?: Array<{
        space: string;
        nodeCount: number;
        nodes: Array<{ id: string; path: string }>;
        truncated?: boolean;
      }>;
      bakedColorMapId?: string;
      bakedColorMapResolution?: number;
      bakeSource?: string;
    };
    sourceType?: string; sourceMatrix?: number[];
  }>;
  fieldBakes: Array<{
    format: string; version: number; source: string; objectName: string; fieldListName: string;
    dimensions: [number, number, number];
    bounds: { min: [number, number, number]; max: [number, number, number] };
    values: number[];
  }>;
  warnings: string[];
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
  hasGeminiApiKey: (): Promise<boolean> => ipcRenderer.invoke('kinetix:has-gemini-key'),
  getGeminiApiKey: (): Promise<string | null> => ipcRenderer.invoke('kinetix:get-gemini-key'),
  saveGeminiApiKey: (key: string): Promise<boolean> => ipcRenderer.invoke('kinetix:save-gemini-key', key),
  removeGeminiApiKey: (): Promise<boolean> => ipcRenderer.invoke('kinetix:remove-gemini-key'),
  listSystemFonts: (): Promise<string[]> => ipcRenderer.invoke('kinetix:list-system-fonts'),
  importAlembic: (): Promise<AlembicImportResult | null> => ipcRenderer.invoke('kinetix:import-alembic'),
  importCinema4DScene: (): Promise<Cinema4DSceneImportResult | null> => ipcRenderer.invoke('kinetix:import-cinema4d-scene'),
  testCinema4DRuntime: (): Promise<{
    hostVersion: number; pluginCount: number; testPolygonCount: number; pluginNames: string[];
  } | null> => ipcRenderer.invoke('kinetix:test-cinema4d-runtime'),

  generateMediaProxy: (request: {
    bytes: ArrayBuffer | Uint8Array; fileName: string; duration: number;
    width?: number; height?: number; crf?: number;
  }): Promise<{ id: string; name: string; src: string; width: number; height: number; duration: number; size: number; sourceName: string; proxyPath: string }> =>
    ipcRenderer.invoke('kinetix:generate-media-proxy', request),
  generateGlbLods: (glb: ArrayBuffer | Uint8Array, ratios?: number[], options?: {
    automatic?: boolean; assetName?: string;
  }): Promise<{
    outputDirectory: string; manifestPath: string; sourceSha256: string; blenderVersion: string;
    levels: Array<{ level: number; file: string; ratio: number; triangles?: number; sourceTriangles?: number; sha256: string; bytes: number }>;
  } | null> => ipcRenderer.invoke('kinetix:generate-glb-lods', { glb, ratios, ...(options ?? {}) }),
  startCyclesTimelineRender: (request: {
    width: number; height: number; fps: number; duration: number; frameCount: number; samples?: number; projectName: string;
  }): Promise<{ sessionId: string; totalFrames: number; sequenceDirectory: string } | null> =>
    ipcRenderer.invoke('kinetix:start-cycles-timeline-render', request),
  writeCyclesTimelineFrame: (sessionId: string, frameIndex: number, png: ArrayBuffer | Uint8Array): Promise<{
    frameIndex: number; completedFrames: number; percent: number;
  }> => ipcRenderer.invoke('kinetix:write-cycles-timeline-frame', sessionId, frameIndex, png),
  writeCyclesTimelineAudio: (sessionId: string, bytes: ArrayBuffer | Uint8Array): Promise<{ bytesWritten: number }> =>
    ipcRenderer.invoke('kinetix:write-cycles-timeline-audio', sessionId, bytes),
  finishCyclesTimelineRender: (sessionId: string): Promise<{
    id: string; name: string; src: string; width: number; height: number; fps: number; duration: number;
    size: number; sequenceDirectory: string; manifestPath: string; manifestSize: number;
    renderDevice: string; blenderVersion: string; renderedFrames: number;
  }> => ipcRenderer.invoke('kinetix:finish-cycles-timeline-render', sessionId),
  cancelCyclesTimelineRender: (sessionId: string): Promise<boolean> =>
    ipcRenderer.invoke('kinetix:cancel-cycles-timeline-render', sessionId),
  onCyclesTimelineProgress: (handler: (progress: {
    sessionId: string; stage: string; frame?: number; totalFrames?: number; completedFrames?: number; percent?: number;
  }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: {
      sessionId: string; stage: string; frame?: number; totalFrames?: number; completedFrames?: number; percent?: number;
    }) => handler(progress);
    ipcRenderer.on('kinetix:cycles-timeline-progress', listener);
    return () => ipcRenderer.removeListener('kinetix:cycles-timeline-progress', listener);
  },

  renderCyclesFarm: (request: {
    renderId: string; glb: ArrayBuffer | Uint8Array; workers: string[]; token: string;
    width: number; height: number; samples: number; fps: number;
    frameStart: number; frameEnd: number; chunkSize?: number;
  }): Promise<{
    renderId: string; fileName: string; sequenceDirectory: string; manifestPath: string; size: number;
    renderDevice: string; blenderVersion: string; workerCount: number;
    frameStart: number; frameEnd: number; totalFrames: number;
    previewAsset: { id: string; name: string; kind: 'video'; src: string; duration: number; width: number; height: number };
  } | null> => ipcRenderer.invoke('kinetix:render-cycles-farm', request),
  cancelCyclesFarmRender: (renderId: string): Promise<boolean> =>
    ipcRenderer.invoke('kinetix:cancel-cycles-farm-render', renderId),
  onCyclesFarmProgress: (handler: (progress: {
    renderId: string; stage: string; worker?: string; status?: string;
    frameStart?: number; frameEnd?: number; percent?: number; completedFrames?: number;
    totalFrames?: number; message?: string; outputDirectory?: string;
  }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: {
      renderId: string; stage: string; worker?: string; status?: string;
      frameStart?: number; frameEnd?: number; percent?: number; completedFrames?: number;
      totalFrames?: number; message?: string; outputDirectory?: string;
    }) => handler(progress);
    ipcRenderer.on('kinetix:cycles-farm-progress', listener);
    return () => ipcRenderer.removeListener('kinetix:cycles-farm-progress', listener);
  },

  renderCyclesScene: (glb: ArrayBuffer | Uint8Array, settings?: {
    width?: number; height?: number; samples?: number; fps?: number;
    frameStart?: number; frameEnd?: number;
  }): Promise<{
    renderId: string; fileName: string; sequenceDirectory: string; size: number;
    renderDevice: string; blenderVersion: string; colourPipeline: string; manifestPath: string;
    frameStart: number; frameEnd: number; totalFrames: number; renderedFrames: number; skippedFrames: number;
    previewAsset: { id: string; name: string; kind: 'video'; src: string; duration: number; width: number; height: number } | null;
    previewWarning: string | null;
  } | null> => ipcRenderer.invoke('kinetix:render-cycles-scene', { glb, ...(settings ?? {}) }),
  cancelCyclesRender: (renderId: string): Promise<boolean> =>
    ipcRenderer.invoke('kinetix:cancel-cycles-render', renderId),
  onCyclesRenderProgress: (handler: (progress: {
    renderId: string; stage: string; message?: string; frame?: number; frameStart?: number;
    frameEnd?: number; totalFrames?: number; completedFrames?: number; percent?: number;
    renderDevice?: string; outputDirectory?: string;
  }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: {
      renderId: string; stage: string; message?: string; frame?: number; frameStart?: number;
      frameEnd?: number; totalFrames?: number; completedFrames?: number; percent?: number;
      renderDevice?: string; outputDirectory?: string;
    }) => handler(progress);
    ipcRenderer.on('kinetix:cycles-render-progress', listener);
    return () => ipcRenderer.removeListener('kinetix:cycles-render-progress', listener);
  },
  exportOpenVdbCache: (cache: Uint8Array | ArrayBuffer): Promise<{ fileName: string; size: number } | null> =>
    ipcRenderer.invoke('kinetix:export-openvdb-cache', cache),
  importOpenVdbCache: (): Promise<{ fileName: string; cache: ArrayBuffer } | null> =>
    ipcRenderer.invoke('kinetix:import-openvdb-cache'),
  renderOpenFxFrame: (args: {
    identifier: string;
    context?: string;
    width: number;
    height: number;
    fps: number;
    timeSeconds: number;
    pixelAspect?: number;
    parameters?: Record<string, number | boolean | string | number[]>;
    rgba?: ArrayBuffer | Uint8Array;
    inputFrames?: Array<{
      clipName: string;
      timeSeconds: number;
      width: number;
      height: number;
      pixelAspect?: number;
      rgba: ArrayBuffer | Uint8Array;
    }>;
  }): Promise<{ width: number; height: number; format: 'RGBA8'; rgba: ArrayBuffer; instanceReused?: boolean; context?: string }> =>
    ipcRenderer.invoke('kinetix:render-ofx-frame', args),
  scanOpenFxPlugins: (): Promise<{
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
        parameters?: Array<{
          id: string;
          label: string;
          type: string;
          defaultValue: number;
          defaultValues?: number[];
          dimension?: number;
          min: number;
          max: number;
          step: number;
        }>;
        parametersByContext?: Record<string, Array<{
          id: string;
          label: string;
          type: string;
          defaultValue: number;
          defaultValues?: number[];
          dimension?: number;
          min: number;
          max: number;
          step: number;
        }>>;
        trustedByUser: boolean;
      }>;
      warning: string;
      diagnostics?: string;
    }> => ipcRenderer.invoke('kinetix:scan-ofx-plugins'),
  startNativeRender: (options: {
    width: number; height: number; fps: number; duration: number; projectName: string;
    quality: 'compact' | 'balanced' | 'master' | 'fast';
  }): Promise<{ renderId: string; fileName: string; width: number; height: number; fps: number; duration: number }> =>
    ipcRenderer.invoke('kinetix:render-start', options),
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
