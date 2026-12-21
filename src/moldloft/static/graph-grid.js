// 虚拟镜头信息 · 底网沿用 camera.js 的图坐标和缩放中心，正面、网格和手势
// 使用同一次相机采样。世界原点 (0,0) 投影到 (x,y) CSS px，x 向右，y 向下。
// 网格是透视相机的 z=0 平面，视点偏移见 camera.js 的 graphPose。
// 四周多画 20 px，回中后不留偏移。
// 按 2 的整数次幂细分。线距由 16 长到 32 px 时，每条线接过上一级的亮度，
// 中间的新线从透明开始出现。十字标和网格共享世界坐标，永远落在交点上。
const bleed = 20;

export function gridScale(k) {
  const log = Math.log2(k);
  const octave = Math.floor(log);
  const step = 16 * k / 2 ** octave;
  const t = log - octave;
  const blend = t * t * (3 - 2 * t);
  const weights = [0, .064, .094, .15];
  return {step, blend, alpha:weights.map((a, i) => a + blend * ((weights[i + 1] ?? a) - a))};
}

export function gridAxis(origin, end, scale) {
  const lines = [];
  const {step, alpha} = scale;
  // Bound the loop by the viewport, even after a pan very far from the origin.
  const first = Math.ceil(-origin / step);
  const start = origin + first * step;
  const count = Math.floor((end - start) / step);
  for (let n = 0; n <= count; ++n) {
    const i = first + n;
    const level = i % 2 ? 0 : i % 4 ? 1 : i % 8 ? 2 : 3;
    lines.push({p:start + n * step, level, opacity:alpha[level]});
  }
  return lines;
}

// Only the visible span is sampled. Pointer parallax moves the completed
// raster as a unit without allocating or redrawing a screen-sized texture.
export class GraphGrid {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    canvas.style.setProperty('--bleed', bleed + 'px');
  }

  resize(w, h) {
    this.w = w + 2 * bleed;
    this.h = h + 2 * bleed;
    const density = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.ceil(this.w * density);
    this.canvas.height = Math.ceil(this.h * density);
    this.ctx.setTransform(this.canvas.width / this.w, 0, 0, this.canvas.height / this.h, 0, 0);
    this.retint();
  }

  retint() {
    this.ctx.fillStyle = getComputedStyle(this.canvas).color;
    if (this.camera) this.paint(this.camera);
  }

  paint(camera) {
    this.camera = camera;
    if (!this.w || camera.k <= 0) return;
    const {ctx, w, h} = this;
    const scale = gridScale(camera.k);
    const xs = gridAxis(camera.x + bleed, w, scale);
    const ys = gridAxis(camera.y + bleed, h, scale);
    ctx.clearRect(0, 0, w, h);
    for (const {p, opacity} of xs) {
      ctx.globalAlpha = opacity;
      ctx.fillRect(p - .5, 0, 1, h);
    }
    for (const {p, opacity} of ys) {
      ctx.globalAlpha = opacity;
      ctx.fillRect(0, p - .5, w, 1);
    }
    const rows = ys.filter(line => line.level >= 2);
    for (const x of xs) {
      if (x.level < 2) continue;
      for (const y of rows) {
        ctx.globalAlpha = .34 * (x.level === 3 && y.level === 3 ? 1 : scale.blend);
        ctx.fillRect(x.p - .5, y.p - 4.5, 1, 9);
        ctx.fillRect(x.p - 4.5, y.p - .5, 9, 1);
      }
    }
  }
}
