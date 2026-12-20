import {computeLayout} from './compact-layered.js';
import {CameraMotion} from './camera.js';
import {cachedLayout, geometryKey, whenIdle} from './layout-cache.js';
import {PointerGestures} from './gestures.js';
import {byId, kindNames, relationLabels, stateNames} from './ui.js';
import {viaLabels} from './layout.js';
import {wrapText} from './text-layout.js';
import {animateView, viewPath} from './view-transition.js';

const svg = (tag, attributes = {}, text) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
};

function noteAccentDashes(height) {
  const group = svg('g', {class: 'node-accent note-accent-dashes'});
  const w = 5, dash = 7, step = 12;
  for (let y = 2; y + dash + w <= height - 2; y += step) {
    group.append(svg('polygon', {points: `0,${y + w} ${w},${y} ${w},${y + dash} 0,${y + dash + w}`}));
  }
  return group;
}

export const EDGE_TONES = Object.freeze(['info', 'info-soft', 'attn', 'danger', 'struct', 'muted', 'neutral']);

export function nodeTone(data) {
  if (data?.ticket) {
    const {status, blockers, ready} = data.ticket;
    if (status === 'closed') return 'muted';
    if (status === 'done') return 'struct';
    if (blockers?.length) return 'danger';
    if (status === 'in_progress') return 'attn';
    if (ready) return 'info';
    return 'neutral';
  }
  if (data?.note) {
    const map = {assumption: 'attn', evidence: 'info', decision: 'struct', question: 'info-soft',
      claim: 'struct', inference: 'attn'};
    return map[data.note.kind] || 'info';
  }
  if (data) return 'struct';
  return 'neutral';
}

function edgeGradient(id, sections, sourceTone, targetTone) {
  const first = sections?.[0]?.startPoint;
  const last = sections?.[sections.length - 1]?.endPoint;
  if (!first || !last) return null;
  const x2 = first.x === last.x && first.y === last.y ? last.x + 1 : last.x;
  const gradient = svg('linearGradient', {
    id, gradientUnits: 'userSpaceOnUse', x1: first.x, y1: first.y, x2, y2: last.y,
  });
  gradient.append(
    svg('stop', {offset: '0%', class: `edge-stop tone-${sourceTone}`}),
    svg('stop', {offset: '100%', class: `edge-stop tone-${targetTone}`}),
  );
  return gradient;
}

// Reviews can open over a linked-ticket jump, itself reachable from a pinned
// neighborhood. Each layer keeps the camera of the one it temporarily covers.
const cameraLevel = ({preview, related, focus}) => preview ? 3 : related ? 2 : focus ? 1 : 0;

export class Canvas {
  savedCameras = [];

  constructor(actions) {
    this.actions = actions;
    this.svg = byId('dag');
    this.frame = byId('canvas-frame');
    this.empty = byId('canvas-empty');
    this.layer = svg('g');
    this.layouts = new Map();
    this.paintId = 0;
    const defs = svg('defs');
    this.edgeDefs = svg('defs');
    const markerShapes = {
      requires: 'M0 1 L10 5 L0 9 z',
      supports: 'M0 1 L10 5 L0 9 z',
      assumes: 'M1 1 L9 5 L1 9',
      challenges: 'M8 1 L8 9 M0 5 L8 5',
      tested_by: 'M0 5 L5 1 L10 5 L5 9 z',
      via: 'M1 1 L9 5 L1 9',
      via_challenges: 'M8 1 L8 9 M0 5 L8 5',
    };
    for (const [type, d] of Object.entries(markerShapes)) {
      for (const tone of EDGE_TONES) {
        const marker = svg('marker', {id: `arrow-${type}-${tone}`, viewBox: '0 0 10 10', refX: 9, refY: 5,
          markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse',
          ...(type === 'supports' ? {markerUnits: 'userSpaceOnUse', markerWidth: 15, markerHeight: 15} : {})});
        marker.append(svg('path', {d, class: `arrow ${type} tone-${tone}`}));
        defs.append(marker);
      }
    }
    this.svg.append(defs, this.edgeDefs, this.layer);
    try {
      this.engine = new window.ELK({workerUrl: '/static/vendor/elk/elk-worker.min.js'});
    } catch (error) {
      this.message(error.message);
    }
    this.context = document.createElement('canvas').getContext('2d');
    this.camera = {x: 0, y: 0, k: 1};
    this.movement = new CameraMotion(byId('graph-surface'), () => this.transform());
    this.positions = new Map();
    this.cards = new Map();
    this.routes = new Map();
    this.inputMode = 'auto';
    this.selected = null;
    this.gestures = new PointerGestures({
      pan: (dx, dy) => this.pan(dx, dy),
      zoom: (factor, x, y) => this.zoom(factor, x, y),
      doubleTap: () => this.fit(),
      dragStarted: () => {
        this.suppressClick = true;
        this.beginPan();
      },
    });
    this.bind();
  }

  setInputMode(mode) {
    this.inputMode = mode;
    this.highlight(this.pinned());
  }

  // Touch and pen drive the gesture recognizer unless the server runs with `--input mouse`.
  touchGesture(event) {
    return this.inputMode !== 'mouse' && event.pointerType !== 'mouse';
  }

  // Neighbors of the selected node stay highlighted, except in mouse mode (hover only).
  // A selection that is not drawn (collapsed, filtered, a proposal) pins nothing.
  pinned() {
    return this.inputMode !== 'mouse' && this.cards.has(this.selected) ? this.selected : null;
  }

  sample(event) {
    const rect = this.pointerOrigin ??= this.frame.getBoundingClientRect();
    return {id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top, t: event.timeStamp,
      onItem: event.type === 'pointerdown' && !!event.target.closest?.('[data-node], .edge')};
  }

  beginPan() {
    this.movement.begin(this.camera);
    this.frame.classList.add('panning');
  }

  endPan() {
    this.pointerOrigin = null;
    this.frame.classList.remove('panning');
    this.movement.finish();
    this.highlight(this.pinned());
  }

  endWheel() {
    clearTimeout(this.wheelTimer);
    this.wheelOrigin = null;
    if (!this.drag && !this.gestures.active) this.movement.finish();
  }

  bind() {
    new ResizeObserver(() => {
      const {clientWidth: w, clientHeight: h} = this.frame;
      if (!w || !h) return;
      this.size = {w, h};
      this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      if (this.fitPending || !this.manualCamera) this.fit();
    }).observe(this.frame);

    this.frame.addEventListener('wheel', event => {
      event.preventDefault();
      this.motion?.finish();
      if (!this.size) return;
      const rect = this.wheelOrigin ??= this.frame.getBoundingClientRect();
      this.movement.begin(this.camera);
      clearTimeout(this.wheelTimer);
      this.wheelTimer = setTimeout(() => this.endWheel(), 100);
      if (this.inputMode === 'touch' && !event.ctrlKey) {
        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.size?.h || 1 : 1;
        this.pan(-event.deltaX * scale, -event.deltaY * scale);
        return;
      }
      this.zoom(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    }, {passive: false});
    this.frame.addEventListener('click', event => {
      if (!this.suppressClick) return;
      this.suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    this.frame.addEventListener('pointerdown', event => {
      this.motion?.finish();
      if (this.wheelOrigin) this.endWheel();
      if (!this.gestures.active) this.suppressClick = false;
      if (this.touchGesture(event)) {
        this.gestures.down(this.sample(event));
        return;
      }
      if (event.button !== 0 || event.target.closest('[data-node], .edge')) return;
      this.frame.focus({preventScroll: true});
      this.frame.setPointerCapture(event.pointerId);
      this.drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
      this.beginPan();
    });
    this.frame.addEventListener('dblclick', event => {
      if (!event.target.closest('[data-node], .edge')) this.fit();
    });
    this.frame.addEventListener('pointermove', event => {
      if (this.touchGesture(event)) {
        if (!this.gestures.active || !this.gestures.move(this.sample(event))) return;
        // Capture only once the gesture is a drag, so a plain tap still clicks its card.
        if (!this.frame.hasPointerCapture(event.pointerId)) this.frame.setPointerCapture(event.pointerId);
        return;
      }
      if (this.drag?.id !== event.pointerId) return;
      this.pan(event.clientX - this.drag.x, event.clientY - this.drag.y);
      Object.assign(this.drag, {x: event.clientX, y: event.clientY});
    });
    const release = event => {
      // A captured finger may have moved from a card to the frame.
      if (event.type === 'lostpointercapture' && event.target !== this.frame) return;
      if (this.touchGesture(event)) {
        if (!this.gestures.active) return;
        if (event.type === 'pointerup') {
          const sample = this.sample(event);
          if (this.gestures.dragging) this.gestures.move(sample);
          this.gestures.up(sample);
        } else this.gestures.cancel({id: event.pointerId});
      } else {
        if (this.drag?.id !== event.pointerId) return;
        if (event.type === 'pointerup' && (this.drag.x !== event.clientX || this.drag.y !== event.clientY)) {
          this.pan(event.clientX - this.drag.x, event.clientY - this.drag.y);
        }
        this.drag = null;
      }
      if (!this.drag && !this.gestures.active) this.endPan();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) this.frame.addEventListener(type, release);
    this.frame.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === '+' || event.key === '=') { event.preventDefault(); this.zoom(1.2); return; }
      if (event.key === '-') { event.preventDefault(); this.zoom(1 / 1.2); return; }
      if (event.key === '0') { event.preventDefault(); this.fit(); return; }
      const step = event.shiftKey ? 96 : 32;
      const shifts = {ArrowLeft: [step, 0], ArrowRight: [-step, 0],
        ArrowUp: [0, step], ArrowDown: [0, -step]};
      if (!Object.hasOwn(shifts, event.key)) return;
      event.preventDefault();
      this.pan(...shifts[event.key]);
    });
  }

  message(text = '') {
    this.empty.textContent = text;
    this.empty.hidden = !text;
  }

  transform() {
    const {x, y, k} = this.camera;
    this.layer.setAttribute('transform', `translate(${x} ${y}) scale(${k})`);
  }

  pan(x, y, manual = true) {
    if (manual) this.manualCamera = true;
    this.camera.x += x;
    this.camera.y += y;
    this.movement.update(this.camera);
  }

  zoom(factor, x = this.size?.w / 2, y = this.size?.h / 2) {
    if (!this.size) return;
    this.manualCamera = true;
    const {k} = this.camera;
    const next = Math.max(Math.min(0.025, k), Math.min(3, k * factor));
    this.camera.x = x - (x - this.camera.x) * next / k;
    this.camera.y = y - (y - this.camera.y) * next / k;
    this.camera.k = next;
    this.movement.update(this.camera);
  }

  fit() {
    this.movement.finish();
    if (!this.size || !this.frame.clientWidth || !this.layout) {
      this.fitPending = true;
      return;
    }
    this.fitPending = false;
    this.manualCamera = false;
    const {w, h} = this.size;
    const {width, height} = this.layout;
    const k = Math.min(1.12, Math.max(1, w - 48) / Math.max(1, width),
      Math.max(1, h - 48) / Math.max(1, height));
    this.camera = {x: (w - width * k) / 2, y: (h - height * k) / 2, k};
    this.transform();
  }

  suspend() {
    this.endWheel();
    this.movement.finish();
    this.motion?.finish();
    this.drawn = null;
    this.request = null;
    this.perspective = null;
  }

  reset() {
    this.suspend();
    this.savedCameras.length = 0;
    this.layouts.clear();
    this.layout = null;
    this.positions.clear();
    this.edgeDefs.replaceChildren();
    this.layer.replaceChildren();
    this.fitPending = true;
    this.revealKey = null;
  }

  reveal(key) {
    this.revealKey = key;
    if (!this.working) this.revealSelected();
  }

  revealSelected() {
    const bounds = this.positions.get(this.revealKey);
    if (!bounds || !this.size || !this.frame.clientWidth) return;
    this.revealKey = null;
    const cx = bounds.x + Math.min(bounds.width, 244) / 2;
    const cy = bounds.y + Math.min(bounds.height, 114) / 2;
    if (this.camera.k < 0.55) {
      this.manualCamera = true;
      const nextK = 0.85;
      this.camera = {x: this.size.w / 2 - cx * nextK, y: this.size.h / 2 - cy * nextK, k: nextK};
      this.transform();
      return;
    }
    const {x, y, k} = this.camera;
    const px = x + cx * k;
    const py = y + cy * k;
    if (px < 24 || py < 24 || px > this.size.w - 24 || py > this.size.h - 24) {
      this.pan(this.size.w / 2 - px, this.size.h / 2 - py);
    }
  }

  update(request) {
    const {selected, perspective, projection} = request;
    request.key = geometryKey(projection);
    if (this.drawn && cameraLevel(request) > cameraLevel(this.drawn)) {
      this.savedCameras[cameraLevel(this.drawn)] ??= {
        key: this.drawn.key, camera: {...this.camera}, size: this.size, manual: this.manualCamera,
      };
    }
    if (request.preview !== this.drawn?.preview) this.fitPending = true;
    if (request.focus !== this.drawn?.focus) this.revealKey = null;
    if (request.selectionOnly && !this.working && this.drawn?.key === request.key &&
        this.drawn.focus === request.focus && cameraLevel(this.drawn) === cameraLevel(request) &&
        this.drawn.graph === request.graph && this.drawn.perspective === perspective &&
        this.drawn.connect === request.connect) {
      this.cards.get(this.selected)?.classList.remove('selected');
      this.selected = selected;
      this.cards.get(selected)?.classList.add('selected');
      this.highlight(this.pinned());
      return;
    }
    // A background snapshot can refresh the destination without cutting the
    // current leg short. A new user selection or view takes precedence.
    if (this.request?.perspective !== perspective || this.request?.selected !== selected) this.motion?.finish();
    this.request = request;
    if (!this.working) void this.renderLatest();
  }

  layoutFor(projection, persist, key = geometryKey(projection)) {
    const cached = this.layouts.get(key);
    if (cached) {
      this.layouts.delete(key);
      this.layouts.set(key, cached);
      return cached;
    }
    if (!this.layout) this.message('正在布局…');
    const compute = () => computeLayout(projection, {engine: this.engine});
    const task = persist ? cachedLayout(projection, key, compute) : compute();
    // The user can select a view while idle work is still preparing it.
    if (this.layouts.size >= 8) this.layouts.delete(this.layouts.keys().next().value);
    this.layouts.set(key, task);
    task.catch(() => { if (this.layouts.get(key) === task) this.layouts.delete(key); });
    return task;
  }

  prepareViews(request) {
    const views = ['all', 'engineering', 'knowledge'].filter(view => view !== request.perspective);
    const prepare = async () => {
      if (this.drawn !== request || this.working || document.hidden) return;
      if (this.movement.base) {
        setTimeout(() => whenIdle(prepare), 150);
        return;
      }
      try {
        await this.layoutFor(request.projectView(views.shift()), true);
      } catch { return; } // Retry on demand, where errors can be shown in context.
      if (views.length) whenIdle(prepare);
    };
    whenIdle(prepare);
  }

  async renderLatest() {
    this.working = true;
    while (this.request) {
      const request = this.request;
      try {
        const reduced = !this.layer.animate || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;
        const path = viewPath(this.perspective, request.perspective, reduced);
        this.svg.setAttribute('aria-busy', 'true');
        // Compute the destination during the first leg of a two-leg transition.
        const steps = path.map(view => {
          const intermediate = view !== request.perspective;
          const projection = intermediate ? request.projectView(view) : request.projection;
          const layout = this.layoutFor(projection, request.persist, intermediate ? undefined : request.key);
          return {view, intermediate, projection, layout};
        });
        for (const step of steps) {
          const {view, intermediate, projection} = step;
          const layout = await step.layout;
          // An SSE update or a finishing transition must not replace the
          // vector scene underneath an active drag.
          if (this.movement.base) await this.movement.settled;
          if (this.request !== request) break;
          const changed = this.perspective && view !== this.perspective;
          const animate = changed && !reduced && this.size && this.frame.clientWidth;
          const before = animate ? this.previousScene() : null;
          this.perspective = view;
          this.svg.dataset.view = view;
          this.paint(layout, {...request, projection}, changed, intermediate);
          this.message(intermediate || layout.children.length ? '' : '没有符合条件的图谱节点');
          if (before) {
            this.motion = animateView(before, this, path.length === 2 ? 150 : 200);
            await this.motion.done;
            this.motion = null;
            if (this.request !== request) break;
          }
        }
        if (this.request === request) {
          this.drawn = request;
          if (request.persist) this.prepareViews(request);
        }
      } catch (error) {
        this.drawn = null;
        if (this.request === request) this.message(error.message);
      }
      if (this.request === request) this.request = null;
    }
    this.svg.setAttribute('aria-busy', 'false');
    this.working = false;
  }

  previousScene() {
    const previous = {camera: {...this.camera}, positions: this.positions, cards: this.cards,
      layer: this.layer, edgeDefs: this.edgeDefs};
    this.cards = new Map();
    this.edgeDefs = svg('defs');
    this.layer = svg('g');
    this.svg.append(this.edgeDefs, this.layer);
    this.transform();
    return previous;
  }

  restoreCamera(request) {
    const level = cameraLevel(request);
    const saved = this.savedCameras[level];
    if (this.savedCameras.length > level) this.savedCameras.length = level;
    if (!saved) return false;
    if (saved.key !== request.key || !saved.size || !this.frame.clientWidth) {
      this.fit();
      return true;
    }
    // The review banner can disappear before ResizeObserver reports the new size.
    this.camera = {...saved.camera};
    this.camera.x += (this.frame.clientWidth - saved.size.w) / 2;
    this.camera.y += (this.frame.clientHeight - saved.size.h) / 2;
    this.manualCamera = saved.manual;
    this.fitPending = false;
    this.transform();
    return true;
  }

  paint(layout, request, changed, intermediate) {
    const {projection, selected, connect, focus: center, preview} = request;
    const old = this.positions.get(selected);
    const geometryChanged = this.layout !== layout;
    const metadata = new Map(projection.edges.map(edge => [edge.id, edge.data]));
    function index(node) {
      metadata.set(node.id, node.data);
      node.children?.forEach(index);
    }
    projection.children.forEach(index);
    const focus = document.activeElement;
    const focused = focus?.closest('[data-node]')?.getAttribute('data-node');
    const containers = svg('g');
    const edges = svg('g');
    const cards = svg('g');
    this.cards.clear();
    this.routes = new Map();
    this.highlighted = null;
    this.edgeLayer = edges;
    this.positions = new Map();
    this.layout = layout;
    this.selected = selected;
    this.svg.classList.toggle('connecting', !!connect);
    this.svg.classList.toggle('research', projection.research);
    this.paintId++;

    const visit = (node, x, y) => {
      const bounds = {x: x + node.x, y: y + node.y, width: node.width, height: node.height};
      this.positions.set(node.id, bounds);
      const data = metadata.get(node.id);
      if (node.children?.length) {
        containers.append(svg('rect', {x: bounds.x, y: bounds.y, width: node.width, height: node.height,
          class: 'compound-frame'}));
      }
      const card = this.card(node, bounds, data, selected, connect, node.id === center, preview);
      this.cards.set(node.id, card);
      cards.append(card);
      node.children?.forEach(child => visit(child, bounds.x, bounds.y));
    };
    layout.children.forEach(node => visit(node, 0, 0));

    const gradients = [];
    for (const [edgeIndex, edge] of layout.edges.entries()) {
      const {type, change, pending, edges: items} = metadata.get(edge.id);
      const origin = this.positions.get(edge.container) || {x: 0, y: 0};
      const sourceTone = nodeTone(metadata.get(edge.sources[0]));
      const targetTone = nodeTone(metadata.get(edge.targets[0]));
      const markerTone = change === 'removed' ? 'danger' : targetTone;
      const group = svg('g', {class: `edge ${type} ${change}`, transform: `translate(${origin.x} ${origin.y})`});
      const gradId = `edge-grad-${this.paintId}-${edgeIndex}`;
      const gradient = change === 'removed' ? null : edgeGradient(gradId, edge.sections, sourceTone, targetTone);
      if (gradient) {
        gradients.push(gradient);
        group.style.setProperty('--edge-stroke', `url(#${gradId})`);
      }
      if (pending) group.classList.add('pending-support');
      const label = pending ? '待纳入依据' : relationLabels[type] || type;
      const desc = (items || []).map(row => viaLabels[type] ? `${viaLabels[type]} ${row.via}` : type === 'requires'
        ? `#${row.blocker_id} → #${row.blocked_id}`
        : `${row.source_note_id} → ${row.target_type === 'ticket' ? `#${row.target_id}` : row.target_id}`);
      if (desc.length) group.append(svg('title', {}, `${label}\n${desc.join('\n')}`));
      const outgoing = type === 'relates' ? {} : {'marker-end': `url(#arrow-${type}-${markerTone})`};
      for (const section of edge.sections || []) {
        const points = [section.startPoint, ...(section.bendPoints || []), section.endPoint];
        const d = points.map(({x, y}, i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ');
        group.append(
          svg('path', {d, class: 'edge-hit'}),
          svg('path', {d, class: 'edge-main', ...(!section.outgoingSections?.length ? outgoing : {})}),
          ...(type === 'supports' ? [svg('path', {d, class: 'edge-core'})] : []),
        );
      }
      const follow = event => {
        event.stopPropagation();
        const first = items?.[0];
        if (!first) return;
        if (viaLabels[type]) this.actions.pickNode('note', first.via);
        else if (type === 'requires') this.actions.pickNode('ticket', first.blocked_id);
        else this.actions.pickNode('note', first.source_note_id);
      };
      group.addEventListener('click', follow);
      if (viaLabels[type]) {
        group.setAttribute('tabindex', 0);
        group.setAttribute('role', 'button');
        group.setAttribute('aria-label', '查看论证 ' + items[0].via);
        group.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); follow(event); }
        });
      }
      for (const label of edge.labels || []) {
        group.append(svg('text', {x: label.x + label.width / 2, y: label.y + 12,
          'text-anchor': 'middle'}, label.text));
      }
      const source = edge.sources[0], target = edge.targets[0];
      for (const [id, other] of [[source, target], [target, source]]) {
        if (!this.routes.has(id)) this.routes.set(id, []);
        this.routes.get(id).push({group, other});
      }
      edges.append(group);
    }
    this.edgeDefs.replaceChildren(...gradients);
    this.layer.replaceChildren(containers, edges, cards);
    this.highlight(this.pinned());
    const next = this.positions.get(selected);
    if (intermediate || !this.restoreCamera(request)) {
      if (this.fitPending || changed || (!this.manualCamera && geometryChanged)) this.fit();
      else if (old && next) this.pan((old.x - next.x) * this.camera.k, (old.y - next.y) * this.camera.k, false);
    }
    if (!intermediate) this.revealSelected();
    if (focused) {
      const card = this.cards.get(focused);
      const control = focus.classList.contains('node-toggle') ? card?.querySelector('.node-toggle') : card;
      control?.focus({preventScroll: true});
    }
  }

  card(node, {x, y}, data, selected, connect, center, preview) {
    const {ticket, note, hasChildren, collapsed, drift} = data;
    const item = ticket || note;
    const width = data.face?.width ?? (item ? Math.min(244, node.width) : node.width);
    const height = data.face?.height ?? (item ? 114 : collapsed ? 60 : 42);
    const caption = item?.title ?? data.label;
    const classes = [
      'graph-node', ticket ? 'ticket' : note ? 'note' : 'group', item?._proposal,
      collapsed ? 'is-collapsed' : '',
      ticket ? `status-${ticket.status}` : '', ticket?.ready ? 'is-ready' : '',
      ticket?.blockers?.length ? 'is-blocked' : '',
      ticket && ['done', 'closed'].includes(ticket.status) ? 'is-terminal' : '',
      note ? `kind-${note.kind}` : '', note ? `state-${note.state}` : '',
      selected === node.id ? 'selected' : '', connect?.key === node.id ? 'connect-source' : '',
      center ? 'local-center' : '',
    ].filter(Boolean);
    const card = svg('g', {class: classes.join(' '), transform: `translate(${x} ${y})`,
      'data-node': node.id, ...(!item && preview ? {} : {tabindex: 0, role: 'button'}),
      'aria-label': center ? '局部中心 · ' + caption : caption});
    const toggle = () => this.actions.collapse(node.id);
    const activate = () => item ? this.actions.pickNode(ticket ? 'ticket' : 'note', item.id) : toggle();
    card.append(svg('title', {}, caption), svg('rect', {class: 'node-surface', width, height}));
    if (item) {
      card.append(note ? noteAccentDashes(height) : svg('rect', {class: 'node-accent', x: 0, y: 0, width: 4, height}));
      if (typeof item.id !== 'number' && ticket && item.id.startsWith('new:')) card.classList.add('preview-item');
      const label = ticket ? `#${item.id}  /  ${item.status}` :
        `${kindNames[note.kind]} · ${note.kind}  /  ${stateNames[note.state] || note.state}`;
      card.append(svg('text', {x: 14, y: 19, class: 'node-meta'}, center ? '中心 · ' + label : label));
    }
    this.context.font = '600 14px system-ui, sans-serif';
    const maxLines = data.face?.lines || (item ? 2 : 1);
    const lines = wrapText(caption, width - (hasChildren ? 60 : 29),
      text => this.context.measureText(text).width, maxLines);
    lines.forEach((line, i) => card.append(svg('text', {
      class: 'node-title', x: item ? 14 : 12, y: (item ? 41 : 25) + 17 * i,
    }, line)));
    const count = ticket?.blockers?.length || 0;
    const premise = item?.review_notes?.length || note?.adoption_stale;
    const challenge = note?.open_challenges?.length;
    const pending = note?.pending_supports?.length;
    const compact = premise && challenge && pending;
    this.badges(card, data.face ? 65 + (maxLines - 2) * 17 : 67, [
      [count ? 'blocked' : 'ready', count ? `${count} 项阻塞` : ticket?.ready ? '可执行' : ''],
      ['premise', premise ? compact ? '待复核' : '依据待复核' : ''],
      ['challenged', challenge ? compact ? '有反证' : '反证待评估' : ''],
      ['pending', pending ? compact ? '待纳入' : '待纳入依据' : ''],
    ]);
    this.badges(card, data.face ? height - 22 : item ? 88 : 37, [
      ['drifted', drift?.drifted ? `代码已漂移 ${drift.drifted}` : ''],
      ['missing', drift?.missing ? `锚点缺失 ${drift.missing}` : ''],
    ]);
    if (!item && preview) return card;
    if (hasChildren && !preview) {
      const control = svg('g', {class: 'node-toggle', transform: `translate(${width - 29} 8)`,
        tabindex: 0, role: 'button', 'aria-label': collapsed ? '展开' : '折叠', 'aria-expanded': !collapsed});
      // The transparent hit circle grows with --touch-toggle-hit on touch screens (see app.css).
      control.append(svg('circle', {class: 'node-toggle-hit', cx: 10.5, cy: 10.5}),
        svg('rect', {width: 21, height: 21}), svg('text', {x: 10.5, y: 15, 'text-anchor': 'middle'},
          collapsed ? '+' : '−'));
      control.addEventListener('click', event => { event.stopPropagation(); toggle(); });
      control.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          toggle();
        }
      });
      card.append(control);
    }
    card.addEventListener('click', activate);
    card.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate();
      }
    });
    // Touch fires enter/leave around every tap; only hovering pointers preview neighbors.
    const hovering = event => !this.movement.base && (this.inputMode === 'mouse' || event.pointerType !== 'touch');
    card.addEventListener('pointerenter', event => { if (hovering(event)) this.highlight(node.id); });
    card.addEventListener('pointerleave', event => { if (hovering(event)) this.highlight(this.pinned()); });
    return card;
  }

  badges(card, y, values) {
    this.context.font = '11px system-ui, sans-serif';
    let x = 14;
    for (const [style, label] of values) {
      if (!label) continue;
      const width = Math.ceil(this.context.measureText(label).width) + 10;
      const badge = svg('g', {class: `node-badge ${style}`, transform: `translate(${x} ${y})`});
      badge.append(svg('rect', {width, height: 16}), svg('text', {x: 5, y: 12}, label));
      card.append(badge);
      x += width + 5;
    }
  }

  highlight(id) {
    if (this.highlighted === id) return;
    const mark = (key, active) => {
      if (!key) return;
      this.cards.get(key)?.classList.toggle('neighbor', active);
      for (const {group, other} of this.routes.get(key) || []) {
        group.classList.toggle('highlighted', active);
        this.cards.get(other)?.classList.toggle('neighbor', active);
      }
    };
    mark(this.highlighted, false);
    mark(id, true);
    this.edgeLayer?.classList.toggle('has-highlight', !!id);
    this.highlighted = id;
  }
}
