// De sampler (docs/sampler.md), zoals Simpler en Quick Sampler: een take als instrument. Het rekenen gebeurt in de motor
// (engine/src/sampler.rs); hier de instellingen in het project en wat de motor krijgt. Geen React: scripts/verify-sampler.ts.
//
// Zones (multisample en aanslaglagen): het hoofdgeluid (`take`, `root`, `start`, `end`, `loop`) is zone 0, met zijn bereik
// in `lo`, `hi`, `vlo`, `vhi`; `zones` zijn er meer. Een noot laat elke zone klinken waar hij in valt (lagen tellen op).

export type SamplerMode = "oneshot" | "classic" | "slice";
export const SAMPLER_MODES: SamplerMode[] = ["oneshot", "classic", "slice"];
/** De eerste noot van slice-stand (36, C2 bij C4 = 60; Simpler noemt hem C1). */
export const SLICE_BASE = 36;

export interface SamplerInstrument {
  type: "sampler";
  /** De take met het geluid. */
  take: string;
  /** Naam om te tonen (de take of het bestand). */
  name?: string;
  mode: SamplerMode;
  /** Op welke noot de sample op zijn eigen toonhoogte klinkt (classic). */
  root?: number;
  /** Seconden in de take; zonder `end` tot het eind. */
  start?: number;
  end?: number;
  loop?: { on: boolean; start: number; end: number };
  /** ms, ms, 0 tot 1, ms. */
  adsr?: { a: number; d: number; s: number; r: number };
  /** Laagdoorlaat in Hz (20000 is uit) en resonantie 0 tot 1. */
  filter?: { cutoff: number; res: number };
  /** dB. */
  gain?: number;
  /** Begin van elk stukje (seconden in de take). */
  slices?: number[];
  /** Bereik van het hoofdgeluid: noten en aanslag (zonder: alles). */
  lo?: number;
  hi?: number;
  vlo?: number;
  vhi?: number;
  /** Meer samples (multisample, aanslaglagen). */
  zones?: SamplerZone[];
  /** Overvloeien tussen aanslaglagen: breedte van de overgang in aanslag (zonder: harde grens). */
  velFade?: number;
  /** Round robin: zones met precies hetzelfde bereik wisselen elkaar af, per toets geteld. */
  roundRobin?: boolean;
  /** Druk per noot (polyfone aftertouch, `Note.expr.press`): opent het filter (tot `PRESS_OCTAVES` octaven boven de cutoff)
   * of geeft volume erbij (tot `PRESS_DB`), met `amount` 0 tot 1. Zonder: druk doet niets. */
  press?: { to: SamplerPress; amount: number };
}

export type SamplerPress = "filter" | "volume";
export const SAMPLER_PRESS: SamplerPress[] = ["filter", "volume"];
/** Zoveel octaven gaat het filter open bij volle druk en `amount` 1 (zoals `PRESS_OCTAVES` in sampler.rs). */
export const PRESS_OCTAVES = 5;
/** Zoveel dB komt erbij bij volle druk en `amount` 1 (zoals `PRESS_DB` in sampler.rs). */
export const PRESS_DB = 12;
/** De cutoff die Filter kiest als het filter nog open stond (vijf octaven hoger is net boven 20 kHz: drukken opent hem helemaal). */
export const PRESS_CUTOFF = 800;

/** Een zone: een take met zijn root en waar hij klinkt (noten `lo` tot en met `hi`, aanslag `vlo` tot en met `vhi`). */
export interface SamplerZone {
  take: string;
  name?: string;
  root: number;
  lo: number;
  hi: number;
  vlo: number;
  vhi: number;
  start?: number;
  end?: number;
  loop?: { on: boolean; start: number; end: number };
  /** dB, bovenop de gain van de sampler. */
  gain?: number;
}

/** Hoogstens zo breed is de overgang tussen aanslaglagen. */
export const MAX_VEL_FADE = 64;

/** Zoveel zones naast het hoofdgeluid. */
export const MAX_ZONES = 127;

export const DEFAULT_ADSR = { a: 5, d: 200, s: 1, r: 120 };
export const OPEN = 20000;

/** Een nieuwe sampler (classic); de root uit de naam van de sample als die een noot noemt ("Piano C3"), anders C4. */
export const newSampler = (take: string, name?: string): SamplerInstrument => ({ type: "sampler", take, ...(name ? { name } : {}), mode: "classic", root: rootFromName(name ?? "") ?? 60 });

const num = (x: unknown, lo: number, hi: number, def: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def);

/** Een sampler uit het project, met waarden binnen hun grenzen (oud, kapot of met de hand gemaakt). Null zonder take. */
export function cleanSampler(x: unknown): SamplerInstrument | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (s.type !== "sampler" || typeof s.take !== "string" || !s.take) return null;
  const mode = SAMPLER_MODES.includes(s.mode as SamplerMode) ? (s.mode as SamplerMode) : "classic";
  const out: SamplerInstrument = { type: "sampler", take: s.take, mode, root: Math.round(num(s.root, 0, 127, 60)) };
  if (typeof s.name === "string") out.name = s.name;
  const start = num(s.start, 0, 1e6, 0);
  if (start > 0) out.start = start;
  if (typeof s.end === "number" && s.end > start) out.end = num(s.end, start, 1e6, start);
  const l = s.loop as Record<string, unknown> | undefined;
  if (l && typeof l === "object") {
    const ls = num(l.start, 0, 1e6, 0);
    const le = num(l.end, ls, 1e6, ls);
    out.loop = { on: !!l.on, start: ls, end: le };
  }
  const a = s.adsr as Record<string, unknown> | undefined;
  if (a && typeof a === "object") out.adsr = { a: num(a.a, 0, 10000, DEFAULT_ADSR.a), d: num(a.d, 0, 20000, DEFAULT_ADSR.d), s: num(a.s, 0, 1, DEFAULT_ADSR.s), r: num(a.r, 0, 20000, DEFAULT_ADSR.r) };
  const f = s.filter as Record<string, unknown> | undefined;
  if (f && typeof f === "object") out.filter = { cutoff: num(f.cutoff, 20, OPEN, OPEN), res: num(f.res, 0, 1, 0) };
  if (typeof s.gain === "number") out.gain = num(s.gain, -60, 24, 0);
  const range = cleanRange(s);
  if (range.lo > 0) out.lo = range.lo;
  if (range.hi < 127) out.hi = range.hi;
  if (range.vlo > 0) out.vlo = range.vlo;
  if (range.vhi < 127) out.vhi = range.vhi;
  if (Array.isArray(s.zones)) {
    const zs = s.zones.map(cleanZone).filter((z): z is SamplerZone => !!z).slice(0, MAX_ZONES);
    if (zs.length) out.zones = zs;
  }
  const fade = num(s.velFade, 0, MAX_VEL_FADE, 0);
  if (fade > 0) out.velFade = Math.round(fade);
  if (s.roundRobin === true) out.roundRobin = true;
  const pr = s.press as Record<string, unknown> | undefined;
  if (pr && typeof pr === "object" && SAMPLER_PRESS.includes(pr.to as SamplerPress)) out.press = { to: pr.to as SamplerPress, amount: num(pr.amount, 0, 1, 1) };
  if (Array.isArray(s.slices)) {
    const sl = [...new Set(s.slices.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0))].sort((p, q) => p - q).slice(0, 128);
    if (sl.length) out.slices = sl;
  }
  return out;
}

const int = (x: unknown, lo: number, hi: number, def: number) => Math.round(num(x, lo, hi, def));
/** Een bereik van noten en aanslag, met lo ≤ hi (anders omgedraaid). */
function cleanRange(s: Record<string, unknown>) {
  let [lo, hi] = [int(s.lo, 0, 127, 0), int(s.hi, 0, 127, 127)];
  let [vlo, vhi] = [int(s.vlo, 0, 127, 0), int(s.vhi, 0, 127, 127)];
  if (lo > hi) [lo, hi] = [hi, lo];
  if (vlo > vhi) [vlo, vhi] = [vhi, vlo];
  return { lo, hi, vlo, vhi };
}
function cleanLoop(l: unknown) {
  if (!l || typeof l !== "object") return undefined;
  const o = l as Record<string, unknown>;
  const ls = num(o.start, 0, 1e6, 0);
  return { on: !!o.on, start: ls, end: num(o.end, ls, 1e6, ls) };
}
function cleanZone(x: unknown): SamplerZone | null {
  if (!x || typeof x !== "object") return null;
  const s = x as Record<string, unknown>;
  if (typeof s.take !== "string" || !s.take) return null;
  const z: SamplerZone = { take: s.take, root: int(s.root, 0, 127, 60), ...cleanRange(s) };
  if (typeof s.name === "string") z.name = s.name;
  const start = num(s.start, 0, 1e6, 0);
  if (start > 0) z.start = start;
  if (typeof s.end === "number" && s.end > start) z.end = num(s.end, start, 1e6, start);
  const loop = cleanLoop(s.loop);
  if (loop) z.loop = loop;
  if (typeof s.gain === "number" && s.gain !== 0) z.gain = num(s.gain, -60, 24, 0);
  return z;
}

/** Alle zones op een rij: het hoofdgeluid eerst (zonder eigen gain). */
export function zonesOf(i: SamplerInstrument): SamplerZone[] {
  const main: SamplerZone = { take: i.take, root: i.root ?? 60, lo: i.lo ?? 0, hi: i.hi ?? 127, vlo: i.vlo ?? 0, vhi: i.vhi ?? 127 };
  if (i.name) main.name = i.name;
  if (i.start !== undefined) main.start = i.start;
  if (i.end !== undefined) main.end = i.end;
  if (i.loop) main.loop = i.loop;
  return [main, ...(i.zones ?? [])];
}

/** De sampler met een andere lijst zones (de eerste is het hoofdgeluid). Een leeg bereik en standaarden blijven weg. */
export function withZones(i: SamplerInstrument, list: SamplerZone[]): SamplerInstrument {
  if (!list.length) return i;
  const [m, ...rest] = list;
  const out: SamplerInstrument = { ...i, take: m.take, root: m.root };
  for (const k of ["name", "start", "end", "loop", "lo", "hi", "vlo", "vhi", "zones"] as const) delete out[k];
  if (m.name) out.name = m.name;
  if (m.start !== undefined) out.start = m.start;
  if (m.end !== undefined) out.end = m.end;
  if (m.loop) out.loop = m.loop;
  if (m.lo > 0) out.lo = m.lo;
  if (m.hi < 127) out.hi = m.hi;
  if (m.vlo > 0) out.vlo = m.vlo;
  if (m.vhi < 127) out.vhi = m.vhi;
  if (rest.length) out.zones = rest;
  return out;
}

/** Een zone erbij: over het hele bereik, op `root` (of de root uit de naam, anders 60). */
export function addZone(i: SamplerInstrument, take: string, name?: string, root?: number): SamplerInstrument {
  if ((i.zones?.length ?? 0) >= MAX_ZONES) return i;
  const z: SamplerZone = { take, root: root ?? rootFromName(name ?? "") ?? 60, lo: 0, hi: 127, vlo: 0, vhi: 127 };
  if (name) z.name = name;
  return withZones(i, [...zonesOf(i), z]);
}

/**
 * Toetsen verdelen (zoals "auto map" in EXS24 en Kontakt): zones met dezelfde root horen bij elkaar (lagen); elke groep
 * krijgt de toetsen tot halverwege de volgende root, de laagste vanaf 0, de hoogste tot 127. Valt het midden op een
 * toets, dan hoort die bij de lagere (C4 en D4: C#4 hoort bij C4).
 */
export function spreadKeys(i: SamplerInstrument): SamplerInstrument {
  const list = zonesOf(i);
  const roots = [...new Set(list.map((z) => z.root))].sort((a, b) => a - b);
  const lo = (r: number) => (r === roots[0] ? 0 : Math.floor((roots[roots.indexOf(r) - 1] + r) / 2) + 1);
  const hi = (r: number) => (r === roots[roots.length - 1] ? 127 : Math.floor((r + roots[roots.indexOf(r) + 1]) / 2));
  return withZones(i, list.map((z) => ({ ...z, lo: lo(z.root), hi: hi(z.root) })));
}

/**
 * Aanslaglagen: zones met precies hetzelfde toetsbereik verdelen 0 tot 127 gelijk, in hun volgorde (de eerste is de
 * zachtste). Laag j van n loopt tot round(127 (j + 1) / n); de volgende begint één hoger.
 */
export function layerVelocity(i: SamplerInstrument): SamplerInstrument {
  const list = zonesOf(i);
  const groups = new Map<string, number[]>();
  list.forEach((z, k) => groups.set(`${z.lo}-${z.hi}`, [...(groups.get(`${z.lo}-${z.hi}`) ?? []), k]));
  const out = list.map((z) => ({ ...z }));
  for (const ks of groups.values()) {
    const n = ks.length;
    ks.forEach((k, j) => {
      out[k].vlo = j === 0 ? 0 : Math.round((127 * j) / n) + 1;
      out[k].vhi = Math.round((127 * (j + 1)) / n);
    });
  }
  return withZones(i, out);
}

/** De root uit een bestandsnaam ("Piano C4", "Cello_A#2", "bass-Eb1"): de laatste noot met octaaf, C4 = 60. */
export function rootFromName(name: string): number | null {
  const all = [...name.matchAll(/(?:^|[^A-Za-z])([A-Ga-g])(#|b|s)?(-?\d)(?!\d)/g)];
  const m = all[all.length - 1];
  if (!m) return null;
  const pc = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase() as "c"] + (m[2] === "#" || m[2] === "s" ? 1 : m[2] === "b" ? -1 : 0);
  const p = (Number(m[3]) + 1) * 12 + pc;
  return p >= 0 && p <= 127 ? p : null;
}

/** Wat de motor krijgt (`InstrumentSpec::Sampler`, tijden in seconden). */
export function samplerSpec(i: SamplerInstrument) {
  const adsr = i.adsr ?? DEFAULT_ADSR;
  // Bereik en zones alleen als ze er zijn: een sampler zonder blijft dezelfde spec (en dezelfde afdruk van stem en freeze).
  const range = { lo: i.lo ?? 0, hi: i.hi ?? 127, velLo: i.vlo ?? 0, velHi: i.vhi ?? 127 };
  const extra = {
    ...(range.lo !== 0 || range.hi !== 127 || range.velLo !== 0 || range.velHi !== 127 ? range : {}),
    // Overvloeien en round robin alleen als ze aan staan (zelfde afdruk zonder).
    ...(i.velFade ? { velFade: i.velFade } : {}),
    ...(i.roundRobin ? { roundRobin: true } : {}),
    // Druk alleen als hij iets doet (zelfde afdruk zonder).
    ...(i.press && i.press.amount > 0 ? { pressTo: i.press.to, pressAmount: i.press.amount } : {}),
    ...(i.zones?.length
      ? { zones: i.zones.map((z) => ({ takeId: z.take, root: z.root, lo: z.lo, hi: z.hi, velLo: z.vlo, velHi: z.vhi, start: z.start ?? 0, end: z.end ?? 0, loopOn: !!z.loop?.on, loopStart: z.loop?.start ?? 0, loopEnd: z.loop?.end ?? 0, gainDb: z.gain ?? 0 })) }
      : {}),
  };
  return {
    type: "sampler" as const,
    takeId: i.take,
    mode: i.mode,
    root: i.root ?? 60,
    start: i.start ?? 0,
    end: i.end ?? 0,
    loopOn: !!i.loop?.on,
    loopStart: i.loop?.start ?? 0,
    loopEnd: i.loop?.end ?? 0,
    attack: adsr.a / 1000,
    decay: adsr.d / 1000,
    sustain: adsr.s,
    release: adsr.r / 1000,
    cutoff: i.filter?.cutoff ?? OPEN,
    res: i.filter?.res ?? 0,
    gainDb: i.gain ?? 0,
    slices: i.slices ?? [],
    ...extra,
  };
}

/** Het stukje bij een noot in slice-stand, of null. */
export const sliceOf = (pitch: number, slices: number): number | null => {
  const k = Math.round(pitch) - SLICE_BASE;
  return k >= 0 && k < slices ? k : null;
};

/** Noot-naam voor de root (C4 = 60). */
export const noteName = (p: number) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1);

/**
 * Stukjes uit de aanslagen van de motor: de sterkste binnen start..eind, hoogstens `max`, minstens `gap` seconden uit
 * elkaar, op volgorde; het eerste stukje begint altijd bij start.
 */
export function slicesFrom(times: ArrayLike<number>, strengths: ArrayLike<number>, start: number, end: number, max = 16, gap = 0.05): number[] {
  const cand: { t: number; s: number }[] = [];
  for (let i = 0; i < times.length; i++) if (times[i] > start + gap && times[i] < end - gap) cand.push({ t: times[i], s: strengths[i] ?? 0 });
  cand.sort((a, b) => b.s - a.s || a.t - b.t);
  const out = [start];
  for (const c of cand) {
    if (out.length >= max) break;
    if (out.every((x) => Math.abs(x - c.t) >= gap)) out.push(c.t);
  }
  return out.sort((a, b) => a - b).map((x) => Math.round(x * 1e6) / 1e6);
}
