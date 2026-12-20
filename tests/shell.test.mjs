import assert from 'node:assert/strict';
import test from 'node:test';
import {readMode} from '../src/moldloft/static/shell.js';
import {columns} from '../src/moldloft/static/atlas.js';
import {motionOn} from '../src/moldloft/static/motion.js';
import {followPointer} from '../src/moldloft/static/parallax.js';

test('a new visit opens the panorama, legacy deep links open the graph', () => {
  const read = search => readMode(new URLSearchParams(search));
  assert.equal(read(''), 'overview');
  for (const link of ['?graph=abc', '?view=knowledge', '?item=n-test', '?local=1&item=8']) {
    assert.equal(read(link), 'graph');
  }
  assert.equal(read('?graph=abc&mode=list'), 'list');
  assert.equal(read('?mode=overview&item=3'), 'overview');
  assert.equal(read('?mode=unknown&item=3'), 'graph');
});

test('atlas distinguishes closed work, does not reclassify notes and bounds dense lots', () => {
  const rows = ['open','closed','in_progress','done'].map(status => ({status}));
  assert.deepEqual(columns(rows), {step: 1, cells: ['open','done','closed','active']});
  assert.deepEqual(columns([{kind:'decision', state:'accepted'}]), {step: 1, cells: ['open']});
  const dense = columns(Array.from({length: 2049}, (_, i) => rows[i % rows.length]));
  assert.ok(dense.cells.length <= 36);
  assert.ok(dense.cells.length * dense.step >= 2049);
});

test('motion is an independent optional local preference', () => {
  assert.equal(motionOn({getItem: key => key === 'moldloft.motion.v1' ? 'off' : null}), false);
  assert.equal(motionOn({getItem() { throw Error('storage disabled'); }}), true);
});

test('the scene coalesces pointer input and has no callbacks or residual pose after disposal', t => {
  const globals = ['document','window','requestAnimationFrame','cancelAnimationFrame'];
  const original = globals.map(name => globalThis[name]);
  t.after(() => globals.forEach((key,i) => {
    if (original[i] === undefined) delete globalThis[key];
    else globalThis[key] = original[i];
  }));
  const frames = new Map(), poses = [];
  let id = 0;
  globalThis.document = new EventTarget();
  globalThis.window = new EventTarget();
  globalThis.requestAnimationFrame = callback => { frames.set(++id,callback); return id; };
  globalThis.cancelAnimationFrame = n => frames.delete(n);
  const surface = new EventTarget();
  surface.getBoundingClientRect = () => ({left:0, top:0, width:200, height:100});
  const dispose = followPointer(surface,(x,y) => poses.push([x,y]));
  const aim = x => surface.dispatchEvent(Object.assign(new Event('pointermove'),
    {clientX:x, clientY:50, pointerType:'mouse'}));
  aim(0);
  aim(200);
  assert.equal(frames.size,1);
  const callback = frames.get(id);
  frames.delete(id);
  callback(100);
  assert.ok(poses[0][0] > 0);
  assert.equal(poses[0][1],0);
  assert.equal(frames.size,1);
  dispose();
  aim(0);
  assert.equal(frames.size,0);
  assert.deepEqual(poses.at(-1),[0,0]);
});
