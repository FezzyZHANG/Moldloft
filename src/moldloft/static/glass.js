import {castShadow, projectPoint} from './camera.js';

// 虚拟镜头信息 · 相机、卡面和光源均见 camera.js。光源在屏幕上的投影就是指针。
// 把光源关于高度 z 的玻璃平面镜像到 2z−lightZ，再投影出镜面高光。
// 下层画布接收穿过卡面四角的投影；上层只画表面反光，两者均不接收输入。
export function reflection(pose, z) {
  return projectPoint(pose, pose.lightX, pose.lightY, 2*z - pose.lightZ);
}

// Cache the penumbra once per elevation. Its opaque caster stays outside
// the texture. Never blur the full viewport or filter individual SVG cards.
const pad = 32, sw = 208, sh = 88;
function penumbra(h) {
  const sprite = document.createElement('canvas');
  sprite.width = sw + 2*pad;
  sprite.height = sh + 2*pad;
  const ctx = sprite.getContext('2d');
  ctx.shadowColor = '#000';
  ctx.shadowBlur = 3 + .85*h;
  ctx.shadowOffsetX = sprite.width;
  ctx.fillRect(pad - sprite.width, pad, sw, sh);
  return sprite;
}

function resize(ctx, w, h, density) {
  ctx.canvas.width = Math.ceil(w*density);
  ctx.canvas.height = Math.ceil(h*density);
  ctx.setTransform(ctx.canvas.width/w, 0, 0, ctx.canvas.height/h, 0, 0);
}

export class Glass {
  constructor(shadow, surface) {
    this.shadow = shadow.getContext('2d');
    this.surface = surface.getContext('2d');
    this.textures = new Map();
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    resize(this.shadow, w, h, 1);
    resize(this.surface, w, h, Math.min(2, window.devicePixelRatio));
    this.retint();
  }

  retint() {
    const style = getComputedStyle(this.surface.canvas);
    this.pale = style.getPropertyValue('--light-panel').trim() === '1';
  }

  clear() {
    this.shadow.clearRect(0, 0, this.w, this.h);
    this.surface.clearRect(0, 0, this.w, this.h);
  }

  paint(pose, camera, positions) {
    const {shadow, surface, w, h} = this;
    if (!w) return;
    const {k} = camera;
    const {lx, ly, grid, lightZ} = pose;
    this.clear();
    const reach = Math.min(310, 174 + 68*k);
    const pool = shadow.createRadialGradient(lx, ly, 0, lx, ly, reach*1.5);
    pool.addColorStop(0, this.pale ? '#fff9d448' : '#accfe820');
    pool.addColorStop(1, '#bddfff00');
    shadow.globalAlpha = 1;
    shadow.fillStyle = pool;
    shadow.fillRect(0, 0, w, h);

    const rim = surface.createRadialGradient(lx, ly, 0, lx, ly, reach);
    rim.addColorStop(0, '#ffffff');
    rim.addColorStop(.32, '#e1f9ffdc');
    rim.addColorStop(.76, '#d0efff4d');
    rim.addColorStop(1, '#d0efff00');
    for (const p of positions.values()) {
      if (!p.item || !p.drawn) continue;
      const x = camera.x + k*p.drawn.x, y = camera.y + k*p.drawn.y;
      const width = p.width*k*p.drawn.k, height = p.height*k*p.drawn.k;
      const z = p.lift*k, margin = z*3 + 6;
      if (x > w + margin || y > h + margin || x + width < -margin || y + height < -margin) continue;
      const [left, top] = castShadow(pose, camera.x + k*p.x + grid[0], camera.y + k*p.y + grid[1], z);
      const spread = k * lightZ / (lightZ - z);
      const ax = spread*p.width/sw, ay = spread*p.height/sh;
      if (!this.textures.has(p.lift)) this.textures.set(p.lift, penumbra(p.lift));
      shadow.globalAlpha = this.pale ? .28 : .72;
      shadow.drawImage(this.textures.get(p.lift), left - pad*ax, top - pad*ay,
        (sw + 2*pad)*ax, (sh + 2*pad)*ay);
      if (width < 38 || height < 16) continue;

      const dx = Math.max(0, x - lx, lx - x - width);
      const dy = Math.max(0, y - ly, ly - y - height);
      const falloff = Math.max(0, 1 - (dx*dx + dy*dy)/(reach*reach));
      if (!falloff) continue;
      const [rx, ry] = reflection(pose, z);
      const gloss = surface.createRadialGradient(rx, ry, 0, rx, ry, reach);
      gloss.addColorStop(0, '#e9faff36');
      gloss.addColorStop(.4, '#bfeaff1f');
      gloss.addColorStop(1, '#b4e4ff00');
      surface.globalAlpha = falloff;
      surface.fillStyle = gloss;
      surface.fillRect(x+1, y+1, width-2, height-2);

      // A narrow reflection crosses the polished face; the rim lights up
      // nearest the pointer. Carry the elevation through to the visible gloss.
      const glint = surface.createLinearGradient(rx-82, ry-38, rx+82, ry+38);
      glint.addColorStop(0, '#ffffff00');
      glint.addColorStop(.47, '#effbff1e');
      glint.addColorStop(.5, '#ffffff23');
      glint.addColorStop(.51, '#e1fbff06');
      glint.addColorStop(1, '#f2fcff00');
      surface.fillStyle = glint;
      surface.fillRect(x+2, y+2, width-4, height-4);
      const inset = 2*Math.min(1.6, k);
      surface.strokeStyle = rim;
      surface.lineWidth = 1.15;
      surface.strokeRect(x+inset, y+inset, width-2*inset, height-2*inset);
    }
  }
}
