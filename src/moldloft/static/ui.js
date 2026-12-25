export const byId = id => document.getElementById(id);

export function svg(tag, attributes = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function element(tag, {className, text, ...attributes} = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  for (const [key, value] of Object.entries(attributes)) {
    if (value != null) node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

export function button(text, action, attributes) {
  const node = element('button', {type: 'button', text, ...attributes});
  node.addEventListener('click', action);
  return node;
}

export function options(select, rows, value) {
  select.replaceChildren(...rows.map(([key, label]) => element('option', {value: key, text: label})));
  if (value !== undefined) select.value = value;
  return select;
}

export function field(label, control) {
  return element('label', {className: 'field'}, element('span', {text: label}), control);
}

export function diffBlock(diff) {
  return element('pre', {className: 'unified-diff'}, ...diff.trimEnd().split('\n').map(line =>
    element('span', {text: line || ' ', className: /^(---|\+\+\+|@@)/.test(line) ? 'diff-meta' :
      line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : ''})));
}

export function showDialog(dialog) {
  dialog.querySelector('[role="alert"]').textContent = '';
  if (!dialog.open) dialog.showModal();
}

export function bindForm(dialog, submit) {
  const form = dialog.querySelector('form');
  const status = dialog.querySelector('[role="alert"]');
  const confirm = form.querySelector('button[type="submit"]');
  let busy = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    status.textContent = '';
    busy = true;
    confirm.disabled = true;
    try {
      const after = await submit(form);
      dialog.close();
      await after?.();
    } catch (error) {
      if (!dialog.open) dialog.showModal();
      status.textContent = error.message;
    } finally {
      confirm.disabled = false;
      busy = false;
    }
  });
  dialog.querySelector('[data-close]').addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  return form.elements;
}

export const statuses = [
  ['open', '待办'], ['in_progress', '进行中'], ['done', '完成'], ['closed', '关闭'],
];

// Ticket accents and pitch share this precedence across views.
export function ticketTone({status, blockers, ready}) {
  if (status === 'closed') return 'muted';
  if (status === 'done') return 'struct';
  if (blockers?.length) return 'danger';
  if (status === 'in_progress') return 'attn';
  return ready ? 'info' : 'neutral';
}

const noteTones = {
  proposed:'info', open:'info', recorded:'info', active:'info',
  adopted:'struct', supported:'struct', accepted:'struct', resolved:'struct',
  refuted:'muted', retired:'muted', rejected:'muted', superseded:'muted', archived:'muted',
  contested:'danger',
};

// Cards, edge endpoints, lighting and sound share the underlying state.
// A stale confirmation changes the local stripe alone.
export function itemTone(type, row, role) {
  if (type === 'ticket') return ticketTone(row);
  if (role === 'source' && row.state !== 'contested') return 'muted';
  return noteTones[row.state] ?? 'info';
}

export const priorities = [['low', '低'], ['medium', '中'], ['high', '高']];
export const noteStates = {
  claim: ['proposed', 'supported', 'contested', 'refuted', 'superseded'],
  inference: ['proposed', 'accepted', 'rejected', 'superseded'],
  assumption: ['proposed', 'adopted', 'refuted', 'retired'],
  question: ['open', 'resolved'],
  evidence: ['recorded', 'superseded'],
  decision: ['proposed', 'accepted', 'superseded'],
  note: ['active', 'archived'],
};
export const kindNames = {claim: '命题', inference: '论证', assumption: '假设', question: '问题',
  evidence: '证据', decision: '决策', note: '笔记'};
export const noteKinds = Object.keys(noteStates).map(key => [key, kindNames[key] + ' · ' + key]);
export const stateNames = {proposed: '待审', supported: '有支持', contested: '有争议', refuted: '已否定',
  superseded: '已取代', accepted: '已接受', rejected: '已驳回', adopted: '已采纳', retired: '已停用',
  open: '未解', resolved: '已解', recorded: '已记录', active: '使用中', archived: '已归档'};
export const relationLabels = {requires: '依赖', assumes: '前提', supports: '支持', challenges: '反证',
  tested_by: '验证工单', relates: '关联', via: '展开论证', via_challenges: '展开反驳论证'};
export const fieldLabels = {title: '标题', description: '说明', tech_notes: '技术笔记', status: '状态',
  priority: '优先级', group_name: '分组', parent_id: '父工单', summary: '摘要', body: '正文',
  kind: '类型', state: '状态', in_graph: '显示在图谱上', links: '链接', symbol: '符号', claim: '主张',
  confirmed_basis: '确认时的依据与反证', seen_text: '下游对上游改写的核对（agent）'};
