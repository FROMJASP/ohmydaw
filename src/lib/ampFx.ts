// Gitaarversterker (docs/amp.md, gaten.md "Meer eigen effecten"): drie eigen karakters (Clean, Crunch, High Gain), gain,
// een toonstack (bass, mid, treble), presence, master, een uitgerekende kast (vier soorten, geen samples) en mix. Dezelfde
// rekensom als engine/src/fx/ampfx.rs, regel voor regel in f64, als AudioWorklet voor de mixer en de export (geladen met
// de stemeffecten, voiceFx.ts). Nagerekend in scripts/verify-amp.ts; motor en export gelijk in verify:parity (variant amp).
//
// Signaalweg per kanaal: hoogdoorlaat en voorbuiging (per karakter), gain, 4x oversampling rond de vervormer (dezelfde
// Kaiser-FIR als de saturatie), hoogdoorlaat van 10 Hz tegen gelijkstroom, bass, mid, treble, presence, kast, niveau van het
// karakter en master, dan mix met het droge signaal (even ver vertraagd als het oversamplen, 48 monsters).

import type { ParamSpec } from "./effects";

export const AMP_NODES = { amp: "omd-amp" } as const;
/** De karakters zoals het venster ze toont. */
export const AMP_MODELS = ["Clean", "Crunch", "High Gain"];
/** De kasten zoals het venster ze toont (0 is uit). */
export const AMP_CABS = ["Off", "1x12 Open", "2x12", "4x12 Closed"];
/** Vertraging van het oversamplen, zoals de saturatie. */
export const AMP_LATENCY = 48;

type Unit = ParamSpec["unit"];
const spec = (key: string, min: number, max: number, step: number, def: number, unit: Unit, auto?: false): ParamSpec => ({ key, min, max, step, def, unit, ...(auto === false ? { auto } : {}) });
/** De parameters op volgorde (de motor leest ze op deze plek, `PARAM_LIST` in ampfx.rs). Knoppen van 0 tot 10, 5 is vlak. */
export function ampParamSpecs(): ParamSpec[] {
  return [
    spec("model", 0, 2, 1, 1, "ampmodel", false),
    spec("gain", 0, 10, 0.1, 5, "knob"),
    spec("bass", 0, 10, 0.1, 5, "knob"),
    spec("mid", 0, 10, 0.1, 5, "knob"),
    spec("treble", 0, 10, 0.1, 5, "knob"),
    spec("presence", 0, 10, 0.1, 5, "knob"),
    spec("master", -24, 12, 0.5, 0, "dB"),
    spec("cab", 0, 3, 1, 2, "cab", false),
    spec("mix", 0, 100, 1, 100, "%"),
  ];
}
export const ampParamKeys = () => ampParamSpecs().map((p) => p.key);

/** De rekensom zelf, als tekst: de worklet, de controles en het venster gebruiken hem allemaal. */
export const AMP_CORE = `
const A_OS = 4, A_TAPS = 193, A_PHASE = 49, A_LAT = 48, A_BETA = 8, A_FC = 0.1175, A_NF = 12;
const arnd = (x) => (x < 0 ? -Math.round(-x) : Math.round(x));
// Per karakter: hoogdoorlaat (Hz), voorbuiging (Hz, dB), gain in dB bij knop 0 en het bereik tot knop 10, frequentie van
// de mid, niveau na de vervormer.
const AMP_MODEL = [
  [70, 800, 0, -6, 24, 600, 1],
  [90, 900, 4, 6, 30, 700, 0.5],
  [110, 700, 8, 20, 34, 500, 0.32],
];
// Per kast zes filters: soort (0 hoog, 1 laag, 2 piek), frequentie, dB, Q.
const AMP_CAB = [
  [],
  [[0, 80, 0, 0.707], [2, 180, 1.5, 1], [2, 1800, 3, 1.2], [2, 3800, -3, 2], [1, 5600, 0, 0.8], [1, 7500, 0, 0.7]],
  [[0, 70, 0, 0.9], [2, 120, 2.5, 1.2], [2, 450, -2.5, 1], [2, 2400, 4, 1.3], [1, 4800, 0, 0.9], [1, 6200, 0, 0.7]],
  [[0, 90, 0, 1.3], [2, 110, 4, 1.4], [2, 400, -4, 1], [2, 2200, 3, 1], [1, 4200, 0, 1], [1, 5200, 0, 0.7]],
];
// Bessel I0 als reeks, altijd 40 termen (zelfde als de saturatie en de motor).
function ampI0(x) {
  let sum = 1, term = 1;
  for (let k = 1; k <= 40; k++) { term *= (x / 2 / k) * (x / 2 / k); sum += term; }
  return sum;
}
function ampKernel() {
  const h = new Float64Array(A_TAPS);
  const mid = (A_TAPS - 1) / 2;
  const i0b = ampI0(A_BETA);
  for (let i = 0; i < A_TAPS; i++) {
    const t = i - mid;
    const sinc = t === 0 ? 2 * A_FC : Math.sin(2 * Math.PI * A_FC * t) / (Math.PI * t);
    const u = (2 * i) / (A_TAPS - 1) - 1;
    h[i] = sinc * (ampI0(A_BETA * Math.sqrt(Math.max(0, 1 - u * u))) / i0b);
  }
  return h;
}
// RBJ-biquad in c[o..o+5] (b0 b1 b2 a1 a2, gedeeld door a0). Soort 0 hoog, 1 laag, 2 piek, 3 laag schap, 4 hoog schap,
// anders doorlaten. De frequentie blijft onder 0,45 van de samplerate.
function ampBiquad(c, o, kind, f, db, q, sr) {
  if (kind > 4) { c[o] = 1; c[o + 1] = 0; c[o + 2] = 0; c[o + 3] = 0; c[o + 4] = 0; return; }
  const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
  const cs = Math.cos(w), sn = Math.sin(w);
  const al = sn / (2 * q);
  const A = Math.pow(10, db / 40);
  let b0, b1, b2, a0, a1, a2;
  if (kind === 0) { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (kind === 1) { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (kind === 2) { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  else {
    const sa = 2 * Math.sqrt(A) * al;
    if (kind === 3) {
      b0 = A * (A + 1 - (A - 1) * cs + sa); b1 = 2 * A * (A - 1 - (A + 1) * cs); b2 = A * (A + 1 - (A - 1) * cs - sa);
      a0 = A + 1 + (A - 1) * cs + sa; a1 = -2 * (A - 1 + (A + 1) * cs); a2 = A + 1 + (A - 1) * cs - sa;
    } else {
      b0 = A * (A + 1 + (A - 1) * cs + sa); b1 = -2 * A * (A - 1 + (A + 1) * cs); b2 = A * (A + 1 + (A - 1) * cs - sa);
      a0 = A + 1 - (A - 1) * cs + sa; a1 = 2 * (A - 1 - (A + 1) * cs); a2 = A + 1 - (A - 1) * cs - sa;
    }
  }
  c[o] = b0 / a0; c[o + 1] = b1 / a0; c[o + 2] = b2 / a0; c[o + 3] = a1 / a0; c[o + 4] = a2 / a0;
}
// De vervormer per karakter: buis met een kleine voorspanning, meer voorspanning, en twee trappen achter elkaar.
function ampShape(v, md) {
  if (md === 0) return Math.tanh(v + 0.1) - Math.tanh(0.1);
  if (md === 1) return Math.tanh(v + 0.3) - Math.tanh(0.3);
  const s = Math.tanh(v + 0.35) - Math.tanh(0.35);
  return Math.tanh(2.5 * s) / Math.tanh(2.5);
}
class AmpCore {
  constructor(sr) {
    this.sr = Math.max(sr, 1);
    const h = ampKernel();
    this.up = [];
    for (let k = 0; k < A_OS; k++) {
      const g = new Float64Array(A_PHASE);
      let sum = 0;
      for (let q = 0; q < A_PHASE; q++) { const i = k + A_OS * q; g[q] = i < A_TAPS ? h[i] : 0; sum += g[q]; }
      for (let q = 0; q < A_PHASE; q++) g[q] /= sum;
      this.up.push(g);
    }
    let sum = 0;
    for (let i = 0; i < A_TAPS; i++) sum += h[i];
    this.down = new Float64Array(A_TAPS);
    for (let i = 0; i < A_TAPS; i++) this.down[i] = h[i] / sum;
    // Filters: 0 hoogdoorlaat, 1 voorbuiging, 2 bass, 3 mid, 4 treble, 5 presence, 6 tot 11 de kast.
    this.c = new Float64Array(A_NF * 5);
    this.z = new Float64Array(2 * A_NF * 2);
    // Waarvoor de filters nu gerekend zijn: karakter, bass, mid, treble, presence, kast (NaN = nog niet).
    this.k = new Float64Array(6).fill(NaN);
    this.xs = [new Float64Array(A_PHASE), new Float64Array(A_PHASE)];
    this.zs = [new Float64Array(A_TAPS), new Float64Array(A_TAPS)];
    this.dry = [new Float64Array(A_LAT), new Float64Array(A_LAT)];
    this.xi = 0;
    this.zi = 0;
    this.di = 0;
    this.dc = new Float64Array(4);
    this.o = [0, 0];
  }
  reset() {
    this.z.fill(0);
    this.xs[0].fill(0); this.xs[1].fill(0);
    this.zs[0].fill(0); this.zs[1].fill(0);
    this.dry[0].fill(0); this.dry[1].fill(0);
    this.xi = 0; this.zi = 0; this.di = 0;
    this.dc.fill(0);
  }
  // Eén filter op kanaal ch (getransponeerde directe vorm II).
  f(ch, i, x) {
    const c = this.c, z = this.z, o = i * 5, s = (ch * A_NF + i) * 2;
    const y = c[o] * x + z[s];
    z[s] = c[o + 1] * x - c[o + 3] * y + z[s + 1];
    z[s + 1] = c[o + 2] * x - c[o + 4] * y;
    return y;
  }
  coefs(md, bass, mid, treble, pres, cab) {
    const k = this.k, sr = this.sr, M = AMP_MODEL[md];
    if (k[0] !== md) {
      ampBiquad(this.c, 0, 0, M[0], 0, 0.707, sr);
      ampBiquad(this.c, 5, M[2] === 0 ? 5 : 2, M[1], M[2], 0.8, sr);
    }
    if (k[1] !== bass) ampBiquad(this.c, 10, 3, 100, (bass - 5) * 2.4, 0.707, sr);
    if (k[0] !== md || k[2] !== mid) ampBiquad(this.c, 15, 2, M[5], (mid - 5) * 2.4, 0.7, sr);
    if (k[3] !== treble) ampBiquad(this.c, 20, 4, 3000, (treble - 5) * 2.4, 0.707, sr);
    if (k[4] !== pres) ampBiquad(this.c, 25, 2, 4500, (pres - 5) * 1.6, 0.6, sr);
    if (k[5] !== cab) {
      const C = AMP_CAB[cab];
      for (let j = 0; j < 6; j++) {
        if (C.length) ampBiquad(this.c, 30 + j * 5, C[j][0], C[j][1], C[j][2], C[j][3], sr);
        else ampBiquad(this.c, 30 + j * 5, 5, 0, 0, 1, sr);
      }
    }
    k[0] = md; k[1] = bass; k[2] = mid; k[3] = treble; k[4] = pres; k[5] = cab;
  }
  ch(c, x, md, g, cab, out, m) {
    const xs = this.xs[c], zs = this.zs[c];
    xs[this.xi] = this.f(c, 1, this.f(c, 0, x)) * g;
    let zi = this.zi;
    for (let k = 0; k < A_OS; k++) {
      const g4 = this.up[k];
      let acc = 0;
      for (let q = 0; q < A_PHASE; q++) acc += g4[q] * xs[(this.xi - q + A_PHASE) % A_PHASE];
      zs[zi] = ampShape(acc, md);
      zi = (zi + 1) % A_TAPS;
    }
    const newest = (zi - A_OS + A_TAPS) % A_TAPS;
    let y = 0;
    for (let i = 0; i < A_TAPS; i++) y += this.down[i] * zs[(newest - i + A_TAPS) % A_TAPS];
    const r = 1 - (2 * Math.PI * 10) / this.sr;
    const v = y - this.dc[2 * c] + r * this.dc[2 * c + 1];
    this.dc[2 * c] = y;
    this.dc[2 * c + 1] = v;
    y = v;
    for (let i = 2; i < 6; i++) y = this.f(c, i, y);
    if (cab > 0) for (let i = 6; i < A_NF; i++) y = this.f(c, i, y);
    const d = this.dry[c][this.di];
    this.dry[c][this.di] = x;
    return d * (1 - m) + y * AMP_MODEL[md][6] * out * m;
  }
  // p: karakter, gain, bass, mid, treble, presence, master, kast, mix (zoals ampParamSpecs).
  tick(l, r, p) {
    const md = Math.min(2, Math.max(0, arnd(p[0])));
    const cab = Math.min(3, Math.max(0, arnd(p[7])));
    const kn = (v) => Math.min(10, Math.max(0, v));
    this.coefs(md, kn(p[2]), kn(p[3]), kn(p[4]), kn(p[5]), cab);
    const M = AMP_MODEL[md];
    const g = Math.pow(10, (M[3] + (kn(p[1]) / 10) * M[4]) / 20);
    const out = Math.pow(10, p[6] / 20);
    const m = Math.min(1, Math.max(0, p[8] / 100));
    this.o[0] = this.ch(0, l, md, g, cab, out, m);
    this.o[1] = this.ch(1, r, md, g, cab, out, m);
    this.xi = (this.xi + 1) % A_PHASE;
    this.zi = (this.zi + A_OS) % A_TAPS;
    this.di = (this.di + 1) % A_LAT;
    return this.o;
  }
}
`;

/** De worklet: altijd stereo (een mono ingang wordt links en rechts gelijk), zoals de motor. */
function ampSource(): string {
  const keys = ampParamKeys();
  const desc = ampParamSpecs().map((p) => `{ name: "${p.key}", defaultValue: ${p.def}, minValue: ${p.min}, maxValue: ${p.max}, automationRate: "a-rate" }`).join(",\n      ");
  return `
${AMP_CORE}
const AMP_KEYS = ${JSON.stringify(keys)};
class Amp extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      ${desc}
    ];
  }
  constructor() {
    super();
    this.t = new AmpCore(sampleRate);
    this.p = new Float64Array(AMP_KEYS.length);
  }
  process(inputs, outputs, params) {
    const out = outputs[0], n = out[0].length;
    const x = inputs[0] && inputs[0].length ? inputs[0] : null;
    const p = this.p;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < AMP_KEYS.length; k++) { const a = params[AMP_KEYS[k]]; p[k] = a.length > 1 ? a[i] : a[0]; }
      const l = x ? x[0][i] : 0, r = x ? (x[1] ?? x[0])[i] : 0;
      const o = this.t.tick(l, r, p);
      out[0][i] = o[0];
      if (out[1]) out[1][i] = o[1];
    }
    return true;
  }
}
registerProcessor("${AMP_NODES.amp}", Amp);
`;
}
export const AMP_SOURCE = ampSource();

type Core = { tick(l: number, r: number, p: ArrayLike<number>): number[]; reset(): void; c: Float64Array };
let made: { AmpCore: new (sr: number) => Core; ampBiquad(c: Float64Array, o: number, kind: number, f: number, db: number, q: number, sr: number): void; ampShape(v: number, md: number): number } | null = null;
/** Dezelfde code buiten de worklet (controles en het venster). */
export function ampCore() {
  made ??= new Function(`${AMP_CORE}; return { AmpCore, ampBiquad, ampShape };`)() as typeof made;
  return made!;
}

/** De parameters op volgorde uit een effect (met de standaardwaarden). */
export function ampParams(params: Record<string, number>): Float64Array {
  return Float64Array.from(ampParamSpecs(), (p) => params[p.key] ?? p.def);
}
