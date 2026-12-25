/*
 * 虚拟镜头信息 · 图谱地面相机，悬浮投影见下方 graphPose。
 * 地面映射，左上为原点，+x 向右，+y 向下。布局、网格和平移锚点以 z=0 为基准。
 * 屏幕坐标（CSS px）= 相机平移 + 图坐标 × k。适配时留出工具栏，最大 1.12 倍。
 * 滚轮围绕指针、双指围绕中点直接缩放，按钮围绕可视区中心。手动缩放上限 3，
 * 下限 0.025（适配到更小的全图时沿用该比例）。手势不加惯性或自动回正。
 * 关闭动效时仍保留直接操作。手势期间对共享表面应用相对变换，结束时提交给 SVG。
 */
// Hover delay for relationship inspection. The light follows every frame.
export const graphDwellMs = 65;

export function viewport(w, h, top = 24, bottom = 24) {
  const padding = value => Number.isFinite(value) ? Math.max(0, value) : 24;
  top = padding(top);
  bottom = padding(bottom);
  const height = Math.max(1, h - top - bottom);
  return {w, h, top, bottom, cx: w / 2, cy: top + height / 2};
}

/*
 * 虚拟镜头信息 · 图谱。屏幕左上为原点，x 向右、y 向下，单位 CSS px。
 * 以网格为 z=0，z 朝向观察者。相机位于 (C + D·s, D)，C 是视口中心，
 * D 默认 max(1100,1.65×视口长边)，s 是视点相对中心的偏移除以 D。镜头平移，
 * 画框不旋转。离轴透视 P = C + (B − C − z·s)/(1 − z/D)，B 为地面上的点。
 * 固定观察方向让 D 趋向无穷，1/D 自然归零，得到同方向的平行投影。
 * 鼠标 u,v ∈ [-1,1] 共用 parallax.js 的 75 ms 指数跟随，s=(.39u, .21+.30v)。
 * 网格最多平移 (2,1.5) px。卡片 z = k × 高度，最大 60 px。位于指针投影处的光源
 * 高度为 max(290, 视口对角线×.285)，影子取光线与地面的交点，反射取光源关于卡面的镜像。
 * 离开平滑回中，失焦、隐藏、关闭动效后取中性视点和光源。关闭时保留手动缩放。
 */
export function graphPose(u, v, {w, h}, distance = Math.max(1100, 1.65 * Math.max(w, h)), lamp = {u,v}) {
  const cx = w / 2, cy = h / 2;
  const inv = 1 / distance;
  const sx = .39*u, sy = .21 + .30*v;
  const lx = cx * (1 + lamp.u), ly = cy * (1 + lamp.v);
  const lightZ = Math.max(290, .285 * Math.hypot(w, h));
  // Unproject the on-screen cursor to the lamp plane.
  const lightX = lx + lightZ * (sx + (cx - lx)*inv);
  const lightY = ly + lightZ * (sy + (cy - ly)*inv);
  return {u, v, cx, cy, inv, sx, sy, lx, ly, lightX, lightY, lightZ, grid:[2*u, 1.5*v]};
}

export function projectPoint(pose, x, y, z) {
  const {cx, cy, inv, sx, sy} = pose;
  const m = 1 / (1 - z*inv);
  return [cx + (x - cx - sx*z)*m, cy + (y - cy - sy*z)*m];
}

export function castShadow({lightX, lightY, lightZ}, x, y, z) {
  const s = z / (lightZ - z);
  return [x + (x - lightX)*s, y + (y - lightY)*s];
}

// Return a transform in ELK coordinates. The parent SVG and gesture surface
// still own the pan and zoom, so painted and clickable shapes stay together.
export function projectPlane(pose, camera, height) {
  const {x, y, k} = camera;
  const z = height*k;
  const scale = 1 / (1 - z*pose.inv);
  const [px, py] = projectPoint(pose, x + pose.grid[0], y + pose.grid[1], z);
  return {scale, x:(px - x)/k, y:(py - y)/k};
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

  update(camera, wake) {
    if (!this.base) return this.commit();
    this.latest = camera;
    if (this.frame !== null) return;
    // With motion enabled the pointer clock owns this same frame.
    if (wake) return wake();
    this.frame = requestAnimationFrame(time => {
      this.frame = null;
      if (this.latest) this.flush(time);
    });
  }

  flush(time) {
    const camera = this.latest;
    this.latest = null;
    const {x, y, scale} = cameraDelta(this.base, camera);
    this.surface.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    return this.drawGuides(camera, time);
  }

  finish() {
    if (!this.base) return;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.latest = this.base = null;
    this.commit();
    this.surface.style.transform = '';
    this.surface.classList.remove('moving');
    this.resolve();
    this.resolve = this.settled = null;
  }
}
