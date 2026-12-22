import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {computeLayout} from '../src/moldloft/static/compact-layered.js';
import {geometryKey, packGeometry, unpackGeometry} from '../src/moldloft/static/layout-cache.js';
import {filterItems, groupKey, groupValue, neighborhood, noteKey, previewOverlay, project, ticketKey} from '../src/moldloft/static/layout.js';
import {wrapText} from '../src/moldloft/static/text-layout.js';

const require = createRequire(import.meta.url);
const ELK = require('../src/moldloft/static/vendor/elk/elk-api.js');
const {Worker} = require('../src/moldloft/static/vendor/elk/elk-worker.min.js');
const engine = new ELK({workerFactory: () => new Worker()});
const compute = input => computeLayout(input, {engine});
const ticket = (id, parent_id = null, group_name = 'Hull') => ({id, parent_id, group_name, status: 'open', title: `Task ${id}`});
const note = (id, in_graph = true) => ({id, in_graph, title: id, kind: 'note', state: 'active'});
const edge = (blocker_id, blocked_id) => ({blocker_id, blocked_id});
const link = (source_note_id, relation, target_type, target_id) => ({source_note_id, relation, target_type, target_id});
const graph = (tickets, edges, notes = [], note_links = []) => ({tickets, edges, notes, note_links, anchors: []});
const flatten = node => [node, ...(node.children || []).flatMap(flatten)];

test('upstream and downstream remain separate at forks and joins', () => {
  const input = graph(Array.from({length: 9}, (_, i) => ticket(i + 1)),
    [[1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [2, 7], [8, 4], [6, 9]].map(pair => edge(...pair)));
  const visit = (direction, depth = 3) => [...neighborhood(input, ticketKey(3), depth, null, direction)].sort();
  assert.deepEqual(visit('upstream'), ['t:1', 't:2', 't:3']);
  assert.deepEqual(visit('downstream'), ['t:3', 't:4', 't:5', 't:6']);
  assert.deepEqual(visit('both'), ['t:1', 't:2', 't:3', 't:4', 't:5', 't:6']);
  assert.deepEqual(visit('both', 1), ['t:2', 't:3', 't:4']);
});

test('relates is undirected and reference notes never bridge the graph', () => {
  const input = graph([ticket(1), ticket(2)], [edge(1, 2)], [note('n-near'), note('n-index', false)], [
    link('n-near', 'relates', 'ticket', 1), link('n-index', 'relates', 'note', 'n-near'),
    link('n-index', 'relates', 'ticket', 2),
  ]);
  for (const direction of ['upstream', 'downstream', 'both']) {
    const types = new Set(['relates']);
    assert.deepEqual([...neighborhood(input, ticketKey(1), 3, types, direction)], ['t:1', 'n:n-near']);
    assert.deepEqual([...neighborhood(input, noteKey('n-near'), 3, types, direction)], ['n:n-near', 't:1']);
    assert.equal(neighborhood(input, noteKey('n-index'), 3, types, direction).size, 0);
  }
  assert.deepEqual([...neighborhood(input, ticketKey(1), 1, new Set(['requires']), 'downstream')], ['t:1', 't:2']);
});

test('projection retains hierarchy, bundles typed edges, and rolls drift up to collapsed owners', () => {
  const input = graph([ticket(1), ticket(2, 1), ticket(3, 1), ticket(4, null, 'Other')],
    [edge(2, 4), edge(3, 4), edge(2, 3)], [note('n-near'), note('n-index', false)], [
      link('n-near', 'relates', 'ticket', 2), link('n-near', 'relates', 'ticket', 3),
    ]);
  const before = structuredClone(input);
  const drift = new Map([
    [1, {target_type: 'ticket', target_id: 2, status: 'drifted'}],
    [2, {target_type: 'ticket', target_id: 3, status: 'missing'}],
    [3, {target_type: 'note', target_id: 'n-near', status: 'dirty'}],
  ]);
  const output = project(input, new Set([ticketKey(1)]), {drift});
  const nodes = flatten(output);
  assert.deepEqual(nodes.find(n => n.id === ticketKey(1)).data.drift, {drifted: 1, missing: 1});
  assert.equal(nodes.find(n => n.id === groupKey('Hull')).children[0].id, ticketKey(1));
  assert.ok(output.children.some(n => n.id === noteKey('n-near')));
  assert.ok(!nodes.some(n => n.id === noteKey('n-index')));
  assert.equal(output.edges.length, 2);
  assert.deepEqual(output.edges.map(e => [e.data.type, e.data.edges.length]).sort(), [['relates', 2], ['requires', 2]]);
  const local = flatten(project(input, new Set(), {search: '#3', showNotes: false}));
  assert.deepEqual(local.filter(n => n.data?.ticket).map(n => n.data.ticket.id), [1, 3]);
  assert.deepEqual(input, before);
});

test('status and group filters intersect with search and retain containing tickets', () => {
  const input = graph([
    {...ticket(1), status: 'done'}, {...ticket(2, 1), ready: true},
    {...ticket(3, null, 'Deck'), status: 'in_progress'}, ticket(4, null, ''),
    {...ticket(5, null, 'Deck'), status: 'closed'}, ticket(6, null, '__ungrouped__'),
  ], []);
  const matching = filter => filterItems(input, filter).matching.map(t => t.id);
  assert.deepEqual(matching({status: 'active'}), [2, 3, 4, 6]);
  assert.deepEqual(matching({status: 'ready'}), [2]);
  assert.deepEqual(matching({status: 'open'}), [2, 4, 6]);
  assert.deepEqual(matching({status: 'done'}), [1]);
  assert.deepEqual(matching({status: 'in_progress'}), [3]);
  assert.deepEqual(matching({status: 'closed'}), [5]);
  assert.deepEqual(matching({group: 'Deck', status: 'active'}), [3]);
  assert.deepEqual(matching({group: '__ungrouped__'}), [4]);
  assert.deepEqual(matching({group: groupValue('__ungrouped__')}), [6]);
  assert.deepEqual(matching({group: 'Deck', search: '#5'}), [5]);
  const visible = flatten(project(input, new Set(), {status: 'ready', group: 'Hull'}));
  assert.deepEqual(visible.filter(n => n.data?.ticket).map(n => n.data.ticket.id), [1, 2]);
  assert.deepEqual(project(input, new Set(), {status: 'ready', group: 'Deck'}).children, []);
});

test('canvas and sidebar scope searchable canvas notes to included tickets outside local mode', () => {
  const input = graph([{...ticket(1), status: 'done'}, {...ticket(2, 1), ready: true},
    {...ticket(3, null, 'Deck'), status: 'done'}], [],
    [note('n-child'), note('n-parent'), note('n-done'), note('n-indirect'), note('n-ref', false)], [
      link('n-child', 'supports', 'ticket', 2), link('n-parent', 'relates', 'ticket', 1),
      link('n-done', 'supports', 'ticket', 3), link('n-indirect', 'relates', 'note', 'n-child'),
    ]);
  const canvasNotes = (filter, collapsed) => flatten(project(input, collapsed, filter))
    .filter(n => n.data?.note).map(n => n.data.note.id).sort();
  for (const filter of [{status: 'active'}, {status: 'ready'}, {group: 'Hull'}]) {
    assert.deepEqual(canvasNotes(filter, new Set([groupKey('Hull')])), ['n-child', 'n-parent']);
    assert.deepEqual(filterItems(input, filter).notes.map(n => n.id), ['n-child', 'n-parent', 'n-ref']);
  }
  assert.deepEqual(canvasNotes({group: 'Deck'}), ['n-done']);
  assert.deepEqual(canvasNotes({status: 'closed'}), []);
  assert.deepEqual(canvasNotes({search: 'n-done'}), ['n-done']);
  assert.deepEqual(canvasNotes({status: 'active', search: 'n-done'}), []);
  assert.deepEqual(canvasNotes({status: 'ready', local: true, focus: noteKey('n-child')}), ['n-child', 'n-indirect']);
  input.tickets[1].title = input.notes[0].title = 'Find me';
  assert.deepEqual(canvasNotes({status: 'active', search: 'find me'}), ['n-child']);
});

test('proposal overlay consumes backend change identities and retains deletions', () => {
  const original = graph([ticket(1), ticket(2)], [edge(1, 2)],
    [note('n-old'), note('n-edited')], [link('n-old', 'relates', 'ticket', 1)]);
  const preview = graph([{...ticket(1), title: 'Changed'}, ticket('new:next')],
    [edge(1, 'new:next')], [{...note('n-edited'), title: 'Edited'}, note('n-draft')],
    [link('n-draft', 'relates', 'ticket', 'new:next')]);
  const changes = [
    ['tickets', 1, 'update'], ['tickets', 2, 'delete'], ['tickets', 'new:next', 'create'],
    ['notes', 'n-old', 'delete'], ['notes', 'n-draft', 'create'], ['notes', 'n-edited', 'update'],
    ['edges', [1, 2], 'delete'], ['edges', [1, 'new:next'], 'create'],
    ['note_links', ['n-old', 'relates', 'ticket', 1], 'delete'],
    ['note_links', ['n-draft', 'relates', 'ticket', 'new:next'], 'create'],
  ].map(([entity, id, action]) => ({entity, id, action, fields: {}}));
  const output = previewOverlay(original, {preview, changes});
  assert.deepEqual(output.tickets.map(t => [t.id, t._proposal]),
    [[1, 'changed'], ['new:next', 'added'], [2, 'deleted']]);
  assert.deepEqual(output.notes.map(n => n._proposal), ['changed', 'added', 'deleted']);
  assert.deepEqual(output.edges.map(e => e._proposal), ['added', 'removed']);
  assert.deepEqual(output.note_links.map(l => l._proposal), ['added', 'removed']);
  assert.equal(preview.tickets.length, 2);
  assert.equal(original.tickets[0].title, 'Task 1');
  assert.equal(previewOverlay(original, {preview: null, changes: []}), original);
});

test('SVG labels wrap words and CJK with a visible ellipsis', () => {
  const measure = text => [...text].length;
  assert.deepEqual(wrapText('Review dependency contract', 17, measure), ['Review dependency', 'contract']);
  assert.deepEqual(wrapText('验证尚未完成的假设并保留不确定方向', 10, measure, 1), ['验证尚未完成的假设…']);
  assert.deepEqual(wrapText('averylongidentifier more', 10, measure), ['averylong…', 'more']);
  assert.ok(wrapText('A long description overflowing the last line', 10, measure).every(s => s.length <= 10));
});

function verifyGeometry(output) {
  for (const node of flatten(output)) {
    assert.ok(Number.isFinite(node.width) && Number.isFinite(node.height), node.id);
    if (node !== output) assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y), node.id);
  }
  for (const edge of output.edges) {
    assert.ok(edge.sections?.length, edge.id);
    for (const section of edge.sections) {
      for (const point of [section.startPoint, ...(section.bendPoints || []), section.endPoint]) {
        assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y), edge.id);
      }
    }
  }
}

test('vendored layout is deterministic for compound parent endpoints and packed components', async () => {
  const tickets = [ticket(1), ticket(2, 1), ticket(3, null, 'Fittings'), ticket(4, null, 'Deck')];
  for (const dependency of [edge(1, 2), edge(2, 1)]) {
    const input = project(graph(tickets, [dependency]));
    const before = structuredClone(input);
    const output = await compute(input);
    verifyGeometry(output);
    assert.equal(output.edges.length, 1);
    assert.ok(output.children.every(node => node.x >= 0 && node.y >= 0));
    assert.ok(output.children.some(node => node.x <= 8 && node.y <= 8));
    assert.deepEqual(await compute(project(graph([...tickets].reverse(), [dependency]))), output);
    assert.deepEqual(input, before);
  }
});

test('research projections route short cards, parent links and drift badges in the real worker', async () => {
  const input = graph([ticket(1), ticket(2, 1), ticket(3)], [edge(1, 2), edge(2, 3)], [
    {...note('n-e'), kind: 'evidence'}, {...note('n-i'), kind: 'inference'},
    {...note('n-c'), kind: 'claim', review_notes: ['n-i']},
  ], [link('n-e', 'relates', 'ticket', 1), link('n-e', 'supports', 'note', 'n-i'),
    link('n-i', 'supports', 'note', 'n-c'), link('n-c', 'tested_by', 'ticket', 3)]);
  const drift = new Map([[1, {target_type: 'note', target_id: 'n-c', status: 'missing'}]]);
  for (const perspective of ['knowledge', 'all', 'engineering']) {
    const projection = project(input, new Set(), {perspective, engineeringScope:'work', drift});
    const output = await compute(projection);
    verifyGeometry(output);
    assert.equal(output.edges.length, projection.edges.length);
    const claim = flatten(output).find(n => n.id === noteKey('n-c'));
    assert.ok(claim.height >= 108);
    assert.equal(claim.data.drift.missing, 1);
    if (perspective === 'engineering') {
      const via = output.edges.find(e => e.data.type === 'via');
      assert.equal(via.labels[0].text, '经论证');
      assert.ok(Number.isFinite(via.labels[0].x));
    }
  }
});

test('parallel arguments keep separate routes, labels and cache identities beside a direct link', async () => {
  const input = graph([], [], [
    {...note('n-e'), kind:'evidence'}, {...note('n-c'), kind:'claim'},
    {...note('n-first'), kind:'inference', state:'proposed'},
    {...note('n-other'), kind:'inference', state:'accepted'},
  ], [link('n-e','supports','note','n-c'), ...['n-first','n-other'].flatMap(id =>
    [link('n-e','supports','note',id), link(id,'supports','note','n-c')])]);
  const show = () => project(input,new Set(),{perspective:'knowledge'});
  const projection = show();
  const output = await compute(projection);
  verifyGeometry(output);
  assert.equal(output.children.length,2);
  assert.equal(new Set(output.edges.map(edge => edge.id)).size,3);
  const routes = output.edges.filter(edge => edge.data.type === 'via');
  assert.deepEqual(routes.map(edge => edge.data.edges[0].via).sort(),['n-first','n-other']);
  assert.ok(routes.every(edge => edge.data.edges.length === 1));
  const [a,b] = routes.map(edge => edge.labels[0]);
  assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
  const restored = unpackGeometry(projection,packGeometry(projection,output));
  verifyGeometry(restored);
  const key = geometryKey(projection);
  input.notes[2].state = 'accepted';
  assert.notEqual(geometryKey(show()),key);
  input.notes[2].state = 'proposed';
  input.note_links[2].review = {state:'rejected'};
  assert.notEqual(geometryKey(show()),key);
});

test('Product gives design and open work more space without reversing directed links or losing badges', async () => {
  const input = graph([],[],[
    {...note('n-first'),kind:'decision'}, {...note('n-last'),title:'Design · Feedback'},
    {...note('n-ask'),kind:'question',state:'open'}, {...note('n-data'),kind:'evidence'},
    {...note('n-review'),review_notes:['n-data']},
  ],[link('n-first','relates','note','n-last'),link('n-data','supports','note','n-first'),
    link('n-first','relates','note','n-ask'),link('n-review','relates','note','n-ask')]);
  const show = drift => project(input,new Set(),{perspective:'product',drift});
  const output = await compute(show());
  verifyGeometry(output);
  const face = id => output.children.find(n => n.id === noteKey(id)).data.face;
  const design = face('n-last'), source = face('n-data');
  for (const key of ['n-first','n-ask']) {
    const primary = face(key);
    assert.ok(design.width > primary.width && primary.width > source.width);
    assert.ok(design.height > primary.height && primary.height > source.height);
  }
  const route = row => output.edges.find(edge => edge.data.edges[0] === row);
  assert.deepEqual(route(input.note_links[0]).sources, [noteKey('n-last')]);
  assert.deepEqual(route(input.note_links[1]).sources, [noteKey('n-data')]);
  assert.deepEqual(route(input.note_links[1]).targets, [noteKey('n-first')]);
  assert.ok(face('n-review').height > source.height && face('n-review').width > source.width);
  const drift = new Map([[1,{target_type:'note',target_id:'n-review',status:'missing'}]]);
  assert.ok(show(drift).children.find(n => n.id === noteKey('n-review')).height > face('n-review').height);
});

test('a collapsed-group cycle keeps both routed dependencies', async () => {
  const input = graph([ticket(1, null, 'A'), ticket(2, null, 'B'), ticket(3, null, 'B'), ticket(4, null, 'A')],
    [edge(1, 2), edge(3, 4)]);
  const output = await compute(project(input, new Set([groupKey('A'), groupKey('B')])));
  verifyGeometry(output);
  assert.equal(output.children.length, 2);
  assert.deepEqual(output.edges.flatMap(e => e.data.edges), input.edges);
});

test('500 tickets and 1000 dependencies retain finite geometry and every edge', {timeout: 15000}, async () => {
  const tickets = Array.from({length: 500}, (_, i) => {
    const parent = Math.floor(i / 50) * 50 + 1;
    return ticket(i + 1, i + 1 === parent ? null : parent, `Group ${parent}`);
  });
  const pairs = new Map();
  let seed = 19;
  while (pairs.size < 1000) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const a = seed % 499 + 1;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const b = a + 1 + seed % (500 - a);
    pairs.set(`${a}:${b}`, edge(a, b));
  }
  const output = await compute(project(graph(tickets, [...pairs.values()])));
  verifyGeometry(output);
  assert.equal(flatten(output).filter(n => n.data?.ticket).length, 500);
  assert.equal(output.edges.reduce((count, e) => count + e.data.edges.length, 0), 1000);
});
