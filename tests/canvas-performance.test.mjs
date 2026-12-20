import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import test from 'node:test';
import {cameraDelta, CameraMotion, detailAt, fitCamera, viewport} from '../src/moldloft/static/camera.js';
import {Canvas} from '../src/moldloft/static/canvas.js';
import {cachedLayout, geometryKey, packGeometry, unpackGeometry} from '../src/moldloft/static/layout-cache.js';
import {pendingSignature} from '../src/moldloft/static/store.js';

function globals(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable: true});
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
}

test('pan and pinch compose from the committed camera and land at the same screen point', () => {
  const from = {x: -90, y: 32, k: 0.2}, to = {x: 77, y: -15, k: 0.5};
  const d = cameraDelta(from, to);
  for (const [x, y] of [[0, 0], [320, 160], [-1200, 800]]) {
    assert.equal((from.x + x * from.k) * d.scale + d.x, to.x + x * to.k);
    assert.equal((from.y + y * from.k) * d.scale + d.y, to.y + y * to.k);
  }
});

test('fit and toolbar zoom use the center between floating controls', () => {
  const size = viewport(960, 660, 40, 80);
  const camera = fitCamera(size, {width: 1000, height: 1000});
  assert.deepEqual(camera, {x: 210, y: 40, k: .54});
  const canvas = {camera, size, movement: {update() {}}};
  Canvas.prototype.zoom.call(canvas, 1.2);
  assert.equal(camera.x + camera.k * 500, size.cx);
  assert.equal(camera.y + camera.k * 500, size.cy);
  assert.deepEqual(viewport(600, 400, NaN, NaN), viewport(600, 400, 24, 24));
});

test('resizing panes and wrapping controls preserve the world point at the visible center', t => {
  const observed = [];
  let resize, bottom = 70;
  globals(t, {
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe(node) { observed.push(node); }
    },
    getComputedStyle: () => ({getPropertyValue: name => name === '--canvas-top' ? '30px' : bottom + 'px'}),
  });
  const canvas = Object.assign(Object.create(Canvas.prototype), {
    frame: Object.assign(new EventTarget(), {clientWidth: 830, clientHeight: 744}), tools: {},
    svg: {setAttribute() {}}, size: viewport(1190, 744),
    manualCamera: true, movement: {update() {}}, camera: {x: 35, y: 9, k: .85},
  });
  const center = () => [(canvas.size.cx - canvas.camera.x) / canvas.camera.k,
    (canvas.size.cy - canvas.camera.y) / canvas.camera.k];
  canvas.bind();
  assert.deepEqual(observed, [canvas.frame, canvas.tools]);
  const before = center();
  resize();
  assert.deepEqual(center(), before);
  assert.equal(canvas.size.cy, 352);
  bottom = 110;
  resize();
  assert.deepEqual(center(), before);
  assert.equal(canvas.size.cy, 332);
});

test('detail changes once near each threshold and leaves tiny nodes readable on reveal', () => {
  assert.equal(detailAt(.1), 'map');
  assert.equal(detailAt(.23, 'map'), 'map');
  assert.equal(detailAt(.25, 'map'), 'index');
  assert.equal(detailAt(.23, 'index'), 'index');
  assert.equal(detailAt(.56, 'index'), 'index');
  assert.equal(detailAt(.59, 'index'), 'text');
  assert.equal(detailAt(.56, 'text'), 'text');
  const size = viewport(640, 540, 20, 60);
  const canvas = {
    size, positions: new Map([['t:1', {x: 100, y: 20, width: 200, height: 80}]]),
    revealKey: 't:1', camera: {x: 0, y: 0, k: .56}, svg: {dataset: {detail: 'index'}}, transform() {},
  };
  Canvas.prototype.revealSelected.call(canvas);
  assert.equal(canvas.revealKey, null);
  assert.equal(canvas.camera.k, .85);
  assert.equal(canvas.camera.x + canvas.camera.k * 200, size.cx);
  assert.equal(canvas.camera.y + canvas.camera.k * 60, size.cy);
});

test('disabling transitions during layout skips the pending intermediate scene', async t => {
  globals(t, {document: {hidden: false}});
  const calls = [];
  const canvas = Object.assign(Object.create(Canvas.prototype), {
    perspective: 'knowledge', size: viewport(640, 540), motionEnabled: true,
    layer: {animate() {}}, movement: {}, svg: {setAttribute() {}, dataset: {}},
    request: {perspective: 'engineering', projectView: view => view, projection: 'engineering'},
    layoutFor: view => Promise.resolve({view, children: []}),
    paint: layout => calls.push(layout.view), message() {},
    motion: {finish: () => calls.push('finish')},
  });
  const work = canvas.renderLatest();
  canvas.setMotionEnabled(false);
  await work;
  assert.deepEqual(calls, ['finish', 'engineering']);
  assert.equal(canvas.perspective, 'engineering');
});

test('the first background drag focuses the fixed viewport and keeps arrow navigation there', t => {
  globals(t, {ResizeObserver: class { observe() {} }});
  const calls = [];
  const frame = Object.assign(new EventTarget(), {
    closest: () => null, setPointerCapture() {}, focus: () => calls.push('frame'),
  });
  const svg = Object.assign(new EventTarget(), {focus: () => calls.push('svg')});
  const canvas = Object.assign(Object.create(Canvas.prototype), {
    frame, svg, gestures: {active: false}, beginPan() {}, pan: (x, y) => calls.push([x, y]),
  });
  canvas.bind();
  frame.dispatchEvent(Object.assign(new Event('pointerdown'), {pointerType: 'mouse', button: 0, pointerId: 1}));
  frame.dispatchEvent(Object.assign(new Event('keydown'), {key: 'ArrowRight'}));
  assert.deepEqual(calls, ['frame', [-32, 0]]);
});

test('a burst of motion updates schedules one frame, with no vector commits until release', t => {
  const frames = new Map();
  let index = 0, commits = 0;
  globals(t, {
    requestAnimationFrame(fn) { frames.set(index, fn); return index++; },
    cancelAnimationFrame(i) { frames.delete(i); },
  });
  const surface = {style: {}, classList: {add() {}, remove() {}}};
  const camera = {x: 1, y: 4, k: 1};
  const motion = new CameraMotion(surface, () => commits++);
  motion.begin(camera);
  for (let i = 0; i < 200; i++) {
    camera.x++;
    motion.update(camera);
  }
  assert.equal(frames.size, 1);
  assert.equal(commits, 0);
  frames.get(0)();
  frames.clear();
  assert.equal(surface.style.transform, 'translate3d(200px, 0px, 0) scale(1)');
  camera.y = 60;
  motion.update(camera);
  motion.finish();
  motion.finish();
  assert.equal(commits, 1);
  assert.equal(frames.size, 0);
  assert.equal(surface.style.transform, '');
});

test('highlighting touches adjacent cards and routes only', () => {
  const changes = [];
  const el = id => ({classList: {toggle: (name, value) => changes.push([id, name, value])}});
  const graph = {cards: new Map(['a', 'b', 'c', 'd'].map(id => [id, el(id)])),
    routes: new Map([['a', [{group: el('ab'), other: 'b'}]], ['c', [{group: el('cd'), other: 'd'}]]]),
    edgeLayer: el('layer')};
  Canvas.prototype.highlight.call(graph, 'a');
  assert.deepEqual(changes.map(([id]) => id), ['a', 'ab', 'b', 'layer']);
  Canvas.prototype.highlight.call(graph, 'a');
  assert.equal(changes.length, 4);
  Canvas.prototype.highlight.call(graph, null);
  assert.equal(changes.filter(([, , value]) => !value).length, 4);
});

test('persistent geometry contains only numbers and restores current IDs, routes and labels', async t => {
  globals(t, {crypto: webcrypto, requestIdleCallback: fn => fn(), localStorage: new Map()});
  let saved;
  localStorage.getItem = () => saved;
  localStorage.setItem = (_, v) => { saved = v; };
  const a = {id: 'secret-id-a', width: 10, height: 10, data: {title: 'private draft'}};
  const b = {...a, id: 'secret-id-b'};
  const link = {id: 'secret-link', sources: [a.id], targets: [b.id],
    labels: [{id: 'secret-label', text: 'sample', width: 20, height: 8}]};
  const projection = {id: 'root', children: [a, b], edges: [link]};
  const layout = {width: 80, height: 30, children: [{...b, x: 60, y: 5}, {...a, x: 5, y: 5}],
    edges: [{...link, labels: [{...link.labels[0], x: 25, y: 9}],
      sections: [{startPoint: {x: 15, y: 10}, bendPoints: [{x: 20, y: 10}], endPoint: {x: 60, y: 10}}]}]};
  const key = geometryKey(projection);
  await cachedLayout(projection, key, () => layout);
  assert.ok(!/secret|private|sample/.test(saved));
  const packed = packGeometry(projection, layout);
  assert.ok(packed.flat(Infinity).every(Number.isFinite));
  a.data.title = 'Edited';
  assert.equal(geometryKey(projection), key);
  const cached = await cachedLayout(projection, key, () => assert.fail('unexpected recomputation'));
  assert.equal(cached.children[0].x, 5);
  assert.equal(cached.edges[0].labels[0].text, 'sample');
  assert.equal(cached.edges[0].labels[0].x, 25);
  assert.deepEqual(cached.edges[0].sections[0].bendPoints, layout.edges[0].sections[0].bendPoints);
  assert.throws(() => unpackGeometry(projection, [1, 1, [], []]));
  saved = 'unreadable';
  assert.equal(await cachedLayout(projection, key, () => layout), layout);
  a.height++;
  assert.notEqual(geometryKey(projection), key);
});

test('SSE signature covers the complete pending set in server order, never a partial list', async t => {
  globals(t, {crypto: webcrypto});
  const rows = [{id: 'b'}, {id: 'a'}];
  const digest = createHash('sha256').update('ab').digest('hex');
  assert.equal(await pendingSignature({pending_proposals: 2}, rows), digest);
  assert.equal(await pendingSignature({pending_proposals: 3}, rows), null);
});
