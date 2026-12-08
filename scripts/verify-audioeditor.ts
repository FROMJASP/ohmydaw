// Controles voor de audio-editor (src/lib/audioEditor.ts, docs/audioeditor.md): markers zetten, verschuiven en weghalen
// over meer regions tegelijk, fasevast. Draait in `pnpm verify:theory`. Verwachte waarden met de hand uitgeschreven.

import { constantMap } from "../src/lib/tempoMap";
import { plainTime, regionEnd, elasticWarp, type Region } from "../src/lib/regions";
import { addMarker, moveMarker, moveRange, removeMarker, markerPlaces, transientPlaces, spanOf, withResult, snapQ, fileAt, qOf, type Row } from "../src/lib/audioEditor";

let failures = 0;
const round = (v: unknown): unknown => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : Array.isArray(v) ? v.map(round) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v);
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(round(actual));
  const e = JSON.stringify(round(expected));
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}

// 120 bpm: een kwartnoot is 0,5 s, een maat 2 s. Twee microfoons op een drumstel:
// A (kick) op maat 1 (kwartnoot 4), bestand 0 tot 4 s; B (overhead) is links bijgesneden: bestand 0,5 tot 4 s, dus op
// maat 1,25 (kwartnoot 5). Seconde t van beide bestanden is hetzelfde moment.
const rt = plainTime(constantMap(120));
const A: Region = { id: "a", takeId: "ta", start: 1, offset: 0, length: 4, fadeIn: 0, fadeOut: 0, elastic: { bpm: 120 } };
const B: Region = { id: "b", takeId: "tb", start: 1.25, offset: 0.5, length: 3.5, fadeIn: 0, fadeOut: 0, elastic: { bpm: 120 } };
let rows: Row[] = [{ trackId: "kick", region: A }, { trackId: "oh", region: B }];

check("spanne: van kwartnoot 4 tot 12", spanOf(rows, rt), [4, 12]);
check("plek en bestand heen en terug", [qOf(rt, B, 1.5), fileAt(rt, B, 6)], [7, 1]);

// Aanslagen: A op 1,0 en 2,0 s in zijn bestand (kwartnoot 6 en 8); B hoort ze 3 ms later, op 1,003 en 2,003
// (kwartnoot 6,006 en 8,006). Samen zijn het twee plekken, de vroegste telt.
const onsets: Record<string, number[]> = { ta: [1.0, 2.0], tb: [1.003, 2.003] };
check("aanslagen samengevoegd", transientPlaces(rows, rt, (r) => onsets[r.takeId]), [6, 8]);

// Een marker op kwartnoot 6: in beide op seconde 1 van het bestand. Een pin: er verschuift niets.
let res = addMarker(rows, rt, 6);
check("marker zetten: A", res.get("a")!.elastic!.markers, [[0, 0], [1, 1], [4, 4]]);
check("marker zetten: B", res.get("b")!.elastic!.markers, [[0.5, 0.5], [1, 1], [4, 4]]);
rows = withResult(rows, res);
check("marker zetten: einde blijft", rows.map((x) => regionEnd(x.region, rt)), [3, 3]);
check("een plek", markerPlaces(rows, rt), [6]);
check("nog een marker binnen 15 ms: niets", addMarker(rows, rt, 6.01).size, 0);

// Hoe ver: A tussen 0 en 4 (een kwart tot vier keer zo snel): "klinkt" van 0,25 tot 3,25 s, dus -1,5 tot +4,5 kwartnoot.
// B tussen 0,5 en 4: van 0,625 (0,5 + 0,5/4) tot 2,5 (0,5 + 4 x 0,5) s, dus -0,75 tot +3. Samen -0,75 tot 3.
check("hoe ver", moveRange(rows, rt, 6), [-0.75, 3]);

// Verschuiven naar 6,1 (0,05 s later): beide even ver.
res = moveMarker(rows, rt, 6, 6.1);
check("verschuiven: A", res.get("a")!.elastic!.markers, [[0, 0], [1, 1.05], [4, 4]]);
check("verschuiven: B", res.get("b")!.elastic!.markers, [[0.5, 0.5], [1, 1.05], [4, 4]]);
// Wat de motor krijgt: de knik op dezelfde plek op de tijdlijn (A begint op 2 s, B op 2,5 s): 2 + 1,05 = 2,5 + 0,55.
check("fasevast: warp A", elasticWarp(rt, res.get("a")!), [[0, 0], [1.05, 1], [4, 4]]);
check("fasevast: warp B", elasticWarp(rt, res.get("b")!), [[0, 0.5], [0.55, 1], [3.5, 4]]);
const moved = withResult(rows, res);
check("de plek is mee", markerPlaces(moved, rt), [6.1]);
// Het 3 ms-verschil blijft (op de rekfactor na, voor beide gelijk): A's klap op 1,0 klinkt op kwartnoot 6,1;
// B's klap op 1,003 op 6,1 + 0,003 x (2,95/3) x 2 (zelfde rekfactor als A).
check("fasevast: de klappen", [qOf(rt, moved[0].region, 1.003), qOf(rt, moved[1].region, 1.003)], [6.1 + 0.003 * (2.95 / 3) * 2, 6.1 + 0.003 * (2.95 / 3) * 2]);

// Te ver: begrensd op +3 kwartnoten (1,5 s).
res = moveMarker(rows, rt, 6, 20);
check("begrensd: A", res.get("a")!.elastic!.markers![1], [1, 2.5]);
check("begrensd: B", res.get("b")!.elastic!.markers![1], [1, 2.5]);

// Weghalen: terug naar gewoon (alleen ankers die niets verschuiven, dus geen markers meer).
res = removeMarker(moved, rt, 6.1);
check("weghalen: A", res.get("a")!.elastic, { bpm: 120 });
check("weghalen: B", res.get("b")!.elastic, { bpm: 120 });

// Een gewone (niet elastische) region krijgt een marker: wordt elastisch op het tempo waarop hij klinkt, blijft even lang.
{
  const C: Region = { id: "c", takeId: "tc", start: 2, offset: 1, length: 2, fadeIn: 0, fadeOut: 0 };
  const r = addMarker([{ trackId: "x", region: C }], rt, 9).get("c")!;
  check("gewoon: elastisch, marker op seconde 1,5", [r.elastic!.bpm, r.elastic!.markers], [120, [[1, 1], [1.5, 1.5], [3, 3]]]);
  check("gewoon: zelfde eind", regionEnd(r, rt), regionEnd(C, rt));
}

// Vergrendeld doet niet mee; buiten de region niets.
{
  const L = { ...A, locked: true };
  check("vergrendeld", addMarker([{ trackId: "k", region: L }], rt, 6).size, 0);
  check("buiten de region", addMarker([{ trackId: "k", region: A }], rt, 13).size, 0);
}

// Al verschoven markers (gekwantiseerd) blijven bij een nieuwe marker staan en de nieuwe verschuift niets.
{
  const Q: Region = { ...A, elastic: { bpm: 120, markers: [[0, 0], [1, 1.05], [4, 4]] } };
  const r = addMarker([{ trackId: "k", region: Q }], rt, 9).get("a")!;
  // Kwartnoot 9 is 2,5 s "zoals het klinkt"; tussen (1; 1,05) en (4; 4) is dat bestand 1 + 1,45 x 3/2,95.
  const f = 1 + (1.45 * 3) / 2.95;
  check("bij bestaande markers", r.elastic!.markers, [[0, 0], [1, 1.05], [f, 2.5], [4, 4]]);
}

check("raster", [snapQ(6.12, 0.25), snapQ(6.13, 0.25), snapQ(5.9, 0.5)], [6, 6.25, 6]);

if (failures) {
  console.log(`\n${failures} controle(s) mislukt (audio-editor)`);
  process.exit(1);
}
console.log("Audio-editor: alle controles kloppen");
