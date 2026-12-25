import {Atlas} from './atlas.js';
import {bindHandoff, handoffText} from './handoff.js';
import {groupsFor, overviewItems, readBookmark, setBookmark} from './overview-model.js';
import {findItem, targetName, targetParam} from './store.js';
import {byId, button, element, itemTone, kindNames, stateNames} from './ui.js';

const targetOf = row => ({type: typeof row.id === 'number' ? 'ticket' : 'note', id: row.id});
const labelOf = row => targetName(targetOf(row).type, row.id);
const span = (className, text) => element('span', {className, text});

export class Overview {
  constructor(store, actions) {
    this.store = store;
    this.actions = actions;
    this.root = byId('overview');
    this.small = matchMedia('(max-width: 620px)');
    this.small.onchange = () => {
      if (this.groups?.length) this.renderGroups();
    };
    this.atlas = new Atlas(byId('atlas'), key => {
      this.group = key === this.group ? null : key;
      this.atlas.select(this.group);
      this.renderReading();
      if (this.small.matches && this.group) byId('reading').scrollIntoView({block:'start'});
    }, group => this.previewGroup(group));
    this.expanded = new Set();
    this.page = 0;
    byId('atlas-prev').onclick = () => this.turn(-1);
    byId('atlas-next').onclick = () => this.turn(1);
    byId('overview-all').onclick = () => {
      this.group = null;
      this.atlas.select(null);
      this.renderReading();
    };
    byId('explore').onclick = () => actions.explore(this.current);
    bindHandoff(() => handoffText(store.graph, this.current?.label || '全部方向',
      overviewItems(store.graph, this.current), findItem(store.graph, this.mark)));
    byId('bookmark').onclick = () => actions.run(() => {
      const {graph, selection} = store;
      const same = targetParam(this.mark) === targetParam(selection);
      setBookmark(graph, same ? null : selection);
      this.syncBookmark();
      actions.cue(same ? 'close' : 'pin');
    });
  }

  get current() { return this.groups?.find(g => g.key === this.group); }

  previewGroup(group) {
    const meta = byId('reading-meta');
    if (!group || group.key === this.group) {
      meta.textContent = this.description;
      return;
    }
    const active = group.rows.find(row => row.status === 'in_progress');
    const about = active ? '进行中 · ' + active.title : group.rows[0].title;
    meta.textContent = group.label + '　/　' + about;
  }

  syncBookmark() {
    const {graph, selection} = this.store;
    this.mark = readBookmark(graph);
    const active = !!this.mark && targetParam(selection) === targetParam(this.mark);
    const star = byId('bookmark');
    star.hidden = !findItem(graph, selection);
    star.setAttribute('aria-pressed', active);
    star.title = active ? '取消固定到全景' : '固定到全景，在此浏览器替换上一个书签';
    star.querySelector('span').textContent = active ? '已固定' : '固定到全景';
    const row = findItem(graph, this.mark);
    const saved = byId('resume');
    saved.hidden = !row;
    const previous = saved.querySelector('button');
    if (row && previous?.dataset.key === targetParam(this.mark) && previous.title === row.title) {
      previous.dataset.itemTone = itemTone(this.mark.type, row);
      return;
    }
    saved.replaceChildren();
    if (row) saved.append(span('eyebrow', '接着看  /  ' + labelOf(row)), this.item(row, 'resume-title'));
  }

  turn(delta) {
    this.page += delta;
    this.group = null;
    this.renderGroups();
    this.renderReading();
  }

  renderGroups() {
    const limit = this.small.matches ? 4 : 8;
    const count = this.groups.length;
    const index = this.groups.findIndex(g => g.key === this.group);
    if (index < 0) this.group = null;
    this.page = index >= 0 ? Math.floor(index/limit) :
      Math.max(0,Math.min(this.page,Math.ceil(count/limit)-1));
    const start = this.page*limit;
    const visible = this.groups.slice(start,start+limit);
    byId('atlas-pages').hidden = count <= limit;
    byId('atlas-prev').disabled = start === 0;
    byId('atlas-next').disabled = start+limit >= count;
    byId('atlas-page').textContent = (this.page+1) + ' / ' + Math.ceil(count/limit);
    this.atlas.show(visible, this.group);
    const max = Math.max(1,...this.atlas.lots.map(lot => lot.step));
    byId('unit-key').textContent = max === 1 ? '一格一项' : '每格最多 ' + max + ' 项';
  }

  render() {
    const {graph} = this.store;
    if (!graph) return;
    const changed = graph.id !== this.graphId;
    if (changed) {
      this.graphId = graph.id;
      this.group = null;
      this.page = 0;
      this.expanded.clear();
      this.root.scrollTop = 0;
    }
    const focus = document.activeElement;
    const key = this.root.contains(focus) ? focus?.dataset.key : null;
    this.groups = groupsFor(graph);
    const tickets = graph.tickets.length > 0;
    const empty = !this.groups.length;
    byId('overview-title').textContent = graph.name;
    byId('overview-title').title = graph.name;
    byId('overview-title').classList.toggle('long', graph.name.length > 14);
    byId('overview-revision').textContent = 'R' + graph.revision;
    byId('atlas-name').textContent = tickets ? '工单分组' : '笔记类型';
    byId('atlas-status').hidden = !tickets;
    byId('overview-counts').replaceChildren(...[
      [graph.tickets.length,'工单'],[graph.notes.length,'笔记'],[this.groups.length,tickets?'分组':'类型'],
    ].map(([n,label]) => element('div', {}, element('b', {text:n}),span('',label))));
    byId('overview-empty').hidden = !empty;
    byId('atlas-panel').hidden = empty;
    byId('reading').hidden = empty;
    byId('explore').hidden = empty;
    this.syncBookmark();
    if (!empty) {
      this.renderGroups();
      this.renderReading();
    }
    if (key && !focus.isConnected) {
      [...this.root.querySelectorAll('[data-key]')].find(n => n.dataset.key === key)?.focus({preventScroll:true});
    }
  }

  item(row, className = 'entry') {
    const target = targetOf(row);
    const note = target.type === 'note';
    const node = button(null, () => this.actions.run(() => this.actions.select(target)), {
      className, title: row.title, 'data-key': targetParam(target), 'data-item': `${target.type}:${target.id}`,
      'data-item-tone': itemTone(target.type, row),
    });
    if (className === 'entry') {
      const meta = span('entry-meta');
      if (note) meta.append(span('entry-tag', kindNames[row.kind]), span('',stateNames[row.state]));
      else meta.append(span('entry-tag',labelOf(row)), span('', row.group_name || '未分组'));
      node.append(meta);
    }
    node.append(span('entry-title',row.title));
    return node;
  }

  section(id, title, items, limit = 3) {
    const root = element('section', {className: 'reading-section ' + id});
    const heading = element('h2', {text:title}, span('section-count',String(items.length)));
    root.append(heading);
    const list = element('div', {className:'entry-list'});
    const expand = button('', () => {
      if (this.expanded.has(id)) this.expanded.delete(id);
      else this.expanded.add(id);
      render();
    }, {className:'more-items','data-key':id});
    const render = () => {
      const all = this.expanded.has(id);
      list.replaceChildren(...items.slice(0,all ? items.length : limit).map(row => this.item(row)));
      expand.setAttribute('aria-expanded',all);
      expand.textContent = all ? '收起' : '展开其余 ' + (items.length-limit) + ' 项';
    };
    render();
    root.append(list);
    if (items.length > limit) root.append(expand);
    return root;
  }

  renderReading() {
    const group = this.current;
    const {tickets, notes, active, open, done, questions, decisions, writing} = overviewItems(this.store.graph,group);
    const sections = [];
    const work = element('div', {className:'column'});
    if (active.length) work.append(this.section('in-progress', '进行中', active));
    if (open.length) work.append(this.section('upcoming', '待办', open, active.length ? 2 : 4));
    if (work.childElementCount) sections.push(work);

    const journal = element('div', {className:'column'});
    if (questions.length) journal.append(this.section('questions','未解问题',questions,1));
    if (decisions.length) journal.append(this.section('decisions','已采纳的决策',decisions,2));
    if (journal.childElementCount) sections.push(journal);
    if (done.length) sections.push(this.section('outcomes','已完成',done,4));
    if (sections.length < 3 && notes.length) {
      const other = writing.filter(row => !questions.includes(row) && !decisions.includes(row));
      if (other.length) sections.push(this.section('writing','笔记',other));
    }
    if (!sections.length) sections.push(this.section('closed','已关闭',tickets));
    byId('reading-columns').replaceChildren(...sections);
    byId('reading-title').textContent = group ? group.label : '全部方向';
    this.description = group ? [tickets.length + ' 工单', notes.length +
      (tickets.length ? ' 直接关联笔记' : ' 笔记')].join('  /  ') : '按最近更新排列';
    this.previewGroup(null);
    byId('overview-all').hidden = !group;
    byId('explore').querySelector('span').textContent = !group ? '进入图谱' :
      this.store.graph.tickets.length ? '查看分组图谱' : '进入知识视图';
  }
}
