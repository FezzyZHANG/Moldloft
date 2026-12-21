import {projectPlane} from './camera.js';
import {routePath, routePoint} from './connectors.js';

// Elevation is a reading aid derived from already visible facts. A closed
// ticket stays low without satisfying any dependency. Explicit review cues
// remain visible even when the underlying work has finished.
const settled = 2, reference = 6, available = 11, attention = 16, focus = 20;
const levels = [focus, attention, available, reference, settled];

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
  }

  project(pose, camera) {
    if (!this.positions) return;
    const base = projectPlane(pose, camera, 0);
    const planes = new Map([[0, base]]);
    this.containers?.setAttribute('transform', transform(base.x, base.y, 1));
    for (const h of levels) planes.set(h, projectPlane(pose, camera, h));
    for (const [id, p] of this.positions) {
      p.lift = id === this.selected && p.item ? focus : p.elevation;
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
  }
}
