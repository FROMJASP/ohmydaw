"use client";

// Eén Customize-venster (Jasper, 5-12-2026: "We hebben nu verschillende soorten customise schermen maar ik
// stel voor dat we dit in 1 scherm maken"). Hier staan de onderdelen en hoe je het venster opent; het venster
// zelf is studio/CustomizeWindow.tsx (getekend door StudioMenus, dus in Edit, Mix, Projects en losse vensters).

export const CUSTOMIZE_SECTIONS = ["workspace", "layout", "toolbar", "headers", "mouse", "keys", "theme", "prefs"] as const;
export type CustomizeSection = (typeof CUSTOMIZE_SECTIONS)[number];

const LAST = "ohmydaw-customize";
export function lastSection(): CustomizeSection {
  try {
    const v = localStorage.getItem(LAST) as CustomizeSection | null;
    return v && (CUSTOMIZE_SECTIONS as readonly string[]).includes(v) ? v : "workspace";
  } catch {
    return "workspace";
  }
}
export function rememberSection(s: CustomizeSection) {
  try {
    localStorage.setItem(LAST, s);
  } catch {
    // geldt dan alleen nu
  }
}

/**
 * Het venster openen op een onderdeel (zonder onderdeel: waar je het laatst was). `toggle`: een tweede keer
 * dezelfde sneltoets sluit het.
 */
export function openCustomize(section?: CustomizeSection, toggle = false) {
  window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section, toggle } }));
}

/**
 * Wat alleen het Edit-venster kan: een workspace op het project zetten (raster, Click, linialen) en de panelen
 * met de muis verslepen. EditWindow meldt zich; op Projects is er niemand en geldt alleen de indeling.
 */
export interface CustomizeHost {
  applyStudio(w: import("./workspace").WorkspaceStudio): void;
  studioNow(): import("./workspace").WorkspaceStudio;
  arrangePanels(): void;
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
