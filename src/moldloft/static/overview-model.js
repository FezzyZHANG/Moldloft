import {groupKey} from './layout.js';
import {findItem, readTarget, targetParam} from './store.js';
import {kindNames} from './ui.js';

// A group is an index into the current snapshot. Its edges, status and membership
// are never inferred from prose, proximity, or proposals awaiting a decision.
export function groupsFor(graph) {
  const groups = new Map();
  const tickets = graph.tickets.length > 0;
  for (const row of tickets ? graph.tickets : graph.notes) {
    const key = tickets ? groupKey(row.group_name) : row.kind;
    if (!groups.has(key)) {
      const label = tickets ? row.group_name || '未分组' : kindNames[row.kind];
      groups.set(key, {key, label, rows: []});
    }
    groups.get(key).rows.push(row);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
}

function recent(rows) {
  return rows.slice().sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || '') ||
    String(a.id).localeCompare(String(b.id), 'en', {numeric: true}));
}

export function overviewItems(graph, group) {
  let {tickets, notes} = graph;
  if (group && tickets.length) {
    tickets = group.rows;
    const ids = new Set(tickets.map(row => row.id));
    const linked = new Set(graph.note_links
      .filter(link => link.target_type === 'ticket' && ids.has(link.target_id))
      .map(link => link.source_note_id));
    notes = notes.filter(row => linked.has(row.id));
  } else if (group) notes = group.rows;

  const work = recent(tickets), writing = recent(notes);
  return {
    tickets, notes,
    active: work.filter(row => row.status === 'in_progress'),
    open: work.filter(row => row.status === 'open'),
    done: work.filter(row => row.status === 'done'),
    questions: writing.filter(row => row.kind === 'question' && row.state === 'open'),
    decisions: writing.filter(row => row.kind === 'decision' && row.state === 'accepted'),
    writing,
  };
}

// One explicit reading bookmark per graph and browser. Local storage only
// remembers the target. Resolve current text on every refresh or show nothing.
function bookmarkKey(graph) {
  return 'moldloft.bookmark.v1:' + graph.id;
}

export function readBookmark(graph, storage) {
  try {
    const target = readTarget((storage ?? globalThis.localStorage).getItem(bookmarkKey(graph)));
    return findItem(graph, target) ? target : null;
  } catch { return null; }
}

export function setBookmark(graph, target, storage) {
  const key = bookmarkKey(graph);
  if (target && !findItem(graph, target)) throw new Error('此项目已被移除');
  try {
    const local = storage ?? globalThis.localStorage;
    if (target) local.setItem(key, targetParam(target));
    else local.removeItem(key);
  } catch { throw new Error('浏览器无法保存全景书签'); }
}
