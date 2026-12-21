import assert from 'node:assert/strict';
import test from 'node:test';
import {readMode} from '../src/moldloft/static/shell.js';
import {groupProgress, Sidebar} from '../src/moldloft/static/sidebar.js';
import {columns} from '../src/moldloft/static/atlas.js';
import {Motion} from '../src/moldloft/static/motion.js';
import {followPointer} from '../src/moldloft/static/parallax.js';
import {graphPose, gridDepth, markDepth} from '../src/moldloft/static/camera.js';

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

test('group progress includes children and closed tickets, only done adds to the numerator', () => {
  const counts = groupProgress([
    {id:1, group_name:'Async', status:'closed'},
    {id:2, group_name:'Async', status:'done', parent_id:1},
    {id:3, group_name:'Async', status:'in_progress'},
    {id:4, group_name:'', status:'open'},
  ]);
  assert.deepEqual(counts.get('Async'), {done:1, total:3});
  assert.deepEqual(counts.get(''), {done:0, total:1});
});

test('changing selection reuses index rows until revealing the target changes their contents', t => {
  const original = globalThis.document;
  globalThis.document = {querySelectorAll: () => []};
  t.after(() => original ? globalThis.document = original : delete globalThis.document);
  let draws = 0;
  const store = {graph:{id:'g',revision:1}, view:{mode:'graph', types:new Set(['requires'])}, collapsed:new Set(['t:2'])};
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    store, renderProposals() {}, renderIndex() { draws++; },
  });
  sidebar.renderItems('open');
  sidebar.renderItems('selection');
  assert.equal(draws, 1);
  store.collapsed.clear();
  sidebar.renderItems('selection');
  store.view.search = 'query';
  sidebar.renderItems('selection');
  store.view.types.clear();
  sidebar.renderItems('selection');
  assert.equal(draws, 4);
  sidebar.renderItems('snapshot');
  assert.equal(draws, 5);
});

test('entering table mode marks and reveals both rows even without a new selection', t => {
  const globals = {document:globalThis.document, CSS:globalThis.CSS};
  t.after(() => {
    for (const [name, value] of Object.entries(globals)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  const rows = [0, 1].map(() => ({
    setAttribute(name, value) { this[name] = value; },
    scrollIntoView({block}) { this.block = block; },
  }));
  globalThis.CSS = {escape:key => key};
  globalThis.document = {querySelectorAll: selectors => {
    assert.equal(selectors, '.nav-scroll, #list-view');
    return rows.map(row => ({querySelector: selector => selector === '[data-item="ticket:2"]' ? row : null}));
  }};
  const store = {graph:{id:'g',revision:1}, view:{mode:'list', types:new Set()}, collapsed:new Set(),
    selection:{type:'ticket',id:2}};
  const sidebar = Object.assign(Object.create(Sidebar.prototype), {
    store, mode:'graph', renderProposals() {}, renderIndex() {},
  });
  sidebar.renderItems('view');
  for (const row of rows) {
    assert.equal(row['aria-current'], 'true');
    assert.equal(row.block, 'center');
  }
});

test('motion follows the system by default and a reversible local override takes precedence', t => {
  const checkbox = {focus() {}}, reset = {}, hint = {}, system = {matches: true};
  const controls = {'motion-toggle': checkbox, 'motion-reset': reset, 'motion-status': hint};
  const saved = new Map(), dataset = {};
  const browser = {
    document: {getElementById: id => controls[id], documentElement: {dataset}},
    matchMedia: () => system,
    localStorage: {
      getItem: key => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
      removeItem: key => saved.delete(key),
    },
  };
  for (const [name, value] of Object.entries(browser)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true});
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const canvas = {setMotionEnabled(on) { this.enabled = on; }};
  function check(enabled, automatic) {
    assert.ok(!checkbox.disabled);
    assert.equal(checkbox.checked, enabled);
    assert.equal(canvas.enabled, enabled);
    assert.equal(dataset.motion, enabled ? 'on' : 'off');
    assert.equal(reset.hidden, automatic);
  }
  new Motion({}, canvas);
  check(false, true);
  checkbox.checked = true;
  checkbox.onchange();
  check(true, false);
  assert.equal(saved.get('moldloft.motion.v1'), 'on');
  new Motion({}, canvas);
  check(true, false);
  reset.onclick({stopPropagation() {}});
  check(false, true);
  assert.equal(saved.size, 0);
  system.matches = false;
  system.onchange();
  check(true, true);
  checkbox.checked = false;
  checkbox.onchange();
  new Motion({}, canvas);
  check(false, false);
  system.matches = true;
  system.onchange();
  system.matches = false;
  system.onchange();
  check(false, false);
  localStorage.getItem = localStorage.setItem = () => { throw Error('storage disabled'); };
  system.matches = true;
  new Motion({}, canvas);
  check(false, true);
  checkbox.checked = true;
  checkbox.onchange();
  check(true, false);
});

test('one oblique projection displaces all graph planes in proportion to depth', () => {
  const center = graphPose(0, 0);
  assert.deepEqual(center, {u:0,v:0,grid:[0,0],mark:[0,0],slope:[.38,.48]});
  for (const u of [-1, 0, .5, 1]) for (const v of [-1, .2, 1]) {
    const {grid, mark, slope} = graphPose(u, v);
    for (const i of [0, 1]) {
      assert.ok(Math.abs((slope[i] - center.slope[i]) - grid[i] / gridDepth) < 1e-6);
      assert.ok(Math.abs(mark[i]/markDepth - grid[i]/gridDepth) < 1e-6);
      assert.ok(slope[i] > 0 && slope[i] < .6);
    }
  }
});

test('the scene coalesces input, handles first-load races and releases all pending work', async t => {
  const globals = ['document','window','requestAnimationFrame','cancelAnimationFrame','ResizeObserver'];
  const original = globals.map(name => globalThis[name]);
  t.after(() => globals.forEach((key,i) => {
    if (original[i] === undefined) delete globalThis[key];
    else globalThis[key] = original[i];
  }));
  const frames = new Map(), poses = [];
  let id = 0, invalidate, observing = false, reads = 0;
  globalThis.ResizeObserver = class {
    constructor(fn) { invalidate = fn; }
    observe() { observing = true; }
    disconnect() { observing = false; }
  };
  globalThis.document = new EventTarget();
  globalThis.window = new EventTarget();
  globalThis.requestAnimationFrame = callback => { frames.set(++id,callback); return id; };
  globalThis.cancelAnimationFrame = n => frames.delete(n);
  const surface = new EventTarget();
  surface.getBoundingClientRect = () => {
    reads++;
    return {left:0, top:0, width:200, height:100};
  };
  const dispose = followPointer(surface,(x,y) => poses.push([x,y]));
  const aim = x => surface.dispatchEvent(Object.assign(new Event('pointermove'),
    {clientX:x, clientY:50, pointerType:'mouse'}));
  for (const pointer of [{pointerType:'mouse', buttons:1}, {pointerType:'touch'}, {pointerType:'pen'}]) {
    surface.dispatchEvent(Object.assign(new Event('pointermove'), {clientX:0, clientY:50}, pointer));
  }
  assert.equal(frames.size,0);
  aim(0);
  aim(200);
  assert.equal(reads,1);
  assert.ok(observing);
  invalidate();
  aim(200);
  assert.equal(reads,2);
  assert.equal(frames.size,1);
  const callback = frames.get(id);
  frames.delete(id);
  callback(100);
  assert.ok(poses[0][0] > 0);
  assert.equal(poses[0][1],0);
  assert.equal(frames.size,1);
  dispose();
  assert.equal(observing,false);
  aim(0);
  assert.equal(frames.size,0);
  assert.deepEqual(poses.at(-1),[0,0]);

  const motion = Object.assign(Object.create(Motion.prototype), {
    checkbox:{checked:true}, canvas:{frame:surface, look:(x,y) => poses.push([x,y])},
  });
  motion.show('graph');
  aim(200);
  motion.show(null);
  motion.show('graph');
  aim(0);
  await new Promise(setImmediate);
  assert.equal(frames.size,1);
  const first = frames.get(id);
  frames.delete(id);
  first(150);
  assert.ok(poses.at(-1)[0] < 0, 'only the latest scene should replay the pending pointer');
  motion.show(null);
  assert.equal(frames.size,0);
  motion.show('graph');
  aim(200);
  assert.equal(frames.size,1, 'a warm enable must not miss the first event');
  motion.show(null);
  assert.equal(frames.size,0);
  assert.equal(observing,false);
  assert.deepEqual(poses.at(-1),[0,0]);
});
