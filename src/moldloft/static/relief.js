import {projectPlane} from './camera.js';
import {routePath, routePoint} from './connectors.js';

// Elevation is a reading aid derived from already visible facts. A closed
// ticket stays low without satisfying any dependency. Explicit review cues
// remain visible even when the underlying work has finished.
const settled = 2, reference = 6, available = 11, attention = 16, focus = 20;

export function cardElevation({ticket, note, drift, collapsed}, center = false) {
  const item = ticket || note;
  if (drift?.drifted || drift?.missing || item?.review_notes?.length || item?._proposal ||
      note?.adoption_stale || note?.open_challenges?.length || note?.pending_supports?.length ||
      center) return attention;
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

// 虚拟镜头信息 · 复用 camera.js 的有限距离透视。卡片、文字及原生命中区
// 共用一个变换。卡面 z=k×高度。连线使用同一帧的两端投影，地面与分组框共面。
export class FloatingGraph {
  layout(positions, cards, edges, selected, containers) {
    this.positions = positions;
    this.cards = cards;
    this.edges = edges;
    this.containers = containers;
    this.selected = selected;
    this.liftStart = null;
  }

  select(selected, time) {
    this.selected = selected;
    this.liftStart = time;
    for (const p of this.positions.values()) p.initial = p.lift ?? p.elevation;
  }

  project(pose, camera, time) {
    if (!this.positions) return;
    const t = time == null || this.liftStart == null ? 1 :
      Math.min(1, Math.max(0, (time - this.liftStart) / 160));
    if (t === 1) this.liftStart = null;
    const ease = t*t*(3 - 2*t);
    const base = projectPlane(pose, camera, 0);
    const planes = new Map([[0, base]]);
    this.containers?.setAttribute('transform', transform(base.x, base.y, 1));
    for (const [id, p] of this.positions) {
      const target = id === this.selected && p.item ? focus : p.elevation;
      p.lift = t === 1 ? target : p.initial + (target - p.initial)*ease;
      if (!planes.has(p.lift)) planes.set(p.lift, projectPlane(pose, camera, p.lift));
      const plane = p.plane = planes.get(p.lift);
      const tx = plane.x + p.x*plane.scale, ty = plane.y + p.y*plane.scale;
      p.drawn = {x:tx, y:ty, k:plane.scale};
      this.cards.get(id).setAttribute('transform', transform(tx, ty, plane.scale));
    }
    for (const edge of this.edges) {
      const {origin, from, to, sections, labels} = edge;
      const a = from.plane, b = to.plane;
      for (const {points, paths} of sections) {
        const d = routePath(points, a, b, origin);
        for (const path of paths) path.setAttribute('d', d);
      }
      for (const {node, center} of labels) {
        const p = routePoint(center, a, b, origin);
        node.setAttribute('x',p.x);
        node.setAttribute('y',p.y);
      }
    }
    return t !== 1;
  }
}
