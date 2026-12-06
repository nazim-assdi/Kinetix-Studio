import React, { useMemo, useState } from 'react';
import { Captions, Plus, Trash2, Download, Sparkles, Wand2, Loader2 } from 'lucide-react';
import { CaptionCue, TimelineClip } from '../types/editor';
import { generateSrtSubtitles } from '../engine/scopes';
import { RgbColorControl } from './RgbColorControl';

interface CaptionsPanelProps {
  allClips: TimelineClip[];
  selectedClip: TimelineClip | null;
  playheadTime: number;
  onCreateCaptionClip: () => void;
  onUpdateCaptions: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['captionProps']>>
  ) => void;
}

export const CaptionsPanel: React.FC<CaptionsPanelProps> = ({
  allClips,
  selectedClip,
  playheadTime,
  onCreateCaptionClip,
  onUpdateCaptions,
}) => {
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionMessage, setTranscriptionMessage] = useState('');
  const [transcriptionError, setTranscriptionError] = useState('');
  const [sourceMediaId, setSourceMediaId] = useState('');
  const mediaClips = useMemo(() => allClips.filter((clip) =>
    (clip.kind === 'video' || clip.kind === 'audio') && Boolean(clip.src)
  ), [allClips]);
  const selectedMedia = mediaClips.find((clip) => clip.id === sourceMediaId) ??
    ((selectedClip?.kind === 'video' || selectedClip?.kind === 'audio') && selectedClip.src ? selectedClip : mediaClips[0]) ?? null;

  const captionClip =
    (selectedClip?.kind === 'caption' ? selectedClip : null) ??
    allClips.find((c) => c.kind === 'caption') ??
    null;

  if (!captionClip || !captionClip.captionProps) {
    return (
      <div className="p-3 space-y-3" data-testid="captions-empty-panel">
        <div className="flex items-center gap-1.5">
          <Captions className="w-4 h-4 text-[#3B82F6]" />
          <span className="text-xs font-semibold text-[#E6E8EC]">
            Subtitles &amp; Broadcast Captions
          </span>
        </div>
        <p className="text-[11px] text-[#7E8594] leading-relaxed">
          Create a Premiere-style synced caption track with live burn-in styling
          and one-click `.srt` subtitle export.
        </p>
        <button
          type="button"
          onClick={onCreateCaptionClip}
          className="w-full py-2 px-3 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-semibold text-white flex items-center justify-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create Captions Track</span>
        </button>
      </div>
    );
  }

  const cp = captionClip.captionProps;

  const handleAutomaticTranscription = async () => {
    if (!selectedMedia?.src || transcribing) return;
    setTranscribing(true);
    setTranscriptionError('');
    setTranscriptionMessage('');
    try {
      const mediaResponse = await fetch(selectedMedia.src);
      if (!mediaResponse.ok) throw new Error('Could not read the selected media file.');
      const mediaBlob = await mediaResponse.blob();
      if (!mediaBlob.size) throw new Error('The selected media file is empty.');
      if (mediaBlob.size > 16 * 1024 * 1024) {
        throw new Error('Automatic captions currently accept media files up to 16 MB. Use a shorter or compressed clip.');
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not prepare the media file for transcription.'));
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Unsupported media data.'));
        reader.readAsDataURL(mediaBlob);
      });
      const mediaBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      let geminiKey = '';
      try { geminiKey = window.sessionStorage.getItem('kinetix_gemini_api_key') ?? ''; } catch { /* Desktop uses its protected server-side key. */ }
      const response = await fetch('/api/transcribe-captions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(geminiKey ? { 'x-kinetix-gemini-key': geminiKey } : {}),
        },
        body: JSON.stringify({ mediaBase64 }),
      });
      const payload = await response.json() as {
        cues?: Array<{ id: string; start: number; end: number; text: string }>;
        error?: string;
        truncatedToSeconds?: number;
      };
      if (!response.ok) throw new Error(payload.error || 'Caption transcription failed.');
      const generated = (payload.cues ?? []).map((cue, index) => ({
        id: 'ai_caption_' + Date.now().toString(36) + '_' + index,
        start: Number((selectedMedia.start + cue.start).toFixed(2)),
        end: Number((selectedMedia.start + cue.end).toFixed(2)),
        text: cue.text,
      }));
      if (generated.length === 0) {
        setTranscriptionMessage('No intelligible speech was detected. You can still add cues manually.');
      } else {
        onUpdateCaptions(captionClip.id, { cues: [...cp.cues, ...generated].sort((a, b) => a.start - b.start) });
        setTranscriptionMessage(generated.length + ' caption cues generated and added to the timeline.');
      }
      if (payload.truncatedToSeconds) {
        setTranscriptionMessage((current) => current + ' Only the first ' + Math.floor(payload.truncatedToSeconds! / 60) + ' minutes ' + (payload.truncatedToSeconds! % 60) + ' seconds were analysed.');
      }
    } catch (error) {
      setTranscriptionError(error instanceof Error ? error.message : 'Automatic caption transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const handleAddCue = () => {
    const start = Number(playheadTime.toFixed(2));
    const nextCue: CaptionCue = {
      id: `cue_${Date.now()}`,
      start,
      end: Number((start + 2.4).toFixed(2)),
      text: 'New studio caption line',
    };
    onUpdateCaptions(captionClip.id, { cues: [...cp.cues, nextCue] });
  };

  const handleInsertSampleCues = () => {
    const generated: CaptionCue[] = [
      { id: 'auto_1', start: 0.4, end: 2.8, text: 'Precision 3D Motion Graphics' },
      { id: 'auto_2', start: 3.0, end: 5.4, text: 'Multi-Track NLE & Speed Ramping' },
      { id: 'auto_3', start: 5.7, end: 8.8, text: 'DaVinci Color Wheels & Fairlight Mix' },
      { id: 'auto_4', start: 9.1, end: 12.6, text: 'Export Master up to 8K UHD' },
    ];
    onUpdateCaptions(captionClip.id, { cues: generated });
  };

  const handleExportSrt = () => {
    const srt = generateSrtSubtitles(cp.cues);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${captionClip.name.replace(/\s+/g, '_')}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-2.5 p-1" data-testid="captions-panel">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <Captions className="w-3.5 h-3.5 text-[#3B82F6]" />
          <span className="text-xs font-semibold text-[#E6E8EC]">
            Captions ({cp.cues.length})
          </span>
        </div>
        <button
          type="button"
          onClick={handleExportSrt}
          className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#2C313D] text-[10px] text-[#93C5FD]"
        >
          <Download className="w-3 h-3" />
          <span>Export .SRT</span>
        </button>
      </div>

      <div className="rounded-lg border border-[#304158] bg-[#111C2A] p-2.5 space-y-2" data-testid="automatic-caption-transcription">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#DCEBFF]">
          <Wand2 className="h-3.5 w-3.5 text-[#60A5FA]" />
          <span>Automatic Speech-to-Text</span>
        </div>
        <select value={selectedMedia?.id ?? ''} onChange={(event) => setSourceMediaId(event.target.value)}
          aria-label="Caption transcription source media"
          disabled={mediaClips.length === 0 || transcribing}
          className="w-full rounded border border-[#344255] bg-[#0B121C] px-2 py-1.5 text-[10px] text-white disabled:opacity-50">
          {mediaClips.length === 0 ? <option value="">Import audio/video first</option> : mediaClips.map((clip) =>
            <option key={clip.id} value={clip.id}>{clip.name} · {clip.kind}</option>
          )}
        </select>
        <button type="button" onClick={() => void handleAutomaticTranscription()}
          disabled={!selectedMedia || transcribing}
          className="flex w-full items-center justify-center gap-1.5 rounded bg-[#24518A] px-2 py-2 text-[10px] font-semibold text-white hover:bg-[#2D65A8] disabled:cursor-not-allowed disabled:opacity-45">
          {transcribing ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Transcribing audio…</> : <><Wand2 className="h-3.5 w-3.5" />Generate Captions from Audio</>}
        </button>
        <p className="text-[8px] leading-4 text-[#788CA6]">Uses Gemini and FFmpeg. Original language is preserved when supported. Media limit: 16 MB; first 7 min 30 sec are analysed. Requires the Gemini key in Project Bin → AI.</p>
        {transcriptionMessage && <p role="status" className="text-[9px] leading-4 text-[#8FD7B2]">{transcriptionMessage}</p>}
        {transcriptionError && <p role="alert" className="text-[9px] leading-4 text-[#FCA5A5]">{transcriptionError}</p>}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={handleAddCue}
          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-[11px] font-medium text-white"
        >
          <Plus className="w-3 h-3" />
          <span>Add Cue</span>
        </button>
        <button
          type="button"
          onClick={handleInsertSampleCues}
          className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2C313D] text-[11px] font-medium text-[#E6E8EC]"
        >
          <Sparkles className="w-3 h-3 text-[#F59E0B]" />
          <span>Sample Cues</span>
        </button>
      </div>

      {/* Caption Designer */}
      <div className="space-y-2 rounded-lg border border-[#303A49] bg-[#121923] p-2.5">
        <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#A8BBD4]">Caption Style Presets</div>
        <div className="grid grid-cols-3 gap-1">
          {[
            { name: 'Classic', color: '#FFFFFF', highlightColor: '#FDE047', bgColor: 'rgba(0,0,0,0.72)', fontSize: 32, position: 'bottom' as const },
            { name: 'Creator', color: '#FFFFFF', highlightColor: '#FACC15', bgColor: 'rgba(15,23,42,0.92)', fontSize: 38, position: 'center' as const },
            { name: 'Cyan Pop', color: '#E0F2FE', highlightColor: '#22D3EE', bgColor: 'rgba(8,47,73,0.82)', fontSize: 36, position: 'bottom' as const },
          ].map((preset) => (
            <button key={preset.name} type="button"
              onClick={() => onUpdateCaptions(captionClip.id, {
                color: preset.color, highlightColor: preset.highlightColor, bgColor: preset.bgColor,
                fontSize: preset.fontSize, position: preset.position,
              })}
              className="rounded-md border border-[#344255] bg-[#0E141D] px-1.5 py-2 text-center hover:border-[#60A5FA]">
              <span className="mx-auto mb-1 block h-3 w-full rounded-sm" style={{ background: preset.bgColor, borderBottom: '3px solid ' + preset.highlightColor }} />
              <span className="block text-[9px] font-semibold text-[#DBE7F6]">{preset.name}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          <RgbColorControl compact label="Caption Text Color" value={cp.color}
            onChange={(color) => onUpdateCaptions(captionClip.id, { color })} />
          <RgbColorControl compact label="Word Highlight Color" value={cp.highlightColor}
            onChange={(highlightColor) => onUpdateCaptions(captionClip.id, { highlightColor })} />
          <RgbColorControl compact label="Caption Backplate" value={cp.bgColor}
            onChange={(bgColor) => onUpdateCaptions(captionClip.id, { bgColor })} />
        </div>
      </div>

      {/* Style Row */}
      <div className="grid grid-cols-2 gap-2 bg-[#14161A] border border-[#262B34] rounded p-2">
        <div>
          <span className="text-[10px] text-[#8D95A5] block mb-0.5">
            Size ({cp.fontSize}px)
          </span>
          <input
            type="range"
            aria-label="Caption Font Size"
            min={18}
            max={54}
            value={cp.fontSize}
            onChange={(e) =>
              onUpdateCaptions(captionClip.id, { fontSize: Number(e.target.value) })
            }
            className="w-full studio-slider"
          />
        </div>
        <div>
          <span className="text-[10px] text-[#8D95A5] block mb-0.5">Position</span>
          <select
            aria-label="Caption Position"
            value={cp.position}
            onChange={(e) =>
              onUpdateCaptions(captionClip.id, {
                position: e.target.value as 'bottom' | 'center',
              })
            }
            className="w-full bg-[#111215] border border-[#2B303A] rounded px-1.5 py-0.5 text-[11px] text-[#E6E8EC]"
          >
            <option value="bottom">Bottom Third</option>
            <option value="center">Center Reel</option>
          </select>
        </div>
      </div>

      <p className="text-[9px] leading-4 text-[#7F8EA2]">Sample Cues inserts example timing only. Automatic speech-to-text transcription needs a separate speech recognition service.</p>

      {/* Cue List */}
      <div className="space-y-1.5">
        {cp.cues.map((cue) => (
          <div
            key={cue.id}
            className="bg-[#14161A] border border-[#262B34] rounded p-2 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono-tabular text-[#8D95A5]">
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  aria-label={`Cue start ${cue.id}`}
                  value={cue.start}
                  onChange={(e) =>
                    onUpdateCaptions(captionClip.id, {
                      cues: cp.cues.map((c) =>
                        c.id === cue.id
                          ? { ...c, start: Math.max(0, Number(e.target.value)) }
                          : c
                      ),
                    })
                  }
                  className="w-12 bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5 text-[#60A5FA]"
                />
                <span>→</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  aria-label={`Cue end ${cue.id}`}
                  value={cue.end}
                  onChange={(e) =>
                    onUpdateCaptions(captionClip.id, {
                      cues: cp.cues.map((c) =>
                        c.id === cue.id
                          ? { ...c, end: Math.max(c.start + 0.2, Number(e.target.value)) }
                          : c
                      ),
                    })
                  }
                  className="w-12 bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5 text-[#60A5FA]"
                />
              </div>
              <button
                type="button"
                aria-label="Delete caption cue"
                onClick={() =>
                  onUpdateCaptions(captionClip.id, {
                    cues: cp.cues.filter((c) => c.id !== cue.id),
                  })
                }
                className="text-[#6E7685] hover:text-[#EF4444]"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
            <input
              type="text"
              aria-label="Caption cue text"
              value={cue.text}
              onChange={(e) =>
                onUpdateCaptions(captionClip.id, {
                  cues: cp.cues.map((c) =>
                    c.id === cue.id ? { ...c, text: e.target.value } : c
                  ),
                })
              }
              className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-[#3B82F6]"
            />
          </div>
        ))}
      </div>
    </div>
  );
};
