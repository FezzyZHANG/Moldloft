import assert from 'node:assert/strict';
import test from 'node:test';
import {amplitude, readSound, Sound} from '../src/moldloft/static/sound.js';
import {renderCue, sampleRate} from '../src/moldloft/static/cues.js';

test('sound reads bounded local levels with a logarithmic scale and independent mute', () => {
  for (const input of [null, undefined, 'broken', '{}', '{"db":null}', '{"db":"loud"}']) {
    assert.deepEqual(readSound(input), {enabled:true, db:-12});
  }
  assert.deepEqual(readSound('{"enabled":false,"db":-52}'), {enabled:false, db:-48});
  assert.deepEqual(readSound('{"db":12}'), {enabled:true, db:0});
  assert.equal(amplitude(0), 1);
  assert.equal(amplitude(-20), .1);
  assert.ok(Math.abs(amplitude(-6) - .501187) < 1e-6);
  assert.ok(Math.abs(amplitude(-24) ** 2 - amplitude(-48)) < 1e-8);
});

test('shorter and softer cursor cues, distinct presses, finite samples and silent tails', () => {
  const cursor = ['tick', 'scan', 'leaf'];
  const names = [...cursor, 'press', 'ticket', 'note', 'open', 'close', 'switch', 'pin', 'complete'];
  const sounds = new Set();
  for (const name of names) {
    const samples = renderCue(name);
    assert.deepEqual(samples, renderCue(name));
    assert.ok(samples.length < sampleRate * .6);
    assert.ok(Math.abs(samples[0]) < .00001 && Math.abs(samples.at(-1)) < .00001);
    const peak = Math.max(...samples.map(Math.abs));
    assert.ok(peak > .1 && peak < .8, name);
    if (cursor.includes(name)) {
      assert.ok(samples.length <= sampleRate * .06);
      assert.ok(peak < .25);
    }
    sounds.add(samples.join(','));
  }
  assert.equal(sounds.size, names.length);
});

test('hover follows semantic targets, never icons, held buttons, touch or moving graph layers', () => {
  const heard = [];
  const sound = Object.assign(Object.create(Sound.prototype), {
    settings:{enabled:true}, context:{state:'running'}, play:(name, x) => heard.push([name, x]),
  });
  const target = (kind, moving = false) => ({
    matches: query => query.split(', ').includes('.' + kind),
    closest: () => moving,
  });
  const move = (node, extra) => sound.hover({
    pointerType:'mouse', target:{closest:() => node}, clientX:144, ...extra,
  });
  const ticket = target('ticket'), note = target('note');
  move(ticket);
  move(note);
  assert.deepEqual(heard, [['scan',144]]);
  sound.nextHover = 0;
  move(null);
  move(ticket, {buttons:1});
  move(note, {pointerType:'touch'});
  move(target('note',true));
  move(note);
  sound.nextHover = 0;
  move(note);
  move(target('edge'));
  move(target('button'));
  assert.deepEqual(heard, [['scan',144], ['leaf',144], ['tick',144]]);
});

test('audio is gesture-gated, disposable on mute, and never needed for application actions', t => {
  const buttons = Object.fromEntries(['toggle','preview','volume','level'].map(id =>
    ['sound-' + id, {setAttribute() {}}]));
  const doc = new EventTarget();
  doc.getElementById = id => buttons[id];
  let contexts = 0, starts = 0, stops = 0, buffers = 0;
  class Context {
    constructor() { contexts++; this.state = 'running'; }
    createGain() { return {gain: {setTargetAtTime() {}}, connect() {}}; }
    createBufferSource() { return {start() { starts++; }, connect() {}, stop() { stops++; }}; }
    createBuffer() { buffers++; return {copyToChannel() {}}; }
    async suspend() { this.state = 'suspended'; }
    async resume() { this.state = 'running'; }
  }
  const globals = {document:doc, window:{AudioContext:Context}, AudioContext:Context,
    localStorage:{getItem() { throw Error(); }, setItem() { throw Error(); }}};
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable:true});
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const sound = new Sound();
  sound.play('press');
  assert.equal(contexts, 0);
  const down = () => doc.dispatchEvent(Object.assign(new Event('pointerdown'), {pointerType:'mouse'}));
  down();
  for (let i = 0; i < 10; i++) sound.play('press');
  assert.equal(contexts, 1);
  assert.equal(buffers, 1);
  assert.equal(starts - stops, 4);
  sound.toggle.checked = false;
  sound.toggle.onchange();
  sound.play('press');
  down();
  assert.equal(starts, 10);
  assert.equal(stops, starts);
  assert.equal(sound.context.state, 'suspended');
  sound.toggle.checked = true;
  sound.toggle.onchange();
  assert.equal(contexts, 1);
  assert.equal(starts, 11);
  doc.hidden = true;
  sound.play('complete');
  assert.equal(starts, 11);
  doc.hidden = false;
  sound.nextSample = Infinity;
  sound.slider.valueAsNumber = -6;
  sound.slider.oninput();
  sound.slider.onchange();
  assert.equal(sound.settings.db, -6);
  assert.equal(starts, 11, 'committing a slider step must not double the preview');
  sound.context.createBuffer = () => { throw Error('output unavailable'); };
  sound.play('complete');
  assert.ok(sound.toggle.disabled);
});
