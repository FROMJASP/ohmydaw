// Het rekenwerk van de insluitbare opnemer (docs/embed.md), zonder React en zonder browser, zodat de
// worker en de test hetzelfde doen: een stuk eruit knippen (met een korte crossfade op de naad),
// bijsnijden met fades, en het bestand maken (luidheid met loudnessTo, coderen met audioOut.ts).
import { mp3File, resampleTo, toDb, wavFile } from "./audioOut";
import { loudnessTo, measureLoudness, truePeak } from "./loudness";
import type { EmbedSettings } from "./embedPartners";

/** Naad van een knip: zo lang overvloeien (gelijk vermogen), zodat er geen tik komt. */
export const CUT_XFADE = 0.01;
/** Fade-lengtes in seconden. */
export const FADES = { off: 0, short: 0.03, long: 0.5 } as const;
export type FadeKind = keyof typeof FADES;

/** [van, tot) in seconden eruit; de twee kanten vloeien over in CUT_XFADE. */
export function cutRange(a: Float32Array, sr: number, from: number, to: number): Float32Array {
  const n = a.length;
  const f = Math.max(0, Math.min(n, Math.round(from * sr)));
  const t = Math.max(f, Math.min(n, Math.round(to * sr)));
  if (t <= f) return a;
  const x = Math.min(Math.round(CUT_XFADE * sr), f, n - t);
  const out = new Float32Array(n - (t - f));
  // Tot de naad het begin, dan x monsters samen, dan de rest na het gat.
  out.set(a.subarray(0, f - x), 0);
  for (let i = 0; i < x; i++) {
    const p = (i + 0.5) / x;
    out[f - x + i] = a[f - x + i] * Math.cos((p * Math.PI) / 2) + a[t - x + i] * Math.sin((p * Math.PI) / 2);
  }
  out.set(a.subarray(t), f);
  return out;
}

/** Het stuk [start, end) in seconden met een fade erin en eruit (kwart sinus); een nieuwe array. */
export function trimFade(a: Float32Array, sr: number, start: number, end: number, fade: number): Float32Array {
  const s = Math.max(0, Math.min(a.length, Math.round(start * sr)));
  const e = Math.max(s, Math.min(a.length, Math.round(end * sr)));
  const out = a.slice(s, e);
  const k = Math.min(Math.round(fade * sr), Math.floor(out.length / 2));
  for (let i = 0; i < k; i++) {
    const g = Math.sin((((i + 0.5) / k) * Math.PI) / 2);
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

/** Per kolom het kleinste en grootste monster van [from, to); voor de golfvorm. */
export function peaksOf(a: Float32Array, from: number, to: number, cols: number): Float32Array {
  const out = new Float32Array(cols * 2);
  const span = Math.max(1, to - from);
  for (let c = 0; c < cols; c++) {
    const s = from + Math.floor((c * span) / cols);
    const e = Math.max(s + 1, from + Math.floor(((c + 1) * span) / cols));
    let lo = 0;
    let hi = 0;
    // Bij lange stukken niet elk monster: een vaste stap houdt het snel en de pieken zichtbaar.
    const step = Math.max(1, Math.floor((e - s) / 512));
    for (let i = s; i < e && i < a.length; i += step) {
      const v = a[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    out[c * 2] = lo;
    out[c * 2 + 1] = hi;
  }
  return out;
}

export interface FinishJob {
  audio: Float32Array;
  sr: number;
  start: number;
  end: number;
  fade: number;
  settings: Pick<EmbedSettings, "format" | "bitrate" | "loudness">;
}

export interface FinishResult {
  bytes: Uint8Array;
  mime: string;
  ext: string;
  duration: number;
  sampleRate: number;
  /** Geïntegreerde luidheid van het bestand (LUFS), null bij stilte. */
  lufs: number | null;
  /** True peak in dBTP. */
  peak: number;
  limited: boolean;
}

const MP3_RATES = [32000, 44100, 48000];

/** Van de opname naar het bestand dat de partner krijgt: altijd mono. */
export async function finishRecording(j: FinishJob): Promise<FinishResult> {
  const mono = trimFade(j.audio, j.sr, j.start, j.end, j.fade);
  let ch = [mono];
  let sr = j.sr;
  // Mp3 kent alleen 32, 44,1 en 48 kHz; een apparaat op 16 of 24 kHz gaat naar 44,1.
  if (j.settings.format === "mp3" && !MP3_RATES.includes(sr)) {
    ch = resampleTo(ch, sr, 44100);
    sr = 44100;
  }
  const t = j.settings.loudness;
  const done = loudnessTo(ch, sr, t);
  // loudnessTo stopt binnen 0,3 LU (genoeg voor een export); een cursist krijgt het doel precies, als
  // het plafond dat toelaat.
  if (done && t) {
    const rest = t.lufs - done.lufs;
    if (Math.abs(rest) > 0.02 && done.truePeak + rest <= t.ceiling) {
      const k = Math.pow(10, rest / 20);
      for (const c of ch) for (let i = 0; i < c.length; i++) c[i] *= k;
    }
  }
  const m = measureLoudness(ch, sr);
  const lufs = m.integrated ?? null;
  const peak = toDb(truePeak(ch, sr));
  const duration = ch[0].length / sr;
  if (j.settings.format === "wav") {
    return { bytes: wavFile(ch, sr, 16), mime: "audio/wav", ext: "wav", duration, sampleRate: sr, lufs, peak, limited: !!done?.limited };
  }
  const bytes = await mp3File(ch, sr, j.settings.bitrate, !!t);
  return { bytes, mime: "audio/mpeg", ext: "mp3", duration, sampleRate: sr, lufs, peak, limited: !!done?.limited };
}
