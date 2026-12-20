// Graph projection never changes the persisted items or dependency semantics.
export const ticketKey = id => `t:${id}`;
export const groupKey = name => `g:${name}`;
export const noteKey = id => `n:${id}`;
export const itemKey = (type, id) => type === 'ticket' ? ticketKey(id) : noteKey(id);
export const edgeTypes = ['requires', 'assumes', 'supports', 'challenges', 'tested_by', 'relates'];
export const viaLabels = {via: '经论证', via_challenges: '经论证反驳'};
export const perspectives = ['all', 'knowledge', 'engineering'];
export const scopes = {
  knowledge: [['all', '全部知识'], ['arguments', '命题与论证'], ['decisions', '决策与出处'], ['open', '未解问题']],
  engineering: [['work', '执行相关'], ['linked', '全部关联'], ['tickets', '仅工单']],
};

export function readScope(perspective, value) {
  const choices = scopes[perspective];
  return choices?.find(([key]) => key === value)?.[0] ?? choices?.[0][0];
}

export function readNeighborhood(params) {
  const direction = params.get('direction');
  const depth = Number(params.get('depth'));
  return {local: params.get('local') === '1', depth: [1, 2, 3].includes(depth) ? depth : 1,
    direction: ['upstream', 'downstream'].includes(direction) ? direction : 'both'};
}

export function writeNeighborhood(params, view) {
  for (const key of ['local', 'depth', 'direction']) params.delete(key);
  if (!view.local) return;
  params.set('local', '1');
  if (view.depth > 1) params.set('depth', String(view.depth));
  if (view.direction !== 'both') params.set('direction', view.direction);
}
// A rejected or superseded argument no longer carries its conclusion either way.
const concluded = new Set(['rejected', 'superseded']);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const edgeId = row => [row.blocker_id, row.blocked_id];
const linkId = row => [row.source_note_id, row.relation, row.target_type, row.target_id];

function relations(graph) {
  return [
    ...graph.edges.map(row => [ticketKey(row.blocker_id), ticketKey(row.blocked_id), 'requires', row]),
    ...(graph.note_links || []).map(row => [
      noteKey(row.source_note_id), itemKey(row.target_type, row.target_id), row.relation, row,
    ]),
  ];
}

// The same graph owns all items. Only the visible relationships change.
// A compact engineering path is a pointer to a real inference, never a
// persisted shortcut asserting that an input directly proves a claim.
function viewRelations(graph, filter, types) {
  const rows = relations(graph).filter(([, , type]) => !types || types.has(type));
  if (filter.perspective === 'knowledge') {
    // A selected ticket can still lead to its nearby knowledge when the
    // ticket itself disappears. Only visible endpoints are drawn below.
    return rows.filter(([from, to, type, row]) => (type !== 'requires' && row.target_type === 'note') ||
      (filter.focus?.startsWith('t:') && (from === filter.focus || to === filter.focus)));
  }
  if (filter.perspective !== 'engineering' || filter.showNotes === false) return rows;
  const attached = new Set((graph.note_links || []).filter(l => l.target_type === 'ticket').map(l => l.source_note_id));
  const hidden = new Set((graph.notes || []).filter(n => n.in_graph !== false && n.kind === 'inference' &&
    !concluded.has(n.state) && !attached.has(n.id)).map(n => n.id));
  const visible = [];
  const inputs = new Map();
  const outputs = [];
  for (const entry of rows) {
    const [from, to, type, row] = entry;
    if (type === 'requires' || (attached.has(row.source_note_id) &&
        (row.target_type === 'ticket' || attached.has(row.target_id)))) {
      visible.push(entry);
    } else {
      if (filter.focus === from || filter.focus === to) visible.push(entry);
      if (row._proposal || !['supports', 'assumes', 'challenges'].includes(type)) continue;
      if (type !== 'challenges' && hidden.has(row.target_id) && attached.has(row.source_note_id)) {
        if (!inputs.has(to)) inputs.set(to, []);
        inputs.get(to).push(from);
      } else if (hidden.has(row.source_note_id) && attached.has(row.target_id)) {
        outputs.push(entry);
      }
    }
  }
  for (const [mid, to, type, row] of outputs) {
    for (const from of inputs.get(mid) || []) {
      visible.push([from, to, type === 'challenges' ? 'via_challenges' : 'via',
        {via: row.source_note_id, from, to}]);
    }
  }
  return visible;
}

export function neighborhood(graph, key, depth = 1, types = null, direction = 'both', rows = relations(graph)) {
  const items = new Set([
    ...graph.tickets.map(row => ticketKey(row.id)),
    ...(graph.notes || []).filter(row => row.in_graph !== false).map(row => noteKey(row.id)),
  ]);
  if (!items.has(key)) return new Set();
  const upstream = new Map();
  const downstream = new Map();
  function add(index, source, target) {
    if (!index.has(source)) index.set(source, []);
    index.get(source).push(target);
  }
  for (const [a, b, type] of rows) {
    if (!items.has(a) || !items.has(b) || (types && !types.has(type))) continue;
    add(downstream, a, b);
    add(upstream, b, a);
    if (type === 'relates') {
      add(downstream, b, a);
      add(upstream, a, b);
    }
  }
  function traverse(index) {
    const found = new Set([key]);
    let frontier = [key];
    for (let i = 0; i < Math.min(3, Math.max(1, depth)) && frontier.length; i++) {
      const next = [];
      for (const node of frontier) {
        for (const neighbor of index.get(node) || []) {
          if (found.has(neighbor)) continue;
          found.add(neighbor);
          next.push(neighbor);
        }
      }
      frontier = next;
    }
    return found;
  }
  if (direction === 'upstream') return traverse(upstream);
  if (direction === 'downstream') return traverse(downstream);
  return new Set([...traverse(upstream), ...traverse(downstream)]);
}

export function matchesItem(row, search) {
  const query = search?.trim().toLowerCase();
  if (!query) return true;
  const id = typeof row.id === 'number' ? `#${row.id}` : row.id;
  return [id, row.title, row.description, row.tech_notes, row.summary, row.body, row.group_name]
    .some(value => value?.toLowerCase().includes(query));
}

export function matchesStatus(row, status) {
  if (status === 'active') return row.status === 'open' || row.status === 'in_progress';
  if (status === 'ready') return Boolean(row.ready);
  return !status || row.status === status;
}

export function groupValue(name) {
  if (!name) return '__ungrouped__';
  return name.startsWith('__') ? '_' + name : name;
}

// Keep the source records intact. The lens narrows which notes we draw or list.
function knowledgeIds(graph, scope) {
  if (!scope || scope === 'all') return null;
  const seeds = new Set((graph.notes || []).filter(n => n.in_graph !== false && (
    scope === 'arguments' ? n.kind === 'claim' || n.kind === 'inference' :
    scope === 'decisions' ? n.kind === 'decision' :
    n.kind === 'question' && n.state === 'open')).map(n => n.id));
  const ids = new Set(seeds);
  for (const link of graph.note_links || []) {
    const {source_note_id: source, relation, target_id: target} = link;
    if (link.target_type !== 'note') continue;
    if (scope === 'arguments') {
      if (seeds.has(target) && ['assumes', 'supports', 'challenges'].includes(relation)) ids.add(source);
    } else {
      // One hop only: a reference to a source does not pull in its entire neighborhood.
      if (seeds.has(source)) ids.add(target);
      if (seeds.has(target)) ids.add(source);
    }
  }
  return ids;
}

function engineeringIds(graph, filter, included, scoped, rows) {
  if (filter.engineeringScope === 'tickets') return new Set();
  const linked = filter.engineeringScope === 'linked';
  const byId = new Map((graph.notes || []).map(n => [n.id, n]));
  const attached = new Map();
  const ids = new Set();
  for (const link of graph.note_links || []) {
    if (link.target_type !== 'ticket' || (scoped && !included.has(link.target_id))) continue;
    const note = byId.get(link.source_note_id);
    if (!note) continue;
    attached.set(noteKey(note.id), note.id);
    if (linked || link.relation !== 'relates' || (note.kind === 'decision' && note.state === 'accepted') ||
        (note.kind === 'question' && note.state === 'open')) ids.add(note.id);
  }
  // Preserve the two real endpoints of a folded engineering argument. A
  // generic ticket reference alone never makes the whole notebook visible.
  if (!linked) {
    for (const [from, to, type] of rows ?? viewRelations(graph, {...filter, showNotes: true}, filter.types)) {
      if (!viaLabels[type]) continue;
      for (const key of [from, to]) if (attached.has(key)) ids.add(attached.get(key));
    }
  }
  return ids;
}

export function filterItems(graph, filter, local = null, rows = null) {
  const knowledge = filter.perspective === 'knowledge';
  const engineering = filter.perspective === 'engineering';
  const byId = new Map(graph.tickets.map(row => [row.id, row]));
  const matching = knowledge ? [] : graph.tickets.filter(row => (!local || local.has(ticketKey(row.id))) &&
    matchesStatus(row, filter.status) && (!filter.group || groupValue(row.group_name) === filter.group) &&
    matchesItem(row, filter.search));
  const included = new Set();
  for (const row of matching) {
    let parent = row;
    while (parent && !included.has(parent.id)) {
      included.add(parent.id);
      parent = byId.get(parent.parent_id);
    }
  }
  const scoped = !knowledge && !filter.local && !local && (filter.status || filter.group);
  const linked = knowledge ? knowledgeIds(graph, filter.knowledgeScope) :
    engineering ? engineeringIds(graph, filter, included, scoped, rows) : scoped ? new Set((graph.note_links || [])
      .filter(link => link.target_type === 'ticket' && included.has(link.target_id))
      .map(link => link.source_note_id)) : null;
  const notes = (graph.notes || []).filter(note =>
    (!engineering || note.in_graph !== false) && matchesItem(note, filter.search) &&
    (!local || local.has(noteKey(note.id))) && (!linked || linked.has(note.id) ||
      (!knowledge && !engineering && note.in_graph === false)));
  return {matching, included, notes};
}

export function project(graph, collapsed = new Set(), filter = {}) {
  // Use one orientation for all projections of a research graph, even if
  // its inferences are folded in the engineering view.
  const research = (graph.notes || []).some(n => n.in_graph !== false && ['claim', 'inference'].includes(n.kind));
  const showNotes = filter.perspective === 'knowledge' || filter.showNotes !== false;
  const types = showNotes ? filter.types : new Set(filter.types && !filter.types.has('requires') ? [] : ['requires']);
  const rows = viewRelations(graph, filter, types);
  const local = filter.focus ? neighborhood(graph, filter.focus, filter.depth, null, filter.direction, rows) : null;
  const {included, notes} = filterItems(graph, filter, local, rows);
  const groups = new Map();
  const tickets = new Map();
  for (const ticket of graph.tickets.filter(row => included.has(row.id)).sort((a, b) => compare(a.id, b.id))) {
    const id = ticket.id;
    const group = ticket.group_name || '';
    if (!groups.has(group)) {
      groups.set(group, {id: groupKey(group), width: 252, height: 60, children: [],
        data: {group, label: group || '未分组'}});
    }
    tickets.set(id, {id: ticketKey(id), width: 244, height: 114, children: [], data: {ticket}});
  }
  for (const node of tickets.values()) {
    const row = node.data.ticket;
    const parent = tickets.get(row.parent_id) || groups.get(row.group_name || '');
    parent.children.push(node);
  }
  const visible = new Map();
  const owner = new Map();
  function visit(node, hiddenBy = null) {
    const representative = hiddenBy || node.id;
    owner.set(node.id, representative);
    if (!hiddenBy) visible.set(node.id, node);
    const children = node.children || [];
    node.data.hasChildren = children.length > 0;
    node.data.collapsed = node.data.hasChildren && collapsed.has(node.id);
    for (const child of children) visit(child, hiddenBy || (node.data.collapsed ? node.id : null));
    if (!children.length || node.data.collapsed) delete node.children;
  }

  const children = [...groups.values()].sort((a, b) => compare(a.id, b.id));
  for (const group of children) visit(group);
  if (showNotes) {
    for (const note of notes.filter(row => row.in_graph !== false).sort((a, b) => compare(a.id, b.id))) {
      const node = {id: noteKey(note.id), width: 244, height: 114, data: {note}};
      children.push(node);
      visit(node);
    }
  }
  for (const result of filter.drift?.values() || []) {
    if (result.status !== 'drifted' && result.status !== 'missing') continue;
    const node = visible.get(owner.get(itemKey(result.target_type, result.target_id)));
    if (node) {
      const counts = node.data.drift ??= {drifted: 0, missing: 0};
      counts[result.status]++;
    }
  }

  if (research) {
    for (const node of visible.values()) {
      const {ticket, note, drift} = node.data;
      if (!ticket && !note) continue;
      const badge = ticket?.ready || ticket?.blockers?.length || (note || ticket).review_notes?.length ||
        note?.adoption_stale || note?.open_challenges?.length || note?.pending_supports?.length;
      const detail = filter.focus || (filter.perspective === 'knowledge' && filter.knowledgeScope === 'arguments');
      const lines = detail ? 3 : 2;
      node.width = detail ? 248 : 202;
      node.height = 66 + (lines - 2) * 17 + (badge ? 21 : 0) + (drift ? 21 : 0);
      node.data.face = {width: node.width, height: node.height, lines};
    }
  }

  const bundles = new Map();
  for (const [from, to, type, row] of rows) {
    let source = owner.get(from);
    let target = owner.get(to);
    if (!source || !target || source === target) continue;
    if (type === 'relates' && source > target) [source, target] = [target, source];
    const change = row._proposal || '';
    const id = JSON.stringify([source, target, type, change]);
    if (!bundles.has(id)) {
      bundles.set(id, {id, sources: [source], targets: [target], data: {type, change, edges: []}});
    }
    if (type === 'supports' && visible.get(target)?.data.note?.pending_supports?.includes(row.source_note_id)) {
      bundles.get(id).data.pending = true;
    }
    bundles.get(id).data.edges.push(row);
  }
  const edges = [...bundles.values()].sort((a, b) => compare(a.id, b.id));
  for (const edge of edges) {
    const rows = edge.data.edges;
    const via = viaLabels[edge.data.type];
    const identity = edge.data.type === 'requires' ? edgeId : via ? row => row.via : linkId;
    rows.sort((a, b) => compare(JSON.stringify(identity(a)), JSON.stringify(identity(b))));
    if (rows.length > 1 || via) {
      const text = (via || '') + (rows.length > 1 ? `×${rows.length}` : '');
      edge.labels = [{id: `${edge.id}:label`, text, width: 12 * text.length + 6, height: 16}];
    }
  }
  return {id: 'root', children, edges, research};
}

export function previewOverlay(base, inspection) {
  if (!inspection?.preview) return base;
  const graph = {...base, ...inspection.preview};
  const marks = new Map(inspection.changes.map(row => [JSON.stringify([row.entity, row.id]), row.action]));
  for (const [table, identity] of Object.entries({
    tickets: row => row.id, notes: row => row.id, edges: edgeId, note_links: linkId,
  })) {
    const links = table === 'edges' || table === 'note_links';
    const mark = row => marks.get(JSON.stringify([table, identity(row)]));
    graph[table] = (graph[table] || []).map(row => {
      const action = mark(row);
      // Relations have no authored fields. An update only tracks who has seen a rewrite.
      if (links && action === 'update') return row;
      return action ? {...row, _proposal: action === 'create' ? 'added' : 'changed'} : row;
    });
    for (const row of base[table] || []) {
      if (mark(row) === 'delete') graph[table].push({...row, _proposal: links ? 'removed' : 'deleted'});
    }
  }
  return graph;
}
