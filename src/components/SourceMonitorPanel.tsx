import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Film, Image as ImageIcon, Music, Plus, Scissors } from 'lucide-react';
import type { ProjectAsset } from '../types/editor';

interface SourceMonitorPanelProps {
  assets: ProjectAsset[];
  fps: number;
  onInsertAssetRange: (asset: ProjectAsset, sourceIn: number, duration: number) => void;
}

export const SourceMonitorPanel: React.FC<SourceMonitorPanelProps> = ({ assets, fps, onInsertAssetRange }) => {
  const [assetId, setAssetId] = useState<string | null>(assets[0]?.id ?? null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [inPoint, setInPoint] = useState(0);
  const [outPoint, setOutPoint] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const selectedAsset = useMemo(() => assets.find((asset) => asset.id === assetId) ?? assets[0] ?? null, [assets, assetId]);

  useEffect(() => {
    if (!selectedAsset) {
      setDuration(0); setCurrentTime(0); setInPoint(0); setOutPoint(0);
      return;
    }
    const fallbackDuration = Math.max(0, selectedAsset.duration || 0);
    setDuration(fallbackDuration);
    setCurrentTime(0);
    setInPoint(0);
    setOutPoint(fallbackDuration);
  }, [selectedAsset?.id]);

  useEffect(() => {
    if (assets.length && !assets.some((asset) => asset.id === assetId)) setAssetId(assets[0].id);
  }, [assets, assetId]);

  const step = 1 / Math.max(1, fps);
  const setMarkIn = () => {
    const time = videoRef.current?.currentTime ?? audioRef.current?.currentTime ?? currentTime;
    setInPoint(Math.max(0, Math.min(time, Math.max(0, outPoint - step))));
  };
  const setMarkOut = () => {
    const time = videoRef.current?.currentTime ?? audioRef.current?.currentTime ?? currentTime;
    setOutPoint(Math.max(inPoint + step, Math.min(duration || time, time)));
  };
  const handleMetadata = (event: React.SyntheticEvent<HTMLVideoElement | HTMLAudioElement>) => {
    const mediaDuration = event.currentTarget.duration;
    if (!Number.isFinite(mediaDuration) || mediaDuration <= 0) return;
    setDuration(mediaDuration);
    setOutPoint((previous) => previous <= 0 || previous > mediaDuration ? mediaDuration : previous);
  };
  const supportsTimecode = selectedAsset?.kind === 'video' || selectedAsset?.kind === 'audio';
  const canInsert = Boolean(selectedAsset && selectedAsset.src && outPoint > inPoint &&
    (selectedAsset.kind === 'video' || selectedAsset.kind === 'audio' || selectedAsset.kind === 'image'));

  if (!selectedAsset) return <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 text-center text-xs text-[#8D95A5]">
    <Film className="h-8 w-8 text-[#465266]" /><span>Import media into the Project bin to preview it here</span>
  </div>;

  return <div className="flex h-full min-h-0 flex-col gap-2 p-2.5">
    <div className="flex items-center gap-2">
      <label className="min-w-0 flex-1">
        <span className="mb-1 block text-[9px] font-semibold uppercase tracking-wider text-[#8290A4]">Source Clip</span>
        <select aria-label="Choose source clip" value={selectedAsset.id} onChange={(event) => setAssetId(event.target.value)}
          className="w-full rounded border border-[#303A49] bg-[#10151D] px-2 py-1.5 text-[11px] text-white">
          {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name} · {asset.kind}</option>)}
        </select>
      </label>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-[#303A49] bg-[#151C27] text-[#8DBBFA]">
        {selectedAsset.kind === 'video' ? <Film className="h-4 w-4" /> : selectedAsset.kind === 'audio' ? <Music className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
      </div>
    </div>
    <div className="flex min-h-[110px] flex-1 items-center justify-center overflow-hidden rounded-lg border border-[#303744] bg-black">
      {selectedAsset.kind === 'video' && selectedAsset.src ? <video key={selectedAsset.id} ref={videoRef} src={selectedAsset.src} controls preload="metadata"
        onLoadedMetadata={handleMetadata} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} className="max-h-full max-w-full" /> :
       selectedAsset.kind === 'audio' && selectedAsset.src ? <div className="w-full p-4 text-center">
        <Music className="mx-auto mb-3 h-9 w-9 text-[#42C6B6]" />
        <audio key={selectedAsset.id} ref={audioRef} src={selectedAsset.src} controls preload="metadata"
          onLoadedMetadata={handleMetadata} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} className="w-full" />
       </div> :
       selectedAsset.kind === 'image' && (selectedAsset.src || selectedAsset.thumbnail) ? <img src={selectedAsset.src ?? selectedAsset.thumbnail} alt={selectedAsset.name} className="max-h-full max-w-full object-contain" /> :
       <div className="p-4 text-center text-[11px] text-[#7F8A9B]">{selectedAsset.src ? 'This asset type cannot be previewed in the Source Monitor yet.' : 'This asset has no source media attached.'}</div>}
    </div>
    <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-[#9CA9BA]">
      <span>PLAYHEAD {currentTime.toFixed(3)}s</span><span>DURATION {duration.toFixed(3)}s</span>
    </div>
    {supportsTimecode && <input aria-label="Source playback position" type="range" min={0} max={Math.max(duration, 0.001)} step={step}
      value={Math.min(currentTime, duration)} onChange={(event) => { const next = Number(event.target.value); setCurrentTime(next); if (videoRef.current) videoRef.current.currentTime = next; else if (audioRef.current) audioRef.current.currentTime = next; }}
      className="w-full accent-[#60A5FA]" />}
    <div className="grid grid-cols-2 gap-2">
      <label className="rounded border border-[#2B303A] bg-[#11161E] px-2 py-1.5">
        <span className="block text-[9px] uppercase tracking-wider text-[#7F8FA4]">In Point (s)</span>
        <input type="number" min={0} max={Math.max(0, outPoint - step)} step={step} value={Number(inPoint.toFixed(3))}
          onChange={(event) => setInPoint(Math.max(0, Math.min(Number(event.target.value) || 0, outPoint - step)))}
          className="mt-1 w-full bg-transparent font-mono text-xs text-white outline-none" />
      </label>
      <label className="rounded border border-[#2B303A] bg-[#11161E] px-2 py-1.5">
        <span className="block text-[9px] uppercase tracking-wider text-[#7F8FA4]">Out Point (s)</span>
        <input type="number" min={inPoint + step} max={duration || selectedAsset.duration} step={step} value={Number(outPoint.toFixed(3))}
          onChange={(event) => setOutPoint(Math.max(inPoint + step, Math.min(Number(event.target.value) || 0, duration || selectedAsset.duration)))}
          className="mt-1 w-full bg-transparent font-mono text-xs text-white outline-none" />
      </label>
    </div>
    <div className="flex gap-1.5">
      <button type="button" disabled={!supportsTimecode} onClick={setMarkIn} className="flex flex-1 items-center justify-center gap-1 rounded border border-[#35527B] bg-[#1B2B42] px-2 py-1.5 text-[10px] font-semibold text-[#C5DDFF] hover:bg-[#243E60] disabled:opacity-40"><Scissors className="h-3 w-3" /> Mark In</button>
      <button type="button" disabled={!supportsTimecode} onClick={setMarkOut} className="flex flex-1 items-center justify-center gap-1 rounded border border-[#35527B] bg-[#1B2B42] px-2 py-1.5 text-[10px] font-semibold text-[#C5DDFF] hover:bg-[#243E60] disabled:opacity-40"><Scissors className="h-3 w-3" /> Mark Out</button>
    </div>
    <button type="button" disabled={!canInsert} onClick={() => onInsertAssetRange(selectedAsset, inPoint, outPoint - inPoint)}
      className="flex w-full items-center justify-center gap-2 rounded bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40">
      <Plus className="h-3.5 w-3.5" /> Insert In–Out to Timeline
    </button>
  </div>;
};
