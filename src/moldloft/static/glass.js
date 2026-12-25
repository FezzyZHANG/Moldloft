import {cameraDelta, castShadow, projectPoint} from './camera.js';

// 虚拟镜头信息 · 相机、卡面和光源均见 camera.js。光源在屏幕上的投影就是指针。
// 把光源关于高度 z 的玻璃平面镜像到 2z−lightZ，再投影出镜面高光。
// 下层画布接收点光源投影、正下方的环境阴影和色条溢光。上层画玻璃反射及
// 发光部位的光晕。自发光固定在卡片局部坐标上，不受指针距离影响。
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

function glow(color) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 96;
  const ctx = sprite.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 96, 96);
  const mask = ctx.createRadialGradient(48,48,0,48,48,48);
  mask.addColorStop(0,'#fff');
  mask.addColorStop(.25,'#ffffff9c');
  mask.addColorStop(.65,'#ffffff24');
  mask.addColorStop(1,'#ffffff00');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, 96, 96);
  return sprite;
}

function resize(ctx, w, h, density) {
  w += 2*pad;
  h += 2*pad;
  ctx.canvas.width = Math.ceil(w*density);
  ctx.canvas.height = Math.ceil(h*density);
  ctx.setTransform(ctx.canvas.width/w, 0, 0, ctx.canvas.height/h, 0, 0);
  ctx.translate(pad,pad);
}

// Keep the light and its reflection off the gaps in a note's striped edge.
function bevel(ctx, note, x, y, w, h) {
  if (!note) return ctx.strokeRect(x, y, w, h);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x+w, y);
  ctx.lineTo(x+w, y+h);
  ctx.lineTo(x, y+h);
  ctx.stroke();
}

export class Glass {
  constructor(shadow, surface) {
    for (const layer of [shadow,surface]) layer.style.setProperty('--bleed', pad + 'px');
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
    this.camera = null; // A resize or theme change invalidates the cached raster.
    const style = getComputedStyle(this.surface.canvas);
    this.pale = style.getPropertyValue('--light-panel').trim() === '1';
    this.glows = new Map();
    for (const tone of ['attn','info','info-soft','struct','danger','muted','neutral','ink']) {
      const ink = style.getPropertyValue(tone === 'neutral' ? '--node-border' : '--'+tone);
      this.glows.set(tone, glow(this.pale ? `color-mix(in srgb,${ink} 28%,white)` : ink));
    }
  }

  // The light pass can be newer than the SVG base. Keep its full viewport
  // covered even when a map moves far enough to exhaust the extra margin.
  move(camera, pose) {
    if (!this.camera || pose !== this.pose) return false;
    const {x,y,scale} = cameraDelta(this.camera,camera);
    const dx = scale - 1;
    // A transformed light pass must keep the cursor and light coincident.
    if (Math.max(Math.abs(x + dx*pose.lx), Math.abs(y + dx*pose.ly)) >= .5) return false;
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(x + dx*this.w), Math.abs(y + dx*this.h)) > pad*scale) return false;
    this.shadow.canvas.style.transform = this.surface.canvas.style.transform =
      `translate3d(${x - dx*pad}px, ${y - dx*pad}px, 0) scale(${scale})`;
    this.shifted = true;
    return true;
  }

  clear() {
    if (this.shifted) {
      this.shadow.canvas.style.transform = this.surface.canvas.style.transform = '';
      this.shifted = false;
    }
    this.camera = null;
    this.shadow.clearRect(-pad, -pad, this.w + 2*pad, this.h + 2*pad);
    // A fitted map can go many frames without any foreground highlights.
    // Clear the last one on exit, then leave the high-DPI surface alone.
    if (this.lit) this.surface.clearRect(-pad, -pad, this.w + 2*pad, this.h + 2*pad);
    this.lit = false;
  }

  cast(x, y, width, height, blur, opacity) {
    if (!this.textures.has(blur)) this.textures.set(blur, penumbra(blur));
    const ax = width/sw, ay = height/sh;
    this.shadow.globalAlpha = opacity;
    this.shadow.drawImage(this.textures.get(blur), x - pad*ax, y - pad*ay,
      (sw + 2*pad)*ax, (sh + 2*pad)*ay);
  }

  emit(p, selected, x, y, width, height, k, footX, footY) {
    const {surface, shadow} = this;
    const light = this.glows.get(p.tone);
    const radius = 17*k;
    const power = .08 + .22*p.lift/20;
    if (width >= 38) {
      const spill = (19 + p.lift)*k;
      shadow.globalAlpha = power*.77;
      shadow.drawImage(light, footX-spill, footY-.42*height, 2*spill, height*1.84);
      surface.globalAlpha = power;
      surface.drawImage(light, x+2*k-radius, y-.38*height, 2*radius, height*1.76);
    }
    if (!selected) return;
    const halo = this.glows.get(p.item?.kind ? 'ink' : 'attn');
    const r = Math.max(6, radius*1.4);
    surface.globalAlpha = .25;
    for (const dx of [-3*k,width+3*k]) for (const dy of [-3*k,height+3*k]) {
      surface.drawImage(halo,x+dx-r,y+dy-r,2*r,2*r);
    }
  }

  paint(pose, camera, positions, selected) {
    const {shadow, surface, w, h} = this;
    if (!w) return;
    const {k} = camera;
    const {lx, ly, grid, lightZ} = pose;
    this.clear();
    this.camera = {...camera};
    this.pose = pose;
    const reach = Math.min(310, 174 + 68*k);
    const pool = shadow.createRadialGradient(lx, ly, 0, lx, ly, reach*1.5);
    pool.addColorStop(0, this.pale ? '#fff9d454' : '#accfe82b');
    pool.addColorStop(1, '#bddfff00');
    shadow.globalAlpha = 1;
    shadow.fillStyle = pool;
    shadow.fillRect(-pad, -pad, w + 2*pad, h + 2*pad);

    const rim = surface.createRadialGradient(lx, ly, 0, lx, ly, reach);
    rim.addColorStop(0, '#ffffff');
    rim.addColorStop(.32, '#e1f9ffdc');
    rim.addColorStop(.76, '#d0efff4d');
    rim.addColorStop(1, '#d0efff00');
    for (const [id,p] of positions) {
      if (!p.item || !p.drawn) continue;
      const x = camera.x + k*p.drawn.x, y = camera.y + k*p.drawn.y;
      const width = p.width*k*p.drawn.k, height = p.height*k*p.drawn.k;
      const z = p.lift*k, margin = z*3 + 6 + pad;
      if (x > w + margin || y > h + margin || x + width < -margin || y + height < -margin) continue;
      const footX = camera.x + k*p.x + grid[0], footY = camera.y + k*p.y + grid[1];
      const [left, top] = castShadow(pose, footX, footY, z);
      const spread = k * lightZ / (lightZ - z);
      const blur = Math.round(p.lift);
      if (width >= 38) this.cast(footX, footY, k*p.width, k*p.height, blur+6, this.pale ? .17 : .57);
      this.cast(left, top, spread*p.width, spread*p.height, blur, this.pale ? .26 : .8);
      if (width < 38 && id !== selected) continue;
      this.lit = true;
      this.emit(p, id === selected, x, y, width, height, k*p.drawn.k, footX, footY);
      if (width < 38 || height < 16) continue;

      const dx = Math.max(0, x - lx, lx - x - width);
      const dy = Math.max(0, y - ly, ly - y - height);
      const falloff = Math.max(0, 1 - (dx*dx + dy*dy)/(reach*reach));
      if (!falloff) continue;
      const [rx, ry] = reflection(pose, z);
      const gloss = surface.createRadialGradient(rx, ry, 0, rx, ry, reach);
      gloss.addColorStop(0, '#e9faff22');
      gloss.addColorStop(.4, '#bfeaff14');
      gloss.addColorStop(1, '#b4e4ff00');
      surface.globalAlpha = falloff;
      surface.fillStyle = gloss;
      surface.fillRect(x+1, y+1, width-2, height-2);

      // A narrow reflection crosses the polished face; the rim lights up
      // nearest the pointer. Carry the elevation through to the visible gloss.
      const glint = surface.createLinearGradient(rx-82, ry-38, rx+82, ry+38);
      glint.addColorStop(0, '#ffffff00');
      glint.addColorStop(.47, '#effbff10');
      glint.addColorStop(.5, '#ffffff17');
      glint.addColorStop(.51, '#e1fbff06');
      glint.addColorStop(1, '#f2fcff00');
      surface.fillStyle = glint;
      surface.fillRect(x+2, y+2, width-4, height-4);
      const inset = Math.max(1.5, 2*k);
      surface.strokeStyle = rim;
      surface.lineWidth = Math.min(2, 1 + k*.38);
      bevel(surface, p.item.kind, x+inset, y+inset, width-2*inset, height-2*inset);
      // Reflection in the opposite bevel is local to this pane of glass.
      const ax2 = 2*x + width - lx, ay2 = 2*y + height - ly;
      const bounce = surface.createRadialGradient(ax2, ay2, 0, ax2, ay2, .66*width);
      bounce.addColorStop(0, '#9bdfff9c');
      bounce.addColorStop(1, '#8fe6ff00');
      surface.lineWidth = Math.min(2.5, 1.4*k);
      surface.strokeStyle = bounce;
      bevel(surface, p.item.kind, x+inset+1.5, y+inset+1.5, width-2*inset-3, height-2*inset-3);
    }
  }
}
