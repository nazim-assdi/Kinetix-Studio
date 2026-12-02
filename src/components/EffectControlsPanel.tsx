import React from 'react';
import { createVectorMaskGraph } from '../engine/vectorMasks';
import { EffectTemplateShelf } from './EffectTemplateShelf';
import {
  Clock,
  Diamond,
  Trash2,
  Eye,
  EyeOff,
  Sliders,
  Plus,
  RotateCcw,
  Box,
  Activity,
  GripVertical,
  Copy,
  Zap,
  Snowflake,
  FunctionSquare,
  Unlink,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import {
  AnimatableProperty,
  BlendMode,
  EffectType,
  EffectItem,
  LayerMask,
  TextAnimatorPreset,
  TimelineClip,
  TrackMatteMode,
  SpeedRampPoint,
  PropertyLink,
  SliderController,
} from '../types/editor';
import { evaluateClipMask, evaluateClipTransform } from '../engine/keyframes';
import { evaluateEffectParamValue } from '../engine/effectKeyframes';
import { EFFECT_LIBRARY } from '../engine/timelineOps';
import { EXPRESSION_TEMPLATES } from '../engine/expressions';
import { createTextDocument } from '../engine/textDocument';
import { wouldCreateParentCycle } from '../engine/parenting';
import { TEXT_ANIMATORS } from '../data/textAnimators';
import { ColorPalettePicker } from './ColorPalettePicker';

interface EffectControlsPanelProps {
  selectedClip: TimelineClip | null;
  allClips: TimelineClip[];
  playheadTime: number;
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
  onUpdatePropertyLink: (clipId: string, prop: AnimatableProperty, link: PropertyLink | null) => void;
  onUpdateControllerSliders: (clipId: string, sliders: SliderController[]) => void;
  onResetTransform: (clipId: string) => void;
  onUpdateBlendMode: (clipId: string, mode: BlendMode) => void;
  onUpdateTrackMatte: (clipId: string, mode: TrackMatteMode) => void;
  onUpdateSpeed: (clipId: string, patch: { speed?: number; reversed?: boolean }) => void;
  onUpdateSpeedRamp: (clipId: string, points: SpeedRampPoint[]) => void;
  onFreezeFrame: (clipId: string) => void;
  onDuplicateClip: (clipId: string) => void;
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
  onAddEffect: (clipId: string, type: EffectType) => void;
  onToggleEffect: (clipId: string, effectId: string) => void;
  onUpdateEffectParam: (
    clipId: string,
    effectId: string,
    paramKey: string,
    value: number
  ) => void;
  onToggleEffectParamKeyframing: (clipId: string, effectId: string, paramKey: string) => void;
  onToggleEffectParamKeyframeAtPlayhead: (clipId: string, effectId: string, paramKey: string) => void;
  onRemoveEffect: (clipId: string, effectId: string) => void;
  onMoveEffect: (clipId: string, effectId: string, direction: 'up' | 'down') => void;
  onResetEffect: (clipId: string, effectId: string) => void;
  onResetEffectParam: (clipId: string, effectId: string, paramKey: string) => void;
  onUpdateNativeOfxVectorParam: (clipId: string, effectId: string, paramId: string, component: number, value: number) => void;
  onApplyEffectStack: (clipId: string, effects: EffectItem[], mode: 'replace' | 'merge') => void;
  onUpdateMask: (clipId: string, mask: LayerMask) => void;
  onOpenGraphEditor: () => void;
  onOpen3DStudio?: () => void;
  onDeleteClip: (clipId: string) => void;
  panelWidth?: number;
  onSwapDockPanels?: () => void;
}

const BASE_ROWS: {
  prop: AnimatableProperty;
  label: string;
  min?: number;
  max?: number;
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
  { prop: 'scale', label: 'Uniform Scale', step: 1, unit: '%' },
  { prop: 'scaleX', label: 'Scale X', step: 1, unit: '%' },
  { prop: 'scaleY', label: 'Scale Y', step: 1, unit: '%' },
  { prop: 'scaleZ', label: 'Scale Z', step: 1, unit: '%', only3D: true },
  { prop: 'shearXY', label: 'Shear XY', step: 0.01, unit: '', },
  { prop: 'shearXZ', label: 'Shear XZ', step: 0.01, unit: '', only3D: true },
  { prop: 'shearYZ', label: 'Shear YZ', step: 0.01, unit: '', only3D: true },
  { prop: 'rotationX', label: 'X Rotation', step: 1, unit: '°', only3D: true },
  { prop: 'rotationY', label: 'Y Rotation', step: 1, unit: '°', only3D: true },
  { prop: 'rotation', label: 'Z Rotation', step: 1, unit: '°' },
  { prop: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, unit: '%' },
  { prop: 'shapeWidth', label: 'Shape Width', min: 1, step: 1, unit: 'px', onlyShape: true },
  { prop: 'shapeHeight', label: 'Shape Height', min: 1, step: 1, unit: 'px', onlyShape: true },
];


const THREE_D_EFFECT_GROUPS: {
  category: string;
  items: { name: string; status: 'Available' | 'Limited' | 'Not available'; detail: string }[];
}[] = [
  {
    category: 'Physics & Simulation',
    items: [
      { name: 'Rigid Body Simulation', status: 'Limited', detail: 'Rapier-based rigid bodies with basic collision shapes and scene playback.' },
      { name: 'Soft Body & Cloth', status: 'Not available', detail: 'Deformable bodies, fabric folds and wind-driven cloth are not implemented yet.' },
      { name: 'Fluid & Liquid Simulation', status: 'Not available', detail: 'No 3D liquid solver, water surface or fluid cache yet.' },
      { name: 'Fire, Smoke & Explosion', status: 'Not available', detail: 'No OpenVDB or volumetric fire and smoke simulation yet.' },
      { name: 'Hair & Fur Simulation', status: 'Not available', detail: '3D strand, fur and groom simulation is not implemented yet.' },
      { name: '3D Particle Simulation', status: 'Not available', detail: 'The existing 2D particle effects are not a 3D particle solver.' },
    ],
  },
  {
    category: 'Lighting & Rendering',
    items: [
      { name: 'PBR Materials, Lights & Real-time Shadows', status: 'Available', detail: 'Three.js real-time scene lighting, PBR material controls and shadow preview.' },
      { name: 'Global Illumination', status: 'Not available', detail: 'No scene-wide bounced-light GI solution yet.' },
      { name: 'Ray Tracing & Path Tracing', status: 'Not available', detail: 'The viewport is real-time WebGL; it is not a path-traced renderer.' },
      { name: 'Ambient Occlusion', status: 'Not available', detail: 'A dedicated 3D screen-space or ray-traced AO pass is not wired in.' },
      { name: 'Volumetric Lighting / God Rays', status: 'Not available', detail: 'True 3D participating-media light scattering is not implemented.' },
    ],
  },
  {
    category: 'Camera & Post-Processing',
    items: [
      { name: '3D Camera & Lens Controls', status: 'Available', detail: 'Perspective camera with field-of-view and near/far clipping controls.' },
      { name: '3D Depth of Field', status: 'Not available', detail: 'The current 2D blur tools do not provide depth-buffer-driven 3D focus.' },
      { name: '3D Motion Blur', status: 'Not available', detail: 'No velocity-buffer or shutter-sampled 3D motion-blur pass yet.' },
      { name: 'Chromatic Aberration, Vignette & Color Grade', status: 'Limited', detail: 'These are available as 2D clip effects in the 2D Effects tab, not as 3D viewport post-processing.' },
    ],
  },
  {
    category: 'MoGraph, Geometry & Surface',
    items: [
      { name: 'Procedural Nodes & Cloner', status: 'Limited', detail: 'Procedural geometry DAG and InstancedMesh cloner are available; effector transforms are CPU-generated.' },
      { name: 'BVH Sculpting & Multiresolution', status: 'Limited', detail: 'Inflate, Deflate, Smooth, Flatten and Grab brushes with manual subdivision levels.' },
      { name: 'Displacement & Bump Mapping', status: 'Not available', detail: 'Dedicated texture-driven displacement and normal/bump mapping are not exposed yet.' },
      { name: 'Morphing, Cel Shading & Voxel / Low Poly', status: 'Not available', detail: 'These are not currently implemented as 3D geometry or material effects.' },
    ],
  },
];

export const EffectControlsPanel: React.FC<EffectControlsPanelProps> = ({
  selectedClip,
  allClips,
  playheadTime,
  onUpdateProperty,
  onUpdateExpression,
  onToggleStopwatch,
  onToggleKeyframeAtPlayhead,
  onToggle3D,
  onSetParent,
  onUpdatePropertyLink,
  onUpdateControllerSliders,
  onResetTransform,
  onUpdateBlendMode,
  onUpdateTrackMatte,
  onUpdateSpeed,
  onUpdateSpeedRamp,
  onFreezeFrame,
  onDuplicateClip,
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
  onAddEffect,
  onToggleEffect,
  onUpdateEffectParam,
  onToggleEffectParamKeyframing,
  onToggleEffectParamKeyframeAtPlayhead,
  onRemoveEffect,
  onMoveEffect,
  onResetEffect,
  onResetEffectParam,
  onApplyEffectStack,
  onUpdateMask,
  onOpenGraphEditor,
  onOpen3DStudio,
  onDeleteClip,
  panelWidth = 320,
  onSwapDockPanels,
}) => {
  const [effectSearch, setEffectSearch] = React.useState('');
  const [effectMode, setEffectMode] = React.useState<'2D' | '3D'>('2D');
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
  const selectedTextProps = selectedClip.textProps;
  const selectedTextDocument = selectedClip.kind === 'text' && selectedTextProps
    ? selectedTextProps.document ?? createTextDocument(selectedTextProps)
    : undefined;
  const currentTransform = evaluateClipTransform(selectedClip, playheadTime, allClips);
  const isVisual =
    selectedClip.kind !== 'audio' &&
    selectedClip.kind !== 'camera' &&
    selectedClip.kind !== 'light';
  const showTransform = selectedClip.kind !== 'audio' && selectedClip.kind !== 'adjustment';
  const visibleRows = BASE_ROWS.filter(
    (r) => (!r.only3D || selectedClip.is3D || selectedClip.kind === 'camera' || selectedClip.kind === 'light') && (!r.onlyShape || selectedClip.kind === 'shape')
  );
  const parentCandidates = allClips.filter(
    (c) => c.id !== selectedClip.id && c.kind !== 'audio' &&
      !wouldCreateParentCycle(allClips, selectedClip.id, c.id)
  );
  const speedRampPoints = selectedClip.speedRamp ?? [];
  const effectSearchText = effectSearch.trim().toLowerCase();
  const visibleThreeDEffectGroups = THREE_D_EFFECT_GROUPS
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        !effectSearchText ||
        [item.name, item.detail, group.category].join(' ').toLowerCase().includes(effectSearchText)
      ),
    }))
    .filter((group) => group.items.length > 0);
  const availableEffects = EFFECT_LIBRARY.filter((effect) => {
    if (selectedClip.effects.some((applied) => applied.type === effect.type)) return false;
    if (!effectSearchText) return true;
    const haystack = [effect.name, effect.category, effect.description, effect.type].join(' ').toLowerCase();
    return haystack.includes(effectSearchText);
  });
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
            onClick={() => onDuplicateClip(selectedClip.id)}
            title="Duplicate Clip"
            aria-label="Duplicate Clip"
            className="p-1 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730] transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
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
                const hasKfHere = kfs.some((k) => Math.abs(k.time - localTime) <= 0.05);
                const val = Number((((currentTransform as unknown as Record<string, number>)[row.prop]) ?? 0).toFixed(1));
                const expr = selectedClip.expressions?.[row.prop];
                const propertyLink = selectedClip.propertyLinks?.[row.prop];
                const propertyLinkValue = propertyLink
                  ? `${propertyLink.sourceClipId}::${propertyLink.sourceProperty}`
                  : '';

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

                      <div className="flex items-center gap-1.5">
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

                        <span className="font-mono-tabular text-[11px] text-[#60A5FA] w-14 text-right">
                          {val}
                          {row.unit}
                        </span>
                      </div>
                    </div>

                    {(() => {
                      const bounds: Record<AnimatableProperty, [number, number]> = {
                        x: [-4000, 4000], y: [-4000, 4000], z: [-10000, 10000], scale: [0, 1000],
                        scaleX: [-1000, 1000], scaleY: [-1000, 1000], scaleZ: [-1000, 1000],
                        shearXY: [-10, 10], shearXZ: [-10, 10], shearYZ: [-10, 10],
                        rotation: [-720, 720], rotationX: [-720, 720], rotationY: [-720, 720], opacity: [0, 100],
                        anchorX: [-4000, 4000], anchorY: [-4000, 4000], shapeWidth: [1, 8192], shapeHeight: [1, 8192], volume: [0, 200],
                        maskX: [-200, 200], maskY: [-200, 200], maskWidth: [1, 400], maskHeight: [1, 400], maskFeather: [0, 120], maskOpacity: [0, 100],
                      };
                      const [minimum, maximum] = bounds[row.prop];
                      return <input type="range" aria-label={`${row.label} Drag Control`} min={minimum} max={maximum}
                        step={row.prop === 'scale' || row.prop === 'opacity' ? 1 : row.step}
                        value={Math.min(maximum, Math.max(minimum, val))}
                        onChange={(e) => onUpdateProperty(selectedClip.id, row.prop, Number(e.target.value))}
                        className="w-full studio-slider" />;
                    })()}
                    <input
                      type="number"
                      aria-label={row.label}
                      min={row.min}
                      max={row.max}
                      step={row.step}
                      value={val}
                      onChange={(e) => {
                        if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) {
                          onUpdateProperty(selectedClip.id, row.prop, Number(e.target.value));
                        }
                      }}
                      className="w-full bg-[#0E1013] border border-[#2B303A] rounded px-2 py-1 text-xs font-mono-tabular text-[#E6E8EC] focus:border-[#3B82F6] focus:outline-none"
                    />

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

                    <div className="flex items-center gap-1 pt-1">
                      <span className="text-[9px] uppercase tracking-wide text-[#718096] w-12 shrink-0">Pick Whip</span>
                      <select
                        aria-label={`${row.label} Pick Whip Source`}
                        value={propertyLinkValue}
                        onChange={(event) => {
                          const selected = event.target.value;
                          if (!selected) { onUpdatePropertyLink(selectedClip.id, row.prop, null); return; }
                          const separator = selected.indexOf('::');
                          if (separator < 0) return;
                          const sourceClipId = selected.slice(0, separator);
                          const sourceProperty = selected.slice(separator + 2) as PropertyLink['sourceProperty'];
                          onUpdatePropertyLink(selectedClip.id, row.prop, {
                            sourceClipId, sourceProperty, expression: propertyLink?.expression ?? 'source', enabled: true,
                          });
                        }}
                        className="min-w-0 flex-1 bg-[#111215] border border-[#2B303A] rounded px-1.5 py-1 text-[10px] text-[#C8CDD6]"
                      >
                        <option value="">Unlinked</option>
                        {allClips.filter((source) => source.kind !== 'audio' && source.id !== selectedClip.id).map((source) => (
                          <optgroup key={source.id} label={source.name}>
                            {(['x','y','z','scale','rotation','rotationX','rotationY','opacity','anchorX','anchorY'] as AnimatableProperty[]).map((sourceProp) => (
                              <option key={sourceProp} value={`${source.id}::${sourceProp}`}>{sourceProp}</option>
                            ))}
                            {(source.controllerSliders ?? []).map((controller) => (
                              <option key={controller.id} value={`${source.id}::controller:${controller.id}`}>{controller.name} · Slider</option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      {propertyLink && (
                        <>
                          <input aria-label={`${row.label} Pick Whip Math Expression`}
                            title='Use "source" for the linked value and "value" for this property'
                            value={propertyLink.expression ?? 'source'}
                            onChange={(event) => onUpdatePropertyLink(selectedClip.id, row.prop, { ...propertyLink, expression: event.target.value })}
                            className="w-24 min-w-0 bg-[#0E1013] border border-[#2B303A] rounded px-1.5 py-1 text-[10px] font-mono text-[#9FE3D2]" />
                          <button type="button" aria-label={`Unlink ${row.label}`} title="Remove Pick Whip link"
                            onClick={() => onUpdatePropertyLink(selectedClip.id, row.prop, null)}
                            className="p-1 rounded text-[#F87171] hover:bg-[#3A2024]"><Unlink className="w-3 h-3" /></button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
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

              {selectedClip.kind === 'null' && (
                <div className="rounded border border-[#3B3326] bg-[#191710] p-2 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#F2C36B]">Null Master Sliders</span>
                    <button type="button" onClick={() => onUpdateControllerSliders(selectedClip.id, [
                      ...(selectedClip.controllerSliders ?? []),
                      { id: `slider_${Date.now()}`, name: `Slider ${(selectedClip.controllerSliders?.length ?? 0) + 1}`, value: 50, min: 0, max: 100 },
                    ])} className="flex items-center gap-1 rounded bg-[#3B2D16] px-2 py-1 text-[10px] text-[#FFE2A5] hover:bg-[#57401D]">
                      <Plus className="h-3 w-3" /> Add Slider
                    </button>
                  </div>
                  {(selectedClip.controllerSliders ?? []).map((controller) => (
                    <div key={controller.id} className="rounded bg-[#111215] border border-[#302A20] p-2 space-y-1.5">
                      <div className="flex items-center gap-1">
                        <input aria-label="Slider Controller Name" value={controller.name} maxLength={50}
                          onChange={(event) => onUpdateControllerSliders(selectedClip.id, (selectedClip.controllerSliders ?? []).map((item) => item.id === controller.id ? { ...item, name: event.target.value } : item))}
                          className="min-w-0 flex-1 bg-transparent text-[10px] text-[#E6E8EC] outline-none" />
                        <button type="button" aria-label="Delete Slider Controller" onClick={() => onUpdateControllerSliders(selectedClip.id, (selectedClip.controllerSliders ?? []).filter((item) => item.id !== controller.id))}
                          className="p-1 text-[#F87171] hover:bg-[#3A2024] rounded"><Trash2 className="h-3 w-3" /></button>
                      </div>
                      <div className="flex items-center gap-1">
                        <input aria-label="Slider Minimum" type="number" value={controller.min} onChange={(event) => {
                          const min = Number(event.target.value);
                          if (Number.isFinite(min)) onUpdateControllerSliders(selectedClip.id, (selectedClip.controllerSliders ?? []).map((item) => item.id === controller.id ? { ...item, min, max: Math.max(min, item.max), value: Math.max(min, item.value) } : item));
                        }} className="w-14 bg-[#0B0D10] border border-[#30343D] rounded px-1 py-1 text-[9px] text-[#9BA1AD]" />
                        <input aria-label="Master Slider Value" type="range" min={controller.min} max={Math.max(controller.min, controller.max)} value={Math.max(controller.min, Math.min(controller.max, controller.value))}
                          onChange={(event) => onUpdateControllerSliders(selectedClip.id, (selectedClip.controllerSliders ?? []).map((item) => item.id === controller.id ? { ...item, value: Number(event.target.value) } : item))}
                          className="min-w-0 flex-1 studio-slider" />
                        <input aria-label="Slider Value" type="number" value={controller.value} onChange={(event) => {
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) onUpdateControllerSliders(selectedClip.id, (selectedClip.controllerSliders ?? []).map((item) => item.id === controller.id ? { ...item, value: Math.min(item.max, Math.max(item.min, value)) } : item));
                        }} className="w-14 bg-[#0B0D10] border border-[#30343D] rounded px-1 py-1 text-[9px] text-[#E6E8EC]" />
                        <input aria-label="Slider Maximum" type="number" value={controller.max} onChange={(event) => {
                          const max = Number(event.target.value);
                          if (Number.isFinite(max)) onUpdateControllerSliders(selectedClip.id, (selectedClip.controllerSliders ?? []).map((item) => item.id === controller.id ? { ...item, max: Math.max(item.min, max), value: Math.min(Math.max(item.min, max), item.value) } : item));
                        }} className="w-14 bg-[#0B0D10] border border-[#30343D] rounded px-1 py-1 text-[9px] text-[#9BA1AD]" />
                      </div>
                    </div>
                  ))}
                  {(selectedClip.controllerSliders ?? []).length === 0 && <p className="text-[9px] text-[#7E8594]">Add a slider, then Pick Whip another layer property to this Null controller.</p>}
                </div>
              )}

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
                          e.target.value as TrackMatteMode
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

                  {/* Speed / Reverse / Freeze Frame */}
                  <div className="bg-[#14161A] border border-[#262B34] rounded p-2 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#C8CDD6]">
                        Speed ({(selectedClip.speed ?? 1).toFixed(2)}x)
                      </span>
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
                      type="range"
                      aria-label="Clip Speed"
                      min={0.1}
                      max={8}
                      step={0.05}
                      value={selectedClip.speed ?? 1}
                      onChange={(e) =>
                        onUpdateSpeed(selectedClip.id, {
                          speed: Number(e.target.value),
                        })
                      }
                      className="w-full studio-slider"
                    />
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
                                <label className="text-[9px] text-[#7E8594]">Speed ({point.speed.toFixed(2)}x)
                                  <input
                                    type="range"
                                    aria-label={`Speed point ${index + 1} speed`}
                                    min={0.1}
                                    max={8}
                                    step={0.05}
                                    value={point.speed}
                                    onChange={(e) => updateSpeedRampPoint(point.id, { speed: Number(e.target.value) })}
                                    className="w-full studio-slider"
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
              <span className="text-xs font-semibold text-[#FBBF24]">Camera · Full Frame Lens</span>
              <span className="text-[9px] text-[#7E8594] rounded bg-[#252932] px-1.5 py-0.5">3D</span>
            </div>
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#C8CDD6]">Field of View</span>
                <span className="font-mono-tabular text-[#FBBF24]">{selectedClip.cameraProps.fov.toFixed(1)}°</span>
              </div>
              <input
                type="range"
                aria-label="Camera FOV"
                min={5}
                max={140}
                step={0.5}
                value={selectedClip.cameraProps.fov}
                onChange={(e) => {
                  const fov = Number(e.target.value);
                  const sensorWidth = selectedClip.cameraProps?.sensorWidth ?? 36;
                  const focalLength = sensorWidth / (2 * Math.tan(fov * Math.PI / 360));
                  onUpdateCameraProps(selectedClip.id, { fov, focalLength });
                }}
                className="w-full studio-slider"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#C8CDD6]">Focal Length</span>
                <span className="font-mono-tabular text-[#FBBF24]">{selectedClip.cameraProps.focalLength.toFixed(1)}mm</span>
              </div>
              <input
                type="range"
                aria-label="Focal Length"
                min={4}
                max={500}
                step={1}
                value={selectedClip.cameraProps.focalLength}
                onChange={(e) => {
                  const focalLength = Number(e.target.value);
                  const sensorWidth = selectedClip.cameraProps?.sensorWidth ?? 36;
                  const fov = (2 * Math.atan(sensorWidth / (2 * focalLength))) * 180 / Math.PI;
                  onUpdateCameraProps(selectedClip.id, { focalLength, fov });
                }}
                className="w-full studio-slider"
              />
            </div>
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#C8CDD6]">Sensor Width</span>
                <span className="font-mono-tabular text-[#FBBF24]">{selectedClip.cameraProps.sensorWidth ?? 36}mm</span>
              </div>
              <input
                type="range"
                aria-label="Camera Sensor Width"
                min={18}
                max={100}
                step={1}
                value={selectedClip.cameraProps.sensorWidth ?? 36}
                onChange={(e) => {
                  const sensorWidth = Number(e.target.value);
                  const focalLength = selectedClip.cameraProps?.focalLength ?? 35;
                  const fov = (2 * Math.atan(sensorWidth / (2 * focalLength))) * 180 / Math.PI;
                  onUpdateCameraProps(selectedClip.id, { sensorWidth, fov });
                }}
                className="w-full studio-slider"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-[#2B303A] pt-2">
              {([
                ['Lens Shift X', 'lensShiftX'],
                ['Lens Shift Y', 'lensShiftY'],
              ] as const).map(([label, key]) => (
                <label key={key} className="block text-[10px] text-[#9BA1AD]">
                  <span className="mb-1 flex justify-between gap-1">
                    <span>{label}</span>
                    <span className="font-mono-tabular text-[#FBBF24]">{(selectedClip.cameraProps?.[key] ?? 0).toFixed(1)}%</span>
                  </span>
                  <input
                    type="range"
                    aria-label={label}
                    min={-20}
                    max={20}
                    step={0.1}
                    value={selectedClip.cameraProps?.[key] ?? 0}
                    onChange={(event) => onUpdateCameraProps(selectedClip.id, { [key]: Number(event.target.value) })}
                    className="w-full studio-slider"
                  />
                </label>
              ))}
            </div>

            <div className="border-t border-[#2B303A] pt-2 space-y-2">
              <label className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Aim at Target</span>
                <input
                  type="checkbox"
                  aria-label="Enable Camera Look At Target"
                  checked={Boolean(selectedClip.cameraProps.useTarget)}
                  onChange={(e) => onUpdateCameraProps(selectedClip.id, { useTarget: e.target.checked })}
                  className="accent-[#F59E0B]"
                />
              </label>
              {selectedClip.cameraProps.useTarget && (
                <div className="grid grid-cols-3 gap-1.5">
                  {(['lookAtX', 'lookAtY', 'lookAtZ'] as const).map((axis) => (
                    <label key={axis} className="text-[9px] text-[#9BA1AD]">
                      {axis.replace('lookAt', '')}
                      <input
                        type="number"
                        aria-label={`Camera Target ${axis}`}
                        value={selectedClip.cameraProps?.[axis] ?? 0}
                        onChange={(e) => onUpdateCameraProps(selectedClip.id, { [axis]: Number(e.target.value) })}
                        className="mt-1 w-full bg-[#0E1013] border border-[#2B303A] rounded px-1.5 py-1 text-[11px] text-white"
                      />
                    </label>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[10px] text-[#9BA1AD]">Near Clip
                  <input
                    type="number"
                    aria-label="Camera Near Clip"
                    min={0.1}
                    max={5000}
                    step={1}
                    value={selectedClip.cameraProps.nearClip ?? 10}
                    onChange={(e) => onUpdateCameraProps(selectedClip.id, { nearClip: Math.max(0.1, Number(e.target.value)) })}
                    className="mt-1 w-full bg-[#0E1013] border border-[#2B303A] rounded px-2 py-1 text-xs text-white"
                  />
                </label>
                <label className="text-[10px] text-[#9BA1AD]">Far Clip
                  <input
                    type="number"
                    aria-label="Camera Far Clip"
                    min={100}
                    max={1000000}
                    step={100}
                    value={selectedClip.cameraProps.farClip ?? 100000}
                    onChange={(e) => onUpdateCameraProps(selectedClip.id, { farClip: Math.max((selectedClip.cameraProps?.nearClip ?? 10) + 1, Number(e.target.value)) })}
                    className="mt-1 w-full bg-[#0E1013] border border-[#2B303A] rounded px-2 py-1 text-xs text-white"
                  />
                </label>
              </div>
            </div>

            <div className="border-t border-[#2B303A] pt-2 space-y-2">
              <label className="flex items-center justify-between text-[11px] text-[#C8CDD6]">
                <span>Depth of Field</span>
                <input
                  type="checkbox"
                  aria-label="Enable Camera Depth of Field"
                  checked={selectedClip.cameraProps.depthOfField}
                  onChange={(e) => onUpdateCameraProps(selectedClip.id, { depthOfField: e.target.checked })}
                  className="accent-[#F59E0B]"
                />
              </label>
              {selectedClip.cameraProps.depthOfField && (
                <>
                  <div>
                    <div className="flex justify-between text-[10px] mb-1">
                      <span className="text-[#9BA1AD]">Focus Distance</span>
                      <span className="font-mono-tabular text-[#FBBF24]">{selectedClip.cameraProps.focusDistance ?? 900}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Camera Focus Distance"
                      min={20}
                      max={50000}
                      step={10}
                      value={selectedClip.cameraProps.focusDistance ?? 900}
                      onChange={(e) => onUpdateCameraProps(selectedClip.id, { focusDistance: Number(e.target.value) })}
                      className="w-full studio-slider"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[10px] mb-1">
                      <span className="text-[#9BA1AD]">Aperture · f-stop</span>
                      <span className="font-mono-tabular text-[#FBBF24]">f/{selectedClip.cameraProps.aperture.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Camera Aperture"
                      min={0.7}
                      max={32}
                      step={0.1}
                      value={selectedClip.cameraProps.aperture}
                      onChange={(e) => onUpdateCameraProps(selectedClip.id, { aperture: Number(e.target.value) })}
                      className="w-full studio-slider"
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Light Layer Options */}
        {selectedClip.kind === 'light' && selectedClip.lightProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#FDE047] block">
              3D Light Settings
            </span>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Light Type</label>
              <select
                aria-label="Light Type"
                value={selectedClip.lightProps.lightType}
                onChange={(e) =>
                  onUpdateLightProps(selectedClip.id, {
                    lightType: e.target.value as NonNullable<
                      TimelineClip['lightProps']
                    >['lightType'],
                  })
                }
                className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC]"
              >
                <option value="spot">Spot</option>
                <option value="point">Point</option>
                <option value="parallel">Parallel</option>
                <option value="ambient">Ambient</option>
              </select>
            </div>
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#C8CDD6]">Intensity</span>
                <span className="font-mono-tabular text-[#FDE047]">
                  {selectedClip.lightProps.intensity}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Light Intensity"
                min={0}
                max={1000}
                value={selectedClip.lightProps.intensity}
                onChange={(e) =>
                  onUpdateLightProps(selectedClip.id, {
                    intensity: Number(e.target.value),
                  })
                }
                className="w-full studio-slider"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Light Color</label>
              <input
                type="color"
                aria-label="Light Color"
                value={selectedClip.lightProps.color}
                onChange={(e) =>
                  onUpdateLightProps(selectedClip.id, { color: e.target.value })
                }
                className="w-8 h-6 rounded bg-transparent border border-[#2B303A] cursor-pointer"
              />
            </div>
          </div>
        )}

        {/* Solid Layer Options */}
        {selectedClip.kind === 'solid' && selectedClip.solidProps && (
          <div className="p-3 space-y-2.5">
            <span className="text-xs font-semibold text-[#E6E8EC] block">
              Solid Matte Settings
            </span>
            <ColorPalettePicker
              onApply={(palette) => onUpdateSolidProps(selectedClip.id, { color: palette.colors[1] })}
            />
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Solid Color</label>
              <input
                type="color"
                aria-label="Solid Color"
                value={selectedClip.solidProps.color}
                onChange={(e) =>
                  onUpdateSolidProps(selectedClip.id, { color: e.target.value })
                }
                className="w-8 h-6 rounded bg-transparent border border-[#2B303A] cursor-pointer"
              />
            </div>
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
                <input
                  type="range"
                  aria-label="Path Trim Start"
                  min={0}
                  max={100}
                  value={selectedClip.pathProps.trimStart}
                  onChange={(e) =>
                    onUpdatePathProps(selectedClip.id, {
                      trimStart: Number(e.target.value),
                    })
                  }
                  className="w-full studio-slider"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Trim End ({selectedClip.pathProps.trimEnd}%)
                </label>
                <input
                  type="range"
                  aria-label="Path Trim End"
                  min={0}
                  max={100}
                  value={selectedClip.pathProps.trimEnd}
                  onChange={(e) =>
                    onUpdatePathProps(selectedClip.id, {
                      trimEnd: Number(e.target.value),
                    })
                  }
                  className="w-full studio-slider"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Stroke Color</label>
              <input
                type="color"
                aria-label="Path Stroke Color"
                value={selectedClip.pathProps.strokeColor}
                onChange={(e) =>
                  onUpdatePathProps(selectedClip.id, {
                    strokeColor: e.target.value,
                  })
                }
                className="w-8 h-6 rounded bg-transparent border border-[#2B303A] cursor-pointer"
              />
            </div>
          </div>
        )}

        {/* Text Layer Properties — direct typography controls, no preset palette. */}
        {selectedClip.kind === 'text' && selectedTextProps && (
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
              value={selectedTextProps.text}
              onChange={(e) => onUpdateTextProps(selectedClip.id, { text: e.target.value })}
              className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#3B82F6]"
            />
            <div className="rounded border border-[#344154] bg-[#121923] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[#AFC9EA]">Source Text Expression</span>
                <span className="text-[9px] text-[#7F91A8]">JS · per frame</span>
              </div>
              <textarea
                aria-label="Source Text Expression"
                spellCheck={false}
                value={selectedTextProps.sourceTextExpression ?? ''}
                onChange={(e) => onUpdateTextProps(selectedClip.id, { sourceTextExpression: e.target.value || undefined })}
                placeholder={'value.text + " · " + time.toFixed(2)'}
                rows={3}
                className="w-full resize-y bg-[#090D13] border border-[#2B3747] rounded px-2 py-1.5 text-[10px] leading-relaxed font-mono text-[#D7E5F5] focus:outline-none focus:border-[#60A5FA]"
              />
              <p className="text-[9px] leading-relaxed text-[#8899AE]">Returns a string or TextDocument. Supports thisLayer, thisComp, effect properties, sampleImage() and async/await for Source Text sampling. Async results redraw when ready.</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-1.5 text-[10px] text-[#A9B5C5]">
                  <input type="checkbox" checked={Boolean(selectedTextProps.document?.boxText)}
                    onChange={(e) => onUpdateTextProps(selectedClip.id, { document: { ...(selectedTextProps.document ?? {
                      text: selectedTextProps.text, fontFamily: selectedTextProps.fontFamily ?? 'Plus Jakarta Sans',
                      fontSize: selectedTextProps.fontSize, fontWeight: selectedTextProps.fontWeight,
                      fillColor: selectedTextProps.color, strokeColor: selectedTextProps.strokeColor ?? '#000000',
                      strokeWidth: selectedTextProps.strokeWidth ?? 0, tracking: selectedTextProps.letterSpacing,
                      leading: selectedTextProps.fontSize * 1.2, justification: selectedTextProps.align,
                      baselineShift: 0, fauxBold: false, fauxItalic: false, applyFill: true, applyStroke: (selectedTextProps.strokeWidth ?? 0) > 0,
                      boxText: false, boxWidth: 0, boxHeight: 0, characterStyles: [], paragraphStyles: [],
                    }), boxText: e.target.checked } })}
                  />
                  Box Text
                </label>
                <label className="text-[10px] text-[#A9B5C5]">Leading
                  <input type="number" min={1} max={1000} value={selectedTextProps.document?.leading ?? selectedTextProps.fontSize * 1.2}
                    onChange={(e) => {
                      const leading = Number(e.target.value);
                      if (Number.isFinite(leading) && leading > 0) onUpdateTextProps(selectedClip.id, { document: { ...(selectedTextProps.document ?? {
                        text: selectedTextProps.text, fontFamily: selectedTextProps.fontFamily ?? 'Plus Jakarta Sans',
                        fontSize: selectedTextProps.fontSize, fontWeight: selectedTextProps.fontWeight,
                        fillColor: selectedTextProps.color, strokeColor: selectedTextProps.strokeColor ?? '#000000',
                        strokeWidth: selectedTextProps.strokeWidth ?? 0, tracking: selectedTextProps.letterSpacing,
                        leading: selectedTextProps.fontSize * 1.2, justification: selectedTextProps.align,
                        baselineShift: 0, fauxBold: false, fauxItalic: false, applyFill: true, applyStroke: (selectedTextProps.strokeWidth ?? 0) > 0,
                        boxText: false, boxWidth: 0, boxHeight: 0, characterStyles: [], paragraphStyles: [],
                      }), leading } });
                    }}
                    className="mt-1 w-full bg-[#090D13] border border-[#2B3747] rounded px-2 py-1 text-[10px] text-white"
                  />
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] text-[#9BA1AD]">Font Family
                <select
                  aria-label="Text Font Family"
                  value={selectedTextProps.fontFamily ?? 'Plus Jakarta Sans'}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { fontFamily: e.target.value })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white"
                >
                  <option>Plus Jakarta Sans</option>
                  <option>Arial</option>
                  <option>Arial Black</option>
                  <option>Impact</option>
                  <option>Georgia</option>
                  <option>Times New Roman</option>
                  <option>Trebuchet MS</option>
                  <option>Courier New</option>
                  <option>Verdana</option>
                  <option>Tahoma</option>
                </select>
              </label>
              <label className="text-[10px] text-[#9BA1AD]">Alignment
                <select
                  aria-label="Text Alignment"
                  value={selectedTextProps.align}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { align: e.target.value as 'left' | 'center' | 'right' })}
                  className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-white"
                >
                  <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[10px] text-[#9BA1AD]">
                Font Size · {selectedTextProps.fontSize}px
                <input type="range" aria-label="Font Size" min={8} max={300} value={selectedTextProps.fontSize}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { fontSize: Number(e.target.value) })} className="mt-1 w-full studio-slider" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Font Weight · {selectedTextProps.fontWeight}
                <input type="range" aria-label="Font Weight" min={100} max={900} step={100} value={selectedTextProps.fontWeight}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { fontWeight: Number(e.target.value) })} className="mt-1 w-full studio-slider" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Tracking · {selectedTextProps.letterSpacing}px
                <input type="range" aria-label="Letter Spacing" min={-8} max={60} value={selectedTextProps.letterSpacing}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { letterSpacing: Number(e.target.value) })} className="mt-1 w-full studio-slider" />
              </label>
              <label className="block text-[10px] text-[#9BA1AD]">
                Outline · {selectedTextProps.strokeWidth ?? 0}px
                <input type="range" aria-label="Text Outline Width" min={0} max={16} step={0.5} value={selectedTextProps.strokeWidth ?? 0}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { strokeWidth: Number(e.target.value) })} className="mt-1 w-full studio-slider" />
              </label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="text-[10px] text-[#9BA1AD]">Fill
                <input type="color" aria-label="Text Color" value={selectedTextProps.color}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { color: e.target.value })}
                  className="mt-1 w-full h-8 rounded bg-transparent border border-[#2B303A] cursor-pointer" />
              </label>
              <label className="text-[10px] text-[#9BA1AD]">Outline
                <input type="color" aria-label="Text Outline Color" value={selectedTextProps.strokeColor ?? '#0F172A'}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { strokeColor: e.target.value })}
                  className="mt-1 w-full h-8 rounded bg-transparent border border-[#2B303A] cursor-pointer" />
              </label>
              <label className="text-[10px] text-[#9BA1AD]">Background
                <input type="color" aria-label="Text Background Color" value={selectedTextProps.backgroundColor ?? '#111827'}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { backgroundColor: e.target.value })}
                  className="mt-1 w-full h-8 rounded bg-transparent border border-[#2B303A] cursor-pointer" />
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => onUpdateTextProps(selectedClip.id, { backgroundColor: undefined })}
                className="px-2 py-1 rounded bg-[#232730] text-[10px] text-[#9BA1AD] hover:text-white">No Background</button>
              <button type="button" onClick={() => onUpdateTextProps(selectedClip.id, { strokeWidth: 0 })}
                className="px-2 py-1 rounded bg-[#232730] text-[10px] text-[#9BA1AD] hover:text-white">No Outline</button>
            </div>

            {selectedClip.is3D && (
              <div className="rounded border border-[#8B5CF6]/40 bg-[#171422] p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#C4B5FD]">3D Text Extrusion</span>
                  <span className="text-[10px] font-mono-tabular text-[#DDD6FE]">{selectedTextProps.extrusionDepth ?? 24}px</span>
                </div>
                <input type="range" aria-label="3D Text Extrusion Depth" min={0} max={2000} step={1}
                  value={selectedTextProps.extrusionDepth ?? 24}
                  onChange={(e) => onUpdateTextProps(selectedClip.id, { extrusionDepth: Number(e.target.value) })}
                  className="w-full studio-slider" />
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10px] text-[#9BA1AD]">Side Material</label>
                  <input type="color" aria-label="3D Text Extrusion Color" value={selectedTextProps.extrusionColor ?? '#334155'}
                    onChange={(e) => onUpdateTextProps(selectedClip.id, { extrusionColor: e.target.value })}
                    className="w-10 h-7 rounded bg-transparent border border-[#2B303A] cursor-pointer" />
                </div>
                <span className="text-[9px] text-[#8B95A7]">Text is rasterized into the existing 3D camera plane; extrusion depth and material are editable per text layer.</span>
              </div>
            )}

            {selectedTextProps && selectedTextDocument && (
              <div className="pt-2 border-t border-[#2B303A] space-y-2">
                <div className="text-[10px] font-semibold text-[#9BA1AD] uppercase tracking-wider">TextDocument · Editable Ranges</div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[10px] text-[#9BA1AD]">Baseline Shift
                    <input type="number" value={selectedTextDocument.baselineShift}
                      onChange={(event) => {
                        const baselineShift = Number(event.target.value);
                        if (Number.isFinite(baselineShift)) onUpdateTextProps(selectedClip.id, { document: { ...selectedTextDocument, baselineShift } });
                      }}
                      className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-white" />
                  </label>
                  <label className="text-[10px] text-[#9BA1AD]">Box Width
                    <input type="number" min={0} value={selectedTextDocument.boxWidth}
                      onChange={(event) => {
                        const boxWidth = Math.max(0, Number(event.target.value));
                        if (Number.isFinite(boxWidth)) onUpdateTextProps(selectedClip.id, { document: { ...selectedTextDocument, boxWidth } });
                      }}
                      className="mt-1 w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-white" />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center gap-1.5 text-[10px] text-[#A9B5C5]">
                    <input type="checkbox" checked={selectedTextDocument.fauxBold}
                      onChange={(event) => onUpdateTextProps(selectedClip.id, { document: { ...selectedTextDocument, fauxBold: event.target.checked } })} />
                    Faux Bold
                  </label>
                  <label className="flex items-center gap-1.5 text-[10px] text-[#A9B5C5]">
                    <input type="checkbox" checked={selectedTextDocument.fauxItalic}
                      onChange={(event) => onUpdateTextProps(selectedClip.id, { document: { ...selectedTextDocument, fauxItalic: event.target.checked } })} />
                    Faux Italic
                  </label>
                  <label className="flex items-center gap-1.5 text-[10px] text-[#A9B5C5]">
                    <input type="checkbox" checked={Boolean(selectedTextDocument.smallCaps)}
                      onChange={(event) => onUpdateTextProps(selectedClip.id, { document: { ...selectedTextDocument, smallCaps: event.target.checked } })} />
                    Small Caps
                  </label>
                </div>
                <label className="block text-[9px] text-[#8899AE]">Character Style Ranges · JSON</label>
                <textarea key={selectedClip.id + '-character-ranges-' + JSON.stringify(selectedTextDocument.characterStyles)} rows={3} spellCheck={false}
                  defaultValue={JSON.stringify(selectedTextDocument.characterStyles, null, 2)}
                  onBlur={(event) => {
                    try {
                      const characterStyles = JSON.parse(event.currentTarget.value);
                      if (Array.isArray(characterStyles)) onUpdateTextProps(selectedClip.id, { document: { ...selectedTextDocument, characterStyles } });
                    } catch { /* Invalid JSON stays local and is not written into the project. */ }
                  }}
                  className="w-full resize-y bg-[#090D13] border border-[#2B3747] rounded px-2 py-1.5 text-[9px] leading-relaxed font-mono text-[#D7E5F5] focus:outline-none focus:border-[#60A5FA]" />
                <label className="block text-[9px] text-[#8899AE]">Paragraph Style Ranges · JSON</label>
                <textarea key={selectedClip.id + '-paragraph-ranges-' + JSON.stringify(selectedTextDocument.paragraphStyles)} rows={3} spellCheck={false}
                  defaultValue={JSON.stringify(selectedTextDocument.paragraphStyles, null, 2)}
                  onBlur={(event) => {
                    try {
                      const paragraphStyles = JSON.parse(event.currentTarget.value);
                      if (Array.isArray(paragraphStyles)) onUpdateTextProps(selectedClip.id, { document: { ...selectedTextDocument, paragraphStyles } });
                    } catch { /* Invalid JSON stays local and is not written into the project. */ }
                  }}
                  className="w-full resize-y bg-[#090D13] border border-[#2B3747] rounded px-2 py-1.5 text-[9px] leading-relaxed font-mono text-[#D7E5F5] focus:outline-none focus:border-[#60A5FA]" />
              </div>
            )}

            <div className="pt-2 border-t border-[#2B303A] space-y-2">
              <div className="text-[10px] font-semibold text-[#9BA1AD] uppercase tracking-wider">Text Animation</div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#C8CDD6]">Animator</label>
                <select
                  aria-label="Text Animator Preset"
                  value={selectedTextProps.animator ?? 'none'}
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
                </select>
              </div>
            </div>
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
                <input
                  type="range"
                  aria-label="Particle Count"
                  min={20}
                  max={220}
                  value={selectedClip.particleProps.count}
                  onChange={(e) =>
                    onUpdateParticleProps(selectedClip.id, {
                      count: Number(e.target.value),
                    })
                  }
                  className="w-full studio-slider"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#9BA1AD] block mb-1">
                  Speed ({selectedClip.particleProps.speed}x)
                </label>
                <input
                  type="range"
                  aria-label="Particle Speed"
                  min={0.2}
                  max={4}
                  step={0.2}
                  value={selectedClip.particleProps.speed}
                  onChange={(e) =>
                    onUpdateParticleProps(selectedClip.id, {
                      speed: Number(e.target.value),
                    })
                  }
                  className="w-full studio-slider"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Particle Color</label>
              <input
                type="color"
                aria-label="Particle Color"
                value={selectedClip.particleProps.color}
                onChange={(e) =>
                  onUpdateParticleProps(selectedClip.id, { color: e.target.value })
                }
                className="w-8 h-6 rounded bg-transparent border border-[#2B303A] cursor-pointer"
              />
            </div>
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
              <input
                type="range"
                aria-label="Visualizer Sensitivity"
                min={0.3}
                max={2.2}
                step={0.1}
                value={selectedClip.visualizerProps.sensitivity}
                onChange={(e) =>
                  onUpdateVisualizerProps(selectedClip.id, {
                    sensitivity: Number(e.target.value),
                  })
                }
                className="w-full studio-slider"
              />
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
                <input
                  type="range"
                  aria-label="3D Shape Extrusion Depth"
                  min={0}
                  max={600}
                  step={1}
                  value={selectedClip.shapeProps.depth ?? 0}
                  onChange={(e) => onUpdateShapeProps(selectedClip.id, { depth: Number(e.target.value) })}
                  className="w-full studio-slider"
                />
                <span className="text-[9px] text-[#7E8594] block">0 = flat plane · Increase to create visible 3D side faces</span>
              </div>
            ) : (
              <div className="text-[10px] text-[#7E8594]">Enable the 3D switch above to extrude this shape</div>
            )}
            <ColorPalettePicker
              onApply={(palette) => onUpdateShapeProps(selectedClip.id, {
                fillColor: palette.colors[0],
                strokeColor: palette.colors[2],
              })}
            />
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
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] text-[#C8CDD6]">Stroke Color</label>
              <input
                type="color"
                aria-label="Stroke Color"
                value={selectedClip.shapeProps.strokeColor}
                onChange={(e) =>
                  onUpdateShapeProps(selectedClip.id, {
                    strokeColor: e.target.value,
                  })
                }
                className="w-8 h-6 rounded bg-transparent border border-[#2B303A] cursor-pointer"
              />
            </div>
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
              <input
                type="range"
                aria-label="Audio Volume"
                min={0}
                max={150}
                value={Math.max(0, Math.min(150, currentTransform.volume ?? selectedClip.volume))}
                onChange={(e) =>
                  onUpdateProperty(selectedClip.id, 'volume', Number(e.target.value))
                }
                className="w-full studio-slider"
              />
            </div>
            <div className="rounded border border-[#2B303A] bg-[#111215] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-[#C8CDD6]">Noise Reduction</label>
                <span className="text-[10px] font-mono-tabular text-[#14B8A6]">{selectedClip.noiseReduction ?? 0}%</span>
              </div>
              <input
                type="range"
                aria-label="Audio Noise Reduction"
                min={0}
                max={100}
                step={1}
                value={selectedClip.noiseReduction ?? 0}
                onChange={(e) => onUpdateAudioProps(selectedClip.id, { noiseReduction: Number(e.target.value) })}
                className="w-full studio-slider"
              />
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
                    <input
                      type="range"
                      aria-label="Voiceover Ducking Amount"
                      min={0}
                      max={24}
                      step={1}
                      value={selectedClip.duckingAmount ?? 12}
                      onChange={(e) => onUpdateAudioProps(selectedClip.id, { duckingAmount: Number(e.target.value) })}
                      className="w-full studio-slider"
                    />
                  </div>
                </>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade In ({selectedClip.fadeIn.toFixed(1)}s)
                </label>
                <input
                  type="range"
                  aria-label="Audio Fade In"
                  min={0}
                  max={3}
                  step={0.1}
                  value={selectedClip.fadeIn}
                  onChange={(e) =>
                    onUpdateAudioProps(selectedClip.id, {
                      fadeIn: Number(e.target.value),
                    })
                  }
                  className="w-full studio-slider"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#9BA1AD] block mb-1">
                  Fade Out ({selectedClip.fadeOut.toFixed(1)}s)
                </label>
                <input
                  type="range"
                  aria-label="Audio Fade Out"
                  min={0}
                  max={3}
                  step={0.1}
                  value={selectedClip.fadeOut}
                  onChange={(e) =>
                    onUpdateAudioProps(selectedClip.id, {
                      fadeOut: Number(e.target.value),
                    })
                  }
                  className="w-full studio-slider"
                />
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
                      <div className="grid grid-cols-2 gap-2">
                        <select
                          aria-label="Mask Drawing Tool"
                          title="Choose the geometry that the Mask tool draws in the Program Monitor"
                          value={mask.shape}
                          onChange={(e) => patchMask({ shape: e.target.value as LayerMask['shape'] })}
                          className="min-w-0 bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]"
                        >
                          <option value="rect">Box / Rectangle</option>
                          <option value="rounded-rect">Rounded Rectangle</option>
                          <option value="ellipse">Circle / Ellipse</option>
                          <option value="pen">Pen / Polygon</option>
                          <option value="brush">Mask Brush</option>
                          <option value="lasso">Freehand Lasso</option>
                          <option value="curve">Curve / Split</option>
                          <option value="line">Straight Line Split</option>
                        </select>
                        <select
                          aria-label="Procedural Mask Generator"
                          title="Generate a mask from image luminance, alpha, gradients or deterministic fields"
                          value={mask.generator ?? 'none'}
                          onChange={(e) => patchMask({ generator: e.target.value as NonNullable<LayerMask['generator']> })}
                          className="min-w-0 bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-xs text-[#E6E8EC]"
                        >
                          <option value="none">Geometric / Paint Mask</option>
                          <option value="cavity">Cavity Approximation</option>
                          <option value="curvature">Edge / Curvature</option>
                          <option value="ao">AO / Shadow Approximation</option>
                          <option value="normal">Normal / Slope Approximation</option>
                          <option value="noise">Noise / Alpha Pattern</option>
                          <option value="alpha">Source Alpha</option>
                          <option value="smart-dirt">Smart Dirt</option>
                          <option value="smart-rust">Smart Rust</option>
                          <option value="linear-field">Linear Field</option>
                          <option value="radial-field">Radial Field</option>
                          <optgroup label="Requires mesh / UV / ID data">
                            <option disabled value="topology">Topology / Backface</option>
                            <option disabled value="polygon-fill">Polygon / UV Island Fill</option>
                            <option disabled value="color-id">Color ID Selection</option>
                            <option disabled value="face-set">PolyGroup / Face Set</option>
                          </optgroup>
                        </select>
                      </div>
                      <div className="flex items-center justify-between gap-2">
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

                      {mask.shape === 'brush' && (
                        <label className="block text-[10px] text-[#9BA1AD]">
                          Brush Size · {Math.round(mask.strokeWidth ?? 24)} px
                          <input
                            aria-label="Mask Brush Size"
                            type="range"
                            min={1}
                            max={240}
                            step={1}
                            value={mask.strokeWidth ?? 24}
                            onChange={(e) => patchMask({ strokeWidth: Number(e.target.value) })}
                            className="w-full studio-slider"
                          />
                        </label>
                      )}

                      <div className="rounded border border-[#39475B] bg-[#151D2A] p-2 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold text-[#BFD8F8]">Resolution-independent Vector Graph</span>
                          <button
                            type="button"
                            onClick={() => {
                              if (mask.vectorGraph) patchMask({ vectorGraph: undefined });
                              else patchMask({
                                shape: 'rect', x: 0, y: 0, width: 100, height: 100,
                                vectorGraph: createVectorMaskGraph(),
                              });
                            }}
                            className="rounded border border-[#466B92] px-2 py-1 text-[9px] text-[#C7E0FF]"
                          >
                            {mask.vectorGraph ? 'Remove Graph' : 'Enable Vector'}
                          </button>
                        </div>
                        {mask.vectorGraph && (() => {
                          const graph = mask.vectorGraph;
                          const active = graph.nodes.find((node) => node.id === graph.selectedNodeId) ?? graph.nodes[0];
                          if (!active) return null;
                          const updateNode = (patch: Partial<typeof active>) =>
                            patchMask({ vectorGraph: { ...graph, nodes: graph.nodes.map((node) => node.id === active.id ? { ...node, ...patch } : node) } });
                          const addNode = () => {
                            const nextId = 'vector-node-' + Date.now().toString(36);
                            const next = { ...active, id: nextId, name: active.name + ' Copy', operation: 'union' as const };
                            patchMask({ vectorGraph: { ...graph, nodes: [...graph.nodes, next], selectedNodeId: nextId } });
                          };
                          const removeNode = () => {
                            const nodes = graph.nodes.filter((node) => node.id !== active.id);
                            patchMask({ vectorGraph: { ...graph, nodes, selectedNodeId: nodes[0]?.id } });
                          };
                          return (
                            <div className="space-y-2">
                              <div className="flex gap-1">
                                <select aria-label="Active vector mask node" value={active.id} onChange={(event) => patchMask({ vectorGraph: { ...graph, selectedNodeId: event.target.value } })} className="min-w-0 flex-1 rounded border border-[#303B4C] bg-[#101722] px-2 py-1.5 text-[10px] text-[#E6E8EC]">
                                  {graph.nodes.map((node, index) => <option key={node.id} value={node.id}>{index + 1}. {node.name}</option>)}
                                </select>
                                <button type="button" onClick={addNode} className="rounded border border-[#466B92] px-2 py-1 text-[9px] text-[#C7E0FF]">+ Node</button>
                                <button type="button" onClick={removeNode} disabled={graph.nodes.length <= 1} className="rounded border border-[#704550] px-2 py-1 text-[9px] text-[#F0C4CE] disabled:opacity-40">Delete</button>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                              <label className="col-span-2 flex items-center gap-2 text-[9px] text-[#BFD8F8]">
                                <input type="checkbox" checked={active.enabled} onChange={(event) => updateNode({ enabled: event.target.checked })} />
                                Enable selected vector node
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Vector Shape
                                <select value={active.primitive} onChange={(event) => {
                                  const primitive = event.target.value as typeof active.primitive;
                                  const [cx, cy] = active.center;
                                  const [hx, hy] = [Math.abs(active.size[0]) / 2, Math.abs(active.size[1]) / 2];
                                  const points = primitive === 'polygon'
                                    ? [[cx-hx,cy-hy],[cx+hx,cy-hy],[cx+hx,cy+hy],[cx-hx,cy+hy]] as Array<[number,number]>
                                    : primitive === 'stroke'
                                      ? [[cx-hx,cy],[cx+hx,cy]] as Array<[number,number]>
                                      : active.points;
                                  updateNode({ primitive, points });
                                }} className="mt-1 w-full rounded border border-[#303B4C] bg-[#101722] px-2 py-1.5 text-[10px] text-[#E6E8EC]">
                                  <option value="rectangle">Rectangle</option><option value="rounded-rectangle">Rounded Rectangle</option><option value="ellipse">Ellipse</option><option value="polygon">Polygon Path</option><option value="stroke">Vector Stroke</option><option value="linear">Linear Field</option><option value="radial">Radial Field</option><option value="noise">Vector Noise</option>
                                </select>
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Combine
                                <select value={active.operation} onChange={(event) => updateNode({ operation: event.target.value as typeof active.operation })} className="mt-1 w-full rounded border border-[#303B4C] bg-[#101722] px-2 py-1.5 text-[10px] text-[#E6E8EC]">
                                  <option value="replace">Replace</option><option value="union">Union</option><option value="subtract">Subtract</option><option value="intersect">Intersect</option><option value="add">Add</option><option value="multiply">Multiply</option>
                                </select>
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Feather · {active.feather.toFixed(3)}
                                <input type="range" min="0" max="0.15" step="0.001" value={active.feather} onChange={(event) => updateNode({ feather: Number(event.target.value) })} className="w-full studio-slider" />
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Rotation · {Math.round(active.rotation)}°
                                <input type="range" min="-180" max="180" step="1" value={active.rotation} onChange={(event) => updateNode({ rotation: Number(event.target.value) })} className="w-full studio-slider" />
                              </label>
                              {active.primitive === 'noise' && (
                                <label className="block text-[9px] text-[#9BA1AD]">Noise Scale · {(active.noiseScale ?? 8).toFixed(1)}
                                  <input type="range" min="0.1" max="64" step="0.1" value={active.noiseScale ?? 8} onChange={(event) => updateNode({ noiseScale: Number(event.target.value) })} className="w-full studio-slider" />
                                </label>
                              )}
                              <label className="block text-[9px] text-[#9BA1AD]">Strength · {Math.round(active.strength * 100)}%
                                <input type="range" min="0" max="1" step="0.01" value={active.strength} onChange={(event) => updateNode({ strength: Number(event.target.value) })} className="w-full studio-slider" />
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Center X · {active.center[0].toFixed(2)}
                                <input type="range" min="0" max="1" step="0.01" value={active.center[0]} onChange={(event) => updateNode({ center: [Number(event.target.value), active.center[1]] })} className="w-full studio-slider" />
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Center Y · {active.center[1].toFixed(2)}
                                <input type="range" min="0" max="1" step="0.01" value={active.center[1]} onChange={(event) => updateNode({ center: [active.center[0], Number(event.target.value)] })} className="w-full studio-slider" />
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Width · {active.size[0].toFixed(2)}
                                <input type="range" min="0.01" max="1.5" step="0.01" value={active.size[0]} onChange={(event) => updateNode({ size: [Number(event.target.value), active.size[1]] })} className="w-full studio-slider" />
                              </label>
                              <label className="block text-[9px] text-[#9BA1AD]">Height · {active.size[1].toFixed(2)}
                                <input type="range" min="0.01" max="1.5" step="0.01" value={active.size[1]} onChange={(event) => updateNode({ size: [active.size[0], Number(event.target.value)] })} className="w-full studio-slider" />
                              </label>
                              </div>
                              {(active.primitive === 'polygon' || active.primitive === 'stroke') && (active.points ?? []).map((point, pointIndex) => (
                                <div key={pointIndex} className="grid grid-cols-[28px_1fr_1fr] items-center gap-2">
                                  <span className="text-[9px] text-[#A7B8CE]">P{pointIndex + 1}</span>
                                  <label className="text-[9px] text-[#9BA1AD]">X {point[0].toFixed(2)}
                                    <input type="range" min="0" max="1" step="0.005" value={point[0]} onChange={(event) => updateNode({ points: (active.points ?? []).map((item, index) => index === pointIndex ? [Number(event.target.value), item[1]] as [number,number] : item) })} className="w-full studio-slider" />
                                  </label>
                                  <label className="text-[9px] text-[#9BA1AD]">Y {point[1].toFixed(2)}
                                    <input type="range" min="0" max="1" step="0.005" value={point[1]} onChange={(event) => updateNode({ points: (active.points ?? []).map((item, index) => index === pointIndex ? [item[0], Number(event.target.value)] as [number,number] : item) })} className="w-full studio-slider" />
                                  </label>
                                </div>
                              ))}
                              {(active.primitive === 'polygon' || active.primitive === 'stroke') && (
                                <div className="flex gap-1">
                                  <button type="button" onClick={() => updateNode({ points: [...(active.points ?? []), active.center] })} className="rounded border border-[#466B92] px-2 py-1 text-[9px] text-[#C7E0FF]">Add Point</button>
                                  <button type="button" disabled={(active.points?.length ?? 0) <= (active.primitive === 'polygon' ? 3 : 2)} onClick={() => updateNode({ points: (active.points ?? []).slice(0, -1) })} className="rounded border border-[#704550] px-2 py-1 text-[9px] text-[#F0C4CE] disabled:opacity-40">Remove Point</button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        <p className="text-[9px] leading-relaxed text-[#8293AA]">Vector primitives and field nodes stay resolution-independent; the compositor samples them at the final frame size. Image-derived cavity, alpha and color analysis remain source-image operations.</p>
                      </div>

                      {mask.generator && mask.generator !== 'none' && (
                        <label className="block text-[10px] text-[#9BA1AD]">
                          Generator Strength · {Math.round(mask.generatorAmount ?? 65)}%
                          <input
                            aria-label="Procedural Mask Strength"
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            value={mask.generatorAmount ?? 65}
                            onChange={(e) => patchMask({ generatorAmount: Number(e.target.value) })}
                            className="w-full studio-slider"
                          />
                        </label>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => patchMask({ smooth: Math.min(40, (mask.smooth ?? 0) + 2) })} className="rounded border border-[#303744] bg-[#1A1D23] px-2 py-1.5 text-[10px] text-[#D5DAE3] hover:border-[#64748B]">Blur / Smooth</button>
                        <button type="button" onClick={() => patchMask({ sharpen: Math.min(100, (mask.sharpen ?? 0) + 20) })} className="rounded border border-[#303744] bg-[#1A1D23] px-2 py-1.5 text-[10px] text-[#D5DAE3] hover:border-[#64748B]">Sharpen Edge</button>
                        <button type="button" onClick={() => patchMask({ grow: Math.min(12, (mask.grow ?? 0) + 1) })} className="rounded border border-[#303744] bg-[#1A1D23] px-2 py-1.5 text-[10px] text-[#D5DAE3] hover:border-[#64748B]">Grow Mask</button>
                        <button type="button" onClick={() => patchMask({ grow: Math.max(-12, (mask.grow ?? 0) - 1) })} className="rounded border border-[#303744] bg-[#1A1D23] px-2 py-1.5 text-[10px] text-[#D5DAE3] hover:border-[#64748B]">Shrink Mask</button>
                        <button type="button" onClick={() => patchMask({ inverted: !mask.inverted })} className="rounded border border-[#303744] bg-[#1A1D23] px-2 py-1.5 text-[10px] text-[#D5DAE3] hover:border-[#64748B]">Invert Mask</button>
                        <button type="button" onClick={() => patchMask({ enabled: false, points: undefined, generator: 'none', vectorGraph: undefined, grow: 0, sharpen: 0, smooth: 0, inverted: false })} className="rounded border border-[#7F3B42]/60 bg-[#301C20] px-2 py-1.5 text-[10px] text-[#F2B8BE] hover:bg-[#482329]">Clear Mask</button>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="block text-[10px] text-[#9BA1AD]">
                          Grow / Shrink · {mask.grow ?? 0}px
                          <input aria-label="Mask Grow or Shrink" type="range" min={-12} max={12} step={1} value={mask.grow ?? 0} onChange={(e) => patchMask({ grow: Number(e.target.value) })} className="w-full studio-slider" />
                        </label>
                        <label className="block text-[10px] text-[#9BA1AD]">
                          Edge Sharpen · {mask.sharpen ?? 0}%
                          <input aria-label="Mask Edge Sharpen" type="range" min={0} max={100} step={1} value={mask.sharpen ?? 0} onChange={(e) => patchMask({ sharpen: Number(e.target.value) })} className="w-full studio-slider" />
                        </label>
                        <label className="block text-[10px] text-[#9BA1AD]">
                          Smooth · {mask.smooth ?? 0}px
                          <input aria-label="Mask Smooth" type="range" min={0} max={40} step={1} value={mask.smooth ?? 0} onChange={(e) => patchMask({ smooth: Number(e.target.value) })} className="w-full studio-slider" />
                        </label>
                      </div>
                      <p className="text-[9px] leading-relaxed text-[#788395]">
                        Mesh PolyGroup / Face Set, topology, backface, UV bitmap, polygon-fill and Color-ID tools are available in Scene 3D Studio. Color-ID needs baked vertex colors; 2D image generators are raster approximations, not geometry-aware sculpt masks.
                      </p>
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
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#E6E8EC]">
                Applied 2D Effects ({selectedClip.effects.length})
              </span>
              <span className="text-[10px] text-[#8D97A8]">{EFFECT_LIBRARY.length} 2D effects · {new Set(EFFECT_LIBRARY.map((effect) => effect.pluginId).filter(Boolean)).size} plug-in suites</span>
            </div>
            <label className="flex items-center gap-2 rounded-md border border-[#2B303A] bg-[#11151B] px-2 py-1.5">
              <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wide text-[#7E899A]">Library</span>
              <select aria-label="Effect library mode" value={effectMode}
                onChange={(event) => { setEffectMode(event.target.value as '2D' | '3D'); setEffectSearch(''); }}
                className="min-w-0 flex-1 bg-transparent text-[11px] font-semibold text-[#E6E8EC] outline-none">
                <option value="2D">All 2D Effects</option>
                <option value="3D">3D Scene Effects & Tools</option>
              </select>
            </label>
            <input
              type="search"
              aria-label={effectMode === '2D' ? 'Search 2D effects' : 'Search 3D effects and tools'}
              placeholder={effectMode === '2D' ? 'Search 2D effects, categories or tools…' : 'Search 3D tools and features…'}
              value={effectSearch}
              onChange={(event) => setEffectSearch(event.target.value)}
              className="w-full bg-[#11151B] border border-[#303744] rounded px-2.5 py-2 text-[11px] text-[#E6E8EC] placeholder:text-[#687181] focus:border-[#4B75B5] focus:outline-none"
            />
            {effectMode === '2D' ? (
              <>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Add Effect"
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      onAddEffect(selectedClip.id, e.target.value as EffectType);
                      setEffectSearch('');
                    }
                  }}
                  className="flex-1 min-w-0 bg-[#232730] hover:bg-[#2B303A] border border-[#323845] rounded px-2 py-1.5 text-[11px] font-medium text-[#E6E8EC] focus:outline-none cursor-pointer"
                >
                  <option value="">{availableEffects.length ? '+ Add matching effect' : 'No matching effects'}</option>
                  {[...new Set(availableEffects.map((fx) => fx.category))].map((category) => (
                    <optgroup key={category} label={`2D · ${category}`}>
                      {availableEffects.filter((fx) => fx.category === category).map((fx) => (
                        <option key={fx.type} value={fx.type}>2D · {fx.name}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
  
              <EffectTemplateShelf
                effects={selectedClip.effects}
                disabled={false}
                onApply={(effects, mode) => onApplyEffectStack(selectedClip.id, effects, mode)}
              />
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 rounded border border-[#34445A] bg-[#131D29] px-2.5 py-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#E4EDF8]">3D Scene Effects & Tools</div>
                    <p className="text-[9px] leading-4 text-[#94A6BC]">Scene geometry, materials, cameras, lighting and simulation controls.</p>
                  </div>
                  <button type="button" onClick={onOpen3DStudio} disabled={!onOpen3DStudio}
                    className="shrink-0 rounded bg-[#26384C] px-2 py-1 text-[9px] font-semibold text-[#BFD7F4] hover:bg-[#35506D] disabled:opacity-40">Open 3D</button>
                </div>
                {visibleThreeDEffectGroups.length === 0 ? (
                  <div className="rounded border border-[#2B303A] bg-[#14161A] p-3 text-[10px] text-[#8993A3]">No matching 3D tools.</div>
                ) : visibleThreeDEffectGroups.map((group) => (
                  <details key={group.category} className="overflow-hidden rounded border border-[#2B303A] bg-[#14161A]">
                    <summary className="cursor-pointer list-none bg-[#171C24] px-2.5 py-2 text-[10px] font-semibold uppercase tracking-wide text-[#AEBBCB] hover:bg-[#202833]">{group.category}<span className="float-right text-[#7E899A]">▾</span></summary>
                    <div className="divide-y divide-[#242831]">
                      {group.items.map((item) => (
                        <div key={item.name} className="flex items-start gap-2 px-2.5 py-1.5">
                          <span className={item.status === 'Available' ? 'mt-0.5 shrink-0 rounded bg-[#15372B] px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-wide text-[#9AE6C1]' : item.status === 'Limited' ? 'mt-0.5 shrink-0 rounded bg-[#3A3020] px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-wide text-[#F0D19A]' : 'mt-0.5 shrink-0 rounded bg-[#252A33] px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-wide text-[#9AA4B2]'}>
                            {item.status}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-[10px] font-medium text-[#E0E6EF]">{item.name}</div>
                            <p className="mt-0.5 text-[9px] leading-4 text-[#8491A3]">{item.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                ))}
                <div className="rounded border border-[#2B303A] bg-[#11151B] p-2.5 text-[9px] leading-4 text-[#7F8B9C]">
                  Implementation status is shown honestly. Items marked Not available are not active yet; open 3D Studio for the working scene editor.
                </div>
              </div>
            )}

            {selectedClip.effects.length === 0 ? (
              <div className="p-2.5 rounded bg-[#14161A] border border-[#242831] text-[11px] text-[#7E8594] flex items-center gap-2">
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Add from {EFFECT_LIBRARY.length} native and plug-in effects or Packs tab.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {selectedClip.effects.map((fx, effectIndex) => (
                  <div
                    key={fx.id}
                    className="rounded bg-[#14161A] border border-[#262B34] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#E6E8EC]">
                        {fx.name}
                      </span>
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

                    {fx.nativeOfxIdentifier && (
                      <div className="text-[9px] text-[#91A2B8]">Native OpenFX · per-frame render · RGBA8 · {fx.nativeOfxParameters?.length ?? 0} discovered parameters</div>
                    )}
                    {(fx.nativeOfxParameters ?? [])
                      .filter((parameter) => (parameter.dimension ?? parameter.defaultValues?.length ?? 1) > 1)
                      .map((parameter) => {
                        const dimension = Math.max(2, Math.min(4, parameter.dimension ?? parameter.defaultValues?.length ?? 2));
                        const defaults = parameter.defaultValues ?? Array.from({ length: dimension }, () => parameter.defaultValue);
                        const values = fx.nativeOfxVectorParams?.[parameter.id] ?? defaults;
                        const componentNames = dimension === 4 ? ['R', 'G', 'B', 'A'] : dimension === 3 ? ['X', 'Y', 'Z'] : ['X', 'Y'];
                        return (
                          <div key={parameter.id} className="space-y-1.5 rounded border border-[#283341] bg-[#111923] p-2">
                            <div className="text-[10px] font-semibold text-[#CDD8E8]">{parameter.label || parameter.id}</div>
                            <div className="grid grid-cols-2 gap-2">
                              {Array.from({ length: dimension }, (_, component) => (
                                <label key={component} className="flex items-center gap-1.5 text-[9px] text-[#8F9DB0]">
                                  <span className="w-3">{componentNames[component]}</span>
                                  <input
                                    type="number"
                                    min={parameter.min}
                                    max={parameter.max}
                                    step={parameter.step}
                                    value={Number((values[component] ?? defaults[component] ?? 0).toFixed(3))}
                                    aria-label={fx.name + ' ' + parameter.label + ' ' + componentNames[component]}
                                    onChange={(event) => {
                                      const next = Number(event.target.value);
                                      if (event.target.value !== '' && Number.isFinite(next)) {
                                        onUpdateNativeOfxVectorParam(
                                          selectedClip.id,
                                          fx.id,
                                          parameter.id,
                                          component,
                                          Math.max(parameter.min, Math.min(parameter.max, next))
                                        );
                                      }
                                    }}
                                    className="min-w-0 w-full rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#E0E6F0] focus:border-[#4B75B5] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    title={'Reset ' + parameter.label + ' ' + componentNames[component]}
                                    aria-label={'Reset ' + parameter.label + ' ' + componentNames[component]}
                                    onClick={() => onUpdateNativeOfxVectorParam(
                                      selectedClip.id,
                                      fx.id,
                                      parameter.id,
                                      component,
                                      defaults[component] ?? parameter.defaultValue
                                    )}
                                    className="rounded p-1 text-[#697486] hover:bg-[#252C37] hover:text-[#FBBF24]"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                </label>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    {Object.entries(fx.params).map(([key]) => {
                      const nativeParameter = fx.nativeOfxParameters?.find((parameter) => parameter.id === key);
                      const range = nativeParameter
                        ? { min: nativeParameter.min, max: nativeParameter.max, step: nativeParameter.step }
                        : getParamRange(fx.type, key);
                      const value = evaluateEffectParamValue(fx, key, localTime);
                      const keyframes = fx.keyframes?.[key] ?? [];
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
                              <button type="button"
                                onClick={() => onToggleEffectParamKeyframeAtPlayhead(selectedClip.id, fx.id, key)}
                                title={`Add or remove ${key} keyframe at playhead`}
                                aria-label={`Add or remove ${fx.name} ${key} keyframe`}
                                className={hasKeyframeHere ? 'text-[#F59E0B]' : 'text-[#687181] hover:text-white'}>
                                <Diamond className={`w-3 h-3 ${hasKeyframeHere ? 'fill-current' : ''}`} />
                              </button>
                              <span className="text-[#9BA1AD] capitalize truncate">{nativeParameter?.label || key}</span>
                              {keyframingActive && <span className="text-[9px] text-[#8B5CF6]">{keyframes.length} KF</span>}
                            </div>
                            <div className="flex items-center gap-1">
                              <input type="number" aria-label={`${fx.name} ${key} numeric value`}
                                min={range.min} max={range.max} step={range.step}
                                value={Number(value.toFixed(2))}
                                onChange={(event) => {
                                  const next = Number(event.target.value);
                                  if (event.target.value !== '' && Number.isFinite(next)) {
                                    onUpdateEffectParam(selectedClip.id, fx.id, key, Math.max(range.min, Math.min(range.max, next)));
                                  }
                                }}
                                className="w-[68px] rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 text-right font-mono-tabular text-[10px] text-[#E0E6F0] focus:border-[#4B75B5] focus:outline-none" />
                              <button type="button"
                                onClick={() => onResetEffectParam(selectedClip.id, fx.id, key)}
                                title={`Reset ${key} to default`} aria-label={`Reset ${fx.name} ${key}`}
                                className="rounded p-1 text-[#697486] hover:bg-[#252C37] hover:text-[#FBBF24]">
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                          <input type="range" aria-label={`${fx.name} ${key}`}
                            min={range.min} max={range.max} step={range.step}
                            value={Math.min(range.max, Math.max(range.min, value))}
                            onChange={(e) => onUpdateEffectParam(selectedClip.id, fx.id, key, Number(e.target.value))}
                            className="w-full studio-slider" />
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

function getParamRange(
  type: EffectType,
  key: string
): { min: number; max: number; step: number } {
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
    chromakey: { hueTarget: { min: 0, max: 360, step: 1 }, tolerance: { min: 0, max: 180, step: 0.1 }, softness: { min: 0, max: 100, step: 0.1 } },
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
  return registeredRange ?? ranges[type]?.[key] ?? { min: 0, max: 100, step: 0.1 };
}
