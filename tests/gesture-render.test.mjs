import assert from 'node:assert/strict';
import test from 'node:test';
import {CameraMotion, viewport} from '../src/moldloft/static/camera.js';
import {Canvas} from '../src/moldloft/static/canvas.js';
import {followPointer} from '../src/moldloft/static/parallax.js';
import {FloatingGraph} from '../src/moldloft/static/relief.js';

function scene(t) {
  const frames = new Map();
  let id = 0;
  const globals = {
    window:new EventTarget(), document:new EventTarget(),
    requestAnimationFrame(callback) { frames.set(++id,callback); return id; },
    cancelAnimationFrame(handle) { frames.delete(handle); },
    ResizeObserver:class { observe() {} disconnect() {} },
  };
  let clock;
  t.after(() => clock?.dispose());
  for (const [key,value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(() => original ? Object.defineProperty(globalThis,key,original) : delete globalThis[key]);
  }
  const writes = {cards:0,glass:0,grid:0};
  const stage = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({left:0,top:0,width:800,height:600}),
  });
  const surface = {style:{},classList:{add() {},remove() {}}};
  const item = {x:20,y:60,width:120,height:72,item:{},elevation:6};
  const canvas = Object.assign(Object.create(Canvas.prototype), {
    camera:{x:0,y:0,k:1}, size:viewport(800,600), floating:new FloatingGraph(),
    positions:new Map([['a',item]]), pins:[], zoomLevel:{}, emblem:{paint() {}},
    grid:{canvas:{style:{}},paint() { writes.grid++; }}, glass:{paint() { writes.glass++; }},
  });
  const movement = canvas.movement = new CameraMotion(surface, () => {},
    (camera,time) => canvas.drawGuides(camera,time));
  canvas.floating.layout(canvas.positions,new Map([['a',{setAttribute() { writes.cards++; }}]]),[]);
  clock = followPointer(stage,(u,v,time) => canvas.look(u,v,time));
  canvas.requestPose = clock.wake;
  const tick = time => {
    assert.equal(frames.size,1);
    const [handle,callback] = frames.entries().next().value;
    frames.delete(handle);
    callback(time);
  };
  return {canvas,movement,surface,writes,stage,item,tick};
}

test('pointer, wheel and selection lift share one frame and the lift keeps its elapsed time', t => {
  const {canvas,movement,surface,writes,stage,item,tick} = scene(t);
  canvas.floating.select('a',500);
  stage.dispatchEvent(Object.assign(new Event('pointermove'),{pointerType:'mouse',clientX:700,clientY:350}));
  movement.begin(canvas.camera);
  for (let i = 0; i < 40; i++) canvas.pan(1,2);
  canvas.zoom(1.5,100,200);
  tick(580);
  assert.equal(item.lift,13);
  assert.deepEqual(writes,{cards:1,glass:1,grid:1});
  assert.equal(surface.style.transform,'translate3d(10px, 20px, 0) scale(1.5)');
  assert.equal(canvas.zoomLevel.textContent,'150%');
  tick(660);
  assert.equal(item.lift,20);
  movement.finish();
  assert.equal(surface.style.transform,'');
});

test('panning with a stationary pointer reuses the same pose and subpixel SVG corrections', t => {
  const {canvas,movement,writes,tick} = scene(t);
  movement.begin(canvas.camera);
  for (let i = 0; i < 20; i++) {
    canvas.pan(1,0);
    tick(i*16);
  }
  assert.deepEqual(writes,{cards:1,glass:20,grid:20});
});

test('revealing a compact card cannot apply a pending gesture twice', t => {
  const {canvas,movement,surface,tick} = scene(t);
  movement.begin(canvas.camera);
  canvas.pan(50,40);
  tick(16);
  canvas.revealKey = 'a';
  canvas.svg = {dataset:{detail:'index'}};
  canvas.transform = () => assert.equal(surface.style.transform,'');
  canvas.revealSelected();
  assert.equal(movement.base,null);
  assert.equal(canvas.camera.k,.85);
});

test('a scene change commits queued motion even before the pointer frame runs', async t => {
  const {canvas,movement,surface,tick} = scene(t);
  Object.assign(canvas,{peek:{},gestures:{active:false},landmarks:{replaceChildren() {}}});
  movement.begin(canvas.camera);
  canvas.pan(40,20);
  canvas.zoom(1.5,100,100);
  const settled = movement.settled;
  const expected = {...canvas.camera};
  canvas.suspend();
  await settled;
  tick(32);
  assert.deepEqual(canvas.camera,expected);
  assert.equal(surface.style.transform,'');
  assert.equal(movement.latest,null);
});

test('a primary SVG press focuses the fixed viewport without scrolling or capturing a keyboard click', t => {
  const {canvas} = scene(t);
  const focus = [];
  canvas.inputMode = 'touch';
  canvas.frame = Object.assign(new EventTarget(),{
    closest: selector => selector.includes('[data-node]') ? {} : null,
    focus: options => focus.push(options),
  });
  canvas.bind();
  const press = button => Object.assign(new Event('mousedown',{cancelable:true}),{button});
  assert.equal(canvas.frame.dispatchEvent(press(0)),false);
  assert.deepEqual(focus,[{preventScroll:true}]);
  assert.equal(canvas.frame.dispatchEvent(press(2)),true);
  const keyboardClick = Object.assign(new Event('click',{cancelable:true}),{detail:0});
  assert.equal(canvas.frame.dispatchEvent(keyboardClick),true);
  assert.equal(focus.length,1);
});
