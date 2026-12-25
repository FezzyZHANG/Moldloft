import {frames, materials, paperContact, sampleRate} from './cue-materials.js';

export {sampleRate};

// [track, onset ms, start Hz, end Hz, duration ms, level, attack ms].
// Negative pitch sweeps a narrow band of noise, zero gives an unpitched
// click. Keep partials in order so the original noise sequence is preserved.
const voices = {
  tick: [['touch', 0, 0, 0, 8, .09], ['gesture', 0, 535, 382, 24, .105], ['touch', 1, -4100, -1900, 22, .062]],
  scan: [['touch', 0, -4400, -1300, 23, .10], ['kick', 0, 240, 166, 39, .14],
    ['tone', 3, 1250, 1244, 45, .074], ['ring', 9, 3280, 3280, 28, .03]],
  leaf: [['touch', 0, -2500, -4650, 43, .075, 5], ['gesture', 2, 1760, 1760, 58, .066], ['ring', 11, 2637, 2637, 44, .048]],
  press: [['kick', 0, 380, 115, 69, .34], ['touch', 0, 0, 0, 9, .19], ['touch', 3, -3200, -840, 36, .15],
    ['ring', 11, 1570, 1550, 40, .073], ['gesture', 16, 254, 180, 36, .10]],
  ticket: [['kick', 0, 312, 94, 132, .44], ['touch', 0, 0, 0, 16, .20], ['touch', 1, -2650, -500, 58, .22],
    ['gesture', 12, 239, 188, 80, .14], ['touch', 30, -4600, -1560, 37, .19], ['tone', 32, 624, 622, 112, .17],
    ['ring', 33, 1866, 1866, 97, .088], ['ring', 37, 2860, 2860, 65, .04], ['ring', 82, 1244, 1244, 146, .046]],
  note: [['touch', 0, -840, -4800, 102, .14, 10], ['touch', 15, -4200, -1150, 130, .068, 12],
    ['kick', 0, 360, 151, 106, .22], ['gesture', 6, 880, 880, 206, .17], ['ring', 10, 2695, 2695, 132, .079],
    ['gesture', 38, 1318, 1318, 222, .146], ['ring', 42, 3954, 3954, 97, .037], ['ring', 112, 1760, 1760, 202, .042]],
  open: [['kick', 0, 320, 148, 79, .23], ['touch', 1, -890, -3600, 78, .16, 3], ['gesture', 15, 602, 659, 89, .138],
    ['ring', 28, 1318, 1318, 123, .099], ['touch', 32, -4700, -3400, 26, .09]],
  close: [['touch', 0, -2800, -420, 85, .145], ['gesture', 1, 998, 890, 61, .085], ['kick', 13, 330, 103, 106, .29],
    ['touch', 27, 0, 0, 10, .14]],
  switch: [['kick', 0, 172, 62, 246, .43], ['gesture', 0, -340, -4300, 192, .225, 36], ['touch', 8, -1220, -5700, 187, .10, 46],
    ['gesture', 64, 659, 659, 171, .13], ['ring', 67, 1976, 1976, 95, .05], ['gesture', 68, -4400, -420, 196, .122],
    ['gesture', 96, 988, 988, 195, .105], ['ring', 148, 1318, 1318, 140, .053]],
  pin: [['kick', 0, 465, 132, 94, .33], ['touch', 0, -3600, -1580, 25, .19], ['gesture', 4, 880, 880, 134, .21],
    ['touch', 28, 0, 0, 13, .12], ['gesture', 29, 1320, 1320, 165, .18], ['ring', 35, 2640, 2640, 163, .063]],
  complete: [['kick', 0, 246, 85, 239, .36], ['touch', 1, -2850, -1270, 61, .19], ['gesture', 0, 440, 440, 276, .20],
    ['gesture', 23, -330, -3490, 320, .12, 97], ['gesture', 53, 659, 659, 262, .204], ['gesture', 114, 988, 988, 333, .16],
    ['touch', 115, -5000, -930, 222, .088], ['ring', 121, 1976, 1976, 229, .065], ['gesture', 190, 1318, 1318, 325, .103],
    ['ring', 237, 2637, 2637, 200, .034], ['ring', 274, 988, 988, 304, .046]],
};

// Linear percentages. Dry carries kick, gesture and the ticket status tone.
// Surfaces and the separate noise burst follow by delay ms. The approved
// mix bypasses channel inserts, including sample-rate and bit reduction.
const mixes = {
  tick:     {dry:85,  wet:105, delay:1,  touch:66, glass:62},
  press:    {dry:100, wet:100, delay:5,  kick:40, touch:66, ring:48, glass:80},
  // Hover keeps the note's friction and pitch balance with a shorter,
  // lighter glass contact and no impact, sheet movement or added hiss.
  leaf:     {dry:45,  wet:67,  delay:4,  gesture:40, touch:86, ring:22, glass:48, transpose:-4},
  note:     {dry:45,  wet:67,  delay:13, kick:13, gesture:40, touch:86, ring:28, glass:69, paper:4, transpose:0},
  scan:     {dry:55,  wet:100, delay:3,  kick:60, tone:21, touch:76, ring:28, glass:12,
    mechanical:43, digital:10, noise:14, noiseMs:33, transpose:-4},
  ticket:   {dry:30,  wet:100, delay:4,  kick:62, tone:39, touch:75, ring:36, glass:20,
    mechanical:65, digital:23, noise:14, noiseMs:98, transpose:0},
  open:     {dry:92,  wet:108, delay:5,  kick:53, touch:88, ring:72, glass:56},
  close:    {dry:94,  wet:100, delay:4,  kick:65, touch:77, glass:42, mechanical:19},
  switch:   {dry:100, wet:98,  delay:9,  kick:67, touch:74, ring:48, glass:38},
  pin:      {dry:90,  wet:110, delay:5,  kick:67, touch:72, ring:52, glass:26, mechanical:62},
  complete: {dry:100, wet:93,  delay:12, kick:74, touch:65, ring:89, glass:29},
};

const surfaces = ['touch', 'ring', ...materials.map(([key]) => key), 'noise'];
export const isNoteCue = name => name === 'note' || name === 'leaf';
// The longer paper cues averaged about 3 dB below their ticket counterparts.
// Trim after matching and compression to keep the mix and envelope intact.
const noteGain = 10 ** (3 / 20);

// Render the original reference and its individual tracks in a single pass.
function renderParts(name, hover, ratio) {
  const parts = voices[name];
  const note = isNoteCue(name);
  const end = ([, start, , , duration]) => frames(start + duration);
  const reference = new Float32Array(Math.max(...parts.map(end)));
  const tracks = {};
  let seed = 137;
  for (const [role, start, from, to, duration, level, attack = 1.2] of parts) {
    // A delayed hover must not carry the silence at the end of another track.
    const track = tracks[role] ??= new Float32Array(hover
      ? Math.max(...parts.filter(([key]) => key === role).map(end)) : reference.length);
    const offset = frames(start);
    const count = frames(duration);
    const rise = attack / duration;
    // Move note tones together, leaving paper friction and impact intact.
    // Tickets keep their fixed mechanical partials around the carrier.
    const tuned = ratio !== 1 && (note ? role === 'gesture' || role === 'ring'
      : role === 'tone' || (role === 'ring' && (to === 1244 || to === 1866)));
    let phase = 0, real = 0, imag = 0;
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const envelope = t < rise ? t / rise : ((1 - t) / (1 - rise)) ** 3;
      let wave;
      if (from > 0) {
        phase += 2 * Math.PI / sampleRate * (to + (from - to) * (1 - t) ** 7);
        wave = Math.sin(phase);
      } else {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        wave = seed / 2147483648 - 1;
        if (from < 0) {
          const angle = 2 * Math.PI / sampleRate * (from + (to - from) * t);
          const c = .94 * Math.cos(angle), s = .94 * Math.sin(angle);
          const next = real * c - imag * s + .42 * wave;
          imag = real * s + imag * c;
          real = wave = next;
        }
      }
      const sample = level * envelope * wave;
      reference[offset + i] += sample;
      track[offset + i] += tuned ? level * envelope * Math.sin(phase * ratio) : sample;
    }
  }
  return {reference, tracks};
}

function energy(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return sum;
}

function addMaterials(name, hover, reference, tracks, ratio) {
  const strength = Math.sqrt(energy(reference));
  for (const [key, synthesize, level] of materials) {
    if (!mixes[name][key]) continue;
    const data = synthesize(name, hover, ratio);
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    const scale = Math.min((hover ? .21 : .55) / peak, strength * level / Math.sqrt(energy(data)));
    for (let i = 0; i < data.length; i++) data[i] *= scale;
    tracks[key] = data;
  }
}

function filter(samples, b0, b1, b2, a1, a2) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = x * b0 + x1 * b1 + x2 * b2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    samples[i] = y;
  }
}

// The mixer's K-weighting measurement: high shelf then high pass on a
// scratch copy. Include the full tail of short cues and filter decay.
export function weightedEnergy(pcm) {
  const data = new Float64Array(Math.max(frames(400), pcm.length + frames(60)));
  data.set(pcm);
  const k = Math.tan(Math.PI * 1681.974450955533 / sampleRate);
  const q = .7071752369554196;
  const high = 10 ** (3.999843853973347 / 20);
  const mid = high ** .4996667741545416;
  const d = 1 + k / q + k * k;
  filter(data, (high + mid * k / q + k * k) / d, 2 * (k * k - high) / d, (high - mid * k / q + k * k) / d,
    2 * (k * k - 1) / d, (1 - k / q + k * k) / d);
  const h = Math.tan(Math.PI * 38.13547087602444 / sampleRate);
  const r = h / .5003270373238773;
  const s = 1 + r + h * h;
  filter(data, 1, -2, 1, 2 * (h * h - 1) / s, (1 - r + h * h) / s);
  return energy(data);
}

// Short, repeatable surface hiss. The envelope reaches zero before the
// end of the cue, with no noise source running between interactions.
function whiteNoise(ms, referencePower) {
  let seed = 18403;
  const noise = new Float32Array(frames(ms));
  const attack = frames(1.5);
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const decay = (1 - i / (noise.length - 1)) ** 2.2;
    noise[i] = (seed / 2147483648 - 1) * Math.min(1, i / attack) * decay;
  }
  const gain = Math.sqrt(referencePower / weightedEnergy(noise));
  for (let i = 0; i < noise.length; i++) noise[i] *= gain;
  return noise;
}

// Both groups anchor blue at 622 Hz. Notes keep the theme intervals at
// 100%, tickets widen them to 140%. Hover starts one octave above click.
function pitchRatio(name, steps) {
  const {transpose} = mixes[name];
  if (transpose == null) return 1;
  const interval = isNoteCue(name)
    ? steps + 12 * Math.log2(622 / 880)
    : steps * 140 / 100;
  return 2 ** ((interval + transpose) / 12);
}

// Retune only the gesture and its upper partial. All three voices share
// the open cue's impact, contact, glass and single pass through the bus.
function harmonize(track, chord, ring) {
  const offset = frames(ring ? 28 : 15);
  const count = frames(ring ? 123 : 134);
  const rise = frames(ring ? 3 : 4);
  const harmonic = ring ? 2 : 1;
  const data = new Float32Array(track.length);
  let phase = 0;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const envelope = Math.min(1, i / rise) * (1 - t) ** (ring ? 2.4 : 1.65);
    const glide = ring ? 0 : .26 * (602 / 659 - 1) * (1 - t) ** 7;
    phase += 2 * Math.PI / sampleRate * (1 + glide);
    let sum = 0;
    for (const {hz, weight} of chord) sum += weight * Math.sin(phase * hz * harmonic);
    data[offset + i] = envelope * sum;
  }
  const gain = (ring ? .78 : 1) * Math.sqrt(energy(track) / energy(data));
  for (let i = 0; i < data.length; i++) track[i] = data[i] * gain;
}

export function mixCue(name, steps = 0, chord = null) {
  const mix = mixes[name];
  const hover = ['tick', 'scan', 'leaf'].includes(name);
  const ratio = pitchRatio(name, steps);
  const {reference, tracks} = renderParts(name, hover, ratio);
  const referencePower = weightedEnergy(reference);
  addMaterials(name, hover, reference, tracks, ratio);
  if (chord) {
    harmonize(tracks.gesture, chord, false);
    harmonize(tracks.ring, chord, true);
  }
  if (mix.noise) tracks.noise = whiteNoise(mix.noiseMs, referencePower);
  const offset = frames(mix.delay);
  const length = Math.max(reference.length, ...surfaces.map(key => offset + (tracks[key]?.length ?? 0)));

  function bus(keys, level, start) {
    const out = new Float32Array(length);
    for (const key of keys) {
      const track = tracks[key];
      if (!track) continue;
      const gain = (key === 'noise' ? 100 : level) * (mix[key] ?? 100) / 10000;
      for (let i = 0; i < track.length; i++) out[start + i] += track[i] * gain;
    }
    return out;
  }
  const pcm = bus(['kick', 'gesture', 'tone'], mix.dry, 0);
  const wet = bus(surfaces, mix.wet, offset);
  for (let i = 0; i < length; i++) pcm[i] += wet[i];
  const power = weightedEnergy(pcm);
  if (power > 0) {
    const gain = Math.sqrt(referencePower / power);
    for (let i = 0; i < length; i++) pcm[i] *= gain;
  }
  return pcm;
}

function lowPass(samples, hz) {
  const angle = 2 * Math.PI * hz / sampleRate;
  const cos = Math.cos(angle), alpha = Math.sin(angle) / Math.SQRT2;
  const b = (1 - cos) / (2 * (1 + alpha));
  const a1 = -2 * cos / (1 + alpha), a2 = (1 - alpha) / (1 + alpha);
  filter(samples, b, 2 * b, b, a1, a2);
}

// Phase-aligned 305 Hz crossover. Both upper bands pass through at unity,
// so the only correction needed is the difference on the low band.
function lowBand(pcm) {
  const bass = new Float64Array(pcm.length + frames(32));
  bass.set(pcm);
  lowPass(bass, 305);
  lowPass(bass.reverse(), 305);
  return bass.reverse().subarray(0, pcm.length);
}

function compressBass(bass) {
  const ahead = frames(1.5);
  const attack = 1 - Math.exp(-1000 / (sampleRate * 4.2));
  const release = 1 - Math.exp(-1000 / (sampleRate * 48));
  const decay = Math.exp(-1000 / (sampleRate * 4));
  const compressed = new Float64Array(bass.length);
  let peak = 0, reduction = 0;
  for (let i = -ahead; i < bass.length; i++) {
    peak = Math.max(peak * decay, Math.abs(bass[i + ahead] ?? 0));
    // -24 dB threshold, 6 dB soft knee, 5.5:1 ratio, 4 dB maximum cut.
    const over = 20 * Math.log10(Math.max(1e-9, peak)) + 24;
    const knee = over <= -3 ? 0 : over >= 3 ? over : (over + 3) ** 2 / 12;
    const target = Math.min(4, (1 - 1 / 5.5) * knee);
    reduction += (target - reduction) * (target > reduction ? attack : release);
    if (i >= 0) compressed[i] = bass[i] * 10 ** (-reduction / 20);
  }
  return compressed;
}

// For gray notes keep only the touch track, the paper grain and a small
// leading impact on click. Both variants stop before any pitched tail.
function mixContact(name, referencePower) {
  const hover = name === 'leaf';
  const {tracks: {touch, kick}} = renderParts(name, hover, 1);
  const {wet, dry, touch: level} = mixes[name];
  const grain = paperContact(hover);
  const delay = frames(hover ? 1 : 6);
  const pcm = new Float32Array(delay + grain.length);
  const blend = hover ? .56 : .70;
  const scale = Math.sqrt(weightedEnergy(touch) / weightedEnergy(grain));
  const release = frames(hover ? 8 : 32);
  for (let i = 0; i < pcm.length; i++) {
    const t = i - delay;
    const rub = t < 0 ? 0 : ((1 - blend) * touch[t] + blend * grain[t] * scale) * (wet * level / 10000);
    const body = hover ? 0 : kick[i] * (dry * 8 / 10000) * Math.exp(-i / frames(30));
    pcm[i] = (rub + body) * Math.min(1, (pcm.length - i - 1) / release);
  }
  lowPass(pcm, hover ? 4800 : 3900);
  // Reproduce the listening board's compressor input before final RMS matching.
  const gain = Math.sqrt(referencePower / weightedEnergy(pcm)) / noteGain;
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  return pcm;
}

function output(pcm, gain, contact = false) {
  const bass = lowBand(pcm);
  const compressed = compressBass(bass);
  const rise = frames(.55), fall = frames(2);
  for (let i = 0; i < pcm.length; i++) {
    const fade = Math.min(1, i / rise, (pcm.length - i - 1) / fall);
    pcm[i] = contact ? gain * fade * (pcm[i] + compressed[i] - bass[i])
      : gain * (pcm[i] + fade * (compressed[i] - bass[i]));
  }
  return pcm;
}

const rms = pcm => Math.sqrt(energy(pcm) / pcm.length);

function matchRms(pcm, target) {
  const gain = target / rms(pcm);
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  return pcm;
}

let openRms;
export function renderEdge(chord) {
  if (!chord) return renderCue('open');
  openRms ??= rms(renderCue('open'));
  const voices = chord.map(([steps, weight]) => ({hz:622 * 2 ** (steps / 12), weight}));
  return matchRms(output(mixCue('open', 0, voices), 1), openRms);
}

// Reuse the two measurements across pitch and theme changes.
const noteLevels = new Map();

// Zero semitones is blue. A null pitch requests the gray contact variant.
// Match each processed note to its own action's blue RMS, including the tail.
export function renderCue(name, steps = 0) {
  if (!isNoteCue(name)) return output(mixCue(name, steps), 1);
  if (steps === 0 || !noteLevels.has(name)) {
    const blue = output(mixCue(name), noteGain);
    noteLevels.set(name, {rms:rms(blue), power:weightedEnergy(blue)});
    if (steps === 0) return blue;
  }
  const target = noteLevels.get(name);
  const pcm = steps === null ? output(mixContact(name, target.power), noteGain, true)
    : output(mixCue(name, steps), noteGain);
  return matchRms(pcm, target.rms);
}
