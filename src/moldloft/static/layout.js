import {needsBasisReview} from './knowledge.js';
import {stateNames} from './ui.js';

// Graph projection never changes the persisted items or dependency semantics.
export const ticketKey = id => `t:${id}`;
export const groupKey = name => `g:${name}`;
export const noteKey = id => `n:${id}`;
export const itemKey = (type, id) => type === 'ticket' ? ticketKey(id) : noteKey(id);
export const edgeTypes = ['requires', 'assumes', 'supports', 'challenges', 'tested_by', 'relates'];
export const viaLabels = {via: '经论证', via_challenges: '经论证反驳'};
export const perspectives = ['all', 'knowledge', 'product', 'engineering'];
export const notesOnly = perspective => perspective === 'knowledge' || perspective === 'product';
export const scopes = {
  knowledge: [['all', '全部知识'], ['arguments', '命题']],
  engineering: [['tickets', '仅工单'], ['work', '执行相关'], ['linked', '全部关联']],
};

// Product presentation only. A design stays an ordinary note in storage.
export const productDesignPrefixes = ['Design · ', '设计 · '];
const productFaces = {
  design:   {width:290, lines:4, order:0},
  question: {width:248, lines:3, order:1},
  decision: {width:248, lines:3, order:2},
  source:   {width:176, lines:2, order:3},
};

function designTitle(note) {
  if (note.kind !== 'note') return;
  const prefix = productDesignPrefixes.find(text => note.title?.startsWith(text));
  if (prefix) return note.title.slice(prefix.length).trim();
}

export const productTitle = note => designTitle(note) || note.title;

export function productRole(note) {
  if (note.kind === 'decision') return 'decision';
  if (note.kind === 'question' && note.state === 'open') return 'question';
  return designTitle(note) ? 'design' : 'source';
}

export function readPerspective(view, scope) {
  if (view === 'knowledge' && (scope === 'decisions' || scope === 'open')) return 'product';
  return perspectives.includes(view) ? view : 'all';
}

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

// Every input needs a path to every conclusion. Keep the original card
// when folding would increase the number of links sent to the router.
function foldingAddsLinks({inputs, outputs}) {
  return inputs.length * outputs.length > inputs.length + outputs.length;
}

// Only fold complete arguments. A partial projection could hide an objection,
// lose a reference, or make one premise appear sufficient on its own.
function knowledgeArguments(graph, filter) {
  const paths = new Map();
  if (filter.perspective !== 'knowledge' || graph._proposal || filter.preview) return paths;
  const notes = new Map();
  for (const note of graph.notes || []) {
    if (note.in_graph === false || note._proposal) continue;
    notes.set(note.id, note);
    if (note.kind === 'inference') paths.set(note.id, {inference:note, inputs:[], outputs:[]});
  }
  for (const link of graph.note_links || []) {
    const {source_note_id:source, target_id:target, relation} = link;
    const incoming = paths.get(target), outgoing = paths.get(source);
    if (incoming) {
      if (!link._proposal && notes.has(source) && (relation === 'supports' || relation === 'assumes')) {
        incoming.inputs.push(link);
      } else paths.delete(target);
    }
    if (outgoing) {
      if (!link._proposal && notes.get(target)?.kind === 'claim' &&
          (relation === 'supports' || relation === 'challenges')) outgoing.outputs.push(link);
      else paths.delete(source);
    }
  }
  for (const [id, path] of paths) {
    const {inputs, outputs} = path;
    if (!inputs.length || !outputs.length || foldingAddsLinks(path)) {
      paths.delete(id);
      continue;
    }
    const sources = new Set(inputs.map(row => row.source_note_id));
    if (outputs.some(row => sources.has(row.target_id))) paths.delete(id);
  }
  return paths;
}

export function foldedInferenceIds(graph, filter) {
  return new Set(knowledgeArguments(graph, filter).keys());
}

// Engineering can connect two ticket-linked notes through an unattached
// inference. Index the real links once for both the canvas and the sidebar.
function engineeringArguments(graph, {types}) {
  const links = graph.note_links || [];
  const attached = new Set(links.filter(l => l.target_type === 'ticket').map(l => l.source_note_id));
  const paths = new Map();
  for (const note of graph.notes || []) {
    if (note.in_graph === false) attached.delete(note.id);
    else if (note.kind === 'inference' && !concluded.has(note.state) && !attached.has(note.id)) {
      paths.set(note.id, {inputs:[], outputs:[]});
    }
  }
  for (const link of links) {
    const {source_note_id:source, target_id:target, relation} = link;
    if (link._proposal || link.target_type !== 'note' || (types && !types.has(relation))) continue;
    if (attached.has(source) && (relation === 'supports' || relation === 'assumes')) paths.get(target)?.inputs.push(link);
    if (attached.has(target) && (relation === 'supports' || relation === 'challenges')) paths.get(source)?.outputs.push(link);
  }
  for (const [id, {inputs, outputs}] of paths) {
    if (!inputs.length || !outputs.length) paths.delete(id);
  }
  return {attached, paths};
}

// The same graph owns all items. Only the visible relationships change.
// A compact engineering path is a pointer to a real inference, never a
// persisted shortcut asserting that an input directly proves a claim.
function viewRelations(graph, filter, folded, showNotes) {
  const {types} = filter;
  const rows = relations(graph).filter(([, , type]) => !types || types.has(type));
  if (!showNotes) {
    // A hidden center can reach its tickets. Other hidden notes cannot bridge tickets.
    return {rows:rows.filter(([from, , type, link]) => type === 'requires' ||
      (from === filter.focus && link.target_type === 'ticket'))};
  }
  let visible, paths;
  if (notesOnly(filter.perspective)) {
    // A pinned ticket or folded argument keeps its real neighbors even
    // when its card disappears. All other centers traverse the visible paths.
    const hiddenCenter = filter.focus?.startsWith('t:') || folded.has(filter.focus?.slice(2));
    visible = rows.filter(([from, to, type, row]) => {
      if (hiddenCenter && (filter.focus === from || filter.focus === to)) return true;
      return type !== 'requires' && row.target_type === 'note' &&
        !folded.has(row.source_note_id) && !folded.has(row.target_id);
    });
    paths = folded;
  } else if (filter.perspective === 'engineering') {
    const work = engineeringArguments(graph, filter);
    paths = work.paths;
    const keep = new Set(work.attached);
    for (const [id, path] of paths) if (foldingAddsLinks(path)) keep.add(id);
    visible = rows.filter(([from, to, type, row]) => type === 'requires' ||
      filter.focus === from || filter.focus === to ||
      (keep.has(row.source_note_id) && (row.target_type === 'ticket' || keep.has(row.target_id))));
  } else return {rows};

  for (const [via, path] of paths) {
    if (foldingAddsLinks(path)) continue;
    const {inference, inputs, outputs} = path;
    for (const output of outputs) {
      if (types && !types.has(output.relation)) continue;
      const type = output.relation === 'challenges' ? 'via_challenges' : 'via';
      const to = noteKey(output.target_id);
      for (const input of inputs) {
        if (types && !types.has(input.relation)) continue;
        const from = noteKey(input.source_note_id);
        visible.push([from, to, type, inference
          ? {via, from, to, inference, input, output, inputCount:inputs.length}
          : {via, from, to}]);
      }
    }
  }
  return {rows:visible, paths};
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
function scopedNoteIds(graph, filter) {
  const product = filter.perspective === 'product';
  if (!product && filter.knowledgeScope !== 'arguments') return null;
  const seeds = new Set((graph.notes || []).filter(n => n.in_graph !== false && (
    product ? productRole(n) !== 'source' :
      n.kind === 'claim' || n.kind === 'inference')).map(n => n.id));
  const ids = new Set(seeds);
  for (const link of graph.note_links || []) {
    const {source_note_id: source, relation, target_id: target} = link;
    if (link.target_type !== 'note') continue;
    if (product) {
      // One hop only: a reference to a source does not pull in its entire neighborhood.
      if (seeds.has(source)) ids.add(target);
      if (seeds.has(target)) ids.add(source);
    } else if (seeds.has(target) && ['assumes', 'supports', 'challenges'].includes(relation)) ids.add(source);
  }
  return ids;
}

function engineeringIds(graph, filter, included, scoped, paths) {
  const scope = readScope('engineering', filter.engineeringScope);
  if (scope === 'tickets') return new Set();
  const linked = scope === 'linked';
  const byId = new Map((graph.notes || []).map(n => [n.id, n]));
  const attached = new Set();
  const ids = new Set();
  for (const link of graph.note_links || []) {
    if (link.target_type !== 'ticket' || (scoped && !included.has(link.target_id))) continue;
    const note = byId.get(link.source_note_id);
    if (!note || note.in_graph === false) continue;
    attached.add(note.id);
    if (linked || link.relation !== 'relates' || (note.kind === 'decision' && note.state === 'accepted') ||
        (note.kind === 'question' && note.state === 'open')) ids.add(note.id);
  }
  // Show only endpoints attached to tickets in scope. An unfolded argument
  // needs its middle card as well, even without a direct ticket link.
  for (const [via, path] of paths ?? engineeringArguments(graph, filter).paths) {
    const sources = path.inputs.map(link => link.source_note_id).filter(id => attached.has(id));
    const targets = path.outputs.map(link => link.target_id).filter(id => attached.has(id));
    for (const id of [...sources, ...targets]) ids.add(id);
    if (sources.length && targets.length && foldingAddsLinks(path)) ids.add(via);
  }
  return ids;
}

export function filterItems(graph, filter, local = null, {searchNotes, paths} = {}) {
  const onlyNotes = notesOnly(filter.perspective);
  const engineering = filter.perspective === 'engineering';
  const byId = new Map(graph.tickets.map(row => [row.id, row]));
  const matching = onlyNotes ? [] : graph.tickets.filter(row => (!local || local.has(ticketKey(row.id))) &&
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
  const scoped = !onlyNotes && !filter.local && !local && (filter.status || filter.group);
  const linked = onlyNotes ? scopedNoteIds(graph, filter) :
    engineering ? engineeringIds(graph, filter, included, scoped, paths) : scoped ? new Set((graph.note_links || [])
      .filter(link => link.target_type === 'ticket' && included.has(link.target_id))
      .map(link => link.source_note_id)) : null;
  const notes = (graph.notes || []).filter(note =>
    (!engineering || note.in_graph !== false) && (searchNotes?.has(noteKey(note.id)) ?? matchesItem(note, filter.search)) &&
    (!local || local.has(noteKey(note.id))) && (!linked || linked.has(note.id) ||
      (!onlyNotes && !engineering && note.in_graph === false)));
  return {matching, included, notes};
}

// Endpoints added for context must not bring in another argument or the
// judgment on an unrelated direct link between the same two notes.
function searchArguments(graph, rows, query) {
  const matches = new Set(graph.notes.filter(note => matchesItem(note, query)).map(note => noteKey(note.id)));
  const searchNotes = new Set(matches);
  const visible = rows.filter(([from, to, , row]) => {
    if (!row.inference) return matches.has(from) && matches.has(to);
    if (!matches.has(noteKey(row.via))) return false;
    searchNotes.add(from).add(to);
    return true;
  });
  return {rows:visible, searchNotes};
}

export function project(graph, collapsed = new Set(), filter = {}) {
  const product = filter.perspective === 'product';
  // Use one orientation for all projections of a research graph, even if
  // its inferences are folded in the engineering view.
  const research = (graph.notes || []).some(n => n.in_graph !== false && ['claim', 'inference'].includes(n.kind));
  const showNotes = filter.perspective === 'engineering' ? readScope('engineering', filter.engineeringScope) !== 'tickets' :
    notesOnly(filter.perspective) || filter.showNotes !== false;
  const folded = knowledgeArguments(graph, filter);
  const view = viewRelations(graph, filter, folded, showNotes);
  const local = filter.focus ? neighborhood(graph, filter.focus, filter.depth, null, filter.direction, view.rows) : null;
  const {rows, searchNotes} = folded.size && filter.search?.trim() ? searchArguments(graph, view.rows, filter.search) : view;
  const {included, notes} = filterItems(graph, filter, local, {searchNotes, paths:view.paths});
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
    const cards = notes.filter(row => row.in_graph !== false && !folded.has(row.id));
    for (const note of cards.sort((a, b) => compare(a.id, b.id))) {
      const node = {id: noteKey(note.id), width: 244, height: 114, data: {note}};
      children.push(node);
      visit(node);
    }
  }
  const drifted = new Set();
  for (const result of filter.drift?.values() || []) {
    if (result.status !== 'drifted' && result.status !== 'missing') continue;
    if (folded.has(result.target_id)) drifted.add(result.target_id);
    const node = visible.get(owner.get(itemKey(result.target_type, result.target_id)));
    if (node) {
      const counts = node.data.drift ??= {drifted: 0, missing: 0};
      counts[result.status]++;
    }
  }

  if (research || product) {
    for (const node of visible.values()) {
      const {ticket, note, drift} = node.data;
      if (!ticket && !note) continue;
      const badge = ticket?.ready || ticket?.blockers?.length || needsBasisReview(note || ticket) ||
        note?.open_challenges?.length || note?.pending_supports?.length;
      const detail = filter.focus || (filter.perspective === 'knowledge' && filter.knowledgeScope === 'arguments');
      if (product) node.data.productRole = productRole(note);
      const face = productFaces[node.data.productRole];
      const lines = face?.lines ?? (detail ? 3 : 2);
      node.width = face?.width ?? (detail ? 248 : 202);
      if (badge || drift) node.width = Math.max(node.width, 202);
      node.height = 66 + (lines - 2) * 17 + (badge ? 21 : 0) + (drift ? 21 : 0);
      node.data.face = {width: node.width, height: node.height, lines};
    }
  }

  const bundles = new Map();
  for (const [from, to, type, row] of rows) {
    let source = owner.get(from);
    let target = owner.get(to);
    if (!source || !target || source === target) continue;
    if (type === 'relates') {
      // Orient only undirected associations for layout. Keep both authored endpoints intact.
      const rank = key => productFaces[visible.get(key).data.productRole].order;
      const order = product ? rank(source) - rank(target) : 0;
      if ((order || compare(source, target)) > 0) [source, target] = [target, source];
    }
    const change = row._proposal || '';
    const id = JSON.stringify(row.inference ? [source, target, type, change, row.via] : [source, target, type, change]);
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
      const {inference, input, output, inputCount} = rows[0];
      let text = (via || '') + (rows.length > 1 ? `×${rows.length}` : '');
      if (inference) {
        const action = output.relation === 'challenges' ? '反驳' : '支持';
        text = [(inputCount > 1 ? '共同' : '') + action, stateNames[inference.state],
          inference.pending_supports?.includes(input.source_note_id) && '待纳入依据',
          drifted.has(inference.id) && '锚点异常', needsBasisReview(inference) && '依据待复核'].filter(Boolean).join(' · ');
      }
      const width = 12 * text.length + 6 + (output?.review ? 22 : 0);
      edge.labels = [{id: `${edge.id}:label`, text, width, height: 16}];
    }
  }
  return {id: 'root', children, edges, research};
}

export function previewOverlay(base, inspection) {
  if (!inspection?.preview) return base;
  const graph = {...base, ...inspection.preview, _proposal:true};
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
