import {byId} from './ui.js';

const key = 'moldloft.motion.v1';

export function motionOn(storage) {
  try { return (storage ?? globalThis.localStorage).getItem(key) !== 'off'; }
  catch { return true; }
}

// The preference covers nonessential motion only. Camera gestures and
// selection stay available when the async decoration module is absent.
export class Motion {
  constructor(atlas, canvas) {
    this.atlas = atlas;
    this.canvas = canvas;
    this.checkbox = byId('motion-toggle');
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.preferred = motionOn();
    this.reduce.onchange = () => this.update();
    this.checkbox.onchange = () => {
      this.preferred = this.checkbox.checked;
      try { localStorage.setItem(key,this.preferred ? 'on' : 'off'); } catch {}
      this.update();
    };
    this.update();
  }

  update() {
    const enabled = this.preferred && !this.reduce.matches;
    this.checkbox.disabled = this.reduce.matches;
    byId('motion-hint').hidden = !this.reduce.matches;
    this.checkbox.checked = enabled;
    document.documentElement.dataset.motion = enabled ? 'on' : 'off';
    this.canvas.setMotionEnabled(enabled);
    this.show(this.visible);
  }

  show(visible) {
    this.visible = visible;
    const active = !!visible && this.checkbox.checked;
    if (this.active === active) return;
    this.active = active;
    this.detach?.();
    this.detach = null;
    if (!active) return;
    import('./parallax.js').then(({followPointer}) => {
      if (this.active && !this.detach) {
        this.detach = followPointer(this.atlas.root, (x,y) => this.atlas.paint(x,y));
      }
    }).catch(() => { /* The static map remains fully operable. */ });
  }
}
