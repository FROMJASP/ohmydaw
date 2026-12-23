// De indeling van de studio: welke panelen je ziet, links of rechts, de
// spoorkoppen links (Pro Tools) of rechts (Ableton), en de accentkleur. Hoort bij
// de persoon, niet bij een project: per computer bewaard, met een account ook op
// de server (zodat je op een andere computer je eigen indeling hebt), en als
// bestand te exporteren en importeren.

import { cleanOpens, type Opens } from "./rack";
import { api } from "@/lib/api";
import { notePrefsResponse, prefsAllowed } from "@/lib/prefsAccount";
import { DEFAULT_LOOK, applyLook, cleanLook, type HeadStyle, type Look } from "@/lib/look";
import { cleanCompStyle, type CompStyleId } from "@/lib/compStyle";

export const PANELS = ["inspector", "tracks", "panel", "browser", "notes"] as const;
export type PanelId = (typeof PANELS)[number];
export const ACCENTS = ["neutral", "blue", "green", "orange", "purple"] as const;
export type Accent = (typeof ACCENTS)[number];

/**
 * Wat in de gereedschapsbalk staat; elk deel aan of uit (afspelen staat er altijd). De laatste drie
 * zijn de knoppen boven de spoorkoppen (`HEAD_ITEMS`): een eigen balkje, in dezelfde lijst `hide`.
 */
export const TOOL_ITEMS = ["views", "session", "grid", "editMode", "tempo", "tap", "record", "loop", "countIn", "preRoll", "lowLatency", "tuner", "patterns", "remote", "link", "addTrack", "showHidden", "automation"] as const;
/** De knoppen boven de spoorkoppen (3-12-2026): spoor erbij, verborgen sporen, automation. */
export const HEAD_ITEMS = ["addTrack", "showHidden", "automation"] as const satisfies readonly ToolItem[];
export type ToolItem = (typeof TOOL_ITEMS)[number];
export const TOOLBAR_PLACES = ["top", "bottom", "left", "right"] as const;
/** De blokken van de balk, te verslepen tussen drie zones (liggend links/midden/rechts, staand boven/midden/onder). */
export const TOOL_BLOCKS = ["views", "grid", "tempo", "transport", "lowLatency", "countIn", "preRoll", "tuner", "patterns", "remote", "link"] as const;
export type ToolBlock = (typeof TOOL_BLOCKS)[number];
export type ToolZone = "left" | "mid" | "right";
export type ToolZones = Record<ToolZone, ToolBlock[]>;
export const DEFAULT_ZONES: ToolZones = { left: ["views", "grid", "tempo", "patterns", "link"], mid: ["transport", "lowLatency"], right: ["countIn", "preRoll", "tuner", "remote"] };
/** Wat standaard uit de balk is. De luidheidsmeter zat hier tot 3-12-2026 (Jasper: "Laat hem weg"); oude indelingen met dat blok openen gewoon (cleanZones en cleanLayout laten onbekende delen vallen). */
export const TOOL_HIDDEN: ToolItem[] = [];
/**
 * Elk blok precies één keer; wat ontbreekt komt op zijn standaardplek. Count In en Pre-roll waren van 4-12 tot
 * 5-12-2026 één blok `countIn`; een indeling uit die tijd krijgt `preRoll` direct achter `countIn` (zie ook `hide`).
 */
export function cleanZones(x: unknown): ToolZones {
  const o = (x && typeof x === "object" ? x : {}) as Partial<Record<ToolZone, unknown>>;
  const seen = new Set<ToolBlock>();
  const list = (a: unknown) => (Array.isArray(a) ? a : []).filter((b): b is ToolBlock => (TOOL_BLOCKS as readonly string[]).includes(b) && !seen.has(b) && !!seen.add(b));
  const z: ToolZones = { left: list(o.left), mid: list(o.mid), right: list(o.right) };
  if (!seen.has("preRoll")) for (const zone of ["left", "mid", "right"] as const) {
    const i = z[zone].indexOf("countIn");
    if (i >= 0) { z[zone].splice(i + 1, 0, "preRoll"); seen.add("preRoll"); }
  }
  // Session was van 0.231.0 tot 0.234.0 een eigen blok; nu zit hij in Edit | Mix | Session (het item `session` zet hem
  // daar aan of uit). Een oude indeling met dat blok verliest het hier vanzelf (`list` kent het niet meer).
  for (const zone of ["left", "mid", "right"] as const) for (const b of DEFAULT_ZONES[zone]) if (!seen.has(b)) { z[zone].push(b); seen.add(b); }
  return z;
}
export type ToolbarPlace = (typeof TOOLBAR_PLACES)[number];
/** Of een bewaarde indeling dit blok al kende. */
function hasBlock(zones: unknown, b: ToolBlock): boolean {
  if (!zones || typeof zones !== "object") return false;
  return Object.values(zones as Record<string, unknown>).some((a) => Array.isArray(a) && a.includes(b));
}

/** Wat er in een spoorkop van het Edit-venster staat; elk deel aan of uit. */
export const TRACK_PARTS = ["rec", "monitor", "solo", "mute", "phase", "lanes", "input", "takeCount", "volume", "pan", "inserts", "icon", "output", "auto", "freeze", "fx"] as const;
export type TrackPart = (typeof TRACK_PARTS)[number];
export const DEFAULT_PARTS: Record<TrackPart, boolean> = {
  rec: true, monitor: true, solo: true, mute: true, phase: false, lanes: false,
  input: true, takeCount: true, volume: true, pan: true, inserts: false,
  icon: false, output: false, auto: false, freeze: false, fx: false,
};
/** Wat de kop van elke DAW toont (ronde 7 in docs/themes.md); de presets (trackPresets.ts) gebruiken het ook. */
const NO_PARTS = Object.fromEntries(Object.keys(DEFAULT_PARTS).map((k) => [k, k === "solo" || k === "mute"])) as Record<TrackPart, boolean>;
const show = (...k: TrackPart[]): Record<TrackPart, boolean> => ({ ...NO_PARTS, ...Object.fromEntries(k.map((x) => [x, true])) });
export const HEAD_PARTS: Record<HeadStyle, Record<TrackPart, boolean>> = {
  signal: DEFAULT_PARTS,
  pro: show("rec", "monitor", "input", "output", "volume", "pan", "auto", "freeze", "fx"),
  aluminium: show("rec", "monitor", "volume", "pan", "icon"),
  session: show("rec", "volume", "pan"),
  console: show("rec", "monitor", "auto", "freeze", "fx", "icon"),
  slate: show("rec", "monitor", "volume", "input", "output", "icon"),
  workshop: show("rec", "input", "output", "volume", "pan", "auto", "phase", "fx"),
  pattern: { ...show("rec", "monitor", "icon"), solo: false },
  modular: show("rec", "volume", "pan", "icon"),
};
const NEW_PARTS = ["icon", "output", "auto", "freeze", "fx"] as const;

export interface Layout {
  v: 1;
  /** 2: Ø en de takebanen-knop staan standaard uit (het takes-vak heeft zelf een pijltje). 3: de luidheidsmeter bestaat (standaard uit). */
  rev?: number;
  /** Van buiten naar binnen: links het eerste paneel helemaal links. */
  left: PanelId[];
  /** Van binnen naar buiten: rechts het laatste paneel helemaal rechts. */
  right: PanelId[];
  headers: "left" | "right";
  /** Hoe faders hun meter tonen: piek, RMS, piek en RMS samen, of VU; en hoe lang de pieklijn blijft. */
  /** `headers` false: de fader in de spoorkoppen zonder meter (in de mixer altijd met). */
  meter?: { mode: MeterMode; hold: PeakHold; headers?: boolean };
  /** Het Edit-venster staand: sporen naast elkaar bovenaan, de tijd naar beneden. */
  vertical?: boolean;
  /**
   * Waar een verborgen paneel stond (kant en plek), zodat het daar terugkomt en zijn
   * rand aan die kant staat, niet aan de kant van de standaard.
   */
  lastPlace?: Partial<Record<PanelId, { side: "left" | "right"; index: number }>>;
  /** De tijdliniaal (min:sec) onderaan het Edit-venster, zoals Ableton (standaard). */
  timeBottom?: boolean;
  /** Golfvormen lineair of in dB (standaard dB, zachte stukken goed zichtbaar). */
  waveform?: "linear" | "db";
  /** Wat er in een spoorkop staat (de inserts erbij is zoals Pro Tools). */
  parts: Record<TrackPart, boolean>;
  /** De gereedschapsbalk: waar hij staat en wat je er niet in wil zien. */
  toolbar?: { place: ToolbarPlace; hide: ToolItem[]; zones?: ToolZones };
  /** Breedte van panelen die je zelf breder of smaller sleept; zonder waarde de standaard. */
  widths?: Partial<Record<SizedPanel, number>>;
  /** Hoe inserts en de mixer opengaan (docs/rack.md), per workspace. Zonder: los venster en wisselen. */
  opens?: Opens;
  accent: Accent;
  /** Het thema (docs/themes.md): een id uit de ingebouwde of je eigen thema's; zonder is het OhMyDAW Dark. */
  theme?: string;
  /** Het uiterlijk naast de kleuren: clips, aanslag, dichtheid, knoppen (look.ts). */
  look?: Look;
  /** Hoe comping eruitziet en werkt (compStyle.ts, docs/comping.md); zonder is het OhMyDAW. */
  comping?: CompStyleId;
  updatedAt: number;
}

/** Panelen met een sleeprand voor hun breedte, met de grenzen. */
export const PANEL_WIDTHS = { tracks: { min: 120, max: 420, def: 160 }, panel: { min: 220, max: 640, def: 300 }, browser: { min: 240, max: 640, def: 340 }, notes: { min: 220, max: 900, def: 320 } } as const;
export type SizedPanel = keyof typeof PANEL_WIDTHS;

export type MeterMode = "peak" | "rms" | "peakrms" | "vu";
export type PeakHold = "off" | "short" | "long" | "infinite";

export type LayoutTemplate = "default" | "protools" | "logic" | "ableton";

/** Een indeling neemt ook het uiterlijk van die DAW mee (docs/themes.md), niet de kleuren. */
const T = (left: PanelId[], right: PanelId[], headers: "left" | "right", look: Partial<Look> = {}, comping: CompStyleId = "ohmydaw"): Omit<Layout, "accent" | "updatedAt" | "v" | "parts"> => ({ left, right, headers, look: { ...DEFAULT_LOOK, ...look }, comping });
export const LAYOUT_TEMPLATES: Record<LayoutTemplate, { name: string; parts: Omit<Layout, "accent" | "updatedAt" | "v" | "parts"> }> = {
  // Rustig (3-12-2026, Jasper): alle panelen dicht, spoorkoppen rechts; open ze met hun rand.
  default: { name: "OhMyDAW", parts: T([], [], "right") },
  // Pro Tools: de Tracks-lijst links, geen inspector, rechts niets.
  protools: { name: "Pro Tools", parts: T(["tracks"], [], "left", { head: "pro", clips: "pastel", title: "label", corners: "square", strip: "wide", density: "compact" }, "protools") },
  // Logic: de inspector links, rechts de bibliotheek en browsers.
  logic: { name: "Logic Pro", parts: T(["inspector"], ["panel"], "left", { head: "aluminium", clips: "bright", title: "text", corners: "round", strip: "number", playhead: "head", scroll: "center" }, "logic") },
  // Ableton: de browser links, de spoorkoppen rechts van de clips.
  ableton: { name: "Ableton Live", parts: T(["browser"], [], "right", { head: "session", clips: "ink", title: "bar", corners: "square", inset: "flush", grid: "tiles", density: "compact", selection: "strong" }, "ableton") },
};

/** Waar een paneel komt als je het voor het eerst opent: de inspector en de browser (zoals Ableton) links, de rest rechts. */
export const PANEL_HOME: Record<PanelId, "left" | "right"> = { inspector: "left", tracks: "right", panel: "right", browser: "left", notes: "right" };

export function defaultLayout(): Layout {
  return { v: 1, rev: 3, ...LAYOUT_TEMPLATES.default.parts, parts: { ...DEFAULT_PARTS }, toolbar: { place: "top", hide: [...TOOL_HIDDEN] }, accent: "neutral", updatedAt: 0 };
}

/** Alleen wat klopt; de rest uit de standaard. Zo kan een bestand of oude versie niets stukmaken. */
export function cleanLayout(x: unknown): Layout {
  const d = defaultLayout();
  if (!x || typeof x !== "object") return d;
  const o = x as Partial<Layout>;
  const seen = new Set<PanelId>();
  const list = (a: unknown) =>
    (Array.isArray(a) ? a : []).filter((p): p is PanelId => (PANELS as readonly string[]).includes(p) && !seen.has(p) && !!seen.add(p));
  const left = list(o.left);
  const right = list(o.right);
  return {
    v: 1,
    rev: 3,
    left,
    right,
    headers: o.headers === "right" || o.headers === "left" ? o.headers : d.headers,
    vertical: o.vertical === true,
    waveform: o.waveform === "linear" ? "linear" : "db",
    timeBottom: o.timeBottom !== false,
    lastPlace: Object.fromEntries(
      Object.entries(o.lastPlace ?? {}).filter(
        ([k, v]) => (PANELS as readonly string[]).includes(k) && v && (v.side === "left" || v.side === "right") && Number.isInteger(v.index),
      ),
    ),
    meter: {
      mode: (["peak", "rms", "peakrms", "vu"] as const).includes(o.meter?.mode as MeterMode) ? (o.meter!.mode as MeterMode) : "peak",
      hold: (["off", "short", "long", "infinite"] as const).includes(o.meter?.hold as PeakHold) ? (o.meter!.hold as PeakHold) : "short",
      // Vroeger was de meter een los onderdeel van de spoorkop; stond die uit, dan nu hier.
      headers: o.meter?.headers === false || (o.parts as Record<string, unknown> | undefined)?.meter === false ? false : true,
    },
    parts: Object.fromEntries(
      TRACK_PARTS.map((k) => {
        const v = (o.parts as Partial<Record<TrackPart, unknown>> | undefined)?.[k];
        // Een indeling van voor de onderdelen had alleen "inserts in de spoorkoppen".
        const old = k === "inserts" && (o as { trackInserts?: unknown }).trackInserts === true;
        // Van voor rev 2 stonden Ø en de takebanen-knop standaard aan; die gaan terug naar de nieuwe standaard.
        // Van voor ronde 7 (23-12-2026) kende een DAW-kop zijn uitgang, automation, freeze, FX en icoon niet: die komen erbij,
        // met wat die DAW verder altijd toont. Wat je zelf aan had blijft aan.
        const head = cleanLook(o.look).head;
        if (o.parts && head !== "signal" && !NEW_PARTS.some((n) => n in o.parts!)) return [k, v === true || HEAD_PARTS[head][k]];
        const stale = (o.rev ?? 1) < 2 && (k === "phase" || k === "lanes");
        return [k, typeof v === "boolean" && !stale ? v : old || DEFAULT_PARTS[k]];
      }),
    ) as Record<TrackPart, boolean>,
    accent: (ACCENTS as readonly string[]).includes(o.accent as string) ? (o.accent as Accent) : d.accent,
    toolbar: {
      place: (TOOLBAR_PLACES as readonly string[]).includes(o.toolbar?.place as string) ? (o.toolbar!.place as ToolbarPlace) : "top",
      hide: [
        ...(Array.isArray(o.toolbar?.hide) ? o.toolbar!.hide : []).filter((k): k is ToolItem => (TOOL_ITEMS as readonly string[]).includes(k)),
        // Een indeling van voor rev 3 (of zonder balk) kende de luidheidsmeter niet: die staat dan uit.
        ...((o.rev ?? 1) < 3 || !o.toolbar ? TOOL_HIDDEN.filter((k) => !o.toolbar?.hide?.includes(k)) : []),
        // Het gecombineerde blok van voor 5-12-2026 verborgen: dan ook Pre-roll (een indeling met preRoll kent het al).
        ...(o.toolbar?.hide?.includes("countIn") && !o.toolbar.hide.includes("preRoll" as ToolItem) && !hasBlock(o.toolbar.zones, "preRoll") ? ["preRoll" as const] : []),
      ],
      zones: cleanZones(o.toolbar?.zones),
    },
    widths: Object.fromEntries(
      (Object.keys(PANEL_WIDTHS) as SizedPanel[])
        .filter((k) => typeof o.widths?.[k] === "number" && Number.isFinite(o.widths[k]))
        .map((k) => [k, Math.round(Math.max(PANEL_WIDTHS[k].min, Math.min(PANEL_WIDTHS[k].max, o.widths![k]!)))]),
    ),
    ...(typeof o.theme === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(o.theme) ? { theme: o.theme } : {}),
    ...(o.look ? { look: cleanLook(o.look) } : {}),
    ...(o.opens ? { opens: cleanOpens(o.opens) } : {}),
    ...(cleanCompStyle(o.comping) ? { comping: cleanCompStyle(o.comping) } : {}),
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0,
  };
}

export function hidden(l: Layout): PanelId[] {
  return PANELS.filter((p) => !l.left.includes(p) && !l.right.includes(p));
}

/** Een paneel ergens neerzetten: aan een kant op plek `index`, of weg (side null). */
export function movePanel(l: Layout, p: PanelId, side: "left" | "right" | null, index?: number): Layout {
  // Verbergen: onthouden waar hij stond.
  const was: { side: "left" | "right"; index: number } | null = l.left.includes(p)
    ? { side: "left", index: l.left.indexOf(p) }
    : l.right.includes(p)
      ? { side: "right", index: l.right.indexOf(p) }
      : null;
  const left = l.left.filter((x) => x !== p);
  const right = l.right.filter((x) => x !== p);
  if (side === "left") left.splice(index ?? left.length, 0, p);
  if (side === "right") right.splice(index ?? right.length, 0, p);
  const lastPlace = side === null && was ? { ...(l.lastPlace ?? {}), [p]: was } : l.lastPlace;
  return { ...l, left, right, ...(lastPlace ? { lastPlace } : {}) };
}

/** Aan welke kant een (verborgen) paneel hoort: waar het laatst stond, anders de standaard. */
export function sideOf(l: Layout, p: PanelId): "left" | "right" {
  if (l.left.includes(p)) return "left";
  if (l.right.includes(p)) return "right";
  return l.lastPlace?.[p]?.side ?? PANEL_HOME[p];
}

/** Een paneel tonen of verbergen; tonen zet het terug waar het laatst stond. */
export function togglePanel(l: Layout, p: PanelId): Layout {
  if (l.left.includes(p) || l.right.includes(p)) return movePanel(l, p, null);
  const last = l.lastPlace?.[p];
  if (last) return movePanel(l, p, last.side, Math.min(last.index, (last.side === "left" ? l.left : l.right).length));
  const home = sideOf(l, p);
  return movePanel(l, p, home, home === "left" ? 0 : undefined);
}

// ---------------------------------------------------------------- bewaren

const KEY = "ohmydaw-layout";
let cache: Layout | null = null;
let raw: string | null = null;
const listeners = new Set<() => void>();

export function layoutNow(): Layout {
  if (cache) return cache;
  try {
    raw = localStorage.getItem(KEY);
    cache = cleanLayout(raw ? JSON.parse(raw) : null);
  } catch {
    cache = defaultLayout();
  }
  return cache;
}

export function subscribeLayout(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
/** Een extra venster (docs/vensters.md): de indeling geldt alleen hier, niet bewaard. */
let here = false;
export function keepLayoutHere() {
  here = true;
}

/** Een nieuwe indeling: hier bewaren, de accentkleur zetten, en met een account naar de server. */
export function setLayout(next: Layout, opts: { fromServer?: boolean } = {}) {
  const l = cleanLayout({ ...next, updatedAt: opts.fromServer ? next.updatedAt : Date.now() });
  cache = l;
  if (here) {
    listeners.forEach((f) => f());
    return;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {}
  applyAccent(l.accent);
  applyLook(cleanLook(l.look));
  listeners.forEach((f) => f());
  if (!opts.fromServer) {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void pushLayout(l), 800);
  }
}

export function applyAccent(a: Accent) {
  if (typeof document === "undefined") return;
  if (a === "neutral") delete document.documentElement.dataset.accent;
  else document.documentElement.dataset.accent = a;
}

/** Voor in <head>: de accentkleur zetten voor de eerste tekening. */
export const ACCENT_SCRIPT = `try{var l=JSON.parse(localStorage.getItem(${JSON.stringify(KEY)})||"null");if(l&&${JSON.stringify(ACCENTS.slice(1))}.indexOf(l.accent)>=0)document.documentElement.dataset.accent=l.accent;var k=l&&l.look,d=document.documentElement.dataset;if(k){d.clips=k.clips;d.vel=k.velocity;d.density=k.density;d.buttons=k.buttons;d.playhead=k.playhead;d.scroll=k.scroll;d.selection=k.selection;d.names=k.names||"plain"}}catch(e){}`;

// ---------------------------------------------------------------- account

/** Naar de server, als er iemand ingelogd is (anders weigert die stil). */
async function pushLayout(l: Layout) {
  if (!prefsAllowed()) return;
  try {
    notePrefsResponse(await api("/api/prefs", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ layout: l }) }));
  } catch {}
}

/** Bij het openen met een account: de indeling van de server, als die nieuwer is. */
export async function pullLayout() {
  try {
    const r = await api("/api/prefs");
    if (!r.ok) return;
    const j = (await r.json()) as { layout?: unknown };
    if (!j.layout) {
      // Nog niets op de server: wat hier staat gaat erheen.
      const here = layoutNow();
      if (here.updatedAt > 0) void pushLayout(here);
      return;
    }
    const server = cleanLayout(j.layout);
    if (server.updatedAt > layoutNow().updatedAt) setLayout(server, { fromServer: true });
    else if (server.updatedAt < layoutNow().updatedAt) void pushLayout(layoutNow());
  } catch {}
}

// ---------------------------------------------------------------- bestand

export function exportLayout(l: Layout): Blob {
  return new Blob([JSON.stringify({ ohmydaw: "layout", ...l }, null, 2)], { type: "application/json" });
}

export async function importLayout(file: File): Promise<Layout> {
  const j = JSON.parse(await file.text()) as Record<string, unknown>;
  if (j.ohmydaw !== "layout") throw new Error("not a layout file");
  return cleanLayout(j);
}
