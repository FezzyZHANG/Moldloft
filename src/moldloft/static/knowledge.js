// A link is owned by its source note. Inverse edits still go through the
// normal, revision-checked note_update batch with all other links preserved.
const sourceRelations = {
  assumption: ['assumes'], claim: ['assumes', 'tested_by'],
  evidence: ['supports', 'challenges'], inference: ['supports', 'challenges'],
};

// Use the snapshot's review hints independently of the authored verdict.
export const needsBasisReview = item => !!(item?.adoption_stale || item?.review_notes?.length);

// Confirming a note also records its incoming links, which have their own
// versions. Bind the edit to the graph that supplied the draft.
export function reviewsInputs(kind, state) {
  if (kind === 'assumption') return state === 'adopted';
  if (kind === 'claim') return state === 'supported' || state === 'contested';
  return kind === 'inference' && state === 'accepted';
}

export function outgoingRelations(kind) {
  if (kind === 'claim') return ['relates', ...sourceRelations.claim];
  return [...(sourceRelations[kind] || []), 'relates'];
}

export function canLink(kind, relation, type, targetKind) {
  if (relation === 'relates') return true;
  if (!sourceRelations[kind]?.includes(relation)) return false;
  if (relation === 'assumes' && type === 'note' && targetKind === 'claim') return false;
  if (kind === 'inference') return type === 'note' && targetKind === 'claim';
  if (kind === 'claim') {
    if (relation === 'tested_by') return type === 'ticket';
    return type === 'ticket' || targetKind === 'inference';
  }
  return true;
}

export const sameLink = (a, b) => a.relation === b.relation &&
  a.target_type === b.target_type && a.target_id === b.target_id;

export function linksFrom(graph, id) {
  return graph.note_links.filter(link => link.source_note_id === id)
    .map(({relation, target_type, target_id}) => ({relation, target_type, target_id}));
}

export function addNoteLink(graph, id, link) {
  const links = linksFrom(graph, id);
  if (links.some(row => sameLink(row, link))) throw new Error('此链接已存在');
  return {op: 'note_update', note_id: id, fields: {links: [...links, link]}};
}
