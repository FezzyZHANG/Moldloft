import assert from 'node:assert/strict';
import test from 'node:test';
import {doubleTapDetector, PointerGestures, TOUCH_DEFAULTS} from '../src/moldloft/static/gestures.js';

function recorder(options) {
  const calls = [];
  const gestures = new PointerGestures({
    pan: (dx, dy) => calls.push(['pan', dx, dy]),
    zoom: (factor, x, y) => calls.push(['zoom', factor, x, y]),
    doubleTap: (x, y) => calls.push(['doubleTap', x, y]),
    dragStarted: () => calls.push(['dragStarted']),
  }, options);
  return {gestures, calls};
}

const sum = (calls, kind) => calls.filter(c => c[0] === kind)
  .reduce(([x, y], c) => [x + c[1], y + c[2]], [0, 0]);

test('defaults are explicit and overridable', () => {
  assert.deepEqual(TOUCH_DEFAULTS, {tapSlop: 8, doubleTapMs: 300, doubleTapSlop: 24});
  assert.equal(new PointerGestures({}, {tapSlop: 3}).options.tapSlop, 3);
  assert.throws(() => { TOUCH_DEFAULTS.tapSlop = 1; });
});

test('movement within the tap slop stays a tap', () => {
  const {gestures, calls} = recorder();
  gestures.down({id: 1, x: 10, y: 10, onItem: true});
  assert.equal(gestures.move({id: 1, x: 15, y: 14}), false);
  assert.equal(gestures.up({id: 1, x: 15, y: 14}), false);
  assert.deepEqual(calls, []);
  assert.equal(gestures.active, false);
});

test('a drag that starts on a card pans and reports the drag once', () => {
  const {gestures, calls} = recorder();
  gestures.down({id: 1, x: 0, y: 0, onItem: true});
  gestures.move({id: 1, x: 20, y: 0});
  gestures.move({id: 1, x: 30, y: -5});
  assert.equal(calls.filter(c => c[0] === 'dragStarted').length, 1);
  assert.deepEqual(sum(calls, 'pan'), [30, -5]);
  assert.equal(gestures.up({id: 1, x: 30, y: -5}), true);
});

test('pinch zooms by the span ratio around the midpoint and pans with it', () => {
  const {gestures, calls} = recorder();
  gestures.down({id: 1, x: 100, y: 100});
  gestures.down({id: 2, x: 200, y: 100});
  assert.deepEqual(calls, [['dragStarted']]);
  gestures.move({id: 2, x: 300, y: 100});
  const [, factor, cx, cy] = calls.find(c => c[0] === 'zoom');
  assert.equal(factor, 2);
  assert.deepEqual([cx, cy], [200, 100]);
  assert.deepEqual(sum(calls, 'pan'), [50, 0]);
  calls.length = 0;
  gestures.move({id: 1, x: 100, y: 140});
  gestures.move({id: 2, x: 300, y: 140});
  assert.deepEqual(sum(calls, 'pan'), [0, 40]);
  assert.ok(calls.filter(c => c[0] === 'zoom').every(c => Math.abs(c[1] - 1) < 0.02));
});

test('a third pointer is ignored', () => {
  const {gestures} = recorder();
  gestures.down({id: 1, x: 0, y: 0});
  gestures.down({id: 2, x: 10, y: 0});
  assert.equal(gestures.down({id: 3, x: 20, y: 0}), false);
  assert.equal(gestures.move({id: 3, x: 50, y: 0}), false);
});

test('lifting one pinch finger continues as a pan without a jump', () => {
  const {gestures, calls} = recorder();
  gestures.down({id: 1, x: 0, y: 0});
  gestures.down({id: 2, x: 100, y: 0});
  assert.equal(gestures.up({id: 2, x: 100, y: 0}), true);
  calls.length = 0;
  gestures.move({id: 1, x: 3, y: 1});
  assert.deepEqual(calls, [['pan', 3, 1]]);
  assert.equal(gestures.up({id: 1, x: 3, y: 1}), true);
  assert.equal(gestures.lastTap, null);
});

test('double tap on the background fits, but only inside the window', () => {
  const {gestures, calls} = recorder();
  const tap = (x, t, onItem = false) => {
    gestures.down({id: t, x, y: 0, t, onItem});
    gestures.up({id: t, x, y: 0, t});
  };
  tap(0, 0);
  tap(10, 250);
  assert.deepEqual(calls, [['doubleTap', 10, 0]]);
  tap(0, 1000);
  tap(0, 1400);
  tap(100, 1500);
  assert.equal(calls.length, 1);
  tap(0, 2000);
  tap(0, 2100, true);
  tap(0, 2200);
  assert.equal(calls.length, 1, 'a tap on a card breaks the double tap');
});

test('cancel resets the gesture without a tap', () => {
  const {gestures, calls} = recorder();
  gestures.down({id: 1, x: 0, y: 0, t: 0});
  gestures.up({id: 1, x: 0, y: 0, t: 0});
  gestures.down({id: 2, x: 0, y: 0, t: 100});
  gestures.cancel({id: 2});
  assert.equal(gestures.active, false);
  gestures.down({id: 3, x: 0, y: 0, t: 200});
  gestures.up({id: 3, x: 0, y: 0, t: 200});
  assert.deepEqual(calls, []);
  assert.equal(gestures.dragging, false);
});

test('a drag after an earlier drag starts fresh', () => {
  const {gestures, calls} = recorder();
  gestures.down({id: 1, x: 0, y: 0});
  gestures.move({id: 1, x: 50, y: 0});
  gestures.up({id: 1, x: 50, y: 0});
  gestures.down({id: 2, x: 0, y: 0});
  assert.equal(gestures.dragging, false);
  assert.equal(gestures.move({id: 2, x: 2, y: 0}), false);
  assert.equal(calls.filter(c => c[0] === 'dragStarted').length, 1);
});

test('doubleTapDetector matches the shared timing', () => {
  const hit = doubleTapDetector();
  assert.equal(hit({x: 0, y: 0, t: 0}), false);
  assert.equal(hit({x: 5, y: 0, t: 200}), true);
  assert.equal(hit({x: 5, y: 0, t: 300}), false, 'a hit resets the detector');
  assert.equal(hit({x: 5, y: 0, t: 700}), false);
  assert.equal(hit({x: 60, y: 0, t: 800}), false);
});
