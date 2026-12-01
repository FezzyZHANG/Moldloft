import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {AnchorPanel} from '../src/moldloft/static/anchors.js';

class Element extends EventTarget {
  children = [];
  value = '';
  get valueAsNumber() { return Number(this.value); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(key, value) { this[key] = value; }
  querySelectorAll() { return []; }
}

test('suggestion chips open a prefilled file dialog and only submit pins the target', async t => {
  const nodes = new Map();
  const control = name => {
    if (!nodes.has(name)) nodes.set(name, new Element());
    return nodes.get(name);
  };
  globalThis.document = {getElementById: control, createElement: () => new Element()};
  t.after(() => { delete globalThis.document; });
  const form = control('form');
  form.elements = {namedItem: control};
  form.querySelector = control;
  form.reset = () => { control('ref').value = 'HEAD'; control('kind').value = 'file'; };
  const dialog = control('anchor-dialog');
  dialog.querySelector = control;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const run = fn => fn();
  const target = {type: 'ticket', id: 1};
  const graph = {id: 'demo', repos: [], tickets: [{id: 1}], anchors: []};
  const mutations = [];
  const store = {graph, selection: target, mutate: ops => mutations.push(...ops), refresh() {}, verifyTarget() {}};
  const oldRef = 'e6d6e34c0f0f05f9a19d61a9a9bc5e1b14cb45fe';
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'GET');
    if (url === '/api/git/docs/refs') return Response.json({head: 'abc123', branches: [], commits: []});
    assert.equal(url, '/api/graphs/demo/anchor-suggestions?target=1');
    return Response.json({suggestions: [
      {repo: 'docs', path: 'guide.md', start_line: 2, end_line: 4},
      {repo: 'docs', ref: oldRef, path: 'archive.md', start_line: 3, end_line: 3},
    ]});
  });
  const section = new Element();
  const panel = new AnchorPanel(store, {run, guard: run}, section);
  panel.render(target);
  assert.equal(request.mock.callCount(), 0);
  graph.repos = ['app', 'docs'];
  panel.render(target);
  await setImmediate();
  const [current, historical] = section.children.at(-1).children;
  assert.equal(current.textContent, '+ docs:guide.md:2-4');
  assert.equal(historical.textContent, `+ docs:archive.md:3 · 历史提交 ${oldRef.slice(0, 12)}`);
  for (const [chip, ref, path, start, end] of [
    [historical, oldRef, 'archive.md', 3, 3],
    [current, 'HEAD', 'guide.md', 2, 4],
  ]) {
    const count = mutations.length;
    chip.dispatchEvent(new Event('click'));
    await setImmediate();
    assert.equal(dialog.open, true);
    const fields = ['repo', 'kind', 'ref', 'path', 'start_line', 'end_line'];
    assert.deepEqual(fields.map(name => control(name).value), ['docs', 'file', ref, path, start, end]);
    assert.equal(mutations.length, count);
    form.dispatchEvent(new Event('submit'));
    await setImmediate();
    assert.deepEqual(mutations.slice(count), [{op: 'anchor_add', target_type: 'ticket', target_id: 1,
      anchor: {repo: 'docs', kind: 'file', ref, path, start_line: start, end_line: end, symbol: '', claim: ''}}]);
    assert.equal(dialog.open, false);
  }
});
