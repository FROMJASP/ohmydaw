// Sporen "zoals in" een DAW (Customize > Tracks, 6-12-2026; Jasper: "In ableton ziet een track er in je edit window
// bijv heel anders uit dan in pro tools"). Per DAW twee delen: Edit (spoorkop, regions, tijdlijn) en Mixer (strook).
// Edit komt uit het uiterlijk van het DAW-thema (themes.ts, gemeten in ronde 3 en 4 van docs/themes.md) plus welke
// onderdelen de kop toont, in welke volgorde de knoppen staan en aan welke kant de koppen staan. Zonder React.

import { cleanLook, type Look, type MixSection, type TrackButton } from "./look";
import { BUILT_IN_THEMES, type BuiltInTheme } from "./themes";
import { DEFAULT_PARTS, LAYOUT_TEMPLATES, layoutNow, setLayout, type Layout, type TrackPart } from "./layout";
import type { Theme } from "./themeClean";

/** Wat onder Edit tracks staat: alles van een spoor in het Edit-venster. */
export const EDIT_KEYS = ["head", "clips", "title", "wave", "corners", "inset", "strip", "names", "density", "buttons", "grid", "selection", "playhead", "velocity", "btnOrder"] as const;
/** Wat onder Mixer tracks staat. */
export const MIX_KEYS = ["mixWidth", "mixOrder", "mixHide"] as const;
export type TrackTab = "edit" | "mixer";

export interface TrackPreset {
  id: string;
  /** De DAW, zoals hij heet. */
  name: string;
  /** Het DAW-thema waar het uiterlijk van Edit uit komt. */
  theme: string;
  btnOrder: TrackButton[];
  parts: Partial<Record<TrackPart, boolean>>;
  headers: "left" | "right";
  mixer: Pick<Look, "mixWidth" | "mixOrder" | "mixHide">;
}

const O = (...k: TrackButton[]) => k;
const M = (...k: MixSection[]) => k;
const off = { rec: false, monitor: false, phase: false, lanes: false, input: false, takeCount: false, volume: false, pan: false, inserts: false };

export const TRACK_PRESETS: TrackPreset[] = [
  { id: "ohmydaw", name: "OhMyDAW", theme: "ohmydaw-dark", btnOrder: O("mute", "solo", "rec", "monitor", "phase"), parts: { ...DEFAULT_PARTS }, headers: LAYOUT_TEMPLATES.default.parts.headers, mixer: { mixWidth: "normal", mixOrder: M("ins", "snd", "io", "pn", "bt", "fd"), mixHide: [] } },
  // Pro Tools: R I S M in de kop, geen fader; Mix: inserts, sends, I/O, pan, knoppen, fader.
  { id: "protools", name: "Pro Tools", theme: "classic-pro-dark", btnOrder: O("rec", "monitor", "solo", "mute", "phase"), parts: { ...off, rec: true, monitor: true, input: true, takeCount: true }, headers: "left", mixer: { mixWidth: "normal", mixOrder: M("ins", "snd", "io", "pn", "bt", "fd"), mixHide: [] } },
  // Logic: M S R I; channel strip: input, audio FX, sends, pan, fader met knoppen eronder.
  { id: "logic", name: "Logic Pro", theme: "aluminium", btnOrder: O("mute", "solo", "rec", "monitor", "phase"), parts: { ...off, rec: true, monitor: true, volume: true, pan: true }, headers: "left", mixer: { mixWidth: "narrow", mixOrder: M("io", "ins", "snd", "pn", "fd", "bt"), mixHide: [] } },
  // Ableton: koppen rechts, activator (M), solo, arm, met volume en pan; mixer zonder inserts (die staan in de devices).
  { id: "ableton", name: "Ableton Live", theme: "session-grey", btnOrder: O("mute", "solo", "rec", "monitor", "phase"), parts: { ...off, rec: true, volume: true, pan: true }, headers: "right", mixer: { mixWidth: "narrow", mixOrder: M("io", "snd", "pn", "bt", "fd", "ins"), mixHide: M("ins") } },
  // Cubase: M S R en monitor; MixConsole: routing, inserts, sends, pan, knoppen, fader.
  { id: "cubase", name: "Cubase", theme: "console-dark", btnOrder: O("mute", "solo", "rec", "monitor", "phase"), parts: { ...off, rec: true, monitor: true, phase: true }, headers: "left", mixer: { mixWidth: "normal", mixOrder: M("io", "ins", "snd", "pn", "bt", "fd"), mixHide: [] } },
  // Studio One: M S R en monitor met een volumeschuif; console: inserts, sends, pan, knoppen, fader, I/O eronder.
  { id: "studioone", name: "Studio One", theme: "slate-dark", btnOrder: O("mute", "solo", "rec", "monitor", "phase"), parts: { ...off, rec: true, monitor: true, volume: true }, headers: "left", mixer: { mixWidth: "normal", mixOrder: M("ins", "snd", "pn", "bt", "fd", "io"), mixHide: [] } },
  // REAPER: alles in de kop (arm, monitor, fase, volume, pan, ingang); mixer: FX, sends, I/O, pan, fader, knoppen.
  { id: "reaper", name: "REAPER", theme: "workshop-dark", btnOrder: O("rec", "monitor", "phase", "mute", "solo"), parts: { ...off, rec: true, monitor: true, phase: true, input: true, volume: true, pan: true }, headers: "left", mixer: { mixWidth: "narrow", mixOrder: M("ins", "snd", "io", "pn", "fd", "bt"), mixHide: [] } },
  // FL Studio: playlist-sporen met alleen M en S; mixer smal: pan, fader, knoppen (inserts en sends in een eigen paneel).
  { id: "fl", name: "FL Studio", theme: "pattern-dark", btnOrder: O("mute", "solo", "rec", "monitor", "phase"), parts: { ...off, rec: true }, headers: "left", mixer: { mixWidth: "narrow", mixOrder: M("pn", "bt", "fd", "ins", "snd", "io"), mixHide: M("ins", "snd", "io") } },
  // Bitwig: arm, S, M en monitor met volume; mixer: sends, pan, knoppen, fader, I/O onderaan, geen inserts.
  { id: "bitwig", name: "Bitwig Studio", theme: "modular-dark", btnOrder: O("rec", "solo", "mute", "monitor", "phase"), parts: { ...off, rec: true, volume: true, pan: true }, headers: "left", mixer: { mixWidth: "narrow", mixOrder: M("snd", "pn", "bt", "fd", "io", "ins"), mixHide: M("ins") } },
];

/** De DAW van een ingebouwd thema ("Pro Tools Classic" en "REAPER 5" horen bij hun DAW): zo staan Dark en Light naast elkaar. */
export function dawOf(t: BuiltInTheme | Theme): string {
  const like = "like" in t ? t.like : undefined;
  return like ? like.replace(/ (Classic|\d+)$/, "") : "OhMyDAW";
}
/** De preset bij een thema (Session Light hoort bij Ableton Live). */
export function presetForTheme(t: BuiltInTheme | Theme): TrackPreset | undefined {
  const d = dawOf(t);
  return TRACK_PRESETS.find((p) => p.name === d);
}

/** Het hele uiterlijk dat een preset geeft (Edit uit zijn thema, plus de knopvolgorde en de mixer). */
export function presetLook(p: TrackPreset): Look {
  const th = BUILT_IN_THEMES.find((t) => t.id === p.theme);
  return cleanLook({ ...th?.look, btnOrder: p.btnOrder, ...p.mixer });
}

/** Een preset in een indeling zetten: alleen het deel van die tab (of allebei). Scrolling en de rest blijven. */
export function withPreset(l: Layout, p: TrackPreset, tab: TrackTab | "both", base?: Partial<Look>): Layout {
  const now = cleanLook(l.look), from = base ? cleanLook({ ...base, btnOrder: p.btnOrder, ...p.mixer }) : presetLook(p);
  const look = { ...now } as Record<string, unknown>;
  const keys: readonly string[] = tab === "edit" ? EDIT_KEYS : tab === "mixer" ? MIX_KEYS : [...EDIT_KEYS, ...MIX_KEYS];
  for (const k of keys) look[k] = (from as unknown as Record<string, unknown>)[k];
  const edit = tab !== "mixer";
  return { ...l, look: cleanLook(look), ...(edit ? { parts: { ...DEFAULT_PARTS, ...p.parts } as Record<TrackPart, boolean>, headers: p.headers } : {}) };
}
export function applyPreset(p: TrackPreset, tab: TrackTab | "both") {
  setLayout(withPreset(layoutNow(), p, tab));
}

/** Of de indeling precies deze preset is (voor die tab). */
export function presetMatches(l: Layout, p: TrackPreset, tab: TrackTab): boolean {
  const want = withPreset(l, p, tab);
  const a = cleanLook(l.look), b = cleanLook(want.look);
  const keys: readonly string[] = tab === "edit" ? EDIT_KEYS : MIX_KEYS;
  const same = keys.every((k) => JSON.stringify((a as unknown as Record<string, unknown>)[k]) === JSON.stringify((b as unknown as Record<string, unknown>)[k]));
  if (!same || tab === "mixer") return same;
  return l.headers === want.headers && JSON.stringify(l.parts) === JSON.stringify(want.parts);
}

/** Of twee indelingen dezelfde sporen geven (uiterlijk, onderdelen en kant). */
export function sameTracks(a: Layout, b: Layout): boolean {
  return JSON.stringify(cleanLook(a.look)) === JSON.stringify(cleanLook(b.look)) && a.headers === b.headers && JSON.stringify(a.parts) === JSON.stringify(b.parts);
}

/** Wat er in elk kaartje van Customize staat (CustomizeWindow.tsx); Reset zet alleen dat terug naar OhMyDAW. */
export const CARD_KEYS = {
  header: ["head", "density", "buttons", "names", "strip", "btnOrder"],
  regions: ["clips", "title", "wave", "corners", "inset"],
  timeline: ["grid", "selection", "playhead"],
  roll: ["velocity"],
  mixer: MIX_KEYS,
} as const satisfies Record<string, readonly (keyof Look)[]>;
export type CardWithLook = keyof typeof CARD_KEYS;

function cardDefault(l: Layout, card: CardWithLook): Layout {
  const def = presetLook(TRACK_PRESETS[0]) as unknown as Record<string, unknown>;
  const look = { ...cleanLook(l.look) } as unknown as Record<string, unknown>;
  for (const k of CARD_KEYS[card]) look[k] = def[k];
  const p = TRACK_PRESETS[0];
  return { ...l, look: cleanLook(look), ...(card === "header" ? { headers: p.headers, parts: { ...DEFAULT_PARTS, ...p.parts } as Record<TrackPart, boolean> } : {}) };
}
export function resetCard(card: CardWithLook) {
  setLayout(cardDefault(layoutNow(), card));
}
export function cardIsDefault(card: CardWithLook): boolean {
  const l = layoutNow();
  return sameTracks({ ...l, look: cleanLook(l.look) }, cardDefault(l, card));
}
