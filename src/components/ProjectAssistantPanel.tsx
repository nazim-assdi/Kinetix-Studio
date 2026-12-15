import React, { useMemo } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Captions, Film, Layers3, Sparkles, FolderCheck, AudioLines } from 'lucide-react';
import type { ProjectAsset, TimelineClip, TimelineTrack } from '../types/editor';
import { analyzeKinetixProject } from '../engine/projectAssistant';

interface Props {
  projectName: string; assets: ProjectAsset[]; clips: TimelineClip[]; tracks: TimelineTrack[];
  fps: number; sequenceWidth: number; sequenceHeight: number; proxySupported: boolean;
  proxyProgress: Record<string, number>; onGenerateProxy: (asset: ProjectAsset) => void;
  onChangeTab: (tab: 'bin' | 'captions') => void;
  onAssetSelectionChange: (ids: string[]) => void; onSetPrompt: (prompt: string) => void;
}
const formatDuration = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};
export const ProjectAssistantPanel: React.FC<Props> = (props) => {
  const { projectName, assets, clips, tracks, fps, sequenceWidth, sequenceHeight,
    proxySupported, proxyProgress, onGenerateProxy, onChangeTab, onAssetSelectionChange, onSetPrompt } = props;
  const report = useMemo(() => analyzeKinetixProject({ assets, clips, tracks, fps, sequenceWidth, sequenceHeight }),
    [assets, clips, tracks, fps, sequenceWidth, sequenceHeight]);
  return (
    <section className="overflow-hidden rounded-xl border border-[#35455A] bg-gradient-to-b from-[#182332] to-[#121923] shadow-[0_8px_24px_rgba(0,0,0,0.2)]">
      <div className="flex items-center justify-between gap-2 border-b border-[#2B3A4D] px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#3C6389] bg-[#1D3854] text-[#9FCBFA]"><Sparkles className="h-4 w-4" /></div>
          <div className="min-w-0"><div className="text-[11px] font-bold text-[#E7F0FB]">AI Project Assistant</div><div className="truncate text-[9px] text-[#8FA3B9]">{projectName || 'Untitled project'} · Live project scan</div></div>
        </div>
        <span className="shrink-0 rounded-full border border-[#286B61] bg-[#102B27] px-2 py-1 text-[8px] font-semibold tracking-wide text-[#8DE2D0]">LOCAL SCAN</span>
      </div>
      <div className="space-y-3 p-3">
        <div className="grid grid-cols-4 gap-1.5">
          {[
            { label: 'MEDIA', value: report.assetCount, icon: <Film className="h-3 w-3" /> },
            { label: 'CLIPS', value: report.clipCount, icon: <Layers3 className="h-3 w-3" /> },
            { label: 'TRACKS', value: report.activeTracks + '/' + report.trackCount, icon: <AudioLines className="h-3 w-3" /> },
            { label: 'DURATION', value: formatDuration(report.timelineDuration), icon: <FolderCheck className="h-3 w-3" /> },
          ].map((metric) => <div key={metric.label} className="min-w-0 rounded-lg border border-[#29384A] bg-[#111923] px-2 py-2">
            <div className="flex items-center gap-1 text-[8px] font-semibold text-[#8196AE]">{metric.icon}{metric.label}</div>
            <div className="mt-1 truncate text-[13px] font-bold tabular-nums text-[#E1ECF8]">{metric.value}</div>
          </div>)}
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2"><div className="text-[10px] font-semibold text-[#D9E5F3]">Project health</div><span className="text-[8px] text-[#8193A8]">{report.findings.length} findings</span></div>
          <div className="space-y-1.5">
            {report.findings.map((finding) => {
              const Icon = finding.severity === 'warning' ? AlertTriangle : finding.severity === 'success' ? CheckCircle2 : ArrowRight;
              const tone = finding.severity === 'warning' ? 'border-[#654D32] bg-[#261F17] text-[#F2C58C]' : finding.severity === 'success' ? 'border-[#27574D] bg-[#14251F] text-[#9DE1CD]' : 'border-[#344459] bg-[#151E2A] text-[#B8C9DC]';
              return <div key={finding.id} className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 ${tone}`}>
                <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" /><div className="min-w-0"><div className="text-[9px] font-semibold">{finding.title}</div><div className="mt-0.5 text-[9px] leading-relaxed opacity-80">{finding.detail}</div></div>
              </div>;
            })}
          </div>
        </div>
        <div>
          <div className="mb-1.5 text-[10px] font-semibold text-[#D9E5F3]">Recommended next steps</div>
          <div className="space-y-1.5">
            {report.unusedAssets.length > 0 && <div className="flex items-center justify-between gap-2 rounded-lg border border-[#2D3B4D] bg-[#111923] px-2.5 py-2">
              <div className="min-w-0"><div className="text-[9px] font-semibold text-[#DDE8F5]">Review unused media</div><div className="text-[8px] text-[#8296AC]">{report.unusedAssets.length} item(s) not on the timeline</div></div>
              <button type="button" onClick={() => { onAssetSelectionChange(report.unusedAssets.map((asset) => asset.id)); onChangeTab('bin'); }} className="shrink-0 rounded-md border border-[#3C6288] bg-[#1A344F] px-2 py-1.5 text-[8px] font-semibold text-[#C4DFFF] hover:bg-[#254767]">Select assets</button>
            </div>}
            {proxySupported && report.proxyCandidates.slice(0, 4).map((asset) => {
              const progress = proxyProgress[asset.id] ?? 0;
              return <div key={asset.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#2D3B4D] bg-[#111923] px-2.5 py-2">
                <div className="min-w-0"><div className="truncate text-[9px] font-semibold text-[#DDE8F5]">{asset.name}</div><div className="text-[8px] text-[#8296AC]">{progress > 0 && progress < 100 ? `Generating proxy · ${Math.round(progress)}%` : 'Large / high-resolution source · proxy recommended'}</div></div>
                <button type="button" disabled={(progress > 0 && progress < 100) || progress >= 100} onClick={() => onGenerateProxy(asset)} className="shrink-0 rounded-md border border-[#3C6288] bg-[#1A344F] px-2 py-1.5 text-[8px] font-semibold text-[#C4DFFF] hover:bg-[#254767] disabled:opacity-50">{progress > 0 && progress < 100 ? `${Math.round(progress)}%` : progress >= 100 ? 'Ready' : 'Create proxy'}</button>
              </div>;
            })}
            {(report.videoClips > 0 || report.audioClips > 0) && <div className="flex items-center justify-between gap-2 rounded-lg border border-[#2D3B4D] bg-[#111923] px-2.5 py-2">
              <div className="min-w-0"><div className="text-[9px] font-semibold text-[#DDE8F5]">Transcript &amp; captions</div><div className="text-[8px] text-[#8296AC]">{report.captionCueCount > 0 ? `${report.captionCueCount} caption cues · Paper Edit ready` : 'Transcribe locally or import an SRT'}</div></div>
              <button type="button" onClick={() => onChangeTab('captions')} className="shrink-0 rounded-md border border-[#3C6288] bg-[#1A344F] px-2 py-1.5 text-[8px] font-semibold text-[#C4DFFF] hover:bg-[#254767]">Open <Captions className="ml-1 inline h-3 w-3" /></button>
            </div>}
          </div>
        </div>
        <div className="border-t border-[#2B3A4D] pt-2">
          <div className="mb-1.5 text-[10px] font-semibold text-[#D9E5F3]">Ask the local assistant</div>
          <div className="grid grid-cols-1 gap-1">
            {[
              ['Project priorities', 'Analyze this project and give me the three highest-priority editing recommendations. Do not change anything.'],
              ['Timeline review', 'Review the timeline structure and explain what I should improve. Do not change anything.'],
              ['Selected clip review', 'Review the selected clip and suggest suitable color, motion and audio improvements. Do not change anything.'],
            ].map(([label, prompt]) => <button key={label} type="button" onClick={() => onSetPrompt(prompt)}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-[#29384A] bg-[#111923] px-2.5 py-2 text-left text-[8px] leading-relaxed text-[#B8C9DC] hover:border-[#42658C] hover:bg-[#192638]">
              <span>{label}</span><ArrowRight className="h-3 w-3 shrink-0 text-[#7DA5CE]" />
            </button>)}
          </div>
        </div>
      </div>
    </section>
  );
};
