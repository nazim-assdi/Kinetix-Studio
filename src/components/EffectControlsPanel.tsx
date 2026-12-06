import React from 'react';
import {
  Clock,
  Diamond,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Eye,
  EyeOff,
  Sliders,
  Plus,
  RotateCcw,
  Box,
  Activity,
  GripVertical,
  Zap,
  Snowflake,
  FunctionSquare,
  ArrowUp,
  ArrowDown,
  Route,
  Upload,
} from 'lucide-react';
import { getOpenTypeFontName } from '../engine/opentypeTextGeometry';
import {
  AnimatableProperty,
  BlendMode,
  EffectType,
  EffectItem,
  GradientFill,
  LayerMask,
  MotionPathData,
  TextAnimatorPreset,
  TimelineClip,
  TrackMatteMode,
  SpeedRampPoint,
  RotoBrushData,
} from '../types/editor';
import { evaluateClipMask, evaluateClipTransform, playbackRateToSpeedDurationPercent, speedDurationPercentToPlaybackRate } from '../engine/keyframes';
import { evaluateEffectParamValue } from '../engine/effectKeyframes';
import { EFFECT_LIBRARY } from '../engine/timelineOps';
import { EXPRESSION_TEMPLATES } from '../engine/expressions';
import { LEGACY_TEXT_ANIMATORS, TEXT_ANIMATORS } from '../data/textAnimators';
import { RgbColorControl } from './RgbColorControl';
import { TEXT_DESIGNS } from '../data/textDesigns';

const FALLBACK_SYSTEM_FONTS = [
  'Arial', 'Arial Black', 'Arial Narrow', 'Aptos', 'Calibri', 'Cambria', 'Candara',
  'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Inter',
  'Montserrat', 'Nirmala UI', 'Noto Sans Bengali', 'Noto Serif Bengali',
  'Plus Jakarta Sans', 'Roboto', 'Segoe UI', 'SolaimanLipi', 'Kalpurush',
  'Siyam Rupali', 'Nikosh', 'SutonnyMJ', 'Tahoma', 'Times New Roman',
  'Trebuchet MS', 'Verdana',
];
const TEXT_DESIGN_CATEGORIES = Array.from(new Set(TEXT_DESIGNS.map((preset) => preset.category)));

type LayerKeyframeDeleteTarget =
  | { kind: 'property'; property: AnimatableProperty; keyframeId: string }
  | { kind: 'effect'; effectId: string; paramKey: string; keyframeId: string };

type LayerKeyframeMoveTarget =
  | { kind: 'property'; property: AnimatableProperty; keyframeId: string }
  | { kind: 'effect'; effectId: string; paramKey: string; keyframeId: string };

type LayerKeyframePaneRow =
  | { id: string; label: string; kind: 'property'; property: AnimatableProperty; frames: { id: string; time: number; value: number }[] }
  | { id: string; label: string; kind: 'effect'; effectId: string; paramKey: string; frames: { id: string; time: number; value: number }[] };

const getLayerKeyframeSelectionId = (rowId: string, keyframeId: string) => `${rowId}::${keyframeId}`;

interface EffectControlsPanelProps {
  selectedClip: TimelineClip | null;
  allClips: TimelineClip[];
  playheadTime: number;
  onSeek: (time: number) => void;
  onRequestFocus?: () => void;
  onDeleteLayerKeyframes: (clipId: string, targets: LayerKeyframeDeleteTarget[]) => void;
  onMoveLayerKeyframe?: (clipId: string, target: LayerKeyframeMoveTarget, time: number, recordHistory?: boolean) => void;
  onUpdateProperty: (
    clipId: string,
    prop: AnimatableProperty,
    value: number
  ) => void;
  onUpdateExpression: (
    clipId: string,
    prop: AnimatableProperty,
    expr: string | null
  ) => void;
  onToggleStopwatch: (clipId: string, prop: AnimatableProperty) => void;
  onToggleKeyframeAtPlayhead: (clipId: string, prop: AnimatableProperty) => void;
  onToggle3D: (clipId: string) => void;
  onSetParent: (clipId: string, parentId: string | null) => void;
  onResetTransform: (clipId: string) => void;
  onUpdateBlendMode: (clipId: string, mode: BlendMode) => void;
  onUpdateTrackMatte: (clipId: string, mode: TrackMatteMode, sourceClipId?: string | null) => void;
  onUpdateSpeed: (clipId: string, patch: { speed?: number; reversed?: boolean }) => void;
  onUpdateSpeedRamp: (clipId: string, points: SpeedRampPoint[]) => void;
  onFreezeFrame: (clipId: string) => void;
  onRippleDeleteClip: (clipId: string) => void;
  onUpdateTextProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['textProps']>>
  ) => void;
  onUpdateShapeProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['shapeProps']>>
  ) => void;
  onUpdatePathProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['pathProps']>>
  ) => void;
  onUpdateSolidProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['solidProps']>>
  ) => void;
  onUpdateCameraProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['cameraProps']>>
  ) => void;
  onUpdateLightProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['lightProps']>>
  ) => void;
  onUpdateParticleProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['particleProps']>>
  ) => void;
  onUpdateVisualizerProps: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['visualizerProps']>>
  ) => void;
  onUpdateAudioProps: (
    clipId: string,
    patch: {
      volume?: number;
      fadeIn?: number;
      fadeOut?: number;
      noiseReduction?: number;
      isVoiceover?: boolean;
      duckingEnabled?: boolean;
      duckingAmount?: number;
    }
  ) => void;
  onToggleEffect: (clipId: string, effectId: string) => void;
  onUpdateEffectParam: (
    clipId: string,
    effectId: string,
    paramKey: string,
    value: number
  ) => void;
  onUpdateEffectRange?: (clipId: string, effectId: string, startTime: number, endTime: number) => void;
  onToggleEffectParamKeyframing: (clipId: string, effectId: string, paramKey: string) => void;
  onToggleEffectParamKeyframeAtPlayhead: (clipId: string, effectId: string, paramKey: string) => void;
  onRemoveEffect: (clipId: string, effectId: string) => void;
  onMoveEffect: (clipId: string, effectId: string, direction: 'up' | 'down') => void;
  onResetEffect: (clipId: string, effectId: string) => void;
  onResetEffectParam: (clipId: string, effectId: string, paramKey: string) => void;
  onUpdateMask: (clipId: string, mask: LayerMask) => void;
  onClearRotoBrush?: (clipId: string) => void;
  onUpdateRotoBrush?: (clipId: string, patch: Partial<Pick<RotoBrushData, 'feather' | 'choke' | 'edgeContrast'>>) => void;
  onPropagateRotoBrush?: (clipId: string, onProgress: (value: number) => void) => Promise<number>;
  onApplyMotionPath?: (targetClipId: string, sourcePathClipId: string) => void;
  onClearMotionPath?: (targetClipId: string) => void;
  onSetMotionPathAutoOrient?: (targetClipId: string, enabled: boolean) => void;
  onOpenGraphEditor: () => void;
  onDeleteClip: (clipId: string) => void;
  panelWidth?: number;
  onSwapDockPanels?: () => void;
}

interface ScrubbyNumberInputProps {
  value: number; step: number;
  unit?: string; ariaLabel: string; onChange: (value: number) => void; className?: string;
}

/** Number fields accept unrestricted numeric values and can be edited or scrubbed by dragging. */
const ScrubbyNumberInput: React.FC<ScrubbyNumberInputProps> = ({ value, step, unit = '', ariaLabel, onChange, className }) => {
  const pointer = React.useRef<{ id: number; startX: number; startValue: number; scrubbing: boolean } | null>(null);
  const roundToStep = (next: number, increment: number) => {
    const precision = Math.min(8, (String(increment).split('.')[1] ?? '').length);
    return Number.isFinite(next) && Math.abs(next) < 1e21 ? Number(next.toFixed(precision)) : next;
  };
  const finishScrub = (event: React.PointerEvent<HTMLInputElement>) => {
    if (pointer.current?.id !== event.pointerId) return;
    pointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return <div className="inline-flex items-center gap-1">
    <input type="number" aria-label={ariaLabel} aria-valuetext={`${value}${unit}`} step={step}
      value={value} title={`Drag left/right to scrub ${unit || 'value'} · Shift: fine · Alt: fast`}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      pointer.current = { id: event.pointerId, startX: event.clientX, startValue: value, scrubbing: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      const drag = pointer.current;
      if (!drag || drag.id !== event.pointerId) return;
      const delta = event.clientX - drag.startX;
      if (!drag.scrubbing && Math.abs(delta) < 2) return;
      drag.scrubbing = true;
      event.preventDefault();
      const multiplier = event.shiftKey ? 0.1 : event.altKey ? 10 : 1;
      const increment = Math.max(0.000001, step * multiplier);
      const next = drag.startValue + delta * increment;
      if (Number.isFinite(next)) onChange(roundToStep(next, increment));
    }}
    onPointerUp={finishScrub} onPointerCancel={finishScrub}
    onDoubleClick={(event) => { pointer.current = null; event.currentTarget.focus(); }}
    onKeyDown={(event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const increment = event.shiftKey ? step * 0.1 : event.altKey ? step * 10 : step;
      const next = value + (event.key === 'ArrowRight' ? 1 : -1) * increment;
      if (Number.isFinite(next)) onChange(roundToStep(next, increment));
    }}
    onChange={(event) => {
      const next = Number(event.target.value);
      if (event.target.value !== '' && Number.isFinite(next)) onChange(next);
    }}
      className={className} style={{ touchAction: 'none' }} />
    {unit && <span className="shrink-0 text-[9px] font-mono-tabular text-[#6C8DB8]">{unit}</span>}
  </div>;
};

interface GradientEditorProps {
  label: string;
  value?: GradientFill;
  fallbackStart: string;
  fallbackEnd: string;
  onChange: (value: GradientFill | undefined) => void;
}

const GradientEditor: React.FC<GradientEditorProps> = ({ label, value, fallbackStart, fallbackEnd, onChange }) => {
  const gradient: GradientFill = value ?? {
    type: 'linear',
    angle: 0,
    stops: [{ offset: 0, color: fallbackStart, opacity: 1 }, { offset: 1, color: fallbackEnd, opacity: 1 }],
  };
  const stops = [...(gradient.stops.length >= 2 ? gradient.stops : [
    { offset: 0, color: fallbackStart, opacity: 1 },
    { offset: 1, color: fallbackEnd, opacity: 1 },
  ])].sort((a, b) => a.offset - b.offset);

  const updateStop = (index: number, patch: Partial<GradientFill['stops'][number]>) => {
    const next = stops.map((stop, stopIndex) => stopIndex === index
      ? { ...stop, ...patch, offset: Math.max(0, Math.min(1, patch.offset ?? stop.offset)), opacity: Math.max(0, Math.min(1, patch.opacity ?? stop.opacity ?? 1)) }
      : stop);
    onChange({ ...gradient, stops: next });
  };

  const addStop = () => {
    if (stops.length >= 8) return;
    let largestGap = -1;
    let offset = 0.5;
    let color = fallbackStart;
    for (let index = 0; index < stops.length - 1; index++) {
      const gap = stops[index + 1].offset - stops[index].offset;
      if (gap > largestGap) {
        largestGap = gap;
        offset = (stops[index].offset + stops[index + 1].offset) / 2;
        color = stops[index].color;
      }
    }
    onChange({ ...gradient, stops: [...stops, { offset, color, opacity: 1 }].sort((a, b) => a.offset - b.offset) });
  };

  const previewColor = (color: string, opacity: number) => {
    const hex = color.trim().match(/^#([0-9a-f]{6})$/i)?.[1] ?? color.trim().match(/^#([0-9a-f]{3})$/i)?.[1]?.split('').map((part) => part + part).join('');
    if (hex) {
      const channels = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
      return opacity >= 0.999 ? color : `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${opacity})`;
    }
    const rgba = color.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
    if (rgba) return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${Math.max(0, Math.min(1, Number(rgba[4] ?? 1) * opacity))})`;
    return color;
  };
  const previewStops = stops.map((stop) => `${previewColor(stop.color, stop.opacity ?? 1)} ${Math.round(stop.offset * 100)}%`).join(', ');
  const preview = gradient.type === 'radial'
    ? `radial-gradient(circle, ${previewStops})`
    : `linear-gradient(${gradient.angle}deg, ${previewStops})`;

  return (
    <div className="rounded border border-[#303744] bg-[#11151C] p-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold text-[#C8D5E6]">{label}</span>
        <button type="button" onClick={() => onChange(value ? undefined : gradient)}
          className={`rounded px-2 py-1 text-[9px] font-semibold ${value ? 'bg-[#3B294E] text-[#D9C4FF]' : 'bg-[#193A35] text-[#9FE6D3]'}`}>
          {value ? 'Use Solid' : 'Use Gradient'}
        </button>
      </div>
      {value && (
        <>
          <div className="h-7 rounded border border-[#3B4657]" style={{ background: preview }} aria-label="Gradient preview" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[9px] text-[#8794A6]">{stops.length} colour stops · drag sliders to tune the blend</span>
            <button type="button" onClick={addStop} disabled={stops.length >= 8}
              className="rounded border border-[#36557C] bg-[#17283B] px-2 py-1 text-[9px] font-semibold text-[#BFD8F6] disabled:opacity-40">+ Add Stop</button>
          </div>
          <div className="space-y-2">
            {stops.map((stop, index) => (
              <div key={index} className="rounded border border-[#2D3847] bg-[#0E141C] p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] font-semibold text-[#B9C8DA]">Stop {index + 1}</span>
                  <span className="font-mono text-[9px] text-[#8DA6C4]">{Math.round(stop.offset * 100)}%</span>
                  {stops.length > 2 && (
                    <button type="button" onClick={() => onChange({ ...gradient, stops: stops.filter((_, stopIndex) => stopIndex !== index) })}
                      aria-label={`Remove gradient stop ${index + 1}`}
                      className="rounded px-1.5 py-0.5 text-[9px] text-[#E59AA3] hover:bg-[#352027]">Remove</button>
                  )}
                </div>
                <div className="mt-1 grid grid-cols-[auto_1fr] items-center gap-2">
                  <input type="color" aria-label={`Gradient stop ${index + 1} color`} value={stop.color}
                    onChange={(event) => updateStop(index, { color: event.target.value.toUpperCase() })}
                    className="h-7 w-9 cursor-pointer rounded border border-[#3B4657] bg-transparent" />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[8px] text-[#8393A8]">Position
                      <input type="range" min={0} max={100} step={1} value={Math.round(stop.offset * 100)}
                        onChange={(event) => updateStop(index, { offset: Number(event.target.value) / 100 })}
                        className="mt-1 w-full accent-[#60A5FA]" />
                    </label>
                    <label className="text-[8px] text-[#8393A8]">Opacity · {Math.round((stop.opacity ?? 1) * 100)}%
                      <input type="range" min={0} max={100} step={1} value={Math.round((stop.opacity ?? 1) * 100)}
                        onChange={(event) => updateStop(index, { opacity: Number(event.target.value) / 100 })}
                        className="mt-1 w-full accent-[#8B5CF6]" />
                    </label>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 items-end">
            <label className="text-[9px] text-[#8794A6]">Gradient Type
              <select value={gradient.type} onChange={(event) => onChange({ ...gradient, type: event.target.value as GradientFill['type'] })}
                className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 text-[10px] text-white">
                <option value="linear">Linear</option><option value="radial">Radial</option>
              </select>
            </label>
            {gradient.type === 'linear' && <label className="text-[9px] text-[#8794A6]">Angle · {gradient.angle}°
              <ScrubbyNumberInput ariaLabel={`${label} angle`} step={1} unit="°" value={gradient.angle}
                onChange={(angle) => onChange({ ...gradient, angle })}
                className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
            </label>}
          </div>
        </>
      )}
    </div>
  );
};

const BASE_ROWS: {
  prop: AnimatableProperty;
  label: string;
  step: number;
  unit: string;
  only3D?: boolean;
  onlyShape?: boolean;
}[] = [
  { prop: 'x', label: 'Position X', step: 1, unit: 'px' },
  { prop: 'y', label: 'Position Y', step: 1, unit: 'px' },
  { prop: 'z', label: 'Position Z (Depth)', step: 1, unit: 'px', only3D: true },
  { prop: 'anchorX', label: 'Anchor Point X', step: 1, unit: 'px' },
  { prop: 'anchorY', label: 'Anchor Point Y', step: 1, unit: 'px' },
  { prop: 'scale', label: 'Scale', step: 1, unit: '%' },
  { prop: 'rotationX', label: 'X Rotation', step: 1, unit: '°', only3D: true },
  { prop: 'rotationY', label: 'Y Rotation', step: 1, unit: '°', only3D: true },
  { prop: 'rotation', label: 'Z Rotation', step: 1, unit: '°' },
  { prop: 'opacity', label: 'Opacity', step: 1, unit: '%' },
  { prop: 'shapeWidth', label: 'Shape Width', step: 1, unit: 'px', onlyShape: true },
  { prop: 'shapeHeight', label: 'Shape Height', step: 1, unit: 'px', onlyShape: true },
];


export const THREE_D_EFFECT_GROUPS: {
  category: string;
  items: { name: string; status: 'Available' | 'Limited' | 'Not available'; detail: string }[];
}[] = [
  {
    category: 'Physics & Simulation',
    items: [
      { name: 'Rigid Body Simulation', status: 'Limited', detail: 'Rapier-based rigid bodies with basic collision shapes and scene playback.' },
      { name: 'Soft Body & Cloth', status: 'Limited', detail: 'Cloth uses a Verlet constraint system with structural, shear and bend links, pinned edges, self-collision broad phase and AABB contacts. The separate corotational tetrahedral FEM soft body is available below; cloth still uses PBD rather than FEM fabric elements.' },
      { name: 'Corotational Tetrahedral FEM Soft Body', status: 'Limited', detail: 'Closed starter meshes are tetrahedralised and solved with corotational linear elasticity, polar rotation removal, Lamé material parameters, lumped nodal mass, adaptive explicit substeps, floor contact and AABB collision. It is a genuine volumetric FEM solver, but does not yet include an implicit Newton/Krylov solver, fracture, plasticity, adaptive remeshing or robust self-contact.' },
      { name: 'Fluid & Liquid Simulation', status: 'Limited', detail: 'Liquid SPH uses WebGPU compute for poly6 density, pressure and viscous acceleration, then CPU integration for collision response, foam and Marching-Cubes surface extraction. Devices without WebGPU fall back to the CPU SPH solver. The current GPU pass uses an all-pairs interaction kernel and CPU surface reconstruction, so it is a real GPU-accelerated hybrid but not yet a high-resolution fully GPU-resident production liquid solver.' },
      { name: 'Fire, Smoke & Explosion', status: 'Limited', detail: 'Procedural 3D fire, smoke and explosion particle volumes are now available in Kinetix 3D Studio. This is a GPU vertex-shader particle approximation, not an OpenVDB / fluid-dynamics solver.' },
      { name: 'Hair & Fur Simulation', status: 'Limited', detail: 'The physical groom has 420 spring/bend guide strands with pinned roots, clumping, gravity, wind, tapered ribbon-card rendering and viewport comb, length/shape, curl/wave and cut/trim brushes. The remaining production gaps are artist-authored scalp guide placement, strand self-collision, triangle-level scalp contact, groom interpolation and dedicated Alembic/USD hair-curve export.' },
      { name: '3D Particle Simulation', status: 'Limited', detail: 'GPU-animated 3D point-particle volumes with editable rise, spread, turbulence, size and density controls. Not a full fluid or GPU compute simulation.' },
    ],
  },
  {
    category: 'Lighting & Rendering',
    items: [
      { name: 'PBR Materials, Lights & Real-time Shadows', status: 'Available', detail: 'Three.js real-time scene lighting, PBR materials, native shadow maps, and four shadow-casting samples for rectangular Area Lights.' },
      { name: 'HDRI Environment Lighting', status: 'Available', detail: 'Native 3D Studio imports HDR, EXR and equirectangular images, builds PMREM reflections, and controls intensity, rotation and background blur.' },
      { name: 'Layer Light Photometrics & Gobo', status: 'Available', detail: 'Timeline Spot Lights support procedural patterns and imported grayscale image cookies; Native 3D Studio projects user textures through up to two active Spot Lights.' },
      { name: 'Global Illumination', status: 'Limited', detail: 'Optional WebGPU Path Trace computes progressive multi-bounce indirect and environment lighting. Standard/Physical PBR materials pass through unchanged; other mesh materials are temporarily mapped to approximate PBR proxies and restored on exit. Line/point renderables remain excluded, and WebGPU is required.' },
      { name: 'Ray Tracing & Path Tracing', status: 'Limited', detail: 'A progressive WebGPU path tracer is available from the 3D Studio Path Trace toggle, with up to 8 bounces and 128 viewport samples. Unsupported mesh shaders are approximated with temporary PBR materials; line/point objects are omitted. WebGPU is required for this mode, while WebGL remains the normal viewport fallback.' },
      { name: 'Ambient Occlusion', status: 'Limited', detail: 'A toggleable Three.js SSAO viewport pass adds screen-space contact shading. It is a real-time screen-space approximation, not ray-traced or path-traced multi-bounce occlusion.' },
      { name: 'Volumetric Lighting / God Rays', status: 'Limited', detail: 'A key-light-projected radial scattering pass adds animated-looking screen-space light shafts. It is not a full 3D participating-media volume or physically simulated scattering.' },
    ],
  },
  {
    category: 'Camera & Post-Processing',
    items: [
      { name: '3D Camera & Lens Controls', status: 'Available', detail: 'One-node and two-node aiming, linked Point of Interest, sensor formats, focal length/FOV, focus-target linking and camera shake.' },
      { name: '3D Depth of Field', status: 'Limited', detail: 'Depth-aware per-layer defocus with manual or linked focus, aperture, circle blur and 6/8/10/12-blade polygonal bokeh iris. It is a 2.5D layer-composite DOF, not a full physical camera sensor simulation.' },
      { name: '3D Motion Blur', status: 'Limited', detail: 'Scene Settings accumulates 4 or 8 full 3D temporal shutter samples across a configurable 45–360° shutter interval during playback. Eight samples improve temporal stability at higher GPU/memory cost. A depth-aware per-pixel velocity-buffer pass is still not implemented.' },
      { name: 'Chromatic Aberration, Vignette & Color Grade', status: 'Limited', detail: 'Native 3D Studio provides optional GPU passes for RGB chromatic aberration, lens vignette and basic cinematic color grading, alongside the matching 2D clip effects. They are screen-space finishing effects rather than physically based lens simulation.' },
    ],
  },
  {
    category: 'MoGraph, Geometry & Surface',
    items: [
      { name: 'Procedural Nodes & Cloner', status: 'Limited', detail: 'Procedural geometry DAG and InstancedMesh cloner are available; effector transforms are CPU-generated.' },
            { name: 'Independent 3D Mesh Editing Workspace', status: 'Available', detail: 'Kinetix 3D Studio provides an independent real-time scene viewport, mesh/model import, object selection, local/world transforms, PBR material editing, GLB/OBJ export, editable extruded text meshes and direct mesh sculpting.' },
      { name: 'BVH Sculpt Brushes', status: 'Available', detail: 'Inflate, Deflate, Smooth, Flatten and Grab directly deform selected mesh vertices with BVH-accelerated brush queries; sculpted text meshes are supported.' },
      { name: 'Multiresolution Sculpt Levels', status: 'Limited', detail: 'Manual subdivision levels can be created and switched while retaining the earlier geometry levels. This is not yet a complete non-destructive multiresolution displacement stack with automatic detail transfer.' },
      { name: 'OpenType 3D Text Geometry', status: 'Available', detail: 'Import TTF, OTF or WOFF fonts and generate true extruded glyph-outline meshes. Text content, size, extrusion and bevel are editable in 3D Studio; the mesh can also be sculpted and exported.' },
      { name: 'Displacement & Bump Mapping', status: 'Limited', detail: 'A procedural height texture drives material bump mapping and vertex displacement for selected meshes. Visible displacement quality depends on UVs and mesh tessellation.' },
      { name: 'Morphing, Cel Shading & Voxel / Low Poly', status: 'Limited', detail: 'Selected meshes can morph toward sphere, cube or cylinder targets, use quantized toon lighting, switch to faceted flat shading, or convert sampled surface triangles into instanced voxels. This is not volumetric remeshing or a sculpting-grade retopology system.' },
    ],
  },
];

export const EffectControlsPanel: React.FC<EffectControlsPanelProps> = ({
  selectedClip,
  allClips,
  playheadTime,
  onSeek,
  onRequestFocus,
  onDeleteLayerKeyframes,
  onMoveLayerKeyframe,
  onUpdateProperty,
  onUpdateExpression,
  onToggleStopwatch,
  onToggleKeyframeAtPlayhead,
  onToggle3D,
  onSetParent,
  onResetTransform,
  onUpdateBlendMode,
  onUpdateTrackMatte,
  onUpdateSpeed,
  onUpdateSpeedRamp,
  onFreezeFrame,
  onRippleDeleteClip,
  onUpdateTextProps,
  onUpdateShapeProps,
  onUpdatePathProps,
  onUpdateSolidProps,
  onUpdateCameraProps,
  onUpdateLightProps,
  onUpdateParticleProps,
  onUpdateVisualizerProps,
  onUpdateAudioProps,
  onToggleEffect,
  onUpdateEffectParam,
  onUpdateEffectRange,
  onToggleEffectParamKeyframing,
  onToggleEffectParamKeyframeAtPlayhead,
  onRemoveEffect,
  onMoveEffect,
  onResetEffect,
  onResetEffectParam,
  onUpdateMask,
  onClearRotoBrush,
  onUpdateRotoBrush,
  onPropagateRotoBrush,
  onApplyMotionPath,
  onClearMotionPath,
  onSetMotionPathAutoOrient,
  onOpenGraphEditor,
  onDeleteClip,
  panelWidth = 320,
  onSwapDockPanels,
}) => {
  const [expandedAppliedEffectIds, setExpandedAppliedEffectIds] = React.useState<string[]>([]);
  const [rotoPropagationBusy, setRotoPropagationBusy] = React.useState(false);
  const [rotoPropagationProgress, setRotoPropagationProgress] = React.useState(0);
  const [rotoPropagationNotice, setRotoPropagationNotice] = React.useState('');
  const [rotoPropagationError, setRotoPropagationError] = React.useState('');
  const runRotoPropagation = async () => {
    if (!selectedClip || selectedClip.kind !== 'video' || !onPropagateRotoBrush || rotoPropagationBusy) return;
    setRotoPropagationBusy(true);
    setRotoPropagationProgress(0);
    setRotoPropagationNotice('');
    setRotoPropagationError('');
    try {
      const count = await onPropagateRotoBrush(selectedClip.id, setRotoPropagationProgress);
      setRotoPropagationNotice('Generated ' + count + ' tracked matte frame(s) across the clip.');
    } catch (cause) {
      setRotoPropagationError(cause instanceof Error ? cause.message : 'Subject tracking could not complete.');
    } finally {
      setRotoPropagationBusy(false);
    }
  };
  const [selectedLayerKeyframeIds, setSelectedLayerKeyframeIds] = React.useState<string[]>([]);
  const [motionPathSourceId, setMotionPathSourceId] = React.useState('');
  const [textFontError, setTextFontError] = React.useState('');
  const [systemFonts, setSystemFonts] = React.useState<string[]>(FALLBACK_SYSTEM_FONTS);
  React.useEffect(() => {
    let cancelled = false;
    const loadSystemFonts = async () => {
      try {
        const fonts = await window.kinetixDesktop?.listSystemFonts();
        if (!cancelled && Array.isArray(fonts) && fonts.length > 0) {
          setSystemFonts([...new Set([...FALLBACK_SYSTEM_FONTS, ...fonts])].sort((a, b) => a.localeCompare(b)));
        }
      } catch {
        // Browser builds keep the bundled fallback typeface list.
      }
    };
    void loadSystemFonts();
    return () => { cancelled = true; };
  }, []);
  const importTextFont = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !selectedClip?.textProps) return;
    setTextFontError('');
    const extension = file.name.toLowerCase().split('.').pop();
    if (!['ttf', 'otf', 'woff'].includes(extension ?? '')) {
      setTextFontError('Choose a TTF, OTF or WOFF font file.');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setTextFontError('Font files must be 12 MB or smaller to keep project files responsive.');
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 0x8000)));
      }
      const mime = extension === 'woff' ? 'font/woff' : extension === 'otf' ? 'font/otf' : 'font/ttf';
      const dataUrl = `data:${mime};base64,${btoa(binary)}`;
      const parsedName = getOpenTypeFontName(dataUrl);
      const family = `Kinetix_${parsedName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${file.size}`;
      if (typeof FontFace !== 'undefined' && document.fonts) {
        const loadedFace = await new FontFace(family, `url(${dataUrl})`).load();
        document.fonts.add(loadedFace);
      }
      onUpdateTextProps(selectedClip.id, {
        fontFamily: family,
        fontAssetData: dataUrl,
        fontAssetName: file.name,
      });
    } catch (cause) {
      setTextFontError(cause instanceof Error ? `Font import failed: ${cause.message}` : 'The selected file is not a supported OpenType font.');
    }
  };
  React.useEffect(() => {
    if (selectedClip?.id) onRequestFocus?.();
    setSelectedLayerKeyframeIds([]);
  }, [selectedClip?.id, onRequestFocus]);
  if (!selectedClip) {
    return (
      <aside
        aria-label="Effect Controls"
        style={{ width: panelWidth }}
        className="shrink-0 h-full w-full bg-[#181A1F] border-x border-[#2B303A] flex flex-col min-h-0"
      >
        <div
          draggable
          onDragStart={(e) => e.dataTransfer.setData('application/x-kinetix-panel', 'inspector')}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            if (e.dataTransfer.getData('application/x-kinetix-panel') === 'dock') {
              onSwapDockPanels?.();
            }
          }}
          title="Drag header to swap panel side"
          className="h-9 shrink-0 px-3 bg-[#14161A] border-b border-[#2B303A] flex items-center gap-2 cursor-grab sticky top-0 z-20"
        >
          <GripVertical className="w-3 h-3 text-[#6E7685]" />
          <Sliders className="w-3.5 h-3.5 text-[#8B5CF6]" />
          <span className="text-xs font-semibold text-[#E6E8EC]">
            Effect Controls
          </span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <Sliders className="w-7 h-7 text-[#4B5261] mb-2.5" />
          <p className="text-xs font-medium text-[#C8CDD6] mb-1">
            No Layer Selected
          </p>
          <p className="text-[11px] text-[#7E8594] leading-relaxed">
            Click any clip, Camera, Light, Null, or Pen Path to inspect 3D
            Transform, Parenting, and Effects.
          </p>
        </div>
      </aside>
    );
  }

  const localTime = Math.max(
    0,
    Math.min(selectedClip.duration, playheadTime - selectedClip.start)
  );
  const currentTransform = evaluateClipTransform(selectedClip, playheadTime);
  const isVisual =
    selectedClip.kind !== 'audio' &&
    selectedClip.kind !== 'camera' &&
    selectedClip.kind !== 'light';
  const showTransform = selectedClip.kind !== 'audio' && selectedClip.kind !== 'adjustment';
  const visibleRows = BASE_ROWS.filter(
    (r) => (!r.only3D || selectedClip.is3D || selectedClip.kind === 'camera' || selectedClip.kind === 'light') && (!r.onlyShape || selectedClip.kind === 'shape')
  );
  const layerKeyframeRows: LayerKeyframePaneRow[] = [];
  Object.entries(selectedClip.keyframes ?? {}).forEach(([property, frames]) => {
    if (frames?.length) layerKeyframeRows.push({
      id: `property-${property}`, label: BASE_ROWS.find((row) => row.prop === property)?.label ?? property,
      kind: 'property', property: property as AnimatableProperty, frames,
    });
  });
  selectedClip.effects.forEach((effect) => {
    Object.entries(effect.keyframes ?? {}).forEach(([param, frames]) => {
      if (frames?.length) layerKeyframeRows.push({
        id: `effect-${effect.id}-${param}`, label: `${effect.name} · ${param}`,
        kind: 'effect', effectId: effect.id, paramKey: param, frames,
      });
    });
  });
  const allLayerKeyframeIds = layerKeyframeRows.flatMap((row) =>
    row.frames.map((frame) => getLayerKeyframeSelectionId(row.id, frame.id))
  );
  const selectedLayerKeyframeSet = new Set(selectedLayerKeyframeIds);
  const selectedLayerKeyframeCount = allLayerKeyframeIds.filter((id) => selectedLayerKeyframeSet.has(id)).length;
  const allLayerKeyframesSelected = allLayerKeyframeIds.length > 0 && selectedLayerKeyframeCount === allLayerKeyframeIds.length;
  const selectedLayerKeyframeTargets: LayerKeyframeDeleteTarget[] = layerKeyframeRows.flatMap((row) =>
    row.frames.filter((frame) => selectedLayerKeyframeSet.has(getLayerKeyframeSelectionId(row.id, frame.id)))
      .map((frame): LayerKeyframeDeleteTarget => row.kind === 'property'
        ? { kind: 'property', property: row.property, keyframeId: frame.id }
        : { kind: 'effect', effectId: row.effectId, paramKey: row.paramKey, keyframeId: frame.id })
  );
  const isDescendantOfSelected = (candidate: TimelineClip): boolean => {
    const visited = new Set<string>();
    let current: TimelineClip | undefined = candidate;
    while (current?.parentId && !visited.has(current.id)) {
      if (current.parentId === selectedClip.id) return true;
      visited.add(current.id);
      current = allClips.find((clip) => clip.id === current!.parentId);
    }
    return false;
  };
  const parentCandidates = allClips.filter(
    (candidate) =>
      candidate.id !== selectedClip.id &&
      candidate.kind !== 'audio' &&
      !isDescendantOfSelected(candidate)
  );
  const motionPathSources = allClips.filter(
    (clip) => clip.id !== selectedClip.id && clip.kind === 'path' && (clip.pathProps?.points.length ?? 0) >= 2
  );
  const matteSources = allClips.filter((clip) =>
    clip.id !== selectedClip.id &&
    clip.kind !== 'audio' && clip.kind !== 'camera' && clip.kind !== 'light' &&
    clip.kind !== 'adjustment' && clip.kind !== 'null'
  );
  const activeMotionPathSourceId = motionPathSources.some((clip) => clip.id === motionPathSourceId)
    ? motionPathSourceId
    : motionPathSources[0]?.id ?? '';
  const speedRampPoints = selectedClip.speedRamp ?? [];
  const updateSpeedRampPoint = (pointId: string, patch: Partial<SpeedRampPoint>) => {
    onUpdateSpeedRamp(
      selectedClip.id,
      speedRampPoints
        .map((point) => point.id === pointId ? { ...point, ...patch } : point)
        .sort((a, b) => a.time - b.time)
    );
  };
  const addSpeedRampPoint = () => {
    const baseSpeed = selectedClip.speed ?? 1;
    const currentTime = Math.max(0, Math.min(selectedClip.duration, playheadTime - selectedClip.start));
    const points: SpeedRampPoint[] = speedRampPoints.length > 0
      ? [...speedRampPoints]
      : [
          { id: `speed-start-${selectedClip.id}`, time: 0, speed: baseSpeed },
          { id: `speed-end-${selectedClip.id}`, time: selectedClip.duration, speed: baseSpeed },
        ];
    const nearest = points.find((point) => Math.abs(point.time - currentTime) < 0.015);
    if (nearest) {
      onUpdateSpeedRamp(selectedClip.id, points);
      return;
    }
    points.push({
      id: `speed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time: currentTime,
      speed: baseSpeed,
    });
    onUpdateSpeedRamp(selectedClip.id, points.sort((a, b) => a.time - b.time));
  };

  return (
    <aside
      aria-label="Effect Controls"
      style={{ width: panelWidth }}
      className="shrink-0 h-full w-full bg-[#181A1F] border-x border-[#2B303A] flex flex-col min-h-0"
    >
      {/* Header */}
      <div
        draggable
        onDragStart={(e) => e.dataTransfer.setData('application/x-kinetix-panel', 'inspector')}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          if (e.dataTransfer.getData('application/x-kinetix-panel') === 'dock') {
            onSwapDockPanels?.();
          }
        }}
        title="Drag header to swap panel side"
        className="h-9 shrink-0 px-3 bg-[#14161A] border-b border-[#2B303A] flex items-center justify-between gap-2 cursor-grab"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripVertical className="w-3 h-3 text-[#6E7685] shrink-0" />
          <Sliders className="w-3.5 h-3.5 text-[#8B5CF6] shrink-0" />
          <span className="text-xs font-semibold text-[#E6E8EC] truncate">
            {selectedClip.name}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isVisual && (
            <button
              type="button"
              onClick={() => onToggle3D(selectedClip.id)}
              title="Toggle 3D Layer"
              aria-label="Toggle 3D Layer"
              aria-pressed={selectedClip.is3D}
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                selectedClip.is3D
                  ? 'bg-[#8B5CF6] text-white'
                  : 'bg-[#232730] text-[#9BA1AD] hover:text-white'
              }`}
            >
              <Box className="w-3 h-3" />
              <span>3D</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onRippleDeleteClip(selectedClip.id)}
            title="Ripple Delete (Close Gap)"
            aria-label="Ripple Delete Clip"
            className="p-1 rounded text-[#9BA1AD] hover:text-[#F59E0B] hover:bg-[#232730] transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteClip(selectedClip.id)}
            title="Delete Selected Clip (Delete)"
            aria-label={`Delete clip ${selectedClip.name}`}
            className="p-1 rounded text-[#9BA1AD] hover:text-[#EF4444] hover:bg-[#232730] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Inspector */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#242831] min-h-0">
        {showTransform && selectedClip.kind !== 'path' && (
          <div className="p-3 border-b border-[#242831] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#D8F4FF]">
                <Route className="w-3.5 h-3.5 text-[#67D7F5]" /> Motion Path
              </span>
              {selectedClip.motionPath && (
                <span className="text-[9px] rounded bg-[#12313B] text-[#A5F3FC] px-1.5 py-0.5">
                  {selectedClip.motionPath.points.length} points
                </span>
              )}
            </div>
            {selectedClip.motionPath ? (
              <>
                <p className="text-[10px] leading-relaxed text-[#8EA5B5]">
                  Position follows the attached Pen/Vector path over this layer's duration. Select its tangent handles in the Preview to reshape the curve.
                </p>
                <label className="flex items-center justify-between gap-2 text-[10px] text-[#C8DCE7]">
                  <span>Auto-Orient along Path</span>
                  <input
                    type="checkbox"
                    aria-label="Auto Orient along Motion Path"
                    checked={selectedClip.motionPath.autoOrient}
                    onChange={(event) => onSetMotionPathAutoOrient?.(selectedClip.id, event.target.checked)}
                    className="accent-[#22D3EE]"
                  />
                </label>
                <button type="button" onClick={() => onClearMotionPath?.(selectedClip.id)}
                  className="w-full rounded border border-[#36505D] bg-[#14232C] px-2 py-1.5 text-[10px] font-semibold text-[#A5F3FC] hover:bg-[#1B3744]">
                  Remove Motion Path
                </button>
              </>
            ) : (
              <>
                <select
                  aria-label="Pen Path Source Layer"
                  value={activeMotionPathSourceId}
                  onChange={(event) => setMotionPathSourceId(event.target.value)}
                  disabled={motionPathSources.length === 0}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 text-[10px] text-[#DCE7EF] disabled:opacity-50"
                >
                  {motionPathSources.length === 0 ? (
                    <option value="">No Pen Path layers yet</option>
                  ) : motionPathSources.map((source) => (
                    <option key={source.id} value={source.id}>{source.name}</option>
                  ))}
                </select>
                <button type="button" disabled={!activeMotionPathSourceId || !onApplyMotionPath}
                  onClick={() => activeMotionPathSourceId && onApplyMotionPath?.(selectedClip.id, activeMotionPathSourceId)}
                  className="w-full rounded border border-[#256477] bg-[#12313B] px-2 py-1.5 text-[10px] font-semibold text-[#CFFAFE] hover:bg-[#164353] disabled:cursor-not-allowed disabled:opacity-40">
                  Apply Pen Path to Position
                </button>
                <p className="text-[9px] leading-relaxed text-[#758B99]">
                  Draw a path with the Pen Tool or import an SVG/AI vector first. The path is copied onto this layer, so its source can be edited independently.
                </p>
              </>
            )}
          </div>
        )}
        {showTransform && (
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-semibold text-[#E6E8EC]">
                {selectedClip.is3D ? '3D Transform' : 'Motion & Transform'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenGraphEditor}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#232730] hover:bg-[#3B82F6] border border-[#323845] text-[10px] font-medium text-[#E6E8EC] hover:text-white transition-colors"
                >
                  <Activity className="w-3 h-3" />
                  <span>Open Graph Editor</span>
                </button>
                <button
                  type="button"
                  onClick={() => onResetTransform(selectedClip.id)}
                  title="Reset Transform"
                  aria-label="Reset Transform"
                  className="flex items-center gap-1 text-[11px] text-[#9BA1AD] hover:text-white transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {visibleRows.map((row) => {
                const kfs = selectedClip.keyframes[row.prop] ?? [];
                const keyframingActive = kfs.length > 0;
                const sortedKfs = [...kfs].sort((a, b) => a.time - b.time);
                const previousKeyframe = sortedKfs.filter((keyframe) => keyframe.time < localTime - 0.0005).pop();
                const nextKeyframe = sortedKfs.find((keyframe) => keyframe.time > localTime + 0.0005);
                const hasKfHere = kfs.some((k) => Math.abs(k.time - localTime) <= 0.05);
                const val = Number((((currentTransform as unknown as Record<string, number>)[row.prop]) ?? 0).toFixed(1));
                const expr = selectedClip.expressions?.[row.prop];

                return (
                  <div key={row.prop} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            onToggleStopwatch(selectedClip.id, row.prop)
                          }
                          title={`Toggle ${row.label} Keyframes (Stopwatch)`}
                          aria-label={`Toggle ${row.label} keyframing`}
                          aria-pressed={keyframingActive}
                          className={`p-0.5 rounded transition-colors ${
                            keyframingActive
                              ? 'text-[#3B82F6] bg-[#3B82F6]/15'
                              : 'text-[#6E7685] hover:text-[#C8CDD6]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateExpression(
                              selectedClip.id,
                              row.prop,
                              expr !== undefined ? null : 'value + wiggle(3, 18)'
                            )
                          }
                          title={`Toggle AE Expression for ${row.label}`}
                          aria-label={`Toggle expression for ${row.label}`}
                          aria-pressed={expr !== undefined}
                          className={`p-0.5 rounded transition-colors ${
                            expr !== undefined
                              ? 'text-[#14B8A6] bg-[#14B8A6]/15'
                              : 'text-[#6E7685] hover:text-[#C8CDD6]'
                          }`}
                        >
                          <FunctionSquare className="w-3 h-3" />
                        </button>
                        <span className="text-[11px] text-[#C8CDD6] truncate">
                          {row.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button type="button" disabled={!previousKeyframe}
                          onClick={() => previousKeyframe && onSeek(selectedClip.start + previousKeyframe.time)}
                          title={previousKeyframe ? `Previous ${row.label} keyframe` : 'No previous keyframe'}
                          aria-label={`Previous ${row.label} keyframe`}
                          className="p-0.5 rounded text-[#738096] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"><ChevronLeft className="w-3 h-3" /></button>
                        <button
                          type="button"
                          onClick={() =>
                            onToggleKeyframeAtPlayhead(selectedClip.id, row.prop)
                          }
                          title={`Add or remove ${row.label} keyframe at playhead`}
                          aria-label={`Add or remove ${row.label} keyframe`}
                          className={`p-0.5 rounded transition-colors ${
                            hasKfHere
                              ? 'text-[#F59E0B]'
                              : 'text-[#6E7685] hover:text-[#C8CDD6]'
                          }`}
                        >
                          <Diamond
                            className={`w-3 h-3 ${hasKfHere ? 'fill-current' : ''}`}
                          />
                        </button>
                        <button type="button" disabled={!nextKeyframe}
                          onClick={() => nextKeyframe && onSeek(selectedClip.start + nextKeyframe.time)}
                          title={nextKeyframe ? `Next ${row.label} keyframe` : 'No next keyframe'}
                          aria-label={`Next ${row.label} keyframe`}
                          className="p-0.5 rounded text-[#738096] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"><ChevronRight className="w-3 h-3" /></button>
                        <ScrubbyNumberInput ariaLabel={row.label} value={val} step={row.step} unit={row.unit}
                          onChange={(value) => onUpdateProperty(selectedClip.id, row.prop, value)}
                          className="w-[66px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                      </div>
                    </div>

                    {expr !== undefined && (
                      <div className="flex items-center gap-1 pt-0.5">
                        <input
                          type="text"
                          aria-label={`${row.label} Expression`}
                          value={expr}
                          onChange={(e) =>
                            onUpdateExpression(
                              selectedClip.id,
                              row.prop,
                              e.target.value
                            )
                          }
                          className="flex-1 bg-[#0E1013] border border-[#14B8A6]/50 rounded px-1.5 py-0.5 text-[10px] font-mono text-[#5EEAD4] focus:outline-none"
                        />
                        <select
                          aria-label={`${row.label} Expression Preset`}
                          value=""
                          onChange={(e) => {
                            if (e.target.value) {
                              onUpdateExpression(
                                selectedClip.id,
                                row.prop,
                                e.target.value
                              );
                            }
                          }}
                          className="bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5 text-[10px] text-[#9BA1AD]"
                        >
                          <option value="">fx</option>
                          {EXPRESSION_TEMPLATES.map((t) => (
                            <option key={t.label} value={t.expr}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <section className="rounded-md border border-[#2B303A] bg-[#11151B] overflow-hidden">
              <div className="flex items-center gap-2 border-b border-[#2B303A] px-2.5 py-2">
                <span className="text-[11px] font-semibold text-[#DCE4F0]">Layer Keyframes</span>
                <button type="button" disabled={allLayerKeyframeIds.length === 0}
                  onClick={() => setSelectedLayerKeyframeIds(allLayerKeyframesSelected ? [] : allLayerKeyframeIds)}
                  aria-label={allLayerKeyframesSelected ? 'Deselect all layer keyframes' : 'Select all layer keyframes'}
                  className="ml-auto rounded border border-[#354153] bg-[#18202B] px-2 py-1 text-[9px] font-semibold text-[#B7C9E2] hover:border-[#6687B5] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed">
                  {allLayerKeyframesSelected ? 'Deselect All' : 'Select All'}
                </button>
                <button type="button" disabled={selectedLayerKeyframeCount === 0}
                  onClick={() => {
                    onDeleteLayerKeyframes(selectedClip.id, selectedLayerKeyframeTargets);
                    setSelectedLayerKeyframeIds([]);
                  }}
                  aria-label="Delete selected keyframes"
                  className="inline-flex items-center gap-1 rounded border border-[#713A45] bg-[#321D25] px-2 py-1 text-[9px] font-semibold text-[#FCA5A5] hover:bg-[#51232F] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed">
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              </div>
              <div id="selected-layer-keyframes" className="p-2 space-y-2">
                {layerKeyframeRows.length === 0
                  ? <p className="px-1 py-2 text-[10px] text-[#7E899B]">No keyframes</p>
                  : layerKeyframeRows.map((row) => (
                    <div key={row.id} className="flex items-center gap-2 rounded bg-[#0D1117] px-2 py-1.5">
                      <span className="w-24 shrink-0 truncate text-[10px] text-[#AEB9C9]" title={row.label}>{row.label}</span>
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        {row.frames.map((frame) => {
                          const selectionId = getLayerKeyframeSelectionId(row.id, frame.id);
                          const checked = selectedLayerKeyframeSet.has(selectionId);
                          const target: LayerKeyframeMoveTarget = row.kind === 'property'
                            ? { kind: 'property', property: row.property, keyframeId: frame.id }
                            : { kind: 'effect', effectId: row.effectId, paramKey: row.paramKey, keyframeId: frame.id };
                          return (
                            <div key={frame.id} className={checked ? 'flex items-center gap-1 rounded border border-[#4B75B5] bg-[#1D3553] px-1' : 'flex items-center gap-1 rounded border border-[#303846] bg-[#18202B] px-1'}>
                              <input type="checkbox" checked={checked}
                                onChange={(changeEvent) => setSelectedLayerKeyframeIds((previous) => changeEvent.target.checked
                                  ? [...previous.filter((id) => id !== selectionId), selectionId]
                                  : previous.filter((id) => id !== selectionId))}
                                aria-label={'Select keyframe for ' + row.label}
                                className="h-3 w-3 cursor-pointer accent-[#60A5FA]" />
                              <input type="range" min="0" max={Math.max(0.01, selectedClip.duration)} step="0.001" value={frame.time}
                                onChange={(changeEvent) => onMoveLayerKeyframe?.(selectedClip.id, target, Number(changeEvent.target.value), false)}
                                onPointerUp={(pointerEvent) => onMoveLayerKeyframe?.(selectedClip.id, target, Number(pointerEvent.currentTarget.value), true)}
                                onKeyUp={(keyEvent) => onMoveLayerKeyframe?.(selectedClip.id, target, Number(keyEvent.currentTarget.value), true)}
                                aria-label={'Drag keyframe for ' + row.label + ' left or right'}
                                title="Drag left/right to retime this keyframe"
                                className="w-20 cursor-ew-resize accent-[#60A5FA]" />
                              <button type="button" onClick={() => onSeek(selectedClip.start + frame.time)}
                                title={'Seek to ' + frame.time.toFixed(3) + ' seconds'}
                                className="font-mono-tabular text-[9px] text-[#9DB3D1] hover:text-white">{frame.time.toFixed(2)}s</button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
              </div>
            </section>

            {/* Parent Layer, Blend Mode, Track Matte & Speed Remapping */}
            <div className="pt-1 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="parent-layer-select"
                  className="text-[11px] text-[#C8CDD6]"
                >
                  Parent Link
                </label>
                <select
                  id="parent-layer-select"
                  value={selectedClip.parentId ?? ''}
                  onChange={(e) =>
                    onSetParent(
                      selectedClip.id,
                      e.target.value ? e.target.value : null
                    )
                  }
                  className="w-40 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC] focus:outline-none"
                >
                  <option value="">None</option>
                  {parentCandidates.map((pc) => (
                    <option key={pc.id} value={pc.id}>
                      {pc.name} ({pc.kind})
                    </option>
                  ))}
                </select>
              </div>

              {isVisual && selectedClip.kind !== 'null' && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="blend-mode-select"
                      className="text-[11px] text-[#C8CDD6]"
                    >
                      Blend Mode
                    </label>
                    <select
                      id="blend-mode-select"
                      value={selectedClip.blendMode}
                      onChange={(e) =>
                        onUpdateBlendMode(
                          selectedClip.id,
                          e.target.value as BlendMode
                        )
                      }
                      className="w-40 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC] focus:outline-none"
                    >
                      <option value="normal">Normal</option>
                      <option value="multiply">Multiply</option>
                      <option value="screen">Screen</option>
                      <option value="overlay">Overlay</option>
                      <option value="add">Add (Linear Dodge)</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="track-matte-select"
                      className="text-[11px] text-[#C8CDD6]"
                    >
                      Track Matte
                    </label>
                    <select
                      id="track-matte-select"
                      value={selectedClip.trackMatte ?? 'none'}
                      onChange={(e) =>
                        onUpdateTrackMatte(
                          selectedClip.id,
                          e.target.value as TrackMatteMode,
                          selectedClip.trackMatteSourceId
                        )
                      }
                      className="w-40 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC] focus:outline-none"
                    >
                      <option value="none">No Matte</option>
                      <option value="alpha">Alpha Matte</option>
                      <option value="alpha-inverted">Alpha Inverted</option>
                      <option value="luma">Luma Matte</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="track-matte-source-select" className="text-[11px] text-[#C8CDD6]">
                      Matte Source
                    </label>
                    <select
                      id="track-matte-source-select"
                      aria-label="Track Matte Source Layer"
                      value={selectedClip.trackMatteSourceId ?? ''}
                      onChange={(e) => onUpdateTrackMatte(
                        selectedClip.id,
                        selectedClip.trackMatte && selectedClip.trackMatte !== 'none' ? selectedClip.trackMatte : 'alpha',
                        e.target.value || null
                      )}
                      className="w-40 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC] focus:outline-none"
                    >
                      <option value="">Nearest visible track above</option>
                      {matteSources.map((source) => (
                        <option key={source.id} value={source.id}>{source.name} · {source.kind}</option>
                      ))}
                    </select>
                  </div>
                  <p className="text-[9px] leading-relaxed text-[#7E8594]">
                    Put an image/video on this layer and choose a Text or Shape layer as its Alpha Matte source. The link follows the source layer even if tracks are rearranged.
                  </p>

                  {/* Speed / Reverse / Freeze Frame */}
                  <div className="bg-[#14161A] border border-[#262B34] rounded p-2 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#C8CDD6]">Speed Duration</span>
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 text-[10px] text-[#9BA1AD] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedClip.reversed)}
                            onChange={(e) =>
                              onUpdateSpeed(selectedClip.id, {
                                reversed: e.target.checked,
                              })
                            }
                            className="accent-[#3B82F6]"
                          />
                          <span>Reverse</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => onFreezeFrame(selectedClip.id)}
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#232730] hover:bg-[#3B82F6] text-[10px] text-[#E6E8EC]"
                        >
                          <Snowflake className="w-2.5 h-2.5" />
                          <span>Freeze</span>
                        </button>
                      </div>
                    </div>
                    <input
                      key={selectedClip.id}
                      type="number"
                      aria-label="Speed"
                      min={1}
                      max={10000}
                      step={1}
                      defaultValue={playbackRateToSpeedDurationPercent(selectedClip.speed ?? 1)}
                      onBlur={(event) => {
                        const value = Number(event.currentTarget.value);
                        if (Number.isFinite(value) && value > 0) {
                          onUpdateSpeed(selectedClip.id, { speed: speedDurationPercentToPlaybackRate(value) });
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur();
                      }}
                      className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none"
                    />
                    <span className="text-[9px] text-[#77849A]">100 normal · lower faster · higher slower</span>
                    <div className="pt-2 border-t border-[#2B303A] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold text-[#C4B5FD]">
                          Speed Ramping {speedRampPoints.length > 0 ? `· ${speedRampPoints.length} points` : ''}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={addSpeedRampPoint}
                            className="px-1.5 py-0.5 rounded bg-[#343047] text-[9px] text-[#DDD6FE] hover:bg-[#514276]"
                          >+ Point Here</button>
                          {speedRampPoints.length > 0 && (
                            <button
                              type="button"
                              onClick={() => onUpdateSpeedRamp(selectedClip.id, [])}
                              className="px-1.5 py-0.5 rounded bg-[#232730] text-[9px] text-[#9BA1AD] hover:text-white"
                            >Reset</button>
                          )}
                        </div>
                      </div>
                      {speedRampPoints.length > 0 ? (
                        <div className="space-y-1.5">
                          {speedRampPoints.map((point, index) => (
                            <div key={point.id} className="rounded bg-[#111215] p-1.5">
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <span className="text-[9px] text-[#9BA1AD]">Point {index + 1}</span>
                                <button
                                  type="button"
                                  aria-label={`Remove speed point ${index + 1}`}
                                  onClick={() => onUpdateSpeedRamp(selectedClip.id, speedRampPoints.filter((entry) => entry.id !== point.id))}
                                  className="text-[9px] text-[#F87171] hover:text-white"
                                >Remove</button>
                              </div>
                              <div className="grid grid-cols-[1fr_1fr] gap-2">
                                <label className="text-[9px] text-[#7E8594]">Time (s)
                                  <input
                                    type="number"
                                    aria-label={`Speed point ${index + 1} time`}
                                    min={0}
                                    max={selectedClip.duration}
                                    step={0.01}
                                    value={Number(point.time.toFixed(2))}
                                    onChange={(e) => updateSpeedRampPoint(point.id, {
                                      time: Math.max(0, Math.min(selectedClip.duration, Number(e.target.value) || 0)),
                                    })}
                                    className="mt-1 w-full bg-[#0B0D10] border border-[#2B303A] rounded px-1.5 py-1 text-[10px] text-white"
                                  />
                                </label>
                                <label className="text-[9px] text-[#7E8594]">Speed Duration
                                  <input
                                    key={point.id}
                                    type="number"
                                    aria-label={`Speed point ${index + 1} speed`}
                                    min={1}
                                    max={10000}
                                    step={1}
                                    defaultValue={playbackRateToSpeedDurationPercent(point.speed)}
                                    onBlur={(event) => {
                                      const value = Number(event.currentTarget.value);
                                      if (Number.isFinite(value) && value > 0) {
                                        updateSpeedRampPoint(point.id, { speed: speedDurationPercentToPlaybackRate(value) });
                                      }
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') event.currentTarget.blur();
                                    }}
                                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none"
                                  />
                                </label>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[9px] text-[#737C8B]">Add points at different times, then change their speed to create smooth slow-motion and fast ramps.</span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Physical Camera Layer Options */}
        {selectedClip.kind === 'camera' && selectedClip.cameraProps && (
          <div className="p-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#FBBF24]">3D Camera · Cinematic Optics</span>
              <span className="text-[9px] text-[#7E8594] rounded bg-[#252932] px-1.5 py-0.5">CAMERA RIG</span>
            </div>

            <div className="border-b border-[#2B303A] pb-3 space-y-2">
              <label className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Camera Type</span>
                <select aria-label="Camera Type" value={selectedClip.cameraProps.cameraMode ?? (selectedClip.cameraProps.useTarget ? 'two-node' : 'one-node')}
                  onChange={(event) => {
                    const cameraMode = event.target.value as 'one-node' | 'two-node';
                    onUpdateCameraProps(selectedClip.id, { cameraMode, useTarget: cameraMode === 'two-node' });
                  }}
                  className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]">
                  <option value="one-node">One-Node · Free Rotation</option>
                  <option value="two-node">Two-Node · Look at Target</option>
                </select>
              </label>
              {(selectedClip.cameraProps.cameraMode === 'two-node' || selectedClip.cameraProps.useTarget) && (
                <div className="space-y-2">
                  <label className="block text-[10px] text-[#9BA1AD]">Point of Interest · Link to Layer
                    <select aria-label="Camera Point of Interest Layer" value={selectedClip.cameraProps.targetClipId ?? ''}
                      onChange={(event) => onUpdateCameraProps(selectedClip.id, { targetClipId: event.target.value || undefined })}
                      className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                      <option value="">Manual XYZ Target</option>
                      {allClips.filter((clip) => clip.id !== selectedClip.id && !['audio','camera','light','adjustment'].includes(clip.kind)).map((clip) => (
                        <option key={clip.id} value={clip.id}>{clip.name}</option>
                      ))}
                    </select>
                  </label>
                  {!selectedClip.cameraProps.targetClipId && (
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['lookAtX', 'lookAtY', 'lookAtZ'] as const).map((axis) => (
                        <label key={axis} className="text-[9px] text-[#9BA1AD]">
                          {axis.replace('lookAt', '')}
                          <ScrubbyNumberInput ariaLabel={`Camera Point of Interest ${axis}`} step={1} value={selectedClip.cameraProps?.[axis] ?? 0}
                            onChange={(value) => onUpdateCameraProps(selectedClip.id, { [axis]: value })}
                            className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#C8CDD6]">Sensor / Film Format</span>
                <span className="text-[9px] text-[#FBBF24]">{(selectedClip.cameraProps.sensorWidth ?? 36).toFixed(1)}mm</span>
              </div>
              <select aria-label="Camera Sensor Format" value={selectedClip.cameraProps.sensorPreset ?? 'full-frame'}
                onChange={(event) => {
                  const preset = event.target.value as NonNullable<TimelineClip['cameraProps']>['sensorPreset'];
                  const widths: Record<string, number> = { 'full-frame': 36, 'super-35': 24.9, 'aps-c': 23.6, 'micro-four-thirds': 17.3, imax: 70, custom: selectedClip.cameraProps?.sensorWidth ?? 36 };
                  const sensorWidth = widths[preset ?? 'full-frame'];
                  const focalLength = selectedClip.cameraProps?.focalLength ?? 35;
                  const fov = 2 * Math.atan(sensorWidth / (2 * focalLength)) * 180 / Math.PI;
                  onUpdateCameraProps(selectedClip.id, { sensorPreset: preset, sensorWidth, fov });
                }}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                <option value="full-frame">35mm Full Frame</option>
                <option value="super-35">Super 35</option>
                <option value="aps-c">APS-C</option>
                <option value="micro-four-thirds">Micro Four Thirds</option>
                <option value="imax">Large Format / IMAX</option>
                <option value="custom">Custom Sensor</option>
              </select>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[#9BA1AD]">Sensor Width
                  <ScrubbyNumberInput ariaLabel="Camera Sensor Width" step={0.1} unit="mm" value={selectedClip.cameraProps.sensorWidth ?? 36}
                    onChange={(sensorWidth) => {
                      const focalLength = selectedClip.cameraProps?.focalLength ?? 35;
                      const fov = 2 * Math.atan(sensorWidth / (2 * focalLength)) * 180 / Math.PI;
                      onUpdateCameraProps(selectedClip.id, { sensorPreset: 'custom', sensorWidth, fov });
                    }}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Near / Far Clips
                  <div className="mt-1 grid grid-cols-2 gap-1">
                    <ScrubbyNumberInput ariaLabel="Camera Near Clip" step={0.1} value={selectedClip.cameraProps.nearClip ?? 10}
                      onChange={(value) => onUpdateCameraProps(selectedClip.id, { nearClip: value })}
                      className="w-full rounded border border-[#303744] bg-[#0C1015] px-1 py-1 text-right text-[10px] text-[#60A5FA]" />
                    <ScrubbyNumberInput ariaLabel="Camera Far Clip" step={10} value={selectedClip.cameraProps.farClip ?? 100000}
                      onChange={(value) => onUpdateCameraProps(selectedClip.id, { farClip: value })}
                      className="w-full rounded border border-[#303744] bg-[#0C1015] px-1 py-1 text-right text-[10px] text-[#60A5FA]" />
                  </div>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[#9BA1AD]">Focal Length
                  <ScrubbyNumberInput ariaLabel="Camera Focal Length" step={1} unit="mm" value={selectedClip.cameraProps.focalLength}
                    onChange={(focalLength) => {
                      const sensorWidth = selectedClip.cameraProps?.sensorWidth ?? 36;
                      const fov = 2 * Math.atan(sensorWidth / (2 * Math.max(0.001, focalLength))) * 180 / Math.PI;
                      onUpdateCameraProps(selectedClip.id, { focalLength, fov });
                    }}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Field of View
                  <ScrubbyNumberInput ariaLabel="Camera Field of View" step={0.5} unit="°" value={selectedClip.cameraProps.fov}
                    onChange={(fov) => {
                      const sensorWidth = selectedClip.cameraProps?.sensorWidth ?? 36;
                      const focalLength = sensorWidth / (2 * Math.tan(fov * Math.PI / 360));
                      onUpdateCameraProps(selectedClip.id, { fov, focalLength });
                    }}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['Lens Shift X', 'lensShiftX'],
                  ['Lens Shift Y', 'lensShiftY'],
                ] as const).map(([label, key]) => (
                  <label key={key} className="block text-[10px] text-[#9BA1AD]">
                    {label}
                    <ScrubbyNumberInput ariaLabel={label} step={0.1} unit="%" value={selectedClip.cameraProps?.[key] ?? 0}
                      onChange={(value) => onUpdateCameraProps(selectedClip.id, { [key]: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                  </label>
                ))}
              </div>
            </div>

            <div className="border-t border-[#2B303A] pt-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Depth of Field · Optical Focus</span>
                <input type="checkbox" aria-label="Enable Camera Depth of Field" checked={selectedClip.cameraProps.depthOfField}
                  onChange={(event) => onUpdateCameraProps(selectedClip.id, { depthOfField: event.target.checked })} className="accent-[#F59E0B]" />
              </div>
              {selectedClip.cameraProps.depthOfField && (
                <>
                  <label className="block text-[10px] text-[#9BA1AD]">Focus Target · Auto Link
                    <select aria-label="Camera Focus Target Layer" value={selectedClip.cameraProps.focusTargetClipId ?? ''}
                      onChange={(event) => onUpdateCameraProps(selectedClip.id, { focusTargetClipId: event.target.value || undefined })}
                      className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                      <option value="">Manual Focus Distance</option>
                      {allClips.filter((clip) => clip.id !== selectedClip.id && !['audio','camera','light','adjustment'].includes(clip.kind)).map((clip) => (
                        <option key={clip.id} value={clip.id}>{clip.name}</option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[10px] text-[#9BA1AD]">Focus Distance
                      <ScrubbyNumberInput ariaLabel="Camera Focus Distance" step={10} unit="units" value={selectedClip.cameraProps.focusDistance ?? 900}
                        onChange={(value) => onUpdateCameraProps(selectedClip.id, { focusDistance: value, focusTargetClipId: undefined })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">Aperture · F-Stop
                      <ScrubbyNumberInput ariaLabel="Camera Aperture" step={0.1} unit="f" value={selectedClip.cameraProps.aperture}
                        onChange={(value) => onUpdateCameraProps(selectedClip.id, { aperture: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                    </label>
                  </div>
                  <label className="block text-[10px] text-[#9BA1AD]">Blur Strength · {selectedClip.cameraProps.dofBlurStrength ?? 1}×
                    <ScrubbyNumberInput ariaLabel="Camera DOF Blur Strength" step={0.1} value={selectedClip.cameraProps.dofBlurStrength ?? 1}
                      onChange={(value) => onUpdateCameraProps(selectedClip.id, { dofBlurStrength: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[10px] text-[#9BA1AD]">Bokeh Iris Shape
                      <select aria-label="Camera Bokeh Iris Shape" value={selectedClip.cameraProps.irisShape ?? 'circle'}
                        onChange={(event) => onUpdateCameraProps(selectedClip.id, { irisShape: event.target.value as NonNullable<TimelineClip['cameraProps']>['irisShape'] })}
                        className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                        <option value="circle">Circular</option>
                        <option value="hexagon">Hexagon · 6 Blades</option>
                        <option value="octagon">Octagon · 8 Blades</option>
                        <option value="decagon">Decagon · 10 Blades</option>
                        <option value="dodecagon">Dodecagon · 12 Blades</option>
                      </select>
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">Iris Rotation · {selectedClip.cameraProps.irisRotation ?? 0}°
                      <ScrubbyNumberInput ariaLabel="Camera Iris Rotation" step={1} unit="°" value={selectedClip.cameraProps.irisRotation ?? 0}
                        onChange={(value) => onUpdateCameraProps(selectedClip.id, { irisRotation: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                    </label>
                  </div>
                  <p className="text-[9px] leading-4 text-[#737C8B]">Defocus is rendered with a polygon-aperture sampling kernel. Focus distance is depth-aware and shared by preview and video render.</p>
                </>
              )}
            </div>

            <div className="border-t border-[#2B303A] pt-3 space-y-2">
              <span className="text-[11px] font-semibold text-[#C8CDD6] block">Handheld Camera Shake</span>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[#9BA1AD]">Amplitude
                  <ScrubbyNumberInput ariaLabel="Camera Shake Amplitude" step={0.1} unit="units" value={selectedClip.cameraProps.shakeAmplitude ?? 0}
                    onChange={(value) => onUpdateCameraProps(selectedClip.id, { shakeAmplitude: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Frequency
                  <ScrubbyNumberInput ariaLabel="Camera Shake Frequency" step={0.1} unit="Hz" value={selectedClip.cameraProps.shakeFrequency ?? 0}
                    onChange={(value) => onUpdateCameraProps(selectedClip.id, { shakeFrequency: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              </div>
              <p className="text-[9px] leading-4 text-[#737C8B]">Deterministic multi-frequency motion keeps the same frame consistent during preview and export.</p>
            </div>
          </div>
        )}

        {/* Light Layer Options */}
        {selectedClip.kind === 'light' && selectedClip.lightProps && (
          <div className="p-3 space-y-3">
            <span className="text-xs font-semibold text-[#FDE047] block">3D Light · Source &amp; Beam Controls</span>
            <label className="flex items-center justify-between gap-2 text-[11px] text-[#C8CDD6]">
              <span>Light Type</span>
              <select aria-label="Light Type" value={selectedClip.lightProps.lightType}
                onChange={(event) => onUpdateLightProps(selectedClip.id, {
                  lightType: event.target.value as NonNullable<TimelineClip['lightProps']>['lightType'],
                })}
                className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]">
                <option value="point">Point / Omni</option>
                <option value="spot">Spot</option>
                <option value="parallel">Directional / Parallel</option>
                <option value="ambient">Ambient Fill</option>
                <option value="area">Area · Soft Source Approximation</option>
                <option value="dome">Dome · Environment Fill</option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block text-[10px] text-[#9BA1AD]">Intensity
                <ScrubbyNumberInput ariaLabel="Light Intensity" step={1} unit="%" value={selectedClip.lightProps.intensity}
                  onChange={(value) => onUpdateLightProps(selectedClip.id, { intensity: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
              </label>
              <RgbColorControl compact label="Light Color" value={selectedClip.lightProps.color}
                disabled={Boolean(selectedClip.lightProps.useTemperature)}
                onChange={(color) => onUpdateLightProps(selectedClip.id, { color })} />
            </div>

            <div className="border-t border-[#2B303A] pt-3 space-y-2">
              <label className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Use Kelvin Temperature</span>
                <input type="checkbox" aria-label="Use Light Color Temperature" checked={Boolean(selectedClip.lightProps.useTemperature)}
                  onChange={(event) => onUpdateLightProps(selectedClip.id, { useTemperature: event.target.checked })}
                  className="accent-[#F59E0B]" />
              </label>
              {selectedClip.lightProps.useTemperature && (
                <label className="block text-[10px] text-[#9BA1AD]">Color Temperature
                  <ScrubbyNumberInput ariaLabel="Light Temperature Kelvin" step={100} unit="K" value={selectedClip.lightProps.temperatureKelvin ?? 5600}
                    onChange={(value) => onUpdateLightProps(selectedClip.id, { temperatureKelvin: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              )}
            </div>

            {selectedClip.lightProps.lightType === 'spot' && (
              <div className="border-t border-[#2B303A] pt-3 grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[#9BA1AD]">Cone Angle
                  <ScrubbyNumberInput ariaLabel="Spot Light Cone Angle" step={1} unit="°" value={selectedClip.lightProps.coneAngle}
                    onChange={(value) => onUpdateLightProps(selectedClip.id, { coneAngle: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Cone Feather
                  <ScrubbyNumberInput ariaLabel="Spot Light Cone Feather" step={1} unit="%" value={selectedClip.lightProps.coneFeather ?? 25}
                    onChange={(value) => onUpdateLightProps(selectedClip.id, { coneFeather: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              </div>
            )}

            {selectedClip.lightProps.lightType === 'area' && (
              <label className="block border-t border-[#2B303A] pt-3 text-[10px] text-[#9BA1AD]">Area Source Size
                <ScrubbyNumberInput ariaLabel="Area Light Source Size" step={10} unit="units" value={selectedClip.lightProps.areaSize ?? 140}
                  onChange={(value) => onUpdateLightProps(selectedClip.id, { areaSize: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
              </label>
            )}

            <div className="border-t border-[#2B303A] pt-3 space-y-2">
              <label className="block text-[10px] text-[#9BA1AD]">Falloff / Attenuation
                <select aria-label="Light Falloff Mode" value={selectedClip.lightProps.falloffMode ?? 'smooth'}
                  onChange={(event) => onUpdateLightProps(selectedClip.id, { falloffMode: event.target.value as NonNullable<TimelineClip['lightProps']>['falloffMode'] })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                  <option value="none">None · Constant</option>
                  <option value="smooth">Smooth</option>
                  <option value="inverse-square-clamped">Inverse Square · Clamped</option>
                </select>
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">Procedural Gobo Pattern
                <select aria-label="Light Gobo Pattern" value={selectedClip.lightProps.goboPattern ?? 'none'}
                  onChange={(event) => onUpdateLightProps(selectedClip.id, { goboPattern: event.target.value as NonNullable<TimelineClip['lightProps']>['goboPattern'] })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                  <option value="none">No Procedural Pattern</option>
                  <option value="window">Window / Frame</option>
                  <option value="blinds">Blinds</option>
                  <option value="grid">Grid</option>
                  <option value="dots">Dots</option>
                </select>
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">Image Gobo · PNG / JPG / WebP
                <input type="file" accept="image/png,image/jpeg,image/webp,image/avif"
                  aria-label="Import Image Gobo"
                  disabled={selectedClip.lightProps.lightType !== 'spot'}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onerror = () => console.error('Could not read gobo image.');
                    reader.onload = () => {
                      const image = new Image();
                      image.onerror = () => console.error('Unsupported gobo image.');
                      image.onload = () => {
                        const canvas = document.createElement('canvas');
                        canvas.width = 128;
                        canvas.height = 128;
                        const context = canvas.getContext('2d', { willReadFrequently: true });
                        if (!context) return;
                        context.clearRect(0, 0, 128, 128);
                        const aspect = image.width / Math.max(1, image.height);
                        const drawWidth = aspect >= 1 ? 128 : 128 * aspect;
                        const drawHeight = aspect >= 1 ? 128 / aspect : 128;
                        context.drawImage(image, (128 - drawWidth) / 2, (128 - drawHeight) / 2, drawWidth, drawHeight);
                        const pixels = context.getImageData(0, 0, 128, 128).data;
                        const mask = new Array<number>(128 * 128);
                        for (let index = 0; index < mask.length; index++) {
                          const offset = index * 4;
                          const luma = (pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722) * (pixels[offset + 3] / 255);
                          mask[index] = Math.round(luma);
                        }
                        onUpdateLightProps(selectedClip.id, {
                          goboImagePixels: mask,
                          goboImageWidth: 128,
                          goboImageHeight: 128,
                          goboImageName: file.name.slice(0, 120),
                        });
                      };
                      image.src = String(reader.result);
                    };
                    reader.readAsDataURL(file);
                  }}
                  className="mt-1 block w-full text-[10px] text-[#B8C7DA] file:mr-2 file:rounded file:border-0 file:bg-[#26384E] file:px-2 file:py-1 file:text-[10px] file:text-[#D9E8F8]" />
              </label>
              {selectedClip.lightProps.goboImagePixels?.length ? (
                <div className="flex items-center justify-between gap-2 rounded border border-[#33445A] bg-[#111821] px-2 py-1.5">
                  <span className="min-w-0 truncate text-[9px] text-[#B8C7DA]">{selectedClip.lightProps.goboImageName ?? 'Custom image gobo'} · 128 × 128</span>
                  <button type="button" onClick={() => onUpdateLightProps(selectedClip.id, { goboImagePixels: undefined, goboImageWidth: undefined, goboImageHeight: undefined, goboImageName: undefined })} className="shrink-0 rounded px-2 py-1 text-[9px] text-[#FCA5A5] hover:bg-[#3A2229]">Remove</button>
                </div>
              ) : null}
              {selectedClip.lightProps.goboPattern && selectedClip.lightProps.goboPattern !== 'none' && (
                <label className="block text-[10px] text-[#9BA1AD]">Pattern Scale
                  <ScrubbyNumberInput ariaLabel="Gobo Pattern Scale" step={0.1} value={selectedClip.lightProps.goboScale ?? 1}
                    onChange={(value) => onUpdateLightProps(selectedClip.id, { goboScale: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              )}
              <p className="text-[9px] leading-4 text-[#737C8B]">{selectedClip.lightProps.lightType === 'spot' ? 'Imported grayscale images are projected in perspective through this spotlight cone. The same cookie is rendered in Timeline and Native 3D Studio.' : 'Image-based Gobo Projection is enabled for Spot Lights only. Select Spot to import a custom cookie.'} Procedural patterns and 2.5D illumination are not ray-traced.</p>
            </div>
          </div>
        )}

        {/* Solid Layer Options */}
        {selectedClip.kind === 'solid' && selectedClip.solidProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Solid Matte Settings
            </span>
            <RgbColorControl label="Solid Fill" value={selectedClip.solidProps.color}
              onChange={(color) => onUpdateSolidProps(selectedClip.id, { color })} />
          </div>
        )}

        {/* Pen Path Options */}
        {selectedClip.kind === 'path' && selectedClip.pathProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#60A5FA] block">
              Pen Vector Path &amp; Trim Paths
            </span>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Trim Start ({selectedClip.pathProps.trimStart}%)
                </label>
                <ScrubbyNumberInput ariaLabel="Path Trim Start" step={1} unit="%" value={selectedClip.pathProps.trimStart}
                  onChange={(value) => onUpdatePathProps(selectedClip.id, { trimStart: value })}
                  className="w-[78px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Trim End ({selectedClip.pathProps.trimEnd}%)
                </label>
                <ScrubbyNumberInput ariaLabel="Path Trim End" step={1} unit="%" value={selectedClip.pathProps.trimEnd}
                  onChange={(value) => onUpdatePathProps(selectedClip.id, { trimEnd: value })}
                  className="w-[78px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
            <RgbColorControl label="Path Fill" value={selectedClip.pathProps.fillColor}
              onChange={(fillColor) => onUpdatePathProps(selectedClip.id, { fillColor, fillGradient: undefined })} />
            <GradientEditor label="Path Fill Gradient" value={selectedClip.pathProps.fillGradient}
              fallbackStart={selectedClip.pathProps.fillColor === 'transparent' ? '#38BDF8' : selectedClip.pathProps.fillColor}
              fallbackEnd={selectedClip.pathProps.strokeColor}
              onChange={(fillGradient) => onUpdatePathProps(selectedClip.id, { fillGradient })} />
            <button type="button" onClick={() => onUpdatePathProps(selectedClip.id, { fillColor: 'transparent', fillGradient: undefined, fillOpacity: 100 })}
              className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">Clear Path Fill</button>
            <label className="block space-y-1">
              <span className="flex justify-between text-[10px] text-[#9BA1AD]"><span>Fill Opacity</span><span className="font-mono text-[#C4B5FD]">{selectedClip.pathProps.fillOpacity ?? 100}%</span></span>
              <input type="range" min={0} max={100} step={1} value={selectedClip.pathProps.fillOpacity ?? 100}
                onChange={(event) => onUpdatePathProps(selectedClip.id, { fillOpacity: Number(event.target.value) })}
                className="w-full accent-[#8B5CF6]" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => onUpdatePathProps(selectedClip.id, { closed: !selectedClip.pathProps!.closed })}
                aria-pressed={selectedClip.pathProps.closed}
                className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">
                {selectedClip.pathProps.closed ? 'Open Path' : 'Close Path for Fill'}
              </button>
              <button type="button" onClick={() => onUpdatePathProps(selectedClip.id, { dashed: !selectedClip.pathProps!.dashed })}
                aria-pressed={selectedClip.pathProps.dashed}
                className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">
                {selectedClip.pathProps.dashed ? 'Solid Stroke' : 'Dashed Stroke'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#9BA1AD]">Stroke Width · {selectedClip.pathProps.strokeWidth}px</label>
                <ScrubbyNumberInput ariaLabel="Path Stroke Width" step={0.5} value={selectedClip.pathProps.strokeWidth}
                  onChange={(strokeWidth) => onUpdatePathProps(selectedClip.id, { strokeWidth: Math.max(0, strokeWidth) })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
              </div>
              <div className="flex items-end">
                <RgbColorControl compact label="Path Stroke" value={selectedClip.pathProps.strokeColor}
                  onChange={(color) => onUpdatePathProps(selectedClip.id, { strokeColor: color, strokeGradient: undefined })} />
              </div>
            </div>
            {!selectedClip.pathProps.closed && <p className="text-[9px] text-[#D6A96A]">Close this path to render its fill. Open paths only display the stroke.</p>}
            <GradientEditor label="Path Stroke Gradient" value={selectedClip.pathProps.strokeGradient}
              fallbackStart={selectedClip.pathProps.strokeColor} fallbackEnd={selectedClip.pathProps.fillColor}
              onChange={(strokeGradient) => onUpdatePathProps(selectedClip.id, { strokeGradient })} />
          </div>
        )}

        {/* Text Layer Properties — direct typography controls, no preset palette. */}
        {selectedClip.kind === 'text' && selectedClip.textProps && (
          <div className="p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E6E8EC]">Text & Typography</span>
              <button
                type="button"
                onClick={() => onToggle3D(selectedClip.id)}
                aria-pressed={selectedClip.is3D}
                className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors ${selectedClip.is3D ? 'bg-[#8B5CF6] text-white' : 'bg-[#232730] text-[#C8CDD6] hover:text-white'}`}
              >
                {selectedClip.is3D ? '3D Text On' : 'Enable 3D Text'}
              </button>
            </div>
            <input
              type="text"
              aria-label="Text Content"
              value={selectedClip.textProps.text}
              onChange={(e) => onUpdateTextProps(selectedClip.id, { text: e.target.value })}
              className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#3B82F6]"
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] text-[#9BA1AD]">System Font
                <select
                  aria-label="System Font Family"
                  value={selectedClip.textProps.fontFamily ?? 'Plus Jakarta Sans'}
                  onChange={(event) => onUpdateTextProps(selectedClip.id, {
                    fontFamily: event.target.value,
                    fontAssetData: undefined,
                    fontAssetName: undefined,
                  })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white"
                >
                  <optgroup label={`Installed System Fonts · ${systemFonts.length}`}>
                    {!systemFonts.includes(selectedClip.textProps.fontFamily ?? 'Plus Jakarta Sans') && (
                      <option value={selectedClip.textProps.fontFamily ?? 'Plus Jakarta Sans'}>Current · {selectedClip.textProps.fontFamily}</option>
                    )}
                    {systemFonts.map((font) => <option key={font} value={font}>{font}</option>)}
                  </optgroup>
                </select>
              </label>
              <label className="text-[10px] text-[#9BA1AD]">Text Preset
                <select
                  aria-label="Text Design Preset"
                  value=""
                  onChange={(event) => {
                    const preset = TEXT_DESIGNS.find((item) => item.id === event.target.value);
                    if (!preset) return;
                    if (preset.enable3D && !selectedClip.is3D) onToggle3D(selectedClip.id);
                    onUpdateTextProps(selectedClip.id, {
                      ...preset.props,
                      fontAssetData: undefined,
                      fontAssetName: undefined,
                    });
                  }}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white"
                >
                  <option value="">Choose from {TEXT_DESIGNS.length} presets…</option>
                  {TEXT_DESIGN_CATEGORIES.map((category) => (
                    <optgroup key={category} label={category}>
                      {TEXT_DESIGNS.filter((preset) => preset.category === category).map((preset) => (
                        <option key={preset.id} value={preset.id}>{preset.name}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            </div>
            <details className="rounded-lg border border-[#303744] bg-[#11151B] p-2.5">
              <summary className="cursor-pointer select-none text-[10px] font-semibold text-[#9FB6D3]">More Typography · Appearance · Animation</summary>
              <div className="pt-3 space-y-3">
              <div className="col-span-2 space-y-1.5">
                <input type="file" accept=".ttf,.otf,.woff,font/ttf,font/otf,font/woff" aria-label="Import custom 3D font"
                  onChange={importTextFont} className="hidden" id="kinetix-text-font-upload" />
                <label htmlFor="kinetix-text-font-upload" className="flex cursor-pointer items-center justify-center gap-2 rounded border border-[#3D5574] bg-[#17263A] px-2 py-2 text-[10px] font-semibold text-[#C9DFFF] hover:border-[#73A9E8]">
                  <Upload className="h-3.5 w-3.5" />
                  {selectedClip.textProps.fontAssetName ? `Replace Font · ${selectedClip.textProps.fontAssetName}` : 'Import TTF / OTF / WOFF for 3D Geometry'}
                </label>
                {selectedClip.textProps.fontAssetName && (
                  <button type="button" onClick={() => onUpdateTextProps(selectedClip.id, { fontAssetData: undefined, fontAssetName: undefined, fontFamily: 'Plus Jakarta Sans' })}
                    className="text-[9px] text-[#A9B6C8] underline decoration-[#52677F] underline-offset-2">Remove embedded font</button>
                )}
                {textFontError && <p role="alert" className="text-[9px] leading-4 text-[#F3A5A5]">{textFontError}</p>}
                <p className="text-[9px] leading-4 text-[#74859B]">The font file is embedded in this text layer. Its vector outlines create real extruded glyph meshes; a CPU depth fallback preserves the chosen font when WebGL is unavailable.</p>
              </div>
              <label className="text-[10px] text-[#9BA1AD]">Alignment
                <select aria-label="Text Alignment" value={selectedClip.textProps.align}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { align: e.target.value as 'left' | 'center' | 'right' | 'justify' })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white">
                  <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option><option value="justify">Justify</option>
                </select>
              </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] text-[#9BA1AD]">Font Style
                <select aria-label="Text Font Style"
                  value={selectedClip.textProps.fontStyle === 'italic' ? (selectedClip.textProps.fontWeight >= 600 ? 'bold-italic' : 'italic') : (selectedClip.textProps.fontWeight >= 600 ? 'bold' : 'regular')}
                  onChange={(e) => {
                    const style = e.target.value;
                    onUpdateTextProps(selectedClip.id, {
                      fontStyle: style === 'italic' || style === 'bold-italic' ? 'italic' : 'normal',
                      fontWeight: style === 'bold' || style === 'bold-italic' ? 700 : 400,
                    });
                  }}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white">
                  <option value="regular">Regular</option><option value="bold">Bold</option><option value="italic">Italic</option><option value="bold-italic">Bold Italic</option>
                </select>
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Font Weight · {selectedClip.textProps.fontWeight}
                <ScrubbyNumberInput ariaLabel="Font Weight" step={100} value={selectedClip.textProps.fontWeight}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { fontWeight: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[10px] text-[#9BA1AD]">
                Font Size · {selectedClip.textProps.fontSize}px
                <ScrubbyNumberInput ariaLabel="Font Size" step={1} unit="px" value={selectedClip.textProps.fontSize}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { fontSize: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Tracking · {selectedClip.textProps.letterSpacing}px
                <ScrubbyNumberInput ariaLabel="Letter Spacing" step={1} unit="px" value={selectedClip.textProps.letterSpacing}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { letterSpacing: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Line Height · {Math.round(selectedClip.textProps.lineHeight ?? selectedClip.textProps.fontSize * 1.22)}px
                <ScrubbyNumberInput ariaLabel="Line Height" step={1} unit="px" value={selectedClip.textProps.lineHeight ?? Math.round(selectedClip.textProps.fontSize * 1.22)}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { lineHeight: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Baseline Shift · {selectedClip.textProps.baselineShift ?? 0}px
                <ScrubbyNumberInput ariaLabel="Baseline Shift" step={1} unit="px" value={selectedClip.textProps.baselineShift ?? 0}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { baselineShift: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Outline · {selectedClip.textProps.strokeWidth ?? 0}px
                <ScrubbyNumberInput ariaLabel="Text Outline Width" step={0.5} unit="px" value={selectedClip.textProps.strokeWidth ?? 0}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { strokeWidth: value, strokeEnabled: value > 0 })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
            </div>
            <div className="space-y-2">
              <RgbColorControl label="Text Fill" value={selectedClip.textProps.color}
                onChange={(color) => onUpdateTextProps(selectedClip.id, { color, fillGradient: undefined })} />
              <RgbColorControl label="Text Outline" value={selectedClip.textProps.strokeColor ?? '#0F172A'}
                onChange={(strokeColor) => onUpdateTextProps(selectedClip.id, { strokeColor, strokeGradient: undefined, strokeEnabled: true })} />
              <div className="flex justify-end -mt-1">
                <button type="button" aria-label="Remove text outline" title="Remove text border"
                  onClick={() => onUpdateTextProps(selectedClip.id, { strokeEnabled: false, strokeWidth: 0, strokeColor: undefined, strokeGradient: undefined })}
                  className="rounded px-2 py-0.5 text-[10px] font-semibold text-[#9BA1AD] border border-[#303744] bg-[#11151B] hover:border-[#60A5FA] hover:text-white">None</button>
              </div>
              <RgbColorControl label="Text Background" value={selectedClip.textProps.backgroundColor ?? '#111827'}
                onChange={(backgroundColor) => onUpdateTextProps(selectedClip.id, { backgroundColor, backgroundEnabled: true })} />
              <div className="flex justify-end -mt-1">
                <button type="button" aria-label="Remove text background" title="Remove text background box"
                  onClick={() => onUpdateTextProps(selectedClip.id, { backgroundEnabled: false, backgroundColor: undefined })}
                  className="rounded px-2 py-0.5 text-[10px] font-semibold text-[#9BA1AD] border border-[#303744] bg-[#11151B] hover:border-[#60A5FA] hover:text-white">None</button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[10px] text-[#9BA1AD]">
                Background Padding · {selectedClip.textProps.backgroundPadding ?? 16}px
                <ScrubbyNumberInput ariaLabel="Text Background Padding" step={1} unit="px" value={selectedClip.textProps.backgroundPadding ?? 16}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { backgroundPadding: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Corner Radius · {selectedClip.textProps.backgroundRadius ?? 6}px
                <ScrubbyNumberInput ariaLabel="Text Background Corner Radius" step={1} unit="px" value={selectedClip.textProps.backgroundRadius ?? 6}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { backgroundRadius: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
            </div>
            <GradientEditor label="Text Fill Gradient · Linear / Radial" value={selectedClip.textProps.fillGradient}
              fallbackStart={selectedClip.textProps.color} fallbackEnd={selectedClip.textProps.strokeColor ?? '#38BDF8'}
              onChange={(fillGradient) => onUpdateTextProps(selectedClip.id, { fillGradient })} />
            <GradientEditor label="Text Outline Gradient" value={selectedClip.textProps.strokeGradient}
              fallbackStart={selectedClip.textProps.strokeColor ?? '#0F172A'} fallbackEnd={selectedClip.textProps.color}
              onChange={(strokeGradient) => onUpdateTextProps(selectedClip.id, { strokeGradient, strokeEnabled: true })} />
            <div className="rounded-md border border-[#303744] bg-[#11151B] p-2.5 space-y-2">
              <label className="flex items-center gap-2 text-[11px] font-semibold text-[#D4E4F8]">
                <input type="checkbox" checked={Boolean(selectedClip.textProps.shadowEnabled)}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { shadowEnabled: e.target.checked })}
                  className="accent-[#60A5FA]" />
                Drop Shadow
              </label>
              {selectedClip.textProps.shadowEnabled && (
                <>
                  <RgbColorControl compact label="Shadow Color" value={selectedClip.textProps.shadowColor ?? '#000000'}
                    onChange={(shadowColor) => onUpdateTextProps(selectedClip.id, { shadowColor })} />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Distance · {selectedClip.textProps.shadowDistance ?? 6}px
                      <ScrubbyNumberInput ariaLabel="Shadow Distance" step={1} unit="px" value={selectedClip.textProps.shadowDistance ?? 6}
                        onChange={(value) => onUpdateTextProps(selectedClip.id, { shadowDistance: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Blur · {selectedClip.textProps.shadowBlur ?? 12}px
                      <ScrubbyNumberInput ariaLabel="Shadow Blur" step={1} unit="px" value={selectedClip.textProps.shadowBlur ?? 12}
                        onChange={(value) => onUpdateTextProps(selectedClip.id, { shadowBlur: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Opacity · {selectedClip.textProps.shadowOpacity ?? 70}%
                      <ScrubbyNumberInput ariaLabel="Shadow Opacity" step={1} unit="%" value={selectedClip.textProps.shadowOpacity ?? 70}
                        onChange={(value) => onUpdateTextProps(selectedClip.id, { shadowOpacity: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Angle · {selectedClip.textProps.shadowAngle ?? 45}°
                      <ScrubbyNumberInput ariaLabel="Shadow Angle" step={1} unit="°" value={selectedClip.textProps.shadowAngle ?? 45}
                        onChange={(value) => onUpdateTextProps(selectedClip.id, { shadowAngle: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                    </label>
                  </div>
                </>
              )}
            </div>
            {selectedClip.is3D && (
              <div className="rounded border border-[#8B5CF6]/40 bg-[#171422] p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#C4B5FD]">3D Text Extrusion</span>
                  <span className="text-[10px] font-mono-tabular text-[#DDD6FE]">{selectedClip.textProps.extrusionDepth ?? 24}px</span>
                </div>
                <ScrubbyNumberInput ariaLabel="3D Text Extrusion Depth" step={1} unit="px" value={selectedClip.textProps.extrusionDepth ?? 24}
                  onChange={(value) => onUpdateTextProps(selectedClip.id, { extrusionDepth: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[10px] text-[#9BA1AD]">Extrusion Angle · {selectedClip.textProps.extrusionAngle ?? 60}°
                    <ScrubbyNumberInput ariaLabel="3D Text Extrusion Angle" step={1} unit="°" value={selectedClip.textProps.extrusionAngle ?? 60}
                      onChange={(value) => onUpdateTextProps(selectedClip.id, { extrusionAngle: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Size · {selectedClip.textProps.bevelSize ?? 0}px
                    <ScrubbyNumberInput ariaLabel="3D Text Bevel Size" step={0.5} unit="px" value={selectedClip.textProps.bevelSize ?? 0}
                      onChange={(value) => onUpdateTextProps(selectedClip.id, { bevelSize: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2 items-end">
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Passes
                    <ScrubbyNumberInput ariaLabel="3D Text Bevel Passes" step={1} value={selectedClip.textProps.bevelSegments ?? 3}
                      onChange={(value) => onUpdateTextProps(selectedClip.id, { bevelSegments: Math.round(value) })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                  <span className="text-[9px] text-[#7E8594] pb-1">Face fill remains editable above</span>
                </div>
                <RgbColorControl compact label="Side Material" value={selectedClip.textProps.extrusionColor ?? '#334155'}
                  onChange={(extrusionColor) => onUpdateTextProps(selectedClip.id, { extrusionColor })} />
                <RgbColorControl compact label="Bevel Highlight" value={selectedClip.textProps.bevelColor ?? '#F8FAFC'}
                  onChange={(bevelColor) => onUpdateTextProps(selectedClip.id, { bevelColor })} />
                <span className="text-[9px] text-[#8B95A7]">Uploaded OpenType fonts are converted from their actual vector contours into editable extruded geometry. Without an uploaded font, the bundled mesh font remains the compact default; missing glyphs and WebGL loss use the selected font's CPU depth-render fallback.</span>
              </div>
            )}

            <div className="pt-2 border-t border-[#2B303A] space-y-2">
              <div className="text-[10px] font-semibold text-[#9BA1AD] uppercase tracking-wider">Text Animation</div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#C8CDD6]">Animator</label>
                <select
                  aria-label="Text Animator Preset"
                  value={selectedClip.textProps.animator ?? 'none'}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { animator: e.target.value as TextAnimatorPreset })}
                  className="w-48 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
                >
                  <option value="none">Static / Keyframed</option>
                  <option value="typewriter">Typewriter</option>
                  <option value="slide-up">Slide-Up</option>
                  <option value="word-pop">Word-by-Word Pop</option>
                  <option value="glitch-decode">Glitch Decode</option>
                  {Array.from(new Set(TEXT_ANIMATORS.map((animator) => animator.category))).map((category) => (
                    <optgroup key={category} label={category}>
                      {TEXT_ANIMATORS.filter((animator) => animator.category === category).map((animator) => (
                        <option key={animator.id} value={animator.id}>{animator.name}</option>
                      ))}
                    </optgroup>
                  ))}
                  <optgroup label="Legacy · Existing Projects">
                    {LEGACY_TEXT_ANIMATORS.map((animator) => (
                      <option key={animator.id} value={animator.id}>{animator.name}</option>
                    ))}
                  </optgroup>
                </select>
              </div>
              {selectedClip.textProps.animator && selectedClip.textProps.animator !== 'none' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="text-[10px] text-[#9BA1AD]">Strength ({Math.round(selectedClip.textProps.animatorIntensity ?? 100)}%)
                    <input type="range" aria-label="Text Animator Strength" min={0} max={200} step={1}
                      value={selectedClip.textProps.animatorIntensity ?? 100}
                      onChange={(e) => onUpdateTextProps(selectedClip.id, { animatorIntensity: Number(e.target.value) })}
                      className="w-full accent-[#60A5FA]" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Duration ({(selectedClip.textProps.animatorDuration ?? 0.65).toFixed(2)}s)
                    <input type="range" aria-label="Text Animator Duration" min={0.15} max={3} step={0.05}
                      value={selectedClip.textProps.animatorDuration ?? 0.65}
                      onChange={(e) => onUpdateTextProps(selectedClip.id, { animatorDuration: Number(e.target.value) })}
                      className="w-full accent-[#60A5FA]" />
                  </label>
                </div>
              )}
            </div>
              </div>
            </details>
          </div>
        )}

        {/* Particle System Properties */}
        {selectedClip.kind === 'particles' && selectedClip.particleProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#F59E0B] block">
              CC Particle World
            </span>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Emitter Style</label>
              <select
                aria-label="Particle Style"
                value={selectedClip.particleProps.style}
                onChange={(e) =>
                  onUpdateParticleProps(selectedClip.id, {
                    style: e.target.value as NonNullable<
                      TimelineClip['particleProps']
                    >['style'],
                  })
                }
                className="w-36 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <option value="sparks">Ember Sparks</option>
                <option value="snow">Winter Snow</option>
                <option value="bokeh">Cinema Bokeh</option>
                <option value="matrix">Digital Rain</option>
                <option value="confetti">Celebration Confetti</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#9BA1AD] block mb-1">
                  Count ({selectedClip.particleProps.count})
                </label>
                <ScrubbyNumberInput ariaLabel="Particle Count" step={1} value={selectedClip.particleProps.count}
                  onChange={(value) => onUpdateParticleProps(selectedClip.id, { count: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[10px] text-[#9BA1AD] block mb-1">
                  Speed ({selectedClip.particleProps.speed}x)
                </label>
                <ScrubbyNumberInput ariaLabel="Particle Speed" step={0.2} unit="x" value={selectedClip.particleProps.speed}
                  onChange={(value) => onUpdateParticleProps(selectedClip.id, { speed: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
            <RgbColorControl compact label="Particle Color" value={selectedClip.particleProps.color}
              onChange={(color) => onUpdateParticleProps(selectedClip.id, { color })} />
          </div>
        )}

        {/* Audio Visualizer Properties */}
        {selectedClip.kind === 'visualizer' && selectedClip.visualizerProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#14B8A6] block">
              Audio Spectrum Analyzer
            </span>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Style</label>
              <select
                aria-label="Visualizer Style"
                value={selectedClip.visualizerProps.style}
                onChange={(e) =>
                  onUpdateVisualizerProps(selectedClip.id, {
                    style: e.target.value as 'bars' | 'radial' | 'waveform',
                  })
                }
                className="w-36 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <option value="bars">Frequency Bars</option>
                <option value="radial">Radial Polar Ring</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-[#9BA1AD] block mb-1">
                Sensitivity ({selectedClip.visualizerProps.sensitivity.toFixed(1)}x)
              </label>
              <ScrubbyNumberInput ariaLabel="Visualizer Sensitivity" step={0.1} unit="x" value={selectedClip.visualizerProps.sensitivity}
                onChange={(value) => onUpdateVisualizerProps(selectedClip.id, { sensitivity: value })}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
            </div>
          </div>
        )}

        {/* Shape Layer Properties */}
        {selectedClip.kind === 'shape' && selectedClip.shapeProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Vector Shape
            </span>
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <label className="text-[10px] text-[#9BA1AD]">Shape Type
                <select aria-label="Vector Shape Type" value={selectedClip.shapeProps.shapeType}
                  onChange={(event) => onUpdateShapeProps(selectedClip.id, { shapeType: event.target.value as NonNullable<TimelineClip['shapeProps']>['shapeType'] })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-[11px] text-white">
                  {(['rect','rounded-rect','circle','ellipse','triangle','diamond','pentagon','hexagon','heptagon','octagon','star','star-6','burst','arrow','chevron','cross','plus','minus','trapezoid','parallelogram','speech-bubble','cloud','lightning','line','lower-third','ring','polygon'] as NonNullable<TimelineClip['shapeProps']>['shapeType'][]).map((shape) => (
                    <option key={shape} value={shape}>{shape.replace(/-/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}</option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={() => onToggle3D(selectedClip.id)} aria-pressed={selectedClip.is3D}
                className={`rounded border px-2 py-1.5 text-[9px] font-semibold ${selectedClip.is3D ? 'border-[#8B5CF6] bg-[#34214E] text-[#E9D5FF]' : 'border-[#344255] bg-[#111720] text-[#C8D5E6]'}`}>
                {selectedClip.is3D ? '3D On' : 'Enable 3D'}
              </button>
            </div>
            <details className="rounded-lg border border-[#303744] bg-[#11151B] p-2.5">
              <summary className="cursor-pointer select-none text-[10px] font-semibold text-[#9FB6D3]">Shape Appearance · Stroke · 3D Geometry</summary>
              <div className="pt-3 space-y-2.5">
            {selectedClip.is3D ? (
              <div className="rounded bg-[#111215] border border-[#8B5CF6]/30 p-2 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#C4B5FD] font-medium">3D Extrusion Depth</span>
                  <span className="font-mono-tabular text-[#C4B5FD]">{selectedClip.shapeProps.depth ?? 0}</span>
                </div>
                <ScrubbyNumberInput ariaLabel="3D Shape Extrusion Depth" step={1} unit="px" value={selectedClip.shapeProps.depth ?? 0}
                  onChange={(value) => onUpdateShapeProps(selectedClip.id, { depth: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Size · {selectedClip.shapeProps.bevelSize ?? 0}px
                    <ScrubbyNumberInput ariaLabel="3D Shape Bevel Size" step={0.5} unit="px" value={selectedClip.shapeProps.bevelSize ?? 0}
                      onChange={(value) => onUpdateShapeProps(selectedClip.id, { bevelSize: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Passes
                    <ScrubbyNumberInput ariaLabel="3D Shape Bevel Passes" step={1} value={selectedClip.shapeProps.bevelSegments ?? 3}
                      onChange={(value) => onUpdateShapeProps(selectedClip.id, { bevelSegments: Math.round(value) })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                </div>
                <RgbColorControl compact label="Side Material" value={selectedClip.shapeProps.sideColor ?? '#334155'}
                  onChange={(sideColor) => onUpdateShapeProps(selectedClip.id, { sideColor })} />
                <RgbColorControl compact label="Bevel Highlight" value={selectedClip.shapeProps.bevelColor ?? '#F8FAFC'}
                  onChange={(bevelColor) => onUpdateShapeProps(selectedClip.id, { bevelColor })} />
                <span className="text-[9px] text-[#7E8594] block">Shape layers use editable vector outlines extruded into real beveled geometry; side material, bevel segments and bevel-edge accent remain independently adjustable.</span>
              </div>
            ) : (
              <div className="text-[10px] text-[#7E8594]">Enable the 3D switch above to extrude this shape</div>
            )}
            <RgbColorControl label="Shape Fill" value={selectedClip.shapeProps.fillColor}
              onChange={(fillColor) => onUpdateShapeProps(selectedClip.id, { fillColor, fillGradient: undefined })} />
            <GradientEditor label="Shape Fill Gradient" value={selectedClip.shapeProps.fillGradient}
              fallbackStart={selectedClip.shapeProps.fillColor === 'transparent' ? '#38BDF8' : selectedClip.shapeProps.fillColor}
              fallbackEnd={selectedClip.shapeProps.strokeColor}
              onChange={(fillGradient) => onUpdateShapeProps(selectedClip.id, { fillGradient })} />
            <label className="block space-y-1">
              <span className="flex justify-between text-[10px] text-[#9BA1AD]"><span>Fill Opacity</span><span className="font-mono text-[#C4B5FD]">{selectedClip.shapeProps.fillOpacity ?? 100}%</span></span>
              <input type="range" min={0} max={100} step={1} value={selectedClip.shapeProps.fillOpacity ?? 100}
                onChange={(event) => onUpdateShapeProps(selectedClip.id, { fillOpacity: Number(event.target.value) })}
                className="w-full accent-[#8B5CF6]" />
            </label>
            <button type="button" onClick={() => onUpdateShapeProps(selectedClip.id, { fillColor: 'transparent', fillGradient: undefined, fillOpacity: 100 })}
              className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">Clear Shape Fill</button>
            <GradientEditor label="Shape Stroke Gradient" value={selectedClip.shapeProps.strokeGradient}
              fallbackStart={selectedClip.shapeProps.strokeColor} fallbackEnd={selectedClip.shapeProps.fillColor}
              onChange={(strokeGradient) => onUpdateShapeProps(selectedClip.id, { strokeGradient })} />
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Shape Style</label>
              <select
                aria-label="Shape Style"
                value={selectedClip.shapeProps.shapeType}
                onChange={(e) =>
                  onUpdateShapeProps(selectedClip.id, {
                    shapeType: e.target.value as NonNullable<
                      TimelineClip['shapeProps']
                    >['shapeType'],
                  })
                }
                className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <optgroup label="Basic">
                  <option value="rect">Rectangle</option>
                  <option value="rounded-rect">Rounded Rectangle</option>
                  <option value="circle">Circle</option>
                  <option value="ellipse">Ellipse</option>
                  <option value="ring">Ring</option>
                  <option value="line">Line</option>
                </optgroup>
                <optgroup label="Polygons">
                  <option value="triangle">Triangle</option>
                  <option value="diamond">Diamond</option>
                  <option value="pentagon">Pentagon</option>
                  <option value="hexagon">Hexagon</option>
                  <option value="heptagon">Heptagon</option>
                  <option value="octagon">Octagon</option>
                  <option value="polygon">Custom Polygon</option>
                </optgroup>
                <optgroup label="Stars & Symbols">
                  <option value="star">5-Point Star</option>
                  <option value="star-6">6-Point Star</option>
                  <option value="burst">Burst / Sun</option>
                  <option value="heart">Heart</option>
                  <option value="plus">Plus</option>
                  <option value="minus">Minus</option>
                  <option value="cross">Cross</option>
                  <option value="lightning">Lightning Bolt</option>
                </optgroup>
                <optgroup label="Arrows & UI">
                  <option value="arrow">Arrow</option>
                  <option value="chevron">Chevron</option>
                  <option value="trapezoid">Trapezoid</option>
                  <option value="parallelogram">Parallelogram</option>
                  <option value="speech-bubble">Speech Bubble</option>
                  <option value="cloud">Cloud</option>
                  <option value="lower-third">Lower Third Bar</option>
                </optgroup>
              </select>
            </div>
            <RgbColorControl compact label="Shape Stroke" value={selectedClip.shapeProps.strokeColor}
              onChange={(strokeColor) => onUpdateShapeProps(selectedClip.id, { strokeColor, strokeGradient: undefined })} />
              </div>
            </details>
          </div>
        )}

        {/* Audio Volume & Fades */}
        {(selectedClip.kind === 'audio' || selectedClip.kind === 'video') && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Audio Level &amp; Fades
            </span>
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleStopwatch(selectedClip.id, 'volume')}
                    aria-label="Toggle audio volume keyframing"
                    aria-pressed={(selectedClip.keyframes.volume?.length ?? 0) > 0}
                    title="Enable / disable volume keyframes"
                    className={(selectedClip.keyframes.volume?.length ?? 0) > 0 ? 'text-[#3B82F6]' : 'text-[#6E7685] hover:text-white'}
                  ><Clock className="w-3.5 h-3.5" /></button>
                  <span className="text-[#C8CDD6]">Volume</span>
                  <button
                    type="button"
                    onClick={() => onToggleKeyframeAtPlayhead(selectedClip.id, 'volume')}
                    aria-label="Add or remove volume keyframe at playhead"
                    title="Add / remove volume keyframe"
                    className={(selectedClip.keyframes.volume ?? []).some((key) => Math.abs(key.time - localTime) < 0.05) ? 'text-[#F59E0B]' : 'text-[#6E7685] hover:text-white'}
                  ><Diamond className="w-3 h-3 fill-current" /></button>
                </div>
                <span className="font-mono-tabular text-[#14B8A6]">
                  {Math.round((currentTransform.volume ?? selectedClip.volume))}%
                </span>
              </div>
              <ScrubbyNumberInput ariaLabel="Audio Volume" step={1} unit="%" value={currentTransform.volume ?? selectedClip.volume}
                onChange={(value) => onUpdateProperty(selectedClip.id, 'volume', value)}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
            </div>
            <div className="rounded border border-[#2B303A] bg-[#111215] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#C8CDD6]">Noise Reduction</label>
                <span className="text-[10px] font-mono-tabular text-[#14B8A6]">{selectedClip.noiseReduction ?? 0}%</span>
              </div>
              <ScrubbyNumberInput ariaLabel="Audio Noise Reduction" step={1} unit="%" value={selectedClip.noiseReduction ?? 0}
                onChange={(value) => onUpdateAudioProps(selectedClip.id, { noiseReduction: value })}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              <span className="text-[9px] text-[#707A89]">Adaptive noise gate and low-frequency rumble cut</span>
            </div>
            <div className="rounded border border-[#2B303A] bg-[#111215] p-2 space-y-2">
              <label className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Voiceover Source</span>
                <input
                  type="checkbox"
                  aria-label="Mark clip as voiceover"
                  checked={Boolean(selectedClip.isVoiceover)}
                  onChange={(e) => onUpdateAudioProps(selectedClip.id, {
                    isVoiceover: e.target.checked,
                    ...(e.target.checked ? { duckingEnabled: true } : {}),
                  })}
                  className="accent-[#14B8A6]"
                />
              </label>
              {selectedClip.isVoiceover && (
                <>
                  <label className="flex items-center justify-between text-[10px] text-[#9BA1AD]">
                    <span>Duck Background Music</span>
                    <input
                      type="checkbox"
                      aria-label="Enable background music ducking"
                      checked={selectedClip.duckingEnabled !== false}
                      onChange={(e) => onUpdateAudioProps(selectedClip.id, { duckingEnabled: e.target.checked })}
                      className="accent-[#14B8A6]"
                    />
                  </label>
                  <div>
                    <div className="flex justify-between text-[10px] mb-1">
                      <span className="text-[#9BA1AD]">Duck Amount</span>
                      <span className="font-mono-tabular text-[#14B8A6]">{selectedClip.duckingAmount ?? 12} dB</span>
                    </div>
                    <ScrubbyNumberInput ariaLabel="Voiceover Ducking Amount" step={1} unit="dB" value={selectedClip.duckingAmount ?? 12}
                      onChange={(value) => onUpdateAudioProps(selectedClip.id, { duckingAmount: value })}
                      className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </div>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade In ({selectedClip.fadeIn.toFixed(1)}s)
                </label>
                <ScrubbyNumberInput ariaLabel="Audio Fade In" step={0.1} unit="s" value={selectedClip.fadeIn}
                  onChange={(value) => onUpdateAudioProps(selectedClip.id, { fadeIn: value })}
                  className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade Out ({selectedClip.fadeOut.toFixed(1)}s)
                </label>
                <ScrubbyNumberInput ariaLabel="Audio Fade Out" step={0.1} unit="s" value={selectedClip.fadeOut}
                  onChange={(value) => onUpdateAudioProps(selectedClip.id, { fadeOut: value })}
                  className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
          </div>
        )}

        {/* Layer Mask (Rectangle / Ellipse / Feather / Invert) */}
        {isVisual && selectedClip.kind !== 'null' && selectedClip.kind !== 'adjustment' && (
          <div className="p-3 space-y-2.5">
            {(() => {
              const mask: LayerMask = evaluateClipMask(selectedClip, playheadTime) ?? selectedClip.mask ?? {
                enabled: false,
                shape: 'rect',
                x: 0,
                y: 0,
                width: 65,
                height: 65,
                feather: 0,
                inverted: false,
                opacity: 100,
              };
              const patchMask = (patch: Partial<LayerMask>) =>
                onUpdateMask(selectedClip.id, { ...mask, ...patch });
              const renderMaskField = (
                label: string,
                field: 'x' | 'y' | 'width' | 'height' | 'feather' | 'opacity',
                prop: AnimatableProperty,
                min: number,
                max: number,
                step = 1
              ) => {
                const value = mask[field];
                const keyframes = selectedClip.keyframes[prop] ?? [];
                const keyframingActive = keyframes.length > 0;
                const hasKeyframeHere = keyframes.some((key) => Math.abs(key.time - localTime) <= 0.0005);
                return (
                  <div key={prop} className="min-w-0">
                    <div className="mb-1 flex items-center justify-between gap-1">
                      <label className="truncate text-[10px] text-[#9BA1AD]">
                        {label} ({Number(value.toFixed(1))}{field === 'width' || field === 'height' || field === 'x' || field === 'y' || field === 'opacity' ? '%' : 'px'})
                      </label>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onToggleStopwatch(selectedClip.id, prop)}
                          title={`Toggle ${label} keyframing`}
                          aria-label={`Toggle ${label} keyframing`}
                          aria-pressed={keyframingActive}
                          className={`rounded p-0.5 transition-colors ${keyframingActive ? 'bg-[#3B82F6]/15 text-[#60A5FA]' : 'text-[#6E7685] hover:text-[#C8CDD6]'}`}
                        >
                          <Clock className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleKeyframeAtPlayhead(selectedClip.id, prop)}
                          title={hasKeyframeHere ? `Remove ${label} keyframe` : `Add ${label} keyframe at playhead`}
                          aria-label={`${hasKeyframeHere ? 'Remove' : 'Add'} ${label} keyframe at playhead`}
                          aria-pressed={hasKeyframeHere}
                          className={`rounded p-0.5 transition-colors ${hasKeyframeHere ? 'text-[#F59E0B]' : 'text-[#6E7685] hover:text-[#FBBF24]'}`}
                        >
                          <Diamond className={`h-3 w-3 ${hasKeyframeHere ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    </div>
                    <input
                      type={field === 'opacity' ? 'range' : 'number'}
                      aria-label={label}
                      min={min}
                      max={max}
                      step={step}
                      value={value}
                      onChange={(event) => patchMask({ [field]: Number(event.target.value) } as Partial<LayerMask>)}
                      className="w-full studio-slider"
                    />
                  </div>
                );
              };

              return (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E6E8EC]">
                      Layer Mask
                    </span>
                    <button
                      type="button"
                      onClick={() => patchMask({ enabled: !mask.enabled })}
                      aria-pressed={mask.enabled}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                        mask.enabled
                          ? 'bg-[#F59E0B] text-[#111215]'
                          : 'bg-[#232730] text-[#9BA1AD] hover:text-white'
                      }`}
                    >
                      {mask.enabled ? 'Mask On' : '+ Enable Mask'}
                    </button>
                  </div>

                  {mask.enabled && (
                    <div className="space-y-2 bg-[#14161A] border border-[#262B34] rounded p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <select
                          aria-label="Mask Shape"
                          value={mask.shape}
                          onChange={(e) =>
                            patchMask({
                              shape: e.target.value as 'rect' | 'rounded-rect' | 'ellipse',
                            })
                          }
                          className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
                        >
                          <option value="rect">Rectangle Mask</option>
                          <option value="rounded-rect">Rounded Rectangle Mask</option>
                          <option value="ellipse">Ellipse Mask</option>
                        </select>
                        <label className="flex items-center gap-1.5 text-[11px] text-[#C8CDD6] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mask.inverted}
                            onChange={(e) =>
                              patchMask({ inverted: e.target.checked })
                            }
                            className="accent-[#F59E0B]"
                          />
                          <span>Inverted</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        {renderMaskField('Width', 'width', 'maskWidth', 1, 400, 0.1)}
                        {renderMaskField('Height', 'height', 'maskHeight', 1, 400, 0.1)}
                        {renderMaskField('Offset X', 'x', 'maskX', -200, 200, 0.1)}
                        {renderMaskField('Offset Y', 'y', 'maskY', -200, 200, 0.1)}
                        {renderMaskField('Feather', 'feather', 'maskFeather', 0, 120, 0.1)}
                        {renderMaskField('Opacity', 'opacity', 'maskOpacity', 0, 100, 1)}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* Applied Effects Stack */}
        {isVisual && selectedClip.kind !== 'null' && (
          <div className="p-3 space-y-2.5">
            {selectedClip.rotoBrush?.enabled && selectedClip.rotoBrush.frames.length > 0 && (
              <div className="rounded border border-[#31534A] bg-[#101B19] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#A7F3D0]">Roto Brush · Subject Matte</div>
                    <div className="text-[9px] text-[#86A99A]">{selectedClip.rotoBrush.frames.length} matte frame(s) · manual correction keys + propagated frames</div>
                  </div>
                  <button type="button" onClick={() => onClearRotoBrush?.(selectedClip.id)}
                    className="shrink-0 rounded border border-[#69404B] bg-[#2A1820] px-2 py-1 text-[9px] font-semibold text-[#FDA4AF] hover:bg-[#3A1D27]">
                    Clear
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {([
                    ['feather', 'Edge Feather', 0, 16, 0.1, 'px'],
                    ['choke', 'Matte Choke', -12, 12, 0.1, 'px'],
                    ['edgeContrast', 'Edge Contrast', 0.5, 3, 0.05, '×'],
                  ] as const).map(([key, label, min, max, step, unit]) => {
                    const value = selectedClip.rotoBrush?.[key] ?? 1;
                    return (
                      <label key={key} className="block text-[9px] text-[#A8C7BA]">
                        <span className="flex items-center justify-between"><span>{label}</span><span className="font-mono-tabular">{value.toFixed(2)}{unit}</span></span>
                        <input type="range" min={min} max={max} step={step} value={value}
                          onChange={(event) => onUpdateRotoBrush?.(selectedClip.id, { [key]: Number(event.target.value) })}
                          className="mt-1 w-full studio-slider" />
                      </label>
                    );
                  })}
                </div>
                {selectedClip.kind === 'video' && (
                  <div className="space-y-2 border-t border-[#31534A] pt-2">
                    <button type="button" disabled={rotoPropagationBusy || !onPropagateRotoBrush}
                      onClick={() => void runRotoPropagation()}
                      className="flex w-full items-center justify-center gap-2 rounded bg-[#0F766E] px-2 py-2 text-[10px] font-semibold text-white hover:bg-[#0D9488] disabled:cursor-not-allowed disabled:opacity-45">
                      <Activity className={rotoPropagationBusy ? 'h-3.5 w-3.5 animate-pulse' : 'h-3.5 w-3.5'} />
                      {rotoPropagationBusy ? 'Tracking subject · ' + Math.round(rotoPropagationProgress * 100) + '%' : 'Track + Propagate Matte · Full Clip'}
                    </button>
                    {rotoPropagationBusy && <div className="h-1 overflow-hidden rounded-full bg-[#263B36]"><div className="h-full bg-[#5EEAD4] transition-[width]" style={{ width: (rotoPropagationProgress * 100) + '%' }} /></div>}
                    {rotoPropagationNotice && <div role="status" className="text-[9px] leading-4 text-[#99F6C5]">{rotoPropagationNotice}</div>}
                    {rotoPropagationError && <div role="alert" className="text-[9px] leading-4 text-[#FCA5A5]">{rotoPropagationError}</div>}
                    <p className="text-[9px] leading-4 text-[#86A99A]">Create one clean matte at the playhead, then run tracking. Optical flow follows the subject forward and backward; low-confidence frames are selectively refined. Keep adding manual correction keys for occlusions or major scene changes.</p>
                  </div>
                )}
                <p className="text-[9px] leading-4 text-[#86A99A]">Shift-click adds missing subject areas. Alt-click marks unwanted background. Edge Feather, Matte Choke and Edge Contrast remain non-destructive.</p>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E6E8EC]">Effects</span>
            </div>

            {selectedClip.effects.length === 0 ? (
              <div className="px-2 py-1.5 text-[10px] text-[#69778B]">No effects applied</div>
            ) : (
              <div className="space-y-2">
                {selectedClip.effects.map((fx, effectIndex) => {
                  const expanded = expandedAppliedEffectIds.includes(fx.id);
                  return (
                  <div
                    key={fx.id}
                    className={`rounded border p-2.5 space-y-2 ${expanded ? 'border-[#51416F] bg-[#17151E]' : 'border-[#262B34] bg-[#14161A]'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpandedAppliedEffectIds((current) => expanded ? current.filter((id) => id !== fx.id) : [...current, fx.id])}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#A78BFA] transition-transform ${expanded ? 'rotate-180' : ''}`} />
                        <span className="truncate text-xs font-medium text-[#E6E8EC]">{fx.name}</span>
                        <span className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-semibold ${fx.enabled ? 'bg-[#17372E] text-[#73D9B3]' : 'bg-[#252A33] text-[#929CAB]'}`}>{fx.enabled ? 'ON' : 'BYPASS'}</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button type="button" disabled={effectIndex === 0}
                          onClick={() => onMoveEffect(selectedClip.id, fx.id, 'up')}
                          aria-label={`Move ${fx.name} up`} title="Move effect earlier in stack"
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" disabled={effectIndex === selectedClip.effects.length - 1}
                          onClick={() => onMoveEffect(selectedClip.id, fx.id, 'down')}
                          aria-label={`Move ${fx.name} down`} title="Move effect later in stack"
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed">
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => onResetEffect(selectedClip.id, fx.id)}
                          title="Reset this effect and clear its animation"
                          aria-label={`Reset ${fx.name}`}
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-[#FBBF24]">
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleEffect(selectedClip.id, fx.id)}
                          aria-label={`Toggle ${fx.name}`}
                          className={`p-1 rounded transition-colors ${
                            fx.enabled
                              ? 'text-[#8B5CF6]'
                              : 'text-[#6E7685] hover:text-white'
                          }`}
                        >
                          {fx.enabled ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveEffect(selectedClip.id, fx.id)}
                          aria-label={`Remove ${fx.name}`}
                          className="p-1 rounded text-[#6E7685] hover:text-[#EF4444] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {expanded && (
                    <>
                      <div className="rounded border border-[#33435A] bg-[#101821] px-2.5 py-2 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#A8C7EC]">Effect Time Range</span>
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] font-mono-tabular text-[#8DA7C8]">{Math.max(0, (fx.endTime ?? selectedClip.duration) - (fx.startTime ?? 0)).toFixed(2)}s active</span>
                            <button type="button" onClick={() => onUpdateEffectRange?.(selectedClip.id, fx.id, 0, selectedClip.duration)}
                              className="rounded px-1.5 py-0.5 text-[8px] font-semibold text-[#AFC8E8] hover:bg-[#253448]">Full Clip</button>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[9px] text-[#8493A8]">In · seconds
                            <ScrubbyNumberInput ariaLabel={`${fx.name} effect in time`} step={0.01} unit="s"
                              value={fx.startTime ?? 0}
                              onChange={(value) => {
                                const start = Math.max(0, Math.min(selectedClip.duration - 0.01, value));
                                const end = Math.max(start + 0.01, Math.min(selectedClip.duration, fx.endTime ?? selectedClip.duration));
                                onUpdateEffectRange?.(selectedClip.id, fx.id, start, end);
                              }}
                              className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                          </label>
                          <label className="text-[9px] text-[#8493A8]">Out · seconds
                            <ScrubbyNumberInput ariaLabel={`${fx.name} effect out time`} step={0.01} unit="s"
                              value={fx.endTime ?? selectedClip.duration}
                              onChange={(value) => {
                                const start = Math.max(0, Math.min(selectedClip.duration - 0.01, fx.startTime ?? 0));
                                const end = Math.max(start + 0.01, Math.min(selectedClip.duration, value));
                                onUpdateEffectRange?.(selectedClip.id, fx.id, start, end);
                              }}
                              className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                          </label>
                        </div>
                      </div>
                      {fx.nativeOpenFx && (
                        <div className="rounded border border-[#5B4A32] bg-[#211C15] px-2.5 py-2 text-[9px] leading-4 text-[#D7C29F]">
                          <div className="font-semibold text-[#F2D6A6]">Native OpenFX · CPU preview host</div>
                          <div className="mt-1 break-all font-mono">{fx.nativeOpenFx.identifier} · API {fx.nativeOpenFx.apiVersion} · v{fx.nativeOpenFx.versionMajor}.{fx.nativeOpenFx.versionMinor}</div>
                          The effect runs in an isolated CPU worker for Program Monitor preview and offline snapshot/video export (8-bit RGBA, up to 4 megapixels per frame). GPU/OpenGL, overlay, generator, transition and multi-input contexts are not supported. Native filters are not real-time playback effects; the plug-in must be re-enabled after restarting Kinetix.
                        </div>
                      )}
                      {fx.nativeOpenFx?.parameters && fx.nativeOpenFx.parameters.length > 0 && (
                        <div className="space-y-2 rounded border border-[#5B4A32] bg-[#1D1913] p-2.5">
                          <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#E8C99B]">OpenFX Parameters</div>
                          {fx.nativeOpenFx.parameters.map((parameter) => {
                            const raw = fx.params[parameter.id] ?? parameter.defaultValue;
                            const value = Math.max(parameter.min, Math.min(parameter.max, raw));
                            return (
                              <label key={parameter.id} className="block text-[9px] text-[#CDBA9B]">
                                <span className="mb-1 flex items-center justify-between gap-2">
                                  <span className="truncate">{parameter.label}</span>
                                  <span className="font-mono-tabular text-[#F0D7B4]">{value.toFixed(2)}</span>
                                </span>
                                <input type="range" min={parameter.min} max={parameter.max} step={parameter.step} value={value}
                                  onChange={(event) => onUpdateEffectParam(selectedClip.id, fx.id, parameter.id, Number(event.target.value))}
                                  className="w-full studio-slider" />
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {fx.type === 'chromakey' && (
                        <div className="rounded border border-[#31534A] bg-[#101B19] p-2.5 space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="text-[9px] text-[#A6C7B9]">Key Method
                              <select aria-label="Keylight matching method"
                                value={Math.round(fx.params.mode ?? 0)}
                                onChange={(event) => onUpdateEffectParam(selectedClip.id, fx.id, 'mode', Number(event.target.value))}
                                className="mt-1 w-full rounded border border-[#31534A] bg-[#0A1311] px-2 py-1.5 text-[10px] text-white">
                                <option value={0}>Chroma / Hue</option>
                                <option value={1}>RGB Distance</option>
                              </select>
                            </label>
                            <div className="flex flex-col justify-end">
                              <button type="button"
                                onClick={() => onUpdateEffectParam(selectedClip.id, fx.id, 'customColor', (fx.params.customColor ?? 0) >= 0.5 ? 0 : 1)}
                                className="rounded border border-[#31534A] bg-[#172823] px-2 py-2 text-[9px] font-semibold text-[#A7F3D0] hover:bg-[#1D382F]">
                                {(fx.params.customColor ?? 0) >= 0.5 ? 'Use Hue Target' : 'Use Custom RGB'}
                              </button>
                            </div>
                          </div>
                          <RgbColorControl compact label="Screen / Key Color"
                            value={'#' + [fx.params.keyRed ?? 0, fx.params.keyGreen ?? 255, fx.params.keyBlue ?? 0]
                              .map((channel) => Math.round(Math.max(0, Math.min(255, channel))).toString(16).padStart(2, '0')).join('')}
                            disabled={(fx.params.customColor ?? 0) < 0.5}
                            onChange={(hex) => {
                              onUpdateEffectParam(selectedClip.id, fx.id, 'keyRed', Number.parseInt(hex.slice(1, 3), 16));
                              onUpdateEffectParam(selectedClip.id, fx.id, 'keyGreen', Number.parseInt(hex.slice(3, 5), 16));
                              onUpdateEffectParam(selectedClip.id, fx.id, 'keyBlue', Number.parseInt(hex.slice(5, 7), 16));
                              onUpdateEffectParam(selectedClip.id, fx.id, 'customColor', 1);
                            }} />
                          <p className="text-[9px] leading-4 text-[#89A99B]">Enable custom RGB to sample an exact screen color. Hue Target remains available for automatic green/blue screen matching.</p>
                        </div>
                      )}
                      {fx.type === 'lumakey' && (
                        <label className="block rounded border border-[#3C4658] bg-[#101821] p-2 text-[9px] text-[#A8B8CC]">Key Side
                          <select aria-label="Luma key side" value={Math.round(fx.params.keySide ?? 0)}
                            onChange={(event) => onUpdateEffectParam(selectedClip.id, fx.id, 'keySide', Number(event.target.value))}
                            className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 text-[10px] text-white">
                            <option value={0}>Remove Dark Areas</option>
                            <option value={1}>Remove Bright Areas</option>
                          </select>
                        </label>
                      )}
                      {Object.entries(fx.params).filter(([key]) =>
                        !(fx.nativeOpenFx?.parameters?.some((parameter) => parameter.id === key)) &&
                        !(fx.type === 'chromakey' && ['keyRed', 'keyGreen', 'keyBlue', 'customColor', 'mode'].includes(key)) &&
                        !(fx.type === 'lumakey' && key === 'keySide')
                      ).map(([key]) => {
                      const step = getParamStep(fx.type, key);
                      const value = evaluateEffectParamValue(fx, key, localTime);
                      const keyframes = fx.keyframes?.[key] ?? [];
                      const sortedKeyframes = [...keyframes].sort((a, b) => a.time - b.time);
                      const previousKeyframe = sortedKeyframes.filter((item) => item.time < localTime - 0.0005).pop();
                      const nextKeyframe = sortedKeyframes.find((item) => item.time > localTime + 0.0005);
                      const keyframingActive = keyframes.length > 0;
                      const hasKeyframeHere = keyframes.some((item) => Math.abs(item.time - localTime) <= 0.0005);
                      return (
                        <div key={key} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button type="button"
                                onClick={() => onToggleEffectParamKeyframing(selectedClip.id, fx.id, key)}
                                title={`Toggle ${fx.name} ${key} animation`}
                                aria-label={`Toggle ${fx.name} ${key} animation`}
                                aria-pressed={keyframingActive}
                                className={keyframingActive ? 'text-[#3B82F6]' : 'text-[#687181] hover:text-white'}>
                                <Clock className="w-3 h-3" />
                              </button>
                              <button type="button" disabled={!previousKeyframe}
                                onClick={() => previousKeyframe && onSeek(selectedClip.start + previousKeyframe.time)}
                                title={previousKeyframe ? `Previous ${key} keyframe` : 'No previous keyframe'} aria-label={`Previous ${fx.name} ${key} keyframe`}
                                className="text-[#738096] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"><ChevronLeft className="w-3 h-3" /></button>
                              <button type="button"
                                onClick={() => onToggleEffectParamKeyframeAtPlayhead(selectedClip.id, fx.id, key)}
                                title={`Add or remove ${key} keyframe at playhead`}
                                aria-label={`Add or remove ${fx.name} ${key} keyframe`}
                                className={hasKeyframeHere ? 'text-[#F59E0B]' : 'text-[#687181] hover:text-white'}>
                                <Diamond className={`w-3 h-3 ${hasKeyframeHere ? 'fill-current' : ''}`} />
                              </button>
                              <button type="button" disabled={!nextKeyframe}
                                onClick={() => nextKeyframe && onSeek(selectedClip.start + nextKeyframe.time)}
                                title={nextKeyframe ? `Next ${key} keyframe` : 'No next keyframe'} aria-label={`Next ${fx.name} ${key} keyframe`}
                                className="text-[#738096] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"><ChevronRight className="w-3 h-3" /></button>
                              <span className="text-[#9BA1AD] capitalize truncate">{key}</span>
                              {keyframingActive && <span className="text-[9px] text-[#8B5CF6]">{keyframes.length} KF</span>}
                            </div>
                            <div className="flex items-center gap-1">
                              <ScrubbyNumberInput ariaLabel={`${fx.name} ${key} numeric value`}
                                step={step} value={Number(value.toFixed(2))}
                                onChange={(next) => onUpdateEffectParam(selectedClip.id, fx.id, key, next)}
                                className="w-[68px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#E0E6F0] focus:border-[#4B75B5] focus:outline-none" />
                              <button type="button"
                                onClick={() => onResetEffectParam(selectedClip.id, fx.id, key)}
                                title={`Reset ${key} to default`} aria-label={`Reset ${fx.name} ${key}`}
                                className="rounded p-1 text-[#697486] hover:bg-[#252C37] hover:text-[#FBBF24]">
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    </>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

function getParamStep(
  type: EffectType,
  key: string
): number {
  const ranges: Partial<Record<EffectType, Record<string, { min: number; max: number; step: number }>>> = {
    blur: { radius: { min: 0, max: 100, step: 0.1 } },
    motionblur: { amount: { min: 0, max: 100, step: 0.1 }, angle: { min: -180, max: 180, step: 1 } },
    glow: { intensity: { min: 0, max: 200, step: 0.1 }, radius: { min: 0, max: 100, step: 0.1 } },
    color: { exposure: { min: 0, max: 300, step: 0.1 }, contrast: { min: 0, max: 300, step: 0.1 }, saturation: { min: 0, max: 300, step: 0.1 }, hue: { min: -180, max: 180, step: 0.1 } },
    hue_sat: { hue: { min: -180, max: 180, step: 0.1 }, saturation: { min: 0, max: 300, step: 0.1 }, lightness: { min: 0, max: 200, step: 0.1 } },
    tint: { warmth: { min: -100, max: 100, step: 0.1 }, amount: { min: 0, max: 100, step: 0.1 } },
    vignette: { amount: { min: 0, max: 100, step: 0.1 }, softness: { min: 0, max: 100, step: 0.1 } },
    chromatic: { shift: { min: 0, max: 40, step: 0.1 } },
    glitch: { amount: { min: 0, max: 100, step: 0.1 }, slices: { min: 2, max: 64, step: 1 } },
    dropshadow: { blur: { min: 0, max: 100, step: 0.1 }, distance: { min: 0, max: 200, step: 0.1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    filmgrain: { amount: { min: 0, max: 100, step: 0.1 }, size: { min: 0.1, max: 10, step: 0.1 } },
    lensflare: { brightness: { min: 0, max: 200, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    wavewarp: { height: { min: 0, max: 100, step: 0.1 }, width: { min: 1, max: 200, step: 0.1 }, speed: { min: 0, max: 20, step: 0.1 } },
    posterize: { levels: { min: 2, max: 64, step: 1 } },
    chromakey: {
      hueTarget: { min: 0, max: 360, step: 1 }, tolerance: { min: 0, max: 180, step: 0.1 }, softness: { min: 0, max: 100, step: 0.1 },
      matteChoke: { min: -40, max: 40, step: 0.1 }, edgeFeather: { min: 0, max: 100, step: 0.1 },
      blackClip: { min: 0, max: 100, step: 0.1 }, whiteClip: { min: 0, max: 100, step: 0.1 },
      alphaContrast: { min: 0, max: 300, step: 0.1 }, alphaGamma: { min: 0.1, max: 4, step: 0.01 },
      alphaBias: { min: -100, max: 100, step: 0.1 }, spillSuppression: { min: 0, max: 100, step: 0.1 },
      spillBalance: { min: 0, max: 100, step: 0.1 }, edgeDecontaminate: { min: 0, max: 100, step: 0.1 },
      preBlur: { min: 0, max: 8, step: 0.1 },
    },
    lumakey: {
      threshold: { min: 0, max: 255, step: 1 }, softness: { min: 0, max: 255, step: 0.1 },
      matteChoke: { min: -40, max: 40, step: 0.1 }, edgeFeather: { min: 0, max: 100, step: 0.1 },
      blackClip: { min: 0, max: 100, step: 0.1 }, whiteClip: { min: 0, max: 100, step: 0.1 },
      alphaContrast: { min: 0, max: 300, step: 0.1 }, alphaGamma: { min: 0.1, max: 4, step: 0.01 },
      alphaBias: { min: -100, max: 100, step: 0.1 },
    },
    spill_suppress: {
      hueTarget: { min: 0, max: 360, step: 1 }, amount: { min: 0, max: 100, step: 0.1 },
      threshold: { min: 0, max: 100, step: 0.1 }, edgeProtect: { min: 0, max: 100, step: 0.1 },
    },
    sharpen: { amount: { min: 0, max: 200, step: 0.1 } },
    pixelate: { size: { min: 2, max: 100, step: 1 } },
    halation: { intensity: { min: 0, max: 150, step: 0.1 }, spread: { min: 0, max: 100, step: 0.1 } },
    threshold: { level: { min: 0, max: 255, step: 1 } },
    solarize: { threshold: { min: 0, max: 255, step: 1 } },
    emboss: { strength: { min: 0, max: 100, step: 1 }, angle: { min: 0, max: 360, step: 1 } },
    edges: { strength: { min: 0, max: 100, step: 1 }, invert: { min: 0, max: 1, step: 1 } },
    radialblur: { amount: { min: 0, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    fastboxblur: { radius: { min: 0, max: 120, step: 0.1 }, iterations: { min: 1, max: 8, step: 1 } },
    directionalblur: { amount: { min: 0, max: 120, step: 0.1 }, angle: { min: -180, max: 180, step: 1 } },
    channelblur: { red: { min: 0, max: 40, step: 0.1 }, green: { min: 0, max: 40, step: 0.1 }, blue: { min: 0, max: 40, step: 0.1 } },
    unsharpmask: { amount: { min: 0, max: 200, step: 0.1 }, radius: { min: 0, max: 20, step: 0.1 }, threshold: { min: 0, max: 100, step: 1 } },
    crossblur: { amount: { min: 0, max: 100, step: 0.1 }, angle: { min: -180, max: 180, step: 1 } },
    blackwhite: { red: { min: 0, max: 200, step: 1 }, green: { min: 0, max: 200, step: 1 }, blue: { min: 0, max: 200, step: 1 } },
    exposure: { stops: { min: -10, max: 10, step: 0.01 }, offset: { min: -1, max: 1, step: 0.01 }, gamma: { min: 0.1, max: 4, step: 0.01 } },
    vibrance: { amount: { min: -100, max: 200, step: 0.1 } },
    duotone: { amount: { min: 0, max: 100, step: 0.1 }, hue1: { min: 0, max: 360, step: 1 }, hue2: { min: 0, max: 360, step: 1 } },
    channelmixer: { red: { min: -200, max: 200, step: 1 }, green: { min: -200, max: 200, step: 1 }, blue: { min: -200, max: 200, step: 1 } },
    bulge: { amount: { min: -100, max: 100, step: 0.1 }, radius: { min: 1, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    spherize: { amount: { min: -100, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    twirl: { angle: { min: -720, max: 720, step: 1 }, radius: { min: 1, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    ripple: { amount: { min: 0, max: 100, step: 0.1 }, frequency: { min: 1, max: 30, step: 0.1 }, speed: { min: 0, max: 20, step: 0.1 } },
    offset: { x: { min: -100, max: 100, step: 0.1 }, y: { min: -100, max: 100, step: 0.1 } },
    kaleidoscope: { segments: { min: 2, max: 32, step: 1 }, rotation: { min: -180, max: 180, step: 1 } },
    turbulentdisplace: { amount: { min: 0, max: 100, step: 0.1 }, size: { min: 2, max: 240, step: 0.1 }, speed: { min: 0, max: 10, step: 0.1 } },
    fourcolorgradient: { blend: { min: 0, max: 100, step: 0.1 }, rotation: { min: -180, max: 180, step: 1 } },
    checkerboard: { size: { min: 4, max: 300, step: 1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    grid: { size: { min: 4, max: 300, step: 1 }, lineWidth: { min: 1, max: 12, step: 1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    lightsweep: { intensity: { min: 0, max: 200, step: 0.1 }, position: { min: -100, max: 200, step: 0.1 }, width: { min: 1, max: 100, step: 0.1 }, angle: { min: -180, max: 180, step: 1 }, speed: { min: -20, max: 20, step: 0.1 } },
    edgeglow: { intensity: { min: 0, max: 200, step: 0.1 }, radius: { min: 0, max: 100, step: 0.1 }, threshold: { min: 0, max: 255, step: 1 } },
    noise: { amount: { min: 0, max: 100, step: 0.1 }, monochrome: { min: 0, max: 1, step: 1 } },
    fractalnoise: { contrast: { min: 0, max: 300, step: 0.1 }, brightness: { min: -100, max: 100, step: 0.1 }, scale: { min: 2, max: 300, step: 0.1 }, evolution: { min: 0, max: 100, step: 0.1 } },
    scanlines: { spacing: { min: 2, max: 20, step: 1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    halftone: { size: { min: 2, max: 24, step: 1 }, angle: { min: -180, max: 180, step: 1 }, contrast: { min: 0.1, max: 3, step: 0.1 } },
    filmdamage: { amount: { min: 0, max: 100, step: 0.1 }, scratches: { min: 0, max: 1, step: 0.01 }, dust: { min: 0, max: 1, step: 0.01 }, flicker: { min: 0, max: 1, step: 0.01 } },
    vhs: { amount: { min: 0, max: 100, step: 0.1 }, tracking: { min: 0, max: 100, step: 0.1 }, noise: { min: 0, max: 100, step: 0.1 }, colorBleed: { min: 0, max: 100, step: 0.1 } },
    lensdistortion: { amount: { min: -100, max: 100, step: 0.1 }, zoom: { min: 50, max: 200, step: 0.1 } },
    bevelalpha: { depth: { min: 0, max: 40, step: 0.1 }, softness: { min: 0, max: 30, step: 0.1 } },
    channelshift: { redX: { min: -40, max: 40, step: 0.1 }, redY: { min: -40, max: 40, step: 0.1 }, greenX: { min: -40, max: 40, step: 0.1 }, greenY: { min: -40, max: 40, step: 0.1 }, blueX: { min: -40, max: 40, step: 0.1 }, blueY: { min: -40, max: 40, step: 0.1 } },
    mattechoker: { amount: { min: -40, max: 40, step: 0.1 }, softness: { min: 0, max: 30, step: 0.1 } },
  };
  const registeredRange = EFFECT_LIBRARY.find((effect) => effect.type === type)?.parameterRanges?.[key];
  return registeredRange?.step ?? ranges[type]?.[key]?.step ?? 0.1;
}
          </div>
        )}

        {/* Particle System Properties */}
        {selectedClip.kind === 'particles' && selectedClip.particleProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#F59E0B] block">
              CC Particle World
            </span>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Emitter Style</label>
              <select
                aria-label="Particle Style"
                value={selectedClip.particleProps.style}
                onChange={(e) =>
                  onUpdateParticleProps(selectedClip.id, {
                    style: e.target.value as NonNullable<
                      TimelineClip['particleProps']
                    >['style'],
                  })
                }
                className="w-36 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <option value="sparks">Ember Sparks</option>
                <option value="snow">Winter Snow</option>
                <option value="bokeh">Cinema Bokeh</option>
                <option value="matrix">Digital Rain</option>
                <option value="confetti">Celebration Confetti</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#9BA1AD] block mb-1">
                  Count ({selectedClip.particleProps.count})
                </label>
                <ScrubbyNumberInput ariaLabel="Particle Count" step={1} value={selectedClip.particleProps.count}
                  onChange={(value) => onUpdateParticleProps(selectedClip.id, { count: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[10px] text-[#9BA1AD] block mb-1">
                  Speed ({selectedClip.particleProps.speed}x)
                </label>
                <ScrubbyNumberInput ariaLabel="Particle Speed" step={0.2} unit="x" value={selectedClip.particleProps.speed}
                  onChange={(value) => onUpdateParticleProps(selectedClip.id, { speed: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
            <RgbColorControl compact label="Particle Color" value={selectedClip.particleProps.color}
              onChange={(color) => onUpdateParticleProps(selectedClip.id, { color })} />
          </div>
        )}

        {/* Audio Visualizer Properties */}
        {selectedClip.kind === 'visualizer' && selectedClip.visualizerProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#14B8A6] block">
              Audio Spectrum Analyzer
            </span>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Style</label>
              <select
                aria-label="Visualizer Style"
                value={selectedClip.visualizerProps.style}
                onChange={(e) =>
                  onUpdateVisualizerProps(selectedClip.id, {
                    style: e.target.value as 'bars' | 'radial' | 'waveform',
                  })
                }
                className="w-36 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <option value="bars">Frequency Bars</option>
                <option value="radial">Radial Polar Ring</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-[#9BA1AD] block mb-1">
                Sensitivity ({selectedClip.visualizerProps.sensitivity.toFixed(1)}x)
              </label>
              <ScrubbyNumberInput ariaLabel="Visualizer Sensitivity" step={0.1} unit="x" value={selectedClip.visualizerProps.sensitivity}
                onChange={(value) => onUpdateVisualizerProps(selectedClip.id, { sensitivity: value })}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
            </div>
          </div>
        )}

        {/* Shape Layer Properties */}
        {selectedClip.kind === 'shape' && selectedClip.shapeProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Vector Shape
            </span>
            {selectedClip.is3D ? (
              <div className="rounded bg-[#111215] border border-[#8B5CF6]/30 p-2 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#C4B5FD] font-medium">3D Extrusion Depth</span>
                  <span className="font-mono-tabular text-[#C4B5FD]">{selectedClip.shapeProps.depth ?? 0}</span>
                </div>
                <ScrubbyNumberInput ariaLabel="3D Shape Extrusion Depth" step={1} unit="px" value={selectedClip.shapeProps.depth ?? 0}
                  onChange={(value) => onUpdateShapeProps(selectedClip.id, { depth: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Size · {selectedClip.shapeProps.bevelSize ?? 0}px
                    <ScrubbyNumberInput ariaLabel="3D Shape Bevel Size" step={0.5} unit="px" value={selectedClip.shapeProps.bevelSize ?? 0}
                      onChange={(value) => onUpdateShapeProps(selectedClip.id, { bevelSize: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Passes
                    <ScrubbyNumberInput ariaLabel="3D Shape Bevel Passes" step={1} value={selectedClip.shapeProps.bevelSegments ?? 3}
                      onChange={(value) => onUpdateShapeProps(selectedClip.id, { bevelSegments: Math.round(value) })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                </div>
                <RgbColorControl compact label="Side Material" value={selectedClip.shapeProps.sideColor ?? '#334155'}
                  onChange={(sideColor) => onUpdateShapeProps(selectedClip.id, { sideColor })} />
                <RgbColorControl compact label="Bevel Highlight" value={selectedClip.shapeProps.bevelColor ?? '#F8FAFC'}
                  onChange={(bevelColor) => onUpdateShapeProps(selectedClip.id, { bevelColor })} />
                <span className="text-[9px] text-[#7E8594] block">Shape layers use editable vector outlines extruded into real beveled geometry; side material, bevel segments and bevel-edge accent remain independently adjustable.</span>
              </div>
            ) : (
              <div className="text-[10px] text-[#7E8594]">Enable the 3D switch above to extrude this shape</div>
            )}
            <RgbColorControl label="Shape Fill" value={selectedClip.shapeProps.fillColor}
              onChange={(fillColor) => onUpdateShapeProps(selectedClip.id, { fillColor, fillGradient: undefined })} />
            <GradientEditor label="Shape Fill Gradient" value={selectedClip.shapeProps.fillGradient}
              fallbackStart={selectedClip.shapeProps.fillColor === 'transparent' ? '#38BDF8' : selectedClip.shapeProps.fillColor}
              fallbackEnd={selectedClip.shapeProps.strokeColor}
              onChange={(fillGradient) => onUpdateShapeProps(selectedClip.id, { fillGradient })} />
            <label className="block space-y-1">
              <span className="flex justify-between text-[10px] text-[#9BA1AD]"><span>Fill Opacity</span><span className="font-mono text-[#C4B5FD]">{selectedClip.shapeProps.fillOpacity ?? 100}%</span></span>
              <input type="range" min={0} max={100} step={1} value={selectedClip.shapeProps.fillOpacity ?? 100}
                onChange={(event) => onUpdateShapeProps(selectedClip.id, { fillOpacity: Number(event.target.value) })}
                className="w-full accent-[#8B5CF6]" />
            </label>
            <button type="button" onClick={() => onUpdateShapeProps(selectedClip.id, { fillColor: 'transparent', fillGradient: undefined, fillOpacity: 100 })}
              className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">Clear Shape Fill</button>
            <GradientEditor label="Shape Stroke Gradient" value={selectedClip.shapeProps.strokeGradient}
              fallbackStart={selectedClip.shapeProps.strokeColor} fallbackEnd={selectedClip.shapeProps.fillColor}
              onChange={(strokeGradient) => onUpdateShapeProps(selectedClip.id, { strokeGradient })} />
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Shape Style</label>
              <select
                aria-label="Shape Style"
                value={selectedClip.shapeProps.shapeType}
                onChange={(e) =>
                  onUpdateShapeProps(selectedClip.id, {
                    shapeType: e.target.value as NonNullable<
                      TimelineClip['shapeProps']
                    >['shapeType'],
                  })
                }
                className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <optgroup label="Basic">
                  <option value="rect">Rectangle</option>
                  <option value="rounded-rect">Rounded Rectangle</option>
                  <option value="circle">Circle</option>
                  <option value="ellipse">Ellipse</option>
                  <option value="ring">Ring</option>
                  <option value="line">Line</option>
                </optgroup>
                <optgroup label="Polygons">
                  <option value="triangle">Triangle</option>
                  <option value="diamond">Diamond</option>
                  <option value="pentagon">Pentagon</option>
                  <option value="hexagon">Hexagon</option>
                  <option value="heptagon">Heptagon</option>
                  <option value="octagon">Octagon</option>
                  <option value="polygon">Custom Polygon</option>
                </optgroup>
                <optgroup label="Stars & Symbols">
                  <option value="star">5-Point Star</option>
                  <option value="star-6">6-Point Star</option>
                  <option value="burst">Burst / Sun</option>
                  <option value="heart">Heart</option>
                  <option value="plus">Plus</option>
                  <option value="minus">Minus</option>
                  <option value="cross">Cross</option>
                  <option value="lightning">Lightning Bolt</option>
                </optgroup>
                <optgroup label="Arrows & UI">
                  <option value="arrow">Arrow</option>
                  <option value="chevron">Chevron</option>
                  <option value="trapezoid">Trapezoid</option>
                  <option value="parallelogram">Parallelogram</option>
                  <option value="speech-bubble">Speech Bubble</option>
                  <option value="cloud">Cloud</option>
                  <option value="lower-third">Lower Third Bar</option>
                </optgroup>
              </select>
            </div>
            <RgbColorControl compact label="Shape Stroke" value={selectedClip.shapeProps.strokeColor}
              onChange={(strokeColor) => onUpdateShapeProps(selectedClip.id, { strokeColor, strokeGradient: undefined })} />
          </div>
        )}

        {/* Audio Volume & Fades */}
        {(selectedClip.kind === 'audio' || selectedClip.kind === 'video') && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Audio Level &amp; Fades
            </span>
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleStopwatch(selectedClip.id, 'volume')}
                    aria-label="Toggle audio volume keyframing"
                    aria-pressed={(selectedClip.keyframes.volume?.length ?? 0) > 0}
                    title="Enable / disable volume keyframes"
                    className={(selectedClip.keyframes.volume?.length ?? 0) > 0 ? 'text-[#3B82F6]' : 'text-[#6E7685] hover:text-white'}
                  ><Clock className="w-3.5 h-3.5" /></button>
                  <span className="text-[#C8CDD6]">Volume</span>
                  <button
                    type="button"
                    onClick={() => onToggleKeyframeAtPlayhead(selectedClip.id, 'volume')}
                    aria-label="Add or remove volume keyframe at playhead"
                    title="Add / remove volume keyframe"
                    className={(selectedClip.keyframes.volume ?? []).some((key) => Math.abs(key.time - localTime) < 0.05) ? 'text-[#F59E0B]' : 'text-[#6E7685] hover:text-white'}
                  ><Diamond className="w-3 h-3 fill-current" /></button>
                </div>
                <span className="font-mono-tabular text-[#14B8A6]">
                  {Math.round((currentTransform.volume ?? selectedClip.volume))}%
                </span>
              </div>
              <ScrubbyNumberInput ariaLabel="Audio Volume" step={1} unit="%" value={currentTransform.volume ?? selectedClip.volume}
                onChange={(value) => onUpdateProperty(selectedClip.id, 'volume', value)}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
            </div>
            <div className="rounded border border-[#2B303A] bg-[#111215] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#C8CDD6]">Noise Reduction</label>
                <span className="text-[10px] font-mono-tabular text-[#14B8A6]">{selectedClip.noiseReduction ?? 0}%</span>
              </div>
              <ScrubbyNumberInput ariaLabel="Audio Noise Reduction" step={1} unit="%" value={selectedClip.noiseReduction ?? 0}
                onChange={(value) => onUpdateAudioProps(selectedClip.id, { noiseReduction: value })}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              <span className="text-[9px] text-[#707A89]">Adaptive noise gate and low-frequency rumble cut</span>
            </div>
            <div className="rounded border border-[#2B303A] bg-[#111215] p-2 space-y-2">
              <label className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Voiceover Source</span>
                <input
                  type="checkbox"
                  aria-label="Mark clip as voiceover"
                  checked={Boolean(selectedClip.isVoiceover)}
                  onChange={(e) => onUpdateAudioProps(selectedClip.id, {
                    isVoiceover: e.target.checked,
                    ...(e.target.checked ? { duckingEnabled: true } : {}),
                  })}
                  className="accent-[#14B8A6]"
                />
              </label>
              {selectedClip.isVoiceover && (
                <>
                  <label className="flex items-center justify-between text-[10px] text-[#9BA1AD]">
                    <span>Duck Background Music</span>
                    <input
                      type="checkbox"
                      aria-label="Enable background music ducking"
                      checked={selectedClip.duckingEnabled !== false}
                      onChange={(e) => onUpdateAudioProps(selectedClip.id, { duckingEnabled: e.target.checked })}
                      className="accent-[#14B8A6]"
                    />
                  </label>
                  <div>
                    <div className="flex justify-between text-[10px] mb-1">
                      <span className="text-[#9BA1AD]">Duck Amount</span>
                      <span className="font-mono-tabular text-[#14B8A6]">{selectedClip.duckingAmount ?? 12} dB</span>
                    </div>
                    <ScrubbyNumberInput ariaLabel="Voiceover Ducking Amount" step={1} unit="dB" value={selectedClip.duckingAmount ?? 12}
                      onChange={(value) => onUpdateAudioProps(selectedClip.id, { duckingAmount: value })}
                      className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </div>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade In ({selectedClip.fadeIn.toFixed(1)}s)
                </label>
                <ScrubbyNumberInput ariaLabel="Audio Fade In" step={0.1} unit="s" value={selectedClip.fadeIn}
                  onChange={(value) => onUpdateAudioProps(selectedClip.id, { fadeIn: value })}
                  className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade Out ({selectedClip.fadeOut.toFixed(1)}s)
                </label>
                <ScrubbyNumberInput ariaLabel="Audio Fade Out" step={0.1} unit="s" value={selectedClip.fadeOut}
                  onChange={(value) => onUpdateAudioProps(selectedClip.id, { fadeOut: value })}
                  className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
          </div>
        )}

        {/* Layer Mask (Rectangle / Ellipse / Feather / Invert) */}
        {isVisual && selectedClip.kind !== 'null' && selectedClip.kind !== 'adjustment' && (
          <div className="p-3 space-y-2.5">
            {(() => {
              const mask: LayerMask = evaluateClipMask(selectedClip, playheadTime) ?? selectedClip.mask ?? {
                enabled: false,
                shape: 'rect',
                x: 0,
                y: 0,
                width: 65,
                height: 65,
                feather: 0,
                inverted: false,
                opacity: 100,
              };
              const patchMask = (patch: Partial<LayerMask>) =>
                onUpdateMask(selectedClip.id, { ...mask, ...patch });
              const renderMaskField = (
                label: string,
                field: 'x' | 'y' | 'width' | 'height' | 'feather' | 'opacity',
                prop: AnimatableProperty,
                min: number,
                max: number,
                step = 1
              ) => {
                const value = mask[field];
                const keyframes = selectedClip.keyframes[prop] ?? [];
                const keyframingActive = keyframes.length > 0;
                const hasKeyframeHere = keyframes.some((key) => Math.abs(key.time - localTime) <= 0.0005);
                return (
                  <div key={prop} className="min-w-0">
                    <div className="mb-1 flex items-center justify-between gap-1">
                      <label className="truncate text-[10px] text-[#9BA1AD]">
                        {label} ({Number(value.toFixed(1))}{field === 'width' || field === 'height' || field === 'x' || field === 'y' || field === 'opacity' ? '%' : 'px'})
                      </label>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onToggleStopwatch(selectedClip.id, prop)}
                          title={`Toggle ${label} keyframing`}
                          aria-label={`Toggle ${label} keyframing`}
                          aria-pressed={keyframingActive}
                          className={`rounded p-0.5 transition-colors ${keyframingActive ? 'bg-[#3B82F6]/15 text-[#60A5FA]' : 'text-[#6E7685] hover:text-[#C8CDD6]'}`}
                        >
                          <Clock className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleKeyframeAtPlayhead(selectedClip.id, prop)}
                          title={hasKeyframeHere ? `Remove ${label} keyframe` : `Add ${label} keyframe at playhead`}
                          aria-label={`${hasKeyframeHere ? 'Remove' : 'Add'} ${label} keyframe at playhead`}
                          aria-pressed={hasKeyframeHere}
                          className={`rounded p-0.5 transition-colors ${hasKeyframeHere ? 'text-[#F59E0B]' : 'text-[#6E7685] hover:text-[#FBBF24]'}`}
                        >
                          <Diamond className={`h-3 w-3 ${hasKeyframeHere ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    </div>
                    <input
                      type={field === 'opacity' ? 'range' : 'number'}
                      aria-label={label}
                      min={min}
                      max={max}
                      step={step}
                      value={value}
                      onChange={(event) => patchMask({ [field]: Number(event.target.value) } as Partial<LayerMask>)}
                      className="w-full studio-slider"
                    />
                  </div>
                );
              };

              return (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E6E8EC]">
                      Layer Mask
                    </span>
                    <button
                      type="button"
                      onClick={() => patchMask({ enabled: !mask.enabled })}
                      aria-pressed={mask.enabled}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                        mask.enabled
                          ? 'bg-[#F59E0B] text-[#111215]'
                          : 'bg-[#232730] text-[#9BA1AD] hover:text-white'
                      }`}
                    >
                      {mask.enabled ? 'Mask On' : '+ Enable Mask'}
                    </button>
                  </div>

                  {mask.enabled && (
                    <div className="space-y-2 bg-[#14161A] border border-[#262B34] rounded p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <select
                          aria-label="Mask Shape"
                          value={mask.shape}
                          onChange={(e) =>
                            patchMask({
                              shape: e.target.value as 'rect' | 'rounded-rect' | 'ellipse',
                            })
                          }
                          className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
                        >
                          <option value="rect">Rectangle Mask</option>
                          <option value="rounded-rect">Rounded Rectangle Mask</option>
                          <option value="ellipse">Ellipse Mask</option>
                        </select>
                        <label className="flex items-center gap-1.5 text-[11px] text-[#C8CDD6] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={mask.inverted}
                            onChange={(e) =>
                              patchMask({ inverted: e.target.checked })
                            }
                            className="accent-[#F59E0B]"
                          />
                          <span>Inverted</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        {renderMaskField('Width', 'width', 'maskWidth', 1, 400, 0.1)}
                        {renderMaskField('Height', 'height', 'maskHeight', 1, 400, 0.1)}
                        {renderMaskField('Offset X', 'x', 'maskX', -200, 200, 0.1)}
                        {renderMaskField('Offset Y', 'y', 'maskY', -200, 200, 0.1)}
                        {renderMaskField('Feather', 'feather', 'maskFeather', 0, 120, 0.1)}
                        {renderMaskField('Opacity', 'opacity', 'maskOpacity', 0, 100, 1)}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* Applied Effects Stack */}
        {isVisual && selectedClip.kind !== 'null' && (
          <div className="p-3 space-y-2.5">
            {selectedClip.rotoBrush?.enabled && selectedClip.rotoBrush.frames.length > 0 && (
              <div className="rounded border border-[#31534A] bg-[#101B19] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#A7F3D0]">Roto Brush · Subject Matte</div>
                    <div className="text-[9px] text-[#86A99A]">{selectedClip.rotoBrush.frames.length} matte frame(s) · manual correction keys + propagated frames</div>
                  </div>
                  <button type="button" onClick={() => onClearRotoBrush?.(selectedClip.id)}
                    className="shrink-0 rounded border border-[#69404B] bg-[#2A1820] px-2 py-1 text-[9px] font-semibold text-[#FDA4AF] hover:bg-[#3A1D27]">
                    Clear
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {([
                    ['feather', 'Edge Feather', 0, 16, 0.1, 'px'],
                    ['choke', 'Matte Choke', -12, 12, 0.1, 'px'],
                    ['edgeContrast', 'Edge Contrast', 0.5, 3, 0.05, '×'],
                  ] as const).map(([key, label, min, max, step, unit]) => {
                    const value = selectedClip.rotoBrush?.[key] ?? 1;
                    return (
                      <label key={key} className="block text-[9px] text-[#A8C7BA]">
                        <span className="flex items-center justify-between"><span>{label}</span><span className="font-mono-tabular">{value.toFixed(2)}{unit}</span></span>
                        <input type="range" min={min} max={max} step={step} value={value}
                          onChange={(event) => onUpdateRotoBrush?.(selectedClip.id, { [key]: Number(event.target.value) })}
                          className="mt-1 w-full studio-slider" />
                      </label>
                    );
                  })}
                </div>
                {selectedClip.kind === 'video' && (
                  <div className="space-y-2 border-t border-[#31534A] pt-2">
                    <button type="button" disabled={rotoPropagationBusy || !onPropagateRotoBrush}
                      onClick={() => void runRotoPropagation()}
                      className="flex w-full items-center justify-center gap-2 rounded bg-[#0F766E] px-2 py-2 text-[10px] font-semibold text-white hover:bg-[#0D9488] disabled:cursor-not-allowed disabled:opacity-45">
                      <Activity className={rotoPropagationBusy ? 'h-3.5 w-3.5 animate-pulse' : 'h-3.5 w-3.5'} />
                      {rotoPropagationBusy ? 'Tracking subject · ' + Math.round(rotoPropagationProgress * 100) + '%' : 'Track + Propagate Matte · Full Clip'}
                    </button>
                    {rotoPropagationBusy && <div className="h-1 overflow-hidden rounded-full bg-[#263B36]"><div className="h-full bg-[#5EEAD4] transition-[width]" style={{ width: (rotoPropagationProgress * 100) + '%' }} /></div>}
                    {rotoPropagationNotice && <div role="status" className="text-[9px] leading-4 text-[#99F6C5]">{rotoPropagationNotice}</div>}
                    {rotoPropagationError && <div role="alert" className="text-[9px] leading-4 text-[#FCA5A5]">{rotoPropagationError}</div>}
                    <p className="text-[9px] leading-4 text-[#86A99A]">Create one clean matte at the playhead, then run tracking. Optical flow follows the subject forward and backward; low-confidence frames are selectively refined. Keep adding manual correction keys for occlusions or major scene changes.</p>
                  </div>
                )}
                <p className="text-[9px] leading-4 text-[#86A99A]">Shift-click adds missing subject areas. Alt-click marks unwanted background. Edge Feather, Matte Choke and Edge Contrast remain non-destructive.</p>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E6E8EC]">Effects</span>
            </div>

            {selectedClip.effects.length === 0 ? (
              <div className="px-2 py-1.5 text-[10px] text-[#69778B]">No effects applied</div>
            ) : (
              <div className="space-y-2">
                {selectedClip.effects.map((fx, effectIndex) => {
                  const expanded = expandedAppliedEffectIds.includes(fx.id);
                  return (
                  <div
                    key={fx.id}
                    className={`rounded border p-2.5 space-y-2 ${expanded ? 'border-[#51416F] bg-[#17151E]' : 'border-[#262B34] bg-[#14161A]'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpandedAppliedEffectIds((current) => expanded ? current.filter((id) => id !== fx.id) : [...current, fx.id])}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#A78BFA] transition-transform ${expanded ? 'rotate-180' : ''}`} />
                        <span className="truncate text-xs font-medium text-[#E6E8EC]">{fx.name}</span>
                        <span className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-semibold ${fx.enabled ? 'bg-[#17372E] text-[#73D9B3]' : 'bg-[#252A33] text-[#929CAB]'}`}>{fx.enabled ? 'ON' : 'BYPASS'}</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button type="button" disabled={effectIndex === 0}
                          onClick={() => onMoveEffect(selectedClip.id, fx.id, 'up')}
                          aria-label={`Move ${fx.name} up`} title="Move effect earlier in stack"
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" disabled={effectIndex === selectedClip.effects.length - 1}
                          onClick={() => onMoveEffect(selectedClip.id, fx.id, 'down')}
                          aria-label={`Move ${fx.name} down`} title="Move effect later in stack"
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed">
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => onResetEffect(selectedClip.id, fx.id)}
                          title="Reset this effect and clear its animation"
                          aria-label={`Reset ${fx.name}`}
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-[#FBBF24]">
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleEffect(selectedClip.id, fx.id)}
                          aria-label={`Toggle ${fx.name}`}
                          className={`p-1 rounded transition-colors ${
                            fx.enabled
                              ? 'text-[#8B5CF6]'
                              : 'text-[#6E7685] hover:text-white'
                          }`}
                        >
                          {fx.enabled ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveEffect(selectedClip.id, fx.id)}
                          aria-label={`Remove ${fx.name}`}
                          className="p-1 rounded text-[#6E7685] hover:text-[#EF4444] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {expanded && (
                    <>
                      <div className="rounded border border-[#33435A] bg-[#101821] px-2.5 py-2 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#A8C7EC]">Effect Time Range</span>
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] font-mono-tabular text-[#8DA7C8]">{Math.max(0, (fx.endTime ?? selectedClip.duration) - (fx.startTime ?? 0)).toFixed(2)}s active</span>
                            <button type="button" onClick={() => onUpdateEffectRange?.(selectedClip.id, fx.id, 0, selectedClip.duration)}
                              className="rounded px-1.5 py-0.5 text-[8px] font-semibold text-[#AFC8E8] hover:bg-[#253448]">Full Clip</button>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[9px] text-[#8493A8]">In · seconds
                            <ScrubbyNumberInput ariaLabel={`${fx.name} effect in time`} step={0.01} unit="s"
                              value={fx.startTime ?? 0}
                              onChange={(value) => {
                                const start = Math.max(0, Math.min(selectedClip.duration - 0.01, value));
                                const end = Math.max(start + 0.01, Math.min(selectedClip.duration, fx.endTime ?? selectedClip.duration));
                                onUpdateEffectRange?.(selectedClip.id, fx.id, start, end);
                              }}
                              className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                          </label>
                          <label className="text-[9px] text-[#8493A8]">Out · seconds
                            <ScrubbyNumberInput ariaLabel={`${fx.name} effect out time`} step={0.01} unit="s"
                              value={fx.endTime ?? selectedClip.duration}
                              onChange={(value) => {
                                const start = Math.max(0, Math.min(selectedClip.duration - 0.01, fx.startTime ?? 0));
                                const end = Math.max(start + 0.01, Math.min(selectedClip.duration, value));
                                onUpdateEffectRange?.(selectedClip.id, fx.id, start, end);
                              }}
                              className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                          </label>
                        </div>
                      </div>
                      {fx.nativeOpenFx && (
                        <div className="rounded border border-[#5B4A32] bg-[#211C15] px-2.5 py-2 text-[9px] leading-4 text-[#D7C29F]">
                          <div className="font-semibold text-[#F2D6A6]">Native OpenFX · CPU preview host</div>
                          <div className="mt-1 break-all font-mono">{fx.nativeOpenFx.identifier} · API {fx.nativeOpenFx.apiVersion} · v{fx.nativeOpenFx.versionMajor}.{fx.nativeOpenFx.versionMinor}</div>
                          The effect runs in an isolated CPU worker for Program Monitor preview and offline snapshot/video export (8-bit RGBA, up to 4 megapixels per frame). GPU/OpenGL, overlay, generator, transition and multi-input contexts are not supported. Native filters are not real-time playback effects; the plug-in must be re-enabled after restarting Kinetix.
                        </div>
                      )}
                      {fx.nativeOpenFx?.parameters && fx.nativeOpenFx.parameters.length > 0 && (
                        <div className="space-y-2 rounded border border-[#5B4A32] bg-[#1D1913] p-2.5">
                          <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#E8C99B]">OpenFX Parameters</div>
                          {fx.nativeOpenFx.parameters.map((parameter) => {
                            const raw = fx.params[parameter.id] ?? parameter.defaultValue;
                            const value = Math.max(parameter.min, Math.min(parameter.max, raw));
                            return (
                              <label key={parameter.id} className="block text-[9px] text-[#CDBA9B]">
                                <span className="mb-1 flex items-center justify-between gap-2">
                                  <span className="truncate">{parameter.label}</span>
                                  <span className="font-mono-tabular text-[#F0D7B4]">{value.toFixed(2)}</span>
                                </span>
                                <input type="range" min={parameter.min} max={parameter.max} step={parameter.step} value={value}
                                  onChange={(event) => onUpdateEffectParam(selectedClip.id, fx.id, parameter.id, Number(event.target.value))}
                                  className="w-full studio-slider" />
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {fx.type === 'chromakey' && (
                        <div className="rounded border border-[#31534A] bg-[#101B19] p-2.5 space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="text-[9px] text-[#A6C7B9]">Key Method
                              <select aria-label="Keylight matching method"
                                value={Math.round(fx.params.mode ?? 0)}
                                onChange={(event) => onUpdateEffectParam(selectedClip.id, fx.id, 'mode', Number(event.target.value))}
                                className="mt-1 w-full rounded border border-[#31534A] bg-[#0A1311] px-2 py-1.5 text-[10px] text-white">
                                <option value={0}>Chroma / Hue</option>
                                <option value={1}>RGB Distance</option>
                              </select>
                            </label>
                            <div className="flex flex-col justify-end">
                              <button type="button"
                                onClick={() => onUpdateEffectParam(selectedClip.id, fx.id, 'customColor', (fx.params.customColor ?? 0) >= 0.5 ? 0 : 1)}
                                className="rounded border border-[#31534A] bg-[#172823] px-2 py-2 text-[9px] font-semibold text-[#A7F3D0] hover:bg-[#1D382F]">
                                {(fx.params.customColor ?? 0) >= 0.5 ? 'Use Hue Target' : 'Use Custom RGB'}
                              </button>
                            </div>
                          </div>
                          <RgbColorControl compact label="Screen / Key Color"
                            value={'#' + [fx.params.keyRed ?? 0, fx.params.keyGreen ?? 255, fx.params.keyBlue ?? 0]
                              .map((channel) => Math.round(Math.max(0, Math.min(255, channel))).toString(16).padStart(2, '0')).join('')}
                            disabled={(fx.params.customColor ?? 0) < 0.5}
                            onChange={(hex) => {
                              onUpdateEffectParam(selectedClip.id, fx.id, 'keyRed', Number.parseInt(hex.slice(1, 3), 16));
                              onUpdateEffectParam(selectedClip.id, fx.id, 'keyGreen', Number.parseInt(hex.slice(3, 5), 16));
                              onUpdateEffectParam(selectedClip.id, fx.id, 'keyBlue', Number.parseInt(hex.slice(5, 7), 16));
                              onUpdateEffectParam(selectedClip.id, fx.id, 'customColor', 1);
                            }} />
                          <p className="text-[9px] leading-4 text-[#89A99B]">Enable custom RGB to sample an exact screen color. Hue Target remains available for automatic green/blue screen matching.</p>
                        </div>
                      )}
                      {fx.type === 'lumakey' && (
                        <label className="block rounded border border-[#3C4658] bg-[#101821] p-2 text-[9px] text-[#A8B8CC]">Key Side
                          <select aria-label="Luma key side" value={Math.round(fx.params.keySide ?? 0)}
                            onChange={(event) => onUpdateEffectParam(selectedClip.id, fx.id, 'keySide', Number(event.target.value))}
                            className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 text-[10px] text-white">
                            <option value={0}>Remove Dark Areas</option>
                            <option value={1}>Remove Bright Areas</option>
                          </select>
                        </label>
                      )}
                      {Object.entries(fx.params).filter(([key]) =>
                        !(fx.nativeOpenFx?.parameters?.some((parameter) => parameter.id === key)) &&
                        !(fx.type === 'chromakey' && ['keyRed', 'keyGreen', 'keyBlue', 'customColor', 'mode'].includes(key)) &&
                        !(fx.type === 'lumakey' && key === 'keySide')
                      ).map(([key]) => {
                      const step = getParamStep(fx.type, key);
                      const value = evaluateEffectParamValue(fx, key, localTime);
                      const keyframes = fx.keyframes?.[key] ?? [];
                      const sortedKeyframes = [...keyframes].sort((a, b) => a.time - b.time);
                      const previousKeyframe = sortedKeyframes.filter((item) => item.time < localTime - 0.0005).pop();
                      const nextKeyframe = sortedKeyframes.find((item) => item.time > localTime + 0.0005);
                      const keyframingActive = keyframes.length > 0;
                      const hasKeyframeHere = keyframes.some((item) => Math.abs(item.time - localTime) <= 0.0005);
                      return (
                        <div key={key} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button type="button"
                                onClick={() => onToggleEffectParamKeyframing(selectedClip.id, fx.id, key)}
                                title={`Toggle ${fx.name} ${key} animation`}
                                aria-label={`Toggle ${fx.name} ${key} animation`}
                                aria-pressed={keyframingActive}
                                className={keyframingActive ? 'text-[#3B82F6]' : 'text-[#687181] hover:text-white'}>
                                <Clock className="w-3 h-3" />
                              </button>
                              <button type="button" disabled={!previousKeyframe}
                                onClick={() => previousKeyframe && onSeek(selectedClip.start + previousKeyframe.time)}
                                title={previousKeyframe ? `Previous ${key} keyframe` : 'No previous keyframe'} aria-label={`Previous ${fx.name} ${key} keyframe`}
                                className="text-[#738096] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"><ChevronLeft className="w-3 h-3" /></button>
                              <button type="button"
                                onClick={() => onToggleEffectParamKeyframeAtPlayhead(selectedClip.id, fx.id, key)}
                                title={`Add or remove ${key} keyframe at playhead`}
                                aria-label={`Add or remove ${fx.name} ${key} keyframe`}
                                className={hasKeyframeHere ? 'text-[#F59E0B]' : 'text-[#687181] hover:text-white'}>
                                <Diamond className={`w-3 h-3 ${hasKeyframeHere ? 'fill-current' : ''}`} />
                              </button>
                              <button type="button" disabled={!nextKeyframe}
                                onClick={() => nextKeyframe && onSeek(selectedClip.start + nextKeyframe.time)}
                                title={nextKeyframe ? `Next ${key} keyframe` : 'No next keyframe'} aria-label={`Next ${fx.name} ${key} keyframe`}
                                className="text-[#738096] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"><ChevronRight className="w-3 h-3" /></button>
                              <span className="text-[#9BA1AD] capitalize truncate">{key}</span>
                              {keyframingActive && <span className="text-[9px] text-[#8B5CF6]">{keyframes.length} KF</span>}
                            </div>
                            <div className="flex items-center gap-1">
                              <ScrubbyNumberInput ariaLabel={`${fx.name} ${key} numeric value`}
                                step={step} value={Number(value.toFixed(2))}
                                onChange={(next) => onUpdateEffectParam(selectedClip.id, fx.id, key, next)}
                                className="w-[68px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#E0E6F0] focus:border-[#4B75B5] focus:outline-none" />
                              <button type="button"
                                onClick={() => onResetEffectParam(selectedClip.id, fx.id, key)}
                                title={`Reset ${key} to default`} aria-label={`Reset ${fx.name} ${key}`}
                                className="rounded p-1 text-[#697486] hover:bg-[#252C37] hover:text-[#FBBF24]">
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    </>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

function getParamStep(
  type: EffectType,
  key: string
): number {
  const ranges: Partial<Record<EffectType, Record<string, { min: number; max: number; step: number }>>> = {
    blur: { radius: { min: 0, max: 100, step: 0.1 } },
    motionblur: { amount: { min: 0, max: 100, step: 0.1 }, angle: { min: -180, max: 180, step: 1 } },
    glow: { intensity: { min: 0, max: 200, step: 0.1 }, radius: { min: 0, max: 100, step: 0.1 } },
    color: { exposure: { min: 0, max: 300, step: 0.1 }, contrast: { min: 0, max: 300, step: 0.1 }, saturation: { min: 0, max: 300, step: 0.1 }, hue: { min: -180, max: 180, step: 0.1 } },
    hue_sat: { hue: { min: -180, max: 180, step: 0.1 }, saturation: { min: 0, max: 300, step: 0.1 }, lightness: { min: 0, max: 200, step: 0.1 } },
    tint: { warmth: { min: -100, max: 100, step: 0.1 }, amount: { min: 0, max: 100, step: 0.1 } },
    vignette: { amount: { min: 0, max: 100, step: 0.1 }, softness: { min: 0, max: 100, step: 0.1 } },
    chromatic: { shift: { min: 0, max: 40, step: 0.1 } },
    glitch: { amount: { min: 0, max: 100, step: 0.1 }, slices: { min: 2, max: 64, step: 1 } },
    dropshadow: { blur: { min: 0, max: 100, step: 0.1 }, distance: { min: 0, max: 200, step: 0.1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    filmgrain: { amount: { min: 0, max: 100, step: 0.1 }, size: { min: 0.1, max: 10, step: 0.1 } },
    lensflare: { brightness: { min: 0, max: 200, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    wavewarp: { height: { min: 0, max: 100, step: 0.1 }, width: { min: 1, max: 200, step: 0.1 }, speed: { min: 0, max: 20, step: 0.1 } },
    posterize: { levels: { min: 2, max: 64, step: 1 } },
    chromakey: {
      hueTarget: { min: 0, max: 360, step: 1 }, tolerance: { min: 0, max: 180, step: 0.1 }, softness: { min: 0, max: 100, step: 0.1 },
      matteChoke: { min: -40, max: 40, step: 0.1 }, edgeFeather: { min: 0, max: 100, step: 0.1 },
      blackClip: { min: 0, max: 100, step: 0.1 }, whiteClip: { min: 0, max: 100, step: 0.1 },
      alphaContrast: { min: 0, max: 300, step: 0.1 }, alphaGamma: { min: 0.1, max: 4, step: 0.01 },
      alphaBias: { min: -100, max: 100, step: 0.1 }, spillSuppression: { min: 0, max: 100, step: 0.1 },
      spillBalance: { min: 0, max: 100, step: 0.1 }, edgeDecontaminate: { min: 0, max: 100, step: 0.1 },
      preBlur: { min: 0, max: 8, step: 0.1 },
    },
    lumakey: {
      threshold: { min: 0, max: 255, step: 1 }, softness: { min: 0, max: 255, step: 0.1 },
      matteChoke: { min: -40, max: 40, step: 0.1 }, edgeFeather: { min: 0, max: 100, step: 0.1 },
      blackClip: { min: 0, max: 100, step: 0.1 }, whiteClip: { min: 0, max: 100, step: 0.1 },
      alphaContrast: { min: 0, max: 300, step: 0.1 }, alphaGamma: { min: 0.1, max: 4, step: 0.01 },
      alphaBias: { min: -100, max: 100, step: 0.1 },
    },
    spill_suppress: {
      hueTarget: { min: 0, max: 360, step: 1 }, amount: { min: 0, max: 100, step: 0.1 },
      threshold: { min: 0, max: 100, step: 0.1 }, edgeProtect: { min: 0, max: 100, step: 0.1 },
    },
    sharpen: { amount: { min: 0, max: 200, step: 0.1 } },
    pixelate: { size: { min: 2, max: 100, step: 1 } },
    halation: { intensity: { min: 0, max: 150, step: 0.1 }, spread: { min: 0, max: 100, step: 0.1 } },
    threshold: { level: { min: 0, max: 255, step: 1 } },
    solarize: { threshold: { min: 0, max: 255, step: 1 } },
    emboss: { strength: { min: 0, max: 100, step: 1 }, angle: { min: 0, max: 360, step: 1 } },
    edges: { strength: { min: 0, max: 100, step: 1 }, invert: { min: 0, max: 1, step: 1 } },
    radialblur: { amount: { min: 0, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    fastboxblur: { radius: { min: 0, max: 120, step: 0.1 }, iterations: { min: 1, max: 8, step: 1 } },
    directionalblur: { amount: { min: 0, max: 120, step: 0.1 }, angle: { min: -180, max: 180, step: 1 } },
    channelblur: { red: { min: 0, max: 40, step: 0.1 }, green: { min: 0, max: 40, step: 0.1 }, blue: { min: 0, max: 40, step: 0.1 } },
    unsharpmask: { amount: { min: 0, max: 200, step: 0.1 }, radius: { min: 0, max: 20, step: 0.1 }, threshold: { min: 0, max: 100, step: 1 } },
    crossblur: { amount: { min: 0, max: 100, step: 0.1 }, angle: { min: -180, max: 180, step: 1 } },
    blackwhite: { red: { min: 0, max: 200, step: 1 }, green: { min: 0, max: 200, step: 1 }, blue: { min: 0, max: 200, step: 1 } },
    exposure: { stops: { min: -10, max: 10, step: 0.01 }, offset: { min: -1, max: 1, step: 0.01 }, gamma: { min: 0.1, max: 4, step: 0.01 } },
    vibrance: { amount: { min: -100, max: 200, step: 0.1 } },
    duotone: { amount: { min: 0, max: 100, step: 0.1 }, hue1: { min: 0, max: 360, step: 1 }, hue2: { min: 0, max: 360, step: 1 } },
    channelmixer: { red: { min: -200, max: 200, step: 1 }, green: { min: -200, max: 200, step: 1 }, blue: { min: -200, max: 200, step: 1 } },
    bulge: { amount: { min: -100, max: 100, step: 0.1 }, radius: { min: 1, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    spherize: { amount: { min: -100, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    twirl: { angle: { min: -720, max: 720, step: 1 }, radius: { min: 1, max: 100, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 } },
    ripple: { amount: { min: 0, max: 100, step: 0.1 }, frequency: { min: 1, max: 30, step: 0.1 }, speed: { min: 0, max: 20, step: 0.1 } },
    offset: { x: { min: -100, max: 100, step: 0.1 }, y: { min: -100, max: 100, step: 0.1 } },
    kaleidoscope: { segments: { min: 2, max: 32, step: 1 }, rotation: { min: -180, max: 180, step: 1 } },
    turbulentdisplace: { amount: { min: 0, max: 100, step: 0.1 }, size: { min: 2, max: 240, step: 0.1 }, speed: { min: 0, max: 10, step: 0.1 } },
    fourcolorgradient: { blend: { min: 0, max: 100, step: 0.1 }, rotation: { min: -180, max: 180, step: 1 } },
    checkerboard: { size: { min: 4, max: 300, step: 1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    grid: { size: { min: 4, max: 300, step: 1 }, lineWidth: { min: 1, max: 12, step: 1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    lightsweep: { intensity: { min: 0, max: 200, step: 0.1 }, position: { min: -100, max: 200, step: 0.1 }, width: { min: 1, max: 100, step: 0.1 }, angle: { min: -180, max: 180, step: 1 }, speed: { min: -20, max: 20, step: 0.1 } },
    edgeglow: { intensity: { min: 0, max: 200, step: 0.1 }, radius: { min: 0, max: 100, step: 0.1 }, threshold: { min: 0, max: 255, step: 1 } },
    noise: { amount: { min: 0, max: 100, step: 0.1 }, monochrome: { min: 0, max: 1, step: 1 } },
    fractalnoise: { contrast: { min: 0, max: 300, step: 0.1 }, brightness: { min: -100, max: 100, step: 0.1 }, scale: { min: 2, max: 300, step: 0.1 }, evolution: { min: 0, max: 100, step: 0.1 } },
    scanlines: { spacing: { min: 2, max: 20, step: 1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    halftone: { size: { min: 2, max: 24, step: 1 }, angle: { min: -180, max: 180, step: 1 }, contrast: { min: 0.1, max: 3, step: 0.1 } },
    filmdamage: { amount: { min: 0, max: 100, step: 0.1 }, scratches: { min: 0, max: 1, step: 0.01 }, dust: { min: 0, max: 1, step: 0.01 }, flicker: { min: 0, max: 1, step: 0.01 } },
    vhs: { amount: { min: 0, max: 100, step: 0.1 }, tracking: { min: 0, max: 100, step: 0.1 }, noise: { min: 0, max: 100, step: 0.1 }, colorBleed: { min: 0, max: 100, step: 0.1 } },
    lensdistortion: { amount: { min: -100, max: 100, step: 0.1 }, zoom: { min: 50, max: 200, step: 0.1 } },
    bevelalpha: { depth: { min: 0, max: 40, step: 0.1 }, softness: { min: 0, max: 30, step: 0.1 } },
    channelshift: { redX: { min: -40, max: 40, step: 0.1 }, redY: { min: -40, max: 40, step: 0.1 }, greenX: { min: -40, max: 40, step: 0.1 }, greenY: { min: -40, max: 40, step: 0.1 }, blueX: { min: -40, max: 40, step: 0.1 }, blueY: { min: -40, max: 40, step: 0.1 } },
    mattechoker: { amount: { min: -40, max: 40, step: 0.1 }, softness: { min: 0, max: 30, step: 0.1 } },
  };
  const registeredRange = EFFECT_LIBRARY.find((effect) => effect.type === type)?.parameterRanges?.[key];
  return registeredRange?.step ?? ranges[type]?.[key]?.step ?? 0.1;
}
