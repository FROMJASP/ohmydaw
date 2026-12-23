"use client";

// Workspaces (3-12-2026, Jasper: "hoe OhMyDAW eruit ziet los van templates"): hoe de
// studio eruitziet en wat aan staat, los van wat er in een project zit. Een workspace
// is de indeling (panelen, spoorkoppen, gereedschapsbalk), de linialen, het raster,
// Click en Always recording, en de sporen waarmee een nieuw project begint. Wij
// leveren Default en Voice-over; je eigen workspaces staan op deze computer en, met
// een account, ook op de server (`users.prefs.workspaces`, 3-12-2026).
// Een template (sporen, routing, plug-ins) is iets anders en hoort bij een project.

import { useSyncExternalStore } from "react";
import { defaultLayout, LAYOUT_TEMPLATES, layoutNow, setLayout, type Layout, type LayoutTemplate } from "./layout";
import { TRACK_PRESETS, withPreset } from "./trackPresets";
import { captureNow, setCapture, type CaptureSettings } from "./captureSettings";
import { ALL_OFF, cleanSync, mergeWorkspaces, strip, type Workspace, type WorkspaceStudio, type WorkspaceSync } from "./workspaceClean";
import { customizeHost } from "./customize";
import { api } from "./api";
import { notePrefsResponse, prefsAllowed } from "./prefsAccount";

export type { RulerId, Rulers, Workspace, WorkspaceStudio } from "./workspaceClean";

function base(): Omit<Layout, "accent" | "updatedAt"> {
  return strip(defaultLayout());
}

export const BUILT_IN: Workspace[] = [
  {
    id: "default",
    name: "Default",
    builtIn: true,
    layout: base(),
    studio: { rulers: { ...ALL_OFF, bars: true, minsec: true }, grid: 1, click: true, hideClick: false, hideMaster: false, armFollows: false },
    capture: { seconds: 10 * 60, visible: true },
  },
  {
    id: "voiceover",
    name: "Voice-over",
    builtIn: true,
    // Het beeld in het zijpaneel rechts, breed genoeg om te kijken (videospoor, docs/video.md).
    layout: { ...base(), timeBottom: false, toolbar: { place: "top", hide: ["session", "grid", "editMode", "tempo", "tap", "countIn", "preRoll", "loop", "tuner", "patterns", "link", "lowLatency", "showHidden", "automation"] }, widths: { ...base().widths, panel: 440 } },
    studio: { rulers: { ...ALL_OFF, minsec: true }, grid: 0, click: false, hideClick: true, hideMaster: true, armFollows: true, video: "dock" },
    capture: { seconds: 0, visible: false },
    starter: [{ name: "VO" }],
    // Een stem op -16 LUFS met een piek van hooguit -1 dBTP: podcast, en veilig voor de meeste platforms.
    loudness: { lufs: -16, ceiling: -1 },
  },
  ...dawWorkspaces(),
];

/**
 * "Zoals in" een andere DAW (23-12-2026, Jasper: "fijn als we gewoon 1 ding hebben"): vervangt de losse knop Layout met
 * "Start from". Panelen uit LAYOUT_TEMPLATES (anders dicht), sporen, mixer en thema uit de preset van die DAW; de rest
 * (linialen, raster, Always recording) zoals Default.
 */
function dawWorkspaces(): Workspace[] {
  return TRACK_PRESETS.filter((p) => p.id !== "ohmydaw").map((p) => {
    const panels = LAYOUT_TEMPLATES[p.id as LayoutTemplate]?.parts;
    const from = { ...defaultLayout(), ...panels, headers: p.headers, theme: p.theme } as Layout;
    return {
      id: p.id,
      name: p.name,
      builtIn: true,
      like: true,
      layout: strip(withPreset(from, p, "both")),
      studio: { rulers: { ...ALL_OFF, bars: true, minsec: true }, grid: 1, click: true, hideClick: false, hideMaster: false, armFollows: false },
      capture: { seconds: 10 * 60, visible: true },
    };
  });
}

// ---------------------------------------------------------------- bewaren

const ACTIVE = "ohmydaw-workspace";
const OWN = "ohmydaw-workspaces";
/** Weggegooide eigen workspaces, zodat een andere computer ze niet terugzet. */
const DELETED = "ohmydaw-workspaces-deleted";
const listeners = new Set<() => void>();
type Snap = { active: string; own: Workspace[]; deleted: string[] };
let snap: Snap | null = null;

function read(): Snap {
  if (snap) return snap;
  try {
    const sync = cleanSync({ own: JSON.parse(localStorage.getItem(OWN) ?? "[]"), deleted: JSON.parse(localStorage.getItem(DELETED) ?? "[]") });
    snap = { active: localStorage.getItem(ACTIVE) ?? "default", ...sync };
  } catch {
    snap = { active: "default", own: [], deleted: [] };
  }
  return snap;
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;

function write(next: Snap, opts: { fromServer?: boolean } = {}) {
  snap = next;
  try {
    localStorage.setItem(ACTIVE, next.active);
    localStorage.setItem(OWN, JSON.stringify(next.own));
    localStorage.setItem(DELETED, JSON.stringify(next.deleted));
  } catch {}
  listeners.forEach((l) => l());
  if (!opts.fromServer) {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void pushWorkspaces(), 800);
  }
}

// ---------------------------------------------------------------- account

/**
 * Naar de server, als er iemand ingelogd is (anders weigert die stil). De server
 * voegt samen met wat er al staat (`mergeWorkspaces`), dus twee computers tegelijk
 * raken niets kwijt. Welke workspace actief is blijft per computer.
 */
async function pushWorkspaces(): Promise<void> {
  if (!prefsAllowed()) return;
  const { own, deleted } = read();
  try {
    const r = notePrefsResponse(await api("/api/prefs", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspaces: { own, deleted } }) }));
    if (!r.ok) return;
    const j = (await r.json()) as { workspaces?: unknown };
    if (j.workspaces) adopt(cleanSync(j.workspaces));
  } catch {}
}

/** Wat de server heeft hier overnemen (zonder het weer terug te sturen). */
function adopt(server: WorkspaceSync) {
  const here = read();
  const merged = mergeWorkspaces(here, server);
  const same = JSON.stringify(merged) === JSON.stringify({ own: here.own, deleted: here.deleted });
  if (!same) write({ ...here, ...merged, active: merged.own.some((w) => w.id === here.active) || BUILT_IN.some((w) => w.id === here.active) ? here.active : "default" }, { fromServer: true });
}

/** Bij het openen met een account: de eigen workspaces van de server erbij, en die van hier erheen. */
export async function pullWorkspaces(): Promise<void> {
  try {
    const r = await api("/api/prefs");
    if (!r.ok) return;
    const j = (await r.json()) as { workspaces?: unknown };
    const server = cleanSync(j.workspaces);
    adopt(server);
    const here = read();
    // Heeft deze computer iets wat de server niet heeft: erheen.
    if (JSON.stringify(mergeWorkspaces(server, here)) !== JSON.stringify(server)) void pushWorkspaces();
  } catch {}
}

const SERVER: Snap = { active: "default", own: [], deleted: [] };
export function useWorkspaces() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    read,
    () => SERVER,
  );
}

export function allWorkspaces(): Workspace[] {
  return [...BUILT_IN, ...read().own];
}

/** De workspace die nu geldt (voor de standaard van een nieuw project). */
export function activeWorkspace(): Workspace {
  const id = read().active;
  return allWorkspaces().find((w) => w.id === id) ?? BUILT_IN[0];
}

/**
 * De actieve eigen workspace bijwerken met de stand van nu, vlak voor je hem verlaat (Jasper, 23-12-2026: "ja, vanzelf
 * bewaren"), zodat een wissel nooit iets weggooit. Niet tijdens Try van een gedeelde workspace: dan is wat je ziet niet
 * van jou. Reset in Customize zet terug naar de stand waarmee je hem opende.
 */
export function keepActiveWorkspace(): void {
  const cur = read();
  const w = cur.own.find((x) => x.id === cur.active);
  if (!w || localStorage.getItem("ohmydaw-ws-try")) return;
  const next = { ...w, layout: strip(layoutNow()), studio: customizeHost()?.studioNow() ?? w.studio, capture: captureNow() };
  if (JSON.stringify(next) === JSON.stringify(w)) return;
  write({ ...cur, own: cur.own.map((x) => (x.id === w.id ? { ...next, updatedAt: Date.now() } : x)) });
}

/**
 * Een workspace kiezen: indeling en Always recording (deze computer) meteen; wat bij
 * het open project hoort (linialen, raster, Click) doet de studio via `studio`.
 */
export function applyWorkspace(w: Workspace, studio?: (s: WorkspaceStudio) => void) {
  if (w.id !== read().active) keepActiveWorkspace();
  setLayout({ ...w.layout, accent: layoutNow().accent, updatedAt: 0 } as Layout);
  setCapture(w.capture);
  studio?.(w.studio);
  write({ ...read(), active: w.id });
}

/** De huidige stand bewaren als eigen workspace. */
export function saveWorkspace(name: string, studio: WorkspaceStudio, capture: CaptureSettings): Workspace {
  const layout = strip(layoutNow());
  const w: Workspace = { id: `own-${Date.now().toString(36)}`, name: name.slice(0, 60), layout, studio, capture };
  write({ ...read(), active: w.id, own: [...read().own, w] });
  return w;
}

/** Een eigen workspace een andere naam geven. */
export function renameWorkspace(id: string, name: string) {
  const n = name.trim().slice(0, 60);
  const cur = read();
  if (!n || !cur.own.some((w) => w.id === id && w.name !== n)) return;
  write({ ...cur, own: cur.own.map((w) => (w.id === id ? { ...w, name: n, updatedAt: Date.now() } : w)) });
}

export function deleteWorkspace(id: string) {
  const cur = read();
  write({ active: cur.active === id ? "default" : cur.active, own: cur.own.filter((w) => w.id !== id), deleted: [...cur.deleted.filter((d) => d !== id), id] });
}

/** Welke workspace actief is (gedeelde workspaces: onthouden voor Try en terugzetten). */
export function activeWorkspaceId(): string {
  return read().active;
}
export function setActiveWorkspaceId(id: string): void {
  write({ ...read(), active: id });
}

/** Een gedeelde workspace bewaren als eigen workspace (zonder hem te kiezen). */
export function addOwnWorkspace(w: Omit<Workspace, "id" | "builtIn">): Workspace {
  const own: Workspace = { ...w, id: `own-${Date.now().toString(36)}`, name: w.name.slice(0, 60) };
  write({ ...read(), own: [...read().own, own] });
  return own;
}
