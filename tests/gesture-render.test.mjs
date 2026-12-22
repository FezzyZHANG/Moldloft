import assert from 'node:assert/strict';
import test from 'node:test';
import {CameraMotion, projectPoint, viewport} from '../src/moldloft/static/camera.js';
import {Canvas} from '../src/moldloft/static/canvas.js';
import {Glass} from '../src/moldloft/static/glass.js';
import {followPointer} from '../src/moldloft/static/parallax.js';
import {FloatingGraph} from '../src/moldloft/static/relief.js';

function scene(t) {
  const frames = new Map(), timers = new Map();
  let id = 0;
  const globals = {
    window:new EventTarget(), document:new EventTarget(),
    requestAnimationFrame(callback) { frames.set(++id,callback); return id; },
    cancelAnimationFrame(handle) { frames.delete(handle); },
    setTimeout(callback,ms) { timers.set(++id,{callback,ms}); return id; },
    clearTimeout(handle) { timers.delete(handle); },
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
  const lights = [];
  const gradient = () => ({addColorStop() {}});
  const layer = () => ({canvas:{style:{}},clearRect() {},fillRect() {},strokeRect() {},
    createLinearGradient:gradient,createRadialGradient:gradient});
  const glass = Object.assign(Object.create(Glass.prototype),{
    w:800,h:600,cast() {},emit() {},surface:layer(),shadow:{...layer(),
      createRadialGradient(x,y) { lights.push([x,y]); writes.glass++; return gradient(); }},
  });
  const stage = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({left:0,top:0,width:800,height:600}),
  });
  const surface = {style:{},classList:{add() {},remove() {}}};
  const item = {x:20,y:60,width:120,height:72,item:{},elevation:6};
  const canvas = Object.assign(Object.create(Canvas.prototype), {
    camera:{x:0,y:0,k:1}, size:viewport(800,600), floating:new FloatingGraph(),
    positions:new Map([['a',item]]), pins:[], zoomLevel:{}, emblem:{paint() {}},
    grid:{canvas:{style:{}},paint() { writes.grid++; }}, glass,
  });
  const movement = canvas.movement = new CameraMotion(surface, () => {},
    (camera,time) => canvas.drawGuides(camera,time));
  canvas.floating.layout(canvas.positions,new Map([['a',{setAttribute() { writes.cards++; }}]]),[]);
  clock = followPointer(stage,(...args) => canvas.look(...args),null,true);
  canvas.requestPose = clock.wake;
  const tick = time => {
    assert.equal(frames.size,1);
    const [handle,callback] = frames.entries().next().value;
    frames.delete(handle);
    callback(time);
  };
  return {canvas,movement,surface,writes,stage,item,tick,frames,timers,clock,lights};
}

test('each sweep frame lights the latest sample while the viewpoint continues to ease', t => {
  const {canvas,writes,stage,tick,frames,timers,lights} = scene(t);
  const aim = (clientX,buttons=0) => stage.dispatchEvent(Object.assign(new Event('pointermove'),
    {pointerType:'mouse',clientX,clientY:300,buttons}));
  for (let i = 0; i < 120; i++) aim(5*i);
  assert.equal(timers.size,0);
  tick(16);
  assert.deepEqual(lights,[[595,300]]);
  assert.ok(canvas.pose.u > 0 && canvas.pose.u < 2*595/800 - 1);
  for (let i = 1; i <= 20; i++) {
    aim(595-i);
    tick(16+i*16);
    const {lightX,lightY,lightZ} = canvas.pose;
    const [x,y] = projectPoint(canvas.pose,lightX,lightY,lightZ);
    assert.ok(Math.abs(x - (595-i)) < 1e-6 && Math.abs(y-300) < 1e-6);
  }
  assert.ok(writes.cards < writes.glass);
  stage.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'mouse',buttons:1,clientX:575,clientY:300}));
  aim(700,1);
  const before = writes.cards;
  tick(352);
  assert.equal(writes.cards,before);
  assert.deepEqual(lights.at(-1),[700,300]);
  aim(20);
  window.dispatchEvent(new Event('blur'));
  assert.equal(frames.size,0);
  assert.deepEqual(lights.at(-1),[400,300]);
});

test('a moving pointer relights the same wheel frame without waiting for the gesture to end', t => {
  const {canvas,movement,stage,tick,frames,timers,clock,lights} = scene(t);
  const highlights = [];
  Object.assign(canvas,{frame:stage,peek:{},inputMode:'touch',gestures:{active:false},
    selected:'a',cards:new Map([['a',{}]]),highlight:key => highlights.push(key)});
  canvas.bind();
  const wheel = clientX => stage.dispatchEvent(Object.assign(new Event('wheel'),
    {deltaX:2,deltaY:5,clientX,clientY:300}));
  wheel(700);
  tick(16);
  assert.deepEqual(lights.at(-1),[700,300]);
  wheel(600);
  stage.dispatchEvent(Object.assign(new Event('pointermove'),
    {pointerType:'mouse',pointerId:1,clientX:50,clientY:300}));
  tick(32);
  assert.deepEqual(lights.at(-1),[50,300]);
  assert.equal(canvas.camera.x,-4);
  assert.deepEqual(highlights,['a']);
  assert.equal(timers.size,1);
  clock.dispose();
  canvas.endWheel();
  assert.equal(movement.base,null);
  assert.equal(frames.size,0);
  assert.equal(timers.size,0);
  assert.deepEqual(lights.at(-1),[400,300]);
});

test('only reuse a lighting raster that keeps the same lamp under the pointer', () => {
  const layer = () => ({canvas:{style:{}},clearRect() {}});
  const pose = {lx:640,ly:395};
  const glass = Object.assign(Object.create(Glass.prototype), {
    w:1280,h:790,camera:{x:0,y:0,k:1},pose,shadow:layer(),surface:layer(),
  });
  assert.equal(glass.move({x:-6.4,y:-3.95,k:1.01},pose),true);
  assert.ok(glass.surface.canvas.style.transform);
  assert.equal(glass.shadow.canvas.style.transform,glass.surface.canvas.style.transform);
  assert.equal(glass.move({x:0,y:0,k:1},{...pose,lx:650}),false);
  assert.equal(glass.move({x:4,y:1,k:1},pose),false);
  assert.equal(glass.move({x:320,y:197.5,k:.5},pose),false);
  glass.clear();
  assert.equal(glass.surface.canvas.style.transform,'');
  assert.equal(glass.shadow.canvas.style.transform,'');
});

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
    canvas.pan(.02,0);
    tick(i*16);
  }
  assert.deepEqual(writes,{cards:1,glass:1,grid:20});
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
