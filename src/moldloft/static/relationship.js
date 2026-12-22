import {api, findItem, graphPath, targetName} from './store.js';
import {sameLink} from './knowledge.js';
import {button, byId, element, options, relationLabels, showDialog} from './ui.js';

const verdicts = {accepted: '认可', disputed: '存疑', rejected: '不认可'};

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
  return review ? (review.stale ? '需复核 · ' : '') + verdicts[review.state] : '评议';
}

export class RelationshipDialog {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    const dialog = this.dialog = byId('relationship-dialog');
    this.context = byId('relationship-context');
    this.error = dialog.querySelector('[role="alert"]');
    this.clear = dialog.querySelector('[data-clear]');
    this.submit = dialog.querySelector('[type="submit"]');
    this.recheck = dialog.querySelector('[data-recheck]');
    this.recheck.onclick = () => this.reload();
    this.state = options(dialog.querySelector('select'), [['', '请选择'], ...Object.entries(verdicts)]);
    this.state.options[0].disabled = true;
    this.rationale = dialog.querySelector('textarea');
    this.rationale.oncompositionstart = () => { this.composing = true; };
    this.rationale.oncompositionend = () => { this.composing = false; };
    dialog.oncancel = event => { if (!this.canLeave()) event.preventDefault(); };
    dialog.querySelector('[data-close]').onclick = () => { if (this.canLeave()) dialog.close(); };
    this.clear.onclick = () => {
      if (confirm('清除这条关系的判断和理由？关系本身会保留。')) void this.save(true);
    };
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      void this.save(false);
    };
  }

  get unsaved() {
    if (!this.dialog.open) return false;
    const {review} = this.current;
    return this.busy || this.composing || this.state.value !== (review?.state || '') ||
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
      this.state.value = review?.state || '';
      this.rationale.value = review?.rationale || '';
      showDialog(this.dialog);
    }));
  }

  inspect(row, compare = false) {
    const {graph} = this.store;
    this.dialog.querySelector('[data-upgrade]').hidden = graph.schema_version >= 4;
    const current = relationship(graph, row);
    const {link, source, target, review} = current;
    const endpoint = ref => {
      const item = findItem(graph, ref);
      const name = targetName(ref.type, ref.id);
      const text = [item.summary, item.body, item.description, item.tech_notes].filter(Boolean).join('\n\n');
      return element('div', {className:'relationship-end'},
        element('code', {className:'muted', text:name + ' · v' + item.version}),
        button(item.title, () => {
          if (graph.id !== this.store.graph.id || !this.canLeave()) return;
          this.dialog.close();
          this.actions.reference(name);
        }, {className:'text-link'}),
        ...(text ? [element('details', {}, element('summary', {text:'查看内容'}), element('pre', {text}))] : []));
    };
    const prior = review && (judgmentLabel(review) + ' · v' + review.source_version + ' → v' +
      review.target_version + ' · ' + new Date(review.reviewed_at).toLocaleString('zh-CN', {hour12:false}));
    this.context.replaceChildren(endpoint(source),
      element('strong', {text:'↓ ' + (relationLabels[link.relation] || '是以下工单的前置')}),
      endpoint(target), element('p', {className: review?.stale ? 'dirty' : 'muted', text: prior || '尚无判断'}));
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
