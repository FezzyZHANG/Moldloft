import {AnchorPanel} from './anchors.js';
import {AttentionSaver, ItemDraft} from './draft.js';
import {inputReviews, reviewedLabel} from './input-review.js';
import {addNoteLink, canLink, linksFrom, outgoingRelations, reviewsInputs, sameLink} from './knowledge.js';
import {judgmentIcon, judgmentLabel} from './relationship.js';
import {productRole} from './layout.js';
import {markdown} from './markdown.js';
import {api, findItem, graphPath, readTarget, targetName} from './store.js';
import {bindForm, button, byId, element, field, fieldLabels, itemTone, kindNames, noteKinds, noteStates, options, priorities,
  relationLabels, showDialog, stateNames, statuses} from './ui.js';

// Repeating the confirmed state acknowledges the current text, inputs and challenges.
const confirmations = {
  assumption: {state: 'adopted', label: '重新采纳前提'},
  claim: {state: 'supported', label: '重新确认命题'},
  inference: {state: 'accepted', label: '重新接受论证'},
};
const ticketFields = ['title', 'description', 'tech_notes', 'status', 'priority', 'group_name', 'parent_id'];
const noteFields = ['title', 'summary', 'body', 'kind', 'state', 'in_graph', 'links'];
const saveLabels = {clean: '已保存', dirty: '未保存', saving: '保存中…', error: '保存失败', conflict: '版本冲突'};
const statusNames = new Map(statuses);
const priorityNames = new Map(priorities);

function confirmRemoval(record) {
  return !record?.review || confirm('移除这条关系会一并删除它的判断和理由。确定移除？');
}

export class Inspector {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    this.root = byId('inspector');
    this.anchorSection = element('section', {className: 'inspector-section', tabindex: -1});
    this.anchors = new AnchorPanel(store, actions, this.anchorSection);
    this.bind();
  }

  bind() {
    const {store, actions, root} = this;
    const move = byId('move-dialog');
    this.moveControls = bindForm(move, async form => {
      const target_graph_id = form.elements.namedItem('target_graph_id').value;
      const {id, revision} = this.moving;
      const result = await api(`/api/tickets/${id}/move`, 'POST', {target_graph_id, revision});
      return () => actions.run(async () => {
        await actions.openGraph(result.graph_id, {type: 'ticket', id});
        await store.listGraphs();
      });
    });
    const dependency = byId('dependency-dialog');
    this.dependencyControls = bindForm(dependency, async form => {
      const {id, prerequisite} = this.linking;
      const other = Number(form.elements.namedItem('ticket_id').value);
      await store.mutate([this.edge(prerequisite ? other : id, prerequisite ? id : other, 'edge_add')]);
      return () => actions.run(() => store.refresh());
    });

    root.addEventListener('focusout', event => {
      if (root.contains(event.relatedTarget)) return;
      const saver = this.saver;
      setTimeout(() => {
        if (saver && saver === this.saver && !root.contains(document.activeElement)) this.save();
      }, 0);
    });
    document.addEventListener('pointerdown', event => {
      if (!root.contains(event.target)) this.save();
    }, true);
    root.addEventListener('compositionstart', () => this.saver?.compositionStart());
    root.addEventListener('compositionend', () => {
      const saver = this.saver;
      // The final input event can follow compositionend.
      setTimeout(() => {
        saver?.compositionEnd();
        if (saver && saver === this.saver) this.sync();
      }, 0);
    });
    window.addEventListener('blur', () => this.save());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.save(); });
    document.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' || !this.draft) return;
      event.preventDefault();
      this.save();
    });
  }

  get unsaved() { return !!(this.draft?.dirty || this.draft?.pending || this.saver?.composing); }

  save() {
    if (!this.unsaved) return;
    void this.saver.leave().catch(() => this.renderSave());
  }

  beforeAction(action) {
    return this.saver ? this.saver.beforeAction(action) : action();
  }

  current(target = this.target) {
    const graph = this.store.graph;
    const row = findItem(graph, target);
    if (!row) return null;
    const item = {...row, revision: graph.revision};
    if (target.type === 'note') item.links = linksFrom(graph, row.id);
    return item;
  }

  render(reason) {
    const {selection, graph} = this.store;
    const target = selection?.type === 'proposal' ? null : selection;
    this.root.hidden = selection?.type === 'proposal';
    const key = target ? JSON.stringify([graph.id, target.type, target.id]) : '';
    if (key !== this.key) {
      this.key = key;
      this.target = target;
      this.draft = this.saver = null;
      this.build();
    } else if (this.draft && reason === 'snapshot') {
      this.sync();
    }
    if (target && this.draft && ['open', 'selection', 'snapshot', 'drift'].includes(reason)) {
      this.anchors.render(target);
      const count = graph.anchors.filter(a => a.target_type === target.type && a.target_id === target.id).length;
      this.anchorJump.hidden = !count;
      this.anchorJump.textContent = '代码锚点 · ' + count;
    }
  }

  sync() {
    if (this.saver.composing) return;
    const current = this.current();
    if (current && current.revision < this.draft.base?.revision) return;
    this.draft.observe(current);
    if (this.draft.state === 'clean' && !current) return this.build();
    if (this.draft.state === 'clean') this.syncControls();
    else this.renderRelations();
    this.renderSave();
  }

  build() {
    const current = this.current();
    this.root.replaceChildren();
    if (!current) {
      this.draft = this.saver = null;
      this.root.append(element('p', {className: 'inspector-empty',
        text: this.target ? '此项目已被移除' : '选择工单、笔记或待审提案'}));
      return;
    }
    const target = this.target;
    const isTicket = target.type === 'ticket';
    const graphId = this.store.graph.id;
    this.controls = new Map();
    this.stateRevision = null;
    this.linksRevision = null;
    this.ownSaves = new Map();
    this.draft = new ItemDraft(async (base, fields) => {
      const path = `${graphPath(graphId)}/${target.type}s/${encodeURIComponent(target.id)}`;
      const payload = {version: base.version, fields};
      if (isTicket && ('group_name' in fields || 'parent_id' in fields)) payload.revision = base.revision;
      if (!isTicket && reviewsInputs(fields.kind ?? base.kind, fields.state)) {
        // An earlier text save can complete after the state has been chosen.
        payload.revision = this.stateRevision ?? base.revision;
      }
      if (fields.links) {
        // Neither a later state choice nor an in-flight text save can authorize dropping a newer judgment.
        payload.revision = Math.min(this.linksRevision ?? base.revision, payload.revision ?? base.revision);
      }
      try {
        const result = await api(path, 'PATCH', payload);
        if (isTicket && fields.status === 'done' && base.status !== 'done') this.actions.cue('complete');
        const version = result.versions[`${target.type}:${target.id}`] ?? base.version;
        if (version > base.version) this.ownSaves.set(base.version, version);
        await this.store.refresh(graphId).catch(this.actions.report);
        return {...base, ...fields, revision: result.revision, version};
      } catch (error) {
        if (error.status === 409 || error.status === 404) {
          setTimeout(() => this.store.refresh(graphId).catch(this.actions.report), 0);
        }
        throw error;
      }
    }, () => {
      if (!this.draft) return;
      this.renderSave();
      if (this.wasSaving && !this.draft.pending && !this.draft.error) {
        const draft = this.draft;
        queueMicrotask(() => { if (this.draft === draft) this.sync(); });
      }
      this.wasSaving = !!this.draft.pending;
    }, isTicket ? ticketFields : noteFields);
    this.saver = new AttentionSaver(this.draft, () => this.root.contains(document.activeElement));
    this.saveStatus = element('span', {className: 'save-status', role: 'status'});
    this.conflict = element('section', {className: 'conflict-box', 'aria-label': '未保存草稿', hidden: ''});
    this.edit = button('编辑', () => this.toggleEditor());
    this.identity = element('span', {className: 'item-id', text: isTicket ? '工单' : kindNames[current.kind]});
    const id = targetName(target.type, target.id);
    const title = element('div', {className: 'inspector-heading'},
      this.identity, element('code', {text: id, title: id}), this.saveStatus, this.edit);
    this.readHeader = element('header', {className: 'item-heading', 'data-type':target.type});
    this.readBody = element('article', {className: 'item-reading'});
    this.readVersion = null;
    this.fields = element('div', {className: 'editor-fields', hidden: ''});
    this.reviewScope = null;
    this.quick = element('div', {className: 'toolbar inspector-actions'});
    this.relations = element('section', {className: 'inspector-section', tabindex: -1});
    this.reviewPanels = new Map();
    this.reviewInputs = element('section', {className: 'input-reviews', 'aria-label': '待核对材料'});
    this.anchorJump = button('代码锚点', () => this.jump(this.anchorSection), {className: 'text-link'});
    this.jumps = element('nav', {className: 'item-jumps', 'aria-label':'跳至关联内容'});
    this.root.append(title, this.conflict, this.readHeader, this.jumps, this.reviewInputs, this.readBody,
      this.fields, this.quick, this.relations, this.anchorSection);
    this.draft.load(current);
    this.syncControls();
  }

  // Parent and link pickers can list the entire graph. Build them only for editing.
  buildEditor() {
    const {fields} = this;
    fields.append(this.text('title', 200));
    if (this.target.type === 'ticket') {
      fields.append(element('div', {className: 'field-grid'},
        this.select('status', statuses), this.select('priority', priorities)),
      element('div', {className: 'field-grid'},
        this.text('group_name', 80), this.select('parent_id', [], select => select.value ? Number(select.value) : null)),
      this.markdownField('description'), this.markdownField('tech_notes'));
    } else {
      const kind = this.select('kind', noteKinds, select => {
        this.draft.set('state', noteStates[select.value][0]);
        this.syncNoteStates(select.value);
        return select.value;
      });
      this.reviewScope = element('div', {className: 'muted', role: 'status', hidden: ''});
      fields.append(element('div', {className: 'field-grid'}, kind, this.select('state', [])), this.reviewScope,
        this.control('in_graph', element('input', {type: 'checkbox'}), node => node.checked, true),
        this.text('summary', 1000, true), this.markdownField('body'));
    }
  }

  jump(section) {
    section.focus({preventScroll: true});
    section.scrollIntoView({block: 'start'});
  }

  toggleEditor(focus = 'title') {
    if (this.fields.hidden) {
      this.readOffset = this.root.scrollTop;
      this.setEditing(true);
      this.controls.get(focus).node.focus();
      return;
    }
    const draft = this.draft;
    // Leave the controls mounted through composition and the entire save.
    return this.actions.run(() => this.beforeAction(() => {
      if (draft !== this.draft) return;
      this.setEditing(false);
      this.root.scrollTop = this.readOffset;
    }));
  }

  setEditing(editing) {
    this.fields.hidden = !editing;
    this.readHeader.hidden = this.readBody.hidden = this.jumps.hidden = editing;
    this.edit.textContent = editing ? '保存并阅读' : '编辑';
    this.edit.classList.toggle('accent', editing);
    this.syncControls();
  }

  renderReading() {
    const item = this.draft.base;
    const ticket = this.target.type === 'ticket';
    const parent = ticket && item.parent_id ? findItem(this.store.graph, {type: 'ticket', id: item.parent_id}) : null;
    // Keep text selections and expanded technical notes intact on unrelated refreshes.
    if (this.readVersion === item.version && this.parentTitle === parent?.title) return;
    this.readVersion = item.version;
    this.parentTitle = parent?.title;
    if (!ticket) this.identity.textContent = kindNames[item.kind];
    this.readHeader.dataset.series = (ticket ? 'Ticket' : item.kind).toUpperCase() + '   /   V' + item.version;
    const reference = ref => this.actions.reference(ref);
    const meta = ticket ?
      [statusNames.get(item.status), priorityNames.get(item.priority) + '优先级', item.group_name] :
      [stateNames[item.state], item.in_graph ? '图谱笔记' : '概览 / 参考'];
    this.readHeader.replaceChildren(element('h2', {text: item.title}),
      element('div', {className: 'item-context'}, ...meta.filter(Boolean).map(text => element('span', {text}))));
    if (parent) this.readHeader.append(button(`父工单 #${parent.id} · ${parent.title}`,
      () => reference(`#${parent.id}`), {className: 'text-link'}));
    const key = ticket ? 'description' : 'body';
    this.readBody.replaceChildren();
    if (!ticket && item.summary && item.summary !== item.body) {
      this.readBody.append(element('p', {className: 'reader-summary', text: item.summary}));
    }
    if (item[key]) this.readBody.append(markdown(item[key], reference));
    if (ticket && item.tech_notes) {
      const tech = element('details', {className: 'tech-reading', open: item.description ? null : ''},
        element('summary', {text: fieldLabels.tech_notes}));
      tech.addEventListener('toggle', () => {
        if (tech.open && tech.childElementCount === 1) tech.append(markdown(item.tech_notes, reference));
      });
      this.readBody.append(tech);
    }
    if (!this.readBody.childElementCount && !item.summary) {
      this.readBody.append(button('补充' + fieldLabels[key], () => this.toggleEditor(key), {className: 'text-link'}));
    }
  }

  control(key, node, read = control => control.value, toggle = false) {
    this.controls.set(key, {node, read});
    node.addEventListener(node.matches('select, [type=checkbox]') ? 'change' : 'input', () => {
      if (key === 'state') this.stateRevision = this.store.graph.revision;
      this.draft.set(key, read(node));
      if (key === 'kind') {
        this.renderQuick();
        this.renderRelations();
      }
      if (key === 'parent_id') this.updateGroupControl();
    });
    if (toggle) return element('label', {className: 'toggle'}, node, fieldLabels[key]);
    return field(fieldLabels[key], node);
  }

  text(key, maxlength, multiline = false) {
    return this.control(key, element(multiline ? 'textarea' : 'input', {maxlength, rows: multiline ? 3 : null}));
  }

  select(key, values, read) {
    return this.control(key, options(element('select'), values), read);
  }

  markdownField(key) {
    const editor = element('textarea', {rows: 5, maxlength: 20000, 'aria-label': fieldLabels[key]});
    this.control(key, editor);
    const preview = element('div', {hidden: ''});
    const edit = button('编辑', () => toggle(false), {'aria-pressed': 'true'});
    const read = button('预览', () => toggle(true), {'aria-pressed': 'false'});
    const update = () => {
      if (!preview.hidden) preview.replaceChildren(markdown(editor.value, ref => this.actions.reference(ref)));
    };
    function toggle(show) {
      preview.hidden = !show;
      editor.hidden = show;
      read.setAttribute('aria-pressed', show);
      edit.setAttribute('aria-pressed', !show);
      update();
    }
    this.controls.get(key).update = update;
    return element('div', {className: 'markdown-field'},
      element('div', {className: 'section-heading'}, element('span', {text: fieldLabels[key]}),
        element('div', {className: 'segmented'}, edit, read)), editor, preview);
  }

  syncNoteStates(kind) {
    const states = noteStates[kind];
    options(this.controls.get('state').node, states.map(state => [state, stateNames[state] + ' · ' + state]),
      this.draft.values.state);
    const prompts = {
      claim: ['适用范围、条件和局限', '写下可检验的判断，以及什么结果会改变它。'],
      inference: ['方法与前提', '说明如何从下面列出的依据得出或质疑命题。'],
    };
    const [summary, body] = prompts[kind] || ['', ''];
    this.controls.get('summary').node.placeholder = summary;
    this.controls.get('body').node.placeholder = body;
    this.identity.textContent = kindNames[kind];
  }

  updateGroupControl() {
    const {parent_id, group_name} = this.draft.values;
    const group = this.controls.get('group_name').node;
    group.disabled = parent_id !== null;
    group.value = this.store.graph.tickets.find(row => row.id === parent_id)?.group_name ?? group_name;
  }

  syncControls() {
    if (this.fields.hidden) this.renderReading();
    else this.syncEditor();
    this.renderQuick();
    this.renderRelations();
  }

  syncEditor() {
    if (!this.controls.size) this.buildEditor();
    const {values} = this.draft;
    const {graph} = this.store;
    if (this.target.type === 'ticket') {
      const excluded = new Set([this.target.id]);
      const children = new Map();
      for (const row of graph.tickets) {
        if (!children.has(row.parent_id)) children.set(row.parent_id, []);
        children.get(row.parent_id).push(row.id);
      }
      for (const id of excluded) for (const child of children.get(id) || []) excluded.add(child);
      options(this.controls.get('parent_id').node, [['', '无父工单'], ...graph.tickets
        .filter(row => !excluded.has(row.id)).map(row => [row.id, `#${row.id} ${row.title}`])]);
    } else this.syncNoteStates(values.kind);
    for (const [key, {node, update}] of this.controls) {
      if (node.type === 'checkbox') node.checked = values[key];
      else if (node.value !== String(values[key] ?? '')) node.value = values[key] ?? '';
      update?.();
    }
    if (this.target.type === 'ticket') this.updateGroupControl();
  }

  renderSave() {
    const draft = this.draft;
    if (!draft || !this.saveStatus) return;
    if (this.target.type === 'note' && this.reviewScope) {
      const {kind, state} = draft.values;
      this.reviewScope.hidden = !!draft.conflict || state === draft.base?.state || !reviewsInputs(kind, state);
      this.reviewScope.textContent = state === 'contested' ?
        '保存时将当前反证标为已评估。以后新增或改写的反证会再次提醒。' :
        '保存时将确认当前全部依据，并把现有反证标为已评估。';
    }
    if (this.saveStatus.dataset.state !== draft.state) {
      this.saveStatus.textContent = saveLabels[draft.state];
      this.saveStatus.dataset.state = draft.state;
    }
    const box = this.conflict;
    if (box.hidden && (draft.conflict || draft.error)) this.root.scrollTop = 0;
    box.hidden = !draft.conflict && !draft.error;
    if (box.hidden) return;
    const current = this.current();
    const conflict = draft.conflict;
    box.replaceChildren(element('strong', {text: conflict ? '版本冲突 · 本地草稿已保留' : '保存失败 · 本地草稿已保留'}));
    if (draft.error && !conflict) box.append(element('p', {text: draft.error.message}));
    if (!conflict) {
      box.append(button('重试保存', () => this.save()));
      return;
    }
    const usable = current && !conflict.deleted && !(current.version < conflict.current?.version) &&
      !(current.revision < conflict.revision) && (Number.isInteger(conflict.revision) || current.version !== draft.base.version ||
        current.revision !== draft.base.revision);
    if (usable) {
      const recheck = this.target.type === 'note' && reviewsInputs(draft.values.kind, draft.patch.state);
      if (recheck) box.append(element('p', {text: '图谱已变更，请先核对最新依据与反证。合入文字后需重新选择状态。'}));
      const describe = value => typeof value === 'string' ? value : JSON.stringify(value ?? null);
      for (const [key, value] of Object.entries(draft.patch)) {
        if (key === 'links') {
          for (const link of this.store.graph.note_links) {
            if (link.source_note_id !== current.id || !link.review || value.some(row => sameLink(row, link))) continue;
            const label = relationLabels[link.relation] + ' → ' + targetName(link.target_type, link.target_id);
            box.append(element('strong', {text: '合入后将移除「' + label + '」及其判断和理由'}),
              element('pre', {text: judgmentLabel(link.review) + '\n' + link.review.rationale}));
          }
        }
        box.append(element('details', {}, element('summary', {text: fieldLabels[key]}),
          element('pre', {text: `服务器\n${describe(current[key])}\n\n本地草稿\n${describe(value)}`})));
      }
      box.append(element('div', {className: 'toolbar'}, button('采用服务器版本', () => {
        draft.load(current);
        this.syncControls();
      }), button(recheck ? '保留文字，重新核对' : '将草稿合入最新版本', () => {
        this.linksRevision = current.revision;
        draft.rebase(current);
        if (recheck) {
          draft.set('state', draft.values.kind === current.kind ? current.state : noteStates[draft.values.kind][0]);
        }
        this.syncControls();
        if (!recheck) this.save();
      })));
    } else if (conflict.deleted) {
      box.append(element('p', {text: '此项目已被移除。可以从编辑器复制草稿内容。'}),
        button('放弃草稿', () => { draft.load(null); this.build(); }));
    } else box.append(button('重新读取服务器版本', () => this.actions.run(() => this.store.refresh())));
  }

  edge(blocker_id, blocked_id, op) { return {op, blocker_id, blocked_id}; }

  runAfterSave(action) {
    return () => this.actions.run(() => this.actions.guard(action));
  }

  reviewAction(row, operation, source) {
    // Capture the base now. Saving another draft or polling the server
    // between reading and clicking must never advance it.
    const graph = {id: row.graph_id, revision: row.revision};
    const {ownSaves} = this;
    return this.runAfterSave(async () => {
      // Reviewing one source depends on two notes. Text saved from this inspector is known to the reader.
      let {version} = row;
      while (ownSaves.has(version)) version = ownSaves.get(version);
      const versions = source && {[`note:${row.id}`]: version, [`note:${source.id}`]: source.version};
      try {
        await this.store.mutate([operation], graph, versions);
      } catch (error) {
        if (error.status !== 409) throw error;
        await this.store.refresh(graph.id);
        throw new Error(source ? '目标或来源笔记已更新，本次评估没有生效。请核对最新材料后再确认。' :
          '图谱已更新，本次确认没有生效。请核对最新材料后再确认。');
      }
      await this.store.refresh(graph.id);
    });
  }

  renderQuick() {
    const {store, target} = this;
    const isTicket = target.type === 'ticket';
    const row = this.current();
    if (!row) return this.quick.replaceChildren();
    const {id, type} = target;
    const actions = [];
    const editing = !this.fields.hidden;
    if (editing && isTicket) {
      actions.push(button('标为完成', () => { this.draft.set('status', 'done'); this.controls.get('status').node.value = 'done'; this.save(); },
        {disabled: row.status === 'done' ? '' : null}),
      button('连接后续工单', this.runAfterSave(() => this.actions.connect(id))),
      button('添加前置', this.runAfterSave(() => this.pickDependency(id, true))),
      button('添加后续', this.runAfterSave(() => this.pickDependency(id, false))),
      button('移动到图谱', this.runAfterSave(async () => {
        const graphs = await store.listGraphs();
        const choices = graphs.filter(row => row.id !== store.graph.id).map(row => [row.id, row.name]);
        if (!choices.length) throw new Error('没有其他图谱可供移动');
        options(this.moveControls.namedItem('target_graph_id'), choices);
        this.moving = {id, revision: store.graph.revision};
        showDialog(byId('move-dialog'));
      })));
    } else if (this.draft.values.kind === 'claim') {
      actions.push(button('添加支持论证', () => this.actions.run(() => this.actions.create('note', 'inference', id))),
        button('新建验证工单', () => this.actions.run(() => this.actions.create('ticket', 'note', id))));
    }
    const confirmation = confirmations[row.kind];
    if (row.state === confirmation?.state && row.adoption_stale) {
      const bulk = row.open_challenges?.length || row.pending_supports?.length;
      actions.push(button(confirmation.label + (bulk ? '（含全部依据与反证）' : ''),
        this.reviewAction(row, {op: 'note_update', note_id: id, fields: {state: row.state}})));
    }
    if (editing) actions.push(button('删除', this.runAfterSave(async () => {
      const {graph} = store;
      if (!confirm(`删除「${this.current().title}」？相关链接及其判断和理由也会删除。`)) return;
      await api(`${graphPath(graph.id)}/${type}s/${id}?revision=${graph.revision}`, 'DELETE');
      await this.actions.select(null, {replace: true});
      await store.refresh();
    }), {className: 'danger'}));
    this.quick.replaceChildren(...actions);
  }

  pickDependency(id, prerequisite) {
    const graph = this.store.graph;
    this.linking = {id, prerequisite};
    byId('dependency-dialog-title').textContent = prerequisite ? '添加前置工单' : '添加后续工单';
    const existing = new Set(graph.edges.filter(edge => prerequisite ? edge.blocked_id === id : edge.blocker_id === id)
      .map(edge => prerequisite ? edge.blocker_id : edge.blocked_id));
    const choices = graph.tickets.filter(row => row.id !== id && !existing.has(row.id))
      .map(row => [row.id, `#${row.id} ${row.title}`]);
    if (!choices.length) throw new Error('没有其他可连接的工单');
    options(this.dependencyControls.namedItem('ticket_id'), choices);
    showDialog(byId('dependency-dialog'));
  }

  // Inputs live on their source notes, so save this draft first and guard
  // the inverse edit with the graph revision, not the inference's version.
  inferenceInput() {
    const {graph} = this.store;
    const id = this.target.id;
    const relationOf = {evidence: 'supports', assumption: 'assumes', claim: 'assumes'};
    const used = new Set(graph.note_links.filter(l => l.target_id === id &&
      (l.relation === 'supports' || l.relation === 'assumes')).map(l => l.source_note_id));
    const choices = graph.notes.filter(n => relationOf[n.kind] && !used.has(n.id) && n.in_graph)
      .map(n => [n.id, kindNames[n.kind] + ' · ' + n.title + ' (' + n.id + ')']);
    if (!choices.length) return element('p', {className: 'empty', text: '可从图谱中的证据、假设或命题添加依据'});
    const source = options(element('select', {'aria-label': '论证依据'}), choices);
    const add = button('添加依据', () => {
      const key = source.value;
      this.actions.run(() => this.actions.guard(async () => {
        const current = this.store.graph;
        const note = current.notes.find(n => n.id === key);
        if (current.id !== graph.id || !note || !relationOf[note.kind]) throw new Error('依据已更新，请重新选择');
        await this.store.mutate([addNoteLink(current, key, {
          relation: relationOf[note.kind], target_type: 'note', target_id: id,
        })]);
        await this.store.refresh();
      }));
    });
    return element('div', {className: 'input-editor'}, source, add);
  }

  renderRelations() {
    if (!this.draft) return;
    const {target, store, relations} = this;
    const {graph} = store;
    const editing = !this.fields.hidden;
    const targetButton = (type, id) => {
      const item = findItem(graph, {type, id});
      const role = item && type === 'note' && store.view?.perspective === 'product' && productRole(item);
      const ref = targetName(type, id);
      const link = button(item?.title || ref, () => this.actions.reference(ref),
        {className: 'text-link related-item', title: ref, 'data-item': `${type}:${id}`,
          'data-item-tone': item ? itemTone(type, item, role) : null});
      if (item) link.append(element('code', {text: ref}));
      return link;
    };
    const judge = record => {
      const text = judgmentLabel(record.review);
      const title = record.relation ?
        record.source_note_id + ' · ' + relationLabels[record.relation] + ' → ' + targetName(record.target_type, record.target_id) :
        '#' + record.blocker_id + ' → #' + record.blocked_id;
      const action = button(text, () => this.actions.reviewRelationship(record), {
        className: 'judge-link' + (record.review?.stale ? ' dirty' : ''),
        'aria-label': '关系判断 · ' + title + ' · ' + text,
      });
      if (record.review) action.append(judgmentIcon(record.review));
      return action;
    };
    const row = (label, link, remove, record) => element('li', {className: 'relation-row'},
      element('span', {className: 'muted', text: label}), link,
      ...(!editing && record ? [judge(record)] : []),
      ...(editing && remove ? [button('移除', remove, {className: 'danger', 'aria-label': '移除与 ' + link.title + ' 的关系'})] : []));
    const rows = [];
    const subtasks = [];
    if (target.type === 'ticket') {
      for (const item of graph.tickets) {
        if (item.parent_id === target.id) subtasks.push(row('子工单', targetButton('ticket', item.id)));
      }
      for (const edge of graph.edges) {
        const {blocker_id: blocker, blocked_id: blocked} = edge;
        if (blocker !== target.id && blocked !== target.id) continue;
        const upstream = blocked === target.id;
        rows.push(row(upstream ? '前置' : '后续', targetButton('ticket', upstream ? blocker : blocked),
          this.runAfterSave(async () => {
            if (!confirmRemoval(edge)) return;
            await store.mutate([this.edge(blocker, blocked, 'edge_remove')], graph);
            await store.refresh();
          }), edge));
      }
    } else {
      const {kind} = this.draft.values;
      const links = editing ? this.draft.values.links : graph.note_links.filter(l => l.source_note_id === target.id);
      for (const [index, link] of links.entries()) {
        rows.push(row(relationLabels[link.relation], targetButton(link.target_type, link.target_id), () => {
          const record = graph.note_links.find(l => l.source_note_id === target.id && sameLink(l, link));
          if (confirmRemoval(record)) this.setLinks(links.filter((_, i) => i !== index));
        }, link));
      }
      if (editing && (kind === 'claim' || kind === 'inference')) {
        rows.push(element('li', {className: 'muted', text: kind === 'claim' ?
          '用「关联」快速连接笔记。需要共同前提时，先添加支持论证。不同论证是独立的支持路径。' :
          '一条论证中的前提和证据必须共同成立。'}));
      }
      if (editing) rows.push(this.linkEditor(graph, kind, links));
    }
    const current = this.current();
    const reviews = (current?.review_notes || []).map(note =>
      row('依据待复核', targetButton('note', note)));
    this.reviewPanels = current && target.type === 'note' ? inputReviews(graph, current,
      ref => this.actions.reference(ref), (...args) => this.reviewAction(...args), this.reviewPanels) : new Map();
    const panels = [...this.reviewPanels.values()];
    const {children} = this.reviewInputs;
    if (panels.length !== children.length || panels.some((panel, i) => panel !== children[i])) {
      this.reviewInputs.replaceChildren(...panels);
    }
    const inference = this.draft.values.kind === 'inference';
    const backlinks = graph.note_links.filter(link => link.target_type === target.type && link.target_id === target.id)
      .map(record => {
        const {relation, source_note_id: id} = record;
        let label = relationLabels[relation];
        if (relation === 'supports' && current?.pending_supports?.includes(id)) label = '待纳入依据';
        if (relation === 'challenges' && Object.hasOwn(current?.challenge_reviews || {}, id)) {
          return element('li', {className: 'reviewed-challenge'},
            targetButton('note', id),
            element('span', {className: 'muted', text: reviewedLabel(current.challenge_reviews[id])}),
            ...(!editing ? [judge(record)] : []));
        }
        return row(label, targetButton('note', id), null, record);
      });
    relations.replaceChildren();
    const jumps = [];
    const group = (label, entries, shortcut = label) => {
      if (!entries.length) return;
      const heading = element('h3', {text:label, tabindex:-1});
      relations.append(heading, element('ul', {className:entries === reviews ? 'relations review-hints' : 'relations'}, ...entries));
      if (!editing) jumps.push(button(`${shortcut} · ${entries.length}`, () => this.jump(heading), {className:'text-link'}));
    };
    group('依据待复核', reviews);
    group('包含', subtasks, '子工单');
    group(target.type === 'ticket' ? '依赖' : inference ? '论证指向' : '链接', rows);
    group(inference ? '论证依据与反向链接' : '反向链接', backlinks, '反向链接');
    if (!editing) this.jumps.replaceChildren(...jumps, this.anchorJump);
    if (editing && inference) relations.append(this.inferenceInput());
    relations.hidden = !relations.childElementCount;
  }

  setLinks(links) {
    if (!this.draft.patch.links) this.linksRevision = this.draft.base.revision;
    this.draft.set('links', links);
    this.renderRelations();
  }

  linkEditor(graph, kind, links) {
    const relation = options(element('select', {'aria-label': '链接类型'}),
      outgoingRelations(kind).map(key => [key, relationLabels[key]]));
    const other = element('select', {'aria-label': '链接目标'});
    const add = button('添加链接', () => {
      const {type, id} = readTarget(other.value);
      const link = {relation: relation.value, target_type: type, target_id: id};
      if (this.draft.values.links.some(existing => sameLink(existing, link))) return;
      this.setLinks([...this.draft.values.links, link]);
    });
    const updateTargets = () => {
      const valid = (type, item) => item.id !== this.target.id && canLink(kind, relation.value, type, item.kind) &&
        !links.some(link => link.relation === relation.value && link.target_id === item.id);
      const choices = [
        ...graph.tickets.filter(item => valid('ticket', item)).map(item => [String(item.id), `#${item.id} ${item.title}`]),
        ...graph.notes.filter(item => valid('note', item)).map(item => [item.id, `${kindNames[item.kind]} · ${item.title} (${item.id})`]),
      ];
      options(other, choices.length ? choices : [['', '无可用目标']]);
      other.disabled = add.disabled = !choices.length;
    };
    relation.addEventListener('change', updateTargets);
    updateTargets();
    return element('li', {className: 'link-editor'}, relation, other, add);
  }
}
