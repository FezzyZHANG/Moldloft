import {matchesItem} from './layout.js';
import {judgmentLabel} from './relationship.js';
import {readTarget, targetName} from './store.js';
import {byId, element, relationLabels} from './ui.js';

export class Palette {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    this.dialog = byId('command-palette');
    this.query = byId('palette-query');
    this.placeholder = this.query.placeholder;
    this.check = byId('check-relationships');
    this.list = byId('palette-results');
    this.status = byId('palette-status');
    this.request = 0;
    byId('open-palette').addEventListener('click', () => this.open());
    byId('close-palette').addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('close', () => {
      clearTimeout(this.timer);
      this.request++;
      this.query.setAttribute('aria-expanded', 'false');
    });
    this.query.addEventListener('input', () => this.search());
    this.dialog.addEventListener('keydown', event => this.keyboard(event));
    document.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || event.isComposing) return;
      if (document.querySelector('dialog[open]') && !this.dialog.open) return;
      event.preventDefault();
      if (this.dialog.open) this.dialog.close();
      else this.open();
    });
  }

  updateRelationships(layout) {
    const links = new Set();
    if (layout && !this.store.preview && !this.store.view.connect) {
      const include = link => {
        if (link.review && (link.review.stale || link.review.state !== 'accepted')) links.add(link);
      };
      for (const {data} of layout.edges) for (const row of data.edges) {
        // A joint argument shares its original conclusion link across paths.
        if (row.inference) {
          include(row.input);
          include(row.output);
        } else include(row);
      }
    }
    this.check.hidden = !links.size;
    this.check.textContent = links.size + ' 条关系待核对';
    this.check.onclick = () => this.open(links);
    if (this.dialog.open && this.links) {
      if (!links.size) this.dialog.close();
      else {
        this.links = links;
        this.search();
      }
    }
  }

  open(links = null) {
    if (this.dialog.open) return;
    this.links = links;
    this.query.placeholder = links ? '搜索待核对的关系' : this.placeholder;
    this.query.setAttribute('aria-label', this.query.placeholder);
    this.query.value = '';
    this.dialog.showModal();
    this.query.focus();
    this.search();
  }

  commands() {
    const {store, actions} = this;
    const rows = store.graph ? [
      ['ticket', '新建工单', 'New Ticket', () => actions.create('ticket')],
      ['claim', '新建命题', 'New Claim', () => actions.create('note', 'claim')],
      ['inference', '新建论证', 'New Inference', () => actions.create('note', 'inference')],
      ['note', '新建笔记', 'New Note', () => actions.create('note')],
      ['overview', '项目全景', 'Overview', () => actions.mode('overview')],
      ...(store.preview ? [] : [
        ['all', '全量视图', 'All', () => actions.perspective('all')],
        ['knowledge', '知识视图', 'Knowledge', () => actions.perspective('knowledge')],
        ['product', '产品视图', 'Product', () => actions.perspective('product')],
        ['engineering', '工程视图', 'Engineering', () => actions.perspective('engineering')],
      ]),
      ['verify', '校验 Ground Truth', 'Verify Ground Truth', actions.verify],
      ['fit', '适应画布', 'Fit Canvas', actions.fit],
      ['list', '切换图谱 / 表格', 'Toggle List View', () => actions.mode(store.view.mode === 'list' ? 'graph' : 'list')],
      ...(store.canToggleLocal ? [['local', store.view.local ? '还原视角' : '局部图谱',
        'Local Graph / Restore View', actions.toggleLocal]] : []),
    ] : [];
    for (const graph of store.graphs) {
      if (graph.id !== store.graph?.id) rows.push([
        `graph:${graph.id}`, `切换到 ${graph.name}`, 'Switch Graph', () => actions.openGraph(graph.id),
      ]);
    }
    for (const theme of actions.themes || []) {
      rows.push([`theme:${theme.id}`, `切换主题：${theme.label}`, 'Switch Theme', () => actions.setTheme?.(theme.id)]);
    }
    return rows.map(([key, title, detail, action]) => ({key, title, detail, action}));
  }

  item(type, id, title, summary = '') {
    const target = {type, id};
    return {key: `${type}:${id}`, title, detail: targetName(type, id),
      summary, action: () => this.actions.select(target, {reveal: true})};
  }

  search() {
    clearTimeout(this.timer);
    const request = ++this.request;
    const query = this.query.value.trim();
    const graph = this.store.graph;
    const matches = row => `${row.title} ${row.detail}`.toLowerCase().includes(query.toLowerCase());
    if (this.links) {
      const titles = new Map([...graph.tickets, ...graph.notes].map(row => [row.id, row.title]));
      const rows = [...this.links].map(row => {
        const from = row.source_note_id ?? row.blocker_id, to = row.target_id ?? row.blocked_id;
        const relation = row.relation ?? 'requires';
        return {key: JSON.stringify([from, relation, to]), title: titles.get(from) + ' → ' + titles.get(to),
          detail: relationLabels[relation] + ' · ' + judgmentLabel(row.review),
          action: () => this.actions.reviewRelationship(row)};
      });
      this.status.textContent = '';
      this.render(rows.filter(matches), this.rows?.[this.index]?.key);
      return;
    }
    const commands = this.commands().filter(matches);
    const local = graph && query ? [
      ...graph.tickets.filter(row => matchesItem(row, query)).map(row => this.item('ticket', row.id, row.title)),
      ...graph.notes.filter(row => matchesItem(row, query)).map(row => this.item('note', row.id, row.title)),
    ].slice(0, 30) : [];
    this.render([...commands, ...local], null);
    this.status.textContent = '';
    if (!query || !graph) return;
    this.timer = setTimeout(async () => {
      try {
        const {results} = await this.store.search(query.replace(/^#(?=\d+$)/, ''), {graph: graph.id});
        if (request !== this.request || graph.id !== this.store.graph?.id) return;
        const combined = new Map([...commands, ...local].map(row => [row.key, row]));
        for (const hit of results) {
          const target = readTarget(String(hit.item_id));
          if (!target || target.type !== hit.item_type) continue;
          const row = this.item(target.type, target.id, hit.title, hit.summary);
          combined.set(row.key, row);
        }
        this.render([...combined.values()], this.rows[this.index]?.key);
      } catch (error) {
        if (request === this.request) this.status.textContent = error.message;
      }
    }, 150);
  }

  render(rows, active) {
    this.rows = rows;
    this.index = Math.max(0, rows.findIndex(row => row.key === active));
    this.list.replaceChildren(...rows.map((row, index) => {
      const option = element('div', {id: `palette-option-${index}`, className: 'palette-option', role: 'option'},
        element('span', {text: row.title}), element('small', {text: row.detail}),
        ...(row.summary ? [element('small', {className: 'palette-summary', text: row.summary})] : []));
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => this.choose(index));
      return option;
    }));
    if (!rows.length) this.list.append(element('p', {className: 'empty', text: '没有匹配项'}));
    this.highlight();
  }

  highlight(scroll = false) {
    const active = this.rows.length ? `palette-option-${this.index}` : '';
    for (const option of this.list.querySelectorAll('[role=option]')) {
      option.setAttribute('aria-selected', option.id === active);
    }
    this.query.setAttribute('aria-expanded', !!active);
    if (active) {
      this.query.setAttribute('aria-activedescendant', active);
      if (scroll) byId(active).scrollIntoView({block: 'nearest'});
    } else this.query.removeAttribute('aria-activedescendant');
  }

  choose(index) {
    const row = this.rows[index];
    if (!row) return;
    this.dialog.close();
    this.actions.run(row.action);
  }

  keyboard(event) {
    if (event.isComposing || event.target !== this.query) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dialog.close();
      return;
    }
    if (!this.rows.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.index = (this.index + this.rows.length + step) % this.rows.length;
      this.highlight(true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.choose(this.index);
    }
  }
}
