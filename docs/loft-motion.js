// Optional clock and pointer response. The static diagram owns all content.
function startLoftMotion(canvas, paint) {
  let frame = null, last = null, visible = false, stopped = false, playing = false;
  let x = 0, y = 0, targetX = 0, targetY = 0, phase = 0;

  function wake() {
    if (!stopped && visible && !document.hidden && frame === null) {
      frame = requestAnimationFrame(tick);
    }
  }
  function sleep() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = last = null;
  }
  function tick(now) {
    frame = null;
    const dt = last === null ? 0 : Math.min(.05, (now-last)/1000);
    last = now;
    if (playing) phase = (phase + dt / 4) % 1;
    const k = 1 - Math.exp(-12*dt);
    x += (targetX-x)*k;
    y += (targetY-y)*k;
    const moving = Math.abs(targetX-x) + Math.abs(targetY-y) > .001;
    if (!moving) { x = targetX; y = targetY; }
    paint(playing ? phase : null, x, y);
    if (playing || moving) wake();
    else last = null;
  }
  function move(event) {
    if (event.pointerType !== 'mouse') return;
    targetX = 2*event.offsetX/canvas.clientWidth - 1;
    targetY = 2*event.offsetY/canvas.clientHeight - 1;
    wake();
  }
  function reset() {
    targetX = targetY = 0;
    wake();
  }
  function visibility() {
    sleep();
    if (document.hidden || !visible) x = y = targetX = targetY = 0;
    wake();
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visibility();
  });
  observer.observe(canvas);
  document.addEventListener('visibilitychange', visibility);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', reset);
  canvas.addEventListener('pointercancel', reset);
  return {
    play(on) {
      playing = on;
      phase = 0;
      wake();
    },
    dispose() {
      stopped = true;
      sleep();
      observer.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', reset);
      canvas.removeEventListener('pointercancel', reset);
    },
  };
}
