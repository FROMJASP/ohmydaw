"use client";

// Presets voor de eigen effecten (docs/presets.md): ingebouwd en eigen. Eigen presets staan op deze computer
// (`ohmydaw-presets`, `ohmydaw-presets-deleted`) en met een account in `users.prefs.presets`, samengevoegd zoals
// workspaces en templates (`mergePresets`: weggooien telt overal). De regels zonder React staan in presetClean.ts.

import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { Effect, EffectType } from "./effects";
import { cleanPresetSync, fullParams, matchPreset, mergePresets, type FxPreset, type PresetSync } from "./presetClean";

import { notePrefsResponse, prefsAllowed } from "./prefsAccount";
import { cleanStrips, type StripData, type StripPreset } from "./stripPreset";
import { cleanChains, type ChainData, type ChainPreset } from "./chainClean";
import { presetFrom, type ExportPreset } from "./exportPresets";
import type { ExportSettings } from "./exportPlan";

export type { FxPreset } from "./presetClean";

// ---------------------------------------------------------------- ingebouwd

const eqBand = (n: number, p: Partial<Record<"on" | "type" | "freq" | "gain" | "q" | "slope", number>>) =>
  Object.fromEntries(Object.entries(p).map(([k, v]) => [`b${n}${k}`, v as number]));

/** Per effect een paar startpunten. Wat ontbreekt is de standaard van het effect. */
const BUILT: Partial<Record<EffectType, [string, Record<string, number>][]>> = {
  eq: [
    ["Vocal clean-up", { ...eqBand(1, { on: 1, freq: 90 }), ...eqBand(3, { gain: -2 }), ...eqBand(5, { gain: 2 }), ...eqBand(7, { gain: 2 }) }],
    ["Kick punch", { ...eqBand(2, { freq: 60, gain: 3 }), ...eqBand(3, { freq: 350, gain: -4, q: 1.5 }), ...eqBand(5, { freq: 3500, gain: 3 }) }],
    ["Acoustic guitar", { ...eqBand(1, { on: 1, freq: 80 }), ...eqBand(3, { freq: 200, gain: -3 }), ...eqBand(6, { gain: 2 }), ...eqBand(7, { gain: 1.5 }) }],
    ["Telephone", { ...eqBand(1, { on: 1, freq: 400 }), ...eqBand(8, { on: 1, freq: 3000 }), ...eqBand(4, { gain: 4 }) }],
  ],
  comp: [
    ["Vocal", { threshold: -20, ratio: 3, attack: 5, release: 120, makeup: 4 }],
    ["Drum bus", { threshold: -12, ratio: 4, attack: 30, release: 100, makeup: 2 }],
    ["Bass", { threshold: -18, ratio: 5, attack: 10, release: 150, makeup: 3 }],
    ["Gentle glue", { threshold: -10, ratio: 2, attack: 30, release: 300, makeup: 1 }],
  ],
  reverb: [
    ["Small room", { size: 0.8, predelay: 5, tone: 8000, mix: 20 }],
    ["Plate", { size: 1.8, predelay: 10, tone: 10000, mix: 25 }],
    ["Hall", { size: 3.5, predelay: 30, tone: 6000, mix: 30 }],
    ["Aux (100% wet)", { mix: 100, dry: 0 }],
  ],
  delay: [
    ["Slapback", { time: 110, feedback: 0, tone: 6000, mix: 25 }],
    ["Quarter at 120", { time: 500, feedback: 30 }],
    ["Dotted eighth at 120", { time: 375, feedback: 35 }],
    ["Long and dark", { time: 750, feedback: 50, tone: 2000, mix: 30 }],
  ],
  limiter: [
    ["Streaming (-1 dB)", { ceiling: -1, gain: 0 }],
    ["Loud", { ceiling: -0.3, gain: 6 }],
    ["Safety", { ceiling: -0.1, gain: 0 }],
  ],
  deesser: [
    ["Higher voice", { freq: 7000 }],
    ["Lower voice", { freq: 5000 }],
    ["Gentle", { freq: 6000, threshold: -24, range: 4 }],
  ],
  gate: [
    ["Vocal", { threshold: -45, range: 20, ratio: 3, attack: 2, release: 120 }],
    ["Tight drums", { threshold: -35, range: 60, ratio: 10, attack: 0.5, release: 60 }],
    ["Room noise", { threshold: -55, range: 12, ratio: 2, attack: 5, release: 250 }],
  ],
  denoise: [
    ["Light", { reduce: 6 }],
    ["Medium", { reduce: 12 }],
    ["Strong", { reduce: 24 }],
  ],
  tune: [
    ["Natural", { speed: 80, amount: 70 }],
    ["Tight", { speed: 20, amount: 100 }],
    ["Robot", { speed: 0, amount: 100 }],
  ],
  chorus: [
    ["Subtle", { rate: 0.5, depth: 2, delay: 15, mix: 30 }],
    ["Wide", { rate: 0.8, depth: 4, delay: 20, mix: 50 }],
    ["Vibrato", { rate: 5, depth: 3, delay: 5, mix: 100 }],
  ],
  flanger: [
    ["Jet", { rate: 0.15, depth: 3, delay: 1, feedback: 80, mix: 50 }],
    ["Metallic", { rate: 0.5, depth: 1, delay: 0.5, feedback: -85, mix: 50 }],
    ["Gentle", { rate: 0.25, depth: 1.5, delay: 2, feedback: 30, mix: 35 }],
  ],
  phaser: [
    ["Slow sweep", { rate: 0.2, depth: 80, freq: 600, feedback: 40, stages: 4, mix: 50 }],
    ["Deep", { rate: 0.4, depth: 100, freq: 800, feedback: 70, stages: 8, mix: 50 }],
    ["Fast", { rate: 3, depth: 50, freq: 1000, feedback: 30, stages: 4, mix: 50 }],
  ],
  tremolo: [
    ["Slow pulse", { rate: 2, depth: 60, shape: 0, spread: 0 }],
    ["Choppy", { rate: 8, depth: 100, shape: 2, spread: 0 }],
    ["Auto-pan", { rate: 1, depth: 100, shape: 0, spread: 180 }],
  ],
  autofilter: [
    ["Wah", { type: 2, freq: 900, depth: 1.5, rate: 2, q: 5, spread: 0, mix: 100 }],
    ["Slow low-pass sweep", { type: 0, freq: 600, depth: 3, rate: 0.1, q: 2, spread: 0, mix: 100 }],
    ["Stereo motion", { type: 0, freq: 1500, depth: 1, rate: 0.5, q: 1, spread: 180, mix: 100 }],
  ],
  saturate: [
    ["Warm tape", { mode: 0, drive: 6, tone: 14000, output: -2, mix: 100 }],
    ["Tube drive", { mode: 1, drive: 15, tone: 12000, output: -6, mix: 100 }],
    ["Crunch", { mode: 2, drive: 18, tone: 8000, output: -8, mix: 100 }],
    ["Parallel", { mode: 0, drive: 24, tone: 20000, output: -10, mix: 40 }],
  ],
  multiband: [
    ["Gentle glue", { bands: 3, x1: 150, x2: 3000, b1thr: -24, b1ratio: 1.8, b2thr: -22, b2ratio: 1.6, b3thr: -26, b3ratio: 1.8, output: 1 }],
    ["Vocal de-mud", { bands: 3, x1: 300, x2: 5000, b1thr: -30, b1ratio: 3, b1att: 15, b1rel: 180, b2thr: -18, b2ratio: 1.5, b3thr: -28, b3ratio: 4, b3att: 1, b3rel: 60 }],
    ["Mastering 4-band", { bands: 4, x1: 100, x2: 1000, x3: 8000, b1thr: -18, b1ratio: 2, b2thr: -16, b2ratio: 1.5, b3thr: -16, b3ratio: 1.5, b4thr: -20, b4ratio: 2, output: 1.5 }],
  ],
  amp: [
    ["Sparkle clean", { model: 0, gain: 4, bass: 5, mid: 4.5, treble: 6.5, presence: 6, master: 0, cab: 1, mix: 100 }],
    ["Blues crunch", { model: 1, gain: 6, bass: 5.5, mid: 6.5, treble: 5.5, presence: 5, master: -2, cab: 2, mix: 100 }],
    ["Modern lead", { model: 2, gain: 7.5, bass: 6, mid: 3.5, treble: 6, presence: 6.5, master: -4, cab: 3, mix: 100 }],
  ],
};

export const BUILT_IN_PRESETS: FxPreset[] = Object.entries(BUILT).flatMap(([type, list]) =>
  (list ?? []).map(([name, params], i) => ({ id: `builtin-${type}-${i + 1}`, name, type: type as EffectType, params, builtIn: true })),
);

// ---------------------------------------------------------------- bewaren

const OWN = "ohmydaw-presets";
const DELETED = "ohmydaw-presets-deleted";
/** Strook-presets (stripPreset.ts): naast de effectpresets, met dezelfde lijst weggegooide id's. */
const STRIPS = "ohmydaw-strip-presets";
/** Chains (chainClean.ts): ook naast de effectpresets. */
const CHAINS = "ohmydaw-chains";
/** Export-presets (exportPresets.ts), ook met dezelfde lijst weggegooide id's. */
const EXPORTS = "ohmydaw-export-presets";
const listeners = new Set<() => void>();
let snap: PresetSync | null = null;

function read(): PresetSync {
  if (snap) return snap;
  try {
    snap = cleanPresetSync({ own: JSON.parse(localStorage.getItem(OWN) ?? "[]"), strips: JSON.parse(localStorage.getItem(STRIPS) ?? "[]"), chains: JSON.parse(localStorage.getItem(CHAINS) ?? "[]"), exports: JSON.parse(localStorage.getItem(EXPORTS) ?? "[]"), deleted: JSON.parse(localStorage.getItem(DELETED) ?? "[]") });
  } catch {
    snap = { own: [], deleted: [] };
  }
  return snap;
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;

/** Geeft false als deze computer hem niet kon bewaren (vol). */
function write(next: PresetSync, opts: { fromServer?: boolean } = {}): boolean {
  snap = next;
  let ok = true;
  try {
    localStorage.setItem(OWN, JSON.stringify(next.own));
    localStorage.setItem(DELETED, JSON.stringify(next.deleted));
    localStorage.setItem(STRIPS, JSON.stringify(next.strips ?? []));
    localStorage.setItem(CHAINS, JSON.stringify(next.chains ?? []));
    localStorage.setItem(EXPORTS, JSON.stringify(next.exports ?? []));
  } catch {
    ok = false;
  }
  listeners.forEach((l) => l());
  if (!opts.fromServer) {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void pushPresets(), 800);
  }
  return ok;
}

async function pushPresets(): Promise<void> {
  if (!prefsAllowed()) return;
  try {
    const r = notePrefsResponse(await api("/api/prefs", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ presets: read() }) }));
    if (!r.ok) return;
    const j = (await r.json()) as { presets?: unknown };
    if (j.presets) adopt(cleanPresetSync(j.presets));
  } catch {}
}

function adopt(server: PresetSync) {
  const here = read();
  const merged = mergePresets(here, server);
  if (JSON.stringify(merged) !== JSON.stringify(here)) write(merged, { fromServer: true });
}

let pulled = false;
/** Met een account: de presets van de server erbij, en die van hier erheen. Eén keer per pagina. */
export async function pullPresets(): Promise<void> {
  if (pulled || !prefsAllowed()) return;
  pulled = true;
  try {
    const r = notePrefsResponse(await api("/api/prefs"));
    if (!r.ok) return;
    const j = (await r.json()) as { presets?: unknown };
    const server = cleanPresetSync(j.presets);
    adopt(server);
    if (JSON.stringify(mergePresets(server, read())) !== JSON.stringify(server)) void pushPresets();
  } catch {}
}

const EMPTY: FxPreset[] = [];
export function useOwnPresets(): FxPreset[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => read().own,
    () => EMPTY,
  );
}

const newPresetId = () => `pre-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** De instelling van dit effect als eigen preset. Null als deze computer vol is. */
export function savePreset(name: string, effect: Effect): FxPreset | null {
  const p: FxPreset = { id: newPresetId(), name: name.trim().slice(0, 60), type: effect.type, params: fullParams(effect.type, effect.params) };
  const cur = read();
  if (!write({ ...cur, own: [...cur.own, p] })) {
    write(cur);
    return null;
  }
  return p;
}

export function renamePreset(id: string, name: string) {
  const cur = read();
  write({ ...cur, own: cur.own.map((p) => (p.id === id ? { ...p, name: name.trim().slice(0, 60) } : p)) });
}

export function deletePreset(id: string) {
  const cur = read();
  write({ ...cur, own: cur.own.filter((p) => p.id !== id), deleted: [...cur.deleted.filter((d) => d !== id), id] });
}

/** Ingebouwd en eigen van één effectsoort, en welke precies de instelling van nu is. */
export function presetsFor(effect: Effect, own: FxPreset[]) {
  const builtIn = BUILT_IN_PRESETS.filter((p) => p.type === effect.type);
  const mine = own.filter((p) => p.type === effect.type);
  return { builtIn, mine, current: matchPreset(effect.type, effect.params, [...mine, ...builtIn]) };
}

export { applyPreset } from "./presetClean";

// ---------------------------------------------------------------- strook-presets

const NO_STRIPS: StripPreset[] = [];
export function useStripPresets(): StripPreset[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => read().strips ?? NO_STRIPS,
    () => NO_STRIPS,
  );
}
/** Alleen lezen, buiten React (menu's). */
export const stripPresets = () => read().strips ?? NO_STRIPS;

/** De strook van een spoor als preset. Null als hij te groot is of deze computer vol is. */
export function saveStripPreset(name: string, strip: StripData): StripPreset | null {
  const p: StripPreset = { id: newPresetId(), name: name.trim().slice(0, 60), strip };
  if (!cleanStrips([p]).length) return null;
  const cur = read();
  if (!write({ ...cur, strips: [...(cur.strips ?? []), p] })) {
    write(cur);
    return null;
  }
  return p;
}

export function deleteStripPreset(id: string) {
  const cur = read();
  write({ ...cur, strips: (cur.strips ?? []).filter((p) => p.id !== id), deleted: [...cur.deleted.filter((d) => d !== id), id] });
}

// ---------------------------------------------------------------- chains (docs/rack.md)

const NO_CHAINS: ChainPreset[] = [];
export function useChains(): ChainPreset[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => read().chains ?? NO_CHAINS,
    () => NO_CHAINS,
  );
}

/** Alleen lezen, buiten React (menu's, de Browser). */
export const chainList = () => read().chains ?? NO_CHAINS;

/** Een chain in je lijst. Null als hij te groot is (dan alleen als bestand) of deze computer vol is. */
export function saveChain(name: string, chain: ChainData): ChainPreset | null {
  const p = { id: newPresetId(), name: name.trim().slice(0, 60), chain: { ...chain, name: name.trim().slice(0, 60) } };
  const [clean] = cleanChains([p]);
  if (!clean) return null;
  const cur = read();
  if (!write({ ...cur, chains: [...(cur.chains ?? []), clean] })) {
    write(cur);
    return null;
  }
  return clean;
}

export function renameChain(id: string, name: string) {
  const n = name.trim().slice(0, 60);
  if (!n) return;
  const cur = read();
  write({ ...cur, chains: (cur.chains ?? []).map((p) => (p.id === id ? { ...p, name: n, chain: { ...p.chain, name: n } } : p)) });
}

export function deleteChain(id: string) {
  const cur = read();
  write({ ...cur, chains: (cur.chains ?? []).filter((p) => p.id !== id), deleted: [...cur.deleted.filter((d) => d !== id), id] });
}

// ---------------------------------------------------------------- export-presets

const NO_EXPORTS: ExportPreset[] = [];
export function useExportPresets(): ExportPreset[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => read().exports ?? NO_EXPORTS,
    () => NO_EXPORTS,
  );
}

/** Wat er nu in het exportvenster staat (het gekozen doel) als eigen preset. Null als deze computer vol is. */
export function saveExportPreset(name: string, s: ExportSettings): ExportPreset | null {
  const p = presetFrom(s, newPresetId(), name);
  const cur = read();
  if (!write({ ...cur, exports: [...(cur.exports ?? []), p] })) {
    write(cur);
    return null;
  }
  return p;
}

export function renameExportPreset(id: string, name: string) {
  const cur = read();
  write({ ...cur, exports: (cur.exports ?? []).map((p) => (p.id === id ? { ...p, name: name.trim().slice(0, 60) } : p)) });
}

export function deleteExportPreset(id: string) {
  const cur = read();
  write({ ...cur, exports: (cur.exports ?? []).filter((p) => p.id !== id), deleted: [...cur.deleted.filter((d) => d !== id), id] });
}
