import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { resolveGeminiApiKey } from './src/engine/aiConfig';
import { evaluateReusableMediaLicense } from './src/engine/mediaLicensing';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '24mb' }));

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


function stripMarkup(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function parseTimedCues(raw: string): Array<{ start: number; end: number; text: string }> {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const parsed = JSON.parse(cleaned) as unknown;
  const root = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  const candidates = Array.isArray(parsed)
    ? parsed
    : Array.isArray(root.utterances)
      ? root.utterances
      : Array.isArray(root.cues)
        ? root.cues
        : Array.isArray(root.segments)
          ? root.segments
          : [];
  return candidates.map((item) => {
    const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    const start = Number(row.start ?? row.startSeconds ?? row.start_time ?? row.startTime);
    const end = Number(row.end ?? row.endSeconds ?? row.end_time ?? row.endTime);
    const text = String(row.text ?? row.transcript ?? row.content ?? '').trim();
    return { start, end, text };
  }).filter((cue) => Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.start >= 0 && cue.end > cue.start && cue.text.length > 0)
    .sort((a, b) => a.start - b.start)
    .slice(0, 3000);
}

app.post('/api/transcribe', requireAiAccessKey, rateLimitAiRequests, async (req, res) => {
  try {
    const body = req.body as { audioBase64?: string; mimeType?: string; language?: string };
    const encoded = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/wav';
    if (!encoded || !/^audio\/(wav|x-wav|mpeg|mp3|mp4|m4a|aac|ogg|webm|flac|aiff|3gpp)$/i.test(mimeType)) {
      res.status(400).json({ error: 'Choose a supported audio clip before transcribing.' });
      return;
    }
    if (encoded.length > 18 * 1024 * 1024) {
      res.status(413).json({ error: 'This audio file is too large. Use a shorter clip or export compressed audio under 13 MB.' });
      return;
    }
    const audio = Buffer.from(encoded, 'base64');
    if (audio.length < 256 || audio.length > 13 * 1024 * 1024) {
      res.status(413).json({ error: 'Audio data is empty or exceeds the 13 MB transcription limit.' });
      return;
    }

    const apiKey = resolveGeminiApiKey(process.env.GEMINI_API_KEY, req.header('x-kinetix-gemini-key'));
    if (!apiKey) {
      res.status(503).json({ code: 'AI_NOT_CONFIGURED', error: 'Save a Gemini API key in the AI panel or configure GEMINI_API_KEY on the server.' });
      return;
    }

    const requestedLanguage = (body.language ?? 'auto').trim().slice(0, 48);
    const generationConfig = {
      transcription_config: {
        ...(requestedLanguage === 'auto' ? { language_codes: [] } : { language_codes: [requestedLanguage] }),
        mode: {
          type: 'verbatim',
          timestamp_granularities: ['word'],
        },
      },
    };
    const upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: 'models/gemini-3.5-transcribe',
        input: [{
          type: 'audio',
          data: audio.toString('base64'),
          mime_type: mimeType,
        }],
        generation_config: generationConfig,
      }),
      signal: AbortSignal.timeout(120000),
    });

    const payload = await upstream.json() as {
      status?: string;
      error?: { message?: string; code?: number; status?: string };
      steps?: Array<{
        content?: Array<{
          annotations?: Array<{
            type?: string;
            text?: string;
            speaker?: string;
            start_offset?: string | number;
            end_offset?: string | number;
          }>;
        }>;
      }>;
    };
    if (!upstream.ok) {
      const message = payload.error?.message ?? 'Gemini transcription request failed.';
      console.error('Gemini transcription API error:', { status: upstream.status, code: payload.error?.code, message });
      if (upstream.status === 401 || upstream.status === 403) {
        res.status(502).json({ error: 'Gemini rejected the API key. Check the key in AI settings.' });
        return;
      }
      if (upstream.status === 429) {
        res.status(429).json({ error: 'Gemini rate limit reached. Wait briefly and try again.' });
        return;
      }
      res.status(502).json({ error: 'Gemini transcription failed: ' + message.slice(0, 300) });
      return;
    }
    if (payload.status && payload.status !== 'completed') {
      res.status(502).json({ error: 'Gemini transcription did not complete successfully (' + payload.status + ').' });
      return;
    }

    const toSeconds = (value: string | number | undefined): number => {
      if (typeof value === 'number') return value;
      if (typeof value !== 'string') return NaN;
      const match = value.trim().match(/^(-?\d+(?:\.\d+)?)(?:s)?$/i);
      return match ? Number(match[1]) : NaN;
    };
    const words = (payload.steps ?? []).flatMap((step) =>
      (step.content ?? []).flatMap((content) =>
        (content.annotations ?? [])
          .filter((annotation) => annotation.type === 'word_info')
          .map((annotation) => ({
            text: String(annotation.text ?? '').trim(),
            start: toSeconds(annotation.start_offset),
            end: toSeconds(annotation.end_offset),
            speaker: annotation.speaker,
          }))
      )
    ).filter((word) =>
      word.text.length > 0 &&
      Number.isFinite(word.start) &&
      Number.isFinite(word.end) &&
      word.start >= 0 &&
      word.end > word.start
    ).sort((a, b) => a.start - b.start);

    if (!words.length) {
      res.status(502).json({
        error: 'Gemini returned no word-level timestamp annotations. No guessed timing was inserted; try another audio format or a shorter clip.',
      });
      return;
    }

    const cues: Array<{ id: string; start: number; end: number; text: string; speaker?: string }> = [];
    let group: typeof words = [];
    const flush = () => {
      if (!group.length) return;
      const speakers = [...new Set(group.map((word) => word.speaker).filter(Boolean))];
      cues.push({
        id: 'ai_caption_' + Date.now() + '_' + cues.length,
        start: Math.max(0, group[0].start),
        end: group[group.length - 1].end,
        text: group.map((word) => word.text).join(' ').replace(/\s+([,.!?;:])/g, '$1'),
        ...(speakers.length === 1 ? { speaker: speakers[0] } : {}),
      });
      group = [];
    };
    for (const word of words) {
      const previous = group[group.length - 1];
      const gap = previous ? word.start - previous.end : 0;
      const sentenceEnded = previous ? /[.!?]["')\]]?$/.test(previous.text) : false;
      const speakerChanged = previous && previous.speaker !== word.speaker;
      if (group.length && (gap > 0.75 || word.end - group[0].start > 4.2 || speakerChanged || (sentenceEnded && group.length >= 3))) flush();
      group.push(word);
    }
    flush();

    res.json({
      cues,
      model: 'gemini-3.5-transcribe',
      language: requestedLanguage === 'auto' ? 'auto-detected' : requestedLanguage,
      timing: 'official word_info annotations',
    });
  } catch (err) {
    const error = err as { status?: number; message?: string; code?: string; name?: string };
    console.error('Audio transcription failed:', { status: error.status, code: error.code, name: error.name, message: error.message });
    if (error.name === 'TimeoutError') {
      res.status(504).json({ error: 'Gemini transcription timed out. Try a shorter audio clip.' });
      return;
    }
    res.status(502).json({ error: 'Transcription failed. Check your internet connection, Gemini API key and audio format.' });
  }
});
app.get('/api/free-assets', rateLimitAiRequests, async (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const mediaType = req.query.type === 'video' ? 'video' : 'image';
    if (query.length < 2) {
      res.json({ provider: 'Wikimedia Commons', results: [] });
      return;
    }
    const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
    apiUrl.search = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: query + (mediaType === 'video' ? ' filetype:video' : ' filetype:bitmap'),
      gsrnamespace: '6',
      gsrlimit: '30',
      prop: 'imageinfo',
      iiprop: 'url|extmetadata|mime',
      iiurlwidth: '480',
      format: 'json',
      origin: '*',
    }).toString();
    const upstream = await fetch(apiUrl, {
      headers: { 'User-Agent': 'KinetixStudio/1.0 (free-asset-search; https://github.com/nazim-assdi/Kinetix-Studio)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!upstream.ok) {
      res.status(502).json({ error: 'Wikimedia Commons search returned HTTP ' + upstream.status + '.' });
      return;
    }
    const payload = await upstream.json() as {
      query?: { pages?: Record<string, { title?: string; imageinfo?: Array<{ url?: string; thumburl?: string; descriptionurl?: string; mime?: string; extmetadata?: Record<string, { value?: string }> }> }> };
    };
    const pages = Object.values(payload.query?.pages ?? {});
    const results = pages.flatMap((page) => {
      const info = page.imageinfo?.[0];
      if (!info?.url || !info.descriptionurl) return [];
      const mime = info.mime ?? '';
      if (mediaType === 'video' ? !mime.startsWith('video/') : !mime.startsWith('image/')) return [];
      const meta = info.extmetadata ?? {};
      const reusable = evaluateReusableMediaLicense({
        licenseName: stripMarkup(meta.LicenseShortName?.value),
        licenseUrl: stripMarkup(meta.LicenseUrl?.value),
        creator: stripMarkup(meta.Artist?.value),
      });
      if (!reusable.allowed) return [];
      const title = (page.title ?? 'Untitled media').replace(/^File:/, '');
      return [{
        id: page.title ?? info.url,
        name: title,
        kind: mediaType,
        mimeType: mime,
        thumbnail: info.thumburl ?? info.url,
        mediaUrl: info.url,
        pageUrl: info.descriptionurl,
        license: reusable.license,
        licenseUrl: reusable.licenseUrl,
        creator: reusable.creator,
        attributionRequired: reusable.attributionRequired,
        attribution: reusable.attribution,
      }];
    }).slice(0, 18);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ provider: 'Wikimedia Commons', results });
  } catch (err) {
    const error = err as { message?: string };
    console.error('Free asset search failed:', error.message);
    res.status(502).json({ error: 'Could not search Wikimedia Commons. Check your internet connection and try again.' });
  }
});

app.post('/api/ai-inpaint', requireAiAccessKey, rateLimitAiRequests, async (req, res) => {
  try {
    const body = req.body as { imageBase64?: string; maskBase64?: string; mimeType?: string; prompt?: string };
    const imageBase64 = body.imageBase64 ?? '';
    const maskBase64 = body.maskBase64 ?? '';
    const mimeType = body.mimeType ?? 'image/png';
    if (!imageBase64 || !maskBase64 || !/^image\/(png|jpeg|webp)$/i.test(mimeType)) {
      res.status(400).json({ error: 'Provide a PNG/JPEG/WebP source image and a matching object-selection mask.' });
      return;
    }
    if (imageBase64.length > 8 * 1024 * 1024 || maskBase64.length > 4 * 1024 * 1024) {
      res.status(413).json({ error: 'The source image or mask is too large. Resize to 2048px or less and try again.' });
      return;
    }
    const apiKey = resolveGeminiApiKey(process.env.GEMINI_API_KEY, req.header('x-kinetix-gemini-key'));
    if (!apiKey) {
      res.status(503).json({ code: 'AI_NOT_CONFIGURED', error: 'Save a Gemini API key in the AI panel or configure GEMINI_API_KEY on the server.' });
      return;
    }
    const ai = getAiClient(apiKey);
    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-image',
      contents: [{
        parts: [
          { text: 'Edit this still image using the second image as a binary selection mask. The white region in the mask is the only region that may change; preserve every unmasked pixel and keep camera framing, lighting, perspective and texture coherent. Remove the selected object and reconstruct plausible background behind it. ' + String(body.prompt ?? '').slice(0, 700) },
          { inlineData: { mimeType, data: imageBase64 } },
          { inlineData: { mimeType: 'image/png', data: maskBase64 } },
        ],
      }],
      config: { responseModalities: ['IMAGE'] },
    });
    const parts = response.candidates?.[0]?.content?.parts ?? [];
    const generated = parts.find((part) => part.inlineData?.data);
    if (!generated?.inlineData?.data) {
      res.status(502).json({ error: 'The image model did not return an edited image.' });
      return;
    }
    res.json({ imageBase64: generated.inlineData.data, mimeType: generated.inlineData.mimeType ?? 'image/png', model: 'gemini-3.1-flash-image' });
  } catch (err) {
    const error = err as { status?: number; message?: string; code?: string };
    const status = Number(error.status ?? 0);
    console.error('AI inpainting failed:', { status, code: error.code, message: error.message });
    if (status === 401 || status === 403) {
      res.status(502).json({ error: 'Gemini rejected the API key. Check the key in AI settings.' });
      return;
    }
    if (status === 429) {
      res.status(429).json({ error: 'Gemini rate limit reached. Wait briefly and try again.' });
      return;
    }
    res.status(502).json({ error: 'AI image editing failed. Check your internet connection, API key and image format.' });
  }
});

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

export interface StartServerOptions {
  port?: number;
  host?: string;
  staticDirectory?: string;
  useVite?: boolean;
  resolveRenderedMedia?: (id: string) => string | null;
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
