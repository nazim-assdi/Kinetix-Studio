import React, { useState } from 'react';
import {
  MousePointer2,
  Scissors,
  PenTool,
  Type,
  Square,
  Undo2,
  Redo2,
  Magnet,
  Download,
  HelpCircle,
  Film,
  Layers,
  Video,
  Sun,
  Crosshair,
  Scan,
  Box,
  Save,
  FolderUp,
  Sparkles,
  BarChart2,
  Captions,
  Eye,
  Grid,
  Columns2,
  Rows2,
  LayoutGrid,
  Upload,
  FileText,
  Cuboid,
  ChevronDown,
  Shapes,
  Hand,
  Paintbrush,
  Stamp,
  Eraser,
  ArrowLeftRight,
  Puzzle,
  PackagePlus,
  Monitor,
  AudioWaveform,
} from 'lucide-react';
import { LeftDockTab, MediaKind, ShapeLayerProps, ToolMode, ViewLayoutMode, WorkspacePreset } from '../types/editor';

interface TopToolbarProps {
  workspace: WorkspacePreset;
  onChangeWorkspace: (w: WorkspacePreset) => void;
  tool: ToolMode;
  onChangeTool: (t: ToolMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  snapEnabled: boolean;
  onToggleSnap: () => void;
  onQuickAddLayer: (kind: MediaKind, shapeType?: ShapeLayerProps['shapeType'], solidColor?: string) => void;
  onSaveProject: () => void;
  onOpenProjectManager: () => void;
  onNewSequence: () => void;
  onEditSequence: () => void;
  onExportProjectFile: () => void;
  onLoadProjectFile: (file: File) => void;
  saveBadgeText?: string | null;
  onOpenExport: () => void;
  onOpenShortcuts: () => void;
  onImportMedia: (files: FileList) => void;
  onImportSrt: (file: File) => void;
  autoSaveEnabled: boolean;
  onToggleAutoSave: () => void;
  onChangeLeftTab: (tab: LeftDockTab) => void;
  viewLayout: ViewLayoutMode;
  onChangeViewLayout: (layout: ViewLayoutMode) => void;
  onOpen3DPreview: () => void;
  onOpenAudioStudio: () => void;
  onOpenWorkspaceManager: () => void;
  onOpenExtensions: (startInstall?: boolean) => void;
  onOpenNMotion: () => void;
  onFitWorkspace: () => void;
  isPrecompEditing?: boolean;
  onExitPrecomp?: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  workspace,
  onChangeWorkspace,
  tool,
  onChangeTool,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  snapEnabled,
  onToggleSnap,
  onQuickAddLayer,
  onSaveProject,
  onOpenProjectManager,
  onNewSequence,
  onEditSequence,
  onExportProjectFile,
  onLoadProjectFile,
  saveBadgeText,
  onOpenExport,
  onOpenShortcuts,
  onImportMedia,
  onImportSrt,
  autoSaveEnabled,
  onToggleAutoSave,
  onChangeLeftTab,
  viewLayout,
  onChangeViewLayout,
  onOpen3DPreview,
  onOpenAudioStudio,
  onOpenWorkspaceManager,
  onOpenExtensions,
  onOpenNMotion,
  onFitWorkspace,
  isPrecompEditing = false,
  onExitPrecomp,
}) => {
  const [activeDropdown, setActiveDropdown] = useState<'file' | 'edit' | 'effect' | 'view' | 'extensions' | 'layer' | 'shape' | null>(null);
  const [selectedShapeType, setSelectedShapeType] = useState<ShapeLayerProps['shapeType']>('rect');
  const [shapeMode, setShapeMode] = useState<'shape' | 'mask'>('shape');
  const loadInputRef = React.useRef<HTMLInputElement>(null);
  const mediaInputRef = React.useRef<HTMLInputElement>(null);
  const subtitleInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('[data-kinetix-toolbar-dropdown]')) setActiveDropdown(null);
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveDropdown(null);
    };
    document.addEventListener('pointerdown', dismissOutside);
    window.addEventListener('keydown', dismissEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      window.removeEventListener('keydown', dismissEscape);
    };
  }, []);

  const workspaces: { id: WorkspacePreset; label: string; icon: React.ReactNode }[] = [
    { id: 'compositing', label: 'Compositing', icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'media', label: 'Media', icon: <Film className="h-3.5 w-3.5" /> },
    { id: 'cut', label: 'Cut', icon: <Scissors className="h-3.5 w-3.5" /> },
    { id: 'editing', label: 'Editing', icon: <MousePointer2 className="h-3.5 w-3.5" /> },
    { id: 'color', label: 'Color & FX', icon: <Sun className="h-3.5 w-3.5" /> },
    { id: 'fusion', label: 'Fusion', icon: <Box className="h-3.5 w-3.5" /> },
    { id: 'fairlight', label: 'Fairlight', icon: <BarChart2 className="h-3.5 w-3.5" /> },
    { id: 'motion3d', label: '3D & Cam', icon: <Cuboid className="h-3.5 w-3.5" /> },
  ];

  const tools: {
    id: ToolMode;
    label: string;
    shortcut: string;
    icon: React.ReactNode;
    onClick?: () => void;
  }[] = [
    {
      id: 'select',
      label: 'Selection Tool (V)',
      shortcut: 'V',
      icon: <MousePointer2 className="w-3.5 h-3.5" />,
    },
    {
      id: 'razor',
      label: 'Razor Split Tool (C)',
      shortcut: 'C',
      icon: <Scissors className="w-3.5 h-3.5" />,
    },
    {
      id: 'pen',
      label: 'Pen Bezier Path Tool (G)',
      shortcut: 'G',
      icon: <PenTool className="w-3.5 h-3.5" />,
    },
    {
      id: 'pin',
      label: 'Anchor / Pin Tool (Y)',
      shortcut: 'Y',
      icon: <Crosshair className="w-3.5 h-3.5" />,
    },
    {
      id: 'mask',
      label: 'Mask Tool (M)',
      shortcut: 'M',
      icon: <Scan className="w-3.5 h-3.5" />,
    },
    {
      id: 'roto',
      label: 'Roto Brush · Drag subject strokes (Shift add / Alt subtract)',
      shortcut: 'B',
      icon: <Scan className="w-3.5 h-3.5" />,
    },
    {
      id: 'brush',
      label: 'Paint Brush · Draw editable frame strokes',
      shortcut: 'Ctrl+B',
      icon: <Paintbrush className="w-3.5 h-3.5" />,
    },
    {
      id: 'clone',
      label: 'Clone Stamp · Alt-click to sample, then paint',
      shortcut: 'S',
      icon: <Stamp className="w-3.5 h-3.5" />,
    },
    {
      id: 'eraser',
      label: 'Eraser · Remove painted pixels',
      shortcut: 'E',
      icon: <Eraser className="w-3.5 h-3.5" />,
    },
    {
      id: 'hand',
      label: 'Hand Tool · Pan the Program Monitor (H)',
      shortcut: 'H',
      icon: <Hand className="w-3.5 h-3.5" />,
    },
    {
      id: 'text',
      label: 'Add Kinetic Text Layer (T)',
      shortcut: 'T',
      icon: <Type className="w-3.5 h-3.5" />,
      onClick: () => onQuickAddLayer('text'),
    },
    {
      id: 'shape',
      label: shapeMode === 'mask' ? 'Draw Mask (M)' : 'Add Vector Shape Layer (R)',
      shortcut: shapeMode === 'mask' ? 'M' : 'R',
      icon: <Square className="w-3.5 h-3.5" />,
      onClick: () => {
        if (shapeMode === 'mask') onChangeTool('mask');
        else onQuickAddLayer('shape', selectedShapeType);
      },
    },
  ];

  const layerOptions: { id?: string; kind: MediaKind; label: string; icon: React.ReactNode; solidColor?: string }[] = [
    { id: 'text', kind: 'text', label: 'Text Layer', icon: <Type className="w-3.5 h-3.5 text-[#A78BFA]" /> },
    { id: 'shape', kind: 'shape', label: 'Shape Layer', icon: <Square className="w-3.5 h-3.5 text-[#818CF8]" /> },
    { id: 'solid-matte', kind: 'solid', label: 'Solid Matte', icon: <Box className="w-3.5 h-3.5 text-[#38BDF8]" /> },
    { id: 'fill-color', kind: 'solid', label: 'Fill Color Layer', icon: <Paintbrush className="w-3.5 h-3.5 text-[#F9A8D4]" />, solidColor: '#FFFFFF' },
    { kind: 'null', label: 'Null Object', icon: <Crosshair className="w-3.5 h-3.5 text-[#F59E0B]" /> },
    { kind: 'adjustment', label: 'Adjustment Layer', icon: <Layers className="w-3.5 h-3.5 text-[#F472B6]" /> },
    { kind: 'camera', label: '3D Camera', icon: <Video className="w-3.5 h-3.5 text-[#F59E0B]" /> },
    { kind: 'light', label: '3D Light', icon: <Sun className="w-3.5 h-3.5 text-[#FDE047]" /> },
    { kind: 'particles', label: 'CC Particle World', icon: <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" /> },
    { kind: 'visualizer', label: 'Audio Visualizer', icon: <BarChart2 className="w-3.5 h-3.5 text-[#14B8A6]" /> },
    { kind: 'caption', label: 'Captions / SRT Track', icon: <Captions className="w-3.5 h-3.5 text-[#60A5FA]" /> },
  ];

  return (
    <header className="kinetix-app-toolbar h-12 shrink-0 bg-[#181A1F] border-b border-[#2B303A] pl-2.5 pr-36 flex items-center justify-between gap-2 select-none relative z-40 app-titlebar-drag-region">
      <input ref={loadInputRef} type="file" accept=".json,.kinetix,.kinetix.json" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) onLoadProjectFile(file); e.currentTarget.value = ''; }} />
      <input ref={mediaInputRef} type="file" multiple accept="video/*,image/*,audio/*,.psd,.ai,.svg,.srt" className="hidden" onChange={(e) => { if (e.currentTarget.files?.length) onImportMedia(e.currentTarget.files); e.currentTarget.value = ''; }} />
      <input ref={subtitleInputRef} type="file" accept=".srt,application/x-subrip,text/plain" className="hidden" onChange={(e) => { const file = e.currentTarget.files?.[0]; if (file) onImportSrt(file); e.currentTarget.value = ''; }} />

      {/* Left: Brand & Workspaces */}
      <div data-toolbar-section="navigation" className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
          <div className="w-7 h-7 rounded-md overflow-hidden border border-[#34415B] shadow-[0_0_12px_rgba(59,130,246,0.22)] shrink-0">
            <img
              src="/kinetix-icon.png"
              alt=""
              draggable={false}
              className="h-full w-full object-cover"
            />
          </div>
          <span className="text-xs font-semibold tracking-tight text-[#E6E8EC]">
            Kinetix Editor
          </span>
        </div>

        <div className="h-4 w-px bg-[#2B303A] shrink-0" />

        <nav aria-label="Application Menus" className="flex items-center gap-0.5 shrink-0 app-titlebar-no-drag">
          <div className="relative">
            <button type="button" data-kinetix-toolbar-dropdown="trigger" onClick={() => setActiveDropdown((m) => m === 'file' ? null : 'file')} aria-expanded={activeDropdown === 'file'} className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${activeDropdown === 'file' ? 'bg-[#303642] text-white' : 'text-[#C8CDD6] hover:bg-[#252932] hover:text-white'}`}>File</button>
            {activeDropdown === 'file' && (
              <div role="menu" data-kinetix-toolbar-dropdown="menu" aria-label="File Menu" className="absolute left-0 top-full mt-1 w-64 max-h-[70vh] overflow-y-auto rounded-md border border-[#303744] bg-[#181A1F] p-1.5 shadow-2xl z-[200]">
                <button type="button" role="menuitem" onClick={() => { onNewSequence(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><Film className="h-3.5 w-3.5 text-[#60A5FA]" />New Sequence…</button>
                <button type="button" role="menuitem" onClick={() => { onEditSequence(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><Film className="h-3.5 w-3.5 text-[#A78BFA]" />Sequence Settings…</button>
                <button type="button" role="menuitem" onClick={() => { onSaveProject(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><Save className="h-3.5 w-3.5 text-[#14B8A6]" />Save Project</button>
                <button type="button" role="menuitem" onClick={() => { onOpenProjectManager(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><FolderUp className="h-3.5 w-3.5 text-[#60A5FA]" />Project Manager / Folders</button>
                <button type="button" role="menuitem" onClick={() => { loadInputRef.current?.click(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><FolderUp className="h-3.5 w-3.5 text-[#60A5FA]" />Import Project File (.kinetix.json)</button>
                <button type="button" role="menuitem" onClick={() => { mediaInputRef.current?.click(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><Upload className="h-3.5 w-3.5 text-[#60A5FA]" />Import Media / PSD / AI / SVG</button>
                <button type="button" role="menuitem" onClick={() => { subtitleInputRef.current?.click(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><Captions className="h-3.5 w-3.5 text-[#93C5FD]" />Import SRT Subtitles</button>
                <div className="my-1 border-t border-[#2B303A]" />
                <button type="button" role="menuitem" onClick={() => { onExportProjectFile(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><FileText className="h-3.5 w-3.5 text-[#A78BFA]" />Export Project File (.kinetix.json)</button>
                <button type="button" role="menuitem" onClick={() => { onOpenExport(); setActiveDropdown(null); }} className="w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><Film className="h-3.5 w-3.5 text-[#3B82F6]" />Render / Export Video</button>
                <div className="my-1 border-t border-[#2B303A]" />
                <button type="button" role="menuitemcheckbox" aria-checked={autoSaveEnabled} onClick={onToggleAutoSave} className="w-full flex items-center justify-between rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><span>Auto Save</span><span className={autoSaveEnabled ? 'text-[#34D399]' : 'text-[#9BA1AD]'}>{autoSaveEnabled ? 'On' : 'Off'}</span></button>
              </div>
            )}
          </div>
          <div className="relative">
            <button type="button" data-kinetix-toolbar-dropdown="trigger" onClick={() => setActiveDropdown((m) => m === 'edit' ? null : 'edit')} aria-expanded={activeDropdown === 'edit'} className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${activeDropdown === 'edit' ? 'bg-[#303642] text-white' : 'text-[#C8CDD6] hover:bg-[#252932] hover:text-white'}`}>Edit</button>
            {activeDropdown === 'edit' && (
              <div role="menu" data-kinetix-toolbar-dropdown="menu" aria-label="Edit Menu" className="absolute left-0 top-full mt-1 w-56 rounded-md border border-[#303744] bg-[#181A1F] p-1.5 shadow-2xl z-[100]">
                <button type="button" role="menuitem" onClick={() => { onOpenShortcuts(); setActiveDropdown(null); }} className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><HelpCircle className="h-3.5 w-3.5 text-[#A78BFA]" />Keyboard Shortcuts…</button>
              </div>
            )}
          </div>
          <div className="relative">
            <button type="button" data-kinetix-toolbar-dropdown="trigger" onClick={() => setActiveDropdown((m) => m === 'effect' ? null : 'effect')} aria-expanded={activeDropdown === 'effect'} className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${activeDropdown === 'effect' ? 'bg-[#303642] text-white' : 'text-[#C8CDD6] hover:bg-[#252932] hover:text-white'}`}>FX / SFX</button>
            {activeDropdown === 'effect' && (
              <div role="menu" data-kinetix-toolbar-dropdown="menu" aria-label="Effect Menu" className="absolute left-0 top-full mt-1 w-48 rounded-md border border-[#303744] bg-[#181A1F] p-1 shadow-2xl z-[80]">
                {([
                  ['effects', 'Core Effects'], ['packs', 'FX Library'], ['sfx', 'SFX Library'], ['transitions', 'Transitions'],
                ] as [LeftDockTab, string][]).map(([tab, label]) => (
                  <button key={tab} type="button" role="menuitem" onClick={() => { onChangeLeftTab(tab); setActiveDropdown(null); }} className="w-full rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]">{label}</button>
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <button type="button" data-kinetix-toolbar-dropdown="trigger" onClick={() => setActiveDropdown((m) => m === 'view' ? null : 'view')} aria-expanded={activeDropdown === 'view'} className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${activeDropdown === 'view' ? 'bg-[#303642] text-white' : 'text-[#C8CDD6] hover:bg-[#252932] hover:text-white'}`}>View</button>
            {activeDropdown === 'view' && (
              <div role="menu" data-kinetix-toolbar-dropdown="menu" aria-label="View Menu" className="absolute left-0 top-full mt-1 w-52 rounded-md border border-[#303744] bg-[#181A1F] p-1 shadow-2xl z-[80]">
                <button type="button" role="menuitem" onClick={() => { onOpen3DPreview(); setActiveDropdown(null); }} className="mb-1 flex w-full items-center gap-2 rounded border border-[#344A63] bg-[#1B2D42] px-2.5 py-2 text-left text-xs font-semibold text-[#DCEBFF] hover:bg-[#29425F]"><Cuboid className="h-3.5 w-3.5" />Open 3D Orbit Preview</button>
                <button type="button" role="menuitem" onClick={() => { onOpenAudioStudio(); setActiveDropdown(null); }} className="mb-1 flex w-full items-center gap-2 rounded border border-[#68503B] bg-[#30271F] px-2.5 py-2 text-left text-xs font-semibold text-[#F2D4B5] hover:bg-[#493827]"><AudioWaveform className="h-3.5 w-3.5" />Open Kinetix Audio Studio</button>
                <button type="button" role="menuitem" onClick={() => { onOpenWorkspaceManager(); setActiveDropdown(null); }} className="mb-1 flex w-full items-center gap-2 rounded border border-[#344255] bg-[#17202B] px-2.5 py-2 text-left text-xs font-semibold text-[#C9D8EA] hover:bg-[#25364B]"><LayoutGrid className="h-3.5 w-3.5" />Manage Custom Workspaces</button>
                <button type="button" role="menuitem" onClick={() => { onFitWorkspace(); setActiveDropdown(null); }} className="mb-1 flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]"><Monitor className="h-3.5 w-3.5 text-[#93C5FD]" />Fit Workspace to Screen</button>
                <div className="mb-1 border-t border-[#2B303A]" />
                {([
                  ['1-view', 'Single View', <Eye className="h-3.5 w-3.5" />],
                  ['2-views-h', 'Two Views Horizontal', <Columns2 className="h-3.5 w-3.5" />],
                  ['2-views-v', 'Two Views Vertical', <Rows2 className="h-3.5 w-3.5" />],
                  ['4-views', 'Quad View', <LayoutGrid className="h-3.5 w-3.5" />],
                ] as [ViewLayoutMode, string, React.ReactNode][]).map(([layout, label, icon]) => (
                  <button key={layout} type="button" role="menuitemradio" aria-checked={viewLayout === layout} onClick={() => { onChangeViewLayout(layout); setActiveDropdown(null); }} className={`w-full flex items-center gap-2 rounded px-2.5 py-2 text-left text-xs hover:bg-[#252B35] ${viewLayout === layout ? 'text-[#93C5FD]' : 'text-[#E6E8EC]'}`}>{icon}{label}</button>
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <button type="button" data-kinetix-toolbar-dropdown="trigger"
              onClick={() => setActiveDropdown((menu) => menu === 'extensions' ? null : 'extensions')}
              aria-expanded={activeDropdown === 'extensions'}
              className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] font-semibold transition-colors ${activeDropdown === 'extensions' ? 'bg-[#303642] text-white' : 'text-[#C8CDD6] hover:bg-[#252932] hover:text-white'}`}>
              <Puzzle className="h-3.5 w-3.5 text-[#9BC4F4]" />Extensions
            </button>
            {activeDropdown === 'extensions' && (
              <div role="menu" data-kinetix-toolbar-dropdown="menu" aria-label="Extensions Menu"
                className="absolute left-0 top-full z-[120] mt-1 w-56 rounded-md border border-[#303744] bg-[#181A1F] p-1.5 shadow-2xl">
                <button type="button" role="menuitem" onClick={() => { onOpenNMotion(); setActiveDropdown(null); }}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs font-semibold text-[#E6E8EC] hover:bg-[#252B35]">
                  <Sparkles className="h-3.5 w-3.5 text-[#93C5FD]" />N Motion <span className="ml-auto rounded bg-[#243D57] px-1.5 py-0.5 text-[8px] font-bold tracking-wide text-[#BBDFFF]">BUILT-IN</span>
                </button>
                <div className="my-1 border-t border-[#2B303A]" />
                <button type="button" role="menuitem" onClick={() => { onOpenExtensions(false); setActiveDropdown(null); }}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]">
                  <Puzzle className="h-3.5 w-3.5 text-[#93C5FD]" />Manage / Launch Extensions…
                </button>
                <button type="button" role="menuitem" onClick={() => { onOpenExtensions(true); setActiveDropdown(null); }}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-[#E6E8EC] hover:bg-[#252B35]">
                  <PackagePlus className="h-3.5 w-3.5 text-[#7DD3C7]" />Install Extension Package…
                </button>
                <div className="my-1 border-t border-[#2B303A]" />
                <div className="px-2.5 py-1 text-[9px] leading-relaxed text-[#8290A3]">Kinetix panels · Adobe CEP / UXP manifest detection · OpenFX remains in Effects</div>
              </div>
            )}
          </div>
        </nav>

        <div className="h-4 w-px bg-[#2B303A] shrink-0" />

        <nav
          aria-label="Workspace Presets"
          className="flex items-center gap-0.5 bg-[#111215] p-0.5 rounded-md border border-[#262B34] app-titlebar-no-drag"
        >
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              type="button"
              onClick={() => onChangeWorkspace(ws.id)}
              title={ws.label}
              aria-label={ws.label}
              aria-pressed={workspace === ws.id}
              className={`flex items-center justify-center rounded p-1.5 transition-colors shrink-0 ${
                workspace === ws.id
                  ? 'bg-[#282D37] text-white'
                  : 'text-[#9BA1AD] hover:text-[#E6E8EC] hover:bg-[#202329]'
              }`}
            >
              {ws.icon}
            </button>
          ))}
        </nav>
        {isPrecompEditing && <button type="button" onClick={onExitPrecomp} title="Save nested composition changes and return to the parent sequence" className="shrink-0 rounded border border-[#3B82F6]/50 bg-[#172A42] px-2 py-1 text-[10px] font-semibold text-[#C4DEFF] hover:bg-[#203B5E]">← Parent Sequence</button>}
      </div>

      {/* Center: Primary Tools + New AE Layer Menu */}
      <div data-toolbar-section="editing" className="flex items-center gap-2 app-titlebar-no-drag">
        <div
          role="toolbar"
          aria-label="Editing Tools"
          className="flex items-center gap-1 bg-[#111215] p-0.5 rounded-md border border-[#262B34]"
        >
          {tools.map((t) => {
            const active = t.id === 'shape'
              ? (shapeMode === 'mask' ? tool === 'mask' : tool === 'shape')
              : tool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                title={t.label}
                aria-label={t.label}
                aria-pressed={active}
                onClick={() => {
                  onChangeTool(t.id);
                  t.onClick?.();
                }}
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#3B82F6] text-white'
                    : 'text-[#9BA1AD] hover:text-white hover:bg-[#202329]'
                }`}
              >
                {t.icon}
              </button>
            );
          })}
          <div className="relative">
            <button type="button" data-kinetix-toolbar-dropdown="trigger" onClick={() => setActiveDropdown((open) => open === 'shape' ? null : 'shape')}
              aria-label="Shape and mask tools" aria-expanded={activeDropdown === 'shape'}
              title="Shape / mask mode and vector shape library"
              className="flex items-center gap-1 rounded border border-[#2B303A] bg-[#111215] px-2 py-1 text-[#C8CDD6] hover:bg-[#202833] hover:text-white">
              <Shapes className="h-3.5 w-3.5" /><ChevronDown className="h-3 w-3" />
            </button>
            {activeDropdown === 'shape' && (
              <div role="menu" data-kinetix-toolbar-dropdown="menu" aria-label="Shape and mask options" className="absolute right-0 top-full z-[200] mt-1 w-56 max-h-[62vh] overflow-y-auto rounded-lg border border-[#303744] bg-[#181A1F] p-2 shadow-2xl">
                <div className="px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[#7F8FA5]">Tool mode</div>
                <div className="grid grid-cols-2 gap-1">
                  <button type="button" role="menuitemradio" aria-checked={shapeMode === 'shape'} onClick={() => { setShapeMode('shape'); onChangeTool('shape'); setActiveDropdown(null); }}
                    className={`flex items-center justify-center gap-1 rounded px-2 py-1.5 text-[10px] ${shapeMode === 'shape' ? 'bg-[#28466A] text-white' : 'bg-[#222833] text-[#AEBBCD]'}`}>
                    <Square className="h-3 w-3" /> Shape
                  </button>
                  <button type="button" role="menuitemradio" aria-checked={shapeMode === 'mask'} onClick={() => { setShapeMode('mask'); onChangeTool('mask'); setActiveDropdown(null); }}
                    className={`flex items-center justify-center gap-1 rounded px-2 py-1.5 text-[10px] ${shapeMode === 'mask' ? 'bg-[#28466A] text-white' : 'bg-[#222833] text-[#AEBBCD]'}`}>
                    <Scan className="h-3 w-3" /> Mask
                  </button>
                </div>
                <div className="px-2 pb-1 pt-3 text-[9px] font-bold uppercase tracking-wide text-[#7F8FA5]">Vector shape</div>
                <div className="grid grid-cols-2 gap-1">
                  {([
                    ['rect','Rectangle'],['rounded-rect','Rounded rectangle'],['circle','Circle'],['ellipse','Ellipse'],
                    ['triangle','Triangle'],['diamond','Diamond'],['pentagon','Pentagon'],['hexagon','Hexagon'],
                    ['heptagon','Heptagon'],['octagon','Octagon'],['star','Star'],['star-6','Six-point star'],
                    ['burst','Burst'],['heart','Heart'],['arrow','Arrow'],['chevron','Chevron'],
                    ['cross','Cross'],['plus','Plus'],['minus','Minus'],['trapezoid','Trapezoid'],
                    ['parallelogram','Parallelogram'],['speech-bubble','Speech bubble'],['cloud','Cloud'],['lightning','Lightning'],
                    ['line','Line'],['lower-third','Lower third'],['ring','Ring'],['polygon','Polygon'],
                  ] as [ShapeLayerProps['shapeType'], string][]).map(([value,label]) => (
                    <button key={value} type="button" role="menuitemradio" aria-checked={selectedShapeType === value}
                      onClick={() => { setSelectedShapeType(value); setShapeMode('shape'); onChangeTool('shape'); setActiveDropdown(null); }}
                      className={`flex items-center gap-1.5 rounded px-2 py-1.5 text-left text-[9px] ${selectedShapeType === value ? 'bg-[#28466A] text-white' : 'text-[#B9C5D5] hover:bg-[#252F3C]'}`}>
                      <Shapes className="h-3 w-3 shrink-0" /><span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* + New Layer Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setActiveDropdown((o) => o === 'layer' ? null : 'layer')}
            aria-label="Add layer"
            title="Add layer"
            aria-expanded={activeDropdown === 'layer'}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#232730] hover:bg-[#2C313D] border border-[#323845] text-xs font-medium text-[#E6E8EC] whitespace-nowrap shrink-0"
          >
            <Layers className="w-3.5 h-3.5 text-[#8B5CF6]" />
          </button>

          {activeDropdown === 'layer' && (
            <div role="menu" data-kinetix-toolbar-dropdown="menu"
              className="absolute left-0 top-full mt-1 w-48 bg-[#181A1F] border border-[#2B303A] rounded-md shadow-2xl py-1 z-50"
            >
              {layerOptions.map((opt) => (
                <button
                  key={opt.id ?? opt.label}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onQuickAddLayer(opt.kind, undefined, opt.solidColor);
                    setActiveDropdown(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-xs text-[#E6E8EC] hover:bg-[#252932] flex items-center gap-2"
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-[#2B303A]" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#252932] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
            className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#252932] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleSnap}
            title="Toggle Timeline Snapping (S)"
            aria-label="Toggle Timeline Snapping"
            aria-pressed={snapEnabled}
            className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              snapEnabled
                ? 'bg-[#252932] text-[#3B82F6] border border-[#3B82F6]/40'
                : 'text-[#9BA1AD] hover:text-white hover:bg-[#252932] border border-transparent'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Right: Save status and shortcuts */}
      <div data-toolbar-section="actions" className="flex items-center gap-1.5 shrink-0 app-titlebar-no-drag">
        <button
          type="button"
          data-toolbar-action="save"
          onClick={onSaveProject}
          title="Save Project · Ctrl+S"
          aria-label="Save Project"
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#426A98] bg-gradient-to-b from-[#27476B] to-[#1A3452] px-2.5 text-[10px] font-semibold text-[#E5F1FF] shadow-[0_2px_8px_rgba(0,0,0,0.18)] transition-colors hover:border-[#6FA7E7] hover:from-[#315A86] hover:to-[#234568] active:translate-y-px"
        >
          <Save className="h-3.5 w-3.5" />
          <span>Save</span>
        </button>
        <button
          type="button"
          data-toolbar-action="autosave"
          onClick={onToggleAutoSave}
          aria-pressed={autoSaveEnabled}
          title={autoSaveEnabled ? 'Auto Save is on · Click to turn off' : 'Auto Save is off · Click to turn on'}
          aria-label={autoSaveEnabled ? 'Turn Auto Save off' : 'Turn Auto Save on'}
          className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[9px] font-semibold transition-colors ${
            autoSaveEnabled
              ? 'border-[#2D786B] bg-[#142D2A] text-[#9CE8D8] hover:bg-[#1B3D37]'
              : 'border-[#4A5260] bg-[#202630] text-[#AAB6C6] hover:bg-[#2B3442]'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${autoSaveEnabled ? 'bg-[#4CD6B1] shadow-[0_0_7px_rgba(76,214,177,0.55)]' : 'bg-[#7D8797]'}`} />
          <span>Auto</span>
          <span className="font-mono-tabular">{autoSaveEnabled ? 'ON' : 'OFF'}</span>
        </button>
        {saveBadgeText && <span role="status" aria-live="polite" title="Project save status" className="max-w-[190px] truncate rounded-md border border-[#286B61]/60 bg-[#10251F] px-2 py-1 text-[9px] font-medium text-[#8FE2CD]">{saveBadgeText}</span>}
      </div>
    </header>
  );
};
