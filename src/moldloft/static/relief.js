import {svg} from './ui.js';
import {light} from './camera.js';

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

function outline({x, y, width, height}) {
  return `M${x} ${y}h${width}v${height}h-${width}Z`;
}

// 虚拟镜头信息 · 图谱叠层，统一斜投影见 camera.js。深度以图坐标计，随操作面
// 一起缩放。左上平行光在每层向右下偏 (0.22z, 0.28z)，影子画在全部层板之后。
// Build a fixed number of silhouettes per layout. Selecting a different
// item changes one shared outline, without reprojecting any other card.
export class CardRelief {
  constructor(root) {
    const defs = svg('defs');
    this.selection = svg('path', {id:'raised-card'});
    defs.append(this.selection);
    this.layer = svg('g');
    this.bands = [];
    this.floor = svg('path', {class:'group-floor'});
    const shade = svg('g', {class:'card-shadow'});
    this.layer.append(this.floor, shade);
    this.plates = levels.map(z => {
      const plate = svg('path', {id:'shelf-' + z});
      defs.append(plate);
      const offset = {class:'card-depth'};
      const back = svg('g', offset);
      const shadow = svg('g', offset);
      for (const shape of [plate, this.selection]) {
        const href = '#' + shape.id;
        shadow.append(svg('use', {href, x:light[0]*z, y:light[1]*z}));
        back.append(svg('use', {href, class:shape === plate ? 'card-plate' : 'raised-plate'}));
      }
      shade.append(shadow);
      this.layer.append(back);
      this.bands.push({z, back, shadow});
      return plate;
    });
    root.append(defs, this.layer);
  }

  layout(positions, selected, floor = '') {
    // A single winding fill keeps nested containers from obscuring the tiers.
    this.floor.setAttribute('d', floor);
    const paths = new Map(levels.map(z => [z, []]));
    for (const bounds of positions.values()) {
      if (bounds.elevation) paths.get(bounds.elevation).push(outline(bounds));
    }
    let silhouette = '';
    for (const [i, z] of levels.entries()) {
      silhouette += paths.get(z).join('');
      this.plates[i].setAttribute('d', silhouette);
    }
    this.select(positions.get(selected));
  }

  select(bounds) {
    this.selection.setAttribute('d', bounds?.item ? outline(bounds) : '');
  }

  look([sx, sy]) {
    for (const {z, back, shadow} of this.bands) {
      back.style.transform = shadow.style.transform = `translate(${sx*z}px, ${sy*z}px)`;
    }
  }
}
