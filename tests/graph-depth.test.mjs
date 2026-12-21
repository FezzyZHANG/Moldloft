import assert from 'node:assert/strict';
import test from 'node:test';
import {cardElevation, CardRelief} from '../src/moldloft/static/relief.js';
import {gridAxis, gridScale} from '../src/moldloft/static/graph-grid.js';
import {graphPose, gridDepth, light} from '../src/moldloft/static/camera.js';
import {projectEmblem} from '../src/moldloft/static/emblem.js';

test('the emblem rotates as a solid and each corner casts along the same light onto the grid', () => {
  const neutral = projectEmblem(graphPose(0, 0));
  assert.equal(neutral.faces.length, 3);
  assert.deepEqual(neutral.faces.map(face => face.length), [4,4,3]);
  const edge = ([[x,y],[a,b]]) => [a-x,b-y];
  for (const u of [-1, -.4, .35, 1]) for (const v of [-1, -.25, .8, 1]) {
    const pose = graphPose(u, v);
    const {faces, sides, shadows} = projectEmblem(pose);
    assert.notDeepEqual(edge(faces[0]), edge(neutral.faces[0]));
    assert.ok(sides.length >= 3);
    for (const [i, face] of faces.entries()) for (const [j, point] of face.entries()) {
      const gap = point.map((p, axis) => (shadows[i][j][axis]-p) / (light[axis] + pose.slope[axis]));
      assert.ok(Math.abs(gap[0]-gap[1]) < 1e-6);
      assert.ok(gap[0] > 0 && gap[0] < gridDepth - 60);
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

test('height layers share the layout and changing selection only rewrites the focus outline', t => {
  const old = globalThis.document;
  class Shape {
    children = [];
    style = {};
    append(...children) { this.children.push(...children); }
    setAttribute(name, value) { this[name] = value; }
  }
  globalThis.document = {createElementNS: () => new Shape()};
  t.after(() => old ? globalThis.document = old : delete globalThis.document);
  const relief = new CardRelief(new Shape());
  relief.look([.5, .25]);
  assert.deepEqual(relief.bands.map(b => b.z), [20, 16, 11, 6, 2]);
  for (const {z, back, shadow} of relief.bands) {
    assert.equal(back.style.transform, `translate(${z/2}px, ${z/4}px)`);
    assert.equal(shadow.style.transform, back.style.transform);
  }
  const place = (x, status) => {
    const ticket = {status};
    return {x,y:11,width:120,height:60,item:ticket,elevation:cardElevation({ticket})};
  };
  const boxes = new Map([['t:1',place(0,'done')],['t:2',place(150,'in_progress')]]);
  relief.layout(boxes, 't:1');
  assert.match(relief.selection.d, /^M0 11/);
  const previous = relief.plates.map(layer => layer.d);
  assert.ok(previous.filter(shape=>shape.includes('M150 11')).length >
    previous.filter(shape=>shape.includes('M0 11')).length);
  relief.select(boxes.get('t:2'));
  assert.match(relief.selection.d, /^M150 11/);
  assert.deepEqual(relief.plates.map(layer => layer.d), previous);
  relief.select();
  assert.equal(relief.selection.d,'');
  relief.layout(new Map());
  assert.ok(relief.plates.every(layer=>!layer.d));
});
