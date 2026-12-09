import React from 'react';
import CadenceAudioApp, {
  type CadenceAudioStudioInputSource,
  type CadenceAudioStudioStem,
} from '../audio-studio/cadence/App';
import './cadence-studio.css';

export type AudioStudioInputSource = CadenceAudioStudioInputSource;
export type AudioStudioStem = CadenceAudioStudioStem;

interface AudioStudioProps {
  isOpen: boolean;
  initialAudioSources: AudioStudioInputSource[];
  onClose: () => void;
  onSendToKinetix: (file: File) => void;
  onSendStemsToKinetix: (stems: AudioStudioStem[]) => void | Promise<void>;
}

export function AudioStudio({
  isOpen,
  initialAudioSources,
  onClose,
  onSendToKinetix,
  onSendStemsToKinetix,
}: AudioStudioProps) {
  if (!isOpen) return null;

  return (
    <div
      data-testid="kinetix-audio-studio"
      className="fixed inset-0 z-[120] overflow-hidden bg-[#282C25]"
    >
      <div className="cadence-studio-root h-full w-full overflow-hidden">
        <CadenceAudioApp
          initialAudioSources={initialAudioSources}
          onClose={onClose}
          onSendToKinetix={onSendToKinetix}
          onSendStemsToKinetix={onSendStemsToKinetix}
        />
      </div>
    </div>
  );
}
