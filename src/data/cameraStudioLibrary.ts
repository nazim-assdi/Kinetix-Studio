export type CameraPresetKeyframe = {
  time: number;
  position: [number, number, number];
  rotationDegrees: [number, number, number];
  focalLengthMm: number;
};

export type CameraStudioPreset = {
  id: string;
  name: string;
  category: 'Camera Move' | 'Camera Shot' | 'Camera Transition' | 'Camera Effect' | 'Camera Rig';
  description: string;
  duration?: number;
  easing?: [number, number, number, number];
  keyframes?: CameraPresetKeyframe[];
  focalLengthMm?: number;
  aperture?: number;
  framing?: string;
  parameters?: Record<string, number | string | boolean>;
  effectId?: string;
  soundCue?: string;
};

const VARIANTS = ['subtle', 'balanced', 'dynamic', 'aggressive'] as const;
const EASINGS: Record<typeof VARIANTS[number], [number, number, number, number]> = {
  subtle: [0.42, 0, 0.58, 1],
  balanced: [0.25, 0.1, 0.25, 1],
  dynamic: [0.18, 0.82, 0.22, 1],
  aggressive: [0.08, 0.94, 0.16, 1],
};

const MOVE_DEFINITIONS = [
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
] as const;

const SHOT_DEFINITIONS = [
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
] as const;

const TRANSITION_DEFINITIONS = [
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
] as const;

const EFFECT_DEFINITIONS = [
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
] as const;

const RIG_DEFINITIONS = [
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
] as const;

function createMoves(): CameraStudioPreset[] {
  return MOVE_DEFINITIONS.flatMap(([moveId, label, description]) =>
    VARIANTS.map((variant, index) => {
      const intensity = [0.45, 1, 1.65, 2.4][index];
      const duration = [5, 4, 3, 2.2][index];
      const distance = 0.65 * intensity;
      const yaw = 7 * intensity;
      const pitch = 4 * intensity;
      let position: [number, number, number] = [0, 0, 0];
      let rotationDegrees: [number, number, number] = [0, 0, 0];
      let focalLengthMm = 50;
      if (moveId === 'dolly-push' || moveId === 'parallax') position = [0, 0, -distance * 3];
      else if (moveId === 'dolly-pull') position = [0, 0, distance * 3];
      else if (moveId === 'truck-left' || moveId === 'truck-right') position = [moveId === 'truck-left' ? -distance * 3 : distance * 3, 0, 0];
      else if (moveId.includes('pedestal') || moveId.includes('crane')) position = [0, (moveId.endsWith('up') ? 1 : -1) * distance * 3, 0];
      else if (moveId.includes('orbit') || moveId.includes('arc') || moveId.includes('pan')) rotationDegrees = [0, (moveId.endsWith('left') ? 1 : -1) * yaw * 2, 0];
      else if (moveId.includes('tilt')) rotationDegrees = [(moveId.endsWith('up') ? -1 : 1) * pitch * 2, 0, 0];
      else if (moveId === 'zoom-in') focalLengthMm = 50 + 24 * intensity;
      else if (moveId === 'zoom-out') focalLengthMm = Math.max(18, 50 - 18 * intensity);
      else if (moveId === 'handheld') rotationDegrees = [pitch * 0.8, yaw * 0.8, 0];
      return {
        id: moveId + '-' + variant,
        name: label + ' - ' + variant,
        category: 'Camera Move',
        description,
        duration,
        easing: EASINGS[variant],
        focalLengthMm: 50,
        keyframes: [
          { time: 0, position: [0, 0, 0], rotationDegrees: [0, 0, 0], focalLengthMm: 50 },
          { time: duration, position, rotationDegrees, focalLengthMm },
        ],
      };
    })
  );
}

function createShots(): CameraStudioPreset[] {
  return SHOT_DEFINITIONS.flatMap(([id, name, focalLength, framing], index) =>
    [0, 1].map((tight) => ({
      id: id + (tight ? '-tight' : '-standard'),
      name: name + (tight ? ' - Tight' : ' - Standard'),
      category: 'Camera Shot' as const,
      description: 'Camera coverage setup: ' + framing,
      focalLengthMm: focalLength * (tight ? 1.25 : 1),
      aperture: tight ? 2 : 2.8,
      framing,
      parameters: { focusDistanceM: [1.2, 2.5, 5, 10][index % 4], sensor: 'full-frame', titleSafe: 0.8, actionSafe: 0.9 },
    }))
  );
}

function createTransitions(): CameraStudioPreset[] {
  return TRANSITION_DEFINITIONS.flatMap(([id, name, description]) =>
    VARIANTS.map((variant, index) => ({
      id: id + '-' + variant,
      name: name + ' - ' + variant,
      category: 'Camera Transition' as const,
      description,
      duration: [0.35, 0.6, 0.9, 1.25][index],
      easing: EASINGS[variant],
      soundCue: id.includes('flash') ? 'camera-shutter' : id.includes('whip') ? 'whoosh' : 'transition-hit',
      keyframes: [
        { time: 0, position: [0, 0, 0], rotationDegrees: [0, 0, 0], focalLengthMm: 50 },
        { time: [0.35, 0.6, 0.9, 1.25][index] * 0.45, position: [0, 0, -0.1 - index * 0.1], rotationDegrees: [id.includes('tilt') ? -24 : 0, id.includes('whip') || id.includes('orbit') ? 42 + index * 12 : 0, id.includes('roll') ? 70 + index * 35 : 0], focalLengthMm: id.includes('zoom') ? 50 + index * 28 : 50 },
        { time: [0.35, 0.6, 0.9, 1.25][index], position: [0, 0, 0], rotationDegrees: [0, 0, 0], focalLengthMm: 50 },
      ],
    }))
  );
}

function createEffects(): CameraStudioPreset[] {
  return EFFECT_DEFINITIONS.flatMap(([id, name, description], index) =>
    VARIANTS.map((variant, indexVariant) => ({
      id: id + '-' + variant,
      name: name + ' - ' + variant,
      category: 'Camera Effect' as const,
      description,
      effectId: id,
      parameters: {
        amount: [0.2, 0.5, 0.8, 1][indexVariant],
        frequencyHz: 1.2 + indexVariant * 2.1,
        shutterAngle: 90 + indexVariant * 45,
        focusDistanceM: 1.5 + (index % 4) * 2,
        aperture: [1.4, 2.8, 5.6, 11][indexVariant],
        chromaticPixels: indexVariant * 1.5,
        vignette: indexVariant * 0.16,
      },
    }))
  );
}

function createRigs(): CameraStudioPreset[] {
  return RIG_DEFINITIONS.map(([id, name, description], index) => ({
    id,
    name,
    category: 'Camera Rig',
    description,
    parameters: {
      mount: ['tripod', 'shoulder', 'gimbal', 'drone', 'slider', 'jib'][index % 6],
      stabilization: index % 3 === 0 ? 'mechanical' : index % 3 === 1 ? 'electronic' : 'operator',
      payloadKg: 2.5 + (index % 5) * 1.2,
      sensor: 'full-frame',
    },
  }));
}

export const CAMERA_MOVE_PRESETS = createMoves();
export const CAMERA_SHOT_PRESETS = createShots();
export const CAMERA_TRANSITION_PRESETS = createTransitions();
export const CAMERA_EFFECT_PRESETS = createEffects();
export const CAMERA_RIG_PRESETS = createRigs();
export const CAMERA_STUDIO_PRESETS = [
  ...CAMERA_MOVE_PRESETS,
  ...CAMERA_SHOT_PRESETS,
  ...CAMERA_TRANSITION_PRESETS,
  ...CAMERA_EFFECT_PRESETS,
  ...CAMERA_RIG_PRESETS,
] as const;

export function getCameraStudioPresets(category: CameraStudioPreset['category']): CameraStudioPreset[] {
  return CAMERA_STUDIO_PRESETS.filter((preset) => preset.category === category);
}

export function getCameraStudioCounts() {
  return {
    moves: CAMERA_MOVE_PRESETS.length,
    shots: CAMERA_SHOT_PRESETS.length,
    transitions: CAMERA_TRANSITION_PRESETS.length,
    effects: CAMERA_EFFECT_PRESETS.length,
    rigs: CAMERA_RIG_PRESETS.length,
    total: CAMERA_STUDIO_PRESETS.length,
  };
}
