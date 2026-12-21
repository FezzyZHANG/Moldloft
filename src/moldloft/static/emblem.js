import {gridDepth, markDepth, light, restingSlope} from './camera.js';

// 虚拟镜头信息 · 图谱中的 Moldloft 标志。复用 camera.js 的 graphPose、光源和时钟。
// 以标志中心为原点，x 右、y 下、z 入屏，单位 CSS px。支点 z=102，网底 z=144。
// 三个棱柱同绕中心旋转，偏航 (u+.25)×.39、俯仰 (v+.24)×.295、滚转 (u-v)×.065 弧度。
// 角度由图谱视点直接决定。停止跟随后 u=v=0，不自转。标志固定在视口左上方，
// 不参与图的平移缩放。以底网为局部坐标系，根节点承接底网视差，内部只画相对偏移。
// 窄屏以承影面为基准把模型和离地距离一起缩到约七成。高光跟随朝向，无独立动画。
const blades = [
  [[0,1],[6,1],[13,25],[7,25]],
  [[9,1],[15,1],[22,25],[16,25]],
  [[18,1],[32,1],[25,25]],
];

export function projectEmblem({u, v, slope:[sx, sy], mark, grid}) {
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
  const face = ([x, y, z]) => [x + sx*z + mark[0] - grid[0], y + sy*z + mark[1] - grid[1]];
  const gap = gridDepth - markDepth;
  const shadow = ([x, y, z]) => [
    x + light[0]*(gap-z) + restingSlope[0]*gap,
    y + light[1]*(gap-z) + restingSlope[1]*gap,
  ];
  const faces = [], sides = [], shadows = [];
  for (const blade of blades) {
    const front = blade.map(p => rotate(p, -6));
    const upper = front.map(face);
    const lower = blade.map(p => face(rotate(p, 6)));
    faces.push(upper);
    shadows.push(front.map(shadow));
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

  paint(pose, shift) {
    this.canvas.style.transform = shift;
    this.pose = pose;
    this.draw();
  }

  draw() {
    const {ctx} = this;
    const {faces, sides, shadows, sheen} = projectEmblem(this.pose);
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
