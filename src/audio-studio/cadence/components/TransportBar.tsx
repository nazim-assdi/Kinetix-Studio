import { useRef } from 'react';
import {
  Circle,
  Download,
  FolderOpen,
  MousePointer,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Square,
  Upload,
  ZoomIn,
  ZoomOut,
  MoveHorizontal,
  TrendingUp,
  Undo2,
  Redo2,
  Volume2,
} from 'lucide-react';
import type { EditTool, GridSnap } from '../types/daw';
import { formatBarsBeats, formatTimecode } from '../engine/timelineMath';

interface TransportBarProps {
  projectName: string;
  isPlaying: boolean;
  isRecording: boolean;
  loopEnabled: boolean;
  metronomeEnabled: boolean;
  canUndo: boolean;
  canRedo: boolean;
  playheadSec: number;
  bpm: number;
  timeSignatureNum: number;
  timeSignatureDen: number;
  gridSnap: GridSnap;
  zoomPxPerSec: number;
  activeTool: EditTool;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleRecord: () => void;
  onRewind: () => void;
  onToggleLoop: () => void;
  onToggleMetronome: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onChangeBpm: (bpm: number) => void;
  onChangeTimeSignature: (num: number, den: number) => void;
  onChangeGridSnap: (snap: GridSnap) => void;
  onChangeZoom: (nextZoom: number) => void;
  onChangeTool: (tool: EditTool) => void;
  onSaveProjectJson: () => void;
  onLoadProjectJson: (file: File) => void;
  onImportAudioFile: (file: File) => void;
}

const TOOLS: { id: EditTool; label: string; icon: typeof MousePointer }[] = [
  { id: 'select', label: 'Select', icon: MousePointer },
  { id: 'split', label: 'Split', icon: Scissors },
  { id: 'trim', label: 'Trim', icon: SlidersHorizontal },
  { id: 'slip', label: 'Slip', icon: MoveHorizontal },
  { id: 'fade', label: 'Fade', icon: TrendingUp },
];

export function TransportBar({
  projectName,
  isPlaying,
  isRecording,
  loopEnabled,
  metronomeEnabled,
  canUndo,
  canRedo,
  playheadSec,
  bpm,
  timeSignatureNum,
  timeSignatureDen,
  gridSnap,
  zoomPxPerSec,
  activeTool,
  onTogglePlay,
  onStop,
  onToggleRecord,
  onRewind,
  onToggleLoop,
  onToggleMetronome,
  onUndo,
  onRedo,
  onChangeBpm,
  onChangeTimeSignature,
  onChangeGridSnap,
  onChangeZoom,
  onChangeTool,
  onSaveProjectJson,
  onLoadProjectJson,
  onImportAudioFile,
}: TransportBarProps) {
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const tapTimesRef = useRef<number[]>([]);

  const handleTapTempo = () => {
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 2200);
    recent.push(now);
    if (recent.length > 5) recent.shift();
    tapTimesRef.current = recent;

    if (recent.length >= 2) {
      let sum = 0;
      for (let i = 1; i < recent.length; i++) {
        sum += recent[i] - recent[i - 1];
      }
      const avgMs = sum / (recent.length - 1);
      const nextBpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
      onChangeBpm(nextBpm);
    }
  };

  return (
    <div className="bg-[#15181F] border-b border-white/[0.08] px-2.5 py-1.5 flex items-center justify-between gap-1.5 overflow-x-auto">
      {/* Left: Edit Tools + Project File I/O */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div
          role="group"
          aria-label="Timeline Edit Tools"
          className="flex items-center bg-[#0E1014] border border-white/[0.08] rounded p-0.5"
        >
          {TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onChangeTool(tool.id)}
                aria-pressed={active}
                title={`${tool.label} Tool`}
                className={`flex items-center gap-1 px-1.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#272D3A] text-[#F59E0B]'
                    : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tool.label}</span>
              </button>
            );
          })}
        </div>

        <div className="h-5 w-px bg-white/[0.08]" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="p-1.5 text-[#D1D5DB] bg-[#1C202A] border border-white/[0.08] rounded hover:bg-[#252A36] disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="p-1.5 text-[#D1D5DB] bg-[#1C202A] border border-white/[0.08] rounded hover:bg-[#252A36] disabled:opacity-35 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => audioInputRef.current?.click()}
            className="flex items-center gap-1 px-1.5 py-1 text-xs font-medium text-[#D1D5DB] bg-[#1C202A] border border-white/[0.08] rounded hover:bg-[#252A36] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import</span>
          </button>
          <button
            type="button"
            onClick={onSaveProjectJson}
            className="flex items-center gap-1 px-1.5 py-1 text-xs font-medium text-[#D1D5DB] bg-[#1C202A] border border-white/[0.08] rounded hover:bg-[#252A36] transition-colors whitespace-nowrap shrink-0"
            title="Save self-contained Cadence project (includes audio)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={() => jsonInputRef.current?.click()}
            className="flex items-center gap-1 px-1.5 py-1 text-xs font-medium text-[#D1D5DB] bg-[#1C202A] border border-white/[0.08] rounded hover:bg-[#252A36] transition-colors whitespace-nowrap shrink-0"
            title="Open Cadence archive or legacy JSON project"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Open</span>
          </button>

          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.wav,.mp3,.flac,.ogg,.aac,.m4a"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportAudioFile(file);
              e.target.value = '';
            }}
          />
          <input
            ref={jsonInputRef}
            type="file"
            accept=".cadence,.json,application/octet-stream,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onLoadProjectJson(file);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {/* Center: Hardware Transport & Timecode LCD */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-0.5 bg-[#0E1014] border border-white/[0.08] rounded p-0.5">
          <button
            type="button"
            onClick={onRewind}
            aria-label="Return to Zero"
            className="p-1.5 text-[#9CA3AF] hover:text-[#E6E8EC] rounded transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop"
            className="p-1.5 text-[#9CA3AF] hover:text-[#E6E8EC] rounded transition-colors"
          >
            <Square className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className={`px-2.5 py-1 rounded flex items-center gap-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              isPlaying
                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                : 'bg-[#222733] text-[#F3F4F6] hover:bg-[#2C3242]'
            }`}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            onClick={onToggleRecord}
            aria-label={isRecording ? 'Stop Recording' : 'Record'}
            className={`p-1.5 rounded transition-colors ${
              isRecording
                ? 'bg-red-500/25 text-red-400 border border-red-500/50'
                : 'text-red-400/80 hover:text-red-400 hover:bg-red-500/10'
            }`}
          >
            <Circle className={`w-3.5 h-3.5 ${isRecording ? 'fill-red-500' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onToggleLoop}
            aria-label="Toggle Loop"
            aria-pressed={loopEnabled}
            className={`p-1.5 rounded transition-colors ${
              loopEnabled
                ? 'bg-amber-500/20 text-[#F59E0B]'
                : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleMetronome}
            aria-label="Toggle Metronome Click"
            aria-pressed={metronomeEnabled}
            title="Metronome Click Track"
            className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              metronomeEnabled
                ? 'bg-amber-500/20 text-[#F59E0B]'
                : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Click</span>
          </button>
        </div>

        {/* Timecode & Bars/Beats Readout */}
        <div
          className="bg-[#090B0E] border border-white/[0.1] rounded px-2 py-1 flex items-center gap-2"
          data-testid="transport-readout"
        >
          <div className="flex flex-col">
            <span className="text-[9px] text-[#6B7280] leading-none">Timecode</span>
            <span className="font-mono text-xs font-semibold text-[#F3F4F6] tabular-nums">
              {formatTimecode(playheadSec)}
            </span>
          </div>
          <div className="h-4 w-px bg-white/[0.08]" />
          <div className="flex flex-col">
            <span className="text-[9px] text-[#6B7280] leading-none">Bars · Beats</span>
            <span className="font-mono text-xs font-semibold text-[#F59E0B] tabular-nums">
              {formatBarsBeats(playheadSec, bpm, timeSignatureNum)}
            </span>
          </div>
          <div className="h-4 w-px bg-white/[0.08]" />
          <div className="flex items-center gap-1">
            <label htmlFor="bpm-input" className="text-[10px] text-[#6B7280]">
              BPM
            </label>
            <input
              id="bpm-input"
              type="number"
              min={40}
              max={240}
              value={bpm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (v >= 40 && v <= 240) onChangeBpm(v);
              }}
              className="w-11 bg-[#14171E] border border-white/[0.1] rounded px-1 py-0.5 font-mono text-xs text-[#E6E8EC] tabular-nums text-center focus:outline-none focus:border-amber-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <button
              type="button"
              onClick={handleTapTempo}
              className="px-1.5 py-0.5 text-[10px] font-semibold bg-[#1B202A] border border-white/[0.1] rounded text-[#D1D5DB] hover:border-amber-500/40 hover:text-[#F59E0B]"
            >
              Tap
            </button>
          </div>
          <select
            aria-label="Time Signature"
            value={`${timeSignatureNum}/${timeSignatureDen}`}
            onChange={(e) => {
              const [n, d] = e.target.value.split('/').map(Number);
              onChangeTimeSignature(n, d);
            }}
            className="bg-[#14171E] border border-white/[0.1] rounded px-1 py-0.5 font-mono text-xs text-[#E6E8EC] focus:outline-none focus:border-amber-500"
          >
            <option value="4/4">4/4</option>
            <option value="3/4">3/4</option>
            <option value="6/8">6/8</option>
            <option value="5/4">5/4</option>
            <option value="7/8">7/8</option>
          </select>
        </div>
      </div>

      {/* Right: Snap & Zoom */}
      <div className="flex items-center gap-1.5 shrink-0" title={projectName}>
        <div className="flex items-center gap-1">
          <label htmlFor="grid-snap-select" className="text-xs text-[#9CA3AF]">
            Snap
          </label>
          <select
            id="grid-snap-select"
            value={gridSnap}
            onChange={(e) => onChangeGridSnap(e.target.value as GridSnap)}
            className="bg-[#0E1014] border border-white/[0.1] rounded px-1.5 py-1 text-xs text-[#E6E8EC] focus:outline-none focus:border-amber-500"
          >
            <option value="bar">Bar</option>
            <option value="beat">Beat</option>
            <option value="1/4">1/4 Note</option>
            <option value="1/8">1/8 Note</option>
            <option value="1/16">1/16 Note</option>
            <option value="off">Off</option>
          </select>
        </div>

        <div className="flex items-center gap-0.5 bg-[#0E1014] border border-white/[0.08] rounded px-1 py-1">
          <button
            type="button"
            onClick={() => onChangeZoom(Math.max(24, zoomPxPerSec - 16))}
            aria-label="Zoom Out"
            className="p-0.5 text-[#9CA3AF] hover:text-[#E6E8EC]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[11px] text-[#9CA3AF] w-9 text-center tabular-nums">
            {zoomPxPerSec}px
          </span>
          <button
            type="button"
            onClick={() => onChangeZoom(Math.min(200, zoomPxPerSec + 16))}
            aria-label="Zoom In"
            className="p-0.5 text-[#9CA3AF] hover:text-[#E6E8EC]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
