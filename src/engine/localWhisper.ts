import { getClipSourceElapsedTime } from './keyframes';
import type { TimelineClip } from '../types/editor';

export const WHISPER_LANGUAGES = [
  { value: "english", label: "English" },
  { value: "chinese", label: "中文 · Chinese" },
  { value: "german", label: "Deutsch · German" },
  { value: "spanish", label: "Español · Spanish" },
  { value: "russian", label: "Русский · Russian" },
  { value: "korean", label: "한국어 · Korean" },
  { value: "french", label: "Français · French" },
  { value: "japanese", label: "日本語 · Japanese" },
  { value: "portuguese", label: "Português · Portuguese" },
  { value: "turkish", label: "Türkçe · Turkish" },
  { value: "polish", label: "Polski · Polish" },
  { value: "catalan", label: "Català · Catalan" },
  { value: "dutch", label: "Nederlands · Dutch" },
  { value: "arabic", label: "العربية · Arabic" },
  { value: "swedish", label: "Svenska · Swedish" },
  { value: "italian", label: "Italiano · Italian" },
  { value: "indonesian", label: "Bahasa Indonesia" },
  { value: "hindi", label: "हिन्दी · Hindi" },
  { value: "finnish", label: "Suomi · Finnish" },
  { value: "vietnamese", label: "Tiếng Việt" },
  { value: "hebrew", label: "עברית · Hebrew" },
  { value: "ukrainian", label: "Українська · Ukrainian" },
  { value: "greek", label: "Ελληνικά · Greek" },
  { value: "malay", label: "Bahasa Melayu" },
  { value: "czech", label: "Čeština · Czech" },
  { value: "romanian", label: "Română · Romanian" },
  { value: "danish", label: "Dansk · Danish" },
  { value: "hungarian", label: "Magyar · Hungarian" },
  { value: "tamil", label: "தமிழ் · Tamil" },
  { value: "norwegian", label: "Norsk · Norwegian" },
  { value: "thai", label: "ไทย · Thai" },
  { value: "urdu", label: "اردو · Urdu" },
  { value: "croatian", label: "Hrvatski · Croatian" },
  { value: "bulgarian", label: "Български · Bulgarian" },
  { value: "lithuanian", label: "Lietuvių · Lithuanian" },
  { value: "latin", label: "Latin" },
  { value: "maori", label: "Māori" },
  { value: "malayalam", label: "മലയാളം · Malayalam" },
  { value: "welsh", label: "Cymraeg · Welsh" },
  { value: "slovak", label: "Slovenčina · Slovak" },
  { value: "telugu", label: "తెలుగు · Telugu" },
  { value: "persian", label: "فارسی · Persian" },
  { value: "latvian", label: "Latviešu · Latvian" },
  { value: "bengali", label: "বাংলা · Bengali" },
  { value: "serbian", label: "Српски · Serbian" },
  { value: "azerbaijani", label: "Azərbaycan · Azerbaijani" },
  { value: "slovenian", label: "Slovenščina · Slovenian" },
  { value: "kannada", label: "ಕನ್ನಡ · Kannada" },
  { value: "estonian", label: "Eesti · Estonian" },
  { value: "macedonian", label: "Македонски · Macedonian" },
  { value: "breton", label: "Brezhoneg · Breton" },
  { value: "basque", label: "Euskara · Basque" },
  { value: "icelandic", label: "Íslenska · Icelandic" },
  { value: "armenian", label: "Հայերեն · Armenian" },
  { value: "nepali", label: "नेपाली · Nepali" },
  { value: "mongolian", label: "Монгол · Mongolian" },
  { value: "bosnian", label: "Bosanski · Bosnian" },
  { value: "kazakh", label: "Қазақша · Kazakh" },
  { value: "albanian", label: "Shqip · Albanian" },
  { value: "swahili", label: "Kiswahili · Swahili" },
  { value: "galician", label: "Galego · Galician" },
  { value: "marathi", label: "मराठी · Marathi" },
  { value: "punjabi", label: "ਪੰਜਾਬੀ · Punjabi" },
  { value: "sinhala", label: "සිංහල · Sinhala" },
  { value: "khmer", label: "ភាសាខ្មែរ · Khmer" },
  { value: "shona", label: "chiShona · Shona" },
  { value: "yoruba", label: "Yorùbá" },
  { value: "somali", label: "Soomaali · Somali" },
  { value: "afrikaans", label: "Afrikaans" },
  { value: "occitan", label: "Occitan" },
  { value: "georgian", label: "ქართული · Georgian" },
  { value: "belarusian", label: "Беларуская · Belarusian" },
  { value: "tajik", label: "тоҷикӣ · Tajik" },
  { value: "sindhi", label: "سنڌي · Sindhi" },
  { value: "gujarati", label: "ગુજરાતી · Gujarati" },
  { value: "amharic", label: "አማርኛ · Amharic" },
  { value: "yiddish", label: "ייִדיש · Yiddish" },
  { value: "lao", label: "ລາວ · Lao" },
  { value: "uzbek", label: "Oʻzbek · Uzbek" },
  { value: "faroese", label: "Føroyskt · Faroese" },
  { value: "haitian creole", label: "Kreyòl ayisyen · Haitian Creole" },
  { value: "pashto", label: "پښتو · Pashto" },
  { value: "turkmen", label: "Türkmençe · Turkmen" },
  { value: "nynorsk", label: "Norsk nynorsk" },
  { value: "maltese", label: "Malti · Maltese" },
  { value: "sanskrit", label: "संस्कृतम् · Sanskrit" },
  { value: "luxembourgish", label: "Lëtzebuergesch · Luxembourgish" },
  { value: "myanmar", label: "မြန်မာ · Myanmar" },
  { value: "tibetan", label: "བོད་སྐད་ · Tibetan" },
  { value: "tagalog", label: "Tagalog" },
  { value: "malagasy", label: "Malagasy" },
  { value: "assamese", label: "অসমীয়া · Assamese" },
  { value: "tatar", label: "татарча · Tatar" },
  { value: "hawaiian", label: "ʻŌlelo Hawaiʻi" },
  { value: "lingala", label: "Lingála" },
  { value: "hausa", label: "Hausa" },
  { value: "bashkir", label: "Башҡортса · Bashkir" },
  { value: "javanese", label: "Basa Jawa · Javanese" },
  { value: "sundanese", label: "Basa Sunda · Sundanese" },
  { value: "cantonese", label: "粵語 · Cantonese" },
] as const;
export type WhisperLanguage = 'auto' | (typeof WHISPER_LANGUAGES)[number]['value'];
export interface WhisperProgress { status?: string; progress?: number; file?: string; }
export interface WhisperChunk { text: string; timestamp: [number | null, number | null]; }
export interface WhisperResult { text: string; chunks: WhisperChunk[]; }
export interface LocalAudioReader {
  sampleRate: 16000;
  read(sourceStartSeconds: number, durationSeconds: number): Promise<Float32Array>;
  close(): Promise<void>;
}

/**
 * Read a segment in the order the clip is played on the timeline.
 * Reverse clips read the corresponding source interval from its lower bound,
 * then reverse the PCM samples so Whisper and silence detection see playback order.
 */
export async function readPlaybackOrderedAudioSegment(
  reader: LocalAudioReader,
  clip: Pick<TimelineClip, 'reversed'>,
  sourceStart: number,
  sourceDuration: number,
  playbackOffset: number,
  duration: number,
): Promise<Float32Array> {
  if (![sourceStart, sourceDuration, playbackOffset, duration].every(Number.isFinite) ||
      sourceStart < 0 || sourceDuration <= 0 || playbackOffset < 0 || duration <= 0 ||
      playbackOffset + duration > sourceDuration + 0.001) {
    throw new Error('The requested playback audio segment is outside the selected clip source range.');
  }
  const segmentStart = clip.reversed
    ? sourceStart + Math.max(0, sourceDuration - playbackOffset - duration)
    : sourceStart + playbackOffset;
  const samples = await reader.read(segmentStart, duration);
  if (!(samples instanceof Float32Array)) throw new Error('The audio reader returned an invalid PCM segment.');
  return clip.reversed ? samples.reverse() : samples;
}

type PipelineResult = { text?: string; chunks?: Array<{ text?: string; timestamp?: [number | null, number | null] }> };
type WhisperPipeline = (audio: { array: Float32Array; sampling_rate: number }, options: Record<string, unknown>) => Promise<PipelineResult>;

const MODEL_ID = 'onnx-community/whisper-tiny';
let transcriberPromise: Promise<WhisperPipeline> | null = null;
let backend: 'webgpu' | 'wasm' | 'loading' | 'idle' = 'idle';

async function createTranscriber(device: 'webgpu' | 'wasm', onProgress?: (progress: WhisperProgress) => void): Promise<WhisperPipeline> {
  const transformers = await import('@huggingface/transformers');
  transformers.env.allowRemoteModels = true;
  transformers.env.useBrowserCache = true;
  const factory = transformers.pipeline as unknown as (
    task: 'automatic-speech-recognition', model: string, options: Record<string, unknown>,
  ) => Promise<WhisperPipeline>;
  return factory('automatic-speech-recognition', MODEL_ID, {
    device, dtype: 'q8',
    progress_callback: (event: WhisperProgress) => onProgress?.(event),
  });
}
async function loadTranscriber(onProgress?: (progress: WhisperProgress) => void): Promise<WhisperPipeline> {
  if (transcriberPromise) return transcriberPromise;
  backend = 'loading';
  transcriberPromise = (async () => {
    if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
      try {
        const model = await createTranscriber('webgpu', onProgress);
        backend = 'webgpu';
        return model;
      } catch (error) {
        console.warn('Local Whisper WebGPU unavailable; falling back to CPU/WASM.', error);
      }
    }
    const model = await createTranscriber('wasm', onProgress);
    backend = 'wasm';
    return model;
  })().catch((error) => {
    backend = 'idle';
    transcriberPromise = null;
    throw new Error('Could not load local Whisper. Connect once to download the multilingual model, then retry. ' +
      (error instanceof Error ? error.message : String(error)));
  });
  return transcriberPromise;
}
export function getLocalWhisperBackend(): 'webgpu' | 'wasm' | 'loading' | 'idle' { return backend; }

function normalizeResult(result: PipelineResult): WhisperResult {
  const chunks = (result.chunks ?? [])
    .filter((chunk) => typeof chunk.text === 'string' && chunk.text.trim())
    .map((chunk) => ({
      text: chunk.text!.trim(),
      timestamp: [
        typeof chunk.timestamp?.[0] === 'number' && Number.isFinite(chunk.timestamp[0]) ? chunk.timestamp[0] : null,
        typeof chunk.timestamp?.[1] === 'number' && Number.isFinite(chunk.timestamp[1]) ? chunk.timestamp[1] : null,
      ] as [number | null, number | null],
    }));
  return { text: result.text?.trim() ?? '', chunks };
}
export async function transcribeLocalWhisper(
  samples: Float32Array, sampleRate = 16000, language: WhisperLanguage = 'auto',
  onProgress?: (progress: WhisperProgress) => void,
): Promise<WhisperResult> {
  if (!(samples instanceof Float32Array) || samples.length < sampleRate * 0.2) throw new Error('The selected audio segment is too short for speech recognition.');
  if (sampleRate !== 16000) throw new Error('Local Whisper expects 16 kHz mono audio.');
  const run = async (model: WhisperPipeline) => normalizeResult(await model(
    { array: samples, sampling_rate: sampleRate },
    { task: 'transcribe', ...(language === 'auto' ? {} : { language }), return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 },
  ));
  const model = await loadTranscriber(onProgress);
  try { return await run(model); } catch (error) {
    if (backend !== 'webgpu') throw error;
    console.warn('Local Whisper WebGPU inference failed; retrying on CPU/WASM.', error);
    transcriberPromise = null;
    backend = 'loading';
    const fallback = await createTranscriber('wasm', onProgress);
    backend = 'wasm';
    transcriberPromise = Promise.resolve(fallback);
    return run(fallback);
  }
}

/** Desktop FFmpeg reads short segments; browser fallback is capped to protect RAM. */
export async function createLocalAudioReader(
  src: string, sourcePath?: string, sourceDurationSeconds?: number, fileSizeBytes?: number,
): Promise<LocalAudioReader> {
  if (sourcePath && window.kinetixDesktop?.decodeAudioSegment) {
    return {
      sampleRate: 16000,
      read: async (sourceStartSeconds, durationSeconds) => {
        const decoded = await window.kinetixDesktop!.decodeAudioSegment({ sourcePath, startSeconds: sourceStartSeconds, durationSeconds });
        if (!decoded) throw new Error('The selected media has no audio stream.');
        return decoded.samples;
      },
      close: async () => undefined,
    };
  }
  if (!src) throw new Error('The selected media source is unavailable.');
  if ((fileSizeBytes ?? 0) > 120 * 1024 * 1024 || (sourceDurationSeconds ?? 0) > 300) {
    throw new Error('For long media, use Kinetix desktop. It decodes short FFmpeg segments without loading the full file into RAM.');
  }
  const response = await fetch(src);
  if (!response.ok) throw new Error('Could not read the selected media file.');
  const blob = await response.blob();
  if (!blob.size || blob.size > 120 * 1024 * 1024) throw new Error('Browser audio decoding is limited to media files up to 120 MB.');
  const context = new window.AudioContext();
  let buffer: AudioBuffer;
  try { buffer = await context.decodeAudioData(await blob.arrayBuffer()); }
  catch (error) {
    await context.close().catch(() => undefined);
    throw new Error('Could not decode media audio: ' + (error instanceof Error ? error.message : String(error)));
  }
  return {
    sampleRate: 16000,
    read: async (sourceStartSeconds, durationSeconds) => {
      const first = Math.max(0, Math.floor(sourceStartSeconds * buffer.sampleRate));
      const available = Math.max(0, buffer.length - first);
      const count = Math.max(0, Math.min(Math.ceil(durationSeconds * 16000), Math.ceil(available * 16000 / buffer.sampleRate)));
      const output = new Float32Array(count);
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
      const ratio = buffer.sampleRate / 16000;
      for (let index = 0; index < count; index++) {
        const position = first + index * ratio;
        const aIndex = Math.floor(position);
        const bIndex = Math.min(buffer.length - 1, aIndex + 1);
        const fraction = position - aIndex;
        let mixed = 0;
        for (const channel of channels) {
          const a = channel[aIndex] ?? 0;
          const b = channel[bIndex] ?? a;
          mixed += a + (b - a) * fraction;
        }
        output[index] = mixed / Math.max(1, channels.length);
      }
      return output;
    },
    close: async () => { await context.close().catch(() => undefined); },
  };
}

/** Convert source-media elapsed time to clip timeline time, including speed ramps. */
export function sourceElapsedToTimelineOffset(clip: TimelineClip, sourceElapsed: number): number {
  let low = 0, high = clip.duration;
  for (let i = 0; i < 32; i++) {
    const middle = (low + high) / 2;
    if (getClipSourceElapsedTime(clip, middle) < sourceElapsed) low = middle;
    else high = middle;
  }
  return Math.max(0, Math.min(clip.duration, (low + high) / 2));
}
