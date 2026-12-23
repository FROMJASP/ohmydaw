"use client";

// Customize is een stand van de studio, geen venster (Jasper, 9 en 22-12-2026: "eigenlijk zie ik het zo ontworpen dat het
// customize scherm rechts niet eens nodig is"). In de stand sleep je panelen en de balk, klik je knoppen aan en uit, en
// een klik op een ding (spoorkop, region, tijdlijn, takes, mixerstrook) zet zijn keuzes in een kaartje ernaast. Wat geen
// plek op het scherm heeft (thema, muis, toetsen, voorkeuren) gaat open vanuit de smalle balk onderin en kan ook los,
// zonder de stand. Getekend door studio/CustomizeWindow.tsx (in StudioMenus, dus overal).

/** Keuzes bij een ding op het scherm: openen zet de stand aan. */
export const CZ_PLACES = ["header", "regions", "timeline", "takes", "roll", "mixer"] as const;
/** Keuzes zonder plek op het scherm: ook los te openen. */
export const CZ_TOOLS = ["theme", "mouse", "keys", "prefs"] as const;
export const CUSTOMIZE_SECTIONS = [...CZ_PLACES, ...CZ_TOOLS] as const;
export type CustomizeSection = (typeof CUSTOMIZE_SECTIONS)[number];
export const isPlace = (x: CustomizeSection) => (CZ_PLACES as readonly string[]).includes(x);

/** Waar je klikte; `left`/`right` zijn de randen van het ding zelf, zodat zijn kaartje er niet overheen valt. */
export interface CustomizeAt { x: number; y: number; left?: number; right?: number }
/** De stand aan of uit, en welk kaartje open is (bij `at`, of op zijn vaste plek). */
export interface CustomizeState { mode: boolean; card: CustomizeSection | null; at?: CustomizeAt }
export const CZ_CLOSED: CustomizeState = { mode: false, card: null };

/** Wat er gebeurt bij openen; `toggle` (een sneltoets): nog eens hetzelfde sluit het. */
export function nextCustomize(cur: CustomizeState, section?: CustomizeSection, toggle = false, at?: CustomizeAt): CustomizeState {
  if (!section) return cur.mode ? (toggle ? CZ_CLOSED : cur) : { mode: true, card: cur.card };
  if (toggle && cur.card === section) return { mode: cur.mode, card: null };
  return { mode: cur.mode || isPlace(section), card: section, at };
}

/** Customize openen: zonder onderdeel de stand, met een onderdeel zijn kaartje. */
export function openCustomize(section?: CustomizeSection, toggle = false, at?: CustomizeAt) {
  window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section, toggle, at } }));
}

/**
 * Wat alleen het Edit-venster kan: een workspace op het project zetten (raster, Click, linialen) en het ding waar een
 * kaartje over gaat in beeld brengen (Mix voor de stroken). Op Projects is er niemand.
 */
export interface CustomizeHost {
  applyStudio(w: import("./workspace").WorkspaceStudio): void;
  studioNow(): import("./workspace").WorkspaceStudio;
  reveal(x: CustomizeSection): void;
}
let host: CustomizeHost | null = null;
export function setCustomizeHost(h: CustomizeHost | null) {
  host = h;
}
export const customizeHost = () => host;

/** Tools > Audio openen (Preferences heeft een regel "Audio…" die hierheen gaat: één venster voor audio). */
export function openAudioSetup() {
  window.dispatchEvent(new Event("studio:audio"));
}

// De stand zelf: `html.cz-mode` voor de CSS, `useCustomizeMode` voor het Edit-venster.
let mode = false;
const modeListeners = new Set<() => void>();
export function setCustomizeMode(on: boolean) {
  if (mode === on) return;
  mode = on;
  if (typeof document !== "undefined") document.documentElement.classList.toggle("cz-mode", on);
  for (const l of modeListeners) l();
}
export const customizeModeNow = () => mode;
/** Welk kaartje open is: de voorbeeldtakes staan er alleen zolang dat Takes is. */
let card: CustomizeSection | null = null;
export function setCustomizeCard(c: CustomizeSection | null) {
  if (card === c) return;
  card = c;
  for (const l of modeListeners) l();
}
export const customizeCardNow = () => card;
export function onCustomizeMode(l: () => void) {
  modeListeners.add(l);
  return () => void modeListeners.delete(l);
}
