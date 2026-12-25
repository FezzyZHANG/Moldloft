import {projectPlane} from './camera.js';
import {reviewPose, routePath, routePoint} from './connectors.js';
import {needsBasisReview} from './knowledge.js';

// Elevation is a reading aid derived from already visible facts. A closed
// ticket stays low without satisfying any dependency. Explicit review cues
// remain visible even when the underlying work has finished.
const settled = 2, reference = 6, available = 11, attention = 16, focus = 20;

export function cardElevation({ticket, note, drift, collapsed}, center = false) {
  const item = ticket || note;
  if (drift?.drifted || drift?.missing || needsBasisReview(item) || item?._proposal ||
      note?.open_challenges?.length || note?.pending_supports?.length || center) return attention;
  if (ticket) {
    if (ticket.status === 'done' || ticket.status === 'closed') return settled;
    if (ticket.status === 'in_progress' || ticket.priority === 'high') return attention;
    return ticket.ready ? available : reference;
  }
  if (!note) return collapsed ? reference : 0;
  if ((note.kind === 'question' && note.state === 'open') || note.state === 'contested') return attention;
  if (note.state === 'proposed') return available;
  return ['archived', 'superseded', 'resolved', 'retired', 'rejected', 'refuted'].includes(note.state)
    ? settled : reference;
}
const transform = (x, y, scale) => `translate(${x} ${y}) scale(${scale})`;

// A pan or pinch already moves the entire graph on one surface. Compare the
// remaining perspective correction at opposite viewport corners. Each plane
// is axis-aligned, so these bound the error on both axes everywhere in view.
function canReuse(a, b, pose, {x, y, k}) {
  const m = a.scale - b.scale;
  const dx = k*(a.x - b.x) - x*m, dy = k*(a.y - b.y) - y*m;
  return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dx + 2*pose.cx*m),
    Math.abs(dy + 2*pose.cy*m)) < .5;
}

// 虚拟镜头信息 · 复用 camera.js 的有限距离透视。卡片、文字及原生命中区
// 共用一个变换。卡面 z=k×高度。连线使用同一帧的两端投影，地面与分组框共面。
// 手势和指针缓动期间，单层透视修正小于 0.5 CSS px 时复用该层投影，结束时精确重算。
export class FloatingGraph {
  layout(positions, cards, edges, selected, containers) {
    this.positions = positions;
    this.cards = cards;
    this.edges = edges;
    this.containers = containers;
    this.selected = selected;
    this.liftStart = null;
    this.gesture = null;
  }

  select(selected, time) {
    this.selected = selected;
    this.liftStart = time;
    this.gesture = null;
    for (const p of this.positions.values()) p.initial = p.lift ?? p.elevation;
  }

  project(pose, camera, time, moving = false) {
    if (!this.positions) return;
    const prior = moving ? this.gesture : null;
    const t = time == null || this.liftStart == null ? 1 :
      Math.min(1, Math.max(0, (time - this.liftStart) / 160));
    if (t === 1) this.liftStart = null;
    const ease = t*t*(3 - 2*t);
    const planes = new Map();
    this.gesture = moving ? planes : null;
    const planeAt = height => {
      if (!planes.has(height)) {
        const last = prior?.get(height);
        const next = projectPlane(pose, camera, height);
        planes.set(height, last && canReuse(last, next, pose, camera) ? last : next);
      }
      return planes.get(height);
    };
    const base = planeAt(0);
    this.changed = base !== prior?.get(0);
    if (this.changed) this.containers?.setAttribute('transform', transform(base.x, base.y, 1));
    for (const [id, p] of this.positions) {
      const target = id === this.selected && p.item ? focus : p.elevation;
      p.lift = t === 1 ? target : p.initial + (target - p.initial)*ease;
      const plane = planeAt(p.lift);
      p.changed = plane !== p.plane;
      if (!p.changed) continue;
      this.changed = true;
      p.plane = plane;
      const tx = plane.x + p.x*plane.scale, ty = plane.y + p.y*plane.scale;
      p.drawn = {x:tx, y:ty, k:plane.scale};
      this.cards.get(id).setAttribute('transform', transform(tx, ty, plane.scale));
    }
    if (!this.changed) return t !== 1;
    for (const edge of this.edges) {
      const {origin, from, to, sections, labels} = edge;
      if (!from.changed && !to.changed) continue;
      const a = from.plane, b = to.plane;
      for (const {points, paths} of sections) {
        const d = routePath(points, a, b, origin);
        for (const path of paths) path.setAttribute('d', d);
      }
      for (const {node, center, anchor} of labels) {
        if (anchor) {
          const {x,y,k} = reviewPose(anchor, a, b, origin, camera.k);
          node.setAttribute('transform', transform(x,y,k));
          continue;
        }
        const p = routePoint(center, a, b, origin);
        node.setAttribute('x',p.x);
        node.setAttribute('y',p.y);
      }
    }
    return t !== 1;
  }
}
