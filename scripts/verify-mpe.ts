// Controles voor MPE en note expression (src/lib/mpe.ts, stap 7 van docs/pianoroll.md). Draait in
// `pnpm verify:theory`. De verwachte waarden zijn met de hand uitgeschreven.

import { bend14, cleanExpr, exprAt, hasExpr, mpeConfig, mpeOut, polyOut, pressSteps, usesMpe, usesPress } from "../src/lib/mpe";
import type { MidiClip, Note } from "../src/lib/midi";
import { TimeMap } from "../src/lib/tempoMap";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}
const N = (id: string, pitch: number, start: number, length: number, extra: Partial<Note> = {}): Note => ({ id, pitch, start, length, vel: 100, ...extra });
const clip = (notes: Note[], bars = 4): MidiClip => ({ id: "k", start: 0, bars, notes });
const map = new TimeMap({ bpm: 120 }); // een tel is 0,5 s

// ---------------------------------------------------------------- bend in 14 bits
// 8192 is het midden, 48 halve tonen is de rand: 12 halve tonen is een kwart van 8192 erbij.
check("bend14", [bend14(0), bend14(12), bend14(-12), bend14(48), bend14(-48), bend14(60), bend14(-1)], [8192, 10240, 6144, 16383, 0, 16383, 8021]);

// ---------------------------------------------------------------- lijnen
const line = [{ at: 0, v: 0 }, { at: 1, v: 12 }];
check("exprAt: recht ertussen, vlak erbuiten, zonder punten de standaard", [exprAt(line, 0.5, 0), exprAt(line, -1, 0), exprAt(line, 3, 0), exprAt(undefined, 1, 64)], [6, 0, 12, 64]);
check("exprAt: twee punten op dezelfde plek (sprong) neemt de tweede", exprAt([{ at: 0, v: 0 }, { at: 1, v: 0 }, { at: 1, v: 5 }], 1, 0), 0);
check(
  "cleanExpr: binnen de noot, op volgorde, in het bereik",
  cleanExpr("press", [{ at: 2, v: 50 }, { at: 0.5, v: 200 }, { at: -1, v: 3 }, { at: 0.25, v: 10.004 }], 1),
  [{ at: 0.25, v: 10 }, { at: 0.5, v: 127 }],
);
check("cleanExpr: bend begrensd op 48, leeg wordt undefined", [cleanExpr("bend", [{ at: 0, v: -99 }], 1), cleanExpr("timbre", [], 1)], [[{ at: 0, v: -48 }], undefined]);
check("hasExpr", [hasExpr(undefined), hasExpr({}), hasExpr({ bend: [] }), hasExpr({ press: [{ at: 0, v: 1 }] })], [false, false, false, true]);
check(
  "usesMpe: alleen met een klinkende noot met expressie",
  [usesMpe([clip([N("a", 60, 0, 1)])]), usesMpe([clip([N("a", 60, 0, 1, { mute: true, expr: { bend: [{ at: 0, v: 1 }] } })])]), usesMpe([clip([N("a", 60, 0, 1, { expr: { bend: [{ at: 0, v: 1 }] } })])])],
  [false, false, true],
);

// ---------------------------------------------------------------- configuratie
// RPN 6 = 15 op kanaal 1 (MPE-zone), dan RPN 0 = 48 op kanaal 2 (bend-bereik); alles net voor 0, op volgorde.
const cfg = mpeConfig();
check("mpeConfig: kanaal (in de soort), nummer, waarde", cfg.map((c) => [c[1], c[2], c[3]]), [[0, 101, 0], [0, 100, 6], [0, 6, 15], [16, 101, 0], [16, 100, 0], [16, 6, 48]]);
check("mpeConfig: voor 0 en oplopend", [cfg.every((c) => c[0] < 0), cfg.every((c, i) => i === 0 || c[0] > cfg[i - 1][0])], [true, true]);

// ---------------------------------------------------------------- kanalen
// A en B samen op 0: kanaal 1 en 2. C begint als A ophoudt: kanaal 1 is vrij, maar 3 is langer vrij (nooit gebruikt).
const bendA = { bend: [{ at: 0, v: 0 }, { at: 1, v: 2 }] };
const out = mpeOut([clip([N("a", 60, 0, 1, { expr: bendA }), N("b", 64, 0, 2), N("c", 67, 1, 1)])], map);
check("mpeOut: noten in seconden met hun kanaal", out.notes.map((n) => [n.pitch, n.start, n.length, n.ch]), [[60, 0, 0.5, 1], [64, 0, 1, 2], [67, 0.5, 0.5, 3]]);
// Zestien tegelijk: vijftien kanalen, de zestiende deelt met het kanaal dat het eerst vrijkomt (allemaal gelijk: 1).
const sixteen = mpeOut([clip(Array.from({ length: 16 }, (_, i) => N(`n${i}`, 40 + i, 0, 1)))], map);
check("mpeOut: meer dan vijftien tegelijk", [sixteen.notes.map((n) => n.ch).join(",")], [[...Array.from({ length: 15 }, (_, i) => i + 1), 1].join(",")]);

// ---------------------------------------------------------------- controllers
// Elke noot op zijn begin: bend (soort 1), druk (2) en CC 74 (0), met het kanaal in de soort.
const at0 = out.ccs.filter((c) => c[0] === 0);
check(
  "mpeOut: beginwaarden per noot",
  at0.map((c) => [c[1] & 15, c[1] >> 4, c[2], c[3]]),
  [[1, 1, 0, 8192], [2, 1, 0, 0], [0, 1, 74, 64], [1, 2, 0, 8192], [2, 2, 0, 0], [0, 2, 74, 64]],
);
// A buigt van 0 naar 2 halve tonen over een tel: 31 tussenstappen van 1/32 tel, elk een andere waarde.
const bendsA = out.ccs.filter((c) => c[0] > 0 && c[1] === (1 | (1 << 4)));
check("mpeOut: de lijn uitgeschreven", [bendsA.length, bendsA[0], bendsA[30]], [31, [0.015625, 17, 0, 8203], [0.484375, 17, 0, 8523]]);
check("mpeOut: config voorop, alles op tijd", [JSON.stringify(out.ccs.slice(0, 6)) === JSON.stringify(cfg), out.ccs.every((c, i) => i === 0 || c[0] >= out.ccs[i - 1][0])], [true, true]);
// Een vlakke lijn schrijft alleen de beginwaarde.
const flat = mpeOut([clip([N("a", 60, 0, 1, { expr: { press: [{ at: 0, v: 90 }, { at: 1, v: 90 }] } })])], map);
check("mpeOut: vlakke lijn", flat.ccs.filter((c) => (c[1] & 15) === 2).map((c) => [c[0], c[3]]), [[0, 90]]);

// ---------------------------------------------------------------- polyfone aftertouch
// Alleen druk hoeft geen MPE: die gaat als aftertouch per toets (soort 4, nummer de toets) op het kanaal van het spoor.
const pressOnly = [clip([N("a", 60, 0, 1, { expr: { press: [{ at: 0, v: 50 }] } })])];
check("usesMpe en usesPress met alleen druk", [usesMpe(pressOnly), usesPress(pressOnly), usesPress([clip([N("a", 60, 0, 1, { mute: true, expr: { press: [{ at: 0, v: 50 }] } })])])], [false, true, false]);
check("usesMpe met timbre", usesMpe([clip([N("a", 60, 0, 1, { expr: { timbre: [{ at: 0, v: 50 }] } })])]), true);
// Vlak 40 tot tel 1/4, dan recht naar 80 op tel 1/2 (5 per stap van 1/32 tel), dan vlak.
check("pressSteps: beginwaarde, dan alleen waar hij verandert", pressSteps([{ at: 0, v: 40 }, { at: 0.25, v: 40 }, { at: 0.5, v: 80 }], 1), [
  [0, 40], [0.28125, 45], [0.3125, 50], [0.34375, 55], [0.375, 60], [0.40625, 65], [0.4375, 70], [0.46875, 75], [0.5, 80],
]);
check("pressSteps zonder druk", pressSteps(undefined, 1), []);
// Blok op maat 0: noot 62 op tel 1 (0,5 s). Blok op maat 1 (2 s): noot 64 op tel 0. Gedempt en zonder druk: niets.
const po = polyOut(
  [
    clip([N("a", 62, 1, 1, { expr: { press: [{ at: 0, v: 40 }, { at: 0.5, v: 40 }] } }), N("b", 65, 0, 1, { mute: true, expr: { press: [{ at: 0, v: 9 }] } }), N("c", 67, 0, 1)]),
    { id: "k2", start: 1, bars: 1, notes: [N("d", 64, 0, 1, { expr: { press: [{ at: 0, v: 10 }] } })] },
  ],
  map,
);
check("polyOut: per noot op zijn toets, in seconden", po, [[0.5, 4, 62, 40], [2, 4, 64, 10]]);

if (failures) {
  console.log(`\n${failures} controle(s) mislukt.`);
  process.exit(1);
}
console.log("mpe: alle controles kloppen.");
