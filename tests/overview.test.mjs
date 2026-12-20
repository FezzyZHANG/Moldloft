import test from 'node:test';
import assert from 'node:assert/strict';
import {groupsFor, overviewItems, readBookmark, setBookmark} from '../src/moldloft/static/overview-model.js';
import {handoffText} from '../src/moldloft/static/handoff.js';

const graph = {
  id: 'default',
  tickets: [
    {id: 1, group_name: 'draft', status: 'done', updated_at: '2026-01-02'},
    {id: 2, group_name: 'draft', status: 'closed'},
    {id: 3, group_name: 'sync', status: 'open', blockers: [2]},
    {id: 4, group_name: 'sync', status: 'in_progress'},
    {id: 5, group_name: '', status: 'done', updated_at: '2026-01-03'},
  ],
  notes: [
    {id: 'n-principle', kind: 'decision', state: 'accepted'},
    {id: 'n-alternative', kind: 'decision', state: 'proposed'},
    {id: 'n-why', kind: 'question', state: 'open'},
    {id: 'n-resolved', kind: 'question', state: 'resolved'},
    {id: 'n-manual', kind: 'note', state: 'active', in_graph: false},
  ],
  note_links: [
    {target_type: 'ticket', target_id: 1, source_note_id: 'n-principle'},
    {target_type: 'ticket', target_id: 1, source_note_id: 'n-manual'},
    {target_type: 'ticket', target_id: 2, source_note_id: 'n-principle'},
    {target_type: 'ticket', target_id: 3, source_note_id: 'n-why'},
    {target_type: 'note', target_id: 'n-principle', source_note_id: 'n-why'},
  ],
};

test('panorama uses explicit states and never calls a closed ticket a finished outcome', () => {
  const before = structuredClone(graph);
  const {done, open, active, decisions, questions} = overviewItems(graph);
  assert.deepEqual(done.map(t => t.id), [5, 1]);
  assert.deepEqual(open, [graph.tickets[2]]);
  assert.deepEqual(active, [graph.tickets[3]]);
  assert.deepEqual(decisions, [graph.notes[0]]);
  assert.deepEqual(questions, [graph.notes[2]]);
  assert.deepEqual(graph, before);
});

test('group focus keeps direct notes once, with no transitive assumptions', () => {
  const groups = groupsFor(graph);
  assert.equal(groups.length, 3);
  const scope = overviewItems(graph, groups.find(g => g.label === 'draft'));
  assert.deepEqual(scope.tickets.map(t => t.id), [1, 2]);
  assert.deepEqual(scope.notes.map(n => n.id), ['n-principle', 'n-manual']);
  assert.deepEqual(scope.questions, []);
});

test('a notebook can be explored by kind without any tickets', () => {
  const notebook = {...graph, tickets: [], note_links: []};
  const groups = groupsFor(notebook);
  assert.equal(groups.length, 3);
  const scope = overviewItems(notebook, groups.find(g => g.key === 'question'));
  assert.equal(scope.notes.length, 2);
  assert.equal(scope.questions.length, 1);
  assert.deepEqual(groupsFor({tickets: [], notes: []}), []);
});

test('handoff is scoped, deduplicates a bookmark and never includes note bodies or hidden decisions', () => {
  const data = structuredClone(graph);
  for (const row of [...data.tickets, ...data.notes]) {
    row.title = 'Document ' + row.id;
    row.body = 'Private content';
  }
  const subset = overviewItems(data,groupsFor(data).find(g => g.label === 'draft'));
  const first = handoffText(data,'draft',subset,data.notes[0]);
  assert.equal(first.split('Document n-principle').length,2);
  assert.match(first,/接着看/);
  assert.match(first,/已完成/);
  assert.doesNotMatch(first,/Private content|n-alternative|n-why/);
  const second = handoffText(data,'draft',subset,data.notes[2]);
  assert.doesNotMatch(second,/接着看|n-why/);
  assert.match(second,/已采纳的决策/);
});

test('bookmarks are scoped to a graph, save no content, ignore missing targets and surface storage failures', () => {
  const saved = new Map();
  const storage = {getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key)};
  const target = {type: 'note', id: 'n-why'};
  setBookmark(graph, target, storage);
  assert.deepEqual([...saved.values()], ['n-why']);
  assert.deepEqual(readBookmark(graph, storage), target);
  assert.equal(readBookmark({...graph, id: 'other'}, storage), null);
  assert.equal(readBookmark({...graph, notes: []}, storage), null);
  setBookmark(graph, {type: 'ticket', id: 2}, storage);
  assert.deepEqual(readBookmark(graph, storage), {type: 'ticket', id: 2});
  setBookmark(graph, null, storage);
  assert.equal(saved.size, 0);
  assert.equal(readBookmark(graph, {}), null);
  assert.throws(() => setBookmark(graph, target, {}), /无法保存/);
});
