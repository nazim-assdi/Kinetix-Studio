import type { MotionPresetItem, TimelineClip, CatalogAssetTemplate } from '../types/editor';
import { renderProceduralTextureDataUrl } from '../data/textureLibrary';
import { renderGraphicSvgDataUrl } from '../data/graphicAssetLibrary';
import { createEffectInstance } from './timelineOps';
import { buildCatalogColorGrade } from './catalogVariants';
import { DAVINCI_LUTS } from '../data/megaCatalog';

interface CatalogPreviewOptions {
  trackId: string;
  start: number;
  includeGenericDemo?: boolean;
}

/** Builds disposable timeline clips used only by the Program Monitor preview. */
export function createCatalogPreviewClips(
  item: MotionPresetItem,
  options: CatalogPreviewOptions,
): TimelineClip[] {
  const start = Number.isFinite(options.start) ? Math.max(0, options.start) : 0;
  const makeClip = (
    kind: TimelineClip['kind'],
    name: string,
    index: number,
    duration: number,
    transform: TimelineClip['transform'],
    extra: Partial<TimelineClip> = {},
  ): TimelineClip => ({
    id: 'n_motion_preview_' + item.id + '_' + index,
    assetId: 'n_motion_preview_asset_' + item.id + '_' + index,
    trackId: options.trackId,
    name,
    kind,
    start,
    duration: Math.max(0.05, duration),
    sourceIn: 0,
    is3D: kind === 'camera' || kind === 'light',
    blendMode: 'normal',
    transform,
    keyframes: {},
    effects: [],
    colorLabel: '#60A5FA',
    volume: 100,
    fadeIn: 0,
    fadeOut: 0,
    ...extra,
  });

  const templates: CatalogAssetTemplate[] = item.assetTemplates?.length
    ? item.assetTemplates
    : item.assetTemplate ? [item.assetTemplate] : [];
  if (templates.length) {
    return templates.map((template, index) => {
      const offset = template.offset ?? {};
      const transform: TimelineClip['transform'] = {
        x: offset.x ?? 0,
        y: offset.y ?? 0,
        z: 0,
        scale: offset.scale ?? 100,
        rotation: offset.rotation ?? 0,
        rotationX: 0,
        rotationY: 0,
        opacity: offset.opacity ?? 100,
      };
      return makeClip(
        template.kind,
        template.defaultText?.text || (item.name + ' · Layer ' + (index + 1)),
        index,
        template.duration ?? 6,
        transform,
        {
          textProps: template.defaultText ? { ...template.defaultText } : undefined,
          shapeProps: template.defaultShape ? { ...template.defaultShape } : undefined,
          solidProps: template.defaultSolid ? { ...template.defaultSolid } : undefined,
          pathProps: template.defaultPath ? { ...template.defaultPath } : undefined,
          particleProps: template.defaultParticles ? { ...template.defaultParticles } : undefined,
          visualizerProps: template.defaultVisualizer ? { ...template.defaultVisualizer } : undefined,
          captionProps: template.defaultCaption ? {
            ...template.defaultCaption,
            cues: template.defaultCaption.cues.map((cue) => ({ ...cue })),
          } : undefined,
        },
      );
    });
  }

  if (item.iconPresetId || item.pngAssetPresetId) {
    const kind = item.iconPresetId ? 'icon' : 'png';
    const presetId = item.iconPresetId ?? item.pngAssetPresetId!;
    const color = /^#[0-9a-f]{6}$/i.test(item.accentColor) ? item.accentColor.toUpperCase() : '#5B8DEF';
    const src = renderGraphicSvgDataUrl(presetId, kind, color);
    if (src) return [makeClip(
      'image',
      'N Motion Preview · ' + item.name,
      0,
      6,
      { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      { src, graphicAssetPresetId: presetId, graphicAssetKind: kind, graphicAssetColor: color },
    )];
  }

  if (item.texturePresetId) {
    const src = renderProceduralTextureDataUrl(item.texturePresetId, 512);
    if (src) return [makeClip(
      'image',
      'N Motion Preview · ' + item.name,
      0,
      6,
      { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      { src },
    )];
  }

  if (options.includeGenericDemo && item.category === 'Animation') {
    return [makeClip(
      'text',
      'N Motion Demo · ' + item.name,
      0,
      4,
      { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        textProps: {
          text: 'N MOTION',
          fontSize: 92,
          color: '#EAF4FF',
          fontWeight: 800,
          letterSpacing: 10,
          align: 'center',
        },
      },
    )];
  }

  if (options.includeGenericDemo && item.category === 'Effects' && item.effectType) {
    const effect = createEffectInstance(item.effectType);
    effect.name = item.name;
    effect.params = { ...effect.params, ...(item.effectParams ?? {}) };
    return [makeClip(
      'text',
      'N Motion Demo · ' + item.name,
      0,
      4,
      { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        textProps: {
          text: 'N MOTION FX',
          fontSize: 82,
          color: '#8BE9FD',
          fontWeight: 800,
          letterSpacing: 6,
          align: 'center',
        },
        effects: [effect],
      },
    )];
  }

  if (options.includeGenericDemo && item.category === 'Color LUT' && item.lutName) {
    const lut = DAVINCI_LUTS.find((entry) => entry.name === item.lutName);
    if (lut) return [makeClip(
      'text',
      'N Motion Demo · ' + item.name,
      0,
      4,
      { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        textProps: {
          text: 'N MOTION LOOK',
          fontSize: 76,
          color: '#F4E9D7',
          fontWeight: 800,
          letterSpacing: 5,
          align: 'center',
        },
        colorGrade: buildCatalogColorGrade(item, lut.grade),
      },
    )];
  }

  if (item.id === 'lower_third_pack') {
    return [makeClip(
      'text',
      'N Motion Preview · Broadcast Lower-Third',
      0,
      4,
      { x: -260, y: 210, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        textProps: {
          text: 'CREATIVE DIRECTOR · REEL',
          fontSize: 28,
          color: '#F8FAFC',
          fontWeight: 600,
          letterSpacing: 6,
          align: 'left',
          backgroundColor: 'rgba(30, 58, 138, 0.85)',
        },
      },
    )];
  }

  if (item.id === 'cyber_neon_title') {
    return [makeClip(
      'text',
      'N Motion Preview · Cyber Neon Title',
      0,
      4,
      { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        textProps: {
          text: 'KINETIX',
          fontSize: 92,
          color: '#67E8F9',
          fontWeight: 800,
          letterSpacing: 12,
          align: 'center',
        },
      },
    )];
  }

  if (item.id === 'hud_callout_pack') {
    return [makeClip(
      'shape',
      'N Motion Preview · HUD Telemetry Reticle',
      0,
      6,
      { x: 260, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        is3D: true,
        shapeProps: {
          shapeType: 'ellipse',
          width: 300,
          height: 300,
          fillColor: 'rgba(20, 184, 166, 0.06)',
          strokeColor: '#14B8A6',
          strokeWidth: 4,
          cornerRadius: 0,
          sides: 8,
        },
      },
    )];
  }

  if (item.id === 'camera_3d_push') {
    return [makeClip(
      'camera',
      'N Motion Preview · 3D Dolly Camera',
      0,
      5,
      { x: 0, y: 0, z: -120, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        cameraProps: {
          fov: 50,
          focalLength: 35,
          lookAtX: 0,
          lookAtY: 0,
          lookAtZ: 0,
          depthOfField: false,
          aperture: 2.8,
        },
        keyframes: {
          z: [
            { id: 'n_motion_preview_camera_in', time: 0, value: -120, easing: 'ease-out' },
            { id: 'n_motion_preview_camera_out', time: 4.5, value: 90, easing: 'linear' },
          ],
        },
      },
    )];
  }

  if (item.id === 'three_point_light') {
    const rig = [
      { name: 'Key Light · Warm', x: -320, y: -180, z: 240, color: '#FFE0B2', intensity: 150 },
      { name: 'Fill Light · Cool', x: 320, y: -80, z: 140, color: '#9BCBFF', intensity: 78 },
      { name: 'Rim Light · Cyan', x: 0, y: 280, z: -220, color: '#75E7FF', intensity: 132 },
    ];
    return rig.map((light, index) => makeClip(
      'light',
      'N Motion Preview · ' + light.name,
      index,
      6,
      { x: light.x, y: light.y, z: light.z, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
      {
        lightProps: {
          lightType: 'spot',
          color: light.color,
          intensity: light.intensity,
          coneAngle: 70,
          falloff: 45,
          castShadows: true,
        },
      },
    ));
  }

  return [];
}
