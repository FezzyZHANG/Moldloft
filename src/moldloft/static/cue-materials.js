// Surface sounds for the workbench. Times in ms, frequencies in Hz.
export const sampleRate = 32000;
const tau = 2 * Math.PI;
export const frames = ms => Math.round(ms * (sampleRate / 1000));

// Each surface owns its noise sequence. Omitting another layer or playing
// cues in a different order must not change the sound of a contact.
function instrument(duration, seed) {
  const data = new Float32Array(frames(duration));
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function add(at, length, attack, decay, level, wave) {
    const start = frames(at);
    const count = Math.min(frames(length), data.length - start);
    const fade = Math.min(count * .28, frames(6));
    for (let i = 0; i < count; i++) {
      const t = i / (sampleRate / 1000);
      const ramp = Math.min(1, t / attack, (count - 1 - i) / fade);
      data[start + i] += level * ramp * Math.exp(-t / decay) * wave(t, i / (count - 1));
    }
  }

  // A damped mode of the struck surface, with a brief initial pitch slide.
  function mode(at, hz, decay, level, slide = 0, attack = .38) {
    const phase = random() * tau;
    add(at, decay * 5.3, attack, decay, level, t =>
      Math.sin(phase + tau * .001 * (hz * t + slide * 2.8 * (1 - Math.exp(-t / 2.8)))));
  }

  // Sweep a band-pass filter across a short burst of friction noise.
  function rub(at, length, from, to, q, level, attack, decay) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    add(at, length, attack, decay, level, (t, position) => {
      const noise = random() + random() + random() - 1.5;
      const angle = tau * (from + position * (to - from)) / sampleRate;
      const alpha = Math.sin(angle) / (2 * q);
      const y = (alpha * (noise - x2) + 2 * Math.cos(angle) * y1 - (1 - alpha) * y2) / (1 + alpha);
      x2 = x1;
      x1 = noise;
      y2 = y1;
      y1 = y;
      return y;
    });
  }
  return {data, random, add, mode, rub};
}

function glass(name, hover) {
  if (hover) {
    const {data, mode, rub} = instrument(name === 'tick' ? 28 : 36, 312);
    rub(0, 9, 5300, 2600, .84, .53, .86, 2.1);
    mode(.45, 1558, 6.1, .53, 18, .98);
    mode(.64, 1573, 5.9, .28, 12, 1.2);
    mode(.26, 2847, 4.6, .30, 24, .79);
    mode(.14, 4034, 3, .17, 46, .73);
    return data;
  }
  if (name === 'open' || name === 'close') {
    const open = name === 'open';
    const {data, mode, rub} = instrument(open ? 142 : 94, 312);
    if (open) rub(0, 64, 1090, 4470, 1.1, .48, 11, 23);
    else rub(0, 35, 3940, 800, 1.1, .48, 3, 11);
    for (const [hz, decay, level] of [[862, 13, .24], [1558, 25, .51], [1573, 18, .28],
      [2847, 17, .29], [4034, 11, .13]]) {
      if (open) mode(4, hz * 1.02, decay, level, hz * -.045, 7);
      else mode(1, hz * .91, decay * .53, level, hz * .045, 1.6);
    }
    return data;
  }
  if (name === 'switch') {
    // Follow the sweep without striking the glass again.
    const {data, mode, rub} = instrument(262, 981);
    rub(2, 153, 830, 3250, 2.2, .64, 58, 94);
    rub(36, 154, 1520, 5690, 3.4, .32, 55, 76);
    rub(71, 173, 4130, 980, 1.65, .52, 41, 67);
    mode(44, 1558, 48, .14, -36, 33);
    mode(81, 1573, 35, .12, 25, 21);
    mode(123, 2847, 26, .051, 0, 18);
    return data;
  }
  if (name === 'complete') {
    const {data, mode, rub} = instrument(491, 347);
    rub(24, 290, 1750, 4850, 2.4, .24, 95, 112);
    rub(131, 275, 5410, 2140, 1.5, .12, 63, 87);
    mode(107, 1976, 53, .24, 0, 26);
    mode(111, 1981, 46, .10, 0, 32);
    mode(177, 1318, 58, .14, 0, 38);
    mode(205, 2637, 46, .18, 0, 28);
    mode(209, 2643, 39, .081, 0, 24);
    return data;
  }

  const {data, mode, rub} = instrument(name === 'pin' ? 135 : 196, 312);
  const damping = name === 'pin' ? .65 : 1;
  rub(0, 5, 5800, 1900, .84, .85, .19, 1.18);
  for (const [hz, decay, level] of [[862, 12, .26], [1558, 36, .69], [1573, 28, .29],
    [2847, 24, .45], [4034, 17, .29], [5693, 12, .17], [8070, 6, .13]]) {
    mode(.22, hz, decay * damping, level, hz * .009, .55);
  }
  mode(1.5 * damping, 1155, 10 * damping, .22, 0, .8);
  return data;
}

// Friction at the fingertip for a muted note. Short grains follow the
// pressure envelope without the flex or release of a turning sheet.
export function paperContact(hover) {
  const {data, random, rub} = instrument(hover ? 43 : 120, 932455);
  const count = hover ? 52 : 117;
  const span = hover ? 34 : 106;
  rub(0, span, 1880, 2950, .74, .47, hover ? 4 : 8, hover ? 10 : 29);
  rub(1, span, 780, 1140, 1.12, .55, 3.5, hover ? 8 : 18);
  for (let i = 0; i < count; i++) {
    const p = random() ** 1.45;
    const hz = 1400 + 5870 * random();
    const length = 1 + random() * 4.2;
    const level = (.05 + random() ** 2) * Math.sin(Math.PI * p) ** .55 * Math.exp(-p * 1.9);
    rub(p * span, length, hz, hz * (.55 + random() * .4), .75 + random() * 1.8, level, .25, length * .38);
  }
  return data;
}

function paper(name, hover) {
  const {data, random, rub, mode} = instrument(hover ? 57 : 276, 932455);
  function fibres(at, duration, count, level) {
    for (let i = 0; i < count; i++) {
      const position = random(), length = 1.2 + random() * 5.2;
      const gain = level * (.1 + random() ** 2) * (.2 + .8 * Math.sin(Math.PI * position));
      const hz = 1800 + random() * 7200;
      rub(at + duration * position, length, hz, hz * (.52 + random() * .5),
        .75 + random() * 2, gain, .16 + random() * .5, length * .34);
    }
  }
  if (hover) {
    rub(.2, 53, 1960, 4750, .68, .52, 9, 19);
    rub(6, 52, 890, 1130, 1.4, .45, 6, 14);
    fibres(1, 49, 65, .58);
    return data;
  }

  // Keep the sheet flex well below the fingertip friction in the note mix.
  rub(0, 38, 5700, 2300, .82, .45, 3, 13);
  rub(3, 33, 720, 1640, 1.7, .52, 2, 12);
  fibres(.5, 40, 67, .61);
  rub(14, 105, 1650, 6300, .78, .57, 47, 62);
  rub(28, 118, 480, 1320, 1.6, .85, 33, 54);
  rub(43, 104, 2450, 920, 1.27, .67, 28, 47);
  fibres(18, 109, 185, .39);
  for (const [at, hz, level] of [[24, 560, .21], [56, 1120, .17], [69, 730, .26], [93, 960, .2],
    [109, 510, .28], [129, 630, .24], [162, 420, .38], [171, 610, .19], [209, 540, .1]]) {
    rub(at, 17, hz * 5.5, hz * 2, .86, level * 2.5, .55, 3);
    mode(at, hz, 3, level, hz * .25, .75);
    mode(at + .7, hz * 1.61, 2.1, level * .55, hz * .2, .42);
  }
  rub(100, 98, 5100, 1460, .82, .56, 37, 59);
  rub(104, 110, 1270, 340, 1.05, 1.1, 44, 56);
  fibres(104, 68, 112, .5);
  rub(160, 47, 920, 530, 1.05, .88, 1.5, 16);
  rub(163, 50, 3450, 1050, 1.2, .55, 2.4, 11);
  rub(193, 80, 3500, 1520, .64, .3, 9, 24);
  fibres(181, 66, 36, .18);
  return data;
}

function mechanical(name, hover) {
  if (hover) {
    const {data, mode, rub} = instrument(29, 2244);
    rub(0, 8, 5100, 2200, .88, .96, .76, 2.8);
    rub(3, 14, 970, 2130, 2.8, .46, 4, 5);
    mode(.35, 1193, 4, .35, 40, .67);
    mode(1.2, 2380, 4.7, .15, 31, .62);
    return data;
  }
  if (name === 'pin' || name === 'close') {
    const locking = name === 'pin';
    const {data, mode, rub} = instrument(locking ? 106 : 66, 1931);
    const at = locking ? 23 : 22;
    rub(1, at, locking ? 1020 : 2120, locking ? 3150 : 820, 2.2, .42, at * .57, 19);
    rub(at, 10, 4640, 1190, .87, 1.3, .24, 2.2);
    rub(at + .7, 14, 1630, 640, 1.5, .89, .3, 3.3);
    mode(at, locking ? 571 : 427, 5.4, .61, 81, .32);
    mode(at + .4, locking ? 1320 : 988, locking ? 10 : 4, .39, 24, .37);
    mode(at + .6, locking ? 2638 : 2060, locking ? 12 : 3.4, .14, 8, .31);
    if (locking) rub(at + 5.5, 7, 3740, 850, 1.4, .38, .25, 1.6);
    return data;
  }
  const {data, mode, rub} = instrument(118, 2244);
  for (const [at, pitch, gain] of [[0, 1, 1], [5, .95, .22], [27, .71, 1.24], [31, 1.25, .37], [48, 1.06, .19]]) {
    rub(at, 9, 7400, 1800, 1, 1.85 * gain, .15, 1.7);
    rub(at + .35, 17, 2010, 630, 1.35, gain * 1.37, .6, 3.6);
    for (const [hz, decay, level] of [[515, 4, .52], [1193, 3, .34], [2380, 7, .25], [4344, 4, .16]]) {
      mode(at + .15, hz * pitch, decay, level * gain, 95, .2);
    }
  }
  rub(4, 22, 940, 3420, 3, .36, 7, 20);
  mode(28, 3090, 15, .079, 75, .4);
  mode(28, 3150, 12, .065, 0, .4);
  return data;
}

function digital(name, hover, ratio) {
  const {data, add, rub} = instrument(hover ? 46 : 112, 1144);
  if (hover) {
    add(3, 10, 1.3, 7, .55, t => Math.sin(t * tau * 1.244 * ratio) + .16 * Math.sin(t * tau * 3.732 * ratio));
    add(15, 7, 1, 4.8, .20, t => Math.sin(t * tau * 1.866 * ratio));
    return data;
  }
  for (const [at, ms, hz, level] of [[11, 5, 2110, .45], [21, 3, 2110, .26], [39, 13, 1244, .73],
    [55, 6, 1866, .4], [69, 19, 1244, .32]]) {
    add(at, ms, .43, ms * .76, level, (t, position) => {
      // The initial 2110 Hz ticks belong to the latch, not the pitched tail.
      const phase = t * tau * hz / 1000 * (hz === 2110 ? 1 : ratio);
      const wave = Math.sin(phase + .36 * Math.sin(phase * 2.2)) + .28 * Math.sin(3 * phase) + .12 * Math.sin(5 * phase);
      return (Math.round(wave * 13) / 13) * Math.min(1, (1 - position) * 4);
    });
    rub(at, 2.3, 6600, 3900, 1.1, .22, .25, .85);
  }
  return data;
}

// The third field sets the relative amplitude of each material before
// applying the individual cue's faders.
export const materials = [
  ['glass', glass, .57], ['paper', paper, .92], ['mechanical', mechanical, .68], ['digital', digital, .43],
];
