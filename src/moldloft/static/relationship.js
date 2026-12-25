import {api, findItem, graphPath, targetName} from './store.js';
import {needsBasisReview, sameLink} from './knowledge.js';
import {button, byId, element, kindNames, options, relationLabels, showDialog, stateNames, svg} from './ui.js';

const verdicts = {accepted: '认可', disputed: '存疑', rejected: '不认可'};
const defaultState = 'accepted';

// Only concrete, directed records have identities. A projected edge may be
// reversed for drawing, routed to a collapsed group, or stand for many links.
export function relationship(graph, row) {
  const {blocker_id, blocked_id, source_note_id, relation, target_type, target_id} = row;
  const dependency = blocker_id != null;
  const actual = dependency
    ? graph.edges.find(e => e.blocker_id === blocker_id && e.blocked_id === blocked_id)
    : graph.note_links.find(e => e.source_note_id === source_note_id && sameLink(e, row));
  if (!actual) throw new Error('这条关系已不存在，请重新查看图谱。');
  const link = dependency ? {blocker_id, blocked_id} : {source_note_id, relation, target_type, target_id};
  const source = dependency ? {type:'ticket', id:blocker_id} : {type:'note', id:source_note_id};
  const target = dependency ? {type:'ticket', id:blocked_id} : {type:target_type, id:target_id};
  return {graphId: graph.id, revision: graph.revision, link, source, target, review: actual.review};
}

export function judgmentLabel(review) {
  return review ? (review.stale ? '需复核 · ' : '') + verdicts[review.state] : '默认认可';
}

function noteStatus(note) {
  return [stateNames[note.state], note.in_graph === false && '图谱外参考',
    needsBasisReview(note) && '依据待复核'].filter(Boolean).join(' · ');
}

// Keep filtered sources visible. Off-graph links remain inspectable but
// do not participate in the argument's joint basis.
function argumentInputs(graph, argument, follow) {
  const notes = new Map(graph.notes.map(note => [note.id, note]));
  const inputs = graph.note_links.filter(row => row.target_type === 'note' && row.target_id === argument.id &&
    ['assumes', 'supports', 'challenges'].includes(row.relation));
  const basis = row => row.relation !== 'challenges' && notes.get(row.source_note_id).in_graph !== false;
  const joint = inputs.filter(basis).length > 1;
  return inputs.map(row => {
    const note = notes.get(row.source_note_id);
    const role = (joint && basis(row) ? '共同' : '') + relationLabels[row.relation];
    const pending = row.relation === 'supports' && argument.pending_supports?.includes(note.id);
    const label = [role, pending && '待纳入依据', note.title, noteStatus(note)].filter(Boolean).join(' · ');
    const text = [note.summary, note.body].filter(Boolean).join('\n\n');
    return element('details', {className:'argument-input'},
      element('summary', {text:label}),
      button('查看' + kindNames[note.kind] + '与 Git 锚点', () => follow(note.id), {className:'text-link'}),
      ...(text ? [element('pre', {text})] : []),
      ...(row.review ? [element('p', {className:'muted',
        text:['关系判断', judgmentLabel(row.review), row.review.rationale].filter(Boolean).join(' · ')})] : []));
  });
}

export function judgmentIcon(review) {
  if (!review) return null;
  const icon = svg('svg', {class:'judgment-icon', width:18, height:18, viewBox:'0 0 18 18', 'aria-hidden':true});
  const ink = 'var(--accent-ink)';
  // Mask the underlying edge, including the gap in a double support line.
  icon.append(svg('circle', {cx:9, cy:9, r:9, fill:ink}));
  const mark = svg('g', {transform:review.stale ? 'translate(9 9) scale(.84)' : 'translate(9 9)'});
  const pen = {fill:'none', stroke:ink, 'stroke-width':2, 'stroke-linecap':'round', 'stroke-linejoin':'round'};
  if (review.state === 'accepted') {
    mark.append(svg('circle', {r:7, fill:'var(--struct)'}),
      svg('path', {...pen, d:'M-3.5 0 -1 2.5 3.7 -2.6'}));
  } else if (review.state === 'disputed') {
    mark.append(svg('path', {fill:'var(--attn)', d:'M-1 -7 Q0 -8 1 -7 L7 -1 Q8 0 7 1 L1 7 Q0 8 -1 7 L-7 1 Q-8 0 -7 -1 Z'}),
      svg('path', {...pen, 'stroke-width':1.7, d:'M-1.8 -2 C-1.4 -4.3 2 -4.1 2 -2 C2 -.5 0 -.7 0 .8'}),
      svg('circle', {cy:3.2, r:1, fill:ink}));
  } else if (review.state === 'rejected') {
    mark.append(svg('path', {fill:'var(--danger)', d:'M-3 -6 H3 L6 -3 V3 L3 6 H-3 L-6 3 V-3 Z'}),
      svg('path', {...pen, d:'M-2.5 -2.5 2.5 2.5 M-2.5 2.5 2.5 -2.5'}));
  }
  icon.append(mark);
  if (review.stale) icon.append(svg('circle', {cx:9, cy:9, r:8, fill:'none', stroke:'var(--ink)',
    'stroke-width':1.5, pathLength:40, 'stroke-dasharray':'7 3', 'stroke-dashoffset':-1.5}));
  return icon;
}

export class RelationshipDialog {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    const dialog = this.dialog = byId('relationship-dialog');
    this.context = byId('relationship-context');
    this.help = byId('relationship-help');
    this.defaultHelp = this.help.textContent;
    this.error = dialog.querySelector('[role="alert"]');
    this.clear = dialog.querySelector('[data-clear]');
    this.submit = dialog.querySelector('[type="submit"]');
    this.recheck = dialog.querySelector('[data-recheck]');
    this.recheck.onclick = () => this.reload();
    this.state = options(dialog.querySelector('select'), Object.entries(verdicts));
    this.rationale = dialog.querySelector('textarea');
    this.rationale.oncompositionstart = () => { this.composing = true; };
    this.rationale.oncompositionend = () => { this.composing = false; };
    dialog.oncancel = event => { if (!this.canLeave()) event.preventDefault(); };
    dialog.querySelector('[data-close]').onclick = () => { if (this.canLeave()) dialog.close(); };
    this.clear.onclick = () => {
      if (confirm('清除这条关系的判断和理由？关系会保留，并恢复为默认认可。')) void this.save(true);
    };
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      void this.save(false);
    };
  }

  get unsaved() {
    if (!this.dialog.open) return false;
    const {review} = this.current;
    return this.busy || this.composing || this.state.value !== (review?.state ?? defaultState) ||
      this.rationale.value !== (review?.rationale || '');
  }

  canLeave() {
    return !this.busy && !this.composing && (!this.unsaved || confirm('放弃未保存的关系判断？'));
  }

  setBusy(busy) {
    this.busy = busy;
    for (const control of [this.state, this.rationale, this.submit, this.recheck, this.clear]) control.disabled = busy;
  }

  open(row) {
    const id = this.store.graph.id;
    return this.actions.run(() => this.actions.guard(() => {
      if (this.dialog.open || this.store.graph.id !== id || this.store.preview) return;
      const {review} = this.inspect(row);
      this.state.value = review?.state ?? defaultState;
      this.rationale.value = review?.rationale || '';
      showDialog(this.dialog);
      this.dialog.scrollTop = 0;
    }));
  }

  inspect(row, compare = false) {
    const {graph} = this.store;
    this.dialog.querySelector('[data-upgrade]').hidden = graph.schema_version >= 4;
    const current = relationship(graph, row);
    const {link, source, target, review} = current;
    const output = findItem(graph, source).kind === 'inference' && ['supports', 'challenges'].includes(link.relation);
    const direction = link.relation === 'supports' ? '支持' : '反驳';
    this.help.textContent = output
      ? '只评议这条论证与命题之间的' + direction + '关系。保存不会改变论证状态，也不会确认依据或反证。'
      : this.defaultHelp;
    const follow = name => {
      if (graph.id !== this.store.graph.id || !this.canLeave()) return;
      this.dialog.close();
      this.actions.reference(name);
    };
    const endpoint = ref => {
      const item = findItem(graph, ref);
      const name = targetName(ref.type, ref.id);
      const text = [item.summary, item.body, item.description, item.tech_notes].filter(Boolean).join('\n\n');
      const argument = item.kind === 'inference';
      const status = argument ? '论证 · ' + noteStatus(item) + ' · ' : '';
      const title = argument ? '打开论证，编辑内容或查看 Git 锚点' : '查看详情';
      const card = element('div', {className:'relationship-end'},
        element('code', {className:argument && needsBasisReview(item) ? 'dirty' : 'muted',
          text:status + name + ' · v' + item.version}),
        button(item.title, () => follow(name), {className:'text-link', title}));
      if (text) {
        const content = element('pre', {text});
        card.append(argument ? content : element('details', {}, element('summary', {text:'查看内容'}), content));
      }
      if (output && argument) card.append(...argumentInputs(graph, item, follow));
      return card;
    };
    const prior = judgmentLabel(review) + (review
      ? ' · v' + review.source_version + ' → v' + review.target_version + ' · ' +
        new Date(review.reviewed_at).toLocaleString('zh-CN', {hour12:false})
      : ' · 尚未单独评议');
    this.context.replaceChildren(endpoint(source),
      element('strong', {text:'↓ ' + (output ? direction : relationLabels[link.relation] || '是以下工单的前置')}),
      endpoint(target), element('p', {className: review?.stale ? 'dirty' : 'muted', text: output ? '关系判断 · ' + prior : prior}));
    if (compare) {
      if (review?.rationale) this.context.append(element('pre', {text:review.rationale}));
      this.context.append(element('p', {className:'muted', text:'上方为最新记录。下方保留你的草稿，请核对后再保存。'}));
    }
    this.clear.hidden = !review;
    this.recheck.hidden = true;
    this.submit.hidden = false;
    this.current = current;
    return current;
  }

  // Refresh the facts only on an explicit request. Never resubmit the draft.
  async reload() {
    if (this.busy || this.composing) return;
    this.setBusy(true);
    const {graphId, link} = this.current;
    try {
      await this.store.refresh(graphId);
      if (this.store.graph.id !== graphId) throw new Error('已切换图谱，请复制草稿后返回原图谱。');
      this.inspect(link, true);
      this.error.textContent = '';
      this.context.focus();
      this.dialog.scrollTop = 0;
    } catch (error) {
      this.error.textContent = error.message;
    } finally {
      this.setBusy(false);
    }
  }

  async save(clear) {
    if (this.busy || this.composing || this.submit.hidden || (!clear && !this.state.value)) return;
    const {graphId, revision, link} = this.current;
    const state = clear ? null : this.state.value;
    const rationale = clear ? '' : this.rationale.value;
    this.error.textContent = '';
    if ([...rationale].length > 1000) {
      this.error.textContent = '理由超过 1,000 个字符，请缩短后重试。';
      return;
    }
    this.setBusy(true);
    try {
      if (this.store.graph.id !== graphId) throw new Error('已切换图谱，请复制草稿后返回原图谱。');
      await api(graphPath(graphId) + '/relationship-review', 'POST', {revision, link, state, rationale});
      this.dialog.close();
    } catch (error) {
      if (error.status === 409) {
        this.error.textContent = '图谱已更新。判断未保存，草稿已保留。请先核对新版本。';
        this.submit.hidden = this.clear.hidden = true;
        this.recheck.hidden = false;
      } else this.error.textContent = error.message;
      return;
    } finally {
      this.setBusy(false);
    }
    await this.actions.run(() => this.store.refresh(graphId));
  }
}
