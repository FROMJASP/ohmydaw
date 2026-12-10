"use client";

// De piano roll van een MIDI-blok, onderin het Edit-venster of los zwevend (zoals
// de drumsequencer). Klik op een lege plek zet een noot (slepen maakt hem langer),
// een noot slepen verplaatst hem (tijd op het raster, toonhoogte per halve toon),
// de rechterrand maakt hem langer of korter, rechtsklik wist. Ctrl/Cmd-slepen op een
// lege plek selecteert, Shift-klik voegt toe. Onderaan een baan naar keuze (klik op
// zijn naam): de aanslag of release velocity (slepen zet hoe hard, rechtsklik de
// gereedschappen), of een controller van het blok (CcLane.tsx). Alt is los van het raster. Tijdens slepen tekent het venster zelf; pas
// bij loslaten gaat er één wijziging naar het project (één stap voor undo).

import { EscClose } from "./useEscClose";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { dropMenuOwner, setMenuOwner } from "@/lib/appMenu";
import type { StudioDict } from "@/i18n/studio";
import type { TrackSpec } from "@/lib/song";
import { BEATS_PER_BAR, isBlackKey, noteId, pitchName, type MidiClip, type Note } from "@/lib/midi";
import { applyGroove, cleanQuantize, grooveFrom, HUMANIZE, humanizeNotes, quantizeNotes, SAFES, STRENGTHS, SWINGS, type QuantizeSet } from "@/lib/midiTiming";
import type { FloatBox } from "./DrumEditor";
import { CHORD_MS, stepBack, stepInsert } from "@/lib/midiRecord";
import { onNoteIn } from "@/lib/noteInput";
import { arpeggiate, flamNotes, stampChords, strumNotes } from "@/lib/noteTools";
import { inKey, keyAtBeat, fitToKey, scaleSteps, snapPitch, stepInKey } from "@/lib/keySnap";
import { parseNote, type Key } from "@/lib/theory";
import { KEYTOOLS } from "@/i18n/keytools";
import { PR } from "@/i18n/pianoroll";
import { ART } from "@/i18n/articulation";
import { SC } from "@/i18n/score";
import { artShort } from "@/lib/articulation";
import {
  chopNotes, copyNotes, duplicateNotes, fixedLength, invertNotes, joinNotes, legatoNotes, lengthBy, moveStartBy,
  notesOfPitch, pasteNotes, removeOverlaps, reverseNotes, setVelocity, spanOf, splitNotesAt, stretchNotes, toggleMute,
  type NoteClip,
} from "@/lib/noteEdit";
import { ContextMenu, useContextMenu, type MenuItem } from "./ContextMenu";
import {
  chordOfPitches, fitZoom, ghostNotes, gridStep, noteColor, rowsFor, PPB_DEFAULT, PPB_MAX, PPB_MIN, ROW_DEFAULT, ROW_MAX, ROW_MIN,
  type RollView,
} from "@/lib/rollView";
import { COMMON_LANES, isLane, velTool, type CcLane, type CcPoint, type VelTool } from "@/lib/midiCc";
import { CcLaneView } from "./CcLane";
import { NoteGenWindow } from "./NoteGenWindow";
import { applyGenerated, connectNotes, generate, genParam, recombineNotes, type GenParams, type GenType } from "@/lib/noteGen";
import { bend14, cleanExpr, EXPR_KINDS, MPE_BEND, type ExprKind } from "@/lib/mpe";
import { askText } from "./Dialog";
import "./pianoroll.css";
import { mouseHolds } from "@/lib/mouseMods";

/** Het klembord van de piano roll, gedeeld tussen blokken (kopiëren in het ene, plakken in het andere). */
const board: { clip: NoteClip | null } = { clip: null };
const keep = (c: NoteClip | null) => {
  if (c) board.clip = c;
};

type KeySeg = { from: number; to: number; key: Key };
/** Een tegel van twaalf rijen (bovenste rij is toonhoogte 127, pitch class 7) met de toonsoort gemarkeerd. */
function scaleBg(key: Key, ROW: number): string {
  const stops: string[] = [];
  for (let k = 0; k < 12; k++) {
    const pc = (7 - k + 12) % 12;
    const p = 120 + pc;
    const tonic = pc === parseNote(key.tonic);
    const c = !inKey(p, key) ? "transparent" : tonic ? "var(--prkey-tonic)" : "var(--prkey)";
    stops.push(`${c} ${k * ROW}px ${(k + 1) * ROW}px`);
  }
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}
const keyShort = (k: Key) => `${k.tonic}${k.mode === "minor" ? "m" : ""}`;

const VELH = 64;
const CCH = 84;
const GRIDS: { label: string; beats: number }[] = [
  { label: "1/4", beats: 1 },
  { label: "1/8", beats: 0.5 },
  { label: "1/16", beats: 0.25 },
  { label: "1/32", beats: 0.125 },
  { label: "1/64", beats: 0.0625 },
];

type Drag =
  | { mode: "move" | "len" | "start"; x: number; y: number; orig: Note[]; ids: Set<string>; key: string; moved: boolean; fresh?: boolean; copyOf?: Set<string> }
  | { mode: "marquee"; x: number; y: number; cx: number; cy: number; base: Set<string> }
  | { mode: "vel"; orig: Note[]; field: "vel" | "rel" };

/** De expressiebanen (MPE): baannaam in de weergave, de soort in de noot en de controllerbaan die hem tekent. */
const EXPR_LANES: Record<string, ExprKind> = { xbend: "bend", xpress: "press", xtimbre: "timbre" };
const EXPR_LANE_OF: Record<ExprKind, string> = { bend: "xbend", press: "xpress", timbre: "xtimbre" };
const EXPR_AS: Record<ExprKind, CcLane> = { bend: "bend", press: "pressure", timbre: "cc74" };

export function PianoRoll({
  track, clip, s, float, followRef, onFloat, onNotes, onCc, onClose, instrument, keys, keySnap, onKeySnap, view, onView, others = [], rowNames, clipQ = 0, grooves = [],
}: {
  track: TrackSpec;
  clip: MidiClip;
  s: StudioDict;
  float: FloatBox | null;
  /** Hier hangt de studio de plek van de playhead aan (in maten, null is gestopt). */
  followRef: React.MutableRefObject<((bar: number | null) => void) | null>;
  onFloat(box: FloatBox | null): void;
  /** Eén wijziging van de noten (na loslaten). */
  onNotes(notes: Note[]): void;
  /** Eén wijziging van een controllerbaan van het blok (leeg: de baan weg). */
  onCc?(lane: CcLane, pts: CcPoint[] | undefined): void;
  onClose(): void;
  /** De instrumentkeuze, naast de titel. */
  instrument?: React.ReactNode;
  /** De toonsoort per stuk van de inhoud (in tellen), uit de delen van het stuk. */
  keys: KeySeg[];
  /** Op de toonsoort: snappen, rijen markeren, noten erbuiten gedimd. */
  keySnap: boolean;
  onKeySnap(on: boolean): void;
  /** Wat de piano roll laat zien (zoom, raster, kleur, vouwen, spoken); per project bewaard. */
  view: RollView;
  onView(v: RollView): void;
  /** Andere MIDI-blokken (met hun spoorkleur en spoor) voor de spoken op de achtergrond. */
  others?: { clip: MidiClip; color: string; trackId: string }[];
  /** Namen per toonhoogte (de pads van een drumkit). */
  rowNames?: Map<number, string>;
  /** De tel (kwartnoot) van het stuk waar tel nul van het blok valt: swing en groove volgen de tellen van het stuk. */
  clipQ?: number;
  /** Blokken en audiosporen om de groove van over te nemen: aanslagen in tellen van het stuk. */
  grooves?: { id: string; label: string; get(): Promise<{ q: number; v?: number }[] | null> }[];
}) {
  // Zoom en raster lokaal (vloeiend tijdens het wiel), na een korte pauze naar het project.
  const [ppb, setPpb] = useState(view.ppb ?? PPB_DEFAULT);
  const [ROW, setRow] = useState(view.row ?? ROW_DEFAULT);
  const [base, setBase] = useState(view.grid ?? 0.25);
  const [tuplet, setTuplet] = useState<RollView["tuplet"]>(view.tuplet);
  const step = gridStep(base, tuplet);
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  });
  useEffect(() => {
    const v = viewRef.current;
    if (v.ppb === ppb && v.row === ROW && (v.grid ?? 0.25) === base && v.tuplet === tuplet) return;
    const t = setTimeout(() => onView({ ...viewRef.current, ppb, row: ROW, grid: base, tuplet }), 400);
    return () => clearTimeout(t);
  }, [ppb, ROW, base, tuplet, onView]);
  const KEYW = rowNames?.size ? 88 : 46;
  const [sel, setSel] = useState<Set<string>>(new Set());
  /** Stapinvoer (stap 5): waar de volgende noot komt, in tellen; null is uit. */
  const [stepAt, setStepAt] = useState<number | null>(null);
  const [draft, setDraft] = useState<Note[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const lastLen = useRef(1);
  const lastVel = useRef(100);
  /** Waar de muis het laatst in het raster was (in tellen): daar plakt Mod+V en knipt Mod+E. */
  const lastBeat = useRef<number | null>(null);
  const menu = useContextMenu();
  const notes = draft ?? clip.notes;

  const offset = (clip.offset ?? 0) * BEATS_PER_BAR;
  // Stapinvoer: de noten en de plek van nu, ook tussen twee renders in (een akkoord komt binnen een paar ms).
  const stepLive = useRef({ notes: clip.notes, at: 0, last: -1e9, step, onNotes });
  useEffect(() => {
    const r = stepLive.current;
    r.notes = clip.notes;
    r.step = step;
    r.onNotes = onNotes;
    if (stepAt !== null) r.at = stepAt;
  });
  const stepOn = stepAt !== null;
  useEffect(() => {
    if (!stepOn) return;
    return onNoteIn((n) => {
      const r = stepLive.current;
      const chord = n.at - r.last < CHORD_MS;
      r.last = n.at;
      const out = stepInsert(r.notes, r.at, r.step, n.pitch, n.vel, chord);
      r.notes = out.notes;
      r.at = out.at;
      r.onNotes(out.notes);
      setStepAt(out.at);
      setSel(new Set([out.id]));
    });
  }, [stepOn]);
  /** Stapinvoer aan (achter de gekozen noten, anders aan het begin van het blok) of uit. */
  const toggleStep = () => {
    if (stepOn) return setStepAt(null);
    const ch = clip.notes.filter((n) => sel.has(n.id));
    setStepAt(ch.length ? Math.max(...ch.map((n) => n.start + n.length)) : offset);
    requestAnimationFrame(() => (document.querySelector(".proll .prgrid") as HTMLElement | null)?.focus());
  };
  const winEnd = offset + clip.bars * BEATS_PER_BAR;
  const noteEnd = notes.reduce((m, n) => Math.max(m, n.start + n.length), 0);
  const beats = Math.ceil((Math.max(winEnd, noteEnd) + BEATS_PER_BAR * 2) / BEATS_PER_BAR) * BEATS_PER_BAR;
  const W = beats * ppb;
  // De rijen (toonhoogtes van boven naar beneden): alle 128, of gevouwen op de noten of de toonladder.
  const keyHere = keyAtBeat(keys, offset);
  const rows = rowsFor(view.fold, clip.notes, keyHere, draft ? draft.map((n) => n.pitch) : []);
  const rowOf = new Map(rows.map((p, i) => [p, i]));
  const yOf = (p: number) => (rowOf.get(p) ?? -1) * ROW;
  const pitchAtY = (y: number) => rows[Math.max(0, Math.min(rows.length - 1, Math.floor(y / ROW)))];
  /** De rij `d` rijen hoger (min is lager) dan toonhoogte `p`, binnen de rijen die er zijn. */
  const rowsFrom = (p: number, d: number) => {
    const i = rowOf.get(p);
    if (i === undefined) return Math.max(0, Math.min(127, p + d));
    return rows[Math.max(0, Math.min(rows.length - 1, i - d))];
  };
  const H = rows.length * ROW;

  const bodyRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const velRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const winRef = useRef<HTMLDivElement>(null);

  // Bij openen: naar de noten (of de middelste C) en het begin van het blok.
  const placed = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || placed.current === clip.id) return;
    placed.current = clip.id;
    const ps = clip.notes.map((n) => n.pitch);
    const mid = ps.length ? Math.round((Math.min(...ps) + Math.max(...ps)) / 2) : 60;
    const near = rows.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a), rows[0]);
    el.scrollTop = Math.max(0, yOf(near) - el.clientHeight / 2);
    el.scrollLeft = Math.max(0, offset * ppb - 20);
  });

  // De playhead van het stuk, buiten React om.
  useEffect(() => {
    followRef.current = (bar) => {
      const h = headRef.current;
      if (!h) return;
      if (bar === null || bar < clip.start || bar > clip.start + clip.bars) {
        h.style.display = "none";
        return;
      }
      h.style.display = "";
      const x = ((bar - clip.start) * BEATS_PER_BAR + offset) * ppb;
      h.style.transform = `translateX(${x}px)`;
      // Meeschuiven per bladzijde, zolang de playhead in beeld was en er rechts uit loopt.
      const el = bodyRef.current;
      if (el && !drag) {
        const view = el.clientWidth - KEYW;
        const rel = x - el.scrollLeft;
        if (rel > view - 4 && rel < view + ppb * 2) el.scrollLeft = x - view * 0.1;
      }
    };
    return () => {
      followRef.current = null;
    };
  });

  // ------------------------------------------------------------ rekenen
  const at = (e: { clientX: number; clientY: number }) => {
    const r = gridRef.current!.getBoundingClientRect();
    return { beat: (e.clientX - r.left) / ppb, pitch: pitchAtY(e.clientY - r.top) };
  };
  const snap = (x: number, free: boolean) => (free ? x : Math.round(x / step) * step);
  const commit = (next: Note[]) => {
    setDraft(null);
    onNotes(next.map((n) => ({ ...n, pitch: Math.max(0, Math.min(127, n.pitch)), start: Math.max(0, n.start) })));
  };

  // ------------------------------------------------------------ noten
  const downNote = (e: React.PointerEvent, n: Note) => {
    e.stopPropagation();
    if (e.button === 2) return;
    if (e.button !== 0) return;
    gridRef.current?.focus();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const edge = Math.min(8, r.width / 3);
    const mode = e.clientX > r.right - edge ? "len" : e.clientX < r.left + Math.min(5, r.width / 4) ? "start" : "move";
    lastVel.current = n.vel;
    let ids = sel;
    if (e.shiftKey) {
      ids = new Set(sel);
      if (ids.has(n.id)) ids.delete(n.id);
      else ids.add(n.id);
      setSel(ids);
      if (!ids.has(n.id)) return;
    } else if (!sel.has(n.id)) {
      ids = new Set([n.id]);
      setSel(ids);
    }
    gridRef.current!.setPointerCapture(e.pointerId);
    if (mode === "move" && (e.ctrlKey || e.metaKey)) {
      // Ctrl/Cmd-slepen kopieert: de kopieën gaan mee, de originelen blijven staan.
      const map = new Map([...ids].map((id) => [id, noteId()]));
      const copies = clip.notes.filter((x) => ids.has(x.id)).map((x) => ({ ...x, id: map.get(x.id)! }));
      const cids = new Set(copies.map((x) => x.id));
      setSel(cids);
      setDrag({ mode, x: e.clientX, y: e.clientY, orig: [...clip.notes, ...copies], ids: cids, key: map.get(n.id)!, moved: false, copyOf: ids });
      return;
    }
    setDrag({ mode, x: e.clientX, y: e.clientY, orig: clip.notes, ids, key: n.id, moved: false });
  };
  const downGrid = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    gridRef.current?.focus();
    gridRef.current!.setPointerCapture(e.pointerId);
    if (e.ctrlKey || e.metaKey) {
      // In pixels binnen het raster (dat verschuift niet tijdens het slepen).
      const r = gridRef.current!.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      setDrag({ mode: "marquee", x, y, cx: x, cy: y, base: e.shiftKey ? new Set(sel) : new Set() });
      return;
    }
    const p = at(e);
    const start = mouseHolds(e, "free") ? p.beat : Math.floor(p.beat / step) * step;
    if (keySnap && !mouseHolds(e, "free")) {
      // Buiten de toonsoort: naar de laddertoon aan de kant van de rij waar je klikte.
      const r = gridRef.current!.getBoundingClientRect();
      const upper = ((e.clientY - r.top) % ROW) < ROW / 2;
      p.pitch = snapPitch(p.pitch, keyAtBeat(keys, Math.max(0, start)), upper ? 1 : -1);
    }
    const n: Note = { id: noteId(), pitch: p.pitch, start: Math.max(0, start), length: Math.max(step, lastLen.current), vel: lastVel.current };
    const next = [...clip.notes, n];
    setDraft(next);
    setSel(new Set([n.id]));
    setDrag({ mode: "len", x: e.clientX, y: e.clientY, orig: next, ids: new Set([n.id]), key: n.id, moved: true, fresh: true });
  };
  const moveGrid = (e: React.PointerEvent) => {
    lastBeat.current = at(e).beat;
    if (!drag) return;
    if (drag.mode === "marquee") {
      const r = gridRef.current!.getBoundingClientRect();
      const d = { ...drag, cx: e.clientX - r.left, cy: e.clientY - r.top };
      setDrag(d);
      const [x0, x1] = [Math.min(d.x, d.cx), Math.max(d.x, d.cx)].map((v) => v / ppb);
      const [y0, y1] = [Math.min(d.y, d.cy), Math.max(d.y, d.cy)];
      const hit = clip.notes.filter((n) => n.start < x1 && n.start + n.length > x0 && rowOf.has(n.pitch) && yOf(n.pitch) < y1 && yOf(n.pitch) + ROW > y0);
      setSel(new Set([...d.base, ...hit.map((n) => n.id)]));
      return;
    }
    if (drag.mode === "vel") return;
    const dx = (e.clientX - drag.x) / ppb;
    const moved = drag.moved || Math.abs(e.clientX - drag.x) > 2 || Math.abs(e.clientY - drag.y) > 2;
    const key = drag.orig.find((n) => n.id === drag.key);
    if (!key) return;
    if (drag.mode === "move") {
      // Het gegrepen begin landt op het raster; de rest schuift evenveel mee.
      const dBeat = snap(key.start + dx, mouseHolds(e, "free")) - key.start;
      // Gevouwen: naar de volgende rij die er is; anders per halve toon.
      const dRows = -Math.round((e.clientY - drag.y) / ROW);
      const dPitch = view.fold ? rowsFrom(key.pitch, dRows) - key.pitch : dRows;
      const lo = Math.min(...drag.orig.filter((n) => drag.ids.has(n.id)).map((n) => n.start));
      const db = Math.max(dBeat, -lo);
      if (keySnap && !mouseHolds(e, "free")) {
        // Op de toonsoort: de gegrepen noot gaat naar een laddertoon, de rest evenveel laddertonen mee.
        const kk = keyAtBeat(keys, key.start + db);
        const target = snapPitch(key.pitch + dPitch, kk, dPitch >= 0 ? 1 : -1);
        const steps = scaleSteps(key.pitch, target, kk);
        setDraft(drag.orig.map((n) => (drag.ids.has(n.id) ? { ...n, start: n.start + db, pitch: stepInKey(n.pitch, steps, keyAtBeat(keys, n.start + db)) } : n)));
      } else setDraft(drag.orig.map((n) => (drag.ids.has(n.id) ? { ...n, start: n.start + db, pitch: Math.max(0, Math.min(127, n.pitch + dPitch)) } : n)));
    } else if (drag.mode === "start") {
      // De linkerrand: het begin op het raster, het eind blijft staan.
      const d = snap(key.start + dx, mouseHolds(e, "free")) - key.start;
      setDraft(moveStartBy(drag.orig, drag.ids, d, mouseHolds(e, "free") ? 0.01 : step));
    } else {
      // Een nieuwe noot: zo lang als tot de muis (maar niet korter dan zijn eerste lengte zolang je niet sleept).
      const want = drag.fresh
        ? Math.abs(e.clientX - drag.x) > 3 ? snap(at(e).beat, mouseHolds(e, "free")) - key.start : key.length
        : snap(key.start + key.length + dx, mouseHolds(e, "free")) - key.start;
      const dLen = Math.max(mouseHolds(e, "free") ? 0.01 : step, want) - key.length;
      setDraft(drag.orig.map((n) => (drag.ids.has(n.id) ? { ...n, length: Math.max(mouseHolds(e, "free") ? 0.01 : step, n.length + dLen) } : n)));
    }
    if (moved !== drag.moved) setDrag({ ...drag, moved });
  };
  const upGrid = () => {
    if (!drag) return;
    setDrag(null);
    if (drag.mode === "marquee" || drag.mode === "vel") return;
    if (!drag.moved || !draft) {
      setDraft(null);
      if (drag.copyOf) setSel(drag.copyOf);
      return;
    }
    const k = draft.find((n) => n.id === drag.key);
    if (k && drag.mode === "len") lastLen.current = k.length;
    commit(draft);
  };

  // ------------------------------------------------------------ generators
  const [genOpen, setGenOpen] = useState(false);
  /** Een generator over het hele blok: vervangen (Rhythm alleen zijn eigen toon) of erbij; de nieuwe noten gekozen. */
  const runGen = (t: GenType, p: GenParams, replace: boolean) => {
    const made = generate(t, offset, winEnd, p, (b) => keyAtBeat(keys, b));
    onNotes(applyGenerated(clip.notes, made, offset, winEnd, replace, t === "rhythm" ? genParam("rhythm", p, "pitch") : undefined));
    setSel(new Set(made.map((n) => n.id)));
  };

  // ------------------------------------------------------------ velocity
  const lane = view.lane === "rel" || (view.lane && (isLane(view.lane) || EXPR_LANES[view.lane])) ? view.lane : "vel";
  // Note expression (MPE, stap 7): de lijn van de gekozen noot, getekend als controllerbaan in tellen van het blok.
  const exprKind: ExprKind | null = EXPR_LANES[lane] ?? null;
  const exprNote = exprKind ? [...clip.notes].filter((n) => sel.has(n.id)).sort((a, b) => a.start - b.start)[0] ?? null : null;
  const ccLane = exprKind ? EXPR_AS[exprKind] : lane !== "vel" && lane !== "rel" ? (lane as CcLane) : null;
  const exprPts = (): CcPoint[] | undefined => {
    if (!exprKind || !exprNote) return undefined;
    // Een expressielijn loopt recht tussen de punten (geen sprongen zoals een controller).
    return exprNote.expr?.[exprKind]?.map((p, i) => ({ at: exprNote.start + p.at, v: exprKind === "bend" ? bend14(p.v) : p.v, ...(i ? { ramp: true } : {}) }));
  };
  const setExpr = (pts: CcPoint[] | undefined) => {
    if (!exprKind || !exprNote) return;
    const n = exprNote;
    // Een klik naast de noot doet niets (de lijn hoort bij de noot); geen punt op zijn rand vastgeklemd.
    const EDGE = 1 / 64;
    const back = (pts ?? []).filter((p) => p.at >= n.start - EDGE && p.at <= n.start + n.length + EDGE).map((p) => ({ at: Math.max(0, Math.min(n.length, p.at - n.start)), v: exprKind === "bend" ? ((p.v - 8192) / 8192) * MPE_BEND : p.v }));
    const line = cleanExpr(exprKind, back, n.length);
    const expr = { ...n.expr, [exprKind]: line };
    if (!line) delete expr[exprKind];
    onNotes(clip.notes.map((x) => (x.id === n.id ? { ...x, expr: EXPR_KINDS.some((k) => expr[k]) ? expr : undefined } : x)));
  };
  const field: "vel" | "rel" = lane === "rel" ? "rel" : "vel";
  const laneH = ccLane ? CCH : VELH;
  const velAt = (e: React.PointerEvent, list: Note[], f: "vel" | "rel") => {
    const r = velRef.current!.getBoundingClientRect();
    const beat = (e.clientX - r.left - KEYW + velRef.current!.scrollLeft) / ppb;
    const v = Math.max(f === "rel" ? 0 : 1, Math.min(127, Math.round(((r.bottom - e.clientY) / (VELH - 6)) * 127)));
    // De noot onder de muis (het dichtstbijzijnde begin binnen een halve tel); geselecteerde gaan voor.
    const near = list.filter((n) => Math.abs(n.start - beat) < Math.max(0.5, 6 / ppb) || (beat >= n.start && beat < n.start + Math.min(n.length, 0.5)));
    const pick = near.filter((n) => sel.size === 0 || sel.has(n.id));
    const hits = new Set((pick.length ? pick : near).map((n) => n.id));
    return list.map((n) => (hits.has(n.id) ? (f === "rel" ? { ...n, rel: v || undefined } : { ...n, vel: v }) : n));
  };
  const downVel = (e: React.PointerEvent) => {
    if (e.button !== 0 || ccLane) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ mode: "vel", orig: clip.notes, field });
    setDraft(velAt(e, clip.notes, field));
  };
  const moveVel = (e: React.PointerEvent) => {
    if (drag?.mode !== "vel" || !draft) return;
    setDraft(velAt(e, draft, drag.field));
  };
  /** Gereedschap voor de aanslag (of release velocity) van de gekozen noten, anders van alle. */
  const velMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (ccLane || drag) return;
    const tool = (t: VelTool) => onNotes(velTool(clip.notes, sel, t, field));
    menu.open(e, [
      { kind: "title", label: lane === "rel" ? PR.release : PR.velTools },
      { kind: "choice", label: PR.scale, options: [{ label: "90%", value: 90 }, { label: "110%", value: 110 }], value: null, onPick: (v) => tool({ kind: "scale", pct: Number(v) }) },
      { kind: "choice", label: PR.add, options: [{ label: "-10", value: -10 }, { label: "+10", value: 10 }], value: null, onPick: (v) => tool({ kind: "add", d: Number(v) }) },
      { kind: "choice", label: PR.rampVel, options: [{ label: PR.up, value: 1 }, { label: PR.down, value: -1 }], value: null, onPick: (v) => tool(Number(v) > 0 ? { kind: "ramp", from: 50, to: 120 } : { kind: "ramp", from: 120, to: 50 }) },
      { kind: "choice", label: PR.compress, options: [{ label: "50%", value: 50 }, { label: "0%", value: 0 }], value: null, onPick: (v) => tool({ kind: "compress", pct: Number(v) }) },
      { kind: "choice", label: PR.humanize, options: [{ label: "±5", value: 5 }, { label: "±12", value: 12 }], value: null, onPick: (v) => tool({ kind: "random", amount: Number(v), seed: (Date.now() & 0xffffff) | 1 }) },
    ]);
  };
  /** De baan onderin kiezen: aanslag, release velocity of een controller (met punten: een stip). */
  const laneMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    const has = (k: string) => !!clip.cc?.[k as CcLane]?.length;
    const used = Object.keys(clip.cc ?? {}).filter((k) => isLane(k) && has(k) && !COMMON_LANES.includes(k as CcLane));
    const pick = (k: string) => () => onView({ ...view, lane: k === "vel" ? undefined : k });
    const exprUsed = (k: ExprKind) => clip.notes.some((n) => !!n.expr?.[k]?.length);
    menu.open(e, [
      { label: PR.velocity, checked: lane === "vel", onClick: pick("vel") },
      { label: PR.release, checked: lane === "rel", hint: clip.notes.some((n) => n.rel) ? "•" : undefined, onClick: pick("rel") },
      { kind: "sep" },
      ...[...COMMON_LANES, ...(used as CcLane[])].map((k) => ({ label: PR.laneName(k), checked: lane === k, hint: has(k) ? "•" : undefined, onClick: pick(k) })),
      {
        label: PR.otherCc,
        onClick: () =>
          void askText(PR.ccNumber, { title: PR.lane, value: ccLane?.startsWith("cc") ? ccLane.slice(2) : "" }).then((t) => {
            const n = Number(t?.trim());
            if (t !== null && Number.isInteger(n) && isLane(`cc${n}`)) pick(`cc${n}`)();
          }),
      },
      { kind: "title", label: PR.noteExpr },
      ...EXPR_KINDS.map((k) => ({ label: PR.exprName[k], checked: exprKind === k, hint: exprUsed(k) ? "•" : undefined, onClick: pick(EXPR_LANE_OF[k]) })),
    ]);
  };
  const upVel = () => {
    if (drag?.mode !== "vel") return;
    setDrag(null);
    if (draft) commit(draft);
  };

  // ------------------------------------------------------------ toetsen
  /** Een bewerking op de gekozen noten (of alle, als `all` en er niets gekozen is), met de nieuwe selectie. */
  const edit = (fn: (notes: Note[], ids: Set<string>) => Note[] | { notes: Note[]; ids: string[] }, all = false) => {
    const ids = sel.size || !all ? sel : new Set(clip.notes.map((n) => n.id));
    if (!ids.size) return;
    const out = fn(clip.notes, ids);
    if (Array.isArray(out)) {
      onNotes(out);
      // Wat nog bestaat blijft gekozen (knippen geeft nieuwe stukken, die erbij).
      const old = new Set(clip.notes.map((n) => n.id));
      setSel(new Set(out.filter((n) => ids.has(n.id) || !old.has(n.id)).map((n) => n.id)));
    } else {
      onNotes(out.notes);
      setSel(new Set(out.ids));
    }
  };
  const doCopy = () => {
    const c = copyNotes(clip.notes, sel);
    keep(c);
    return !!c;
  };
  const doDelete = () => {
    if (!sel.size) return;
    onNotes(clip.notes.filter((n) => !sel.has(n.id)));
    setSel(new Set());
  };
  /** Plakken op de muis (op het raster), anders direct achter de selectie of aan het begin van het blok. */
  const pasteAt = (beat?: number) => {
    const c = board.clip;
    if (!c) return;
    const chosen = clip.notes.filter((n) => sel.has(n.id));
    const at = beat ?? (lastBeat.current !== null ? Math.max(0, Math.floor(lastBeat.current / step) * step) : chosen.length ? spanOf(chosen)[1] : offset);
    const out = pasteNotes(clip.notes, c, at);
    onNotes(out.notes);
    setSel(new Set(out.ids));
  };
  const splitAtMouse = () => {
    const b = lastBeat.current;
    if (b === null) return;
    edit((l, ids) => splitNotesAt(l, ids, Math.round(b / step) * step));
  };

  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    // Stapinvoer: pijl rechts is een rust, links een stap terug, Backspace haalt de laatste stap weg.
    if (stepAt !== null && !mod && (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Backspace" || e.key === "Escape")) {
      e.preventDefault();
      e.stopPropagation();
      const r = stepLive.current;
      if (e.key === "Escape") return setStepAt(null);
      if (e.key === "ArrowRight") r.at = r.at + step;
      else if (e.key === "ArrowLeft") r.at = Math.max(offset, r.at - step);
      else {
        const out = stepBack(r.notes, r.at, step);
        r.at = Math.max(offset, out.at);
        r.notes = out.notes;
        onNotes(out.notes);
      }
      setStepAt(r.at);
      return;
    }
    const chosen = clip.notes.filter((n) => sel.has(n.id));
    const shift = (fn: (n: Note) => Note) => onNotes(clip.notes.map((n) => (sel.has(n.id) ? fn(n) : n)));
    if (e.key === "Delete" || e.key === "Backspace") {
      if (!chosen.length) return;
      doDelete();
    } else if (mod && k === "a") {
      setSel(new Set(clip.notes.map((n) => n.id)));
    } else if (mod && k === "c") {
      if (!doCopy()) return;
    } else if (mod && k === "x") {
      if (!doCopy()) return;
      doDelete();
    } else if (mod && k === "v") {
      if (!board.clip) return;
      pasteAt();
    } else if (mod && k === "d") {
      if (!chosen.length) return;
      edit((l, ids) => duplicateNotes(l, ids, step));
    } else if (mod && k === "j") {
      if (chosen.length < 2) return;
      edit(joinNotes);
    } else if (mod && k === "e") {
      if (!chosen.length) return;
      splitAtMouse();
    } else if (!mod && k === "m") {
      if (!chosen.length) return;
      edit(toggleMute);
    } else if (!mod && k === "q") {
      // Alt+Q: alleen het begin (zoals Quick quantize start times in FL Studio).
      doQuantize(e.altKey);
    } else if (!mod && k === "z") {
      zoomToFit();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!chosen.length) return;
      const up = e.key === "ArrowUp" ? 1 : -1;
      // Op de toonsoort: een laddertoon (Shift een octaaf, zeven laddertonen).
      if (keySnap && !e.altKey) shift((n) => ({ ...n, pitch: stepInKey(n.pitch, up * (e.shiftKey ? 7 : 1), keyAtBeat(keys, n.start)) }));
      else shift((n) => ({ ...n, pitch: Math.max(0, Math.min(127, n.pitch + up * (e.shiftKey ? 12 : 1))) }));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (!chosen.length) return;
      const dir = e.key === "ArrowRight" ? 1 : -1;
      // Shift: langer of korter (zoals Ableton). Ctrl/Cmd: een maat. Alt: fijn (een kwart rasterstap).
      if (e.shiftKey) {
        onNotes(lengthBy(clip.notes, sel, dir * (e.altKey ? step / 4 : step), e.altKey ? 0.01 : step));
      } else {
        const d = dir * (mod ? BEATS_PER_BAR : e.altKey ? step / 4 : step);
        if (Math.min(...chosen.map((n) => n.start)) + d < -1e-9) return;
        shift((n) => ({ ...n, start: Math.max(0, n.start + d) }));
      }
    } else if (e.key === "Escape") {
      if (!sel.size) return;
      setSel(new Set());
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ------------------------------------------------------------ menu's
  const LENGTHS = [
    { label: "1/16", value: 0.25 },
    { label: "1/8", value: 0.5 },
    { label: "1/4", value: 1 },
    { label: "1/2", value: 2 },
    { label: "1", value: 4 },
  ];
  /** Het articulatielabel van een noot (alleen met een expression map; zonder `art` niets, dat is de standaard). */
  const artOf = (n: Note) => (n.art && track.artMap ? ((a) => (a ? artShort(a) : null))(track.artMap.arts.find((a) => a.id === n.art)) : null);
  const noteMenu = (e: React.MouseEvent, n: Note) => {
    lastBeat.current = at(e).beat;
    const ids = sel.has(n.id) ? sel : new Set([n.id]);
    if (!sel.has(n.id)) setSel(ids);
    const many = ids.size > 1;
    const on = (fn: (l: Note[], x: Set<string>) => Note[] | { notes: Note[]; ids: string[] }) => () => {
      const out = fn(clip.notes, ids);
      if (Array.isArray(out)) onNotes(out);
      else {
        onNotes(out.notes);
        setSel(new Set(out.ids));
      }
    };
    const muted = clip.notes.filter((x) => ids.has(x.id)).every((x) => x.mute);
    // Expression map van het spoor (articulation.ts): de articulatie van de gekozen noten.
    const arts = track.artMap?.arts ?? [];
    const artNow = new Set(clip.notes.filter((x) => ids.has(x.id)).map((x) => x.art ?? ""));
    const artItems: MenuItem[] = arts.length ? [
      { kind: "choice", label: ART.articulation, options: [{ label: ART.none, value: "" }, ...arts.map((a) => ({ label: artShort(a), value: a.id }))], value: artNow.size === 1 ? [...artNow][0] : null,
        onPick: (v) => onNotes(clip.notes.map((x) => { if (!ids.has(x.id)) return x; const { art: _a, ...rest } = x; void _a; return v ? { ...rest, art: String(v) } : rest; })) },
      { kind: "sep" },
    ] : [];
    const items: MenuItem[] = [
      ...artItems,
      { label: PR.cut, hint: "Mod+X", onClick: () => { keep(copyNotes(clip.notes, ids)); onNotes(clip.notes.filter((x) => !ids.has(x.id))); setSel(new Set()); } },
      { label: PR.copy, hint: "Mod+C", onClick: () => keep(copyNotes(clip.notes, ids)) },
      { label: PR.paste, hint: "Mod+V", disabled: !board.clip, onClick: () => pasteAt(Math.max(0, Math.floor(at(e).beat / step) * step)) },
      { label: PR.duplicate, hint: "Mod+D", onClick: on((l, x) => duplicateNotes(l, x, step)) },
      { label: PR.del, hint: "Del", onClick: () => { onNotes(clip.notes.filter((x) => !ids.has(x.id))); setSel(new Set()); } },
      { kind: "sep" },
      { label: muted ? PR.unmute : PR.mute, hint: "M", onClick: on(toggleMute) },
      { label: PR.split, hint: "Mod+E", onClick: on((l, x) => splitNotesAt(l, x, Math.round(at(e).beat / step) * step)) },
      { label: PR.chop, onClick: on((l, x) => chopNotes(l, x, step)) },
      { label: PR.join, hint: "Mod+J", disabled: !many, onClick: on(joinNotes) },
      { label: PR.legato, disabled: !many, onClick: on(legatoNotes) },
      { kind: "choice", label: PR.fixed, options: LENGTHS, value: null, onPick: (v) => on((l, x) => fixedLength(l, x, Number(v)))() },
      { label: PR.overlaps, onClick: on(removeOverlaps) },
      { kind: "sep" },
      { kind: "choice", label: PR.stretch, options: [{ label: "×½", value: 0.5 }, { label: "×2", value: 2 }], value: null, onPick: (v) => on((l, x) => stretchNotes(l, x, Number(v)))() },
      { label: PR.reverse, disabled: !many, onClick: on(reverseNotes) },
      { label: PR.invert, disabled: !many, onClick: on(invertNotes) },
      { kind: "sep" },
      ...(many ? [{ kind: "choice" as const, label: PR.strum, options: [{ label: "↑", value: "up" }, { label: "↓", value: "down" }], value: null, onPick: (v: number | string) => on((l, x) => strumNotes(l, x, step / 4, v as "up" | "down"))() },
      { kind: "choice" as const, label: PR.arpeggio, options: [{ label: "↑", value: "up" }, { label: "↓", value: "down" }, { label: "↕", value: "updown" }], value: null, onPick: (v: number | string) => on((l, x) => arpeggiate(l, x, step, v as "up" | "down" | "updown"))() }] : []),
      { label: PR.flam, onClick: on((l, x) => flamNotes(l, x, step / 4)) },
      { kind: "choice", label: PR.stamp, options: [{ label: PR.triad, value: "triad" }, { label: PR.seventh, value: "seventh" }, { label: PR.power, value: "power" }], value: null, onPick: (v) => on((l, x) => stampChords(l, x, v as "triad" | "seventh" | "power", (b) => keyAtBeat(keys, b)))() },
      ...(many ? [{ kind: "choice" as const, label: PR.connect, options: [{ label: "1/8", value: 0.5 }, { label: "1/16", value: 0.25 }], value: null, onPick: (v: number | string) => on((l, x) => connectNotes(l, x, Number(v), (b) => keyAtBeat(keys, b)))() },
      { kind: "choice" as const, label: PR.recombine, options: [{ label: PR.rotate, value: "rotate" }, { label: "↔", value: "reverse" }, { label: PR.shuffle, value: "shuffle" }], value: null, onPick: (v: number | string) => onNotes(recombineNotes(clip.notes, ids, v as "rotate" | "reverse" | "shuffle", (Date.now() & 0xffff) | 1)) }] : []),
      { kind: "sep" },
      { label: PR.selectPitch, onClick: () => setSel(new Set(notesOfPitch(clip.notes, n.pitch))) },
    ];
    // Twee keer rechts klikken wist meteen (zoals bij akkoorden).
    menu.open(e, items, () => { onNotes(clip.notes.filter((x) => !ids.has(x.id))); setSel(new Set()); });
  };
  const gridMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (drag) return;
    const beat = Math.max(0, Math.floor(at(e).beat / step) * step);
    menu.open(e, [
      { label: PR.paste, hint: "Mod+V", disabled: !board.clip, onClick: () => pasteAt(beat) },
      { label: PR.selectAll, hint: "Mod+A", disabled: !clip.notes.length, onClick: () => setSel(new Set(clip.notes.map((n) => n.id))) },
    ]);
  };
  /** Klik op een toets van het klavier: alle noten van die toonhoogte (Shift erbij). */
  const pickPitch = (e: React.PointerEvent, p: number) => {
    if (e.button !== 0) return;
    const hit = notesOfPitch(clip.notes, p);
    setSel(e.shiftKey ? new Set([...sel, ...hit]) : new Set(hit));
    gridRef.current?.focus();
  };
  const chosenNotes = notes.filter((n) => sel.has(n.id));
  const selVel = chosenNotes.length && chosenNotes.every((n) => n.vel === chosenNotes[0].vel) ? String(chosenNotes[0].vel) : "";

  const chord = chosenNotes.length > 1 ? chordOfPitches(chosenNotes.map((n) => n.pitch), keyAtBeat(keys, Math.min(...chosenNotes.map((n) => n.start)))) : null;
  const ghosts = view.ghosts ? ghostNotes(clip, others.filter((o) => view.ghosts === "all" || o.trackId === track.id)) : [];
  const viewMenu = (e: React.MouseEvent) =>
    menu.open(e, [
      { kind: "choice", label: PR.color, options: [{ label: PR.byTrack, value: "track" }, { label: PR.byVel, value: "vel" }, { label: PR.byPitch, value: "pitch" }], value: view.color ?? "track", onPick: (v) => onView({ ...view, color: v === "track" ? undefined : (v as RollView["color"]) }) },
      { kind: "choice", label: PR.fold, options: [{ label: PR.off, value: "" }, { label: PR.foldNotes, value: "notes" }, { label: PR.foldScale, value: "scale" }], value: view.fold ?? "", onPick: (v) => onView({ ...view, fold: (v || undefined) as RollView["fold"] }) },
      { kind: "choice", label: PR.ghosts, options: [{ label: PR.off, value: "" }, { label: PR.ghostTrack, value: "track" }, { label: PR.ghostAll, value: "all" }], value: view.ghosts ?? "", onPick: (v) => onView({ ...view, ghosts: (v || undefined) as RollView["ghosts"] }) },
      { kind: "sep" },
      { label: PR.zoomFit, hint: "Z", disabled: !clip.notes.length, onClick: zoomToFit },
    ]);

  // Timing (stap 4): kwantiseren met de instellingen van het project, humanize en groove.
  const qs: QuantizeSet = view.q ?? {};
  const setQ = (p: Partial<QuantizeSet>) => onView({ ...view, q: cleanQuantize({ ...qs, ...p }) });
  /** Tel nul van het blok, op het raster gelegd: zo blijft het raster dat van het blok en valt swing op de tellen van het stuk. */
  const qBase = Math.round(clipQ / step) * step;
  const doQuantize = (startOnly = false) => {
    const ids = sel.size ? sel : undefined;
    const q = quantizeNotes(clip.notes, step, startOnly ? { ...qs, ends: "start" } : qs, ids, qBase);
    onNotes(keySnap ? fitToKey(q, keys, ids) : q);
  };
  const doHumanize = (k: keyof typeof HUMANIZE) => onNotes(humanizeNotes(clip.notes, HUMANIZE[k], sel.size ? sel : undefined));
  const doGroove = (g: (typeof grooves)[number]) => {
    const ids = sel.size ? sel : undefined;
    void g.get().then((hits) => {
      const gr = hits?.length ? grooveFrom(hits, step) : null;
      if (gr) onNotes(applyGroove(clip.notes, gr, clipQ, ids, qs.strength ?? 100, 50));
    });
  };
  const qMenu = (e: React.MouseEvent) =>
    menu.open(e, [
      { label: s.quantize, hint: "Q", disabled: !clip.notes.length, onClick: () => doQuantize() },
      { label: PR.qStartOnly, hint: "Alt+Q", disabled: !clip.notes.length, onClick: () => doQuantize(true) },
      { kind: "sep" },
      { kind: "choice", label: PR.strength, options: STRENGTHS.map((v) => ({ label: `${v}%`, value: v })), value: qs.strength ?? 100, onPick: (v) => setQ({ strength: Number(v) }) },
      { kind: "choice", label: PR.swing, options: SWINGS.map((v) => ({ label: v ? `${v}%` : PR.off, value: v })), value: qs.swing ?? 0, onPick: (v) => setQ({ swing: Number(v) }) },
      { kind: "choice", label: PR.qEnds, options: [{ label: PR.qStart, value: "start" }, { label: PR.qBoth, value: "both" }], value: qs.ends ?? "both", onPick: (v) => setQ({ ends: v === "start" ? "start" : undefined }) },
      { kind: "choice", label: PR.qSafe, title: PR.qSafeHint, options: SAFES.map((v) => ({ label: v ? `${v}%` : PR.off, value: v })), value: qs.safe ?? 0, onPick: (v) => setQ({ safe: Number(v) }) },
      { label: PR.qInput, checked: !!qs.input, onClick: () => setQ({ input: !qs.input }) },
      { kind: "sep" },
      { kind: "choice", label: PR.humanizeNotes, options: [{ label: PR.light, value: "light" }, { label: PR.medium, value: "medium" }, { label: PR.strong, value: "strong" }], value: null, onPick: (v) => doHumanize(v as keyof typeof HUMANIZE) },
      { label: `${PR.grooveFrom}…`, disabled: !grooves.length || !clip.notes.length, onClick: () => setTimeout(() => menu.open(e, [{ kind: "title", label: PR.grooveFrom }, ...grooves.map((g) => ({ label: g.label, onClick: () => doGroove(g) }))]), 0) },
    ]);
  /** Zoom naar de gekozen noten (of alle), beide assen, en daar naartoe scrollen. */
  const zoomToFit = () => {
    const el = bodyRef.current;
    const list = chosenNotes.length ? chosenNotes : clip.notes;
    if (!el || !list.length) return;
    const [a, b] = spanOf(list);
    const lo = Math.min(...list.map((n) => n.pitch));
    const hi = Math.max(...list.map((n) => n.pitch));
    const span = rows.filter((p) => p >= lo && p <= hi).length;
    const z = fitZoom(b - a, span + 2, el.clientWidth - KEYW, el.clientHeight);
    setPpb(z.ppb);
    setRow(z.row);
    requestAnimationFrame(() => {
      el.scrollLeft = Math.max(0, a * z.ppb - (el.clientWidth - KEYW) * 0.05);
      el.scrollTop = Math.max(0, (rowOf.get(hi) ?? 0) * z.row - z.row);
    });
  };

  // Ctrl/Cmd + wiel zoomt de tijd rond de muis, Alt + wiel de hoogte; anders gewoon scrollen.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const kw = KEYW;
      if (e.altKey && !(e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        const y = e.clientY - r.top + el.scrollTop;
        const d = e.deltaY || e.deltaX;
        setRow((h) => {
          const next = Math.max(ROW_MIN, Math.min(ROW_MAX, Math.round(h * Math.exp(-d * 0.0025))));
          el.scrollTop = (y * next) / h - (e.clientY - r.top);
          return next;
        });
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      const x = e.clientX - r.left - kw + el.scrollLeft;
      setPpb((p) => {
        const next = Math.max(PPB_MIN, Math.min(PPB_MAX, p * Math.exp(-e.deltaY * 0.002)));
        el.scrollLeft = (x * next) / p - (e.clientX - r.left - kw);
        return next;
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [KEYW]);
  const syncVel = () => {
    if (velRef.current && bodyRef.current) velRef.current.scrollLeft = bodyRef.current.scrollLeft;
  };

  // ------------------------------------------------------------ los venster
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

  const marquee = drag?.mode === "marquee" ? { left: Math.min(drag.x, drag.cx), top: Math.min(drag.y, drag.cy), width: Math.abs(drag.cx - drag.x), height: Math.abs(drag.cy - drag.y) } : null;
  // Radial menu (RadialMenu.tsx): handelingen op de gekozen noten (zonder keuze meestal alle noten van het blok).
  const transpose = (n: number) => edit((l, ids) => l.map((x) => (!ids.has(x.id) ? x : { ...x, pitch: keySnap && Math.abs(n) === 1 ? stepInKey(x.pitch, n, keyAtBeat(keys, x.start)) : Math.max(0, Math.min(127, x.pitch + n)) })), true);
  const stamp = (kind: "triad" | "seventh" | "power") => edit((l, x) => stampChords(l, x, kind, (b) => keyAtBeat(keys, b)), true);
  const rollActs: Record<string, () => void> = {
    "roll:quantize": () => doQuantize(false),
    "roll:quantizeStart": () => doQuantize(true),
    "roll:legato": () => edit(legatoNotes, true),
    "roll:chord": () => stamp("triad"),
    "roll:seventh": () => stamp("seventh"),
    "roll:power": () => stamp("power"),
    "roll:up": () => transpose(1),
    "roll:down": () => transpose(-1),
    "roll:octUp": () => transpose(12),
    "roll:octDown": () => transpose(-12),
    "roll:duplicate": () => edit((l, ids) => duplicateNotes(l, ids, step), true),
    "roll:join": () => edit(joinNotes, true),
    "roll:chop": () => edit((l, ids) => chopNotes(l, ids, step), true),
    "roll:mute": () => edit(toggleMute),
    "roll:reverse": () => edit(reverseNotes, true),
    "roll:invert": () => edit(invertNotes, true),
    "roll:flam": () => edit((l, ids) => flamNotes(l, ids, step / 4), true),
    "roll:delete": () => void (sel.size && doDelete()),
  };
  const rollRef = useRef(rollActs);
  useEffect(() => {
    rollRef.current = rollActs;
  });
  useEffect(() => {
    setMenuOwner("roll", Object.fromEntries(Object.keys(rollRef.current).map((id) => [id, () => rollRef.current[id]?.()])));
    return () => dropMenuOwner("roll");
  }, []);

  const color = track.color ?? "var(--hl)";

  return (
    <div
      ref={winRef}
      className={`drumed proll ${float ? "float" : ""}`}
      style={float ? { left: float.x, top: float.y, width: float.w, height: float.h } : undefined}
      onPointerUp={keepSize}
    >
      {/* Los zwevend sluit Esc het venster, zoals elk zwevend venster; eerst stapinvoer en dan de keuze. */}
      {float && <EscClose onClose={() => (stepAt !== null ? setStepAt(null) : sel.size ? setSel(new Set()) : onClose())} />}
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
          <button className="b dark on" title={SC.roll}>{SC.roll}</button>
          <button className="b dark" title={SC.score} onClick={() => onView({ ...view, mode: "score" })}>{SC.score}</button>
        </span>
        <span className="seg" title={s.gridWord}>
          {GRIDS.map((g) => (
            <button key={g.label} className={`b dark ${base === g.beats ? "on" : ""}`} onClick={() => setBase(g.beats)}>{g.label}</button>
          ))}
          <button className={`b dark ${tuplet === "t" ? "on" : ""}`} title={PR.triplet} aria-pressed={tuplet === "t"} onClick={() => setTuplet(tuplet === "t" ? undefined : "t")}>T</button>
          <button className={`b dark ${tuplet === "d" ? "on" : ""}`} title={PR.dotted} aria-pressed={tuplet === "d"} onClick={() => setTuplet(tuplet === "d" ? undefined : "d")}>·</button>
        </span>
        <button className={`b dark preye ${view.fold || view.ghosts || (view.color && view.color !== "track") ? "on" : ""}`} title={PR.view} onClick={viewMenu}>
          <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden><path d="M1 5c1.6-2.7 3.6-4 6-4s4.4 1.3 6 4c-1.6 2.7-3.6 4-6 4S2.6 7.7 1 5z" fill="none" stroke="currentColor" strokeWidth="1.3" /><circle cx="7" cy="5" r="1.8" fill="currentColor" /></svg>
        </button>
        <span className={`prq ${view.q && Object.keys(view.q).length ? "set" : ""}`}>
          <button className="b dark" title={keySnap ? `${s.quantize} + ${KEYTOOLS.keySnap}` : s.quantize} onClick={() => doQuantize()}>Q</button>
          <button className="b dark prqchev" title={PR.qSettings} onClick={qMenu} onContextMenu={qMenu}>
            <svg viewBox="0 0 8 5" width="8" height="5" aria-hidden><path d="M0.5 0.5 4 4 7.5 0.5" fill="none" stroke="currentColor" /></svg>
          </button>
        </span>
        <button className={`b dark prstep ${stepOn ? "on" : ""}`} title={PR.stepInput} aria-pressed={stepOn} onClick={toggleStep}>
          <svg width="15" height="10" viewBox="0 0 15 10" aria-hidden><ellipse cx="3.3" cy="7.6" rx="2.4" ry="1.7" fill="currentColor" /><path d="M5.3 7.4V1" stroke="currentColor" strokeWidth="1.2" /><path d="M8 5h6M12 3l2 2-2 2" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
        </button>
        <button className={`b dark prgen ${genOpen ? "on" : ""}`} title={PR.gen} aria-pressed={genOpen} onClick={() => setGenOpen(!genOpen)}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M6 0.5 7.2 4.8 11.5 6 7.2 7.2 6 11.5 4.8 7.2 0.5 6 4.8 4.8Z" fill="currentColor" /></svg>
        </button>
        <button className={`b dark prkeybtn ${keySnap ? "on" : ""}`} title={KEYTOOLS.keySnap} aria-pressed={keySnap} onClick={() => onKeySnap(!keySnap)}>
          <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden><path d="M0 9.5h4v-3h4v-3h4" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
          {keyShort(keyHere)}
        </button>
        {chosenNotes.length ? (
          <span className="prsel">
            {PR.notes(chosenNotes.length)}
            {chord && <b className="prchord" title={PR.chord}>{chord}</b>}
            <label>
              {PR.vel}{" "}
              <input
                key={`${[...sel].join()}:${selVel}`}
                defaultValue={selVel}
                placeholder="-"
                inputMode="numeric"
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") {
                    (e.target as HTMLInputElement).value = selVel;
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                onBlur={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (Number.isFinite(v) && String(v) !== selVel) onNotes(setVelocity(clip.notes, sel, v));
                }}
              />
            </label>
          </span>
        ) : null}
        <span className="sp" />
        <button className="b dark" title={float ? s.dockBottom : s.popOut} onClick={() => (float ? onFloat(null) : popOut())}>{float ? "▁" : "⧉"}</button>
        <button className="b dark" title={s.close} onClick={onClose}>×</button>
      </div>
      <div className="prbody" ref={bodyRef} onScroll={syncVel}>
        <div className="prwrap" style={{ width: KEYW + W, height: H, ["--row" as string]: `${ROW}px`, ["--keyw" as string]: `${KEYW}px` }}>
          <div className="prkeys" style={{ height: H }}>
            {rows.map((p, i) => {
              // Namen: een drumpad, of bij vouwen elke rij, anders alleen de C's.
              const name = rowNames?.get(p) ?? (view.fold || p % 12 === 0 ? pitchName(p) : "");
              return (
                <div key={p} className={`pk ${isBlackKey(p) && !rowNames?.has(p) ? "blk" : ""} ${rowNames?.has(p) ? "drum" : ""} ${keySnap && inKey(p, keyHere) ? "inkey" : ""} ${chosenNotes.some((n) => n.pitch === p) ? "picked" : ""}`} style={{ top: i * ROW, height: ROW }} title={rowNames?.has(p) ? `${rowNames.get(p)} (${pitchName(p)})` : undefined} onPointerDown={(e) => pickPitch(e, p)}>
                  {ROW >= 8 ? name : ""}
                </div>
              );
            })}
          </div>
          <div
            ref={gridRef}
            className={`prgrid ${drag && "copyOf" in drag && drag.copyOf ? "copying" : ""}`}
            tabIndex={0}
            title={PR.hint}
            style={{ left: KEYW, width: W, height: H, ["--ppb" as string]: `${ppb}px`, ["--stp" as string]: `${ppb * step}px` }}
            onPointerDown={downGrid}
            onPointerMove={moveGrid}
            onPointerUp={upGrid}
            onKeyDown={onKey}
            onPointerLeave={() => { if (!drag) lastBeat.current = null; }}
            onContextMenu={gridMenu}
          >
            {rows.map((p, i) => (isBlackKey(p) ? <div key={p} className="prrow blk" style={{ top: i * ROW, height: ROW }} /> : null))}
            {keySnap && !view.fold && keys.map((k) => (
              <div key={k.from} className="prscale" style={{ left: k.from * ppb, width: (Math.min(k.to, beats) - k.from) * ppb, backgroundImage: scaleBg(k.key, ROW) }} />
            ))}
            {ghosts.map((g, i) =>
              rowOf.has(g.pitch) ? <div key={i} className="prghost" style={{ left: g.start * ppb, top: yOf(g.pitch), width: Math.max(2, g.length * ppb - 1), height: ROW - 1, ["--nc" as string]: g.color }} /> : null,
            )}
            <div className="proutside" style={{ left: 0, width: offset * ppb }} />
            <div className="proutside" style={{ left: winEnd * ppb, right: 0 }} />
            {stepAt !== null && <div className="prstepline" style={{ left: stepAt * ppb }} />}
            {notes.map((n) => !rowOf.has(n.pitch) ? null : (
              <div
                key={n.id}
                className={`prn ${sel.has(n.id) ? "on" : ""} ${n.start < offset || n.start >= winEnd ? "out" : ""} ${keySnap && !inKey(n.pitch, keyAtBeat(keys, n.start)) ? "oos" : ""} ${n.mute ? "mute" : ""}`}
                style={{ left: n.start * ppb, top: yOf(n.pitch), width: Math.max(3, n.length * ppb - 1), height: ROW - 1, ["--nc" as string]: noteColor(view.color, n, color), ["--v" as string]: n.vel / 127, opacity: !view.color || view.color === "track" ? 0.55 + (n.vel / 127) * 0.45 : 1 }}
                title={`${pitchName(n.pitch)}  ${n.vel}`}
                onPointerDown={(e) => downNote(e, n)}
                onContextMenu={(e) => noteMenu(e, n)}
              >
                {n.length * ppb > 26 && ROW >= 10 ? <span>{rowNames?.get(n.pitch) ?? pitchName(n.pitch)}</span> : null}
                {artOf(n) && n.length * ppb > 14 && ROW >= 10 ? <b className="prart">{artOf(n)}</b> : null}
              </div>
            ))}
            <svg className="prbends" width={W} height={H} aria-hidden>
              {notes.map((n) => {
                const b = n.expr?.bend;
                if (!b?.length || n.mute) return null;
                const y0 = yOf(n.pitch) + ROW / 2;
                const pts = [...(b[0].at > 0 ? [{ at: 0, v: b[0].v }] : []), ...b, ...(b[b.length - 1].at < n.length ? [{ at: n.length, v: b[b.length - 1].v }] : [])];
                return <polyline key={n.id} points={pts.map((p) => `${(n.start + p.at) * ppb},${y0 - p.v * ROW}`).join(" ")} style={{ ["--nc" as string]: noteColor(view.color, n, color) }} />;
              })}
            </svg>
            {marquee && <div className="prmarq" style={marquee} />}
            <div className="prhead" ref={headRef} style={{ display: "none" }} />
          </div>
        </div>
      </div>
      <div className={`prvel ${ccLane ? "cc" : ""} ${exprKind ? "expr" : ""}`} ref={velRef} title={exprKind ? (exprNote ? PR.ccHint : PR.exprPick) : ccLane ? PR.ccHint : lane === "rel" ? PR.release : s.velocityWord} style={{ height: laneH }} onPointerDown={downVel} onPointerMove={moveVel} onPointerUp={upVel} onContextMenu={velMenu}>
        <div className="prvelin" style={{ width: KEYW + W, height: laneH, ["--keyw" as string]: `${KEYW}px` }}>
          <button className="pvl" title={PR.lane} onPointerDown={(e) => e.stopPropagation()} onClick={laneMenu} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
            {exprKind ? PR.exprShort[exprKind] : ccLane ? PR.laneShort(ccLane) : lane === "rel" ? "Rel" : PR.vel}
            <svg width="7" height="5" viewBox="0 0 7 5" aria-hidden><path d="M0.5 0.8 3.5 4 6.5 0.8" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
          {exprKind && exprNote && <div className="prxspan" style={{ left: KEYW + exprNote.start * ppb, width: exprNote.length * ppb }} />}
          {exprKind && !exprNote ? null : ccLane ? (
            <CcLaneView
              key={exprKind ? `x:${exprNote?.id}` : ccLane}
              lane={ccLane}
              pts={exprKind ? exprPts() : clip.cc?.[ccLane]}
              ppb={ppb}
              keyw={KEYW}
              width={W}
              height={laneH}
              step={step}
              color={color}
              laneRef={velRef}
              onChange={(pts) => (exprKind ? setExpr(pts) : onCc?.(ccLane, pts))}
              openMenu={(e, items) => menu.open(e, items)}
            />
          ) : (
            notes.map((n) => {
              const v = field === "rel" ? (n.rel ?? 0) : n.vel;
              return <div key={n.id} className={`pv ${sel.has(n.id) ? "on" : ""} ${n.mute ? "mute" : ""} ${field === "rel" && !n.rel ? "unset" : ""}`} style={{ left: KEYW + n.start * ppb, height: Math.max(2, (v / 127) * (VELH - 6)), ["--nc" as string]: noteColor(view.color, n, color) }} />;
            })
          )}
        </div>
      </div>
      <ContextMenu menu={menu.menu} onClose={menu.close} />
      {genOpen && <NoteGenWindow onGenerate={runGen} onClose={() => setGenOpen(false)} />}
    </div>
  );
}
