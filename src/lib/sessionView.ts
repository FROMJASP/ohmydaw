// Session View (docs/sessionview.md), zoals Ableton: clips in vakken (spoor x scène) die op de maat starten. De motor
// speelt gewoon een tijdlijn: `bakeLaunches` maakt van de starts tijdlijn-inhoud, en arrangement record legt precies die
// rekensom vast. Geen React: scripts/verify-sessionview.ts.

import { contentShift } from "./drums";
import type { MidiClip } from "./midi";
import { clearClipsIn, clearRegionsIn, cropRegion, placeClip } from "./rangeEdit";
import { place, regionEnd, type Region, type RegionTime } from "./regions";
import type { SongData } from "./song";
import type { TimeMap } from "./tempoMap";

export interface Scene {
  id: string;
  name: string;
  color?: string;
}
/** Zoals Ableton: Trigger start (loslaten doet niets), Gate speelt zolang je vasthoudt, Toggle start en stopt, Repeat
 * start opnieuw op elke kwantisatiestap zolang je vasthoudt. */
export type LaunchMode = "trigger" | "gate" | "toggle" | "repeat";
export const LAUNCH_MODES: readonly LaunchMode[] = ["trigger", "gate", "toggle", "repeat"];
/** Wat er na een clip gebeurt (Ableton: Follow Action). "jump" gaat naar `jump` (een scène-id). */
export type FollowAction = "none" | "stop" | "again" | "prev" | "next" | "first" | "last" | "any" | "other" | "jump";
export const FOLLOW_ACTIONS: readonly FollowAction[] = ["none", "stop", "again", "prev", "next", "first", "last", "any", "other", "jump"];
export interface Follow {
  a: FollowAction;
  b: FollowAction;
  /** Kans op A in procent (0 tot 100); de rest is B. */
  chance: number;
  /** Na hoeveel maten (vanaf de start); zonder: na de lengte van de clip (Linked). */
  bars?: number;
  /** Doel van "jump" (scène-id). */
  jump?: string;
}
/** Kwantisatie in maten: 8, 4, 2, 1, 1/2, 1/4, 1/8, 1/16. */
export const QUANTS: readonly number[] = [8, 4, 2, 1, 0.5, 0.25, 0.125, 0.0625];
interface ClipCommon {
  id: string;
  name: string;
  bars: number;
  /** Eigen kleur; zonder: die van het spoor. */
  color?: string;
  mode?: LaunchMode;
  /** Eigen kwantisatie in maten; zonder: die van de sessie. */
  quant?: number;
  /** Neemt de plek over van de clip die op dit spoor speelde. */
  legato?: boolean;
  follow?: Follow;
}
/** Een clip in een vak: een region of een MIDI-blok, met de lengte van de lus in maten. */
export type SessionClip = (ClipCommon & { kind: "audio"; region: Region }) | (ClipCommon & { kind: "midi"; clip: MidiClip });
export interface Session {
  scenes: Scene[];
  /** Per spoor, per scène de clip. */
  slots: Record<string, Record<string, SessionClip>>;
  /** Kwantisatie van een start in maten (Global Quantization); zonder: 1. */
  quant?: number;
  /** Follow actions aan (zonder: aan). */
  follow?: boolean;
}
/** Een start: op maat `at` speelt `track` de clip van `scene`, of niets (`scene` null: stoppen), of weer zijn tijdlijn
 * (`scene` "arrangement"). `every`: Repeat, de clip begint elke zoveel maten opnieuw. `auto`: door een follow action. */
export interface Launch {
  track: string;
  scene: string | null;
  at: number;
  every?: number;
  auto?: boolean;
}
export const ARRANGEMENT = "arrangement";

const EPS = 1e-9;

/** De volgende maat vanaf `pos` (een start valt nooit op wat al klinkt); stilstaand: de maat van de cursor zelf. */
export function nextBar(pos: number, playing: boolean): number {
  if (!playing) return Math.max(0, Math.floor(pos + EPS));
  return Math.floor(pos + EPS) + 1;
}

/** De volgende kwantisatiestap vanaf `pos` (spelend altijd erna); stilstaand: de stap waar de cursor in ligt. */
export function nextQuant(pos: number, playing: boolean, q = 1): number {
  if (!(q > 0)) q = 1;
  if (!playing) return Math.max(0, Math.floor(pos / q + EPS) * q);
  return (Math.floor(pos / q + EPS) + 1) * q;
}
export const quantOf = (s: Session | undefined, c?: SessionClip): number => c?.quant ?? s?.quant ?? 1;

/** Een nieuwe sessie: zoals Ableton acht lege scènes (ids s1 tot s8, vast, want zonder opgeslagen sessie tekent elke
 * render een verse). Een project dat al een sessie heeft houdt de zijne. */
export const emptySession = (scenes = 8): Session => ({ scenes: Array.from({ length: scenes }, (_, i) => ({ id: `s${i + 1}`, name: String(i + 1) })), slots: {} });

/** Een region of MIDI-blok als clip: in hele maten (minstens één). */
export function clipFromRegion(id: string, name: string, r: Region, rt: RegionTime): SessionClip {
  const bars = Math.max(1, Math.ceil(regionEnd(r, rt) - r.start - 1e-6));
  return { id, name, kind: "audio", region: { ...r, start: 0 }, bars };
}
export function clipFromMidi(id: string, name: string, c: MidiClip): SessionClip {
  return { id, name, kind: "midi", clip: { ...c, start: 0 }, bars: Math.max(1, Math.ceil(c.bars - 1e-6)) };
}

/** Het eerste lege vak van een spoor (een nieuwe scène als alles vol is). Geeft de scène-id. */
export function firstFree(s: Session, track: string, newScene: () => Scene): string {
  for (const sc of s.scenes) if (!s.slots[track]?.[sc.id]) return sc.id;
  const sc = newScene();
  s.scenes.push(sc);
  return sc.id;
}

/** Hetzelfde toeval overal (motor, export, scherm): uit spoor en plek. */
function chance01(track: string, at: number): number {
  let h = 2166136261;
  const k = `${track}@${Math.round(at * 1e6)}`;
  for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Waar een follow action heen gaat: een scène-id, null (stoppen) of undefined (niets doen). De groep is de clips van dit
 * spoor in de volgorde van de scènes; Next en Previous lopen rond. */
export function followTarget(s: Session, track: string, from: string, f: Follow, r: number): string | null | undefined {
  const act = r * 100 < Math.max(0, Math.min(100, f.chance)) ? f.a : f.b;
  const group = s.scenes.filter((sc) => s.slots[track]?.[sc.id]).map((sc) => sc.id);
  const i = group.indexOf(from);
  if (!group.length) return null;
  const pick = (list: string[]) => list[Math.min(list.length - 1, Math.floor(chance01(track + from, r * 977) * list.length))];
  switch (act) {
    case "none": return undefined;
    case "stop": return null;
    case "again": return from;
    case "next": return group[(i + 1) % group.length];
    case "prev": return group[(i - 1 + group.length) % group.length];
    case "first": return group[0];
    case "last": return group[group.length - 1];
    case "any": return pick(group);
    case "other": return group.length > 1 ? pick(group.filter((x) => x !== from)) : from;
    case "jump": return f.jump && s.slots[track]?.[f.jump] ? f.jump : undefined;
  }
}

/** De starts met wat follow actions er tot maat `until` van maken. Op de maat (zoals de clip zelf), deterministisch. */
export function expandLaunches(s: Session | undefined, launches: readonly Launch[], until: number): Launch[] {
  if (!s || s.follow === false) return [...launches];
  const out: Launch[] = [];
  for (const [track, list] of perTrack(launches)) {
    list.forEach((l, i) => {
      out.push(l);
      const end = Math.min(until, list[i + 1]?.at ?? until);
      let cur = l;
      for (let guard = 0; guard < 4096; guard++) {
        const c = cur.scene && cur.scene !== ARRANGEMENT ? s.slots[track]?.[cur.scene] : undefined;
        if (!c?.follow || cur.every) break;
        const after = c.follow.bars && c.follow.bars > 0 ? c.follow.bars : c.bars;
        const at = cur.at + after;
        if (at >= end - EPS) break;
        const to = followTarget(s, track, cur.scene!, c.follow, chance01(track, at));
        if (to === undefined) break;
        cur = { track, scene: to, at, auto: true };
        out.push(cur);
        if (to === null) break;
      }
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** De starts van één spoor op volgorde; per maat telt de laatste. */
function perTrack(launches: readonly Launch[]): Map<string, Launch[]> {
  const out = new Map<string, Launch[]>();
  for (const l of launches) out.set(l.track, [...(out.get(l.track) ?? []).filter((x) => Math.abs(x.at - l.at) > EPS), l].sort((a, b) => a.at - b.at));
  return out;
}

/**
 * De starts als tijdlijn tot maat `until`: vanaf elke start wordt het spoor leeggemaakt tot de volgende start (of
 * `until`) en de clip erin herhaald. Een start terug naar de tijdlijn laat de tijdlijn vanaf daar staan. Bewerkt een kopie.
 */
export function bakeLaunches(song: SongData, launches: readonly Launch[], until: number, rt: RegionTime, map: TimeMap, newId: () => string): SongData {
  if (!launches.length) return song;
  const d: SongData = { ...song, regions: { ...(song.regions ?? {}) }, midiClips: { ...(song.midiClips ?? {}) }, drumClips: { ...(song.drumClips ?? {}) } };
  const slots = song.session?.slots ?? {};
  for (const [track, list] of perTrack(expandLaunches(song.session, launches, until))) {
    // Wat speelde er (voor legato): begin van de lus en zijn lengte.
    let prev: { start: number; bars: number } | null = null;
    list.forEach((l, i) => {
      const from = l.at;
      const to = Math.min(until, list[i + 1]?.at ?? until);
      const c = l.scene && l.scene !== ARRANGEMENT ? slots[track]?.[l.scene] : undefined;
      // Legato: de nieuwe clip begint waar de vorige was (in zijn eigen lengte rond).
      const was: { start: number; bars: number } | null = prev;
      const phase: number = c?.legato && was && !l.every ? (((from - was.start) % c.bars) + c.bars) % c.bars : 0;
      prev = c ? { start: from - phase, bars: c.bars } : null;
      if (to <= from + EPS || l.scene === ARRANGEMENT) return;
      d.regions![track] = clearRegionsIn(d.regions![track] ?? [], from, to, rt, newId);
      d.midiClips![track] = clearClipsIn(d.midiClips![track] ?? [], from, to, map, newId);
      d.drumClips![track] = clearClipsIn(d.drumClips![track] ?? [], from, to, map, newId);
      if (!c) return;
      // Repeat: elke `every` maten opnieuw vanaf het begin, hoogstens de clip lang.
      const step = l.every && l.every > 0 ? l.every : c.bars;
      const len = Math.min(c.bars, step);
      for (let at = from - phase; at < to - EPS; at += step) {
        const a = Math.max(at, from);
        const b = Math.min(to, at + len);
        if (b <= a + EPS) continue;
        if (c.kind === "audio") {
          const r = cropRegion({ ...c.region, id: newId(), start: at }, a, b, rt);
          if (r) d.regions![track] = place(d.regions![track], r, rt);
        } else {
          const bars = Math.min(c.clip.bars - (a - at), b - a);
          if (bars <= EPS) continue;
          const offset = (c.clip.offset ?? 0) + (a > at ? contentShift(map, at, a) : 0);
          d.midiClips![track] = placeClip(d.midiClips![track] ?? [], { ...structuredClone(c.clip), id: newId(), start: a, bars, offset }, map);
        }
      }
    });
  }
  return d;
}

/** Wat elk spoor nu speelt op maat `at`: de scène-id, null (gestopt) of undefined (zijn tijdlijn). */
export function playingAt(launches: readonly Launch[], at: number): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [track, list] of perTrack(launches)) {
    const cur = [...list].reverse().find((l) => l.at <= at + EPS);
    if (cur && cur.scene !== ARRANGEMENT) out[track] = cur.scene;
  }
  return out;
}

/** Per spoor de start die nu klinkt (met follow actions), voor de voortgang in een vak: `phase` is 0 tot 1 in de lus. */
export function nowPlaying(s: Session | undefined, launches: readonly Launch[], at: number): Record<string, { scene: string | null; since: number; phase: number }> {
  const out: Record<string, { scene: string | null; since: number; phase: number }> = {};
  for (const [track, list] of perTrack(expandLaunches(s, launches, at + 1))) {
    let prev: { start: number; bars: number } | null = null;
    for (const l of list) {
      if (l.at > at + EPS) break;
      const c = l.scene && l.scene !== ARRANGEMENT ? s?.slots[track]?.[l.scene] : undefined;
      const was: { start: number; bars: number } | null = prev;
      const ph: number = c?.legato && was && !l.every ? (((l.at - was.start) % c.bars) + c.bars) % c.bars : 0;
      prev = c ? { start: l.at - ph, bars: c.bars } : null;
      if (l.scene === ARRANGEMENT) delete out[track];
      else {
        const len = l.every && c ? Math.min(c.bars, l.every) : (c?.bars ?? 1);
        const step = l.every || c?.bars || 1;
        const into = (((at - (l.at - ph)) % step) + step) % step;
        out[track] = { scene: l.scene, since: l.at, phase: c ? Math.min(1, into / len) : 0 };
      }
    }
  }
  return out;
}

/** Een scène erbij (achter `after`, of achteraan), met een naam die nog niet bestaat. */
export function insertScene(s: Session, after: string | null, id: string): Scene {
  const used = new Set(s.scenes.map((x) => x.name));
  let n = s.scenes.length + 1;
  while (used.has(String(n))) n++;
  const sc: Scene = { id, name: String(n) };
  const i = after ? s.scenes.findIndex((x) => x.id === after) : -1;
  s.scenes.splice(i < 0 ? s.scenes.length : i + 1, 0, sc);
  return sc;
}

/** Een scène met al zijn clips eronder kopiëren (nieuwe id's). */
export function duplicateScene(s: Session, scene: string, id: string, newId: () => string): Scene | null {
  const src = s.scenes.find((x) => x.id === scene);
  if (!src) return null;
  const sc = insertScene(s, scene, id);
  sc.name = `${src.name} copy`;
  if (src.color) sc.color = src.color;
  for (const t of Object.keys(s.slots)) {
    const c = s.slots[t][scene];
    if (c) s.slots[t][sc.id] = { ...structuredClone(c), id: newId() };
  }
  return sc;
}

/** Een scène weg, met zijn clips. */
export function deleteScene(s: Session, scene: string) {
  s.scenes = s.scenes.filter((x) => x.id !== scene);
  for (const t of Object.keys(s.slots)) delete s.slots[t][scene];
  if (!s.scenes.length) s.scenes.push({ id: scene + "-0", name: "1" });
}

/** Een clip naar een ander vak (kopie met `copy`); wat daar stond wordt vervangen. */
export function moveClip(s: Session, from: { track: string; scene: string }, to: { track: string; scene: string }, copy: boolean, newId: () => string) {
  const c = s.slots[from.track]?.[from.scene];
  if (!c || (from.track === to.track && from.scene === to.scene)) return;
  s.slots[to.track] = { ...(s.slots[to.track] ?? {}), [to.scene]: copy ? { ...structuredClone(c), id: newId() } : c };
  if (!copy) delete s.slots[from.track][from.scene];
}

/** Capture and Insert Scene: wat nu speelt als nieuwe scène onder `after`. */
export function captureScene(s: Session, playing: Record<string, string | null>, after: string | null, id: string, newId: () => string): Scene {
  const sc = insertScene(s, after, id);
  for (const [t, scene] of Object.entries(playing)) {
    const c = scene ? s.slots[t]?.[scene] : undefined;
    if (c) s.slots[t][sc.id] = { ...structuredClone(c), id: newId() };
  }
  return sc;
}
