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
  Lock,
  Unlock,
  Sliders,
  Plus,
  RotateCcw,
  Box,
  Activity,
  GripVertical,
  Zap,
  Snowflake,
  ArrowUp,
  ArrowDown,
  Route,
  Upload,
  Play,
  X,
  Search,
  Star,
  Pin,
  Sparkles,
} from 'lucide-react';
import { getOpenTypeFontName } from '../engine/opentypeTextGeometry';
import { ensureCanvasTextFontLoaded } from '../engine/textFonts';
import {
  AnimatableProperty,
  BlendMode,
  EffectType,
  EffectItem,
  LayerMask,
  MotionPathData,
  TextAnimatorPreset,
  TextLayerProps,
  TimelineClip,
  TrackMatteMode,
  SpeedRampPoint,
  RotoBrushData,
} from '../types/editor';
import { evaluateClipMask, evaluateClipTransform, playbackRateToSpeedDurationPercent, speedDurationPercentToPlaybackRate } from '../engine/keyframes';
import { evaluateEffectParamValue } from '../engine/effectKeyframes';
import { EFFECT_LIBRARY } from '../engine/timelineOps';
import { EXPRESSION_TEMPLATES, validateExpressionSyntax } from '../engine/expressions';
import { getTextAnimatorDefinition, LEGACY_TEXT_ANIMATORS, TEXT_ANIMATORS } from '../data/textAnimators';
import { RgbColorControl } from './RgbColorControl';
import { GradientEditor } from './GradientEditor';
import { TEXT_DESIGNS } from '../data/textDesigns';

const TEXT_DESIGN_CATEGORIES = Array.from(new Set(TEXT_DESIGNS.map((preset) => preset.category)));


interface EffectControlsPanelProps {
  selectedClip: TimelineClip | null;
  selectedClipIds?: string[];
  editableClipIds?: string[];
  allClips: TimelineClip[];
  playheadTime: number;
  onSeek: (time: number) => void;
  onRequestFocus?: () => void;
  onSelectClip?: (clipId: string | null) => void;
  onPreviewTextAnimation?: (clipId: string) => void;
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
  onToggleLayerSwitch?: (clipId: string, flag: 'enabled' | 'locked' | 'solo' | 'is3D') => void;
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
  onUpdateGraphicAssetColor?: (clipId: string, color: string) => void;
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
  isEffectEditable?: boolean;
  onUpdateNativeOpenFx?: (
    clipId: string,
    effectId: string,
    patch: Partial<NonNullable<EffectItem['nativeOpenFx']>>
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
  onOpenFontBrowser?: () => void;
  onOpenEffectsLibrary?: () => void;
  onDeleteClip: (clipId: string) => void;
  panelWidth?: number;
  onSwapDockPanels?: () => void;
}

interface ScrubbyNumberInputProps {
  value: number; step: number;
  unit?: string; ariaLabel: string; onChange: (value: number) => void; className?: string; disabled?: boolean; mixed?: boolean;
}

/** Number fields accept unrestricted numeric values and can be edited or scrubbed by dragging. */
const ScrubbyNumberInput: React.FC<ScrubbyNumberInputProps> = ({ value, step, unit = '', ariaLabel, onChange, className, disabled = false, mixed = false }) => {
  const pointer = React.useRef<{ id: number; startX: number; startValue: number; scrubbing: boolean } | null>(null);
  const editing = React.useRef(false);
  const [draft, setDraft] = React.useState(mixed ? "" : String(value));
  React.useEffect(() => {
    if (!editing.current && !pointer.current?.scrubbing) setDraft(mixed ? '' : String(value));
  }, [value, mixed]);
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
    <input type="number" aria-label={ariaLabel} aria-valuetext={mixed ? 'Mixed values' : `${value}${unit}`} step={step}
      disabled={disabled}
      value={draft} placeholder={mixed ? 'Mixed values' : undefined} title={`Drag left/right to scrub ${unit || 'value'} · Shift: fine · Alt: fast`}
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
      if (Number.isFinite(next)) {
        const rounded = roundToStep(next, increment);
        setDraft(String(rounded));
        onChange(rounded);
      }
    }}
    onPointerUp={finishScrub} onPointerCancel={finishScrub}
    onFocus={() => { editing.current = true; }}
    onBlur={(event) => {
      editing.current = false;
      const raw = event.currentTarget.value.trim();
      const next = Number(raw);
      if (raw !== '' && Number.isFinite(next)) {
        setDraft(String(next));
        onChange(next);
      } else {
        setDraft(mixed ? '' : String(value));
      }
    }}
    onDoubleClick={(event) => { pointer.current = null; event.currentTarget.focus(); }}
    onKeyDown={(event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const current = Number(draft);
      const increment = event.shiftKey ? step * 0.1 : event.altKey ? step * 10 : step;
      const next = (Number.isFinite(current) ? current : value) + (event.key === 'ArrowRight' ? 1 : -1) * increment;
      if (Number.isFinite(next)) {
        const rounded = roundToStep(next, increment);
        setDraft(String(rounded));
        onChange(rounded);
      }
    }}
    onChange={(event) => {
      const raw = event.target.value;
      setDraft(raw);
      const next = Number(raw);
      if (raw !== '' && Number.isFinite(next)) onChange(next);
    }}
      className={className} style={{ touchAction: 'none' }} />
    {unit && <span className="shrink-0 text-[9px] font-mono-tabular text-[#6C8DB8]">{unit}</span>}
  </div>;
};

const BASE_ROWS: {
  prop: AnimatableProperty;
  label: string;
  step: number;
  unit: string;
  only3D?: boolean;
  only2D?: boolean;
  onlyShape?: boolean;
}[] = [
  { prop: 'x', label: 'Position X', step: 1, unit: 'px' },
  { prop: 'y', label: 'Position Y', step: 1, unit: 'px' },
  { prop: 'z', label: 'Position Z (Depth)', step: 1, unit: 'px', only3D: true },
  { prop: 'anchorX', label: 'Anchor Point X', step: 1, unit: 'px' },
  { prop: 'anchorY', label: 'Anchor Point Y', step: 1, unit: 'px' },
  { prop: 'anchorZ', label: 'Anchor Point Z', step: 1, unit: 'px', only3D: true },
  { prop: 'scale', label: 'Scale', step: 1, unit: '%', only2D: true },
  { prop: 'scaleX', label: 'Scale X', step: 1, unit: '%', only3D: true },
  { prop: 'scaleY', label: 'Scale Y', step: 1, unit: '%', only3D: true },
  { prop: 'scaleZ', label: 'Scale Z', step: 1, unit: '%', only3D: true },
  { prop: 'orientationX', label: 'Orientation X', step: 1, unit: '°', only3D: true },
  { prop: 'orientationY', label: 'Orientation Y', step: 1, unit: '°', only3D: true },
  { prop: 'orientationZ', label: 'Orientation Z', step: 1, unit: '°', only3D: true },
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
  selectedClipIds = [],
  editableClipIds = [],
  allClips,
  playheadTime,
  onSeek,
  onRequestFocus,
  onSelectClip,
  onPreviewTextAnimation,
  onUpdateProperty,
  onUpdateExpression,
  onToggleStopwatch,
  onToggleKeyframeAtPlayhead,
  onToggle3D,
  onToggleLayerSwitch,
  onSetParent,
  onResetTransform,
  onUpdateBlendMode,
  onUpdateTrackMatte,
  onUpdateSpeed,
  onUpdateSpeedRamp,
  onFreezeFrame,
  onRippleDeleteClip,
  onUpdateTextProps,
  onUpdateGraphicAssetColor,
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
  isEffectEditable = true,
  onUpdateNativeOpenFx,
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
  onOpenFontBrowser,
  onOpenEffectsLibrary,
  onDeleteClip,
  panelWidth = 320,
  onSwapDockPanels,
}) => {
  const [expandedAppliedEffectIds, setExpandedAppliedEffectIds] = React.useState<string[]>([]);
  type InspectorTab = 'all' | 'motion' | 'effects' | 'text' | 'audio' | '3d' | 'graphics' | 'favorites';
  const [activeInspectorTab, setActiveInspectorTab] = React.useState<InspectorTab>('all');
  const [inspectorSearch, setInspectorSearch] = React.useState('');
  const [compactInspector, setCompactInspector] = React.useState(() => {
    try { return typeof window !== 'undefined' && window.localStorage.getItem('kinetix-inspector-density') === 'compact'; }
    catch { return false; }
  });
  const [favoriteProperties, setFavoriteProperties] = React.useState<AnimatableProperty[]>(() => {
    try {
      const stored = typeof window !== 'undefined' ? window.localStorage.getItem('kinetix-inspector-favorites') : null;
      return stored ? (JSON.parse(stored) as AnimatableProperty[]) : [];
    } catch { return []; }
  });
  const inspectorScrollRef = React.useRef<HTMLDivElement | null>(null);
  const inspectorSectionIds = [
    'vector-artwork', 'text-layers', 'motion-path', 'transform', 'camera', 'light',
    'solid', 'path', 'text', 'particles', 'visualizer', 'shape', 'audio', 'mask', 'effects',
  ];
  const readSectionList = (key: string, fallback: string[]) => {
    try {
      const stored = typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
      if (!stored) return fallback;
      const parsed = JSON.parse(stored);
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : fallback;
    } catch { return fallback; }
  };
  const [collapsedSections, setCollapsedSections] = React.useState<string[]>(() => readSectionList('kinetix-inspector-collapsed-sections', []));
  const [pinnedSections, setPinnedSections] = React.useState<string[]>(() => readSectionList('kinetix-inspector-pinned-sections', []));
  const [sectionOrder, setSectionOrder] = React.useState<string[]>(() => readSectionList('kinetix-inspector-section-order', inspectorSectionIds));
  React.useEffect(() => {
    try { window.localStorage.setItem('kinetix-inspector-collapsed-sections', JSON.stringify(collapsedSections)); } catch { /* storage may be unavailable */ }
  }, [collapsedSections]);
  React.useEffect(() => {
    try { window.localStorage.setItem('kinetix-inspector-pinned-sections', JSON.stringify(pinnedSections)); } catch { /* storage may be unavailable */ }
  }, [pinnedSections]);
  React.useEffect(() => {
    try { window.localStorage.setItem('kinetix-inspector-section-order', JSON.stringify(sectionOrder)); } catch { /* storage may be unavailable */ }
    const root = inspectorScrollRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>('[data-inspector-section-id]').forEach((section) => {
      const id = section.dataset.inspectorSectionId ?? '';
      const position = Math.max(0, sectionOrder.indexOf(id));
      section.dataset.collapsed = collapsedSections.includes(id) ? 'true' : 'false';
      section.dataset.pinned = pinnedSections.includes(id) ? 'true' : 'false';
      section.style.order = String(pinnedSections.includes(id) ? -1000 + position : position);
    });
  }, [sectionOrder, pinnedSections, collapsedSections, selectedClip?.id]);
  const moveInspectorSection = (id: string, direction: -1 | 1) => {
    setSectionOrder((current) => {
      const base = [...inspectorSectionIds.filter((item) => current.includes(item)), ...current.filter((item) => !inspectorSectionIds.includes(item))];
      const index = base.indexOf(id);
      const next = index + direction;
      if (index < 0 || next < 0 || next >= base.length) return current;
      [base[index], base[next]] = [base[next], base[index]];
      return base;
    });
  };
  const resetInspectorLayout = () => {
    setSectionOrder(inspectorSectionIds);
    setPinnedSections([]);
    setCollapsedSections([]);
  };
  const renderInspectorSectionTools = (id: string) => {
    const collapsed = collapsedSections.includes(id);
    const pinned = pinnedSections.includes(id);
    return (
      <div className="kinetix-inspector-section-tools" aria-label={id + ' section controls'}>
        <button type="button" onClick={() => setPinnedSections((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
          aria-pressed={pinned} title={pinned ? 'Unpin section' : 'Pin section'}
          className={pinned ? 'kinetix-inspector-section-tool is-pinned' : 'kinetix-inspector-section-tool'}>
          <Pin className="h-3 w-3" />
        </button>
        <button type="button" onClick={() => moveInspectorSection(id, -1)} title="Move section up" aria-label="Move section up"
          className="kinetix-inspector-section-tool"><ArrowUp className="h-3 w-3" /></button>
        <button type="button" onClick={() => moveInspectorSection(id, 1)} title="Move section down" aria-label="Move section down"
          className="kinetix-inspector-section-tool"><ArrowDown className="h-3 w-3" /></button>
        <button type="button" onClick={() => setCollapsedSections((current) => collapsed ? current.filter((item) => item !== id) : [...current, id])}
          aria-expanded={!collapsed} title={collapsed ? 'Expand section' : 'Collapse section'}
          className="kinetix-inspector-section-tool"><ChevronDown className={collapsed ? 'h-3 w-3 -rotate-90' : 'h-3 w-3'} /></button>
      </div>
    );
  };

  const selectedInspectorClipIds = selectedClip
    ? (selectedClipIds.length > 1 && selectedClipIds.includes(selectedClip.id) ? selectedClipIds : [selectedClip.id])
    : [];
  const editableSelectedIds = selectedInspectorClipIds.filter((id) => editableClipIds.includes(id));
  const compatibleSelectedIds = editableSelectedIds.filter((id) => {
    const clip = allClips.find((item) => item.id === id);
    return Boolean(clip && selectedClip && clip.kind === selectedClip.kind);
  });
  const transformCompatibleSelectedIds = editableSelectedIds.filter((id) => {
    const clip = allClips.find((item) => item.id === id);
    return Boolean(clip && clip.kind !== 'audio' && clip.kind !== 'adjustment');
  });
  const audioCompatibleSelectedIds = editableSelectedIds.filter((id) => {
    const clip = allClips.find((item) => item.id === id);
    return Boolean(clip && (clip.kind === 'audio' || clip.kind === 'video'));
  });
  const effectCompatibleSelectedIds = editableSelectedIds.filter((id) => {
    const clip = allClips.find((item) => item.id === id);
    return Boolean(clip && !['audio', 'camera', 'light', 'null'].includes(clip.kind));
  });
  const canEditSelection = editableSelectedIds.length > 0;
  const getBatchNumberState = (
    read: (clip: TimelineClip) => number | undefined,
    fallback: number,
    targetIds: string[] = compatibleSelectedIds,
  ) => {
    const values = targetIds.map((id) => {
      const clip = allClips.find((item) => item.id === id);
      const value = clip ? read(clip) : undefined;
      return Number.isFinite(value) ? Number(value) : fallback;
    });
    const value = values[0] ?? fallback;
    return {
      value,
      mixed: values.length > 1 && values.some((item) => Math.abs(item - value) > 0.0001),
      count: values.length,
    };
  };
  const getBatchStringState = (
    read: (clip: TimelineClip) => string | undefined,
    fallback: string,
    targetIds: string[] = compatibleSelectedIds,
  ) => {
    const values = targetIds.map((id) => {
      const clip = allClips.find((item) => item.id === id);
      return clip ? read(clip) ?? fallback : fallback;
    });
    const value = values[0] ?? fallback;
    return { value, mixed: values.length > 1 && values.some((item) => item !== value), count: values.length };
  };
  const selectedPlayheadLocalTime = selectedClip
    ? Math.max(0, Math.min(selectedClip.duration, playheadTime - selectedClip.start))
    : 0;
  const selectedPlayheadRelation = !selectedClip
    ? 'none'
    : playheadTime < selectedClip.start - 0.0005
      ? 'before'
      : playheadTime >= selectedClip.start + selectedClip.duration - 0.0005
        ? 'after'
        : 'inside';
  const skippedSelectionCount = Math.max(0, selectedInspectorClipIds.length - editableSelectedIds.length);
  React.useEffect(() => {
    try { window.localStorage.setItem('kinetix-inspector-favorites', JSON.stringify(favoriteProperties)); } catch { /* storage may be unavailable */ }
  }, [favoriteProperties]);
  React.useEffect(() => {
    try { window.localStorage.setItem('kinetix-inspector-density', compactInspector ? 'compact' : 'comfortable'); } catch { /* storage may be unavailable */ }
  }, [compactInspector]);
  React.useEffect(() => {
    const root = inspectorScrollRef.current;
    if (!root) return;
    const query = inspectorSearch.trim().toLowerCase();
    root.querySelectorAll<HTMLElement>('[data-inspector-search-group]').forEach((group) => {
      const searchable = (group.dataset.searchText || group.textContent || '').toLowerCase();
      group.hidden = Boolean(query) && !searchable.includes(query);
    });
  }, [inspectorSearch, activeInspectorTab, selectedClip?.id, expandedAppliedEffectIds]);

  const updateSelectedTextProps = (patch: Partial<NonNullable<TimelineClip['textProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdateTextProps(id, patch));
  };
  const updateSelectedAudioProps = (patch: Parameters<EffectControlsPanelProps['onUpdateAudioProps']>[1]) => {
    audioCompatibleSelectedIds.forEach((id) => onUpdateAudioProps(id, patch));
  };
  const updateSelectedVisualizerProps = (patch: Partial<NonNullable<TimelineClip['visualizerProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdateVisualizerProps(id, patch));
  };
  const updateSelectedShapeProps = (patch: Partial<NonNullable<TimelineClip['shapeProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdateShapeProps(id, patch));
  };
  const updateSelectedPathProps = (patch: Partial<NonNullable<TimelineClip['pathProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdatePathProps(id, patch));
  };
  const updateSelectedSolidProps = (patch: Partial<NonNullable<TimelineClip['solidProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdateSolidProps(id, patch));
  };
  const updateSelectedCameraProps = (patch: Partial<NonNullable<TimelineClip['cameraProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdateCameraProps(id, patch));
  };
  const updateSelectedLightProps = (patch: Partial<NonNullable<TimelineClip['lightProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdateLightProps(id, patch));
  };
  const updateSelectedParticleProps = (patch: Partial<NonNullable<TimelineClip['particleProps']>>) => {
    compatibleSelectedIds.forEach((id) => onUpdateParticleProps(id, patch));
  };
  const updateSelectedGraphicAssetColor = (color: string) => {
    compatibleSelectedIds.forEach((id) => {
      const clip = allClips.find((item) => item.id === id);
      if (clip?.graphicAssetPresetId && clip.graphicAssetKind) onUpdateGraphicAssetColor?.(id, color);
    });
  };
  const updateSelectedMask = (patch: Partial<LayerMask>) => {
    const fallback: LayerMask = { enabled: false, shape: 'rect', x: 0, y: 0, width: 65, height: 65, feather: 0, inverted: false, opacity: 100 };
    compatibleSelectedIds.forEach((id) => {
      const clip = allClips.find((item) => item.id === id);
      if (!clip) return;
      const current = evaluateClipMask(clip, playheadTime) ?? clip.mask ?? fallback;
      onUpdateMask(id, { ...current, ...patch });
    });
  };
  const toggleFavoriteProperty = (prop: AnimatableProperty) => {
    setFavoriteProperties((current) => current.includes(prop)
      ? current.filter((item) => item !== prop)
      : [...current, prop]);
  };
  const hasInspectorMotion = Boolean(selectedClip && !['audio', 'adjustment', 'camera', 'light'].includes(selectedClip.kind));
  const hasInspectorEffects = Boolean(selectedClip && !['audio', 'camera', 'light', 'null'].includes(selectedClip.kind));
  const hasInspectorText = Boolean(selectedClip?.kind === 'text' || allClips.some((clip) => clip.kind === 'text' && Boolean(clip.textProps)));
  const hasInspectorAudio = Boolean(selectedClip && ['audio', 'video', 'visualizer'].includes(selectedClip.kind));
  const hasInspector3D = Boolean(selectedClip && (selectedClip.is3D || ['camera', 'light', 'particles'].includes(selectedClip.kind)));
  const hasInspectorGraphics = Boolean(selectedClip && (
    ['shape', 'path', 'solid', 'visualizer'].includes(selectedClip.kind) ||
    Boolean(selectedClip.graphicAssetPresetId && selectedClip.graphicAssetKind)
  ));
  const hasInspectorFavorites = Boolean(hasInspectorMotion && favoriteProperties.length > 0);
  const inspectorTabAvailability: Record<InspectorTab, boolean> = {
    all: true,
    motion: hasInspectorMotion,
    effects: hasInspectorEffects,
    text: hasInspectorText,
    audio: hasInspectorAudio,
    '3d': hasInspector3D,
    graphics: hasInspectorGraphics,
    favorites: hasInspectorFavorites,
  };
  const inspectorTabOptions: { id: InspectorTab; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'motion', label: 'Motion' },
    { id: 'effects', label: 'Effects' },
    { id: 'text', label: 'Text' },
    { id: 'audio', label: 'Audio' },
    { id: '3d', label: '3D' },
    { id: 'graphics', label: 'Graphics' },
    { id: 'favorites', label: '★ Saved' },
  ];
  const inspectorTabs = inspectorTabOptions.filter((tab) => !selectedClip || inspectorTabAvailability[tab.id]);
  React.useEffect(() => {
    if (!selectedClip) return;
    const nextTab: InspectorTab = selectedClip.kind === 'audio' || selectedClip.kind === 'visualizer'
      ? 'audio'
      : selectedClip.kind === 'text'
        ? 'text'
        : selectedClip.kind === 'camera' || selectedClip.kind === 'light' || selectedClip.is3D || selectedClip.kind === 'particles'
          ? '3d'
          : ['shape', 'path', 'solid'].includes(selectedClip.kind)
            ? 'graphics'
            : selectedClip.kind === 'adjustment'
              ? 'effects'
              : 'motion';
    setActiveInspectorTab(nextTab);
  }, [selectedClip?.id, selectedClip?.kind, selectedClip?.is3D]);
  const renderInspectorTools = () => (
    <div className="kinetix-inspector-tools shrink-0">
      <div className="kinetix-inspector-search-row">
        <label className="kinetix-inspector-search">
          <Search className="h-3.5 w-3.5 shrink-0" />
          <input
            type="search"
            value={inspectorSearch}
            onChange={(event) => setInspectorSearch(event.target.value)}
            placeholder="Find a property or control…"
            aria-label="Search inspector properties"
          />
          {inspectorSearch && <button type="button" onClick={() => setInspectorSearch('')} aria-label="Clear inspector search"><X className="h-3 w-3" /></button>}
        </label>
        <button
          type="button"
          className={compactInspector ? 'kinetix-inspector-density is-active' : 'kinetix-inspector-density'}
          onClick={() => setCompactInspector((value) => !value)}
          title={compactInspector ? 'Switch to comfortable spacing' : 'Switch to compact spacing'}
          aria-pressed={compactInspector}
        >{compactInspector ? 'Compact' : 'Comfort'}</button>
      </div>
      <div className="kinetix-inspector-tab-strip" role="tablist" aria-label="Inspector categories">
        {inspectorTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeInspectorTab === tab.id}
            className={activeInspectorTab === tab.id ? 'kinetix-inspector-tab is-active' : 'kinetix-inspector-tab'}
            onClick={() => setActiveInspectorTab(tab.id)}
          >{tab.label}{tab.id === 'favorites' && favoriteProperties.length > 0 ? <span>{favoriteProperties.length}</span> : null}</button>
        ))}
      </div>
      {selectedClip && (
        <div className="kinetix-inspector-context" aria-label="Selected clip context">
          <div className="kinetix-inspector-context-main">
            <span className="kinetix-inspector-context-label">PLAYHEAD</span>
            <span className={'kinetix-inspector-context-state is-' + selectedPlayheadRelation}>
              {selectedPlayheadRelation === 'inside' ? 'ON CLIP' : selectedPlayheadRelation === 'before' ? 'BEFORE IN' : 'AT / AFTER OUT'}
            </span>
            <span className="kinetix-inspector-context-time">
              {selectedPlayheadLocalTime.toFixed(2)}s <span>/</span> {selectedClip.duration.toFixed(2)}s
            </span>
          </div>
          <div className="kinetix-inspector-context-actions">
            <button type="button" onClick={() => onSeek(selectedClip.start)} title="Move playhead to selected clip In point">IN</button>
            <button type="button" onClick={() => onSeek(selectedClip.start + selectedClip.duration)} title="Move playhead to selected clip Out point">OUT</button>
          </div>
          {!canEditSelection && (
            <span className="kinetix-inspector-context-lock" role="status">LOCKED · editing disabled</span>
          )}
        </div>
      )}
      {selectedClip && selectedPlayheadRelation !== 'inside' && (
        <div className="kinetix-inspector-context-warning" role="status">
          Keyframe actions target the clip {selectedPlayheadRelation === 'before' ? 'In' : 'Out'} boundary. Use IN / OUT to place the playhead precisely.
        </div>
      )}
      <div className="kinetix-inspector-layout-actions">
        <button type="button" onClick={() => setCollapsedSections(inspectorSectionIds)} className="kinetix-inspector-layout-action">Collapse sections</button>
        <button type="button" onClick={() => setCollapsedSections([])} className="kinetix-inspector-layout-action">Expand sections</button>
        <button type="button" onClick={resetInspectorLayout} className="kinetix-inspector-layout-action">Reset layout</button>
      </div>
      {selectedInspectorClipIds.length > 1 && (
        <div className="kinetix-inspector-batch-note">
          {selectedInspectorClipIds.length} selected · Transform {transformCompatibleSelectedIds.length} · Type-specific {compatibleSelectedIds.length} · Effects {effectCompatibleSelectedIds.length} · Audio {audioCompatibleSelectedIds.length}.
          {skippedSelectionCount > 0 ? ` ${skippedSelectionCount} locked layer(s) skipped.` : ' Locked layers are protected.'}
        </div>
      )}
    </div>
  );

  const [expandedExpressionKeys, setExpandedExpressionKeys] = React.useState<string[]>([]);
  const canEditEffectParams = effectCompatibleSelectedIds.length > 0;
  const getMatchingBatchEffects = (effectId: string): { clipId: string; effect: EffectItem }[] => {
    if (!selectedClip) return [];
    const sourceIndex = selectedClip.effects.findIndex((effect) => effect.id === effectId);
    if (sourceIndex < 0) return [];
    const sourceEffect = selectedClip.effects[sourceIndex];
    const occurrence = selectedClip.effects.slice(0, sourceIndex).filter((effect) => effect.type === sourceEffect.type).length;
    return effectCompatibleSelectedIds.flatMap((clipId) => {
      const clip = allClips.find((item) => item.id === clipId);
      if (!clip) return [];
      const matching = clip.effects.filter((effect) => effect.type === sourceEffect.type)[occurrence];
      return matching ? [{ clipId, effect: matching }] : [];
    });
  };
  const updateMatchingEffects = (effectId: string, update: (clipId: string, effect: EffectItem) => void) => {
    getMatchingBatchEffects(effectId).forEach(({ clipId, effect }) => update(clipId, effect));
  };
  const updateMatchingEffectParams = (effectId: string, paramKey: string, value: number) => {
    updateMatchingEffects(effectId, (clipId, effect) => onUpdateEffectParam(clipId, effect.id, paramKey, value));
  };
  const updateMatchingEffectRange = (effectId: string, startTime: number, endTime: number) => {
    updateMatchingEffects(effectId, (clipId, effect) => {
      const clip = allClips.find((item) => item.id === clipId);
      if (!clip || !onUpdateEffectRange) return;
      const start = Math.max(0, Math.min(startTime, clip.duration));
      const end = Math.max(start, Math.min(endTime, clip.duration));
      onUpdateEffectRange(clipId, effect.id, start, end);
    });
  };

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
  const [motionPathSourceId, setMotionPathSourceId] = React.useState('');
  const [textFontError, setTextFontError] = React.useState('');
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
      await ensureCanvasTextFontLoaded({
        family,
        assetData: dataUrl,
        sampleText: selectedClip.textProps.text,
        fontSize: selectedClip.textProps.fontSize,
        fontWeight: selectedClip.textProps.fontWeight,
        fontStyle: selectedClip.textProps.fontStyle,
      });
      updateSelectedTextProps({
        fontFamily: family,
        fontAssetData: dataUrl,
        fontAssetName: file.name,
      });
    } catch (cause) {
      setTextFontError(cause instanceof Error ? `Font import failed: ${cause.message}` : 'The selected file is not a supported OpenType font.');
    }
  };
  const textLayers = allClips
    .filter((clip) => clip.kind === 'text' && Boolean(clip.textProps))
    .sort((a, b) => a.start - b.start || a.name.localeCompare(b.name));
  const renderTextLayerDropdown = () => (
    <section aria-label="Editable text layers" className="space-y-1.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#90A9C6]">Editable Text Graphics</span>
        <span className="rounded bg-[#25354A] px-1.5 py-0.5 text-[9px] font-mono text-[#BBD5F5]">{textLayers.length} layers</span>
      </div>
      {textLayers.length === 0 ? (
        <div className="rounded border border-dashed border-[#34445A] bg-[#111720] px-2.5 py-3 text-center text-[9px] leading-4 text-[#7E91A8]">
          Add a Text layer to edit its content, typography, graphics and animation here
        </div>
      ) : (
        <div className="space-y-1">
          {textLayers.map((clip, index) => {
            const expanded = selectedClip?.id === clip.id;
            const label = clip.name?.trim() || ('Text ' + (index + 1));
            const preview = (clip.textProps?.text ?? '').replace(/\s+/g, ' ').trim();
            return (
              <div key={clip.id} className={'overflow-hidden rounded border ' + (expanded ? 'border-[#4F79A9] bg-[#162436]' : 'border-[#2D3746] bg-[#121922]')}>
                <button type="button" onClick={() => onSelectClip?.(expanded ? null : clip.id)}
                  aria-expanded={expanded}
                  aria-label={(expanded ? 'Collapse ' : 'Edit ') + label}
                  className="flex w-full items-center gap-2 px-2.5 py-2 text-left hover:bg-[#1D2B3D]">
                  <ChevronDown className={'h-3.5 w-3.5 shrink-0 transition-transform ' + (expanded ? 'rotate-180 text-[#93C5FD]' : 'text-[#7789A0]')} />
                  <span className="min-w-0 flex-1">
                    <span className={'block truncate text-[10px] font-semibold ' + (expanded ? 'text-[#E2F0FF]' : 'text-[#CCD7E5]')}>{label}</span>
                    <span className="block truncate text-[9px] text-[#75869B]">{preview || 'Empty text layer'}</span>
                  </span>
                  <span className="shrink-0 rounded bg-[#26374B] px-1.5 py-0.5 text-[8px] text-[#AFC8E8]">{clip.is3D ? '3D' : '2D'}</span>
                </button>
                {expanded && (
                  <div className="border-t border-[#334B67] bg-[#0F1925] px-2.5 py-2 text-[9px] text-[#A9BED7]">
                    This layer is open for editing. Choose another text layer above to switch the controls.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
  React.useEffect(() => {
    if (selectedClip?.id) onRequestFocus?.();
  }, [selectedClip?.id, onRequestFocus]);
  if (!selectedClip) {
    return (
      <aside
        aria-label="Effect Controls"
        style={{ width: panelWidth }}
        className="kinetix-effect-controls kinetix-inspector-empty shrink-0 h-full w-full border-x flex flex-col min-h-0"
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
          className="kinetix-inspector-header h-10 shrink-0 px-3 flex items-center gap-2 cursor-grab sticky top-0 z-20"
        >
          <GripVertical className="w-3 h-3 text-[#6E7685]" />
          <span className="kinetix-inspector-icon-tile"><Sliders className="w-4 h-4" /></span>
          <span className="kinetix-inspector-title-stack"><span className="kinetix-inspector-eyebrow">INSPECTOR</span><span className="kinetix-inspector-title">{textLayers.length > 0 ? "Text Graphics" : "Effect Controls"}</span></span>
        </div>
        {renderInspectorTools()}
        <div ref={inspectorScrollRef} data-active-tab={activeInspectorTab} data-compact={compactInspector ? "true" : "false"} className="kinetix-inspector-scroll flex-1 min-h-0 overflow-y-auto p-2.5 space-y-3">
          {renderTextLayerDropdown()}
          <div className="kinetix-inspector-empty-state flex flex-col items-center justify-center p-6 text-center">
            <Sliders className="w-7 h-7 text-[#4B5261] mb-2.5" />
            <p className="text-xs font-medium text-[#C8CDD6] mb-1">No Layer Selected</p>
            <p className="text-[11px] text-[#7E8594] leading-relaxed">
              Open a text layer above to edit its complete Text Graphics controls, or select another layer to inspect its effects.
            </p>
          </div>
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
  const textBatch = {
    content: getBatchStringState((clip) => clip.textProps?.text, selectedClip.textProps?.text ?? ''),
    align: getBatchStringState((clip) => clip.textProps?.align, selectedClip.textProps?.align ?? 'left'),
    fontStyle: getBatchStringState((clip) => `${clip.textProps?.fontStyle ?? 'normal'}:${(clip.textProps?.fontWeight ?? 400) >= 600 ? 'bold' : 'regular'}`, `${selectedClip.textProps?.fontStyle ?? 'normal'}:${(selectedClip.textProps?.fontWeight ?? 400) >= 600 ? 'bold' : 'regular'}`),
    fontWeight: getBatchNumberState((clip) => clip.textProps?.fontWeight, selectedClip.textProps?.fontWeight ?? 400),
    fontSize: getBatchNumberState((clip) => clip.textProps?.fontSize, selectedClip.textProps?.fontSize ?? 48),
    letterSpacing: getBatchNumberState((clip) => clip.textProps?.letterSpacing, selectedClip.textProps?.letterSpacing ?? 0),
    lineHeight: getBatchNumberState((clip) => clip.textProps?.lineHeight ?? (clip.textProps ? clip.textProps.fontSize * 1.22 : undefined), selectedClip.textProps?.lineHeight ?? (selectedClip.textProps?.fontSize ?? 48) * 1.22),
    baselineShift: getBatchNumberState((clip) => clip.textProps?.baselineShift ?? 0, selectedClip.textProps?.baselineShift ?? 0),
    strokeWidth: getBatchNumberState((clip) => clip.textProps?.strokeWidth ?? 0, selectedClip.textProps?.strokeWidth ?? 0),
    backgroundPadding: getBatchNumberState((clip) => clip.textProps?.backgroundPadding ?? 16, selectedClip.textProps?.backgroundPadding ?? 16),
    backgroundRadius: getBatchNumberState((clip) => clip.textProps?.backgroundRadius ?? 6, selectedClip.textProps?.backgroundRadius ?? 6),
    shadowDistance: getBatchNumberState((clip) => clip.textProps?.shadowDistance ?? 6, selectedClip.textProps?.shadowDistance ?? 6),
    shadowBlur: getBatchNumberState((clip) => clip.textProps?.shadowBlur ?? 12, selectedClip.textProps?.shadowBlur ?? 12),
    shadowOpacity: getBatchNumberState((clip) => clip.textProps?.shadowOpacity ?? 70, selectedClip.textProps?.shadowOpacity ?? 70),
    shadowAngle: getBatchNumberState((clip) => clip.textProps?.shadowAngle ?? 45, selectedClip.textProps?.shadowAngle ?? 45),
    extrusionDepth: getBatchNumberState((clip) => clip.textProps?.extrusionDepth ?? 24, selectedClip.textProps?.extrusionDepth ?? 24),
    extrusionAngle: getBatchNumberState((clip) => clip.textProps?.extrusionAngle ?? 60, selectedClip.textProps?.extrusionAngle ?? 60),
    bevelSize: getBatchNumberState((clip) => clip.textProps?.bevelSize ?? 0, selectedClip.textProps?.bevelSize ?? 0),
    bevelSegments: getBatchNumberState((clip) => clip.textProps?.bevelSegments ?? 3, selectedClip.textProps?.bevelSegments ?? 3),
    fillColor: getBatchStringState((clip) => clip.textProps?.color, selectedClip.textProps?.color ?? '#FFFFFF'),
    strokeColor: getBatchStringState((clip) => clip.textProps?.strokeColor, selectedClip.textProps?.strokeColor ?? '#0F172A'),
    backgroundColor: getBatchStringState((clip) => clip.textProps?.backgroundColor, selectedClip.textProps?.backgroundColor ?? '#111827'),
  };
  const particleBatch = {
    count: getBatchNumberState((clip) => clip.particleProps?.count, selectedClip.particleProps?.count ?? 0),
    speed: getBatchNumberState((clip) => clip.particleProps?.speed, selectedClip.particleProps?.speed ?? 1),
    color: getBatchStringState((clip) => clip.particleProps?.color, selectedClip.particleProps?.color ?? '#FFFFFF'),
    style: getBatchStringState((clip) => clip.particleProps?.style, selectedClip.particleProps?.style ?? 'sparks'),
  };
  const visualizerBatch = {
    sensitivity: getBatchNumberState((clip) => clip.visualizerProps?.sensitivity, selectedClip.visualizerProps?.sensitivity ?? 1),
    style: getBatchStringState((clip) => clip.visualizerProps?.style, selectedClip.visualizerProps?.style ?? 'bars'),
  };
  const shapeBatch = {
    depth: getBatchNumberState((clip) => clip.shapeProps?.depth ?? 0, selectedClip.shapeProps?.depth ?? 0),
    bevelSize: getBatchNumberState((clip) => clip.shapeProps?.bevelSize ?? 0, selectedClip.shapeProps?.bevelSize ?? 0),
    bevelSegments: getBatchNumberState((clip) => clip.shapeProps?.bevelSegments ?? 3, selectedClip.shapeProps?.bevelSegments ?? 3),
    fillOpacity: getBatchNumberState((clip) => clip.shapeProps?.fillOpacity ?? 100, selectedClip.shapeProps?.fillOpacity ?? 100),
    shapeType: getBatchStringState((clip) => clip.shapeProps?.shapeType, selectedClip.shapeProps?.shapeType ?? 'rect'),
    fillColor: getBatchStringState((clip) => clip.shapeProps?.fillColor, selectedClip.shapeProps?.fillColor ?? '#FFFFFF'),
    strokeColor: getBatchStringState((clip) => clip.shapeProps?.strokeColor, selectedClip.shapeProps?.strokeColor ?? '#000000'),
    sideColor: getBatchStringState((clip) => clip.shapeProps?.sideColor, selectedClip.shapeProps?.sideColor ?? '#334155'),
    bevelColor: getBatchStringState((clip) => clip.shapeProps?.bevelColor, selectedClip.shapeProps?.bevelColor ?? '#F8FAFC'),
  };
  const pathBatch = {
    trimStart: getBatchNumberState((clip) => clip.pathProps?.trimStart, selectedClip.pathProps?.trimStart ?? 0),
    trimEnd: getBatchNumberState((clip) => clip.pathProps?.trimEnd, selectedClip.pathProps?.trimEnd ?? 100),
    strokeWidth: getBatchNumberState((clip) => clip.pathProps?.strokeWidth, selectedClip.pathProps?.strokeWidth ?? 1),
    fillOpacity: getBatchNumberState((clip) => clip.pathProps?.fillOpacity ?? 100, selectedClip.pathProps?.fillOpacity ?? 100),
    fillColor: getBatchStringState((clip) => clip.pathProps?.fillColor, selectedClip.pathProps?.fillColor ?? '#FFFFFF'),
    strokeColor: getBatchStringState((clip) => clip.pathProps?.strokeColor, selectedClip.pathProps?.strokeColor ?? '#000000'),
  };
  const solidBatch = {
    color: getBatchStringState((clip) => clip.solidProps?.color, selectedClip.solidProps?.color ?? '#FFFFFF'),
  };
  const cameraBatch = {
    lookAtX: getBatchNumberState((clip) => clip.cameraProps?.lookAtX ?? 0, selectedClip.cameraProps?.lookAtX ?? 0),
    lookAtY: getBatchNumberState((clip) => clip.cameraProps?.lookAtY ?? 0, selectedClip.cameraProps?.lookAtY ?? 0),
    lookAtZ: getBatchNumberState((clip) => clip.cameraProps?.lookAtZ ?? 0, selectedClip.cameraProps?.lookAtZ ?? 0),
    sensorWidth: getBatchNumberState((clip) => clip.cameraProps?.sensorWidth ?? 36, selectedClip.cameraProps?.sensorWidth ?? 36),
    nearClip: getBatchNumberState((clip) => clip.cameraProps?.nearClip ?? 10, selectedClip.cameraProps?.nearClip ?? 10),
    farClip: getBatchNumberState((clip) => clip.cameraProps?.farClip ?? 100000, selectedClip.cameraProps?.farClip ?? 100000),
    focalLength: getBatchNumberState((clip) => clip.cameraProps?.focalLength, selectedClip.cameraProps?.focalLength ?? 35),
    fov: getBatchNumberState((clip) => clip.cameraProps?.fov, selectedClip.cameraProps?.fov ?? 50),
    focusDistance: getBatchNumberState((clip) => clip.cameraProps?.focusDistance ?? 900, selectedClip.cameraProps?.focusDistance ?? 900),
    aperture: getBatchNumberState((clip) => clip.cameraProps?.aperture, selectedClip.cameraProps?.aperture ?? 2.8),
    dofBlurStrength: getBatchNumberState((clip) => clip.cameraProps?.dofBlurStrength ?? 1, selectedClip.cameraProps?.dofBlurStrength ?? 1),
    irisRotation: getBatchNumberState((clip) => clip.cameraProps?.irisRotation ?? 0, selectedClip.cameraProps?.irisRotation ?? 0),
    shakeAmplitude: getBatchNumberState((clip) => clip.cameraProps?.shakeAmplitude ?? 0, selectedClip.cameraProps?.shakeAmplitude ?? 0),
    shakeFrequency: getBatchNumberState((clip) => clip.cameraProps?.shakeFrequency ?? 0, selectedClip.cameraProps?.shakeFrequency ?? 0),
    lensShiftX: getBatchNumberState((clip) => clip.cameraProps?.lensShiftX ?? 0, selectedClip.cameraProps?.lensShiftX ?? 0),
    lensShiftY: getBatchNumberState((clip) => clip.cameraProps?.lensShiftY ?? 0, selectedClip.cameraProps?.lensShiftY ?? 0),
  };
  const lightBatch = {
    intensity: getBatchNumberState((clip) => clip.lightProps?.intensity, selectedClip.lightProps?.intensity ?? 100),
    temperatureKelvin: getBatchNumberState((clip) => clip.lightProps?.temperatureKelvin ?? 5600, selectedClip.lightProps?.temperatureKelvin ?? 5600),
    coneAngle: getBatchNumberState((clip) => clip.lightProps?.coneAngle, selectedClip.lightProps?.coneAngle ?? 45),
    coneFeather: getBatchNumberState((clip) => clip.lightProps?.coneFeather ?? 25, selectedClip.lightProps?.coneFeather ?? 25),
    areaSize: getBatchNumberState((clip) => clip.lightProps?.areaSize ?? 140, selectedClip.lightProps?.areaSize ?? 140),
    goboScale: getBatchNumberState((clip) => clip.lightProps?.goboScale ?? 1, selectedClip.lightProps?.goboScale ?? 1),
    lightType: getBatchStringState((clip) => clip.lightProps?.lightType, selectedClip.lightProps?.lightType ?? 'point'),
    color: getBatchStringState((clip) => clip.lightProps?.color, selectedClip.lightProps?.color ?? '#FFFFFF'),
    falloffMode: getBatchStringState((clip) => clip.lightProps?.falloffMode, selectedClip.lightProps?.falloffMode ?? 'smooth'),
    goboPattern: getBatchStringState((clip) => clip.lightProps?.goboPattern, selectedClip.lightProps?.goboPattern ?? 'none'),
  };
  const audioBatch = {
    volume: getBatchNumberState((clip) => evaluateClipTransform(clip, playheadTime).volume ?? clip.volume, currentTransform.volume ?? selectedClip.volume ?? 100, audioCompatibleSelectedIds),
    noiseReduction: getBatchNumberState((clip) => clip.noiseReduction ?? 0, selectedClip.noiseReduction ?? 0, audioCompatibleSelectedIds),
    duckingAmount: getBatchNumberState((clip) => clip.duckingAmount ?? 12, selectedClip.duckingAmount ?? 12, audioCompatibleSelectedIds),
    fadeIn: getBatchNumberState((clip) => clip.fadeIn ?? 0, selectedClip.fadeIn ?? 0, audioCompatibleSelectedIds),
    fadeOut: getBatchNumberState((clip) => clip.fadeOut ?? 0, selectedClip.fadeOut ?? 0, audioCompatibleSelectedIds),
  };
  const focusInspectorSection = (sectionId: string, tab: InspectorTab) => {
    setActiveInspectorTab(tab);
    setCollapsedSections((current) => current.filter((item) => item !== sectionId));
    window.requestAnimationFrame(() => {
      const section = inspectorScrollRef.current?.querySelector<HTMLElement>(`[data-inspector-section-id="${sectionId}"]`);
      section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };
  const inspectorSuggestion = selectedClip.kind === 'text' && (!selectedClip.textProps?.animator || selectedClip.textProps.animator === 'none')
    ? { title: 'Bring this text to life', detail: 'Explore an entrance animator and fine-tune its timing.', action: 'Open text animation', run: () => focusInspectorSection('text', 'text') }
    : (selectedClip.kind === 'audio' || selectedClip.kind === 'video')
      ? { title: 'Polish the sound', detail: 'Balance level, cleanup and fades from one compact control group.', action: 'Open audio controls', run: () => focusInspectorSection('audio', 'audio') }
      : (selectedClip.kind === 'camera' || selectedClip.kind === 'light' || selectedClip.is3D)
        ? { title: 'Shape the 3D scene', detail: 'Jump to the relevant transform, camera or lighting controls.', action: 'Open 3D controls', run: () => focusInspectorSection(selectedClip.kind === 'camera' ? 'camera' : selectedClip.kind === 'light' ? 'light' : 'transform', '3d') }
        : isVisual && selectedClip.effects.length === 0 && selectedClip.kind !== 'null'
          ? { title: 'Build your look', detail: 'This layer has no effects yet. Browse the effect library to get started.', action: 'Browse effects', run: () => onOpenEffectsLibrary?.() }
          : selectedClip.effects.length > 0
            ? { title: 'Refine the effect stack', detail: 'Open a matching effect and batch-tune its parameters across selected layers.', action: 'Review effects', run: () => focusInspectorSection('effects', 'effects') }
            : { title: 'Animate this layer', detail: 'Use the graph editor to shape the timing of its keyframes.', action: 'Open graph editor', run: onOpenGraphEditor };
  const visibleRows = BASE_ROWS.filter(
    (r) => (!r.only3D || selectedClip.is3D || selectedClip.kind === 'camera' || selectedClip.kind === 'light') && (!r.only2D || !selectedClip.is3D) && (!r.onlyShape || selectedClip.kind === 'shape')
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
      className="kinetix-effect-controls shrink-0 h-full w-full border-x flex flex-col min-h-0"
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
        className="kinetix-inspector-header h-10 shrink-0 px-3 flex items-center justify-between gap-2 cursor-grab"
      >
        <div className="kinetix-inspector-heading flex items-center gap-1.5 min-w-0">
          <GripVertical className="w-3 h-3 text-[#6E7685] shrink-0" />
          <span className="kinetix-inspector-icon-tile"><Sliders className="w-4 h-4" /></span>
          <span className="kinetix-inspector-title-stack"><span className="kinetix-inspector-eyebrow">LAYER INSPECTOR · {selectedClip.kind.toUpperCase()}</span><span className="kinetix-inspector-title" title={selectedClip.name}>
            {selectedClip.kind === 'text' ? "Text Graphics" : selectedClip.name}
          </span></span>
        </div>
        <div className="kinetix-inspector-actions flex items-center gap-1 shrink-0">
          <button type="button" onClick={() => onToggleLayerSwitch?.(selectedClip.id, 'enabled')}
            title={selectedClip.enabled === false ? 'Show Layer' : 'Hide Layer'} aria-label={selectedClip.enabled === false ? 'Show Layer' : 'Hide Layer'}
            aria-pressed={selectedClip.enabled !== false}
            className={selectedClip.enabled === false ? 'kinetix-inspector-icon-button is-muted' : 'kinetix-inspector-icon-button'}>
            {selectedClip.enabled === false ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
          <button type="button" onClick={() => onToggleLayerSwitch?.(selectedClip.id, 'solo')}
            title={selectedClip.solo ? 'Disable Layer Solo' : 'Solo Layer'} aria-label={selectedClip.solo ? 'Disable Layer Solo' : 'Solo Layer'}
            aria-pressed={Boolean(selectedClip.solo)}
            className={selectedClip.solo ? 'kinetix-inspector-icon-button is-solo' : 'kinetix-inspector-icon-button'}>S</button>
          <button type="button" onClick={() => onToggleLayerSwitch?.(selectedClip.id, 'locked')}
            title={selectedClip.locked ? 'Unlock Layer' : 'Lock Layer'} aria-label={selectedClip.locked ? 'Unlock Layer' : 'Lock Layer'}
            aria-pressed={Boolean(selectedClip.locked)}
            className={selectedClip.locked ? 'kinetix-inspector-icon-button is-locked' : 'kinetix-inspector-icon-button'}>
            {selectedClip.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>
          {isVisual && (
            <button
              type="button"
              onClick={() => onToggle3D(selectedClip.id)}
              title="Toggle 3D Layer"
              aria-label="Toggle 3D Layer"
              aria-pressed={selectedClip.is3D}
              className={`kinetix-inspector-icon-button ${selectedClip.is3D ? 'is-3d' : 'is-3d-off'}`}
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
            className="kinetix-inspector-icon-button is-ripple"
          >
            <Zap className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteClip(selectedClip.id)}
            title="Delete Selected Clip (Delete)"
            aria-label={`Delete clip ${selectedClip.name}`}
            className="kinetix-inspector-icon-button is-delete"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {renderInspectorTools()}
      {inspectorSuggestion && (
        <div className="kinetix-inspector-suggestion" aria-label="Suggested next action">
          <div className="kinetix-inspector-suggestion-icon"><Sparkles className="h-3.5 w-3.5" /></div>
          <div className="min-w-0 flex-1">
            <div className="kinetix-inspector-suggestion-title">{inspectorSuggestion.title}</div>
            <div className="kinetix-inspector-suggestion-detail">{inspectorSuggestion.detail}</div>
          </div>
          <button type="button" onClick={inspectorSuggestion.run} disabled={inspectorSuggestion.action === 'Browse effects' && !onOpenEffectsLibrary}>
            {inspectorSuggestion.action}
          </button>
        </div>
      )}
      {/* Scrollable Inspector */}
      <div ref={inspectorScrollRef} data-active-tab={activeInspectorTab} data-compact={compactInspector ? "true" : "false"} className="kinetix-inspector-scroll flex-1 overflow-y-auto min-h-0">
        {selectedClip.graphicAssetPresetId && selectedClip.graphicAssetKind && (
          <section data-inspector-category="graphics" data-inspector-search-group className="border-b border-[#242831] p-3 space-y-2" data-inspector-section-id="vector-artwork">
            {renderInspectorSectionTools('vector-artwork')}
            <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#9FC7F1]">Editable Vector Artwork</div>
            <RgbColorControl compact label="Artwork Color"
              value={selectedClip.graphicAssetColor ?? '#5B8DEF'}
              disabled={Boolean(selectedClip.locked)}
              onChange={(color) => updateSelectedGraphicAssetColor(color)} />
            <p className="text-[9px] leading-4 text-[#7F8EA2]">This is a real SVG vector, not a flattened PNG. Change its colour at any time; the artwork remains sharp at any size.</p>
          </section>
        )}
        {textLayers.length > 0 && <div data-inspector-category="text" data-inspector-search-group className="border-b border-[#242831] p-2.5" data-inspector-section-id="text-layers">
            {renderInspectorSectionTools('text-layers')}{renderTextLayerDropdown()}</div>}
        {selectedClip.locked && <div className="px-3 py-2 bg-[#38290F] border-b border-[#6B4A16] text-[10px] text-[#FDE68A]">Layer locked · unlock it to edit transforms, effects or layer content</div>}
        {showTransform && selectedClip.kind !== 'path' && (
          <div data-inspector-category="motion" data-inspector-search-group className="kinetix-inspector-section kinetix-inspector-motion-path-section p-3 border-b border-[#242831] space-y-2" data-inspector-section-id="motion-path">
            {renderInspectorSectionTools('motion-path')}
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
              </>
            )}
          </div>
        )}
        {showTransform && (
          <div data-inspector-category={selectedClip.is3D || selectedClip.kind === "camera" || selectedClip.kind === "light" ? "motion 3d" : "motion"} data-inspector-search-group className="kinetix-inspector-section kinetix-inspector-transform-section p-3 space-y-2.5" data-inspector-section-id="transform">
            {renderInspectorSectionTools('transform')}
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
                  disabled={!canEditSelection}
                  onClick={() => compatibleSelectedIds.forEach((id) => onResetTransform(id))}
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
              {visibleRows.filter((row) =>
                (activeInspectorTab !== 'favorites' || favoriteProperties.includes(row.prop)) &&
                (!inspectorSearch.trim() || row.label.toLowerCase().includes(inspectorSearch.trim().toLowerCase()) || row.prop.toLowerCase().includes(inspectorSearch.trim().toLowerCase()))
              ).map((row) => {
                const kfs = selectedClip.keyframes[row.prop] ?? [];
                const keyframingActive = kfs.length > 0;
                const sortedKfs = [...kfs].sort((a, b) => a.time - b.time);
                const previousKeyframe = sortedKfs.filter((keyframe) => keyframe.time < localTime - 0.0005).pop();
                const nextKeyframe = sortedKfs.find((keyframe) => keyframe.time > localTime + 0.0005);
                const hasKfHere = kfs.some((k) => Math.abs(k.time - localTime) <= 0.0005);
                const val = Number((((currentTransform as unknown as Record<string, number>)[row.prop]) ?? 0).toFixed(1));
                const propertyTargetIds = transformCompatibleSelectedIds.filter((id) => {
                  const clip = allClips.find((item) => item.id === id);
                  return Boolean(clip &&
                    (!row.only3D || clip.is3D || clip.kind === 'camera' || clip.kind === 'light') &&
                    (!row.only2D || !clip.is3D) &&
                    (!row.onlyShape || clip.kind === 'shape'));
                });
                const batchValues = propertyTargetIds.map((id) => {
                  const clip = allClips.find((item) => item.id === id);
                  if (!clip) return val;
                  const transform = evaluateClipTransform(clip, playheadTime) as unknown as Record<string, number>;
                  return Number((transform[row.prop] ?? 0).toFixed(1));
                });
                const isMixedValue = batchValues.length > 1 && batchValues.some((value) => Math.abs(value - batchValues[0]) > 0.0001);
                const expr = selectedClip.expressions?.[row.prop];
                const expressionKey = selectedClip.id + ':' + row.prop;
                const expressionOpen = expandedExpressionKeys.includes(expressionKey);

                return (
                  <div key={row.prop} data-inspector-search-group data-search-text={row.label + " " + row.prop} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          disabled={propertyTargetIds.length === 0}
                          onClick={(event) => {
                            if (event.altKey) {
                              event.preventDefault();
                              if (!expressionOpen && expr === undefined) {
                                onUpdateExpression(selectedClip.id, row.prop, 'value');
                              }
                              setExpandedExpressionKeys((current) =>
                                current.includes(expressionKey)
                                  ? current.filter((key) => key !== expressionKey)
                                  : [...current, expressionKey]
                              );
                              return;
                            }
                            propertyTargetIds.forEach((id) => onToggleStopwatch(id, row.prop));
                          }}
                          title={`Toggle ${row.label} keyframes · Alt+click opens/closes its expression editor`}
                          aria-label={`Toggle ${row.label} keyframing or Alt+click expression editor`}
                          aria-pressed={keyframingActive}
                          className={`p-0.5 rounded transition-colors ${
                            keyframingActive
                              ? 'text-[#3B82F6] bg-[#3B82F6]/15'
                              : 'text-[#6E7685] hover:text-[#C8CDD6]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-[11px] text-[#C8CDD6] truncate">
                          {row.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleFavoriteProperty(row.prop)}
                          aria-label={favoriteProperties.includes(row.prop) ? 'Remove ' + row.label + ' from saved properties' : 'Save ' + row.label + ' property'}
                          aria-pressed={favoriteProperties.includes(row.prop)}
                          title={favoriteProperties.includes(row.prop) ? 'Remove from Saved' : 'Add to Saved'}
                          className={favoriteProperties.includes(row.prop) ? 'kinetix-inspector-favorite is-saved' : 'kinetix-inspector-favorite'}
                        ><Star className="h-3 w-3" /></button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button type="button" disabled={!previousKeyframe}
                          onClick={() => previousKeyframe && onSeek(selectedClip.start + previousKeyframe.time)}
                          title={previousKeyframe ? `Previous ${row.label} keyframe` : 'No previous keyframe'}
                          aria-label={`Previous ${row.label} keyframe`}
                          className="p-0.5 rounded text-[#738096] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"><ChevronLeft className="w-3 h-3" /></button>
                        <button
                          type="button"
                          disabled={!canEditSelection}
                          onClick={() =>
                            propertyTargetIds.forEach((id) => onToggleKeyframeAtPlayhead(id, row.prop))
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
                        <ScrubbyNumberInput ariaLabel={row.label} value={val} step={row.step} unit={row.unit} mixed={isMixedValue} disabled={propertyTargetIds.length === 0}
                          onChange={(value) => propertyTargetIds.forEach((id) => onUpdateProperty(id, row.prop, value))}
                          className="w-[66px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                      </div>
                    </div>

                    {expressionOpen && (
                      <div className="space-y-1 pt-0.5">
                        <div className="flex items-start gap-1">
                          <textarea
                            aria-label={`${row.label} Expression`}
                            rows={4}
                            spellCheck={false}
                            value={expr ?? 'value'}
                            onChange={(e) => onUpdateExpression(selectedClip.id, row.prop, e.target.value)}
                            placeholder="Write an expression…"
                            className="min-h-[68px] flex-1 resize-y rounded border border-[#8B3A43]/70 bg-[#24171B] px-2 py-1.5 text-[10px] font-mono leading-relaxed text-[#FCA5A5] placeholder:text-[#95666C] focus:border-[#F87171] focus:outline-none"
                          />
                          <select
                            aria-label={`${row.label} Expression Language Menu`}
                            title="Expression Language Menu · insert a ready-made expression"
                            value=""
                            onChange={(e) => {
                              if (e.target.value) onUpdateExpression(selectedClip.id, row.prop, e.target.value);
                            }}
                            className="max-w-[112px] rounded border border-[#4C3038] bg-[#21171B] px-1.5 py-1 text-[9px] text-[#F3B7BA]"
                          >
                            <option value="">fx menu</option>
                            {EXPRESSION_TEMPLATES.map((t) => (
                              <option key={t.label} value={t.expr}>{t.label}</option>
                            ))}
                          </select>
                        </div>
                        <div className={`text-[9px] ${validateExpressionSyntax(expr ?? '') ? 'text-[#7DD3A8]' : 'text-[#FCA5A5]'}`}>
                          {validateExpressionSyntax(expr ?? '') ? 'Expression ready' : 'Syntax not supported yet · preview keeps the base value'}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {activeInspectorTab === 'favorites' && favoriteProperties.length === 0 && (
                <div className="rounded-lg border border-dashed border-[#40536B] px-3 py-4 text-center text-[10px] text-[#8FA6C1]">
                  No saved properties yet. Press the star beside any Transform property to pin it here.
                </div>
              )}
            </div>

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
                      <span className="text-[#C8CDD6]">Speed / Time Remapping</span>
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
                    <span className="text-[9px] text-[#77849A]">100% normal · below 100% slower · above 100% faster</span>
                    <div className="pt-2 border-t border-[#2B303A] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold text-[#C4B5FD]">
                          Time Remapping · Speed {speedRampPoints.length > 0 ? `· ${speedRampPoints.length} points` : ''}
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
                                <label className="text-[9px] text-[#7E8594]">Speed (%)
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
          <div data-inspector-category="3d" data-inspector-search-group className="p-3 space-y-3" data-inspector-section-id="camera">
            {renderInspectorSectionTools('camera')}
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
                    updateSelectedCameraProps( { cameraMode, useTarget: cameraMode === 'two-node' });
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
                      onChange={(event) => updateSelectedCameraProps( { targetClipId: event.target.value || undefined })}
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
                          <ScrubbyNumberInput ariaLabel={`Camera Point of Interest ${axis}`} step={1} value={cameraBatch[axis].value} mixed={cameraBatch[axis].mixed}
                            onChange={(value) => updateSelectedCameraProps( { [axis]: value })}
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
                  updateSelectedCameraProps( { sensorPreset: preset, sensorWidth, fov });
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
                  <ScrubbyNumberInput ariaLabel="Camera Sensor Width" step={0.1} unit="mm" value={cameraBatch.sensorWidth.value} mixed={cameraBatch.sensorWidth.mixed}
                    onChange={(sensorWidth) => {
                      const focalLength = selectedClip.cameraProps?.focalLength ?? 35;
                      const fov = 2 * Math.atan(sensorWidth / (2 * focalLength)) * 180 / Math.PI;
                      updateSelectedCameraProps( { sensorPreset: 'custom', sensorWidth, fov });
                    }}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Near / Far Clips
                  <div className="mt-1 grid grid-cols-2 gap-1">
                    <ScrubbyNumberInput ariaLabel="Camera Near Clip" step={0.1} value={cameraBatch.nearClip.value} mixed={cameraBatch.nearClip.mixed}
                      onChange={(value) => updateSelectedCameraProps( { nearClip: value })}
                      className="w-full rounded border border-[#303744] bg-[#0C1015] px-1 py-1 text-right text-[10px] text-[#60A5FA]" />
                    <ScrubbyNumberInput ariaLabel="Camera Far Clip" step={10} value={cameraBatch.farClip.value} mixed={cameraBatch.farClip.mixed}
                      onChange={(value) => updateSelectedCameraProps( { farClip: value })}
                      className="w-full rounded border border-[#303744] bg-[#0C1015] px-1 py-1 text-right text-[10px] text-[#60A5FA]" />
                  </div>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[#9BA1AD]">Focal Length
                  <ScrubbyNumberInput ariaLabel="Camera Focal Length" step={1} unit="mm" value={cameraBatch.focalLength.value} mixed={cameraBatch.focalLength.mixed}
                    onChange={(focalLength) => {
                      const sensorWidth = selectedClip.cameraProps?.sensorWidth ?? 36;
                      const fov = 2 * Math.atan(sensorWidth / (2 * Math.max(0.001, focalLength))) * 180 / Math.PI;
                      updateSelectedCameraProps( { focalLength, fov });
                    }}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Field of View
                  <ScrubbyNumberInput ariaLabel="Camera Field of View" step={0.5} unit="°" value={cameraBatch.fov.value} mixed={cameraBatch.fov.mixed}
                    onChange={(fov) => {
                      const sensorWidth = selectedClip.cameraProps?.sensorWidth ?? 36;
                      const focalLength = sensorWidth / (2 * Math.tan(fov * Math.PI / 360));
                      updateSelectedCameraProps( { fov, focalLength });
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
                    <ScrubbyNumberInput ariaLabel={label} step={0.1} unit="%" value={cameraBatch[key].value} mixed={cameraBatch[key].mixed}
                      onChange={(value) => updateSelectedCameraProps( { [key]: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                  </label>
                ))}
              </div>
            </div>

            <div className="border-t border-[#2B303A] pt-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Depth of Field · Optical Focus</span>
                <input type="checkbox" aria-label="Enable Camera Depth of Field" checked={selectedClip.cameraProps.depthOfField}
                  onChange={(event) => updateSelectedCameraProps( { depthOfField: event.target.checked })} className="accent-[#F59E0B]" />
              </div>
              {selectedClip.cameraProps.depthOfField && (
                <>
                  <label className="block text-[10px] text-[#9BA1AD]">Focus Target · Auto Link
                    <select aria-label="Camera Focus Target Layer" value={selectedClip.cameraProps.focusTargetClipId ?? ''}
                      onChange={(event) => updateSelectedCameraProps( { focusTargetClipId: event.target.value || undefined })}
                      className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                      <option value="">Manual Focus Distance</option>
                      {allClips.filter((clip) => clip.id !== selectedClip.id && !['audio','camera','light','adjustment'].includes(clip.kind)).map((clip) => (
                        <option key={clip.id} value={clip.id}>{clip.name}</option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[10px] text-[#9BA1AD]">Focus Distance
                      <ScrubbyNumberInput ariaLabel="Camera Focus Distance" step={10} unit="units" value={cameraBatch.focusDistance.value} mixed={cameraBatch.focusDistance.mixed}
                        onChange={(value) => updateSelectedCameraProps( { focusDistance: value, focusTargetClipId: undefined })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">Aperture · F-Stop
                      <ScrubbyNumberInput ariaLabel="Camera Aperture" step={0.1} unit="f" value={cameraBatch.aperture.value} mixed={cameraBatch.aperture.mixed}
                        onChange={(value) => updateSelectedCameraProps( { aperture: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                    </label>
                  </div>
                  <label className="block text-[10px] text-[#9BA1AD]">Blur Strength · {selectedClip.cameraProps.dofBlurStrength ?? 1}×
                    <ScrubbyNumberInput ariaLabel="Camera DOF Blur Strength" step={0.1} value={cameraBatch.dofBlurStrength.value} mixed={cameraBatch.dofBlurStrength.mixed}
                      onChange={(value) => updateSelectedCameraProps( { dofBlurStrength: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[10px] text-[#9BA1AD]">Bokeh Iris Shape
                      <select aria-label="Camera Bokeh Iris Shape" value={selectedClip.cameraProps.irisShape ?? 'circle'}
                        onChange={(event) => updateSelectedCameraProps( { irisShape: event.target.value as NonNullable<TimelineClip['cameraProps']>['irisShape'] })}
                        className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                        <option value="circle">Circular</option>
                        <option value="hexagon">Hexagon · 6 Blades</option>
                        <option value="octagon">Octagon · 8 Blades</option>
                        <option value="decagon">Decagon · 10 Blades</option>
                        <option value="dodecagon">Dodecagon · 12 Blades</option>
                      </select>
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">Iris Rotation · {selectedClip.cameraProps.irisRotation ?? 0}°
                      <ScrubbyNumberInput ariaLabel="Camera Iris Rotation" step={1} unit="°" value={cameraBatch.irisRotation.value} mixed={cameraBatch.irisRotation.mixed}
                        onChange={(value) => updateSelectedCameraProps( { irisRotation: value })}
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
                  <ScrubbyNumberInput ariaLabel="Camera Shake Amplitude" step={0.1} unit="units" value={cameraBatch.shakeAmplitude.value} mixed={cameraBatch.shakeAmplitude.mixed}
                    onChange={(value) => updateSelectedCameraProps( { shakeAmplitude: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Frequency
                  <ScrubbyNumberInput ariaLabel="Camera Shake Frequency" step={0.1} unit="Hz" value={cameraBatch.shakeFrequency.value} mixed={cameraBatch.shakeFrequency.mixed}
                    onChange={(value) => updateSelectedCameraProps( { shakeFrequency: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              </div>
              <p className="text-[9px] leading-4 text-[#737C8B]">Deterministic multi-frequency motion keeps the same frame consistent during preview and export.</p>
            </div>
          </div>
        )}

        {/* Light Layer Options */}
        {selectedClip.kind === 'light' && selectedClip.lightProps && (
          <div data-inspector-category="3d" data-inspector-search-group className="p-3 space-y-3" data-inspector-section-id="light">
            {renderInspectorSectionTools('light')}
            <span className="text-xs font-semibold text-[#FDE047] block">3D Light · Source &amp; Beam Controls</span>
            <label className="flex items-center justify-between gap-2 text-[11px] text-[#C8CDD6]">
              <span>Light Type</span>
              <select aria-label="Light Type" value={lightBatch.lightType.mixed ? "" : selectedClip.lightProps.lightType}
                onChange={(event) => updateSelectedLightProps( {
                  lightType: event.target.value as NonNullable<TimelineClip['lightProps']>['lightType'],
                })}
                className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]">
                <option value="" disabled>Mixed values</option>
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
                <ScrubbyNumberInput ariaLabel="Light Intensity" step={1} unit="%" value={lightBatch.intensity.value} mixed={lightBatch.intensity.mixed}
                  onChange={(value) => updateSelectedLightProps( { intensity: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
              </label>
              <RgbColorControl compact label="Light Color" value={selectedClip.lightProps.color} mixed={lightBatch.color.mixed}
                disabled={Boolean(selectedClip.lightProps.useTemperature)}
                onChange={(color) => updateSelectedLightProps( { color })} />
            </div>

            <div className="border-t border-[#2B303A] pt-3 space-y-2">
              <label className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Use Kelvin Temperature</span>
                <input type="checkbox" aria-label="Use Light Color Temperature" checked={Boolean(selectedClip.lightProps.useTemperature)}
                  onChange={(event) => updateSelectedLightProps( { useTemperature: event.target.checked })}
                  className="accent-[#F59E0B]" />
              </label>
              {selectedClip.lightProps.useTemperature && (
                <label className="block text-[10px] text-[#9BA1AD]">Color Temperature
                  <ScrubbyNumberInput ariaLabel="Light Temperature Kelvin" step={100} unit="K" value={lightBatch.temperatureKelvin.value} mixed={lightBatch.temperatureKelvin.mixed}
                    onChange={(value) => updateSelectedLightProps( { temperatureKelvin: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              )}
            </div>

            {selectedClip.lightProps.lightType === 'spot' && (
              <div className="border-t border-[#2B303A] pt-3 grid grid-cols-2 gap-2">
                <label className="block text-[10px] text-[#9BA1AD]">Cone Angle
                  <ScrubbyNumberInput ariaLabel="Spot Light Cone Angle" step={1} unit="°" value={lightBatch.coneAngle.value} mixed={lightBatch.coneAngle.mixed}
                    onChange={(value) => updateSelectedLightProps( { coneAngle: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">Cone Feather
                  <ScrubbyNumberInput ariaLabel="Spot Light Cone Feather" step={1} unit="%" value={lightBatch.coneFeather.value} mixed={lightBatch.coneFeather.mixed}
                    onChange={(value) => updateSelectedLightProps( { coneFeather: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              </div>
            )}

            {selectedClip.lightProps.lightType === 'area' && (
              <label className="block border-t border-[#2B303A] pt-3 text-[10px] text-[#9BA1AD]">Area Source Size
                <ScrubbyNumberInput ariaLabel="Area Light Source Size" step={10} unit="units" value={lightBatch.areaSize.value} mixed={lightBatch.areaSize.mixed}
                  onChange={(value) => updateSelectedLightProps( { areaSize: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
              </label>
            )}

            <div className="border-t border-[#2B303A] pt-3 space-y-2">
              <label className="block text-[10px] text-[#9BA1AD]">Falloff / Attenuation
                <select aria-label="Light Falloff Mode" value={lightBatch.falloffMode.mixed ? '' : (selectedClip.lightProps.falloffMode ?? 'smooth')}
                  onChange={(event) => updateSelectedLightProps( { falloffMode: event.target.value as NonNullable<TimelineClip['lightProps']>['falloffMode'] })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                  <option value="" disabled>Mixed values</option>
                  <option value="none">None · Constant</option>
                  <option value="smooth">Smooth</option>
                  <option value="inverse-square-clamped">Inverse Square · Clamped</option>
                </select>
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">Procedural Gobo Pattern
                <select aria-label="Light Gobo Pattern" value={lightBatch.goboPattern.mixed ? '' : (selectedClip.lightProps.goboPattern ?? 'none')}
                  onChange={(event) => updateSelectedLightProps( { goboPattern: event.target.value as NonNullable<TimelineClip['lightProps']>['goboPattern'] })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]">
                  <option value="" disabled>Mixed values</option>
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
                        updateSelectedLightProps( {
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
                  <button type="button" onClick={() => updateSelectedLightProps( { goboImagePixels: undefined, goboImageWidth: undefined, goboImageHeight: undefined, goboImageName: undefined })} className="shrink-0 rounded px-2 py-1 text-[9px] text-[#FCA5A5] hover:bg-[#3A2229]">Remove</button>
                </div>
              ) : null}
              {selectedClip.lightProps.goboPattern && selectedClip.lightProps.goboPattern !== 'none' && (
                <label className="block text-[10px] text-[#9BA1AD]">Pattern Scale
                  <ScrubbyNumberInput ariaLabel="Gobo Pattern Scale" step={0.1} value={lightBatch.goboScale.value} mixed={lightBatch.goboScale.mixed}
                    onChange={(value) => updateSelectedLightProps( { goboScale: value })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right text-[10px] text-[#60A5FA]" />
                </label>
              )}
              <p className="text-[9px] leading-4 text-[#737C8B]">{selectedClip.lightProps.lightType === 'spot' ? 'Imported grayscale images are projected in perspective through this spotlight cone. The same cookie is rendered in Timeline and Native 3D Studio.' : 'Image-based Gobo Projection is enabled for Spot Lights only. Select Spot to import a custom cookie.'} Procedural patterns and 2.5D illumination are not ray-traced.</p>
            </div>
          </div>
        )}

        {/* Solid Layer Options */}
        {selectedClip.kind === 'solid' && selectedClip.solidProps && (
          <div data-inspector-category="graphics" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="solid">
            {renderInspectorSectionTools('solid')}
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Fill / Solid Color
            </span>
            <RgbColorControl label="Fill Color" value={selectedClip.solidProps.color} mixed={solidBatch.color.mixed}
              onChange={(color) => updateSelectedSolidProps( { color, gradient: undefined })} />
            <GradientEditor label="Fill Color Gradient" value={selectedClip.solidProps.gradient}
              fallbackStart={selectedClip.solidProps.color} fallbackEnd="#3B82F6"
              onChange={(gradient) => updateSelectedSolidProps( { gradient })} />
          </div>
        )}

        {/* Pen Path Options */}
        {selectedClip.kind === 'path' && selectedClip.pathProps && (
          <div data-inspector-category="graphics motion" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="path">
            {renderInspectorSectionTools('path')}
            <span className="text-xs font-semibold text-[#60A5FA] block">
              Pen Vector Path &amp; Trim Paths
            </span>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Trim Start ({selectedClip.pathProps.trimStart}%)
                </label>
                <ScrubbyNumberInput ariaLabel="Path Trim Start" step={1} unit="%" value={pathBatch.trimStart.value} mixed={pathBatch.trimStart.mixed}
                  onChange={(value) => updateSelectedPathProps( { trimStart: value })}
                  className="w-[78px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Trim End ({selectedClip.pathProps.trimEnd}%)
                </label>
                <ScrubbyNumberInput ariaLabel="Path Trim End" step={1} unit="%" value={pathBatch.trimEnd.value} mixed={pathBatch.trimEnd.mixed}
                  onChange={(value) => updateSelectedPathProps( { trimEnd: value })}
                  className="w-[78px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
            <RgbColorControl label="Path Fill" value={selectedClip.pathProps.fillColor} mixed={pathBatch.fillColor.mixed}
              onChange={(fillColor) => updateSelectedPathProps( { fillColor, fillGradient: undefined })} />
            <GradientEditor label="Path Fill Gradient" value={selectedClip.pathProps.fillGradient}
              fallbackStart={selectedClip.pathProps.fillColor === 'transparent' ? '#38BDF8' : selectedClip.pathProps.fillColor}
              fallbackEnd={selectedClip.pathProps.strokeColor}
              onChange={(fillGradient) => updateSelectedPathProps( { fillGradient })} />
            <button type="button" onClick={() => updateSelectedPathProps( { fillColor: 'transparent', fillGradient: undefined, fillOpacity: 100 })}
              className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">Clear Path Fill</button>
            <label className="block space-y-1">
              <span className="flex justify-between text-[10px] text-[#9BA1AD]"><span>Fill Opacity</span><span className="font-mono text-[#C4B5FD]">{selectedClip.pathProps.fillOpacity ?? 100}%</span></span>
              <input type="range" min={0} max={100} step={1} value={selectedClip.pathProps.fillOpacity ?? 100}
                onChange={(event) => updateSelectedPathProps( { fillOpacity: Number(event.target.value) })}
                className="w-full accent-[#8B5CF6]" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => updateSelectedPathProps( { closed: !selectedClip.pathProps!.closed })}
                aria-pressed={selectedClip.pathProps.closed}
                className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">
                {selectedClip.pathProps.closed ? 'Open Path' : 'Close Path for Fill'}
              </button>
              <button type="button" onClick={() => updateSelectedPathProps( { dashed: !selectedClip.pathProps!.dashed })}
                aria-pressed={selectedClip.pathProps.dashed}
                className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">
                {selectedClip.pathProps.dashed ? 'Solid Stroke' : 'Dashed Stroke'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-[#9BA1AD]">Stroke Width · {selectedClip.pathProps.strokeWidth}px</label>
                <ScrubbyNumberInput ariaLabel="Path Stroke Width" step={0.5} value={pathBatch.strokeWidth.value} mixed={pathBatch.strokeWidth.mixed}
                  onChange={(strokeWidth) => updateSelectedPathProps( { strokeWidth: Math.max(0, strokeWidth) })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
              </div>
              <div className="flex items-end">
                <RgbColorControl compact label="Path Stroke" value={selectedClip.pathProps.strokeColor} mixed={pathBatch.strokeColor.mixed}
                  onChange={(color) => updateSelectedPathProps( { strokeColor: color, strokeGradient: undefined })} />
              </div>
            </div>
            {!selectedClip.pathProps.closed && <p className="text-[9px] text-[#D6A96A]">Close this path to render its fill. Open paths only display the stroke.</p>}
            <GradientEditor label="Path Stroke Gradient" value={selectedClip.pathProps.strokeGradient}
              fallbackStart={selectedClip.pathProps.strokeColor} fallbackEnd={selectedClip.pathProps.fillColor}
              onChange={(strokeGradient) => updateSelectedPathProps( { strokeGradient })} />
          </div>
        )}

        {/* Text Layer Properties — direct typography controls, no preset palette. */}
        {selectedClip.kind === 'text' && selectedClip.textProps && (
          <div data-inspector-category="text" data-inspector-search-group className="p-3 space-y-3" data-inspector-section-id="text">
            {renderInspectorSectionTools('text')}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E6E8EC]">Text & Typography</span>
              <button
                type="button"
                onClick={() => compatibleSelectedIds.forEach((id) => onToggle3D(id))}
                aria-pressed={selectedClip.is3D}
                className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors ${selectedClip.is3D ? 'bg-[#8B5CF6] text-white' : 'bg-[#232730] text-[#C8CDD6] hover:text-white'}`}
              >
                {selectedClip.is3D ? '3D Text On' : 'Enable 3D Text'}
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label="Text Content"
                value={textBatch.content.mixed ? '' : selectedClip.textProps.text}
                placeholder={textBatch.content.mixed ? 'Mixed text · type to replace on all selected layers' : undefined}
                onChange={(e) => updateSelectedTextProps({ text: e.target.value })}
                className="min-w-0 flex-1 bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#3B82F6]"
              />
              <button type="button" aria-label="Add or remove text content keyframe"
                aria-pressed={(selectedClip.textProps.contentKeyframes ?? []).length > 0}
                title="Toggle Text Content keyframe at the playhead"
                onClick={() => {
                  const frames = [...(selectedClip.textProps?.contentKeyframes ?? [])];
                  const index = frames.findIndex((frame) => Math.abs(frame.time - localTime) <= 0.025);
                  if (index >= 0) frames.splice(index, 1);
                  else frames.push({
                    id: 'text_content_kf_' + selectedClip.id + '_' + Date.now(),
                    time: localTime,
                    value: selectedClip.textProps!.text,
                    easing: 'linear',
                  });
                  updateSelectedTextProps({
                    contentKeyframes: frames.sort((a, b) => a.time - b.time),
                  });
                }}
                className={'rounded border border-[#34465B] p-1.5 ' + ((selectedClip.textProps.contentKeyframes ?? []).some((frame) => Math.abs(frame.time - localTime) <= 0.025) ? 'bg-[#6D4AB3] text-white' : 'bg-[#111923] text-[#8195AC] hover:text-white')}>
                <Diamond className={'h-3.5 w-3.5 ' + ((selectedClip.textProps.contentKeyframes ?? []).some((frame) => Math.abs(frame.time - localTime) <= 0.025) ? 'fill-current' : '')} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={onOpenFontBrowser} disabled={!onOpenFontBrowser}
                className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded border border-[#3A4E68] bg-[#17263A] px-2 py-2 text-[10px] font-semibold text-[#C9DFFF] hover:bg-[#203653] disabled:opacity-40">
                Browse Installed Fonts
              </button>
              <label className="text-[10px] text-[#9BA1AD]">Text Preset
                <select
                  aria-label="Text Design Preset"
                  value=""
                  onChange={(event) => {
                    const preset = TEXT_DESIGNS.find((item) => item.id === event.target.value);
                    if (!preset) return;
                    if (preset.enable3D && !selectedClip.is3D) compatibleSelectedIds.forEach((id) => onToggle3D(id));
                    updateSelectedTextProps({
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
              <summary className="cursor-pointer select-none text-[10px] font-semibold text-[#9FB6D3]">More Text Controls · Font Import · Alignment · Animation</summary>
              <div className="pt-3 space-y-3">
              <div className="space-y-1.5">
                <input type="file" accept=".ttf,.otf,.woff,font/ttf,font/otf,font/woff" aria-label="Import custom 3D font"
                  onChange={importTextFont} className="hidden" id="kinetix-text-font-upload" />
                <label htmlFor="kinetix-text-font-upload" className="flex cursor-pointer items-center justify-center gap-2 rounded border border-[#3D5574] bg-[#17263A] px-2 py-2 text-[10px] font-semibold text-[#C9DFFF] hover:border-[#73A9E8]">
                  <Upload className="h-3.5 w-3.5" />
                  {selectedClip.textProps.fontAssetName ? `Replace Font · ${selectedClip.textProps.fontAssetName}` : 'Import TTF / OTF / WOFF for 3D Geometry'}
                </label>
                {selectedClip.textProps.fontAssetName && (
                  <button type="button" onClick={() => updateSelectedTextProps({ fontAssetData: undefined, fontAssetName: undefined, fontFamily: 'Plus Jakarta Sans' })}
                    className="text-[9px] text-[#A9B6C8] underline decoration-[#52677F] underline-offset-2">Remove embedded font</button>
                )}
                {textFontError && <p role="alert" className="text-[9px] leading-4 text-[#F3A5A5]">{textFontError}</p>}
                <p className="text-[9px] leading-4 text-[#74859B]">The font file is embedded in this text layer. Its vector outlines create real extruded glyph meshes; a CPU depth fallback preserves the chosen font when WebGL is unavailable.</p>
              </div>
              <label className="text-[10px] text-[#9BA1AD]">Alignment
                <select aria-label="Text Alignment" value={textBatch.align.mixed ? '' : selectedClip.textProps.align}
                  onChange={(e) => updateSelectedTextProps({ align: e.target.value as 'left' | 'center' | 'right' | 'justify' })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white">
                  <option value="" disabled>Mixed values</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option><option value="justify">Justify</option>
                </select>
              </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] text-[#9BA1AD]">Font Style
                <select aria-label="Text Font Style"
                  value={textBatch.fontStyle.mixed ? '' : (selectedClip.textProps.fontStyle === 'italic' ? (selectedClip.textProps.fontWeight >= 600 ? 'bold-italic' : 'italic') : (selectedClip.textProps.fontWeight >= 600 ? 'bold' : 'regular'))}
                  onChange={(e) => {
                    const style = e.target.value;
                    updateSelectedTextProps({
                      fontStyle: style === 'italic' || style === 'bold-italic' ? 'italic' : 'normal',
                      fontWeight: style === 'bold' || style === 'bold-italic' ? 700 : 400,
                    });
                  }}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white">
                  <option value="" disabled>Mixed values</option>                  <option value="regular">Regular</option><option value="bold">Bold</option><option value="italic">Italic</option><option value="bold-italic">Bold Italic</option>
                </select>
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Font Weight · {selectedClip.textProps.fontWeight}
                <ScrubbyNumberInput ariaLabel="Font Weight" step={100} value={textBatch.fontWeight.value} mixed={textBatch.fontWeight.mixed}
                  onChange={(value) => updateSelectedTextProps({ fontWeight: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[10px] text-[#9BA1AD]">
                Font Size · {selectedClip.textProps.fontSize}px
                <ScrubbyNumberInput ariaLabel="Font Size" step={1} unit="px" value={textBatch.fontSize.value} mixed={textBatch.fontSize.mixed}
                  onChange={(value) => updateSelectedTextProps({ fontSize: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Tracking · {selectedClip.textProps.letterSpacing}px
                <ScrubbyNumberInput ariaLabel="Letter Spacing" step={1} unit="px" value={textBatch.letterSpacing.value} mixed={textBatch.letterSpacing.mixed}
                  onChange={(value) => updateSelectedTextProps({ letterSpacing: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Line Height · {Math.round(selectedClip.textProps.lineHeight ?? selectedClip.textProps.fontSize * 1.22)}px
                <ScrubbyNumberInput ariaLabel="Line Height" step={1} unit="px" value={Math.round(textBatch.lineHeight.value)} mixed={textBatch.lineHeight.mixed}
                  onChange={(value) => updateSelectedTextProps({ lineHeight: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Baseline Shift · {selectedClip.textProps.baselineShift ?? 0}px
                <ScrubbyNumberInput ariaLabel="Baseline Shift" step={1} unit="px" value={textBatch.baselineShift.value} mixed={textBatch.baselineShift.mixed}
                  onChange={(value) => updateSelectedTextProps({ baselineShift: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Outline · {selectedClip.textProps.strokeWidth ?? 0}px
                <ScrubbyNumberInput ariaLabel="Text Outline Width" step={0.5} unit="px" value={textBatch.strokeWidth.value} mixed={textBatch.strokeWidth.mixed}
                  onChange={(value) => updateSelectedTextProps({ strokeWidth: value, strokeEnabled: value > 0 })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
            </div>
            <div className="space-y-2">
              <RgbColorControl label="Text Fill" value={selectedClip.textProps.color} mixed={textBatch.fillColor.mixed}
                onChange={(color) => updateSelectedTextProps({ color, fillGradient: undefined })} />
              <RgbColorControl label="Text Outline" value={selectedClip.textProps.strokeColor ?? '#0F172A'} mixed={textBatch.strokeColor.mixed}
                onChange={(strokeColor) => updateSelectedTextProps({ strokeColor, strokeGradient: undefined, strokeEnabled: true })} />
              <div className="flex justify-end -mt-1">
                <button type="button" aria-label="Remove text outline" title="Remove text border"
                  onClick={() => updateSelectedTextProps({ strokeEnabled: false, strokeWidth: 0, strokeColor: undefined, strokeGradient: undefined })}
                  className="rounded px-2 py-0.5 text-[10px] font-semibold text-[#9BA1AD] border border-[#303744] bg-[#11151B] hover:border-[#60A5FA] hover:text-white">None</button>
              </div>
              <RgbColorControl label="Text Background" value={selectedClip.textProps.backgroundColor ?? '#111827'} mixed={textBatch.backgroundColor.mixed}
                onChange={(backgroundColor) => updateSelectedTextProps({ backgroundColor, backgroundGradient: undefined, backgroundEnabled: true })} />
              <GradientEditor label="Text Background Gradient" value={selectedClip.textProps.backgroundGradient}
                fallbackStart={selectedClip.textProps.backgroundColor ?? '#111827'} fallbackEnd="#3B82F6"
                onChange={(backgroundGradient) => updateSelectedTextProps({ backgroundGradient, backgroundEnabled: true })} />
              <div className="flex justify-end -mt-1">
                <button type="button" aria-label="Remove text background" title="Remove text background box"
                  onClick={() => updateSelectedTextProps({ backgroundEnabled: false, backgroundColor: undefined })}
                  className="rounded px-2 py-0.5 text-[10px] font-semibold text-[#9BA1AD] border border-[#303744] bg-[#11151B] hover:border-[#60A5FA] hover:text-white">None</button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[10px] text-[#9BA1AD]">
                Background Padding · {selectedClip.textProps.backgroundPadding ?? 16}px
                <ScrubbyNumberInput ariaLabel="Text Background Padding" step={1} unit="px" value={textBatch.backgroundPadding.value} mixed={textBatch.backgroundPadding.mixed}
                  onChange={(value) => updateSelectedTextProps({ backgroundPadding: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Corner Radius · {selectedClip.textProps.backgroundRadius ?? 6}px
                <ScrubbyNumberInput ariaLabel="Text Background Corner Radius" step={1} unit="px" value={textBatch.backgroundRadius.value} mixed={textBatch.backgroundRadius.mixed}
                  onChange={(value) => updateSelectedTextProps({ backgroundRadius: value })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </label>
            </div>
            <GradientEditor label="Text Fill Gradient" value={selectedClip.textProps.fillGradient}
              fallbackStart={selectedClip.textProps.color} fallbackEnd={selectedClip.textProps.strokeColor ?? '#38BDF8'}
              onChange={(fillGradient) => updateSelectedTextProps({ fillGradient })} />
            <GradientEditor label="Text Outline Gradient" value={selectedClip.textProps.strokeGradient}
              fallbackStart={selectedClip.textProps.strokeColor ?? '#0F172A'} fallbackEnd={selectedClip.textProps.color}
              onChange={(strokeGradient) => updateSelectedTextProps({ strokeGradient, strokeEnabled: true })} />
            <div className="rounded-md border border-[#303744] bg-[#11151B] p-2.5 space-y-2">
              <label className="flex items-center gap-2 text-[11px] font-semibold text-[#D4E4F8]">
                <input type="checkbox" checked={Boolean(selectedClip.textProps.shadowEnabled)}
                  onChange={(e) => updateSelectedTextProps({ shadowEnabled: e.target.checked })}
                  className="accent-[#60A5FA]" />
                Drop Shadow
              </label>
              {selectedClip.textProps.shadowEnabled && (
                <>
                  <RgbColorControl compact label="Shadow Color" value={selectedClip.textProps.shadowColor ?? '#000000'}
                    onChange={(shadowColor) => updateSelectedTextProps({ shadowColor })} />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Distance · {selectedClip.textProps.shadowDistance ?? 6}px
                      <ScrubbyNumberInput ariaLabel="Shadow Distance" step={1} unit="px" value={textBatch.shadowDistance.value} mixed={textBatch.shadowDistance.mixed}
                        onChange={(value) => updateSelectedTextProps({ shadowDistance: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Blur · {selectedClip.textProps.shadowBlur ?? 12}px
                      <ScrubbyNumberInput ariaLabel="Shadow Blur" step={1} unit="px" value={textBatch.shadowBlur.value} mixed={textBatch.shadowBlur.mixed}
                        onChange={(value) => updateSelectedTextProps({ shadowBlur: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Opacity · {selectedClip.textProps.shadowOpacity ?? 70}%
                      <ScrubbyNumberInput ariaLabel="Shadow Opacity" step={1} unit="%" value={textBatch.shadowOpacity.value} mixed={textBatch.shadowOpacity.mixed}
                        onChange={(value) => updateSelectedTextProps({ shadowOpacity: value })}
                        className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                    </label>
                    <label className="block text-[10px] text-[#9BA1AD]">
                      Angle · {selectedClip.textProps.shadowAngle ?? 45}°
                      <ScrubbyNumberInput ariaLabel="Shadow Angle" step={1} unit="°" value={textBatch.shadowAngle.value} mixed={textBatch.shadowAngle.mixed}
                        onChange={(value) => updateSelectedTextProps({ shadowAngle: value })}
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
                <ScrubbyNumberInput ariaLabel="3D Text Extrusion Depth" step={1} unit="px" value={textBatch.extrusionDepth.value} mixed={textBatch.extrusionDepth.mixed}
                  onChange={(value) => updateSelectedTextProps({ extrusionDepth: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[10px] text-[#9BA1AD]">Extrusion Angle · {selectedClip.textProps.extrusionAngle ?? 60}°
                    <ScrubbyNumberInput ariaLabel="3D Text Extrusion Angle" step={1} unit="°" value={textBatch.extrusionAngle.value} mixed={textBatch.extrusionAngle.mixed}
                      onChange={(value) => updateSelectedTextProps({ extrusionAngle: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Size · {selectedClip.textProps.bevelSize ?? 0}px
                    <ScrubbyNumberInput ariaLabel="3D Text Bevel Size" step={0.5} unit="px" value={textBatch.bevelSize.value} mixed={textBatch.bevelSize.mixed}
                      onChange={(value) => updateSelectedTextProps({ bevelSize: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2 items-end">
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Passes
                    <ScrubbyNumberInput ariaLabel="3D Text Bevel Passes" step={1} value={textBatch.bevelSegments.value} mixed={textBatch.bevelSegments.mixed}
                      onChange={(value) => updateSelectedTextProps({ bevelSegments: Math.round(value) })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                  <span className="text-[9px] text-[#7E8594] pb-1">Face fill remains editable above</span>
                </div>
                <RgbColorControl compact label="Side Material" value={selectedClip.textProps.extrusionColor ?? '#334155'}
                  onChange={(extrusionColor) => updateSelectedTextProps({ extrusionColor })} />
                <RgbColorControl compact label="Bevel Highlight" value={selectedClip.textProps.bevelColor ?? '#F8FAFC'}
                  onChange={(bevelColor) => updateSelectedTextProps({ bevelColor })} />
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
                  onChange={(e) => {
                    const animator = e.target.value as TextAnimatorPreset;
                    const definition = getTextAnimatorDefinition(animator);
                    updateSelectedTextProps({
                      animator,
                      ...(definition ? {
                        animatorIntensity: Math.round(definition.intensity * 100),
                        animatorDuration: definition.duration,
                      } : {}),
                    });
                  }}
                  className="min-w-0 flex-1 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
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
                <button
                  type="button"
                  onClick={() => onPreviewTextAnimation?.(selectedClip.id)}
                  disabled={!selectedClip.textProps.animator || selectedClip.textProps.animator === 'none'}
                  title="Preview this animation from the start of the text layer"
                  aria-label="Preview selected text animation"
                  className="shrink-0 rounded border border-[#35516F] bg-[#17283A] p-1.5 text-[#93C5FD] hover:border-[#60A5FA] hover:bg-[#203A55] hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Play className="h-3.5 w-3.5" />
                </button>
              </div>
              {selectedClip.textProps.animator && selectedClip.textProps.animator !== 'none' && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="text-[10px] text-[#9BA1AD]">Strength ({Math.round(selectedClip.textProps.animatorIntensity ?? 100)}%)
                    <input type="range" aria-label="Text Animator Strength" min={0} max={200} step={1}
                      value={selectedClip.textProps.animatorIntensity ?? 100}
                      onChange={(e) => updateSelectedTextProps({ animatorIntensity: Number(e.target.value) })}
                      className="w-full accent-[#60A5FA]" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Duration ({(selectedClip.textProps.animatorDuration ?? 0.65).toFixed(2)}s)
                    <input type="range" aria-label="Text Animator Duration" min={0.15} max={3} step={0.05}
                      value={selectedClip.textProps.animatorDuration ?? 0.65}
                      onChange={(e) => updateSelectedTextProps({ animatorDuration: Number(e.target.value) })}
                      className="w-full accent-[#60A5FA]" />
                  </label>
                </div>
              )}
            </div>

            <section className="rounded-lg border border-[#4A3C32] bg-[#1E1915] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold text-[#F0D5B2]">Live Outline Trim</div>
                  <div className="text-[9px] text-[#B89E80]">Animated outline reveal · text stays editable</div>
                </div>
                <input type="checkbox" aria-label="Enable live text trim path"
                  checked={Boolean(selectedClip.textProps.trimPath?.enabled)}
                  onChange={(event) => updateSelectedTextProps({
                    trimPath: {
                      enabled: event.target.checked,
                      start: selectedClip.textProps?.trimPath?.start ?? 0,
                      end: selectedClip.textProps?.trimPath?.end ?? 100,
                      offset: selectedClip.textProps?.trimPath?.offset ?? 0,
                      strokeColor: selectedClip.textProps?.trimPath?.strokeColor ?? '#38BDF8',
                      strokeWidth: selectedClip.textProps?.trimPath?.strokeWidth ?? 2,
                      keyframes: selectedClip.textProps?.trimPath?.keyframes,
                    },
                  })}
                  className="accent-[#F59E0B]" />
              </div>
              {selectedClip.textProps.trimPath?.enabled && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[9px] text-[#C4A783]">Stroke Width
                      <input type="number" min={0.1} step={0.5} value={selectedClip.textProps.trimPath.strokeWidth}
                        onChange={(event) => updateSelectedTextProps({ trimPath: { ...selectedClip.textProps!.trimPath!, strokeWidth: Number(event.target.value) } })}
                        className="mt-1 w-full rounded border border-[#51402F] bg-[#120F0C] px-2 py-1 text-[10px] text-[#F1D6B5]" />
                    </label>
                    <label className="text-[9px] text-[#C4A783]">Stroke Color
                      <input type="color" value={selectedClip.textProps.trimPath.strokeColor}
                        onChange={(event) => updateSelectedTextProps({ trimPath: { ...selectedClip.textProps!.trimPath!, strokeColor: event.target.value } })}
                        className="mt-1 h-7 w-full rounded border border-[#51402F] bg-[#120F0C] p-0.5" />
                    </label>
                  </div>
                  {(['start', 'end', 'offset'] as const).map((field) => {
                    const trim = selectedClip.textProps!.trimPath!;
                    const frames = trim.keyframes?.[field] ?? [];
                    const value = trim[field];
                    const hasKey = frames.some((frame) => Math.abs(frame.time - localTime) <= 0.025);
                    return (
                      <div key={field} className="flex items-center gap-2">
                        <label className="min-w-0 flex-1 text-[9px] text-[#C4A783]">{field[0].toUpperCase() + field.slice(1)} · {Math.round(value)}%
                          <input type="range" min={0} max={100} value={value}
                            onChange={(event) => updateSelectedTextProps({ trimPath: { ...trim, [field]: Number(event.target.value) } })}
                            className="mt-1 w-full accent-[#F59E0B]" />
                        </label>
                        <button type="button" aria-pressed={frames.length > 0}
                          onClick={() => {
                            const nextFrames = [...frames];
                            const index = nextFrames.findIndex((frame) => Math.abs(frame.time - localTime) <= 0.025);
                            if (index >= 0) nextFrames.splice(index, 1);
                            else nextFrames.push({ id: 'trim_' + field + '_' + Date.now(), time: localTime, value, easing: 'linear' });
                            const keyframes = { ...(trim.keyframes ?? {}) };
                            if (nextFrames.length) keyframes[field] = nextFrames.sort((a, b) => a.time - b.time);
                            else delete keyframes[field];
                            updateSelectedTextProps({ trimPath: { ...trim, keyframes } });
                          }}
                          title="Toggle trim path keyframe at playhead"
                          className={'rounded p-1 ' + (hasKey ? 'bg-[#8A5A22] text-white' : frames.length ? 'text-[#E9BC84]' : 'text-[#92775A] hover:text-white')}>
                          <Diamond className={'h-3 w-3 ' + (hasKey ? 'fill-current' : '')} />
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </section>

            <section className="rounded-lg border border-[#303744] bg-[#11151B] p-2.5 space-y-2">
              <div className="text-[10px] font-bold text-[#C5D5E9]">Path Options · Text on Curve</div>
              <label className="block text-[9px] text-[#9BAAC0]">Path Shape
                <select value={selectedClip.textProps.textPathMode ?? 'none'}
                  onChange={(event) => updateSelectedTextProps({ textPathMode: event.target.value as NonNullable<TextLayerProps['textPathMode']> })}
                  className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1 text-[10px] text-[#D7E2F0]">
                  <option value="none">Straight Baseline</option><option value="arc-up">Arc Up</option><option value="arc-down">Arc Down</option><option value="wave">Wave</option><option value="custom">Custom SVG / Pen Path</option>
                </select>
              </label>
              {selectedClip.textProps.textPathMode !== 'none' && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[9px] text-[#9BAAC0]">First Margin · {selectedClip.textProps.textPathFirstMargin ?? 0}px
                  <input type="number" step={1} value={selectedClip.textProps.textPathFirstMargin ?? 0}
                    onChange={(event) => updateSelectedTextProps({ textPathFirstMargin: Number(event.target.value) })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1 text-[10px] text-[#80B9F1]" />
                </label>
                <label className="text-[9px] text-[#9BAAC0]">Last Margin · {selectedClip.textProps.textPathLastMargin ?? 0}px
                  <input type="number" step={1} value={selectedClip.textProps.textPathLastMargin ?? 0}
                    onChange={(event) => updateSelectedTextProps({ textPathLastMargin: Number(event.target.value) })}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1 text-[10px] text-[#80B9F1]" />
                </label>
              </div>
              )}
            </section>
              </div>
            </details>
          </div>
        )}

        {/* Particle System Properties */}
        {selectedClip.kind === 'particles' && selectedClip.particleProps && (
          <div data-inspector-category="3d effects" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="particles">
            {renderInspectorSectionTools('particles')}
            <span className="text-xs font-semibold text-[#F59E0B] block">
              CC Particle World
            </span>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Emitter Style</label>
              <select
                aria-label="Particle Style"
                value={particleBatch.style.mixed ? '' : selectedClip.particleProps.style}
                onChange={(e) =>
                  updateSelectedParticleProps( {
                    style: e.target.value as NonNullable<
                      TimelineClip['particleProps']
                    >['style'],
                  })
                }
                className="w-36 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <option value="" disabled>Mixed values</option>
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
                <ScrubbyNumberInput ariaLabel="Particle Count" step={1} value={particleBatch.count.value} mixed={particleBatch.count.mixed}
                  onChange={(value) => updateSelectedParticleProps( { count: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[10px] text-[#9BA1AD] block mb-1">
                  Speed ({selectedClip.particleProps.speed}x)
                </label>
                <ScrubbyNumberInput ariaLabel="Particle Speed" step={0.2} unit="x" value={particleBatch.speed.value} mixed={particleBatch.speed.mixed}
                  onChange={(value) => updateSelectedParticleProps( { speed: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
            <RgbColorControl compact label="Particle Color" value={selectedClip.particleProps.color} mixed={particleBatch.color.mixed}
              onChange={(color) => updateSelectedParticleProps( { color })} />
          </div>
        )}

        {/* Audio Visualizer Properties */}
        {selectedClip.kind === 'visualizer' && selectedClip.visualizerProps && (
          <div data-inspector-category="audio graphics" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="visualizer">
            {renderInspectorSectionTools('visualizer')}
            <span className="text-xs font-semibold text-[#14B8A6] block">
              Audio Spectrum Analyzer
            </span>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Style</label>
              <select
                aria-label="Visualizer Style"
                value={visualizerBatch.style.mixed ? '' : selectedClip.visualizerProps.style}
                onChange={(e) =>
                  updateSelectedVisualizerProps({
                    style: e.target.value as 'bars' | 'radial' | 'waveform',
                  })
                }
                className="w-36 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <option value="" disabled>Mixed values</option>
                <option value="bars">Frequency Bars</option>
                <option value="radial">Radial Polar Ring</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-[#9BA1AD] block mb-1">
                Sensitivity ({selectedClip.visualizerProps.sensitivity.toFixed(1)}x)
              </label>
              <ScrubbyNumberInput ariaLabel="Visualizer Sensitivity" step={0.1} unit="x" value={visualizerBatch.sensitivity.value} mixed={visualizerBatch.sensitivity.mixed}
                onChange={(value) => updateSelectedVisualizerProps({ sensitivity: value })}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
            </div>
          </div>
        )}

        {/* Shape Layer Properties */}
        {selectedClip.kind === 'shape' && selectedClip.shapeProps && (
          <div data-inspector-category="graphics" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="shape">
            {renderInspectorSectionTools('shape')}
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Vector Shape
            </span>
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <label className="text-[10px] text-[#9BA1AD]">Shape Type
                <select aria-label="Vector Shape Type" value={shapeBatch.shapeType.mixed ? '' : selectedClip.shapeProps.shapeType}
                  onChange={(event) => updateSelectedShapeProps( { shapeType: event.target.value as NonNullable<TimelineClip['shapeProps']>['shapeType'] })}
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
              <summary className="cursor-pointer select-none text-[10px] font-semibold text-[#9FB6D3]">More Shape Controls · Appearance · Stroke · 3D</summary>
              <div className="pt-3 space-y-2.5">
            {selectedClip.is3D ? (
              <div className="rounded bg-[#111215] border border-[#8B5CF6]/30 p-2 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#C4B5FD] font-medium">3D Extrusion Depth</span>
                  <span className="font-mono-tabular text-[#C4B5FD]">{selectedClip.shapeProps.depth ?? 0}</span>
                </div>
                <ScrubbyNumberInput ariaLabel="3D Shape Extrusion Depth" step={1} unit="px" value={shapeBatch.depth.value} mixed={shapeBatch.depth.mixed}
                  onChange={(value) => updateSelectedShapeProps( { depth: value })}
                  className="w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Size · {selectedClip.shapeProps.bevelSize ?? 0}px
                    <ScrubbyNumberInput ariaLabel="3D Shape Bevel Size" step={0.5} unit="px" value={shapeBatch.bevelSize.value} mixed={shapeBatch.bevelSize.mixed}
                      onChange={(value) => updateSelectedShapeProps( { bevelSize: value })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Bevel Passes
                    <ScrubbyNumberInput ariaLabel="3D Shape Bevel Passes" step={1} value={shapeBatch.bevelSegments.value} mixed={shapeBatch.bevelSegments.mixed}
                      onChange={(value) => updateSelectedShapeProps( { bevelSegments: Math.round(value) })}
                      className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </label>
                </div>
                <RgbColorControl compact label="Side Material" value={selectedClip.shapeProps.sideColor ?? '#334155'} mixed={shapeBatch.sideColor.mixed}
                  onChange={(sideColor) => updateSelectedShapeProps( { sideColor })} />
                <RgbColorControl compact label="Bevel Highlight" value={selectedClip.shapeProps.bevelColor ?? '#F8FAFC'} mixed={shapeBatch.bevelColor.mixed}
                  onChange={(bevelColor) => updateSelectedShapeProps( { bevelColor })} />
                <span className="text-[9px] text-[#7E8594] block">Shape layers use editable vector outlines extruded into real beveled geometry; side material, bevel segments and bevel-edge accent remain independently adjustable.</span>
              </div>
            ) : (
              <div className="text-[10px] text-[#7E8594]">Enable the 3D switch above to extrude this shape</div>
            )}
            <RgbColorControl label="Shape Fill" value={selectedClip.shapeProps.fillColor} mixed={shapeBatch.fillColor.mixed}
              onChange={(fillColor) => updateSelectedShapeProps( { fillColor, fillGradient: undefined })} />
            <GradientEditor label="Shape Fill Gradient" value={selectedClip.shapeProps.fillGradient}
              fallbackStart={selectedClip.shapeProps.fillColor === 'transparent' ? '#38BDF8' : selectedClip.shapeProps.fillColor}
              fallbackEnd={selectedClip.shapeProps.strokeColor}
              onChange={(fillGradient) => updateSelectedShapeProps( { fillGradient })} />
            <label className="block space-y-1">
              <span className="flex justify-between text-[10px] text-[#9BA1AD]"><span>Fill Opacity</span><span className="font-mono text-[#C4B5FD]">{selectedClip.shapeProps.fillOpacity ?? 100}%</span></span>
              <input type="range" min={0} max={100} step={1} value={selectedClip.shapeProps.fillOpacity ?? 100}
                onChange={(event) => updateSelectedShapeProps( { fillOpacity: Number(event.target.value) })}
                className="w-full accent-[#8B5CF6]" />
            </label>
            <button type="button" onClick={() => updateSelectedShapeProps( { fillColor: 'transparent', fillGradient: undefined, fillOpacity: 100 })}
              className="rounded border border-[#344255] bg-[#111720] px-2 py-1.5 text-[9px] text-[#C8D5E6] hover:bg-[#202D3E]">Clear Shape Fill</button>
            <GradientEditor label="Shape Stroke Gradient" value={selectedClip.shapeProps.strokeGradient}
              fallbackStart={selectedClip.shapeProps.strokeColor} fallbackEnd={selectedClip.shapeProps.fillColor}
              onChange={(strokeGradient) => updateSelectedShapeProps( { strokeGradient })} />
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Shape Style</label>
              <select
                aria-label="Shape Style"
                value={selectedClip.shapeProps.shapeType}
                onChange={(e) =>
                  updateSelectedShapeProps( {
                    shapeType: e.target.value as NonNullable<
                      TimelineClip['shapeProps']
                    >['shapeType'],
                  })
                }
                className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <optgroup label="Basic">
                  <option value="" disabled>Mixed values</option>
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
            <RgbColorControl compact label="Shape Stroke" value={selectedClip.shapeProps.strokeColor} mixed={shapeBatch.strokeColor.mixed}
              onChange={(strokeColor) => updateSelectedShapeProps( { strokeColor, strokeGradient: undefined })} />
              </div>
            </details>
          </div>
        )}

        {/* Audio Volume & Fades */}
        {(selectedClip.kind === 'audio' || selectedClip.kind === 'video') && (
          <div data-inspector-category="audio" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="audio">
            {renderInspectorSectionTools('audio')}
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Audio Level &amp; Fades
            </span>
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={audioCompatibleSelectedIds.length === 0}
                    onClick={() => audioCompatibleSelectedIds.forEach((id) => onToggleStopwatch(id, 'volume'))}
                    aria-label="Toggle audio volume keyframing"
                    aria-pressed={(selectedClip.keyframes.volume?.length ?? 0) > 0}
                    title="Enable / disable volume keyframes"
                    className={(selectedClip.keyframes.volume?.length ?? 0) > 0 ? 'text-[#3B82F6]' : 'text-[#6E7685] hover:text-white'}
                  ><Clock className="w-3.5 h-3.5" /></button>
                  <span className="text-[#C8CDD6]">Volume</span>
                  <button
                    type="button"
                    disabled={audioCompatibleSelectedIds.length === 0}
                    onClick={() => audioCompatibleSelectedIds.forEach((id) => onToggleKeyframeAtPlayhead(id, 'volume'))}
                    aria-label="Add or remove volume keyframe at playhead"
                    title="Add / remove volume keyframe"
                    className={(selectedClip.keyframes.volume ?? []).some((key) => Math.abs(key.time - localTime) < 0.05) ? 'text-[#F59E0B]' : 'text-[#6E7685] hover:text-white'}
                  ><Diamond className="w-3 h-3 fill-current" /></button>
                </div>
                <span className="font-mono-tabular text-[#14B8A6]">
                  {audioBatch.volume.mixed ? 'Mixed' : Math.round((currentTransform.volume ?? selectedClip.volume)) + '%'}
                </span>
              </div>
              <ScrubbyNumberInput ariaLabel="Audio Volume" step={1} unit="%" value={audioBatch.volume.value} mixed={audioBatch.volume.mixed}
                onChange={(value) => audioCompatibleSelectedIds.forEach((id) => onUpdateProperty(id, 'volume', value))}
                className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
            </div>
            <div className="rounded border border-[#2B303A] bg-[#111215] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#C8CDD6]">Noise Reduction</label>
                <span className="text-[10px] font-mono-tabular text-[#14B8A6]">{audioBatch.noiseReduction.mixed ? 'Mixed' : (selectedClip.noiseReduction ?? 0) + '%'}</span>
              </div>
              <ScrubbyNumberInput ariaLabel="Audio Noise Reduction" step={1} unit="%" value={audioBatch.noiseReduction.value} mixed={audioBatch.noiseReduction.mixed}
                onChange={(value) => updateSelectedAudioProps({ noiseReduction: value })}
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
                  onChange={(e) => updateSelectedAudioProps({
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
                      onChange={(e) => updateSelectedAudioProps({ duckingEnabled: e.target.checked })}
                      className="accent-[#14B8A6]"
                    />
                  </label>
                  <div>
                    <div className="flex justify-between text-[10px] mb-1">
                      <span className="text-[#9BA1AD]">Duck Amount</span>
                      <span className="font-mono-tabular text-[#14B8A6]">{audioBatch.duckingAmount.mixed ? 'Mixed' : (selectedClip.duckingAmount ?? 12) + ' dB'}</span>
                    </div>
                    <ScrubbyNumberInput ariaLabel="Voiceover Ducking Amount" step={1} unit="dB" value={audioBatch.duckingAmount.value} mixed={audioBatch.duckingAmount.mixed}
                      onChange={(value) => updateSelectedAudioProps({ duckingAmount: value })}
                      className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
                  </div>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade In ({audioBatch.fadeIn.mixed ? 'Mixed' : selectedClip.fadeIn.toFixed(1) + 's'})
                </label>
                <ScrubbyNumberInput ariaLabel="Audio Fade In" step={0.1} unit="s" value={audioBatch.fadeIn.value} mixed={audioBatch.fadeIn.mixed}
                  onChange={(value) => updateSelectedAudioProps({ fadeIn: value })}
                  className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade Out ({audioBatch.fadeOut.mixed ? 'Mixed' : selectedClip.fadeOut.toFixed(1) + 's'})
                </label>
                <ScrubbyNumberInput ariaLabel="Audio Fade Out" step={0.1} unit="s" value={audioBatch.fadeOut.value} mixed={audioBatch.fadeOut.mixed}
                  onChange={(value) => updateSelectedAudioProps({ fadeOut: value })}
                  className="w-[88px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA] focus:border-[#4B75B5] focus:outline-none" />
              </div>
            </div>
          </div>
        )}

        {/* Layer Mask (Rectangle / Ellipse / Feather / Invert) */}
        {isVisual && selectedClip.kind !== 'null' && selectedClip.kind !== 'adjustment' && (
          <div data-inspector-category="effects" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="mask">
            {renderInspectorSectionTools('mask')}
            {(() => {
              const fallbackMask: LayerMask = {
                enabled: false, shape: 'rect', x: 0, y: 0, width: 65, height: 65,
                feather: 0, inverted: false, opacity: 100,
              };
              const mask: LayerMask = evaluateClipMask(selectedClip, playheadTime) ?? selectedClip.mask ?? fallbackMask;
              const patchMask = (patch: Partial<LayerMask>) => updateSelectedMask(patch);
              const renderMaskField = (
                label: string,
                field: 'x' | 'y' | 'width' | 'height' | 'feather' | 'opacity',
                prop: AnimatableProperty,
                min: number,
                max: number,
                step = 1
              ) => {
                const value = mask[field];
                const maskBatch = getBatchNumberState((clip) => {
                  const currentMask = evaluateClipMask(clip, playheadTime) ?? clip.mask ?? fallbackMask;
                  return currentMask[field];
                }, value, compatibleSelectedIds);
                const keyframes = selectedClip.keyframes[prop] ?? [];
                const keyframingActive = keyframes.length > 0;
                const hasKeyframeHere = keyframes.some((key) => Math.abs(key.time - localTime) <= 0.0005);
                return (
                  <div key={prop} className="min-w-0">
                    <div className="mb-1 flex items-center justify-between gap-1">
                      <label className="truncate text-[10px] text-[#9BA1AD]">
                        {label} ({maskBatch.mixed ? 'Mixed' : Number(maskBatch.value.toFixed(1))}{field === 'width' || field === 'height' || field === 'x' || field === 'y' || field === 'opacity' ? '%' : 'px'})
                      </label>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => compatibleSelectedIds.forEach((id) => onToggleStopwatch(id, prop))}
                          title={`Toggle ${label} keyframing`}
                          aria-label={`Toggle ${label} keyframing`}
                          aria-pressed={keyframingActive}
                          className={`rounded p-0.5 transition-colors ${keyframingActive ? 'bg-[#3B82F6]/15 text-[#60A5FA]' : 'text-[#6E7685] hover:text-[#C8CDD6]'}`}
                        >
                          <Clock className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => compatibleSelectedIds.forEach((id) => onToggleKeyframeAtPlayhead(id, prop))}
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
          <div data-inspector-category="effects" data-inspector-search-group className="p-3 space-y-2.5" data-inspector-section-id="effects">
            {renderInspectorSectionTools('effects')}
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
                <p className="text-[9px] leading-4 text-[#86A99A]">Choose Person + Hair (MODNet) for portrait/hair matting, or General Object (ISNet) for other foreground subjects in the preview toolbar. Both run locally after their model downloads once and is cached.</p>
                <p className="text-[9px] leading-4 text-[#86A99A]">Drag to paint foreground. Shift-drag adds missing subject areas; Alt-drag marks unwanted background. Optical flow tracks between frames, with AI re-anchoring when confidence is low.</p>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E6E8EC]">Effects</span>
              <div className="flex items-center gap-1">
                <button type="button" disabled={selectedClip.effects.length === 0}
                  onClick={() => setExpandedAppliedEffectIds(selectedClip.effects.map((effect) => effect.id))}
                  className="rounded border border-[#394D65] bg-[#172536] px-1.5 py-1 text-[8px] font-semibold text-[#AFC8E8] hover:bg-[#243B55] disabled:opacity-40">Expand All</button>
                <button type="button" disabled={expandedAppliedEffectIds.length === 0}
                  onClick={() => setExpandedAppliedEffectIds([])}
                  className="rounded border border-[#394D65] bg-[#172536] px-1.5 py-1 text-[8px] font-semibold text-[#AFC8E8] hover:bg-[#243B55] disabled:opacity-40">Collapse All</button>
                <span className="rounded-md border border-[#37465B] bg-[#192535] px-1.5 py-0.5 text-[9px] font-mono-tabular text-[#BFD7F5]">{selectedClip.effects.length} active</span>
              </div>
            </div>
            {!canEditEffectParams && selectedClip.effects.length > 0 && (
              <div role="status" className="rounded-lg border border-[#655035] bg-[#211B13] px-2.5 py-2 text-[9px] leading-4 text-[#E7C99C]">
                This layer or its track is locked. Unlock it in the Timeline to edit effect parameters.
              </div>
            )}

            {selectedClip.effects.length === 0 ? (
              <div className="px-2 py-1.5 text-[10px] text-[#69778B]">No effects applied</div>
            ) : (
              <div className="space-y-2">
                {selectedClip.effects.map((fx, effectIndex) => {
                  const expanded = expandedAppliedEffectIds.includes(fx.id);
                  return (
                  <div
                    key={fx.id}
                    data-inspector-search-group
                    className={`kinetix-effect-stack-card rounded-xl border p-2.5 space-y-2 ${expanded ? 'border-[#6B59A2] bg-[#191827]' : 'border-[#303949] bg-[#151B24]'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => {
                           setActiveInspectorTab('effects');
                           setExpandedAppliedEffectIds((current) => expanded ? current.filter((id) => id !== fx.id) : [...current, fx.id]);
                         }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#A78BFA] transition-transform ${expanded ? 'rotate-180' : ''}`} />
                        <span className="truncate text-xs font-medium text-[#E6E8EC]">{fx.name}</span>
                        {selectedInspectorClipIds.length > 1 && (
                          <span className="shrink-0 rounded border border-[#526A89] bg-[#1A2C41] px-1 py-0.5 text-[8px] text-[#C3DFFF]">
                            {getMatchingBatchEffects(fx.id).length}/{effectCompatibleSelectedIds.length}
                          </span>
                        )}
                        <span className={`shrink-0 rounded px-1 py-0.5 text-[8px] font-semibold ${fx.enabled ? 'bg-[#17372E] text-[#73D9B3]' : 'bg-[#252A33] text-[#929CAB]'}`}>{fx.enabled ? 'ON' : 'BYPASS'}</span>
                      </button>
                      <div className="flex items-center gap-1">
                        <button type="button" disabled={!canEditEffectParams || effectIndex === 0}
                          onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onMoveEffect(clipId, effect.id, 'up'))}
                          aria-label={`Move ${fx.name} up`} title="Move effect earlier in stack"
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" disabled={!canEditEffectParams || effectIndex === selectedClip.effects.length - 1}
                          onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onMoveEffect(clipId, effect.id, 'down'))}
                          aria-label={`Move ${fx.name} down`} title="Move effect later in stack"
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-white disabled:opacity-25 disabled:cursor-not-allowed">
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" disabled={!canEditEffectParams} onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onResetEffect(clipId, effect.id))}
                          title="Reset this effect and clear its animation"
                          aria-label={`Reset ${fx.name}`}
                          className="rounded p-1 text-[#758195] hover:bg-[#252C37] hover:text-[#FBBF24]">
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canEditEffectParams}
                          onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onToggleEffect(clipId, effect.id))}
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
                          disabled={!canEditEffectParams}
                          onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onRemoveEffect(clipId, effect.id))}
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
                            <button type="button" onClick={() => updateMatchingEffectRange(fx.id, 0, selectedClip.duration)}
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
                                updateMatchingEffectRange(fx.id, start, end);
                              }}
                              className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                          </label>
                          <label className="text-[9px] text-[#8493A8]">Out · seconds
                            <ScrubbyNumberInput ariaLabel={`${fx.name} effect out time`} step={0.01} unit="s"
                              value={fx.endTime ?? selectedClip.duration}
                              onChange={(value) => {
                                const start = Math.max(0, Math.min(selectedClip.duration - 0.01, fx.startTime ?? 0));
                                const end = Math.max(start + 0.01, Math.min(selectedClip.duration, value));
                                updateMatchingEffectRange(fx.id, start, end);
                              }}
                              className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#60A5FA]" />
                          </label>
                        </div>
                      </div>
                      {fx.nativeOpenFx && (
                        <div className="rounded border border-[#5B4A32] bg-[#211C15] px-2.5 py-2 text-[9px] leading-4 text-[#D7C29F]">
                          <div className="font-semibold text-[#F2D6A6]">Native OpenFX · CPU worker</div>
                          <div className="mt-1 break-all font-mono">{fx.nativeOpenFx.identifier} · API {fx.nativeOpenFx.apiVersion} · v{fx.nativeOpenFx.versionMajor}.{fx.nativeOpenFx.versionMinor}</div>
                          Context: {fx.nativeOpenFx.context?.replace('OfxImageEffectContext', '') ?? 'Filter'} · 8-bit RGBA · up to 4 MP. Named multi-input clip connections are supported. GPU rendering remains unavailable. OverlayInteractV2 DrawSuite line/shape/text commands are captured and drawn in the editor preview; mouse/keyboard gesture forwarding and persistent interactive state are still being integrated. Tile/multiresolution rendering and temporal clip sampling remain unsupported. Native OFX image processing is rendered on demand, not during real-time playback.
                          {fx.nativeOpenFx.contexts && fx.nativeOpenFx.contexts.length > 1 && (
                            <label className="mt-2 block text-[9px] text-[#E5D0AF]">Render Context
                              <select aria-label="OpenFX render context" value={fx.nativeOpenFx.context ?? fx.nativeOpenFx.contexts[0]} disabled={!canEditEffectParams}
                                onChange={(event) => {
                                  const selectedContext = event.target.value;
                                  void window.kinetixDesktop?.describeOpenFxPlugin(fx.nativeOpenFx!.identifier, selectedContext)
                                    .then((descriptor) => updateMatchingEffects(fx.id, (clipId, effect) => onUpdateNativeOpenFx?.(clipId, effect.id, {
                                      context: descriptor.context, clips: descriptor.clips, inputConnections: {},
                                    })))
                                    .catch(() => undefined);
                                }}
                                className="mt-1 w-full rounded border border-[#59472E] bg-[#19150F] px-2 py-1.5 text-[10px] text-[#F0D9B8]">
                                {fx.nativeOpenFx.contexts.map((context) => (
                                  <option key={context} value={context}>{context.replace('OfxImageEffectContext', '')}</option>
                                ))}
                              </select>
                            </label>
                          )}
                          {fx.nativeOpenFx.clips?.some((clip) => !clip.isOutput && clip.name !== 'Source') && (
                            <div className="mt-2 space-y-1.5 border-t border-[#58452E] pt-2">
                              <div className="text-[9px] font-semibold uppercase tracking-wide text-[#E8C99B]">Named Clip Inputs</div>
                              {fx.nativeOpenFx.clips.filter((clip) => !clip.isOutput && clip.name !== 'Source').map((inputClip) => (
                                <label key={inputClip.name} className="block text-[9px] text-[#D7C29F]">
                                  <span className="mb-1 flex items-center justify-between gap-2">
                                    <span>{inputClip.label || inputClip.name}{inputClip.isOptional ? ' · Optional' : ' · Required'}{inputClip.isMask ? ' · Mask' : ''}</span>
                                    <span className="font-mono text-[#9B8A72]">{inputClip.name}</span>
                                  </span>
                                  <select aria-label={'OpenFX input connection ' + inputClip.name}
                                    value={fx.nativeOpenFx?.inputConnections?.[inputClip.name] ?? ''}
                                    disabled={!canEditEffectParams}
                                    onChange={(event) => {
                                      const next = { ...(fx.nativeOpenFx?.inputConnections ?? {}) };
                                      if (event.target.value) next[inputClip.name] = event.target.value;
                                      else delete next[inputClip.name];
                                      updateMatchingEffects(fx.id, (clipId, effect) => onUpdateNativeOpenFx?.(clipId, effect.id, { inputConnections: next }));
                                    }}
                                    className="w-full rounded border border-[#59472E] bg-[#19150F] px-2 py-1.5 text-[10px] text-[#F0D9B8]">
                                    <option value="">Unconnected {inputClip.isOptional ? '(optional)' : '(transparent black)'}</option>
                                    {allClips.filter((candidate) =>
                                      candidate.id !== selectedClip.id &&
                                      !['audio', 'camera', 'light', 'null'].includes(candidate.kind)
                                    ).map((candidate) => (
                                      <option key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.kind}</option>
                                    ))}
                                  </select>
                                </label>
                              ))}
                              <p className="text-[8px] leading-4 text-[#A9977D]">The current clip image is the standard Source input. Connected auxiliary clips are rendered at the current timeline time and sent to the OFX CPU worker by their declared clip name.</p>
                            </div>
                          )}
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
                                  disabled={!canEditEffectParams}
                                  onChange={(event) => updateMatchingEffectParams(fx.id, parameter.id, Number(event.target.value))}
                                  className="w-full studio-slider disabled:cursor-not-allowed disabled:opacity-40" />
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
                                disabled={!canEditEffectParams}
                                onChange={(event) => updateMatchingEffectParams(fx.id, 'mode', Number(event.target.value))}
                                className="mt-1 w-full rounded border border-[#31534A] bg-[#0A1311] px-2 py-1.5 text-[10px] text-white">
                                <option value={0}>Chroma / Hue</option>
                                <option value={1}>RGB Distance</option>
                              </select>
                            </label>
                            <div className="flex flex-col justify-end">
                              <button type="button" disabled={!canEditEffectParams}
                                onClick={() => updateMatchingEffectParams(fx.id, 'customColor', (fx.params.customColor ?? 0) >= 0.5 ? 0 : 1)}
                                className="rounded border border-[#31534A] bg-[#172823] px-2 py-2 text-[9px] font-semibold text-[#A7F3D0] hover:bg-[#1D382F]">
                                {(fx.params.customColor ?? 0) >= 0.5 ? 'Use Hue Target' : 'Use Custom RGB'}
                              </button>
                            </div>
                          </div>
                          <RgbColorControl compact label="Screen / Key Color"
                            value={'#' + [fx.params.keyRed ?? 0, fx.params.keyGreen ?? 255, fx.params.keyBlue ?? 0]
                              .map((channel) => Math.round(Math.max(0, Math.min(255, channel))).toString(16).padStart(2, '0')).join('')}
                            disabled={!canEditEffectParams || (fx.params.customColor ?? 0) < 0.5}
                            onChange={(hex) => {
                              updateMatchingEffectParams(fx.id, 'keyRed', Number.parseInt(hex.slice(1, 3), 16));
                              updateMatchingEffectParams(fx.id, 'keyGreen', Number.parseInt(hex.slice(3, 5), 16));
                              updateMatchingEffectParams(fx.id, 'keyBlue', Number.parseInt(hex.slice(5, 7), 16));
                              updateMatchingEffectParams(fx.id, 'customColor', 1);
                            }} />
                          <p className="text-[9px] leading-4 text-[#89A99B]">Enable custom RGB to sample an exact screen color. Hue Target remains available for automatic green/blue screen matching.</p>
                        </div>
                      )}
                      {fx.type === 'lumakey' && (
                        <label className="block rounded border border-[#3C4658] bg-[#101821] p-2 text-[9px] text-[#A8B8CC]">Key Side
                          <select aria-label="Luma key side" value={Math.round(fx.params.keySide ?? 0)} disabled={!canEditEffectParams}
                            onChange={(event) => updateMatchingEffectParams(fx.id, 'keySide', Number(event.target.value))}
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
                      const batchEffectValues = getMatchingBatchEffects(fx.id).flatMap(({ clipId, effect }) => {
                        const targetClip = allClips.find((clip) => clip.id === clipId);
                        if (!targetClip) return [];
                        const targetLocalTime = Math.max(0, Math.min(targetClip.duration, playheadTime - targetClip.start));
                        return [evaluateEffectParamValue(effect, key, targetLocalTime)];
                      });
                      const value = batchEffectValues[0] ?? evaluateEffectParamValue(fx, key, localTime);
                      const isMixedValue = batchEffectValues.length > 1 && batchEffectValues.some((item) => Math.abs(item - value) > 0.0001);
                      const controlRange = getParamControlRange(fx.type, key, value);
                      const keyframes = fx.keyframes?.[key] ?? [];
                      const sortedKeyframes = [...keyframes].sort((a, b) => a.time - b.time);
                      const previousKeyframe = sortedKeyframes.filter((item) => item.time < localTime - 0.0005).pop();
                      const nextKeyframe = sortedKeyframes.find((item) => item.time > localTime + 0.0005);
                      const keyframingActive = keyframes.length > 0;
                      const hasKeyframeHere = keyframes.some((item) => Math.abs(item.time - localTime) <= 0.0005);
                      return (
                        <div key={key} className="kinetix-effect-param space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button type="button" disabled={!canEditEffectParams}
                                onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onToggleEffectParamKeyframing(clipId, effect.id, key))}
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
                              <button type="button" disabled={!canEditEffectParams}
                                onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onToggleEffectParamKeyframeAtPlayhead(clipId, effect.id, key))}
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
                                step={step} value={Number(value.toFixed(2))} mixed={isMixedValue}
                                disabled={!canEditEffectParams}
                                onChange={(next) => updateMatchingEffectParams(fx.id, key, next)}
                                className="w-[76px] rounded-lg border border-[#3B4A60] bg-[#0A111B] px-2 py-1.5 text-right font-mono-tabular text-[10px] text-[#C9E0FF] focus:border-[#78AFFF] focus:outline-none disabled:cursor-not-allowed disabled:opacity-45" />
                              <button type="button" disabled={!canEditEffectParams}
                                onClick={() => updateMatchingEffects(fx.id, (clipId, effect) => onResetEffectParam(clipId, effect.id, key))}
                                title={`Reset ${key} to default`} aria-label={`Reset ${fx.name} ${key}`}
                                className="rounded p-1 text-[#697486] hover:bg-[#252C37] hover:text-[#FBBF24]">
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                          <input
                            type="range"
                            aria-label={`${fx.name} ${key} slider`}
                            min={controlRange.min}
                            max={controlRange.max}
                            step={step}
                            value={Math.max(controlRange.min, Math.min(controlRange.max, value))}
                            disabled={!canEditEffectParams || isMixedValue}
                            onChange={(event) => updateMatchingEffectParams(fx.id, key, Number(event.target.value))}
                            className="kinetix-effect-range studio-slider w-full disabled:cursor-not-allowed disabled:opacity-40"
                          />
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
    glow: { intensity: { min: 0, max: 200, step: 0.1 }, radius: { min: 0, max: 100, step: 0.1 }, hue: { min: 0, max: 360, step: 1 }, mode: { min: 0, max: 4, step: 1 } },
    color: { exposure: { min: 0, max: 300, step: 0.1 }, contrast: { min: 0, max: 300, step: 0.1 }, saturation: { min: 0, max: 300, step: 0.1 }, hue: { min: -180, max: 180, step: 0.1 } },
    hue_sat: { hue: { min: -180, max: 180, step: 0.1 }, saturation: { min: 0, max: 300, step: 0.1 }, lightness: { min: 0, max: 200, step: 0.1 } },
    tint: { warmth: { min: -100, max: 100, step: 0.1 }, amount: { min: 0, max: 100, step: 0.1 }, hue: { min: 0, max: 360, step: 1 } },
    vignette: {
      amount: { min: 0, max: 100, step: 0.1 }, softness: { min: 0, max: 100, step: 0.1 },
      centerX: { min: 0, max: 100, step: 0.1 }, centerY: { min: 0, max: 100, step: 0.1 },
      oval: { min: 35, max: 200, step: 1 }, rotation: { min: -180, max: 180, step: 1 },
    },
    chromatic: { shift: { min: 0, max: 40, step: 0.1 } },
    glitch: { amount: { min: 0, max: 100, step: 0.1 }, slices: { min: 2, max: 64, step: 1 } },
    dropshadow: { blur: { min: 0, max: 100, step: 0.1 }, distance: { min: 0, max: 200, step: 0.1 }, opacity: { min: 0, max: 100, step: 0.1 } },
    filmgrain: { amount: { min: 0, max: 100, step: 0.1 }, size: { min: 0.1, max: 10, step: 0.1 }, seed: { min: 0, max: 100, step: 1 } },
    lensflare: { brightness: { min: 0, max: 200, step: 0.1 }, x: { min: 0, max: 100, step: 0.1 }, y: { min: 0, max: 100, step: 0.1 }, hue: { min: 0, max: 360, step: 1 }, streak: { min: 0, max: 100, step: 0.1 }, streakAngle: { min: -180, max: 180, step: 1 }, streakWidth: { min: 20, max: 250, step: 1 } },
    wavewarp: { height: { min: 0, max: 100, step: 0.1 }, width: { min: 1, max: 200, step: 0.1 }, speed: { min: 0, max: 20, step: 0.1 } },
    posterize: { levels: { min: 2, max: 32, step: 1 }, mode: { min: 0, max: 4, step: 1 }, dither: { min: 0, max: 100, step: 0.1 }, hue: { min: 0, max: 360, step: 1 } },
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

function getParamControlRange(type: EffectType, key: string, currentValue: number): { min: number; max: number } {
  const registered = EFFECT_LIBRARY.find((effect) => effect.type === type)?.parameterRanges?.[key];
  if (registered) return { min: registered.min, max: registered.max };

  const name = key.toLowerCase();
  if (name === 'stops' || name.includes('exposure')) return { min: -10, max: 10 };
  if (name.includes('hue')) return { min: 0, max: 360 };
  if (name.includes('angle') || name.includes('rotation')) return { min: -180, max: 180 };
  if (name === 'mode' || name === 'invert' || name === 'monochrome' || name === 'customcolor') return { min: 0, max: 4 };
  if (/^(segments|slices|iterations|levels|blades|samples)$/.test(name)) return { min: 1, max: 64 };
  if (name === 'x' || name === 'y' || name.endsWith('x') || name.endsWith('y')) {
    return type === 'offset' ? { min: -200, max: 200 } : { min: 0, max: 100 };
  }
  if (/^(size|radius|width|height|distance|spread|feather|softness|amount|intensity|opacity|contrast|saturation|brightness|threshold|strength|density|frequency)$/.test(name)) {
    const negative = ['amount', 'strength', 'threshold'].includes(name) && ['vibrance', 'bulge', 'spherize', 'twirl', 'lensdistortion', 'offset'].includes(type);
    return negative ? { min: -200, max: 200 } : { min: 0, max: 300 };
  }
  const definitionDefault = EFFECT_LIBRARY.find((effect) => effect.type === type)?.defaultParams[key] ?? 0;
  const extent = Math.max(20, Math.abs(definitionDefault) * 3, Math.abs(currentValue) * 2);
  return { min: Math.min(0, definitionDefault - extent), max: Math.max(100, definitionDefault + extent) };
}
