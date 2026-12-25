import assert from 'node:assert/strict';
import test from 'node:test';
import {graphDwellMs} from '../src/moldloft/static/camera.js';
import {bindEdge, bindEdgeHover, Canvas} from '../src/moldloft/static/canvas.js';
import {geometryKey} from '../src/moldloft/static/layout-cache.js';

class Shape extends EventTarget {
  children = [];
  dataset = {};
  style = {setProperty() {}};
  classList = Object.assign(new Set(), {
    remove:Set.prototype.delete,
    toggle(key, active) { if (active) this.add(key); else this.delete(key); },
  });
  hovered = true;
  append(...items) { this.children.push(...items); }
  prepend(item) { this.children.unshift(item); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(key,value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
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

function linkedScene(t) {
  const {canvas,send,wait} = scene(t);
  Object.assign(canvas, {
    context:{measureText: () => ({width:20})}, peek:{}, positions:new Map(),
    svg:new Shape(), layer:new Shape(), edgeDefs:new Shape(), inputMode:'auto',
    floating:{layout() {},select() {}}, restoreCamera:() => true, revealSelected() {}, renderLandmarks() {},
  });
  const children = ['a','b'].map((id,i) => ({id,x:i*200,y:0,width:120,height:114,
    data:{note:{id,title:id,kind:'note',state:'active'}}}));
  const projection = {children,edges:[{id:'link',sources:['a'],targets:['b'],data:{type:'relates'},
    sections:[{startPoint:{x:120,y:50},endPoint:{x:200,y:50}}]}]};
  function paint(focus) {
    const request = {projection,key:geometryKey(projection),focus,selected:'a'};
    canvas.paint(projection,request);
    canvas.drawn = request;
  }
  return {canvas,children,paint,send,wait};
}

test('edges keep both endpoint tones through review stripes, selection and hover', t => {
  const {canvas,children,paint,send,wait} = linkedScene(t);
  Object.assign(children[0].data.note,{kind:'claim',state:'supported',adoption_stale:true});
  paint(null);
  const [edge] = canvas.edgeLayer.children;
  assert.match(canvas.cards.get('a').class,/adoption-stale/);
  assert.equal(edge.dataset.sourceTone,'struct');
  assert.equal(edge.dataset.targetTone,'info');
  canvas.update({...canvas.drawn,selectionOnly:true,selected:'b'});
  send('pointerover',edge);
  wait();
  assert.ok(edge.classList.has('edge-hover'));
  assert.equal(edge.dataset.sourceTone,canvas.cards.get('a')['data-item-tone']);
  assert.equal(edge.dataset.targetTone,canvas.cards.get('b')['data-item-tone']);
  children[1].data.note.state = 'archived';
  paint('a');
  const [redrawn] = canvas.edgeLayer.children;
  assert.equal(redrawn.dataset.sourceTone,'struct');
  assert.equal(redrawn.dataset.targetTone,'muted');
});

test('only the full graph pins neighbors, while local hover and keyboard focus are temporary', t => {
  const {canvas,paint} = linkedScene(t);
  function check(active) {
    for (const card of canvas.cards.values()) assert.equal(card.classList.has('neighbor'),active);
    assert.equal(canvas.edgeLayer.children[0].classList.has('highlighted'),active);
    assert.equal(canvas.edgeLayer.classList.has('has-highlight'),active);
  }
  paint(null);
  check(true);
  paint('a');
  check(false);
  const center = canvas.cards.get('a');
  assert.match(center.class,/\blocal-center\b/);
  assert.equal(center['aria-current'],'true');
  center.dispatchEvent(Object.assign(new Event('pointerenter'),{pointerType:'mouse'}));
  check(true);
  center.dispatchEvent(Object.assign(new Event('pointerleave'),{pointerType:'mouse'}));
  check(false);
  center.matches = selector => selector === ':focus-visible';
  center.dispatchEvent(new Event('focus'));
  check(true);
  center.dispatchEvent(new Event('blur'));
  check(false);
  canvas.update({...canvas.drawn,selectionOnly:true,selected:'b'});
  assert.equal(canvas.cards.get('b')['aria-current'],'true');
  check(false);
  paint(null);
  check(true);
  canvas.setInputMode('mouse');
  check(false);
});

test('note selection and a stale basis keep the same three-sided surface and pitch', t => {
  const {canvas} = scene(t);
  canvas.context = {measureText: () => ({width:20})};
  const node = {id:'n:x',x:0,y:0,width:244,height:114};
  const note = {id:'x',title:'A claim',kind:'claim',state:'supported'};
  for (const selected of [null,node.id]) {
    for (const stale of [false,true]) {
      const card = canvas.card(node,node,{note:{...note,adoption_stale:stale,
        review_notes:['a'],open_challenges:['b'],pending_supports:['c']}},selected);
      assert.equal(card['data-item-tone'],'struct');
      assert.equal(card.class.includes('adoption-stale'),stale);
      assert.equal(card.class.includes('selected'),!!selected);
      const path = name => card.children.find(shape => shape.class === name).d;
      assert.equal(path('node-surface'),'M0 0H244V114H0');
      assert.equal(path('node-sights').split('M').length-1,4);
      assert.ok(path('node-accent note-accent-dashes').split('M').length>5);
    }
  }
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
