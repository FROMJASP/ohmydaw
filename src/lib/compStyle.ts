// Comping-stijlen (docs/comping.md, "Per DAW"): hoe takebanen eruitzien en hoe je kiest, zoals je het uit je eigen DAW
// kent. Het model blijft één (regions per comp, compSwipe.ts); een stijl bepaalt alleen weergave en bediening. Per
// indeling (`Layout.comping`), dus per workspace. Zonder React, zodat scripts/verify-compstyle.ts het narekent.

import { regionEnd, type Region, type RegionTime } from "./regions";
import type { TimeMap } from "./tempoMap";

export const COMP_STYLES = ["ohmydaw", "logic", "protools", "cubase", "ableton", "studioone", "reaper"] as const;
export type CompStyleId = (typeof COMP_STYLES)[number];

export interface CompStyle {
  name: string;
  /** De nieuwste take bovenaan (Logic, Pro Tools) of onderaan (Cubase, Ableton, Studio One, REAPER). */
  newestFirst: boolean;
  /** Elke take een eigen kleur, op zijn baan en op de comp (Logic). Anders de kleur van het spoor. */
  takeColors: boolean;
  /** Vegen zet het stuk meteen in de comp; `promote`: eerst een stuk kiezen, dan het pijltje of de sneltoets (Pro Tools, Ableton). */
  apply: "swipe" | "promote";
  /** De naam van een take in een gekleurd label (Logic, Ableton) of als gewone tekst. */
  label: "tag" | "text";
  /** Comps heten met een letter: A, B, C (Logic, REAPER). */
  letters: boolean;
  /** Pijltje per baan dat het gekozen stuk (of de hele take) naar de comp zet (Pro Tools, Studio One). */
  arrow: boolean;
  /** Wat niet klinkt: gedimd (`dim`), zonder kleur (`grey`, Cubase en REAPER) of gewoon (`none`, Pro Tools). */
  unused: "dim" | "grey" | "none";
  /** Tijdens vegen een vakje met Position en Length (Logic). */
  tip: boolean;
  /** Hoe een baan heet: de take, of de playlist met spoornaam en nummer (Pro Tools), of laag (Studio One), of baan (Cubase, REAPER). */
  lane: "take" | "playlist" | "layer" | "lane";
}

export const COMP_STYLE: Record<CompStyleId, CompStyle> = {
  ohmydaw: { name: "OhMyDAW", newestFirst: true, takeColors: false, apply: "swipe", label: "text", letters: false, arrow: false, unused: "dim", tip: false, lane: "take" },
  logic: { name: "Logic Pro", newestFirst: true, takeColors: true, apply: "swipe", label: "tag", letters: true, arrow: false, unused: "dim", tip: true, lane: "take" },
  protools: { name: "Pro Tools", newestFirst: true, takeColors: false, apply: "promote", label: "text", letters: false, arrow: true, unused: "none", tip: false, lane: "playlist" },
  cubase: { name: "Cubase", newestFirst: false, takeColors: false, apply: "swipe", label: "text", letters: false, arrow: false, unused: "grey", tip: false, lane: "lane" },
  ableton: { name: "Ableton Live", newestFirst: false, takeColors: false, apply: "promote", label: "tag", letters: false, arrow: false, unused: "dim", tip: false, lane: "take" },
  studioone: { name: "Studio One", newestFirst: false, takeColors: false, apply: "swipe", label: "text", letters: false, arrow: true, unused: "dim", tip: false, lane: "layer" },
  reaper: { name: "REAPER", newestFirst: false, takeColors: false, apply: "swipe", label: "text", letters: true, arrow: false, unused: "grey", tip: false, lane: "lane" },
};

export function cleanCompStyle(x: unknown): CompStyleId | undefined {
  return (COMP_STYLES as readonly string[]).includes(x as string) ? (x as CompStyleId) : undefined;
}

export function compStyle(id: CompStyleId | undefined): CompStyle {
  return COMP_STYLE[id ?? "ohmydaw"];
}

/** A, B, ... Z, AA, AB: de letter van comp `i` (vanaf 0). */
export function compLetter(i: number): string {
  let n = Math.max(0, Math.floor(i));
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** De naam van een nieuwe comp: "Comp A" in een stijl met letters, anders de gewone naam. */
export function compNameFor(style: CompStyle, n: number, plain: (n: number) => string): string {
  return style.letters ? `Comp ${compLetter(n - 1)}` : plain(n);
}

/**
 * De kleur van take `k` (vanaf 0, in opnamevolgorde) in een stijl met kleuren per take: de kleuren van de sporen,
 * vanaf de kleur na die van het spoor, zodat de eerste take niet de kleur van het spoor heeft.
 */
export function takeColor(palette: readonly string[], trackColorIndex: number, k: number): string {
  const n = palette.length;
  return palette[(((trackColorIndex + 1 + k) % n) + n) % n];
}

/** De volgorde van de banen: `ids` in opnamevolgorde, de nieuwste boven of onder. */
export function laneOrder<T>(items: T[], newestFirst: boolean): T[] {
  return newestFirst ? [...items].reverse() : [...items];
}

/** De naam van baan `k` (vanaf 0, opnamevolgorde) in een stijl. Pro Tools: "Vocal.03" (twee cijfers). */
export function laneName(style: CompStyle, k: number, takeName: string, trackName: string): string {
  switch (style.lane) {
    case "playlist": return `${trackName}.${String(k + 1).padStart(2, "0")}`;
    case "layer": return `Layer ${k + 1}`;
    case "lane": return takeName;
    default: return takeName;
  }
}

/** Wat het pijltje of de sneltoets naar de comp zet: het gekozen stuk, of zonder keuze de hele take. In maten, `[van, tot)`. */
export function promoteSpan(sel: { from: number; to: number } | null, take: { from: number; to: number }): [number, number] {
  if (sel && Math.abs(sel.to - sel.from) > 1e-6) return [Math.min(sel.from, sel.to), Math.max(sel.from, sel.to)];
  return [take.from, take.to + 1];
}

/**
 * Naar de vorige of volgende take wisselen voor het stuk van de comp onder `at` (zoals Ctrl/Cmd+pijl in Ableton): het
 * stuk blijft, de take wordt de buur in `order` (de volgorde van de banen op het scherm) die dat stuk helemaal heeft.
 * Geeft het stuk en de nieuwe take, of null.
 */
export function cycleTake(
  comp: Region[],
  at: number,
  order: { id: string; from: number; to: number }[],
  dir: 1 | -1,
  rt: RegionTime,
): { from: number; to: number; takeId: string } | null {
  const eps = 1e-6;
  const hit = comp.find((x) => x.start <= at + eps && regionEnd(x, rt) > at + eps);
  if (!hit) return null;
  const from = hit.start;
  const to = regionEnd(hit, rt);
  const covers = (t: { from: number; to: number }) => t.from <= from + eps && t.to + 1 >= to - eps;
  const i = order.findIndex((t) => t.id === hit.takeId);
  if (i < 0) return null;
  for (let k = 1; k < order.length; k++) {
    const t = order[(((i + dir * k) % order.length) + order.length) % order.length];
    if (t.id !== hit.takeId && covers(t)) return { from, to, takeId: t.id };
  }
  return null;
}

/**
 * Position en Length zoals in Logic: maat, tel, zestiende in de tel en tick (240 per zestiende). Position telt vanaf
 * 1 1 1 1, Length vanaf 0 0 0 0. In een andere noemer dan 4 is een tel een noemer-noot, net als in Logic.
 */
export function logicPos(map: TimeMap, pos: number): string {
  const p = Math.max(0, pos);
  const bar = Math.floor(p + 1e-9);
  const { num } = map.meterAt(bar);
  const [beat, div, tick] = beatDivTick((p - bar) * num);
  return `${bar + 1} ${beat + 1} ${div + 1} ${tick + 1}`;
}

export function logicLen(map: TimeMap, from: number, to: number): string {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const startBar = Math.floor(a + 1e-9);
  const { num } = map.meterAt(startBar);
  // In tellen van de maatsoort van het begin (Logic telt een lengte ook zo).
  const beatsAll = (b - a) * num;
  const bars = Math.floor(beatsAll / num + 1e-9);
  const [beat, div, tick] = beatDivTick(beatsAll - bars * num);
  return `${bars} ${beat} ${div} ${tick}`;
}

function beatDivTick(beats: number): [number, number, number] {
  const ticksAll = Math.round(beats * 960);
  const beat = Math.floor(ticksAll / 960);
  const rest = ticksAll - beat * 960;
  const div = Math.floor(rest / 240);
  return [beat, div, rest - div * 240];
}
