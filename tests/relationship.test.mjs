import assert from 'node:assert/strict';
import test from 'node:test';
import {bindEdge} from '../src/moldloft/static/canvas.js';
import {judgmentLabel, relationship, RelationshipDialog} from '../src/moldloft/static/relationship.js';
import {Inspector} from '../src/moldloft/static/inspector.js';
import {Palette} from '../src/moldloft/static/palette.js';
import {project} from '../src/moldloft/static/layout.js';

const note = {source_note_id:'n-z', relation:'relates', target_type:'note', target_id:'n-a'};
const ticket = {blocker_id:10, blocked_id:2};
const review = {state:'disputed', rationale:'Not for 新站点', source_version:1,
  target_version:3, reviewed_at:'2026-01-01T01:02:03Z', stale:true};
const fixture = () => ({
  id:'my.graph', revision:7,
  notes:[{id:'n-z', title:'Existing stations', body:'Sample', version:2}, {id:'n-a', title:'New stations', version:3}],
  tickets:[{id:10,title:'Measure',version:1}, {id:2,title:'Publish',version:3}],
  note_links:[{...note,seen_text:'digest',review}], edges:[{...ticket, review}],
});

class Node extends EventTarget {
  children = [];
  dataset = {};
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  get childElementCount() { return this.children.length; }
  get options() { return this.children; }
  setAttribute(key, value) { this[key] = value; }
  showModal() { this.open = true; }
  focus() {}
  close() { this.open = false; }
  querySelector(key) { return this[key] ??= new Node(); }
}

test('the stored direction and only the identifying keys reach the review endpoint', () => {
  const graph = fixture();
  const inspected = relationship(graph, note);
  assert.deepEqual(inspected.link, note);
  assert.equal(inspected.source.id, 'n-z');
  assert.equal(inspected.target.id, 'n-a');
  assert.equal(judgmentLabel(inspected.review), '需复核 · 存疑');
  assert.deepEqual(relationship(graph, graph.edges[0]).link, ticket);
  assert.throws(() => relationship(graph, {source_note_id:'n-a', relation:'relates', target_type:'note', target_id:'n-z'}));
  assert.throws(() => relationship(graph, {via:'n-a'}));
});

test('single real edges support click and keyboard, bundles and virtual paths retain navigation', () => {
  const calls = [];
  const actions = {reviewRelationship: row => calls.push(row), pickNode: (...args) => calls.push(args)};
  const follow = (type, items, options, key) => {
    const group = new Node();
    bindEdge(group, type, items, 'label', actions, options);
    group.dispatchEvent(key ? Object.assign(new Event('keydown'), {key}) : new Event('click'));
    return calls.pop();
  };
  assert.equal(follow('relates', [note], {}, 'Enter'), note);
  assert.equal(follow('requires', [ticket], {}, ' '), ticket);
  assert.equal(follow('relates', [note], {}), note);
  assert.deepEqual(follow('via_challenges', [{via:'n-argument'}], {}, ' '), ['note','n-argument']);
  assert.deepEqual(follow('requires', [ticket, {blocker_id:11,blocked_id:2}], {}), ['ticket',2]);
  assert.deepEqual(follow('relates', [note], {preview:'p'}), ['note','n-z']);
  assert.deepEqual(follow('relates', [{...note,_proposal:'added'}], {}), ['note','n-z']);
  assert.deepEqual(follow('requires', [ticket], {connect:{id:3}}), ['ticket',2]);
});

test('inspector opens each real relationship from either end, excluding containment and review hints', t => {
  globalThis.document = {createElement: () => new Node(), createElementNS: () => new Node()};
  t.after(() => { delete globalThis.document; });
  const graph = fixture();
  graph.tickets.push({id:11, parent_id:10});
  graph.tickets[1].review_notes = ['n-z'];
  graph.notes[1].challenge_reviews = {'n-z':review.reviewed_at};
  const challenge = {...note, relation:'challenges'};
  const verification = {...note, relation:'tested_by', target_type:'ticket', target_id:2};
  graph.note_links.push(challenge, verification);
  function reviews(type, id) {
    const clicked = [];
    const inspector = Object.assign(Object.create(Inspector.prototype), {
      target:{type,id}, store:{graph}, fields:{hidden:true}, draft:{values:{}},
      actions:{reviewRelationship: record => clicked.push(record)}, relations:new Node(),
      reviewInputs:new Node(), jumps:new Node(), anchorJump:new Node(),
    });
    inspector.renderRelations();
    for (const list of inspector.relations.children) for (const item of list.children) {
      for (const child of item.children) if (child.className?.includes('judge-link')) {
        child.dispatchEvent(new Event('click'));
        const saved = clicked.at(-1).review;
        assert.equal(child.textContent, saved ? '需复核 · 存疑' : '默认认可');
        assert.ok(child['aria-label'].endsWith(child.textContent));
        assert.equal(child.children.length, saved ? 1 : 0);
        if (saved) assert.equal(child.children[0]['aria-hidden'], true);
      }
    }
    return clicked;
  }
  assert.deepEqual(reviews('note','n-z'),graph.note_links);
  assert.deepEqual(reviews('note','n-a'),[graph.note_links[0],challenge]);
  assert.deepEqual(reviews('ticket',10),[graph.edges[0]]);
  assert.deepEqual(reviews('ticket',2),[graph.edges[0],verification]);
});

test('footer checks visible links inside bundles without changing ordinary palette search', t => {
  const doc = new Node();
  globalThis.document = Object.assign(doc, {createElement: () => new Node(), getElementById: id => doc.querySelector(id)});
  t.after(() => { delete globalThis.document; });
  const graph = fixture();
  graph.edges[0].review = {...review, state:'accepted'};
  const reversed = {...note, source_note_id:'n-a', target_id:'n-z', review:{state:'rejected'}};
  graph.note_links.push(reversed, {...note, relation:'supports', review:{state:'accepted'}},
    {...note, relation:'challenges'});
  const store = {graph, graphs:[], view:{}};
  const clicked = [];
  const palette = new Palette(store, {run: fn => fn(), reviewRelationship: row => clicked.push(row)});
  palette.list.querySelectorAll = () => palette.list.children;
  palette.query.removeAttribute = name => delete palette.query[name];
  const layout = project(graph);
  palette.updateRelationships(layout);
  assert.equal(palette.check.textContent, '3 条关系待核对');
  palette.check.onclick();
  assert.equal(palette.rows.length, 3);
  assert.ok(palette.rows.some(row => row.title === 'Measure → Publish' && row.detail.includes('需复核')));
  palette.query.value = '不认可';
  palette.search();
  assert.deepEqual(palette.rows.map(row => row.title), ['New stations → Existing stations']);
  palette.choose(0);
  assert.deepEqual(clicked, [reversed]);
  palette.open();
  assert.ok(palette.rows.some(row => row.title === '新建工单'));
  palette.dialog.close();
  palette.updateRelationships(project(graph, new Set(), {types:new Set(['supports'])}));
  assert.equal(palette.check.hidden, true);
  store.preview = {};
  palette.updateRelationships(layout);
  assert.equal(palette.check.hidden, true);
  store.preview = null;
  store.view.connect = {id:10};
  palette.updateRelationships(layout);
  assert.equal(palette.check.hidden, true);
});

function setup(t) {
  const doc = new Node();
  const original = globalThis.fetch;
  globalThis.document = {createElement: () => new Node(), getElementById: id => doc.querySelector(id)};
  t.after(() => { delete globalThis.document; globalThis.fetch = original; });
  const requests = [], refreshes = [];
  const store = {graph:fixture(), refresh: async id => refreshes.push(id)};
  const actions = {run: fn => fn(), guard: fn => fn()};
  const editor = new RelationshipDialog(store, actions);
  const server = (status, data = {}) => {
    globalThis.fetch = async (url, {method,body}) => {
      requests.push({url,method,body:body && JSON.parse(body)});
      return {ok:status===200,status,json:async()=>data};
    };
  };
  server(200);
  return {store,editor,actions,requests,refreshes,server};
}

test('implicit acceptance stays unwritten until save, after the inspector and IME finish', async t => {
  const {store,editor,actions,requests,refreshes} = setup(t);
  delete store.graph.note_links[0].review;
  actions.guard = async () => { throw new Error('item save failed'); };
  await assert.rejects(editor.open(note), /item save failed/);
  assert.ok(!editor.dialog.open);
  actions.guard = fn => { store.graph.revision++; return fn(); };
  await editor.open(note);
  assert.equal(editor.state.value,'accepted');
  assert.equal(judgmentLabel(editor.current.review),'默认认可');
  assert.ok(editor.context.children.some(node => node.textContent === '默认认可 · 尚未单独评议'));
  assert.equal(editor.clear.hidden,true);
  assert.equal(editor.unsaved,false);
  assert.equal(editor.canLeave(),true);
  editor.dialog.close();
  assert.equal(requests.length,0);
  assert.equal(store.graph.note_links[0].review,undefined);
  actions.guard = fn => fn();
  await editor.open(note);
  editor.rationale.oncompositionstart();
  editor.rationale.value = 'a';
  await editor.save(false);
  editor.rationale.oncompositionend();
  editor.rationale.value = '值'.repeat(1001);
  await editor.save(false);
  assert.equal(requests.length,0);
  editor.rationale.value = '保留 original';
  await editor.save(false);
  assert.deepEqual(requests,[{url:'/api/graphs/my.graph/relationship-review',method:'POST',
    body:{link:note,revision:8,state:'accepted',rationale:'保留 original'}}]);
  assert.deepEqual(refreshes,['my.graph']);
  assert.equal(editor.dialog.open,false);

  await editor.open(note);
  await editor.save(false);
  assert.deepEqual(requests[1].body,{link:note,revision:8,state:'accepted',rationale:''});
  for (const state of ['disputed','rejected']) {
    store.graph.note_links[0].review = {...review,state};
    await editor.open(note);
    assert.equal(editor.state.value,state);
    assert.equal(editor.unsaved,false);
    assert.equal(editor.clear.hidden,false);
    editor.dialog.close();
  }
});

test('the upgrade warning follows the inspected schema on open and recheck', async t => {
  const {store,editor,server} = setup(t);
  delete store.graph.note_links[0].review;
  delete store.graph.edges[0].review;
  const notice = editor.dialog.querySelector('[data-upgrade]');
  await editor.open(note);
  assert.equal(notice.hidden,false);
  editor.dialog.close();
  store.graph.schema_version = 3;
  await editor.open(note);
  assert.equal(notice.hidden,false);
  server(409);
  editor.state.value = 'disputed';
  await editor.save(false);
  store.graph.schema_version = 4;
  await editor.reload();
  assert.equal(notice.hidden,true);
  editor.dialog.close();
  await editor.open(ticket);
  assert.equal(notice.hidden,true);
});

test('a conflict keeps the inspected revision and both draft fields, clearing is explicit', async t => {
  const {store,editor,server,requests} = setup(t);
  await editor.open(ticket);
  assert.equal(editor.state.value,review.state);
  assert.equal(editor.rationale.value,review.rationale);
  assert.equal(editor.clear.hidden,false);
  store.graph.revision++;
  editor.state.value = 'rejected';
  editor.rationale.value = '尚未复现';
  server(409);
  await editor.save(false);
  assert.equal(requests[0].body.revision,7);
  assert.equal(editor.dialog.open,true);
  assert.equal(editor.state.value,'rejected');
  assert.equal(editor.rationale.value,'尚未复现');
  assert.equal(editor.current.revision,7);
  assert.match(editor.error.textContent,/未保存/);
  assert.ok(editor.unsaved);
  globalThis.confirm = message => { assert.match(message,/默认认可/); return false; };
  t.after(() => { delete globalThis.confirm; });
  editor.clear.onclick();
  assert.equal(requests.length,1);
  assert.equal(editor.recheck.hidden,false);
  await editor.save(false);
  assert.equal(requests.length,1);
  store.graph.edges[0].review = {...review,state:'accepted',rationale:'另一人的理由'};
  await editor.reload();
  assert.equal(editor.current.revision,8);
  assert.equal(editor.recheck.hidden,true);
  assert.ok(editor.context.children.some(child => child.textContent === '另一人的理由'));
  assert.equal(editor.rationale.value,'尚未复现');
  assert.equal(editor.state.value,'rejected');
  assert.equal(requests.length,1);
  server(200);
  await editor.save(true);
  assert.deepEqual(requests[1].body,{revision:8,link:ticket,state:null,rationale:''});
});

test('a removed relationship cannot be recreated by a conflicting draft', async t => {
  const {store,editor,server,requests} = setup(t);
  await editor.open(note);
  editor.rationale.value = 'check again';
  server(409);
  await editor.save(false);
  store.graph.note_links = [];
  await editor.reload();
  await editor.save(false);
  assert.equal(requests.length,1);
  assert.equal(editor.rationale.value,'check again');
  assert.equal(editor.dialog.open,true);
  assert.match(editor.error.textContent,/已不存在/);
  editor.dialog.close();
  await editor.open(ticket);
  assert.equal(editor.error.textContent,'');
  assert.equal(editor.submit.hidden,false);
});

function editing(store, actions, target) {
  const inspector = Object.assign(Object.create(Inspector.prototype), {
    store, actions, target, root:new Node(), anchorSection:new Node(), syncControls() {},
  });
  inspector.build();
  inspector.fields.hidden = false;
  inspector.renderRelations();
  inspector.renderQuick();
  return inspector;
}

test('an earlier text save and a later state choice cannot advance a pending link removal', async t => {
  const {store,actions,server,requests} = setup(t);
  Object.assign(store.graph.notes[0], {kind:'claim',state:'proposed'});
  delete store.graph.note_links[0].review;
  const inspector = editing(store, actions, {type:'note', id:'n-z'});
  const {draft} = inspector;
  server(200,{revision:9,versions:{'note:n-z':3}});
  draft.set('title','Edited');
  const saving = draft.flush();
  inspector.setLinks([]);
  store.graph.revision = 9;
  store.graph.notes[0].version = 3;
  store.graph.note_links[0].review = review;
  inspector.stateRevision = 9;
  draft.set('state','supported');
  await saving;
  assert.equal(requests[0].body.revision,undefined);
  server(409,{current:9});
  await assert.rejects(draft.flush(),{status:409});
  assert.deepEqual(requests[1].body,{version:3,revision:7,fields:{links:[],state:'supported'}});
  assert.equal(draft.state,'conflict');
  assert.ok(inspector.conflict.children.some(row => row.textContent?.includes(review.rationale)));
  inspector.conflict.children.at(-1).children.at(-1).dispatchEvent(new Event('click'));
  assert.equal(draft.values.state,'proposed');
  assert.deepEqual(draft.patch,{links:[]});
  assert.equal(requests.length,2);
  await assert.rejects(draft.flush(),{status:409});
  assert.equal(requests[2].body.revision,9);
});

test('deleting a note and removing a reviewed dependency both use the inspected revision', async t => {
  const {store,actions,requests} = setup(t);
  const warnings = [];
  globalThis.confirm = message => { warnings.push(message); return true; };
  t.after(() => { delete globalThis.confirm; });
  let pending;
  actions.run = fn => { pending = fn(); };
  actions.select = () => {};
  const source = editing(store, actions, {type:'note',id:'n-z'});
  source.quick.children.find(row => row.textContent === '删除').dispatchEvent(new Event('click'));
  await pending;
  assert.equal(requests[0].url,'/api/graphs/my.graph/notes/n-z?revision=7');
  assert.equal(requests[0].method,'DELETE');
  const dependency = editing(store, actions, {type:'ticket',id:10});
  actions.guard = fn => { store.graph = {...store.graph, revision:8}; return fn(); };
  let removed;
  store.mutate = (ops, graph) => { removed = graph.revision; };
  dependency.relations.children.flatMap(node => node.children).flatMap(row => row.children)
    .find(child => child.textContent === '移除').dispatchEvent(new Event('click'));
  await pending;
  assert.equal(removed,7);
  assert.equal(warnings.length,2);
  for (const message of warnings) assert.match(message,/判断和理由/);
});
