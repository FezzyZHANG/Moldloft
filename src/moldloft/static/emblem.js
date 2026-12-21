import {svg} from './ui.js';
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

function path(polygons) {
  return polygons.map(points => 'M' + points.map(([x,y]) => x.toFixed(2) + ' ' + y.toFixed(2)).join('L') + 'Z').join('');
}

export class Emblem {
  constructor(root) {
    this.root = root;
    this.metal = root.querySelector('#emblem-metal');
    this.shadow = svg('path', {class:'emblem-shadow'});
    this.sides = svg('path', {class:'emblem-sides'});
    this.face = svg('path', {class:'emblem-face'});
    root.append(this.shadow, this.sides, this.face);
  }

  paint(pose, shift) {
    this.root.style.transform = shift;
    const {faces, sides, shadows, sheen} = projectEmblem(pose);
    this.metal.setAttribute('gradientTransform', `translate(${sheen} 0)`);
    this.shadow.setAttribute('d', path(shadows));
    this.sides.setAttribute('d', path(sides));
    this.face.setAttribute('d', path(faces));
  }
}
