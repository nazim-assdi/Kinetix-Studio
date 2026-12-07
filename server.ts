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
