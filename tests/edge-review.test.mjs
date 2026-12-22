import assert from 'node:assert/strict';
import test from 'node:test';
import {graphPose} from '../src/moldloft/static/camera.js';
import {Canvas} from '../src/moldloft/static/canvas.js';
import {reviewAnchor, reviewPose, routeGeometry} from '../src/moldloft/static/connectors.js';
import {FloatingGraph} from '../src/moldloft/static/relief.js';
import {animateView} from '../src/moldloft/static/view-transition.js';

const flat = {x:0, y:0, scale:1};
const link = {blocker_id:1, blocked_id:2};
const reviewed = {...link, review:{state:'accepted', stale:true}};

test('a badge follows the longest routed leg, including out-of-order compound sections', () => {
  const origin = {x:40,y:70};
  const parts = routeGeometry([
    {startPoint:{x:60,y:20},endPoint:{x:60,y:48}},
    {startPoint:{x:10,y:0},bendPoints:[{x:10,y:20}],endPoint:{x:60,y:20}},
  ], origin, {x:40,y:40,width:30,height:30}, {x:90,y:118,width:30,height:30});
  const anchor = reviewAnchor(parts,true);
  assert.deepEqual(reviewPose(anchor,flat,flat,origin,1), {x:35,y:20,k:1});
  assert.equal(reviewAnchor([],true),undefined);
});

test('short directed gaps leave the arrow visible and keep the mark between projected faces', () => {
  for (const vertical of [false,true]) {
    const start = {x:0,y:0,t:0}, end = {x:vertical ? 0 : 28,y:vertical ? 28 : 0,t:1};
    const anchor = reviewAnchor([[start,end]],true);
    for (const zoom of [.2,.7,1,2]) {
      const {x,y,k} = reviewPose(anchor,flat,flat,start,zoom);
      assert.equal(vertical ? y : x,14);
      assert.ok(Math.abs(vertical ? x : y) >= 9*k + 6);
      assert.ok(9*k < 14);
      if (zoom >= .7) assert.ok(Math.abs(18*k*zoom - 18) < .001);
    }
    const compressed = reviewPose(anchor,flat,{...flat,x:-8,y:-8},start,.5);
    assert.ok(compressed.k * 9 < 10);
    const plain = reviewPose(reviewAnchor([[start,end]],false),flat,flat,start,1);
    assert.equal(vertical ? plain.x : plain.y,0);
  }
});

class Shape extends EventTarget {
  children = [];
  dataset = {};
  style = {setProperty() {}};
  classList = {toggle() {},add() {}};
  setAttribute(key,value) { this[key] = value; }
  getAttribute(key) { return this[key]; }
  append(...nodes) { this.children.push(...nodes); }
  prepend(node) { this.children.unshift(node); }
  replaceChildren(...nodes) { this.children = nodes; }
  querySelectorAll() { return []; }
  remove() {}
  animate(frames) { this.frames = frames; return {finished:Promise.resolve(),cancel() {}}; }
}

function paint(t, items, {type='requires',preview,dx=0}={}) {
  globalThis.document = {createElementNS: () => new Shape()};
  t.after(() => { delete globalThis.document; });
  const children = [1,2].map(id => ({id,x:dx+(id-1)*200,y:0,width:100,height:114,data:{ticket:{id}}}));
  const edge = {id:'edge',sources:[1],targets:[2],data:{type,edges:items},
    sections:[{startPoint:{x:dx+100,y:50},endPoint:{x:dx+200,y:50}}]};
  const layout = {children,edges:[edge]};
  const pose = graphPose(0,0,{w:800,h:600});
  const scene = {
    peek:{},positions:new Map(),cards:new Map(),svg:new Shape(),layer:new Shape(),edgeDefs:new Shape(),
    camera:{x:0,y:0,k:1},floating:new FloatingGraph(),card:() => new Shape(),pinned() {},highlight() {},
    actions:{reviewRelationship: row => { scene.picked = row; }},
    project() { this.floating.project(pose,this.camera); }, restoreCamera:() => true, revealSelected() {},
  };
  Canvas.prototype.paint.call(scene,layout,{projection:layout,preview});
  scene.group = scene.edgeLayer.children[0];
  scene.mark = scene.group.children.find(node => node.class === 'edge-judgment');
  return scene;
}

test('only one real reviewed link gets an interactive mark; defaults are named without creating a mark', t => {
  const scene = paint(t,[reviewed]);
  assert.equal(scene.mark.children[0].class,'judgment-icon');
  assert.match(scene.group.children[0].textContent,/需复核 · 认可/);
  assert.match(scene.group['aria-label'],/需复核 · 认可/);
  scene.group.dispatchEvent(Object.assign(new Event('keydown'),{key:'Enter'}));
  assert.equal(scene.picked,reviewed);
  const plain = paint(t,[link]);
  assert.match(plain.group['aria-label'],/默认认可/);
  assert.match(plain.group.children[0].textContent,/默认认可/);
  assert.equal(plain.mark,undefined);
  for (const neutral of [paint(t,[reviewed,link]),paint(t,[reviewed],{preview:'p'}),
    paint(t,[{...reviewed,_proposal:'added'}]),paint(t,[{...reviewed,via:'n-a'}],{type:'via'})]) {
    assert.equal(neutral.mark,undefined);
    assert.doesNotMatch(neutral.group.children[0].textContent,/认可/);
  }
});

test('a badge shares its painted route during selection, projection and perspective changes', async t => {
  const before = paint(t,[reviewed]), after = paint(t,[reviewed],{dx:100});
  const {paths} = after.floating.edges[0].sections[0];
  const numbers = value => value.match(/-?[\d.]+/g).map(Number);
  after.floating.select(1,0);
  after.floating.project(graphPose(.6,-.9,{w:800,h:600}),after.camera,80);
  const [x,y] = numbers(after.mark.transform);
  const [ax,ay,bx,by] = numbers(paths[0].d);
  assert.equal(paths[0].d,paths[1].d);
  assert.ok(Math.hypot(x-(ax+bx)/2,y-(ay+by)/2) < .001);
  const motion = animateView(before,after,200);
  for (const i of [0,1]) {
    const [x,y] = numbers(after.mark.frames[i].transform);
    const [ax,ay,bx,by] = numbers(paths[0].frames[i].d);
    assert.ok(Math.hypot(x-(ax+bx)/2,y-(ay+by)/2) < .001);
  }
  await motion.done;
});
