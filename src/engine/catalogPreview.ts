import type { MotionPresetItem, TimelineClip, CatalogAssetTemplate } from '../types/editor';

interface CatalogPreviewOptions {
  trackId: string;
  start: number;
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
