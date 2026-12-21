// One input and one clock for every layer in a scene. The host can remove
// the clock entirely without losing the diagram or any interactive targets.
export function followPointer(surface, move, initial) {
  let frame = null, last = 0, bounds;
  let x = 0, y = 0, tx = 0, ty = 0;
  function wake() {
    if (frame === null) frame = requestAnimationFrame(update);
  }
  function update(now) {
    frame = null;
    const elapsed = last ? Math.min(50, now - last) : 16;
    const k = 1 - Math.exp(-elapsed / 75);
    x += (tx - x) * k;
    y += (ty - y) * k;
    if (Math.abs(tx - x) + Math.abs(ty - y) > .001) {
      last = now;
      wake();
    } else {
      x = tx;
      y = ty;
      last = 0;
    }
    move(x, y);
  }
  function aim(event) {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const rect = bounds ??= surface.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const axis = t => Math.max(-1, Math.min(1, 2*t - 1));
    tx = axis((event.clientX - rect.left) / rect.width);
    ty = axis((event.clientY - rect.top) / rect.height);
    wake();
  }
  function leave() {
    bounds = null;
    tx = ty = 0;
    wake();
  }
  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = bounds = null;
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
  surface.addEventListener('pointerleave', leave, {signal});
  surface.addEventListener('pointercancel', leave, {signal});
  document.addEventListener('visibilitychange', stop, {signal});
  window.addEventListener('blur', stop, {signal});
  window.addEventListener('resize', leave, {signal});
  window.addEventListener('scroll', invalidate, {signal, capture: true});
  if (initial && !document.hidden) aim(initial);
  return () => {
    events.abort();
    resize.disconnect();
    stop();
  };
}
