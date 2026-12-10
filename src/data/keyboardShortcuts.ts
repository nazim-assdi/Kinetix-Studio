export type ShortcutAction =
  | 'playPause' | 'save' | 'openProject' | 'newSequence' | 'exportVideo' | 'exportProject'
  | 'selectAll' | 'selectTool' | 'razorTool' | 'penTool' | 'pinTool' | 'maskTool'
  | 'textLayer' | 'shapeLayer' | 'toggleSnapping' | 'addMarker' | 'workAreaIn' | 'workAreaOut'
  | 'previousFrame' | 'nextFrame' | 'previousEditPoint' | 'nextEditPoint'
  | 'addEdit' | 'addEditAllTracks' | 'splitSelectedLayers'
  | 'nudgeSelectedLeft' | 'nudgeSelectedRight' | 'nudgeSelectedLeft5' | 'nudgeSelectedRight5'
  | 'revealAnimatedProperties'
  | 'rateStretchTool'
  | 'duplicate' | 'rippleDelete' | 'delete' | 'undo' | 'redo'
  | 'openGraphEditor' | 'open3DStudio' | 'openEffectsLibrary' | 'openTransitionsLibrary'
  | 'openPresetsLibrary' | 'openSfxLibrary' | 'openColorLibrary' | 'openAudioLibrary';

export type ShortcutBindings = Record<ShortcutAction, string>;

export const DEFAULT_SHORTCUT_BINDINGS: ShortcutBindings = {
  playPause: 'Space', save: 'Ctrl+S', openProject: 'Ctrl+O',
  newSequence: 'Ctrl+Shift+N', exportVideo: 'Ctrl+Shift+E', exportProject: 'Ctrl+Shift+S',
  selectAll: 'Ctrl+A', selectTool: 'V', razorTool: 'C', penTool: 'G', pinTool: 'Y',
  maskTool: 'M', textLayer: 'T', shapeLayer: 'Shift+R', rateStretchTool: 'R', toggleSnapping: 'S', addMarker: 'Alt+M',
  workAreaIn: 'I', workAreaOut: 'O', previousFrame: 'ArrowLeft', nextFrame: 'ArrowRight',
  previousEditPoint: 'ArrowUp', nextEditPoint: 'ArrowDown',
  addEdit: 'Ctrl+K', addEditAllTracks: 'Ctrl+Shift+K', splitSelectedLayers: 'Ctrl+Shift+D',
  nudgeSelectedLeft: 'Alt+ArrowLeft', nudgeSelectedRight: 'Alt+ArrowRight',
  nudgeSelectedLeft5: 'Alt+Shift+ArrowLeft', nudgeSelectedRight5: 'Alt+Shift+ArrowRight',
  revealAnimatedProperties: 'U', rateStretchTool: 'R',
  duplicate: 'Ctrl+D', rippleDelete: 'Shift+Delete', delete: 'Delete', undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z',
  openGraphEditor: 'Ctrl+Shift+G', open3DStudio: 'Ctrl+Shift+3',
  openEffectsLibrary: 'Ctrl+Alt+E', openTransitionsLibrary: 'Ctrl+Alt+T',
  openPresetsLibrary: 'Ctrl+Alt+P', openSfxLibrary: 'Ctrl+Alt+S',
  openColorLibrary: 'Ctrl+Alt+C', openAudioLibrary: 'Ctrl+Alt+A',
};

export const SHORTCUT_DESCRIPTIONS: Record<ShortcutAction, string> = {
  playPause: 'Play / pause timeline playback', save: 'Save current project',
  openProject: 'Open project manager', newSequence: 'Create a new sequence',
  exportVideo: 'Open video render / export', exportProject: 'Export editable project file',
  selectAll: 'Select all timeline clips', selectTool: 'Selection / move tool',
  razorTool: 'Razor split tool', penTool: 'Bezier path tool', pinTool: 'Anchor / pin tool',
  maskTool: 'Mask tool', textLayer: 'Insert text layer', shapeLayer: 'Insert vector shape layer',
  rateStretchTool: 'Activate Rate Stretch tool',
  toggleSnapping: 'Toggle timeline snapping', addMarker: 'Add marker at playhead',
  workAreaIn: 'Set work-area In point', workAreaOut: 'Set work-area Out point',
  previousFrame: 'Step one frame backward', nextFrame: 'Step one frame forward',
  duplicate: 'Duplicate selected clip', rippleDelete: 'Ripple-delete selected clip',
  delete: 'Delete selected clip', undo: 'Undo last edit', redo: 'Redo last edit',
  previousEditPoint: 'Go to previous edit point', nextEditPoint: 'Go to next edit point',
  addEdit: 'Add edit at playhead on targeted tracks', addEditAllTracks: 'Add edit at playhead on all unlocked tracks',
  splitSelectedLayers: 'Split selected layers at playhead',
  nudgeSelectedLeft: 'Nudge selected clips one frame left', nudgeSelectedRight: 'Nudge selected clips one frame right',
  nudgeSelectedLeft5: 'Nudge selected clips five frames left', nudgeSelectedRight5: 'Nudge selected clips five frames right',
  revealAnimatedProperties: 'Reveal properties with keyframes in Timeline',
  openGraphEditor: 'Open Graph Editor for selected layer', open3DStudio: 'Open Kinetix 3D Orbit Preview',
  openEffectsLibrary: 'Open Effects library', openTransitionsLibrary: 'Open Transitions library',
  openPresetsLibrary: 'Open Presets library', openSfxLibrary: 'Open SFX library',
  openColorLibrary: 'Open Color tools', openAudioLibrary: 'Open Audio tools',
};

export const SHORTCUT_ACTIONS = Object.keys(DEFAULT_SHORTCUT_BINDINGS) as ShortcutAction[];
const STORAGE_KEY = 'kinetix_keyboard_shortcuts_v1';

function normalizeKeyName(key: string): string {
  const value = key.trim();
  if (!value) return '';
  if (/^space(bar)?$/i.test(value)) return 'Space';
  if (/^arrow(left|right|up|down)$/i.test(value)) return 'Arrow' + value.slice(5).toLowerCase().replace(/^./, (char) => char.toUpperCase());
  if (/^delete$/i.test(value)) return 'Delete';
  if (/^backspace$/i.test(value)) return 'Backspace';
  if (/^escape$/i.test(value)) return 'Escape';
  if (/^enter$/i.test(value)) return 'Enter';
  return value.length === 1 ? value.toUpperCase() : value;
}

export function normalizeShortcutBinding(binding: string): string {
  const parts = binding.split('+').map((part) => part.trim()).filter(Boolean);
  const modifiers = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()));
  const key = normalizeKeyName(parts[parts.length - 1] ?? '');
  if (!key) return '';
  const ordered = [
    ...(modifiers.has('ctrl') || modifiers.has('control') || modifiers.has('cmd') || modifiers.has('meta') ? ['Ctrl'] : []),
    ...(modifiers.has('alt') || modifiers.has('option') ? ['Alt'] : []),
    ...(modifiers.has('shift') ? ['Shift'] : []),
  ];
  return [...ordered, key].join('+');
}

export function shortcutFromKeyboardEvent(event: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return null;
  const key = event.code === 'Space' ? 'Space' : normalizeKeyName(event.key);
  if (!key) return null;
  const modifiers: string[] = [];
  if (event.ctrlKey || event.metaKey) modifiers.push('Ctrl');
  if (event.altKey) modifiers.push('Alt');
  if (event.shiftKey) modifiers.push('Shift');
  return [...modifiers, key].join('+');
}

export function matchesShortcut(event: KeyboardEvent, binding: string): boolean {
  const actual = shortcutFromKeyboardEvent(event);
  return Boolean(actual && normalizeShortcutBinding(actual) === normalizeShortcutBinding(binding));
}

export function readShortcutBindings(): ShortcutBindings {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}') as Partial<ShortcutBindings>;
    const merged = { ...DEFAULT_SHORTCUT_BINDINGS };
    for (const action of SHORTCUT_ACTIONS) {
      const value = saved?.[action];
      if (typeof value === 'string') merged[action] = normalizeShortcutBinding(value) || DEFAULT_SHORTCUT_BINDINGS[action];
    }
    if (normalizeShortcutBinding(merged.shapeLayer) === normalizeShortcutBinding(merged.rateStretchTool)) {
      merged.shapeLayer = 'Shift+R';
    }
    return merged;
  } catch {
    return { ...DEFAULT_SHORTCUT_BINDINGS };
  }
}

export function writeShortcutBindings(bindings: ShortcutBindings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Keep the updated bindings active for this session when storage is unavailable.
  }
}
