import assert from 'node:assert/strict';
import test from 'node:test';
import {project} from '../src/moldloft/static/layout.js';
import {Palette} from '../src/moldloft/static/palette.js';
import {indexItems, Sidebar} from '../src/moldloft/static/sidebar.js';
import {findItem, readTarget} from '../src/moldloft/static/store.js';

const view = {perspective:'knowledge', knowledgeScope:'arguments'};
function fixture() {
  const note = (id, kind) => ({id, title:id, kind, in_graph:true, state:kind === 'evidence' ? 'recorded' : 'proposed'});
  const link = (source_note_id, relation, target_id, review) =>
    ({source_note_id, relation, target_type:'note', target_id, review});
  return {
    tickets:[], edges:[],
    notes:[note('n-left','evidence'), note('n-right','evidence'), note('n-why','inference'),
      note('n-result','claim'), note('n-unfinished','inference')],
    note_links:[
      link('n-left','supports','n-why',{state:'disputed'}),
      link('n-right','supports','n-why',{state:'accepted'}),
      link('n-why','challenges','n-result',{state:'accepted', stale:true}),
    ],
  };
}

test('knowledge index and table keep unfinished arguments and allow finding folded source notes', () => {
  const graph = fixture();
  const ids = fields => indexItems(graph, {...view, ...fields}).notes.map(row => row.id);
  for (const mode of ['graph','list']) {
    assert.deepEqual(ids({mode}), ['n-left','n-right','n-result','n-unfinished']);
    assert.deepEqual(ids({mode, search:'n-why'}), ['n-why']);
    assert.ok(ids({mode, perspective:'all'}).includes('n-why'));
  }
  assert.equal(findItem(graph, readTarget('n-why')), graph.notes[2]);
});

test('two paths sharing a conclusion offer each original judgment once', () => {
  const graph = fixture();
  const before = structuredClone(graph);
  const palette = Object.assign(Object.create(Palette.prototype), {
    store:{graph, view}, check:{}, dialog:{}, open(links) { this.links = links; },
  });
  palette.updateRelationships(project(graph, new Set(), view));
  assert.equal(palette.check.textContent, '2 条关系待核对');
  palette.check.onclick();
  assert.deepEqual(palette.links, new Set([graph.note_links[0], graph.note_links[2]]));
  assert.deepEqual(graph, before);
});

test('Product lists decisions and open questions and keeps linked references searchable', t => {
  const graph = fixture();
  graph.notes.push(
    {id:'n-choice', title:'Choice', kind:'decision', state:'accepted', in_graph:true},
    {id:'n-context', title:'Context', kind:'note', state:'active', in_graph:true},
    {id:'n-open', title:'Question', kind:'question', state:'open', in_graph:true},
    {id:'n-ref', title:'Reference', kind:'note', state:'active', in_graph:false},
  );
  graph.note_links.push(
    {source_note_id:'n-choice', relation:'relates', target_type:'note', target_id:'n-result'},
    {source_note_id:'n-context', relation:'relates', target_type:'note', target_id:'n-choice'},
    {source_note_id:'n-ref', relation:'relates', target_type:'note', target_id:'n-open'},
  );
  const elements = {};
  const node = () => ({append() {}, replaceChildren(...rows) { this.rows = rows; }});
  const get = id => elements[id] ??= node();
  globalThis.document = {createElement:node, getElementById:get};
  t.after(() => { delete globalThis.document; });
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    search:{}, status:{closest:get}, group:{}, jumps:[], itemButton: (_, row) => row.id,
    renderTable(tickets, notes) { this.table = notes.map(n => n.id); },
  });
  const render = fields => sidebar.renderIndex(graph, {mode:'list', perspective:'product', ...fields}, new Set());
  render();
  assert.ok(get('ticket-section').hidden && get('.nav-filters').hidden);
  assert.deepEqual(get('note-list').rows, ['n-choice', 'n-open', 'n-context', 'n-result']);
  assert.deepEqual(get('reference-list').rows, ['n-ref']);
  assert.deepEqual(sidebar.table, ['n-choice', 'n-open', 'n-context', 'n-ref', 'n-result']);
  render({search:'Reference'});
  assert.deepEqual(sidebar.table, ['n-ref']);
  render({perspective:'engineering', engineeringScope:'tickets'});
  assert.ok(get('note-section').hidden && get('reference-section').hidden);
  assert.equal(get('ticket-section').hidden, false);
  render({perspective:'knowledge'});
  assert.equal(get('note-section').hidden, false);
  assert.deepEqual(sidebar.table.slice(-4), ['n-choice', 'n-context', 'n-open', 'n-ref']);
  render({perspective:'all'});
  assert.deepEqual(sidebar.table, graph.notes.map(n => n.id));
});

test('the palette offers Product between Knowledge and Engineering outside proposal preview', () => {
  const store = {graph:fixture(), graphs:[], view};
  const selected = [];
  const palette = Object.assign(Object.create(Palette.prototype), {
    store, actions:{perspective: value => selected.push(value)},
  });
  const tabs = palette.commands().filter(row => row.title.endsWith('视图'));
  for (const tab of tabs) tab.action();
  assert.deepEqual(selected, ['all', 'knowledge', 'product', 'engineering']);
  store.preview = {};
  assert.ok(!palette.commands().some(row => row.key === 'product'));
});
