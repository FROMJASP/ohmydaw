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
  p: Record<"bg" | "panel" | "raised" | "timeline" | "header" | "headerSel" | "line" | "ink" | "ink2" | "ink3" | "accent" | "selection" | "playhead" | "gridBar" | "gridBeat" | "rec" | "solo" | "mute" | "input" | "meterLo" | "meterMid" | "meterHi" | "button", string> & { cursor?: string; deep?: string };
}
const DAW: DawPalette[] = [
  // Ableton Live 12: exact uit Default Dark/Light Neutral Medium.ask. Herkenbaar aan de naam in de spoorkleur, de lichte
  // tijdselectie, oranje "aan" en cyaan solo.
  { id: "session-grey", name: "Session Grey", like: "Ableton Live", mode: "dark", look: { clips: "fill", velocity: "shade", density: "compact", buttons: "square", selection: "strong", names: "color" },
    p: { bg: "#2a2a2a", panel: "#363636", raised: "#464646", timeline: "#2e2e2e", header: "#363636", headerSel: "#b0ddeb", line: "#1e1e1e", ink: "#b5b5b5", ink2: "#919191", ink3: "#757575", accent: "#ffad56", selection: "#b0ddeb", playhead: "#d0d0d0", gridBar: "#1c1c1c", gridBeat: "#2c2c2c", rec: "#ff5559", solo: "#03c3d5", mute: "#ffad56", input: "#ffad56", meterLo: "#00f758", meterMid: "#ffd100", meterHi: "#ff0a0a", button: "#4b4b4b" } },
  { id: "session-light", name: "Session Light", like: "Ableton Live", mode: "light", look: { clips: "fill", velocity: "shade", density: "compact", buttons: "square", selection: "strong", names: "color" },
    p: { bg: "#818181", panel: "#a5a5a5", raised: "#bcbcbc", timeline: "#6e6e6e", header: "#a5a5a5", headerSel: "#cdf8ff", line: "#5b5b5b", ink: "#121212", ink2: "#3d3d3d", ink3: "#6e6e6e", accent: "#ffb901", selection: "#cdf8ff", playhead: "#121212", gridBar: "#5e5e5e", gridBeat: "#676767", rec: "#ff595f", solo: "#00eeff", mute: "#ffb901", input: "#ffb901", meterLo: "#00f758", meterMid: "#ffd100", meterHi: "#ff0a0a", button: "#cfcfcf" } },
  // REAPER 7: exact uit Default_7.0.ReaperTheme. Grijze banen, gouden playhead, teal edit-cursor en accent.
  { id: "workshop-dark", name: "Workshop Dark", like: "REAPER", mode: "dark", look: { clips: "fill", velocity: "shade", density: "compact", buttons: "square", playhead: "thick" },
    p: { bg: "#333333", panel: "#3c3c3c", raised: "#4a4a4a", timeline: "#454545", header: "#424242", headerSel: "#818989", line: "#2a2a2a", ink: "#c8c8c8", ink2: "#8c8c8c", ink3: "#6f6f6f", accent: "#1abc98", selection: "#9aa0a0", playhead: "#efc852", cursor: "#339887", gridBar: "#151515", gridBeat: "#383838", rec: "#d23c3c", solo: "#e0c341", mute: "#d24b3c", input: "#5cb85c", meterLo: "#00bfbf", meterMid: "#00fe95", meterHi: "#bb2500", button: "#5a5f5f" } },
  { id: "workshop-light", name: "Workshop Light", like: "REAPER 5", mode: "light", look: { clips: "fill", velocity: "shade", density: "compact", buttons: "square", playhead: "thick" },
    p: { bg: "#b4b8b8", panel: "#c4c6c6", raised: "#d6d8d8", timeline: "#bec0c0", header: "#b8bcbc", headerSel: "#e6e8e8", line: "#8e9494", ink: "#202424", ink2: "#4a5050", ink3: "#7e8484", accent: "#2f8f7f", selection: "#e8eaea", playhead: "#101010", cursor: "#c83030", gridBar: "#7a7e7e", gridBeat: "#a4a8a8", rec: "#c83030", solo: "#d4b430", mute: "#c84030", input: "#3f9f3f", meterLo: "#00a8a8", meterMid: "#00d890", meterHi: "#bb2500", button: "#d0d4d4" } },
  // Pro Tools 2024 (Dark): middengrijs, geen bijna-zwart; lichtgrijze knoppen met donkere letters, blauwe selectie en
  // blauwige rasterlijnen, geel solo, oranje mute, groene meters. Classic: licht grijs, witte geselecteerde naam.
  { id: "classic-pro-dark", name: "Classic Pro Dark", like: "Pro Tools", mode: "dark", look: { clips: "fill", velocity: "shade", density: "compact", buttons: "square", playhead: "line", selection: "tint" },
    p: { bg: "#363636", panel: "#424242", raised: "#575757", timeline: "#4a4a4a", header: "#525252", headerSel: "#6c6c6c", line: "#262626", ink: "#ececec", ink2: "#c2c2c2", ink3: "#9a9a9a", accent: "#4f8ff0", selection: "#8fb3ee", playhead: "#f4f4f4", cursor: "#f4f4f4", gridBar: "#6f8db8", gridBeat: "#57616e", rec: "#e2343a", solo: "#e3dc2b", mute: "#f2a531", input: "#44c45a", meterLo: "#22c722", meterMid: "#e8dc2a", meterHi: "#ee2f2f", button: "#a8a8a8", deep: "#2e2e2e" } },
  { id: "classic-pro", name: "Classic Pro", like: "Pro Tools Classic", mode: "light", look: { clips: "fill", velocity: "shade", density: "compact", buttons: "square", playhead: "line", selection: "strong" },
    p: { bg: "#a8a8a8", panel: "#bcbcbc", raised: "#d2d2d2", timeline: "#d0d0d0", header: "#b4b4b4", headerSel: "#ececec", line: "#7e7e7e", ink: "#101010", ink2: "#3c3c3c", ink3: "#666666", accent: "#2c6fd0", selection: "#4b6aa8", playhead: "#000000", cursor: "#000000", gridBar: "#5f82b8", gridBeat: "#a9b3c0", rec: "#d82b2b", solo: "#dede2a", mute: "#f09a28", input: "#3fae4f", meterLo: "#22c722", meterMid: "#e8dc2a", meterHi: "#ee2f2f", button: "#e2e2e2" } },
  // Logic Pro 11: donker, regions met een naambalk, blauw accent, gele solo en blauwe mute, playhead met kop.
  { id: "aluminium", name: "Aluminium", like: "Logic Pro", mode: "dark", look: { clips: "bar", velocity: "shade", density: "normal", buttons: "pill", playhead: "head" },
    p: { bg: "#1c1c1e", panel: "#2a2a2c", raised: "#3c3c3e", timeline: "#2c2c2c", header: "#3a3a3c", headerSel: "#5c5c5e", line: "#151515", ink: "#e6e6e6", ink2: "#a0a0a0", ink3: "#707070", accent: "#3b9bff", selection: "#d8d8d8", playhead: "#ffffff", gridBar: "#454545", gridBeat: "#353535", rec: "#ff3b30", solo: "#f5c400", mute: "#3aa0f0", input: "#f39a1c", meterLo: "#3fd04a", meterMid: "#f2d33a", meterHi: "#ff3b30", button: "#4a4a4c" } },
  // Cubase 13/14: zwarte menubalk, vlak donkergrijs, gekleurde spoornaam, gele mute en rode solo.
  { id: "console-dark", name: "Console Dark", like: "Cubase", mode: "dark", look: { clips: "fill", velocity: "bar", density: "compact", buttons: "square", names: "color" },
    p: { bg: "#121212", panel: "#232323", raised: "#363636", timeline: "#333333", header: "#2a2a2a", headerSel: "#4a4f57", line: "#0e0e0e", ink: "#e0e0e0", ink2: "#9a9a9a", ink3: "#727272", accent: "#3c8fe0", selection: "#5f8fd0", playhead: "#ffffff", gridBar: "#555555", gridBeat: "#3c3c3c", rec: "#e2352d", solo: "#e2352d", mute: "#e8c034", input: "#f08a24", meterLo: "#35c14c", meterMid: "#e8d23a", meterHi: "#e5352d", button: "#3a3a3a" } },
  // Studio One 6/7: koel blauwgrijs, blauwe selectie, gele solo en blauwe mute, playhead met kop, ruim.
  { id: "slate-dark", name: "Slate Dark", like: "Studio One", mode: "dark", look: { clips: "fill", velocity: "shade", density: "roomy", buttons: "round", playhead: "head" },
    p: { bg: "#232830", panel: "#2d343e", raised: "#3c4552", timeline: "#2a313a", header: "#343c47", headerSel: "#45607f", line: "#181c22", ink: "#e4e8ee", ink2: "#a2acb8", ink3: "#6e7884", accent: "#2f8fea", selection: "#5b9be6", playhead: "#ffffff", gridBar: "#465160", gridBeat: "#343c47", rec: "#e63b3b", solo: "#f2c230", mute: "#3b8ee6", input: "#3fb3e3", meterLo: "#38c45a", meterMid: "#e8d03a", meterHi: "#e8443a", button: "#445060" } },
  { id: "slate-light", name: "Slate Light", like: "Studio One", mode: "light", look: { clips: "fill", velocity: "shade", density: "roomy", buttons: "round", playhead: "head" },
    p: { bg: "#c4cad2", panel: "#d3d8df", raised: "#e4e8ed", timeline: "#dde2e8", header: "#e0e5eb", headerSel: "#b3c6de", line: "#a3abb6", ink: "#15181b", ink2: "#4c535b", ink3: "#8f959c", accent: "#1f7ad6", selection: "#7fa9e0", playhead: "#111111", gridBar: "#aab2bd", gridBeat: "#c6ccd4", rec: "#e63b3b", solo: "#e6b31e", mute: "#2f80d8", input: "#2aa2d6", meterLo: "#38c45a", meterMid: "#e8d03a", meterHi: "#e8443a", button: "#eef1f4" } },
  // FL Studio 21/24: groengrijs met een blauwe zweem, regions met naambalk, ronde lampjes, groene playhead.
  { id: "pattern-dark", name: "Pattern Dark", like: "FL Studio", mode: "dark", look: { clips: "bar", velocity: "shade", density: "normal", buttons: "round", playhead: "thick" },
    p: { bg: "#283136", panel: "#323d43", raised: "#45525a", timeline: "#3a474e", header: "#3d4950", headerSel: "#5a6a73", line: "#1c2327", ink: "#dfe6ec", ink2: "#9fadb6", ink3: "#6b7880", accent: "#f2932e", selection: "#e2584f", playhead: "#9be564", gridBar: "#55636b", gridBeat: "#43515a", rec: "#e8453c", solo: "#8ddc4a", mute: "#38424a", input: "#e8453c", meterLo: "#4fd04f", meterMid: "#e6d23a", meterHi: "#e8453c", button: "#52616a" } },
  { id: "pattern-light", name: "Pattern Light", like: "FL Studio", mode: "light", look: { clips: "bar", velocity: "shade", density: "normal", buttons: "round", playhead: "thick" },
    p: { bg: "#c5cad0", panel: "#d3d8dd", raised: "#e3e7eb", timeline: "#d9dee3", header: "#dfe3e7", headerSel: "#b7c3ce", line: "#a4acb3", ink: "#1b2025", ink2: "#4f5a63", ink3: "#8e979f", accent: "#e07f19", selection: "#e2584f", playhead: "#3a9a2a", gridBar: "#aab3bb", gridBeat: "#bfc6cc", rec: "#e8453c", solo: "#6fbf2f", mute: "#9aa3aa", input: "#e8453c", meterLo: "#4fd04f", meterMid: "#e6d23a", meterHi: "#e8453c", button: "#eef1f3" } },
  // Bitwig Studio 5: donkere panelen om een lichtere grijze arranger, oranje accent, zilveren geselecteerde spoorkop.
  { id: "modular-dark", name: "Modular Dark", like: "Bitwig Studio", mode: "dark", look: { clips: "fill", velocity: "shade", density: "compact", buttons: "square" },
    p: { bg: "#1c1c1c", panel: "#262626", raised: "#353535", timeline: "#454545", header: "#2c2c2c", headerSel: "#c8c8c8", line: "#141414", ink: "#d4d4d4", ink2: "#949494", ink3: "#6a6a6a", accent: "#ff8a1f", selection: "#bdbdbd", playhead: "#ffffff", gridBar: "#5a5a5a", gridBeat: "#4e4e4e", rec: "#e8413a", solo: "#f5c400", mute: "#ff8a1f", input: "#4ac0e8", meterLo: "#45d04a", meterMid: "#e6d03a", meterHi: "#ff3b30", button: "#3a3a3a" } },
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
  const p = { ...d.p, timeline, ink, ink2: ensure(d.p.ink2, [d.p.panel], 3, to), ink3: ensure(d.p.ink3, [d.p.panel], 1.8, to) };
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
        lineDeep: mix(p.line, K, 0.25), line: p.line, line2: mix(p.line, p.panel, 0.45), lineHi: mix(p.panel, W, 0.4), lineBright: W,
        inkDeep: K, inkOn: "#1b1b1d", inkDim: mix(p.ink3, p.panel, 0.3), ink3: p.ink3, ink2: p.ink2, ink: p.ink, inkHi: K,
        overlay: K, shadow: mix(p.line, K, 0.5),
      };
  Object.assign(t, {
    accHi: mix(p.accent, W, 0.12), accLo: mix(p.accent, K, 0.12), accInk: inkOn(p.accent), sel: p.accent,
    selbg: mix(p.accent, p.panel, dark ? 0.55 : 0.45), seltrk, accText: dark ? mix(p.accent, W, 0.3) : mix(p.accent, K, 0.2),
    hl: p.accent, hlInk: inkOn(p.accent),
    rec: p.rec, solo: p.solo, mute: p.mute, input: p.input, meterLo: p.meterLo, meterMid: p.meterMid, meterHi: p.meterHi,
    playhead: p.playhead, selRange: p.selection, gridBar: p.gridBar, gridBeat: p.gridBeat, header: p.header, button: p.button,
    ...(p.cursor ? { cursor: p.cursor } : {}),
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
