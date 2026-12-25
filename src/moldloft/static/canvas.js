import {computeLayout} from './compact-layered.js';
import {CameraMotion, detailAt, fitCamera, graphDwellMs, graphPose, mapLabels, projectPoint, viewport} from './camera.js';
import {cachedLayout, geometryKey, whenIdle} from './layout-cache.js';
import {PointerGestures} from './gestures.js';
import {button, byId, element, itemTone, kindNames, relationLabels, stateNames, statuses, svg} from './ui.js';
import {cardElevation, FloatingGraph} from './relief.js';
import {reviewAnchor, routeGeometry} from './connectors.js';
import {GraphGrid} from './graph-grid.js';
import {Emblem} from './emblem.js';
import {Glass} from './glass.js';
import {needsBasisReview} from './knowledge.js';
import {perspectives, productTitle, ticketKey, viaLabels} from './layout.js';
import {judgmentIcon, judgmentLabel} from './relationship.js';
import {wrapText} from './text-layout.js';
import {animateView, viewPath} from './view-transition.js';

const statusNames = Object.fromEntries(statuses);

// Knowledge paths share the argument's real output. Engineering shortcuts
// and bundles only navigate, and a preview cannot authorize a judgment.
function singleLink(type, items, preview) {
  if (preview || items?.length !== 1) return;
  const row = items[0];
  if (row._proposal || row.input?._proposal || row.output?._proposal) return;
  return viaLabels[type] ? row.output : row;
}

export function bindEdge(group, type, items, label, actions, {connect, preview}) {
  const first = items?.[0];
  if (!first) return;
  const via = viaLabels[type];
  const reviewable = !connect && singleLink(type, items, preview);
  const follow = event => {
    event.stopPropagation();
    if (reviewable) actions.reviewRelationship(reviewable);
    else if (via) actions.pickNode('note', first.via);
    else if (type === 'requires') actions.pickNode('ticket', first.blocked_id);
    else actions.pickNode('note', first.source_note_id);
  };
  group.addEventListener('click', follow);
  if (via || reviewable) {
    group.setAttribute('tabindex', 0);
    group.setAttribute('role', 'button');
    group.setAttribute('aria-label', via && !reviewable ? '查看论证 ' + first.via : '关系判断 · ' + label);
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); follow(event); }
    });
  }
}

// One pending edge per viewport. Crossing its individual paths, label or
// judgment icon keeps the same target. Activation never waits for this timer.
export function bindEdgeHover(canvas) {
  const {frame} = canvas;
  let edge, timer;
  const clear = () => {
    if (!edge) return;
    if (timer == null) edge.classList.remove('edge-hover');
    else clearTimeout(timer);
    edge = timer = null;
  };
  const available = group => !document.hidden && !canvas.movement.base && !canvas.motion && canvas.edgeLayer?.contains(group);
  const track = event => {
    if (event.pointerType === 'touch' || event.buttons) return;
    const next = event.target.closest('.edge');
    if (next !== edge) clear();
    if (!next || (edge && timer == null) || !available(next)) return;
    edge = next;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (available(next) && next.matches(':hover')) next.classList.add('edge-hover');
      else edge = null;
    }, graphDwellMs);
  };
  frame.addEventListener('pointerover', track);
  frame.addEventListener('pointermove', track);
  frame.addEventListener('pointerout', event => {
    if (edge && !edge.contains(event.relatedTarget)) clear();
  });
  for (const type of ['pointerdown', 'pointercancel', 'wheel', 'click', 'keydown']) {
    frame.addEventListener(type, clear, {capture:true, passive:true});
  }
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);
  return clear;
}

function noteAccentDashes(height) {
  let d = '';
  const w = 6, dash = 7, step = 12;
  const margin = ((height - dash - w) % step) / 2;
  for (let y = margin; y + dash + w <= height; y += step) {
    d += `M0 ${y + w}l${w} -${w}v${dash}l-${w} ${w}z`;
  }
  return svg('path', {class: 'node-accent note-accent-dashes', d});
}

export const EDGE_TONES = Object.freeze(['info', 'info-soft', 'attn', 'danger', 'struct', 'muted', 'neutral']);

export function nodeTone(data) {
  if (data?.ticket) return itemTone('ticket', data.ticket);
  if (data?.note) return itemTone('note', data.note, data.productRole);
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
    this.floating = new FloatingGraph();
    this.glass = new Glass(byId('graph-shadow'), byId('graph-glass'));
    this.grid = new GraphGrid(byId('graph-grid'));
    this.emblem = new Emblem(byId('graph-emblem'));
    this.zoomLevel = byId('zoom-level');
    this.stage = byId('graph-stage');
    this.frame = byId('canvas-frame');
    this.tools = byId('canvas-tools');
    this.empty = byId('canvas-empty');
    this.peek = document.createElement('div');
    this.peek.className = 'canvas-peek';
    this.peek.setAttribute('aria-hidden', 'true');
    this.peek.hidden = true;
    this.frame.append(this.peek);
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
    this.context = document.createElement('canvas').getContext('2d');
    this.camera = {x: 0, y: 0, k: 1};
    this.movement = new CameraMotion(byId('graph-surface'), () => this.transform(),
      (camera, time) => this.drawGuides(camera, time));
    this.landmarks = element('div', {className: 'graph-landmarks'});
    this.pins = [];
    this.movement.surface.prepend(this.landmarks);
    this.look(0, 0);
    this.positions = new Map();
    this.cards = new Map();
    this.routes = new Map();
    this.inputMode = 'auto';
    this.motionEnabled = true;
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
    this.clearEdgeHover = bindEdgeHover(this);
    this.bind();
  }

  look(u, v, time, following = false, lamp = {u,v}) {
    const sameView = time != null && u === this.pose?.u && v === this.pose?.v;
    const relight = lamp.u !== this.lamp?.u || lamp.v !== this.lamp?.v;
    this.u = u;
    this.v = v;
    this.lamp = lamp;
    this.following = following;
    if (!this.size || this.motion) return;
    // On a camera-only tick keep the pose object so unchanged elevation
    // planes and their incident routes can reuse the previous projection.
    if (!sameView || relight) {
      const pose = this.pose = graphPose(u, v, this.size, undefined, lamp);
      const [x,y] = pose.grid;
      const shift = u || v ? `translate3d(${x}px, ${y}px, 0)` : '';
      this.grid.canvas.style.transform = shift;
      this.emblem.paint(pose, shift);
    }
    if (this.movement.latest) return this.movement.flush(time);
    if (sameView && relight && this.floating.liftStart == null) {
      this.glass.paint(this.pose, this.camera, this.positions, this.selected);
      return;
    }
    return this.project(time);
  }

  project(time) {
    if (!this.pose || this.motion) return;
    const moving = !!this.movement.base;
    const lifting = this.floating.project(this.pose, this.camera, time, moving || this.following);
    if (moving && !this.following && !this.floating.changed && this.glass.move(this.camera, this.pose)) return lifting;
    this.glass.paint(this.pose, this.camera, this.positions, this.selected);
    this.placePins();
    return lifting;
  }

  setInputMode(mode) {
    this.clearEdgeHover?.();
    this.inputMode = mode;
    this.highlight(this.pinned());
  }

  setMotionEnabled(enabled) {
    this.motionEnabled = enabled;
    if (!enabled) this.motion?.finish();
  }

  // Touch and pen drive the gesture recognizer unless the server runs with `--input mouse`.
  touchGesture(event) {
    return this.inputMode !== 'mouse' && event.pointerType !== 'mouse';
  }

  // Local graphs and mouse mode highlight neighbors only on hover or keyboard focus.
  pinned() {
    if (this.localCenter || this.inputMode === 'mouse') return null;
    return this.cards.has(this.selected) ? this.selected : null;
  }

  sample(event) {
    const rect = this.pointerOrigin ??= this.frame.getBoundingClientRect();
    return {id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top, t: event.timeStamp,
      onItem: event.type === 'pointerdown' && !!event.target.closest?.('[data-node], .edge, .graph-landmark')};
  }

  beginPan() {
    this.peek.hidden = true;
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
    const resize = new ResizeObserver(() => {
      // Rounded client sizes let SVG fit its viewBox to a slightly different
      // scale than the light canvases and the map's leader lines.
      const {width: w, height: h} = this.frame.getBoundingClientRect();
      if (!w || !h) {
        this.size = null;
        return;
      }
      const style = getComputedStyle(this.frame);
      const inset = side => parseFloat(style.getPropertyValue('--canvas-' + side));
      const previous = this.size;
      this.size = viewport(w, h, inset('top'), inset('bottom'));
      if (previous?.w === w && previous.h === h && previous.top === this.size.top &&
          previous.bottom === this.size.bottom) return;
      const viewBox = `0 0 ${w} ${h}`;
      this.svg.setAttribute('viewBox', viewBox);
      this.glass.resize(w, h);
      this.grid.resize(w, h);
      this.emblem.resize();
      this.look(this.u, this.v, undefined, false, this.lamp);
      if (this.fitPending || !this.manualCamera) this.fit();
      // Keep the same world point centered when opening or resizing a pane.
      else if (previous) this.pan(this.size.cx - previous.cx, this.size.cy - previous.cy, false);
      if (this.drawn && !this.working) this.revealSelected();
    });
    resize.observe(this.frame);
    // In narrow panes, local controls wrap without changing the frame size.
    if (this.tools) resize.observe(this.tools);

    this.frame.addEventListener('wheel', event => {
      event.preventDefault();
      this.motion?.finish();
      if (!this.size) return;
      this.peek.hidden = true;
      if (!this.wheelOrigin) this.highlight(this.pinned());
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
    // A native focus ring around a transformed SVG group can lag behind its
    // artwork in Chrome. Pointer navigation belongs to the stationary frame.
    // A Tab stop and keyboard activation still belong to the actual control.
    this.frame.addEventListener('mousedown', event => {
      if (event.button !== 0 || !event.target.closest('[data-node], .edge')) return;
      event.preventDefault();
      this.frame.focus({preventScroll:true});
    });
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
      const label = event.target.closest('.graph-landmark');
      this.frame.focus({preventScroll: true});
      (label || this.frame).setPointerCapture(event.pointerId);
      this.drag = {id: event.pointerId, x: event.clientX, y: event.clientY, label};
      if (!label) this.beginPan();
    });
    this.frame.addEventListener('dblclick', event => {
      if (!event.target.closest('[data-node], .edge, .graph-landmark')) this.fit();
    });
    this.frame.addEventListener('pointermove', event => {
      if (this.touchGesture(event)) {
        if (!this.gestures.active || !this.gestures.move(this.sample(event))) return;
        // Capture only once the gesture is a drag, so a plain tap still clicks its card.
        if (!this.frame.hasPointerCapture(event.pointerId)) this.frame.setPointerCapture(event.pointerId);
        return;
      }
      if (this.drag?.id !== event.pointerId) return;
      // Keep a press on a label clickable until the pointer actually drags.
      if (this.drag.label && !this.movement.base) {
        if (Math.hypot(event.clientX - this.drag.x, event.clientY - this.drag.y) <= 4) return;
        this.suppressClick = true;
        this.beginPan();
      }
      this.pan(event.clientX - this.drag.x, event.clientY - this.drag.y);
      Object.assign(this.drag, {x: event.clientX, y: event.clientY});
    });
    const release = event => {
      // A captured finger may have moved from a card to the frame.
      if (event.type === 'lostpointercapture' && event.target !== this.frame && event.target !== this.drag?.label) return;
      if (this.touchGesture(event)) {
        if (!this.gestures.active) return;
        if (event.type === 'pointerup') {
          const sample = this.sample(event);
          if (this.gestures.dragging) this.gestures.move(sample);
          this.gestures.up(sample);
        } else this.gestures.cancel({id: event.pointerId});
      } else {
        if (this.drag?.id !== event.pointerId) return;
        if (this.drag.label && !this.movement.base) {
          this.drag = null;
          return;
        }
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
      if (event.key === 'Escape') this.peek.hidden = true;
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

  drawGuides(camera, time) {
    const lifting = this.movement?.base && this.project(time);
    this.grid.paint(camera);
    const percent = (camera.k * 100).toFixed(camera.k < .1 ? 1 : 0) + '%';
    if (this.zoomLevel.textContent !== percent) this.zoomLevel.textContent = percent;
    return lifting;
  }

  transform() {
    this.clearEdgeHover?.();
    const {x, y, k} = this.camera;
    const detail = detailAt(k, this.svg.dataset.detail);
    if (detail !== this.svg.dataset.detail) this.svg.dataset.detail = detail;
    this.svg.classList.toggle('with-summary', detail === 'index' &&
      k >= (this.svg.classList.contains('with-summary') ? .42 : .44));
    if (detail !== 'text') this.svg.style.setProperty('--landmark-size', Math.min(70, Math.round(11 / k)) + 'px');
    this.peek.hidden = true;
    const pose = `translate(${x} ${y}) scale(${k})`;
    this.layer.setAttribute('transform', pose);
    this.project(this.requestPose ? performance.now() : undefined);
    this.drawGuides(this.camera);
    this.renderLandmarks();
  }

  renderLandmarks() {
    this.landmarks.replaceChildren();
    this.pins = [];
    if (this.working || !this.size || this.svg.dataset.detail !== 'map' ||
        !this.drawn || this.drawn.connect) return;
    const {focus, graph} = this.drawn;
    const keys = new Set([this.selected, focus].filter(Boolean));
    for (const row of graph.tickets) {
      if (row.status === 'in_progress' && !row._proposal) keys.add(ticketKey(row.id));
    }
    if (!keys.size) return;
    const lines = svg('svg', {'aria-hidden': 'true', width: '100%', height: '100%'});
    for (const {key, x, y, width, height} of mapLabels(this.positions, keys, this.camera, this.size)) {
      const {item, tone} = this.positions.get(key);
      const ticket = typeof item.id === 'number';
      const role = key === focus ? '中心' : key === this.selected ? '选中' : '进行中';
      const label = button(null, () => this.actions.pickNode(ticket ? 'ticket' : 'note', item.id), {
        className: 'graph-landmark', title: item.title, 'data-item': `${ticket ? 'ticket' : 'note'}:${item.id}`,
        'data-item-tone': tone,
        'aria-current': key === this.selected ? 'true' : null,
      });
      label.style.cssText = `left:${x}px; top:${y}px; width:${width}px; height:${height}px`;
      label.append(element('span', {text: `${role}　${ticket ? '#' + item.id : kindNames[item.kind]}`}),
        element('strong', {text: item.title}));
      const line = svg('line'), dot = svg('circle', {r:3});
      this.pins.push({key, x, y, width, height, label, line, dot});
      lines.append(line, dot);
      this.landmarks.append(label);
    }
    this.landmarks.prepend(lines);
    this.placePins();
  }

  // 虚拟镜头信息 · 远景标牌使用 graphPose 的相机，视口高度 6 / 10 px。
  // 引线起点取投影后的卡片中心，标牌和引线在手势期间仍共用父表面。
  placePins() {
    const camera = this.movement.base || this.camera;
    for (const {key, x, y, width, height, label, line, dot} of this.pins) {
      const p = this.positions.get(key);
      if (!p?.drawn) continue;
      const cx = camera.x + camera.k * (p.drawn.x + p.width*p.drawn.k/2);
      const cy = camera.y + camera.k * (p.drawn.y + p.height*p.drawn.k/2);
      const z = key === this.selected ? 10 : 6;
      const scale = 1 / (1 - z*this.pose.inv);
      const [tx, ty] = projectPoint(this.pose, x + this.pose.grid[0], y + this.pose.grid[1], z);
      label.style.transform = `translate(${tx-x}px,${ty-y}px) scale(${scale})`;
      line.setAttribute('x1',cx);
      line.setAttribute('y1',cy);
      line.setAttribute('x2',tx + width*scale/2);
      line.setAttribute('y2',ty + height*scale/2);
      dot.setAttribute('cx',cx);
      dot.setAttribute('cy',cy);
    }
  }

  pan(x, y, manual = true) {
    if (manual) this.manualCamera = true;
    this.camera.x += x;
    this.camera.y += y;
    this.movement.update(this.camera, this.requestPose);
  }

  zoom(factor, x = this.size?.cx, y = this.size?.cy) {
    if (!this.size) return;
    this.manualCamera = true;
    const {k} = this.camera;
    const next = Math.max(Math.min(0.025, k), Math.min(3, k * factor));
    this.camera.x = x - (x - this.camera.x) * next / k;
    this.camera.y = y - (y - this.camera.y) * next / k;
    this.camera.k = next;
    this.movement.update(this.camera, this.requestPose);
  }

  fit() {
    this.movement.finish();
    if (!this.size || !this.layout) {
      this.fitPending = true;
      return;
    }
    this.fitPending = false;
    this.manualCamera = false;
    this.camera = fitCamera(this.size, this.layout);
    this.transform();
  }

  suspend() {
    this.clearEdgeHover?.();
    this.peek.hidden = true;
    this.endWheel();
    this.movement.finish();
    this.motion?.finish();
    this.landmarks.replaceChildren();
    this.pins = [];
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
    this.floating.layout(this.positions, this.cards, []);
    this.glass.clear();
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
    if (!bounds || !this.size) return;
    this.revealKey = null;
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    const {w, h, cx: centerX, cy: centerY, top, bottom} = this.size;
    if (this.svg.dataset.detail !== 'text') {
      this.movement?.finish();
      this.manualCamera = true;
      const nextK = 0.85;
      this.camera = {x: centerX - cx * nextK, y: centerY - cy * nextK, k: nextK};
      this.transform();
      return;
    }
    const {x, y, k} = this.camera;
    const px = x + cx * k;
    const py = y + cy * k;
    if (px < 24 || py < top || px > w - 24 || py > h - bottom) {
      this.pan(centerX - px, centerY - py);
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
      const old = this.cards.get(this.selected);
      old?.classList.remove('selected');
      old?.removeAttribute('aria-current');
      this.selected = selected;
      const current = this.cards.get(selected);
      current?.classList.add('selected');
      current?.setAttribute('aria-current', 'true');
      const time = this.requestPose && !document.hidden ? performance.now() : null;
      this.floating.select(selected, time);
      if (this.project(time)) this.requestPose();
      this.highlight(this.pinned());
      this.renderLandmarks();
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
    const compute = () => {
      // Opening the panorama, reading a table or restoring cached geometry
      // should not require a running layout worker.
      this.engine ??= new window.ELK({workerUrl: '/static/vendor/elk/elk-worker.min.js'});
      return computeLayout(projection, {engine: this.engine});
    };
    const task = persist ? cachedLayout(projection, key, compute) : compute();
    // The user can select a view while idle work is still preparing it.
    if (this.layouts.size >= 8) this.layouts.delete(this.layouts.keys().next().value);
    this.layouts.set(key, task);
    task.catch(() => { if (this.layouts.get(key) === task) this.layouts.delete(key); });
    return task;
  }

  prepareViews(request) {
    const views = perspectives.filter(view => view !== request.perspective);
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
        const reduced = !this.motionEnabled || !this.layer.animate || document.hidden;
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
          const allowMotion = !reduced && this.motionEnabled && !document.hidden;
          if (intermediate && !allowMotion) continue;
          const changed = this.perspective && view !== this.perspective;
          const animate = changed && allowMotion && this.size;
          const before = animate ? this.previousScene() : null;
          this.perspective = view;
          this.svg.dataset.view = view;
          this.paint(layout, {...request, projection}, changed, intermediate);
          this.message(intermediate || layout.children.length ? '' : '没有符合条件的图谱节点');
          if (before) {
            this.motion = animateView(before, this, path.length === 2 ? 150 : 200);
            this.glass.clear();
            await this.motion.done;
            this.motion = null;
            this.look(this.u, this.v, undefined, false, this.lamp);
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
    this.renderLandmarks();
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
    if (saved.key !== request.key || !saved.size || !this.size) {
      this.fit();
      return true;
    }
    // ResizeObserver accounts for later changes to the viewport and floating controls.
    this.camera = {...saved.camera};
    this.camera.x += this.size.cx - saved.size.cx;
    this.camera.y += this.size.cy - saved.size.cy;
    this.manualCamera = saved.manual;
    this.fitPending = false;
    this.transform();
    return true;
  }

  paint(layout, request, changed, intermediate) {
    this.clearEdgeHover?.();
    const {projection, selected, connect, focus: center, preview} = request;
    this.peek.hidden = true;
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
    const floor = [];
    const edges = svg('g');
    const cards = svg('g');
    this.cards.clear();
    this.routes = new Map();
    this.highlighted = null;
    this.edgeLayer = edges;
    this.positions = new Map();
    this.layout = layout;
    this.selected = selected;
    this.localCenter = center;
    this.svg.classList.toggle('connecting', !!connect);
    this.svg.classList.toggle('research', projection.research);
    this.paintId++;

    const visit = (node, x, y) => {
      const data = metadata.get(node.id);
      // Reveal the card face, even when its layout box contains a large subtree.
      const item = data.ticket || data.note;
      const bounds = {x: x + node.x, y: y + node.y, item,
        outerWidth:node.width, tone:nodeTone(data),
        elevation: cardElevation(data, node.id === center || node.id === connect?.key),
        width: data.face?.width ?? (item ? Math.min(244, node.width) : node.width),
        height: data.face?.height ?? (item ? 114 : data.collapsed ? 60 : 42)};
      this.positions.set(node.id, bounds);
      if (node.children?.length) {
        floor.push(`M${bounds.x} ${bounds.y}h${node.width}v${node.height}h-${node.width}Z`);
        containers.append(svg('rect', {x: bounds.x, y: bounds.y, width: node.width, height: node.height,
          class: 'compound-frame'}));
      }
      const card = this.card(node, bounds, data, selected, connect, node.id === center, preview);
      this.cards.set(node.id, card);
      cards.append(card);
      node.children?.forEach(child => visit(child, bounds.x, bounds.y));
    };
    layout.children.forEach(node => visit(node, 0, 0));

    const gradients = [], bindings = [];
    for (const [edgeIndex, edge] of layout.edges.entries()) {
      const {type, change, pending, edges: items} = metadata.get(edge.id);
      const origin = this.positions.get(edge.container) || {x: 0, y: 0};
      const sourceTone = nodeTone(metadata.get(edge.sources[0]));
      const targetTone = nodeTone(metadata.get(edge.targets[0]));
      const markerTone = change === 'removed' ? 'danger' : targetTone;
      const group = svg('g', {class: `edge ${type} ${change}`, transform: `translate(${origin.x} ${origin.y})`});
      const source = edge.sources[0], target = edge.targets[0];
      const from = this.positions.get(source), to = this.positions.get(target);
      const binding = {origin, from, to, sections:[], labels:[]};
      bindings.push(binding);
      group.dataset.from = source;
      group.dataset.to = target;
      group.dataset.sourceTone = sourceTone;
      group.dataset.targetTone = targetTone;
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
      const link = singleLink(type, items, preview);
      const argument = items?.length === 1 && items[0].inference;
      const title = argument
        ? [edge.labels[0].text, [from.item.title, argument.title, to.item.title].join(' → '),
          argument.summary, link?.review && '关系判断 · ' + judgmentLabel(link.review)].filter(Boolean).join('\n')
        : label + (link ? ' · ' + judgmentLabel(link.review) : '') + '\n' + desc.join('\n');
      if (argument) group.classList.add('argument-link');
      if (desc.length) group.append(svg('title', {}, title));
      const outgoing = type === 'relates' ? {} : {'marker-end': `url(#arrow-${type}-${markerTone})`};
      const geometry = routeGeometry(edge.sections || [], origin, from, to);
      for (const [i, points] of geometry.entries()) {
        const paths = [
          svg('path', {class:'edge-hit'}),
          svg('path', {class:'edge-main', ...(!edge.sections[i].outgoingSections?.length ? outgoing : {})}),
          ...(type === 'supports' ? [svg('path', {class:'edge-core'})] : []),
        ];
        binding.sections.push({points, paths});
        group.append(...paths);
      }
      const anchor = !argument && link?.review && reviewAnchor(geometry, type !== 'relates');
      if (anchor) {
        const node = svg('g', {class:'edge-judgment'});
        const icon = judgmentIcon(link.review);
        icon.setAttribute('x', -9);
        icon.setAttribute('y', -9);
        node.append(icon);
        binding.labels.push({node, anchor});
        group.append(node);
      }
      bindEdge(group, type, items, title, this.actions, request);
      for (const label of edge.labels || []) {
        const x = origin.x + label.x, y = origin.y + label.y;
        const badge = argument && link?.review;
        if (badge) {
          // Project only the viewport. The icon scales around a local origin.
          const node = svg('svg', {class:'argument-judgment', width:18, height:18, overflow:'visible'});
          node.append(judgmentIcon(badge));
          binding.labels.push({node, center:{x:x + 2, y:y - 1, t:.5}});
          group.append(node);
        }
        if (argument) {
          // The compact mark shares the routed label's box. Leave room for
          // the double-size 18px judgment glyph and a gap when present.
          const inset = badge ? 42 : 0;
          const state = stateNames[argument.state];
          const compact = svg('text', {class:'argument-state', 'text-anchor':'middle',
            'dominant-baseline':'central', 'aria-hidden':true}, state);
          compact.style.setProperty('--label-limit', (label.width - inset - 4) / state.length + 'px');
          binding.labels.push({node:compact, center:{x:x + (label.width + inset) / 2, y:y + label.height / 2, t:.5}});
          group.append(compact);
        }
        const node = svg('text', {'text-anchor':'middle'}, label.text);
        binding.labels.push({node, center:{x:x + label.width / 2 + (badge ? 11 : 0), y:y + 12, t:.5}});
        group.append(node);
      }
      for (const [id, other] of [[source, target], [target, source]]) {
        if (!this.routes.has(id)) this.routes.set(id, []);
        this.routes.get(id).push({group, other});
      }
      edges.append(group);
    }
    this.edgeDefs.replaceChildren(...gradients);
    this.layer.replaceChildren(containers, edges, cards);
    containers.prepend(svg('path', {class:'group-floor', d:floor.join(''), 'pointer-events':'none'}));
    this.floating.layout(this.positions, this.cards, bindings, selected, containers);
    this.project();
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

  card(node, {x, y, width, height, tone}, data, selected, connect, center, proposalPreview) {
    const {ticket, note, hasChildren, collapsed, drift, productRole: role} = data;
    const item = ticket || note;
    const design = role === 'design';
    const primary = role && role !== 'source';
    const caption = design ? productTitle(note) : item?.title ?? data.label;
    const isNew = ticket && typeof ticket.id === 'string' && ticket.id.startsWith('new:');
    const index = isNew ? '新增' : ticket ? `#${ticket.id}` : design ? '设计' : kindNames[note?.kind] ?? '分组';
    const state = ticket ? statusNames[ticket.status] : stateNames[note?.state];
    const meta = [center && '中心', index, state].filter(Boolean).join(' · ');
    const classes = [
      'graph-node', ticket ? 'ticket' : note ? 'note' : 'group', item?._proposal,
      collapsed ? 'is-collapsed' : '',
      ticket ? `status-${ticket.status}` : '', ticket?.ready ? 'is-ready' : '',
      ticket?.blockers?.length ? 'is-blocked' : '',
      ticket && ['done', 'closed'].includes(ticket.status) ? 'is-terminal' : '',
      note ? `kind-${note.kind}` : '', note ? `state-${note.state}` : '',
      note?.adoption_stale ? 'adoption-stale' : '',
      role ? 'product-' + role : '',
      selected === node.id ? 'selected' : '', connect?.key === node.id ? 'connect-source' : '',
      center ? 'local-center' : '', isNew ? 'preview-item' : '',
    ].filter(Boolean);
    const card = svg('g', {class: classes.join(' '), transform: `translate(${x} ${y})`,
      'data-node': node.id, ...(!item && proposalPreview ? {} : {tabindex: 0, role: 'button'})});
    if (item) card.setAttribute('data-item-tone', tone ?? nodeTone(data));
    if (node.id === selected) card.setAttribute('aria-current', 'true');
    const toggle = () => this.actions.collapse(node.id);
    const activate = () => item ? this.actions.pickNode(ticket ? 'ticket' : 'note', item.id) : toggle();
    // SVG closes an open path for fill and hit testing, but leaves its stroke
    // open. Only the diagonal marks should be visible along a note's left side.
    card.append(note
      ? svg('path', {class: 'node-surface', d:`M0 0H${width}V${height}H0`})
      : svg('rect', {class: 'node-surface', width, height}));
    if (item) {
      card.append(svg('path', {class: 'node-sights', 'aria-hidden': 'true',
        d: `M-5 6V-5H6 M${width - 6} -5h11V6 M${width + 5} ${height - 6}v11h-11 M6 ${height + 5}H-5v-11`}));
      card.append(note ? noteAccentDashes(height) :
        svg('rect', {class: 'node-accent', x: 0, y: 0, width: 4, height}));
      const shortLabel = center ? '中心 ' + index : index;
      const available = width - (hasChildren ? 60 : 30);
      card.append(svg('text', {x: 14, y: 19, class: 'node-meta'}, meta),
        svg('text', {x: 22, y: 46, class: 'node-index', 'aria-hidden': 'true',
          'font-size': Math.min(36, Math.floor(available / shortLabel.length))}, shortLabel));
    }
    this.context.font = primary ? '700 16px system-ui, sans-serif' : '600 14px system-ui, sans-serif';
    const maxLines = data.face?.lines || (item ? 2 : 1);
    const measure = text => this.context.measureText(text).width;
    const lines = wrapText(caption, width - (hasChildren ? 60 : 29), measure, maxLines);
    // Only a handful of group names remain on a fitted map. Their larger
    // type must still fit between the left inset and the collapse control.
    if (!item) {
      const measured = Math.max(1, measure(lines[0]));
      card.style.setProperty('--label-limit', Math.floor(14 * (width - 60) / measured) + 'px');
    } else {
      const available = width - 36;
      // Avoid an orphan on near-fits. Longer primary titles get two full-size lines.
      const fit = primary ? Math.floor(available * 16 / measure(caption)) : 22;
      const size = fit >= 20 ? Math.min(fit, 22) : 22;
      const short = wrapText(caption, available * (primary ? 16 : 14) / size, measure, primary ? 2 : 1);
      const baseline = primary && short.length === 2 ? 49 : 54;
      short.forEach((line, i) => card.append(svg('text', {
        class: 'node-summary', x: 21, y: baseline + i * 24, 'font-size': size, 'aria-hidden': 'true',
      }, line)));
    }
    lines.forEach((line, i) => card.append(svg('text', {
      class: 'node-title', x: item ? 14 : 12, y: (item ? 41 : 25) + 17 * i,
    }, line)));
    if (design && note.summary && lines.length < maxLines) {
      this.context.font = '400 13px system-ui, sans-serif';
      const summary = wrapText(note.summary, width - 29, measure, maxLines - lines.length);
      summary.forEach((line, i) => card.append(svg('text', {
        class: 'design-summary', x:14, y:44 + (i + lines.length) * 17, 'aria-hidden':'true',
      }, line)));
    }
    const count = ticket?.blockers?.length || 0;
    const premise = needsBasisReview(item);
    const challenge = note?.open_challenges?.length;
    const pending = note?.pending_supports?.length;
    const compact = premise && challenge && pending;
    const hints = this.badges(card, data.face ? 65 + (maxLines - 2) * 17 : 67, [
      [count ? 'blocked' : 'ready', count ? `${count} 项阻塞` : ticket?.ready ? '可执行' : ''],
      ['premise', premise ? compact ? '待复核' : '依据待复核' : ''],
      ['challenged', challenge ? compact ? '有反证' : '反证待评估' : ''],
      ['pending', pending ? compact ? '待纳入' : '待纳入依据' : ''],
    ]);
    const code = this.badges(card, data.face ? height - 22 : item ? 88 : 37, [
      ['drifted', drift?.drifted ? `代码已漂移 ${drift.drifted}` : ''],
      ['missing', drift?.missing ? `锚点缺失 ${drift.missing}` : ''],
    ]);
    card.setAttribute('aria-label', [meta, ...hints, ...code, item?.title ?? caption].join(' · '));
    if (!item && proposalPreview) return card;
    if (hasChildren && !proposalPreview) {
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
    const preview = (keyboard = false) => {
      this.highlight(node.id);
      if (!this.size) return;
      if (!keyboard && this.svg.dataset.detail === 'text' && !lines.at(-1)?.endsWith('…')) return;
      this.peek.textContent = card.getAttribute('aria-label');
      this.peek.classList.toggle('above', this.camera.y + y * this.camera.k > this.size.cy);
      this.peek.hidden = false;
    };
    let dwell;
    const leave = () => {
      clearTimeout(dwell);
      this.peek.hidden = true;
      this.highlight(this.pinned());
    };
    // Touch fires enter/leave around every tap; only hovering pointers preview neighbors.
    const hovering = event => !this.movement.base && (this.inputMode === 'mouse' || event.pointerType !== 'touch');
    card.addEventListener('pointerenter', event => {
      if (!hovering(event) || event.buttons) return;
      if (this.svg.dataset.detail !== 'map') return preview();
      // A sweep can cross several tiny map cards in a single frame.
      clearTimeout(dwell);
      dwell = setTimeout(() => {
        if (!document.hidden && !this.movement.base && !this.motion && this.svg.dataset.detail === 'map' &&
            this.cards.get(node.id) === card && card.matches(':hover')) preview();
      }, graphDwellMs);
    });
    card.addEventListener('pointerleave', event => {
      if (hovering(event)) leave();
      else clearTimeout(dwell);
    });
    card.addEventListener('focus', () => { if (card.matches(':focus-visible')) preview(true); });
    card.addEventListener('blur', leave);
    return card;
  }

  badges(card, y, values) {
    this.context.font = '600 11px system-ui, sans-serif';
    let x = 14;
    const labels = [];
    for (const [style, label] of values) {
      if (!label) continue;
      labels.push(label);
      const width = Math.ceil(this.context.measureText(label).width) + 10;
      const badge = svg('g', {class: `node-badge ${style}`, transform: `translate(${x} ${y})`});
      badge.append(svg('rect', {width, height: 16}), svg('text', {x: 5, y: 12}, label));
      card.append(badge);
      x += width + 5;
    }
    return labels;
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
    this.edgeLayer?.classList.toggle('has-highlight', this.routes.has(id));
    this.highlighted = id;
  }
}
