// Controles voor Session View (docs/sessionview.md). Draait in `pnpm verify:theory`. Met de hand (120 bpm, 4/4: 2 s per maat).

import { plainTime, type Region } from "../src/lib/regions";
import { ARRANGEMENT, bakeLaunches, captureScene, clipFromMidi, clipFromRegion, deleteScene, duplicateScene, emptySession, expandLaunches, firstFree, followTarget, insertScene, moveClip, nextBar, nextQuant, nowPlaying, playingAt, quantOf, type Session } from "../src/lib/sessionView";
import type { SongData } from "../src/lib/song";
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
const map = timeMap({ bpm: 120 });
const rt = plainTime(map);
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
let n = 0;
const id = () => `n${++n}`;
const R = (rid: string, start: number, length: number, offset = 0): Region => ({ id: rid, takeId: "t", start, offset, length, fadeIn: 0, fadeOut: 0 });

check("volgende maat spelend", [nextBar(2.3, true), nextBar(3, true)], [3, 4]);
check("volgende maat stil", [nextBar(2.3, false), nextBar(3, false)], [2, 3]);
// Een region van 3 s (1,5 maat) wordt een lus van 2 maten; een MIDI-blok van 0,75 maat een van 1.
check("clip audio", clipFromRegion("c", "x", R("r", 5, 3), rt).bars, 2);
check("clip midi", clipFromMidi("m", "y", { id: "k", start: 3, bars: 0.75, notes: [] }).bars, 1);
// Vakken: eerst vrij, dan een nieuwe scène.
check("nieuwe sessie: acht scènes", emptySession().scenes.map((x) => x.id).join(), "s1,s2,s3,s4,s5,s6,s7,s8");
const s = emptySession(1);
check("vrij vak", firstFree(s, "a", () => ({ id: "s2", name: "2" })), "s1");
s.slots.a = { s1: clipFromRegion("c1", "Loop", R("r", 0, 3, 1), rt) };
check("nieuwe scène", [firstFree(s, "a", () => ({ id: "s2", name: "2" })), s.scenes.length], ["s2", 2]);
s.slots.b = { s1: clipFromMidi("c2", "Keys", { id: "k", start: 0, bars: 1, notes: [{ id: "n", pitch: 60, start: 0, length: 1, vel: 100 }] }) };
// Een stuk met tijdlijn op a (region 0 tot 8) en b (MIDI-blok 0 tot 4).
const song = (): SongData => ({
  key: { tonic: "C", mode: "major" } as SongData["key"],
  sections: [{ id: "x", name: "X", bars: Array.from({ length: 16 }, () => ({ chord: "" })) }],
  tracks: [{ id: "a", name: "A", channel: 0, armed: false }, { id: "b", name: "B", channel: 1, armed: false }],
  regions: { a: [R("long", 0, 16)] },
  midiClips: { b: [{ id: "arr", start: 0, bars: 4, notes: [] }] },
  session: s,
});
// a start de lus op maat 2, b de MIDI-clip op 3 en stopt op 5; tot maat 7.
const d = bakeLaunches(song(), [{ track: "a", scene: "s1", at: 2 }, { track: "b", scene: "s1", at: 3 }, { track: "b", scene: null, at: 5 }], 7, rt, map, id);
const ra = d.regions!.a.map((r) => [r6(r.start), r6(r.offset), r6(r.length)]);
// Tijdlijn van a tot 2 (4 s), dan de lus (offset 1 s, 3 s lang) op 2 en 4, en op 6 ingekort tot 1 maat (2 s).
// Na `until` (7) gaat de tijdlijn gewoon door: het stuk van de lange region vanaf 14 s.
check("audio lus", ra, [[0, 0, 4], [2, 1, 3], [4, 1, 3], [6, 1, 2], [7, 14, 2]]);
const mb = d.midiClips!.b.map((c) => [r6(c.start), r6(c.bars)]);
check("midi: tijdlijn tot 3, clip op 3 en 4, stil vanaf 5", mb, [[0, 3], [3, 1], [4, 1]]);
check("origineel ongemoeid", song().regions!.a.length, 1);
// Terug naar de tijdlijn op 4: vanaf daar weer de tijdlijn.
const d2 = bakeLaunches(song(), [{ track: "a", scene: "s1", at: 2 }, { track: "a", scene: ARRANGEMENT, at: 4 }], 8, rt, map, id);
check("terug naar de tijdlijn", d2.regions!.a.map((r) => [r6(r.start), r6(r.offset), r6(r.length)]), [[0, 0, 4], [2, 1, 3], [4, 8, 8]]);
// Wat speelt er.
check("speelt", playingAt([{ track: "a", scene: "s1", at: 2 }, { track: "b", scene: null, at: 3 }, { track: "a", scene: ARRANGEMENT, at: 5 }], 3), { a: "s1", b: null });
check("niets", bakeLaunches(song(), [], 8, rt, map, id).regions!.a.length, 1);

// ---- Ronde 2 (6-12-2026): kwantisatie, launch modes, legato, follow actions, scènes.
check("kwantisatie spelend", [nextQuant(2.3, true, 1), nextQuant(2.3, true, 0.25), nextQuant(2.5, true, 0.25), nextQuant(2.3, true, 4)], [3, 2.5, 2.75, 4]);
check("kwantisatie stil", [nextQuant(2.3, false, 0.25), nextQuant(2.3, false, 1), nextQuant(5, false, 4)], [2.25, 2, 4]);
check("quantOf", [quantOf(undefined), quantOf({ scenes: [], slots: {}, quant: 2 }), quantOf({ scenes: [], slots: {}, quant: 2 }, { ...clipFromMidi("q", "q", { id: "k", start: 0, bars: 1, notes: [] }), quant: 0.25 })], [1, 2, 0.25]);
// s2 op a: "Two", 4 s uit het bestand vanaf 5 s (2 maten), legato.
s.slots.a.s2 = { ...clipFromRegion("c3", "Two", R("r2", 0, 4, 5), rt), legato: true };
const reg = (dd: SongData) => dd.regions!.a.map((r) => [r6(r.start), r6(r.offset), r6(r.length)]);
// Repeat (elke halve maat opnieuw) vanaf 2 tot 4: vier keer de eerste seconde van de lus.
check("repeat", reg(bakeLaunches(song(), [{ track: "a", scene: "s1", at: 2, every: 0.5 }], 4, rt, map, id)), [[0, 0, 4], [2, 1, 1], [2.5, 1, 1], [3, 1, 1], [3.5, 1, 1], [4, 8, 8]]);
// Legato: s1 start op 2, s2 op 3 neemt de plek over (1 maat in zijn lus van 2): op 3 vanaf 2 s in het stuk (offset 7),
// dan op 4 weer vanaf het begin (offset 5), tot 5.
check("legato", reg(bakeLaunches(song(), [{ track: "a", scene: "s1", at: 2 }, { track: "a", scene: "s2", at: 3 }], 5, rt, map, id)), [[0, 0, 4], [2, 1, 2], [3, 7, 2], [4, 5, 2], [5, 10, 6]]);
// Follow actions.
const f = (a: Session["slots"][string][string]["follow"]) => a;
check("follow next (rond)", followTarget(s, "a", "s2", f({ a: "next", b: "none", chance: 100 })!, 0.5), "s1");
check("follow prev (rond)", followTarget(s, "a", "s1", f({ a: "prev", b: "none", chance: 100 })!, 0.5), "s2");
check("follow first/last/again", ["first", "last", "again"].map((a) => followTarget(s, "a", "s2", { a: a as "first", b: "none", chance: 100 }, 0.1)), ["s1", "s2", "s2"]);
check("follow stop en none", [followTarget(s, "a", "s1", { a: "stop", b: "none", chance: 100 }, 0.1), followTarget(s, "a", "s1", { a: "none", b: "none", chance: 100 }, 0.1)], [null, undefined]);
check("follow kans 0 is B", followTarget(s, "a", "s1", { a: "stop", b: "next", chance: 0 }, 0), "s2");
check("follow kans 30: 0,2 is A, 0,5 is B", [followTarget(s, "a", "s1", { a: "stop", b: "next", chance: 30 }, 0.2), followTarget(s, "a", "s1", { a: "stop", b: "next", chance: 30 }, 0.5)], [null, "s2"]);
check("follow other", followTarget(s, "a", "s1", { a: "other", b: "none", chance: 100 }, 0.7), "s2");
check("follow jump", [followTarget(s, "a", "s2", { a: "jump", b: "none", chance: 100, jump: "s1" }, 0.1), followTarget(s, "a", "s2", { a: "jump", b: "none", chance: 100, jump: "weg" }, 0.1)], ["s1", undefined]);
// s1 (2 maten) gaat na zijn lengte naar s2; s2 stopt na 1 maat.
s.slots.a.s1.follow = { a: "next", b: "none", chance: 100 };
s.slots.a.s2.follow = { a: "stop", b: "none", chance: 100, bars: 1 };
check("follow uitgerold", expandLaunches(s, [{ track: "a", scene: "s1", at: 2 }], 10).map((l) => [l.scene, l.at, !!l.auto]), [["s1", 2, false], ["s2", 4, true], [null, 5, true]]);
check("follow tot een nieuwe start", expandLaunches(s, [{ track: "a", scene: "s1", at: 2 }, { track: "a", scene: "s1", at: 3 }], 10).map((l) => [l.scene, l.at]), [["s1", 2], ["s1", 3], ["s2", 5], [null, 6]]);
check("follow uit", expandLaunches({ ...s, follow: false }, [{ track: "a", scene: "s1", at: 2 }], 10).length, 1);
// De tijdlijn volgt de follow actions: s1 op 2 en 3, dan s2 (legato: in zijn lus op 4 vanaf 2 maten na s1-start = 0) op 4, stil vanaf 5.
check("follow gebakken", reg(bakeLaunches(song(), [{ track: "a", scene: "s1", at: 2 }], 6, rt, map, id)), [[0, 0, 4], [2, 1, 3], [4, 5, 2], [6, 12, 4]]);
check("wat speelt (voortgang)", nowPlaying(s, [{ track: "a", scene: "s1", at: 2 }], 3), { a: { scene: "s1", since: 2, phase: 0.5 } });
check("wat speelt na follow", nowPlaying(s, [{ track: "a", scene: "s1", at: 2 }], 4.5), { a: { scene: "s2", since: 4, phase: 0.25 } });
check("na stop door follow", nowPlaying(s, [{ track: "a", scene: "s1", at: 2 }], 5.5), { a: { scene: null, since: 5, phase: 0 } });
delete s.slots.a.s1.follow;
delete s.slots.a.s2.follow;
// Scènes.
const t: Session = { scenes: [{ id: "x", name: "1" }, { id: "y", name: "2" }], slots: { a: { x: clipFromMidi("m1", "A", { id: "k", start: 0, bars: 2, notes: [] }) } } };
check("scène invoegen", [insertScene(t, "x", "z").name, t.scenes.map((x) => x.id)], ["3", ["x", "z", "y"]]);
const dup = duplicateScene(t, "x", "d", id);
check("scène dupliceren", [dup?.name, t.scenes.map((x) => x.id), t.slots.a.d?.name, t.slots.a.d?.id !== "m1"], ["1 copy", ["x", "d", "z", "y"], "A", true]);
moveClip(t, { track: "a", scene: "d" }, { track: "b", scene: "y" }, false, id);
check("clip verplaatsen", [!!t.slots.a.d, t.slots.b.y.name], [false, "A"]);
moveClip(t, { track: "b", scene: "y" }, { track: "a", scene: "z" }, true, id);
check("clip kopiëren", [!!t.slots.b.y, t.slots.a.z.name, t.slots.a.z.id !== t.slots.b.y.id], [true, "A", true]);
const cap = captureScene(t, { a: "x", b: "y", c: null }, "y", "cap", id);
check("capture and insert", [cap.id, t.scenes.at(-1)!.id, t.slots.a.cap?.name, t.slots.b.cap?.name, Object.keys(t.slots.c ?? {}).length], ["cap", "cap", "A", "A", 0]);
deleteScene(t, "cap");
check("scène weg", [t.scenes.some((x) => x.id === "cap"), "cap" in t.slots.a], [false, false]);

if (failures) {
  console.log(`\n${failures} controle(s) mislukt (Session View).`);
  process.exit(1);
}
console.log("Session View: alle controles kloppen.");
