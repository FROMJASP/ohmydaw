// Controles voor MIDI opnemen en invoeren (stap 5 van docs/pianoroll.md, deel a). Draait in `pnpm verify:theory`.
// De verwachte waarden zijn met de hand uitgerekend, niet overgetypt uit de code.

import { recordedClip, type MidiClip, type Note } from "../src/lib/midi";
import { captureRange, cleanTyping, lapClip, mergeRecorded, mpeExpr, pickLap, mergeTarget, recordedCcs, recordedWithCc, stepBack, stepInsert, typingControl, typingPitch, TYPING_DEFAULT } from "../src/lib/midiRecord";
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
const N = (pitch: number, start: number, length = 1, vel = 100): Note => ({ id: `n${pitch}-${start}`, pitch, start, length, vel });
const pos = (l: Note[]) => l.map((n) => [n.pitch, Math.round(n.start * 1e6) / 1e6, n.length]);

// Musical typing: A is C4 (60), W de Cis, K de C erboven, ' de F erboven (60 + 17 = 77).
check("A is C", typingPitch("KeyA", TYPING_DEFAULT), 60);
check("W is Cis", typingPitch("KeyW", TYPING_DEFAULT), 61);
check("K is de C erboven", typingPitch("KeyK", TYPING_DEFAULT), 72);
check("quote", typingPitch("Quote", TYPING_DEFAULT), 77);
check("geen pianotoets", typingPitch("KeyQ", TYPING_DEFAULT), null);
check("X octaaf omhoog", typingControl("KeyX", TYPING_DEFAULT), { base: 72, vel: 100 });
check("Z octaaf omlaag", typingControl("KeyZ", TYPING_DEFAULT), { base: 48, vel: 100 });
check("niet onder C-1", typingControl("KeyZ", { base: 0, vel: 100 }), { base: 0, vel: 100 });
check("niet boven C8", typingControl("KeyX", { base: 108, vel: 100 }), { base: 108, vel: 100 });
check("C zachter", typingControl("KeyC", TYPING_DEFAULT), { base: 60, vel: 80 });
check("V harder tot 127", typingControl("KeyV", { base: 60, vel: 120 }), { base: 60, vel: 127 });
check("niet onder 1", typingControl("KeyC", { base: 60, vel: 15 }), { base: 60, vel: 1 });
check("van 1 naar 20", typingControl("KeyV", { base: 60, vel: 1 }), { base: 60, vel: 20 });
// Een G (67) bovenin mag niet: 120 + 17 = 137 bestaat niet.
check("boven 127 niets", typingPitch("Quote", { base: 120, vel: 100 }), null);
check("netjes", cleanTyping({ base: 65, vel: 300 }), { base: 60, vel: 127 });
check("leeg", cleanTyping(undefined), TYPING_DEFAULT);

// Stapinvoer met achtsten (0,5 tel): C op 0, dan E en G als akkoord op de volgende stap, dan een rust, dan D.
let st = stepInsert([], 0, 0.5, 60, 90, false);
check("eerste stap", [pos(st.notes), st.at], [[[60, 0, 0.5]], 0.5]);
st = stepInsert(st.notes, st.at, 0.5, 64, 90, false);
st = stepInsert(st.notes, st.at, 0.5, 67, 90, true);
check("akkoord op dezelfde stap", [pos(st.notes), st.at], [[[60, 0, 0.5], [64, 0.5, 0.5], [67, 0.5, 0.5]], 1]);
st = { ...st, at: st.at + 0.5 }; // rust
st = stepInsert(st.notes, st.at, 0.5, 62, 90, false);
check("na een rust", [pos(st.notes).slice(-1), st.at], [[[62, 1.5, 0.5]], 2]);
// Terug: de D weg, plek op 1,5. Nog eens terug: niets op 1 (de rust), plek op 1.
let bk = stepBack(st.notes, st.at, 0.5);
check("terug", [pos(bk.notes).length, bk.at], [3, 1.5]);
bk = stepBack(bk.notes, bk.at, 0.5);
check("terug over de rust", [pos(bk.notes).length, bk.at], [3, 1]);
bk = stepBack(bk.notes, bk.at, 0.5);
check("terug: het akkoord weg", [pos(bk.notes), bk.at], [[[60, 0, 0.5]], 0.5]);
check("dezelfde toon niet dubbel", stepInsert([N(60, 0, 0.5)], 0, 0.5, 60, 80, false).notes.length, 1);

// Samenvoegen in 4/4: een blok op maat 2 tot 4 met een noot op tel 1; een opname op maat 3 tot 5 met een noot op tel 0.
const map = timeMap({ bpm: 120 });
const target: MidiClip = { id: "t", start: 2, bars: 2, notes: [N(60, 1)] };
const rec: MidiClip = { id: "r", start: 3, bars: 2, notes: [N(64, 0)] };
const m1 = mergeRecorded(target, rec, map);
// De opname begint een maat (4 tellen) na het blok: de E op tel 4. Het blok groeit tot maat 5.
check("samen: noten", pos(m1.notes), [[60, 1, 1], [64, 4, 1]]);
check("samen: blok", [m1.id, m1.start, m1.bars], ["t", 2, 3]);
// Een opname die eerder begint (maat 1): het blok groeit naar voren, de oude noot schuift 4 tellen op.
const m2 = mergeRecorded(target, { id: "r", start: 1, bars: 1.5, notes: [N(67, 2)] }, map);
check("naar voren: noten", pos(m2.notes), [[67, 2, 1], [60, 5, 1]]);
check("naar voren: blok", [m2.start, m2.bars, m2.offset], [1, 3, undefined]);
// Met een offset van een halve maat (2 tellen inhoud ervoor): die wordt eerst opgemaakt.
const m3 = mergeRecorded({ ...target, offset: 0.5 }, { id: "r", start: 1.5, bars: 1, notes: [N(67, 0)] }, map);
check("naar voren met offset: noten", pos(m3.notes), [[67, 0, 1], [60, 1, 1]]);
check("naar voren met offset: blok", [m3.start, m3.bars, m3.offset], [1.5, 2.5, undefined]);
// In 3/4 (een maat is 3 tellen): opname een maat later, noot op tel 0 van de opname -> tel 3.
const map34 = timeMap({ bpm: 120, meters: [{ bar: 0, num: 3, den: 4 }] });
check("samen in 3/4", pos(mergeRecorded(target, rec, map34).notes), [[60, 1, 1], [64, 3, 1]]);
// Het doel: het eerste MIDI-blok dat de opname raakt; een blok dat net ophoudt waar de opname begint niet.
const list = [{ id: "a", start: 0, bars: 3, midi: true }, { id: "b", start: 3, bars: 2, midi: false }, { id: "c", start: 4, bars: 2, midi: true }];
check("doel", mergeTarget(list, rec, (c) => c.midi)?.id, "c");
check("geen doel", mergeTarget(list, { ...rec, start: 6, bars: 1 }, (c) => c.midi), undefined);

// Takes per lusronde (stap 5b). Lus van maat 2 tot 3; ronde 0 een C op tel 0, ronde 1 een E op tel 2, ronde 2 niets.
const R = (pitch: number, start: number, lap: number) => ({ start, length: 0.25, pitch, vel: 90, lap });
const lc = lapClip([R(60, 2, 0), R(64, 2.5, 1)], 2, 3)!;
check("rondes: per ronde", lc.laps!.map(pos), [[[60, 0, 1]], [[64, 2, 1]]]);
check("rondes: de laatste klinkt", [pos(lc.notes), lc.lap, lc.start, lc.bars], [[[64, 2, 1]], 1, 2, 1]);
check("één ronde: geen rondes", lapClip([R(60, 2, 0)], 2, 3)!.laps, undefined);
check("geen noten", lapClip([], 2, 3), null);
check("ronde 1 kiezen", pos(pickLap(lc, 0).notes), [[60, 0, 1]]);
check("alle samen", pos(pickLap(lc, -1).notes), [[60, 0, 1], [64, 2, 1]]);
// Een wijziging in de klinkende ronde blijft bewaard als je wisselt en terugkomt.
const edited = { ...lc, notes: [N(65, 2)] };
check("wijziging blijft", pos(pickLap(pickLap(edited, 0), 1).notes), [[65, 2, 1]]);
check("zelfde ronde: niets", pickLap(lc, 1) === lc, true);
// Capture MIDI: zonder lus van de maat van de eerste noot, met lus de lus.
check("capture zonder lus", captureRange([R(60, 3.4, 0), R(62, 5.1, 0)], null), { from: 3, to: null });
check("capture in een lus", captureRange([R(60, 1.5, 0)], { from: 1, to: 2 }), { from: 1, to: 2 });
check("capture leeg", captureRange([], null), null);

// Controllers opnemen (MIDI-lijst 2, punt 2). Opname vanaf maat 1: modwiel op 1,25 en 1,5, bend op 1,5, aftertouch, en
// CC 120 (geen baan) valt weg.
const C = (at: number, kind: number, num: number, v: number, lap = 0) => ({ at, kind, num, v, lap });
const ccs = [C(1.25, 0, 1, 40), C(1.5, 0, 1, 90), C(1.5, 1, 0, 12288), C(1.75, 2, 0, 60), C(1.8, 0, 120, 0)];
check("banen in tellen vanaf het begin", recordedCcs(ccs, 1, 2), { cc1: [{ at: 1, v: 40 }, { at: 2, v: 90 }], bend: [{ at: 2, v: 12288 }], pressure: [{ at: 3, v: 60 }] });
const wc = recordedWithCc([{ start: 1, length: 0.25, pitch: 60, vel: 90 }], ccs, 1)!;
check("blok met noten en controllers", [wc.start, wc.bars, wc.notes.length, Object.keys(wc.cc!)], [1, 1, 1, ["cc1", "bend", "pressure"]]);
// Alleen controllers: ook een blok; een controller na de laatste noot maakt het blok langer.
check("alleen controllers", [recordedWithCc([], [C(3.5, 0, 1, 10)], 3)?.bars, recordedWithCc([], [], 3)], [1, null]);
check("controller na de noten telt mee", recordedWithCc([{ start: 1, length: 0.25, pitch: 60, vel: 90 }], [C(2.5, 0, 1, 10)], 1)!.bars, 2);
// Merge: de opgenomen baan vervangt die van het blok over de lengte van de opname, de rest blijft.
const tgt: MidiClip = { id: "t", start: 0, bars: 4, notes: [], cc: { cc1: [{ at: 0, v: 1 }, { at: 5, v: 2 }, { at: 12, v: 3 }], cc7: [{ at: 0, v: 100 }] } };
const mr = mergeRecorded(tgt, { id: "r", start: 1, bars: 1, notes: [], cc: { cc1: [{ at: 2, v: 99 }] } }, timeMap({ bpm: 120 }));
check("merge: baan vervangen binnen de opname", mr.cc, { cc1: [{ at: 0, v: 1 }, { at: 6, v: 99 }, { at: 12, v: 3 }], cc7: [{ at: 0, v: 100 }] });
// Takes per ronde: controllers per ronde, de laatste klinkt, kiezen wisselt ze mee, alle samen voegt ze samen.
const lcc = lapClip([R(60, 2, 0), R(64, 2.5, 1)], 2, 3, [C(2, 0, 1, 10, 0), C(2.5, 0, 1, 20, 1)])!;
check("rondes: controllers per ronde", [lcc.lapCc, lcc.cc], [[{ cc1: [{ at: 0, v: 10 }] }, { cc1: [{ at: 2, v: 20 }] }], { cc1: [{ at: 2, v: 20 }] }]);
check("rondes: kiezen wisselt de controllers", pickLap(lcc, 0).cc, { cc1: [{ at: 0, v: 10 }] });
check("rondes: alle samen", pickLap(lcc, -1).cc, { cc1: [{ at: 0, v: 10 }, { at: 2, v: 20 }] });
// Een ronde met alleen controllers telt ook als ronde.
check("ronde met alleen controllers", lapClip([R(60, 2, 0)], 2, 3, [C(2.25, 0, 1, 5, 1)])!.laps!.length, 2);

// MPE-invoer (MIDI-lijst 2, punt 3). Noot 60 op kanaal 1 van maat 1 tot 1,5 (2 tellen), noot 64 op kanaal 2 van 1,25 tot
// 1,5 (1 tel). Bend 12288 is +24 halve tonen bij een bereik van 48, 8192 is 0.
const M = (at: number, kind: number, num: number, v: number, ch: number) => ({ at, kind, num, v, lap: 0, ch });
const mn = [{ start: 1, length: 0.5, pitch: 60, vel: 90, lap: 0, ch: 1 }, { start: 1.25, length: 0.25, pitch: 64, vel: 80, lap: 0, ch: 2 }];
const mc = [M(1, 1, 0, 12288, 1), M(1.1, 0, 1, 50, 0), M(1.25, 1, 0, 8192, 1), M(1.25, 2, 0, 70, 2), M(1.375, 0, 74, 100, 2), M(1.3, 0, 64, 127, 1), M(1.75, 1, 0, 0, 1)];
const mx = mpeExpr(mn, mc);
check("mpe: bend van kanaal 1 op de eerste noot", mx.notes[0].expr, { bend: [{ at: 0, v: 24 }, { at: 1, v: 0 }] });
check("mpe: druk en timbre van kanaal 2 op de tweede noot", mx.notes[1].expr, { press: [{ at: 0, v: 70 }], timbre: [{ at: 0.5, v: 100 }] });
// Het modwiel (master) en sustain blijven banen; de bend na het loslaten valt weg.
check("mpe: de rest blijft een baan", mx.ccs.map((c) => [c.kind, c.num, c.ch]), [[0, 1, 0], [0, 64, 1]]);
// Eén kanaal: geen MPE, alles blijft.
const one = mpeExpr([{ ...mn[0], ch: 0 }], [M(1, 1, 0, 12288, 0)]);
check("mpe: één kanaal blijft zoals het was", [one.notes[0].expr, one.ccs.length], [undefined, 1]);
// Het blok houdt de lijnen; een noot die net voor het blok begon houdt zijn laatste waarde op het begin.
const mclip = recordedWithCc(mx.notes, mx.ccs, 1)!;
check("mpe: het blok houdt de lijnen", mclip.notes.map((n) => n.expr), [{ bend: [{ at: 0, v: 24 }, { at: 1, v: 0 }] }, { press: [{ at: 0, v: 70 }], timbre: [{ at: 0.5, v: 100 }] }]);
const early = recordedClip([{ start: 0.99, length: 0.5, pitch: 60, vel: 90, expr: { bend: [{ at: 0, v: 3 }, { at: 0.02, v: 5 }, { at: 1, v: 7 }] } }], 1)!;
check("mpe: vroege noot schuift zijn lijn", early.notes[0].expr!.bend!.map((p) => [Math.round(p.at * 100) / 100, p.v]), [[0, 5], [0.96, 7]]);

// Polyfone aftertouch (soort 4, nummer de toets) op één kanaal: de druklijn van de noot op die toets, in tellen vanaf zijn
// begin; na het loslaten valt hij weg, de rest blijft een baan.
const pn = [{ start: 1, length: 0.5, pitch: 60, vel: 90, lap: 0, ch: 0 }, { start: 1, length: 0.5, pitch: 64, vel: 90, lap: 0, ch: 0 }];
const px = mpeExpr(pn, [M(1, 4, 60, 50, 0), M(1.25, 4, 60, 90, 0), M(1.125, 4, 64, 20, 0), M(1.6, 4, 60, 30, 0), M(1.1, 0, 1, 50, 0)]);
check("aftertouch per toets: druk op de noot van die toets", px.notes.map((n) => n.expr), [{ press: [{ at: 0, v: 50 }, { at: 1, v: 90 }] }, { press: [{ at: 0.5, v: 20 }] }]);
check("aftertouch per toets: de rest blijft", px.ccs.map((c) => [c.kind, c.num]), [[0, 1]]);
// Een andere ronde of een ander kanaal telt niet.
check("aftertouch per toets: andere ronde", mpeExpr([pn[0]], [{ ...M(1, 4, 60, 50, 0), lap: 1 }]).notes[0].expr, undefined);

if (failures) {
  console.log(`\n${failures} controle(s) mislukt`);
  process.exit(1);
}
console.log("MIDI opnemen en invoeren: alles klopt");
