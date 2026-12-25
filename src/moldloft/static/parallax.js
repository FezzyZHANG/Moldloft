// One input and one clock for every layer in a scene. The host can remove
// the clock entirely without losing the diagram or any interactive targets.
export function followPointer(surface, move, initial, trackLight = false) {
  let frame = null, last = 0, bounds;
  let x = 0, y = 0, tx = 0, ty = 0, lamp = {u:0, v:0};
  function wake() {
    if (frame === null) frame = requestAnimationFrame(update);
  }
  function update(now) {
    frame = null;
    const elapsed = last ? Math.min(50, now - last) : 16;
    const k = 1 - Math.exp(-elapsed / 75);
    x += (tx - x) * k;
    y += (ty - y) * k;
    const following = Math.abs(tx - x) + Math.abs(ty - y) > .001;
    if (!following) {
      x = tx;
      y = ty;
    }
    // Only the viewpoint eases. The lamp always uses the latest sample.
    const lifting = move(x, y, now, following, lamp);
    last = following ? now : 0;
    if (following || lifting === true) wake();
  }
  function aim(event) {
    if (event.pointerType !== 'mouse' && event.type !== 'wheel') return;
    if (event.buttons && !trackLight) return;
    const rect = bounds ??= surface.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const axis = t => Math.max(-1, Math.min(1, 2*t - 1));
    lamp = {u:axis((event.clientX - rect.left) / rect.width), v:axis((event.clientY - rect.top) / rect.height)};
    if (!event.buttons) {
      tx = lamp.u;
      ty = lamp.v;
    }
    wake();
  }
  function leave() {
    bounds = null;
    tx = ty = 0;
    lamp = {u:0, v:0};
    wake();
  }
  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = bounds = null;
    x = y = tx = ty = last = 0;
    lamp = {u:0, v:0};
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
  surface.addEventListener('pointerdown', event => {
    tx = x;
    ty = y;
    if (trackLight) aim(event);
  }, {signal});
  if (trackLight) surface.addEventListener('wheel', aim, {signal, passive:true});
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
