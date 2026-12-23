// Thema's (docs/themes.md): de vorm, het nagaan en het omrekenen naar CSS, zonder React of
// localStorage, zodat de server (/api/prefs) dezelfde regels gebruikt als het scherm (theme.ts).
//
// Een thema is alleen tekst: een naam, donker of licht, en een handvol kleuren (`tokens`).
// Elke kleur in de studio-CSS is een token uit themeSlots.ts (soort plus lichtheid, bv. `--bg23`
// of `--ln7`). Een thema zet niet al die 200 tokens zelf: het zet ankers op een lichtheid
// (vlakken, lijnen, tekst) en een basiskleur per kleurfamilie, en de rest volgt daaruit.

import { SLOTS, type Family, type SlotKind } from "./themeSlots";

export type ThemeMode = "dark" | "light";

/** De kleuren die een thema kiest. Wat ontbreekt komt van het basisthema van zijn modus. */
export const TOKENS = [
  // vlakken, van donker naar licht in OhMyDAW Dark
  "shade", "deep", "well", "timeline", "panel", "window", "raised", "bright", "white",
  // lijnen
  "lineDeep", "line", "line2", "lineHi", "lineBright",
  // tekst
  "inkDeep", "inkOn", "inkDim", "ink3", "ink2", "ink", "inkHi",
  // kleurfamilies (opnemen, solo, demp, ingang ...)
  "red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink",
  // licht- en schaduwlaagjes
  "overlay", "shadow",
  // accent (geldt als je bij de layout geen eigen accentkleur koos)
  "accHi", "accLo", "accInk", "sel", "selbg", "seltrk", "accText", "hl", "hlInk",
] as const;
/**
 * Rollen: één kleur voor één ding, los van de familie (in de ene DAW is demp oranje, in de
 * andere blauw of geel). Zonder waarde volgt een rol zijn familie, zoals in OhMyDAW Dark.
 */
export const ROLES = ["rec", "solo", "mute", "input", "meterLo", "meterMid", "meterHi", "playhead", "cursor", "selRange", "gridBar", "gridBeat", "header", "button", "lanes", "cap", "tile", "row", "rowSel", "field", "level"] as const;
export type BaseName = (typeof TOKENS)[number];
export type RoleName = (typeof ROLES)[number];
export type TokenName = BaseName | RoleName;
export type Tokens = Record<BaseName, string> & Partial<Record<RoleName, string>>;

/** Waar een anker op de lichtheidsschaal van OhMyDAW Dark staat. */
const SURFACE: [number, BaseName][] = [[0, "shade"], [8, "deep"], [11, "well"], [15, "timeline"], [18, "panel"], [23, "window"], [35, "raised"], [59, "bright"], [100, "white"]];
const LINES: [number, BaseName][] = [[0, "lineDeep"], [7, "line"], [15, "line2"], [29, "lineHi"], [100, "lineBright"]];
const TEXT: [number, BaseName][] = [[0, "inkDeep"], [12, "inkOn"], [33, "inkDim"], [54, "ink3"], [71, "ink2"], [89, "ink"], [100, "inkHi"]];
const FAMILIES: Family[] = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"];

export interface Theme {
  v: 1;
  id: string;
  name: string;
  mode: ThemeMode;
  /** Alleen wat afwijkt van het basisthema van `mode`. */
  tokens: Partial<Record<TokenName, string>>;
  builtIn?: boolean;
}

// ---------------------------------------------------------------- kleuren

type RGB = [number, number, number];
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#abc` of `#aabbcc` als `#aabbcc`, anders null. Een thema komt van buiten: alleen dit mag erin. */
export function cleanColor(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const s = x.trim().toLowerCase();
  if (!HEX.test(s)) return null;
  return s.length === 4 ? "#" + [...s.slice(1)].map((c) => c + c).join("") : s;
}
export function rgb(hex: string): RGB {
  const h = hex.slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
export function hex([r, g, b]: RGB): string {
  return "#" + [r, g, b].map((n) => clamp(n).toString(16).padStart(2, "0")).join("");
}
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a), y = rgb(b);
  return hex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}
/** Lichtheid in procent (HSL). */
export function lightness(c: string): number {
  const [r, g, b] = rgb(c);
  return ((Math.max(r, g, b) + Math.min(r, g, b)) / 2 / 255) * 100;
}
/** Hoe goed tekst te lezen is op een achtergrond (WCAG, 1 tot 21). */
export function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const v = rgb(c).map((n) => {
      const s = n / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

type HSL = [number, number, number];
function toHsl(c: string): HSL {
  const [r, g, b] = rgb(c).map((n) => n / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h < 0 ? h + 360 : h, s, l];
}
function fromHsl([h, s, l]: HSL): string {
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return hex([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}

// ---------------------------------------------------------------- basisthema's

/** De ankers van OhMyDAW Dark: precies de kleuren die er stonden. */
const s = (n: string) => SLOTS[n][0];
export const DARK: Tokens = {
  shade: s("bg0"), deep: s("bg8"), well: s("bg11"), timeline: s("bg15"), panel: s("bg18"), window: s("bg23"), raised: s("bg35"), bright: s("bg59"), white: s("bg100"),
  lineDeep: s("ln0"), line: s("ln7"), line2: s("ln15"), lineHi: s("ln29"), lineBright: s("ln100"),
  inkDeep: s("tx0"), inkOn: s("tx12"), inkDim: s("tx33"), ink3: s("tx54"), ink2: s("tx71"), ink: s("tx89"), inkHi: s("tx100"),
  red: s("red57"), orange: s("orange65"), yellow: s("yellow61"), green: s("green57"), cyan: s("cyan61"), blue: s("blue68"), purple: s("purple67"), pink: s("pink63"),
  overlay: "#ffffff", shadow: "#000000",
  accHi: "#ececee", accLo: "#c3c3c8", accInk: "#141416", sel: "#d6d6da", selbg: "#505056", seltrk: "#47474c", accText: "#f0f0f2", hl: "#5fe08a", hlInk: "#0b2414",
};

/**
 * OhMyDAW Light. Donkere vlakken worden licht (de diepste het lichtst, zoals in lichte DAW's de
 * tijdlijn wit is en de panelen grijs), lichte vlakken (witte toetsen, labels) blijven licht.
 * Lijnen worden donkerder dan hun vlak, tekst donker.
 */
export const LIGHT: Tokens = {
  shade: "#9a9aa0", deep: "#f4f4f6", well: "#ececef", timeline: "#e6e6e9", panel: "#dcdce0", window: "#cfcfd4", raised: "#b9b9c0", bright: "#8a8a90", white: "#ffffff",
  lineDeep: "#7a7a80", line: "#9c9ca3", line2: "#b4b4ba", lineHi: "#c8c8ce", lineBright: "#ffffff",
  inkDeep: "#000000", inkOn: "#1a1a1c", inkDim: "#9a9aa0", ink3: "#6e6e75", ink2: "#45454b", ink: "#1c1c1f", inkHi: "#000000",
  red: "#d93a30", orange: "#e5801f", yellow: "#d9a21a", green: "#2fa84e", cyan: "#1fa596", blue: "#2f6fe0", purple: "#7a4fd6", pink: "#d0457f",
  overlay: "#000000", shadow: "#50505a",
  accHi: "#5a8cf0", accLo: "#3466d0", accInk: "#ffffff", sel: "#3d6fd1", selbg: "#b7ccf4", seltrk: "#b4c9f0", accText: "#2f5cc0", hl: "#2fa84e", hlInk: "#ffffff",
  playhead: "#1c1c1f", cursor: "#2f6fe0", header: "#d4d4d9",
};

export const BASE: Record<ThemeMode, Tokens> = { dark: DARK, light: LIGHT };

// ---------------------------------------------------------------- nagaan

export const MAX_OWN = 50;
const MAX_DELETED = 200;

export function cleanTheme(x: unknown): Theme | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.id)) return null;
  if (typeof o.name !== "string" || !o.name.trim()) return null;
  const mode: ThemeMode = o.mode === "light" ? "light" : "dark";
  const tokens: Partial<Record<TokenName, string>> = {};
  const t = (o.tokens && typeof o.tokens === "object" ? o.tokens : {}) as Record<string, unknown>;
  for (const k of [...TOKENS, ...ROLES]) {
    const c = cleanColor(t[k]);
    if (c) tokens[k] = c;
  }
  return { v: 1, id: o.id, name: o.name.trim().slice(0, 60), mode, tokens };
}

export function cleanThemes(x: unknown): Theme[] {
  if (!Array.isArray(x)) return [];
  const seen = new Set<string>();
  const out: Theme[] = [];
  for (const t of x.slice(0, MAX_OWN)) {
    const c = cleanTheme(t);
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}

/** Eigen thema's op het account: de lijst en wat ergens is weggegooid. */
export interface ThemeSync {
  own: Theme[];
  deleted: string[];
}
export function cleanThemeSync(x: unknown): ThemeSync {
  const o = (x && typeof x === "object" ? x : {}) as { own?: unknown; deleted?: unknown };
  const deleted = Array.isArray(o.deleted) ? o.deleted.filter((d): d is string => typeof d === "string").map((d) => d.slice(0, 40)).slice(-MAX_DELETED) : [];
  return { own: cleanThemes(o.own), deleted };
}
/** Samenvoegen zonder verlies: alles van beide behalve wat een van beide weggooide; bij hetzelfde id wint `b`. */
export function mergeThemes(a: ThemeSync, b: ThemeSync): ThemeSync {
  const deleted = [...new Set([...a.deleted, ...b.deleted])].slice(-MAX_DELETED);
  const gone = new Set(deleted);
  const byId = new Map<string, Theme>();
  for (const t of [...a.own, ...b.own]) if (!gone.has(t.id)) byId.set(t.id, t);
  return { own: [...byId.values()].slice(0, MAX_OWN), deleted };
}

// ---------------------------------------------------------------- omrekenen

export function resolved(t: Theme): Tokens {
  return { ...BASE[t.mode], ...t.tokens };
}

function ramp(anchors: [number, BaseName][], tk: Tokens, L: number): string {
  for (let i = 1; i < anchors.length; i++) {
    const [l1, n1] = anchors[i];
    if (L <= l1) {
      const [l0, n0] = anchors[i - 1];
      return mix(tk[n0], tk[n1], (L - l0) / (l1 - l0 || 1));
    }
  }
  return tk[anchors[anchors.length - 1][1]];
}

const ANCHORS: Record<"bg" | "ln" | "tx", [number, BaseName][]> = { bg: SURFACE, ln: LINES, tx: TEXT };

/** De waarde van één token in een thema. */
export function slotColor(name: string, tk: Tokens): string {
  const [orig, kind] = SLOTS[name];
  const L = Number(name.replace(/^\D+/, ""));
  if (kind === "bg" || kind === "ln" || kind === "tx") {
    // De schaal van het thema, plus het kleine verschil dat de kleur van OhMyDAW Dark had
    // met zijn eigen schaal (een zweem blauw hier en daar): zo is OhMyDAW Dark precies gelijk.
    const a = ANCHORS[kind];
    const ref = rgb(ramp(a, DARK, L)), own = rgb(orig), here = rgb(ramp(a, tk, L));
    return hex([here[0] + own[0] - ref[0], here[1] + own[1] - ref[1], here[2] + own[2] - ref[2]]);
  }
  return shift(orig, DARK[kind as Family], tk[kind as Family]);
}

/** Een kleur van een familie meeverschuiven met de basiskleur (tint, verzadiging, lichtheid). */
function shift(orig: string, from: string, to: string): string {
  if (from === to) return orig;
  const o = toHsl(orig), f = toHsl(from), t = toHsl(to);
  const ratio = f[1] > 0.01 ? t[1] / f[1] : 1;
  return fromHsl([(o[0] + t[0] - f[0] + 360) % 360, o[1] * ratio, o[2] + t[2] - f[2]]);
}

const ACCENT: [BaseName, string][] = [["accHi", "acc-hi"], ["accLo", "acc-lo"], ["accInk", "acc-ink"], ["sel", "sel"], ["selbg", "selbg"], ["seltrk", "seltrk"], ["accText", "acc-text"], ["hl", "hl"], ["hlInk", "hl-ink"]];

/** Alle tokens als CSS-variabelen, zonder selector. */
export function themeVars(t: Theme): Record<string, string> {
  const tk = resolved(t);
  const out: Record<string, string> = {};
  for (const name of Object.keys(SLOTS)) out["--" + name] = slotColor(name, tk);
  out["--ovl"] = tk.overlay;
  out["--shd"] = tk.shadow;
  Object.assign(out, roleVars(tk, (n) => out["--" + n]));
  readable(out, t.mode, tk);
  return out;
}

/** Drempels (WCAG): gewone tekst 4,5:1, labels, schalen en derde tekst 3:1. */
export const READ_TEXT = 4.5;
export const READ_LABEL = 3;
/** De rand van een bedieningselement tegen zijn paneel (WCAG 1.4.11 vraagt 3:1 voor de vorm; een rand naast een
 *  label en een vulling is een hulp, 1,5:1 is waar je hem zonder zoeken ziet). */
export const EDGE_MIN = 1.5;

/** De vlakken waar tekst op staat: vensters, panelen, koppen, putjes (lichtheid 5 tot 30 in OhMyDAW Dark) en de selectie. */
function textGrounds(out: Record<string, string>, tk: Tokens): string[] {
  const g = Object.keys(SLOTS)
    .filter((n) => SLOTS[n][1] === "bg" && Number(n.slice(2)) >= 5 && Number(n.slice(2)) <= 30)
    .map((n) => out["--" + n]);
  return [...g, out["--trk-hd"], tk.seltrk, tk.selbg];
}

/** Afstand in OKLab (0 tot ongeveer 1): wat het oog als verschil ziet, ook dicht bij zwart waar WCAG alles klein rekent. */
export function oklabDistance(a: string, b: string): number {
  const lab = (c: string) => {
    const [r, g, bl] = rgb(c).map((n) => {
      const v = n / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q];
  };
  const x = lab(a), y = lab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** Een rand die je ziet: EDGE_MIN contrast of EDGE_STEP in OKLab op elk vlak (zoals tests/e2e/contrast.mjs meet). */
export const EDGE_STEP = 0.075;
function ensureEdge(c: string, grounds: string[], toward: string): string {
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const v = t ? mix(c, toward, t) : c;
    if (grounds.every((g) => contrast(v, g) >= EDGE_MIN || oklabDistance(v, g) >= EDGE_STEP)) return v;
  }
  return toward;
}

/** Zo weinig mogelijk lichter (donker thema) of donkerder (licht thema) tot `min` contrast op elk vlak. */
function ensureOn(c: string, grounds: string[], min: number, toward: string): string {
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const v = t ? mix(c, toward, t) : c;
    if (grounds.every((g) => contrast(v, g) >= min)) return v;
  }
  return toward;
}

/**
 * Leesbaarheid (kwaliteitsronde 5-12-2026): elke tekst-token die gelezen moet worden (lichtheid 50 en hoger in
 * OhMyDAW Dark: derde, tweede en gewone tekst) haalt zijn drempel op elk vlak, en de LCD-cijfers op hun scherm.
 * Zo weinig mogelijk bijgesteld, dus een thema houdt zijn karakter; geldt ook voor een eigen thema.
 */
function readable(out: Record<string, string>, mode: ThemeMode, tk: Tokens) {
  const toward = mode === "dark" ? WHITE : BLACK;
  const grounds = textGrounds(out, tk);
  for (const n of Object.keys(SLOTS)) {
    if (SLOTS[n][1] !== "tx") continue;
    const L = Number(n.slice(2));
    if (L < 50) continue;
    out["--" + n] = ensureOn(out["--" + n], grounds, L >= 65 ? READ_TEXT : READ_LABEL, toward);
  }
  // Rode tekst (de minuten van Always recording): leesbaar als label.
  out["--rec-text"] = ensureOn(out["--red52"], grounds, READ_LABEL, toward);
  // De aan-kleuren in de balk (ronde 5): Count In lila, Pre-roll turquoise, Low Latency blauw. Tekst en iconen in een
  // familiekleur, dus als rol leesbaar gemaakt (in Session Light stond lila op lila).
  out["--count-text"] = ensureOn(out["--purple83"], grounds, READ_LABEL, toward);
  out["--pre-text"] = ensureOn(out["--cyan61"], grounds, READ_LABEL, toward);
  out["--ll-text"] = ensureOn(out["--blue71"], grounds, READ_LABEL, toward);
  // De highlight (`--hl`, groen of de accentkleur) als tekst of icoon: leesbaar op elk vlak (in OhMyDAW Light stond
  // groen op lichtgrijs op 2,3:1). Een gekozen accentkleur (data-accent) mengt in globals.css met de tekstkleur.
  out["--hl-text"] = ensureOn(tk.hl, [...grounds, out["--bg35"]], READ_LABEL, toward);
  // De rand van een bedieningselement (keuzelijst, invoerveld, tag, knop zonder vulling): minstens EDGE_MIN op de
  // vlakken waar bediening op staat. Vanaf de lijnkleur van het thema, in een donker thema lichter, in een licht
  // thema donkerder (een donkere rand op een donker paneel viel weg, net als een lichte op een licht paneel).
  const panels = ["--bg11", "--bg12", "--bg15", "--bg18", "--bg21"].map((n) => out[n]);
  out["--edge"] = ensureEdge(out["--ln24"], panels, toward);
  // LCD: de cijfers op hun eigen donkere (of in een licht thema lichte) schermpje.
  const lcdGround = [out["--bg3"], out["--bg8"]];
  const lcdTo = contrast(out["--bg3"], WHITE) > contrast(out["--bg3"], BLACK) ? WHITE : BLACK;
  out["--lcd-1"] = ensureOn(out["--green64"], lcdGround, READ_TEXT, lcdTo);
  out["--lcd-2"] = ensureOn(out["--green78"], lcdGround, READ_TEXT, lcdTo);
  out["--lcd-3"] = ensureOn(out["--green71"], lcdGround, READ_LABEL, lcdTo);
  // Ronde 7: groen, geel en rood als letter op een gewone knop in de kop ("read" in Pro Tools, S en M in REAPER).
  const btn = [out["--btn-lo"], out["--btn-hi"]];
  const btnTo = contrast(btn[0], WHITE) > contrast(btn[0], BLACK) ? WHITE : BLACK;
  out["--hd-on"] = ensureOn(out["--green64"], btn, READ_LABEL, btnTo);
  out["--solo-text"] = ensureOn(out["--yellow68"], btn, READ_LABEL, btnTo);
  out["--mute-text"] = ensureOn(out["--red62"], btn, READ_LABEL, btnTo);
}

/** Welke tekstkleuren van een thema voor de leesbaarheid zijn bijgesteld (voor een melding in de editor). */
export function readabilityFixes(t: Theme): TokenName[] {
  const tk = resolved(t);
  const raw: Record<string, string> = {};
  for (const name of Object.keys(SLOTS)) raw["--" + name] = slotColor(name, tk);
  const done = themeVars(t);
  const fixed: TokenName[] = [];
  if (raw["--tx54"] !== done["--tx54"]) fixed.push("ink3");
  if (raw["--tx71"] !== done["--tx71"]) fixed.push("ink2");
  if (raw["--tx89"] !== done["--tx89"]) fixed.push("ink");
  if (raw["--green64"] !== done["--lcd-1"]) fixed.push("green");
  return fixed;
}

const WHITE = "#ffffff", BLACK = "#000000";
/** Tekst op een kleur: wit of bijna zwart, wat het best leest. */
function inkFor(c: string): string {
  return contrast(c, WHITE) >= contrast(c, "#141416") ? WHITE : "#141416";
}
/** Een knop die aan staat: licht boven, de kleur onder, tekst die leest. */
function button(name: string, c: string): Record<string, string> {
  return { [`--${name}-hi`]: mix(c, WHITE, 0.2), [`--${name}-lo`]: mix(c, BLACK, 0.1), [`--${name}-ink`]: inkFor(c) };
}

/** De CSS-variabelen van de rollen: van het thema als het de rol zet, anders van de familie (zoals altijd). */
function roleVars(tk: Tokens, slot: (n: string) => string): Record<string, string> {
  const out: Record<string, string> = {};
  const btn = (role: RoleName, name: string, hi: string, lo: string, ink: string) => {
    const c = tk[role];
    Object.assign(out, c ? button(name, c) : { [`--${name}-hi`]: slot(hi), [`--${name}-lo`]: slot(lo), [`--${name}-ink`]: slot(ink) });
  };
  btn("rec", "rec", "red68", "red51", "tx100");
  btn("input", "input", "green63", "green43", "green10");
  btn("solo", "solo", "yellow68", "yellow52", "yellow8");
  btn("mute", "mute", "orange65", "orange49", "orange8");
  // Knoppen in spoorkop en strook die uit staan (Pro Tools: lichtgrijs met donkere letters). Zonder rol zoals altijd.
  out["--btn-hi"] = tk.button ? mix(tk.button, WHITE, 0.14) : slot("bg36");
  out["--btn-lo"] = tk.button ? mix(tk.button, BLACK, 0.1) : slot("bg27");
  if (tk.button) out["--btn-ink"] = inkFor(tk.button);
  // De opname-stip op een knop die uit staat (ronde 5): rood op de grijze knop van het thema viel weg (Studio One 1,7:1).
  if (tk.button) out["--rec-off"] = legibleOn(out["--rec-lo"].startsWith("#") ? out["--rec-lo"] : tk.rec ?? tk.red, tk.button, MARK_MIN);
  const lo = tk.meterLo, mid = tk.meterMid, hi = tk.meterHi;
  out["--meter-1"] = lo ? mix(lo, BLACK, 0.15) : slot("green47");
  out["--meter-2"] = lo ?? slot("green57");
  out["--meter-3"] = lo ? mix(lo, WHITE, 0.08) : slot("green59");
  out["--meter-4"] = mid ?? slot("yellow61");
  out["--meter-5"] = mid && hi ? mix(mid, hi, 0.5) : slot("orange62");
  out["--meter-6"] = hi ?? slot("red62");
  out["--playhead"] = tk.playhead ?? slot("bg100");
  out["--edit-cursor"] = tk.cursor ?? slot("blue80");
  out["--sel-range"] = tk.selRange ?? slot("blue74");
  out["--trk-hd"] = tk.header ?? slot("bg22");
  // De banen van de tijdlijn, los van de lichtheidsschaal (Pro Tools en Studio One: een lichte tijdlijn in een donker thema).
  out["--lanes"] = tk.lanes ?? slot("bg15");
  // Ronde 6, de spoorkop per DAW (heads.css): het tweede vlak van de kop (Pro Tools: onder de naam; REAPER: het grijs onder de
  // tint), een keuzeveld in de kop, de vulling van een volumevak, en het vlak om de maat in de tijdlijn.
  out["--hd-row"] = tk.row ?? slot("bg28");
  out["--hd-row-sel"] = tk.rowSel ?? (tk.row ? mix(tk.row, WHITE, 0.2) : "var(--seltrk)");
  out["--hd-field"] = tk.field ?? slot("bg11");
  out["--hd-field-ink"] = tk.field ? inkFor(tk.field) : "var(--tx78)";
  out["--hd-level"] = tk.level ?? "var(--tx54)";
  // Ronde 7: de naam van de automation-stand op een knop, de waarde op de vulling van een volumevak, M en S in kleur (REAPER).
  out["--hd-level-ink"] = tk.level ? inkFor(tk.level) : "var(--tx95)";
  if (tk.tile) out["--lane-tile"] = tk.tile;
  // Rasterlijnen: zonder rol een laagje licht (donker) over de tijdlijn, zoals altijd.
  out["--grid-bar"] = tk.gridBar ?? "color-mix(in srgb, var(--ovl) 15%, transparent)";
  out["--grid-group"] = tk.gridBar ? mix(tk.gridBar, tk.ink, 0.25) : "color-mix(in srgb, var(--ovl) 22%, transparent)";
  out["--grid-beat"] = tk.gridBeat ?? "color-mix(in srgb, var(--ovl) 7%, transparent)";
  out["--grid-off"] = tk.gridBeat ?? "color-mix(in srgb, var(--ovl) 5%, transparent)";
  marks(out, tk);
  return out;
}

/**
 * Drempels voor wat op de banen ligt (ronde 5, docs/themes.md "Ronde 5: leesbaarheid"):
 * - MARK_MIN: playhead, cursor en de kleur van de tijdselectie zijn lijnen of vlakken die je moet vinden, 3:1 zoals
 *   WCAG 1.4.11 voor niet-tekst (de selectie ligt er als tint van 14 of 34% overheen, dus de kleur zelf moet sterk zijn).
 * - GRID_MIN: een maatstreep is zacht maar moet er zijn: 1,2:1 met de banen.
 */
export const MARK_MIN = 3;
export const GRID_MIN = 1.2;

/** Zo weinig mogelijk naar zwart of wit (wat meer contrast geeft op `bg`) tot `min`. */
export function legibleOn(c: string, bg: string, min: number): string {
  if (contrast(c, bg) >= min) return c;
  const to = contrast(WHITE, bg) >= contrast(BLACK, bg) ? WHITE : BLACK;
  for (let t = 0.04; t < 1; t += 0.04) {
    const v = mix(c, to, t);
    if (contrast(v, bg) >= min) return v;
  }
  return to;
}

/** Playhead, cursor, selectie en maatstrepen leesbaar op de banen van het thema (alleen als het echte kleuren zijn). */
function marks(out: Record<string, string>, tk: Tokens) {
  const lanes = out["--lanes"];
  if (!HEX.test(lanes)) return;
  for (const n of ["--playhead", "--edit-cursor", "--sel-range"]) if (HEX.test(out[n])) out[n] = legibleOn(out[n], lanes, MARK_MIN);
  if (tk.gridBar && HEX.test(out["--grid-bar"])) {
    out["--grid-bar"] = legibleOn(out["--grid-bar"], lanes, GRID_MIN);
    out["--grid-group"] = mix(out["--grid-bar"], tk.ink, 0.25);
  }
}

/** Het thema als stylesheet (in <style id="omd-theme">). Alleen kleuren die `cleanColor` doorliet. */
export function themeCss(t: Theme): string {
  const tk = resolved(t);
  const vars = Object.entries(themeVars(t)).map(([k, v]) => `${k}:${v}`).join(";");
  const acc = ACCENT.map(([k, v]) => `--${v}:${tk[k]}`).join(";");
  // Een thema met eigen knoppen (rol `button`): de knoppen in spoorkop en strook die uit staan krijgen die kleur.
  // Vaste selectors, alleen variabelen: wat erin komt blijft een kleur die `cleanColor` doorliet.
  const btn = tk.button
    ? `.studio :is(.hd.th .th-btns,.trk .btns,.mixer .row) .b:not(.on){background:linear-gradient(180deg,var(--btn-hi),var(--btn-lo));color:var(--btn-ink)}.studio :is(.hd.th .th-btns,.trk .btns,.mixer .row) .b.rec:not(.on){color:var(--rec-off,var(--rec-lo))}`
    : "";
  // Een eigen fader-kap (rol `cap`): een vlak verloop in die kleur met een donkere middenstreep, zoals de meeste DAW's.
  const cap = tk.cap
    ? `html .studio .mfader.v .knob{background:linear-gradient(180deg,${mix(tk.cap, WHITE, 0.25)},${tk.cap} 45%,${mix(tk.cap, BLACK, 0.18)})}html .studio .mfader:not(.v) .knob{background:linear-gradient(90deg,${mix(tk.cap, WHITE, 0.25)},${tk.cap} 45%,${mix(tk.cap, BLACK, 0.18)})}html .studio .mfader .knob::after{background:${mix(tk.cap, BLACK, 0.6)}}html .studio .mfader .knob::before{opacity:.35}`
    : "";
  return `:root{color-scheme:${t.mode};${vars}}html:not([data-accent]){${acc}}${btn}${cap}`;
}

/** Wat bij een slot hoort, voor de editor: welke ankers erop werken. */
export function kindOf(name: string): SlotKind | undefined {
  return SLOTS[name]?.[1];
}

export const FAMILY_TOKENS = FAMILIES;
