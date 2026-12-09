import { ArrowLeft, Layers, Send } from 'lucide-react';
import type { WorkspaceView } from '../types/daw';

interface TopBarProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onOpenExport: () => void;
  onClose?: () => void;
  onSendToKinetix?: () => void;
  isSendingToKinetix?: boolean;
  onSendStemsToKinetix?: () => void;
  isSendingStems?: boolean;
}

const NAV_ITEMS: { id: WorkspaceView; label: string }[] = [
  { id: 'arrange', label: 'Arrange & Video' },
  { id: 'mixer', label: 'Mixer & Mastering' },
  { id: 'fx', label: 'DSP & Patchbay' },
  { id: 'midi', label: 'Piano Roll' },
  { id: 'plugins', label: 'Native Plugins' },
  { id: 'record', label: 'Record Studio' },
  { id: 'generative', label: 'Generative & Stems' },
  { id: 'ecosystem', label: 'Macros & Store' },
];

export function TopBar({
  activeView,
  onSelectView,
  onOpenExport,
  onClose,
  onSendToKinetix,
  isSendingToKinetix = false,
  onSendStemsToKinetix,
  isSendingStems = false,
}: TopBarProps) {
  return (
    <header className="h-13 shrink-0 bg-[#12151B] border-b border-white/[0.08] px-6 flex items-center justify-between gap-8">
      {/* Zone 1: Brand wordmark */}
      <a
        href="#arrange"
        onClick={(e) => {
          e.preventDefault();
          onSelectView('arrange');
        }}
        aria-label="Cadence Audio home"
        className="inline-flex items-center gap-2.5 font-display text-base font-bold tracking-tight text-[#F3F4F6] whitespace-nowrap shrink-0"
      >
        <img
          src="./cadence-audio-icon.svg"
          alt=""
          aria-hidden="true"
          className="h-7 w-7 rounded-md"
        />
        <span>Cadence Audio</span>
      </a>

      {/* Zone 2: Clean single-line workspace navigation */}
      <nav aria-label="Studio Workspace" className="flex items-center gap-6 overflow-x-auto">
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative py-3.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                isActive
                  ? 'text-[#F59E0B]'
                  : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
              }`}
            >
              {item.label}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#F59E0B]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single Primary Action */}
      <div className="flex shrink-0 items-center gap-2">
        {onSendToKinetix && (
          <button
            type="button"
            disabled={isSendingToKinetix || isSendingStems}
            onClick={onSendToKinetix}
            className="inline-flex items-center gap-1.5 rounded border border-[#D09A64]/45 bg-[#D09A64] px-3 py-2 text-xs font-semibold text-[#241D16] hover:bg-[#E2B27F] disabled:cursor-wait disabled:opacity-60"
          >
            <Send className="h-3.5 w-3.5" />
            {isSendingToKinetix ? 'Rendering…' : 'Send mix to Kinetix'}
          </button>
        )}
        {onSendStemsToKinetix && (
          <button
            type="button"
            disabled={isSendingToKinetix || isSendingStems}
            onClick={onSendStemsToKinetix}
            className="inline-flex items-center gap-1.5 rounded border border-[#D09A64]/40 bg-[#3A332A] px-3 py-2 text-xs font-semibold text-[#E7BD91] hover:bg-[#514333] disabled:cursor-wait disabled:opacity-60"
            title="Render each Cadence track as an individual WAV and return all stems to Kinetix"
          >
            <Layers className="h-3.5 w-3.5" />
            {isSendingStems ? 'Rendering stems…' : 'Send stems'}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenExport}
          className="px-3 py-2 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          Export Master
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#30342D] px-3 py-2 text-xs font-semibold text-[#E8E5D9] hover:bg-[#41463D]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Kinetix
          </button>
        )}
      </div>
    </header>
  );
}
