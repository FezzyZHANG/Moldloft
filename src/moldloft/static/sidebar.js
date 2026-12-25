import {filterItems, foldedInferenceIds, groupKey, groupValue, notesOnly, productRole, productTitle} from './layout.js';
import {addNoteLink} from './knowledge.js';
import {api, graphPath, targetName} from './store.js';
import {bindForm, button, byId, element, itemTone, kindNames, noteKinds, options, priorities, showDialog, stateNames,
  statuses} from './ui.js';

const empty = text => element('p', {className: 'empty', text});
const statusText = new Map(statuses);
const priorityText = new Map(priorities);

const productOrder = {design:0, decision:1, question:2, source:3};

// Keep the source notes searchable even when the canvas draws their arguments as paths.
export function indexItems(graph, view) {
  const items = filterItems(graph, view);
  if (view.perspective === 'product') {
    items.notes.sort((a, b) => productOrder[productRole(a)] - productOrder[productRole(b)]);
  } else if (view.perspective === 'knowledge' && !view.search?.trim()) {
    const folded = foldedInferenceIds(graph, view);
    items.notes = items.notes.filter(note => !folded.has(note.id));
  }
  return items;
}

// Group achievement refers to all work in that group, independent of
// search, folded branches and surrounding context brought in by a match.
export function groupProgress(tickets) {
  const progress = new Map();
  for (const {group_name, status} of tickets) {
    if (!progress.has(group_name)) progress.set(group_name, {done:0, total:0});
    const count = progress.get(group_name);
    count.total++;
    if (status === 'done') count.done++;
  }
  return progress;
}

export class Sidebar {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    this.graphSelect = byId('graph-select');
    this.status = byId('status-filter');
    this.group = byId('group-filter');
    this.search = byId('search');
    this.jumps = document.querySelectorAll('.nav-jumps button');
    this.bind();
  }

  bind() {
    const {store, actions} = this;
    const run = actions.run;
    for (const jump of this.jumps) {
      jump.onclick = () => {
        const heading = byId(jump.getAttribute('aria-controls')).querySelector('h2');
        heading.focus({preventScroll: true});
        heading.scrollIntoView({block:'start'});
      };
    }
    const graphDialog = byId('graph-dialog');
    const graphControls = bindForm(graphDialog, async form => {
      const name = form.elements.namedItem('name').value.trim();
      const original = this.renaming;
      const graph = original ? await api(graphPath(original), 'PATCH', {name})
        : await api('/api/graphs', 'POST', {name});
      return () => run(async () => {
        await store.listGraphs();
        if (original) await store.refresh(original);
        else await actions.openGraph(graph.id);
      });
    });
    const open = renaming => run(() => actions.guard(() => {
      this.renaming = renaming ? store.graph.id : null;
      byId('graph-dialog-title').textContent = renaming ? '重命名图谱' : '新建图谱';
      graphControls.namedItem('name').value = renaming ? store.graph.name : '';
      showDialog(graphDialog);
    }));
    byId('new-graph').addEventListener('click', () => open(false));
    byId('rename-graph').addEventListener('click', () => open(true));
    byId('delete-graph').addEventListener('click', () => run(() => actions.guard(async () => {
      const {id, name} = store.graph;
      if (!confirm(`删除图谱「${name}」及其内容？`)) return;
      await api(graphPath(id), 'DELETE');
      await actions.openGraph('default');
      await store.listGraphs();
    })));

    const itemDialog = byId('item-dialog');
    this.itemControls = bindForm(itemDialog, async form => {
      const graph = store.graph;
      if (graph.id !== this.creatingIn) throw new Error('图谱已切换');
      const read = name => form.elements.namedItem(name);
      const fields = {title: read('title').value.trim()};
      const type = this.newType;
      const claim = this.forClaim;
      if (claim && claim.version !== graph.notes.find(n => n.id === claim.id)?.version) {
        throw new Error('命题已更新，请从命题重新创建');
      }
      let id;
      if (type === 'ticket') {
        const result = claim ? await store.mutate([
          {op: 'ticket_create', temp_id: 'new:ticket', fields},
          addNoteLink(graph, claim.id, {relation: 'tested_by', target_type: 'ticket', target_id: 'new:ticket'}),
        ]) : await api(`${graphPath(graph.id)}/tickets`, 'POST', {fields});
        id = result.created['new:ticket'];
      } else {
        Object.assign(fields, {kind: read('kind').value, in_graph: read('in_graph').checked});
        const suffix = () => [...crypto.getRandomValues(new Uint8Array(10))]
          .map(byte => byte.toString(16).padStart(2, '0')).join('');
        id = read('id').value || `n-${suffix()}`;
        if (claim) {
          fields.links = [{relation: 'supports', target_type: 'note', target_id: claim.id}];
          await store.mutate([{op: 'note_create', id, fields}]);
        } else await api(`${graphPath(graph.id)}/notes`, 'POST', {id, fields});
      }
      return () => run(async () => {
        await store.refresh(graph.id);
        await actions.select({type, id}, {reveal: true});
      });
    });
    options(this.itemControls.namedItem('kind'), noteKinds);
    this.itemControls.namedItem('kind').addEventListener('change', event => {
      byId('item-dialog-title').textContent = '新建' + kindNames[event.target.value];
    });

    this.graphSelect.addEventListener('change', () => {
      const id = this.graphSelect.value;
      this.graphSelect.value = store.graph?.id || '';
      run(() => actions.openGraph(id));
    });
    options(this.status, [['', '全部状态'], ['active', '未完成'], ['ready', '可执行'], ...statuses]);
    this.status.addEventListener('change', () => store.updateView({status: this.status.value}));
    this.group.addEventListener('change', () => store.updateView({group: this.group.value}));
    this.search.addEventListener('input', () => store.updateView({search: this.search.value}));
    byId('clear-proposals').addEventListener('click', () => run(() => actions.guard(async () => {
      if (!confirm('清除当前图谱中已应用、已拒绝和已过期的提案？')) return;
      const {graph, inspection} = store;
      await api(`${graphPath(graph.id)}/proposals/clear`, 'POST', {});
      if (inspection && inspection.status !== 'pending') await actions.select(null);
      await store.refresh(graph.id);
    })));
  }

  create(type, kind = 'note', claimId = null) {
    return this.actions.guard(() => {
      const claim = claimId && this.store.graph.notes.find(n => n.id === claimId);
      if (claimId && claim?.kind !== 'claim') throw new Error('命题已变更');
      const note = type === 'note';
      this.newType = type;
      this.forClaim = claim;
      this.creatingIn = this.store.graph.id;
      byId('item-dialog-title').textContent = note ? '新建' + kindNames[kind] : claim ? '新建验证工单' : '新建工单';
      const context = byId('item-context');
      context.hidden = !claim;
      if (claim) context.textContent = (note ? '支持命题 · ' : '检验命题 · ') + claim.title;
      byId('new-note-fields').hidden = !note;
      this.itemControls.namedItem('title').value = !note && claim ? ('验证 ' + claim.title).slice(0, 200) : '';
      this.itemControls.namedItem('id').value = '';
      this.itemControls.namedItem('kind').value = kind;
      this.itemControls.namedItem('kind').disabled = !!claim;
      this.itemControls.namedItem('in_graph').checked = true;
      showDialog(byId('item-dialog'));
    });
  }

  renderGraphs() {
    const {graph, graphs} = this.store;
    const choices = graphs.map(row => [row.id, row.id === graph?.id ? graph.name : row.name]);
    if (graph && !graphs.some(row => row.id === graph.id)) choices.push([graph.id, graph.name]);
    options(this.graphSelect, choices, graph?.id);
    this.graphSelect.disabled = !choices.length;
    const names = [...new Set(graph?.tickets.map(row => row.group_name) || [])].sort((a, b) => a.localeCompare(b));
    const groups = [['', '全部分组'], ...names.map(name => [groupValue(name), name || '未分组'])];
    if (!groups.some(([value]) => value === this.store.view.group)) this.store.view.group = '';
    options(this.group, groups, this.store.view.group);
    byId('rename-graph').disabled = !graph;
    byId('delete-graph').disabled = !graph || graph.id === 'default';
  }

  itemButton(type, row, {table = false} = {}) {
    const key = targetName(type, row.id);
    const role = type === 'note' && this.store.view.perspective === 'product' && productRole(row);
    const caption = role === 'design' ? productTitle(row) : row.title;
    const style = role ? ' product-' + role : '';
    const attributes = {'data-item': `${type}:${row.id}`, 'data-item-tone': itemTone(type, row, role)};
    if (table) {
      const node = button(caption, () => this.actions.pickNode(type, row.id), {
        ...attributes, className: 'item-button' + style, title: `${row.title} (${key})`,
      });
      node.prepend(element('span', {className: 'item-id', text: key, title:key}));
      return node;
    }
    if (type === 'ticket') {
      const status = statusText.get(row.status) || row.status;
      const node = button(null, () => this.actions.pickNode(type, row.id), {
        ...attributes, className: 'item-button ticket-item', title: `${row.title} (${key} · ${status})`,
      });
      node.append(
        element('span', {className: 'item-lead'},
          element('span', {className: 'item-id', text: key}),
          element('span', {className: `item-status status-${row.status}`, text: status})),
        element('span', {className: 'item-title', text: row.title}),
      );
      return node;
    }
    const node = button(null, () => this.actions.pickNode(type, row.id), {
      ...attributes, className: 'item-button note-item' + style, title: `${row.title} (${key})`,
    });
    node.append(
      element('span', {className: 'item-title', text: caption}),
      element('span', {className: 'item-id', text: key, title: key}),
      element('span', {className: 'item-note-meta'},
        element('span', {className: `item-state state-${row.state}`, text: stateNames[row.state] || row.state}),
        element('span', {className: `item-kind kind-${row.kind}`,
          text: role === 'design' ? '设计' : kindNames[row.kind], title: row.kind})),
    );
    return node;
  }

  renderProposals() {
    const {proposals, selection} = this.store;
    byId('proposal-list').replaceChildren(...(proposals.length ? proposals.map(proposal =>
      button(proposal.summary, () => this.actions.run(() => this.actions.select({type: 'proposal', id: proposal.id})), {
        className: 'item-button proposal-item', 'aria-current': selection?.id === proposal.id ? 'true' : null,
        title: proposal.applicable ? '待审核' : '待审核 · 当前不可应用',
        'data-item': `proposal:${proposal.id}`,
      })) : [empty('没有待审提案')]));
  }

  renderItems(reason) {
    const {graph, view, collapsed, selection} = this.store;
    if (!graph) return;
    this.renderProposals();
    const entering = this.mode !== view.mode;
    this.mode = view.mode;
    if (view.mode === 'overview') return;
    // Following a reference can change filters or unfold ancestors. Otherwise
    // keep the rows under the pointer and move only the two selection marks.
    const key = JSON.stringify([graph.id, graph.revision, view, [...view.types], [...collapsed]]);
    if (reason !== 'selection' || key !== this.indexKey) {
      this.renderIndex(graph, view, collapsed);
      this.indexKey = key;
    }
    const item = selection && CSS.escape(`${selection.type}:${selection.id}`);
    const regions = view.mode === 'list' ? '.nav-scroll, #list-view' : '.nav-scroll';
    for (const region of document.querySelectorAll(regions)) {
      const current = region.querySelector('[aria-current="true"]');
      const next = item && region.querySelector(`[data-item="${item}"]`);
      if (current !== next) {
        current?.removeAttribute('aria-current');
        next?.setAttribute('aria-current', 'true');
      }
      // Background refreshes must not interrupt someone reading elsewhere.
      if (entering || reason === 'open' || reason === 'selection') {
        next?.scrollIntoView({block:entering || reason === 'open' ? 'center' : 'nearest'});
      }
    }
  }

  renderIndex(graph, view, collapsed) {
    const focus = document.activeElement;
    const focusRegion = focus?.closest('#navigator, #list-view');
    const focusKey = focus?.dataset.item;
    if (this.search.value !== view.search) this.search.value = view.search;
    this.status.value = view.status;
    this.group.value = view.group;
    const onlyNotes = notesOnly(view.perspective);
    this.status.closest('.nav-filters').hidden = onlyNotes;
    byId('ticket-section').hidden = onlyNotes;
    byId('note-section').hidden = view.perspective === 'engineering' && view.engineeringScope === 'tickets';
    byId('reference-section').hidden = view.perspective === 'engineering';

    const {matching, included: shown, notes} = indexItems(graph, view);
    const progress = groupProgress(graph.tickets);
    const groups = new Map();
    const children = new Map();
    for (const row of graph.tickets) {
      if (!shown.has(row.id)) continue;
      const index = shown.has(row.parent_id) ? children : groups;
      const key = index === children ? row.parent_id : row.group_name;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(row);
    }
    const toggle = (key, label, group) => {
      const sign = collapsed.has(key) ? '+' : '−';
      const control = button(group ? null : sign, () => this.actions.collapse(key), {
        className: group ? 'tree-group-name' : 'tree-toggle', 'aria-expanded': !collapsed.has(key),
        'aria-label': label, 'data-item': `toggle:${key}`,
      });
      if (group) {
        const {done, total} = group;
        const hint = `全组完成 ${done} / ${total}`;
        control.title = label + ' · ' + hint;
        control.setAttribute('aria-label', control.title);
        const meter = element('span', {className:'group-progress', text:`${done}/${total}`});
        meter.style.setProperty('--done', 100 * done / total + '%');
        control.append(element('span', {className:'tree-toggle', text:sign}),
          element('span', {text:label}), meter);
      }
      return control;
    };
    const tree = rows => element('ul', {className: 'ticket-branches'}, ...rows.map(row => {
      const key = `t:${row.id}`;
      const branch = children.get(row.id);
      const item = this.itemButton('ticket', row);
      return element('li', {},
        element('div', {className: 'tree-row'},
          ...(branch ? [toggle(key, row.title)] : []), item),
        ...(branch && !collapsed.has(key) ? [tree(branch)] : []));
    }));
    byId('ticket-tree').replaceChildren(...(groups.size ?
      [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([name, rows]) => {
        const key = groupKey(name);
        const title = name || '未分组';
        return element('div', {className: 'tree-group'},
          toggle(key, title, progress.get(name)),
          ...(!collapsed.has(key) ? [tree(rows)] : []));
      }) : [empty('没有符合条件的工单')]));
    const counts = {'ticket-section': matching.length};
    for (const [name, active] of [['note', true], ['reference', false]]) {
      const rows = notes.filter(row => row.in_graph === active);
      counts[name + '-section'] = rows.length;
      const id = name + '-list';
      byId(id).replaceChildren(...(rows.length ? rows.map(row => this.itemButton('note', row)) :
        [empty('没有符合条件的笔记')]));
    }
    for (const jump of this.jumps) {
      const id = jump.getAttribute('aria-controls');
      jump.hidden = byId(id).hidden;
      jump.querySelector('b').textContent = counts[id];
    }
    if (view.mode === 'list') this.renderTable(matching, notes);
    if (focusKey && focusRegion && !focus.isConnected) {
      [...focusRegion.querySelectorAll('[data-item]')].find(node => node.dataset.item === focusKey)
        ?.focus({preventScroll: true});
    }
  }

  renderTable(tickets, notes) {
    const list = byId('list-view');
    const rows = [
      ...tickets.map(row => ['ticket', row, statusText.get(row.status), priorityText.get(row.priority), row.group_name || '未分组']),
      ...notes.map(row => ['note', row, stateNames[row.state] || row.state,
        this.store.view.perspective === 'product' && productRole(row) === 'design' ? '设计' : kindNames[row.kind],
        row.in_graph ? '图谱笔记' : '概览 / 参考']),
    ];
    if (!rows.length) {
      list.replaceChildren(empty('没有符合条件的项目'));
      return;
    }
    list.replaceChildren(element('table', {className: 'item-table'},
      element('thead', {}, element('tr', {}, ...['项目', '状态', '优先级 / 类型', '分组 / 位置']
        .map(text => element('th', {scope: 'col', text})))),
      element('tbody', {}, ...rows.map(([type, row, status, detail, group]) => {
        const item = this.itemButton(type, row, {table: true});
        return element('tr', {'data-item-tone': item.dataset.itemTone},
          element('td', {}, item),
          element('td', {}, element('span', {className: type === 'ticket' ?
            'item-status status-' + row.status : 'item-state state-' + row.state, text: status})),
          element('td', {text: detail}), element('td', {text: group}));
      }))));
  }
}
