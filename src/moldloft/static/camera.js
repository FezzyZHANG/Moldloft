/*
 * 虚拟镜头信息 · 二维依赖图
 * 正投影，左上为原点，+x 向右，+y 向下。节点、边、标签和命中区同在 z=0。
 * 屏幕坐标（CSS px）= 相机平移 + 图坐标 × k。适配时留出工具栏，最大 1.12 倍。
 * 滚轮围绕指针、双指围绕中点直接缩放，按钮围绕可视区中心。手动缩放上限 3，
 * 下限 0.025（适配到更小的全图时沿用该比例）。无惯性、无视差、无自动回正。
 * 关闭动效时仍保留直接操作。手势期间对共享表面应用相对变换，结束时提交给 SVG。
 */
export function viewport(w, h, top = 24, bottom = 24) {
  const padding = value => Number.isFinite(value) ? Math.max(0, value) : 24;
  top = padding(top);
  bottom = padding(bottom);
  const height = Math.max(1, h - top - bottom);
  return {w, h, top, bottom, cx: w / 2, cy: top + height / 2};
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

export function cameraDelta(from, to) {
  const scale = to.k / from.k;
  return {x: to.x - scale * from.x, y: to.y - scale * from.y, scale};
}

export class CameraMotion {
  constructor(surface, commit) {
    this.surface = surface;
    this.commit = commit;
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
