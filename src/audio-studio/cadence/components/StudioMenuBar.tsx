import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { WorkspaceView } from '../types/daw';

type MenuName = 'File' | 'Edit' | 'View';

interface StudioMenuBarProps {
  canUndo: boolean;
  canRedo: boolean;
  activeView: WorkspaceView;
  onUndo: () => void;
  onRedo: () => void;
  onSaveProject: () => void;
  onLoadProject: (file: File) => void;
  onImportAudio: (file: File) => void;
  onOpenExport: () => void;
  onSelectView: (view: WorkspaceView) => void;
  onClose?: () => void;
}

const VIEW_ITEMS: { id: WorkspaceView; label: string }[] = [
  { id: 'arrange', label: 'Arrange & Video' },
  { id: 'mixer', label: 'Mixer & Mastering' },
  { id: 'fx', label: 'DSP & Patchbay' },
  { id: 'record', label: 'Record Studio' },
  { id: 'generative', label: 'Generative & Stems' },
  { id: 'ecosystem', label: 'Macros & Store' },
];

export function StudioMenuBar({
  canUndo,
  canRedo,
  activeView,
  onUndo,
  onRedo,
  onSaveProject,
  onLoadProject,
  onImportAudio,
  onOpenExport,
  onSelectView,
  onClose,
}: StudioMenuBarProps) {
  const [openMenu, setOpenMenu] = useState<MenuName | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenMenu(null);
        return;
      }

      const target = event.target as HTMLElement | null;
      const isEditingText = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if (isEditingText || !(event.ctrlKey || event.metaKey)) return;

      if (event.key.toLowerCase() === 'o') {
        event.preventDefault();
        projectInputRef.current?.click();
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        onSaveProject();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onSaveProject]);

  const runAction = (action: () => void) => {
    setOpenMenu(null);
    action();
  };

  const menuButtonClass = (menu: MenuName) =>
    `px-3 h-8 rounded-md text-[12px] font-semibold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D09A64] [-webkit-app-region:no-drag] ${
      openMenu === menu
        ? 'bg-[#41463D] text-[#F0D0A9]'
        : 'text-[#C6C5B9] hover:bg-[#3A3F36] hover:text-[#F0EBDD]'
    }`;

  const itemClass = (disabled = false) =>
    `w-full flex items-center justify-between gap-6 px-3 py-2 text-left text-[12px] rounded-md transition-colors ${
      disabled
        ? 'text-[#777B70] cursor-not-allowed'
        : 'text-[#E5E2D6] hover:bg-[#454A40] hover:text-white'
    }`;

  const openProjectPicker = () => projectInputRef.current?.click();
  const openAudioPicker = () => audioInputRef.current?.click();

  return (
    <div
      ref={rootRef}
      className="relative z-50 h-9 shrink-0 flex items-center gap-1 px-3 bg-[#242720] border-b border-white/[0.09] select-none [-webkit-app-region:drag]"
      data-testid="studio-menubar"
    >
      <span className="mr-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#929487]">
        Cadence
      </span>

      {(['File', 'Edit', 'View'] as MenuName[]).map((menu) => (
        <div key={menu} className="relative [-webkit-app-region:no-drag]">
          <button
            type="button"
            className={menuButtonClass(menu)}
            aria-haspopup="menu"
            aria-expanded={openMenu === menu}
            onClick={() => setOpenMenu((current) => (current === menu ? null : menu))}
            onMouseEnter={() => {
              if (openMenu !== null) setOpenMenu(menu);
            }}
          >
            {menu}
          </button>

          {openMenu === menu && (
            <div
              role="menu"
              aria-label={`${menu} menu`}
              className="absolute left-0 top-[calc(100%+5px)] min-w-[224px] rounded-lg border border-white/[0.12] bg-[#33382F] p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.42)]"
            >
              {menu === 'File' && (
                <>
                  <button type="button" role="menuitem" className={itemClass()} onClick={() => runAction(openProjectPicker)}>
                    <span>Open Project…</span><span className="text-[10px] text-[#96998C]">Ctrl+O</span>
                  </button>
                  <button type="button" role="menuitem" className={itemClass()} onClick={() => runAction(() => onSaveProject())}>
                    <span>Save Project</span><span className="text-[10px] text-[#96998C]">Ctrl+S</span>
                  </button>
                  <div className="my-1.5 border-t border-white/[0.1]" />
                  <button type="button" role="menuitem" className={itemClass()} onClick={() => runAction(openAudioPicker)}>
                    <span>Import Audio…</span>
                  </button>
                  <button type="button" role="menuitem" className={itemClass()} onClick={() => runAction(onOpenExport)}>
                    <span>Export / Render…</span>
                  </button>
                </>
              )}

              {menu === 'Edit' && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canUndo}
                    className={itemClass(!canUndo)}
                    onClick={() => runAction(onUndo)}
                  >
                    <span>Undo</span><span className="text-[10px] opacity-70">Ctrl+Z</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canRedo}
                    className={itemClass(!canRedo)}
                    onClick={() => runAction(onRedo)}
                  >
                    <span>Redo</span><span className="text-[10px] opacity-70">Ctrl+Shift+Z</span>
                  </button>
                </>
              )}

              {menu === 'View' && (
                <>
                  {VIEW_ITEMS.map((view) => (
                    <button
                      key={view.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={activeView === view.id}
                      className={`${itemClass()} ${activeView === view.id ? 'bg-[#484D43] text-[#E7B985]' : ''}`}
                      onClick={() => runAction(() => onSelectView(view.id))}
                    >
                      <span>{view.label}</span>
                      {activeView === view.id && <span aria-hidden="true" className="text-[#D09A64]">✓</span>}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      ))}

      <div className="ml-auto flex items-center gap-2 pr-3 text-[9px] font-semibold tracking-[0.12em] text-[#898D80] [-webkit-app-region:no-drag]">
        DARK · EYE COMFORT
      </div>

      <div className="h-full flex items-center border-l border-white/[0.08] pl-2 [-webkit-app-region:no-drag]">
        <button
          type="button"
          disabled={!onClose}
          className="w-9 h-8 inline-flex items-center justify-center rounded-md text-[#BFC1B4] hover:bg-[#A6453C] hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D09A64] disabled:cursor-not-allowed disabled:opacity-40"
          title="Close Audio Studio and return to Kinetix"
          aria-label="Close Audio Studio and return to Kinetix"
          onClick={onClose}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <input
        ref={projectInputRef}
        type="file"
        accept=".cadence,.json,application/octet-stream,application/json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onLoadProject(file);
          event.target.value = '';
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.flac,.ogg,.aac,.m4a"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onImportAudio(file);
          event.target.value = '';
        }}
      />
    </div>
  );
}
