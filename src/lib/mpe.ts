// MPE en note expression (stap 7 van docs/pianoroll.md): per noot toonhoogte, druk en timbre (`Note.expr`). Naar een
// plug-in of extern instrument gaat dat als MPE (MIDI Polyphonic Expression, MIDI 1.0): elke noot een eigen kanaal
// (2 tot 16, de onderste zone), met daarop pitch bend (bereik 48 halve tonen), kanaal-aftertouch en CC 74. Vooraf de
// MPE-configuratie (RPN 6 op kanaal 1) en het bend-bereik (RPN 0). De motor zet het kanaal van een noot in
// `NoteSpec::ch` en dat van een controller in de soort (`soort | kanaal << 4`); VST3 maakt er note expression van.
// Heeft een noot alleen druk (geen bend of timbre, zoals een opname met polyfone aftertouch), dan hoeft het geen MPE te
// zijn: de druk gaat als aftertouch per toets (soort 4, `polyOut`) op het kanaal van het spoor; de sampler krijgt de druk
// altijd zo. Zonder React; nagerekend in scripts/verify-mpe.ts.

import { audibleNotes, BEATS_PER_BAR, type ExprPt, type MidiClip, type NoteExpr } from "./midi";
import type { CcEvent } from "./midiCc";
import type { TimeMap } from "./tempoMap";

/** Het bend-bereik van een MPE-kanaal in halve tonen (de standaard van de MPE-norm). */
export const MPE_BEND = 48;
/** Aantal ledenkanalen (2 tot 16). */
export const MPE_MEMBERS = 15;
/** Stap waarmee een lijn tussen twee punten wordt uitgeschreven, in tellen. */
export const EXPR_STEP = 1 / 32;
export type ExprKind = keyof NoteExpr;
export const EXPR_KINDS: ExprKind[] = ["bend", "press", "timbre"];
/** Waar een lijn staat zonder punten (de waarde bij het aanslaan). */
export const EXPR_DEFAULT: Record<ExprKind, number> = { bend: 0, press: 0, timbre: 64 };
export const EXPR_RANGE: Record<ExprKind, [number, number]> = { bend: [-MPE_BEND, MPE_BEND], press: [0, 127], timbre: [0, 127] };

const EPS = 1e-9;

/** De waarde van een lijn op `at` (tellen vanaf het begin van de noot): recht tussen punten, vlak ervoor en erna. */
export function exprAt(pts: ExprPt[] | undefined, at: number, dflt: number): number {
  if (!pts?.length) return dflt;
  if (at <= pts[0].at) return pts[0].v;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (at <= b.at) return b.at - a.at < EPS ? b.v : a.v + ((b.v - a.v) * (at - a.at)) / (b.at - a.at);
  }
  return pts[pts.length - 1].v;
}

/** Een lijn netjes: op volgorde, binnen de noot en het bereik, tijden op een miljoenste. Leeg wordt undefined. */
export function cleanExpr(kind: ExprKind, pts: ExprPt[] | undefined, length: number): ExprPt[] | undefined {
  const [lo, hi] = EXPR_RANGE[kind];
  const out = (pts ?? [])
    .filter((p) => Number.isFinite(p.at) && Number.isFinite(p.v) && p.at >= -EPS && p.at <= length + EPS)
    .map((p) => ({ at: Math.round(Math.max(0, Math.min(length, p.at)) * 1e6) / 1e6, v: Math.round(Math.max(lo, Math.min(hi, p.v)) * 100) / 100 }))
    .sort((a, b) => a.at - b.at);
  return out.length ? out : undefined;
}

/** Of een noot expressie heeft (een lijn met punten). */
export const hasExpr = (e: NoteExpr | undefined) => !!e && EXPR_KINDS.some((k) => !!e[k]?.length);
/** Of een noot expressie heeft die alleen MPE kan dragen: toonhoogte of timbre (druk kan ook als aftertouch per toets). */
export const needsMpe = (e: NoteExpr | undefined) => !!e && (!!e.bend?.length || !!e.timbre?.length);
/** Of een spoor MPE nodig heeft: een klinkende noot met bend of timbre. */
export const usesMpe = (clips: MidiClip[] | undefined) => !!clips?.some((c) => c.notes.some((n) => !n.mute && needsMpe(n.expr)));
/** Of een spoor druk per noot heeft (dan zonder MPE: aftertouch per toets). */
export const usesPress = (clips: MidiClip[] | undefined) => !!clips?.some((c) => c.notes.some((n) => !n.mute && !!n.expr?.press?.length));

/** Soort van een controller voor aftertouch per toets (`shm::CTL_POLY`): nummer is de toets. */
export const CTL_POLY = 4;

/**
 * De druklijn van een noot als stappen [tel vanaf het begin van de noot, waarde 0 tot 127]: de beginwaarde op 0, dan per
 * `EXPR_STEP` tel alleen waar de afgeronde waarde verandert. Leeg zonder druk. Gedeeld door `polyOut` en .mid (smf.ts).
 */
export function pressSteps(pts: ExprPt[] | undefined, qLen: number): [number, number][] {
  if (!pts?.length) return [];
  let last = Math.round(exprAt(pts, 0, 0));
  const out: [number, number][] = [[0, last]];
  for (let q = EXPR_STEP; q < qLen - EPS; q += EXPR_STEP) {
    const v = Math.round(exprAt(pts, q, 0));
    if (v !== last) out.push([q, v]);
    last = v;
  }
  return out;
}

/**
 * Druk per noot als aftertouch per toets (soort `CTL_POLY`, nummer de toets) op het kanaal van het spoor, in seconden:
 * alleen noten met een druklijn. Na het eind van de noot niets meer (de toets kan dan een andere noot zijn).
 */
export function polyOut(clips: MidiClip[] | undefined, map: TimeMap): CcEvent[] {
  const out: CcEvent[] = [];
  for (const c of clips ?? []) {
    const at = map.sec(c.start);
    const beat = map.barSeconds(0) / BEATS_PER_BAR;
    const sec = (q: number) => (map.constant ? at + q * beat : at + map.secOfQuarters(c.start, 0, q));
    for (const n of audibleNotes(c, map)) for (const [q, v] of pressSteps(n.expr?.press, n.length)) out.push([sec(n.start + q), CTL_POLY, n.pitch, v]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** Een toonhoogte in halve tonen als pitch bend van 14 bits (8192 is het midden). */
export const bend14 = (st: number) => Math.max(0, Math.min(16383, Math.round(8192 + (st / MPE_BEND) * 8192)));

/** Een event met een kanaal: de soort draagt het kanaal (zie src lib comment bovenaan). */
const ev = (sec: number, kind: number, ch: number, num: number, v: number): CcEvent => [sec, kind | (ch << 4), num, v];

/**
 * De MPE-configuratie aan het begin: onderste zone met 15 ledenkanalen (RPN 6 op kanaal 1) en bend-bereik 48 op de
 * leden (RPN 0 op kanaal 2). Net voor 0 en elk een fractie later, zodat de volgorde blijft (de motor zet ze op monster 0).
 */
export function mpeConfig(): CcEvent[] {
  const seq: [number, number, number][] = [[0, 101, 0], [0, 100, 6], [0, 6, MPE_MEMBERS], [1, 101, 0], [1, 100, 0], [1, 6, MPE_BEND]];
  return seq.map(([ch, num, v], i) => ev(-(seq.length - i) * 1e-6, 0, ch, num, v));
}

export interface MpeNote {
  start: number;
  length: number;
  pitch: number;
  vel: number;
  rel?: number;
  /** Kanaal 1 tot 15 (MIDI 2 tot 16). */
  ch: number;
}

/**
 * Noten met expressie als MPE: elke noot een eigen ledenkanaal (het kanaal dat het langst vrij is, anders het kanaal
 * dat het eerst vrijkomt), op het begin van de noot de beginwaarden en daarna de lijnen, uitgeschreven per
 * `EXPR_STEP` tel. `notes` in seconden zoals `notesInSeconds`, `ccs` met kanaal; samen met `mpeConfig` ervoor.
 */
export function mpeOut(clips: MidiClip[] | undefined, map: TimeMap): { notes: MpeNote[]; ccs: CcEvent[] } {
  type Raw = { start: number; length: number; pitch: number; vel: number; rel?: number; expr?: NoteExpr; sec: (q: number) => number; q0: number; qLen: number };
  const raw: Raw[] = [];
  for (const c of clips ?? []) {
    const at = map.sec(c.start);
    const beat = map.barSeconds(0) / BEATS_PER_BAR;
    const sec = (q: number) => (map.constant ? at + q * beat : at + map.secOfQuarters(c.start, 0, q));
    for (const n of audibleNotes(c, map)) {
      const s = sec(n.start);
      raw.push({ start: s, length: sec(n.start + n.length) - s, pitch: n.pitch, vel: n.vel, ...(n.rel ? { rel: n.rel } : {}), expr: n.expr, sec, q0: n.start, qLen: n.length });
    }
  }
  raw.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  // Per kanaal: wanneer het vrijkomt.
  const free = Array.from({ length: MPE_MEMBERS }, () => -Infinity);
  const notes: MpeNote[] = [];
  const ccs: CcEvent[] = [...mpeConfig()];
  for (const r of raw) {
    let k = free.findIndex((f) => f <= r.start + EPS);
    if (k >= 0) {
      // Van de vrije het kanaal dat het langst vrij is (de naklank van de vorige noot stoort het minst).
      for (let i = 0; i < MPE_MEMBERS; i++) if (free[i] <= r.start + EPS && free[i] < free[k]) k = i;
    } else {
      k = free.indexOf(Math.min(...free));
    }
    free[k] = r.start + r.length;
    const ch = k + 1;
    notes.push({ start: r.start, length: r.length, pitch: r.pitch, vel: r.vel, ...(r.rel ? { rel: r.rel } : {}), ch });
    // Beginwaarden net voor de noot (de motor zet controllers vóór noten op hetzelfde monster).
    for (const kind of EXPR_KINDS) {
      const pts = r.expr?.[kind];
      const at = (q: number) => r.sec(r.q0 + q);
      const put = (sec: number, v: number) => {
        if (kind === "bend") ccs.push(ev(sec, 1, ch, 0, bend14(v)));
        else if (kind === "press") ccs.push(ev(sec, 2, ch, 0, Math.round(v)));
        else ccs.push(ev(sec, 0, ch, 74, Math.round(v)));
      };
      put(r.start, exprAt(pts, 0, EXPR_DEFAULT[kind]));
      if (!pts?.length) continue;
      // De lijn uitschrijven binnen de noot: alleen waar hij verandert.
      let last = exprAt(pts, 0, EXPR_DEFAULT[kind]);
      for (let q = EXPR_STEP; q < r.qLen - EPS; q += EXPR_STEP) {
        const v = exprAt(pts, q, EXPR_DEFAULT[kind]);
        const out = kind === "bend" ? bend14(v) : Math.round(v);
        if (out !== (kind === "bend" ? bend14(last) : Math.round(last))) put(at(q), v);
        last = v;
      }
    }
  }
  // Op tijd, en op hetzelfde moment in de volgorde waarin ze erin kwamen.
  const order = new Map(ccs.map((c, i) => [c, i]));
  ccs.sort((a, b) => a[0] - b[0] || order.get(a)! - order.get(b)!);
  return { notes, ccs };
}
