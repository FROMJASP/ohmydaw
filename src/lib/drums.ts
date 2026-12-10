// De drumsequencer, zoals de channel rack van FL Studio: per klank een rij
// stappen, per stap hoe hard. Patronen staan als blokken op de tijdlijn van een
// drumspoor en herhalen zich over de lengte van het blok. Het rekenwerk (waar
// valt elke slag, met swing) staat los van de browser en wordt nagerekend in
// scripts/verify-theory.ts.

import type { TimeMap } from "./tempoMap";
import type { DrumSound } from "./drumSynth";
import { DRUM_SOUNDS } from "./drumSynth";
import { notesInSeconds, type MidiClip } from "./midi";

/** Zestien stappen per maat: zestienden in 4/4. */
export const STEPS_PER_BAR = 16;

export interface Pad {
  id: string;
  sound: DrumSound;
  volumeDb?: number;
  pan?: number;
  /** Stemmen in halve tonen, door sneller of langzamer af te spelen. */
  tune?: number;
  mute?: boolean;
  /** De MIDI-noot die deze pad stuurt naar een instrument-plug-in; zonder: de GM-noot van zijn klank. */
  note?: number;
  /** Een sample in plaats van de gerekende klank (docs/sampler.md, stap 2): de take met het geluid. */
  sample?: { take: string; name?: string };
  /** Uitsterven in ms (rechtlijnig naar stil); zonder: de hele klank. */
  decay?: number;
  /** Choke-groep 1 tot 8: een slag kapt de vorige van de groep af (zoals open en dicht hi-hat). */
  choke?: number;
}

export interface Pattern {
  id: string;
  name: string;
  /** 16 (één maat) of 32 (twee maten). */
  steps: number;
  /** Swing als fractie: 0,5 is recht, 2/3 is triolengevoel, 0,75 het maximum. */
  swing: number;
  /** Op zestienden (16) of op achtsten (8) swingen. */
  swingOn: 8 | 16;
  /** Per pad een rij sterktes, 0 is stil. */
  hits: Record<string, number[]>;
}

export interface DrumKit {
  pads: Pad[];
  patterns: Pattern[];
}

/** Een blok op de tijdlijn: een patroon dat zich herhaalt over `bars` maten. */
export interface DrumClip {
  id: string;
  patternId: string;
  start: number;
  bars: number;
  /** Waar in het patroon het blok begint, in maten (na knippen of links bijsnijden). */
  offset?: number;
}

/** De fase van een blok binnen zijn patroon, tussen 0 en de lengte van het patroon. */
export function clipPhase(c: DrumClip, len: number): number {
  const o = c.offset ?? 0;
  return len > 0 ? ((o % len) + len) % len : 0;
}

/**
 * Een blok in tweeën knippen op maat `at` (binnen het blok). Het rechterdeel
 * speelt het patroon verder vanaf dezelfde plek, dus je hoort niets veranderen.
 */
/** Wat drumblokken en MIDI-blokken gemeen hebben: een plek, een lengte en een begin in de inhoud (in maten). */
export interface ClipBase {
  id: string;
  start: number;
  bars: number;
  offset?: number;
}

/**
 * Hoeveel de inhoud van een blok verschuift (in patroonmaten van vier kwartnoten) als
 * zijn begin van maat `a` naar maat `b` gaat. Zonder wisselingen gewoon `b - a`.
 */
export function contentShift(map: TimeMap, a: number, b: number): number {
  return map.changes ? map.quartersBetween(a, b) / 4 : b - a;
}

export function splitClip<C extends ClipBase>(c: C, at: number, newId: string, map: TimeMap): [C, C & { offset: number }] | null {
  if (at <= c.start + 1e-9 || at >= c.start + c.bars - 1e-9) return null;
  const left = { ...c, bars: at - c.start };
  const right = { ...c, id: newId, start: at, bars: c.start + c.bars - at, offset: (c.offset ?? 0) + contentShift(map, c.start, at) };
  return [left, right];
}

/** De sterktes die je kunt kiezen: normaal, accent en ghost. */
export const VELOCITY = { normal: 0.8, accent: 1, ghost: 0.45 };

export function patternBars(p: Pattern): number {
  return p.steps / STEPS_PER_BAR;
}

/**
 * Waar een stap valt binnen zijn patroon, in seconden. Met swing schuift elke
 * tweede zestiende (of achtste) naar achteren: bij 2/3 ligt hij op een triool.
 */
export function stepTime(step: number, stepDur: number, swing: number, swingOn: 8 | 16): number {
  const unit = swingOn === 8 ? 2 : 1;
  const straight = step * stepDur;
  if (step % (2 * unit) !== unit) return straight;
  return straight + (Math.max(0.5, Math.min(0.75, swing)) - 0.5) * 2 * unit * stepDur;
}

export interface Hit {
  padId: string;
  /** Seconden vanaf maat `origin`. */
  time: number;
  velocity: number;
}

/**
 * Alle slagen van een drumspoor tussen maat `from` en `to`, in tijd vanaf maat
 * `origin`. Een blok herhaalt zijn patroon tot het eind van het blok.
 */
export function hitsInRange(
  clips: DrumClip[],
  patterns: Pattern[],
  from: number,
  to: number,
  origin: number,
  map: TimeMap,
): Hit[] {
  // Zonder wisselingen precies als vroeger; anders in kwartnoten: een stap is een
  // zestiende, een patroonmaat vier kwartnoten, ook als de maatsoort anders is.
  if (map.changes) return hitsInQuarters(clips, patterns, from, to, origin, map);
  const barDur = map.barSeconds(0);
  const stepDur = barDur / STEPS_PER_BAR;
  const out: Hit[] = [];
  for (const c of clips) {
    const p = patterns.find((x) => x.id === c.patternId);
    if (!p || c.start >= to || c.start + c.bars <= from) continue;
    const len = patternBars(p);
    // Waar herhaling 0 van het patroon zou beginnen; het blok kan midden in een herhaling starten.
    const phase = clipPhase(c, len);
    const base = c.start - phase;
    for (let rep = 0; base + rep * len < c.start + c.bars - 1e-9; rep++) {
      const repStart = base + rep * len;
      if (repStart + len <= c.start + 1e-9) continue;
      for (const [padId, row] of Object.entries(p.hits)) {
        for (let step = 0; step < p.steps; step++) {
          const v = row[step] ?? 0;
          if (v <= 0) continue;
          const bar = repStart + step / STEPS_PER_BAR;
          // Alleen binnen het blok en binnen het gevraagde stuk.
          if (bar < c.start - 1e-9 || bar >= c.start + c.bars - 1e-9 || bar < from - 1e-9 || bar >= to - 1e-9) continue;
          const time = (repStart - origin) * barDur + stepTime(step, stepDur, p.swing, p.swingOn);
          out.push({ padId, time, velocity: v });
        }
      }
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** `hitsInRange` met een tempokaart die wisselt: alles via kwartnoten. */
function hitsInQuarters(clips: DrumClip[], patterns: Pattern[], from: number, to: number, origin: number, map: TimeMap): Hit[] {
  const t0 = map.sec(origin);
  const qf = map.qAt(from);
  const qt = map.qAt(to);
  const out: Hit[] = [];
  for (const c of clips) {
    const p = patterns.find((x) => x.id === c.patternId);
    if (!p || c.start >= to || c.start + c.bars <= from) continue;
    const len = patternBars(p) * 4;
    const qs = map.qAt(c.start);
    const qe = map.qAt(c.start + c.bars);
    // Waar herhaling 0 van het patroon zou beginnen, in kwartnoten.
    const base = qs - clipPhase(c, patternBars(p)) * 4;
    for (let rep = 0; base + rep * len < qe - 1e-9; rep++) {
      const repStart = base + rep * len;
      if (repStart + len <= qs + 1e-9) continue;
      for (const [padId, row] of Object.entries(p.hits)) {
        for (let step = 0; step < p.steps; step++) {
          const v = row[step] ?? 0;
          if (v <= 0) continue;
          const q = repStart + step / 4;
          if (q < qs - 1e-9 || q >= qe - 1e-9 || q < qf - 1e-9 || q >= qt - 1e-9) continue;
          const time = map.secOfQ(repStart + stepTime(step, 0.25, p.swing, p.swingOn)) - t0;
          out.push({ padId, time, velocity: v });
        }
      }
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

// ---------------------------------------------------------------- grooves

export type GrooveId =
  | "rock" | "pop" | "house" | "boombap" | "funk" | "onedrop" | "halftime" | "bossa" | "shuffle"
  | "trap" | "drill" | "dnb" | "dubstep" | "edm" | "techno" | "amapiano" | "reggaeton";

/** Genres eerst, zoals de Loop Starter van FL Studio; daarna de grooves die er al waren. */
export const GENRES: GrooveId[] = ["amapiano", "dnb", "drill", "dubstep", "edm", "boombap", "house", "reggaeton", "techno", "trap"];
export const CLASSIC_GROOVES: GrooveId[] = ["rock", "pop", "funk", "halftime", "shuffle", "onedrop", "bossa"];

/**
 * Bekende grooves, één of twee maten (16 of 32 stappen van een zestiende). X is een accent, x normaal, o een
 * ghost-noot, een punt is stil. `bpm` is het tempo waarin het genre meestal staat; de sequencer zet het project
 * daarop als "Set tempo" aan staat. Trap, drill en dubstep tellen in halve tijd: de snare op 3 van elke maat.
 */
export const GROOVES: Record<GrooveId, { swing: number; swingOn: 8 | 16; bpm: number; rows: Partial<Record<DrumSound, string>> }> = {
  rock: { swing: 0.5, swingOn: 16, bpm: 120, rows: { kick: "x.......x.x.....", snare: "....X.......X...", hatClosed: "x.x.x.x.x.x.x.x." } },
  pop: { swing: 0.5, swingOn: 16, bpm: 110, rows: { kick: "x.....x.x.......", snare: "....X.......X...", hatClosed: "x.x.x.x.x.x.x.x." } },
  house: { swing: 0.5, swingOn: 16, bpm: 124, rows: { kick: "X...X...X...X...", clap: "....x.......x...", hatClosed: "x...x...x...x...", hatOpen: "..x...x...x...x." } },
  boombap: { swing: 0.6, swingOn: 16, bpm: 90, rows: { kick: "x......x..x.....", snare: "....X.......X...", hatClosed: "xoxoxoxoxoxoxoxo" } },
  funk: { swing: 0.55, swingOn: 16, bpm: 100, rows: { kick: "x.....x...x..x..", snare: "....X..o.o..X..o", hatClosed: "XoxoXoxoXoxoXoxo" } },
  onedrop: { swing: 0.6, swingOn: 8, bpm: 75, rows: { kick: "........X.......", snare: "........x.......", hatClosed: "x.x.x.x.x.x.x.x." } },
  halftime: { swing: 0.5, swingOn: 16, bpm: 140, rows: { kick: "x.........x.....", snare: "........X.......", hatClosed: "x.x.x.x.x.x.x.x." } },
  bossa: { swing: 0.5, swingOn: 16, bpm: 130, rows: { kick: "x..xx..xx..xx..x", snare: "o..o..o...o..o..", hatClosed: "x.x.x.x.x.x.x.x." } },
  shuffle: { swing: 2 / 3, swingOn: 8, bpm: 110, rows: { kick: "x.......x.......", snare: "....X.......X...", hatClosed: "x.x.x.x.x.x.x.x." } },
  trap: {
    swing: 0.5, swingOn: 16, bpm: 140,
    rows: {
      kick: "x......x..x.....x.x.......x..x..",
      clap: "........X...............X.......",
      hatClosed: "x.x.x.x.x.xxx.x.x.x.x.x.xxxxx.xx",
    },
  },
  drill: {
    swing: 0.5, swingOn: 16, bpm: 142,
    rows: {
      kick: "x.........x.......x.....x.......",
      snare: "........X...........X.......X...",
      hatClosed: "x..x..x.x..x..x.x..x..x.x..x.x..",
    },
  },
  dnb: {
    swing: 0.5, swingOn: 16, bpm: 174,
    rows: {
      kick: "x.........x.....x.........x..x..",
      snare: "....X.......X.......X.......X..o",
      hatClosed: "x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.",
      crash: "x...............................",
    },
  },
  dubstep: {
    swing: 0.5, swingOn: 16, bpm: 140,
    rows: {
      kick: "x.........x.....x.....x.........",
      snare: "........X...............X.......",
      hatClosed: "x.x.x.x.x.x.x.x.x.x.x.x.x.x.xxxx",
      crash: "x...............................",
    },
  },
  edm: { swing: 0.5, swingOn: 16, bpm: 128, rows: { kick: "X...X...X...X...", clap: "....X.......X...", hatClosed: "xo.oxo.oxo.oxo.o", hatOpen: "..x...x...x...x." } },
  techno: { swing: 0.5, swingOn: 16, bpm: 130, rows: { kick: "X...X...X...X...", clap: "....o.......o...", hatClosed: "oo.oxo.ooo.oxo.x", hatOpen: "..x...x...x...x.", tomLow: "...........x...." } },
  amapiano: {
    swing: 0.56, swingOn: 16, bpm: 112,
    rows: {
      kick: "x.......x.......x.......x.......",
      clap: "....x.......x.......x.......x...",
      hatClosed: "xoxoxoxoxoxoxoxoxoxoxoxoxoxoxoxo",
      tomLow: "......x..x....x.......x..x...x.x",
    },
  },
  reggaeton: { swing: 0.5, swingOn: 16, bpm: 95, rows: { kick: "X...X...X...X...", snare: "...x..x....x..x.", hatClosed: "x.x.x.x.x.x.x.x." } },
};

/** Hoeveel stappen een groove beslaat: 32 als een rij twee maten heeft, anders 16. */
export function grooveSteps(id: GrooveId): 16 | 32 {
  return Object.values(GROOVES[id].rows).some((r) => (r?.length ?? 0) > 16) ? 32 : 16;
}

const LEVEL: Record<string, number> = { X: VELOCITY.accent, x: VELOCITY.normal, o: VELOCITY.ghost };

/** Een groove als patroon op deze pads. Pads zonder rij in de groove blijven stil. */
export function grooveHits(id: GrooveId, pads: Pad[], steps = 16): Record<string, number[]> {
  const g = GROOVES[id];
  const out: Record<string, number[]> = {};
  for (const pad of pads) {
    const row = g.rows[pad.sound] ?? "";
    out[pad.id] = Array.from({ length: steps }, (_, i) => (row.length ? LEVEL[row[i % row.length]] ?? 0 : 0));
  }
  return out;
}

/** Een nieuw drumspoor: de acht klanken en een eerste patroon met een popgroove. */
export function defaultKit(patternName: string): DrumKit {
  const pads: Pad[] = DRUM_SOUNDS.map((sound) => ({ id: sound, sound }));
  return {
    pads,
    patterns: [{ id: "p1", name: patternName, steps: 16, swing: GROOVES.pop.swing, swingOn: GROOVES.pop.swingOn, hits: grooveHits("pop", pads) }],
  };
}

export function emptyHits(pads: Pad[], steps: number): Record<string, number[]> {
  return Object.fromEntries(pads.map((p) => [p.id, Array.from({ length: steps }, () => 0)]));
}

/** Op het raster in maten; nul is vrij. Nooit voor het begin. */
export function snapBars(pos: number, grid: number): number {
  if (!grid) return Math.max(0, pos);
  return Math.max(0, Math.round(pos / grid) * grid);
}

// ---------------------------------------------------------------- GM-drums

/**
 * De General MIDI-drummap (kanaal 10): welke noot elke klank is. Zo stuurt een patroon elke
 * drum-plug-in (EZdrummer, Superior, een sampler) aan, en speelt de eigen kit MIDI-blokken.
 */
export const GM_NOTE: Record<DrumSound, number> = { kick: 36, snare: 38, clap: 39, hatClosed: 42, hatOpen: 46, tomLow: 45, tomHigh: 50, crash: 49 };

/** Ook deze noten van de GM-map horen bij een klank van de kit (bassdrum 1, elektrische snare, pedaal-hihat, toms, bekkens). */
const GM_ALIAS: Record<number, DrumSound> = { 35: "kick", 40: "snare", 44: "hatClosed", 41: "tomLow", 43: "tomLow", 47: "tomHigh", 48: "tomHigh", 52: "crash", 55: "crash", 57: "crash" };

export const padNote = (pad: Pad) => pad.note ?? GM_NOTE[pad.sound];

/** De pad die een noot speelt: eerst een pad met precies die noot, dan de klank volgens de GM-map. */
export function padForNote(pads: Pad[], pitch: number): Pad | null {
  const exact = pads.find((p) => padNote(p) === pitch);
  if (exact) return exact;
  const sound = (Object.keys(GM_NOTE) as DrumSound[]).find((k) => GM_NOTE[k] === pitch) ?? GM_ALIAS[pitch];
  return (sound && pads.find((p) => p.sound === sound)) || null;
}

/** Hoe lang een drumnoot naar een instrument duurt: kort, zodat hij nooit over de volgende slag op dezelfde toets valt. */
export const DRUM_NOTE_SEC = 0.02;

/**
 * De patroonblokken van een spoor als MIDI-noten in seconden op de tijdbalk, voor een instrument in de
 * motor (een drum-plug-in). Elke slag is de noot van zijn pad; de aanslag is de sterkte maal het volume
 * van de pad. Gedempte pads sturen niets.
 */
export function drumNotes(kit: DrumKit, clips: DrumClip[] | undefined, map: TimeMap): { start: number; length: number; pitch: number; vel: number }[] {
  const list = clips ?? [];
  if (!list.length) return [];
  const end = Math.max(...list.map((c) => c.start + c.bars));
  const out: { start: number; length: number; pitch: number; vel: number }[] = [];
  for (const h of hitsInRange(list, kit.patterns, 0, end, 0, map)) {
    const pad = kit.pads.find((p) => p.id === h.padId);
    if (!pad || pad.mute) continue;
    const vel = Math.max(1, Math.min(127, Math.round(h.velocity * Math.pow(10, (pad.volumeDb ?? 0) / 20) * 127)));
    out.push({ start: h.time, length: DRUM_NOTE_SEC, pitch: padNote(pad), vel });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/**
 * De slagen van één patroonblok als aanslagen voor een groove (piano roll, "Groove from"): tel van het stuk en
 * aanslag 1 tot 127, met de swing van het patroon. Hooguit de eerste `maxBars` maten; gedempte pads tellen niet.
 */
export function drumGrooveHits(kit: DrumKit, clip: DrumClip, map: TimeMap, maxBars = 8): { q: number; v: number }[] {
  const c = { ...clip, bars: Math.min(clip.bars, maxBars) };
  return drumNotes(kit, [c], map).map((n) => ({ q: map.qOfSec(n.start), v: n.vel }));
}

/**
 * MIDI-noten op een spoor met de eigen kit als slagen, zoals `hitsInRange` ze geeft: tussen maat `from`
 * en `to`, in seconden vanaf maat `origin`. Een noot zonder pad (geen klank in de kit) klinkt niet.
 */
export function noteHits(pads: Pad[], clips: MidiClip[] | undefined, from: number, to: number, origin: number, map: TimeMap): Hit[] {
  if (!clips?.length) return [];
  const a = map.sec(from) - 1e-9;
  const b = map.sec(to) - 1e-9;
  const t0 = map.sec(origin);
  const out: Hit[] = [];
  for (const n of notesInSeconds(clips, map)) {
    if (n.start < a || n.start >= b) continue;
    const pad = padForNote(pads, n.pitch);
    if (pad) out.push({ padId: pad.id, time: n.start - t0, velocity: n.vel / 127 });
  }
  return out;
}

// ---------------------------------------------------------------- patronen slepen
// Uit de sequencer naar de tijdlijn, zoals patronen in de playlist van FL Studio (10-12-2026). Tijdens het slepen kan
// de pagina de gegevens niet lezen (alleen het soort), dus het patroon dat gesleept wordt staat ook hier.

export const PATTERN_DRAG = "application/x-ohmydaw-pattern";
let dragging: { track: string; pattern: string; name: string } | null = null;
export const draggingPattern = () => dragging;
export function setDraggingPattern(x: typeof dragging) {
  dragging = x;
}

/**
 * Een patroon naar een andere kit: elke pad van de nieuwe kit krijgt de stappen van de pad met dezelfde id, anders met
 * dezelfde klank; een klank die de bron niet heeft blijft stil.
 */
export function patternFor(src: Pattern, from: DrumKit, to: DrumKit, id: string): Pattern {
  const hits: Record<string, number[]> = {};
  for (const pad of to.pads) {
    const same = from.pads.find((p) => p.id === pad.id) ?? from.pads.find((p) => p.sound === pad.sound);
    const row = same ? src.hits[same.id] : undefined;
    hits[pad.id] = Array.from({ length: src.steps }, (_, i) => row?.[i] ?? 0);
  }
  return { ...src, id, hits };
}
