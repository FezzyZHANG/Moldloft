import {edgeTypes, itemKey, previewOverlay, project} from './layout.js';

export class ApiError extends Error {
  constructor(status, data) {
    const detail = Array.isArray(data.detail) ? data.detail.map(error =>
      `${error.loc.join('.')}: ${error.msg}`).join(' · ') : data.detail;
    super(data.message || detail || `HTTP ${status}`);
    this.status = status;
    this.data = data;
  }
}

export async function api(path, method = 'GET', body) {
  const options = {method, headers: {Accept: 'application/json'}};
  if (body !== undefined) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TypeError('Expected a JSON object');
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data || {});
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('API response is not a JSON object');
  return data;
}

export const graphPath = id => `/api/graphs/${encodeURIComponent(id)}`;
export const proposalPath = id => `/api/proposals/${encodeURIComponent(id)}`;
export const targetName = (type, id) => type === 'ticket' ? `#${id}` : id;

export function readTarget(value) {
  if (/^(?:t:|ticket:|#)?[1-9]\d*$/.test(value || '')) {
    const id = Number(value.replace(/^(t:|ticket:|#)/, ''));
    return Number.isSafeInteger(id) ? {type: 'ticket', id} : null;
  }
  const note = value?.replace(/^(n:|note:)/, '');
  if (/^n-[a-z0-9][a-z0-9-]{0,62}$/.test(note || '')) return {type: 'note', id: note};
  if (value?.startsWith('proposal:')) return {type: 'proposal', id: value.slice(9)};
  return null;
}

export function targetParam(target) {
  if (!target) return '';
  if (target.type === 'proposal') return `proposal:${target.id}`;
  return String(target.id);
}

export function findItem(graph, target) {
  if (!target || target.type === 'proposal') return null;
  return graph?.[`${target.type}s`].find(row => row.id === target.id) || null;
}

export function localCenter(graph, target) {
  if (target?.type !== 'ticket' && target?.type !== 'note') return null;
  const item = findItem(graph, target);
  if (!item || (target.type === 'note' && !item.in_graph)) return null;
  return {type: target.type, id: target.id};
}

const anchorStamp = anchor => JSON.stringify([
  anchor.repo, anchor.kind, anchor.ref, anchor.pinned_sha, anchor.path, anchor.start_line, anchor.end_line,
  anchor.content_hash, anchor.target_type, anchor.target_id,
]);

// The first SSE event carries the current revision and the digest of all
// pending IDs. Compare it with what was actually fetched, including changes
// to the queue between opening the graph and subscribing.
export async function pendingSignature(graph, proposals) {
  if (graph.pending_proposals !== proposals.length || !globalThis.crypto?.subtle) return null;
  const bytes = new TextEncoder().encode(proposals.map(p => p.id).sort().join(''));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

const initialView = () => ({
  mode: 'graph', perspective: 'all', search: '', status: '', group: '', local: null, direction: 'both', depth: 1,
  showNotes: true, types: new Set(edgeTypes), connect: null, knowledgeScope: 'all', engineeringScope: 'work',
});

export class WorkbenchStore {
  graphs = [];
  graph = null;
  selection = null;
  proposals = [];
  inspection = null;
  drift = new Map();
  connection = 'offline';
  mirror = null;
  collapsed = new Set();
  view = initialView();
  beforeRelated = null;
  listeners = new Set();
  opening = 0;
  graphEpoch = 0;
  loading = 0;
  appliedLoad = 0;
  verifying = 0;
  verificationOrder = new Map();

  constructor(report) {
    this.report = report;
  }

  subscribe(listener) {
    this.listeners.add(listener);
  }

  emit(reason) {
    for (const listener of this.listeners) listener(reason);
  }

  async listGraphs() {
    this.graphs = (await api('/api/graphs')).graphs;
    this.emit('graphs');
    return this.graphs;
  }

  async open(id, selection, beforeCommit, center = null) {
    const request = ++this.opening;
    const [graph, proposals] = await this.read(id);
    const pendingSig = await pendingSignature(graph, proposals).catch(() => null);
    if (request !== this.opening || !await beforeCommit()) return false;
    if (request !== this.opening) return false;
    this.stopEvents();
    this.graphEpoch++;
    this.graph = graph;
    this.mirror = graph.mirror || null;
    this.proposals = proposals;
    this.selection = selection?.type === 'proposal' || findItem(graph, selection) ? selection : null;
    this.reviewOrigin = null;
    this.inspection = null;
    this.drift.clear();
    this.verificationOrder.clear();
    this.restoreRelated();
    this.collapsed.clear();
    this.view.connect = null;
    this.view.local = localCenter(graph, center);
    this.view.group = '';
    this.pendingSig = pendingSig;
    this.connection = 'connecting';
    this.emit('open');
    this.startEvents(id);
    return true;
  }

  async read(id) {
    const path = graphPath(id);
    const [graph, pending] = await Promise.all([api(path), api(`${path}/proposals?status=pending&limit=50`)]);
    return [graph, pending.proposals];
  }

  async refresh(id = this.graph?.id, eventSignature = null) {
    if (!id || this.graph?.id !== id) return;
    const epoch = this.graphEpoch;
    const event = this.latestEvent;
    const request = ++this.loading;
    const [graph, proposals] = await this.read(id);
    const signature = await pendingSignature(graph, proposals).catch(() => null);
    if (epoch !== this.graphEpoch || request < this.appliedLoad || graph.revision < this.graph.revision) return;
    // A read started by a local write may already contain the latest event.
    const latest = this.latestEvent;
    if (event !== latest && (graph.revision < latest.revision || signature !== latest.pending_sig)) return;
    this.appliedLoad = request;
    const old = new Map(this.graph.anchors.map(anchor => [anchor.id, anchorStamp(anchor)]));
    const current = new Map(graph.anchors.map(anchor => [anchor.id, anchorStamp(anchor)]));
    for (const key of this.drift.keys()) if (old.get(key) !== current.get(key)) this.drift.delete(key);
    this.graph = graph;
    this.mirror = graph.mirror || null;
    this.proposals = proposals;
    this.pendingSig = signature ?? eventSignature;
    this.emit('snapshot');
  }

  stopEvents() {
    this.events?.close();
    this.events = null;
    clearInterval(this.poll);
    this.poll = null;
  }

  startEvents(id) {
    const reload = () => this.refresh(id).catch(this.report);
    const source = new EventSource(`${graphPath(id)}/events`);
    this.events = source;
    this.latestEvent = {revision: this.graph.revision, pending_sig: this.pendingSig};
    // A fresh revision event follows every open, including reconnects.
    source.onopen = () => {
      if (this.events !== source) return;
      clearInterval(this.poll);
      this.poll = null;
      this.connection = 'online';
      this.emit('connection');
    };
    source.addEventListener('revision', event => {
      if (this.events !== source) return;
      const {revision, pending_sig, mirror} = JSON.parse(event.data);
      if (mirror) {
        this.mirror = mirror;
        this.emit('mirror');
      }
      // A queue can return to the displayed state while a read of the intervening
      // state is in flight. Invalidate that read even when no new fetch is needed.
      if (revision !== this.latestEvent.revision || pending_sig !== this.latestEvent.pending_sig) {
        this.latestEvent = {revision, pending_sig};
      }
      if (revision !== this.graph.revision || pending_sig !== this.pendingSig) {
        this.refresh(id, pending_sig).catch(this.report);
      }
    });
    source.onerror = () => {
      if (this.events !== source) return;
      this.connection = 'offline';
      this.emit('connection');
      if (!this.poll) this.poll = setInterval(reload, 5000);
    };
  }

  select(target) {
    if (target?.type === 'proposal' && this.selection?.type !== 'proposal') this.reviewOrigin = this.selection;
    this.selection = target;
    this.inspection = null;
    this.emit('selection');
  }

  get preview() {
    return this.view.mode === 'graph' && this.inspection?.status === 'pending' && this.inspection.preview
      ? this.inspection : null;
  }

  // A review projects the entire change set without touching the user's view or folds.
  canvasState() {
    const preview = this.preview;
    const view = preview ? initialView() : this.view;
    const collapsed = preview ? new Set() : this.collapsed;
    const graph = previewOverlay(this.graph, preview);
    const focus = preview ? null : this.localKey;
    const filter = {...view, drift: this.drift, focus};
    const projectView = perspective => project(graph, collapsed, {...filter, perspective,
      showNotes: perspective === 'engineering' ? filter.engineeringScope !== 'tickets' : filter.showNotes});
    const persist = !preview && !focus && !view.search && !view.status && !view.group && !collapsed.size;
    return {graph, view, focus, preview: preview?.id, related: this.related, projectView, persist};
  }

  get related() {
    return !!this.beforeRelated;
  }

  showRelatedTickets() {
    const local = localCenter(this.graph, this.selection);
    if (local?.type !== 'note') return;
    this.updateView({perspective: 'engineering', engineeringScope: 'linked', local, direction: 'both', depth: 1},
      {related: true});
  }

  restoreRelated() {
    if (!this.beforeRelated) return;
    this.view = this.beforeRelated.view;
    this.collapsed = this.beforeRelated.collapsed;
    this.beforeRelated = null;
    this.view.local = localCenter(this.graph, this.view.local);
  }

  toggleLocal() {
    if (!this.canToggleLocal) return;
    if (this.related) this.updateView({mode: 'graph'}, {related: false});
    else this.updateView({mode: 'graph', local: this.view.local ? null : this.selection});
  }

  updateView(fields, {related = this.related} = {}) {
    if ('local' in fields) fields = {...fields, local: localCenter(this.graph, fields.local)};
    if (!related || fields.local === null) this.restoreRelated();
    else if (!this.related && fields.local?.type === 'note') {
      this.beforeRelated = {view: this.view, collapsed: this.collapsed};
      this.view = initialView();
      this.collapsed = new Set();
    }
    Object.assign(this.view, fields);
    this.emit('view');
  }

  search(query, {kind, limit = 30, graph = this.graph?.id} = {}) {
    if (!graph || !query.trim()) return Promise.resolve({results: []});
    const params = new URLSearchParams({q: query, limit});
    if (kind) params.set('kind', kind);
    return api(`${graphPath(graph)}/search?${params}`);
  }

  // Item versions narrow the check to the named notes. Otherwise any change to the graph conflicts.
  mutate(operations, graph = this.graph, versions) {
    return api(`${graphPath(graph.id)}/mutate`, 'POST', versions ? {operations, versions} :
      {operations, revision: graph.revision});
  }

  async syncMirror(force = false) {
    this.mirror = await api('/api/mirror/sync', 'POST', {force});
    this.emit('mirror');
    return this.mirror;
  }

  verifyGraph() { return this.verify(); }
  verifyTarget(target) { return this.verify(target); }

  async verify(target) {
    const graph = this.graph;
    if (!graph) return [];
    const epoch = this.graphEpoch;
    const order = ++this.verifying;
    const pinned = new Map(graph.anchors.map(anchor => [anchor.id, anchorStamp(anchor)]));
    const query = target ? `?${new URLSearchParams({target: `${target.type}:${target.id}`})}` : '';
    const {results} = await api(`${graphPath(graph.id)}/verify${query}`);
    if (epoch !== this.graphEpoch) return [];
    const active = new Map(this.graph.anchors.map(anchor => [anchor.id, anchorStamp(anchor)]));
    for (const result of results) {
      const key = result.anchor_id;
      if (!active.has(key) || pinned.get(key) !== active.get(key) ||
          order < (this.verificationOrder.get(key) || 0)) continue;
      this.drift.set(key, result);
      this.verificationOrder.set(key, order);
    }
    this.emit('drift');
    return results;
  }

  get selectedKey() {
    const target = this.selection;
    return target && target.type !== 'proposal' ? itemKey(target.type, target.id) : null;
  }

  get localKey() {
    const center = this.view.local;
    return center ? itemKey(center.type, center.id) : null;
  }

  get canToggleLocal() {
    return !this.preview && !!(this.view.local || localCenter(this.graph, this.selection));
  }
}
