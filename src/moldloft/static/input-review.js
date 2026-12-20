import {markdown} from './markdown.js';
import {button, element, kindNames, stateNames} from './ui.js';

const prompts = [
  ['open_challenges', '反证待评估', '标为已评估', 'challenge_ack'],
  ['pending_supports', '待纳入依据', '纳入依据', 'basis_accept'],
];

// Put the decision next to the source text. A panel stays as it is until its
// target or source changes, so a replacement cannot be acknowledged in an old one.
export function inputReviews(graph, target, reference, review, shown = new Map()) {
  const panels = new Map();
  for (const [field, label, action, op] of prompts) {
    for (const id of target[field] || []) {
      const source = graph.notes.find(note => note.id === id);
      if (!source) continue;
      const key = JSON.stringify([field, target.version, id, source.version]);
      if (shown.has(key)) {
        panels.set(key, shown.get(key));
        continue;
      }
      const details = element('details', {className: 'input-review ' + field},
        element('summary', {}, element('strong', {text: label}), ' · ', source.title));
      const content = element('div', {className: 'input-review-body'});
      details.append(content);
      details.addEventListener('toggle', () => {
        if (!details.open || content.childElementCount) return;
        content.append(element('div', {className: 'muted',
          text: `${kindNames[source.kind]} · ${stateNames[source.state]} · ${id}`}));
        if (source.summary) content.append(element('p', {text: source.summary}));
        if (source.body) content.append(markdown(source.body, reference));
        const controls = element('div', {className: 'toolbar'},
          button('打开原文', () => reference(id), {className: 'text-link'}));
        if (target.in_graph) {
          controls.append(button(action, review(target, {op, note_id: target.id, source_note_id: id}, source)));
        } else controls.append(element('span', {className: 'muted', text: '显示在图谱上后可处理'}));
        content.append(controls);
      });
      panels.set(key, details);
    }
  }
  return panels;
}

export function reviewedLabel(when) {
  if (!when) return '反证已评估';
  const date = new Date(when);
  return Number.isNaN(date.getTime()) ? '反证已评估' :
    '反证已评估 · ' + date.toLocaleString('zh-CN', {hour12: false});
}
