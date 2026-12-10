"use client";

// Notatie van een MIDI-blok (stap 2 van docs/notatie.md): dezelfde plek als de piano roll (onderin of los), met een
// knop om te wisselen. Tekent in SVG met glyphs uit Bravura (SMuFL, OFL). Lineair zoals de tijdlijn: elke kwartnoot
// even breed, dus de playhead en de maten lopen gelijk met het stuk. Het rekenwerk (spelling, ritme, plek op de balk)
// staat in src/lib/notation/; hier alleen tekenen en bewerken.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import type { TrackSpec } from "@/lib/song";
import { noteId, type MidiClip, type Note } from "@/lib/midi";
import type { FloatBox } from "./DrumEditor";
import type { Key } from "@/lib/theory";
import type { TimeMap } from "@/lib/tempoMap";
import { keyAtBeat } from "@/lib/keySnap";
import type { RollView } from "@/lib/rollView";
import { SC } from "@/i18n/score";
import { PR } from "@/i18n/pianoroll";
import { ContextMenu, useContextMenu, type MenuItem } from "./ContextMenu";
import { clipBars, keySigSteps, ledgers, pitchAtStep, type Clef, type StaffKind } from "@/lib/notation/layout";
import { FLAM_Q, drumAtStep, drumGestures, drumPlace, drumStepMove, flamHit, rollHits } from "@/lib/notation/drums";
import { buildScore, moveDiatonic, Q_CHOICES, scoreSettings, type StaffEvent, type TrackScore } from "@/lib/notation/score";
import { spellPitch, spelledName, withLetter } from "@/lib/notation/spell";
import { assignTab, defaultTuning, effectiveStaff, MAX_FRET, otherString, stringPitches } from "@/lib/notation/tab";
import { beamSegments, tabRhythm } from "@/lib/notation/tabRhythm";
import { artMark, artTexts, dynamicsOf, DYNS, DYN_VEL, dynOf, type ArtMark } from "@/lib/notation/dynamics";
import { assignLyrics, cleanLyric, extenders, lyricText, setVerse, verseCount, verseOf, versesFrom } from "@/lib/notation/lyrics";
import { docToText, type Note as TextNote } from "@/lib/notes";
import { barFixed } from "@/lib/notation/pages";
import { TUNINGS } from "@/lib/tunings";
import "./score.css";
import { mouseHolds } from "@/lib/mouseMods";

type KeySeg = { from: number; to: number; key: Key };

const SP = 10; // ruimte tussen twee lijnen
/** Hoeveel coupletten je onder elkaar kunt typen. */
const MAX_VERSES = 6;
const TOP = 7 * SP;
const GAP = 14 * SP;
const HEAD = 1.18 * SP;
const STEM = 3.5 * SP;

const GLYPH = {
  treble: "",
  treble8vb: "",
  bass: "",
  bass8vb: "",
  perc: "\ue069",
  whole: "",
  half: "",
  black: "",
  dot: "",
  three: "",
  sharp: "",
  flat: "",
};
/** Dynamiek en articulaties (SMuFL): boven en onder. */
const DYN_GLYPH: Record<string, string> = { pp: "\ue52b", p: "\ue520", mp: "\ue52c", mf: "\ue52d", f: "\ue522", ff: "\ue52f" };
const ART_GLYPH: Record<string, [string, string]> = {
  accent: ["\ue4a0", "\ue4a1"],
  staccato: ["\ue4a2", "\ue4a3"],
  tenuto: ["\ue4a4", "\ue4a5"],
  staccatissimo: ["\ue4a6", "\ue4a7"],
  marcato: ["\ue4ac", "\ue4ad"],
};
const ACC: Record<string, string> = { "#": "", b: "", n: "", "##": "", bb: "" };
const REST: [number, string][] = [[4, ""], [2, ""], [1, ""], [0.5, ""], [0.25, ""], [0.125, ""]];
const FLAG_UP: Record<number, string> = { 1: "", 2: "", 3: "" };
const FLAG_DOWN: Record<number, string> = { 1: "", 2: "", 3: "" };
const digits = (n: number) => String(n).split("").map((d) => String.fromCharCode(0xe080 + Number(d))).join("");

const DOTTED = [3, 1.5, 0.75, 0.375, 0.1875];
const isDotted = (d: number) => DOTTED.some((v) => Math.abs(v - d) < 1e-6);
const baseOf = (d: number) => (isDotted(d) ? (d * 2) / 3 : d);
const levels = (d: number) => {
  const b = baseOf(d);
  return b <= 0.125 + 1e-6 ? 3 : b <= 0.25 + 1e-6 ? 2 : b <= 0.5 + 1e-6 ? 1 : 0;
};
const clefStep = (c: Clef) => (c === "bass" || c === "bass8vb" ? 6 : c === "perc" ? 4 : 2);
/** Schuine strepen (SMuFL): hele, halve, zwarte, met hun breedte in ruimtes (gemeten); rechts tegen het steeltje. */
const SLASH: [string, number][] = [["\ue102", 3.92], ["\ue103", 3.12], ["\ue101", 2.13]];
/** Koppen van drumklanken (SMuFL): hele, halve, zwarte. */
const DRUM_HEAD: Record<string, [string, string, string]> = {
  x: ["\ue0a7", "\ue0a8", "\ue0a9"],
  circleX: ["\ue0b3", "\ue0b3", "\ue0b3"],
  diamond: ["\ue0d8", "\ue0d9", "\ue0db"],
};
/** Lengte per cijfertoets, zoals Dorico: 7 hele, 6 halve, 5 kwart, 4 achtste, 3 zestiende, 2 32ste. */
const LEN_KEYS: Record<string, number> = { "7": 4, "6": 2, "5": 1, "4": 0.5, "3": 0.25, "2": 0.125 };

/** Een noot zonder eigen spelling. */
function dropSpell(n: Note): Note {
  const out = { ...n };
  delete out.spell;
  return out;
}
/** Na een andere toonhoogte: spelling en tab komen weer uit de toonsoort en de hals. */
function unspell(n: Note): Note {
  const out = dropSpell(n);
  delete out.tab;
  return out;
}

const TSP = 1.5 * SP; // ruimte tussen twee snaren in de tab
const TAB_CLEF = { 6: "\ue06d", 4: "\ue06e" } as Record<number, string>;

type Drag = { x: number; y: number; ids: Set<string>; orig: Note[]; moved: boolean; timeOnly?: boolean };

export function ScoreEditor({
  track, clip, s, float, followRef, onFloat, onNotes, onScore, onClose, instrument, keys, map, view, onView, docs, print,
}: {
  track: TrackSpec;
  clip: MidiClip;
  s: StudioDict;
  float: FloatBox | null;
  followRef: React.MutableRefObject<((bar: number | null) => void) | null>;
  onFloat(box: FloatBox | null): void;
  onNotes(notes: Note[]): void;
  /** Eén wijziging van de notatie-instellingen van het spoor. */
  onScore(next: TrackScore): void;
  onClose(): void;
  instrument?: React.ReactNode;
  keys: KeySeg[];
  map: TimeMap;
  view: RollView;
  onView(v: RollView): void;
  /** De notities van het project (Notes-paneel): liedtekst daaruit op de noten zetten. */
  docs?: TextNote[];
  /** Afdrukken (ScorePrint.tsx): alleen maten `from` tot `to` als één systeem, met `ppq` per kwartnoot, zonder knoppen. */
  print?: {
    from: number;
    to: number;
    ppq: number;
    scale: number;
    /** In de partituur: maten even breed als die van de andere partijen (ook een drumbalk houdt ruimte voor de voortekening). */
    align?: boolean;
  };
}) {
  const [ppq, setPpq] = useState(view.sppq ?? 64);
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  });
  useEffect(() => {
    if (viewRef.current.sppq === ppq) return;
    const t = setTimeout(() => onView({ ...viewRef.current, sppq: ppq }), 400);
    return () => clearTimeout(t);
  }, [ppq, onView]);

  const score = track.score ?? {};
  const set = scoreSettings(score);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<Note[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const lastLen = useRef(1);
  const menu = useContextMenu();
  const notes = draft ?? clip.notes;

  // Een lege maat achter het blok, zodat je verder kunt schrijven (het blok groeit dan mee).
  const extraBar = print ? 0 : 1;
  const bars = useMemo(() => clipBars({ ...clip, bars: Math.ceil(clip.start + clip.bars - 1e-9) - clip.start + extraBar }, map), [clip, map, extraBar]);
  const keyAt = (q: number) => keyAtBeat(keys, Math.max(0, q));
  const from = bars[0]?.start ?? 0;
  const to = bars.length ? bars[bars.length - 1].start + bars[bars.length - 1].len : 0;
  const shown = notes.filter((n) => n.start >= from - 1e-9 && n.start < to - 1e-9);
  const byId = new Map(notes.map((n) => [n.id, n]));
  // Drums: flams, rolls en ghost notes uit de slagen (een flam toont één noot met voorslag, een roll één noot met strepen).
  const kitTrack = track.instrument?.type === "drums" || track.kind === "drums";
  const gest = kitTrack && (!score.staff || score.staff === "drums") ? drumGestures(shown.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start, length: n.length, vel: n.vel }))) : null;
  const scoreIn = (gest ? gest.notes.map((g) => ({ ...byId.get(g.id)!, length: g.length })) : shown).map((n) => ({
    id: n.id,
    pitch: n.pitch,
    start: n.start,
    length: n.length,
    spell: n.spell,
    voice: n.voice,
    slash: n.slash,
    accShow: n.accShow,
  }));
  // Tab (stap 3): snaar en fret per noot, onder de notatie of alleen.
  const tabMode = score.tab;
  const tuning = score.tuning ?? defaultTuning(score.staff);
  // Met tab en een balk op Auto: de sleutel van het instrument (gitaar en bas klinken een octaaf lager), zoals Guitar Pro.
  // Een spoor met de drumkit: een percussiebalk (stap 9), tenzij er zelf een balk gekozen is.
  const kit = kitTrack;
  const staffKind = kit && !score.staff ? "drums" : effectiveStaff(score);
  const drums = staffKind === "drums";
  const staves = buildScore(scoreIn, bars, keyAt, staffKind, set, { voices: score.voices });
  const strings = stringPitches(tuning);
  const capo = score.capo ?? 0;
  const tabOf = tabMode ? assignTab(shown.map((n) => ({ id: n.id, start: n.start, pitch: n.pitch, tab: n.tab })), strings, capo) : null;
  const tabStaff = tabMode ? buildScore(scoreIn, bars, keyAt, "treble", set, { voices: score.voices })[0] : null;
  const noteStaves = tabMode === "only" ? [] : staves;
  // Dynamiek uit de aanslag (stap 7): per begin de hardste noot, over alle balken.
  const dynOn = score.dynamics !== false;
  const onsetVel = new Map<number, number>();
  if (dynOn && noteStaves.length)
    noteStaves.forEach((st) =>
      st.bars.forEach((evs, bi) =>
        evs.forEach((e) => {
          if (e.cont || !e.heads.length) return;
          const q = Math.round((bars[bi].start + e.at) * 1e6) / 1e6;
          // Een ghost note op drums is een zachte slag, geen ander dynamisch niveau.
          const loud = e.heads.filter((h) => !gest?.marks.get(h.id)?.ghost);
          if (!loud.length) return;
          const v = Math.max(...loud.map((h) => byId.get(h.id)?.vel ?? 90));
          onsetVel.set(q, Math.max(onsetVel.get(q) ?? 0, v));
        }),
      ),
    );
  const dyn = dynamicsOf([...onsetVel.entries()].sort((a, b) => a[0] - b[0]).map(([q, vel]) => ({ q, vel })));
  // Articulaties uit de expression map: zonder eigen keuze de eerste van de map.
  const arts = track.artMap?.arts ?? [];
  const markOf = (id: string): ArtMark | null => {
    if (!arts.length) return null;
    const a = arts.find((x) => x.id === byId.get(id)?.art) ?? arts[0];
    return artMark(a.name);
  };
  // Liedtekst (stap 7): per begin in stem 1 van de bovenste balk de hoogste noot, op volgorde van tijd.
  const lyricOn: { id: string; q: number; ids: string[] }[] = noteStaves[0]
    ? noteStaves[0].bars.flatMap((evs, bi) =>
        evs.filter((e) => e.heads.length && !e.cont && e.voice !== 2).map((e) => ({ id: e.heads[e.heads.length - 1].id, q: bars[bi].start + e.at, ids: e.heads.map((h) => h.id) })),
      )
    : [];
  const [lyr, setLyr] = useState<{ id: string; text: string; v: number } | null>(null);
  const hasDyn = dyn.marks.length > 0 || dyn.hairpins.length > 0;
  // Coupletten onder elkaar: zoveel regels als het hoogste couplet met tekst (of dat nu getypt wordt).
  const nVerses = Math.max(lyricOn.length ? verseCount(lyricOn.map((o) => byId.get(o.id) ?? {})) : 0, lyr?.v ?? 0);
  const hasLyr = nVerses > 0;
  // Onder de bovenste balk, en lager als de noten daar lager staan; de liedtekst onder de dynamiek.
  const low0 = noteStaves[0] ? Math.min(0, ...noteStaves[0].bars.flat().flatMap((e) => e.heads.map((h) => h.step))) : 0;
  const dynDrop = hasDyn || hasLyr ? Math.max(0, (-low0 - 2) * (SP / 2)) : 0;
  const LYR = 2.6 * SP;
  const LYR_LINE = 2.2 * SP;
  const gap = GAP + dynDrop + (hasDyn && hasLyr ? LYR : 0) + (hasLyr ? (nVerses - 1) * LYR_LINE : 0);
  const [tabFocus, setTabFocus] = useState<string | null>(null);
  const typed = useRef<{ id: string; text: string; t: number } | null>(null);

  // ------------------------------------------------------------ maten naast elkaar
  // Afdrukken: alleen de maten van dit systeem; de andere liggen ver buiten beeld (en worden niet getekend).
  const r0 = print?.from ?? 0;
  const r1 = print?.to ?? bars.length;
  const inRange = (bi: number) => bi >= r0 && bi < r1;
  const ppqUsed = print?.ppq ?? ppq;
  const layout = useMemo(() => {
    const keyOf = (i: number) => keyAtBeat(keys, Math.max(0, bars[i].start));
    const out: { x: number; w: number; pre: number; key: Key; keyNew: boolean; meterNew: boolean; clefW: number; keyW: number }[] = [];
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const key = keyOf(i);
      const prev = i > 0 ? keyOf(i - 1) : null;
      const keyNew = !prev || prev.tonic !== key.tonic || prev.mode !== key.mode;
      const meterNew = i === 0 || bars[i - 1].num !== b.num || bars[i - 1].den !== b.den;
      const sig = drums && !print?.align ? 0 : keySigSteps(key, "treble").steps.length;
      // Sleutel en voortekening aan het begin van elk systeem (op het scherm is er één); ruimte na de maatstreep, ook
      // voor een voorteken op de eerste tel (pages.ts).
      const start = i === r0;
      const f = barFixed({ start, sig, keyNew, meterNew }, SP);
      const x = i < r0 ? -1e6 + i * 1e4 : i === r0 ? SP : out[i - 1].x + out[i - 1].w + (i === r1 ? 1e6 : 0);
      out.push({ x, w: f.fixed + b.len * ppqUsed, pre: f.pre, key, keyNew: keyNew || start, meterNew, clefW: f.clefW, keyW: f.keyW });
    }
    return out;
  }, [bars, keys, ppqUsed, r0, r1, drums, print?.align]);
  const lastL = layout[Math.min(r1, layout.length) - 1];
  const W = (lastL ? lastL.x + lastL.w : 0) + (print ? SP : SP * 2);
  const tabTop = TOP + noteStaves.length * gap - (noteStaves.length ? 2 * SP : 0);
  const yStr = (k: number) => tabTop + (k - 1) * TSP;
  const H = tabMode ? yStr(strings.length) + (tabMode === "only" ? 7.5 : 5) * SP : TOP + staves.length * gap;
  const xOfQ = (q: number) => {
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (q < b.start + b.len - 1e-9 || i === bars.length - 1) return layout[i].x + layout[i].pre + (q - b.start) * ppqUsed;
    }
    return 0;
  };
  const qOfX = (x: number) => {
    for (let i = 0; i < bars.length; i++) {
      const L = layout[i];
      if (x < L.x + L.w || i === bars.length - 1) return bars[i].start + Math.max(0, Math.min(bars[i].len - 1e-6, (x - L.x - L.pre) / ppqUsed));
    }
    return from;
  };
  const yOf = (staff: number, step: number) => TOP + staff * gap + ((8 - step) * SP) / 2;
  const xq = (q: number) => xOfQ(q) + HEAD / 2;
  const lyrY = yOf(0, -6) + SP + dynDrop + (hasDyn ? LYR : 0);
  const lyrYv = (v: number) => lyrY + (v - 1) * LYR_LINE;

  // ------------------------------------------------------------ playhead
  const headRef = useRef<SVGLineElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const base = map.qAt(clip.start) - (clip.offset ?? 0) * 4;
  useEffect(() => {
    followRef.current = (bar) => {
      const h = headRef.current;
      if (!h) return;
      const q = bar === null ? null : map.qAt(bar) - base;
      if (q === null || q < from || q > to) {
        h.style.display = "none";
        return;
      }
      h.style.display = "";
      const x = xOfQ(q);
      h.setAttribute("x1", String(x));
      h.setAttribute("x2", String(x));
      const el = bodyRef.current;
      if (el && !drag) {
        const rel = x - el.scrollLeft;
        if (rel > el.clientWidth - 4 && rel < el.clientWidth + ppq * 4) el.scrollLeft = x - el.clientWidth * 0.1;
      }
    };
    return () => {
      followRef.current = null;
    };
  });

  // ------------------------------------------------------------ bewerken
  const clamp = (n: Note): Note => ({ ...n, pitch: Math.max(0, Math.min(127, n.pitch)), start: Math.max(0, n.start), length: Math.max(1 / 64, n.length) });
  const commit = (next: Note[]) => {
    setDraft(null);
    onNotes(next.map(clamp));
  };
  const svgPoint = (e: { clientX: number; clientY: number }) => {
    const r = bodyRef.current!.querySelector("svg")!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const snapQ = (q: number) => Math.round(q / set.q) * set.q;

  const downHead = (e: React.PointerEvent, id: string, timeOnly = false) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    setTabFocus(timeOnly ? id : null);
    bodyRef.current?.focus();
    let ids = sel;
    if (e.shiftKey) {
      ids = new Set(sel);
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      setSel(ids);
      if (!ids.has(id)) return;
    } else if (!sel.has(id)) {
      ids = new Set([id]);
      setSel(ids);
    }
    const n = byId.get(id);
    if (n) lastLen.current = n.length;
    (e.currentTarget as SVGElement).ownerSVGElement?.setPointerCapture(e.pointerId);
    setDrag({ x: e.clientX, y: e.clientY, ids, orig: clip.notes, moved: false, timeOnly });
  };
  // Een lege plek op een snaar: een nieuwe noot op die snaar, open; daarna een getal typen zet de fret.
  const downTab = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    bodyRef.current?.focus();
    const p = svgPoint(e);
    const k = Math.max(1, Math.min(strings.length, Math.round((p.y - tabTop) / TSP) + 1));
    const q = Math.max(from, Math.floor(qOfX(p.x) / set.q + 1e-6) * set.q);
    const n: Note = { id: noteId(), pitch: strings[k - 1] + capo, start: q, length: lastLen.current, vel: 100, tab: { s: k, f: 0 } };
    setSel(new Set([n.id]));
    setTabFocus(n.id);
    typed.current = null;
    commit([...clip.notes, n]);
  };
  const downStaff = (e: React.PointerEvent, staff: number, clef: Clef) => {
    if (e.button !== 0) return;
    bodyRef.current?.focus();
    const p = svgPoint(e);
    const q = Math.max(from, Math.floor(qOfX(p.x) / set.q + 1e-6) * set.q);
    const step = Math.round(8 - ((p.y - TOP - staff * gap) * 2) / SP);
    const pitch = clef === "perc" ? drumAtStep(step) : pitchAtStep(step, clef, keyAt(q));
    const n: Note = { id: noteId(), pitch: Math.max(0, Math.min(127, pitch)), start: q, length: lastLen.current, vel: 100 };
    setSel(new Set([n.id]));
    commit([...clip.notes, n]);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    const moved = drag.moved || Math.abs(dx) > 3 || Math.abs(dy) > 3;
    if (!moved) return;
    const dq = mouseHolds(e, "free") ? dx / ppq : snapQ(dx / ppq);
    const steps = drag.timeOnly ? 0 : Math.round(-dy / (SP / 2));
    setDraft(
      drag.orig.map((n) => {
        if (!drag.ids.has(n.id)) return n;
        const start = Math.max(0, n.start + dq);
        const pitch = !steps ? n.pitch : drums ? drumAtStep(drumPlace(n.pitch).step + steps) : moveDiatonic(n.pitch, steps, keyAt(n.start), keyAt(start), n.spell);
        return pitch !== n.pitch ? { ...unspell(n), start, pitch } : { ...n, start };
      }),
    );
    if (!drag.moved) setDrag({ ...drag, moved: true });
  };
  const up = () => {
    if (drag && draft) commit(draft);
    setDrag(null);
  };

  /** Strepen aan of uit, steeds voor het hele akkoord waar een gekozen noot in zit. */
  const toggleSlash = (chosen: Set<string>, on: boolean) => {
    const ids = new Set(chosen);
    for (const st of staves) for (const bar of st.bars) for (const e of bar) if (e.heads.some((h) => chosen.has(h.id))) for (const h of e.heads) ids.add(h.id);
    commit(
      clip.notes.map((n) => {
        if (!ids.has(n.id)) return n;
        const out = { ...n };
        if (on) out.slash = true;
        else delete out.slash;
        return out;
      }),
    );
  };
  const edit = (fn: (n: Note) => Note) => {
    if (!sel.size) return;
    commit(clip.notes.map((n) => (sel.has(n.id) ? fn(n) : n)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    let done = true;
    const focusTab = tabFocus && sel.has(tabFocus) ? tabFocus : null;
    if (focusTab && /^[0-9]$/.test(e.key) && !mod && !e.altKey) {
      // Een getal typen zet de fret op de snaar van de noot (twee cijfers kort na elkaar: 12).
      const t = e.timeStamp;
      const prev = typed.current;
      let text = prev && prev.id === focusTab && t - prev.t < 800 && prev.text.length < 2 ? prev.text + e.key : e.key;
      if (Number(text) > MAX_FRET - capo) text = e.key;
      typed.current = { id: focusTab, text, t };
      const cur = tabOf?.get(focusTab);
      if (cur) {
        const f = Number(text);
        commit(clip.notes.map((n) => (n.id === focusTab ? { ...dropSpell(n), pitch: strings[cur.s - 1] + capo + f, tab: { s: cur.s, f } } : n)));
      }
    } else if (tabOf && e.altKey && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      // Naar een andere snaar met hetzelfde geluid (omhoog is een hogere snaar).
      edit((n) => {
        const cur = tabOf.get(n.id);
        const next = cur ? otherString(n.pitch, cur, e.key === "ArrowUp" ? -1 : 1, strings, capo) : null;
        return next ? { ...n, tab: next } : n;
      });
    } else if (e.key === "Delete" || e.key === "Backspace") {
      if (sel.size) commit(clip.notes.filter((n) => !sel.has(n.id)));
      setSel(new Set());
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const d = e.key === "ArrowUp" ? 1 : -1;
      edit((n) => {
        const rest = unspell(n);
        if (drums && !mod && !e.altKey) return { ...rest, pitch: drumStepMove(n.pitch, d) };
        if (mod) return { ...rest, pitch: n.pitch + 12 * d };
        if (e.altKey) return { ...rest, pitch: n.pitch + d };
        return { ...rest, pitch: moveDiatonic(n.pitch, d, keyAt(n.start), keyAt(n.start), n.spell) };
      });
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const d = e.key === "ArrowRight" ? set.q : -set.q;
      edit((n) => ({ ...n, start: Math.max(0, n.start + d) }));
    } else if (LEN_KEYS[e.key] !== undefined && !mod && !e.altKey) {
      lastLen.current = LEN_KEYS[e.key];
      edit((n) => ({ ...n, length: LEN_KEYS[e.key] }));
    } else if (e.key === "." && !mod) {
      const dotted = (l: number) => isDotted(l);
      edit((n) => ({ ...n, length: dotted(n.length) ? (n.length * 2) / 3 : n.length * 1.5 }));
      lastLen.current = dotted(lastLen.current) ? (lastLen.current * 2) / 3 : lastLen.current * 1.5;
    } else if (e.key.toLowerCase() === "v" && !mod && !e.altKey && sel.size) {
      // V: de gekozen noten naar de andere stem.
      const toTwo = clip.notes.some((n) => sel.has(n.id) && n.voice !== 2);
      edit((n) => ({ ...n, voice: toTwo ? 2 : 1 }));
    } else if (e.key === "/" && !mod && !e.altKey && sel.size) {
      toggleSlash(sel, !clip.notes.some((n) => sel.has(n.id) && n.slash));
    } else if (e.key.toLowerCase() === "l" && !mod && !e.altKey && lyricOn.length) {
      // L: liedtekst typen vanaf de gekozen noot (of de eerste).
      const at = lyricOn.find((o) => o.ids.some((id) => sel.has(id))) ?? lyricOn[0];
      openLyric(at.id, 1);
    } else if (e.key === "Escape") {
      setSel(new Set());
      setTabFocus(null);
    }
    else if (mod && e.key.toLowerCase() === "a") setSel(new Set(shown.map((n) => n.id)));
    else done = false;
    if (done) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  // ------------------------------------------------------------ liedtekst
  const openLyric = (id: string, v: number) => setLyr({ id, v, text: verseOf(byId.get(id) ?? {}, v) ?? "" });
  const setLyric = (id: string, v: number, typed: string | null) => {
    const l = typed === null ? null : cleanLyric(typed);
    if ((verseOf(byId.get(id) ?? {}, v) ?? null) === l) return;
    commit(clip.notes.map((x) => (x.id === id ? setVerse(x, v, l) : x)));
  };
  /** Liedtekst invullen vanaf noot `id`: een lettergreep per begin (een "_" slaat een noot over); een tekst met kopjes
   *  "# Verse 2" zet elk couplet op zijn eigen regel. */
  const fillLyrics = (id: string, text: string) => {
    const from = Math.max(0, lyricOn.findIndex((o) => o.id === id));
    const ids = lyricOn.slice(from).map((o) => o.id);
    const puts = versesFrom(text).map((syl) => assignLyrics(ids, syl));
    commit(
      clip.notes.map((x) => {
        let out = x;
        puts.forEach((put, k) => {
          if (put.has(x.id)) out = setVerse(out, k + 1, put.get(x.id) ?? null);
        });
        return out;
      }),
    );
  };
  const lyricKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (!lyr) return;
    const i = lyricOn.findIndex((o) => o.id === lyr.id);
    const go = (d: number, typed: string | null) => {
      e.preventDefault();
      setLyric(lyr.id, lyr.v, typed);
      const next = lyricOn[i + d];
      if (next) openLyric(next.id, lyr.v);
      else {
        setLyr(null);
        bodyRef.current?.focus();
      }
    };
    // Pijl omlaag en omhoog: hetzelfde begin in het volgende of vorige couplet.
    const verse = (d: number) => {
      e.preventDefault();
      setLyric(lyr.id, lyr.v, lyr.text);
      openLyric(lyr.id, Math.max(1, Math.min(MAX_VERSES, lyr.v + d)));
    };
    const base = lyr.text.replace(/[-_]+$/, "");
    if (e.key === " " || (e.key === "Tab" && !e.shiftKey)) go(1, lyr.text);
    else if (e.key === "-") go(1, `${base}-`);
    // "_": de lettergreep houdt aan (verlengstreep) over de volgende noot, die leeg blijft; typen gaat verder op de noot
    // daarna. In een leeg veld (na zo'n melisme) houdt hij nog een noot langer aan.
    else if (e.key === "_" && base) {
      e.preventDefault();
      const skip = lyricOn[i + 1];
      const l = cleanLyric(`${base}_`);
      commit(clip.notes.map((x) => (x.id === lyr.id ? setVerse(x, lyr.v, l) : skip && x.id === skip.id ? setVerse(x, lyr.v, null) : x)));
      const next = lyricOn[i + 2];
      if (next) openLyric(next.id, lyr.v);
      else {
        setLyr(null);
        bodyRef.current?.focus();
      }
    } else if (e.key === "_") go(1, null);
    else if (e.key === "ArrowDown") verse(1);
    else if (e.key === "ArrowUp") verse(-1);
    else if (e.key === "Tab" && e.shiftKey) go(-1, lyr.text);
    else if (e.key === "Backspace" && !lyr.text && i > 0) go(-1, null);
    else if (e.key === "Enter") {
      e.preventDefault();
      setLyric(lyr.id, lyr.v, lyr.text);
      setLyr(null);
      bodyRef.current?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setLyr(null);
      bodyRef.current?.focus();
    }
  };

  const headMenu = (e: React.MouseEvent, id: string) => {
    const n = byId.get(id);
    if (!n) return;
    if (!sel.has(id)) setSel(new Set([id]));
    const key = keyAt(n.start);
    const cur = spellPitch(n.pitch, key, { spell: n.spell });
    const plain = spellPitch(n.pitch, key);
    const items: MenuItem[] = [];
    for (const d of [-1, 1]) {
      const alt = withLetter(n.pitch, cur.letter + d);
      if (Math.abs(alt.alter) > 2) continue;
      const spell = alt.letter === plain.letter ? undefined : alt.letter;
      items.push({
        label: SC.spellAs(spelledName(alt).replace(/-?\d+$/, "")),
        onClick: () => commit(clip.notes.map((x) => (x.id !== id ? x : spell !== undefined ? { ...dropSpell(x), spell } : dropSpell(x)))),
      });
    }
    if (n.spell !== undefined) items.push({ label: SC.defaultSpelling, onClick: () => commit(clip.notes.map((x) => (x.id === id ? dropSpell(x) : x))) });
    const chosen = sel.has(id) ? sel : new Set([id]);
    // Een teken zet de aanslag van de gekozen noten.
    items.push({
      kind: "choice",
      label: SC.dynamic,
      options: DYNS.map((d) => ({ label: d, value: d })),
      value: dynOf(n.vel ?? 90),
      onPick: (v) => commit(clip.notes.map((x) => (chosen.has(x.id) ? { ...x, vel: DYN_VEL[v as keyof typeof DYN_VEL] } : x))),
    });
    items.push({
      kind: "choice",
      label: SC.voice,
      options: [
        { label: SC.voiceAuto, value: 0 },
        { label: "1", value: 1 },
        { label: "2", value: 2 },
      ],
      value: n.voice === 1 || n.voice === 2 ? n.voice : 0,
      onPick: (v) =>
        commit(
          clip.notes.map((x) => {
            if (!chosen.has(x.id)) return x;
            const out = { ...x };
            if (v === 1 || v === 2) out.voice = v;
            else delete out.voice;
            return out;
          }),
        ),
    });
    // Het voorteken van de gekozen noten: zoals de regels het zetten, altijd, tussen haakjes of nooit (niet op drums).
    if (!gest && score.staff !== "drums")
      items.push({
        kind: "choice",
        label: SC.accidental,
        options: [
          { label: SC.voiceAuto, value: "" },
          { label: SC.accShow, value: "show" },
          { label: "( )", value: "paren" },
          { label: SC.accHide, value: "hide" },
        ],
        value: n.accShow ?? "",
        onPick: (v) =>
          commit(
            clip.notes.map((x) => {
              if (!chosen.has(x.id)) return x;
              const out = { ...x };
              if (v === "show" || v === "paren" || v === "hide") out.accShow = v;
              else delete out.accShow;
              return out;
            }),
          ),
      });
    // Schuine strepen aan of uit op de gekozen noten (ook de toets /).
    items.push({ label: SC.slashes, checked: !!n.slash, onClick: () => toggleSlash(chosen, !n.slash) });
    // Drums: ghost note (zachte slag), flam (een zachte slag vlak ervoor), roll (32sten over de lengte van de noot).
    if (gest) {
      const g = gest.marks.get(id) ?? {};
      const hits = (x: Note) => ({ id: x.id, pitch: x.pitch, start: x.start, length: x.length, vel: x.vel ?? 90 });
      const graceOf = (x: Note) => clip.notes.find((o) => o.pitch === x.pitch && o.id !== x.id && x.start - o.start > 1e-9 && x.start - o.start <= FLAM_Q + 1e-9 && (o.vel ?? 90) < (x.vel ?? 90));
      items.push(
        { kind: "sep" },
        { label: SC.ghost, checked: !!g.ghost, onClick: () => commit(clip.notes.map((x) => (chosen.has(x.id) ? { ...x, vel: g.ghost ? 90 : 30 } : x))) },
        {
          label: SC.flam,
          checked: !!g.flam,
          onClick: () => {
            const on = clip.notes.filter((x) => chosen.has(x.id));
            if (g.flam) {
              const drop = new Set(on.map(graceOf).filter((x): x is Note => !!x).map((x) => x.id));
              commit(clip.notes.filter((x) => !drop.has(x.id)));
            } else commit([...clip.notes, ...on.filter((x) => !graceOf(x) && x.start >= FLAM_Q - 1e-9).map((x) => flamHit(hits(x), noteId()))]);
          },
        },
        {
          label: SC.drumRoll,
          checked: !!g.roll,
          onClick: () => {
            const on = clip.notes.filter((x) => chosen.has(x.id));
            if (g.roll) {
              // Terug naar één slag zo lang als de roll; de andere slagen van de roll weg.
              const shownLen = new Map(gest.notes.map((x) => [x.id, x.length]));
              const keep = new Set(on.map((x) => x.id));
              const drop = new Set(
                clip.notes
                  .filter((o) => on.some((x) => o.pitch === x.pitch && !keep.has(o.id) && o.start > x.start + 1e-9 && o.start < x.start + (shownLen.get(x.id) ?? x.length) - 1e-9))
                  .map((o) => o.id),
              );
              commit(clip.notes.filter((x) => !drop.has(x.id)).map((x) => (keep.has(x.id) ? { ...x, length: shownLen.get(x.id) ?? x.length } : x)));
            } else {
              const made = on.flatMap((x) => rollHits(hits(x), noteId).map((h) => ({ ...x, ...h })));
              commit([...clip.notes.filter((x) => !chosen.has(x.id)), ...made]);
            }
          },
        },
      );
    }
    // Liedtekst: op het begin waar deze noot bij hoort.
    const on = lyricOn.find((o) => o.ids.includes(id));
    if (on) {
      items.push({ kind: "sep" }, { label: SC.lyric, onClick: () => openLyric(on.id, 1) });
      const texts = (docs ?? []).filter((d) => docToText(d.doc).trim());
      if (texts.length)
        items.push({ kind: "choice", label: SC.lyricsFrom, options: texts.map((d) => ({ label: d.name, value: d.id })), value: null, onPick: (v) => fillLyrics(on.id, docToText(texts.find((d) => d.id === v)!.doc)) });
      if (lyricOn.some((o) => (chosen.has(o.id) || o.ids.some((x) => chosen.has(x))) && verseCount([byId.get(o.id) ?? {}])))
        items.push({
          label: SC.clearLyrics,
          onClick: () =>
            commit(
              clip.notes.map((x) => {
                if (!verseCount([x]) || !(chosen.has(x.id) || lyricOn.some((o) => o.id === x.id && o.ids.some((y) => chosen.has(y))))) return x;
                const out = { ...x };
                delete out.lyric;
                delete out.verses;
                return out;
              }),
            ),
        });
    }
    items.push({ kind: "sep" }, { label: SC.remove, onClick: () => commit(clip.notes.filter((x) => !(sel.has(x.id) || x.id === id))) });
    menu.open(e, items);
  };

  // Zoomen: Ctrl/Cmd plus het wiel.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setPpq((p) => Math.max(24, Math.min(240, p * (e.deltaY < 0 ? 1.1 : 1 / 1.1))));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // Bij openen: links beginnen, de balken in beeld.
  const placed = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || placed.current === clip.id) return;
    placed.current = clip.id;
    el.scrollLeft = 0;
    el.scrollTop = Math.max(0, TOP - 4 * SP);
  });

  // ------------------------------------------------------------ los venster
  const winRef = useRef<HTMLDivElement>(null);
  const mv = useRef<{ x: number; y: number; box: FloatBox } | null>(null);
  const clampBox = (b: FloatBox): FloatBox => ({
    w: Math.max(520, Math.min(window.innerWidth, b.w)),
    h: Math.max(260, Math.min(window.innerHeight, b.h)),
    x: Math.max(0, Math.min(window.innerWidth - 120, b.x)),
    y: Math.max(0, Math.min(window.innerHeight - 40, b.y)),
  });
  const keepSize = () => {
    const el = winRef.current;
    if (!float || !el) return;
    if (Math.abs(el.offsetWidth - float.w) > 2 || Math.abs(el.offsetHeight - float.h) > 2) onFloat(clampBox({ ...float, w: el.offsetWidth, h: el.offsetHeight }));
  };
  const popOut = () => {
    const w = Math.min(window.innerWidth - 40, 1060);
    onFloat(clampBox({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.18), w, h: 480 }));
  };

  // ------------------------------------------------------------ tekenen
  const ink = (id: string) => (sel.has(id) ? "on" : byId.get(id)?.mute ? "mute" : "");
  const drawn: React.ReactNode[] = [];
  noteStaves.forEach((st, si) => {
    const yTop = yOf(si, 8);
    const yBot = yOf(si, 0);
    // Lijnen en een vlak om in te klikken.
    drawn.push(
      <rect key={`hit${si}`} className="schit" x={0} y={yOf(si, 14)} width={W} height={yOf(si, -6) - yOf(si, 14)} onPointerDown={(e) => downStaff(e, si, st.clef)} />,
      <path key={`ln${si}`} className="scline" d={[0, 2, 4, 6, 8].map((k) => `M${SP} ${yOf(si, k)}H${W - SP}`).join("")} />,
    );
    layout.forEach((L, bi) => {
      if (!inRange(bi)) return;
      const b = bars[bi];
      let x = L.x + 0.6 * SP;
      if (L.clefW) {
        drawn.push(<text key={`cl${si}`} className="scg" x={x} y={yOf(si, clefStep(st.clef))}>{GLYPH[st.clef]}</text>);
        x += L.clefW;
      }
      if (L.keyNew) {
        const ks = keySigSteps(L.key, st.clef);
        ks.steps.forEach((step, k) =>
          drawn.push(<text key={`ks${si}:${bi}:${k}`} className="scg" x={x + k * 1.1 * SP} y={yOf(si, step)}>{ks.sharps ? GLYPH.sharp : GLYPH.flat}</text>),
        );
        x += L.keyW;
      }
      if (L.meterNew) {
        drawn.push(
          <text key={`tn${si}:${bi}`} className="scg" x={x} y={yOf(si, 6)}>{digits(b.num)}</text>,
          <text key={`td${si}:${bi}`} className="scg" x={x} y={yOf(si, 2)}>{digits(b.den)}</text>,
        );
      }
      const bx = L.x + L.w;
      drawn.push(<path key={`bl${si}:${bi}`} className={`scbar ${bi === bars.length - 1 ? "end" : ""}`} d={`M${bx} ${yTop}V${yBot}`} />);
      drawEvents(st.bars[bi], si, bi);
    });
  });
  if (noteStaves.length === 2) {
    // Piano: één streep over beide balken voor elke maat.
    layout.forEach((L, bi) => inRange(bi) && drawn.push(<path key={`gb${bi}`} className="scbar" d={`M${L.x + L.w} ${yOf(0, 0)}V${yOf(1, 8)}`} />));
    drawn.push(<path key="gbs" className="scbar" d={`M${SP} ${yOf(0, 8)}V${yOf(1, 0)}`} />);
  }

  if (noteStaves.length) {
    // Dynamiek onder de bovenste balk: tekens en haarspelden.
    const dy = yOf(0, -6) + SP + dynDrop;
    dyn.marks.forEach((m) =>
      drawn.push(<text key={`dy${m.q}`} className="scg dyn" data-dyn={m.dyn} x={xq(m.q)} y={dy} textAnchor="middle">{DYN_GLYPH[m.dyn]}</text>),
    );
    dyn.hairpins.forEach((h) => {
      const marked = (q: number) => dyn.marks.some((m) => Math.abs(m.q - q) < 1e-6);
      const x1 = xq(h.from) + (marked(h.from) ? 1.4 * SP : 0);
      const x2 = xq(h.to) - (marked(h.to) ? 1.4 * SP : 0.4 * SP);
      if (x2 - x1 < SP) return;
      const yc = dy - 0.45 * SP;
      const w = 0.55 * SP;
      const d = h.kind === "cresc" ? `M${x2} ${yc - w}L${x1} ${yc}L${x2} ${yc + w}` : `M${x1} ${yc - w}L${x2} ${yc}L${x1} ${yc + w}`;
      drawn.push(<path key={`hp${h.from}`} className="schair" data-pin={h.kind} d={d} />);
    });
    // pizz. en arco boven de balk.
    const artOn = noteStaves[0].bars.flatMap((evs, bi) =>
      evs.filter((e) => e.heads.length && !e.cont && e.voice !== 2).map((e) => ({ q: bars[bi].start + e.at, mark: markOf(e.heads[0].id) })),
    );
    artTexts(artOn).forEach((t) =>
      drawn.push(<text key={`at${t.q}`} className="sctext" x={xOfQ(t.q)} y={yOf(0, 13)}>{t.text}</text>),
    );
    // Liedtekst onder de dynamiek, elk couplet een regel; een streepje tussen twee lettergrepen van één woord, een
    // verlengstreep na een lettergreep op "_" tot het eind van de laatste noot zonder tekst.
    const textW = (t: string) => t.length * 7.2;
    for (let v = 1; v <= nVerses; v++) {
      const y = lyrYv(v);
      const lys = lyricOn.map((o) => (lyr?.id === o.id && lyr.v === v ? undefined : verseOf(byId.get(o.id) ?? {}, v)));
      const firstAt = lys.findIndex((l) => l);
      lyricOn.forEach((o, i) => {
        const l = lys[i];
        if (!l) return;
        if (nVerses > 1 && i === firstAt)
          drawn.push(<text key={`lv${v}`} className="sclyr hy" x={xq(o.q) - textW(lyricText(l)) / 2 - 7} y={y} textAnchor="end">{`${v}.`}</text>);
        drawn.push(
          <text key={`ly${v}:${o.id}`} className="sclyr" data-lyr={l} data-verse={v} x={xq(o.q)} y={y} textAnchor="middle" onDoubleClick={() => openLyric(o.id, v)}>
            {lyricText(l)}
          </text>,
        );
        if (!l.endsWith("-")) return;
        const next = lyricOn.findIndex((_, j) => j > i && lys[j]);
        if (next >= 0) drawn.push(<text key={`lh${v}:${o.id}`} className="sclyr hy" x={(xq(o.q) + xq(lyricOn[next].q)) / 2} y={y} textAnchor="middle">-</text>);
      });
      extenders(lys).forEach(({ from, to }) => {
        const x1 = xq(lyricOn[from].q) + textW(lyricText(lys[from]!)) / 2 + 2;
        const x2 = xq(lyricOn[to].q) + 0.59 * SP;
        if (x2 > x1) drawn.push(<path key={`le${v}:${lyricOn[from].id}`} className="sclyrext" data-ext={`${v}:${from}-${to}`} d={`M${x1} ${y + 1}H${x2}`} />);
      });
    }
  }

  if (tabMode && tabOf && tabStaff) {
    const y0 = yStr(1);
    const y1 = yStr(strings.length);
    drawn.push(
      <rect key="tabhit" className="schit" x={0} y={y0 - TSP / 2} width={W} height={y1 - y0 + TSP} onPointerDown={downTab} />,
      <path key="tabln" className="scline" d={strings.map((_, k) => `M${SP} ${yStr(k + 1)}H${W - SP}`).join("")} />,
      <text key="tabcl" className="scg" x={layout[r0] ? layout[r0].x + 0.6 * SP : SP} y={(y0 + y1) / 2}>{TAB_CLEF[strings.length >= 6 ? 6 : 4]}</text>,
    );
    layout.forEach((L, bi) => inRange(bi) && drawn.push(<path key={`tb${bi}`} className={`scbar ${bi === bars.length - 1 ? "end" : ""}`} d={`M${L.x + L.w} ${y0}V${y1}`} />));
    tabStaff.bars.forEach((evs, bi) =>
      inRange(bi) && evs.forEach((e) => {
        // Het vervolg van een boog krijgt geen getal (zoals Guitar Pro).
        if (e.cont) return;
        const x = xOfQ(bars[bi].start + e.at) + HEAD / 2;
        for (const h of e.heads) {
          const pos = tabOf.get(h.id);
          if (!pos) continue;
          const y = yStr(pos.s);
          const w = String(pos.f).length * 0.75 * SP + 0.5 * SP;
          drawn.push(
            <g
              key={`tn${h.id}`}
              className={`tabn ${ink(h.id)} ${tabFocus === h.id ? "focus" : ""}`}
              data-id={h.id}
              data-tab={`${pos.s}/${pos.f}`}
              onPointerDown={(ev) => downHead(ev, h.id, true)}
              onContextMenu={(ev) => headMenu(ev, h.id)}
            >
              <rect x={x - w / 2} y={y - 0.75 * SP} width={w} height={1.5 * SP} rx={2} />
              <text x={x} y={y} textAnchor="middle" dominantBaseline="central">{pos.f}</text>
            </g>,
          );
        }
      }),
    );
    // Alleen tab: het ritme eronder, zoals Guitar Pro (steeltjes omlaag, strepen, punten, rusten, triolen).
    if (tabMode === "only")
      tabStaff.bars.forEach((all, bi) => {
        if (!inRange(bi)) return;
        // Met twee stemmen het ritme van stem 1, zoals Guitar Pro.
        const evs = all.filter((e) => e.voice !== 2);
        const r = tabRhythm(evs);
        const L = layout[bi];
        const b = bars[bi];
        const top = y1 + 0.9 * SP;
        const end = y1 + 3.6 * SP;
        const xs = r.marks.map((m) => xOfQ(b.start + m.at) + HEAD / 2);
        r.marks.forEach((m, k) => {
          const x = xs[k];
          const key = `tr${bi}:${k}`;
          if (m.rest) {
            const bv = m.dur;
            const glyph = evs[k].bar ? REST[0][1] : (REST.find(([v]) => Math.abs(v - (isDotted(bv) ? (bv * 2) / 3 : bv)) < 1e-6) ?? REST[REST.length - 1])[1];
            const rx = evs[k].bar ? L.x + L.pre + (b.len * ppqUsed) / 2 - 0.7 * SP : x - 0.6 * SP;
            // Een hele rust hangt aan de middelste lijn, een halve staat op de lijn eronder, de rest in het midden.
            const mid = Math.ceil(strings.length / 2);
            const bvb = isDotted(bv) ? (bv * 2) / 3 : bv;
            const ry = evs[k].bar || bvb >= 4 - 1e-6 ? yStr(mid) : bvb >= 2 - 1e-6 ? yStr(mid + 1) : (y0 + y1) / 2;
            drawn.push(<text key={key} className="scg rest" data-rest={m.dur} x={rx} y={ry}>{glyph}</text>);
            return;
          }
          if (m.stem !== "none") drawn.push(<path key={key} className="scstem" data-dur={m.dur} d={`M${x} ${top}V${m.stem === "short" ? y1 + 2.3 * SP : end}`} />);
          if (m.flags) drawn.push(<text key={`${key}f`} className="scg" x={x} y={end}>{FLAG_DOWN[m.flags]}</text>);
          if (m.dot) drawn.push(<circle key={`${key}d`} className="scdot" cx={x + 0.6 * SP} cy={end - 0.5 * SP} r={0.2 * SP} />);
        });
        for (const s of r.beams) {
          const y = end - (s.level - 1) * 0.75 * SP;
          const xa = "at" in s ? xs[s.at] : xs[s.from];
          const xb = "at" in s ? xa + s.side * SP : xs[s.to];
          drawn.push(<path key={`tbm${bi}:${xa}:${xb}:${s.level}`} className="scbeam" d={`M${xa} ${y}L${xb} ${y}v${-0.5 * SP}L${xa} ${y - 0.5 * SP}Z`} />);
        }
        r.tuplets.forEach((t, k) =>
          drawn.push(<text key={`ttp${bi}:${k}`} className="scg small" x={(xs[t.from] + xs[t.to]) / 2} y={end + 1.6 * SP} textAnchor="middle">{GLYPH.three}</text>),
        );
      });
  }

  function drawEvents(events: StaffEvent[], si: number, bi: number) {
    const b = bars[bi];
    const L = layout[bi];
    // Waardestrepen: per groep één richting en één hoogte.
    type Geo = { down: boolean; stemX: number; end: number; lo: number; hi: number };
    const geo = new Map<StaffEvent, Geo>();
    // Twee stemmen een secunde of minder uit elkaar: stem 1 een kop naar rechts.
    const shift = new Map<StaffEvent, number>();
    for (const e of events) {
      if (e.voice !== 1 || !e.heads.length) continue;
      const o = events.find((x) => x.voice === 2 && x.heads.length && Math.abs(x.at - e.at) < 1e-6);
      if (o && e.heads.some((h) => o.heads.some((k) => Math.abs(h.step - k.step) <= 1))) shift.set(e, HEAD);
    }
    const xAt = (e: StaffEvent) => xOfQ(b.start + e.at) + (shift.get(e) ?? 0);
    for (const e of events) {
      if (!e.heads.length) continue;
      const steps = e.heads.map((h) => h.step);
      const lo = Math.min(...steps);
      const hi = Math.max(...steps);
      const x = xAt(e);
      let end = e.down ? yOf(si, lo) + STEM : yOf(si, hi) - STEM;
      if (e.down && end < yOf(si, 4)) end = yOf(si, 4);
      if (!e.down && end > yOf(si, 4)) end = yOf(si, 4);
      geo.set(e, { down: e.down, stemX: e.down ? x : x + HEAD, end, lo, hi });
    }
    const groups = new Map<string, StaffEvent[]>();
    for (const e of events) {
      if (e.beam === undefined || !e.heads.length) continue;
      const k = `${e.voice ?? 0}:${e.beam}`;
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
    }
    for (const g of groups.values()) {
      const all = g.flatMap((e) => e.heads.map((h) => h.step));
      // Drums met één stem: altijd omhoog (de handen).
      const down = g[0].voice ? g[0].voice === 2 : drums || g.every((e) => e.heads[0]?.slash) ? false : (Math.min(...all) + Math.max(...all)) / 2 >= 4;
      let end = down ? -Infinity : Infinity;
      for (const e of g) {
        const G = geo.get(e)!;
        const x = xAt(e);
        G.down = down;
        G.stemX = down ? x : x + HEAD;
        end = down ? Math.max(end, yOf(si, G.lo) + STEM) : Math.min(end, yOf(si, G.hi) - STEM);
      }
      for (const e of g) geo.get(e)!.end = end;
      // Balken: de eerste over de hele groep, de volgende tussen buren die er ook een hebben (anders een stompje).
      const dir = down ? -1 : 1;
      for (const sg of beamSegments(g.map((e) => levels(e.dur)))) {
        const y = end + dir * (sg.level - 1) * 0.75 * SP;
        const a = g["at" in sg ? sg.at : sg.from];
        const xa = geo.get(a)!.stemX;
        const x2 = "at" in sg ? xa + sg.side * SP : geo.get(g[sg.to])!.stemX;
        drawn.push(<path key={`bm${si}:${bi}:${a.at}:${sg.level}:${x2}`} className="scbeam" d={`M${xa} ${y}L${x2} ${y}v${dir * 0.5 * SP}L${xa} ${y + dir * 0.5 * SP}Z`} />);
      }
    }
    // Triolen: een 3 boven de groep.
    const trips = new Map<string, StaffEvent[]>();
    for (const e of events) {
      if (e.tuplet === undefined) continue;
      const k = `${e.voice ?? 0}:${e.tuplet}`;
      (trips.get(k) ?? trips.set(k, []).get(k)!).push(e);
    }
    for (const [t, g] of trips) {
      const xs = g.map(xAt);
      // Stem 2: de 3 onder de groep.
      const below = g[0].voice === 2;
      const ys = g.map((e) => (geo.get(e) ? (below ? Math.max(geo.get(e)!.end, yOf(si, geo.get(e)!.lo)) : Math.min(geo.get(e)!.end, yOf(si, geo.get(e)!.hi))) : yOf(si, below ? 0 : 8)));
      const y = below ? Math.max(yOf(si, 0), ...ys) + 2.2 * SP : Math.min(yOf(si, 8), ...ys) - 1.2 * SP;
      drawn.push(<text key={`tp${si}:${bi}:${t}`} className="scg small" x={(Math.min(...xs) + Math.max(...xs) + HEAD) / 2} y={y} textAnchor="middle">{GLYPH.three}</text>);
    }

    events.forEach((e, k) => {
      const x = xAt(e);
      const key = `${si}:${bi}:${k}`;
      if (!e.heads.length) {
        const bv = baseOf(e.dur);
        const glyph = e.bar ? REST[0][1] : (REST.find(([v]) => Math.abs(v - bv) < 1e-6) ?? REST[REST.length - 1])[1];
        const rx = e.bar ? L.x + L.pre + (b.len * ppqUsed) / 2 - 0.7 * SP : x;
        // Met twee stemmen: rusten van stem 1 hoger, van stem 2 lager.
        const whole = e.bar || bv >= 4;
        const half = !whole && bv >= 2;
        const ry = e.voice === 1 ? (whole ? 8 : half ? 6 : 8) : e.voice === 2 ? (whole ? 2 : half ? 2 : 0) : whole ? 6 : 4;
        drawn.push(<text key={`r${key}`} className="scg rest" data-voice={e.voice ?? ""} x={rx} y={yOf(si, ry)}>{glyph}</text>);
        if (!e.bar && isDotted(e.dur)) drawn.push(<text key={`rd${key}`} className="scg" x={rx + 1.6 * SP} y={yOf(si, ry + 1)}>{GLYPH.dot}</text>);
        return;
      }
      const G = geo.get(e)!;
      const bv = baseOf(e.dur);
      const shape = bv >= 4 - 1e-6 ? 0 : bv >= 2 - 1e-6 ? 1 : 2;
      const plain = [GLYPH.whole, GLYPH.half, GLYPH.black][shape];
      const hw = bv >= 4 - 1e-6 ? 1.69 * SP : HEAD;
      // Voortekens van boven naar beneden, elk een kolom verder naar links.
      let col = 0;
      for (const h of [...e.heads].sort((p, q) => q.step - p.step)) {
        const hx = h.slash ? x + hw - SLASH[shape][1] * SP : h.side ? (G.down ? x - hw : x + hw) : x;
        for (const l of ledgers(h.step)) drawn.push(<path key={`lg${key}:${h.id}:${l}`} className="scledger" d={`M${hx - 0.4 * SP} ${yOf(si, l)}h${hw + 0.8 * SP}`} />);
        if (h.acc) {
          // Een waarschuwingsvoorteken tussen haakjes (een kolom breder).
          const ax = x - 1.3 * SP - col * 1.1 * SP - (h.caut ? 1.12 * SP : 0);
          drawn.push(
            <text key={`ac${key}:${h.id}`} className={`scg ${ink(h.id)}`} data-caut={h.caut ? "1" : undefined} data-acc={h.acc} x={ax} y={yOf(si, h.step)}>
              {h.caut ? `\ue26a${ACC[h.acc]}\ue26b` : ACC[h.acc]}
            </text>,
          );
          col += h.caut ? 2 : 1;
        }
        drawn.push(
          <text
            key={`h${key}:${h.id}`}
            className={`scg head ${ink(h.id)}`}
            data-id={h.id}
            data-n={spelledName(h.spelled)}
            data-acc={h.acc ?? ""}
            data-voice={e.voice ?? ""}
            data-drum={h.drum?.head ?? ""}
            data-slash={h.slash ? "1" : undefined}
            x={hx}
            y={yOf(si, h.step)}
          >
            {h.slash ? SLASH[shape][0] : h.drum && h.drum.head !== "normal" ? DRUM_HEAD[h.drum.head][shape] : plain}
          </text>,
          ...(gest?.marks.get(h.id)?.ghost && !e.cont
            ? [
                <text key={`gp${key}:${h.id}`} className={`scg ${ink(h.id)}`} data-ghost="1" x={hx - 0.66 * SP} y={yOf(si, h.step)}>{"\ue26a"}</text>,
                <text key={`gq${key}:${h.id}`} className={`scg ${ink(h.id)}`} x={hx + hw + 0.1 * SP} y={yOf(si, h.step)}>{"\ue26b"}</text>,
              ]
            : []),
          ...(gest?.marks.get(h.id)?.flam && !e.cont
            ? [<text key={`gf${key}:${h.id}`} className={`scg small ${ink(h.id)}`} data-flam="1" x={hx - 1.9 * SP} y={yOf(si, h.step)}>{"\ue560"}</text>]
            : []),
          // Klikvlak zo groot als de kop: het tekstvak van een glyph is veel hoger en ving klikken op andere koppen.
          <rect
            key={`hh${key}:${h.id}`}
            className="hhit"
            data-id={h.id}
            x={hx - 0.15 * SP}
            y={yOf(si, h.step) - 0.6 * SP}
            width={(h.slash ? SLASH[shape][1] * SP : hw) + 0.3 * SP}
            height={1.2 * SP}
            onPointerDown={(ev) => downHead(ev, h.id)}
            onContextMenu={(ev) => headMenu(ev, h.id)}
          />,
        );
        if (isDotted(e.dur)) drawn.push(<text key={`d${key}:${h.id}`} className="scg" x={x + hw + 0.4 * SP} y={yOf(si, h.step % 2 === 0 ? h.step + 1 : h.step)}>{GLYPH.dot}</text>);
      }
      // Open hihat: een rondje boven de noot, boven het steeltje als dat omhoog staat.
      if (!e.cont && e.heads.some((h) => h.drum?.open)) {
        const top = Math.min(yOf(si, 10), yOf(si, G.hi) - SP, G.down ? Infinity : G.end - 0.4 * SP);
        drawn.push(<text key={`op${key}`} className="scg small" data-open="1" x={x + hw / 2} y={top} textAnchor="middle">{"\ue5e7"}</text>);
      }
      // Articulatie (stap 7): aan de kant van de kop, weg van het steeltje; marcato altijd erboven.
      const mk = e.cont ? null : markOf(e.heads[0].id);
      if (mk && mk !== "pizz" && mk !== "tremolo") {
        const above = mk === "marcato" || G.down;
        const step = above ? (G.hi % 2 === 0 ? G.hi + 1 : G.hi + 2) : G.lo % 2 === 0 ? G.lo - 1 : G.lo - 2;
        const ay = yOf(si, Math.max(above ? 9 : -99, Math.min(above ? 99 : -1, step))) + (above ? -0.2 : 0.2) * SP;
        drawn.push(<text key={`ar${key}`} className="scg art" data-art={mk} x={x + hw / 2} y={ay} textAnchor="middle">{ART_GLYPH[mk][above ? 0 : 1]}</text>);
      }
      if (bv < 4 - 1e-6) {
        const y0 = G.down ? yOf(si, G.hi) : yOf(si, G.lo);
        drawn.push(<path key={`st${key}`} className="scstem" d={`M${G.stemX} ${y0}V${G.end}`} />);
        if (mk === "tremolo") drawn.push(<text key={`tr${key}`} className="scg art" data-art="tremolo" x={G.stemX} y={(y0 + G.end) / 2 + (G.down ? 0.6 : 0.4) * SP} textAnchor="middle">{"\ue222"}</text>);
        // Een roll: tremolostrepen op de steel (1 achtsten, 2 zestienden, 3 sneller).
        const roll = e.cont ? 0 : Math.max(0, ...e.heads.map((h) => gest?.marks.get(h.id)?.roll ?? 0));
        if (roll && mk !== "tremolo")
          drawn.push(<text key={`ro${key}`} className="scg art" data-roll={roll} x={G.stemX} y={(y0 + G.end) / 2 + (G.down ? 0.6 : 0.4) * SP} textAnchor="middle">{String.fromCharCode(0xe21f + roll)}</text>);
        if (e.beam === undefined && levels(e.dur) > 0) {
          drawn.push(<text key={`fl${key}`} className="scg" x={G.stemX - (G.down ? 0 : 0.06 * SP)} y={G.end}>{(G.down ? FLAG_DOWN : FLAG_UP)[levels(e.dur)]}</text>);
        }
      }
      // Bogen naar het volgende stuk (ook over de maatstreep).
      if (e.tie) {
        // Het volgende stuk van dezelfde stem, ook in de volgende maat.
        const same = (o: StaffEvent) => (o.voice ?? 1) === (e.voice ?? 1);
        const here = events.slice(k + 1).find(same);
        const next = here ?? staves[si].bars[bi + 1]?.find(same);
        const nb = here ? b : bars[bi + 1];
        if (next && nb) {
          const x2 = xOfQ(nb.start + next.at) - 0.2 * SP;
          for (const h of e.heads) {
            const dy = G.down ? -0.7 * SP : 0.7 * SP;
            const y = yOf(si, h.step) + dy;
            const x1 = x + hw + 0.2 * SP;
            drawn.push(<path key={`ti${key}:${h.id}`} className="sctie" d={`M${x1} ${y}Q${(x1 + x2) / 2} ${y + dy * 1.4} ${x2} ${y}Q${(x1 + x2) / 2} ${y + dy * 1.1} ${x1} ${y}Z`} />);
          }
        }
      }
    });
  }

  const STAFFS: StaffKind[] = ["auto", "treble", "bass", "grand", "guitar", "bassGuitar", "drums"];
  const Q_LABEL: Record<number, string> = { 1: "1/4", 0.5: "1/8", 0.25: "1/16", 0.125: "1/32" };

  if (print) {
    // Eén systeem op papier: van net boven de hoogste hulplijnen tot onder de liedtekst of tab.
    const top = TOP - 4.5 * SP;
    const bottom = tabMode ? H : Math.min(H, Math.max(yOf(staves.length - 1, -6) + 2 * SP, hasLyr ? lyrYv(nVerses) + SP : 0, hasDyn ? yOf(0, -6) + 2 * SP + dynDrop : 0));
    // Bovenste en onderste lijn van deze partij (voor de accolade en de naam in de partituur), in pixels vanaf de bovenkant.
    const stTop = noteStaves.length ? yOf(0, 8) : yStr(1);
    const stBot = tabMode ? yStr(strings.length) : yOf(staves.length - 1, 0);
    return (
      <svg
        className="scsys"
        width={W * print.scale}
        height={(bottom - top) * print.scale}
        viewBox={`0 ${top} ${W} ${bottom - top}`}
        data-from={print.from}
        data-to={print.to}
        data-st={(stTop - top) * print.scale}
        data-sb={(stBot - top) * print.scale}
        style={{ ["--nc" as string]: "#1b1b1d" }}
      >
        {drawn}
      </svg>
    );
  }
  return (
    <div
      ref={winRef}
      className={`drumed proll score ${float ? "float" : ""}`}
      style={float ? { left: float.x, top: float.y, width: float.w, height: float.h } : undefined}
      onPointerUp={keepSize}
    >
      <div
        className="dh"
        onPointerDown={(e) => {
          if (!float || e.button !== 0 || (e.target as HTMLElement).closest("button,select,input,label,.osel")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          mv.current = { x: e.clientX, y: e.clientY, box: float };
        }}
        onPointerMove={(e) => {
          const m = mv.current;
          if (!m || !winRef.current) return;
          winRef.current.style.left = `${m.box.x + e.clientX - m.x}px`;
          winRef.current.style.top = `${m.box.y + e.clientY - m.y}px`;
        }}
        onPointerUp={(e) => {
          const m = mv.current;
          mv.current = null;
          if (m) onFloat(clampBox({ ...m.box, x: m.box.x + e.clientX - m.x, y: m.box.y + e.clientY - m.y }));
        }}
      >
        <span className="ttl">{track.name}</span>
        {instrument}
        <span className="sep" />
        <span className="seg">
          <button className="b dark" title={SC.roll} onClick={() => onView({ ...view, mode: undefined })}>{SC.roll}</button>
          <button className="b dark on" title={SC.score}>{SC.score}</button>
        </span>
        <span className="seg" title={SC.staff}>
          {STAFFS.map((k) => (
            <button key={k} className={`b dark ${(score.staff ?? "auto") === k ? "on" : ""}`} onClick={() => onScore({ ...score, staff: k === "auto" ? undefined : k })}>{SC.staffs[k]}</button>
          ))}
        </span>
        <span className="seg" title={SC.display}>
          {Q_CHOICES.map((q) => (
            <button key={q} className={`b dark ${set.q === q ? "on" : ""}`} onClick={() => onScore({ ...score, q })}>{Q_LABEL[q]}</button>
          ))}
          <button className={`b dark ${set.tuplets ? "on" : ""}`} title={SC.triplets} aria-pressed={set.tuplets} onClick={() => onScore({ ...score, tuplets: !set.tuplets })}>3</button>
          <button className={`b dark scvoices ${score.voices ? "on" : ""}`} title={SC.voices} aria-pressed={!!score.voices} onClick={() => onScore({ ...score, voices: !score.voices || undefined })}>
            <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden><circle cx="4" cy="3" r="2.2" fill="currentColor" /><path d="M6.2 3V-1" stroke="currentColor" strokeWidth="1.2" /><circle cx="10" cy="9" r="2.2" fill="currentColor" /><path d="M7.8 9v4" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
          <button className={`b dark scdynbtn ${dynOn ? "on" : ""}`} title={SC.dynamics} aria-pressed={dynOn} onClick={() => onScore({ ...score, dynamics: dynOn ? false : undefined })}>
            <i>mf</i>
          </button>
        </span>
        <button
          className={`b dark ${tabMode ? "on" : ""}`}
          title={SC.tab}
          onClick={(e) =>
            menu.open(e, [
              {
                kind: "choice",
                label: SC.tab,
                options: [
                  { label: SC.tabOff, value: "" },
                  { label: SC.tabWith, value: "with" },
                  { label: SC.tabOnly, value: "only" },
                ],
                value: tabMode ?? "",
                onPick: (v) => onScore({ ...score, tab: v ? (v as "with" | "only") : undefined }),
              },
              { kind: "choice", label: SC.capo, options: [0, 1, 2, 3, 4, 5, 7].map((c) => ({ label: String(c), value: c })), value: capo, onPick: (v) => onScore({ ...score, capo: Number(v) || undefined }) },
              { kind: "title", label: SC.tuning },
              ...TUNINGS.map((t) => ({ label: t.name.en, checked: t.id === tuning, onClick: () => onScore({ ...score, tuning: t.id }) })),
            ])
          }
        >
          {SC.tab}
        </button>
        <button className={`b dark ${set.clean ? "on" : ""}`} title={SC.clean} aria-pressed={set.clean} onClick={() => onScore({ ...score, clean: !set.clean })}>
          <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden><path d="M1 3h5M8 3h5M1 7h12" stroke="currentColor" strokeWidth="1.4" /></svg>
        </button>
        {sel.size ? <span className="prsel">{PR.notes(sel.size)}</span> : null}
        <span className="sp" />
        <button className="b dark" title={float ? s.dockBottom : s.popOut} onClick={() => (float ? onFloat(null) : popOut())}>{float ? "▁" : "⧉"}</button>
        <button className="b dark" title={s.close} onClick={onClose}>×</button>
      </div>
      <div className="scbody" ref={bodyRef} tabIndex={0} title={tabMode ? SC.tabHint : SC.hint} onKeyDown={onKey}>
        <svg width={W} height={H} onPointerMove={move} onPointerUp={up} style={{ ["--nc" as string]: track.color ?? "var(--hl)" }}>
          {drawn}
          <line ref={headRef} className="schead" x1={0} x2={0} y1={TOP - 5 * SP} y2={H - 2 * SP} style={{ display: "none" }} />
        </svg>
        {lyr && lyricOn.some((o) => o.id === lyr.id) ? (
          <input
            key={`${lyr.id}:${lyr.v}`}
            className="sclyrin"
            data-noemoji
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            spellCheck={false}
            style={{ left: xq(lyricOn.find((o) => o.id === lyr.id)!.q) - 45, top: lyrYv(lyr.v) - 1.6 * SP }}
            value={lyr.text}
            onChange={(e) => setLyr({ ...lyr, text: e.target.value })}
            onKeyDown={lyricKey}
            onBlur={() => {
              setLyric(lyr.id, lyr.v, lyr.text);
              setLyr(null);
            }}
          />
        ) : null}
      </div>
      <ContextMenu menu={menu.menu} onClose={menu.close} />
    </div>
  );
}
