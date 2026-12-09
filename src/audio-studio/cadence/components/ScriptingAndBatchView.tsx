import { useState } from 'react';
import { Terminal, Layers, Play, Download, Plus, CheckCircle2 } from 'lucide-react';
import type { DawProject } from '../types/daw';
import {
  MACRO_PRESETS,
  executeStudioMacroScript,
  processBatchStereoPcm,
  type GeneratedMacroAudio,
} from '../engine/macroAndBatchEngine';
import { audioEngine } from '../engine/audioEngine';

interface ScriptingAndBatchViewProps {
  mode: 'macros' | 'batch';
  project: DawProject;
  sources: Record<string, AudioBuffer>;
  playheadSec: number;
  onApplyMacroProject: (next: DawProject, generated: GeneratedMacroAudio[]) => void;
}

interface BatchJobItem {
  id: string;
  filename: string;
  sourceId: string;
  status: 'queued' | 'done';
  achievedLufs?: number;
  truePeakDb?: number;
  downloadUrl?: string;
}

export function ScriptingAndBatchView({
  mode,
  project,
  sources,
  playheadSec,
  onApplyMacroProject,
}: ScriptingAndBatchViewProps) {
  const [selectedPresetId, setSelectedPresetId] = useState(MACRO_PRESETS[0].id);
  const [scriptCode, setScriptCode] = useState(MACRO_PRESETS[0].code);
  const [macroLogs, setMacroLogs] = useState<string[]>([
    'Ready. Use studio.* API to automate edits, gain staging, WDF tape polish, or pattern synthesis.',
  ]);
  const [macroError, setMacroError] = useState<string | null>(null);

  // Batch queue state
  const initialJobs: BatchJobItem[] = project.tracks
    .flatMap((t) => t.clips)
    .slice(0, 4)
    .map((clip) => ({
      id: `job-${clip.id}`,
      filename: clip.name,
      sourceId: clip.sourceId,
      status: 'queued' as const,
    }));

  const [jobs, setJobs] = useState<BatchJobItem[]>(initialJobs);
  const [targetLufs, setTargetLufs] = useState<number>(-14);
  const [targetSr, setTargetSr] = useState<44100 | 48000 | 96000>(48000);
  const [applyWdfTape, setApplyWdfTape] = useState(true);
  const [batchRunning, setBatchRunning] = useState(false);

  const handleRunScript = () => {
    const res = executeStudioMacroScript(scriptCode, project, playheadSec);
    if (res.error) {
      setMacroError(res.error);
      return;
    }
    setMacroError(null);
    setMacroLogs(res.logs);
    onApplyMacroProject(res.project, res.generatedClips);
  };

  const handleAddFilesToBatch = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: BatchJobItem[] = [];
    for (const f of Array.from(files)) {
      const buf = await audioEngine.decodeAudioFile(f, project);
      const srcId = `src-batch-${Date.now()}-${f.name}`;
      audioEngine.registerSourceBuffer(srcId, buf);
      added.push({
        id: `job-${Date.now()}-${f.name}`,
        filename: f.name,
        sourceId: srcId,
        status: 'queued',
      });
    }
    setJobs((prev) => [...prev, ...added]);
  };

  const handleRunBatch = async () => {
    setBatchRunning(true);
    const updated: BatchJobItem[] = [...jobs];
    for (let i = 0; i < updated.length; i++) {
      const job = updated[i];
      const buf = sources[job.sourceId] ?? audioEngine.getSourceBuffer(job.sourceId);
      if (!buf) continue;
      const ch0 = buf.getChannelData(0);
      const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;

      const out = processBatchStereoPcm(ch0, ch1, buf.sampleRate, {
        targetLufs,
        targetSampleRate: targetSr,
        bitDepth: 24,
        applyWdfTape,
        oversampleFactor: 4,
      });

      const blob = new Blob([out.wavBuffer], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      updated[i] = {
        ...job,
        status: 'done',
        achievedLufs: out.achievedLufs,
        truePeakDb: out.truePeakDb,
        downloadUrl: url,
      };
      setJobs([...updated]);
      await new Promise((r) => setTimeout(r, 40));
    }
    setBatchRunning(false);
  };

  if (mode === 'macros') {
    return (
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-amber-400" />
              <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
                Cadence Scripting Macro Engine (JavaScript / Lua-Style API)
              </h2>
            </div>
            <button
              type="button"
              onClick={handleRunScript}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24]"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Run Macro</span>
            </button>
          </div>

          <textarea
            aria-label="Macro Script Editor"
            value={scriptCode}
            onChange={(e) => setScriptCode(e.target.value)}
            rows={11}
            spellCheck={false}
            className="w-full bg-[#090B0E] border border-white/[0.1] rounded p-3 font-mono text-xs text-[#E6E8EC] focus:outline-none focus:border-amber-500"
          />

          {macroError && (
            <div className="p-2.5 bg-red-500/15 border border-red-500/40 rounded text-xs font-mono text-red-300">
              Error: {macroError}
            </div>
          )}

          <div className="p-3 bg-[#0A0C10] border border-white/[0.06] rounded space-y-1">
            <div className="text-[11px] font-mono text-[#9CA3AF]">Execution Console</div>
            {macroLogs.map((log, i) => (
              <div key={i} className="text-xs font-mono text-emerald-400">
                &gt; {log}
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
            Built-In Macro Presets
          </h3>
          <div className="space-y-2.5">
            {MACRO_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setSelectedPresetId(preset.id);
                  setScriptCode(preset.code);
                }}
                className={`w-full text-left p-3 rounded border transition-colors ${
                  selectedPresetId === preset.id
                    ? 'bg-[#1B202A] border-amber-500/50'
                    : 'bg-[#0E1014] border-white/[0.08] hover:border-white/20'
                }`}
              >
                <div className="text-xs font-semibold text-[#F3F4F6]">{preset.name}</div>
                <p className="text-[11px] text-[#9CA3AF] mt-1">{preset.description}</p>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-sky-400" />
          <div>
            <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
              Offline Pure-DSP Batch Processor Queue
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Normalize LUFS loudness, resample, and apply 4x WDF tape saturation across multiple stems simultaneously.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#181C24] border border-white/[0.1] rounded cursor-pointer hover:border-white/20">
            <Plus className="w-3.5 h-3.5 text-sky-400" />
            <span>Add Files</span>
            <input
              type="file"
              multiple
              accept="audio/*"
              onChange={(e) => void handleAddFilesToBatch(e.target.files)}
              className="hidden"
            />
          </label>
          <button
            type="button"
            disabled={batchRunning || jobs.length === 0}
            onClick={() => void handleRunBatch()}
            className="px-3.5 py-1.5 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] disabled:opacity-50"
          >
            {batchRunning ? 'Processing Queue…' : `Run Batch (${jobs.length} Files)`}
          </button>
        </div>
      </div>

      {/* Batch DSP Settings */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-[#13161D] border border-white/[0.08] rounded text-xs">
        <div>
          <label htmlFor="batch-lufs" className="block text-[#9CA3AF] mb-1">
            Target Loudness Normalization
          </label>
          <select
            id="batch-lufs"
            value={targetLufs}
            onChange={(e) => setTargetLufs(Number(e.target.value))}
            className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5"
          >
            <option value={-14}>-14.0 LUFS (Streaming Master)</option>
            <option value={-16}>-16.0 LUFS (Apple / Podcast)</option>
            <option value={-23}>-23.0 LUFS (EBU R128 Broadcast)</option>
          </select>
        </div>
        <div>
          <label htmlFor="batch-sr" className="block text-[#9CA3AF] mb-1">
            Output Sample Rate
          </label>
          <select
            id="batch-sr"
            value={targetSr}
            onChange={(e) => setTargetSr(Number(e.target.value) as 44100 | 48000 | 96000)}
            className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5"
          >
            <option value={44100}>44.1 kHz / 24-bit TPDF</option>
            <option value={48000}>48.0 kHz / 24-bit TPDF</option>
            <option value={96000}>96.0 kHz / 24-bit TPDF</option>
          </select>
        </div>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => setApplyWdfTape((v) => !v)}
            className={`w-full py-1.5 px-3 rounded border font-semibold ${
              applyWdfTape
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
            }`}
          >
            4x WDF Tape Polish: {applyWdfTape ? 'Enabled' : 'Off'}
          </button>
        </div>
      </div>

      {/* Job Queue Table */}
      <div className="bg-[#13161D] border border-white/[0.08] rounded overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#101218] border-b border-white/[0.08] text-[#9CA3AF]">
            <tr>
              <th className="py-2.5 px-4 font-medium">Source File</th>
              <th className="py-2.5 px-4 font-medium">Status</th>
              <th className="py-2.5 px-4 font-medium">Measured LUFS</th>
              <th className="py-2.5 px-4 font-medium">True Peak</th>
              <th className="py-2.5 px-4 font-medium">Output</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {jobs.map((job) => (
              <tr key={job.id}>
                <td className="py-2.5 px-4 font-semibold text-[#F3F4F6]">{job.filename}</td>
                <td className="py-2.5 px-4 font-mono">
                  {job.status === 'done' ? (
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Completed</span>
                    </span>
                  ) : (
                    <span className="text-[#9CA3AF]">Queued</span>
                  )}
                </td>
                <td className="py-2.5 px-4 font-mono tabular-nums text-[#D1D5DB]">
                  {job.achievedLufs !== undefined ? `${job.achievedLufs.toFixed(1)} LUFS` : '—'}
                </td>
                <td className="py-2.5 px-4 font-mono tabular-nums text-[#D1D5DB]">
                  {job.truePeakDb !== undefined ? `${job.truePeakDb.toFixed(1)} dBTP` : '—'}
                </td>
                <td className="py-2.5 px-4">
                  {job.downloadUrl ? (
                    <a
                      href={job.downloadUrl}
                      download={`batch_${job.filename.replace(/\.[^.]+$/, '')}_${targetSr}Hz.wav`}
                      className="inline-flex items-center gap-1 text-amber-400 hover:underline font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download WAV</span>
                    </a>
                  ) : (
                    <span className="text-[#6B7280]">Pending</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
