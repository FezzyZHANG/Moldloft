// ELK compound ports can land on the perimeter of an entire subtree.
// Complete the path through the parent's clear gutter to its visible face.
// Work on copies in graph coordinates, never on cached layout sections.
function dock(port, box) {
  const {x, y, width, height, outerWidth} = box;
  const right = x + width, bottom = y + height;
  if (port.x <= right && port.y <= bottom) return [port];
  if (port.y > bottom) {
    const lane = x + 9;
    return [{x:lane, y:bottom}, {x:lane, y:port.y}, port];
  }
  if (port.y === y) {
    const pin = x + width * (port.x-x) / outerWidth;
    return [{x:pin, y}, {x:pin, y:y-10}, {x:port.x, y:y-10}];
  }
  return [{x:right, y:port.y}];
}

const same = (a,b) => a.x === b.x && a.y === b.y;

export function routeGeometry(sections, origin, source, target) {
  const absolute = p => ({x:p.x + origin.x, y:p.y + origin.y});
  const parts = sections.map(s => [s.startPoint, ...(s.bendPoints || []), s.endPoint].map(absolute));
  if (!parts.length) return [];
  const chain = [];
  let next = parts.find(p => !parts.some(other => other !== p && same(other.at(-1),p[0])));
  const remaining = new Set(parts);
  while (remaining.size) {
    next ??= remaining.values().next().value;
    chain.push(next);
    remaining.delete(next);
    next = parts.find(p => remaining.has(p) && same(next.at(-1), p[0]));
  }
  const first = chain[0], last = chain.at(-1);
  first.splice(0, 1, ...dock(first[0], source));
  last.splice(-1, 1, ...dock(last.at(-1), target).reverse());
  let length = 0;
  for (const part of chain) {
    for (let i = 0; i < part.length; i++) {
      const p = part[i];
      if (i) length += Math.hypot(p.x-part[i-1].x, p.y-part[i-1].y);
      p.t = length;
    }
  }
  for (const part of parts) for (const p of part) p.t /= length || 1;
  return parts;
}

// 虚拟镜头信息 · 复用 camera.js 的 projectPlane。按原路径累计长度在两端高度间
// 线性插值。先插值投影前的齐次坐标，再做透视除法。首尾严格使用各自卡面的变换。
// 跨段接缝共用同一高度，返回相对 ELK 容器的坐标。命中路径、双线和箭头使用同一条线。
export function routePoint(point, a, b, origin) {
  const t = point.t;
  const m = 1 / ((1-t)/a.scale + t/b.scale);
  return {
    x:m * (point.x + (1-t)*a.x/a.scale + t*b.x/b.scale) - origin.x,
    y:m * (point.y + (1-t)*a.y/a.scale + t*b.y/b.scale) - origin.y,
  };
}

export function routePath(points, a, b, origin) {
  let d = '';
  for (const point of points) {
    const p = routePoint(point, a, b, origin);
    d += (d ? 'L' : 'M') + p.x.toFixed(3) + ' ' + p.y.toFixed(3);
  }
  return d;
}

// t is cumulative route length, even for unordered compound sections.
// Pick once per layout so a change of viewpoint never moves the mark to a different leg.
export function reviewAnchor(parts, directed) {
  let longest = 0, anchor;
  for (const points of parts) {
    for (let i = 1; i < points.length; i++) {
      const start = points[i-1], end = points[i];
      if (end.t - start.t <= longest) continue;
      longest = end.t - start.t;
      anchor = {start, end, arrow: directed && end.t === 1};
    }
  }
  return anchor;
}

// Keep the glyph at 18 CSS pixels where space permits. In a short gap
// place it beside the arrowhead instead of covering the direction of travel.
export function reviewPose({start, end, arrow}, a, b, origin, zoom) {
  const p = routePoint(start, a, b, origin), q = routePoint(end, a, b, origin);
  const vertical = start.x === end.x;
  const span = Math.abs(vertical ? q.y - p.y : q.x - p.x);
  const radius = Math.min(9 / zoom, 13, Math.max(1, span/2 - 1));
  const offset = arrow && Math.hypot(end.x-start.x, end.y-start.y) < 64 ? radius + 6 : 0;
  return {x:(p.x + q.x)/2 + (vertical ? offset : 0),
    y:(p.y + q.y)/2 - (vertical ? 0 : offset), k:radius/9};
}
