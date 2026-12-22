import assert from 'node:assert/strict';
import test from 'node:test';
import {judgmentIcon} from '../src/moldloft/static/relationship.js';

class Shape {
  attrs = {};
  children = [];
  constructor(tag) { this.tag = tag; }
  setAttribute(name,value) { this.attrs[name] = String(value); }
  append(...shapes) { this.children.push(...shapes); }
}

test('implicit acceptance leaves the line unmarked', () => {
  assert.equal(judgmentIcon(), null);
});

test('each explicit verdict has a distinct silhouette and symbol that survive a stale ring', t => {
  globalThis.document = {createElementNS(ns, tag) {
    assert.equal(ns, 'http://www.w3.org/2000/svg');
    return new Shape(tag);
  }};
  t.after(() => { delete globalThis.document; });
  const silhouettes = new Set(), symbols = new Set();
  for (const [state, tone] of [['accepted','struct'], ['disputed','attn'], ['rejected','danger']]) {
    const icon = judgmentIcon({state});
    assert.equal(icon.tag, 'svg');
    assert.equal(icon.attrs.class, 'judgment-icon');
    assert.equal(icon.attrs['aria-hidden'], 'true');
    assert.equal(icon.attrs.width, '18');
    assert.equal(icon.attrs.height, '18');
    assert.equal(icon.attrs.viewBox, '0 0 18 18');
    const [backdrop, mark] = icon.children;
    assert.equal(backdrop.attrs.fill, 'var(--accent-ink)');
    const [shape, symbol] = mark.children;
    assert.equal(shape.attrs.fill, 'var(--' + tone + ')');
    assert.equal(symbol.attrs.stroke, 'var(--accent-ink)');
    silhouettes.add(shape.attrs.d ?? shape.tag);
    symbols.add(symbol.attrs.d);
    const stale = judgmentIcon({state, stale:true});
    assert.deepEqual(stale.children[1].children, mark.children);
    const ring = stale.children.at(-1);
    assert.equal(ring.tag, 'circle');
    assert.ok(ring.attrs['stroke-dasharray']);
    assert.equal(stale.children.length, icon.children.length + 1);
  }
  assert.equal(silhouettes.size, 3);
  assert.equal(symbols.size, 3);
});
