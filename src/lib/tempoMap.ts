// Tempo- en maatsoortkaart, zoals het tempospoor in Pro Tools en Logic. Geen
// browser, geen React: het rekenwerk staat in scripts/verify-theory.ts, en de
// motor (engine/src/tempo.rs) rekent precies hetzelfde.
//
// Een plek in het stuk is een getal in maten (2,5 is halverwege maat 3). Een
// maat duurt `num * 4 / den` kwartnoten (de maatsoort op die maat); het tempo is
// in kwartnoten per minuut. Zo gaat een plek in maten naar kwartnoten (de
// maatsoort) en van kwartnoten naar seconden (het tempo).
//
// Het tempo op maat 0 is `SongData.bpm`. Wisselingen staan in `SongData.tempos`
// (maat groter dan 0, mag midden in een maat). Een wisseling met `ramp` wordt
// geleidelijk bereikt: het tempo loopt rechtlijnig (per kwartnoot) van het vorige
// punt naar dit punt. Maatsoorten staan in `SongData.meters`, altijd op een hele
// maat; zonder punt op maat 0 begint het stuk in 4/4.
//
// Zonder wisselingen rekent de kaart precies zoals vroeger (`maat * 240 / bpm`),
// tot op het laatste bitje, zodat oude projecten hetzelfde klinken.

export interface TempoPoint {
  /** Waar het nieuwe tempo geldt, in maten (groter dan 0). */
  bar: number;
  /** Kwartnoten per minuut. */
  bpm: number;
  /** Geleidelijk: het tempo loopt vanaf het vorige punt naar dit tempo toe. */
  ramp?: boolean;
}

export interface MeterPoint {
  /** Eerste maat met deze maatsoort (heel getal, vanaf nul). */
  bar: number;
  num: number;
  den: number;
}

export interface TempoSource {
  bpm?: number;
  tempos?: TempoPoint[];
  meters?: MeterPoint[];
}

export const MIN_BPM = 10;
export const MAX_BPM = 400;
export const DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;
const DEFAULT_BPM = 92;

const clampBpm = (b: number) => (Number.isFinite(b) ? Math.max(MIN_BPM, Math.min(MAX_BPM, b)) : DEFAULT_BPM);

/** Tempowisselingen opgeruimd: op volgorde, binnen de grenzen, hoogstens één per plek, niet op of voor maat 0. */
export function cleanTempos(list: readonly TempoPoint[] | undefined): TempoPoint[] {
  const out: TempoPoint[] = [];
  for (const p of [...(list ?? [])].sort((a, b) => a.bar - b.bar)) {
    if (!(p.bar > 1e-9) || !Number.isFinite(p.bar) || !Number.isFinite(p.bpm)) continue;
    const x: TempoPoint = { bar: p.bar, bpm: clampBpm(p.bpm), ...(p.ramp ? { ramp: true } : {}) };
    const last = out[out.length - 1];
    if (last && Math.abs(last.bar - x.bar) < 1e-9) out[out.length - 1] = x;
    else out.push(x);
  }
  return out;
}

/** Maatsoorten opgeruimd: hele maten, op volgorde, een per maat, geldige teller en noemer. */
export function cleanMeters(list: readonly MeterPoint[] | undefined): MeterPoint[] {
  const out: MeterPoint[] = [];
  for (const m of [...(list ?? [])].sort((a, b) => a.bar - b.bar)) {
    const bar = Math.max(0, Math.round(m.bar));
    const num = Math.round(m.num);
    if (!(num >= 1 && num <= 32) || !(DENOMINATORS as readonly number[]).includes(m.den)) continue;
    const x = { bar, num, den: m.den };
    const last = out[out.length - 1];
    if (last && last.bar === bar) out[out.length - 1] = x;
    else out.push(x);
  }
  return out;
}

interface MeterSeg {
  bar: number;
  /** Kwartnoten vanaf maat 0 tot het begin van dit stuk. */
  q: number;
  /** Kwartnoten per maat. */
  qpb: number;
  num: number;
  den: number;
}

interface TempoSeg {
  /** Begin in kwartnoten en seconden. */
  q: number;
  t: number;
  /** Tempo aan het begin en hoe hard het per kwartnoot verandert (0: vast). */
  bpm: number;
  k: number;
}

/** De tempokaart zoals de motor hem krijgt (engine_set_tempo). */
export interface EngineTempo {
  sections: { startBar: number; bpm: number; num: number; den: number }[];
  /** Vanaf app 0.51.0; een oudere motor neemt alleen de delen. */
  tempos?: { bar: number; bpm: number; ramp: boolean }[];
}

export class TimeMap {
  /** Geen wisselingen: één tempo en 4/4. Dan rekent alles zoals vroeger. */
  readonly constant: boolean;
  /** Het tempo op maat 0. */
  readonly bpm: number;
  readonly tempos: readonly TempoPoint[];
  readonly meters: readonly MeterPoint[];
  private readonly barDur: number;
  private readonly ms: MeterSeg[];
  private readonly ts: TempoSeg[];

  constructor(src: TempoSource) {
    this.bpm = clampBpm(src.bpm ?? DEFAULT_BPM);
    this.tempos = cleanTempos(src.tempos);
    this.meters = cleanMeters(src.meters);
    this.barDur = 240 / this.bpm;
    // Maatsoorten: zonder punt op 0 begint het in 4/4.
    const meters = this.meters[0]?.bar === 0 ? this.meters : [{ bar: 0, num: 4, den: 4 }, ...this.meters];
    this.ms = [];
    for (const m of meters) {
      const prev = this.ms[this.ms.length - 1];
      const q = prev ? prev.q + (m.bar - prev.bar) * prev.qpb : 0;
      this.ms.push({ bar: m.bar, q, qpb: (m.num * 4) / m.den, num: m.num, den: m.den });
    }
    this.constant = this.tempos.length === 0 && this.ms.length === 1 && this.ms[0].num === 4 && this.ms[0].den === 4;
    // Tempo: punten in kwartnoten, dan de stukken ertussen.
    const pts = [{ q: 0, bpm: this.bpm, ramp: false }, ...this.tempos.map((p) => ({ q: this.qAt(p.bar), bpm: p.bpm, ramp: !!p.ramp }))];
    this.ts = [];
    let t = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const n = pts[i + 1];
      const k = n && n.ramp && n.q > p.q + 1e-12 ? (n.bpm - p.bpm) / (n.q - p.q) : 0;
      this.ts.push({ q: p.q, t, bpm: p.bpm, k });
      if (n) t += span(p.bpm, k, n.q - p.q);
    }
  }

  // ---------------------------------------------------------------- maten en kwartnoten

  private meterSeg(bar: number): MeterSeg {
    let s = this.ms[0];
    for (const m of this.ms) {
      if (m.bar <= bar + 1e-9) s = m;
      else break;
    }
    return s;
  }

  /** Een plek in maten als kwartnoten vanaf maat 0. */
  qAt(bar: number): number {
    const s = this.meterSeg(bar);
    return s.q + (bar - s.bar) * s.qpb;
  }

  /** Kwartnoten terug naar een plek in maten. */
  barOfQ(q: number): number {
    let s = this.ms[0];
    for (const m of this.ms) {
      if (m.q <= q + 1e-9) s = m;
      else break;
    }
    return s.bar + (q - s.q) / s.qpb;
  }

  /** De maatsoort op een plek. */
  meterAt(bar: number): { num: number; den: number } {
    const s = this.meterSeg(Math.floor(bar + 1e-9));
    return { num: s.num, den: s.den };
  }

  /** Hoeveel kwartnoten maat `bar` (het hele getal eronder) duurt. */
  quartersIn(bar: number): number {
    return this.meterSeg(Math.floor(bar + 1e-9)).qpb;
  }

  // ---------------------------------------------------------------- kwartnoten en seconden

  private tempoSegQ(q: number): TempoSeg {
    let s = this.ts[0];
    for (const x of this.ts) {
      if (x.q <= q + 1e-12) s = x;
      else break;
    }
    return s;
  }

  secOfQ(q: number): number {
    if (q <= 0) return (q * 60) / this.bpm;
    const s = this.tempoSegQ(q);
    return s.t + span(s.bpm, s.k, q - s.q);
  }

  qOfSec(t: number): number {
    if (t <= 0) return (t * this.bpm) / 60;
    let s = this.ts[0];
    for (const x of this.ts) {
      if (x.t <= t + 1e-12) s = x;
      else break;
    }
    const dt = t - s.t;
    if (Math.abs(s.k) < 1e-12) return s.q + (dt * s.bpm) / 60;
    return s.q + (s.bpm * (Math.exp((s.k * dt) / 60) - 1)) / s.k;
  }

  /** Het tempo op een plek in maten (in een ramp: het tempo op dat moment). */
  bpmAt(bar: number): number {
    if (this.constant || bar <= 0) return this.bpm;
    const q = this.qAt(bar);
    const s = this.tempoSegQ(q);
    return s.bpm + s.k * (q - s.q);
  }

  // ---------------------------------------------------------------- maten en seconden

  /** Waar een plek in maten valt, in seconden vanaf maat 0. */
  sec(bar: number): number {
    if (this.constant) return bar * this.barDur;
    return this.secOfQ(this.qAt(bar));
  }

  /** Welke plek in maten er op een tijdstip klinkt. */
  bar(sec: number): number {
    if (this.constant) return sec / this.barDur;
    return this.barOfQ(this.qOfSec(sec));
  }

  /** Seconden van maat `a` tot maat `b`. */
  secBetween(a: number, b: number): number {
    if (this.constant) return (b - a) * this.barDur;
    return this.sec(b) - this.sec(a);
  }

  /** Kwartnoten van maat `a` tot maat `b`. */
  quartersBetween(a: number, b: number): number {
    if (this.constant) return (b - a) * 4;
    return this.qAt(b) - this.qAt(a);
  }

  /** Seconden van kwartnoot `qa` tot kwartnoot `qb` (gerekend vanaf maat `bar`, zonder wisselingen precies als vroeger). */
  secOfQuarters(bar: number, qa: number, qb: number): number {
    if (this.constant) return (qb - qa) * (this.barDur / 4);
    const q0 = this.qAt(bar);
    return this.secOfQ(q0 + qb) - this.secOfQ(q0 + qa);
  }

  /** De plek `seconds` na maat `from`. */
  barAfter(from: number, seconds: number): number {
    if (this.constant) return from + seconds / this.barDur;
    return this.bar(this.sec(from) + seconds);
  }

  /** Hoe lang maat `bar` (het hele getal eronder) duurt, in seconden. */
  barSeconds(bar: number): number {
    const i = Math.floor(bar + 1e-9);
    return this.secBetween(i, i + 1);
  }

  /** Is er iets dat wisselt (een tempo of een maatsoort)? */
  get changes(): boolean {
    return !this.constant;
  }

  // ---------------------------------------------------------------- raster

  /**
   * Op het raster. `grid` is in maten zoals de studio hem kiest: 1 is een maat,
   * 0,25 een kwartnoot, 0,125 een achtste (de noot is `grid * 4` kwartnoten,
   * dus in 6/8 is 0,25 twee achtsten). Nul is vrij. Nooit voor het begin. Negatief is een raster op beelden van video:
   * -25 is elk beeld op 25 fps (src/lib/timecode.ts, `gridSnap` in EditWindow).
   */
  snap(pos: number, grid: number): number {
    if (!grid) return Math.max(0, pos);
    if (grid < 0) return Math.max(0, this.bar(Math.round(this.sec(Math.max(0, pos)) * -grid - 1e-9) / -grid));
    if (this.constant || grid >= 1) return Math.max(0, Math.round(pos / grid) * grid);
    const i = Math.max(0, Math.floor(pos + 1e-9));
    // Stapjes vanaf het begin van de maat, in maten; de laatste mag korter zijn.
    const step = (grid * 4) / this.quartersIn(i);
    const into = pos - i;
    const n = Math.round(into / step);
    return Math.max(0, Math.min(i + 1, i + n * step));
  }

  /** De tellen van maat `bar` als plekken in maten (de eerste is de maat zelf). */
  beatsIn(bar: number): number[] {
    const { num } = this.meterAt(bar);
    return Array.from({ length: num }, (_, k) => bar + k / num);
  }

  // ---------------------------------------------------------------- tellers

  /** Maat | tel | tick, vanaf een (de tel is een noemer-noot van de maatsoort). */
  bbt(pos: number): { bar: number; beat: number; tick: number } {
    const p = Math.max(0, pos);
    const eps = 1e-9;
    const bar = Math.floor(p + eps);
    const { num } = this.meterAt(bar);
    const inBeats = (p - bar) * num;
    const beat = Math.floor(inBeats + eps);
    const tick = Math.floor((inBeats - beat) * 960 + eps);
    return { bar: bar + 1, beat: Math.min(beat, num - 1) + 1, tick: Math.min(tick, 959) };
  }

  /** Voor de motor: maatsoorten als delen (met het tempo daar, voor een oudere motor) plus de tempopunten. */
  toEngine(): EngineTempo {
    const sections = this.ms.map((m) => ({ startBar: m.bar, bpm: this.bpmAt(m.bar), num: m.num, den: m.den }));
    if (!this.tempos.length) return { sections };
    return { sections, tempos: [{ bar: 0, bpm: this.bpm, ramp: false }, ...this.tempos.map((p) => ({ bar: p.bar, bpm: p.bpm, ramp: !!p.ramp }))] };
  }
}

/** Seconden over `dq` kwartnoten vanaf tempo `bpm` dat per kwartnoot `k` verandert. */
function span(bpm: number, k: number, dq: number): number {
  if (Math.abs(k) < 1e-12) return (dq * 60) / bpm;
  return (60 / k) * Math.log((bpm + k * dq) / bpm);
}

const cache = new WeakMap<object, { bpm: number | undefined; tempos: unknown; meters: unknown; map: TimeMap }>();

/** De kaart van een project; dezelfde zolang tempo, tempos en meters niet veranderen. */
export function timeMap(d: TempoSource): TimeMap {
  const hit = cache.get(d);
  if (hit && hit.bpm === d.bpm && hit.tempos === d.tempos && hit.meters === d.meters) return hit.map;
  const map = new TimeMap(d);
  cache.set(d, { bpm: d.bpm, tempos: d.tempos, meters: d.meters, map });
  return map;
}

/** Een kaart met alleen een tempo (4/4), voor wat nog geen project kent. */
export const constantMap = (bpm: number) => new TimeMap({ bpm });
