// Short, original earcons. A partial is [onset ms, start Hz, end Hz,
// duration ms, level, attack ms]. A negative pitch sweeps a narrow band
// of noise, zero gives an unpitched click. Cursor sounds hint at a press.
const voices = {
  tick: [[0, 0, 0, 8, .09], [0, 535, 382, 24, .105], [1, -4100, -1900, 22, .062]],
  scan: [[0, -4400, -1300, 23, .10], [0, 240, 166, 39, .14],
    [3, 1250, 1244, 45, .074], [9, 3280, 3280, 28, .03]],
  leaf: [[0, -2500, -4650, 43, .075, 5], [2, 1760, 1760, 58, .066], [11, 2637, 2637, 44, .048]],
  press: [[0, 380, 115, 69, .34], [0, 0, 0, 9, .19], [3, -3200, -840, 36, .15],
    [11, 1570, 1550, 40, .073], [16, 254, 180, 36, .10]],
  ticket: [[0, 312, 94, 132, .44], [0, 0, 0, 16, .20], [1, -2650, -500, 58, .22],
    [12, 239, 188, 80, .14], [30, -4600, -1560, 37, .19], [32, 624, 622, 112, .17],
    [33, 1866, 1866, 97, .088], [37, 2860, 2860, 65, .04], [82, 1244, 1244, 146, .046]],
  note: [[0, -840, -4800, 102, .14, 10], [15, -4200, -1150, 130, .068, 12],
    [0, 360, 151, 106, .22], [6, 880, 880, 206, .17], [10, 2695, 2695, 132, .079],
    [38, 1318, 1318, 222, .146], [42, 3954, 3954, 97, .037], [112, 1760, 1760, 202, .042]],
  open: [[0, 320, 148, 79, .23], [1, -890, -3600, 78, .16, 3], [15, 602, 659, 89, .138],
    [28, 1318, 1318, 123, .099], [32, -4700, -3400, 26, .09]],
  close: [[0, -2800, -420, 85, .145], [1, 998, 890, 61, .085], [13, 330, 103, 106, .29],
    [27, 0, 0, 10, .14]],
  switch: [[0, 172, 62, 246, .43], [0, -340, -4300, 192, .225, 36], [8, -1220, -5700, 187, .10, 46],
    [64, 659, 659, 171, .13], [67, 1976, 1976, 95, .05], [68, -4400, -420, 196, .122],
    [96, 988, 988, 195, .105], [148, 1318, 1318, 140, .053]],
  pin: [[0, 465, 132, 94, .33], [0, -3600, -1580, 25, .19], [4, 880, 880, 134, .21],
    [28, 0, 0, 13, .12], [29, 1320, 1320, 165, .18], [35, 2640, 2640, 163, .063]],
  complete: [[0, 246, 85, 239, .36], [1, -2850, -1270, 61, .19], [0, 440, 440, 276, .20],
    [23, -330, -3490, 320, .12, 97], [53, 659, 659, 262, .204], [114, 988, 988, 333, .16],
    [115, -5000, -930, 222, .088], [121, 1976, 1976, 229, .065], [190, 1318, 1318, 325, .103],
    [237, 2637, 2637, 200, .034], [274, 988, 988, 304, .046]],
};

// Render once per cue independent of output hardware. A damped resonator
// colors the noise. Both ends of every partial ramp to zero to avoid clicks.
export const sampleRate = 32000;
export function renderCue(name) {
  const parts = voices[name];
  const length = Math.max(...parts.map(([start, , , duration]) => start + duration));
  const pcm = new Float32Array(length * sampleRate / 1000);
  let seed = 137;
  for (const [start, from, to, duration, level, attack = 1.2] of parts) {
    const offset = start * sampleRate / 1000;
    const count = duration * sampleRate / 1000;
    const rise = attack / duration;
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
      pcm[offset + i] += level * envelope * wave;
    }
  }
  return pcm;
}
