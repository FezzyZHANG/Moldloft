import assert from 'node:assert/strict';
import test from 'node:test';
import {readMode} from '../src/moldloft/static/shell.js';
import {groupProgress, Sidebar} from '../src/moldloft/static/sidebar.js';
import {columns} from '../src/moldloft/static/atlas.js';
import {Motion} from '../src/moldloft/static/motion.js';
import {followPointer} from '../src/moldloft/static/parallax.js';
import {graphPose, projectPlane, projectPoint} from '../src/moldloft/static/camera.js';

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

test('finite perspective magnifies lifted faces and tends to parallel projection at infinity', () => {
  const size = {w:900,h:600}, camera = {x:-35, y:220, k:.85};
  const near = graphPose(.85,.4,size);
  const far = graphPose(.85,.4,size,1e12);
  const parallel = graphPose(.85,.4,size,Infinity);
  const low = projectPlane(near,camera,2), high = projectPlane(near,camera,20);
  assert.ok(high.scale > low.scale && low.scale > 1);
  assert.equal(projectPlane(near,camera,0).scale,1);
  assert.equal(projectPlane(parallel,camera,20).scale,1);
  for (const pose of [near,far,parallel]) {
    const face = projectPlane(pose,camera,20);
    const [x,y] = projectPoint(pose,camera.x+360*camera.k+pose.grid[0],camera.y+100*camera.k+pose.grid[1],20*camera.k);
    assert.ok(Math.abs(x - (camera.x + (360*face.scale + face.x)*camera.k)) < 1e-8);
    assert.ok(Math.abs(y - (camera.y + (100*face.scale + face.y)*camera.k)) < 1e-8);
  }
  const a = projectPoint(far,300,600,20), b = projectPoint(parallel,300,600,20);
  assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1]) < 1e-7);
});

test('the scene coalesces input, handles first-load races and releases all pending work', async t => {
  const globals = ['document','window','requestAnimationFrame','cancelAnimationFrame','ResizeObserver','setTimeout','clearTimeout'];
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
  const {dispose} = followPointer(surface,(x,y) => poses.push([x,y]));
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

  const pending = new Map();
  globalThis.setTimeout = fn => { pending.set(++id,fn); return id; };
  globalThis.clearTimeout = key => pending.delete(key);
  const motion = Object.assign(Object.create(Motion.prototype), {
    checkbox:{checked:true}, canvas:{stage:surface, look:(x,y) => poses.push([x,y])},
  });
  motion.show('graph');
  aim(200);
  motion.show(null);
  motion.show('graph');
  aim(0);
  await new Promise(setImmediate);
  assert.equal(frames.size,0);
  assert.equal(pending.size,1);
  pending.get(id)();
  pending.clear();
  assert.equal(frames.size,1);
  const first = frames.get(id);
  frames.delete(id);
  first(150);
  assert.ok(poses.at(-1)[0] < 0, 'only the latest scene should replay the pending pointer');
  motion.show(null);
  assert.equal(frames.size,0);
  motion.show('graph');
  aim(200);
  assert.equal(pending.size,1, 'a warm enable must not miss the first event');
  motion.show(null);
  assert.equal(pending.size,0);
  assert.equal(frames.size,0);
  assert.equal(observing,false);
  assert.deepEqual(poses.at(-1),[0,0]);
});
