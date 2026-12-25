import test from 'node:test';
import assert from 'node:assert/strict';

import {EDGE_TONES, nodeTone} from '../src/moldloft/static/canvas.js';
import {noteStates} from '../src/moldloft/static/ui.js';

test('nodeTone maps ticket states with the same precedence as card accents', () => {
  assert.equal(nodeTone({ticket: {status: 'closed', blockers: [1], ready: false}}), 'muted');
  assert.equal(nodeTone({ticket: {status: 'done', blockers: [1], ready: false}}), 'struct');
  assert.equal(nodeTone({ticket: {status: 'in_progress', blockers: [1], ready: false}}), 'danger');
  assert.equal(nodeTone({ticket: {status: 'open', blockers: [2], ready: false}}), 'danger');
  assert.equal(nodeTone({ticket: {status: 'in_progress', blockers: [], ready: false}}), 'attn');
  assert.equal(nodeTone({ticket: {status: 'open', blockers: [], ready: true}}), 'info');
  assert.equal(nodeTone({ticket: {status: 'open', blockers: [], ready: false}}), 'neutral');
});

test('all seven kinds start blue and follow the verdict independently of review hints', () => {
  const expected = {
    info: ['proposed','recorded','open','active'],
    struct: ['adopted','supported','accepted','resolved'],
    muted: ['archived','superseded','refuted','retired','rejected'],
    danger: ['contested'],
  };
  for (const [kind,states] of Object.entries(noteStates)) {
    assert.equal(nodeTone({note:{kind,state:states[0]}}),'info',kind);
    for (const state of states) {
      const note = {kind,state};
      const tone = Object.keys(expected).find(key => expected[key].includes(state));
      assert.equal(nodeTone({note}),tone,state);
      Object.assign(note,{adoption_stale:true,review_notes:['a'],open_challenges:['b'],pending_supports:['c']});
      assert.equal(nodeTone({note}),tone,state);
    }
  }
  assert.equal(nodeTone({note:{kind:'claim',state:'supported'},productRole:'source'}),'muted');
  assert.equal(nodeTone({note:{kind:'claim',state:'contested'},productRole:'source'}),'danger');
  assert.equal(nodeTone({note:{kind:'note',state:'archived'},productRole:'design'}),'muted');
});

test('group containers retain their semantic tones', () => {
  assert.equal(nodeTone({label: 'Group'}), 'struct');
  assert.equal(nodeTone(null), 'neutral');
  for (const tone of ['info', 'info-soft', 'attn', 'danger', 'struct', 'muted', 'neutral']) {
    assert.ok(EDGE_TONES.includes(tone));
  }
});
