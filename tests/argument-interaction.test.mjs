import assert from 'node:assert/strict';
import test from 'node:test';
import {bindEdge, Canvas} from '../src/moldloft/static/canvas.js';
import {project} from '../src/moldloft/static/layout.js';
import {RelationshipDialog} from '../src/moldloft/static/relationship.js';
import {FloatingGraph} from '../src/moldloft/static/relief.js';
import {stateNames} from '../src/moldloft/static/ui.js';

function fixture(t) {
  const doc = new Node();
  globalThis.document = {createElement: () => new Node(), createElementNS: () => new Node(),
    getElementById: id => doc.querySelector(id)};
  t.after(() => { delete globalThis.document; });
  const note = (id,kind,state,title) => ({id,kind,state,title,in_graph:true,version:1});
  const link = (source_note_id,relation,target_id) => ({source_note_id,relation,target_id,target_type:'note'});
  return {id:'g', revision:8, tickets:[], edges:[], notes:[
    note('n-a','evidence','recorded','Observed load'),
    note('n-b','assumption','adopted','Same device'),
    {...note('n-i','inference','proposed','Traffic bound'), summary:'Bandwidth limit', body:'Bytes exceed capacity.'},
    note('n-c','claim','proposed','Faster'),
  ], note_links:[link('n-a','supports','n-i'),link('n-b','assumes','n-i'),link('n-i','challenges','n-c')]};
}

class Node extends EventTarget {
  children = [];
  dataset = {};
  classList = {toggle() {}, add() {}};
  style = {setProperty(key,value) { this[key] = value; }};
  append(...nodes) { this.children.push(...nodes); }
  prepend(node) { this.children.unshift(node); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key,value) { this[key] = value; }
  querySelector(key) { return this[key] ??= new Node(); }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function paint(graph, actions) {
  const layout = project(graph,new Set(),{perspective:'knowledge'});
  layout.children.forEach((row,i) => Object.assign(row, {x:i*300,y:0}));
  for (const edge of layout.edges) {
    edge.sections = [{startPoint:{x:240,y:60},endPoint:{x:300,y:60}}];
    Object.assign(edge.labels[0], {x:200,y:36});
  }
  const scene = {
    actions, peek:{}, positions:new Map(), cards:new Map(), svg:new Node(), layer:new Node(), edgeDefs:new Node(),
    floating:new FloatingGraph(), card:() => new Node(), pinned() {}, highlight() {},
    project() { this.floating.project({cx:0,cy:0,inv:0,sx:0,sy:0,grid:[0,0]}, {x:0,y:0,k:.31}); },
    restoreCamera:() => true, revealSelected() {},
  };
  Canvas.prototype.paint.call(scene,layout,{projection:layout});
  return scene.edgeLayer.children;
}

test('shared argument branches expose the same stored output and no inferred acceptance', t => {
  const graph = fixture(t), calls = [];
  const actions = {reviewRelationship: row => calls.push(row)};
  const output = graph.note_links[2];
  graph.note_links[0].review = {state:'accepted'};
  const branches = paint(graph,actions);
  assert.equal(branches.length,2);
  for (const group of branches) {
    assert.match(group['aria-label'], /共同反驳 · 待审/);
    assert.match(group['aria-label'], /(Observed load|Same device) → Traffic bound → Faster/);
    assert.doesNotMatch(group['aria-label'], /认可/);
    assert.ok(!group.children.some(row => row.class === 'argument-judgment'));
    group.dispatchEvent(new Event('click'));
    for (const key of ['Enter',' ']) group.dispatchEvent(Object.assign(new Event('keydown'),{key}));
  }
  assert.equal(calls.length,6);
  for (const row of calls) assert.equal(row,output);
  output.review = {state:'disputed',stale:true};
  for (const group of paint(graph,actions)) {
    assert.match(group['aria-label'], /关系判断 · 需复核 · 存疑/);
    assert.equal(group.children.filter(row => row.class === 'argument-judgment').length,1);
  }
});

test('compact argument states fit beside an optional output judgment in the same label slot', t => {
  const graph = fixture(t);
  graph.note_links.splice(1,1);
  for (const state of ['proposed','accepted','rejected','superseded']) {
    graph.notes[2].state = state;
    for (const review of [undefined,{state:'disputed'}]) {
      graph.note_links[1].review = review;
      const [{children}] = paint(graph,{});
      const {width,height} = project(graph,new Set(),{perspective:'knowledge'}).edges[0].labels[0];
      const mark = children.find(row => row.class === 'argument-state');
      assert.equal(mark.textContent, stateNames[state]);
      assert.equal(mark.y, 36 + height / 2);
      const half = parseFloat(mark.style['--label-limit']) * mark.textContent.length / 2;
      assert.ok(mark.x + half <= 200 + width);
      const anchor = children.find(row => row.class === 'argument-judgment');
      if (review) {
        const [icon] = anchor.children;
        assert.equal(icon.class,'judgment-icon');
        assert.equal(icon.x,undefined);
        assert.equal(icon.y,undefined);
        assert.equal(anchor.y + icon.height / 2,mark.y);
        assert.ok(mark.x - half > anchor.x + 2 * icon.width);
      } else assert.equal(mark.x, 200 + width / 2);
    }
  }
});

test('a preview, a bundle or an engineering shortcut stays navigation-only', () => {
  const row = {via:'n-i', output:{relation:'supports'}};
  const choices = [];
  for (const [items,options] of [[[row],{preview:'p'}],[[row,row],{}],[[{via:'n-i'}],{}]]) {
    const group = new Node();
    bindEdge(group,'via',items,'支持', {pickNode: (kind,id) => choices.push([kind,id])},options);
    group.dispatchEvent(new Event('click'));
  }
  assert.deepEqual(choices,Array(3).fill(['note','n-i']));
});

test('the judgment shows all premises and links back to the editable argument and evidence', async t => {
  const graph = fixture(t), opened = [], requests = [];
  const actions = {run:fn => fn(), guard:fn => fn(), reference:name => opened.push(name)};
  const editor = new RelationshipDialog({graph,refresh:async () => {}}, actions);
  const output = graph.note_links[2];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (_,req) => {
    requests.push(JSON.parse(req.body));
    return {ok:true,json:async () => ({})};
  };
  await editor.open(output);
  const [id,title,reason,first,second] = editor.context.children[0].children;
  assert.match(id.textContent,/论证 · 待审/);
  assert.match(reason.textContent,/Bandwidth limit\n\nBytes exceed capacity/);
  assert.match(first.children[0].textContent,/共同支持 · Observed load/);
  assert.match(second.children[0].textContent,/共同前提 · Same device/);
  assert.match(editor.help.textContent,/反驳/);
  title.dispatchEvent(new Event('click'));
  await editor.open(output);
  editor.context.children[0].children[3].children[1].dispatchEvent(new Event('click'));
  assert.deepEqual(opened,['n-i','n-a']);
  assert.deepEqual(requests,[]);
  await editor.open(output);
  editor.state.value = 'disputed';
  editor.rationale.value = 'Needs replication';
  await editor.save(false);
  assert.deepEqual(requests,[{link:output,revision:8,state:'disputed',rationale:'Needs replication'}]);
  assert.equal(graph.notes[2].state,'proposed');
});

test('rechecking an accepted argument exposes a refuted premise and keeps the judgment draft', async t => {
  const graph = fixture(t);
  const [evidence, premise, argument] = graph.notes;
  argument.state = 'accepted';
  const editor = new RelationshipDialog({graph, refresh:async () => {
    graph.revision++;
    premise.state = 'refuted';
    argument.review_notes = [premise.id];
  }}, {run:fn => fn(), guard:fn => fn()});
  await editor.open(graph.note_links[2]);
  const source = () => editor.context.children[0].children;
  const summaries = () => source().filter(node => node.className === 'argument-input')
    .map(node => node.children[0].textContent);
  assert.match(summaries()[1], /已采纳/);
  editor.state.value = 'disputed';
  editor.rationale.value = 'Check evidence';
  await editor.reload();
  assert.equal(editor.error.textContent, '');
  assert.equal(editor.current.revision, graph.revision);
  assert.match(source()[0].textContent, /已接受.*依据待复核/);
  assert.match(summaries()[1], /已否定/);
  assert.equal(editor.state.value, 'disputed');
  assert.equal(editor.rationale.value, 'Check evidence');

  argument.review_notes = [];
  argument.adoption_stale = true;
  evidence.in_graph = false;
  editor.inspect(graph.note_links[2]);
  assert.match(source()[0].textContent, /依据待复核/);
  assert.match(summaries()[0], /图谱外/);
  assert.doesNotMatch(summaries().join(' '), /共同/);
});

test('an anchor warning does not mask a folded inference’s review warning', t => {
  const graph = fixture(t);
  graph.notes[2].adoption_stale = true;
  const drift = new Map([[1, {target_type:'note', target_id:'n-i', status:'drifted'}]]);
  const layout = project(graph, new Set(), {perspective:'knowledge', drift});
  assert.equal(layout.edges.length, 2);
  for (const edge of layout.edges) assert.match(edge.labels[0].text, /锚点异常 · 依据待复核/);
});
