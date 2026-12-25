import assert from 'node:assert/strict';
import test from 'node:test';
import {cardElevation, FloatingGraph} from '../src/moldloft/static/relief.js';
import {gridAxis, gridScale} from '../src/moldloft/static/graph-grid.js';
import {castShadow, graphPose, projectPlane, projectPoint} from '../src/moldloft/static/camera.js';
import {Glass, reflection} from '../src/moldloft/static/glass.js';
import {routeGeometry, routePoint} from '../src/moldloft/static/connectors.js';
import {projectEmblem} from '../src/moldloft/static/emblem.js';

const size = {w:900,h:700};
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-6, `${a} vs ${b}`);

test('pointer, glass reflections and shadows obey the same perspective and light rays', () => {
  for (const u of [-1,0,.75]) for (const v of [-1,0,1]) {
    const pose = graphPose(u,v,size);
    const {lightX,lightY,lightZ,lx,ly} = pose;
    const lamp = projectPoint(pose,lightX,lightY,lightZ);
    close(lamp[0],lx);
    close(lamp[1],ly);
    const point = [320,155];
    for (const h of [2,11,20,60]) {
      const shadow = castShadow(pose,...point,h);
      for (const i of [0,1]) {
        close(shadow[i] + ([lightX,lightY][i]-shadow[i])*h/lightZ,point[i]);
      }
      const [fx,fy] = projectPoint(pose,...point,h);
      assert.ok((shadow[0]-fx)*(fx-lx)+(shadow[1]-fy)*(fy-ly) >= 0);
      assert.deepEqual(reflection(pose,h), projectPoint(pose,lightX,lightY,2*h-lightZ));
    }
  }
});

test('all three blades rotate and their shadow stays on the other side of the lamp', () => {
  const anchor = {x:80, y:74, ratio:1};
  const neutral = projectEmblem(graphPose(0,0,size),anchor);
  assert.deepEqual(neutral.faces.map(face => face.length), [4,4,3]);
  for (const u of [-1, -.4, .35, 1]) for (const v of [-1, -.25, .8, 1]) {
    const pose = graphPose(u,v,size);
    const {faces, sides, shadows} = projectEmblem(pose,anchor);
    assert.notDeepEqual(faces[0], neutral.faces[0]);
    assert.ok(sides.length >= 3);
    for (const [i, face] of faces.entries()) for (const [j, [x,y]] of face.entries()) {
      const [sx,sy] = shadows[i][j];
      close((sx-x)*(y+anchor.y-pose.ly), (sy-y)*(x+anchor.x-pose.lx));
    }
  }
});

test('the infinite grid retains every visible line and registration point at octave boundaries', () => {
  const lines = k => {
    const scale = gridScale(k);
    assert.ok(scale.step >= 16 && scale.step < 32);
    return gridAxis(-387.5, 1420, scale).filter(line => line.opacity > 1e-8)
      .map(({p, opacity, level}) => [p.toFixed(4), opacity.toFixed(5), level === 3 || level === 2 && scale.blend > .999]);
  };
  for (const k of [1/64, 1/32, 1/16, .125, .25, .5, 1, 2]) {
    assert.deepEqual(lines(k*(1-1e-10)), lines(k));
    assert.deepEqual(lines(k*(1+1e-10)), lines(k));
  }
});

test('grid phase stays anchored to graph coordinates through pan and cursor zoom', () => {
  const count = 1080;
  for (const k of [.001, .025, .08, .36, .85, 1, 1.9, 3]) {
    const pitch = gridScale(k).step;
    const origin = -8734.25;
    const pivot = origin + Math.round((456 - origin) / (pitch*8)) * pitch*8;
    for (const factor of [.7, 1, 1.04, 1.38, 2]) {
      const scaled = gridScale(k * factor);
      const next = pivot - (pivot - origin)*factor;
      const axis = gridAxis(next, count, scaled);
      assert.ok(axis.length <= 1 + count / 16);
      assert.ok(axis.some(({p,opacity}) => Math.abs(p - pivot) < 1e-7 && opacity > 0));
      const pan = gridAxis(next + 37, count, scaled);
      assert.ok(pan.some(({p}) => Math.abs(p - pivot - 37) < 1e-7));
    }
  }
});

test('attention comes from existing work, unresolved questions and review signals', () => {
  const done = {ticket:{status:'done',priority:'high'}};
  const waiting = {ticket:{status:'open',blockers:[3]}};
  const ready = {ticket:{status:'open',ready:true}};
  const active = {ticket:{status:'in_progress'}};
  assert.equal(cardElevation({}), 0);
  assert.equal(cardElevation(done), cardElevation({ticket:{status:'closed'}}));
  assert.ok(cardElevation(done) < cardElevation(waiting));
  assert.ok(cardElevation(waiting) < cardElevation(ready));
  assert.ok(cardElevation(ready) < cardElevation(active));
  assert.equal(cardElevation({note:{kind:'question',state:'resolved'}}), cardElevation(done));
  assert.equal(cardElevation({note:{kind:'decision',state:'proposed'}}), cardElevation(ready));
  for (const data of [
    {note:{kind:'question',state:'open'}}, {ticket:{priority:'high', status:'open'}},
    {note:{adoption_stale:true}}, {note:{pending_supports:['n-s']}}, {note:{open_challenges:['n-c']}},
    {ticket:{status:'done',review_notes:['n-r']}}, {ticket:{_proposal:'deleted',status:'done'}},
    {...done, drift:{missing:1}}, {...done, drift:{drifted:1}},
  ]) assert.equal(cardElevation(data), cardElevation(active));
  assert.equal(cardElevation(done,true), cardElevation(active));
  assert.equal(cardElevation({...done, drift:{missing:0,drifted:0}}), cardElevation(done));
});

test('selection lifts the actual face and its endpoints without modifying layout coordinates', () => {
  const scene = new FloatingGraph();
  const a = {x:130,y:225,item:{},elevation:2,width:120,height:70};
  const b = {x:130,y:336,item:{},elevation:11,width:120,height:70};
  const stub = () => ({setAttribute(name,value) { this[name] = value; }});
  const from = stub(), to = stub(), hit = stub(), ink = stub(), core = stub();
  const points = [{x:190,y:295,t:0},{x:190,y:336,t:1}];
  const edges = [{from:a, to:b, origin:{x:0,y:0}, sections:[{points,paths:[hit,ink,core]}],labels:[]}];
  scene.layout(new Map([['a',a],['b',b]]), new Map([['a',from],['b',to]]), edges, 'a');
  const camera = {x:0,y:0,k:1};
  const gap = u => {
    scene.project(graphPose(u,.6,size),camera);
    assert.equal(ink.d,hit.d);
    assert.equal(core.d,hit.d);
    const [ax,ay,bx,by] = ink.d.match(/-?[\d.]+/g).map(Number);
    assert.ok(Math.abs(ax-a.drawn.x-60*a.drawn.k)<.001 && Math.abs(ay-a.drawn.y-70*a.drawn.k)<.001);
    assert.ok(Math.abs(bx-b.drawn.x-60*b.drawn.k)<.001 && Math.abs(by-b.drawn.y)<.001);
    return ax-bx;
  };
  assert.ok(Math.abs(gap(-1)-gap(1)) > 6);
  assert.ok(a.drawn.k>b.drawn.k);
  const old = from.transform;
  scene.selected = 'b';
  gap(1);
  assert.ok(a.drawn.k<b.drawn.k);
  assert.notEqual(from.transform, old);
  assert.equal(a.x,130);
  assert.equal(b.y,336);
});

test('reversed section order, nested origins and compound ports stay joined at every angle', () => {
  const a = {x:120,y:230,width:190,height:70,outerWidth:380};
  const b = {x:60,y:680,width:202,height:66,outerWidth:1300};
  const origin = {x:40,y:180};
  const sections = [
    {startPoint:{x:290,y:260},bendPoints:[{x:770,y:260}],endPoint:{x:770,y:500}},
    {startPoint:{x:180,y:210},bendPoints:[{x:180,y:260}],endPoint:{x:290,y:260}},
  ];
  const original = structuredClone(sections);
  const [end, start] = routeGeometry(sections, origin, a, b);
  assert.deepEqual(sections,original);
  assert.equal(start[0].y,a.y+a.height);
  assert.ok(end.at(-1).x >= b.x && end.at(-1).x <= b.x+b.width);
  assert.equal(end.at(-1).y,b.y);
  const camera = {x:-400,y:-300,k:1.5};
  for (const u of [-1,.3,1]) {
    const pose = graphPose(u,-u,size);
    const pa = projectPlane(pose,camera,2), pb = projectPlane(pose,camera,20);
    const pin = p => routePoint(p,pa,pb,origin);
    assert.deepEqual(pin(start.at(-1)),pin(end[0]));
    close(pin(start[0]).y + origin.y, (a.y+a.height)*pa.scale + pa.y);
    close(pin(end.at(-1)).y + origin.y, b.y*pb.scale + pb.y);
  }
});

test('a focus change can reverse in flight and settles without a background clock', () => {
  const scene = new FloatingGraph();
  const box = {x:80,y:70,width:200,height:76,item:{},elevation:2};
  const entries = new Map([['a',box]]);
  const camera = {x:5,y:4,k:1.32}, eye = graphPose(.86,.9,size);
  scene.layout(entries, new Map([['a',{setAttribute() {}}]]), []);
  scene.project(eye,camera);
  assert.equal(box.lift,2);
  scene.select('a', 500);
  assert.equal(scene.project(eye,camera,580), true);
  close(box.lift,11);
  const midway = box.drawn;
  scene.select(null,580);
  scene.project(eye,camera,580);
  assert.deepEqual(box.drawn,midway);
  assert.equal(scene.project(eye,camera,740), false);
  close(box.lift,2);
  scene.select('a', 800);
  assert.equal(scene.project(eye,camera), false);
  close(box.lift,20);
  assert.deepEqual([...entries.keys()], ['a']);
});

test('a gesture reuses subpixel corrections but reprojects on pose, lift and release', () => {
  const scene = new FloatingGraph();
  const box = {x:380,y:270,width:200,height:76,item:{},elevation:6};
  const entries = new Map([['a',box]]);
  let writes = 0;
  scene.layout(entries, new Map([['a',{setAttribute() { writes++; }}]]), [], 'a');
  const camera = {x:0,y:0,k:1};
  const pose = graphPose(.8,-.5,size);
  const move = () => scene.project(pose,camera,undefined,true);
  move();
  for (let i = 1; i <= 100; i++) {
    camera.x = i;
    move();
    const exact = projectPlane(pose,camera,20);
    assert.ok(Math.abs(box.drawn.x - (box.x*exact.scale + exact.x))*camera.k < .5);
  }
  assert.ok(writes > 1 && writes < 10, 'compare against the last projection, not the last event');
  const before = writes;
  camera.k = 1.0001;
  move();
  assert.equal(writes,before);
  scene.project(pose,camera);
  assert.equal(writes,before+1);
  assert.deepEqual(box.plane, projectPlane(pose,camera,20));
  move();
  const next = graphPose(-.8,.5,size);
  scene.project(next,camera,undefined,true);
  assert.deepEqual(box.plane, projectPlane(next,camera,20));
  scene.select(null,500);
  scene.project(next,camera,580,true);
  close(box.lift,13);
  scene.project(next,camera,660,true);
  close(box.lift,6);
  scene.select('a');
  scene.project(next,camera,undefined,true);
  close(box.lift,20);
});

test('a small pan moves a high endpoint while reusing the low card and its other routes', () => {
  const scene = new FloatingGraph();
  const low = {x:120,y:50,item:{},elevation:2}, high = {x:120,y:350,item:{},elevation:20};
  const lower = {x:120,y:190,item:{},elevation:2};
  const entries = new Map([['a',low],['b',high],['c',lower]]);
  const node = () => ({writes:0, setAttribute(name, value) { this[name] = value; this.writes++; }});
  const cards = new Map([...entries.keys()].map(id => [id,node()]));
  const ab = node(), ac = node();
  const to = (end,path) => ({
    from:low, to:end, origin:{x:0,y:0}, labels:[],
    sections:[{points:[{x:120,y:50,t:0},{x:120,y:end.y,t:1}], paths:[path]}],
  });
  const pose = graphPose(.89,-.5,size);
  scene.layout(entries,cards,[to(high,ab),to(lower,ac)]);
  scene.project(pose,{x:0,y:0,k:1},0,true);
  scene.project(pose,{x:48,y:0,k:1},16,true);
  assert.equal(cards.get('a').writes,1);
  assert.equal(cards.get('b').writes,2);
  assert.equal(ac.writes,1);
  assert.equal(ab.writes,2);
  const ends = ab.d.match(/-?[\d.]+/g).map(Number);
  assert.ok(Math.abs(ends[0]-low.drawn.x)<.001);
  assert.ok(Math.abs(ends[2]-high.drawn.x)<.001);
});

test('emitted light follows the status strip, its footprint and the four selection corners', () => {
  const surface = [], ground = [];
  const glass = Object.assign(Object.create(Glass.prototype), {
    shadow:{drawImage:(...args)=>ground.push(args)}, surface:{drawImage:(...args)=>surface.push(args)},
    glows:new Map([['danger','red'],['attn','yellow']]),
  });
  const p = {tone:'danger',lift:16};
  glass.emit(p,true,30,50,202,87,1,44,60);
  assert.equal(surface.filter(([color])=>color==='yellow').length,4);
  assert.equal(surface[0][0], 'red');
  assert.equal(ground[0][0], 'red');
  const middle = ([,x,,width]) => x + width/2;
  assert.equal(middle(surface[0]),32);
  assert.equal(middle(ground[0]),44);
  glass.emit(p,false,20,55,202,87,1,44,60);
  assert.equal(surface.length,6);
  assert.equal(middle(surface.at(-1)),22);
  assert.equal(middle(ground.at(-1)),44);
  glass.glows.set('ink','neutral corners');
  glass.glows.set('struct','green');
  glass.emit({...p,item:{kind:'claim',adoption_stale:true},tone:'struct'},true,30,50,202,87,1,44,60);
  assert.equal(ground.at(-1)[0],'green');
  assert.equal(surface.at(-5)[0],'green');
  assert.ok(surface.slice(-4).every(([color])=>color==='neutral corners'));
});

test('a fitted map clears the last glow exactly once and keeps casting shadows', () => {
  let clears = 0, shadows = 0, glows = 0;
  const gradient = () => ({addColorStop() {}});
  const glass = Object.assign(Object.create(Glass.prototype), size, {
    surface:{clearRect() { clears++; }, createRadialGradient:gradient, drawImage() { glows++; }},
    shadow:{clearRect() {}, createRadialGradient:gradient, fillRect() {}},
    cast() { shadows++; }, glows:new Map([['attn','yellow']]),
  });
  const item = {x:20,y:15,drawn:{x:20,y:15,k:1},width:200,height:90,item:{},lift:20,tone:'attn'};
  const cards = new Map([['a',item]]);
  const paint = id => glass.paint(graphPose(.6,.1,size),{x:0,y:0,k:.14},cards,id);
  paint('a');
  assert.equal(glows,4);
  paint(null);
  paint(null);
  assert.equal(clears,1);
  assert.equal(shadows,3);
  paint('a');
  assert.equal(glows,8);
  glass.clear();
  assert.equal(clears,2);
});
