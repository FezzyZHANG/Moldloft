// One input and one clock for every layer in a scene. The host can remove
// the clock entirely without losing the diagram or any interactive targets.
export function followPointer(surface, move) {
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
  surface.addEventListener('pointerenter', invalidate, {signal});
  surface.addEventListener('pointermove', aim, {signal});
  surface.addEventListener('pointerleave', leave, {signal});
  surface.addEventListener('pointercancel', leave, {signal});
  document.addEventListener('visibilitychange', stop, {signal});
  window.addEventListener('blur', stop, {signal});
  window.addEventListener('resize', leave, {signal});
  window.addEventListener('scroll', invalidate, {signal, capture: true});
  return () => {
    events.abort();
    stop();
  };
}

/*
 * 虚拟镜头信息 · 图谱的斜投影纵深。正面复用 camera.js 的正投影，视点在左上方无穷远，
 * 始终看向画布中心。以左上为原点，x 向右、y 向下、z 向屏内，单位 CSS px，不旋转画布。
 * 每深入 1 px，投影向右下偏 (0.30 + 0.19u, 0.384 + 0.14v)。正面 z=0，文字、边和命中区不动。
 * 卡背 z=10k（最大 30），左上平行光在同深度承影面上再偏 (4k,5k)。标尺和底网固定在工作台，
 * z=32、64，静态偏移已计入图案原点。鼠标映射到 u,v ∈ [-1,1]，共享 75ms 指数跟随。
 * 按下后交给平移，离开时回中，失焦、隐藏或关闭动效时立即回中。
 */
export function graphPose(u, v) {
  const x = .19 * u, y = .14 * v;
  return {grid: [64*x, 64*y], marks: [32*x, 32*y], plate: [10*(.3+x), 10*(.384+y)]};
}

export function followGraph(canvas) {
  const grid = document.getElementById('graph-grid');
  const marks = document.getElementById('graph-marks');
  const shift = ([x, y]) => `translate3d(${x}px, ${y}px, 0)`;
  const relief = canvas.relief.style;
  return followPointer(canvas.frame, (u, v) => {
    if (!u && !v) {
      grid.style.transform = marks.style.transform = '';
      relief.removeProperty('--plate-x');
      relief.removeProperty('--plate-y');
      return;
    }
    const {grid: far, marks: middle, plate} = graphPose(u, v);
    grid.style.transform = shift(far);
    marks.style.transform = shift(middle);
    relief.setProperty('--plate-x', plate[0] + 'px');
    relief.setProperty('--plate-y', plate[1] + 'px');
  });
}
