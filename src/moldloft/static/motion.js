import {graphDwellMs} from './camera.js';
import {byId} from './ui.js';

const key = 'moldloft.motion.v1';

function readPreference() {
  try {
    const value = localStorage.getItem(key);
    if (value === 'on' || value === 'off') return value;
  } catch { /* Fall back to the system setting. */ }
  return null;
}

// The preference covers nonessential motion only. Camera gestures and
// selection stay available when the async decoration module is absent.
export class Motion {
  constructor(atlas, canvas) {
    this.atlas = atlas;
    this.canvas = canvas;
    this.checkbox = byId('motion-toggle');
    this.reset = byId('motion-reset');
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.preferred = readPreference();
    this.reduce.onchange = () => this.update();
    this.checkbox.onchange = () => this.set(this.checkbox.checked ? 'on' : 'off');
    this.reset.onclick = event => {
      event.stopPropagation();
      this.checkbox.focus();
      this.set(null);
    };
    this.update();
  }

  set(preference) {
    this.preferred = preference;
    try {
      if (preference === null) localStorage.removeItem(key);
      else localStorage.setItem(key, preference);
    } catch { /* The current tab still honors the choice. */ }
    this.update();
  }

  update() {
    const automatic = this.preferred === null;
    const enabled = automatic ? !this.reduce.matches : this.preferred === 'on';
    this.reset.hidden = automatic;
    byId('motion-status').textContent = automatic
      ? (enabled ? '跟随系统 · 已开启' : '系统偏好减少动态效果，可手动开启')
      : (enabled ? '已手动开启' : '已手动关闭');
    this.checkbox.checked = enabled;
    document.documentElement.dataset.motion = enabled ? 'on' : 'off';
    this.canvas.setMotionEnabled(enabled);
    this.show(this.scene);
  }

  show(scene) {
    this.scene = scene;
    const active = this.checkbox.checked ? scene : null;
    if (this.active === active) return;
    this.active = active;
    this.detach?.();
    this.detach = null;
    if (!active) return;
    const graph = active === 'graph';
    // Floating zoom and neighborhood controls are inside the same scene.
    const surface = graph ? this.canvas.stage : this.atlas.root;
    const move = graph ? (...args) => this.canvas.look(...args) : (x,y) => this.atlas.paint(x,y);
    const mount = initial => {
      const clock = this.follow(surface, move, initial, graph ? graphDwellMs : 0,
        graph ? () => this.canvas.movement?.settled : undefined);
      if (graph) this.canvas.requestPose = clock.wake;
      this.detach = () => {
        if (graph) this.canvas.requestPose = null;
        clock.dispose();
      };
    };
    if (this.follow) {
      mount();
      return;
    }
    // A pointer may already have come to rest by the time import resolves.
    // Remember only the latest sample, and discard it on a scene change.
    const pending = new AbortController();
    const {signal} = pending;
    let pointer;
    const clear = () => { pointer = null; };
    surface.addEventListener('pointermove', event => { pointer = event; }, {signal});
    for (const type of ['pointerleave', 'pointercancel', 'pointerdown']) {
      surface.addEventListener(type, clear, {signal});
    }
    window.addEventListener('blur', clear, {signal});
    document.addEventListener('visibilitychange', clear, {signal});
    this.detach = () => pending.abort();
    import('./parallax.js').then(({followPointer}) => {
      this.follow = followPointer;
      if (signal.aborted) return;
      pending.abort();
      mount(pointer);
    }).catch(() => pending.abort()); // The static scene stays operable.
  }
}
