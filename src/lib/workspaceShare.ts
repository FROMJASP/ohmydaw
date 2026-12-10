// Gedeelde workspaces (5-12-2026, docs/workspace-share.md): wat erin mag en hoe het schoongemaakt wordt. Geen React en
// geen browser, zodat de server (/api/shared-workspaces) precies dezelfde regels gebruikt als het scherm, en
// scripts/verify-workspaceshare.ts het kan nalopen.
//
// Regel: alles wordt opnieuw opgebouwd uit een vaste lijst velden. Wat niet in de lijst staat valt weg, tekst is platte
// tekst, getallen zijn begrensd. Nooit geluid, projecten of iets persoonlijks; een gedeelde workspace is een paar KB.

import { cleanLayout, type Layout } from "./layout";
import { ALL_OFF, strip, type RulerId, type Workspace, type WorkspaceStudio } from "./workspaceClean";
import { COMMANDS, isKeyName, type Bindings, type CommandId, type TemplateId } from "./hotkeys";
import { cleanMouse, type MouseMods } from "./mouseMods";
import { cleanTheme, type Theme } from "./themeClean";

/** Hoe groot het schoongemaakte object hoogstens is (JSON-tekens). */
export const MAX_SHARED_BYTES = 32 * 1024;
/** Hoe groot een verzoek hoogstens is voor de server het leest. */
export const MAX_REQUEST_BYTES = 256 * 1024;
export const NAME_MAX = 60;
export const ABOUT_MAX = 300;
export const COMMENT_MAX = 500;
export const REPORT_MAX = 300;
/** Per pagina in de galerij. */
export const PAGE_SIZE = 30;

/** Waar een workspace op lijkt; de filter in de galerij. */
export const LOOKS = ["ohmydaw", "protools", "logic", "ableton", "cubase", "reaper"] as const;
export type LooksLike = (typeof LOOKS)[number];
export const LOOK_NAMES: Record<LooksLike, string> = { ohmydaw: "OhMyDAW", protools: "Pro Tools", logic: "Logic", ableton: "Ableton", cubase: "Cubase", reaper: "REAPER" };
const TEMPLATE_IDS: TemplateId[] = ["makemusic", "protools", "logic", "ableton", "cubase", "reaper"];

/** Wat er gedeeld wordt. */
export interface SharedPayload {
  v: 1;
  /** De workspace zelf, zonder id (die krijgt hij bij wie hem bewaart). */
  workspace: Omit<Workspace, "id" | "builtIn" | "name">;
  /** De sneltoetsen: het template waar de set van uitging en de toetsen per commando. */
  keys?: { template: TemplateId; bindings: Bindings };
  /** Muis per handeling. */
  mouse?: MouseMods;
  /**
   * Een eigen thema (docs/themes.md), als `layout.theme` ernaar wijst. Een ingebouwd thema gaat alleen als id mee
   * (`layout.theme`); het uiterlijk (`layout.look`) zit al in de indeling.
   */
  theme?: Theme;
}

/** Wat de galerij per kaart krijgt om de indeling te tekenen (geen `data`). */
export interface SharedPreview {
  left: string[];
  right: string[];
  headers: "left" | "right";
  toolbar: "top" | "bottom" | "left" | "right";
  vertical: boolean;
  timeBottom: boolean;
  rulers: RulerId[];
  keys?: TemplateId;
  mouse: boolean;
}

// ---------------------------------------------------------------- tekst

const RULERS: RulerId[] = ["bars", "minsec", "tc", "key", "chords", "markers", "tempo", "meter"];

/**
 * Platte tekst: geen stuurtekens of richtingstekens (die kunnen tekst omdraaien), geen tags, markdown-links worden hun
 * tekst, kale adressen worden "[link]". `lines` laat regelovergangen staan (reacties), anders één regel.
 */
export function plainText(x: unknown, max: number, lines = false): string {
  if (typeof x !== "string") return "";
  let s = x.normalize("NFC");
  s = s.replace(/[‪-‮⁦-⁩‎‏؜]/g, "");
  s = s.replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g, "").replace(lines ? /[\t\v\f\r]/g : /[\t\n\v\f\r]/g, " ");
  s = s.replace(/<\/?[a-z!?][^>]*>/gi, "").replace(/[<>]/g, "");
  s = s.replace(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1");
  s = s.replace(/\b(?:https?|ftp|file|data|javascript|vbscript):\S*/gi, "[link]").replace(/\bwww\.\S+/gi, "[link]");
  s = s.replace(/[ \t]+/g, " ");
  if (lines) s = s.replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n");
  s = s.trim();
  // Tellen in zichtbare tekens: een emoji met variant of huidskleur is één teken.
  const chars = typeof Intl !== "undefined" && "Segmenter" in Intl ? Array.from(new Intl.Segmenter().segment(s), (g) => g.segment) : Array.from(s);
  return chars.length > max ? chars.slice(0, max).join("").trim() : s;
}

// ---------------------------------------------------------------- onderdelen

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

function cleanStudio(x: unknown): WorkspaceStudio {
  const o = (x && typeof x === "object" ? x : {}) as Partial<WorkspaceStudio>;
  const r = (o.rulers && typeof o.rulers === "object" ? o.rulers : {}) as Partial<Record<RulerId, unknown>>;
  const rulers = { ...ALL_OFF };
  for (const k of RULERS) rulers[k] = r[k] === true;
  if (!RULERS.some((k) => rulers[k])) rulers.bars = true;
  return {
    rulers,
    grid: num(o.grid, 0, 16, 1),
    click: o.click !== false,
    hideClick: o.hideClick === true,
    hideMaster: o.hideMaster === true,
    armFollows: o.armFollows === true,
    ...(o.video === "float" || o.video === "dock" ? { video: o.video } : {}),
  };
}

const CAPTURE = [0, 300, 600, 1800, 3600];

/** Toetsen: alleen bestaande commando's, alleen toetsen die een sneltoets kunnen zijn, hoogstens 4 per commando. */
export function cleanBindings(x: unknown): Bindings {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const out: Bindings = {};
  for (const c of COMMANDS) {
    const v = o[c.id];
    const list = (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((k): k is string => typeof k === "string" && comboValid(k));
    if (list.length) out[c.id as CommandId] = [...new Set(list)].slice(0, 4);
  }
  return out;
}

/** "Mod+Alt+G": modifiers elk hoogstens één keer, dan precies één toets. */
export function comboValid(k: string): boolean {
  if (k.length > 32) return false;
  const parts = k.split("+");
  const key = parts.pop()!;
  if (!isKeyName(key)) return false;
  const seen = new Set<string>();
  return parts.every((p) => ["Mod", "Ctrl", "Alt", "Shift"].includes(p) && !seen.has(p) && !!seen.add(p));
}

// ---------------------------------------------------------------- het geheel

/**
 * Een gedeelde workspace schoon, of null als hij niet klopt of te groot is. Wordt gebruikt bij het delen (scherm), bij
 * het opslaan (server) en bij het toepassen (scherm): wat van de server komt wordt nooit blind vertrouwd.
 */
export function cleanSharedPayload(x: unknown): SharedPayload | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as { workspace?: unknown; keys?: unknown; mouse?: unknown; theme?: unknown };
  if (!o.workspace || typeof o.workspace !== "object") return null;
  const w = o.workspace as Partial<Workspace>;
  const layout = strip(cleanLayout(w.layout) as Layout);
  const capture = { seconds: CAPTURE.includes(w.capture?.seconds as number) ? (w.capture!.seconds as number) : 600, visible: w.capture?.visible !== false };
  const starter = Array.isArray(w.starter)
    ? w.starter
        .map((t) => plainText((t as { name?: unknown } | null)?.name, 40))
        .filter(Boolean)
        .slice(0, 16)
        .map((name) => ({ name }))
    : [];
  const loud = w.loudness && typeof w.loudness === "object" ? w.loudness : null;
  const out: SharedPayload = {
    v: 1,
    workspace: {
      layout,
      studio: cleanStudio(w.studio),
      capture,
      ...(starter.length ? { starter } : {}),
      ...(loud ? { loudness: { lufs: num(loud.lufs, -40, -5, -16), ceiling: num(loud.ceiling, -10, 0, -1) } } : {}),
    },
  };
  if (o.keys && typeof o.keys === "object") {
    const k = o.keys as { template?: unknown; bindings?: unknown };
    const template = TEMPLATE_IDS.includes(k.template as TemplateId) ? (k.template as TemplateId) : "makemusic";
    out.keys = { template, bindings: cleanBindings(k.bindings) };
  }
  if (o.mouse && typeof o.mouse === "object") out.mouse = cleanMouse(o.mouse);
  const raw = cleanTheme(o.theme);
  const theme = raw && plainText(raw.name, 60) ? { ...raw, name: plainText(raw.name, 60) } : null;
  if (theme) {
    out.theme = theme;
    // De indeling wijst naar het meegegeven thema; anders klopt hij niet bij wie hem toepast.
    out.workspace.layout = { ...out.workspace.layout, theme: theme.id };
  }
  return JSON.stringify(out).length <= MAX_SHARED_BYTES ? out : null;
}

/** Naam, uitleg en "lijkt op" van een workspace die gedeeld wordt; null als de naam leeg is. */
export function cleanShareMeta(x: unknown): { name: string; about: string; looksLike: LooksLike | "" } | null {
  const o = (x && typeof x === "object" ? x : {}) as { name?: unknown; about?: unknown; looksLike?: unknown };
  const name = plainText(o.name, NAME_MAX);
  if (!name) return null;
  return { name, about: plainText(o.about, ABOUT_MAX, true), looksLike: LOOKS.includes(o.looksLike as LooksLike) ? (o.looksLike as LooksLike) : "" };
}

/** Wat de kaart in de galerij tekent. Klein: alleen wat zichtbaar is. */
export function previewOf(p: SharedPayload): SharedPreview {
  const l = p.workspace.layout;
  return {
    left: l.left,
    right: l.right,
    headers: l.headers,
    toolbar: l.toolbar?.place ?? "top",
    vertical: l.vertical === true,
    timeBottom: l.timeBottom !== false,
    rulers: RULERS.filter((k) => p.workspace.studio.rulers[k]),
    ...(p.keys ? { keys: p.keys.template } : {}),
    mouse: !!p.mouse,
  };
}

/** Het template van de sneltoetsen als "lijkt op" (voorstel bij het delen). */
export function looksFromTemplate(t: TemplateId | undefined): LooksLike | "" {
  return !t ? "" : t === "makemusic" ? "ohmydaw" : (t as LooksLike);
}

/** Een galerij-cursor: populair (stemmen, tijd, id) of nieuw (tijd, id). Tekst zodat hij in een adres past. */
export interface Cursor {
  votes: number;
  at: string;
  id: string;
}
export function encodeCursor(c: Cursor): string {
  return `${c.votes}_${c.at}_${c.id}`;
}
export function decodeCursor(s: string | null): Cursor | null {
  const m = s?.match(/^(\d{1,9})_(\d{4}-\d\d-\d\dT[\d:.]+Z)_([0-9a-f-]{36})$/i);
  return m ? { votes: Number(m[1]), at: m[2], id: m[3] } : null;
}

/** Wie het maakte, zoals de galerij het toont: alleen een weergavenaam, nooit een e-mailadres. */
export function displayName(name: string | null | undefined): string {
  const n = plainText(name ?? "", 40);
  return !n || n.includes("@") ? "Someone" : n;
}
