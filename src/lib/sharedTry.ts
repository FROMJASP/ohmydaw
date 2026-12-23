"use client";

// Een gedeelde workspace toepassen, proberen en terugzetten (docs/workspace-share.md). Alles lokaal: de server geeft
// alleen tekst, die opnieuw door `cleanSharedPayload` gaat voor er iets mee gebeurt. Try onthoudt eerst je eigen stand
// (indeling, Always recording, sneltoetsen, muis, welke workspace actief is, en linialen/raster/Click van het project)
// in localStorage, zodat Revert ook na herladen alles terugzet.

import { useSyncExternalStore } from "react";
import { layoutNow, setLayout, type Layout } from "./layout";
import { captureNow, setCapture, type CaptureSettings } from "./captureSettings";
import { mouseMods, setMouseMods, type MouseMods } from "./mouseMods";
import { activeWorkspace, activeWorkspaceId, addOwnWorkspace, keepActiveWorkspace, setActiveWorkspaceId, type WorkspaceStudio } from "./workspace";
import { strip } from "./workspaceClean";
import { cleanSharedPayload, type SharedPayload } from "./workspaceShare";
import { addHotkeySet, hotkeysNow, restoreHotkeys, type HotkeyStore } from "@/components/studio/Hotkeys";
import { studioHost } from "./sharedOpen";
import { BUILT_IN_THEMES } from "./themes";
import { deleteTheme, newThemeId, saveTheme, themeById } from "./theme";

export { openSharedWorkspaces, setStudioHost } from "./sharedOpen";

// ---------------------------------------------------------------- wat je deelt

/** De stand van nu als gedeelde workspace (schoongemaakt, dus precies wat de server ook zou bewaren). */
export function currentPayload(opts: { keys: boolean; mouse: boolean }): SharedPayload | null {
  const ws = activeWorkspace();
  const hk = hotkeysNow();
  const set = hk.sets.find((s) => s.id === hk.active) ?? hk.sets[0];
  return cleanSharedPayload({
    workspace: { layout: strip(layoutNow()), studio: studioHost()?.now() ?? ws.studio, capture: captureNow(), starter: ws.starter, loudness: ws.loudness },
    ...(opts.keys && set ? { keys: { template: set.template, bindings: set.bindings } } : {}),
    ...(opts.mouse ? { mouse: mouseMods() } : {}),
    ...(ownTheme() ? { theme: ownTheme() } : {}),
  });
}

/** Het eigen thema waar de indeling nu naar wijst (een ingebouwd gaat alleen als id mee). */
function ownTheme() {
  const id = layoutNow().theme;
  return id && !BUILT_IN_THEMES.some((t) => t.id === id) ? themeById(id) : undefined;
}

// ---------------------------------------------------------------- toepassen

/**
 * Het meegegeven thema bij je eigen thema's zetten. Heb je al een thema met dat id maar met andere kleuren, dan krijgt
 * het gedeelde een eigen id: nooit iets van jou overschrijven. Geeft het id en of het nieuw is (voor Revert).
 */
function adoptTheme(p: SharedPayload): { id: string; added: boolean } | null {
  if (!p.theme) return null;
  const have = themeById(p.theme.id);
  if (have && JSON.stringify({ ...have, builtIn: undefined }) === JSON.stringify({ ...p.theme, builtIn: undefined })) return { id: have.id, added: false };
  const t = have ? { ...p.theme, id: newThemeId(p.theme.name) } : p.theme;
  return saveTheme(t) ? { id: t.id, added: true } : null;
}

function apply(p: SharedPayload, id: string, name: string): string | null {
  const theme = adoptTheme(p);
  const layout = theme ? { ...p.workspace.layout, theme: theme.id } : p.workspace.layout;
  setLayout({ ...layout, accent: layoutNow().accent, updatedAt: 0 } as Layout);
  setCapture(p.workspace.capture);
  studioHost()?.apply(p.workspace.studio);
  if (p.keys) addHotkeySet({ id: `shared-${id.slice(0, 8)}`, name: name.slice(0, 40), template: p.keys.template, bindings: p.keys.bindings });
  if (p.mouse) setMouseMods(p.mouse);
  return theme?.added ? theme.id : null;
}

// ---------------------------------------------------------------- proberen

const KEY = "ohmydaw-ws-try";
interface Trying {
  id: string;
  name: string;
  before: { layout: Layout; capture: CaptureSettings; keys: HotkeyStore; mouse: MouseMods; active: string; studio: WorkspaceStudio | null };
  payload: SharedPayload;
  /** Thema's die Try bij je eigen thema's zette; Revert haalt ze weer weg. */
  addedThemes?: string[];
}
const listeners = new Set<() => void>();
let cache: Trying | null | undefined;
function readTry(): Trying | null {
  if (cache !== undefined) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY) ?? "null") as Trying | null;
  } catch {
    cache = null;
  }
  return cache;
}
function writeTry(t: Trying | null) {
  cache = t;
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t));
    else localStorage.removeItem(KEY);
  } catch {}
  listeners.forEach((l) => l());
}

/** Wat er nu geprobeerd wordt (voor de balk met Keep en Revert). */
export function useTrying(): { id: string; name: string } | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    readTry,
    () => null,
  );
}

/** Proberen: eerst je eigen stand onthouden (alleen de eerste keer: een tweede Try zet later toch alles terug). */
export function tryShared(id: string, name: string, raw: unknown): boolean {
  const p = cleanSharedPayload(raw);
  if (!p) return false;
  keepActiveWorkspace(); // doet niets zolang er al iets geprobeerd wordt
  const before = readTry()?.before ?? { layout: layoutNow(), capture: captureNow(), keys: hotkeysNow(), mouse: mouseMods(), active: activeWorkspaceId(), studio: studioHost()?.now() ?? null };
  const prev = readTry()?.addedThemes ?? [];
  const added = apply(p, id, name);
  // Bewaren (Keep) gebruikt het thema-id zoals het hier werd (een eigen id bij een botsing).
  const kept = { ...p, workspace: { ...p.workspace, layout: { ...p.workspace.layout, theme: layoutNow().theme } } };
  writeTry({ id, name, before, payload: kept, addedThemes: added ? [...prev, added] : prev });
  return true;
}

/** Alles terug zoals voor Try. */
export function revertTry(): void {
  const t = readTry();
  if (!t) return;
  setLayout(t.before.layout);
  setCapture(t.before.capture);
  restoreHotkeys(t.before.keys);
  setMouseMods(t.before.mouse);
  if (t.before.studio) studioHost()?.apply(t.before.studio);
  setActiveWorkspaceId(t.before.active);
  for (const th of t.addedThemes ?? []) if (th !== t.before.layout.theme) deleteTheme(th);
  writeTry(null);
}

/** Houden: bewaren als eigen workspace en actief zetten. */
export function keepTry(): void {
  const t = readTry();
  if (!t) return;
  const own = addOwnWorkspace({ name: t.name, ...t.payload.workspace });
  setActiveWorkspaceId(own.id);
  // Eerder geprobeerde thema's die nu niet gebruikt worden: weer weg.
  for (const th of t.addedThemes ?? []) if (th !== t.payload.workspace.layout.theme && th !== t.before.layout.theme) deleteTheme(th);
  writeTry(null);
}

/** Meteen bewaren als eigen workspace en gebruiken (zonder proberen). */
export function saveShared(id: string, name: string, raw: unknown): boolean {
  const p = cleanSharedPayload(raw);
  if (!p) return false;
  keepActiveWorkspace();
  if (readTry()) writeTry(null);
  apply(p, id, name);
  const own = addOwnWorkspace({ name, ...p.workspace, layout: { ...p.workspace.layout, theme: layoutNow().theme } });
  setActiveWorkspaceId(own.id);
  return true;
}
