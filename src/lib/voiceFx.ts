// Effecten voor stem: de-esser, gate/expander en ruisonderdrukking (spectrale aftrek met
// een geleerd ruisprofiel). Dezelfde rekensom als engine/src/fx/voice.rs, regel voor
// regel, in f64 en monster voor monster, als AudioWorklet voor de mixer en de export.
// De worklet rekent altijd stereo: een mono ingang wordt links en rechts gelijk (de motor
// doet hetzelfde). Zelf geschreven, zie THIRD-PARTY-LICENSES.md.

import { TUNE_NODE, TUNE_SOURCE } from "./tuneFx";
import { MOD_NODES, MOD_SOURCE } from "./modFx";
import { SAT_NODES, SAT_SOURCE } from "./satFx";
import { MB_NODES, MB_SOURCE } from "./mbFx";
import { AMP_NODES, AMP_SOURCE } from "./ampFx";
/** Effecten met een eigen worklet (stem, toonhoogte en modulatie): dezelfde weg in effects.ts. */
export const VOICE_NODES = { deesser: "omd-deesser", gate: "omd-gate", denoise: "omd-denoise", tune: TUNE_NODE, ...MOD_NODES, ...SAT_NODES, ...MB_NODES, ...AMP_NODES } as const;
export type VoiceType = keyof typeof VOICE_NODES;
export const isVoice = (t: string): t is VoiceType => t in VOICE_NODES;

/** Frame, stap en aantal bins van de ruisonderdrukking (gelijk aan voice.rs). */
export const FRAME = 1024;
export const HOP = 256;
export const BINS = FRAME / 2 + 1;

// Gedeeld door de worklet en `learnProfile` hieronder (de worklet krijgt hem als tekst).
const COMMON = `
const FRAME = ${FRAME}, HOP = ${HOP}, BINS = ${BINS}, OVER = 2.0, DEESS_RATIO = 4.0;
const dbOf = (x) => 20 * Math.log10(Math.max(x, 1e-12));
const undb = (d) => Math.pow(10, d / 20);
const coef = (ms, sr) => Math.exp(-1 / (Math.max(ms, 0.01) * 0.001 * sr));
class Fft {
  constructor() {
    const n = FRAME, bits = Math.log2(n);
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      this.cos[k] = Math.cos(2 * Math.PI * k / n);
      this.sin[k] = Math.sin(2 * Math.PI * k / n);
    }
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
  }
  run(re, im, inverse) {
    const n = FRAME;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sign = inverse ? 1 : -1;
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step], wi = sign * this.sin[k * step];
          const a = start + k, b = start + k + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }
}
const windowOf = () => {
  const w = new Float64Array(FRAME);
  for (let n = 0; n < FRAME; n++) w[n] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * n / FRAME));
  return w;
};
`;

const SOURCE = `
${COMMON}
const pv = (a, i) => (a.length > 1 ? a[i] : a[0]);
const chans = (inputs) => {
  const x = inputs[0];
  if (!x || x.length === 0) return null;
  return [x[0], x.length > 1 ? x[1] : x[0]];
};

class DeEsser extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "freq", defaultValue: 5500, minValue: 20, maxValue: 24000, automationRate: "a-rate" },
      { name: "threshold", defaultValue: -28, minValue: -120, maxValue: 0, automationRate: "a-rate" },
      { name: "range", defaultValue: 8, minValue: 0, maxValue: 60, automationRate: "a-rate" },
    ];
  }
  constructor() {
    super();
    this.sr = sampleRate;
    this.f = NaN;
    this.c = [0, 0, 0, 0, 0];
    this.h = [[0, 0, 0, 0], [0, 0, 0, 0]];
    this.env = 0;
    this.att = coef(0.5, this.sr);
    this.rel = coef(60, this.sr);
  }
  set(freq) {
    const f = Math.min(Math.max(freq, 20), 0.45 * this.sr);
    const w = 2 * Math.PI * f / this.sr;
    const s = Math.sin(w), c = Math.cos(w);
    const alpha = s / (2 * Math.SQRT1_2);
    const a0 = 1 + alpha;
    this.c = [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - alpha) / a0];
  }
  hp(ch, x) {
    const [b0, b1, b2, a1, a2] = this.c, h = this.h[ch];
    const y = b0 * x + b1 * h[0] + b2 * h[1] - a1 * h[2] - a2 * h[3];
    h[1] = h[0]; h[0] = x; h[3] = h[2]; h[2] = y;
    return y;
  }
  process(inputs, outputs, params) {
    const out = outputs[0], n = out[0].length, x = chans(inputs);
    for (let i = 0; i < n; i++) {
      const l = x ? x[0][i] : 0, r = x ? x[1][i] : 0;
      const freq = pv(params.freq, i), thr = pv(params.threshold, i), range = pv(params.range, i);
      if (freq !== this.f) { this.f = freq; this.set(freq); }
      const hl = this.hp(0, l), hr = this.hp(1, r);
      const lvl = Math.max(Math.abs(hl), Math.abs(hr));
      const k = lvl > this.env ? this.att : this.rel;
      this.env = k * this.env + (1 - k) * lvl;
      const over = dbOf(this.env) - thr;
      const g = over > 0 ? undb(Math.max(-over * (1 - 1 / DEESS_RATIO), -range)) : 1;
      out[0][i] = l * g;
      out[1][i] = r * g;
    }
    return true;
  }
}

class Gate extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "threshold", defaultValue: -45, minValue: -120, maxValue: 0, automationRate: "a-rate" },
      { name: "range", defaultValue: 20, minValue: 0, maxValue: 120, automationRate: "a-rate" },
      { name: "ratio", defaultValue: 3, minValue: 1, maxValue: 100, automationRate: "a-rate" },
      { name: "attack", defaultValue: 2, minValue: 0, maxValue: 1000, automationRate: "a-rate" },
      { name: "release", defaultValue: 120, minValue: 0, maxValue: 10000, automationRate: "a-rate" },
    ];
  }
  constructor() {
    super();
    this.sr = sampleRate;
    this.env = 0;
    this.g = 1;
    this.fall = coef(10, this.sr);
    this.last = [NaN, NaN];
    this.att = 0;
    this.rel = 0;
  }
  process(inputs, outputs, params) {
    const out = outputs[0], n = out[0].length, x = chans(inputs);
    for (let i = 0; i < n; i++) {
      const l = x ? x[0][i] : 0, r = x ? x[1][i] : 0;
      const thr = pv(params.threshold, i), range = pv(params.range, i), ratio = pv(params.ratio, i);
      const attack = pv(params.attack, i), release = pv(params.release, i);
      if (attack !== this.last[0] || release !== this.last[1]) {
        this.last = [attack, release];
        this.att = coef(attack, this.sr);
        this.rel = coef(release, this.sr);
      }
      const a = Math.max(Math.abs(l), Math.abs(r));
      this.env = a > this.env ? a : this.fall * this.env + (1 - this.fall) * a;
      const under = dbOf(this.env) - thr;
      const target = under >= 0 ? 1 : undb(Math.max(under * (ratio - 1), -range));
      const k = target > this.g ? this.att : this.rel;
      this.g = k * this.g + (1 - k) * target;
      out[0][i] = l * this.g;
      out[1][i] = r * this.g;
    }
    return true;
  }
}

class Denoise extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "reduce", defaultValue: 12, minValue: 0, maxValue: 120, automationRate: "a-rate" }];
  }
  constructor(opts) {
    super();
    const p = opts?.processorOptions?.profile;
    this.on = Array.isArray(p) && p.length === BINS && p.every((v) => Number.isFinite(v));
    if (!this.on) return;
    this.fft = new Fft();
    this.w = windowOf();
    this.noise = Float64Array.from(p, (v) => Math.max(v, 0) * OVER);
    this.input = [new Float64Array(FRAME), new Float64Array(FRAME)];
    this.out = [new Float64Array(FRAME), new Float64Array(FRAME)];
    this.prev = [new Float64Array(BINS).fill(1), new Float64Array(BINS).fill(1)];
    this.re = new Float64Array(FRAME);
    this.im = new Float64Array(FRAME);
    this.pos = 0;
    this.count = 0;
  }
  frame(c, floor) {
    const start = this.pos, re = this.re, im = this.im, inp = this.input[c], w = this.w;
    for (let n = 0; n < FRAME; n++) {
      re[n] = inp[(start + n) % FRAME] * w[n];
      im[n] = 0;
    }
    this.fft.run(re, im, false);
    const prev = this.prev[c];
    for (let k = 0; k < BINS; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      let g = Math.max(1 - this.noise[k] / Math.max(mag, 1e-20), floor);
      const p = prev[k];
      g = g >= p ? g : 0.5 * p + 0.5 * g;
      prev[k] = g;
      re[k] *= g;
      im[k] *= g;
      if (k > 0 && k < FRAME / 2) {
        re[FRAME - k] *= g;
        im[FRAME - k] *= g;
      }
    }
    this.fft.run(re, im, true);
    const scale = 0.5 / FRAME, o = this.out[c];
    for (let n = 0; n < FRAME; n++) o[(start + n) % FRAME] += re[n] * w[n] * scale;
  }
  process(inputs, outputs, params) {
    const out = outputs[0], n = out[0].length, x = chans(inputs);
    if (!this.on) {
      for (let i = 0; i < n; i++) {
        out[0][i] = x ? x[0][i] : 0;
        out[1][i] = x ? x[1][i] : 0;
      }
      return true;
    }
    for (let i = 0; i < n; i++) {
      const p = this.pos;
      this.input[0][p] = x ? x[0][i] : 0;
      this.input[1][p] = x ? x[1][i] : 0;
      out[0][i] = this.out[0][p];
      out[1][i] = this.out[1][p];
      this.out[0][p] = 0;
      this.out[1][p] = 0;
      this.pos = (p + 1) % FRAME;
      this.count++;
      if (this.count === HOP) {
        this.count = 0;
        const floor = undb(-Math.max(pv(params.reduce, i), 0));
        this.frame(0, floor);
        this.frame(1, floor);
      }
    }
    return true;
  }
}

registerProcessor("${VOICE_NODES.deesser}", DeEsser);
registerProcessor("${VOICE_NODES.gate}", Gate);
registerProcessor("${VOICE_NODES.denoise}", Denoise);
`;

/** De worklet-tekst (keyComp.ts laadt hem samen met de compressor in elke geluidscontext). */
export const VOICE_SOURCE = SOURCE + TUNE_SOURCE + MOD_SOURCE + SAT_SOURCE + MB_SOURCE + AMP_SOURCE;

type FftT = { run(re: Float64Array, im: Float64Array, inverse: boolean): void };
let tools: { Fft: new () => FftT; windowOf: () => Float64Array } | null = null;
function common() {
  // Dezelfde code als in de worklet, hier één keer uitgevoerd.
  tools ??= new Function(`${COMMON}; return { Fft, windowOf };`)() as typeof tools;
  return tools!;
}

/**
 * Een ruisprofiel uit een stuk stilte (`learn_profile` in voice.rs): per bin de
 * gemiddelde grootte van de frames, met hetzelfde venster en dezelfde stap als het
 * effect. Stereo wordt gemiddeld. Te kort (minder dan één frame): null.
 */
export function learnProfile(channels: Float32Array[]): number[] | null {
  const len = Math.min(...channels.map((c) => c.length));
  if (!channels.length || len < FRAME) return null;
  const { Fft, windowOf } = common();
  const fft = new Fft();
  const w = windowOf();
  const acc = new Float64Array(BINS);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  let frames = 0;
  for (let at = 0; at + FRAME <= len; at += HOP) {
    for (let n = 0; n < FRAME; n++) {
      let v = 0;
      for (const c of channels) v += c[at + n];
      re[n] = (v / channels.length) * w[n];
      im[n] = 0;
    }
    fft.run(re, im, false);
    for (let k = 0; k < BINS; k++) acc[k] += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    frames++;
  }
  // Vijf cijfers is genoeg (het project blijft klein); de motor en de export krijgen dezelfde getallen.
  return Array.from(acc, (v) => Number((v / frames).toPrecision(5)));
}

/**
 * Het stilste stuk van `seconds` waar wel geluid is (geen digitale stilte, geen gat
 * tussen regions): daar zit alleen de ruis van de kamer. [van, tot] in monsters, of null.
 */
export function quietestPart(channels: Float32Array[], sr: number, seconds = 0.5): [number, number] | null {
  const n = Math.min(...channels.map((c) => c.length));
  const len = Math.round(seconds * sr);
  const hop = Math.round(sr / 10);
  let best: [number, number] | null = null;
  let low = Infinity;
  for (let a = 0; a + len <= n; a += hop) {
    let e = 0;
    let silent = 0;
    for (const c of channels) {
      for (let i = a; i < a + len; i++) {
        e += c[i] * c[i];
        if (c[i] === 0) silent++;
      }
    }
    // Een stuk met gaten (geen region) of zonder enig geluid telt niet.
    if (silent > len * 0.01 * channels.length) continue;
    const rms = Math.sqrt(e / (len * channels.length));
    if (rms > 1e-6 && rms < low) {
      low = rms;
      best = [a, a + len];
    }
  }
  return best;
}
