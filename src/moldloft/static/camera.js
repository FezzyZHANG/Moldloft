/*
 * 虚拟镜头信息 · 图谱操作平面。背板及工作台纵深见下方 graphPose。
 * 正投影，左上为原点，+x 向右，+y 向下。节点、边、标签和命中区同在 z=0。
 * 屏幕坐标（CSS px）= 相机平移 + 图坐标 × k。适配时留出工具栏，最大 1.12 倍。
 * 滚轮围绕指针、双指围绕中点直接缩放，按钮围绕可视区中心。手动缩放上限 3，
 * 下限 0.025（适配到更小的全图时沿用该比例）。操作平面无惯性、无视差、无自动回正。
 * 关闭动效时仍保留直接操作。手势期间对共享表面应用相对变换，结束时提交给 SVG。
 */
export function viewport(w, h, top = 24, bottom = 24) {
  const padding = value => Number.isFinite(value) ? Math.max(0, value) : 24;
  top = padding(top);
  bottom = padding(bottom);
  const height = Math.max(1, h - top - bottom);
  return {w, h, top, bottom, cx: w / 2, cy: top + height / 2};
}

/*
 * 虚拟镜头信息 · 图谱统一斜投影。原点在画布左上，x 右、y 下、z 入屏，单位 CSS px。
 * 从右下前方无穷远看向画布中心，不旋转画布。每深入 1 px，向右下偏 slope。
 * 正面 z=0，卡背 z=k×{2,6,11,16,20} ≤ 60。标志中心 z=102，网格与十字标 z=144，
 * 后两者的静态偏移已计入自身原点。左上平行光每深入 1 px 向右下偏 (.22,.28)。
 * parallax.js 将鼠标映射到 u,v ∈ [-1,1]，各层共享 75 ms 指数跟随，离开回中。
 * 按下后交给平移，失焦、隐藏或关闭动效时立即回到 (0,0)。没有独立的灯光动画。
 */
export const light = [.22, .28];
export const restingSlope = [.38, .48];
export const markDepth = 102, gridDepth = 144;

export function graphPose(u, v) {
  const dx = .1 * u, dy = .075 * v;
  return {u, v, slope:[restingSlope[0] + dx, restingSlope[1] + dy],
    grid:[gridDepth*dx, gridDepth*dy], mark:[markDepth*dx, markDepth*dy]};
}

export function fitCamera({w, h, top, bottom, cx, cy}, {width, height}) {
  const k = Math.min(1.12, Math.max(1, w - 48) / Math.max(1, width),
    Math.max(1, h - top - bottom) / Math.max(1, height));
  return {x: cx - width * k / 2, y: cy - height * k / 2, k};
}

// Detail changes on a committed frame only. A narrow dead band prevents
// repeated label swaps when a pinch settles near either threshold.
export function detailAt(k, previous) {
  if (k < (previous === 'map' ? .24 : .22)) return 'map';
  if (k < (previous === 'text' ? .55 : .58)) return 'index';
  return 'text';
}

// Labels live in screen pixels on the same surface as the SVG. Try nearby
// empty space first. Never cover a card, another label or a floating tool.
export function mapLabels(positions, keys, camera, {w, h, top, bottom}) {
  const width = Math.min(252, Math.max(156, w * .22), w - 24);
  const height = 68;
  if (width < 140 || h - top - bottom < height) return [];
  const boxes = new Map();
  for (const [key, p] of positions) {
    const x = camera.x + p.x * camera.k, y = camera.y + p.y * camera.k;
    boxes.set(key, {x, y, width: p.width * camera.k, height: p.height * camera.k});
  }
  const occupied = [...boxes.values()];
  function place(key, box) {
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    if (cx < 0 || cx > w || cy < 0 || cy > h) return;
    for (const gap of [20, 60, 100, 140, 180]) {
      for (const [left, y0] of [
        [cx - width / 2, box.y - height - gap], [cx - width / 2, box.y + box.height + gap],
        [box.x + box.width + gap, cy - height / 2], [box.x - width - gap, cy - height / 2],
      ]) {
        const x = Math.max(12, Math.min(w - width - 12, left));
        const y = Math.max(top, Math.min(h - bottom - height, y0));
        if (occupied.some(b => x < b.x + b.width + 6 && x + width + 6 > b.x &&
            y < b.y + b.height + 6 && y + height + 6 > b.y)) continue;
        return {key, x, y, width, height, cx, cy};
      }
    }
  }
  const labels = [];
  for (const key of keys) {
    if (!boxes.has(key)) continue;
    const label = place(key, boxes.get(key));
    if (!label) continue;
    labels.push(label);
    occupied.push(label);
    if (labels.length === 3) break;
  }
  return labels;
}

export function cameraDelta(from, to) {
  const scale = to.k / from.k;
  return {x: to.x - scale * from.x, y: to.y - scale * from.y, scale};
}

export class CameraMotion {
  constructor(surface, commit, drawGuides) {
    this.surface = surface;
    this.commit = commit;
    this.drawGuides = drawGuides;
    this.frame = null;
    this.base = null;
  }

  begin(camera) {
    if (this.base) return;
    this.base = {...camera};
    this.settled = new Promise(resolve => { this.resolve = resolve; });
    this.surface.classList.add('moving');
  }

  update(camera) {
    if (!this.base) return this.commit();
    this.latest = camera;
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      const {x, y, scale} = cameraDelta(this.base, this.latest);
      this.surface.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
      this.drawGuides(this.latest);
    });
  }

  finish() {
    if (!this.base) return;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.base = null;
    this.commit();
    this.surface.style.transform = '';
    this.surface.classList.remove('moving');
    this.resolve();
    this.resolve = this.settled = null;
  }
}
