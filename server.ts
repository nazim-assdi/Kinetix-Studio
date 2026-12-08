import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';
import { resolveGeminiApiKey } from './src/engine/aiConfig';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '28mb' }));

const AI_RATE_WINDOW_MS = 60_000;
const AI_RATE_MAX_REQUESTS = 12;
const aiRequestBuckets = new Map<string, { count: number; resetAt: number }>();

function requireAiAccessKey(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.KINETIX_AI_ACCESS_KEY;
  if (!expected) {
    next();
    return;
  }

  const supplied = req.header('x-kinetix-access-key') ?? '';
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  const valid =
    suppliedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(suppliedBuffer, expectedBuffer);

  if (!valid) {
    res.status(401).json({
      error: 'This Kinetix Studio server requires an AI access key. Enter the key configured by the server owner.',
    });
    return;
  }
  next();
}

function rateLimitAiRequests(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  let bucket = aiRequestBuckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + AI_RATE_WINDOW_MS };
    aiRequestBuckets.set(key, bucket);
  }

  if (bucket.count >= AI_RATE_MAX_REQUESTS) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
    res.status(429).json({ error: 'AI request limit reached. Please wait one minute and try again.' });
    return;
  }

  bucket.count += 1;
  if (aiRequestBuckets.size > 4000) {
    for (const [ip, entry] of aiRequestBuckets) {
      if (entry.resetAt <= now) aiRequestBuckets.delete(ip);
      if (aiRequestBuckets.size <= 3000) break;
    }
  }
  next();
}



type ExtractedAudio = { pcm: Buffer; sampleRate: number; duration: number };

async function extractMonoPcm(
  mediaBase64: string,
  sampleRate: number,
  maxDurationSeconds: number
): Promise<ExtractedAudio> {
  if (typeof mediaBase64 !== 'string' || mediaBase64.length < 128 || mediaBase64.length > 22 * 1024 * 1024) {
    throw new Error('The selected media is empty or larger than the 16 MB upload limit.');
  }
  if (![8000, 16000].includes(sampleRate)) throw new Error('Unsupported audio analysis sample rate.');
  const input = Buffer.from(mediaBase64, 'base64');
  if (input.length === 0 || input.length > 16 * 1024 * 1024) {
    throw new Error('The selected media exceeds the 16 MB upload limit.');
  }
  const executable = process.env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg';
  const maxBytes = sampleRate * 2 * maxDurationSeconds + 64 * 1024;
  const child = spawn(executable, [
    '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
    '-vn', '-ac', '1', '-ar', String(sampleRate), '-t', String(maxDurationSeconds),
    '-f', 's16le', 'pipe:1',
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const output: Buffer[] = [];
  let outputBytes = 0;
  let stderr = '';
  let tooLarge = false;
  child.stdout.on('data', (chunk: Buffer) => {
    outputBytes += chunk.length;
    if (outputBytes > maxBytes) {
      tooLarge = true;
      child.kill();
      return;
    }
    output.push(chunk);
  });
  child.stderr.on('data', (chunk: Buffer | string) => {
    stderr = (stderr + String(chunk)).slice(-6000);
  });
  const close = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  child.stdin.on('error', () => undefined);
  child.stdin.end(input);
  const result = await close;
  if (tooLarge) throw new Error('Audio analysis exceeded its memory safety limit.');
  if (result.code !== 0) {
    throw new Error(stderr.trim() || 'FFmpeg could not decode the selected media audio track.');
  }
  const pcm = Buffer.concat(output);
  if (pcm.length < sampleRate * 2) throw new Error('No usable audio track was found in the selected media.');
  return { pcm, sampleRate, duration: pcm.length / (sampleRate * 2) };
}

function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function getAiClient(apiKey: string): GoogleGenAI {
  if (!apiKey) {
    throw new Error('A Gemini API key is required for AI editing.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

app.post('/api/ai-edit', requireAiAccessKey, rateLimitAiRequests, async (req, res) => {
  try {
    const { prompt, context } = req.body as {
      prompt?: string;
      context?: {
        playheadTime?: number;
        selectedClipId?: string | null;
        selectedClipName?: string | null;
        selectedClipKind?: string | null;
        clipCount?: number;
        duration?: number;
        layers?: Array<{
          id: string;
          name: string;
          kind: string;
          start: number;
          duration: number;
          track: string;
        }>;
      };
    };

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }
    if (prompt.length > 4000) {
      res.status(413).json({ error: 'Prompt is too long. Keep AI editing prompts under 4,000 characters.' });
      return;
    }
    // A server-managed key is preferred. Otherwise use the key supplied by this
    // user for this request only; it is never saved by the server.
    const apiKey = resolveGeminiApiKey(
      process.env.GEMINI_API_KEY,
      req.header('x-kinetix-gemini-key')
    );
    if (!apiKey) {
      res.status(503).json({
        code: 'AI_NOT_CONFIGURED',
        error: 'Add your Gemini API key in the AI panel to enable AI editing.',
      });
      return;
    }

    const ai = getAiClient(apiKey);

    const systemInstruction = `You are the Kinetix Editor AI Editing Director. Return a precise JSON edit plan that is executed on the real project timeline, not a tutorial.
Use only these operations: add_layer, add_camera, add_light, add_effect, apply_preset, set_transform_3d, set_mask, add_transition, set_color_grade, rename_layer, delete_layer, move_layer, split_clip, set_keyframe.
Address existing layers by copying their exact id into targetClipId from the supplied timeline context. Use targetLayerName only when the exact id is unavailable; never guess between duplicate names. Actions without a target default to the selected layer only for non-destructive operations. delete_layer MUST include an explicit targetClipId or unambiguous targetLayerName; never delete the selected layer merely because a name is omitted.
rename_layer uses targetClipId/targetLayerName and newName. move_layer uses targetClipId/targetLayerName and startTime in absolute timeline seconds. split_clip uses targetClipId/targetLayerName and time in absolute timeline seconds, strictly inside the clip. set_keyframe uses targetClipId/targetLayerName, property, time in absolute timeline seconds, and numeric value. You can emit multiple set_keyframe actions to animate Position X/Y/Z, Scale, Rotation X/Y/Z, Opacity, Anchor, Shape and Mask channels; keep times inside the target clip. Do not use set_transform_3d when the user explicitly asks for animated keyframes.
For a new title, graphic, camera or light, use add_layer/add_camera/add_light. For a selected layer's effect use add_effect. For masks use set_mask. For transitions use add_transition only when an adjacent edit point exists on the same track. For color work use set_color_grade.
Available layer kinds: text, shape, solid, null, adjustment, camera, light, particles, visualizer, caption.
Available effect types: blur, motionblur, glow, color, hue_sat, tint, vignette, chromatic, glitch, dropshadow, filmgrain, lensflare, wavewarp, posterize, chromakey, sharpen, pixelate, halation.
Available presetIds: elastic_pop_in, smooth_slide_in, flip_3d_in, kinetic_scale_drop, glitch_flicker_in, parallax_float, whip_pan_transition, zoom_punch_transition, film_burn_flash, hud_callout_pack, lower_third_pack, cyber_neon_title.
Keep edits narrowly scoped to the user's request. Return 1-12 actions, including one action per keyframe point. Do not claim that person-aware rotoscoping, generative object removal, audio transcription or proprietary third-party plug-in binaries are available unless an existing action explicitly supports them. For requests that need unavailable AI media operations, explain the limitation in summary and return only supported actions. Positions should usually be -400..400, scale 50..200, rotation -180..180, mask x/y -100..100, mask width/height 1..100, exposure -5..5, contrast 50..180, saturation 0..200. Keep the summary concise.`;

    const userMessage = `User request: ${JSON.stringify(prompt.trim())}
Timeline context: playhead=${context?.playheadTime ?? 0}s, selectedClipId=${context?.selectedClipId ?? 'none'}, selectedClip=${context?.selectedClipName ?? 'none'} (${context?.selectedClipKind ?? 'none'}), totalClips=${context?.clipCount ?? 0}, compDuration=${context?.duration ?? 14}s.
Available layers (target by exact id where possible): ${JSON.stringify(context?.layers ?? [])}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: userMessage,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Short explanation of the edits applied.',
            },
            actions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  actionType: {
                    type: Type.STRING,
                    enum: ['add_layer', 'add_effect', 'apply_preset', 'set_transform_3d', 'add_camera', 'add_light', 'set_mask', 'add_transition', 'set_color_grade', 'rename_layer', 'delete_layer', 'move_layer', 'split_clip', 'set_keyframe'],
                  },
                  layerKind: {
                    type: Type.STRING,
                    description: 'text, shape, solid, null, adjustment, camera, light, particles, visualizer, caption',
                  },
                  name: { type: Type.STRING },
                  textContent: { type: Type.STRING },
                  color: { type: Type.STRING },
                  duration: { type: Type.NUMBER },
                  effectType: { type: Type.STRING },
                  presetId: { type: Type.STRING },
                  is3D: { type: Type.BOOLEAN },
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  z: { type: Type.NUMBER },
                  scale: { type: Type.NUMBER },
                  rotationX: { type: Type.NUMBER },
                  rotationY: { type: Type.NUMBER },
                  rotation: { type: Type.NUMBER },
                  lightType: { type: Type.STRING },
                  intensity: { type: Type.NUMBER },
                  fov: { type: Type.NUMBER },
                  exposure: { type: Type.NUMBER },
                  contrast: { type: Type.NUMBER },
                  saturation: { type: Type.NUMBER },
                  temp: { type: Type.NUMBER },
                  tint: { type: Type.NUMBER },
                  transitionDirection: { type: Type.STRING, enum: ['left', 'right', 'up', 'down'] },
                  targetClipId: { type: Type.STRING },
                  targetLayerName: { type: Type.STRING },
                  newName: { type: Type.STRING },
                  startTime: { type: Type.NUMBER },
                  time: { type: Type.NUMBER },
                  property: {
                    type: Type.STRING,
                    enum: ['x', 'y', 'z', 'scale', 'rotation', 'rotationX', 'rotationY', 'opacity', 'anchorX', 'anchorY', 'shapeWidth', 'shapeHeight', 'maskX', 'maskY', 'maskWidth', 'maskHeight', 'maskFeather', 'maskOpacity'],
                  },
                  value: { type: Type.NUMBER },
                  maskShape: { type: Type.STRING, enum: ['rect', 'rounded-rect', 'ellipse'] },
                  maskX: { type: Type.NUMBER },
                  maskY: { type: Type.NUMBER },
                  maskWidth: { type: Type.NUMBER },
                  maskHeight: { type: Type.NUMBER },
                  maskFeather: { type: Type.NUMBER },
                  maskInverted: { type: Type.BOOLEAN },
                },
                required: ['actionType'],
              },
            },
          },
          required: ['summary', 'actions'],
        },
      },
    });

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText);
    res.json(parsed);
  } catch (err) {
    const error = err as { status?: number; message?: string; code?: string };
    const status = Number(error.status ?? 0);
    console.error('AI editing request failed:', { status, code: error.code, message: error.message });
    if (status === 401 || status === 403) {
      res.status(502).json({ error: 'Gemini rejected this API key. Check the key in AI settings and try again.' });
      return;
    }
    if (status === 429) {
      res.status(429).json({ error: 'Gemini rate limit reached. Wait briefly and try again.' });
      return;
    }
    if (status === 400) {
      res.status(502).json({ error: 'Gemini could not process the edit plan. Try a shorter, more specific instruction.' });
      return;
    }
    res.status(502).json({ error: 'AI editing service failed. Check your internet connection, Gemini key access and model availability.' });
  }
});


app.post('/api/audio-sync-envelope', requireAiAccessKey, rateLimitAiRequests, async (req, res) => {
  try {
    const { mediaBase64 } = req.body as { mediaBase64?: string };
    if (typeof mediaBase64 !== 'string') {
      res.status(400).json({ error: 'Choose a video or audio asset with a readable audio track.' });
      return;
    }
    const audio = await extractMonoPcm(mediaBase64, 8000, 600);
    const samplesPerWindow = 400; // 50 ms at 8 kHz
    const sampleCount = Math.floor(audio.pcm.length / 2);
    const view = new DataView(audio.pcm.buffer, audio.pcm.byteOffset, audio.pcm.byteLength);
    const envelope: number[] = [];
    for (let start = 0; start + samplesPerWindow <= sampleCount; start += samplesPerWindow) {
      let sumSquares = 0;
      for (let i = 0; i < samplesPerWindow; i++) {
        const sample = view.getInt16((start + i) * 2, true) / 32768;
        sumSquares += sample * sample;
      }
      envelope.push(Math.sqrt(sumSquares / samplesPerWindow));
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ sampleRate: 8000, windowSeconds: 0.05, duration: audio.duration, envelope });
  } catch (cause) {
    res.status(422).json({ error: cause instanceof Error ? cause.message : 'Could not analyze audio.' });
  }
});

app.post('/api/transcribe-captions', requireAiAccessKey, rateLimitAiRequests, async (req, res) => {
  try {
    const { mediaBase64 } = req.body as { mediaBase64?: string };
    if (typeof mediaBase64 !== 'string') {
      res.status(400).json({ error: 'Choose a video or audio clip before generating captions.' });
      return;
    }
    const apiKey = resolveGeminiApiKey(
      process.env.GEMINI_API_KEY,
      req.header('x-kinetix-gemini-key')
    );
    if (!apiKey) {
      res.status(503).json({ code: 'AI_NOT_CONFIGURED', error: 'Add a Gemini API key in the Project Bin → AI panel to generate captions.' });
      return;
    }
    const audio = await extractMonoPcm(mediaBase64, 16000, 450);
    const wav = pcmToWav(audio.pcm, audio.sampleRate);
    if (wav.length > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'The extracted audio is too long for one transcription request. Split the clip into segments under 7 minutes 30 seconds.' });
      return;
    }

    const ai = getAiClient(apiKey);
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } },
          { text: 'Transcribe only the spoken words in this audio, preserving the original language and script. Return chronological subtitle segments with estimated clip-relative start and end times in seconds. Keep each caption concise (ideally 2–8 words), split at natural pauses, do not invent speech, and omit music or sound effects. Return an empty segments array when there is no intelligible speech.' },
        ],
      }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            segments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  start: { type: Type.NUMBER },
                  end: { type: Type.NUMBER },
                  text: { type: Type.STRING },
                },
                required: ['start', 'end', 'text'],
              },
            },
          },
          required: ['segments'],
        },
      },
    });
    const parsed = JSON.parse((response.text ?? '{"segments":[]}').trim()) as {
      segments?: Array<{ start?: number; end?: number; text?: string }>;
    };
    const cues = (Array.isArray(parsed.segments) ? parsed.segments : [])
      .slice(0, 2000)
      .map((segment, index) => {
        const start = Number(segment.start);
        const end = Number(segment.end);
        const text = typeof segment.text === 'string' ? segment.text.trim().slice(0, 240) : '';
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) return null;
        const safeStart = Math.max(0, Math.min(Math.max(0, audio.duration - 0.12), start));
        const safeEnd = Math.min(audio.duration, Math.max(safeStart + 0.12, end));
        return safeEnd > safeStart ? { id: 'gemini_caption_' + index, start: Number(safeStart.toFixed(2)), end: Number(safeEnd.toFixed(2)), text } : null;
      })
      .filter((cue): cue is { id: string; start: number; end: number; text: string } => Boolean(cue));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ cues, audioDuration: audio.duration, truncatedToSeconds: 450 });
  } catch (cause) {
    const error = cause as { status?: number; message?: string; code?: string };
    const status = Number(error.status ?? 0);
    if (status === 401 || status === 403) {
      res.status(502).json({ error: 'Gemini rejected this API key. Check the key in the AI settings panel.' });
      return;
    }
    if (status === 429) {
      res.status(429).json({ error: 'Gemini rate limit reached. Wait briefly and try again.' });
      return;
    }
    res.status(502).json({ error: error.message?.slice(0, 700) || 'Automatic caption transcription failed.' });
  }
});


app.post('/api/graphic-generate', requireAiAccessKey, rateLimitAiRequests, async (req, res) => {
  try {
    const { prompt, aspectRatio } = req.body as { prompt?: string; aspectRatio?: string };
    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'A graphic description is required.' });
      return;
    }
    if (prompt.length > 2400) {
      res.status(413).json({ error: 'Image prompts must be 2,400 characters or fewer.' });
      return;
    }
    const allowedRatios = new Set(['1:1', '16:9', '9:16', '4:3', '3:2']);
    const ratio = aspectRatio && allowedRatios.has(aspectRatio) ? aspectRatio : '1:1';
    const apiKey = resolveGeminiApiKey(
      process.env.GEMINI_API_KEY,
      req.header('x-kinetix-gemini-key')
    );
    if (!apiKey) {
      res.status(503).json({
        code: 'AI_NOT_CONFIGURED',
        error: 'Add a Gemini API key in AI settings or configure GEMINI_API_KEY on the server to enable image generation.',
      });
      return;
    }

    const ai = getAiClient(apiKey);
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
      contents: [
        'Create one finished high-quality graphic image from this brief. Do not return a description instead of the image. Prompt: ' + prompt.trim(),
      ],
      config: {
        responseModalities: [Modality.TEXT, Modality.IMAGE],
        imageConfig: { aspectRatio: ratio },
      },
    });

    const parts = response.candidates?.flatMap((candidate) => candidate.content?.parts ?? []) ?? [];
    const imagePart = parts.find((part) => Boolean(part.inlineData?.data));
    const imageData = imagePart?.inlineData?.data;
    const mimeType = imagePart?.inlineData?.mimeType ?? 'image/png';
    if (!imageData || !/^image\/(?:png|jpeg|webp)$/i.test(mimeType)) {
      res.status(502).json({
        error: 'Gemini returned no supported image. Try a clearer prompt or a different aspect ratio.',
      });
      return;
    }
    const bytes = Buffer.from(imageData, 'base64');
    if (bytes.length === 0 || bytes.length > 15 * 1024 * 1024) {
      res.status(502).json({ error: 'Gemini image output was empty or exceeded the 15 MB safety limit.' });
      return;
    }
    const textPart = parts.find((part) => typeof part.text === 'string' && part.text.trim());
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      imageDataUrl: 'data:' + mimeType + ';base64,' + bytes.toString('base64'),
      mimeType,
      text: textPart?.text?.slice(0, 1200) ?? '',
      aspectRatio: ratio,
      bytes: bytes.length,
    });
  } catch (cause) {
    const error = cause as { status?: number; message?: string; code?: string };
    const status = Number(error.status ?? 0);
    console.error('Graphic image generation failed:', { status, code: error.code, message: error.message });
    if (status === 401 || status === 403) {
      res.status(502).json({ error: 'Gemini rejected this API key. Check the key in AI settings.' });
      return;
    }
    if (status === 429) {
      res.status(429).json({ error: 'Gemini image generation rate limit reached. Wait briefly and try again.' });
      return;
    }
    if (status === 400) {
      res.status(502).json({ error: 'Gemini could not process this image prompt. Try a simpler prompt.' });
      return;
    }
    res.status(502).json({ error: 'Gemini image generation failed. Check your internet connection, API key access and model availability.' });
  }
});


type CachedOnlineAsset = {
  id: string;
  provider: 'polyhaven' | 'ambientcg' | 'openverse';
  title: string;
  url: string;
  filename: string;
  contentType?: string;
  expiresAt: number;
};

const onlineAssetCache = new Map<string, CachedOnlineAsset>();
const ONLINE_ASSET_CACHE_MS = 15 * 60 * 1000;
const ONLINE_ASSET_MAX_BYTES = 80 * 1024 * 1024;
const ONLINE_ASSET_USER_AGENT = 'Kinetix-Studio-Online-Asset-Library/1.0 (+https://github.com/nazim-assdi/Kinetix-Studio)';

function assetCacheKey(provider: string, id: string) {
  return provider + ':' + id;
}

function rememberOnlineAsset(record: CachedOnlineAsset) {
  onlineAssetCache.set(assetCacheKey(record.provider, record.id), record);
  if (onlineAssetCache.size > 1200) {
    const now = Date.now();
    for (const [key, value] of onlineAssetCache) {
      if (value.expiresAt <= now || onlineAssetCache.size > 900) onlineAssetCache.delete(key);
    }
  }
}

function isPublicHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '0.0.0.0') return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

async function fetchOnlineJson(url: string, provider: CachedOnlineAsset['provider']) {
  const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': ONLINE_ASSET_USER_AGENT };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(18000) });
  if (!response.ok) throw new Error(provider + ' returned HTTP ' + response.status + '.');
  return await response.json() as unknown;
}

function getHttpStrings(value: unknown, output: string[] = [], depth = 0): string[] {
  if (depth > 8 || !value || typeof value !== 'object') return output;
  if (Array.isArray(value)) {
    for (const item of value) getHttpStrings(item, output, depth + 1);
    return output;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (typeof nested === 'string' && /^https:\/\//i.test(nested) &&
        /(url|link|download|raw|preview|thumb|image)/i.test(key)) output.push(nested);
    else getHttpStrings(nested, output, depth + 1);
  }
  return output;
}

function getFirstImageUrl(value: unknown, depth = 0): string | undefined {
  if (depth > 7 || !value) return undefined;
  if (typeof value === 'string') {
    return /^https:\/\//i.test(value) && /\.(?:jpe?g|png|webp)(?:[?#]|$)/i.test(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    for (const nested of value) {
      const result = getFirstImageUrl(nested, depth + 1);
      if (result) return result;
    }
    return undefined;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['thumbnail', 'thumbnailUrl', 'small', 'preview', 'previewUrl', 'image', 'url']) {
      const result = getFirstImageUrl(record[key], depth + 1);
      if (result) return result;
    }
    for (const nested of Object.values(record)) {
      const result = getFirstImageUrl(nested, depth + 1);
      if (result) return result;
    }
  }
  return undefined;
}

function collectPolyhavenFiles(value: unknown, pathParts: string[] = [], output: Array<{
  url: string; size: number; path: string[];
}> = []): Array<{ url: string; size: number; path: string[] }> {
  if (!value || typeof value !== 'object') return output;
  if (Array.isArray(value)) {
    value.forEach((nested, index) => collectPolyhavenFiles(nested, [...pathParts, String(index)], output));
    return output;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.url === 'string' && /^https:\/\//i.test(record.url)) {
    output.push({ url: record.url, size: Number(record.size) || 0, path: pathParts });
    return output;
  }
  for (const [key, nested] of Object.entries(record)) {
    collectPolyhavenFiles(nested, [...pathParts, key], output);
  }
  return output;
}

function choosePolyhavenFile(records: Array<{ url: string; size: number; path: string[] }>, kind: string) {
  const withinLimit = records.filter((record) => !record.size || record.size <= ONLINE_ASSET_MAX_BYTES);
  const candidates = withinLimit.length ? withinLimit : records;
  const extension = (record: typeof candidates[number]) => {
    try { return new URL(record.url).pathname.toLowerCase().split('.').pop() || ''; } catch { return ''; }
  };
  const score = (record: typeof candidates[number]) => {
    const path = record.path.join('/').toLowerCase();
    const ext = extension(record);
    let value = 0;
    if (kind === 'models') {
      value += ext === 'glb' ? -100 : ext === 'gltf' ? -80 : ext === 'zip' && path.includes('gltf') ? -65 : 20;
    } else if (kind === 'hdris') {
      value += ext === 'hdr' ? -80 : ext === 'exr' ? -60 : 20;
    } else {
      value += ext === 'zip' ? -80 : ext === 'jpg' || ext === 'jpeg' || ext === 'png' ? -20 : 10;
    }
    if (path.includes('2k')) value -= 20;
    else if (path.includes('1k')) value -= 14;
    else if (path.includes('4k')) value += 6;
    else if (path.includes('8k') || path.includes('16k') || path.includes('24k')) value += 35;
    if (path.includes('diffuse') || path.includes('basecolor') || path.includes('albedo')) value -= 8;
    if (record.size && record.size > 45 * 1024 * 1024) value += 50;
    return value;
  };
  return [...candidates].sort((a, b) => score(a) - score(b))[0];
}

app.get('/api/online-assets', async (req, res) => {
  try {
    const provider = String(req.query.provider || '');
    const kind = String(req.query.kind || 'all');
    const query = String(req.query.q || '').trim().slice(0, 120);
    const limit = Math.max(1, Math.min(40, Number(req.query.limit) || 24));
    const includeAttribution = req.query.includeAttribution === 'true';
    if (!['polyhaven', 'ambientcg', 'openverse'].includes(provider)) {
      res.status(400).json({ error: 'Choose a supported online asset provider.' });
      return;
    }

    const assets: Array<Record<string, unknown>> = [];
    if (provider === 'polyhaven') {
      const validKinds = new Set(['all', 'textures', 'hdris', 'models']);
      if (!validKinds.has(kind)) {
        res.status(400).json({ error: 'Unsupported Poly Haven category.' });
        return;
      }
      const catalogue = await fetchOnlineJson(
        'https://api.polyhaven.com/assets?t=' + encodeURIComponent(kind),
        'polyhaven'
      ) as Record<string, Record<string, unknown>>;
      const normalizedQuery = query.toLowerCase();
      for (const [id, metadata] of Object.entries(catalogue || {})) {
        const typeValue = metadata?.type;
        const actualKind = typeValue === 2 || typeValue === 'models' ? 'models'
          : typeValue === 1 || typeValue === 'textures' ? 'textures'
            : typeValue === 0 || typeValue === 'hdris' ? 'hdris' : kind;
        if (kind !== 'all' && actualKind !== kind) continue;
        const name = String(metadata?.name || id);
        const description = String(metadata?.description || '');
        const category = String(metadata?.category || '');
        const tags = Array.isArray(metadata?.tags) ? metadata.tags.map(String) : [];
        const haystack = [name, description, category, ...tags].join(' ').toLowerCase();
        if (normalizedQuery && !haystack.includes(normalizedQuery)) continue;
        const sourceUrl = 'https://polyhaven.com/a/' + encodeURIComponent(id);
        const thumb = typeof metadata?.thumbnail_url === 'string' ? metadata.thumbnail_url : '';
        const record = {
          id, provider: 'polyhaven', title: name, kind: actualKind,
          description: description.slice(0, 420), thumbnail: thumb,
          sourceUrl, downloadUrl: '/api/online-assets/download?provider=polyhaven&id=' + encodeURIComponent(id) + '&kind=' + encodeURIComponent(actualKind),
          license: 'CC0', licenseUrl: 'https://polyhaven.com/license',
          tags, downloadCount: Number(metadata?.download_count) || 0,
          format: actualKind === 'models' ? 'glb / gltf' : actualKind === 'hdris' ? 'hdr / exr' : 'pbr maps',
        };
        rememberOnlineAsset({
          id, provider: 'polyhaven', title: name, url: sourceUrl,
          filename: id + (actualKind === 'models' ? '.glb' : actualKind === 'hdris' ? '.hdr' : '.zip'),
          contentType: 'application/octet-stream', expiresAt: Date.now() + ONLINE_ASSET_CACHE_MS,
        });
        assets.push(record);
        if (assets.length >= limit) break;
      }
    } else if (provider === 'ambientcg') {
      const typeMap: Record<string, string> = {
        all: 'material,hdri,3d-model,plain-image,decal,atlas,brush,terrain',
        material: 'material', hdri: 'hdri', '3d-model': '3d-model',
        'plain-image': 'plain-image', decal: 'decal', atlas: 'atlas',
      };
      const selectedTypes = typeMap[kind];
      if (!selectedTypes) {
        res.status(400).json({ error: 'Unsupported ambientCG category.' });
        return;
      }
      const params = new URLSearchParams({
        type: selectedTypes, q: query, limit: String(limit),
        sort: 'popular', include: 'title,type,shortDescription,longDescription,url,tags,downloads,previews,thumbnails,dimensions',
      });
      const payload = await fetchOnlineJson('https://ambientcg.com/api/v3/assets?' + params.toString(), 'ambientcg') as Record<string, unknown>;
      const rawAssets = payload && typeof payload === 'object'
        ? ((payload as Record<string, unknown>).assets ?? (payload as Record<string, unknown>).data ?? payload)
        : [];
      const entries = Array.isArray(rawAssets)
        ? rawAssets.map((item, index) => [String(index), item] as const)
        : Object.entries(rawAssets as Record<string, unknown>);
      for (const [id, raw] of entries) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        const name = String(item.title || item.name || id);
        const description = String(item.shortDescription || item.short_description || item.longDescription || '');
        const itemType = String(item.type || selectedTypes.split(',')[0]);
        const links = getHttpStrings(item.downloads ?? item.download ?? {});
        const downloadUrl = links.find((url) => /download|raw|file/i.test(url)) || links[0] || '';
        const sourceUrl = typeof item.url === 'string' && item.url.startsWith('http')
          ? item.url : 'https://ambientcg.com/a/' + encodeURIComponent(id);
        const thumbnail = getFirstImageUrl(item.thumbnails ?? item.previews ?? item.preview ?? item.thumbnail);
        const tags = Array.isArray(item.tags) ? item.tags.map(String) : [];
        const cacheId = id + ':' + String(assets.length);
        rememberOnlineAsset({
          id: cacheId, provider: 'ambientcg', title: name,
          url: downloadUrl || sourceUrl, filename: id + '.zip',
          contentType: 'application/zip', expiresAt: Date.now() + ONLINE_ASSET_CACHE_MS,
        });
        assets.push({
          id: cacheId, provider: 'ambientcg', title: name, kind: itemType,
          description: description.slice(0, 420), thumbnail, sourceUrl,
          downloadUrl: downloadUrl ? '/api/online-assets/download?provider=ambientcg&id=' + encodeURIComponent(cacheId) : undefined,
          importUrl: downloadUrl ? '/api/online-assets/download?provider=ambientcg&id=' + encodeURIComponent(cacheId) : undefined,
          license: 'CC0', licenseUrl: 'https://docs.ambientcg.com/license/',
          tags, format: downloadUrl ? 'download pack' : 'source page',
          width: Number((item.dimensions as Record<string, unknown> | undefined)?.width) || undefined,
          height: Number((item.dimensions as Record<string, unknown> | undefined)?.height) || undefined,
        });
      }
    } else {
      const mediaType = kind === 'audio' ? 'audio' : 'images';
      if (!['audio', 'images'].includes(mediaType)) {
        res.status(400).json({ error: 'Openverse provides images and audio search in this library.' });
        return;
      }
      const licenses = includeAttribution ? 'cc0,pdm,by,by-sa' : 'cc0,pdm';
      const params = new URLSearchParams({
        q: query || (mediaType === 'audio' ? 'sound effect' : 'cinematic'),
        license: licenses,
        license_type: 'commercial',
        filter_dead: 'true',
        mature: 'false',
        page_size: String(limit),
      });
      const payload = await fetchOnlineJson('https://api.openverse.org/v1/' + mediaType + '/?' + params.toString(), 'openverse') as Record<string, unknown>;
      const results = Array.isArray(payload.results) ? payload.results as Array<Record<string, unknown>> : [];
      for (const item of results) {
        const id = String(item.identifier || item.id || '');
        const directUrl = String(item.url || '');
        const sourceUrl = String(item.foreign_landing_url || item.detail_url || '');
        if (!id || !isPublicHttpsUrl(directUrl) || !isPublicHttpsUrl(sourceUrl)) continue;
        const license = String(item.license || 'unknown').toUpperCase();
        if (!includeAttribution && license !== 'CC0' && license !== 'PDM') continue;
        const title = String(item.title || 'Untitled media');
        const creator = String(item.creator || '');
        const attribution = typeof item.attribution === 'string' ? item.attribution : '';
        const filetype = String(item.filetype || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const format = filetype || (mediaType === 'audio' ? 'mp3' : 'jpg');
        const cachedId = id;
        rememberOnlineAsset({
          id: cachedId, provider: 'openverse', title, url: directUrl,
          filename: title.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 60) + '.' + format,
          contentType: mediaType === 'audio' ? 'audio/mpeg' : 'image/jpeg',
          expiresAt: Date.now() + ONLINE_ASSET_CACHE_MS,
        });
        assets.push({
          id: cachedId, provider: 'openverse', title,
          kind: mediaType === 'audio' ? 'audio' : 'image',
          description: String(item.description || item.category || '').slice(0, 420),
          thumbnail: typeof item.thumbnail === 'string' ? item.thumbnail : undefined,
          sourceUrl, downloadUrl: directUrl,
          importUrl: '/api/online-assets/download?provider=openverse&id=' + encodeURIComponent(cachedId),
          license, licenseUrl: String(item.license_url || 'https://creativecommons.org/share-your-work/cclicenses/'),
          creator: creator || undefined, attribution: attribution || undefined,
          format, width: Number(item.width) || undefined, height: Number(item.height) || undefined,
          tags: Array.isArray(item.tags) ? item.tags.map((tag) => typeof tag === 'string' ? tag : String((tag as Record<string, unknown>)?.name || '')).filter(Boolean) : [],
        });
      }
    }

    res.setHeader('Cache-Control', 'private, max-age=60');
    res.json({ assets });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Online asset search failed.';
    console.error('Online asset search failed:', message);
    res.status(502).json({ error: message.slice(0, 240) });
  }
});

app.get('/api/online-assets/download', async (req, res) => {
  try {
    const provider = String(req.query.provider || '');
    const id = String(req.query.id || '');
    if (!['polyhaven', 'ambientcg', 'openverse'].includes(provider) || !id || id.length > 180) {
      res.status(400).json({ error: 'Invalid online asset download request.' });
      return;
    }
    const cached = onlineAssetCache.get(assetCacheKey(provider, id));
    if (!cached || cached.expiresAt <= Date.now()) {
      res.status(404).json({ error: 'Asset details expired. Search again before downloading.' });
      return;
    }

    let downloadUrl = cached.url;
    if (provider === 'polyhaven') {
      const kind = String(req.query.kind || 'textures');
      if (!['textures', 'hdris', 'models'].includes(kind)) {
        res.status(400).json({ error: 'Unsupported Poly Haven asset type.' });
        return;
      }
      const files = await fetchOnlineJson('https://api.polyhaven.com/files/' + encodeURIComponent(id), 'polyhaven');
      const choices = collectPolyhavenFiles(files);
      const chosen = choosePolyhavenFile(choices, kind);
      if (!chosen || !isPublicHttpsUrl(chosen.url) || !new URL(chosen.url).hostname.endsWith('polyhaven.org')) {
        res.status(404).json({ error: 'No suitable public download file was found for this asset.' });
        return;
      }
      downloadUrl = chosen.url;
    } else if (!isPublicHttpsUrl(downloadUrl)) {
      res.status(400).json({ error: 'The provider returned an unsupported download URL.' });
      return;
    }

    const upstream = await fetch(downloadUrl, {
      headers: { 'User-Agent': ONLINE_ASSET_USER_AGENT, Accept: '*/*' },
      signal: AbortSignal.timeout(45000),
    });
    if (!upstream.ok || !upstream.body) {
      res.status(502).json({ error: 'The asset provider could not deliver this file.' });
      return;
    }
    const contentLength = Number(upstream.headers.get('content-length') || 0);
    if (contentLength > ONLINE_ASSET_MAX_BYTES) {
      res.status(413).json({ error: 'This asset exceeds the 80 MB direct-import limit. Use the provider page to download a larger package.' });
      return;
    }
    const extFromUrl = (() => {
      try { return new URL(downloadUrl).pathname.split('.').pop()?.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin'; }
      catch { return 'bin'; }
    })();
    const baseName = cached.filename.replace(/[^a-z0-9._-]+/gi, '-').slice(0, 100) || 'online-asset.' + extFromUrl;
    const fileName = baseName.includes('.') ? baseName : baseName + '.' + extFromUrl;
    res.setHeader('Content-Type', upstream.headers.get('content-type') || cached.contentType || 'application/octet-stream');
    if (contentLength > 0) res.setHeader('Content-Length', String(contentLength));
    res.setHeader('Content-Disposition', 'attachment; filename="' + fileName.replace(/"/g, '') + '"');
    res.setHeader('Cache-Control', 'private, no-store');
    const reader = upstream.body.getReader();
    let receivedBytes = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (!chunk.value) continue;
      receivedBytes += chunk.value.byteLength;
      if (receivedBytes > ONLINE_ASSET_MAX_BYTES) {
        await reader.cancel();
        if (!res.headersSent) res.status(413).json({ error: 'This asset exceeds the 80 MB in-project download limit.' });
        else res.destroy();
        return;
      }
      if (!res.write(Buffer.from(chunk.value))) await new Promise<void>((resolve) => res.once('drain', resolve));
    }
    if (receivedBytes === 0) {
      if (!res.headersSent) res.status(502).json({ error: 'The provider returned an empty file.' });
      else res.end();
      return;
    }
    res.end();
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Online asset download failed.';
    console.error('Online asset download failed:', message);
    if (!res.headersSent) res.status(502).json({ error: message.slice(0, 240) });
  }
});


export interface StartServerOptions {
  port?: number;
  host?: string;
  staticDirectory?: string;
  useVite?: boolean;
  resolveRenderedMedia?: (id: string) => string | null;
  resolveProxyMedia?: (id: string) => string | null;
}

/** Starts the local API + Vite/static web server and resolves when it is listening. */
export async function startServer(options: StartServerOptions = {}) {
  const useVite = options.useVite ?? process.env.NODE_ENV !== 'production';

  // Completed desktop renders are served from the app-managed Project Renders
  // folder. Express handles byte ranges so the editor preview can seek smoothly.
  if (options.resolveRenderedMedia) {
    app.get('/api/rendered/:id', (req, res) => {
      const id = req.params.id;
      if (!/^[a-f0-9-]{36}$/i.test(id)) {
        res.status(400).json({ error: 'Invalid rendered media identifier.' });
        return;
      }
      const filePath = options.resolveRenderedMedia?.(id);
      if (!filePath) {
        res.status(404).json({ error: 'This rendered file is not available in the local project library.' });
        return;
      }
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.sendFile(filePath, (error) => {
        if (error && !res.headersSent) {
          const statusCode = (error as Error & { statusCode?: number }).statusCode ?? 404;
          res.status(statusCode).json({ error: 'Could not open the rendered media file.' });
        }
      });
    });
  }

  if (options.resolveProxyMedia) {
    app.get('/api/proxies/:id', (req, res) => {
      const id = req.params.id;
      if (!/^[a-f0-9]{64}$/i.test(id)) {
        res.status(400).json({ error: 'Invalid preview proxy identifier.' });
        return;
      }
      const filePath = options.resolveProxyMedia?.(id);
      if (!filePath) {
        res.status(404).json({ error: 'Preview proxy is unavailable. Rebuild it from the original source media.' });
        return;
      }
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.sendFile(filePath, (error) => {
        if (error && !res.headersSent) {
          const statusCode = (error as Error & { statusCode?: number }).statusCode ?? 404;
          res.status(statusCode).json({ error: 'Could not open the preview proxy file.' });
        }
      });
    });
  }

  if (useVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = options.staticDirectory ?? path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = options.port ?? Number(process.env.PORT || 3000);
  const host = options.host ?? '0.0.0.0';

  return await new Promise<import('node:http').Server>((resolve, reject) => {
    const server = app.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      console.log(`Kinetix Studio server listening on http://${host}:${actualPort}`);
      resolve(server);
    });
    server.once('error', reject);
  });
}
