// Controles voor thema's (docs/themes.md). Draait in verify:theory.
// 1. Geen vaste kleur in de CSS van de studio: alles gaat via tokens (themeSlots.ts).
// 2. Elk token dat de CSS gebruikt bestaat, OhMyDAW Dark geeft precies de kleuren van vroeger.
// 3. Een thema van buiten kan niets anders dan kleuren zetten (schoonmaak, samenvoegen).
// 4. Elk ingebouwd thema is leesbaar (contrast van tekst op zijn vlakken).
// 5. In TypeScript mogen er per bestand niet meer vaste kleuren bijkomen (theme-baseline.json).

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SLOTS } from "../src/lib/themeSlots";
import { DARK, EDGE_MIN, EDGE_STEP, GRID_MIN, MARK_MIN, oklabDistance, READ_LABEL, type BaseName, readabilityFixes, themeVars, cleanTheme, cleanThemeSync, contrast, mergeThemes, resolved, slotColor, themeCss, type Theme } from "../src/lib/themeClean";
import { BUILT_IN_THEMES, DEFAULT_THEME_CSS } from "../src/lib/themes";
import { cleanLook, CLIP_LOOKS, DEFAULT_LOOK, HEADS, type Look } from "../src/lib/look";
import { HEAD_COLORS, trackColor, TRACK_COLORS } from "../src/lib/trackColors";
import { presetLook, TRACK_PRESETS } from "../src/lib/trackPresets";
import { clipFill, nameColors, NAME_MIN, ratio, rgbHex, SEL_MIN, selectedFill, waveInk, waveMin, type RGB } from "../src/lib/clipColors";
import { PALETTE } from "../src/components/studio/ColorPicker";

let fails = 0;
const ok = (cond: unknown, msg: string) => {
  if (!cond) {
    fails++;
    console.error("FOUT:", msg);
  }
};

const ROOT = join(__dirname, "..");
const CSS = [
  "src/app/(studio)/studio.css",
  "src/app/(studio)/midi.css",
  ...readdirSync(join(ROOT, "src/components/studio")).filter((f) => f.endsWith(".css")).map((f) => "src/components/studio/" + f),
];
const LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:white|black)\b(?![-\w])/g;
const SLOT_REF = /var\(--((?:bg|ln|tx|red|orange|yellow|green|cyan|blue|purple|pink)\d+)\)/g;
const used = new Set<string>();
for (const f of CSS) {
  const src = readFileSync(join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // `white-space` en `nowrap` zijn geen kleuren: alleen waarden na een dubbele punt tellen.
  for (const decl of src.matchAll(/:\s*([^;{}]+)/g)) {
    const v = decl[1].replace(/white-space|nowrap/g, "");
    for (const m of v.matchAll(LITERAL)) ok(false, `${f}: vaste kleur "${m[0]}" in "${v.trim().slice(0, 80)}"; gebruik een token (src/lib/themeSlots.ts, docs/themes.md)`);
  }
  for (const m of src.matchAll(SLOT_REF)) {
    used.add(m[1]);
    ok(SLOTS[m[1]], `${f}: token --${m[1]} bestaat niet in themeSlots.ts`);
  }
}
const unused = Object.keys(SLOTS).filter((k) => !used.has(k));
if (unused.length) console.log(`(niet gebruikt in de CSS: ${unused.length} tokens)`);

// OhMyDAW Dark is precies wat er stond.
for (const [name, [hex]] of Object.entries(SLOTS)) ok(slotColor(name, DARK) === hex, `OhMyDAW Dark: --${name} is ${slotColor(name, DARK)}, niet ${hex}`);
ok(DEFAULT_THEME_CSS.startsWith(":where(:root){"), "de standaard moet zonder gewicht zijn (:where)");

// Schoonmaak: alleen kleuren, nooit iets anders.
const evil = cleanTheme({ id: "x", name: "X", mode: "dark", tokens: { ink: "red;}body{display:none", panel: "url(x)", deep: "#12", well: "#abc", line: "#AbCdEf" } });
ok(evil && !evil.tokens.ink && !evil.tokens.panel && !evil.tokens.deep, "cleanTheme laat alleen #rgb en #rrggbb door");
ok(evil?.tokens.well === "#aabbcc" && evil?.tokens.line === "#abcdef", "cleanTheme schrijft kleuren uit");
ok(cleanTheme({ id: "../x", name: "X" }) === null, "een id met vreemde tekens wordt geweigerd");
ok(cleanTheme({ id: "x", name: "   " }) === null, "een thema zonder naam wordt geweigerd");
ok(cleanTheme({ id: "x", name: "X", mode: "weird" })?.mode === "dark", "onbekende modus wordt donker");
ok(cleanThemeSync({ own: [{ id: "a", name: "A" }, { id: "a", name: "B" }] }).own.length === 1, "geen dubbele id's");

const t = (id: string, name: string): Theme => ({ v: 1, id, name, mode: "dark", tokens: {} });
const m = mergeThemes({ own: [t("a", "A"), t("b", "B")], deleted: [] }, { own: [t("a", "A2"), t("c", "C")], deleted: ["b"] });
ok(m.own.map((x) => x.id).join() === "a,c" && m.own[0].name === "A2" && m.deleted.join() === "b", "samenvoegen: weggooien telt overal, de nieuwste wint");
const m2 = mergeThemes({ own: [t("b", "B")], deleted: [] }, { own: [], deleted: ["b"] });
ok(m2.own.length === 0, "een thema dat elders is weggegooid komt niet terug");

// Elk ingebouwd thema: alleen veilige tekens in de CSS, en leesbaar.
for (const th of BUILT_IN_THEMES) {
  const css = themeCss(th);
  ok(/^[\w\s:;{}()#.,%\-[\]="]+$/.test(css), `${th.name}: vreemde tekens in de CSS`);
  ok(cleanTheme(th)?.name === th.name, `${th.name}: komt door cleanTheme`);
  const k = resolved(th);
  const c = (fg: string, bg: string, min: number, what: string) => ok(contrast(k[fg as BaseName], k[bg as BaseName]) >= min, `${th.name}: ${what} te weinig contrast (${contrast(k[fg as BaseName], k[bg as BaseName]).toFixed(2)} < ${min})`);
  // WCAG: tekst minstens 4,5, tweede tekst (labels, kleiner belang) 3; de derde is "uit" en mag zachter.
  c("ink", "panel", 4.5, "tekst op paneel");
  c("ink", "timeline", 4.5, "tekst op tijdlijn");
  c("ink", "window", 4.5, "tekst op venster");
  c("ink2", "panel", 3, "tweede tekst op paneel");
  c("ink3", "panel", 1.8, "derde tekst op paneel");
  c("accInk", "accHi", 3, "tekst op aan-knop");
  // Lijnen moeten van hun vlak te onderscheiden zijn.
  ok(contrast(k.line, k.panel) >= 1.1, `${th.name}: lijnen vallen weg tegen het paneel (${contrast(k.line, k.panel).toFixed(2)})`);
}
// Leesbaarheid na de afleiding (themeVars): elke leestekst haalt zijn drempel op elk vlak, ook in een eigen thema met
// slechte keuzes (lichtgrijze tekst op een lichtgrijs paneel).
const awful: Theme = { v: 1, id: "awful", name: "Awful", mode: "light", tokens: { panel: "#b0b0b0", window: "#a8a8a8", ink: "#c0c0c0", ink2: "#b8b8b8", ink3: "#b4b4b4", green: "#9cff9c" } };
for (const th of [...BUILT_IN_THEMES, awful]) {
  const v = themeVars(th);
  const grounds = Object.keys(SLOTS).filter((n) => SLOTS[n][1] === "bg" && Number(n.slice(2)) >= 5 && Number(n.slice(2)) <= 30).map((n) => v["--" + n]);
  for (const n of Object.keys(SLOTS)) {
    if (SLOTS[n][1] !== "tx" || Number(n.slice(2)) < 50) continue;
    const min = Number(n.slice(2)) >= 65 ? 4.5 : 3;
    const worst = Math.min(...grounds.map((g) => contrast(v["--" + n], g)));
    ok(worst >= min - 0.01, `${th.name}: --${n} haalt ${worst.toFixed(2)} op het slechtste vlak, minder dan ${min}`);
  }
  ok(contrast(v["--lcd-1"], v["--bg3"]) >= 4.5, `${th.name}: LCD-cijfers onleesbaar (${contrast(v["--lcd-1"], v["--bg3"]).toFixed(2)})`);
  // Ronde 5: tekst in een kleur (highlight, Count In, Pre-roll, LL) leest als label; de rand van een bedieningselement
  // is te zien op elk paneel; playhead, cursor en selectie vind je op de banen; de maatstreep is er.
  for (const n of ["--hl-text", "--count-text", "--pre-text", "--ll-text"]) {
    const worst = Math.min(...grounds.map((g) => contrast(v[n], g)));
    ok(worst >= READ_LABEL - 0.01, `${th.name}: ${n} haalt ${worst.toFixed(2)} op het slechtste vlak`);
  }
  for (const g of ["--bg11", "--bg12", "--bg15", "--bg18", "--bg21"].map((x) => v[x])) ok(contrast(v["--edge"], g) >= EDGE_MIN || oklabDistance(v["--edge"], g) >= EDGE_STEP, `${th.name}: --edge valt weg op ${g}`);
  if (v["--lanes"].startsWith("#")) {
    for (const n of ["--playhead", "--edit-cursor", "--sel-range"]) if (v[n].startsWith("#")) ok(contrast(v[n], v["--lanes"]) >= MARK_MIN - 0.01, `${th.name}: ${n} ${contrast(v[n], v["--lanes"]).toFixed(2)} op de banen`);
    if (v["--grid-bar"].startsWith("#")) ok(contrast(v["--grid-bar"], v["--lanes"]) >= GRID_MIN - 0.01, `${th.name}: maatstreep valt weg`);
  }
  if (v["--rec-off"]) ok(contrast(v["--rec-off"], resolved(th).button!) >= MARK_MIN - 0.01, `${th.name}: opname-stip op een knop die uit staat`);
}
ok(readabilityFixes(awful).includes("ink3"), "de editor meldt een bijgestelde kleur");

ok(new Set(BUILT_IN_THEMES.map((x) => x.id)).size === BUILT_IN_THEMES.length, "ingebouwde thema's met hetzelfde id");

// TypeScript: niet meer vaste kleuren dan er waren (een spoorkleur of een kleur van de gebruiker mag, maar zet hem dan in de baseline met reden).
const baseline = JSON.parse(readFileSync(join(__dirname, "theme-baseline.json"), "utf8")) as Record<string, number>;
const TS_LIT = /["'`]#[0-9a-fA-F]{3,8}\b|rgba?\(/g;
function walk(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
}
const SKIP = new Set(["src/lib/themeSlots.ts", "src/lib/themeClean.ts", "src/lib/themes.ts"]);
for (const f of walk("src/components/studio")) {
  if (SKIP.has(f)) continue;
  const n = (readFileSync(join(ROOT, f), "utf8").match(TS_LIT) ?? []).length;
  ok(n <= (baseline[f] ?? 0), `${f}: ${n} vaste kleuren, er mochten er ${baseline[f] ?? 0}; gebruik var(--...) of themeColor() (src/lib/theme.ts)`);
}

// Ronde 5 (docs/themes.md, "Leesbaarheid"): elke region in elk thema, elke clipstijl, elke plek van de naam en elke
// spoorkleur (het palet plus de standaardkleuren): de naam leest (NAME_MIN), de golfvorm staat los van de vulling
// (WAVE_MIN) en een gekozen stuk is anders dan een niet-gekozen (SEL_MIN). Drempels met uitleg in clipColors.ts.
{
  const colors = [...new Set([...PALETTE, ...Object.values(HEAD_COLORS).flat(), "#3fb468", "#c9b45a", "#6f8796"])];
  let n = 0;
  for (const th of BUILT_IN_THEMES) {
    const v = themeVars(th);
    const g = { lanes: rgbHex(v["--lanes"]), well: rgbHex(v["--bg11"]), deep: rgbHex(v["--bg8"]) };
    for (const look of CLIP_LOOKS)
      for (const title of ["bar", "label", "text", "plate"] as const)
        for (const hex of colors)
          for (const sel of [false, true]) {
            const color = rgbHex(hex);
            const raw = clipFill(look, color, 0.62, g);
            const fill: RGB = sel ? selectedFill(raw) : raw;
            const nc = nameColors(look, title, color, fill, sel, g);
            const where = `${th.name} ${look}/${title} ${hex}${sel ? " gekozen" : ""}`;
            ok(ratio(nc.ink, nc.ground) >= NAME_MIN - 0.01, `${where}: naam ${ratio(nc.ink, nc.ground).toFixed(2)} < ${NAME_MIN}`);
            ok(ratio(waveInk(look, color, fill), fill) >= waveMin(look) - 0.01, `${where}: golfvorm ${ratio(waveInk(look, color, fill), fill).toFixed(2)} < ${waveMin(look)}`);
            if (sel) ok(ratio(fill, raw) >= SEL_MIN - 0.01, `${where}: gekozen niet te zien (${ratio(fill, raw).toFixed(2)})`);
            n++;
          }
  }
  console.log(`verify-themes: ${n} regions (thema x clipstijl x naam x kleur x keuze) leesbaar`);
}

// Ronde 4 (docs/themes.md): elk DAW-thema zet ook de vorm van sporen en regions zelf, met geldige waarden, en geen twee
// DAW's hebben precies dezelfde vorm.
{
  const SHAPE = ["corners", "title", "wave", "inset", "strip", "grid"] as const;
  const shapes = new Map<string, string>();
  for (const th of BUILT_IN_THEMES) {
    if (!("like" in th) || !th.like || !th.look) continue;
    const l = th.look;
    ok(JSON.stringify(cleanLook(l)) === JSON.stringify(l), `${th.id}: ongeldige look`);
    const daw = th.like.replace(/ (Classic|5)$/, "");
    const key = SHAPE.map((k) => l[k]).join("/") + "/" + l.clips + "/" + l.names;
    const prev = [...shapes].find(([d, k]) => k === key && d !== daw);
    ok(!prev, `${th.id}: zelfde vorm als ${prev?.[0]}`);
    shapes.set(daw, key);
  }
  ok(shapes.size >= 8, `vorm voor elke DAW (nu ${shapes.size})`);
}
// Ronde 6: de regions van een DAW-thema tegen wat er in echte schermafdrukken staat (docs/themes.md, "Ronde 6"): de kleur van
// het spoor, de vulling en de golfvorm. TOL is de grootste afwijking per kanaal (0 tot 255).
{
  const TOL = 28;
  const REAL: Record<string, [string, string, string][]> = {
    "classic-pro-dark": [["#33679e", "#adcbe6", "#33679e"], ["#712063", "#cca3c8", "#712063"], ["#22455d", "#99bed4", "#22455d"]],
    aluminium: [["#376fab", "#376fab", "#cfe5fc"], ["#c9a410", "#c9a410", "#fff0b0"], ["#553fae", "#553fae", "#dcd4ff"], ["#2e97cc", "#2e97cc", "#bce8fe"], ["#c824c7", "#c824c7", "#feb2fd"]],
    "session-grey": [["#92a7ff", "#92a7ff", "#1e1f23"], ["#5cffe8", "#5cffe8", "#1e1f23"]],
    "modular-dark": [["#fffe24", "#fffe24", "#64640d"], ["#2b91ba", "#2b91ba", "#0d2732"]],
    "slate-dark": [["#f3ff37", "#f3ff37", "#566405"], ["#ff2c2b", "#ff2c2b", "#69090a"], ["#1b598a", "#1b598a", "#082b47"]],
    "console-dark": [["#ff5960", "#ff5960", "#591508"]],
    "pattern-dark": [["#734c6e", "#43394f", "#fad1f3"], ["#424263", "#2d374c", "#cbcbed"], ["#60687e", "#3a4958", "#bdc7db"]],
  };
  let worst = 0;
  for (const [id, list] of Object.entries(REAL)) {
    const th = BUILT_IN_THEMES.find((x) => x.id === id)!;
    const look = cleanLook(th.look).clips, v = themeVars(th);
    const g = { lanes: rgbHex(v["--lanes"]), well: rgbHex(v["--bg11"]), deep: rgbHex(v["--bg8"]) };
    for (const [c, fill, wave] of list) {
      const f = clipFill(look, rgbHex(c), 0.62, g), w = waveInk(look, rgbHex(c), f);
      for (const [what, got, want] of [["vulling", f, rgbHex(fill)], ["golfvorm", w, rgbHex(wave)]] as const) {
        const d = Math.max(...got.map((x, i) => Math.abs(x - want[i])));
        worst = Math.max(worst, d);
        ok(d <= TOL, `${id} ${c}: ${what} ${got.map(Math.round)} wijkt ${Math.round(d)} af van gemeten ${want}`);
      }
    }
  }
  for (const h of HEADS) ok(HEAD_COLORS[h].length >= 4 && TRACK_PRESETS.some((p) => presetLook(p).head === h), `${h}: palet en preset`);
  // Een eigen kleur blijft; een basiskleur is een plek in het palet.
  ok(trackColor("#123456", 0, HEAD_COLORS.pro) === "#123456" && trackColor(TRACK_COLORS[1], 5, HEAD_COLORS.pro) === HEAD_COLORS.pro[1] && trackColor(undefined, 2, HEAD_COLORS.signal) === TRACK_COLORS[2], "spoorkleur volgt de stijl, een eigen kleur niet");
  // Een indeling van voor ronde 6: de oude standaard wordt onze nieuwe, een eigen keuze blijft.
  const old = (x: Partial<Look>) => cleanLook({ clips: "fill", title: "auto", wave: "fill", corners: "soft", strip: "thin", names: "plain", btnOrder: ["rec", "monitor", "solo", "mute", "phase"], ...x });
  ok(JSON.stringify(old({})) === JSON.stringify(DEFAULT_LOOK), "oude standaard wordt de nieuwe");
  ok(old({ clips: "outline" }).clips === "outline" && old({ clips: "outline" }).head === "signal", "eigen clips blijven");
  ok(old({ clips: "pastel", title: "label", corners: "square", strip: "wide" }).head === "pro", "oude Pro Tools-look krijgt zijn kop");
  console.log(`verify-themes: gemeten regions hoogstens ${Math.round(worst)} van 255 anders`);
}
if (fails) {
  console.error(`verify-themes: ${fails} fout(en)`);
  process.exit(1);
}
console.log(`verify-themes: ${Object.keys(SLOTS).length} tokens, ${BUILT_IN_THEMES.length} thema's, CSS zonder vaste kleuren`);
