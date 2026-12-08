// MIDI opnemen en invoeren (stap 5 van docs/pianoroll.md, deel a): het toetsenbord van de computer als keyboard
// (musical typing), stapinvoer in de piano roll en samenvoegen van een opname met het blok dat er al lag. Geen React;
// het rekenwerk staat in scripts/verify-midirecord.ts.

import { midiClipId, noteId, recordedClip, type ExprPt, type MidiClip, type Note, type NoteExpr, type RecordedNote } from "./midi";
import { cleanPoints, type CcLane, type CcLanes, type CcPoint } from "./midiCc";
import { cleanExpr, CTL_POLY, MPE_BEND, type ExprKind } from "./mpe";
import type { TimeMap } from "./tempoMap";

// ---------------------------------------------------------------- musical typing

/**
 * De toetsen van het computertoetsenbord als pianotoetsen, zoals Logic en Ableton: de middelste letterrij is wit
 * (A is de C), de rij erboven zwart. Op `KeyboardEvent.code`, dus gelijk op QWERTY, AZERTY en Dvorak.
 */
export const TYPING_KEYS: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
  KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
};
/** Octaaf omlaag en omhoog, aanslag zachter en harder (zoals Ableton en Logic). */
export const TYPING_CONTROL = { KeyZ: "octDown", KeyX: "octUp", KeyC: "velDown", KeyV: "velUp" } as const;
export const TYPING_LETTER: Record<string, string> = Object.fromEntries(Object.keys(TYPING_KEYS).map((c) => [c, c === "Semicolon" ? ";" : c === "Quote" ? "'" : c.slice(3)]));

export interface TypingState {
  /** De toonhoogte van de A-toets (een C). */
  base: number;
  vel: number;
}
export const TYPING_DEFAULT: TypingState = { base: 60, vel: 100 };

/** De noot van een toets, of null; nooit buiten 0 tot 127. */
export function typingPitch(code: string, st: TypingState): number | null {
  const k = TYPING_KEYS[code];
  if (k === undefined) return null;
  const p = st.base + k;
  return p >= 0 && p <= 127 ? p : null;
}

/** Een bedieningstoets (Z, X, C, V) toepassen. Octaaf van C-1 tot C8, aanslag in stappen van 20 tussen 1 en 127. */
export function typingControl(code: string, st: TypingState): TypingState | null {
  const c = TYPING_CONTROL[code as keyof typeof TYPING_CONTROL];
  if (!c) return null;
  if (c === "octDown") return { ...st, base: Math.max(0, st.base - 12) };
  if (c === "octUp") return { ...st, base: Math.min(108, st.base + 12) };
  if (c === "velDown") return { ...st, vel: Math.max(1, st.vel - 20) };
  return { ...st, vel: Math.min(127, st.vel === 1 ? 20 : st.vel + 20) };
}

export function cleanTyping(x: unknown): TypingState {
  const o = (x ?? {}) as Partial<TypingState>;
  const base = typeof o.base === "number" && Number.isFinite(o.base) ? Math.max(0, Math.min(108, Math.round(o.base / 12) * 12)) : TYPING_DEFAULT.base;
  const vel = typeof o.vel === "number" && Number.isFinite(o.vel) ? Math.max(1, Math.min(127, Math.round(o.vel))) : TYPING_DEFAULT.vel;
  return { base, vel };
}

// ---------------------------------------------------------------- stapinvoer

/** Noten die zo kort na elkaar komen (ms) vallen op dezelfde stap: een akkoord. */
export const CHORD_MS = 60;

/**
 * Stapinvoer: een noot op `at` (tellen in het blok) met de lengte van een stap. `chord` zegt of hij bij de vorige
 * aanslag hoort (dan blijft de stap staan). Geeft de noten en de plek voor de volgende aanslag.
 */
export function stepInsert(notes: Note[], at: number, step: number, pitch: number, vel: number, chord: boolean): { notes: Note[]; at: number; id: string } {
  const pos = chord ? at - step : at;
  const id = noteId();
  // Dezelfde toon op dezelfde plek: niet dubbel.
  const rest = notes.filter((n) => !(n.pitch === pitch && Math.abs(n.start - pos) < 1e-9));
  return { notes: [...rest, { id, pitch, start: pos, length: step, vel }].sort((a, b) => a.start - b.start || a.pitch - b.pitch), at: pos + step, id };
}

/** Een rust: de plek schuift een stap op. Terug: de noten van de laatste stap weg en de plek een stap terug. */
export function stepBack(notes: Note[], at: number, step: number): { notes: Note[]; at: number } {
  const pos = Math.max(0, at - step);
  return { notes: notes.filter((n) => !(n.start >= pos - 1e-9 && n.start < at - 1e-9)), at: pos };
}

// ---------------------------------------------------------------- samenvoegen

/** Tellen tussen twee plekken in maten (de maatsoort telt mee). */
const quarters = (map: TimeMap, a: number, b: number) => (map.changes ? map.quartersBetween(a, b) : (b - a) * 4);

/**
 * Een opname samenvoegen met een blok dat er al lag (Merge in Logic en Cubase): de noten erbij op hun plek, het blok
 * groeit naar voren of naar achteren tot de opname erin past. Het blok houdt zijn id, kleur en controllers.
 */
export function mergeRecorded(target: MidiClip, rec: MidiClip, map: TimeMap): MidiClip {
  let t: MidiClip = { ...target, notes: target.notes.map((n) => ({ ...n })) };
  // Naar voren groeien: eerst de offset opmaken (de inhoud die er al voor lag), dan de noten opschuiven.
  if (rec.start < t.start - 1e-9) {
    const d = t.start - rec.start;
    const off = t.offset ?? 0;
    const used = Math.min(off, d);
    const shift = quarters(map, rec.start, t.start) - used * 4;
    t = {
      ...t,
      start: rec.start,
      bars: t.bars + d,
      offset: off - used || undefined,
      notes: shift > 1e-9 ? t.notes.map((n) => ({ ...n, start: n.start + shift })) : t.notes,
      ...(t.cc && shift > 1e-9 ? { cc: Object.fromEntries(Object.entries(t.cc).map(([k, pts]) => [k, pts!.map((p) => ({ ...p, at: p.at + shift }))])) } : {}),
    };
    if (t.offset === undefined) delete t.offset;
  }
  const recEnd = rec.start + rec.bars;
  if (recEnd > t.start + t.bars + 1e-9) t = { ...t, bars: recEnd - t.start };
  // Waar tel nul van de opname in de inhoud van het blok ligt.
  const base = quarters(map, t.start, rec.start) + (t.offset ?? 0) * 4;
  const added = rec.notes.map((n) => ({ ...n, id: noteId(), start: n.start + base }));
  // Controllers: wat je opnam vervangt die baan over de lengte van de opname (twee keer het modwiel door elkaar is ruis).
  const cc = mergeLanes(t.cc, rec.cc, base, quarters(map, rec.start, rec.start + rec.bars));
  return { ...t, ...(cc ? { cc } : {}), notes: [...t.notes, ...added].sort((a, b) => a.start - b.start || a.pitch - b.pitch) };
}

// ---------------------------------------------------------------- controllers opnemen

/** Een opgenomen controller op de tijdbalk (maten): soort 0 CC, 1 pitch bend, 2 aftertouch, 3 program, 4 aftertouch per
 * toets (`num` de toets; wordt de druklijn van die noot, `polyExpr`). */
export interface RecordedCc {
  at: number;
  kind: number;
  num: number;
  v: number;
}

const laneOf = (c: RecordedCc): CcLane | null => (c.kind === 0 ? (c.num <= 119 ? (`cc${c.num}` as CcLane) : null) : c.kind === 1 ? "bend" : c.kind === 2 ? "pressure" : c.kind === 3 ? "program" : null);

/** Controllers tussen `from` en `end` (maten) als banen, in tellen vanaf `from`. Undefined als er niets is. */
export function recordedCcs(ccs: RecordedCc[], from: number, end: number): CcLanes | undefined {
  const lanes: Partial<Record<CcLane, CcPoint[]>> = {};
  for (const c of ccs) {
    if (c.at < from - EARLY || c.at >= end - 1e-9) continue;
    const k = laneOf(c);
    if (!k) continue;
    (lanes[k] ??= []).push({ at: (Math.max(c.at, from) - from) * 4, v: c.v });
  }
  const out: CcLanes = {};
  for (const [k, pts] of Object.entries(lanes) as [CcLane, CcPoint[]][]) {
    const clean = cleanPoints(k, pts);
    if (clean) out[k] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}
const EARLY = 1 / 32;

/**
 * Een opname als blok met noten en controllers (zoals `recordedClip`): zonder lus tot de hele maat na de laatste noot of
 * controller, in een lus precies de lus. Null als er niets is.
 */
export function recordedWithCc(notes: RecordedNote[], ccs: RecordedCc[], from: number, to: number | null = null): MidiClip | null {
  const inside = notes.filter((n) => n.start >= from - EARLY && (to === null || n.start < to - 1e-9) && n.length > 0);
  const ctl = ccs.filter((c) => c.at >= from - EARLY && (to === null || c.at < to - 1e-9) && laneOf(c));
  if (!inside.length && !ctl.length) return null;
  const last = Math.max(...inside.map((n) => n.start + n.length), ...ctl.map((c) => c.at + 1e-6));
  const end = to ?? Math.max(Math.floor(from) + 1, Math.ceil(last - 1e-9));
  const clip = recordedClip(inside, from, end) ?? { id: midiClipId(), start: from, bars: end - from, notes: [] };
  const cc = recordedCcs(ctl, from, end);
  return cc ? { ...clip, cc } : clip;
}

/** Banen `rec` (tellen vanaf `base` in de inhoud) over die van het blok: binnen `[base, base + len)` vervangt de opname. */
function mergeLanes(cc: CcLanes | undefined, rec: CcLanes | undefined, base: number, len: number): CcLanes | undefined {
  if (!rec) return cc;
  const out: CcLanes = { ...cc };
  for (const [k, pts] of Object.entries(rec) as [CcLane, CcPoint[]][]) {
    const keep = (out[k] ?? []).filter((p) => p.at < base - 1e-9 || p.at >= base + len - 1e-9);
    out[k] = cleanPoints(k, [...keep, ...pts.map((p) => ({ ...p, at: p.at + base }))]);
  }
  return out;
}

// ---------------------------------------------------------------- MPE opnemen

/** Zo ver voor de aanslag mag een expressiewaarde komen (een MPE-keyboard stuurt bend en timbre vlak voor de noot). */
const MPE_EARLY = 1 / 256;

/** Welke expressie een controller op een ledenkanaal is: pitch bend, kanaal-aftertouch of CC 74. */
const exprOf = (c: RecordedCc): ExprKind | null => (c.kind === 1 ? "bend" : c.kind === 2 ? "press" : c.kind === 0 && c.num === 74 ? "timbre" : null);

/**
 * MPE-invoer naar `Note.expr`. Speelt de opname op twee of meer kanalen (een MPE-keyboard geeft elke noot een eigen
 * kanaal), dan wordt pitch bend (bereik `MPE_BEND`), aftertouch en CC 74 op het kanaal van een klinkende noot de lijn van
 * die noot, in tellen vanaf zijn begin. Zulke controllers zonder klinkende noot (het uitklinken) vallen weg; de rest
 * (sustain, het modwiel, alles op één kanaal) blijft een baan. Eén kanaal: alles blijft zoals het was.
 */
export function mpeExpr<N extends RecordedNote & { ch?: number; lap?: number }, C extends RecordedCc & { ch?: number; lap?: number }>(notes0: N[], ccs0: C[]): { notes: (N & { expr?: NoteExpr })[]; ccs: C[] } {
  const { notes, ccs } = polyExpr(notes0, ccs0);
  if (new Set(notes.map((n) => n.ch ?? 0)).size < 2) return { notes, ccs };
  const memberCh = new Set(notes.map((n) => n.ch ?? 0));
  const lines = new Map<N, Partial<Record<ExprKind, { at: number; v: number }[]>>>();
  const rest: C[] = [];
  for (const c of ccs) {
    const k = exprOf(c);
    const ch = c.ch ?? 0;
    if (!k || !memberCh.has(ch)) {
      rest.push(c);
      continue;
    }
    // De noot op dit kanaal die nu klinkt (de laatst begonnen als er twee overlappen).
    let hit: N | undefined;
    for (const n of notes) if ((n.ch ?? 0) === ch && c.at >= n.start - MPE_EARLY && c.at < n.start + n.length && (!hit || n.start > hit.start)) hit = n;
    if (!hit) continue;
    const v = k === "bend" ? ((c.v - 8192) / 8192) * MPE_BEND : c.v;
    const l = lines.get(hit) ?? {};
    (l[k] ??= []).push({ at: Math.max(0, (c.at - hit.start) * 4), v });
    lines.set(hit, l);
  }
  const out = notes.map((n) => {
    const l = lines.get(n);
    if (!l) return n;
    const expr: NoteExpr = { ...n.expr };
    for (const [k, pts] of Object.entries(l) as [ExprKind, ExprPt[]][]) {
      // Gelijke tijden: de laatste wint (zo stuurt een keyboard een waarde bij).
      const byAt = new Map<number, number>();
      for (const p of pts) byAt.set(Math.round(p.at * 1e6) / 1e6, p.v);
      const clean = cleanExpr(k, [...byAt].map(([at, v]) => ({ at, v })), n.length * 4);
      if (clean) expr[k] = clean;
    }
    return { ...n, expr };
  });
  return { notes: out, ccs: rest };
}

/**
 * Polyfone aftertouch naar `Note.expr.press`: druk op een toets (soort 4, nummer de toets) wordt de druklijn van de noot
 * die op dat kanaal (en in die lusronde) op die toets klinkt, in tellen vanaf zijn begin. Druk zonder klinkende noot valt
 * weg (een keyboard stuurt nog even na bij het loslaten). Alle andere controllers blijven zoals ze waren.
 */
export function polyExpr<N extends RecordedNote & { ch?: number; lap?: number }, C extends RecordedCc & { ch?: number; lap?: number }>(notes: N[], ccs: C[]): { notes: (N & { expr?: NoteExpr })[]; ccs: C[] } {
  if (!ccs.some((c) => c.kind === CTL_POLY)) return { notes, ccs };
  const lines = new Map<N, ExprPt[]>();
  const rest: C[] = [];
  for (const c of ccs) {
    if (c.kind !== CTL_POLY) {
      rest.push(c);
      continue;
    }
    let hit: N | undefined;
    for (const n of notes) {
      if (n.pitch !== c.num || (n.ch ?? 0) !== (c.ch ?? 0) || (n.lap ?? 0) !== (c.lap ?? 0)) continue;
      if (c.at >= n.start - MPE_EARLY && c.at < n.start + n.length && (!hit || n.start > hit.start)) hit = n;
    }
    if (!hit) continue;
    const l = lines.get(hit) ?? [];
    l.push({ at: Math.max(0, (c.at - hit.start) * 4), v: c.v });
    lines.set(hit, l);
  }
  const out = notes.map((n) => {
    const pts = lines.get(n);
    if (!pts) return n;
    const byAt = new Map<number, number>();
    for (const p of pts) byAt.set(Math.round(p.at * 1e6) / 1e6, p.v);
    const press = cleanExpr("press", [...byAt].map(([at, v]) => ({ at, v })), n.length * 4);
    return press ? { ...n, expr: { ...n.expr, press } } : n;
  });
  return { notes: out, ccs: rest };
}

/** Het MIDI-blok waarmee een opname samengaat: het eerste dat de opname raakt (patroonblokken niet). */
export function mergeTarget<C extends { id: string; start: number; bars: number }>(list: C[], rec: MidiClip, isMidi: (c: C) => boolean): C | undefined {
  return list.find((c) => isMidi(c) && c.start < rec.start + rec.bars - 1e-9 && c.start + c.bars > rec.start + 1e-9);
}

// ---------------------------------------------------------------- takes per lusronde (stap 5b)

/**
 * Opnemen in een lus met de stand Takes: elke ronde blijft bewaard in het blok (`laps`), de laatste ronde met noten
 * klinkt. Noten in maten op de tijdbalk met hun ronde (de motor legt ze al binnen de lus). Null zonder noten.
 */
export function lapClip(notes: (RecordedNote & { lap: number })[], from: number, to: number, ccs: (RecordedCc & { lap: number })[] = []): MidiClip | null {
  const rounds = [...new Set([...notes.map((n) => n.lap), ...ccs.map((c) => c.lap)])].sort((a, b) => a - b);
  const laps: Note[][] = [];
  const lapCc: (CcLanes | undefined)[] = [];
  for (const r of rounds) {
    const c = recordedWithCc(notes.filter((n) => n.lap === r), ccs.filter((x) => x.lap === r), from, to);
    if (!c || (!c.notes.length && !c.cc)) continue;
    laps.push(c.notes);
    lapCc.push(c.cc);
  }
  if (!laps.length) return null;
  const clip = recordedWithCc(notes, ccs, from, to)!;
  const last = laps.length - 1;
  const out: MidiClip = { ...clip, notes: laps[last].map((n) => ({ ...n })), ...(laps.length > 1 ? { laps, lap: last } : {}) };
  if (lapCc[last]) out.cc = lapCc[last];
  else delete out.cc;
  if (laps.length > 1 && lapCc.some(Boolean)) out.lapCc = lapCc;
  return out;
}

/** De controllers van alle rondes samen: per baan de punten van elke ronde na elkaar (de latere ronde wint op een tel). */
function allLapCc(lapCc: (CcLanes | undefined)[]): CcLanes | undefined {
  const out: Partial<Record<CcLane, CcPoint[]>> = {};
  for (const cc of lapCc) for (const [k, pts] of Object.entries(cc ?? {}) as [CcLane, CcPoint[]][]) (out[k] ??= []).push(...pts);
  const clean: CcLanes = {};
  for (const [k, pts] of Object.entries(out) as [CcLane, CcPoint[]][]) {
    const c = cleanPoints(k, pts);
    if (c) clean[k] = c;
  }
  return Object.keys(clean).length ? clean : undefined;
}

/** Alle rondes samen (nieuwe id's). */
function allLaps(laps: Note[][]): Note[] {
  return laps.flat().map((n) => ({ ...n, id: noteId() })).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/**
 * Een andere ronde laten klinken (`i`, of -1 voor alle samen). Wat je aan de klinkende ronde veranderde gaat eerst
 * terug in zijn ronde; bij "alle samen" niet (dat is afgeleid).
 */
export function pickLap(c: MidiClip, i: number): MidiClip {
  const laps = c.laps;
  if (!laps || laps.length < 2 || i === (c.lap ?? laps.length - 1) || i < -1 || i >= laps.length) return c;
  const cur = c.lap ?? laps.length - 1;
  const kept = cur >= 0 ? laps.map((l, k) => (k === cur ? c.notes.map((n) => ({ ...n })) : l)) : laps;
  const out: MidiClip = { ...c, laps: kept, lap: i, notes: i < 0 ? allLaps(kept) : kept[i].map((n) => ({ ...n, id: noteId() })) };
  if (c.lapCc) {
    const keptCc = cur >= 0 ? c.lapCc.map((x, k) => (k === cur ? c.cc : x)) : c.lapCc;
    out.lapCc = keptCc;
    const cc = i < 0 ? allLapCc(keptCc) : keptCc[i];
    if (cc) out.cc = cc;
    else delete out.cc;
  }
  return out;
}

/**
 * Waar een Capture MIDI-blok komt: in een lus de lus, anders van de maat van de eerste noot tot na de laatste.
 * Null zonder noten.
 */
export function captureRange(notes: RecordedNote[], loop: { from: number; to: number } | null): { from: number; to: number | null } | null {
  if (!notes.length) return null;
  if (loop && loop.to > loop.from) return { from: loop.from, to: loop.to };
  return { from: Math.max(0, Math.floor(Math.min(...notes.map((n) => n.start)) + 1e-9)), to: null };
}
