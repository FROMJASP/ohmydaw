// Spectraal bewerken (docs/spectral.md), de schermkant: het antwoord van engine_take_spectrum lezen, tijd en frequentie
// naar pixels en terug (frequentie logaritmisch), een rechthoek of penseelstreek als vlakken voor EditOp "spectral"
// (engine/src/spectral.rs), zoomen, en de kleurschaal uit kleuren van het thema. Geen React: scripts/verify-spectral.ts.

/** Een vlak: [van, tot] in seconden vanaf het begin van de region, [van, tot] in Hz. */
export type SpecArea = [number, number, number, number];
export type SpecMode = "attenuate" | "remove" | "heal";

export interface Spectrum {
  rows: number;
  cols: number;
  /** Onderkant van rij 0 en bovenkant van de bovenste rij, in Hz. */
  fmin: number;
  fmax: number;
  /** Waarde 0 is zo zacht (dBFS) of zachter, 255 is 0 dBFS. */
  floor: number;
  /** Per kolom `rows` bytes, van laag naar hoog. */
  data: Uint8Array;
}

/** Het antwoord van engine_take_spectrum: u32 rijen, u32 kolommen, f32 fmin, f32 fmax, f32 vloer, dan de bytes. */
export function readSpectrum(buf: ArrayBuffer): Spectrum {
  const v = new DataView(buf);
  if (buf.byteLength < 20) throw new Error("spectrum");
  const rows = v.getUint32(0, true);
  const cols = v.getUint32(4, true);
  if (buf.byteLength !== 20 + rows * cols) throw new Error("spectrum");
  return { rows, cols, fmin: v.getFloat32(8, true), fmax: v.getFloat32(12, true), floor: v.getFloat32(16, true), data: new Uint8Array(buf, 20) };
}

/** Wat het scherm laat zien: tijd in seconden van de region, frequentie in Hz. */
export interface SpecView {
  t0: number;
  t1: number;
  f0: number;
  f1: number;
}

export const xOfSec = (t: number, v: SpecView, w: number) => ((t - v.t0) / (v.t1 - v.t0)) * w;
export const secOfX = (x: number, v: SpecView, w: number) => v.t0 + (x / w) * (v.t1 - v.t0);
/** Hoog boven, laag onder; logaritmisch tussen f0 en f1. */
export const yOfHz = (hz: number, v: SpecView, h: number) => h * (1 - Math.log(Math.max(1e-9, hz) / v.f0) / Math.log(v.f1 / v.f0));
export const hzOfY = (y: number, v: SpecView, h: number) => v.f0 * Math.pow(v.f1 / v.f0, 1 - y / h);
/** De rij (met breuk) van het spectrogram waarin `hz` valt. */
export const rowOfHz = (hz: number, s: Pick<Spectrum, "rows" | "fmin" | "fmax">) => (s.rows * Math.log(hz / s.fmin)) / Math.log(s.fmax / s.fmin);

/** Twee punten (seconden, Hz) als vlak, in volgorde. */
export function rectArea(a: [number, number], b: [number, number]): SpecArea {
  return [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
}

/** Een tik van het penseel: een vierkant van `r` pixels om (x, y) heen, als vlak. */
export function brushDab(x: number, y: number, r: number, v: SpecView, w: number, h: number): SpecArea {
  return rectArea([secOfX(x - r, v, w), hzOfY(y + r, v, h)], [secOfX(x + r, v, w), hzOfY(y - r, v, h)]);
}

/** Tikken langs een streek van a naar b: om de halve straal, zodat er geen gaten vallen. */
export function brushStroke(a: [number, number], b: [number, number], r: number, v: SpecView, w: number, h: number): SpecArea[] {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(d / Math.max(1, r / 2)));
  const out: SpecArea[] = [];
  for (let i = 1; i <= n; i++) out.push(brushDab(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, r, v, w, h));
  return out;
}

/** Hoogstens zoveel vlakken per bewerking (een lange penseelstreek). */
export const MAX_AREAS = 4000;

/** Binnen de region en het spectrum houden; lege vlakken weg. */
export function cleanAreas(list: SpecArea[], dur: number, nyquist: number): SpecArea[] {
  const out: SpecArea[] = [];
  for (const a of list) {
    if (!a.every(Number.isFinite)) continue;
    const t0 = Math.max(0, Math.min(a[0], a[1]));
    const t1 = Math.min(dur, Math.max(a[0], a[1]));
    const f0 = Math.max(0, Math.min(a[2], a[3]));
    const f1 = Math.min(nyquist, Math.max(a[2], a[3]));
    if (t1 > t0 && f1 > f0) out.push([t0, t1, f0, f1]);
    if (out.length >= MAX_AREAS) break;
  }
  return out;
}

/** Van het begin van het eerste tot het eind van het laatste vlak (voorluisteren). */
export function spanOf(list: SpecArea[]): [number, number] | null {
  if (!list.length) return null;
  return [Math.min(...list.map((a) => a[0])), Math.max(...list.map((a) => a[1]))];
}

/** Zoomen om een anker: `k` < 1 is inzoomen. Tijd lineair, binnen [0, dur], niet korter dan `minT`. */
export function zoomTime(v: SpecView, k: number, at: number, dur: number, minT = 0.02): SpecView {
  const len = Math.min(dur, Math.max(minT, (v.t1 - v.t0) * k));
  let t0 = at - (at - v.t0) * (len / (v.t1 - v.t0));
  t0 = Math.max(0, Math.min(dur - len, t0));
  return { ...v, t0, t1: t0 + len };
}

/** Frequentie in octaven om een anker, binnen [lo, hi], minstens een octaaf. */
export function zoomFreq(v: SpecView, k: number, at: number, lo: number, hi: number): SpecView {
  const span = Math.log2(v.f1 / v.f0);
  const all = Math.log2(hi / lo);
  const next = Math.min(all, Math.max(1, span * k));
  const a = Math.log2(at / v.f0) / span;
  let f0 = Math.log2(at / lo) - a * next;
  f0 = Math.max(0, Math.min(all - next, f0));
  return { ...v, f0: lo * Math.pow(2, f0), f1: lo * Math.pow(2, f0 + next) };
}

/** Schuiven in tijd met `dt` seconden, binnen [0, dur]. */
export function scrollTime(v: SpecView, dt: number, dur: number): SpecView {
  const len = v.t1 - v.t0;
  const t0 = Math.max(0, Math.min(dur - len, v.t0 + dt));
  return { ...v, t0, t1: t0 + len };
}

export type Rgb = [number, number, number];

/** 256 kleuren (RGBA) van stil naar luid, recht tussen de gegeven kleuren. */
export function lutFrom(stops: Rgb[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(256 * 4);
  const n = stops.length;
  for (let i = 0; i < 256; i++) {
    const p = n < 2 ? 0 : (i / 255) * (n - 1);
    const k = Math.min(n - 2, Math.floor(p));
    const f = n < 2 ? 0 : p - k;
    const a = stops[Math.max(0, k)] ?? [0, 0, 0];
    const b = stops[Math.min(n - 1, k + 1)] ?? a;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(a[c] + (b[c] - a[c]) * f);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** De tokens van de kleurschaal, van stil naar luid (docs/spectral.md). */
export const SPEC_TOKENS = ["--bg4", "--purple31", "--blue52", "--cyan61", "--yellow68", "--tx98"];

/**
 * Het beeld: `w` kolommen (een per kolom van het spectrum), `h` pixelrijen voor frequentie-view `v`. Elke pixelrij
 * neemt de rij van het spectrum waar zijn midden in valt.
 */
export function paint(s: Spectrum, v: SpecView, h: number, lut: Uint8ClampedArray, out: Uint8ClampedArray): void {
  const w = s.cols;
  for (let y = 0; y < h; y++) {
    const r = Math.floor(rowOfHz(hzOfY(y + 0.5, v, h), s));
    for (let x = 0; x < w; x++) {
      const val = r < 0 || r >= s.rows ? 0 : s.data[x * s.rows + r];
      const o = (y * w + x) * 4;
      out[o] = lut[val * 4];
      out[o + 1] = lut[val * 4 + 1];
      out[o + 2] = lut[val * 4 + 2];
      out[o + 3] = 255;
    }
  }
}
