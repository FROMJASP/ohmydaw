// Instrumentlagen (docs/layers.md), zoals de Instrument Rack van Ableton en de Summing Stack van Logic: meer
// instrumenten op één spoor die dezelfde noten krijgen. `TrackSpec.instrument` blijft de eerste laag (met zijn
// instellingen in `layerMain`), `TrackSpec.layers` zijn de andere. Elke laag heeft een eigen volume, pan, demp en
// eventueel een toets- en aanslagbereik, zodat je per toets een andere klank speelt.
//
// In de motor wordt elke laag een eigen sub-spoor dat in de ingang van het spoor speelt, vóór de inserts
// (`layer` in de spec, nativeSpec.ts). Een instrument-plug-in van de eerste laag heet daar "inst:<spoor>" (zoals
// zonder lagen), die van een andere laag "inst:<spoor>:<laag>". Geen React: na te rekenen in verify-layers.ts.

import type { Instrument } from "./midi";

/** De drumkit gaat als stem buiten de motor om en kan dus geen laag zijn; de rest wel. */
export type LayerInstrument = Exclude<Instrument, { type: "drums" }>;

/** Wat een laag over zijn geluid zegt. Zonder een veld: 0 dB, midden, aan, alle toetsen en aanslagen. */
export interface LayerMix {
  db?: number;
  pan?: number;
  mute?: boolean;
  /** Laagste en hoogste toets (MIDI 0 tot 127). */
  lo?: number;
  hi?: number;
  /** Laagste en hoogste aanslag (1 tot 127). */
  vlo?: number;
  vhi?: number;
}

export interface InstrumentLayer extends LayerMix {
  id: string;
  inst: LayerInstrument;
}

/** Hoeveel lagen een spoor kan hebben, de eerste meegeteld. */
export const MAX_LAYERS = 8;
/** Het id van de eerste laag (`TrackSpec.instrument`). */
export const MAIN = "main";

type LayerTrack = { id: string; instrument?: Instrument; layers?: InstrumentLayer[]; layerMain?: LayerMix };

/** Een laag zoals de rest van de studio hem ziet: de eerste en de andere op dezelfde manier. */
export interface LayerView extends LayerMix {
  id: string;
  inst: LayerInstrument;
  /** De naam van een instrument-plug-in in de motor. */
  instId: string;
  main: boolean;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Of een instrument een laag kan krijgen (en zelf een laag kan zijn): alles behalve de drumkit. */
export const layerable = (i: Instrument | null | undefined): i is LayerInstrument => !!i && i.type !== "drums";

/** Of dit spoor meer dan één laag heeft. */
export const layered = (tr: LayerTrack) => !!tr.layers?.length && layerable(tr.instrument);

/** De naam van de plug-in van een laag in de motor. */
export const layerInstId = (trackId: string, layerId: string) => (layerId === MAIN ? `inst:${trackId}` : `inst:${trackId}:${layerId}`);
/** Het sub-spoor van een laag in de spec van de motor. */
export const layerTrackId = (trackId: string, layerId: string) => `${trackId}:${layerId}`;

/** "inst:<spoor>" of "inst:<spoor>:<laag>" terug naar spoor en laag (null als het geen instrument is). */
export function parseInstId(id: string): { track: string; layer: string } | null {
  if (!id.startsWith("inst:")) return null;
  const rest = id.slice(5);
  const at = rest.indexOf(":");
  return at < 0 ? { track: rest, layer: MAIN } : { track: rest.slice(0, at), layer: rest.slice(at + 1) };
}

/** Alle lagen van een spoor, de eerste vooraan. Leeg zonder (laagbaar) instrument. */
export function layersOf(tr: LayerTrack): LayerView[] {
  if (!layerable(tr.instrument)) return [];
  return [
    { ...(tr.layerMain ?? {}), id: MAIN, inst: tr.instrument, instId: layerInstId(tr.id, MAIN), main: true },
    ...(tr.layers ?? []).filter((l) => layerable(l.inst)).map((l) => ({ ...l, instId: layerInstId(tr.id, l.id), main: false })),
  ];
}

/** Het bereik van een laag: [laagste, hoogste toets, laagste, hoogste aanslag], altijd geldig. */
export function layerKeys(m: LayerMix): [number, number, number, number] {
  const lo = clamp(Math.round(m.lo ?? 0), 0, 127);
  const hi = clamp(Math.round(m.hi ?? 127), lo, 127);
  const vlo = clamp(Math.round(m.vlo ?? 0), 0, 127);
  const vhi = clamp(Math.round(m.vhi ?? 127), vlo, 127);
  return [lo, hi, vlo, vhi];
}
/** Of een laag alle toetsen en aanslagen speelt. */
export const fullRange = (m: LayerMix) => layerKeys(m).join() === "0,127,0,127";
/** Of een noot (toonhoogte, aanslag) in de laag klinkt. */
export function inLayer(n: { pitch: number; vel: number }, m: LayerMix): boolean {
  const [lo, hi, vlo, vhi] = layerKeys(m);
  const p = Math.round(n.pitch);
  const v = Math.round(n.vel);
  return p >= lo && p <= hi && v >= vlo && v <= vhi;
}

/** Een laag erbij (achteraan). Zonder instrument wordt het de eerste laag. Vol: niets. */
export function addLayer<T extends LayerTrack>(tr: T, inst: LayerInstrument, id: string): T {
  if (!layerable(tr.instrument)) return { ...tr, instrument: inst };
  if (layersOf(tr).length >= MAX_LAYERS) return tr;
  return { ...tr, layers: [...(tr.layers ?? []), { id, inst }] };
}

/** Een laag weg. De eerste weg: de volgende wordt de eerste (met zijn instellingen). */
export function removeLayer<T extends LayerTrack>(tr: T, id: string): T {
  const out = { ...tr };
  if (id !== MAIN) {
    out.layers = (tr.layers ?? []).filter((l) => l.id !== id);
  } else {
    const [next, ...rest] = tr.layers ?? [];
    if (!next) return tr;
    const { id: _id, inst, ...mix } = next;
    void _id;
    out.instrument = inst;
    out.layerMain = mix;
    out.layers = rest;
  }
  if (!out.layers?.length) {
    delete out.layers;
    delete out.layerMain;
  }
  return out;
}

/** Het instrument van een laag vervangen (een andere synth, plug-in of sampler op dezelfde plek). */
export function setLayerInst<T extends LayerTrack>(tr: T, id: string, inst: LayerInstrument): T {
  if (id === MAIN) return { ...tr, instrument: inst };
  return { ...tr, layers: (tr.layers ?? []).map((l) => (l.id === id ? { ...l, inst } : l)) };
}

/** Volume, pan, demp of bereik van een laag. Leeg gemaakte velden verdwijnen (standaard). */
export function setLayerMix<T extends LayerTrack>(tr: T, id: string, mix: LayerMix): T {
  const tidy = (m: LayerMix): LayerMix => {
    const o: LayerMix = {};
    if (m.db !== undefined && Math.abs(m.db) > 1e-6) o.db = clamp(m.db, -100, 12);
    if (m.pan !== undefined && Math.abs(m.pan) > 1e-6) o.pan = clamp(m.pan, -1, 1);
    if (m.mute) o.mute = true;
    const [lo, hi, vlo, vhi] = layerKeys(m);
    if (lo > 0) o.lo = lo;
    if (hi < 127) o.hi = hi;
    if (vlo > 0) o.vlo = vlo;
    if (vhi < 127) o.vhi = vhi;
    return o;
  };
  if (id === MAIN) {
    const m = tidy({ ...(tr.layerMain ?? {}), ...mix });
    const out = { ...tr };
    if (Object.keys(m).length) out.layerMain = m;
    else delete out.layerMain;
    return out;
  }
  return { ...tr, layers: (tr.layers ?? []).map((l) => (l.id === id ? { id: l.id, inst: l.inst, ...tidy({ ...l, ...mix }) } : l)) };
}

/** Alleen wat klopt (een project van elders, een template): onbekende of drumkit-lagen vallen weg, hooguit `MAX_LAYERS`. */
export function cleanLayers(x: unknown): InstrumentLayer[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: InstrumentLayer[] = [];
  for (const l of x) {
    if (!l || typeof l !== "object") continue;
    const o = l as Partial<InstrumentLayer>;
    if (typeof o.id !== "string" || !o.id || o.id === MAIN || o.id.includes(":") || !layerable(o.inst as Instrument)) continue;
    if (out.some((y) => y.id === o.id)) continue;
    const mix: LayerMix = {};
    for (const k of ["db", "pan", "lo", "hi", "vlo", "vhi"] as const) if (typeof o[k] === "number" && Number.isFinite(o[k])) mix[k] = o[k];
    if (o.mute === true) mix.mute = true;
    out.push({ ...setLayerMix({ id: "x", layers: [{ id: o.id, inst: o.inst as LayerInstrument }] }, o.id, mix).layers![0] });
    if (out.length >= MAX_LAYERS - 1) break;
  }
  return out.length ? out : undefined;
}

/** De naam van een toets, zoals C4 voor 60. */
export function keyName(n: number): string {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const k = clamp(Math.round(n), 0, 127);
  return `${names[k % 12]}${Math.floor(k / 12) - 1}`;
}
/** Een toets uit wat je typte: "C4", "f#2", "Eb3" of een getal. Null als het niets is. */
export function parseKey(s: string): number | null {
  const t = s.trim();
  if (/^\d{1,3}$/.test(t)) {
    const n = Number(t);
    return n <= 127 ? n : null;
  }
  const m = /^([a-gA-G])([#b♯♭]?)(-?\d)$/.exec(t);
  if (!m) return null;
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase() as "c"];
  const acc = m[2] === "#" || m[2] === "♯" ? 1 : m[2] === "b" || m[2] === "♭" ? -1 : 0;
  const n = (Number(m[3]) + 1) * 12 + base + acc;
  return n >= 0 && n <= 127 ? n : null;
}
