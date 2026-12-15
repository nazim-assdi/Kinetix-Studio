import type { EffectType, MediaKind, AnimatableProperty } from '../types/editor';

export interface LocalAiTimelineLayer {
  id: string;
  name: string;
  kind: string;
  start: number;
  duration: number;
  track: string;
}

export interface LocalAiTimelineContext {
  playheadTime: number;
  selectedClipId: string | null;
  selectedClipName: string | null;
  selectedClipKind: string | null;
  clipCount: number;
  duration: number;
  layers: LocalAiTimelineLayer[];
  projectName?: string;
  sequence?: { width: number; height: number; fps: number; duration: number };
  selectedClipIds?: string[];
  mediaAssets?: Array<{ id: string; name: string; kind: string; duration: number; width?: number; height?: number; sizeMB: number | null; hasProxy: boolean }>;
  tracks?: Array<{ id: string; name: string; kind: string; locked: boolean; muted: boolean; visible: boolean; clipCount: number }>;
  projectFacts?: { assetCount: number; unusedSourceMediaCount: number; captionCueCount: number; highResolutionVideosWithoutProxy: number };
}

export interface LocalAiAction {
  actionType: string;
  targetClipId?: string;
  targetLayerName?: string;
  newName?: string;
  startTime?: number;
  time?: number;
  endTime?: number;
  trimStart?: number;
  trimEnd?: number;
  speed?: number;
  volume?: number;
  property?: AnimatableProperty;
  value?: number;
  layerKind?: MediaKind;
  name?: string;
  textContent?: string;
  color?: string;
  duration?: number;
  effectType?: EffectType;
  presetId?: string;
  is3D?: boolean;
  x?: number;
  y?: number;
  z?: number;
  scale?: number;
  rotationX?: number;
  rotationY?: number;
  rotation?: number;
  lightType?: 'point' | 'spot' | 'ambient' | 'parallel';
  intensity?: number;
  fov?: number;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  temp?: number;
  tint?: number;
  maskShape?: 'rect' | 'rounded-rect' | 'ellipse';
  maskX?: number;
  maskY?: number;
  maskWidth?: number;
  maskHeight?: number;
  maskFeather?: number;
  maskInverted?: boolean;
  transitionDirection?: 'left' | 'right' | 'up' | 'down';
}

export interface LocalAiEditPlan {
  summary: string;
  actions: LocalAiAction[];
}

type ChatMessage = { role: 'system' | 'user'; content: string };
type GeneratedMessage = { role?: string; content?: string };
type GeneratorOutput = {
  generated_text?: string | GeneratedMessage[];
};
type LocalGenerator = (
  messages: ChatMessage[],
  options: Record<string, unknown>,
) => Promise<GeneratorOutput[]>;

const MODEL_ID = 'onnx-community/Qwen3-0.6B-Instruct-ONNX';
const ALLOWED_ACTIONS = new Set([
  'add_layer', 'add_camera', 'add_light', 'add_effect', 'apply_preset',
  'set_transform_3d', 'set_mask', 'add_transition', 'set_color_grade',
  'rename_layer', 'delete_layer', 'move_layer', 'split_clip', 'trim_clip',
  'remove_range', 'set_speed', 'set_clip_volume', 'set_keyframe',
]);

let generatorPromise: Promise<LocalGenerator> | null = null;
let activeBackend: 'webgpu' | 'wasm' | 'loading' | 'idle' = 'idle';

async function createGenerator(device: 'webgpu' | 'wasm'): Promise<LocalGenerator> {
  const transformers = await import('@huggingface/transformers');
  transformers.env.allowRemoteModels = true;
  transformers.env.useBrowserCache = true;
  const generator = await transformers.pipeline('text-generation', MODEL_ID, {
    device,
    dtype: device === 'webgpu' ? 'q4f16' : 'q4',
  });
  return generator as unknown as LocalGenerator;
}

async function loadGenerator(): Promise<LocalGenerator> {
  if (generatorPromise) return generatorPromise;
  activeBackend = 'loading';
  generatorPromise = (async () => {
    if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
      try {
        const generator = await createGenerator('webgpu');
        activeBackend = 'webgpu';
        return generator;
      } catch (error) {
        console.warn('Local AI WebGPU initialization failed; falling back to CPU/WASM.', error);
      }
    }
    const generator = await createGenerator('wasm');
    activeBackend = 'wasm';
    return generator;
  })().catch((error) => {
    activeBackend = 'idle';
    generatorPromise = null;
    throw new Error(
      'Could not load the local AI model. Connect to the internet once to download its model files, then try again. Details: ' +
      (error instanceof Error ? error.message : String(error)),
    );
  });
  return generatorPromise;
}

function readGeneratedText(output: GeneratorOutput[] | undefined): string {
  const first = output?.[0]?.generated_text;
  if (typeof first === 'string') return first;
  if (Array.isArray(first)) {
    const assistant = [...first].reverse().find((message) => message.role === 'assistant' && typeof message.content === 'string');
    return assistant?.content ?? '';
  }
  return '';
}

export function parseLocalAiEditPlan(raw: string): LocalAiEditPlan {
  let text = raw.trim();
  const thinkEnd = text.lastIndexOf('</think>');
  if (thinkEnd >= 0) text = text.slice(thinkEnd + '</think>'.length);
  else if (text.includes('<think>')) text = text.slice(0, text.indexOf('<think>'));
  text = text.replace(/```(?:json)?/gi, '').trim();

  const candidates: Array<{ summary?: unknown; actions?: unknown }> = [];
  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(text.slice(start, index + 1)) as { summary?: unknown; actions?: unknown };
            if (parsed && typeof parsed === 'object' &&
                (typeof parsed.summary === 'string' || Array.isArray(parsed.actions))) candidates.push(parsed);
          } catch {
            // Ignore context/example JSON and inspect the next candidate.
          }
          break;
        }
      }
    }
  }
  const parsed = candidates[candidates.length - 1];
  if (!parsed) throw new Error('Local AI returned no readable response. Try a shorter instruction or ask one project question at a time.');
  const actions = Array.isArray(parsed.actions) ? parsed.actions.filter((action): action is LocalAiAction =>
    Boolean(action) && typeof action === 'object' &&
    typeof (action as { actionType?: unknown }).actionType === 'string' &&
    ALLOWED_ACTIONS.has((action as { actionType: string }).actionType)
  ).slice(0, 32) : [];
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 500) : '';
  if (actions.length === 0 && !summary) throw new Error('Local AI could not produce a valid answer. Be more specific and include the target clip when asking for an edit.');
  return { summary: summary || 'No timeline changes were requested.', actions };
}

export function getLocalAiBackend(): 'webgpu' | 'wasm' | 'loading' | 'idle' {
  return activeBackend;
}

/** Generate an edit plan on this device. No external inference API is called. */
export async function generateLocalEditPlan(
  prompt: string,
  context: LocalAiTimelineContext,
): Promise<LocalAiEditPlan> {
  const normalizedPrompt = prompt.trim();
  if (!normalizedPrompt) throw new Error('Write an editing instruction first.');
  if (normalizedPrompt.length > 3000) throw new Error('Keep the local AI instruction under 3,000 characters.');

  const generator = await loadGenerator();
  const system = [
    'You are Kinetix Studio AI Project Assistant, a local-first editing assistant. Understand Bengali script, Romanized Bangla and English.',
    'Return ONLY one valid JSON object: {"summary":"useful answer in the user language","actions":[...]} . Do not include markdown or explanations.',
    'The supplied context includes the open project, sequence settings, media inventory, track states, timeline layers and current selection. Base project analysis on those facts only. Never invent media, durations, tracks, IDs, metadata or completed operations.',
    'For project questions, timeline reviews, recommendations, workflow help or read-only analysis, return a concise factual summary and an empty actions array. Do not force an edit when the user only asks a question.',
    'For editing instructions, the app executes actions on the actual timeline. Use exact targetClipId values from the supplied layer list. For batch edits, create one explicit supported action per selected clip.',
    'Never delete a layer or remove timeline ranges unless the user explicitly asks; the app asks for confirmation before destructive changes.',
    'Creating media bins/folders, renaming imported source files, cloud media search and batch rendering are not supported by the current local action set. Explain that limitation rather than pretending it was done.',
    'Supported actions:',
    'split_clip: {actionType:"split_clip",targetClipId,time} where time is absolute timeline seconds.',
    'trim_clip: {actionType:"trim_clip",targetClipId,trimStart,trimEnd} where trimStart and trimEnd are absolute timeline seconds; include only the edge(s) being changed.',
    'remove_range: {actionType:"remove_range",targetClipId,time,endTime} to cut out a middle range from one clip.',
    'move_layer: {actionType:"move_layer",targetClipId,startTime}.',
    'set_speed: {actionType:"set_speed",targetClipId,speed} where speed is 0.1 to 16.',
    'set_clip_volume: {actionType:"set_clip_volume",targetClipId,volume} where volume is 0 to 200 percent.',
    'rename_layer: {actionType:"rename_layer",targetClipId,newName}. delete_layer: {actionType:"delete_layer",targetClipId}.',
    'set_keyframe: {actionType:"set_keyframe",targetClipId,property,time,value}.',
    'add_effect: {actionType:"add_effect",targetClipId,effectType}. apply_preset: {actionType:"apply_preset",targetClipId,presetId}.',
    'set_color_grade: {actionType:"set_color_grade",targetClipId,exposure,contrast,saturation,temp,tint}.',
    'set_transform_3d: {actionType:"set_transform_3d",targetClipId,is3D,x,y,z,scale,rotation,rotationX,rotationY}.',
    'set_mask: {actionType:"set_mask",targetClipId,maskShape,maskX,maskY,maskWidth,maskHeight,maskFeather,maskInverted}.',
    'add_transition: {actionType:"add_transition",targetClipId,duration,transitionDirection}.',
    'add_layer: {actionType:"add_layer",layerKind,name,textContent,duration,color,x,y,is3D}. add_camera and add_light may also be used.',
    'If the user asks for a cut at the playhead, use context.playheadTime. If a time is not specified for an edit to a selected clip, use the playhead only when that is appropriate.',
    'If the user asks for an operation the app cannot currently perform, return {"summary":"explain the limitation in the user language","actions":[]} . Never pretend that an unsupported operation was completed.',
  ].join('\n');
  const user = 'Complete project and timeline context:\n' + JSON.stringify(context) + '\n\nUser instruction:\n' + normalizedPrompt;
  const output = await generator(
    [{ role: 'system', content: system }, { role: 'user', content: user }],
    { max_new_tokens: 512, do_sample: false, repetition_penalty: 1.05 },
  );
  const raw = readGeneratedText(output);
  if (!raw.trim()) throw new Error('Local AI returned an empty response. Try again with a simpler instruction.');
  return parseLocalAiEditPlan(raw);
}
