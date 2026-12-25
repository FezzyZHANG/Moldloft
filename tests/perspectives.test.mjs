import assert from 'node:assert/strict';
import test from 'node:test';
import {addNoteLink, canLink, linksFrom, outgoingRelations, reviewsInputs} from '../src/moldloft/static/knowledge.js';
import {edgeTypes, filterItems, foldedInferenceIds, previewOverlay, productRole, productTitle, project, readNeighborhood, readPerspective,
  readScope, scopes, writeNeighborhood} from '../src/moldloft/static/layout.js';
import {noteStates} from '../src/moldloft/static/ui.js';
import {WorkbenchStore} from '../src/moldloft/static/store.js';
import {animateView, startPose, viewPath} from '../src/moldloft/static/view-transition.js';

function fixture() {
  const note = (id, kind, in_graph = true) => ({id, title: id, kind, state: noteStates[kind][0], in_graph});
  const link = (source_note_id, relation, target_id) =>
    ({source_note_id, relation, target_id, target_type: typeof target_id === 'number' ? 'ticket' : 'note'});
  return {
    tickets: [{id: 1, title: 'Collect', group_name: 'A', status: 'done'},
      {id: 2, title: 'Report', group_name: 'B', status: 'open', ready: true}],
    edges: [{blocker_id: 1, blocked_id: 2}],
    notes: [note('n-a', 'evidence'), note('n-step', 'inference'), note('n-result', 'claim'),
      note('n-extra', 'question'), note('n-ref', 'note', false)],
    note_links: [link('n-a', 'relates', 1), link('n-a', 'supports', 'n-step'),
      link('n-step', 'supports', 'n-result'), link('n-result', 'assumes', 2)],
  };
}

const flatten = root => [root, ...(root.children || []).flatMap(flatten)];
const visible = p => flatten(p).filter(n => n.data?.ticket || n.data?.note).map(n => n.id).sort();
const types = p => p.edges.map(e => e.data.type).sort();

test('four projections share identities and leave authored nodes and edges untouched', () => {
  const graph = fixture();
  const before = structuredClone(graph);
  const all = project(graph);
  assert.deepEqual(all, project(graph, new Set(), {perspective: 'all'}));
  assert.equal(visible(all).length, 6);
  assert.deepEqual(types(all), ['assumes', 'relates', 'requires', 'supports', 'supports']);
  const knowledge = project(graph, new Set(), {perspective: 'knowledge', showNotes: false, status: 'done'});
  assert.deepEqual(visible(knowledge), ['n:n-a', 'n:n-extra', 'n:n-result']);
  assert.deepEqual(types(knowledge), ['via']);
  const path = knowledge.edges[0].data.edges[0];
  assert.equal(path.inference, graph.notes[1]);
  assert.equal(path.input, graph.note_links[1]);
  assert.equal(path.output, graph.note_links[2]);
  assert.equal(path.inputCount, 1);
  assert.equal(knowledge.edges[0].labels[0].text, '支持 · 待审');
  assert.equal(filterItems(graph, {perspective: 'knowledge'}).matching.length, 0);
  const product = project(graph, new Set(), {perspective: 'product'});
  assert.deepEqual(visible(product), ['n:n-extra']);
  assert.equal(product.children[0].data.note, graph.notes[3]);
  const engineering = project(graph, new Set(), {perspective: 'engineering', engineeringScope: 'work'});
  assert.deepEqual(visible(engineering), ['n:n-a', 'n:n-result', 't:1', 't:2']);
  assert.deepEqual(types(engineering), ['assumes', 'relates', 'requires', 'via']);
  const via = engineering.edges.find(e => e.data.type === 'via');
  assert.equal(via.data.edges[0].via, 'n-step');
  assert.equal(via.sources[0], 'n:n-a');
  assert.equal(via.targets[0], 'n:n-result');
  assert.equal(engineering.children.find(n => n.id === 'n:n-result').data.note, graph.notes[2]);
  assert.deepEqual(graph, before);
});

test('engineering honors filters, local neighborhoods, collapsed owners and hidden or negative evidence', () => {
  const graph = fixture();
  const show = (filter = {}, collapsed = []) => project(graph, new Set(collapsed),
    {perspective: 'engineering', engineeringScope:'work', ...filter});
  assert.deepEqual(visible(show({engineeringScope:'tickets'})), ['t:1', 't:2']);
  assert.deepEqual(visible(show({status: 'ready'})), ['n:n-result', 't:2']);
  assert.deepEqual(visible(show({search: 'n-result'})), ['n:n-result']);
  assert.deepEqual(visible(show({focus: 'n:n-result', local: true, direction: 'upstream'})),
    ['n:n-a', 'n:n-result']);
  assert.equal(show({}, ['g:B']).edges.find(e => e.data.type === 'assumes').targets[0], 'g:B');
  const withoutSupport = new Set(edgeTypes);
  withoutSupport.delete('supports');
  assert.ok(!types(show({types: withoutSupport})).includes('via'));
  graph.notes[1].in_graph = false;
  assert.ok(!types(show()).includes('via'));
  graph.notes[1].in_graph = true;
  graph.note_links[2].relation = 'challenges';
  const opposed = show().edges.find(e => e.data.type === 'via_challenges');
  assert.deepEqual([opposed.sources[0], opposed.targets[0]], ['n:n-a', 'n:n-result']);
  assert.equal(opposed.labels[0].text, '经论证反驳');
  assert.ok(!types(show()).includes('via'));
  graph.notes[1].state = 'rejected';
  assert.ok(!types(show()).includes('via_challenges'));
  graph.note_links[2].relation = 'supports';
  assert.ok(!types(show()).includes('via'));
  graph.notes[1].state = 'accepted';
  graph.note_links[1].relation = 'challenges';
  assert.ok(!types(show()).some(type => type.startsWith('via')));
  graph.note_links[1].relation = 'supports';
  graph.note_links[2].relation = 'supports';
  graph.note_links[1]._proposal = 'removed';
  assert.ok(!types(show()).includes('via'));
});

test('acknowledging a rewrite leaves the previewed relations and folded paths unmarked', () => {
  const graph = fixture();
  const inspection = {preview: structuredClone(graph), changes: [
    {entity: 'note_links', id: ['n-step', 'supports', 'note', 'n-result'], action: 'update'},
    {entity: 'edges', id: [1, 2], action: 'update'},
  ]};
  const preview = previewOverlay(graph, inspection);
  const view = {perspective:'engineering', engineeringScope:'work'};
  assert.deepEqual(types(project(preview, new Set(), view)), types(project(graph, new Set(), view)));
  assert.ok([...preview.edges, ...preview.note_links].every(row => !row._proposal));
});

test('a notice badge reserves its own row on a research card', () => {
  const graph = fixture();
  const height = () => project(graph).children.find(n => n.id === 'n:n-result').height;
  const plain = height();
  graph.notes[2].open_challenges = ['n-a'];
  assert.equal(height(), plain + 21);
});

test('local view retains the projected neighbors of a selection hidden by a perspective switch', () => {
  const graph = fixture();
  const lookup = (perspective, focus, direction = 'both') =>
    project(graph, new Set(), {perspective, engineeringScope:'work', local:true, focus, direction});
  assert.deepEqual(visible(lookup('knowledge', 't:2')), ['n:n-result']);
  assert.deepEqual(visible(lookup('knowledge', 't:2', 'downstream')), []);
  const result = lookup('engineering', 'n:n-step');
  assert.deepEqual(visible(result), ['n:n-a', 'n:n-result']);
  assert.deepEqual(types(result), ['via']);
  assert.deepEqual(visible(lookup('engineering', 'n:n-step', 'upstream')), ['n:n-a']);
  assert.deepEqual(visible(lookup('engineering', 'n:n-step', 'downstream')), ['n:n-result']);
});

test('the editor preserves links and distinguishes claims, arguments, evidence and verification work', () => {
  const graph = fixture();
  assert.equal(noteStates.inference[0], 'proposed');
  assert.ok(noteStates.claim.includes('contested'));
  assert.ok(outgoingRelations('claim').includes('tested_by'));
  assert.equal(canLink('claim', 'tested_by', 'note', 'claim'), false);
  assert.equal(canLink('claim', 'tested_by', 'ticket'), true);
  assert.equal(canLink('inference', 'supports', 'ticket'), false);
  assert.equal(canLink('inference', 'supports', 'note', 'claim'), true);
  assert.equal(canLink('inference', 'challenges', 'note', 'claim'), true);
  assert.equal(canLink('evidence', 'supports', 'note', 'inference'), true);
  assert.equal(canLink('claim', 'assumes', 'note', 'inference'), true);
  for (const kind of ['assumption', 'claim']) {
    assert.equal(canLink(kind, 'assumes', 'note', 'claim'), false);
    assert.equal(canLink(kind, 'assumes', 'note', 'inference'), true);
    assert.equal(canLink(kind, 'assumes', 'ticket'), true);
    assert.equal(canLink(kind, 'relates', 'note', 'claim'), true);
  }
  assert.equal(outgoingRelations('claim')[0], 'relates');
  const previous = linksFrom(graph, 'n-result');
  const link = {relation: 'tested_by', target_type: 'ticket', target_id: 1};
  assert.deepEqual(addNoteLink(graph, 'n-result', link).fields.links, [...previous, link]);
  assert.deepEqual(linksFrom(graph, 'n-result'), previous);
  assert.throws(() => addNoteLink(graph, 'n-result', previous[0]));
});

test('state edits bind every kind of full assessment to the graph the editor saw', () => {
  for (const [kind, states] of Object.entries(noteStates)) {
    for (const state of states) {
      const guarded = ['assumption:adopted', 'claim:supported', 'claim:contested', 'inference:accepted'];
      assert.equal(reviewsInputs(kind, state), guarded.includes(kind + ':' + state));
    }
    assert.equal(reviewsInputs(kind, undefined), false);
  }
});

test('a pending support has its own cue without becoming a new graph relation', () => {
  const graph = fixture();
  graph.notes[2].pending_supports = ['n-a'];
  graph.note_links.push({source_note_id: 'n-a', relation: 'supports', target_type: 'note', target_id: 'n-result'});
  const before = structuredClone(graph);
  for (const perspective of ['all', 'knowledge', 'engineering']) {
    const view = project(graph, new Set(), {perspective, engineeringScope:'work'});
    const pending = view.edges.filter(edge => edge.data.pending);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].data.type, 'supports');
    assert.deepEqual(pending[0].sources, ['n:n-a']);
    assert.deepEqual(pending[0].targets, ['n:n-result']);
    const result = flatten(view).find(item => item.id === 'n:n-result');
    assert.ok(result.height >= 87);
  }
  assert.deepEqual(graph, before);
});

test('engineering keeps actionable notes and can restore background links or show only work', () => {
  const graph = fixture();
  function add(id, kind, state, relation = 'relates') {
    graph.notes.push({id, title: id, kind, state, in_graph: true});
    graph.note_links.push({source_note_id: id, relation, target_type: 'ticket', target_id: 2});
  }
  add('n-why', 'question', 'resolved');
  add('n-ask', 'question', 'open');
  add('n-plan', 'decision', 'accepted');
  add('n-old', 'decision', 'superseded');
  add('n-document', 'note', 'active');
  add('n-trial', 'claim', 'proposed', 'tested_by');
  const saved = structuredClone(graph);
  const items = engineeringScope => {
    const view = {perspective: 'engineering', engineeringScope};
    const canvas = visible(project(graph, new Set(), view));
    const {matching, notes} = filterItems(graph, view);
    assert.deepEqual(canvas, [...matching.map(t => 't:' + t.id), ...notes.map(n => 'n:' + n.id)].sort());
    return canvas;
  };
  assert.deepEqual(items('work'), ['n:n-a', 'n:n-ask', 'n:n-plan', 'n:n-result', 'n:n-trial', 't:1', 't:2']);
  assert.equal(items('linked').length, 10);
  assert.deepEqual(items('tickets'), ['t:1', 't:2']);
  assert.equal(visible(project(graph)).length, 12);
  assert.deepEqual(graph, saved);
});

test('the claim scope keeps joint arguments and Product shows only authored links', () => {
  const graph = fixture();
  const add = (source_note_id, relation, target_id) =>
    graph.note_links.push({source_note_id, relation, target_id, target_type: 'note'});
  graph.notes.push({id: 'n-d', title: 'Choice', kind: 'decision', state: 'accepted', in_graph: true},
    {id: 'n-p', title: 'Premise', kind: 'assumption', state: 'adopted', in_graph: true});
  add('n-p', 'assumes', 'n-step');
  add('n-d', 'relates', 'n-extra');
  add('n-d', 'relates', 'n-ref');
  add('n-extra', 'relates', 'n-result');
  const saved = structuredClone(graph);
  const show = knowledgeScope => project(graph, new Set(), {perspective: 'knowledge', knowledgeScope});
  const paths = show('arguments').edges;
  assert.deepEqual(visible(show('arguments')), ['n:n-a', 'n:n-p', 'n:n-result']);
  assert.deepEqual(types(show('arguments')), ['via', 'via']);
  for (const path of paths) {
    assert.equal(path.labels[0].text, '共同支持 · 待审');
    assert.equal(path.data.edges[0].inputCount, 2);
    assert.equal(path.data.edges[0].output, graph.note_links[2]);
  }
  const product = project(graph, new Set(), {perspective:'product', knowledgeScope:'arguments'});
  assert.deepEqual(visible(product), ['n:n-d', 'n:n-extra', 'n:n-result']);
  assert.deepEqual(types(product), ['relates', 'relates']);
  assert.equal(visible(show('all')).length, 5);
  assert.deepEqual(graph, saved);
});

test('Product unites decisions and open questions with their one-hop sources in either direction', () => {
  const graph = fixture();
  graph.notes.push(
    {id:'n-old', kind:'decision', state:'superseded'},
    {id:'n-closed', kind:'question', state:'resolved'},
    {id:'n-choice', kind:'note', title:'Wireframe'},
    {id:'n-design-alone', kind:'note', title:'Design: unrelated'});
  const link = (source_note_id, target_id) =>
    graph.note_links.push({source_note_id, relation:'relates', target_id, target_type:'note'});
  link('n-choice','n-old');
  link('n-old','n-ref');
  link('n-choice','n-extra');
  link('n-extra','n-a');
  link('n-choice','n-closed');
  const view = {perspective:'product', status:'done', group:'B', showNotes:false};
  const show = fields => project(graph, new Set(), {...view,...fields});
  assert.deepEqual(visible(show()), ['n:n-a','n:n-choice','n:n-extra','n:n-old']);
  assert.deepEqual(types(show()), ['relates','relates','relates']);
  const {matching, included, notes} = filterItems(graph,view);
  assert.equal(matching.length,0);
  assert.equal(included.size,0);
  assert.deepEqual(notes.map(n => n.id).sort(), ['n-a','n-choice','n-extra','n-old','n-ref']);
  assert.deepEqual(visible(show({focus:'n:n-old'})), ['n:n-choice','n:n-old']);
  assert.deepEqual(visible(show({search:'wireframe'})), ['n:n-choice']);
  assert.deepEqual(types(show({types:new Set(['supports'])})), []);
});

test('Product recognizes explicit bilingual design headings on general notes only', () => {
  const design = {id:'n-new', kind:'note', title:'Design · Recovery'};
  assert.equal(productRole(design), 'design');
  assert.equal(productTitle(design), 'Recovery');
  assert.equal(productRole({...design,kind:'decision'}), 'decision');
  assert.equal(productRole({...design,kind:'question',state:'open'}), 'question');
  assert.equal(productRole({...design,kind:'question',state:'resolved'}), 'source');
  assert.equal(productTitle({...design,kind:'claim'}), design.title);
  for (const title of ['Design · ', 'design · Recovery', 'Design: Recovery', '关于设计 · 恢复']) {
    const item = {...design,title};
    assert.equal(productRole(item), 'source');
    assert.equal(productTitle(item), title);
  }
  const graph = fixture();
  graph.notes.push(design, {...design,id:'n-copy',title:'设计 · 恢复'}, {...design,id:'n-hidden',in_graph:false});
  graph.note_links.push({source_note_id:'n-a',relation:'relates',target_id:'n-copy',target_type:'note'});
  const saved = structuredClone(graph);
  const output = project(graph,new Set(),{perspective:'product'});
  assert.deepEqual(visible(output),['n:n-a','n:n-copy','n:n-extra','n:n-new']);
  assert.equal(productTitle(output.children.find(n => n.id === 'n:n-copy').data.note),'恢复');
  for (const perspective of ['knowledge','all','engineering']) {
    const view = project(graph,new Set(),{perspective,engineeringScope:'linked'});
    assert.ok(view.children.every(n => !n.data.productRole));
  }
  assert.deepEqual(graph,saved);
});

test('joint challenges keep all premise identities and state even when a relation type is hidden', () => {
  const graph = fixture();
  const show = types => project(graph, new Set(), {perspective:'knowledge', types});
  graph.notes.push({...graph.notes[2], id:'n-prior'});
  graph.note_links.push({source_note_id:'n-prior', relation:'assumes', target_type:'note', target_id:'n-step'});
  graph.note_links[2].relation = 'challenges';
  graph.notes[1].state = 'rejected';
  assert.deepEqual(types(show()), ['via_challenges', 'via_challenges']);
  const one = show(new Set(['assumes', 'challenges'])).edges[0];
  assert.deepEqual([one.sources[0], one.targets[0]], ['n:n-prior', 'n:n-result']);
  assert.equal(one.labels[0].text, '共同反驳 · 已驳回');
  assert.equal(one.data.edges[0].input, graph.note_links[4]);
  assert.deepEqual(types(show(new Set(['assumes', 'supports']))), []);
  assert.deepEqual(types(show(new Set(['challenges']))), []);
});

test('Knowledge search, directional neighborhoods and an inference deep link reach the folded path', () => {
  const graph = fixture();
  const show = options => project(graph, new Set(), {perspective:'knowledge', ...options});
  const endpoints = ['n:n-a', 'n:n-result'];
  graph.notes[1].body = 'Joint sampling';
  for (const filter of [{search:'sampling'}, {search:'n-step'}, {focus:'n:n-step'},
    {focus:'n:n-a', direction:'downstream'}, {focus:'n:n-result', direction:'upstream'}]) {
    assert.deepEqual(visible(show(filter)), endpoints);
    assert.deepEqual(types(show(filter)), ['via']);
  }
  assert.deepEqual(visible(show({focus:'n:n-step', direction:'upstream'})), ['n:n-a']);
  assert.deepEqual(visible(show({focus:'n:n-step', direction:'downstream'})), ['n:n-result']);
  assert.deepEqual(visible(show({focus:'n:n-result', direction:'downstream'})), ['n:n-result']);
});

test('incomplete, hidden, circular, contested or associated arguments and previews keep real cards and links', () => {
  const filter = {perspective:'knowledge'};
  assert.deepEqual([...foldedInferenceIds(fixture(), filter)], ['n-step']);
  assert.equal(foldedInferenceIds(fixture(), {perspective:'all'}).size, 0);
  for (const change of [
    graph => graph.note_links.splice(1,1),
    graph => graph.note_links.splice(2,1),
    graph => { graph.notes[0].in_graph = false; },
    graph => { graph.note_links[1].relation = 'challenges'; },
    graph => graph.note_links.push({...graph.note_links[1], relation:'assumes', source_note_id:'n-result'}),
    graph => graph.note_links.push({...graph.note_links[2], relation:'relates', target_id:'n-extra'}),
    graph => Object.assign(graph, previewOverlay(graph,{preview:structuredClone(graph),changes:[]})),
  ]) {
    const graph = fixture();
    change(graph);
    const projection = project(graph,new Set(),filter);
    assert.equal(foldedInferenceIds(graph,filter).size, 0);
    assert.ok(visible(projection).includes('n:n-step'));
    assert.ok(!types(projection).some(type => type.startsWith('via')));
  }
});

test('local graph pins a ticket while the inspector visits its neighbors', () => {
  const store = new WorkbenchStore();
  store.graph = fixture();
  store.select({type: 'ticket', id: 1});
  store.toggleLocal();
  const local = () => project(store.graph, store.collapsed, {...store.view, focus: store.localKey});
  const initial = local();
  assert.deepEqual(visible(initial), ['n:n-a', 't:1', 't:2']);
  store.select({type: 'ticket', id: 2});
  assert.equal(store.selectedKey, 't:2');
  assert.equal(store.localKey, 't:1');
  assert.deepEqual(local(), initial);
  store.updateView({direction: 'downstream'});
  assert.deepEqual(visible(local()), ['n:n-a', 't:1', 't:2']);
  store.updateView({depth: 2});
  assert.ok(visible(local()).includes('n:n-step'));
  assert.equal(store.localKey, 't:1');
  store.toggleLocal();
  assert.equal(store.localKey, null);
  assert.equal(store.selectedKey, 't:2');
  assert.equal(visible(local()).length, 6);
  store.toggleLocal();
  assert.equal(store.localKey, 't:2');
});

test('local notes survive selection changes, while non-canvas items cannot start a neighborhood', () => {
  const store = new WorkbenchStore();
  store.graph = fixture();
  for (const target of [null, {type: 'proposal', id: 'p'}, {type: 'note', id: 'n-ref'}, {type: 'ticket', id: 9}]) {
    store.select(target);
    assert.equal(store.canToggleLocal, false);
    store.toggleLocal();
    assert.equal(store.localKey, null);
  }
  store.select({type: 'note', id: 'n-step'});
  store.toggleLocal();
  store.select({type: 'note', id: 'n-result'});
  store.updateView({perspective: 'engineering', engineeringScope:'work'});
  assert.equal(store.localKey, 'n:n-step');
  assert.deepEqual(visible(project(store.graph, store.collapsed, {...store.view, focus: store.localKey})),
    ['n:n-a', 'n:n-result']);
  store.select(null);
  assert.equal(store.canToggleLocal, true);
  store.toggleLocal();
  assert.equal(store.canToggleLocal, false);
});

const canvas = store => {
  const {view, projectView} = store.canvasState();
  return projectView(view.perspective);
};

test('Engineering defaults to tickets in the store, canvas and index, independently of All view settings', () => {
  const store = new WorkbenchStore();
  store.graph = fixture();
  assert.equal(store.view.knowledgeScope, 'all');
  assert.equal(store.view.engineeringScope, 'tickets');
  store.updateView({perspective:'engineering'});
  const expected = canvas(store);
  assert.deepEqual(visible(expected), ['t:1','t:2']);
  assert.deepEqual(types(expected), ['requires']);
  for (const engineeringScope of [undefined, 'tickets', 'unknown']) {
    const view = {perspective:'engineering', engineeringScope};
    assert.deepEqual(project(store.graph,new Set(),view),expected);
    assert.deepEqual(filterItems(store.graph,view).notes,[]);
  }
  store.updateView({showNotes:false,engineeringScope:'work'});
  assert.ok(types(canvas(store)).includes('via'));
  assert.deepEqual(visible(store.canvasState().projectView('all')), ['t:1','t:2']);
  assert.deepEqual(visible(store.canvasState().projectView('product')), ['n:n-extra']);
});

test('tickets only can start a neighborhood at a hidden note without drawing or traversing other notes', () => {
  const store = new WorkbenchStore();
  store.graph = fixture();
  store.updateView({perspective:'knowledge'});
  store.select({type:'note', id:'n-result'});
  store.toggleLocal();
  store.updateView({perspective:'engineering'});
  assert.deepEqual(visible(canvas(store)), ['t:2']);
  assert.deepEqual(types(canvas(store)), []);
  store.updateView({direction:'upstream'});
  assert.deepEqual(visible(canvas(store)), []);
  store.updateView({direction:'both', types:new Set(['requires'])});
  assert.deepEqual(visible(canvas(store)), []);

  store.updateView({local:{type:'note', id:'n-a'}, types:new Set(edgeTypes), direction:'downstream'});
  assert.deepEqual(visible(canvas(store)), ['t:1']);
  store.updateView({depth:2});
  assert.deepEqual(visible(canvas(store)), ['t:1', 't:2']);
  assert.deepEqual(types(canvas(store)), ['requires']);
  store.graph.edges = [];
  store.graph.note_links.push({source_note_id:'n-a', relation:'relates', target_type:'note', target_id:'n-result'});
  assert.deepEqual(visible(canvas(store)), ['t:1']);
});

test('review shows a disconnected deletion and leaves the pinned neighborhood intact', () => {
  const store = new WorkbenchStore();
  store.graph = {...fixture(), edges: [], note_links: []};
  const center = {type: 'ticket', id: 1};
  store.select(center);
  store.toggleLocal();
  store.updateView({search: 'Collect', status: 'done', group: 'A', showNotes: false, types: new Set()});
  store.collapsed.add('g:B');
  const original = canvas(store);
  assert.deepEqual(visible(original), ['t:1']);
  store.select({type: 'proposal', id: 'p'});
  store.inspection = {id: 'p', status: 'pending', preview: {tickets: store.graph.tickets.slice(0, 1)},
    changes: [{entity: 'tickets', id: 2, action: 'delete'}]};
  const deleted = flatten(canvas(store)).find(node => node.id === 't:2');
  assert.equal(deleted?.data.ticket._proposal, 'deleted');
  assert.equal(store.canvasState().focus, null);
  assert.equal(store.canvasState().persist, false);
  assert.equal(store.canToggleLocal, false);
  assert.equal(store.graph.tickets[1]._proposal, undefined);
  store.select(store.reviewOrigin);
  assert.equal(store.selectedKey, 't:1');
  assert.equal(store.localKey, 't:1');
  assert.deepEqual(canvas(store), original);
  assert.ok(store.collapsed.has('g:B'));
});

test('review temporarily unfolds all note and edge types even in a restricted perspective', () => {
  const store = new WorkbenchStore();
  store.graph = fixture();
  store.updateView({perspective: 'product', types: new Set(), showNotes: false});
  store.select({type: 'proposal', id: 'p'});
  store.inspection = {id: 'p', status: 'pending', preview: {note_links: store.graph.note_links.slice(1)},
    changes: [{entity: 'note_links', id: ['n-a', 'relates', 'ticket', 1], action: 'delete'}]};
  const removed = canvas(store).edges.find(edge => edge.data.change === 'removed');
  assert.deepEqual([removed.sources[0], removed.targets[0]], ['n:n-a', 't:1']);
  store.inspection.status = 'rejected';
  assert.deepEqual(visible(canvas(store)), ['n:n-extra']);
  assert.equal(store.view.perspective, 'product');
});

test('show related tickets reveals the ticket and edge, then restores filters and folds', () => {
  for (const filter of [{status: 'active'}, {search: 'n-doc'}, {group: 'B'}, {engineeringScope:'work'},
    {types: new Set(edgeTypes.filter(type => type !== 'relates'))}]) {
    const store = new WorkbenchStore();
    store.graph = fixture();
    store.graph.notes.push({id: 'n-doc', title: 'n-doc', kind: 'note', in_graph: true});
    store.graph.note_links.push({source_note_id: 'n-doc', relation: 'relates', target_type: 'ticket', target_id: 1});
    store.select({type: 'note', id: 'n-doc'});
    store.updateView({perspective: 'engineering', ...filter});
    store.collapsed.add('g:A');
    const before = structuredClone(store.view);
    const original = canvas(store);
    store.showRelatedTickets();
    assert.deepEqual(visible(canvas(store)), ['n:n-doc', 't:1']);
    assert.deepEqual(types(canvas(store)), ['relates']);
    store.select({type: 'ticket', id: 1});
    store.toggleLocal();
    assert.equal(store.selectedKey, 't:1');
    assert.deepEqual(store.view, before);
    assert.deepEqual(store.collapsed, new Set(['g:A']));
    assert.deepEqual(canvas(store), original);
  }
});

test('history distinguishes a linked-ticket jump from the same pinned center with filters', () => {
  const store = new WorkbenchStore();
  store.graph = fixture();
  const local = {type: 'note', id: 'n-a'};
  const pinned = {perspective: 'engineering', engineeringScope: 'tickets', local};
  store.updateView({...pinned, status: 'active'});
  store.select(local);
  store.showRelatedTickets();
  const jump = {...pinned, engineeringScope: 'linked'};
  assert.ok(visible(canvas(store)).includes('t:1'));
  store.updateView(pinned, {related: false});
  assert.equal(store.view.status, 'active');
  store.updateView(jump, {related: true});
  assert.ok(visible(canvas(store)).includes('t:1'));
  store.toggleLocal();
  assert.equal(store.localKey, 'n:n-a');
  assert.equal(store.view.status, 'active');
  assert.equal(store.view.engineeringScope, 'tickets');
  store.toggleLocal();
  assert.equal(store.localKey, null);
});

test('scope and local links reject invalid input and round trip without touching other parameters', () => {
  assert.deepEqual(scopes.knowledge, [['all','全部知识'],['arguments','命题']]);
  assert.equal(readPerspective('knowledge', 'decisions'), 'product');
  assert.equal(readPerspective('knowledge', 'open'), 'product');
  assert.equal(readPerspective('knowledge', 'arguments'), 'knowledge');
  assert.equal(readPerspective('product'), 'product');
  assert.equal(readPerspective('missing', 'open'), 'all');
  assert.equal(readScope('product', 'decisions'), undefined);
  assert.equal(readScope('all', 'linked'), undefined);
  assert.equal(readScope('knowledge', 'linked'), 'all');
  assert.equal(readScope('engineering', 'arguments'), 'tickets');
  assert.equal(readScope('engineering', 'work'), 'work');
  assert.equal(readScope('engineering', 'linked'), 'linked');
  assert.equal(readScope('engineering', 'tickets'), 'tickets');
  const query = new URLSearchParams('graph=default&item=4&direction=sideways&depth=200&local=no');
  assert.deepEqual(readNeighborhood(query), {local: false, depth: 1, direction: 'both'});
  const state = {local: true, depth: 2, direction: 'upstream'};
  writeNeighborhood(query, state);
  assert.deepEqual(readNeighborhood(query), state);
  writeNeighborhood(query, {...state, local: false});
  assert.equal(String(query), 'graph=default&item=4');
});

test('both directions go through the full layout exactly once, except for reduced motion', () => {
  for (const [from, to] of [['knowledge', 'engineering'], ['engineering', 'knowledge']]) {
    assert.deepEqual(viewPath(from, to), ['all', to]);
    assert.deepEqual(viewPath(from, to, true), [to]);
    assert.deepEqual(viewPath('all', to), [to]);
    assert.deepEqual(viewPath(from, 'all'), ['all']);
    assert.deepEqual(viewPath(null, to), [to]);
    assert.deepEqual(viewPath(from, from), [from]);
  }
});

test('a moving node starts at the old screen position even if the fitted cameras differ', () => {
  const before = {x: -145, y: 38, k: .45};
  const after = {x: 73, y: -23, k: 1.1};
  const node = {x: 300, y: 555};
  const pose = startPose(node, before, after);
  for (const axis of ['x', 'y']) {
    const oldScreen = before[axis] + node[axis] * before.k;
    const start = after[axis] + pose[axis] * after.k;
    assert.ok(Math.abs(oldScreen - start) < 1e-9);
  }
  assert.ok(Math.abs(before.k - pose.k * after.k) < 1e-9);
});

test('interrupted animations release the old SVG and leave the new scene interactive', async () => {
  const animating = new Set();
  function shape() {
    return {
      removed: false, classList: {add() {}}, setAttribute() {}, querySelectorAll: () => [],
      remove() { this.removed = true; },
      animate(frames) {
        this.frames = frames;
        animating.add(this);
        let finish;
        const finished = new Promise(resolve => { finish = resolve; });
        return {finished, finish, cancel: () => animating.delete(this)};
      },
    };
  }
  const scene = (keys, x) => ({
    positions: new Map(keys.map(id => [id, {x, y: 12}])),
    cards: new Map(keys.map(id => [id, shape()])),
    camera: {x: 0, y: 0, k: 1}, edgeDefs: shape(), layer: {...shape(), children: [shape(), shape()]},
  });
  const a = scene(['claim', 'ticket'], 100);
  const b = scene(['claim', 'inference'], 240);
  const motion = animateView(a, b, 270);
  assert.ok(a.cards.get('claim').removed);
  assert.match(b.cards.get('claim').frames[0].transform, /100px/);
  assert.match(b.cards.get('claim').frames[1].transform, /240px/);
  assert.equal(b.cards.get('inference').frames[0].opacity, 0);
  motion.finish();
  await motion.done;
  assert.ok(a.layer.removed && a.edgeDefs.removed);
  assert.ok(!b.layer.removed && !b.edgeDefs.removed);
  assert.equal(animating.size, 0);
});
