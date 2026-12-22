// De ingebouwde thema's (docs/themes.md). Zonder React: ook de layouts en de controles
// (scripts/verify-themes.ts) gebruiken dit. De thema's "in de geest van" een andere DAW
// hebben een eigen naam, nooit de merknaam: we bouwen het gevoel na met onze eigen
// tekening, geen kopie van een merk.

import { contrast, mix, themeCss, type Theme, type TokenName } from "./themeClean";
import { DEFAULT_LOOK, type Look } from "./look";

const T = (id: string, name: string, mode: Theme["mode"], tokens: Theme["tokens"] = {}): Theme => ({ v: 1, id, name, mode, tokens, builtIn: true });

export const DEFAULT_THEME = T("ohmydaw-dark", "OhMyDAW Dark", "dark");

/** Een ingebouwd thema met de DAW waar het op lijkt (alleen als uitleg in de kiezer) en zijn uiterlijk. */
export interface BuiltInTheme extends Theme {
  like?: string;
  look?: Look;
}

/**
 * De paletten uit het onderzoek (docs/themes.md, per DAW de bronnen). Ableton en REAPER komen uit
 * hun eigen themabestanden, de rest is geschat van schermafdrukken.
 */
interface DawPalette {
  id: string;
  name: string;
  like: string;
  mode: Theme["mode"];
  look: Partial<Look>;
  p: Record<"bg" | "panel" | "raised" | "timeline" | "header" | "headerSel" | "line" | "ink" | "ink2" | "ink3" | "accent" | "selection" | "playhead" | "gridBar" | "gridBeat" | "rec" | "solo" | "mute" | "input" | "meterLo" | "meterMid" | "meterHi" | "button", string> & { cursor?: string; deep?: string; lanes?: string; cap?: string; tile?: string; row?: string; rowSel?: string; field?: string; level?: string };
}
const DAW: DawPalette[] = [
  // Gemeten in schermafdrukken van de huidige versies (docs/themes.md, "Ronde 3: gemeten"); Ableton en REAPER ook uit hun
  // themabestanden. `lanes` is de tijdlijn met de sporen, los van de lichtheidsschaal.
  // Ableton Live 12: banen #303030, de spoornaam in de spoorkleur, clips vol in de kleur met een donkere golfvorm,
  // knoppen #1c1c1c, oranje spoornummers, lichtblauwe sterke selectie, cyaan solo.
  { id: "session-grey", name: "Session Grey", like: "Ableton Live", mode: "dark", look: { head: "session", clips: "ink", velocity: "shade", density: "compact", buttons: "square", selection: "strong", names: "color", corners: "square", title: "bar", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
    p: { bg: "#2a2a2a", panel: "#363636", raised: "#464646", timeline: "#2e2e2e", lanes: "#323232", header: "#363636", headerSel: "#464646", line: "#242424", ink: "#b5b5b5", ink2: "#919191", ink3: "#757575", accent: "#ffad56", selection: "#b0ddeb", playhead: "#d0d0d0", gridBar: "#2b2b2b", gridBeat: "#2a2a2a", rec: "#ff5559", solo: "#03c3d5", mute: "#ffad56", input: "#ffad56", meterLo: "#02f757", meterMid: "#ffd100", meterHi: "#ff0a0a", button: "#1e1e1e", cap: "#a0a0a0", tile: "#363636", level: "#027383", field: "#1e1e1e" } },
  { id: "session-light", name: "Session Light", like: "Ableton Live", mode: "light", look: { head: "session", clips: "ink", velocity: "shade", density: "compact", buttons: "square", selection: "strong", names: "color", corners: "square", title: "bar", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
    p: { bg: "#818181", panel: "#a5a5a5", raised: "#bcbcbc", timeline: "#6e6e6e", header: "#a5a5a5", headerSel: "#cdf8ff", line: "#5b5b5b", ink: "#121212", ink2: "#3d3d3d", ink3: "#6e6e6e", accent: "#ffb901", selection: "#cdf8ff", playhead: "#121212", gridBar: "#5e5e5e", gridBeat: "#676767", rec: "#ff595f", solo: "#00eeff", mute: "#ffb901", input: "#ffb901", meterLo: "#00f758", meterMid: "#ffd100", meterHi: "#ff0a0a", button: "#cfcfcf", cap: "#5a5a5a", field: "#cfcfcf", level: "#5ccbdc" } },
  // REAPER 7: exact uit Default_7.0.ReaperTheme; gemeten: hoofdvenster #303030, mixer #242424, items vol gekleurd met een
  // lichte golfvorm, spoorkoppen getint met de spoorkleur, meters #00fc94, gouden playhead, teal cursor.
  { id: "workshop-dark", name: "Workshop Dark", like: "REAPER", mode: "dark", look: { head: "workshop", clips: "solid", velocity: "shade", density: "compact", buttons: "square", playhead: "thick", names: "header", corners: "square", title: "plate", wave: "fill", inset: "flush", strip: "number", grid: "lines" },
    p: { bg: "#303030", panel: "#333333", raised: "#4a4a4a", timeline: "#3a3a3a", lanes: "#333335", header: "#424242", headerSel: "#818989", line: "#242424", ink: "#c8c8c8", ink2: "#8c8c8c", ink3: "#6f6f6f", accent: "#1abc98", selection: "#9aa0a0", playhead: "#efc852", cursor: "#339887", gridBar: "#202020", gridBeat: "#383838", rec: "#c10235", solo: "#e0c341", mute: "#d24b3c", input: "#5cb85c", meterLo: "#07c77a", meterMid: "#07c77a", meterHi: "#bb2500", button: "#42454a", cap: "#6c686a", row: "#868889", rowSel: "#adbaab", field: "#4b4a53" } },
  { id: "workshop-light", name: "Workshop Light", like: "REAPER 5", mode: "light", look: { head: "workshop", clips: "solid", velocity: "shade", density: "compact", buttons: "square", playhead: "thick", names: "header", corners: "square", title: "plate", wave: "fill", inset: "flush", strip: "number", grid: "lines" },
    p: { bg: "#b4b8b8", panel: "#c4c6c6", raised: "#d6d8d8", timeline: "#bec0c0", header: "#b8bcbc", headerSel: "#e6e8e8", line: "#8e9494", ink: "#202424", ink2: "#4a5050", ink3: "#7e8484", accent: "#2f8f7f", selection: "#e8eaea", playhead: "#101010", cursor: "#c83030", gridBar: "#7a7e7e", gridBeat: "#a4a8a8", rec: "#c83030", solo: "#d4b430", mute: "#c84030", input: "#3f9f3f", meterLo: "#00a8a8", meterMid: "#00d890", meterHi: "#bb2500", button: "#d0d4d4", cap: "#8a8e8e", row: "#b8bcbc", rowSel: "#e6e8e8", field: "#e2e4e6" } },
  // Pro Tools 2024 tot 2026 (Dark): een lichtgrijze tijdlijn #b4b4b4 tussen donkere koppen #383838, blauwe rasterlijnen
  // #6880a0, pastel clips met de golfvorm in de donkere spoorkleur en de naam in een donker label, lichtgrijze knoppen
  // met donkere letters, liniaal blauwgrijs #747c84, geselecteerde clip #84a8e4.
  { id: "classic-pro-dark", name: "Classic Pro Dark", like: "Pro Tools", mode: "dark", look: { head: "pro", clips: "pastel", velocity: "shade", density: "compact", buttons: "square", playhead: "line", selection: "tint", names: "plain", corners: "square", title: "label", wave: "fill", inset: "gap", strip: "wide", grid: "lines" },
    p: { bg: "#404040", deep: "#2e2e2e", panel: "#383838", raised: "#4c4c4c", timeline: "#3a3a3a", lanes: "#b7b7b7", header: "#3b3b3b", headerSel: "#4c4c4c", line: "#262626", ink: "#f0f0f0", ink2: "#c8c8c8", ink3: "#9a9a9a", accent: "#6890c4", selection: "#84a8e4", playhead: "#101010", cursor: "#101010", gridBar: "#6883a0", gridBeat: "#a2a6aa", rec: "#e0383c", solo: "#e29f6c", mute: "#e29f6c", input: "#44c45a", meterLo: "#22c722", meterMid: "#e8dc2a", meterHi: "#ee2f2f", button: "#4e4e4e", cap: "#c4c4c4", row: "#6b6b6b", field: "#a8a8a8" } },
  // Pro Tools Classic: grijze tijdlijn #848484, pastel clips (#c0e4a8 bij groen), witte geselecteerde naam.
  { id: "classic-pro", name: "Classic Pro", like: "Pro Tools Classic", mode: "light", look: { head: "pro", clips: "pastel", velocity: "shade", density: "compact", buttons: "square", playhead: "line", selection: "strong", names: "plain", corners: "square", title: "label", wave: "fill", inset: "gap", strip: "wide", grid: "lines" },
    p: { bg: "#a8a8a8", panel: "#bcbcbc", raised: "#d2d2d2", timeline: "#c8c8c8", lanes: "#9c9c9c", header: "#b4b4b4", headerSel: "#ececec", line: "#7e7e7e", ink: "#101010", ink2: "#3c3c3c", ink3: "#666666", accent: "#2c6fd0", selection: "#4b6aa8", playhead: "#000000", cursor: "#000000", gridBar: "#6884a4", gridBeat: "#8e9298", rec: "#d82b2b", solo: "#dede2a", mute: "#f09a28", input: "#3fae4f", meterLo: "#22c722", meterMid: "#e8dc2a", meterHi: "#ee2f2f", button: "#e2e2e2", cap: "#d0d0d0", row: "#c6c6c6", field: "#e2e2e2" } },
  // Logic Pro 11: tijdlijn bijna zwart #141414, koppen #242424 (gekozen #404040), knoppen #343434, regions vol verzadigd
  // met een lichte golfvorm en witte naam zonder balk, gekleurde naambordjes in de mixer, zilveren fader-kap #9c9c9c.
  { id: "aluminium", name: "Aluminium", like: "Logic Pro", mode: "dark", look: { head: "aluminium", clips: "bright", velocity: "shade", density: "normal", buttons: "square", playhead: "head", names: "plates", corners: "round", title: "text", wave: "fill", inset: "gap", strip: "number", grid: "lines" },
    p: { bg: "#1e1e1e", deep: "#000000", panel: "#242424", raised: "#343434", timeline: "#1a1a1a", lanes: "#141414", header: "#262626", headerSel: "#404040", line: "#0c0c0c", ink: "#e6e6e6", ink2: "#a0a0a0", ink3: "#707070", accent: "#0068b4", selection: "#d8d8d8", playhead: "#fcfcfc", gridBar: "#212021", gridBeat: "#1c1c1c", rec: "#ec6064", solo: "#f5c400", mute: "#3aa0f0", input: "#f39a1c", meterLo: "#3fd04a", meterMid: "#f2d33a", meterHi: "#ff3b30", button: "#373737", cap: "#9c9c9c", field: "#191919", level: "#4bd965" } },
  // Cubase 14: blauwgrijze projectzone #242c38, liniaal #1c1c20, koppen getint met de spoorkleur, events vol gekleurd
  // met een bijna zwarte golfvorm, gekleurde naambordjes, cyaan meters, gele mute en rode solo.
  { id: "console-dark", name: "Console Dark", like: "Cubase", mode: "dark", look: { head: "console", clips: "solid", velocity: "bar", density: "compact", buttons: "square", names: "header", corners: "square", title: "text", wave: "fill", inset: "flush", strip: "wide", grid: "lines" },
    p: { bg: "#1c1c20", deep: "#121214", panel: "#242828", raised: "#363a3e", timeline: "#202428", lanes: "#252f39", header: "#2c3034", headerSel: "#707074", line: "#101214", ink: "#e0e0e0", ink2: "#a0a4a8", ink3: "#727678", accent: "#00acec", selection: "#5f8fd0", playhead: "#ffffff", gridBar: "#374049", gridBeat: "#2c3440", rec: "#e2352d", solo: "#e2352d", mute: "#e8c034", input: "#f08a24", meterLo: "#00c4c0", meterMid: "#00e4e0", meterHi: "#e5352d", button: "#4c6070", cap: "#3a3c42", field: "#1a1e20" } },
  // Studio One 7 / Fender Studio Pro 8: een lichte koel-grijze arrangement #909498 tussen donkere koppen #4c5054
  // (gekozen #687078), events vol gekleurd met een donkere golfvorm, witte fader-kap, blauw accent #0060e4.
  { id: "slate-dark", name: "Slate Dark", like: "Studio One", mode: "dark", look: { head: "slate", clips: "solid", velocity: "shade", density: "normal", buttons: "square", playhead: "head", names: "plates", corners: "soft", title: "text", wave: "fill", inset: "gap", strip: "number", grid: "lines" },
    p: { bg: "#303034", panel: "#3c4046", raised: "#50555a", timeline: "#40484c", lanes: "#909398", header: "#4e5255", headerSel: "#6b727a", line: "#24262a", ink: "#eef0f2", ink2: "#b4b8be", ink3: "#868c92", accent: "#0060e4", selection: "#3c7dd0", playhead: "#ffffff", gridBar: "#75787d", gridBeat: "#8c9094", rec: "#e63b3b", solo: "#f2c230", mute: "#3b8ee6", input: "#3fb3e3", meterLo: "#38c45a", meterMid: "#e8d03a", meterHi: "#e8443a", button: "#5a5e62", cap: "#f4f4f4", row: "#43464d", field: "#3b3f42" } },
  { id: "slate-light", name: "Slate Light", like: "Studio One", mode: "light", look: { head: "slate", clips: "solid", velocity: "shade", density: "normal", buttons: "square", playhead: "head", names: "plates", corners: "soft", title: "text", wave: "fill", inset: "gap", strip: "number", grid: "lines" },
    p: { bg: "#c4cad2", panel: "#d3d8df", raised: "#e4e8ed", timeline: "#dde2e8", header: "#e0e5eb", headerSel: "#b3c6de", line: "#a3abb6", ink: "#15181b", ink2: "#4c535b", ink3: "#8f959c", accent: "#1f7ad6", selection: "#7fa9e0", playhead: "#111111", gridBar: "#aab2bd", gridBeat: "#c6ccd4", rec: "#e63b3b", solo: "#e6b31e", mute: "#2f80d8", input: "#2aa2d6", meterLo: "#38c45a", meterMid: "#e8d03a", meterHi: "#e8443a", button: "#eef1f4", cap: "#ffffff", row: "#cfd5dc", field: "#f2f4f6" } },
  // FL Studio 2025: playlist leisteen-teal #30444c met donkerdere lijnen, koppen sterk getint met de spoorkleur, clips met
  // een donker lijf en een gekleurde kopbalk, felgroene playhead, werkbalk #3c4848, ronde lampjes.
  { id: "pattern-dark", name: "Pattern Dark", like: "FL Studio", mode: "dark", look: { head: "pattern", clips: "bar", velocity: "shade", density: "normal", buttons: "round", playhead: "thick", names: "header", corners: "square", title: "bar", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
    p: { bg: "#2c3438", panel: "#303c44", raised: "#46525a", timeline: "#34444c", lanes: "#36444d", header: "#3c4848", headerSel: "#5a6a73", line: "#1c2427", ink: "#dfe6ec", ink2: "#9fadb6", ink3: "#6b7880", accent: "#f2932e", selection: "#e2584f", playhead: "#7fd35a", gridBar: "#1b2c33", gridBeat: "#2a3c44", rec: "#f8715d", solo: "#8ddc4a", mute: "#38424a", input: "#b8fa59", meterLo: "#4fd04f", meterMid: "#e6d23a", meterHi: "#e8453c", button: "#52616a", cap: "#b8c0c4", tile: "#303e47", row: "#404c54", field: "#2b3840" } },
  { id: "pattern-light", name: "Pattern Light", like: "FL Studio", mode: "light", look: { head: "pattern", clips: "bar", velocity: "shade", density: "normal", buttons: "round", playhead: "thick", names: "header", corners: "square", title: "bar", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
    p: { bg: "#c5cad0", panel: "#d3d8dd", raised: "#e3e7eb", timeline: "#d9dee3", header: "#dfe3e7", headerSel: "#b7c3ce", line: "#a4acb3", ink: "#1b2025", ink2: "#4f5a63", ink3: "#8e979f", accent: "#e07f19", selection: "#e2584f", playhead: "#3a9a2a", gridBar: "#aab3bb", gridBeat: "#bfc6cc", rec: "#e8453c", solo: "#6fbf2f", mute: "#9aa3aa", input: "#e8453c", meterLo: "#4fd04f", meterMid: "#e6d23a", meterHi: "#e8453c", button: "#eef1f3", cap: "#8a949c", field: "#eef1f3" } },
  // Bitwig Studio 6: banen #242424 met lichtere koppen #484848 (gekozen #585858), knoppen #606060, clips fel vol gekleurd
  // met een donkere tint als golfvorm, werkbalk #606060, oranje accent, witte playhead.
  { id: "modular-dark", name: "Modular Dark", like: "Bitwig Studio", mode: "dark", look: { head: "modular", clips: "solid", velocity: "shade", density: "compact", buttons: "square", names: "plates", corners: "soft", title: "text", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
    p: { bg: "#303030", deep: "#242424", panel: "#2c2c2c", raised: "#606060", timeline: "#2a2a2a", lanes: "#323232", header: "#494949", headerSel: "#595959", line: "#161616", ink: "#e0e0e0", ink2: "#a8a8a8", ink3: "#7c7c7c", accent: "#ff8a1f", selection: "#bdbdbd", playhead: "#ffffff", gridBar: "#0f0f0f", gridBeat: "#2e2e2e", rec: "#f01501", solo: "#f5c400", mute: "#ff8a1f", input: "#4ac0e8", meterLo: "#45d04a", meterMid: "#e6d03a", meterHi: "#ff3b30", button: "#606060", cap: "#8a6a4a", tile: "#272727", field: "#323232", level: "#fc8714" } },
];

const W = "#ffffff", K = "#000000";
const inkOn = (c: string) => (contrast(c, W) >= contrast(c, "#141416") ? W : "#141416");

/** Tekst `fg` zo weinig mogelijk lichter of donkerder tot hij `min` contrast heeft op elk van `bgs`. */
function ensure(fg: string, bgs: string[], min: number, toward: string): string {
  for (let t = 0; t <= 1; t += 0.05) {
    const c = mix(fg, toward, t);
    if (bgs.every((b) => contrast(c, b) >= min)) return c;
  }
  return toward;
}

/** Een palet uit het onderzoek als onze ankers en rollen (tekst wordt zo nodig iets leesbaarder). */
function fromDaw(d: DawPalette): BuiltInTheme {
  const dark = d.mode === "dark";
  const to = dark ? W : K;
  // Een lichte tijdlijn die zo donker is dat zelfs zwart niet leest (Ableton Light): iets lichter.
  let timeline = d.p.timeline;
  while (!dark && contrast(K, timeline) < 5.5) timeline = mix(timeline, W, 0.1);
  const ink = ensure(d.p.ink, [d.p.panel, timeline, d.p.raised], 4.5, to);
  // Lijnen in een licht thema (ronde 5): minstens 1,8:1 op paneel en venster, anders valt de rand van een knop weg (Studio
  // One en FL Studio licht: 1,5:1 op het paneel, 1,3:1 op een strook). Een donker thema laat zijn lijn zoals hij is.
  const line = dark ? d.p.line : ensure(d.p.line, [d.p.panel, d.p.bg], 1.8, K);
  const p = { ...d.p, timeline, ink, line, ink2: ensure(d.p.ink2, [d.p.panel], 3, to), ink3: ensure(d.p.ink3, [d.p.panel], 1.8, to) };
  // Lichte thema's (ronde 5): `line2` dicht bij de lijn van de DAW, anders lag de rand van een knop (ln10, tussen line
  // en line2) op 1,28:1 tegen zijn paneel (REAPER 5, Ableton Light).
  // Een lichte geselecteerde spoorkop (Pro Tools, Bitwig) met lichte tekst leest niet: dan een zweem ervan.
  const seltrk = contrast(p.ink, p.headerSel) >= 3 ? p.headerSel : mix(p.header, p.headerSel, 0.3);
  const t: Partial<Record<TokenName, string>> = dark
    ? {
        shade: mix(p.bg, K, 0.7), deep: p.deep ?? mix(p.bg, K, 0.35), well: p.bg, timeline: p.timeline, panel: p.panel, window: p.raised,
        raised: mix(p.raised, p.ink, 0.18), bright: mix(p.raised, p.ink, 0.55), white: W,
        lineDeep: mix(p.line, K, 0.6), line: p.line, line2: mix(p.line, p.panel, 0.5), lineHi: mix(p.raised, p.ink, 0.1), lineBright: W,
        inkDeep: K, inkOn: "#1b1b1d", inkDim: mix(p.ink3, p.panel, 0.35), ink3: p.ink3, ink2: p.ink2, ink: p.ink, inkHi: mix(p.ink, W, 0.6),
        overlay: W, shadow: K,
      }
    : {
        shade: mix(p.line, K, 0.2), deep: mix(p.raised, W, 0.35), well: p.raised, timeline: p.timeline, panel: p.panel, window: p.bg,
        raised: mix(p.bg, p.line, 0.35), bright: mix(p.line, p.ink, 0.25), white: W,
        lineDeep: mix(p.line, K, 0.25), line: p.line, line2: mix(p.line, p.panel, 0.15), lineHi: mix(p.panel, W, 0.4), lineBright: W,
        inkDeep: K, inkOn: "#1b1b1d", inkDim: mix(p.ink3, p.panel, 0.3), ink3: p.ink3, ink2: p.ink2, ink: p.ink, inkHi: K,
        overlay: K, shadow: mix(p.line, K, 0.5),
      };
  Object.assign(t, {
    accHi: mix(p.accent, W, 0.12), accLo: mix(p.accent, K, 0.12), accInk: inkOn(p.accent), sel: p.accent,
    // Het selectievlak (ronde 5) minstens 1,3:1 tegen het paneel: een donker accent (Studio One blauw) viel weg.
    selbg: ensure(mix(p.accent, p.panel, dark ? 0.55 : 0.45), [p.panel], 1.3, to), seltrk, accText: dark ? mix(p.accent, W, 0.3) : mix(p.accent, K, 0.2),
    hl: p.accent, hlInk: inkOn(p.accent),
    rec: p.rec, solo: p.solo, mute: p.mute, input: p.input, meterLo: p.meterLo, meterMid: p.meterMid, meterHi: p.meterHi,
    playhead: p.playhead, selRange: p.selection, gridBar: p.gridBar, gridBeat: p.gridBeat, header: p.header, button: p.button,
    ...(p.cursor ? { cursor: p.cursor } : {}), ...(p.lanes ? { lanes: p.lanes } : {}), ...(p.cap ? { cap: p.cap } : {}),
    ...Object.fromEntries((["tile", "row", "rowSel", "field", "level"] as const).flatMap((k) => (p[k] ? [[k, p[k]]] : []))),
  });
  return { ...T(d.id, d.name, d.mode, t), like: d.like, look: { ...DEFAULT_LOOK, ...d.look } };
}

export const BUILT_IN_THEMES: BuiltInTheme[] = [
  { ...DEFAULT_THEME, look: DEFAULT_LOOK },
  { ...T("ohmydaw-light", "OhMyDAW Light", "light"), look: DEFAULT_LOOK },
  ...DAW.map(fromDaw),
];

/** De kleuren van OhMyDAW Dark als stylesheet zonder gewicht (`:where`), voor de eerste tekening. */
export const DEFAULT_THEME_CSS = themeCss(DEFAULT_THEME).replace(":root{", ":where(:root){").replace("html:not([data-accent]){", ":where(html:not([data-accent])){");

/** Voor in <head>: het bewaarde thema zetten vóór de eerste tekening (theme.ts schrijft het). */
export const THEME_SCRIPT = `try{var c=localStorage.getItem("ohmydaw-theme-css");if(c){var s=document.createElement("style");s.id="omd-theme";s.textContent=c;document.head.appendChild(s);var m=/mode:(dark|light)/.exec(c);if(m)document.documentElement.dataset.theme=m[1]}}catch(e){}`;
