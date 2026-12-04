import React, { useEffect, useState } from 'react';

interface RgbColorControlProps {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

function normalizeHex(value?: string): string {
  if (!value || value === 'transparent') return '#FFFFFF';
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return ('#' + trimmed.slice(1).split('').map((part) => part + part).join('')).toUpperCase();
  }
  const rgb = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) {
    return ('#' + rgb.slice(1, 4).map((part) => Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, '0')).join('')).toUpperCase();
  }
  return '#FFFFFF';
}

function toChannels(hex: string) {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

function fromChannels(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export const RgbColorControl: React.FC<RgbColorControlProps> = ({
  label,
  value,
  onChange,
  disabled = false,
  compact = false,
}) => {
  const hex = normalizeHex(value);
  const [hexDraft, setHexDraft] = useState(hex);
  useEffect(() => setHexDraft(hex), [hex]);
  const channels = toChannels(hex);
  const updateChannel = (channel: 'r' | 'g' | 'b', nextValue: number) => {
    const next = { ...channels, [channel]: Math.max(0, Math.min(255, Math.round(nextValue))) };
    onChange(fromChannels(next.r, next.g, next.b));
  };

  return (
    <div className={`min-w-0 rounded border border-[#303744] bg-[#11151C] ${compact ? 'p-1.5 space-y-1' : 'p-2 space-y-1.5'} ${disabled ? 'opacity-50' : ''}`}>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-[#C8D5E6]">{label}</span>
        <input
          type="color"
          aria-label={`${label} color swatch`}
          value={hex}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          className="h-6 w-8 shrink-0 cursor-pointer rounded border border-[#344255] bg-transparent disabled:cursor-not-allowed"
        />
        {!compact && (
          <input
            type="text"
            aria-label={`${label} HEX color`}
            value={hexDraft}
            disabled={disabled}
            maxLength={7}
            spellCheck={false}
            onChange={(event) => {
              const next = event.target.value.trim().toUpperCase();
              setHexDraft(next);
              const candidate = next.startsWith('#') ? next : `#${next}`;
              if (/^#[0-9A-F]{6}$/.test(candidate)) onChange(candidate);
            }}
            onBlur={() => setHexDraft(hex)}
            className="w-[82px] min-w-0 rounded border border-[#303744] bg-[#0C1015] px-1.5 py-1 font-mono-tabular text-[9px] text-[#DCE6F3] disabled:cursor-not-allowed"
          />
        )}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {(['r', 'g', 'b'] as const).map((channel) => (
          <label key={channel} className="flex min-w-0 items-center gap-1 text-[8px] font-semibold uppercase text-[#7F8DA1]">
            <span>{channel}</span>
            <input
              type="number"
              min={0}
              max={255}
              step={1}
              value={channels[channel]}
              disabled={disabled}
              aria-label={`${label} ${channel.toUpperCase()} value`}
              onChange={(event) => {
                const next = event.currentTarget.valueAsNumber;
                if (Number.isFinite(next)) updateChannel(channel, next);
              }}
              className="w-full min-w-0 rounded border border-[#303744] bg-[#0C1015] px-1 py-1 text-right font-mono-tabular text-[9px] text-[#DCE6F3] disabled:cursor-not-allowed"
            />
          </label>
        ))}
      </div>
    </div>
  );
};
