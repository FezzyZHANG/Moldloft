import assert from 'node:assert/strict';
import test from 'node:test';
import {project} from '../src/moldloft/static/layout.js';
import {Palette} from '../src/moldloft/static/palette.js';
import {indexItems} from '../src/moldloft/static/sidebar.js';
import {findItem, readTarget} from '../src/moldloft/static/store.js';

const view = {perspective:'knowledge', knowledgeScope:'arguments'};
function fixture() {
  const note = (id, kind) => ({id, title:id, kind, in_graph:true, state:kind === 'evidence' ? 'recorded' : 'proposed'});
  const link = (source_note_id, relation, target_id, review) =>
    ({source_note_id, relation, target_type:'note', target_id, review});
  return {
    tickets:[], edges:[],
    notes:[note('n-left','evidence'), note('n-right','evidence'), note('n-why','inference'),
      note('n-result','claim'), note('n-unfinished','inference')],
    note_links:[
      link('n-left','supports','n-why',{state:'disputed'}),
      link('n-right','supports','n-why',{state:'accepted'}),
      link('n-why','challenges','n-result',{state:'accepted', stale:true}),
    ],
  };
}

test('knowledge index and table keep unfinished arguments and allow finding folded source notes', () => {
  const graph = fixture();
  const ids = fields => indexItems(graph, {...view, ...fields}).notes.map(row => row.id);
  for (const mode of ['graph','list']) {
    assert.deepEqual(ids({mode}), ['n-left','n-right','n-result','n-unfinished']);
    assert.deepEqual(ids({mode, search:'n-why'}), ['n-why']);
    assert.ok(ids({mode, perspective:'all'}).includes('n-why'));
  }
  assert.equal(findItem(graph, readTarget('n-why')), graph.notes[2]);
});

test('two paths sharing a conclusion offer each original judgment once', () => {
  const graph = fixture();
  const before = structuredClone(graph);
  const palette = Object.assign(Object.create(Palette.prototype), {
    store:{graph, view}, check:{}, dialog:{}, open(links) { this.links = links; },
  });
  palette.updateRelationships(project(graph, new Set(), view));
  assert.equal(palette.check.textContent, '2 条关系待核对');
  palette.check.onclick();
  assert.deepEqual(palette.links, new Set([graph.note_links[0], graph.note_links[2]]));
  assert.deepEqual(graph, before);
});
