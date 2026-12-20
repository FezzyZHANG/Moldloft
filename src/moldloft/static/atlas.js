import {button, element} from './ui.js';

// 虚拟镜头信息 · 全景分组图。以图心为原点，单位为 CSS px，x 向右、y 向上、z 向远处。
// 透视相机俯视 30°，绕图心转动。焦距与视距相同，取 max(1400, 3.5 × 画布宽度)。
// parallax.js 将指针平滑到 [-1,1]，水平转角 ±4°，俯角变化 ±3°，离开或停用回到中位。
// 网格和投影在 y=0，底板与单元沿 y 升高。固定左上光，影子向右下方落在地面。
// 分组文字与按钮是屏幕索引，保持静止。DPR 仅用于绘图缓冲。
function camera(w, h, dx, dy) {
  const f = Math.max(1400, w*3.5);
  const yaw = dx*.07, pitch = Math.PI/6 - dy*.052;
  const c = Math.cos(yaw), s = Math.sin(yaw), a = Math.cos(pitch), b = Math.sin(pitch);
  return (x, y, z) => {
    const depth = c*z - s*x;
    const scale = f / (f + a*depth - b*y);
    return [w/2 + scale*(c*x + s*z), h/2 - scale*(a*y + b*depth)];
  };
}

function palette(canvas) {
  const style = getComputedStyle(canvas);
  const token = key => style.getPropertyValue('--' + key).trim();
  return {
    lines: token('atlas-lines'), edge: token('atlas-edge'), base: token('atlas-base'),
    shadow: token('atlas-shadow'), sides: token('atlas-sides'),
    active: token('attn'), done: token('atlas-done'), open: token('atlas-open'),
  };
}

// Each column represents one ticket (or one note for a notes-only graph).
// At high densities pack like states together and expose the exact unit size.
export function columns(rows) {
  const step = Math.max(1, Math.ceil(rows.length / 32));
  const counts = {open: 0, done: 0, closed: 0, active: 0};
  for (const {status} of rows) {
    const key = status === 'in_progress' ? 'active' : status || 'open';
    counts[key]++;
  }
  const cells = Object.entries(counts).flatMap(([key, count]) => Array(Math.ceil(count / step)).fill(key));
  return {step, cells};
}

function draw(ctx, w, h, {lots, cols, hover, selected, colors}, dx, dy) {
  const project = camera(w,h,dx,dy);
  const width = w/cols, height = h / Math.ceil(lots.length/cols);
  const radius = Math.min(width*.4, (height-32)*.7, 136);
  const u = Math.min(1.25, radius/82);
  ctx.clearRect(0,0,w,h);

  function face(path, fill, line) {
    ctx.beginPath();
    ctx.moveTo(...path[0]);
    for (let i=1; i<path.length; i++) ctx.lineTo(...path[i]);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (line) {
      ctx.strokeStyle = line;
      ctx.stroke();
    }
  }
  function tile(x,z,r,y) {
    return [project(x,y,z+r), project(x+r,y,z), project(x,y,z-r), project(x-r,y,z)];
  }
  function block(x,z,r,base,top,tint,edge) {
    const lower = tile(x,z,r,base), upper = tile(x,z,r,top);
    const west = [upper[2],upper[3],lower[3],lower[2]];
    const east = [upper[1],upper[2],lower[2],lower[1]];
    face(west, tint);
    face(west, 'rgba(0,0,0,.39)', edge);
    face(east, tint);
    face(east, 'rgba(0,0,0,.66)', edge);
    face(upper,tint,edge);
  }

  // Both sets of parallel ground lines go through the same projection.
  const reach = w*.65 + h*1.4;
  ctx.lineWidth = .8;
  ctx.beginPath();
  for (let n=-reach; n<=reach; n+=Math.max(32, radius*.55)) {
    for (const sign of [-1,1]) {
      ctx.moveTo(...project(n-reach/2,0,-sign*reach/2));
      ctx.lineTo(...project(n+reach/2,0,sign*reach/2));
    }
  }
  ctx.strokeStyle = colors.lines;
  ctx.stroke();

  lots.forEach(({cells,key},index) => {
    const row = Math.floor(index/cols), col = index % cols;
    // Place the center on its index at the resting angle.
    const y = h/2 - (row+.5)*height + 2;
    const f = Math.max(1400, w*3.5);
    const scale = 1 / (1 - Math.sqrt(3)*y/f);
    const z = 2*y*scale, x = ((col+.5)*width-w/2)*scale;
    const r = radius*scale;
    const marked = key === hover || key === selected;
    const edge = marked ? colors.active : colors.edge;
    const size = Math.max(2,Math.ceil(Math.sqrt(cells.length)));
    const cell = r / size;
    const floor = 6*u;
    ctx.lineWidth = marked ? 1.1 : .8;
    face(tile(x+8*u,z-14*u,r,0),colors.shadow);
    block(x,z,r,0,floor,colors.base,edge);
    ctx.lineWidth = .75;
    // Back to front, with vacancies at the far corner and active work in front.
    const start = size*size - cells.length;
    for (let i=0; i<size; i++) {
      for (let j=0; j<size; j++) {
        const state = cells[i*size+j-start];
        const cx = x+(j-i)*cell, cz = z+(size-i-j-1)*cell;
        if (!state) continue;
        if (state === 'closed') {
          face(tile(cx,cz,cell*.89,floor),null,colors.done);
          continue;
        }
        const rise = state === 'active' ? 46 : state === 'done' ? 23 : 10;
        const stroke = state === 'active' ? colors.active : colors.sides;
        block(cx,cz,cell*.89,floor,floor+rise*u*scale,colors[state],stroke);
      }
    }
  });
}

export class Atlas {
  constructor(root, choose, preview) {
    this.root = root;
    this.choose = choose;
    this.preview = preview;
    this.canvas = root.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.grid = root.querySelector('.atlas-grid');
    this.dx = this.dy = 0;
    this.lots = [];
    this.colors = palette(this.canvas);
    this.grid.addEventListener('pointerleave', () => this.highlight(null));
    this.grid.addEventListener('focusout', () => this.highlight(null));
    const resize = new ResizeObserver(() => this.resize());
    resize.observe(root);
  }

  show(groups, selected) {
    this.selected = selected;
    this.hover = null;
    this.lots = groups.map(group => ({...group, ...columns(group.rows)}));
    this.grid.replaceChildren(...this.lots.map(({key, label, rows, step}) => {
      const title = label + ' · ' + rows.length + (rows[0].status ? ' 工单' : ' 笔记');
      const node = button(null, () => this.choose(key), {
        'aria-label': title, 'data-key': key, 'aria-controls': 'reading',
        title: title + (step > 1 ? '，每格最多 ' + step + ' 项' : ''),
      });
      node.append(element('span', {className: 'lot-label'}, element('span', {text: label}),
        element('b', {text: rows.length})));
      node.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') this.highlight(key); });
      node.addEventListener('focus', () => this.highlight(key));
      return node;
    }));
    this.resize();
    this.select(selected);
  }

  select(key) {
    this.selected = key;
    this.lots.forEach((lot,i) => this.grid.children[i].setAttribute('aria-pressed', lot.key === key));
    this.paint();
  }

  highlight(key) {
    if (this.hover === key) return;
    this.hover = key;
    this.preview(this.lots.find(lot => lot.key === key));
    this.paint();
  }

  resize() {
    if (!this.root.clientWidth || !this.lots.length) return;
    const w = this.root.clientWidth;
    const maxCols = w < 530 ? 2 : 4;
    this.cols = Math.min(maxCols, this.lots.length > 4 ? Math.ceil(this.lots.length/2) : this.lots.length);
    this.grid.style.setProperty('--cols', this.cols);
    const h = this.root.clientHeight;
    const dpr = Math.min(Math.max(1.5,devicePixelRatio),2);
    this.canvas.width = Math.round(w*dpr);
    this.canvas.height = Math.round(h*dpr);
    this.ctx?.setTransform(dpr,0,0,dpr,0,0);
    this.w = w;
    this.h = h;
    this.paint();
  }

  retint() {
    this.colors = palette(this.canvas);
    this.paint();
  }

  paint(dx = this.dx, dy = this.dy) {
    this.dx = dx;
    this.dy = dy;
    if (this.ctx && this.w && this.lots.length) draw(this.ctx, this.w, this.h, this, dx, dy);
  }
}
