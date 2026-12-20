import assert from 'node:assert/strict';
import test from 'node:test';
import {AttentionSaver, ItemDraft} from '../src/moldloft/static/draft.js';
import {Inspector} from '../src/moldloft/static/inspector.js';
import {Review} from '../src/moldloft/static/review.js';

class Node extends EventTarget {
  children = [];
  dataset = {};
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this[key] = value; }
  get childElementCount() { return this.children.length; }
  querySelectorAll() { return []; }
}

function withDocument(t) {
  globalThis.document = {createElement: () => new Node()};
  t.after(() => { delete globalThis.document; });
}

test('the reader keeps Markdown in place across unrelated snapshots and links to the parent', t => {
  withDocument(t);
  const item = {title: 'Test', description: 'See n-proof', tech_notes: '**Details**', version: 3,
    parent_id: 1, priority: 'high', status: 'open', group_name: 'Release'};
  const followed = [];
  const inspector = Object.assign(Object.create(Inspector.prototype), {
    target: {type: 'ticket', id: 2}, draft: {base: item}, readHeader: new Node(), readBody: new Node(),
    store: {graph: {tickets: [{id: 1, title: 'Project'}]}}, actions: {reference: ref => followed.push(ref)},
  });
  inspector.renderReading();
  const [description, tech] = inspector.readBody.children;
  inspector.readHeader.children.at(-1).dispatchEvent(new Event('click'));
  description.children[0].children.find(node => node.type === 'button').dispatchEvent(new Event('click'));
  assert.deepEqual(followed, ['#1', 'n-proof']);
  assert.equal(tech.childElementCount, 1);
  tech.open = true;
  tech.dispatchEvent(new Event('toggle'));
  assert.equal(tech.childElementCount, 2);
  inspector.draft.base = {...item, revision: 7};
  inspector.renderReading();
  assert.equal(inspector.readBody.children[1], tech);
  inspector.draft.base = {...item, version: 4, title: 'New title'};
  inspector.renderReading();
  assert.equal(inspector.readHeader.children[0].textContent, 'New title');
  assert.equal(inspector.readHeader.dataset.series, 'TICKET   /   V4');
});

test('long summaries follow the navigation strip and stay distinct from the note body', t => {
  withDocument(t);
  const item = {title:'Choice', kind:'question', state:'open', body:'Follow up', summary:'Context', version:2};
  const inspector = Object.assign(Object.create(Inspector.prototype), {
    target:{type:'note', id:'n-choice'}, draft:{base:item}, identity:new Node(), actions:{},
    readHeader:new Node(), readBody:new Node(),
  });
  inspector.renderReading();
  assert.equal(inspector.readHeader.dataset.series, 'QUESTION   /   V2');
  assert.equal(inspector.readHeader.children.length, 2);
  assert.equal(inspector.readBody.children[0].textContent, 'Context');
  assert.equal(inspector.readBody.children.length, 2);
  inspector.draft.base = {...item, version:3, summary:item.body};
  inspector.renderReading();
  assert.equal(inspector.readBody.children.length, 1);
});

test('switching back to reading waits for composition and keeps a failed editor open until retry', async () => {
  let fail = true;
  const draft = new ItemDraft(async (base, patch) => {
    if (fail) throw new Error('offline');
    return {...base, ...patch, version: 2};
  }, undefined, ['body']);
  draft.load({body: 'A', version: 1});
  const saver = new AttentionSaver(draft, () => true);
  const inspector = Object.assign(Object.create(Inspector.prototype), {
    draft, saver, actions: {run: action => action()}, root: {scrollTop: 0}, readOffset: 84,
    fields: {hidden: false}, setEditing(editing) { this.fields.hidden = !editing; },
  });
  saver.compositionStart();
  draft.set('body', 'a');
  const switching = inspector.toggleEditor();
  await Promise.resolve();
  assert.equal(inspector.fields.hidden, false);
  draft.set('body', '案');
  saver.compositionEnd();
  await assert.rejects(switching, /offline/);
  assert.equal(inspector.fields.hidden, false);
  assert.equal(draft.values.body, '案');
  fail = false;
  await inspector.toggleEditor();
  assert.equal(inspector.fields.hidden, true);
  assert.equal(inspector.root.scrollTop, 84);
  assert.equal(draft.base.body, '案');
});

test('a review shows the operation target immediately and builds multiline details only on demand', t => {
  withDocument(t);
  const container = new Node();
  const changes = [{entity: 'edges', action: 'create', id: [1, 2], fields: {}},
    {entity: 'tickets', action: 'update', id: 2, fields: {description: {diff: '-old\n+new\n'}}}];
  Review.prototype.renderChangeList(container, changes);
  const [edge, ticket] = container.children;
  assert.match(edge.children[0].textContent, /1 → 2/);
  assert.match(ticket.children[0].textContent, /#2/);
  assert.equal(ticket.childElementCount, 1);
  ticket.open = true;
  ticket.dispatchEvent(new Event('toggle'));
  ticket.dispatchEvent(new Event('toggle'));
  assert.equal(ticket.childElementCount, 2);
  assert.deepEqual(ticket.children[1].children[1].children.map(row => row.textContent), ['-old', '+new']);
});
