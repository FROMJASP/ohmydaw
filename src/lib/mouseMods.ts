// Muis per handeling instelbaar (stap 9c van docs/regions-ux.md), zoals de mouse modifiers van REAPER: welke toetsen je
// vasthoudt bij het slepen in de tijdlijn bepaalt wat het slepen doet. Per computer bewaard (`ohmydaw-mouse`), naast de
// sneltoetsensets. Geen React in het rekenwerk: na te rekenen in scripts/verify-mousemods.ts.
//
// Een combinatie is een rijtje van Mod (Cmd op de Mac, Ctrl elders), Ctrl (alleen Mac), Alt en Shift, zoals "Alt+Mod".
// Een handeling geldt als minstens die toetsen vastzitten (meer mag), zodat "los van het raster" ook werkt terwijl je
// iets anders doet.

import type { TemplateId } from "./hotkeys";

// layerDrop en replaceDrop: iets uit de browser loslaten op een spoor met een instrument (docs/layers.md).
export const MOUSE_ACTIONS = ["free", "slip", "stretch", "razor", "razorAdd", "scrub", "layerDrop", "replaceDrop"] as const;
export type MouseAction = (typeof MOUSE_ACTIONS)[number];
export type MouseMods = Record<MouseAction, string>;

/** De keuzes per handeling; leeg is "nooit". */
export const MOD_CHOICES = ["", "Alt", "Shift", "Mod", "Ctrl", "Alt+Shift", "Alt+Mod", "Mod+Shift", "Ctrl+Alt", "Ctrl+Shift", "Alt+Mod+Shift"] as const;

const DEFAULT: MouseMods = { free: "Alt", slip: "Alt+Mod", stretch: "Mod", razor: "Alt+Shift", razorAdd: "Mod", scrub: "Mod+Shift", layerDrop: "Shift", replaceDrop: "Alt" };

/** Per DAW wat dat programma standaard doet, voor zover het die handeling kent; de rest zoals OhMyDAW. */
export const MOUSE_TEMPLATES: Record<TemplateId, MouseMods> = {
  makemusic: DEFAULT,
  // Logic: Ctrl+Shift slepen zonder raster, Alt+Cmd schuift de inhoud, Alt op de rand rekt uit (Flex).
  logic: { ...DEFAULT, free: "Ctrl+Shift", stretch: "Alt" },
  // Ableton: Cmd slepen zonder raster.
  ableton: { ...DEFAULT, free: "Mod", stretch: "Alt" },
  // REAPER: Shift zonder snap, Alt schuift de inhoud en rekt op de rand uit.
  reaper: { ...DEFAULT, free: "Shift", slip: "Alt", stretch: "Alt" },
  // Pro Tools: Control slepen scrubt (op de Mac; de Start-toets van Windows komt niet bij de browser).
  protools: { ...DEFAULT, scrub: "Ctrl" },
  cubase: DEFAULT,
};

const ORDER = ["Mod", "Ctrl", "Alt", "Shift"];
/** Een combinatie netjes (vaste volgorde, alleen bekende toetsen). */
export function normalizeMods(combo: string): string {
  const parts = new Set(combo.split("+").map((x) => x.trim()).filter(Boolean));
  return ORDER.filter((m) => parts.has(m)).join("+");
}

export interface ModEvent {
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}
/** Welke toetsen een gebeurtenis vasthoudt, als combinatie. */
export function modsOf(e: ModEvent, mac: boolean): string {
  const out: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) out.push("Mod");
  if (mac && e.ctrlKey) out.push("Ctrl");
  if (e.altKey) out.push("Alt");
  if (e.shiftKey) out.push("Shift");
  return out.join("+");
}
/** Of minstens de toetsen van `combo` vastzitten. Leeg is nooit. */
export function holds(e: ModEvent, combo: string, mac: boolean): boolean {
  if (!combo) return false;
  const have = new Set(modsOf(e, mac).split("+"));
  return combo.split("+").every((m) => have.has(m));
}

/** Alleen wat klopt; ontbrekend of vreemd wordt de standaard. */
export function cleanMouse(x: unknown): MouseMods {
  const o = (x ?? {}) as Partial<MouseMods>;
  const out = { ...DEFAULT };
  for (const a of MOUSE_ACTIONS) {
    const v = o[a];
    if (typeof v !== "string") continue;
    const parts = v.split("+").filter(Boolean);
    // Zoals in de keuzelijst geschreven (de volgorde maakt niet uit: Mod+Alt is Alt+Mod).
    const choice = MOD_CHOICES.find((c) => normalizeMods(c) === normalizeMods(v));
    if (parts.every((p) => ORDER.includes(p)) && choice !== undefined) out[a] = choice;
  }
  return out;
}

/** Twee handelingen met dezelfde toetsen die elkaar in de weg zitten (zelfde plek in een region). */
export function clashes(m: MouseMods): [MouseAction, MouseAction][] {
  // slip werkt op het midden van een region, stretch op de rand, razor overal in de baan.
  const pairs: [MouseAction, MouseAction][] = [["slip", "razor"], ["stretch", "razor"], ["scrub", "razor"], ["scrub", "slip"], ["scrub", "stretch"]];
  const out = pairs.filter(([a, b]) => m[a] && m[a] === m[b]);
  // Loslaten uit de browser: laag en vervangen op dezelfde toetsen kan niet.
  if (m.layerDrop && m.layerDrop === m.replaceDrop) out.push(["layerDrop", "replaceDrop"]);
  // Een extra razor-gebied houdt de toetsen van razor én die van "erbij" vast: dat mag geen scrub zijn.
  if (m.scrub && m.razor && m.razorAdd && normalizeMods(`${m.razor}+${m.razorAdd}`) === normalizeMods(m.scrub)) out.push(["scrub", "razorAdd"]);
  return out;
}

// ---------------------------------------------------------------- per computer

const KEY = "ohmydaw-mouse";
let current: MouseMods | null = null;
const subs = new Set<() => void>();

export function mouseMods(): MouseMods {
  if (current) return current;
  try {
    current = cleanMouse(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    current = { ...DEFAULT };
  }
  return current;
}
export function setMouseMods(m: MouseMods) {
  current = cleanMouse(m);
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {}
  subs.forEach((f) => f());
}
export function onMouseMods(f: () => void): () => void {
  subs.add(f);
  return () => void subs.delete(f);
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/**
 * Welke van `actions` dit slepen is: van wat vastzit wint de handeling met de meeste toetsen (bij gelijk de eerste in
 * `actions`). Null als geen enkele.
 */
export function pickAction(e: ModEvent, actions: readonly MouseAction[], m: MouseMods, mac: boolean): MouseAction | null {
  let best: MouseAction | null = null;
  for (const a of actions) if (holds(e, m[a], mac) && (!best || m[a].split("+").length > m[best].split("+").length)) best = a;
  return best;
}
/** `pickAction` met de instelling van deze computer: of dit slepen `action` is en geen langere andere. */
export function mouseIs(e: ModEvent, action: MouseAction, among: readonly MouseAction[]): boolean {
  return pickAction(e, among, mouseMods(), isMac()) === action;
}

/** Of het slepen nu `action` doet, met de instelling van deze computer. */
export function mouseHolds(e: ModEvent, action: MouseAction): boolean {
  return holds(e, mouseMods()[action], isMac());
}
