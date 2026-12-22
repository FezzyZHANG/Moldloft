import assert from 'node:assert/strict';
import test from 'node:test';
import {graphDwellMs} from '../src/moldloft/static/camera.js';
import {bindEdge, bindEdgeHover, Canvas} from '../src/moldloft/static/canvas.js';

class Shape extends EventTarget {
  children = [];
  classList = Object.assign(new Set(), {remove:Set.prototype.delete});
  hovered = true;
  append(...items) { this.children.push(...items); }
  setAttribute(key,value) { this[key] = value; }
  contains(node) { return this === node || this.children.includes(node); }
  matches(selector) { return this.hovered && selector === ':hover'; }
}

function scene(t) {
  t.mock.timers.enable({apis:['setTimeout']});
  globalThis.document = Object.assign(new EventTarget(), {createElementNS: () => new Shape()});
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  const canvas = Object.assign(Object.create(Canvas.prototype), {
    frame:new Shape(), movement:{}, edgeLayer:new Shape(), cards:new Map(),
  });
  canvas.clearEdgeHover = bindEdgeHover(canvas);
  const a = new Shape(), b = new Shape();
  canvas.edgeLayer.append(a,b);
  const send = (type, edge, detail = {}) => {
    canvas.frame.closest = () => edge;
    canvas.frame.dispatchEvent(Object.assign(new Event(type), {pointerType:'mouse', relatedTarget:null, ...detail}));
  };
  const wait = (ms = graphDwellMs) => t.mock.timers.tick(ms);
  return {canvas,a,b,send,wait};
}

test('sweeping over edges and moving along a line never flashes its hover state', t => {
  const {a,b,send,wait} = scene(t);
  send('pointerover',a);
  wait(graphDwellMs-1);
  send('pointerout',a,{relatedTarget:b});
  send('pointerover',b);
  wait(graphDwellMs-1);
  send('pointermove',b);
  wait(graphDwellMs-1);
  assert.equal(a.classList.size + b.classList.size,0);
  wait(1);
  assert.ok(b.classList.has('edge-hover'));
  const icon = new Shape();
  b.append(icon);
  send('pointerout',b,{relatedTarget:icon});
  send('pointerover',b);
  assert.ok(b.classList.has('edge-hover'));
  send('pointerout',b);
  assert.equal(b.classList.size,0);
});

test('press, wheel, blur and graph changes cancel emphasis and allow a fresh dwell on the same line', t => {
  const {canvas,a,send,wait} = scene(t);
  for (const type of ['pointerdown','pointercancel','click','wheel','keydown']) {
    send('pointermove',a);
    wait();
    assert.ok(a.classList.has('edge-hover'));
    send(type,a);
    assert.equal(a.classList.size,0);
    send('pointerover',a);
    send(type,a);
    wait();
    assert.equal(a.classList.size,0);
  }
  send('pointerover',a);
  window.dispatchEvent(new Event('blur'));
  wait();
  assert.equal(a.classList.size,0);
  send('pointerover',a);
  canvas.movement.base = {};
  wait();
  assert.equal(a.classList.size,0);
  canvas.movement.base = null;
  send('pointermove',a);
  canvas.edgeLayer = new Shape();
  wait();
  assert.equal(a.classList.size,0);
});

test('touch skips hover, a subsequent mouse can dwell, and activation never waits for emphasis', t => {
  const {a,send,wait} = scene(t);
  const link = {blocker_id:1, blocked_id:2};
  const opened = [];
  bindEdge(a,'requires',[link],'one',{reviewRelationship: row => opened.push(row)},{});
  send('pointerover',a,{pointerType:'touch'});
  wait();
  assert.equal(a.classList.size,0);
  a.dispatchEvent(new Event('click'));
  assert.deepEqual(opened,[link]);
  send('pointerover',a);
  wait();
  assert.ok(a.classList.has('edge-hover'));
  send('pointerout',a);
  send('pointerover',a);
  send('click',a);
  a.dispatchEvent(new Event('click'));
  a.dispatchEvent(Object.assign(new Event('keydown'),{key:'Enter'}));
  assert.deepEqual(opened,[link,link,link]);
  wait();
  assert.equal(a.classList.size,0);
});

test('ordinary cards react immediately while tiny map cards keep their dwell', t => {
  const {canvas,wait} = scene(t);
  const highlighted = [];
  const note = {id:'n-x',title:'Title',kind:'note',state:'active'};
  const node = {id:'n:n-x',x:0,y:0,width:200,height:90};
  Object.assign(canvas,{context:{measureText: () => ({width:20})},svg:{dataset:{}},peek:{},
    highlight: id => highlighted.push(id)});
  const card = canvas.card(node,node,{note});
  canvas.cards.set(node.id,card);
  for (const detail of ['text','index','map']) {
    canvas.svg.dataset.detail = detail;
    card.dispatchEvent(Object.assign(new Event('pointerenter'),{pointerType:'mouse'}));
    if (detail === 'map') {
      assert.equal(highlighted.length,0);
      wait();
    }
    assert.deepEqual(highlighted,[node.id]);
    card.dispatchEvent(Object.assign(new Event('pointerleave'),{pointerType:'mouse'}));
    highlighted.length = 0;
  }
});
