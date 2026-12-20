import {proposalPath, api} from './store.js';
import {button, byId, diffBlock, element, field, fieldLabels, relationLabels} from './ui.js';

const amendable = new Set(['title', 'description', 'tech_notes', 'group_name', 'summary', 'body', 'claim', 'symbol']);
const entityNames = {tickets: '工单', notes: '笔记', edges: '依赖', note_links: '笔记链接', anchors: '锚点'};
const changeNames = {create: '新增', delete: '删除', update: '修改'};
const stateNames = {pending: '待审核', expired: '已过期', applied: '已应用', rejected: '已拒绝'};
// Keep the recorded state and a short digest, which tell two confirmations apart.
const showBasis = value => value && Object.entries(JSON.parse(value))
  .map(([key, mark]) => key.startsWith('weighed_at:') ?
    `反证评估时间 · ${key.slice(11)}  ${mark || '应用时记录'}` :
    `${key}  ${mark.replace(/:(.{8}).*/, ' $1')}`.trim()).join('\n');
const readable = {confirmed_basis: showBasis, seen_text: value => value ? '待核对' : '已核对'};
const showValue = value => value === null ? '∅' : typeof value === 'string' ? value : JSON.stringify(value);
const showField = (name, value) => showValue(readable[name] ? readable[name](value) : value);

function changeTarget(entity, id) {
  if (entity === 'edges') return id.join(' → ');
  if (entity === 'note_links') {
    const [source, relation, type, target] = id;
    return `${source} · ${relationLabels[relation] || relation} · ${type === 'ticket' ? '#' : ''}${target}`;
  }
  return entity === 'tickets' && typeof id === 'number' ? '#' + id : id;
}

export class Review {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    this.root = byId('review');
    this.request = 0;
  }

  select(target) {
    const graphId = target ? this.store.graph?.id : null;
    if (target?.id === this.id && graphId === this.graphId) return;
    this.id = target?.id;
    this.graphId = graphId;
    this.proposal = null;
    this.message = null;
    this.live = false;
    this.busy = false;
    clearInterval(this.timer);
    this.request++;
    this.root.hidden = !this.id;
    this.root.replaceChildren();
    if (!this.id) return;
    this.root.append(element('p', {className: 'inspector-empty', text: '正在读取提案…'}));
    void this.refresh();
    this.timer = setInterval(() => this.refresh(), 5000);
  }

  async refresh() {
    if (!this.id || this.busy) return;
    const request = ++this.request;
    try {
      const proposal = await api(proposalPath(this.id));
      if (request !== this.request) return;
      if (proposal.graph_id !== this.store.graph?.id) throw new Error('该提案属于另一张图谱');
      const previous = this.proposal;
      const stale = !this.live;
      this.live = true;
      this.proposal = proposal;
      if (!previous) this.build();
      if (stale || JSON.stringify(previous) !== JSON.stringify(proposal)) {
        this.render();
        this.store.inspection = proposal;
        this.store.emit('inspection');
      }
      this.updateButtons();
    } catch (error) {
      if (request !== this.request) return;
      this.live = false;
      if (this.message) {
        this.reason.textContent = error.message;
        this.updateButtons();
      } else this.root.replaceChildren(element('p', {className: 'form-error', text: error.message}));
    }
  }

  build() {
    const {summary, rationale, operations, source, base_revision} = this.proposal;
    // CLI batches are applied directly; their rows record the write, not a human approval.
    this.direct = source === 'cli';
    this.amendments = operations.map((op, index) => {
      const text = Object.entries(op.fields || op.anchor || {})
        .filter(([key, value]) => amendable.has(key) && typeof value === 'string');
      if (!text.length) return null;
      const fields = text.map(([key, original]) => {
        const input = element('textarea', {rows: 2});
        input.value = original;
        return {key, original: input.value, input};
      });
      return {index, fields, section: element('details', {}, element('summary', {text: `${index + 1}. ${op.op}`}),
        ...fields.map(({key, input}) => field(fieldLabels[key] || key, input)))};
    }).filter(Boolean);
    this.status = element('span', {className: 'badge'});
    this.reason = element('p', {className: 'muted', role: 'status'});
    this.changesHeading = element('h3', {text: '提案变更'});
    this.changes = element('div');
    this.proposedSection = element('section', {className: 'inspector-section', hidden: ''});
    this.proposedChanges = element('div');
    this.proposedSection.append(element('h3', {text: '原提案变更（修订前）'}), this.proposedChanges);
    this.note = element('textarea', {rows: 3});
    this.message = element('p', {className: 'form-error', role: 'alert'});
    this.apply = button('应用批次', () => void this.decide('apply'), {className: 'accent'});
    this.reject = button('拒绝', () => void this.decide('reject'), {className: 'danger'});
    this.note.addEventListener('input', () => this.updateButtons());
    this.decision = element('section', {className: 'inspector-section'},
      ...this.amendments.length ? [element('details', {className: 'proposal-amendments'},
        element('summary', {text: '修订提案文字'}), ...this.amendments.map(({section}) => section))] : [],
      field('决定说明（拒绝时必填）', this.note),
      this.message, element('div', {className: 'toolbar'}, this.apply, this.reject));
    this.decision.querySelector('.proposal-amendments')?.addEventListener('input', () => {
      this.apply.textContent = this.edits().length ? '应用修订后的批次' : '应用批次';
    });
    this.record = element('section', {className: 'inspector-section', hidden: ''});
    this.root.replaceChildren(
      element('div', {className: 'inspector-heading'},
        element('span', {className: 'item-id', text: this.direct ? 'CLI 直接写入' : '提案简报'}),
        element('code', {text: `${source === 'mcp' ? 'MCP' : source} · r${base_revision}`}), this.status),
      element('header', {className: 'item-heading', 'data-series': this.direct ? 'CLI' : 'PROPOSAL'},
        element('h2', {text: summary})),
      ...(rationale ? [element('p', {className: 'proposal-rationale', text: rationale})] : []),
      element('div', {className: 'toolbar proposal-check'}, this.reason,
        button('重新检查适用性', () => void this.refresh(), {className: 'text-link'})),
      element('section', {className: 'inspector-section'}, this.changesHeading, this.changes),
      this.proposedSection,
      this.decision, this.record);
  }

  renderChangeList(container, items) {
    const open = new Set([...container.querySelectorAll('details[open]')].map(node => node.dataset.key));
    container.replaceChildren(...(items || []).map(change => {
      const {entity, id, action, fields} = change;
      const key = JSON.stringify([entity, id]);
      const style = {create: 'added', delete: 'deleted', update: 'changed'}[action];
      const details = element('details', {className: `proposal-change ${style}`, 'data-key': key,
        open: open.has(key) ? '' : null},
        element('summary', {text: `${changeNames[action]}${entityNames[entity]} · ${changeTarget(entity, id)}`}));
      // A single proposed Markdown edit can contain thousands of changed lines.
      details.addEventListener('toggle', () => {
        if (!details.open || details.childElementCount > 1) return;
        for (const [name, delta] of Object.entries(fields)) {
          details.append(element('div', {className: 'field-diff'},
            element('strong', {text: fieldLabels[name] || name}),
            delta.diff ? diffBlock(delta.diff) : element('div', {},
              element('pre', {className: 'removed', text: showField(name, delta.before)}),
              element('pre', {className: 'added', text: showField(name, delta.after)}))));
        }
      });
      return details;
    }));
    if (!(items || []).length) container.append(element('p', {className: 'empty', text: '暂无可显示的变更'}));
  }

  render() {
    const proposal = this.proposal;
    this.status.textContent = proposal.status === 'pending' && !proposal.applicable ?
      '当前不可应用' : stateNames[proposal.status];
    this.status.className = `badge ${proposal.applicable ? 'fresh' : ''}`;
    this.reason.textContent = proposal.reason || (proposal.applicable ? '当前版本可应用' : '');
    const amended = !this.direct && proposal.status === 'applied' && Array.isArray(proposal.proposed_changes)
      && Array.isArray(proposal.applied_changes)
      && JSON.stringify(proposal.proposed_changes) !== JSON.stringify(proposal.applied_changes);
    const label = proposal.status === 'applied' ? '实际应用变更' : '提案变更';
    this.changesHeading.textContent = `${label} · ${proposal.changes.length}`;
    this.renderChangeList(this.changes, proposal.changes);
    this.proposedSection.hidden = !amended;
    if (amended) this.renderChangeList(this.proposedChanges, proposal.proposed_changes);
    this.decision.hidden = proposal.status !== 'pending';
    this.record.hidden = proposal.status === 'pending';
    this.record.replaceChildren(...this.direct ? [element('h3', {text: '执行记录'}),
      element('p', {text: '本机 CLI 直接写入，未经人工审批。'})] : [element('h3', {text: '审核决定'}),
      element('p', {text: proposal.decision_note || stateNames[proposal.status]})]);
    this.updateButtons();
  }

  updateButtons() {
    this.apply.disabled = this.busy || !this.live || !this.proposal.applicable;
    this.reject.disabled = this.busy || !this.note.value.trim();
  }

  edits() {
    return this.amendments.flatMap(({index, fields}) => {
      const changed = Object.fromEntries(fields.filter(entry => entry.original !== entry.input.value)
        .map(({key, input}) => [key, input.value]));
      return Object.keys(changed).length ? [{op_index: index, fields: changed}] : [];
    });
  }

  async decide(method) {
    if (this.busy || this.proposal.status !== 'pending' || (method === 'apply' && !this.live)) return;
    const id = this.id;
    const graph = this.store.graph.id;
    const note = this.note.value.trim();
    this.busy = true;
    this.request++;
    this.message.textContent = '';
    this.updateButtons();
    try {
      const payload = method === 'apply' ? {edits: this.edits(), note} : {reason: note};
      await api(`${proposalPath(id)}/${method}`, 'POST', payload);
      this.actions.cue(method === 'apply' ? 'complete' : 'close');
    } catch (error) {
      if (this.id === id && this.graphId === graph) this.message.textContent = error.message;
      this.actions.report(error);
    } finally {
      if (this.id === id && this.graphId === graph) {
        this.busy = false;
        this.updateButtons();
      }
      await this.store.refresh(graph).catch(this.actions.report);
    }
  }
}
