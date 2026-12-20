import assert from 'node:assert/strict';
import test from 'node:test';
import {inputReviews} from '../src/moldloft/static/input-review.js';

class Element extends EventTarget {
  children = [];
  open = false;
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(key, value) { this[key] = value; }
  get childElementCount() { return this.children.length; }
}

test('an open review panel outlives unrelated edits and closes when its own notes change', t => {
  globalThis.document = {createElement: () => new Element()};
  t.after(() => { delete globalThis.document; });
  const source = id => ({id, kind: 'evidence', state: 'recorded', title: id, summary: '', body: '', version: 1});
  const graph = {revision: 1, notes: [source('n-x'), source('n-y')]};
  const target = {id: 'n-c', version: 4, in_graph: true, open_challenges: ['n-x', 'n-y']};
  const reviewed = [];
  const review = (row, operation, from) => () => reviewed.push([row.version, operation, from.version]);
  const render = shown => inputReviews(graph, target, () => {}, review, shown);

  const first = render();
  const [x, y] = first.values();
  x.open = true;
  x.dispatchEvent(new Event('toggle'));
  const controls = x.children[1].children.at(-1);
  controls.children.at(-1).dispatchEvent(new Event('click'));
  assert.deepEqual(reviewed, [[4, {op: 'challenge_ack', note_id: 'n-c', source_note_id: 'n-x'}, 1]]);

  graph.revision += 1;
  graph.notes.push(source('n-z'));
  target.open_challenges = ['n-x', 'n-y', 'n-z'];
  const second = [...render(first).values()];
  assert.equal(second.length, 3);
  assert.equal(second[0], x);

  graph.notes[0].version = 2;
  const third = [...render(first).values()];
  assert.notEqual(third[0], x);
  assert.equal(third[1], y);
  target.version = 5;
  assert.ok([...render(first).values()].every(panel => panel !== x && panel !== y));
});
