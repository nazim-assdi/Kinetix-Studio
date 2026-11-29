import React, { useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Download, FileUp, Layers, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import type { EffectItem } from '../types/editor';
import {
  BUILT_IN_EFFECT_TEMPLATES,
  createEffectStackTemplate,
  instantiateEffectStack,
  parseEffectStackTemplate,
  type EffectStackTemplate,
} from '../engine/effectTemplates';

const STORAGE_KEY = 'kinetix_effect_templates_v1';

function readSavedTemplates(): EffectStackTemplate[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(saved)) return [];
    return saved.flatMap((item) => {
      try { return [parseEffectStackTemplate(item)]; } catch { return []; }
    });
  } catch {
    return [];
  }
}

interface EffectTemplateShelfProps {
  effects: EffectItem[];
  disabled?: boolean;
  onApply: (effects: EffectItem[], mode: 'replace' | 'merge') => void;
}

export const EffectTemplateShelf: React.FC<EffectTemplateShelfProps> = ({ effects, disabled = false, onApply }) => {
  const [savedTemplates, setSavedTemplates] = useState<EffectStackTemplate[]>(readSavedTemplates);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const importRef = useRef<HTMLInputElement>(null);

  const allTemplates = useMemo(
    () => [...BUILT_IN_EFFECT_TEMPLATES, ...savedTemplates],
    [savedTemplates]
  );
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return allTemplates.filter((template) =>
      !query || template.name.toLowerCase().includes(query) ||
      template.description.toLowerCase().includes(query) ||
      template.effects.some((effect) => effect.name.toLowerCase().includes(query))
    );
  }, [allTemplates, search]);

  const persist = (templates: EffectStackTemplate[]) => {
    setSavedTemplates(templates);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
      setNotice('Template library saved');
    } catch {
      setNotice('Storage is full; export the template to keep a copy');
    }
  };

  const saveCurrent = () => {
    if (!effects.length) {
      setNotice('Add at least one effect before saving');
      return;
    }
    const suggested = effects.length === 1 ? effects[0].name : 'My Effect Stack';
    const name = window.prompt('Name this reusable effect template', suggested);
    if (!name?.trim()) return;
    try {
      const template = createEffectStackTemplate(name, effects);
      persist([template, ...savedTemplates.filter((item) => item.name.toLowerCase() !== template.name.toLowerCase())]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save this template');
    }
  };

  const importTemplate = async (file?: File) => {
    if (!file) return;
    try {
      const template = parseEffectStackTemplate(await file.text());
      persist([template, ...savedTemplates.filter((item) => item.id !== template.id && item.name.toLowerCase() !== template.name.toLowerCase())]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Template import failed');
    }
    if (importRef.current) importRef.current.value = '';
  };

  const exportTemplate = (template: EffectStackTemplate) => {
    const blob = new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${template.name.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'effect-stack'}.kxtemplate`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const removeTemplate = (template: EffectStackTemplate) => {
    persist(savedTemplates.filter((item) => item.id !== template.id));
  };

  return (
    <section className="rounded-lg border border-[#303744] bg-[#11151B] p-2.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="rounded bg-[#26334C] p-1.5 text-[#93C5FD]"><Layers className="h-3.5 w-3.5" /></div>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-[#E7EBF2]">Effect Presets &amp; Templates</div>
            <div className="text-[9px] text-[#7F8999]">Premiere-style reusable effect stacks</div>
          </div>
        </div>
        <span className="text-[9px] text-[#8C96A6] whitespace-nowrap">{allTemplates.length} templates</span>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button type="button" disabled={disabled || effects.length === 0} onClick={saveCurrent}
          className="flex items-center justify-center gap-1.5 rounded border border-[#36517A] bg-[#1A2B43] px-2 py-1.5 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#243B5C] disabled:opacity-40 disabled:cursor-not-allowed">
          <BookmarkPlus className="h-3.5 w-3.5" /> Save Current Stack
        </button>
        <button type="button" onClick={() => importRef.current?.click()}
          className="flex items-center justify-center gap-1.5 rounded border border-[#343A46] bg-[#202630] px-2 py-1.5 text-[10px] font-semibold text-[#D6DCE6] hover:bg-[#29313E]">
          <FileUp className="h-3.5 w-3.5" /> Import Template
        </button>
        <input ref={importRef} type="file" accept=".kxtemplate,.json,application/json" className="hidden"
          onChange={(event) => void importTemplate(event.target.files?.[0])} />
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#697486]" />
        <input value={search} onChange={(event) => setSearch(event.target.value)}
          placeholder="Search templates or effects..." aria-label="Search effect templates"
          className="w-full rounded border border-[#303744] bg-[#0C1015] py-1.5 pl-7 pr-2 text-[10px] text-[#E6E8EC] placeholder:text-[#667184] focus:border-[#4B75B5] focus:outline-none" />
      </div>

      <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
        {filtered.map((template) => {
          const isCustom = savedTemplates.some((item) => item.id === template.id);
          return (
            <article key={template.id} className="rounded border border-[#2A323E] bg-[#171C24] p-2 space-y-1.5">
              <div className="flex items-start gap-2">
                <div className="mt-0.5 text-[#A78BFA]"><Sparkles className="h-3.5 w-3.5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[10px] font-semibold text-[#E5EAF2]">{template.name}</div>
                  <p className="mt-0.5 text-[9px] leading-snug text-[#8B95A5]">{template.description}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {template.effects.map((effect) => (
                      <span key={effect.type} className="rounded bg-[#252D39] px-1.5 py-0.5 text-[8px] text-[#B9C4D4]">{effect.name}</span>
                    ))}
                  </div>
                </div>
                {isCustom && <span className="rounded bg-[#17332F] px-1.5 py-0.5 text-[8px] text-[#5EEAD4]">CUSTOM</span>}
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={disabled} onClick={() => onApply(instantiateEffectStack(template.effects), 'replace')}
                  className="flex-1 rounded bg-[#315A92] px-2 py-1.5 text-[9px] font-semibold text-white hover:bg-[#3B6EAE] disabled:opacity-40 disabled:cursor-not-allowed">
                  Replace Stack
                </button>
                <button type="button" disabled={disabled} onClick={() => onApply(instantiateEffectStack(template.effects), 'merge')}
                  className="flex-1 rounded border border-[#3A4657] bg-[#202B3A] px-2 py-1.5 text-[9px] font-semibold text-[#C8D7EC] hover:bg-[#2B3A4E] disabled:opacity-40 disabled:cursor-not-allowed">
                  Merge
                </button>
                <button type="button" onClick={() => exportTemplate(template)} title="Export .kxtemplate"
                  className="rounded border border-[#343A46] bg-[#202630] p-1.5 text-[#AEB9C9] hover:text-white">
                  <Download className="h-3 w-3" />
                </button>
                {isCustom && <button type="button" onClick={() => removeTemplate(template)} title="Delete custom template"
                  className="rounded border border-[#4A3035] bg-[#2A1B20] p-1.5 text-[#FCA5A5] hover:bg-[#47242C]">
                  <Trash2 className="h-3 w-3" />
                </button>}
              </div>
            </article>
          );
        })}
        {filtered.length === 0 && <div className="rounded border border-dashed border-[#343A46] p-3 text-center text-[10px] text-[#818B9B]">No matching templates found.</div>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-[#2A323E] pt-2">
        <span className="text-[9px] leading-snug text-[#748094]">Editable effects and keyframes are preserved in .kxtemplate files.</span>
        <button type="button" onClick={() => exportTemplate(BUILT_IN_EFFECT_TEMPLATES[0])} title="Export a sample template"
          className="shrink-0 text-[9px] text-[#8DB9F1] hover:text-white"><Upload className="mr-1 inline h-3 w-3" />Sample</button>
      </div>
      {notice && <div className="text-[9px] text-[#8FC6B7]" role="status">{notice}</div>}
    </section>
  );
};
