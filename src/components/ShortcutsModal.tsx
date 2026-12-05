import React, { useEffect, useState } from 'react';
import { X, Keyboard, RotateCcw, CircleDot } from 'lucide-react';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_ACTIONS,
  SHORTCUT_DESCRIPTIONS,
  shortcutFromKeyboardEvent,
  type ShortcutAction,
  type ShortcutBindings,
} from '../data/keyboardShortcuts';

interface ShortcutsModalProps {
  isOpen: boolean;
  bindings: ShortcutBindings;
  onClose: () => void;
  onChangeBinding: (action: ShortcutAction, binding: string) => void;
  onResetBindings: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  isOpen, bindings, onClose, onChangeBinding, onResetBindings,
}) => {
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!recording || !isOpen) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        setError('');
        return;
      }
      const binding = shortcutFromKeyboardEvent(event);
      if (!binding) return;
      const conflict = SHORTCUT_ACTIONS.find((action) =>
        action !== recording && bindings[action].toLowerCase() === binding.toLowerCase()
      );
      if (conflict) {
        setError('Already used by: ' + SHORTCUT_DESCRIPTIONS[conflict]);
        return;
      }
      onChangeBinding(recording, binding);
      setRecording(null);
      setError('');
    };
    window.addEventListener('keydown', capture, true);
    return () => window.removeEventListener('keydown', capture, true);
  }, [recording, isOpen, bindings, onChangeBinding]);

  useEffect(() => {
    if (!isOpen) {
      setRecording(null);
      setError('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="shortcuts-modal-title"
      className="fixed inset-0 z-[10050] bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[82vh] bg-[#181A1F] border border-[#2B303A] rounded-xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 bg-[#14161A] border-b border-[#2B303A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Keyboard className="w-4 h-4 text-[#3B82F6] shrink-0" />
            <div className="min-w-0">
              <h2 id="shortcuts-modal-title" className="text-sm font-semibold text-white">Studio Keyboard Shortcuts</h2>
              <p className="text-[10px] text-[#7F8B9C]">Select a binding, then press the new key combination</p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button type="button" onClick={() => { onResetBindings(); setRecording(null); setError(''); }}
              title="Restore default shortcuts" aria-label="Restore default shortcuts"
              className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730]">
              <RotateCcw className="w-4 h-4" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close Shortcuts"
              className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730]">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="overflow-y-auto p-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {SHORTCUT_ACTIONS.map((action) => {
              const active = recording === action;
              return (
                <div key={action} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${active ? 'border-[#8B5CF6] bg-[#211A32]' : 'border-[#2A3039] bg-[#14181F]'}`}>
                  <span className="min-w-0 flex-1 text-[10px] leading-4 text-[#C8CDD6]">{SHORTCUT_DESCRIPTIONS[action]}</span>
                  <button type="button" onClick={() => { setRecording(active ? null : action); setError(''); }}
                    aria-pressed={active} title={active ? 'Press a new shortcut or Escape to cancel' : 'Change keyboard shortcut'}
                    className={`flex min-w-[94px] items-center justify-center gap-1 rounded border px-2 py-1.5 font-mono text-[10px] font-semibold transition-colors ${active ? 'border-[#8B5CF6] bg-[#39275B] text-white' : 'border-[#39465A] bg-[#111720] text-[#9FC8F5] hover:bg-[#202D3E]'}`}>
                    {active ? <><CircleDot className="h-3 w-3 animate-pulse" /> Press key…</> : (bindings[action] || DEFAULT_SHORTCUT_BINDINGS[action])}
                  </button>
                </div>
              );
            })}
          </div>
          {error && <p className="mt-3 rounded border border-[#6B4141] bg-[#2B1D22] px-3 py-2 text-[10px] text-[#FCA5A5]" role="alert">{error}</p>}
          <p className="mt-3 text-[9px] leading-4 text-[#718096]">Escape cancels recording. Duplicate combinations are rejected. Changes are saved on this computer.</p>
        </div>
      </div>
    </div>
  );
};
