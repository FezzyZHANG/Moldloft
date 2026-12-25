import assert from 'node:assert/strict';
import test from 'node:test';
import {Canvas} from '../src/moldloft/static/canvas.js';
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

test('search only brings in the matching argument and its own judgments on parallel paths', () => {
  const graph = fixture();
  const other = graph.notes.at(-1);
  other.body = 'Separate calculation';
  graph.note_links.push(
    {...graph.note_links[0], target_id:other.id, review:null},
    {...graph.note_links[2], source_note_id:other.id, review:null},
    {...graph.note_links[0], target_id:'n-result'},
  );
  const palette = Object.assign(Object.create(Palette.prototype), {
    store:{graph, view}, check:{}, dialog:{},
  });
  const show = search => {
    const layout = project(graph, new Set(), {...view, search});
    palette.updateRelationships(layout);
    return layout.edges.map(edge => edge.data.edges[0].via);
  };
  assert.deepEqual(show('n-unfinished'), [other.id]);
  assert.equal(palette.check.hidden, true);
  assert.deepEqual(show('separate CALCULATION'), [other.id]);
  assert.deepEqual(show('n-why'), ['n-why', 'n-why']);
  assert.equal(palette.check.textContent, '2 条关系待核对');
  assert.equal(show('  ').length, 4);
  assert.equal(show('n-').length, 4);
  const local = search => project(graph, new Set(),
    {...view, search, focus:'n:n-result', direction:'upstream', depth:1});
  assert.deepEqual(local('n-unfinished').edges.map(edge => edge.data.edges[0].via), [other.id]);
  assert.deepEqual(local('n-right').children.map(card => card.id), ['n:n-right']);
});

test('a many-to-many argument stays a single indexed card with its original links', () => {
  const {notes:[evidence, , argument, claim], note_links:[input, , output]} = fixture();
  const graph = {tickets:[{id:1, title:'Task'}], edges:[], notes:[argument], note_links:[]};
  for (let i = 0; i < 45; i++) {
    const from = 'n-evidence-' + i, to = 'n-claim-' + i;
    graph.notes.push({...evidence, id:from}, {...claim, id:to});
    graph.note_links.push({...input, source_note_id:from}, {...output, target_id:to});
  }
  const check = filter => {
    const layout = project(graph, new Set(), filter);
    assert.equal(layout.edges.length, graph.note_links.length);
    assert.ok(layout.children.some(card => card.data.note === argument));
    assert.ok(indexItems(graph, filter).notes.includes(argument));
    assert.deepEqual(new Set(layout.edges.flatMap(edge => edge.data.edges)), new Set(graph.note_links));
  };
  check(view);
  for (const note of graph.notes.slice(1)) {
    graph.note_links.push({source_note_id:note.id, relation:'relates', target_type:'ticket', target_id:1});
  }
  for (const engineeringScope of ['work','linked']) check({perspective:'engineering', engineeringScope});
});

test('an engineering argument needs both sides in scope and retains each original link once at the center', () => {
  const graph = fixture();
  graph.tickets = [{id:1, group_name:'Inputs'}, {id:2, group_name:'Claims'}];
  for (const id of ['n-second', 'n-third']) {
    graph.notes.push({...graph.notes[3], id});
    graph.note_links.push({...graph.note_links[2], target_id:id});
  }
  for (const {id, kind} of graph.notes) {
    if (kind === 'inference') continue;
    graph.note_links.push({source_note_id:id, relation:'relates', target_type:'ticket',
      target_id:kind === 'claim' ? 2 : 1});
  }
  const work = {perspective:'engineering', engineeringScope:'work'};
  const show = options => project(graph, new Set(), {...work, ...options});
  const center = show({focus:'n:n-why'});
  assert.equal(center.edges.length, 5);
  assert.ok(center.edges.every(edge => edge.data.edges.length === 1));
  for (const group of ['Inputs','Claims']) {
    assert.ok(!show({group}).children.some(card => card.id === 'n:n-why'));
    assert.ok(!indexItems(graph, {...work, group}).notes.includes(graph.notes[2]));
  }
  graph.notes[1].in_graph = false;
  assert.equal(show().edges.filter(edge => edge.data.type === 'via_challenges').length, 3);
});

test('Product lists decisions and open questions and keeps linked references searchable', t => {
  const graph = fixture();
  graph.notes.push(
    {id:'n-choice', title:'Choice', kind:'decision', state:'accepted', in_graph:true},
    {id:'n-context', title:'Context', kind:'note', state:'active', in_graph:true},
    {id:'n-open', title:'Question', kind:'question', state:'open', in_graph:true},
    {id:'n-ref', title:'Reference', kind:'note', state:'active', in_graph:false},
    {id:'n-new', title:'Design · Records', kind:'note', state:'active', in_graph:true},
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
  assert.deepEqual(get('note-list').rows, ['n-new', 'n-choice', 'n-open', 'n-result', 'n-context']);
  assert.deepEqual(get('reference-list').rows, ['n-ref']);
  assert.deepEqual(sidebar.table, ['n-new', 'n-choice', 'n-open', 'n-result', 'n-context', 'n-ref']);
  render({search:'Reference'});
  assert.deepEqual(sidebar.table, ['n-ref']);
  render({perspective:'engineering', engineeringScope:'tickets'});
  assert.ok(get('note-section').hidden && get('reference-section').hidden);
  assert.equal(get('ticket-section').hidden, false);
  render({perspective:'knowledge'});
  assert.equal(get('note-section').hidden, false);
  assert.deepEqual(sidebar.table.slice(-5), ['n-choice', 'n-context', 'n-open', 'n-ref', 'n-new']);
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

test('Product cards retain the original title, keyboard target and source warnings', t => {
  class Node extends EventTarget {
    children = [];
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(key, value) { this[key] = value; }
  }
  globalThis.document = {createElementNS: () => new Node()};
  t.after(() => { delete globalThis.document; });
  const graph = fixture();
  graph.notes.push({id:'n-plan', kind:'note', state:'active', in_graph:true,
    title:'设计 · 按来源复核', summary:'先检查不确定的记录。'});
  graph.note_links.push({source_note_id:'n-plan', relation:'relates', target_type:'note', target_id:'n-result'});
  graph.notes.find(row => row.id === 'n-result').review_notes = ['n-why'];
  const selected = [];
  const canvas = Object.assign(Object.create(Canvas.prototype), {
    context:{measureText(text) { return {width:text.length * Number(this.font.match(/(\d+)px/)[1])}; }},
    actions:{pickNode: (...args) => selected.push(args)},
  });
  function card(perspective, id) {
    const node = project(graph, new Set(), {perspective}).children.find(row => row.data.note?.id === id);
    return canvas.card(node, node, node.data);
  }
  const design = card('product', 'n-plan');
  assert.match(design.class, /product-design/);
  assert.equal(design['data-item-tone'], 'info');
  assert.ok(design.children.some(n => n.class === 'node-accent note-accent-dashes'));
  assert.match(design['aria-label'], /设计 · 按来源复核/);
  assert.equal(design.children.find(n => n.class === 'node-title').textContent, '按来源复核');
  assert.equal(design.children.find(n => n.class === 'design-summary').textContent, '先检查不确定的记录。');
  const source = card('product', 'n-result');
  assert.match(source.class, /product-source/);
  assert.equal(source['data-item-tone'], 'muted');
  assert.match(source['aria-label'], /依据待复核/);
  assert.doesNotMatch(source.class, /adoption-stale/);
  source.dispatchEvent(Object.assign(new Event('keydown'), {key:'Enter'}));
  assert.deepEqual(selected, [['note','n-result']]);
  const original = card('knowledge', 'n-plan');
  assert.doesNotMatch(original.class, /product-/);
  assert.equal(original['data-item-tone'], 'info');
  assert.equal(original.children.find(n => n.class === 'node-title').textContent, '设计 · 按来源复核');
  const plan = graph.notes.at(-1);
  plan.title = '设计 · ' + '字'.repeat(12);
  const near = card('product', plan.id).children.filter(n => n.class === 'node-summary');
  assert.equal(near.length, 1);
  assert.ok(near[0]['font-size'] >= 20 && near[0]['font-size'] < 22);
  plan.title += '字'.repeat(7);
  plan.review_notes = ['n-check'];
  const long = card('product', plan.id);
  const wrapped = long.children.filter(n => n.class === 'node-summary');
  assert.equal(wrapped.length, 2);
  const marker = long.children.find(n => n.class === 'node-badge premise');
  assert.ok(wrapped[1].y + 6 < Number(marker.transform.match(/ (\d+)\)/)[1]));
});
