import {Canvas} from './canvas.js';
import {Inspector} from './inspector.js';
import {filterItems, groupKey, groupValue, matchesItem, matchesStatus, notesOnly, perspectives,
  productRole, readNeighborhood, readPerspective, readScope, scopes, ticketKey, writeNeighborhood} from './layout.js';
import {Palette} from './palette.js';
import {Motion} from './motion.js';
import {Overview} from './overview.js';
import {readMode, Shell} from './shell.js';
import {Review} from './review.js';
import {judgmentIcon, judgmentLabel, RelationshipDialog} from './relationship.js';
import {indexItems, Sidebar} from './sidebar.js';
import {findItem, localCenter, readTarget, targetName, targetParam, WorkbenchStore} from './store.js';
import {ThemeManager, THEMES} from './theme.js';
import {button, byId, element, kindNames, options} from './ui.js';

function report(error) {
  byId('notice-text').textContent = error.message || String(error);
  byId('notice').hidden = false;
}

const run = async action => {
  try { await action(); }
  catch (error) { report(error); }
};

const store = new WorkbenchStore(report);
// Optional feedback must never hold up navigation, drafts or approval.
let sound;
import('./sound.js').then(({Sound}) => { sound = new Sound(); })
  .catch(() => { byId('sound-level').textContent = '不可用'; });
const actions = {
  report, run,
  cue: name => sound?.play(name),
  guard: action => inspector.beforeAction(action),
  create: (...args) => sidebar.create(...args),
  mode: changeMode,
  explore: group => run(() => actions.guard(() => {
    const knowledge = !store.graph.tickets.length;
    canvas.fitPending = true;
    store.updateView({mode: 'graph', perspective: knowledge ? 'knowledge' : 'all', knowledgeScope: 'all',
      status: '', search: '', group: group && !knowledge ? groupValue(group.rows[0].group_name) : '',
      local: null, showNotes: true, connect: null});
    writeLocation();
  })),
  perspective: view => changeMode(store.view.mode === 'list' ? 'list' : 'graph', {perspective: view}),
  openGraph, select, pickNode, toggleLocal,
  reviewRelationship: row => relationship.open(row),
  leaveReview: () => select(findItem(store.graph, store.reviewOrigin) ? store.reviewOrigin : store.view.local),
  reference: value => run(() => select(readTarget(value), {reveal: true})),
  collapse: key => {
    if (store.collapsed.has(key)) store.collapsed.delete(key);
    else store.collapsed.add(key);
    store.emit('collapse');
  },
  connect: id => {
    if (notesOnly(store.view.perspective)) switchPerspective('engineering');
    store.updateView({mode: 'graph', connect: {id, key: ticketKey(id)}});
    shell.drawer('');
    writeLocation();
  },
  verify: () => store.verifyGraph(),
  fit: () => changeMode('graph', {}, true),
};
const sidebar = new Sidebar(store, actions);
const inspector = new Inspector(store, actions);
const review = new Review(store, actions);
const relationship = new RelationshipDialog(store, actions);
const overview = new Overview(store,actions);
function retint() {
  overview.atlas.retint();
  canvas.grid.retint();
  canvas.emblem.retint();
  canvas.glass.retint();
  canvas.project();
}
const theme = new ThemeManager(byId('theme-select'), {onChange: retint});
overview.atlas.retint();
matchMedia('(prefers-color-scheme: dark)').onchange = retint;
actions.themes = THEMES;
actions.setTheme = id => theme.set(id);
const canvas = new Canvas(actions);
const palette = new Palette(store, actions);
const shell = new Shell(store, actions);
const motion = new Motion(overview.atlas,canvas);
let navigation = 0;

function changeMode(mode, options = {}, fit = false) {
  return run(() => actions.guard(() => {
    if (mode !== store.view.mode || store.view.connect) store.updateView({mode, connect: null});
    else if (mode === 'overview' && !shell.root.dataset.drawer) overview.root.scrollTop = 0;
    if (options.perspective) switchPerspective(options.perspective);
    if (fit) canvas.fit();
    writeLocation();
  }));
}

function readLocation() {
  const params = new URLSearchParams(location.search);
  const perspective = readPerspective(params.get('view'), params.get('scope'));
  const {local, ...controls} = readNeighborhood(params);
  // Old local links use the selected item as their implicit center.
  const center = local ? readTarget(params.get('center') ?? params.get('item')) : null;
  return {mode: readMode(params), graph: params.get('graph'), item: readTarget(params.get('item')),
    perspective, scope: readScope(perspective, params.get('scope')), neighborhood: {...controls, local: center}};
}

function writeLocation(replace = false) {
  if (!store.graph) return;
  const url = new URL(location.href);
  url.searchParams.set('graph', store.graph.id);
  if (store.view.mode === 'graph') url.searchParams.delete('mode');
  else url.searchParams.set('mode',store.view.mode);
  if (store.view.perspective === 'all') url.searchParams.delete('view');
  else url.searchParams.set('view', store.view.perspective);
  const perspective = store.view.perspective;
  const scope = store.view[perspective + 'Scope'];
  if (scope && scope !== readScope(perspective)) url.searchParams.set('scope', scope);
  else url.searchParams.delete('scope');
  const item = store.view.mode === 'overview' && !shell.root.dataset.drawer ? '' : targetParam(store.selection);
  if (item) url.searchParams.set('item', item);
  else url.searchParams.delete('item');
  const center = targetParam(store.view.local);
  if (center && center !== item) url.searchParams.set('center', center);
  else url.searchParams.delete('center');
  writeNeighborhood(url.searchParams, store.view);
  // A normal local graph can have the same URL as a temporary linked-ticket jump.
  if (url.href !== location.href || !!history.state?.related !== store.related) {
    history[replace ? 'replaceState' : 'pushState'](store.related ? {related: true} : null, '', url);
  }
}

function toggleLocal() {
  if (!store.canToggleLocal) return;
  canvas.fitPending = true;
  store.toggleLocal();
  writeLocation();
}

function switchPerspective(perspective, {replace = false, scope, neighborhood, related = store.related} = {}) {
  if (!perspectives.includes(perspective)) return;
  const key = perspective + 'Scope';
  const sameNeighborhood = !neighborhood || (neighborhood.depth === store.view.depth &&
    neighborhood.direction === store.view.direction && targetParam(neighborhood.local) === targetParam(store.view.local));
  if (perspective === store.view.perspective && sameNeighborhood && related === store.related &&
      (!scope || store.view[key] === scope)) return;
  if (notesOnly(perspective)) store.view.connect = null;
  canvas.fitPending = true;
  const next = {perspective, ...neighborhood};
  if (scope) next[key] = readScope(perspective, scope);
  store.updateView(next, {related});
  writeLocation(replace);
}

async function openGraph(id, target, {replace = false, center = null} = {}) {
  if (id === store.graph?.id) return select(target || null, {replace});
  const request = ++navigation;
  await actions.guard(async () => {
    if (request !== navigation) return;
    if (!await store.open(id, target, () => actions.guard(() => request === navigation), center)) return;
    if (store.view.mode === 'graph' && store.selectedKey && !store.view.local) canvas.reveal(store.selectedKey);
    writeLocation(replace);
  });
}

function reveal(target) {
  const row = findItem(store.graph, target);
  if (!row) return;
  const view = store.view;
  if (!matchesItem(row, view.search)) view.search = '';
  if (target.type === 'ticket') {
    if (notesOnly(view.perspective)) view.perspective = 'engineering';
    if (!matchesStatus(row, view.status)) view.status = '';
    if (view.group && groupValue(row.group_name) !== view.group) view.group = '';
    store.collapsed.delete(groupKey(row.group_name));
    const byId = new Map(store.graph.tickets.map(ticket => [ticket.id, ticket]));
    let item = row;
    while (item) {
      store.collapsed.delete(ticketKey(item.id));
      item = byId.get(item.parent_id);
    }
  } else {
    if ((view.perspective === 'engineering' || view.perspective === 'product') &&
        !filterItems(store.graph, {...view, status: '', group: ''}).notes.includes(row)) {
      view.perspective = 'knowledge';
      view.connect = null;
    }
    if (view.perspective === 'knowledge' && !filterItems(store.graph, view).notes.includes(row)) {
      view.knowledgeScope = 'all';
    }
    if (!row.in_graph) return;
    if (view.perspective === 'all') view.showNotes = true;
    if ((view.status || view.group) && !filterItems(store.graph, view).notes.includes(row)) {
      view.status = view.group = '';
    }
  }
}

async function select(target, {reveal: show = false, replace = false} = {}) {
  const request = ++navigation;
  await actions.guard(() => {
    if (request !== navigation) return;
    if (target && target.type !== 'proposal' && !findItem(store.graph, target)) {
      throw new Error('当前图谱没有此项目');
    }
    // Inspecting a neighbor must not expand groups, reset filters, pan or zoom.
    const follow = show && !store.view.local && !store.preview;
    if (follow) reveal(target);
    if (target?.type !== store.selection?.type || target?.id !== store.selection?.id) {
      if (target?.type === 'proposal') {
        store.view.mode = 'graph';
        store.view.connect = null;
      }
      store.select(target);
    } else {
      if (follow) store.emit('view');
      if (target) shell.sync('reopen');
    }
    if (follow && store.view.mode === 'graph') canvas.reveal(store.selectedKey);
    writeLocation(replace);
  });
}

function pickNode(type, id) {
  return run(async () => {
    const {connect} = store.view;
    if (type === 'ticket' && typeof id !== 'number') return;
    if (type === 'note' && !findItem(store.graph, {type, id}) && store.inspection) return;
    if (connect && type === 'ticket') {
      if (connect.id === id) return;
      await actions.guard(async () => {
        await store.mutate([{op: 'edge_add', blocker_id: connect.id, blocked_id: id}]);
        store.updateView({connect: null});
        await store.refresh();
      });
    }
    await select({type, id}, {reveal: true});
  });
}

function renderHeader() {
  const {graph, connection, drift, mirror} = store;
  const indicator = byId('connection');
  indicator.dataset.state = connection;
  indicator.textContent = {online: '实时连接', connecting: '正在连接', offline: '离线轮询'}[connection];
  const mirrorBtn = byId('mirror-status');
  if (mirrorBtn) {
    mirrorBtn.hidden = !mirror?.enabled;
    if (mirror?.enabled) {
      mirrorBtn.dataset.state = mirror.state || 'idle';
      mirrorBtn.textContent = {
        synced: '镜像已同步',
        syncing: '镜像同步中',
        diverged: '镜像分叉 · 覆盖',
        error: '镜像失败 · 重试',
      }[mirror.state] || '镜像待同步';
      const revs = Object.entries(mirror.revisions || {}).map(([k, v]) => `${k}:r${v}`).join(', ');
      mirrorBtn.title = [mirror.directory, revs, mirror.error].filter(Boolean).join('\n');
    }
  }
  const count = [...drift.values()].filter(result => ['drifted', 'missing'].includes(result.status)).length;
  const badge = byId('drift-count');
  badge.hidden = !count;
  badge.textContent = count;
  const pending = graph?.pending_proposals ?? 0;
  byId('pending-count').textContent = pending;
  byId('pending-count').hidden = !pending;
  byId('pending-button').setAttribute('aria-label', '待审提案 ' + pending);
  byId('settings-menu').toggleAttribute('data-offline', connection === 'offline');
  for (const id of ['verify-graph', 'pending-button', 'clear-proposals', 'new-ticket', 'new-note',
    'new-claim', 'new-inference']) byId(id).disabled = !graph;
}

function renderStats(graph, view, layout) {
  const {matching: tickets, notes} = layout ? {matching: [], notes: []} : indexItems(graph, view);
  if (layout) {
    function visit(node) {
      if (node.data.ticket) tickets.push(node.data.ticket);
      if (node.data.note) notes.push(node.data.note);
      node.children?.forEach(visit);
    }
    layout.children.forEach(visit);
  }
  const parts = [];
  if (!notesOnly(view.perspective)) {
    parts.push(`${tickets.length} 工单`, `${tickets.filter(row => row.ready).length} 可执行`);
    if (layout) {
      const dependencies = layout.edges.filter(e => e.data.type === 'requires');
      parts.push(`${dependencies.reduce((n, e) => n + e.data.edges.length, 0)} 依赖`);
    }
  }
  if (notes.length) parts.push(`${notes.length} 笔记`);
  if (view.perspective === 'product') {
    const counts = {design:0, decision:0, question:0, source:0};
    for (const note of notes) counts[productRole(note)]++;
    for (const [role, label] of Object.entries({design:'设计', decision:'决策', question:'未解问题', source:'出处'})) {
      if (counts[role]) parts.push(counts[role] + ' ' + label);
    }
  }
  if (view.perspective === 'knowledge') {
    for (const kind of ['claim', 'inference', 'decision', 'question', 'evidence']) {
      const count = notes.filter(n => n.kind === kind).length;
      if (count) parts.push(count + ' ' + kindNames[kind]);
    }
    const folded = new Set();
    for (const {data} of layout?.edges || []) {
      for (const row of data.edges) if (row.inference) folded.add(row.inference);
    }
    if (folded.size) parts.push(folded.size + ' 条折叠论证');
    // Count pending inputs once per argument, independently of the visible card count.
    notes.push(...folded);
  }
  for (const [field, label] of [['open_challenges', '反证待评估'], ['pending_supports', '依据待纳入']]) {
    const count = notes.reduce((total, row) => total + (row[field]?.length || 0), 0);
    if (count) parts.push(`${count} 条${label}`);
  }
  if (!parts.length) parts.push('0 笔记');
  byId('graph-counts').textContent = [...parts, 'r' + graph.revision].join(' · ');
  palette.updateRelationships(layout);
}

function renderMessage(message, view, inspection) {
  message.hidden = view.mode !== 'graph' || (!inspection && !view.connect);
  if (message.hidden) return;
  if (view.connect) {
    message.replaceChildren(`#${view.connect.id} → 请选择后续工单`,
      button('取消连接', () => store.updateView({connect: null})));
    return;
  }
  message.replaceChildren(inspection.preview ? '提案预览 · 全量图谱，暂时忽略筛选与折叠 · 新增 / 修改 / 删除' :
    '此提案没有可显示的图谱预览', button('退出预览', () => run(actions.leaveReview)));
}

function renderCanvas(reason) {
  if (!store.graph) return;
  byId('open-context').hidden = !localCenter(store.graph, store.selection) ||
    (store.view.mode === 'graph' && store.localKey === store.selectedKey);
  if (store.view.mode === 'overview') {
    if (['open','view','snapshot'].includes(reason)) overview.render();
    motion.show(overview.groups?.length && !shell.root.dataset.drawer ? 'overview' : null);
    canvas.suspend();
    return;
  }
  motion.show(store.view.mode === 'graph' ? 'graph' : null);
  const {view, ...scene} = store.canvasState();
  const {graph, preview, projectView} = scene;
  const inspection = store.inspection?.status === 'pending' ? store.inspection : null;
  const show = view.mode === 'graph';
  const onlyNotes = notesOnly(view.perspective);
  const onlyTickets = view.perspective === 'engineering' && view.engineeringScope === 'tickets';
  for (const tab of document.querySelectorAll('.perspectives button')) {
    tab.setAttribute('aria-pressed', tab.dataset.view === view.perspective);
    tab.disabled = !!preview;
  }
  const scope = byId('view-scope');
  const choices = scopes[view.perspective];
  scope.hidden = !choices;
  if (choices) {
    if (scope.dataset.perspective !== view.perspective) {
      options(scope, choices);
      scope.dataset.perspective = view.perspective;
    }
    scope.value = view[view.perspective + 'Scope'];
    scope.title = view.perspective === 'knowledge' ? '查看全部知识，或聚焦命题及其依据和论证' :
      '仅看工单，或加入执行相关笔记、全部关联笔记';
  }
  byId('show-notes').closest('label').hidden = view.perspective !== 'all';
  for (const input of document.querySelectorAll('.legend input')) {
    input.closest('label').hidden = onlyTickets ? input.value !== 'requires' :
      onlyNotes && ['requires', 'tested_by'].includes(input.value);
    input.checked = view.types.has(input.value);
    input.disabled = !!preview;
  }
  byId('layers-menu').hidden = !show;
  const clear = byId('clear-filters');
  clear.hidden = !view.search && (onlyNotes || !view.status && !view.group);
  if (!clear.hidden) {
    const filters = [view.search, !onlyNotes && view.group && sidebar.group.selectedOptions[0]?.text,
      !onlyNotes && view.status && sidebar.status.selectedOptions[0]?.text].filter(Boolean);
    clear.title = '清除筛选 · ' + filters.join(' / ');
    clear.setAttribute('aria-label', clear.title);
    clear.querySelector('span').textContent = filters.join(' · ') || '清除筛选';
  }
  byId('canvas-tools').hidden = !show;
  byId('canvas-frame').hidden = !show;
  const local = byId('local');
  local.disabled = !store.canToggleLocal;
  local.toggleAttribute('data-active', !!view.local);
  local.textContent = view.local ? '还原视角' : '局部图谱';
  local.title = preview ? '提案预览显示全量图谱' :
    view.local ? `当前中心 · ${targetName(view.local.type, view.local.id)}，点击还原视角` :
    local.disabled ? '先选择工单或图谱笔记' : '固定以当前选中项为中心，查看邻居';
  byId('direction').hidden = byId('depth').hidden = !view.local;
  byId('direction').value = view.direction;
  byId('depth').value = view.depth;
  byId('direction').disabled = byId('depth').disabled = !view.local;
  byId('show-notes').checked = view.showNotes;
  byId('show-notes').disabled = !!preview;
  renderMessage(byId('canvas-message'), view, inspection);
  const outside = byId('outside-view');
  const item = findItem(graph, store.selection);
  const hidden = item && ((onlyNotes && store.selection.type === 'ticket') ||
    (view.perspective !== 'all' && store.selection.type === 'note' &&
      !filterItems(graph, {...view, search: '', status: '', group: ''}).notes.includes(item)));
  outside.hidden = !hidden;
  if (hidden) {
    const ticket = store.selection.type === 'ticket';
    outside.replaceChildren(`已保留选择 · ${item.title}`, button(ticket ? '转到工程' :
      view.perspective === 'knowledge' ? '全部知识' : '转到知识', () => switchPerspective(ticket ? 'engineering' : 'knowledge',
      {scope: ticket ? undefined : 'all'})));
    if (show && !onlyNotes && item.in_graph && graph.note_links.some(link =>
      link.source_note_id === item.id && link.target_type === 'ticket')) {
      outside.append(button('查看关联工单', () => {
        canvas.fitPending = true;
        store.showRelatedTickets();
        writeLocation();
      }));
    }
  }
  if (!show) {
    renderStats(graph, view);
    canvas.suspend();
    return;
  }
  const projection = projectView(view.perspective);
  renderStats(graph, view, projection);
  canvas.update({...scene, projection, selected: store.selectedKey, connect: view.connect,
    perspective: view.perspective, selectionOnly: reason === 'selection'});
}

store.subscribe(reason => {
  if (reason === 'open') canvas.reset();
  if (reason === 'snapshot' && store.view.local && !localCenter(store.graph, store.view.local)) {
    store.view.local = null;
    store.restoreRelated();
    canvas.fitPending = true;
    writeLocation(true);
  }
  if (['graphs', 'open', 'snapshot'].includes(reason)) sidebar.renderGraphs();
  if (['graphs', 'connection', 'mirror', 'open', 'snapshot', 'drift'].includes(reason)) renderHeader();
  if (reason === 'graphs' || reason === 'connection' || reason === 'mirror') return;
  shell.sync(reason);
  if (store.graph && ['open','snapshot','selection'].includes(reason)) overview.syncBookmark();
  if (reason !== 'drift' && reason !== 'inspection') sidebar.renderItems(reason);
  inspector.render(reason);
  if (reason === 'open' || reason === 'selection') {
    review.select(store.selection?.type === 'proposal' ? store.selection : null);
  }
  if (reason === 'snapshot') void review.refresh();
  renderCanvas(reason);
});

byId('open-context').onclick = () => run(() => actions.guard(() => {
  if (!localCenter(store.graph,store.selection)) return;
  reveal(store.selection);
  canvas.fitPending = true;
  store.updateView({mode: 'graph', local: store.selection, connect: null, direction: 'both', depth: 1});
  shell.drawer('');
  writeLocation();
}));
byId('clear-filters').onclick = () => {
  canvas.fitPending = true;
  store.updateView({status: '',group: '',search: ''});
};
byId('new-ticket').addEventListener('click', () => run(() => actions.create('ticket')));
byId('new-note').addEventListener('click', () => run(() => actions.create('note')));
for (const kind of ['claim', 'inference']) {
  byId('new-' + kind).addEventListener('click', () => run(() => actions.create('note', kind)));
}
for (const tab of document.querySelectorAll('.perspectives button')) {
  tab.addEventListener('click', () => switchPerspective(tab.dataset.view));
}
byId('view-scope').addEventListener('change', event =>
  switchPerspective(store.view.perspective, {scope: event.target.value}));
byId('verify-graph').addEventListener('click', () => run(actions.verify));
byId('mirror-status')?.addEventListener('click', () => run(async () => {
  const state = store.mirror?.state;
  if (state === 'diverged') {
    const ok = confirm(
      `归档镜像与当前数据库存在分叉（可能来自外部 git pull）：\n${store.mirror.error}\n\n` +
      '点击“确定”将以当前 SQLite 数据库强制覆盖镜像目录；若需保留外部归档改动，请点“取消”并在终端执行 moldloft import --replace。'
    );
    if (!ok) return;
    await store.syncMirror(true);
    return;
  }
  await store.syncMirror(false);
}));
byId('fit').addEventListener('click', actions.fit);
byId('local').addEventListener('click', toggleLocal);
byId('zoom-in').addEventListener('click', () => canvas.zoom(1.2));
byId('zoom-out').addEventListener('click', () => canvas.zoom(1 / 1.2));
for (const [id, key, read] of [
  ['show-notes', 'showNotes', node => node.checked],
  ['direction', 'direction', node => node.value], ['depth', 'depth', node => Number(node.value)],
]) {
  byId(id).addEventListener('change', event => {
    canvas.fitPending = true;
    store.updateView({[key]: read(event.target)});
    writeLocation();
  });
}
const legend = document.querySelector('.legend');
for (const review of [{state:'accepted'}, {state:'disputed'}, {state:'rejected'}, {state:'accepted', stale:true}]) {
  byId('judgment-key').append(element('span', {}, judgmentIcon(review), review.stale ? '需复核' : judgmentLabel(review)));
}
legend.addEventListener('change', () => store.updateView({
  types: new Set([...legend.querySelectorAll(':checked')].map(input => input.value)),
}));
byId('dismiss-notice').addEventListener('click', () => { byId('notice').hidden = true; });

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing &&
      store.view.connect && !document.querySelector('dialog[open]')) {
    store.updateView({connect: null});
  }
});
window.addEventListener('beforeunload', event => {
  if (inspector.unsaved || relationship.unsaved) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener('popstate', event => run(async () => {
  const {mode, graph, item, perspective, scope, neighborhood} = readLocation();
  try {
    await openGraph(graph || 'default', item, {replace: true, center: neighborhood.local});
    switchPerspective(perspective, {replace: true, scope, neighborhood, related: !!event.state?.related});
    if (mode !== store.view.mode) store.updateView({mode});
    if (item && mode === 'overview') shell.sync('reopen');
    writeLocation(true);
  }
  catch (error) {
    writeLocation(true);
    throw error;
  }
}));

// `moldloft serve --input auto|mouse|touch` (or MOLDLOFT_INPUT) picks gestures and touch target sizes.
async function applyInputMode() {
  let mode = 'auto';
  try {
    const response = await fetch('/api/ui');
    if (response.ok) mode = (await response.json()).input || mode;
  } catch {}
  document.documentElement.dataset.input = mode;
  canvas.setInputMode(mode);
}

// Remember whether the last press was a finger so CSS can skip :hover styles that would stick.
document.addEventListener('pointerdown', event => {
  document.documentElement.classList.toggle('touch-active', event.pointerType === 'touch');
}, true);

renderHeader();
void run(async () => {
  const {mode, graph, item, perspective, scope, neighborhood} = readLocation();
  Object.assign(store.view, {mode, perspective, ...neighborhood});
  if (scope) store.view[perspective + 'Scope'] = scope;
  const [graphs] = await Promise.all([store.listGraphs(), applyInputMode()]);
  const id = graphs.some(candidate => candidate.id === graph) ? graph : 'default';
  const requested = id === graph || !graph;
  await openGraph(id, requested ? item : null, {replace: true, center: requested ? neighborhood.local : null});
});
