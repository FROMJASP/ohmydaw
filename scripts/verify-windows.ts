// Elk venster dat de app opent, moet in src-tauri/capabilities/default.json staan. Zonder dat mag zo'n
// venster de app niet aanroepen (geen motor, geen events) en blijft het leeg: zo ging het met de
// paneelvensters in 0.85.0. Deze controle leest de code als tekst (niets importeren, geen Tauri nodig):
// - waar vensters gemaakt worden (`new WebviewWindow(`, `WebviewWindowBuilder::new(`); een plek die
//   hieronder niet bekend is, faalt, zodat een nieuw soort venster altijd langs deze lijst moet;
// - welke labels die plekken maken; elk label moet passen bij een patroon in de capabilities.
// Draait in `pnpm verify:native` (dus in CI).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(p, "utf8");
let fails = 0;
const ok = (c: boolean, m: string) => {
  console.log(c ? "OK  " : "FOUT", m);
  if (!c) fails++;
};

const cap = JSON.parse(read("src-tauri/capabilities/default.json")) as { windows: string[] };
const globs = cap.windows.map((g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`));
const allowed = (label: string) => globs.some((g) => g.test(label));

/** Een string-constante uit een bestand: `export const NAAM = "waarde"`. */
function constant(file: string, name: string): string {
  const m = read(file).match(new RegExp(`const ${name} = "([^"]+)"`));
  if (!m) throw new Error(`${name} niet gevonden in ${file}`);
  return m[1];
}

// De panelen (layout.ts) en de soorten extra vensters (winLink.ts), uit de tekst.
const panels = [...(read("src/lib/layout.ts").match(/export const PANELS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const kinds = [...(read("src/lib/winLink.ts").match(/openProjectWindow\(song: string, kind: ([^,]+),/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const panelPrefix = constant("src/lib/panelWindows.ts", "PREFIX");
ok(panels.length > 0 && kinds.length > 0, `panelen (${panels.join(", ")}) en soorten vensters (${kinds.join(", ")}) gevonden`);

/** Waar vensters gemaakt worden, en welke labels daar vandaan komen. */
const KNOWN: Record<string, string[]> = {
  "src/lib/mixLink.ts": ["mix"],
  "src/components/studio/CarryOver.tsx": [constant("src/lib/carry.ts", "CARRY_WINDOW")],
  "src/lib/winLink.ts": [...kinds.flatMap((k) => [`${k}-2`, `${k}-17`]), ...panels.map((p) => `${panelPrefix}${p}`)],
};

const conf = JSON.parse(read("src-tauri/tauri.conf.json")) as { app?: { windows?: { label?: string }[] } };
const labels = new Map<string, string>();
for (const w of conf.app?.windows ?? []) labels.set(w.label ?? "main", "tauri.conf.json");
for (const [file, list] of Object.entries(KNOWN)) for (const l of list) labels.set(l, file);

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|rs)$/.test(n)) out.push(p);
  }
  return out;
}
for (const file of [...walk("src"), ...walk("src-tauri/src")]) {
  const text = read(file);
  if (!/new WebviewWindow\(|WebviewWindowBuilder::new\(/.test(text)) continue;
  ok(file in KNOWN, `${file} maakt vensters${file in KNOWN ? "" : ": nieuw, zet zijn labels in KNOWN in scripts/verify-windows.ts en in de capabilities"}`);
  // Slepen doet de pagina zelf (browser, clips, sporen, bestanden uit de Finder). Met de bestandssleep van Tauri aan
  // houdt wry op de Mac en WebView2 op Windows elke sleep voor zich en krijgt de pagina geen drop (docs/layers.md).
  for (const m of text.matchAll(/new WebviewWindow\(([^;]*);/g))
    ok(/dragDropEnabled:\s*false/.test(m[1]), `${file}: venster met dragDropEnabled: false`);
  if (/WebviewWindowBuilder::new\(/.test(text)) ok(/\.disable_drag_drop_handler\(\)/.test(text), `${file}: venster met disable_drag_drop_handler()`);
}
for (const w of (conf.app?.windows ?? []) as { label?: string; dragDropEnabled?: boolean }[])
  ok(w.dragDropEnabled === false, `tauri.conf.json: venster "${w.label ?? "main"}" met dragDropEnabled: false`);
for (const [label, from] of labels) ok(allowed(label), `venster "${label}" (${from}) staat in de capabilities`);

if (fails) {
  console.log(`\n${fails} fout(en): zie de regels met FOUT hierboven.`);
  process.exit(1);
}
console.log("Alle vensters mogen de app aanroepen.");
