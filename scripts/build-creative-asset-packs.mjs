// Kinetix Creative Asset Pack Builder: camera presets, WAV SFX and 500 original GLB models.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const pack = option('--pack', 'all');
const smoke = args.includes('--smoke');
const outputRoot = resolve('dist-asset-packs');
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const safe = (value) => String(value).normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
const writeJson = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + '\n');
};
const writeText = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value, 'utf8');
};

const MOVES = [
  ['dolly-push', 'Dolly Push In', 'Forward camera travel for emphasis'],
  ['dolly-pull', 'Dolly Pull Out', 'Backward reveal that opens the scene'],
  ['truck-left', 'Truck Left', 'Lateral camera travel to the left'],
  ['truck-right', 'Truck Right', 'Lateral camera travel to the right'],
  ['pedestal-up', 'Pedestal Rise', 'Vertical camera lift'],
  ['pedestal-down', 'Pedestal Drop', 'Vertical camera drop'],
  ['crane-up', 'Crane Rise', 'Wide cinematic crane rise'],
  ['crane-down', 'Crane Descent', 'Controlled crane descent'],
  ['orbit-left', 'Orbit Left', 'Counter-clockwise subject orbit'],
  ['orbit-right', 'Orbit Right', 'Clockwise subject orbit'],
  ['arc-left', 'Arc Left', 'Curved left camera path'],
  ['arc-right', 'Arc Right', 'Curved right camera path'],
  ['pan-left', 'Pan Left', 'Rotation on the vertical axis'],
  ['pan-right', 'Pan Right', 'Rotation on the vertical axis'],
  ['tilt-up', 'Tilt Up', 'Tilt from low to high'],
  ['tilt-down', 'Tilt Down', 'Tilt from high to low'],
  ['zoom-in', 'Zoom In', 'Optical focal-length push'],
  ['zoom-out', 'Zoom Out', 'Optical focal-length pull'],
  ['handheld', 'Handheld Drift', 'Subtle organic handheld movement'],
  ['parallax', 'Parallax Slide', 'Layered foreground and background movement'],
];
const SHOTS = [
  ['extreme-wide', 'Extreme Wide Establishing', 18, 'establishing'],
  ['wide', 'Wide Master', 24, 'master'],
  ['full', 'Full Body', 35, 'full-body'],
  ['medium-wide', 'Medium Wide', 35, 'two-shot'],
  ['medium', 'Medium Shot', 50, 'dialogue'],
  ['medium-close', 'Medium Close-Up', 65, 'dialogue'],
  ['close-up', 'Close-Up', 85, 'portrait'],
  ['extreme-close', 'Extreme Close-Up', 100, 'detail'],
  ['over-shoulder', 'Over the Shoulder', 50, 'coverage'],
  ['point-of-view', 'Point of View', 28, 'subjective'],
  ['low-angle', 'Low Angle Hero', 35, 'hero'],
  ['high-angle', 'High Angle', 40, 'overview'],
  ['dutch-angle', 'Dutch Angle', 35, 'dynamic'],
  ['birds-eye', 'Birds Eye', 24, 'top-down'],
  ['worms-eye', 'Worms Eye', 21, 'ground-level'],
  ['profile', 'Profile Portrait', 85, 'portrait'],
  ['two-shot', 'Two Shot', 40, 'dialogue'],
  ['insert', 'Insert Detail', 100, 'product-detail'],
  ['macro', 'Macro Detail', 120, 'macro'],
  ['tracking', 'Tracking Master', 32, 'moving-subject'],
];
const TRANSITIONS = [
  ['whip-pan', 'Whip Pan', 'Directional camera whip with motion blur'],
  ['crash-zoom', 'Crash Zoom', 'Fast focal-length punch and settle'],
  ['dolly-through', 'Dolly Through', 'Push through a foreground wipe'],
  ['orbit-wipe', 'Orbit Wipe', 'Circular camera move across the edit'],
  ['roll-transition', 'Roll Transition', 'Camera roll with controlled horizon recovery'],
  ['tilt-whip', 'Tilt Whip', 'Fast vertical whip movement'],
  ['parallax-push', 'Parallax Push', 'Layered depth push between shots'],
  ['rack-focus-cut', 'Rack Focus Cut', 'Focus-plane transition and cut'],
  ['iris-open', 'Iris Open', 'Lens iris opening reveal'],
  ['iris-close', 'Iris Close', 'Lens iris closing transition'],
  ['handheld-impact', 'Handheld Impact', 'Impact bump with organic settle'],
  ['motion-match', 'Motion Match', 'Match camera direction across shots'],
  ['lens-flare', 'Lens Flare Sweep', 'Anamorphic flare sweep'],
  ['light-leak', 'Light Leak Flash', 'Soft film-burn light leak'],
  ['shutter-flash', 'Shutter Flash', 'Fast shutter flash transition'],
  ['focus-pull', 'Focus Pull', 'Defocus-to-focus transition'],
];
const CAMERA_EFFECTS = [
  ['lens-distortion', 'Lens Distortion', 'Adjustable barrel and pincushion distortion'],
  ['chromatic-aberration', 'Chromatic Aberration', 'Edge-separated RGB lens fringing'],
  ['vignette', 'Optical Vignette', 'Lens-corner exposure falloff'],
  ['lens-breathing', 'Lens Breathing', 'Focal-length focus breathing compensation'],
  ['rack-focus', 'Rack Focus', 'Animated focus distance and aperture'],
  ['depth-of-field', 'Depth of Field', 'Focus distance, f-stop and bokeh controls'],
  ['rolling-shutter', 'Rolling Shutter', 'Sensor readout skew simulation'],
  ['camera-shake', 'Camera Shake', 'Frequency and amplitude controlled shake'],
  ['handheld-jitter', 'Handheld Jitter', 'Micro movement with organic drift'],
  ['motion-blur', 'Camera Motion Blur', 'Shutter-angle based directional blur'],
  ['lens-flare', 'Anamorphic Lens Flare', 'Streak, ghosting and bloom controls'],
  ['film-gate-weave', 'Film Gate Weave', 'Subtle frame-to-frame film movement'],
];
const CAMERA_RIGS = [
  ['cinema-prime', 'Cinema Prime Camera', 'Full-frame cinema camera with prime lens'],
  ['run-and-gun', 'Run-and-Gun Rig', 'Compact shoulder rig with top handle'],
  ['documentary', 'Documentary Shoulder Rig', 'Shoulder-mounted long-form setup'],
  ['studio-tripod', 'Studio Tripod Setup', 'Fluid-head tripod for locked-off shots'],
  ['gimbal-walk', 'Gimbal Walking Rig', 'Three-axis stabilized moving camera'],
  ['drone-aerial', 'Drone Aerial Rig', 'Lightweight aerial camera configuration'],
  ['slider-macro', 'Macro Slider Rig', 'Short travel precision slider'],
  ['jib-crane', 'Jib Crane Setup', 'Elevated sweeping camera move'],
  ['car-mount', 'Car Mount Rig', 'Vibration-controlled vehicle mount'],
  ['handheld-close', 'Handheld Close-Up Rig', 'Close focus compact handheld rig'],
  ['anamorphic', 'Anamorphic Cinema Rig', 'Wide-format lens and matte-box package'],
  ['vr-360', '360 Capture Rig', 'Multi-directional immersive capture'],
];
const VARIANTS = ['subtle', 'balanced', 'dynamic', 'aggressive'];

function easing(name) {
  return name === 'subtle' ? [0.42, 0, 0.58, 1]
    : name === 'dynamic' ? [0.18, 0.82, 0.22, 1]
    : name === 'aggressive' ? [0.08, 0.94, 0.16, 1]
    : [0.25, 0.1, 0.25, 1];
}
function makeCameraPresets() {
  const result = [];
  for (let i = 0; i < MOVES.length; i++) {
    for (let v = 0; v < VARIANTS.length; v++) {
      const move = MOVES[i];
      const intensity = [0.45, 1, 1.65, 2.4][v];
      const duration = [5, 4, 3, 2.2][v];
      const distance = 0.65 * intensity;
      const yaw = 7 * intensity;
      const pitch = 4 * intensity;
      const moveId = move[0];
      let endPosition = [0, 0, 0];
      let endRotation = [0, 0, 0];
      let focalEnd = 50;
      if (moveId.includes('dolly') || moveId.includes('parallax')) endPosition = [0, 0, moveId === 'dolly-push' ? -distance * 3 : distance * 3];
      else if (moveId.includes('truck')) endPosition = [moveId === 'truck-left' ? -distance * 3 : distance * 3, 0, 0];
      else if (moveId.includes('pedestal') || moveId.includes('crane')) endPosition = [0, moveId.includes('up') || moveId === 'crane-up' ? distance * 3 : -distance * 3, 0];
      else if (moveId.includes('orbit') || moveId.includes('arc')) endRotation = [0, (moveId.endsWith('left') ? 1 : -1) * yaw * 2, 0];
      else if (moveId.includes('pan')) endRotation = [0, (moveId.endsWith('left') ? 1 : -1) * yaw * 2, 0];
      else if (moveId.includes('tilt')) endRotation = [(moveId.endsWith('up') ? -1 : 1) * pitch * 2, 0, 0];
      else if (moveId.includes('zoom')) focalEnd = moveId === 'zoom-in' ? 50 + 24 * intensity : Math.max(18, 50 - 18 * intensity);
      else if (moveId === 'handheld') endRotation = [pitch * 0.8, yaw * 0.8, 0];
      const id = moveId + '-' + VARIANTS[v];
      result.push({
        id, name: move[1] + ' - ' + VARIANTS[v], category: 'Camera Move', description: move[2],
        version: 1, duration, easing: easing(VARIANTS[v]),
        camera: { projection: 'perspective', focalLengthMm: 50, focusDistanceM: 4, aperture: 2.8, sensor: 'full-frame' },
        keyframes: [
          { time: 0, position: [0, 0, 0], rotationDegrees: [0, 0, 0], focalLengthMm: 50 },
          { time: duration, position: endPosition, rotationDegrees: endRotation, focalLengthMm: focalEnd },
        ],
        intensity, loop: moveId === 'handheld',
      });
    }
  }
  const shots = SHOTS.flatMap((shot, i) => [0, 1].map((variant) => ({
    id: shot[0] + (variant ? '-tight' : '-standard'),
    name: shot[1] + (variant ? ' - Tight' : ' - Standard'),
    category: 'Camera Shot', description: 'Camera coverage setup: ' + shot[3],
    camera: { projection: 'perspective', focalLengthMm: shot[2] * (variant ? 1.25 : 1), aperture: variant ? 2.0 : 2.8, focusDistanceM: [1.2, 2.5, 5, 10][i % 4], sensor: 'full-frame' },
    framing: shot[3], subjectScale: variant ? 0.78 : 1, horizon: 'level',
    safeArea: { title: 0.8, action: 0.9 },
  })));
  const rigs = CAMERA_RIGS.map((rig, i) => ({
    id: rig[0], name: rig[1], category: 'Camera Rig', description: rig[2],
    cameraMount: ['tripod', 'shoulder', 'gimbal', 'drone', 'slider', 'jib'][i % 6],
    stabilization: i % 3 === 0 ? 'mechanical' : i % 3 === 1 ? 'electronic' : 'operator',
    sensor: 'full-frame', payloadKg: 2.5 + (i % 5) * 1.2,
    accessories: ['top-handle', 'monitor', 'battery-plate', 'quick-release'],
  }));
  return [...result, ...shots, ...rigs];
}
function makeTransitions() {
  const out = [];
  for (let i = 0; i < TRANSITIONS.length; i++) {
    for (let v = 0; v < VARIANTS.length; v++) {
      const t = TRANSITIONS[i];
      out.push({
        id: t[0] + '-' + VARIANTS[v], name: t[1] + ' - ' + VARIANTS[v],
        category: 'Camera Transition', description: t[2],
        duration: [0.35, 0.6, 0.9, 1.25][v], easing: easing(VARIANTS[v]),
        alignment: 'center', overlap: true, handlesRequired: 0,
        outgoing: { opacity: [100, 100, 100, 0], scale: [100, 103 + v * 2, 100, 100] },
        incoming: { opacity: [0, 100, 100, 100], scale: [108 + v * 4, 100, 100, 100] },
        camera: { blur: t[0].includes('whip') || t[0].includes('zoom') ? 0.65 + v * 0.2 : 0.15, rotation: t[0].includes('roll') ? (v + 1) * 45 : 0 },
        soundCue: t[0].includes('flash') ? 'camera-shutter' : t[0].includes('whip') ? 'whoosh' : 'transition-hit',
      });
    }
  }
  return out;
}
function makeEffects() {
  return CAMERA_EFFECTS.flatMap((effect, i) => VARIANTS.map((variant, v) => ({
    id: effect[0] + '-' + variant, name: effect[1] + ' - ' + variant,
    category: 'Camera Effect', description: effect[2],
    parameters: {
      amount: [0.2, 0.5, 0.8, 1][v],
      frequencyHz: 1.2 + v * 2.1,
      shutterAngle: 90 + v * 45,
      focusDistanceM: 1.5 + (i % 4) * 2,
      aperture: [1.4, 2.8, 5.6, 11][v],
      chromaticPixels: v * 1.5,
      vignette: v * 0.16,
    },
    animated: ['rack-focus', 'camera-shake', 'handheld-jitter', 'lens-breathing', 'film-gate-weave'].includes(effect[0]),
  })));
}
async function exportCamera() {
  const root = join(outputRoot, 'camera-studio');
  await mkdir(root, { recursive: true });
  const all = [
    ...makeCameraPresets(),
    ...makeTransitions(),
    ...makeEffects(),
  ];
  const rigs = makeCameraPresets().filter((item) => item.category === 'Camera Rig');
  const entries = smoke ? all.slice(0, 4) : all;
  const manifest = { title: 'Kinetix Camera Studio Pack', version: 1, totals: { moves: MOVES.length * VARIANTS.length, shots: SHOTS.length * 2, transitions: TRANSITIONS.length * VARIANTS.length, effects: CAMERA_EFFECTS.length * VARIANTS.length, rigs: CAMERA_RIGS.length }, assets: [] };
  for (const item of entries) {
    const folder = item.category === 'Camera Transition' ? 'transitions'
      : item.category === 'Camera Effect' ? 'effects'
      : item.category === 'Camera Shot' ? 'shot-presets'
      : item.category === 'Camera Rig' ? 'camera-rigs' : 'camera-moves';
    const file = safe(item.id) + '.json';
    await writeJson(join(root, folder, file), item);
    manifest.assets.push({ id: item.id, name: item.name, category: item.category, file: folder + '/' + file, description: item.description });
  }
  await writeJson(join(root, 'manifest.json'), manifest);
  await writeText(join(root, 'README.md'), [
    '# Kinetix Camera Studio Pack',
    '',
    '- 80 camera motion presets (position, rotation, focal length, easing and duration).',
    '- 40 camera shot/framing presets for documentary, narrative, product and social-video coverage.',
    '- 64 camera transition presets with timing, easing, overlap and transition sound cues.',
    '- 48 camera effect presets covering lens, focus, shake, blur and film-gate behaviour.',
    '- 12 camera rig setup recipes for tripod, shoulder, gimbal, drone, slider and jib workflows.',
    '- Every preset is a separate JSON file with a manifest entry.',
    '',
    'These are editable camera parameter and animation recipes, not pre-rendered footage or proprietary camera firmware profiles.',
    '',
  ].join('\n'));
  process.stdout.write('Camera pack: ' + entries.length + ' files generated.\n');
}

const SFX_FAMILIES = [
  ['Cinematic Whoosh', 'whoosh'], ['Riser', 'riser'], ['Downlifter', 'downlifter'],
  ['Cinematic Impact', 'impact'], ['Camera Shutter', 'shutter'], ['Film Transport', 'film'],
  ['Digital Glitch', 'glitch'], ['UI Interface', 'ui'], ['Sci-Fi Laser', 'laser'],
  ['Electronic Beep', 'beep'], ['Mechanical Click', 'mechanical'], ['Atmospheric Drone', 'drone'],
  ['Heartbeat', 'heartbeat'], ['Wind Sweep', 'wind'], ['Metal Hit', 'metal'],
];
function seeded(seed) {
  let value = (seed >>> 0) || 1;
  return () => {
    value = (1664525 * value + 1013904223) >>> 0;
    return value / 4294967296;
  };
}
function wavBuffer(samples, sampleRate) {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + dataSize, 4); buffer.write('WAVE', 8);
  buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  return buffer;
}
function synthSfx(kind, variant, index) {
  const sampleRate = 48000;
  const duration = ['drone', 'wind', 'heartbeat'].includes(kind) ? 2.8 : 1.65 + variant * 0.14;
  const count = Math.floor(sampleRate * duration);
  const random = seeded(index * 7919 + variant * 104729);
  const samples = new Float32Array(count);
  const pitch = 0.7 + variant * 0.16 + (index % 7) * 0.035;
  let phase = 0, phase2 = 0, lowNoise = 0;
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    const p = t / duration;
    const noise = random() * 2 - 1;
    lowNoise += (noise - lowNoise) * 0.045;
    const attack = Math.min(1, t / (kind === 'shutter' || kind === 'impact' ? 0.004 : 0.08));
    const fade = Math.min(1, (duration - t) / (kind === 'impact' || kind === 'shutter' ? 0.18 : 0.32));
    const env = Math.max(0, attack * fade);
    let sample = 0;
    if (kind === 'whoosh' || kind === 'wind') {
      const envelope = Math.pow(Math.sin(Math.PI * p), kind === 'wind' ? 0.8 : 1.2);
      sample = (noise * 0.62 + lowNoise * 0.55) * envelope;
      phase += 2 * Math.PI * (180 + 1000 * Math.sin(Math.PI * p) * pitch) / sampleRate;
      sample += Math.sin(phase) * envelope * 0.18;
    } else if (kind === 'riser' || kind === 'downlifter') {
      const f = kind === 'riser' ? 90 + 1300 * p * pitch : 1400 - 1150 * p * pitch;
      phase += 2 * Math.PI * f / sampleRate;
      sample = Math.sin(phase) * (0.3 + 0.45 * p) + noise * p * 0.2;
    } else if (kind === 'impact' || kind === 'metal') {
      const f = (kind === 'metal' ? 440 : 58) * pitch;
      phase += 2 * Math.PI * f / sampleRate;
      phase2 += 2 * Math.PI * f * (kind === 'metal' ? 2.71 : 0.52) / sampleRate;
      sample = (Math.sin(phase) * 0.72 + Math.sin(phase2) * 0.3 + noise * (kind === 'metal' ? 0.26 : 0.48)) * Math.exp(-p * (kind === 'metal' ? 8 : 13));
    } else if (kind === 'shutter' || kind === 'film' || kind === 'mechanical') {
      const pulse = Math.sin(2 * Math.PI * (kind === 'shutter' ? 1900 : 420) * t) * Math.exp(-t * (kind === 'shutter' ? 34 : 12));
      const clicks = (Math.sin(t * 2 * Math.PI * 27 * pitch) > 0.85 ? 0.65 : 0);
      sample = (noise * 0.35 + pulse * 0.85 + clicks * 0.35) * Math.exp(-p * 3);
    } else if (kind === 'glitch') {
      const gate = Math.sin(t * (40 + variant * 37)) > 0.1 ? 1 : 0;
      phase += 2 * Math.PI * (130 + ((Math.floor(t * (12 + variant * 5)) * 97) % 1300)) / sampleRate;
      sample = (noise * 0.55 + Math.sin(phase) * 0.38) * gate;
    } else if (kind === 'ui' || kind === 'beep') {
      const f = kind === 'ui' ? (variant % 2 ? 880 : 660) : 330 + variant * 170;
      phase += 2 * Math.PI * f / sampleRate;
      const gate = kind === 'ui' ? (p < 0.15 || (p > 0.25 && p < 0.42) ? 1 : 0) : (Math.sin(p * Math.PI * (2 + variant)) > -0.1 ? 1 : 0);
      sample = (Math.sin(phase) * 0.78 + Math.sin(phase * 2.01) * 0.1) * gate;
    } else if (kind === 'laser') {
      const f = 1500 - 1250 * p * pitch;
      phase += 2 * Math.PI * f / sampleRate;
      sample = Math.sin(phase) * Math.exp(-p * 5) + noise * Math.exp(-p * 10) * 0.18;
    } else if (kind === 'drone') {
      phase += 2 * Math.PI * (42 + variant * 6) / sampleRate;
      phase2 += 2 * Math.PI * (43.5 + variant * 6.3) / sampleRate;
      sample = Math.sin(phase) * 0.35 + Math.sin(phase2) * 0.3 + lowNoise * 0.34;
      sample *= 0.65 + 0.2 * Math.sin(p * Math.PI * 2);
    } else if (kind === 'heartbeat') {
      const beat = Math.pow(Math.max(0, Math.sin(p * Math.PI * 2 * (1.5 + variant * 0.1))), 9);
      phase += 2 * Math.PI * 58 / sampleRate;
      sample = (Math.sin(phase) * 0.7 + beat * 0.35) * (0.65 + 0.2 * Math.sin(p * Math.PI));
    }
    samples[i] = sample * env;
  }
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = peak > 0 ? 0.88 / peak : 1;
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return wavBuffer(samples, sampleRate);
}
async function exportSfx() {
  const root = join(outputRoot, 'sfx-library');
  await mkdir(root, { recursive: true });
  const manifest = { title: 'Kinetix Original Procedural Sound Effects', version: 1, format: 'WAV PCM 16-bit mono 48kHz', total: SFX_FAMILIES.length * 10, assets: [] };
  let index = 0;
  for (let familyIndex = 0; familyIndex < SFX_FAMILIES.length; familyIndex++) {
    const family = SFX_FAMILIES[familyIndex];
    const folder = safe(family[0]);
    await mkdir(join(root, folder), { recursive: true });
    for (let variant = 0; variant < 10; variant++) {
      index++;
      const id = 'sfx-' + String(index).padStart(3, '0');
      const name = family[0] + ' ' + String(variant + 1).padStart(2, '0');
      const path = folder + '/' + id + '.wav';
      if (!smoke) await writeFile(join(root, path), synthSfx(family[1], variant, index));
      else if (index <= 2) await writeFile(join(root, path), synthSfx(family[1], variant, index));
      manifest.assets.push({ id, name, family: family[0], category: family[1], format: 'wav', sampleRate: 48000, channels: 1, bitDepth: 16, durationSeconds: ['drone', 'wind', 'heartbeat'].includes(family[1]) ? 2.8 : 1.65 + variant * 0.14, file: path });
    }
  }
  await writeJson(join(root, 'manifest.json'), manifest);
  await writeText(join(root, 'README.md'), [
    '# Kinetix SFX Library',
    '',
    '- 150 original procedural sound effects across 15 categories.',
    '- WAV PCM, 16-bit, mono, 48 kHz.',
    '- Camera shutter, film transport, whoosh, impact, riser, downlifter, glitch, UI, laser, mechanical and ambience sounds.',
    '- Each sound effect is a separate WAV file with manifest metadata.',
    '',
    'All sounds are algorithmically synthesized for Kinetix; no commercial recordings or copyrighted samples are included.',
    '',
  ].join('\n'));
  process.stdout.write('SFX pack: ' + (smoke ? 2 : index) + ' WAV files generated.\n');
}

// Geometry builders used by the GLB writer.
function boxGeometry() {
  const positions = [], normals = [], indices = [];
  const faces = [
    [[0,0,1], [[-0.5,-0.5,0.5],[0.5,-0.5,0.5],[0.5,0.5,0.5],[-0.5,0.5,0.5]]],
    [[0,0,-1], [[0.5,-0.5,-0.5],[-0.5,-0.5,-0.5],[-0.5,0.5,-0.5],[0.5,0.5,-0.5]]],
    [[1,0,0], [[0.5,-0.5,0.5],[0.5,-0.5,-0.5],[0.5,0.5,-0.5],[0.5,0.5,0.5]]],
    [[-1,0,0], [[-0.5,-0.5,-0.5],[-0.5,-0.5,0.5],[-0.5,0.5,0.5],[-0.5,0.5,-0.5]]],
    [[0,1,0], [[-0.5,0.5,0.5],[0.5,0.5,0.5],[0.5,0.5,-0.5],[-0.5,0.5,-0.5]]],
    [[0,-1,0], [[-0.5,-0.5,-0.5],[0.5,-0.5,-0.5],[0.5,-0.5,0.5],[-0.5,-0.5,0.5]]],
  ];
  for (const face of faces) {
    const start = positions.length / 3;
    for (const p of face[1]) { positions.push(...p); normals.push(...face[0]); }
    indices.push(start, start+1, start+2, start, start+2, start+3);
  }
  return { positions, normals, indices };
}
function sphereGeometry(segments = 12, rings = 8) {
  const positions = [], normals = [], indices = [];
  for (let y = 0; y <= rings; y++) {
    const v = y / rings, phi = v * Math.PI;
    for (let x = 0; x <= segments; x++) {
      const u = x / segments, theta = u * Math.PI * 2;
      const nx = -Math.cos(theta) * Math.sin(phi), ny = Math.cos(phi), nz = Math.sin(theta) * Math.sin(phi);
      positions.push(nx * 0.5, ny * 0.5, nz * 0.5); normals.push(nx, ny, nz);
    }
  }
  for (let y = 0; y < rings; y++) for (let x = 0; x < segments; x++) {
    const a = y * (segments + 1) + x, b = a + segments + 1;
    indices.push(a, b, a+1, b, b+1, a+1);
  }
  return { positions, normals, indices };
}
function cylinderGeometry(top = 0.5, bottom = 0.5, segments = 16) {
  const positions = [], normals = [], indices = [];
  for (let y = 0; y <= 1; y++) {
    const radius = y ? top : bottom;
    for (let i = 0; i <= segments; i++) {
      const angle = i / segments * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
      positions.push(c * radius, y - 0.5, s * radius); normals.push(c, 0, s);
    }
  }
  for (let i = 0; i < segments; i++) {
    const a = i, b = i + segments + 1;
    indices.push(a, a+1, b, a+1, b+1, b);
  }
  return { positions, normals, indices };
}
function torusGeometry(major = 0.36, minor = 0.12, radial = 20, tubular = 8) {
  const positions = [], normals = [], indices = [];
  for (let j = 0; j <= tubular; j++) {
    for (let i = 0; i <= radial; i++) {
      const u = i / radial * Math.PI * 2, v = j / tubular * Math.PI * 2;
      const x = (major + minor * Math.cos(v)) * Math.cos(u);
      const y = minor * Math.sin(v);
      const z = (major + minor * Math.cos(v)) * Math.sin(u);
      const nx = Math.cos(v) * Math.cos(u), ny = Math.sin(v), nz = Math.cos(v) * Math.sin(u);
      positions.push(x, y, z); normals.push(nx, ny, nz);
    }
  }
  for (let j = 0; j < tubular; j++) for (let i = 0; i < radial; i++) {
    const a = j * (radial + 1) + i, b = a + radial + 1;
    indices.push(a, b, a+1, b, b+1, a+1);
  }
  return { positions, normals, indices };
}
function planeGeometry() {
  return { positions: [-0.5,0, -0.5, 0.5,0,-0.5, 0.5,0,0.5, -0.5,0,0.5], normals: [0,1,0,0,1,0,0,1,0,0,1,0], indices: [0,2,1,0,3,2] };
}
function geometryFor(shape) {
  if (shape === 'sphere') return sphereGeometry();
  if (shape === 'cylinder') return cylinderGeometry(0.5, 0.5, 20);
  if (shape === 'cone') return cylinderGeometry(0, 0.5, 20);
  if (shape === 'torus') return torusGeometry();
  if (shape === 'plane') return planeGeometry();
  return boxGeometry();
}
const PALETTES = [
  ['#1D2939','#50657B','#8FB6C9'], ['#20242B','#6D7784','#D6DEE6'],
  ['#33261F','#A76D43','#E4C18A'], ['#143B45','#2A9D8F','#B8E0D2'],
  ['#292342','#6D5BD0','#C8C0FF'], ['#3B202C','#B84D67','#F1B5C5'],
  ['#222D42','#3E79B8','#B5D8F5'], ['#373B3F','#A4A7A9','#E9EAEB'],
];
const FAMILIES = [
  ['Cinema Cameras','camera','Cinema camera body, top handle, lens mount and status display'],
  ['Mirrorless Cameras','camera','Compact mirrorless body, electronic viewfinder and prime lens'],
  ['Action Cameras','camera','Rugged action camera with wide-angle lens and mounting feet'],
  ['Vintage Film Cameras','camera','Mechanical film camera with winding lever and lens barrel'],
  ['Studio Camcorders','camera','Shoulder camcorder with long zoom barrel and top grip'],
  ['Cinema Prime Lenses','lens','Cine lens barrel with focus and iris rings'],
  ['Zoom Lenses','lens','Zoom lens with variable barrel and zoom rings'],
  ['Anamorphic Lenses','lens','Anamorphic cinema lens with wide front element'],
  ['Matte Boxes','rig','Lens matte box with filter trays and flags'],
  ['Follow Focus Units','rig','Manual follow-focus wheel and rail mount'],
  ['Tripods','tripod','Three-leg camera tripod with fluid head'],
  ['Monopods','tripod','Single support pole with camera platform'],
  ['Fluid Heads','rig','Pan-and-tilt fluid head with quick release plate'],
  ['Camera Cages','rig','Camera cage with top handle and side rails'],
  ['Handheld Rigs','rig','Compact handheld camera stabilizing cage'],
  ['Shoulder Rigs','rig','Shoulder pad, rods, handles and camera plate'],
  ['Gimbals','gimbal','Three-axis gimbal frame with motor housings'],
  ['Camera Sliders','slider','Precision camera slider with carriage and feet'],
  ['Jib Cranes','slider','Camera jib arm with weighted counterbalance'],
  ['Teleprompters','monitor','Prompt glass, hood and camera platform'],
  ['On-Camera Monitors','monitor','Camera field monitor with sun hood'],
  ['Field Recorders','audio','Portable audio recorder with controls and display'],
  ['Shotgun Microphones','audio','Directional shotgun microphone and shock mount'],
  ['Wireless Microphones','audio','Wireless transmitter and receiver components'],
  ['Studio Microphones','audio','Large diaphragm studio condenser microphone'],
  ['Studio Headphones','audio','Over-ear studio monitoring headphones'],
  ['Studio Speakers','audio','Nearfield monitor speaker with drivers'],
  ['Audio Mixers','audio','Compact field audio mixer with faders'],
  ['LED Panels','light','Panel light with yoke and diffuser face'],
  ['Softboxes','light','Softbox with front diffuser and stand mount'],
  ['Fresnel Lights','light','Fresnel spotlight with barn doors'],
  ['Ring Lights','light','Circular ring light with mounting bracket'],
  ['Tube Lights','light','Linear RGB tube light with end caps'],
  ['C-Stands','light','Studio C-stand with base, riser and arm'],
  ['Reflectors','light','Foldable circular reflector disc and handle'],
  ['Flags and Scrims','light','Rectangular diffusion flag and frame'],
  ['Clapperboards','prop','Film slate with hinged clapper stick'],
  ['Battery Packs','prop','Camera battery pack with contacts'],
  ['Memory Cards','prop','Compact media card with label panel'],
  ['Quadcopter Drones','drone','Four-rotor aerial camera drone'],
  ['FPV Drones','drone','Compact FPV racing drone with front camera'],
  ['Camera Cars','vehicle','Compact camera vehicle with roof mount'],
  ['Tracking Dollies','vehicle','Studio dolly platform with wheels and camera post'],
  ['Director Chairs','furniture','Folding director chair with arm rests'],
  ['Studio Desks','furniture','Production desk with equipment rack'],
  ['Film Reels','prop','Open-spoke film reel with center hub'],
  ['Film Canisters','prop','Round film can with top lid'],
  ['Light Meters','prop','Handheld incident light meter with sensor dome'],
  ['VR 360 Cameras','camera','Multi-lens 360 capture camera'],
  ['Camera Backpacks','prop','Protective camera backpack with compartments'],
];
function part(shape, position, scale, color, metalness = 0.18, roughness = 0.42, rotation = [0,0,0]) {
  return { shape, position, scale, color, metalness, roughness, rotation };
}
function createAssetParts(type, variant, palette) {
  const [dark, mid, light] = palette;
  const v = variant;
  const k = 0.88 + v * 0.035;
  const parts = [];
  const add = (...args) => parts.push(part(...args));
  if (type === 'camera') {
    add('box',[0,0,0],[1.35*k,0.9*k,0.68*k],dark,0.55);
    add('box',[0,0.05,-0.39],[0.55*k,0.4*k,0.12],mid,0.3);
    add('cylinder',[0.18,0,0.48],[0.54*k,0.54*k,0.5*k],dark,0.82,0.24,[Math.PI/2,0,0]);
    add('cylinder',[0.18,0,0.8],[0.38*k,0.38*k,0.18],light,0.8,0.14,[Math.PI/2,0,0]);
    add('box',[0,0.52,0],[0.42*k,0.16*k,0.3],mid,0.55);
    add('sphere',[-0.5,0.35,-0.1],[0.12,0.12,0.12],light,0.15,0.2);
  } else if (type === 'lens') {
    add('cylinder',[0,0,0],[0.72*k,0.72*k,1.4*k],dark,0.72,0.25,[Math.PI/2,0,0]);
    for (let i=0;i<3;i++) add('torus',[0,0,(-0.4+i*0.4)*k],[0.55*k,0.55*k,0.12],mid,0.8,0.2,[Math.PI/2,0,0]);
    add('cylinder',[0,0,0.76*k],[0.5*k,0.5*k,0.12],light,0.4,0.08,[Math.PI/2,0,0]);
  } else if (type === 'tripod') {
    add('cylinder',[0,0.42,0],[0.14,0.14,0.9],mid,0.7,0.35);
    add('box',[0,0.92,0],[0.55,0.15,0.55],dark,0.75);
    for (let i=0;i<3;i++) {
      const angle=i*Math.PI*2/3;
      add('cylinder',[Math.cos(angle)*0.38,-0.08,Math.sin(angle)*0.38],[0.065,0.065,1.2*k],dark,0.65,0.45,[0,0,angle]);
    }
    add('box',[0,1.2,0],[0.4,0.18,0.32],light,0.55);
  } else if (type === 'rig') {
    add('box',[0,0,0],[1.25*k,0.9*k,0.2],dark,0.8);
    add('cylinder',[0.58,0,0],[0.12,0.12,1.1],mid,0.75,0.34,[0,0,Math.PI/2]);
    add('box',[0,0.52,0],[0.72,0.12,0.4],light,0.6);
    add('torus',[0.58,0,0.68],[0.26,0.26,0.1],mid,0.8,0.25);
  } else if (type === 'gimbal') {
    add('box',[0,-0.3,0],[0.22,0.7,0.22],dark,0.65);
    add('cylinder',[0,0.2,0],[0.12,0.12,0.7],mid,0.8,0.25,[Math.PI/2,0,0]);
    add('torus',[0,0.55,0],[0.45,0.45,0.11],light,0.8,0.23);
    add('box',[0,0.8,0],[0.8,0.45,0.24],dark,0.7);
  } else if (type === 'slider') {
    add('box',[0,0,0],[1.8*k,0.16,0.32],dark,0.7);
    add('box',[0.1,0.2,0],[0.52,0.12,0.48],mid,0.85);
    for (let i=0;i<2;i++) add('cylinder',[-0.7+i*1.4,-0.18,0],[0.12,0.12,0.28],light,0.55,0.45);
  } else if (type === 'monitor') {
    add('box',[0,0,0],[1.2*k,0.82*k,0.15],dark,0.58);
    add('plane',[0,0,0.09],[1.02*k,0.64*k,1],light,0.04,0.2);
    add('box',[0,-0.58,0],[0.22,0.32,0.22],mid,0.55);
  } else if (type === 'audio') {
    add('cylinder',[0,0,0],[0.38*k,0.38*k,1.25*k],dark,0.5,0.42,[Math.PI/2,0,0]);
    add('torus',[0,0,0.55],[0.42*k,0.42*k,0.12],mid,0.7,0.28,[Math.PI/2,0,0]);
    add('sphere',[0,0,0.82],[0.3*k,0.3*k,0.3*k],light,0.25,0.25);
    add('box',[0,-0.62,0],[0.42,0.12,0.3],mid,0.6);
  } else if (type === 'light') {
    add('cylinder',[0,-0.25,0],[0.08,0.08,1.15],dark,0.75);
    add('box',[0,0.48,0],[1.1*k,0.7*k,0.22],mid,0.55);
    add('plane',[0,0.48,0.12],[0.92*k,0.55*k,1],light,0.05,0.2);
    add('torus',[0,-0.85,0],[0.36,0.36,0.08],dark,0.6);
  } else if (type === 'drone') {
    add('box',[0,0,0],[0.64*k,0.26*k,0.56*k],dark,0.58);
    add('sphere',[0,-0.12,0.36],[0.2,0.2,0.2],light,0.45,0.18);
    for (let i=0;i<4;i++) {
      const x=(i%2?1:-1)*0.75, z=(i<2?1:-1)*0.65;
      add('cylinder',[x*0.55,0,z*0.55],[0.08,0.08,0.7],mid,0.7,0.35,[0,0,Math.atan2(x,z)]);
      add('torus',[x,0.08,z],[0.34,0.34,0.04],light,0.65,0.24);
    }
  } else if (type === 'vehicle') {
    add('box',[0,0,0],[1.8*k,0.6*k,0.92*k],dark,0.55);
    add('box',[0,0.48,-0.08],[0.95*k,0.45*k,0.72*k],mid,0.42);
    for (let i=0;i<4;i++) add('cylinder',[(i%2?0.72:-0.72),-0.33,(i<2?0.5:-0.5)],[0.28,0.28,0.16],dark,0.2,0.82,[0,0,Math.PI/2]);
    add('box',[0,0.78,0],[0.45,0.12,0.32],light,0.7);
  } else if (type === 'furniture') {
    add('box',[0,0.45,0],[1.2*k,0.14,1.0*k],mid,0.12,0.62);
    add('box',[0,1.0,-0.4],[1.15*k,0.9*k,0.14],dark,0.1,0.7);
    for (let i=0;i<4;i++) add('cylinder',[(i%2?0.48:-0.48),-0.1,(i<2?0.38:-0.38)],[0.07,0.07,0.9],dark,0.3,0.55);
  } else if (type === 'prop') {
    add('cylinder',[0,0,0],[0.72*k,0.72*k,0.42*k],mid,0.58,0.48);
    add('torus',[0,0,0.24*k],[0.3*k,0.3*k,0.08],light,0.7,0.24);
    add('box',[0,0.3,0],[0.8*k,0.16,0.68*k],dark,0.45);
  }
  return parts;
}
function quatFromEuler([x,y,z]) {
  const c1=Math.cos(x/2),c2=Math.cos(y/2),c3=Math.cos(z/2);
  const s1=Math.sin(x/2),s2=Math.sin(y/2),s3=Math.sin(z/2);
  return [s1*c2*c3+c1*s2*s3,c1*s2*c3-s1*c2*s3,c1*c2*s3+s1*s2*c3,c1*c2*c3-s1*s2*s3];
}
function createGlb(name, id, category, description, parts) {
  const binChunks=[], bufferViews=[], accessors=[], meshes=[], nodes=[], materials=[];
  let byteOffset=0;
  const padBuffer=(buffer)=>{ const pad=(4-(buffer.length%4))%4; return pad ? Buffer.concat([buffer,Buffer.alloc(pad)]) : buffer; };
  const append=(buffer,target)=> {
    const aligned=padBuffer(buffer);
    const view={buffer:0,byteOffset,byteLength:buffer.length};
    if(target) view.target=target;
    const index=bufferViews.push(view)-1;
    binChunks.push(aligned); byteOffset+=aligned.length;
    return index;
  };
  const geoCache=new Map();
  for(let i=0;i<parts.length;i++){
    const p=parts[i], key=p.shape;
    let geo=geoCache.get(key);
    if(!geo){geo=geometryFor(key);geoCache.set(key,geo);}
    const posBuffer=Buffer.alloc(geo.positions.length*4), normBuffer=Buffer.alloc(geo.normals.length*4);
    geo.positions.forEach((v,j)=>posBuffer.writeFloatLE(v,j*4));
    geo.normals.forEach((v,j)=>normBuffer.writeFloatLE(v,j*4));
    const maxIndex=Math.max(...geo.indices);
    const IndexArray=maxIndex<65536?Uint16Array:Uint32Array;
    const indexBuffer=Buffer.alloc(geo.indices.length*(maxIndex<65536?2:4));
    geo.indices.forEach((v,j)=>maxIndex<65536?indexBuffer.writeUInt16LE(v,j*2):indexBuffer.writeUInt32LE(v,j*4));
    const posView=append(posBuffer,34962), normView=append(normBuffer,34962), indexView=append(indexBuffer,34963);
    const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
    for(let j=0;j<geo.positions.length;j+=3) for(let c=0;c<3;c++){min[c]=Math.min(min[c],geo.positions[j+c]);max[c]=Math.max(max[c],geo.positions[j+c]);}
    const posAccessor=accessors.push({bufferView:posView,componentType:5126,count:geo.positions.length/3,type:'VEC3',min,max})-1;
    const normAccessor=accessors.push({bufferView:normView,componentType:5126,count:geo.normals.length/3,type:'VEC3'})-1;
    const idxAccessor=accessors.push({bufferView:indexView,componentType:maxIndex<65536?5123:5125,count:geo.indices.length,type:'SCALAR',min:[0],max:[maxIndex]})-1;
    const hex=p.color.replace('#','');
    const base=[0,2,4].map(start=>parseInt(hex.slice(start,start+2),16)/255);
    const materialIndex=materials.push({
      name:'Kinetix Material '+(i+1),
      pbrMetallicRoughness:{baseColorFactor:[...base,1],metallicFactor:p.metalness,roughnessFactor:p.roughness},
      doubleSided:false,
    })-1;
    const meshIndex=meshes.push({name:name+' Part '+(i+1),primitives:[{attributes:{POSITION:posAccessor,NORMAL:normAccessor},indices:idxAccessor,material:materialIndex,mode:4}]})-1;
    nodes.push({name:name+' Part '+(i+1),mesh:meshIndex,translation:p.position,rotation:quatFromEuler(p.rotation),scale:p.scale});
  }
  const bin=Buffer.concat(binChunks);
  const json={
    asset:{version:'2.0',generator:'Kinetix Asset Builder',copyright:'Original procedural Kinetix geometry'},
    scene:0,scenes:[{name:name,nodes:nodes.map((_,i)=>i)}],
    nodes,meshes,materials,accessors,bufferViews,buffers:[{byteLength:bin.length}],
    extras:{id,category,description,source:'procedural-original'},
  };
  const rawJson=Buffer.from(JSON.stringify(json),'utf8');
  const jsonPadding=(4-(rawJson.length%4))%4;
  const jsonBytes=jsonPadding?Buffer.concat([rawJson,Buffer.alloc(jsonPadding,0x20)]):rawJson;
  const binBytes=padBuffer(bin);
  const totalLength=12+8+jsonBytes.length+8+binBytes.length;
  const header=Buffer.alloc(12);header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(totalLength,8);
  const jsonHeader=Buffer.alloc(8);jsonHeader.writeUInt32LE(jsonBytes.length,0);jsonHeader.writeUInt32LE(0x4e4f534a,4);
  const binHeader=Buffer.alloc(8);binHeader.writeUInt32LE(binBytes.length,0);binHeader.writeUInt32LE(0x004e4942,4);
  return Buffer.concat([header,jsonHeader,jsonBytes,binHeader,binBytes]);
}
async function export3d() {
  const root=join(outputRoot,'3d-assets');
  await mkdir(root,{recursive:true});
  const manifest={title:'Kinetix 500 Original 3D Asset Collection',version:1,format:'glTF 2.0 Binary (.glb)',total:500,units:'meters',assets:[]};
  assert(FAMILIES.length===50,'Expected 50 3D asset families, found '+FAMILIES.length+'.');
  const familyLimit=smoke?1:FAMILIES.length;
  let total=0;
  for(let f=0;f<familyLimit;f++){
    const family=FAMILIES[f];
    const familyFolder=safe(family[0]);
    await mkdir(join(root,familyFolder),{recursive:true});
    for(let variant=0;variant<(smoke?1:10);variant++){
      total++;
      const id='kx3d-'+String(total).padStart(4,'0');
      const palette=PALETTES[(f+variant)%PALETTES.length];
      const parts=createAssetParts(family[1],variant,palette);
      assert(parts.length>=3,'3D asset recipe produced too few parts: '+family[0]);
      const filename=id+'-'+safe(family[0])+'.glb';
      const glb=createGlb(family[0]+' '+String(variant+1).padStart(2,'0'),id,family[0],family[2],parts);
      assert(glb.readUInt32LE(0)===0x46546c67 && glb.readUInt32LE(4)===2 && glb.readUInt32LE(8)===glb.length,'Invalid GLB header for '+id);
      const jsonLength=glb.readUInt32LE(12);
      const jsonType=glb.readUInt32LE(16);
      assert(jsonType===0x4e4f534a,'Missing GLB JSON chunk for '+id);
      const gltf=JSON.parse(glb.toString('utf8',20,20+jsonLength).trim());
      assert(gltf.asset.version==='2.0' && gltf.meshes.length===parts.length,'GLB content validation failed for '+id);
      await writeFile(join(root,familyFolder,filename),glb);
      manifest.assets.push({id,name:family[0]+' '+String(variant+1).padStart(2,'0'),category:family[0],description:family[2],format:'glb',file:familyFolder+'/'+filename,meshParts:parts.length,source:'procedural-original',license:'Kinetix original procedural asset'});
      if(total%50===0)process.stdout.write('Exported '+total+'/500 GLB assets\n');
    }
  }
  assert(smoke?manifest.assets.length===1:manifest.assets.length===500,'3D asset count validation failed: '+manifest.assets.length);
  manifest.total=manifest.assets.length;
  manifest.targetTotal=500;
  await writeJson(join(root,'manifest.json'),manifest);
  await writeText(join(root,'README.md'),[
    '# Kinetix 3D Asset Collection',
    '',
    '- 500 original procedural 3D models in glTF 2.0 Binary (.glb) format.',
    '- 50 production and camera departments with 10 variants each.',
    '- Includes camera bodies, cinema lenses, tripods, cages, gimbals, sliders, cranes, monitors, recorders, microphones, lighting, grip equipment, drones, dollies, props and studio items.',
    '- Each GLB contains independent mesh parts, normals, transforms and PBR metallic-roughness materials.',
    '- Includes manifest.json with names, descriptions, mesh counts and file paths.',
    '',
    'Models are original procedural low-poly/base-mesh assets and are intended as editable starting assets, not scanned photogrammetry or detailed manufacturer replicas.',
    '',
  ].join('\n'));
  process.stdout.write('3D pack: '+total+' GLB models generated.\n');
}

async function main(){
  assert(['camera','sfx','3d-assets','all'].includes(pack),'--pack must be camera, sfx, 3d-assets or all.');
  await rm(outputRoot,{recursive:true,force:true});
  await mkdir(outputRoot,{recursive:true});
  if(pack==='camera'||pack==='all')await exportCamera();
  if(pack==='sfx'||pack==='all')await exportSfx();
  if(pack==='3d-assets'||pack==='all')await export3d();
}
main().catch(error=>{console.error(error);process.exitCode=1;});
