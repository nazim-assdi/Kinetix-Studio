import React from 'react';
import { Eraser, Sparkles } from 'lucide-react';
import type { ContentAwareFillSettings, TimelineClip } from '../types/editor';

interface ContentAwareFillPanelProps {
  selectedClip: TimelineClip | null;
  onUpdate: (clipId: string, settings: ContentAwareFillSettings) => void;
}

const DEFAULT_FILL: ContentAwareFillSettings = {
  enabled: false,
  x: 50,
  y: 50,
  width: 16,
  height: 20,
  feather: 8,
  quality: 'standard',
  followMotionTrack: false,
};

export const ContentAwareFillPanel: React.FC<ContentAwareFillPanelProps> = ({ selectedClip, onUpdate }) => {
  if (!selectedClip || !['video', 'image', 'precomp'].includes(selectedClip.kind)) {
    return <div className="space-y-2 p-3 text-center">
      <Eraser className="mx-auto h-7 w-7 text-[#64748B]" />
      <p className="text-xs font-semibold text-[#D7DEE9]">Select a video or image layer</p>
      <p className="text-[10px] leading-4 text-[#8492A6]">Object removal is applied to the selected layer's source pixels.</p>
    </div>;
  }

  const config = { ...DEFAULT_FILL, ...(selectedClip.contentAwareFill ?? {}) };
  const patch = (next: Partial<ContentAwareFillSettings>) => onUpdate(selectedClip.id, { ...config, ...next });
  const control = (label: string, key: 'x' | 'y' | 'width' | 'height' | 'feather', min: number, max: number) => (
    <label className="block space-y-1">
      <span className="flex justify-between text-[10px] text-[#AAB6C7]"><span>{label}</span><span className="font-mono text-[#93C5FD]">{config[key]}%</span></span>
      <input aria-label={label} type="range" min={min} max={max} value={config[key]} onChange={(event) => patch({ [key]: Number(event.target.value) })} className="w-full accent-[#60A5FA]" />
    </label>
  );

  return <div className="space-y-3 p-2" data-testid="content-aware-fill-panel">
    <div className="flex items-center gap-2">
      <Eraser className="h-4 w-4 text-[#F0ABFC]" />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-[#E8EAF0]">Content-Aware Fill</div>
        <div className="text-[9px] text-[#8D98A9]">Region inpaint · source-space preview & export</div>
      </div>
      <button type="button" aria-pressed={config.enabled} onClick={() => patch({ enabled: !config.enabled })}
        className={`rounded px-2.5 py-1.5 text-[10px] font-semibold ${config.enabled ? 'bg-[#145B50] text-[#A7F3D0]' : 'bg-[#263243] text-[#B8C7D9]'}`}>
        {config.enabled ? 'Enabled' : 'Enable Fill'}
      </button>
    </div>
    <div className="rounded border border-[#29394C] bg-[#121923] p-2.5 space-y-2.5">
      {control('Region Center X', 'x', 0, 100)}
      {control('Region Center Y', 'y', 0, 100)}
      <div className="grid grid-cols-2 gap-3">
        {control('Region Width', 'width', 1, 80)}
        {control('Region Height', 'height', 1, 80)}
      </div>
      {control('Edge Feather', 'feather', 0, 80)}
      <label className="block space-y-1">
        <span className="text-[10px] text-[#AAB6C7]">Processing Quality</span>
        <select aria-label="Content-aware fill quality" value={config.quality} onChange={(event) => patch({ quality: event.target.value as ContentAwareFillSettings['quality'] })}
          className="w-full rounded border border-[#303A49] bg-[#0D131C] px-2 py-1.5 text-[10px] text-white">
          <option value="fast">Fast · lightweight preview</option>
          <option value="standard">Standard · balanced</option>
          <option value="high">High · slower, larger sample</option>
        </select>
      </label>
      <label className="flex items-start gap-2 rounded bg-[#0D131C] p-2">
        <input type="checkbox" checked={Boolean(config.followMotionTrack)} disabled={!selectedClip.trackData?.points.length}
          onChange={(event) => patch({ followMotionTrack: event.target.checked })} className="mt-0.5 accent-[#60A5FA]" />
        <span><span className="block text-[10px] font-medium text-[#D6E2F2]">Follow 2D Motion Track</span><span className="block text-[9px] text-[#75869B]">Moves the fill region with the tracked point. Track this object first.</span></span>
      </label>
    </div>
    <div className="flex items-start gap-2 rounded border border-[#3B3151] bg-[#1B1725] p-2 text-[9px] leading-4 text-[#C9B8E9]">
      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      This is a spatial, CPU-based inpaint pass. It works best on small removals with similar nearby texture; it is not a temporal AI fill model and may soften detailed patterns.
    </div>
  </div>;
};
