// One input and one clock for every layer in a scene. The host can remove
// the clock entirely without losing the diagram or any interactive targets.
export function followPointer(surface, move, initial, dwellMs = 0, gesture) {
  let frame = null, last = 0, bounds, release, paused;
  let x = 0, y = 0, tx = 0, ty = 0;
  function wake() {
    if (frame === null) frame = requestAnimationFrame(update);
  }
  function update(now) {
    frame = null;
    // The camera and selection still need this clock while the viewpoint
    // stays fixed. Resume the latest aim only after the gesture commits.
    const settled = gesture?.();
    if (settled && (tx !== x || ty !== y)) {
      if (paused !== settled) {
        paused = settled;
        settled.then(() => {
          if (paused !== settled) return;
          paused = null;
          if (tx !== x || ty !== y) wake();
        });
      }
      last = 0;
      if (move(x, y, now, false) === true) wake();
      return;
    }
    const elapsed = last ? Math.min(50, now - last) : 16;
    const k = 1 - Math.exp(-elapsed / 75);
    x += (tx - x) * k;
    y += (ty - y) * k;
    const following = Math.abs(tx - x) + Math.abs(ty - y) > .001;
    if (!following) {
      x = tx;
      y = ty;
    }
    const lifting = move(x, y, now, following);
    last = following ? now : 0;
    if (following || lifting === true) wake();
  }
  function hold() {
    clearTimeout(release);
    tx = x;
    ty = y;
  }
  function target(u, v) {
    if (dwellMs) {
      // Hold the visible pose through a sweep. Camera and selection frames
      // can still wake immediately, independently of the pointer target.
      hold();
      release = setTimeout(() => { tx = u; ty = v; wake(); }, dwellMs);
    } else {
      tx = u;
      ty = v;
      wake();
    }
  }
  function aim(event) {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const rect = bounds ??= surface.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const axis = t => Math.max(-1, Math.min(1, 2*t - 1));
    target(axis((event.clientX - rect.left) / rect.width), axis((event.clientY - rect.top) / rect.height));
  }
  function leave() {
    bounds = null;
    target(0,0);
  }
  function stop() {
    clearTimeout(release);
    if (frame !== null) cancelAnimationFrame(frame);
    frame = bounds = paused = null;
    x = y = tx = ty = last = 0;
    move(0, 0);
  }
  const events = new AbortController();
  const {signal} = events;
  const invalidate = () => { bounds = null; };
  // Opening the inspector can shrink the scene under a stationary cursor
  // without either a pointerleave or a window resize.
  const resize = new ResizeObserver(invalidate);
  resize.observe(surface);
  surface.addEventListener('pointerenter', invalidate, {signal});
  surface.addEventListener('pointermove', aim, {signal});
  // A press lands where the user saw the surface, even during a fast sweep.
  surface.addEventListener('pointerdown', hold, {signal});
  surface.addEventListener('pointerup', aim, {signal});
  surface.addEventListener('pointerleave', leave, {signal});
  surface.addEventListener('pointercancel', leave, {signal});
  document.addEventListener('visibilitychange', stop, {signal});
  window.addEventListener('blur', stop, {signal});
  window.addEventListener('resize', leave, {signal});
  window.addEventListener('scroll', invalidate, {signal, capture: true});
  if (initial && !document.hidden) aim(initial);
  function dispose() {
    events.abort();
    resize.disconnect();
    stop();
  }
  return {wake, dispose};
}
