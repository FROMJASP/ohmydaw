// Controles voor controllers en aanslag in de piano roll (stap 3 van docs/pianoroll.md). Draait in
// `pnpm verify:theory`. De verwachte waarden zijn met de hand uitgerekend, niet overgetypt uit de code.

import { readSmf, writeSmf } from "../src/lib/smf";
import { addCc, withLane, ccInSeconds, cleanPoints, clipCcBeats, drawCc, isLane, laneCode, laneDefault, moveCc, removeCc, sustainNotes, thinCc, valueAt, velTool } from "../src/lib/midiCc";
import type { MidiClip, Note } from "../src/lib/midi";
import { timeMap } from "../src/lib/tempoMap";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}

check("banen", [isLane("cc1"), isLane("cc119"), isLane("cc120"), isLane("bend"), isLane("velocity")], [true, true, false, true, false]);
check("codes", [laneCode("cc64"), laneCode("bend"), laneCode("pressure"), laneCode("program")], [[0, 64], [1, 0], [2, 0], [3, 0]]);
check("standaard", [laneDefault("cc1"), laneDefault("cc7"), laneDefault("cc11"), laneDefault("bend")], [0, 100, 127, 8192]);
check("netjes", cleanPoints("cc1", [{ at: 2, v: 200 }, { at: 1, v: 10.4 }, { at: 2, v: 5 }]), [{ at: 1, v: 10 }, { at: 2, v: 5 }]);
check("pedaal glijdt nooit", cleanPoints("cc64", [{ at: 1, v: 127, ramp: true }]), [{ at: 1, v: 127 }]);

const pts = [{ at: 1, v: 0 }, { at: 3, v: 100, ramp: true }, { at: 4, v: 20 }];
// Voor het eerste punt geen waarde; tussen 1 en 3 glijdend: op 2 de helft van 100 = 50; op 3,5 nog 100; op 4 20.
check("waarde voor het eerste punt", valueAt(pts, 0.5), null);
check("halverwege glijden", valueAt(pts, 2), 50);
check("houden", valueAt(pts, 3.5), 100);
check("sprong", valueAt(pts, 4), 20);

// Blok van 2 maten (8 tellen) zonder offset: glijden van 0 naar 100 over 2 tellen, hooguit om de 1/2 tel
// (minStep 0,5): 4 stappen op 1,5 2 2,5 3 met 25 50 75 100; eerst het punt op 1 (0), dan 4 (20).
const clip: MidiClip = { id: "m", start: 0, bars: 2, notes: [], cc: { cc1: pts } };
check("glijden in stapjes", clipCcBeats(clip, "cc1", undefined, 0.5), [[1, 0], [1.5, 25], [2, 50], [2.5, 75], [3, 100], [4, 20]]);
// Geknipt blok (offset 0,5 maat = 2 tellen): de waarde op tel 2 (50) aan het begin, daarna vanaf het venster.
check("geknipt: de stand aan het begin", clipCcBeats({ ...clip, offset: 0.5, bars: 1 }, "cc1", undefined, 0.5), [[0, 50], [0.5, 75], [1, 100], [2, 20]]);

// In seconden op 120 BPM (een tel is 0,5 s), blok op maat 1 (2 s): punt op tel 1 is 2,5 s.
const map = timeMap({ bpm: 120, sections: [{ id: "a", name: "A", bars: [] }] } as never);
const ev = ccInSeconds([{ id: "m", start: 1, bars: 1, notes: [], cc: { cc64: [{ at: 1, v: 127 }, { at: 3, v: 0 }], bend: [{ at: 0, v: 8192 }] } }], map);
check("events in seconden", ev, [[2, 1, 0, 8192], [2.5, 0, 64, 127], [3.5, 0, 64, 0]]);

// Sustain: noot 0 tot 1 s, pedaal in op 0,5 en uit op 2: de noot klinkt tot 2. Een noot die na het loslaten
// eindigt (2,5 tot 3) blijft. Een noot die eindigt voordat het pedaal in gaat (0,1 tot 0,4) ook.
check("sustain", sustainNotes([{ start: 0, length: 1 }, { start: 2.5, length: 0.5 }, { start: 0.1, length: 0.3 }], [[0.5, 127], [2, 0]]), [{ start: 0, length: 2 }, { start: 2.5, length: 0.5 }, { start: 0.1, length: 0.3 }]);
check("sustain blijft in tot het eind", sustainNotes([{ start: 0, length: 1 }], [[0.5, 100]]), [{ start: 0, length: 1 }]);

check("punt erbij", addCc("cc1", pts, { at: 2, v: 30 }), [{ at: 1, v: 0 }, { at: 2, v: 30 }, { at: 3, v: 100, ramp: true }, { at: 4, v: 20 }]);
check("punt verschuift niet voorbij zijn buur", moveCc("cc1", pts, 0, 9, 300), [{ at: 2.9999, v: 127 }, pts[1], pts[2]]);
check("punten weg", removeCc("cc1", pts, [0, 2]), [{ at: 3, v: 100 }]);
// Lijn van tel 2 naar 0 (andersom getrokken) van 90 naar 10: het punt op 1 wordt vervangen door 0:10 en 2:90 glijdend.
check("lijn", drawCc("cc1", pts, 2, 0, { line: [90, 10] }), [{ at: 0, v: 10 }, { at: 2, v: 90, ramp: true }, { at: 3, v: 100, ramp: true }, { at: 4, v: 20 }]);
// Tweede lijn aansluitend op de eerste (tel 2, waarde 90): het glijdende punt op 2 blijft glijden.
check("lijn sluit aan", drawCc("cc1", [{ at: 0, v: 10 }, { at: 2, v: 90, ramp: true }], 2, 4, { line: [90, 0] }), [{ at: 0, v: 10 }, { at: 2, v: 90, ramp: true }, { at: 4, v: 0, ramp: true }]);
check("vrije hand op 1/4", drawCc("cc1", undefined, 0, 1, { free: [[0, 1], [0.1, 2], [0.26, 3], [0.6, 4]] }, 0.25), [{ at: 0, v: 2 }, { at: 0.25, v: 3 }, { at: 0.5, v: 4 }]);
check("uitdunnen", thinCc("cc1", [{ at: 0, v: 0 }, { at: 1, v: 10, ramp: true }, { at: 2, v: 20, ramp: true }, { at: 3, v: 20 }, { at: 4, v: 20 }]), [{ at: 0, v: 0 }, { at: 2, v: 20, ramp: true }, { at: 4, v: 20 }]);

const notes: Note[] = [
  { id: "a", pitch: 60, start: 0, length: 1, vel: 100 },
  { id: "b", pitch: 62, start: 1, length: 1, vel: 60 },
  { id: "c", pitch: 64, start: 2, length: 1, vel: 20 },
];
const vs = (ns: Note[]) => ns.map((n) => n.vel);
check("schalen 50%", vs(velTool(notes, new Set(), { kind: "scale", pct: 50 })), [50, 30, 10]);
check("erbij, begrensd", vs(velTool(notes, new Set(["a", "b"]), { kind: "add", d: 40 })), [127, 100, 20]);
// Ramp over de gekozen noten op volgorde van begin: 10, 70, 130 -> 127.
check("ramp", vs(velTool(notes, new Set(), { kind: "ramp", from: 10, to: 130 })), [10, 70, 127]);
// Comprimeren 50% rond het gemiddelde (60): 80, 60, 40.
check("comprimeren", vs(velTool(notes, new Set(), { kind: "compress", pct: 50 })), [80, 60, 40]);
check("willekeur met hetzelfde zaad is gelijk", vs(velTool(notes, new Set(), { kind: "random", amount: 10, seed: 7 })), vs(velTool(notes, new Set(), { kind: "random", amount: 10, seed: 7 })));
check("release velocity zetten", velTool(notes, new Set(["c"]), { kind: "set", v: 90 }, "rel")[2].rel, 90);

check("baan erbij", withLane({ cc1: [{ at: 0, v: 1 }] }, "bend", [{ at: 1, v: 9000 }]), { cc1: [{ at: 0, v: 1 }], bend: [{ at: 1, v: 9000 }] });
check("lege baan weg, geen banen", withLane({ cc1: [{ at: 0, v: 1 }] }, "cc1", []), undefined);

// .mid heen en terug: release velocity, sustain aan en uit, een bend en program change. Op tel 0 eerst het
// program, dan het pedaal, dan de noot; de banen komen terug in de volgorde waarin ze in het bestand staan.
const round = readSmf(
  writeSmf(
    { id: "m", start: 0, bars: 1, notes: [{ id: "a", pitch: 60, start: 0, length: 1, vel: 100, rel: 30 }], cc: { cc64: [{ at: 0, v: 127 }, { at: 2, v: 0 }], bend: [{ at: 1, v: 12000 }], program: [{ at: 0, v: 5 }] } },
    120,
  ),
).tracks[0];
check(".mid noten", round.notes, [{ pitch: 60, start: 0, length: 1, vel: 100, rel: 30 }]);
check(".mid controllers", round.cc, { program: [{ at: 0, v: 5 }], cc64: [{ at: 0, v: 127 }, { at: 2, v: 0 }], bend: [{ at: 1, v: 12000 }] });

// .mid heen en terug met aftertouch per toets (0xA0): vlak 40 tot tel 1/2, op tel 17/32 100.
const pressed = readSmf(
  writeSmf({ id: "m", start: 0, bars: 1, notes: [{ id: "a", pitch: 60, start: 0, length: 1, vel: 100, expr: { press: [{ at: 0, v: 40 }, { at: 0.5, v: 40 }, { at: 0.53125, v: 100 }] } }] }, 120),
).tracks[0];
check(".mid druk per noot", pressed.notes, [{ pitch: 60, start: 0, length: 1, vel: 100, expr: { press: [{ at: 0, v: 40 }, { at: 0.53125, v: 100 }] } }]);
check(".mid druk is geen baan", pressed.cc, undefined);

// Druk die in het bestand vóór de note-on staat (zelfde tick) hoort niet bij die noot; twee keer op één tick: de laatste.
const smfBytes = (events: number[]) => {
  const trk = [...events, 0x00, 0xff, 0x2f, 0x00];
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, ...u32(trk.length), ...trk]);
};
const order = readSmf(smfBytes([
  0x00, 0x90, 60, 100, 0x00, 0xa0, 60, 50,
  0x60, 0xa0, 60, 99, 0x00, 0x80, 60, 64, 0x00, 0x90, 60, 100, 0x00, 0xa0, 60, 20, 0x00, 0xa0, 60, 30,
  0x60, 0x80, 60, 64,
])).tracks[0];
check(".mid druk per noot op volgorde", order.notes, [
  { pitch: 60, start: 0, length: 1, vel: 100, expr: { press: [{ at: 0, v: 50 }] } },
  { pitch: 60, start: 1, length: 1, vel: 100, expr: { press: [{ at: 0, v: 30 }] } },
]);

if (failures) {
  console.log(`\n${failures} controle(s) mislukt`);
  process.exit(1);
}
console.log("controllers en aanslag: alles klopt");
