import {castShadow, projectPoint} from './camera.js';

// 虚拟镜头信息 · 沿用 camera.js 的有限距离相机及指针光源。标志是左上角的浅浮雕，
// 局部原点在三片棱柱中心，单位 CSS px，局部 z 向屏内。旋转后将深度压到 .42 倍，
// 支点离底面 42 × .42 px，窄屏随标志等比缩小。偏航 (u+.25)×.39、俯仰 (v+.24)×.295、
// 滚转 (u-v)×.065 弧度。以底网为承影面，使用同一时钟，关闭时不转动。
const blades = [
  [[0,1],[6,1],[13,25],[7,25]],
  [[9,1],[15,1],[22,25],[16,25]],
  [[18,1],[32,1],[25,25]],
];

export function projectEmblem(pose, {x:ox, y:oy, ratio}) {
  const {u, v} = pose;
  const yaw = (u + .25) * .39, pitch = (v + .24) * .295, roll = (u - v) * .065;
  const cy = Math.cos(yaw), syaw = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);

  function rotate([px, py], z) {
    const x = (px - 16) * 2.65, y = (py - 13) * 2.65;
    const a = x * cy - z * syaw, depth = x * syaw + z * cy;
    const b = y * cp - depth * sp;
    return [a * cr - b * sr, a * sr + b * cr, y * sp + depth * cp];
  }
  const local = (project, [x,y,z]) => {
    const [a,b] = project(pose, ox + x*ratio, oy + y*ratio, (42-z)*.42*ratio);
    return [(a-ox)/ratio, (b-oy)/ratio];
  };
  const faces = [], sides = [], shadows = [];
  for (const blade of blades) {
    const front = blade.map(p => rotate(p, -6));
    const upper = front.map(p => local(projectPoint, p));
    const lower = blade.map(p => local(projectPoint, rotate(p, 6)));
    faces.push(upper);
    shadows.push(front.map(p => local(castShadow, p)));
    for (let i = 0; i < blade.length; ++i) {
      const j = (i + 1) % blade.length;
      const a = upper[i], b = upper[j], c = lower[i];
      // Only draw side faces on the exposed side of the projected edge.
      if ((b[0]-a[0])*(c[1]-a[1]) < (b[1]-a[1])*(c[0]-a[0])) sides.push([a, b, lower[j], c]);
    }
  }
  return {faces, sides, shadows, sheen: 46*syaw + 28*sp};
}

function fill(ctx, polygons, color) {
  ctx.beginPath();
  for (const [start, ...rest] of polygons) {
    ctx.moveTo(...start);
    for (const p of rest) ctx.lineTo(...p);
    ctx.closePath();
  }
  ctx.fillStyle = color;
  ctx.fill();
}

// Keep the changing geometry on a small 2× surface. The rest of the
// graph never needs layout or a new vector path for a turn of the logo.
export class Emblem {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.ctx.setTransform(2, 0, 0, 2, 136, 122);
    this.ctx.lineWidth = .75;
    this.retint();
  }

  retint() {
    const style = getComputedStyle(this.canvas);
    const base = style.getPropertyValue('--canvas-bg');
    const mix = (ink, pct) => `color-mix(in srgb, ${style.getPropertyValue(ink)} ${pct}%, ${base})`;
    this.metal = [22,32,25,14].map(pct => mix('--ink2', pct));
    this.side = mix('--node-border', 46);
    this.ctx.strokeStyle = style.getPropertyValue('--ink2');
    if (this.pose) this.draw();
  }

  resize() {
    const ratio = this.canvas.offsetWidth / 166;
    if (ratio) this.anchor = {ratio, x:this.canvas.offsetLeft + 68*ratio, y:this.canvas.offsetTop + 61*ratio};
  }

  paint(pose, shift) {
    this.canvas.style.transform = shift;
    this.pose = pose;
    this.draw();
  }

  draw() {
    if (!this.anchor) return;
    const {ctx, anchor, pose} = this;
    const {faces, sides, shadows, sheen} = projectEmblem(pose, {
      x:anchor.x + pose.grid[0], y:anchor.y + pose.grid[1], ratio:anchor.ratio,
    });
    const metal = ctx.createLinearGradient(-38 + sheen, -26, 34 + sheen, 32);
    [0, .42, .46, 1].forEach((at, i) => metal.addColorStop(at, this.metal[i]));
    ctx.clearRect(-68, -61, 166, 150);
    fill(ctx, shadows, 'rgba(0,0,0,.115)');
    fill(ctx, sides, this.side);
    fill(ctx, faces, metal);
    ctx.globalAlpha = .3;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
}
