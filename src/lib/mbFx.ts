// Multiband-compressor (docs/multiband.md): drie of vier banden met Linkwitz-Riley-wissels van 24 dB per octaaf, per band
// een compressor (drempel, ratio, attack, release, gain, solo, bypass), dan uitgang en mix. Dezelfde rekensom als
// engine/src/fx/mbfx.rs, regel voor regel in f64, als AudioWorklet voor de mixer en de export (geladen met de
// stemeffecten, voiceFx.ts). Nagerekend in scripts/verify-multiband.ts; motor en export gelijk in verify:parity (variant
// multiband).
//
// De wissels: een LR4-laagdoorlaat is twee keer dezelfde Butterworth-biquad (RBJ, Q = 1/wortel 2), de hoogdoorlaat net
// zo. Laag plus hoog is dan precies de allpass van de tweede orde met dezelfde Q (ook na de bilineaire transformatie), dus
// band 1 krijgt de allpass van de wissels erboven en band 2 die van wissel 3: de som van de banden is vlak.

import type { ParamSpec } from "./effects";

export const MB_NODES = { multiband: "omd-multiband" } as const;
/** Hoogstens vier banden; de parameters van band n heten `b<n>thr`, `b<n>ratio` enz. */
export const MB_BANDS = 4;
export const MB_BAND_KEYS = ["thr", "ratio", "att", "rel", "gain", "solo", "byp"] as const;
/** Het bereik van een wissel in Hz. */
export const MB_X = { min: 20, max: 20000 };

/** De parameters op volgorde (de motor leest ze op deze plek): banden, wissels, vier banden van zeven, uitgang, mix. */
export function mbParamKeys(): string[] {
  const out = ["bands", "x1", "x2", "x3"];
  for (let n = 1; n <= MB_BANDS; n++) for (const k of MB_BAND_KEYS) out.push(`b${n}${k}`);
  out.push("output", "mix");
  return out;
}

type Unit = ParamSpec["unit"];
const spec = (key: string, min: number, max: number, step: number, def: number, unit: Unit, auto?: false): ParamSpec => ({ key, min, max, step, def, unit, ...(auto === false ? { auto } : {}) });
/** Standaard per band: laag trager, hoog sneller. */
const BAND_DEFS = [
  { att: 30, rel: 250 },
  { att: 10, rel: 150 },
  { att: 3, rel: 80 },
  { att: 1, rel: 60 },
];
/** De parameters zoals `EFFECTS.multiband` (zelfde volgorde als `mbParamKeys` en `PARAM_LIST` in mbfx.rs). */
export function mbParamSpecs(): ParamSpec[] {
  const out: ParamSpec[] = [
    spec("bands", 3, 4, 1, 3, "bands", false),
    spec("x1", MB_X.min, MB_X.max, 1, 120, "Hz"),
    spec("x2", MB_X.min, MB_X.max, 1, 2500, "Hz"),
    spec("x3", MB_X.min, MB_X.max, 1, 8000, "Hz"),
  ];
  BAND_DEFS.forEach((d, i) => {
    const n = i + 1;
    out.push(
      spec(`b${n}thr`, -60, 0, 0.5, -20, "dB"),
      spec(`b${n}ratio`, 1, 20, 0.1, 2, ":1"),
      spec(`b${n}att`, 0.1, 200, 0.1, d.att, "ms"),
      spec(`b${n}rel`, 10, 2000, 5, d.rel, "ms"),
      spec(`b${n}gain`, -24, 24, 0.1, 0, "dB"),
      spec(`b${n}solo`, 0, 1, 1, 0, "onoff", false),
      spec(`b${n}byp`, 0, 1, 1, 0, "onoff", false),
    );
  });
  out.push(spec("output", -24, 12, 0.1, 0, "dB"), spec("mix", 0, 100, 1, 100, "%"));
  return out;
}

/** De rekensom zelf, als tekst: de worklet en de controles gebruiken hem allebei. */
export const MB_CORE = `
const MB_N = 4, MB_STRIDE = 7, MB_Q = 0.7071067811865476, MB_KNEE = 6;
const mbrnd = (x) => (x < 0 ? -Math.round(-x) : Math.round(x));
// Biquad-coëfficiënten (RBJ): laag, hoog en allpass op dezelfde frequentie, genormaliseerd op a0.
function mbCoefs(f, sr, out) {
  const w = (2 * Math.PI * f) / sr;
  const cw = Math.cos(w), sw = Math.sin(w);
  const alpha = sw / (2 * MB_Q);
  const a0 = 1 + alpha;
  const a1 = (-2 * cw) / a0, a2 = (1 - alpha) / a0;
  // Laag: b0 b1 b2 a1 a2.
  out[0] = (1 - cw) / 2 / a0; out[1] = (1 - cw) / a0; out[2] = (1 - cw) / 2 / a0; out[3] = a1; out[4] = a2;
  // Hoog.
  out[5] = (1 + cw) / 2 / a0; out[6] = -(1 + cw) / a0; out[7] = (1 + cw) / 2 / a0; out[8] = a1; out[9] = a2;
  // Allpass.
  out[10] = (1 - alpha) / a0; out[11] = (-2 * cw) / a0; out[12] = (1 + alpha) / a0; out[13] = a1; out[14] = a2;
}
// Eén biquad (directe vorm 1); \`s\` is de toestand (x1 x2 y1 y2) vanaf \`o\`, \`c\` de coëfficiënten vanaf \`k\`.
function mbBq(x, c, k, s, o) {
  const y = c[k] * x + c[k + 1] * s[o] + c[k + 2] * s[o + 1] - c[k + 3] * s[o + 2] - c[k + 4] * s[o + 3];
  s[o + 1] = s[o]; s[o] = x; s[o + 3] = s[o + 2]; s[o + 2] = y;
  return y;
}
class MbCore {
  constructor(sr) {
    this.sr = Math.max(sr, 1);
    // Per wissel 15 coëfficiënten en de frequentie waarvoor ze gelden.
    this.c = new Float64Array(45);
    this.cf = [NaN, NaN, NaN];
    // Per kanaal 15 biquads van 4 getallen: wissel 1 (laag, laag, hoog, hoog), 2 en 3 net zo, dan de allpasses
    // (band 1: wissel 2 en 3, band 2: wissel 3).
    this.s = [new Float64Array(60), new Float64Array(60)];
    this.env = new Float64Array(MB_N);
    // Wat het venster toont: de reductie per band in dB (0 bij bypass).
    this.gr = new Float64Array(MB_N);
    this.aa = new Float64Array(MB_N);
    this.ar = new Float64Array(MB_N);
    this.ta = [NaN, NaN, NaN, NaN];
    this.tr = [NaN, NaN, NaN, NaN];
    this.b = [new Float64Array(MB_N), new Float64Array(MB_N)];
    this.o = [0, 0];
  }
  reset() {
    this.s[0].fill(0); this.s[1].fill(0);
    this.env.fill(0); this.gr.fill(0);
  }
  // De vier banden van één kanaal in \`out\` (de vierde is 0 bij drie banden; de derde is dan alles boven wissel 2).
  split(c, x, four, out) {
    const s = this.s[c], k = this.c;
    const lo1 = mbBq(mbBq(x, k, 0, s, 0), k, 0, s, 4);
    const hi1 = mbBq(mbBq(x, k, 5, s, 8), k, 5, s, 12);
    const lo2 = mbBq(mbBq(hi1, k, 15, s, 16), k, 15, s, 20);
    const hi2 = mbBq(mbBq(hi1, k, 20, s, 24), k, 20, s, 28);
    const lo3 = mbBq(mbBq(hi2, k, 30, s, 32), k, 30, s, 36);
    const hi3 = mbBq(mbBq(hi2, k, 35, s, 40), k, 35, s, 44);
    const b1 = mbBq(lo1, k, 25, s, 48);
    const b1a = mbBq(b1, k, 40, s, 52);
    const b2a = mbBq(lo2, k, 40, s, 56);
    if (four) { out[0] = b1a; out[1] = b2a; out[2] = lo3; out[3] = hi3; }
    else { out[0] = b1; out[1] = lo2; out[2] = hi2; out[3] = 0; }
  }
  // \`p\` zijn de parameters op volgorde (mbParamKeys).
  tick(l, r, p) {
    const n = Math.min(4, Math.max(3, mbrnd(p[0])));
    const four = n === 4;
    for (let x = 0; x < 3; x++) {
      const f = Math.min(Math.max(p[1 + x], 20), 0.45 * this.sr);
      if (f !== this.cf[x]) { this.cf[x] = f; mbCoefs(f, this.sr, this.c.subarray(15 * x, 15 * x + 15)); }
    }
    const bl = this.b[0], br = this.b[1];
    this.split(0, l, four, bl);
    this.split(1, r, four, br);
    let solo = false;
    for (let i = 0; i < n; i++) if (p[4 + i * MB_STRIDE + 5] >= 0.5) solo = true;
    let dl = 0, dr = 0, wl = 0, wr = 0;
    for (let i = 0; i < MB_N; i++) {
      const o = 4 + i * MB_STRIDE;
      const thr = p[o], ratio = Math.max(p[o + 1], 1), att = p[o + 2], rel = p[o + 3], gain = p[o + 4];
      if (att !== this.ta[i]) { this.ta[i] = att; this.aa[i] = Math.exp(-1 / (Math.max(att, 0.01) * 0.001 * this.sr)); }
      if (rel !== this.tr[i]) { this.tr[i] = rel; this.ar[i] = Math.exp(-1 / (Math.max(rel, 0.01) * 0.001 * this.sr)); }
      // Gekoppeld detecteren: de hoogste piek van links en rechts, in dB, met een zachte knie van 6 dB.
      const lvl = Math.max(Math.abs(bl[i]), Math.abs(br[i]));
      const over = 20 * Math.log10(Math.max(lvl, 1e-9)) - thr;
      const slope = 1 - 1 / ratio;
      let t = 0;
      if (2 * over >= MB_KNEE) t = slope * over;
      else if (2 * over > -MB_KNEE) t = (slope * (over + MB_KNEE / 2) * (over + MB_KNEE / 2)) / (2 * MB_KNEE);
      const e = this.env[i];
      this.env[i] = t > e ? this.aa[i] * e + (1 - this.aa[i]) * t : this.ar[i] * e + (1 - this.ar[i]) * t;
      if (i >= n) { this.gr[i] = 0; continue; }
      const byp = p[o + 6] >= 0.5;
      this.gr[i] = byp ? 0 : this.env[i];
      if (solo && p[o + 5] < 0.5) continue;
      const g = byp ? 1 : Math.pow(10, (gain - this.env[i]) / 20);
      dl += bl[i]; dr += br[i];
      wl += bl[i] * g; wr += br[i] * g;
    }
    const out = Math.pow(10, p[4 + MB_N * MB_STRIDE] / 20);
    const m = Math.min(1, Math.max(0, p[5 + MB_N * MB_STRIDE] / 100));
    this.o[0] = (dl * (1 - m) + wl * m) * out;
    this.o[1] = (dr * (1 - m) + wr * m) * out;
    return this.o;
  }
}
`;

/** De worklet: altijd stereo (een mono ingang wordt links en rechts gelijk), zoals de motor. */
function mbSource(): string {
  const keys = mbParamKeys();
  const desc = mbParamSpecs().map((p) => `{ name: "${p.key}", defaultValue: ${p.def}, minValue: ${p.min}, maxValue: ${p.max}, automationRate: "a-rate" }`).join(",\n      ");
  return `
${MB_CORE}
const MB_KEYS = ${JSON.stringify(keys)};
class Multiband extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      ${desc}
    ];
  }
  constructor() {
    super();
    this.t = new MbCore(sampleRate);
    this.p = new Float64Array(MB_KEYS.length);
  }
  process(inputs, outputs, params) {
    const out = outputs[0], n = out[0].length;
    const x = inputs[0] && inputs[0].length ? inputs[0] : null;
    const p = this.p;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < MB_KEYS.length; k++) { const a = params[MB_KEYS[k]]; p[k] = a.length > 1 ? a[i] : a[0]; }
      const l = x ? x[0][i] : 0, r = x ? (x[1] ?? x[0])[i] : 0;
      const o = this.t.tick(l, r, p);
      out[0][i] = o[0];
      if (out[1]) out[1][i] = o[1];
    }
    return true;
  }
}
registerProcessor("${MB_NODES.multiband}", Multiband);
`;
}
export const MB_SOURCE = mbSource();

type Core = { tick(l: number, r: number, p: ArrayLike<number>): number[]; gr: Float64Array; reset(): void };
let made: { MbCore: new (sr: number) => Core; mbCoefs(f: number, sr: number, out: Float64Array): void } | null = null;
/** Dezelfde code buiten de worklet (controles en het venster). */
export function mbCore() {
  made ??= new Function(`${MB_CORE}; return { MbCore, mbCoefs };`)() as typeof made;
  return made!;
}

/** De parameters op volgorde uit een effect (met de standaardwaarden). */
export function mbParams(params: Record<string, number>): Float64Array {
  return Float64Array.from(mbParamSpecs(), (p) => params[p.key] ?? p.def);
}

/**
 * Het antwoord van band `band` (0 tot 3) op frequentie `f` in dB, zonder compressie maar met zijn gain: de wissels
 * zoals de rekensom ze heeft (LR4, de allpasses tellen niet voor de grootte). Voor de grafiek in het venster.
 */
export function mbBandDb(params: Record<string, number>, band: number, f: number, sr = 48000): number {
  const n = Math.min(4, Math.max(3, Math.round(params.bands ?? 3)));
  if (band >= n) return -Infinity;
  const xs = [params.x1, params.x2, params.x3].slice(0, n - 1);
  let mag = 1;
  xs.forEach((x, i) => {
    const lp = lr4(f, x, sr, true);
    const hp = lr4(f, x, sr, false);
    if (i < band) mag *= hp;
    else if (i === band) mag *= lp;
  });
  return 20 * Math.log10(Math.max(mag, 1e-9)) + (params[`b${band + 1}gain`] ?? 0);
}

/** De grootte van een LR4-laag- of hoogdoorlaat (twee keer dezelfde RBJ-biquad) op `f`. */
function lr4(f: number, fc: number, sr: number, low: boolean): number {
  const c = new Float64Array(15);
  mbCore().mbCoefs(Math.min(Math.max(fc, 20), 0.45 * sr), sr, c);
  const k = low ? 0 : 5;
  const w = (2 * Math.PI * f) / sr;
  // H(e^jw) = (b0 + b1 z^-1 + b2 z^-2) / (1 + a1 z^-1 + a2 z^-2)
  const re = (a: number, b: number, d: number) => a + b * Math.cos(w) + d * Math.cos(2 * w);
  const im = (b: number, d: number) => -(b * Math.sin(w) + d * Math.sin(2 * w));
  const nr = re(c[k], c[k + 1], c[k + 2]), ni = im(c[k + 1], c[k + 2]);
  const dr = re(1, c[k + 3], c[k + 4]), di = im(c[k + 3], c[k + 4]);
  const m = Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
  return m * m;
}
