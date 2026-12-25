// Local theme preference, shared by the palette and item sounds.
const STORAGE_KEY = 'moldloft.theme.v1';
export const THEMES = Object.freeze([
  {id: 'endfield', label: '终末地 · Endfield'},
  {id: 'monokai', label: 'Monokai'},
  {id: 'loft', label: '放样间 · Loft'},
]);
export const DEFAULT_THEME = 'endfield';
const VALID_IDS = new Set(THEMES.map(theme => theme.id));

// Base semitones relative to the blue accent. The mixer sets the spread
// and register for clicks and hovers. Gray notes bypass this map entirely.
const fourths = {danger: -5, info: 0, struct: 5, attn: 10};
const b6 = {danger: -4, info: 0, struct: 3, attn: 5};
const pitches = theme => theme === 'loft' || theme === 'monokai' ? b6 : fourths;

export function accentPitch(theme, tone) {
  const steps = pitches(theme);
  return Object.hasOwn(steps, tone) ? steps[tone] : 0;
}

// Extra voices in semitones above blue, keyed by unordered endpoint colors.
// Each row holds Endfield and B6 respectively. Gray has no pitch of its own.
const edgeFills = {
  'danger:info':   [[-8], [3]],
  'info:struct':   [[-3], [-4]],
  'attn:struct':   [[2], [-4]],
  'attn:danger':   [[3], [0]],
  'danger:struct': [[-2], [0]],
  'attn:info':     [[3], [-4]],
  'danger:muted':  [[-13,-10], [3,0]],
  'info:muted':    [[-8,-5], [3,-4]],
  'muted:struct':  [[-3,0], [-4,0]],
  'attn:muted':    [[2,5], [-4,0]],
};

// Return [semitones, amplitude] in pitch order. Identical or unmapped
// endpoints keep the ordinary open cue, including its cached buffer.
export function edgeChord(theme, source, target) {
  const pair = [source, target].sort();
  const fills = edgeFills[pair.join(':')];
  if (!fills) return null;
  const steps = pitches(theme);
  const [extra, support] = fills[steps === b6 ? 1 : 0];
  const chord = pair.filter(tone => tone !== 'muted').map(tone => [steps[tone], 1]);
  // Open up the whole step between yellow and green in the B6 palette.
  if (steps === b6 && pair[0] === 'attn' && pair[1] === 'struct') chord[0][0] -= 12;
  if (support === undefined) chord.push([extra, .46]);
  else chord.push([extra, .32], [support, .58]);
  return chord.sort(([a],[b]) => a - b);
}

export function loadTheme(storage = globalThis.localStorage) {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    return VALID_IDS.has(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveTheme(id, storage = globalThis.localStorage) {
  const resolved = VALID_IDS.has(id) ? id : DEFAULT_THEME;
  try { storage?.setItem(STORAGE_KEY, resolved); }
  catch {}
  return resolved;
}

export function applyTheme(id, root = globalThis.document?.documentElement) {
  const resolved = VALID_IDS.has(id) ? id : DEFAULT_THEME;
  if (root?.dataset) root.dataset.theme = resolved;
  return resolved;
}

export class ThemeManager {
  constructor(select, {storage = globalThis.localStorage, root = globalThis.document?.documentElement, onChange} = {}) {
    this.select = select;
    this.storage = storage;
    this.root = root;
    this.onChange = onChange;
    if (this.select?.replaceChildren && globalThis.document?.createElement) {
      this.select.replaceChildren(...THEMES.map(({id, label}) => {
        const option = globalThis.document.createElement('option');
        option.value = id;
        option.textContent = label;
        return option;
      }));
    }
    this.current = applyTheme(loadTheme(this.storage), this.root);
    if (this.select) {
      this.select.value = this.current;
      this.select.addEventListener('change', () => this.set(this.select.value));
    }
  }

  set(id) {
    const resolved = applyTheme(id, this.root);
    this.current = saveTheme(resolved, this.storage);
    if (this.select) this.select.value = this.current;
    this.onChange?.(this.current);
    return this.current;
  }
}
