import assert from 'node:assert/strict';
import test from 'node:test';
import {amplitude, bassGainDb, readSound, Sound} from '../src/moldloft/static/sound.js';
import {mixCue, renderCue, renderEdge, sampleRate, weightedEnergy} from '../src/moldloft/static/cues.js';
import {accentPitch, applyTheme, edgeChord} from '../src/moldloft/static/theme.js';
import {itemTone, ticketTone} from '../src/moldloft/static/ui.js';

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

test('bass is flat at the default and compensates without reversing volume steps', () => {
  assert.equal(bassGainDb(readSound(null).db), 0);
  assert.equal(bassGainDb(-48), 6);
  assert.equal(bassGainDb(-24), 3);
  assert.equal(bassGainDb(0), -3);
  for (let db = -47; db <= 0; db++) {
    const step = bassGainDb(db) - bassGainDb(db - 1);
    assert.ok(step <= 0 && step > -1, db + ' dB');
  }
});

test('match the hand mix before compression and preserve its processed output', () => {
  // [duration ms, output peak, input and output K-weighted energy] at 32 kHz.
  // Tolerances allow floating-point differences across JS engines.
  const references = {
    tick: [29, .17973, 1.09795, 1.09795], scan: [49, .26367, 3.32780, 3.32113],
    leaf: [60, .26014, 2.42590, 4.84031], press: [201, .39446, 21.27390, 20.07926],
    ticket: [232, .80041, 86.41753, 82.67740], note: [327, .64035, 57.45199, 114.63179],
    open: [156, .37122, 23.39523, 22.90860], close: [123, .37306, 25.80252, 20.51736],
    switch: [300, .46322, 140.86098, 111.95138], pin: [203, .49395, 62.72474, 59.51683],
    complete: [590, .44273, 186.91878, 161.46537],
  };
  const cursor = ['tick', 'scan', 'leaf'];
  for (const [name, [ms, expectedPeak, input, output]] of Object.entries(references)) {
    const mixed = mixCue(name);
    const samples = renderCue(name);
    assert.deepEqual(samples, renderCue(name));
    assert.equal(samples.length, ms * sampleRate / 1000, name);
    assert.equal(samples.length, mixed.length);
    assert.ok(Math.abs(10 * Math.log10(weightedEnergy(mixed) / input)) < .01, name + ' mix');
    assert.ok(Math.abs(10 * Math.log10(weightedEnergy(samples) / output)) < .01, name + ' output');
    assert.ok(samples.length < sampleRate * .6);
    assert.ok(Math.abs(samples[0]) < .00001 && Math.abs(samples.at(-1)) < .00001);
    const peak = Math.max(...samples.map(Math.abs));
    assert.ok(Math.abs(peak - expectedPeak) < .0001, name + ' peak');
    assert.ok(peak > .1 && peak < 1, name);
    if (cursor.includes(name)) {
      assert.ok(samples.length <= sampleRate * .06);
      assert.ok(peak < .27);
    }
  }
});

test('note and ticket output levels stay close for clicks and hovers across themes', () => {
  const power = samples => samples.reduce((sum, x) => sum + x * x, 0) / samples.length;
  for (const [paper, latch] of [['note', 'ticket'], ['leaf', 'scan']]) {
    for (const theme of ['endfield', 'loft', 'monokai']) {
      for (const tone of ['info', 'struct', 'danger']) {
        const steps = accentPitch(theme, tone);
        const note = renderCue(paper, steps);
        const ticket = renderCue(latch, steps);
        const difference = 10 * Math.log10(power(note) / power(ticket));
        assert.ok(Math.abs(difference) < .5, [paper, theme, tone, difference].join(' '));
        assert.ok(Math.max(...note.map(Math.abs)) < 1);
      }
    }
  }
});

test('ticket accents follow the active theme with the ready pitch as anchor', () => {
  const roles = [
    {status:'in_progress', blockers:[1]}, {status:'open', ready:true},
    {status:'done', blockers:[1]}, {status:'in_progress'},
  ].map(ticketTone);
  assert.deepEqual(roles, ['danger', 'info', 'struct', 'attn']);
  for (const theme of ['endfield', 'loft', 'monokai']) {
    const steps = roles.map(tone => accentPitch(theme, tone));
    assert.deepEqual(steps, theme === 'endfield' ? [-5, 0, 5, 10] : [-4, 0, 3, 5]);
    assert.equal(accentPitch(theme, ticketTone({status:'closed', blockers:[1]})), 0);
    assert.equal(accentPitch(theme, 'neutral'), 0);
  }
});

test('only the underlying verdict retunes a claim, including when its confirmation becomes stale', () => {
  const note = {kind:'claim',adoption_stale:true,open_challenges:['x']};
  for (const theme of ['endfield', 'loft', 'monokai']) {
    const pitch = state => accentPitch(theme,itemTone('note',{...note,state}));
    assert.equal(pitch('proposed'),0);
    assert.equal(pitch('supported'),theme === 'endfield' ? 5 : 3);
    assert.equal(pitch('contested'),theme === 'endfield' ? -5 : -4);
  }
});

test('every note variant matches its own blue RMS after compression, including gray paper contact', () => {
  const db = pcm => 10 * Math.log10(pcm.reduce((sum,x) => sum + x*x, 0) / pcm.length);
  for (const [name,ms,peak,level] of [['note',126,.44260,-22.04560],['leaf',44,.22566,-29.21683]]) {
    const gray = renderCue(name,null);
    assert.deepEqual(gray,renderCue(name,null));
    assert.equal(gray.length,ms * sampleRate / 1000);
    assert.ok(Math.abs(Math.max(...gray.map(Math.abs)) - peak) < .0001);
    assert.ok(Math.abs(gray[0]) + Math.abs(gray.at(-1)) < .00001);
    for (const steps of [null,0,3,5,-4,-5]) {
      const pcm = renderCue(name,steps);
      assert.ok(Math.abs(db(pcm) - level) < .0001, name + ' ' + steps);
      assert.ok(Math.max(...pcm.map(Math.abs)) < 1);
    }
  }
});

test('notes and tickets spread the same theme intervals by 100% and 140%, with hover eight semitones up', () => {
  function magnitude(samples, startMs, endMs, hz) {
    let real = 0, imag = 0;
    for (let i = startMs * sampleRate / 1000; i < endMs * sampleRate / 1000; i++) {
      const phase = 2 * Math.PI * hz * i / sampleRate;
      real += samples[i] * Math.cos(phase);
      imag += samples[i] * Math.sin(phase);
    }
    return Math.hypot(real, imag);
  }
  const offsets = [-5, -4, 0, 3, 5, 10];
  // Subtract the shared surface texture to isolate the quiet carrier before
  // the next pitched partial joins it.
  for (const [name, spread, shift, start, end] of [
    ['ticket', 1.4, 0, 32, 43], ['scan', 1.4, 8, 4, 41], ['note', 1, 0, 6, 38], ['leaf', 1, 8, 3, 45],
  ]) {
    const variants = offsets.map(steps => renderCue(name, steps));
    const mean = variants[0].map((_, i) => variants.reduce((sum, data) => sum + data[i], 0) / variants.length);
    const reference = weightedEnergy(mixCue(name));
    for (const [i, data] of variants.entries()) {
      const steps = offsets[i];
      const tone = data.map((value, j) => value - mean[j]);
      const strengths = offsets.map(n => magnitude(tone, start, end, 622 * 2 ** ((n * spread + shift) / 12)));
      assert.equal(offsets[strengths.indexOf(Math.max(...strengths))], steps);
      assert.equal(data.length, mean.length);
      assert.ok(Math.abs(10 * Math.log10(weightedEnergy(mixCue(name, steps)) / reference)) < .01);
      assert.ok(Math.max(...data.map(Math.abs)) < 1);
    }
  }
  for (const name of ['tick', 'press', 'complete']) assert.deepEqual(renderCue(name, 5), renderCue(name));
});

test('the ten edge pairs retain their voicings and match the processed open cue', () => {
  const pairs = [
    // Endpoint colors and the three pitches relative to blue for Endfield and B6.
    ['info','struct',   [-3,0,5],    [-4,0,3]],
    ['danger','info',   [-8,-5,0],   [-4,0,3]],
    ['struct','attn',   [2,5,10],    [-7,-4,3]],
    ['danger','attn',   [-5,3,10],   [-4,0,5]],
    ['danger','struct', [-5,-2,5],   [-4,0,3]],
    ['info','attn',     [0,3,10],    [-4,0,5]],
    ['muted','danger',  [-13,-10,-5],[-4,0,3]],
    ['muted','info',    [-8,-5,0],   [-4,0,3]],
    ['muted','struct',  [-3,0,5],    [-4,0,3]],
    ['muted','attn',    [2,5,10],    [-4,0,5]],
  ];
  const open = renderCue('open');
  const rms = data => Math.sqrt(data.reduce((sum,x) => sum + x*x,0) / data.length);
  for (const [a,b,fourths,sixth] of pairs) {
    for (const theme of ['endfield','loft','monokai']) {
      const chord = edgeChord(theme,a,b);
      assert.deepEqual(chord,edgeChord(theme,b,a));
      assert.deepEqual(chord.map(([step]) => step),theme === 'endfield' ? fourths : sixth);
      assert.deepEqual(chord.map(([,weight]) => weight).sort(),a === 'muted' ? [.32,.58,1] : [.46,1,1]);
      const pcm = renderEdge(chord);
      assert.equal(pcm.length,open.length);
      assert.notDeepEqual(pcm,open);
      assert.ok(Math.abs(20 * Math.log10(rms(pcm) / rms(open))) < .0001);
      assert.ok(Math.max(...pcm.map(Math.abs)) < 1);
    }
  }
});

test('matching or uncolored endpoints preserve the exact open sound', () => {
  for (const color of ['danger','info','struct','attn','muted']) {
    for (const other of [color,'neutral','info-soft',undefined]) {
      assert.equal(edgeChord('endfield',color,other),null);
    }
  }
  assert.deepEqual(renderEdge(null),renderCue('open'));
});

test('switching themes retunes live targets and reuses buffers by item sound and pitch', t => {
  const root = {dataset:{}};
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {value:{documentElement:root}, configurable:true});
  t.after(() => old ? Object.defineProperty(globalThis, 'document', old) : delete globalThis.document);
  let played;
  const sound = Object.assign(Object.create(Sound.prototype), {
    settings:{enabled:true}, buffers:new Map(), playing:new Set(),
    context:{
      state:'running',
      createBuffer: () => ({copyToChannel(data) { this.data = data; }}),
      createBufferSource: () => ({connect() {}, stop() {}, start() { played = this.buffer; }}),
    },
  });
  const node = {
    matches: query => query.split(', ').includes('.ticket'), closest: () => null,
    dataset:{itemTone:'attn'},
  };
  const event = {target:{closest:() => node}, pointerType:'mouse'};
  applyTheme('endfield');
  sound.activate(event);
  const fourth = played;
  assert.deepEqual(fourth.data, renderCue('ticket', 10));
  applyTheme('loft');
  sound.activate(event);
  const sixth = played;
  assert.deepEqual(sixth.data, renderCue('ticket', 5));
  applyTheme('monokai');
  sound.activate(event);
  assert.equal(played, sixth);
  applyTheme('endfield');
  sound.activate(event);
  assert.equal(played, fourth);
  node.dataset.itemTone = 'danger';
  sound.nextHover = 0;
  sound.hover(event);
  assert.deepEqual(played.data, renderCue('scan', -5));
  assert.equal(sound.buffers.size, 3);
  node.matches = query => query.split(', ').includes('.note');
  node.dataset.itemTone = 'struct';
  sound.activate(event);
  assert.deepEqual(played.data, renderCue('note', 5));
  applyTheme('loft');
  sound.activate(event);
  assert.deepEqual(played.data, renderCue('note', 3));
  sound.hovered = null;
  sound.nextHover = 0;
  sound.hover(event);
  assert.deepEqual(played.data, renderCue('leaf', 3));
  assert.equal(sound.buffers.size, 6);
  node.dataset.itemTone = 'muted';
  sound.activate(event);
  const gray = played;
  assert.deepEqual(gray.data,renderCue('note',null));
  node.dataset.itemTone = 'info';
  sound.activate(event);
  assert.deepEqual(played.data,renderCue('note',0));
  assert.notEqual(played,gray);
  node.dataset.itemTone = 'muted';
  applyTheme('endfield');
  sound.activate(event);
  assert.equal(played,gray);
  sound.hovered = null;
  sound.nextHover = 0;
  sound.hover(event);
  assert.deepEqual(played.data,renderCue('leaf',null));
  node.matches = query => query.split(', ').includes('.ticket');
  sound.activate(event);
  assert.deepEqual(played.data,renderCue('ticket',0));

  node.matches = query => query.split(', ').includes('.edge');
  node.dataset = {sourceTone:'info',targetTone:'info'};
  sound.activate(event);
  const open = played;
  assert.deepEqual(open.data,renderCue('open'));
  node.dataset.targetTone = 'struct';
  sound.activate(event);
  const blueGreen = played;
  assert.deepEqual(played.data,renderEdge([[-3,.46],[0,1],[5,1]]));
  node.dataset = {sourceTone:'struct',targetTone:'info'};
  sound.activate(event);
  assert.equal(played,blueGreen);
  node.dataset.targetTone = 'muted';
  sound.activate(event);
  assert.notDeepEqual(played.data,blueGreen.data);
  node.dataset.targetTone = 'info';
  applyTheme('monokai');
  sound.activate(event);
  const b6 = played;
  assert.deepEqual(b6.data,renderEdge([[-4,.46],[0,1],[3,1]]));
  applyTheme('loft');
  sound.activate(event);
  assert.equal(played,b6);
  delete node.dataset.targetTone;
  sound.activate(event);
  assert.equal(played,open);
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
  let contexts = 0, starts = 0, stops = 0, buffers = 0, filters = 0;
  const param = () => ({setTargetAtTime(...args) { this.target = args; }});
  const node = () => ({connect(next) { this.output = next; return next; }});
  class Context {
    constructor() { contexts++; this.state = 'running'; this.currentTime = 3; this.destination = {}; }
    createGain() { return {...node(), gain:param()}; }
    createBiquadFilter() { filters++; return {...node(), gain:param(), frequency:{}}; }
    createStereoPanner() { return {...node(), pan:{}}; }
    createBufferSource() { return {...node(), start() { starts++; }, stop() { stops++; }}; }
    createBuffer() { buffers++; return {copyToChannel() {}}; }
    async suspend() { this.state = 'suspended'; }
    async resume() { this.state = 'running'; }
  }
  const globals = {document:doc, window:{AudioContext:Context, innerWidth:800}, AudioContext:Context,
    localStorage:{getItem() { throw Error(); }, setItem() { throw Error(); }}};
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable:true});
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const sound = new Sound();
  sound.play('press');
  assert.equal(contexts, 0);
  sound.slider.valueAsNumber = -24;
  sound.slider.oninput();
  const down = () => doc.dispatchEvent(Object.assign(new Event('pointerdown'), {pointerType:'mouse'}));
  down();
  assert.equal(sound.bass.type, 'lowshelf');
  assert.equal(sound.bass.frequency.value, 220);
  assert.equal(sound.bass.gain.value, 3);
  assert.equal(sound.bass.output, sound.master);
  assert.equal(sound.master.output, sound.context.destination);
  assert.equal(sound.master.gain.value, amplitude(-24));
  for (let i = 0; i < 10; i++) sound.play('press');
  for (const source of sound.playing) assert.equal(source.output, sound.bass);
  assert.equal(contexts, 1);
  assert.equal(buffers, 1);
  assert.equal(starts - stops, 4);
  sound.toggle.checked = false;
  sound.toggle.onchange();
  assert.equal(sound.master.gain.target[0], 0);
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
  assert.deepEqual(sound.bass.gain.target, [-1.5, 3, .008]);
  assert.deepEqual(sound.master.gain.target, [amplitude(-6), 3, .008]);
  assert.equal(starts, 11, 'committing a slider step must not double the preview');
  sound.play('press', 200);
  const panner = [...sound.playing].at(-1).output;
  assert.equal(panner.output, sound.bass);
  assert.equal(panner.pan.value, -.16);
  assert.equal(filters, 1);
  assert.equal(buffers, 2, 'volume changes and panning reuse the press buffer');
  sound.context.createBuffer = () => { throw Error('output unavailable'); };
  sound.play('complete');
  assert.ok(sound.toggle.disabled);
});
