// Touch and pen gestures for the canvas: one-finger pan, two-finger pinch, background double tap.
// Pure state machine over normalized pointer samples so it runs under `node --test`.
export const TOUCH_DEFAULTS = Object.freeze({
  tapSlop: 8,         // px a pointer may travel before a tap becomes a pan
  doubleTapMs: 300,   // max gap between the two taps of a double tap
  doubleTapSlop: 24,  // max distance between the two taps of a double tap
});

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});

export class PointerGestures {
  constructor(handlers = {}, options = {}) {
    this.handlers = handlers;
    this.options = {...TOUCH_DEFAULTS, ...options};
    this.pointers = new Map();
    this.dragging = false;
    this.lastTap = null;
  }

  get active() { return this.pointers.size > 0; }

  // Samples are {id, x, y, t, onItem}; x/y are in the canvas's own coordinate space.
  down({id, x, y, t = 0, onItem = false}) {
    if (this.pointers.size >= 2 || this.pointers.has(id)) return false;
    if (!this.pointers.size) this.dragging = false;
    this.pointers.set(id, {x, y, startX: x, startY: y, t, onItem});
    if (this.pointers.size === 2) this.startDrag();
    return true;
  }

  move({id, x, y}) {
    const pointer = this.pointers.get(id);
    if (!pointer) return false;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const before = {mid: midpoint(a, b), span: distance(a, b)};
      Object.assign(pointer, {x, y});
      const mid = midpoint(a, b);
      const span = distance(a, b);
      this.handlers.pan?.(mid.x - before.mid.x, mid.y - before.mid.y);
      if (before.span > 0 && span > 0) this.handlers.zoom?.(span / before.span, mid.x, mid.y);
      return true;
    }
    if (!this.dragging) {
      if (Math.hypot(x - pointer.startX, y - pointer.startY) <= this.options.tapSlop) return false;
      this.startDrag();
    }
    this.handlers.pan?.(x - pointer.x, y - pointer.y);
    Object.assign(pointer, {x, y});
    return true;
  }

  // Returns true when the finished gesture was a drag or pinch, so the caller can drop the click.
  up({id, x, y, t = 0}) {
    const pointer = this.pointers.get(id);
    if (!pointer) return false;
    this.pointers.delete(id);
    if (this.pointers.size) return true;
    if (this.dragging) {
      this.lastTap = null;
      return true;
    }
    if (pointer.onItem) {
      this.lastTap = null;
      return false;
    }
    const tap = {x: x ?? pointer.x, y: y ?? pointer.y, t};
    const last = this.lastTap;
    if (last && tap.t - last.t <= this.options.doubleTapMs && distance(tap, last) <= this.options.doubleTapSlop) {
      this.lastTap = null;
      this.handlers.doubleTap?.(tap.x, tap.y);
    } else this.lastTap = tap;
    return false;
  }

  cancel({id}) {
    if (!this.pointers.delete(id)) return;
    this.lastTap = null;
    if (!this.pointers.size) this.dragging = false;
  }

  startDrag() {
    if (this.dragging) return;
    this.dragging = true;
    this.handlers.dragStarted?.();
  }
}

// Double tap on a single control (e.g. a splitter), built from the same timing as the canvas.
export function doubleTapDetector(options = {}) {
  const {doubleTapMs, doubleTapSlop} = {...TOUCH_DEFAULTS, ...options};
  let last = null;
  return ({x, y, t}) => {
    const hit = last && t - last.t <= doubleTapMs && Math.hypot(x - last.x, y - last.y) <= doubleTapSlop;
    last = hit ? null : {x, y, t};
    return Boolean(hit);
  };
}
