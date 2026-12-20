import {renderCue, sampleRate} from './cues.js';
import {byId} from './ui.js';

const key = 'moldloft.sound.v1';
const targets = 'button, summary, [role="button"], .edge, input[type="checkbox"], select';
const quiet = '#sound-toggle, #sound-preview, #bookmark';

export function readSound(value) {
  let saved;
  try { saved = JSON.parse(value); } catch { /* Use defaults. */ }
  const db = saved?.db;
  return {enabled: saved?.enabled !== false,
    db: Number.isFinite(db) ? Math.max(-48, Math.min(0, Math.round(db))) : -12};
}

export function amplitude(db) {
  return 10 ** (db / 20);
}

function cue(node, hover) {
  if (node.matches('.note, [data-item^="note:"]')) return hover ? 'leaf' : 'note';
  if (node.matches('.ticket, [data-item^="ticket:"], .atlas-grid button')) return hover ? 'scan' : 'ticket';
  if (hover) return 'tick';
  if (node.matches('.modes button, .perspectives button, #explore, #open-context, #local, #fit')) return 'switch';
  if (node.matches('summary')) return node.parentElement.open ? 'close' : 'open';
  if (node.matches('[aria-expanded]')) return node.getAttribute('aria-expanded') === 'true' ? 'close' : 'open';
  if (node.matches('[id^="close-"], [data-close], .danger')) return 'close';
  if (node.matches('[aria-haspopup], #open-palette, [id^="new-"], .edge')) return 'open';
  return 'press';
}

// One local mixer. No context on page load, no networking or timers, and
// no sound from a store refresh. Audio failure must never block an action.
export class Sound {
  constructor() {
    let saved;
    try { saved = localStorage.getItem(key); } catch { /* Tab only. */ }
    this.settings = readSound(saved);
    this.buffers = new Map();
    this.playing = new Set();
    this.toggle = byId('sound-toggle');
    this.slider = byId('sound-volume');
    this.preview = byId('sound-preview');
    this.slider.value = this.settings.db;
    this.toggle.checked = this.settings.enabled;
    this.toggle.disabled = false;
    this.nextHover = this.nextSample = 0;
    this.sync();
    if (!window.AudioContext) return this.unavailable();

    this.toggle.onchange = () => {
      this.settings.enabled = this.toggle.checked;
      this.sync();
      this.persist();
      if (this.settings.enabled) {
        this.unlock();
        this.play('open');
      } else {
        for (const voice of this.playing) voice.stop();
        this.playing.clear();
        this.hovered = null;
        this.context?.suspend().catch(() => {});
      }
    };
    this.slider.oninput = () => {
      this.settings.db = this.slider.valueAsNumber;
      this.sync();
      if (performance.now() >= this.nextSample) {
        this.play('scan');
        this.nextSample = performance.now() + 105;
      }
    };
    // A held arrow key emits change for every step. Only the rate-limited
    // input handler above auditions volume changes.
    this.slider.onchange = () => this.persist();
    this.preview.onclick = event => { event.stopPropagation(); this.play('complete'); };

    document.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse') this.unlock();
    }, true);
    document.addEventListener('pointerup', event => {
      if (event.pointerType !== 'mouse') this.unlock();
    }, true);
    document.addEventListener('keydown', event => {
      if (event.repeat || event.isComposing) return;
      this.unlock();
      // SVG buttons handle keys themselves, native controls emit click.
      if (event.target.ownerSVGElement && ['Enter', ' '].includes(event.key)) this.activate(event);
    }, true);
    document.addEventListener('click', event => this.activate(event), true);
    // Replacing a row under a stationary pointer can fire pointerover.
    // Only a mouse move onto a different control should make a sound.
    document.addEventListener('pointermove', event => this.hover(event), true);
    document.addEventListener('pointerleave', () => { this.hovered = null; });
  }

  hover(event) {
    if (!this.settings.enabled || this.context?.state !== 'running' || event.pointerType !== 'mouse') return;
    const node = event.target.closest(targets);
    if (node === this.hovered) return;
    this.hovered = node;
    if (!node || event.buttons || performance.now() < this.nextHover || node === this.toggle || node === this.preview ||
        node.matches('.edge, :disabled, [aria-disabled="true"]') || node.closest('.moving, .panning')) return;
    this.nextHover = performance.now() + 88;
    this.play(cue(node, true), event.clientX);
  }

  activate(event) {
    if (!this.settings.enabled) return;
    const node = event.target.closest(targets);
    if (!node || node.matches(quiet + ', :disabled, [aria-disabled="true"]')) return;
    this.nextHover = performance.now() + 155;
    this.play(cue(node, false), event.detail ? event.clientX : undefined);
  }

  sync() {
    const {enabled, db} = this.settings;
    this.preview.disabled = this.slider.disabled = !enabled;
    byId('sound-level').textContent = db + ' dB';
    this.slider.setAttribute('aria-valuetext', db + ' 分贝');
    if (this.context) this.master.gain.setTargetAtTime(enabled ? amplitude(db) : 0, this.context.currentTime, .008);
  }

  persist() {
    try { localStorage.setItem(key, JSON.stringify(this.settings)); } catch { /* Tab only. */ }
  }

  unavailable() {
    this.settings.enabled = this.toggle.checked = false;
    this.toggle.disabled = this.slider.disabled = this.preview.disabled = true;
    byId('sound-level').textContent = '不可用';
  }

  unlock() {
    if (!this.settings.enabled) return;
    try {
      if (!this.context) {
        const context = new AudioContext();
        this.master = context.createGain();
        this.master.gain.value = amplitude(this.settings.db);
        this.master.connect(context.destination);
        this.context = context;
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => this.unavailable());
    } catch { this.unavailable(); }
  }

  play(name, clientX) {
    const ctx = this.context;
    if (!this.settings.enabled || !ctx || document.hidden) return;
    try {
      let buffer = this.buffers.get(name);
      if (!buffer) {
        const samples = renderCue(name);
        buffer = ctx.createBuffer(1, samples.length, sampleRate);
        buffer.copyToChannel(samples, 0);
        this.buffers.set(name, buffer);
      }
      const voice = ctx.createBufferSource();
      voice.buffer = buffer;
      if (clientX != null && ctx.createStereoPanner) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = .32 * (2 * clientX / window.innerWidth - 1);
        voice.connect(pan).connect(this.master);
      } else voice.connect(this.master);
      if (this.playing.size >= 4) {
        const oldest = this.playing.values().next().value;
        oldest.stop();
        this.playing.delete(oldest);
      }
      voice.onended = () => this.playing.delete(voice);
      voice.start();
      this.playing.add(voice);
    } catch { this.unavailable(); }
  }
}
