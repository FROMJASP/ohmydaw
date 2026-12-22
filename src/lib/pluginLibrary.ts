"use client";

// De plug-ins van anderen op deze computer (CLAP, later VST3 en AU). De app
// zoekt ze in een eigen proces (een plug-in die crasht bij het openen neemt de
// app niet mee) en onthoudt de lijst op deze computer, niet in het project:
// een ander kan andere plug-ins hebben.

import { useEffect, useSyncExternalStore } from "react";
import { engine, type PluginFolders, type PluginInfo } from "@/lib/engine";

const KEY = "ohmydaw-plugins";

export interface PluginLibrary {
  plugins: PluginInfo[];
  /** Bestanden die niet open wilden (of crashten). */
  failed: string[];
  /** Elk bestand dat al bekeken is (ontbreekt in lijsten van voor 0.270.0). */
  files?: string[];
  scannedAt: number;
}

let lib: PluginLibrary | null | undefined;
let scanning: Promise<void> | null = null;
/** Of het zoeken van nu op het scherm te zien is. */
let shown = false;
/** Gestopt met de knop: niet vanzelf weer beginnen. */
let stopped = false;
let error: string | null = null;
let folders: PluginFolders | null = null;
/** Hoe ver het zoeken is, voor de kiezer (null: onbekend, bijvoorbeeld een oude app). */
let progress: { done: number; total: number; current: string } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export function pluginLibrary(): PluginLibrary | null {
  if (lib === undefined) {
    try {
      lib = JSON.parse(localStorage.getItem(KEY) ?? "null") as PluginLibrary | null;
    } catch {
      lib = null;
    }
  }
  return lib ?? null;
}

function save(next: PluginLibrary) {
  lib = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // geldt dan alleen nu
  }
}

/** `known`: overslaan, die staan al in de lijst. `quiet`: niet laten zien (alleen vragen welke Audio Units er zijn). */
function run(known: string[], quiet: boolean): Promise<void> {
  error = null;
  stopped = false;
  shown = !quiet;
  // Elke halve seconde de voortgang ophalen zolang het loopt.
  const poll = quiet ? undefined : setInterval(() => {
    void engine
      .pluginsScanProgress()
      .then((p) => {
        progress = p;
        emit();
      })
      .catch(() => clearInterval(poll));
  }, 500);
  scanning = engine
    .pluginsScan(known)
    .then((r) => {
      const files = r.files ?? [...r.failed, ...r.plugins.map((p) => p.path)];
      const read = new Set(files);
      const before = lib?.files ?? [...(lib?.failed ?? []), ...(lib?.plugins ?? []).filter((p) => p.format !== "au").map((p) => p.path)];
      // Wat overgeslagen is blijft zoals het was; na Stop ook alles waar hij niet aan toe kwam.
      const keep = new Set((stopped ? before : known).filter((x) => !read.has(x)));
      const old = lib?.plugins.filter((p) => (p.format === "au" ? !read.has("au") : keep.has(p.path))) ?? [];
      save({
        plugins: [...old, ...r.plugins].sort((a, b) => a.vendor.localeCompare(b.vendor) || a.name.localeCompare(b.name)),
        failed: [...(lib?.failed ?? []).filter((x) => keep.has(x)), ...r.failed],
        files: [...keep, ...files.filter((x) => x !== "au")],
        scannedAt: Date.now(),
      });
    })
    .catch((e: unknown) => {
      error = e instanceof Error ? e.message : String(e);
    })
    .finally(() => {
      scanning = null;
      shown = false;
      progress = null;
      clearInterval(poll);
      emit();
    });
  emit();
  return scanning;
}

/** Alles opnieuw openen (de knop Rescan). Loopt er al een, dan die. */
export async function scanPlugins(): Promise<void> {
  if (scanning && shown) return scanning;
  await scanning;
  await Promise.all([run([], false), loadPluginFolders()]);
}

/** De mappen en de bestanden erin, zonder iets te openen. */
export async function loadPluginFolders(): Promise<PluginFolders | null> {
  const f = await engine.pluginsFolders().catch(() => null);
  // Alleen melden als er iets veranderde: de studio tekent op elke melding.
  if (f && JSON.stringify(f) !== JSON.stringify(folders)) {
    folders = f;
    emit();
  }
  return f;
}

let checking = false;
let auAt = 0;
/**
 * Kijken of er iets bij kwam of weg is, en alleen dat bijwerken: een net geïnstalleerde plug-in staat er
 * vanzelf, zonder honderden andere opnieuw te openen. Bij het openen van de lijst en terug in het venster.
 */
export async function checkPlugins(): Promise<void> {
  if (scanning || checking || stopped) return;
  checking = true;
  try {
    const f = await loadPluginFolders();
    const now = pluginLibrary();
    if (!now) return await run([], false);
    if (!f) return;
    const here = new Set(f.files);
    const had = now.files ?? [...now.failed, ...now.plugins.filter((p) => p.format !== "au").map((p) => p.path)];
    const known = [...new Set(had)].filter((x) => here.has(x));
    if (had.some((x) => !here.has(x))) {
      save({ ...now, plugins: now.plugins.filter((p) => p.format === "au" || here.has(p.path)), failed: now.failed.filter((x) => here.has(x)), files: known });
      emit();
    }
    const fresh = known.length < here.size;
    const au = f.au && Date.now() - auAt > 30_000;
    if (!fresh && !au) return;
    auAt = Date.now();
    await run(known, !fresh);
  } finally {
    checking = false;
  }
}

export const isScanning = () => !!scanning && shown;
export const scanProgress = () => progress;
/** Het zoeken stoppen; wat al gevonden is, komt in de lijst. De rest komt bij Rescan. */
export const stopScan = () => {
  stopped = true;
  void engine.pluginsScanCancel().catch(() => {});
};

/** Een eigen map erbij; wat erin staat wordt meteen gezocht. */
export async function addPluginFolder(title: string): Promise<void> {
  if (!(await engine.pluginsFolderPick(title).catch(() => null))) return;
  await scanning;
  stopped = false;
  await checkPlugins();
}
export async function removePluginFolder(path: string): Promise<void> {
  await engine.pluginsFolderForget(path).catch(() => {});
  await scanning;
  await checkPlugins();
}

const OPEN = "ohmydaw:plugin-folders";
export const openPluginFolders = () => void window.dispatchEvent(new Event(OPEN));
export const onOpenPluginFolders = (f: () => void) => {
  window.addEventListener(OPEN, f);
  return () => window.removeEventListener(OPEN, f);
};

/** Het formaat dat we kiezen als een plug-in er in meer staat: CLAP, dan VST3, dan AU. */
export const FORMAT_ORDER = ["clap", "vst3", "au"];

/** Eén regel per plug-in (maker en naam), met de formaten waarin hij er is. */
export function groupPlugins(list: PluginInfo[]): { vendor: string; name: string; versions: PluginInfo[] }[] {
  const by = new Map<string, { vendor: string; name: string; versions: PluginInfo[] }>();
  for (const p of list) {
    const k = `${p.vendor}\u0000${p.name}`.toLowerCase();
    const g = by.get(k) ?? { vendor: p.vendor, name: p.name, versions: [] };
    g.versions.push(p);
    by.set(k, g);
  }
  const out = [...by.values()];
  for (const g of out) g.versions.sort((a, b) => FORMAT_ORDER.indexOf(a.format) - FORMAT_ORDER.indexOf(b.format));
  return out.sort((a, b) => (a.vendor || "~").localeCompare(b.vendor || "~") || a.name.localeCompare(b.name));
}

/** Een effect (iets met geluid erin), geen instrument. */
export const isEffectPlugin = (p: PluginInfo) => p.features.includes("audio-effect") || !p.features.includes("instrument");

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

export function usePluginLibrary() {
  const l = useSyncExternalStore(subscribe, pluginLibrary, () => null);
  const s = useSyncExternalStore(subscribe, isScanning, () => false);
  const pr = useSyncExternalStore(subscribe, scanProgress, () => null);
  const e = useSyncExternalStore(subscribe, () => error, () => null);
  const f = useSyncExternalStore(subscribe, () => folders, () => null);
  return { lib: l, scanning: s, progress: pr, error: e, folders: f };
}

/** Zolang dit aan staat: nieuwe plug-ins vanzelf erbij, ook als je net terugkomt van een installatie. */
export function useFreshPlugins(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const check = () => void checkPlugins().catch(() => {});
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [on]);
}
