import {targetName} from './store.js';
import {byId, kindNames, stateNames} from './ui.js';

// Text for a human to inspect and edit. Only cite present records and their
// own titles. Proposals, private bodies and code excerpts stay out of the copy.
export function handoffText(graph, scope, items, bookmark) {
  const {tickets, notes, active, open, questions, decisions, done, writing} = items;
  const lines = [
    graph.name + ' · ' + scope + '（graph=' + graph.id + '，r' + graph.revision + '）',
    '上下文摘录 · ' + tickets.length + ' 工单 / ' + notes.length + ' 笔记',
  ];
  const seen = new Set();
  const add = (label, rows, limit = 2) => {
    const choices = rows.filter(item => !seen.has(item.id)).slice(0,limit);
    if (!choices.length) return;
    lines.push('', label);
    for (const item of choices) {
      seen.add(item.id);
      const id = targetName(item.kind ? 'note' : 'ticket',item.id);
      const review = item.adoption_stale || item.review_notes?.length;
      const context = item.kind ? kindNames[item.kind] + ' · ' + stateNames[item.state] : item.group_name;
      const tag = [context, review && '依据待复核'].filter(Boolean).join(' · ');
      lines.push('- ' + id + (tag ? ' [' + tag + ']' : '') + ' ' + item.title.replace(/\s+/g,' '));
    }
  };
  if (bookmark && (tickets.includes(bookmark) || notes.includes(bookmark))) add('接着看',[bookmark]);
  add('进行中',active);
  add('未解问题',questions);
  add('已采纳的决策',decisions);
  add('已完成',done);
  if (!active.length) add('待办',open);
  if (!decisions.length && !questions.length) add('相关笔记',writing);
  if (!seen.size) add('已关闭',tickets);
  return lines.join('\n');
}

export function bindHandoff(read) {
  const dialog = byId('handoff-dialog');
  const text = byId('handoff-text');
  const status = byId('handoff-status');
  const copy = byId('copy-handoff');
  byId('prepare-handoff').onclick = () => {
    text.value = read();
    text.setSelectionRange(0,0);
    status.textContent = '';
    dialog.showModal();
    text.scrollTop = 0;
  };
  dialog.addEventListener('close', () => { text.value = ''; });
  text.oninput = () => { status.textContent = ''; };
  copy.onclick = async () => {
    const value = text.value;
    copy.disabled = true;
    try {
      await navigator.clipboard.writeText(value);
      if (text.value === value) status.textContent = '已复制到剪贴板';
    } catch {
      if (text.value !== value) return;
      text.focus();
      text.select();
      status.textContent = '浏览器未允许自动复制，已选中文本，请手动复制。';
    } finally { copy.disabled = false; }
  };
}
