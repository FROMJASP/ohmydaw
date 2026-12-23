/**
 * Controle op de muziektheorie. Alles hier wordt vergeleken met een met de hand
 * ingetypte waarheid, niet met de code zelf: anders test je je eigen fout.
 *
 * Draaien met: pnpm verify:theory
 */

import { zoneAt } from "../src/components/studio/RegionClip";
import { clipZoneAt } from "../src/components/studio/DrumClip";
import { parseChord, analyzeChord, noteName, parseNote, chordTones, chordSpelling, Key, diatonicSymbols } from "../src/lib/theory";
import { fretboardNotes, cagedBoxes, stringRow, STRING_NAMES_TOP_DOWN, TUNING } from "../src/lib/caged";
import { voicingsFor, voicingNotes } from "../src/lib/chords";
import { keySignature } from "../src/lib/keyfacts";
import { triadShape, allTriadShapes, STRING_SETS_ORDER } from "../src/lib/fretboard";
import { TUNINGS, tuningById, noteToMidi, midiToFreq, centsBetween } from "../src/lib/tunings";
import { detectPitch } from "../src/lib/pitch";
import { encodeWav } from "../src/lib/wav";
import { moveTo, orderOf } from "../src/lib/trackOrder";
import { growToFit, keepParts, regionTime, plainTime, rateOf, MAX_RATE, setElastic, stretchTo, setPitch, elasticWarp } from "../src/lib/regions";
import { parseSemitones } from "../src/i18n/stretch";
import { TimeMap, constantMap, cleanTempos, cleanMeters } from "../src/lib/tempoMap";
import { resample } from "../src/lib/varispeed";
import { audibleNotes, notesInSeconds, splitMidiClip, quantize as quantizeNotes, barsFor, pitchName, isBlackKey, recordedClip } from "../src/lib/midi";
import { readSmf, writeSmf } from "../src/lib/smf";
import { cropRegion, clearClipsIn, clearRegionsIn, duplicateClips, duplicateClipsIn, duplicateRegions, duplicateRegionsIn } from "../src/lib/rangeEdit";
import { stepTime, hitsInRange, grooveHits, grooveSteps, GENRES, GROOVES, defaultKit, patternFor, splitClip, drumNotes, noteHits, padForNote, GM_NOTE } from "../src/lib/drums";
import { renderDrum, DRUM_SOUNDS } from "../src/lib/drumSynth";
import { crc32, zipStore } from "../src/lib/zip";
import { crossfade, setGain, place, split as splitRegion, trimStart, trimEnd, move as moveRegion, setFades, snap, fadeGainAt, regionsOf, regionEnd } from "../src/lib/regions";
import { comboOf, formatCombo, conflictOf, assign, removeKey, normalize, reservedFor, tapBpm, templateBindings, TEMPLATES, withNewTemplateKeys } from "../src/lib/hotkeys";
import { faderToDb, dbToFader, formatDb, formatPan } from "../src/lib/mixer";
import { formatBbt, formatMinSec, formatLength, compForTrack, compWithPicks, compWithoutTake } from "../src/lib/timeline";
import { renderPluck } from "../src/lib/pluckSynth";
import { mergeWorkspaces, cleanSync } from "../src/lib/workspaceClean";
import { diff as songDiff, apply as songApply, rebase as songRebase, validOps } from "../src/lib/songPatch";
import { placePoint, thinPoints, tidy, writeSegment, paramsOf } from "../src/lib/automation";
import { AutoWriter } from "../src/lib/autoWrite";
// MIDI learn en bedieningspanelen: eigen bestand, draait hier mee.
import "./verify-midilearn";
import { audibleOf, canKey, canSend, isAux, liveSends, parseSendKey, routedInserts, routedKeys, routedSends, routeOrder, sendKey, withNewAux } from "../src/lib/sends";

let failures = 0;

function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}

// --- 1. De hals, met de hand ingetypt ------------------------------------
// Standaardstemming, snaar 6 (laag) tot snaar 1 (hoog), fret 0 tot en met 12.
const NECK: Record<number, string[]> = {
  6: ["E", "F", "F#", "G", "G#", "A", "A#", "B", "C", "C#", "D", "D#", "E"],
  5: ["A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A"],
  4: ["D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B", "C", "C#", "D"],
  3: ["G", "G#", "A", "A#", "B", "C", "C#", "D", "D#", "E", "F", "F#", "G"],
  2: ["B", "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"],
  1: ["E", "F", "F#", "G", "G#", "A", "A#", "B", "C", "C#", "D", "D#", "E"],
};

const cMajor: Key = { tonic: "C", mode: "major" };
// Het diagram toont alleen de noten van de toonsoort; dezelfde filter hier.
const notes = fretboardNotes(cMajor).filter((n) => n.degree !== null);

for (const stringNo of [6, 5, 4, 3, 2, 1]) {
  for (let fret = 0; fret <= 12; fret++) {
    const expected = NECK[stringNo][fret];
    // De stemming is de bron voor de naam; alleen toonsoort-eigen noten komen
    // uit fretboardNotes, dus we rekenen hier zelf terug.
    const pc = (TUNING[6 - stringNo] + fret) % 12;
    check(`snaar ${stringNo} fret ${fret}`, noteName(pc), expected);
  }
}

// --- 2. Rijvolgorde in het diagram ---------------------------------------
// De hoge E hoort bovenaan; elke rij moet de open noot van zijn snaar tonen.
for (const stringNo of [1, 2, 3, 4, 5, 6]) {
  const row = stringRow(stringNo);
  check(`rij van snaar ${stringNo}`, STRING_NAMES_TOP_DOWN[row], NECK[stringNo][0]);
}
check("hoge E staat bovenaan", stringRow(1), 0);
check("lage E staat onderaan", stringRow(6), 5);

// --- 3. Alleen toonsoorteigen noten in het overzicht ----------------------
const inC = new Set(["C", "D", "E", "F", "G", "A", "B"]);
const strays = notes.filter((n) => !inC.has(n.name));
check("geen vreemde noten in C majeur", strays.map((s) => `${s.name}@${s.string}/${s.fret}`), []);

// Steekproef: de A-snaar in C majeur heeft C op 3, D op 5, E op 7, F op 8.
const aString = notes.filter((n) => n.string === 5 && n.fret <= 10);
check(
  "A-snaar in C majeur",
  aString.map((n) => `${n.fret}:${n.name}`),
  ["0:A", "2:B", "3:C", "5:D", "7:E", "8:F", "10:G"],
);

// --- 4. CAGED-posities ---------------------------------------------------
const caged = (tonic: string) =>
  cagedBoxes({ tonic, mode: "major" }).map((b) => `${b.shape}:${b.from}-${b.to}`);

check("CAGED in C", caged("C"), ["C:0-3", "A:3-6", "G:5-8", "E:8-11", "D:10-13"]);
check("CAGED in G", caged("G"), ["G:0-3", "E:3-6", "D:5-8", "C:7-10", "A:10-13"]);
check("CAGED in A", caged("A"), ["A:0-3", "G:2-5", "E:5-8", "D:7-10", "C:9-12"]);
check("CAGED in E", caged("E"), ["E:0-3", "D:2-5", "C:4-7", "A:7-10", "G:9-12"]);

// --- 5. Akkoordgrepen ----------------------------------------------------
function shapeOf(symbol: string, index = 0) {
  const chord = parseChord(symbol)!;
  const v = voicingsFor(chord)[index];
  return v.frets.map((f) => (f === null ? "x" : String(f))).join("-");
}

check("open C", shapeOf("C"), "x-3-2-0-1-0");
check("open G", shapeOf("G"), "3-2-0-0-0-3");
check("open D", shapeOf("D"), "x-x-0-2-3-2");
check("open Em", shapeOf("Em"), "0-2-2-0-0-0");
check("open Am", shapeOf("Am"), "x-0-2-2-1-0");
check("F als E-vorm", shapeOf("F"), "1-3-3-2-1-1");
check("Bdim", shapeOf("Bdim"), "x-2-3-4-3-x");

function tonesOf(symbol: string) {
  const chord = parseChord(symbol)!;
  return [...new Set(voicingNotes(voicingsFor(chord)[0]))].sort();
}
check("C bevat C E G", tonesOf("C"), ["C", "E", "G"]);
check("Am bevat A C E", tonesOf("Am"), ["A", "C", "E"]);
check("Bdim bevat B D F", tonesOf("Bdim"), ["B", "D", "F"]);

// --- 6. Triads -----------------------------------------------------------
const c = parseChord("C")!;
check("C triad 1-3 grondligging", triadShape(c, 0, "1-3")!.frets.join("-"), "5-5-3");
check("C triad 3-5 grondligging", triadShape(c, 0, "3-5")!.frets.join("-"), "3-2-0");
check("C triad 1-3 tweede omkering", triadShape(c, 2, "1-3")!.frets.join("-"), "0-1-0");
check("C triad noten", triadShape(c, 0, "1-3")!.notes, ["C", "E", "G"]);

// --- 7. Trapanalyse ------------------------------------------------------
const degree = (symbol: string, key: Key) => analyzeChord(parseChord(symbol)!, key).numeral;
check("G in C is V", degree("G", cMajor), "V");
check("Am in C is vi", degree("Am", cMajor), "vi");
check("Bdim in C is vii", degree("Bdim", cMajor), "vii°");
check("Bb in C is bVII", degree("Bb", cMajor), "bVII");
check("Em in G is vi", degree("Em", { tonic: "G", mode: "major" }), "vi");


// --- 8. Alle vierentwintig toonsoorten -----------------------------------
// Met de hand ingetypt: de zeven noten van elke toonsoort, met de spelling die
// musici gebruiken. Db majeur heeft Db en niet C#, D mineur heeft Bb en niet A#.
const SCALES: Record<string, string[]> = {
  "C major": ["C", "D", "E", "F", "G", "A", "B"],
  "G major": ["G", "A", "B", "C", "D", "E", "F#"],
  "D major": ["D", "E", "F#", "G", "A", "B", "C#"],
  "A major": ["A", "B", "C#", "D", "E", "F#", "G#"],
  "E major": ["E", "F#", "G#", "A", "B", "C#", "D#"],
  "B major": ["B", "C#", "D#", "E", "F#", "G#", "A#"],
  "F# major": ["F#", "G#", "A#", "B", "C#", "D#", "E#"],
  "Db major": ["Db", "Eb", "F", "Gb", "Ab", "Bb", "C"],
  "Ab major": ["Ab", "Bb", "C", "Db", "Eb", "F", "G"],
  "Eb major": ["Eb", "F", "G", "Ab", "Bb", "C", "D"],
  "Bb major": ["Bb", "C", "D", "Eb", "F", "G", "A"],
  "F major": ["F", "G", "A", "Bb", "C", "D", "E"],
  "A minor": ["A", "B", "C", "D", "E", "F", "G"],
  "E minor": ["E", "F#", "G", "A", "B", "C", "D"],
  "B minor": ["B", "C#", "D", "E", "F#", "G", "A"],
  "F# minor": ["F#", "G#", "A", "B", "C#", "D", "E"],
  "C# minor": ["C#", "D#", "E", "F#", "G#", "A", "B"],
  "D minor": ["D", "E", "F", "G", "A", "Bb", "C"],
  "G minor": ["G", "A", "Bb", "C", "D", "Eb", "F"],
  "C minor": ["C", "D", "Eb", "F", "G", "Ab", "Bb"],
  "F minor": ["F", "G", "Ab", "Bb", "C", "Db", "Eb"],
  "Bb minor": ["Bb", "C", "Db", "Eb", "F", "Gb", "Ab"],
  "Eb minor": ["Eb", "F", "Gb", "Ab", "Bb", "Cb", "Db"],
  "Ab minor": ["Ab", "Bb", "Cb", "Db", "Eb", "Fb", "Gb"],
};

const MAJOR_QUALITIES = ["", "m", "m", "", "", "m", "dim"];
const MINOR_QUALITIES = ["m", "dim", "", "m", "m", "", ""];

for (const [label, expected] of Object.entries(SCALES)) {
  const [tonic, modeWord] = label.split(" ");
  const key: Key = { tonic, mode: modeWord === "major" ? "major" : "minor" };

  // De noten van de toonsoort, op volgorde vanaf de grondtoon.
  const onNeck = fretboardNotes(key).filter((n) => n.degree !== null);
  const byDegree: string[] = [];
  for (let d = 1; d <= 7; d++) {
    const hit = onNeck.find((n) => n.degree === d);
    byDegree.push(hit ? hit.name : "?");
  }
  check(`toonladder ${label}`, byDegree, expected);

  // Elke toonsoort heeft precies zeven verschillende noten, en elke letter
  // hoort er precies één keer in te zitten.
  check(`${label} heeft zeven noten`, new Set(byDegree).size, 7);
  check(`${label} gebruikt elke letter eenmaal`, new Set(byDegree.map((n) => n[0])).size, 7);

  // De akkoordsoorten volgen een vaste rij.
  const wanted = key.mode === "major" ? MAJOR_QUALITIES : MINOR_QUALITIES;
  const built = wanted.map((q, i) => byDegree[i] + q);
  const analysed = built.map((symbol) => analyzeChord(parseChord(symbol)!, key).numeral.replace(/[0-9]/g, ""));
  const expectedNumerals =
    key.mode === "major"
      ? ["I", "ii", "iii", "IV", "V", "vi", "vii°"]
      : ["i", "ii°", "III", "iv", "v", "VI", "VII"];
  check(`trappen in ${label}`, analysed, expectedNumerals);

  // Vijf CAGED-vormen, elk vier frets breed, oplopend en in de vaste keten.
  const boxes = cagedBoxes(key);
  check(`${label}: vijf vormen`, boxes.length, 5);
  check(
    `${label}: elke vorm vier frets`,
    boxes.map((b) => b.to - b.from),
    [3, 3, 3, 3, 3],
  );
  const order = boxes.map((b) => b.shape).join("");
  const chain = "CAGEDCAGED";
  check(`${label}: keten ${order} zit in CAGED`, chain.includes(order), true);
  check(
    `${label}: vormen lopen op`,
    boxes.every((b, i) => i === 0 || b.from >= boxes[i - 1].from),
    true,
  );

  // De grondtoon van elke vorm is echt de grondtoon van de toonsoort.
  for (const b of boxes) {
    const pc = (TUNING[6 - b.rootString] + b.rootFret) % 12;
    check(`${label}: wortel van ${b.shape}-vorm`, noteName(pc, key), expected[0]);
  }
}

// --- 9. Voortekens ------------------------------------------------------
// Aantal kruisen of mollen per toonsoort, uit de kwintencirkel.
const SIGNATURES: Record<string, string> = {
  "C major": "0", "G major": "1#", "D major": "2#", "A major": "3#", "E major": "4#",
  "B major": "5#", "F# major": "6#", "F major": "1b", "Bb major": "2b", "Eb major": "3b",
  "Ab major": "4b", "Db major": "5b",
  "A minor": "0", "E minor": "1#", "B minor": "2#", "F# minor": "3#", "C# minor": "4#",
  "D minor": "1b", "G minor": "2b", "C minor": "3b", "F minor": "4b", "Bb minor": "5b",
  "Eb minor": "6b", "Ab minor": "7b",
};

for (const [label, expected] of Object.entries(SIGNATURES)) {
  const [tonic, modeWord] = label.split(" ");
  const sig = keySignature({ tonic, mode: modeWord === "major" ? "major" : "minor" });
  const actual = sig.type === "none" ? "0" : `${sig.count}${sig.type === "sharps" ? "#" : "b"}`;
  check(`voortekens ${label}`, actual, expected);
}


// --- 10. Akkoordsoorten -------------------------------------------------
// Met de hand: welke noten zitten in elk akkoord. Vergeleken als toonhoogte-
// klassen, zodat Bb en A# hier hetzelfde tellen; de spelling toetsen we apart.
const pcs = (names: string[]) => names.map((n) => parseNote(n)!);
const tones = (symbol: string) => {
  const c = parseChord(symbol);
  return c ? chordTones(c) : null;
};
const CHORD_TONES: [string, string[]][] = [
  ["C", ["C", "E", "G"]],
  ["Cm", ["C", "Eb", "G"]],
  ["Cmin", ["C", "Eb", "G"]],
  ["C-", ["C", "Eb", "G"]],
  ["Cdim", ["C", "Eb", "Gb"]],
  ["C°", ["C", "Eb", "Gb"]],
  ["Caug", ["C", "E", "G#"]],
  ["C+", ["C", "E", "G#"]],
  ["Csus2", ["C", "D", "G"]],
  ["Csus4", ["C", "F", "G"]],
  ["Csus", ["C", "F", "G"]],
  ["C5", ["C", "G"]],
  ["C6", ["C", "E", "G", "A"]],
  ["Cm6", ["C", "Eb", "G", "A"]],
  ["C6/9", ["C", "E", "G", "A", "D"]],
  ["C7", ["C", "E", "G", "Bb"]],
  ["Cmaj7", ["C", "E", "G", "B"]],
  ["CM7", ["C", "E", "G", "B"]],
  ["CΔ7", ["C", "E", "G", "B"]],
  ["CMaj7", ["C", "E", "G", "B"]],
  ["Cm7", ["C", "Eb", "G", "Bb"]],
  ["Cmin7", ["C", "Eb", "G", "Bb"]],
  ["C-7", ["C", "Eb", "G", "Bb"]],
  ["Cm(maj7)", ["C", "Eb", "G", "B"]],
  ["CmM7", ["C", "Eb", "G", "B"]],
  ["Cm7b5", ["C", "Eb", "Gb", "Bb"]],
  ["Cø", ["C", "Eb", "Gb", "Bb"]],
  ["Cø7", ["C", "Eb", "Gb", "Bb"]],
  ["Cdim7", ["C", "Eb", "Gb", "A"]],
  ["C°7", ["C", "Eb", "Gb", "A"]],
  ["C7#5", ["C", "E", "G#", "Bb"]],
  ["Caug7", ["C", "E", "G#", "Bb"]],
  ["C7sus4", ["C", "F", "G", "Bb"]],
  ["Cadd9", ["C", "E", "G", "D"]],
  ["Cmadd9", ["C", "Eb", "G", "D"]],
  ["C9", ["C", "E", "G", "Bb", "D"]],
  ["Cmaj9", ["C", "E", "G", "B", "D"]],
  ["Cm9", ["C", "Eb", "G", "Bb", "D"]],
  ["C11", ["C", "E", "G", "Bb", "D", "F"]],
  ["C13", ["C", "E", "G", "Bb", "D", "A"]],
  ["C7b9", ["C", "E", "G", "Bb", "Db"]],
  ["C7#9", ["C", "E", "G", "Bb", "D#"]],
  // Echte liedjesakkoorden, andere grondtonen.
  ["AM7", ["A", "C#", "E", "G#"]],
  ["Am7", ["A", "C", "E", "G"]],
  ["F#m7b5", ["F#", "A", "C", "E"]],
  ["Bbmaj7", ["Bb", "D", "F", "A"]],
  ["Ebm", ["Eb", "Gb", "Bb"]],
  ["G7", ["G", "B", "D", "F"]],
  ["Dsus4", ["D", "G", "A"]],
  ["E7#9", ["E", "G#", "B", "D", "G"]],
  ["C/E", ["C", "E", "G"]],
  ["Am7/G", ["A", "C", "E", "G"]],
];
for (const [symbol, expected] of CHORD_TONES) {
  check(`noten van ${symbol}`, tones(symbol), pcs(expected));
}
check("bas van C/E", parseChord("C/E")!.bass, parseNote("E"));
check("bas van Am7/G", parseChord("Am7/G")!.bass, parseNote("G"));
check("6/9 is geen slash-akkoord", parseChord("C6/9")!.bass, null);
// Onbekend wordt niet geraden.
check("Cxyz bestaat niet", parseChord("Cxyz"), null);
check("H is geen noot hier", parseChord("H"), null);

// --- 11. Trappen van septiemakkoorden -----------------------------------
const aMinor: Key = { tonic: "A", mode: "minor" };
const deg = (symbol: string, key: Key) => {
  const d = analyzeChord(parseChord(symbol)!, key);
  return `${d.numeral}${d.diatonic ? "" : " (vreemd)"}`;
};
check("Cmaj7 in C", deg("Cmaj7", cMajor), "Imaj7");
check("Dm7 in C", deg("Dm7", cMajor), "ii7");
check("Em7 in C", deg("Em7", cMajor), "iii7");
check("Fmaj7 in C", deg("Fmaj7", cMajor), "IVmaj7");
check("G7 in C", deg("G7", cMajor), "V7");
check("Am7 in C", deg("Am7", cMajor), "vi7");
check("Bm7b5 in C", deg("Bm7b5", cMajor), "viiø7");
check("Gmaj7 in C is vreemd", deg("Gmaj7", cMajor), "Vmaj7 (vreemd)");
check("Bdim7 in C is vreemd", deg("Bdim7", cMajor), "vii°7 (vreemd)");
check("Csus4 in C", deg("Csus4", cMajor), "Isus4");
check("Cadd9 in C", deg("Cadd9", cMajor), "Iadd9");
check("Db in C", deg("Db", cMajor), "bII (vreemd)");
check("Eb in C", deg("Eb", cMajor), "bIII (vreemd)");
check("F#dim in C", deg("F#dim", cMajor), "#iv° (vreemd)");
check("Ab in C", deg("Ab", cMajor), "bVI (vreemd)");
check("Bb in C", deg("Bb", cMajor), "bVII (vreemd)");
check("E in A mineur", deg("E", aMinor), "V (vreemd)");
check("E7 in A mineur", deg("E7", aMinor), "V7 (vreemd)");
check("G#dim in A mineur", deg("G#dim", aMinor), "#vii° (vreemd)");
check("Am in A mineur", deg("Am", aMinor), "i");
check("Bm7b5 in A mineur", deg("Bm7b5", aMinor), "iiø7");

// --- 12. Septiemgrepen, met de hand -------------------------------------
check("open A7", shapeOf("A7"), "x-0-2-0-2-0");
check("open C7", shapeOf("C7"), "x-3-2-3-1-0");
check("open D7", shapeOf("D7"), "x-x-0-2-1-2");
check("open E7", shapeOf("E7"), "0-2-0-1-0-0");
check("open G7", shapeOf("G7"), "3-2-0-0-0-1");
check("open B7", shapeOf("B7"), "x-2-1-2-0-2");
check("open Cmaj7", shapeOf("Cmaj7"), "x-3-2-0-0-0");
check("open Fmaj7", shapeOf("Fmaj7"), "x-x-3-2-1-0");
check("open Am7", shapeOf("Am7"), "x-0-2-0-1-0");
check("open Dm7", shapeOf("Dm7"), "x-x-0-2-1-1");
check("Bm7b5", shapeOf("Bm7b5"), "x-2-3-2-3-x");
check("F#m7b5", shapeOf("F#m7b5"), "x-9-10-9-10-x");
check("Bdim7", shapeOf("Bdim7"), "x-2-3-1-3-x");
check("Gm7 barre", shapeOf("Gm7"), "3-5-3-3-3-3");
check("Bb7 barre", shapeOf("Bb7"), "6-8-6-7-6-6");
check("A#7 is dezelfde greep als Bb7", shapeOf("A#7"), "6-8-6-7-6-6");

// --- 13. Elke greep klinkt als zijn akkoord -----------------------------
// Over alle twaalf grondtonen en alle soorten met een eigen greep: wat je
// aanslaat moet precies de akkoordtonen zijn. Alleen de kwint mag ontbreken,
// zoals bij Gmaj7 3-x-4-4-3-x. Een drieklank-greep voor een groter akkoord moet
// als `partial` gemarkeerd staan.
const TUN = [40, 45, 50, 55, 59, 64];
for (let root = 0; root < 12; root++) {
  for (const kind of ["", "m", "dim", "7", "m7", "maj7", "m7b5", "dim7", "add9", "6", "9", "sus4"]) {
    const symbol = noteName(root) + kind;
    const chord = parseChord(symbol)!;
    const want = new Set(chordTones(chord));
    const fifth = (chord.root + (chord.intervals.find((i) => i === 6 || i === 7 || i === 8) ?? 7)) % 12;
    for (const v of voicingsFor(chord)) {
      const sounding = new Set(v.frets.flatMap((f, i) => (f === null ? [] : [(TUN[i] + f) % 12])));
      const label = `${symbol} ${v.frets.map((f) => (f === null ? "x" : f)).join("-")}`;
      check(`${label}: geen negatieve fret`, v.frets.every((f) => f === null || f >= 0), true);
      check(`${label}: grondtoon klinkt`, sounding.has(chord.root), true);
      const extra = [...sounding].filter((pc) => !want.has(pc));
      check(`${label}: geen vreemde noten`, extra.map((pc) => noteName(pc)), []);
      if (v.partial) continue;
      const missing = [...want].filter((pc) => !sounding.has(pc) && pc !== fifth);
      check(`${label}: niets wezenlijks mist`, missing.map((pc) => noteName(pc)), []);
    }
    // Een soort zonder eigen greep mag alleen drieklank-grepen geven, gemarkeerd.
    if (["add9", "6", "9"].includes(kind)) {
      check(`${symbol}: alleen gemarkeerde grepen`, voicingsFor(chord).every((v) => v.partial), true);
    }
  }
}


// --- 14. Spelling van akkoorden -----------------------------------------
const SPELLED: [string, string[]][] = [
  ["C", ["C", "E", "G"]],
  ["Eb", ["Eb", "G", "Bb"]],
  ["Db", ["Db", "F", "Ab"]],
  ["F#", ["F#", "A#", "C#"]],
  ["G#m", ["G#", "B", "D#"]],
  ["Bbm", ["Bb", "Db", "F"]],
  ["Ebmaj7", ["Eb", "G", "Bb", "D"]],
  ["F#m7b5", ["F#", "A", "C", "E"]],
  ["Bdim7", ["B", "D", "F", "Ab"]],
  ["Fdim7", ["F", "Ab", "Cb", "Ebb"]],
  ["C7#9", ["C", "E", "G", "Bb", "D#"]],
  ["C7b9", ["C", "E", "G", "Bb", "Db"]],
  ["Caug", ["C", "E", "G#"]],
  ["Cdim", ["C", "Eb", "Gb"]],
  ["Csus4", ["C", "F", "G"]],
  ["Dsus2", ["D", "E", "A"]],
  ["A6", ["A", "C#", "E", "F#"]],
  ["Cadd9", ["C", "E", "G", "D"]],
  ["E7", ["E", "G#", "B", "D"]],
  ["Ab7", ["Ab", "C", "Eb", "Gb"]],
];
for (const [symbol, expected] of SPELLED) {
  check(`spelling ${symbol}`, chordSpelling(parseChord(symbol)!), expected);
}


// --- 15. Stemmingen -----------------------------------------------------
// MIDI met de hand: C4 = 60, A4 = 69, E2 = 40, enzovoort.
const TUNING_MIDI: Record<string, number[]> = {
  standard: [40, 45, 50, 55, 59, 64],
  dropD: [38, 45, 50, 55, 59, 64],
  halfDown: [39, 44, 49, 54, 58, 63],
  dStandard: [38, 43, 48, 53, 57, 62],
  dropC: [36, 43, 48, 53, 57, 62],
  dadgad: [38, 45, 50, 55, 57, 62],
  openG: [38, 43, 50, 55, 59, 62],
  openD: [38, 45, 50, 54, 57, 62],
  openE: [40, 47, 52, 56, 59, 64],
  openC: [36, 43, 48, 55, 60, 64],
  bass4: [28, 33, 38, 43],
  bass5: [23, 28, 33, 38, 43],
  bassDropD: [26, 33, 38, 43],
  ukulele: [67, 60, 64, 69],
  ukuleleLowG: [55, 60, 64, 69],
};
check("elke stemming heeft een controle", TUNINGS.map((t) => t.id).sort(), Object.keys(TUNING_MIDI).sort());
for (const [id, midi] of Object.entries(TUNING_MIDI)) {
  check(`stemming ${id}`, tuningById(id).strings.map(noteToMidi), midi);
}
// De standaardstemming moet dezelfde zijn als de hals in de rest van de app.
check("stemapparaat en hals gelijk", tuningById("standard").strings.map(noteToMidi), TUNING);
// Frequenties uit een tabel (A4 = 440 Hz), op twee decimalen.
const HZ: [string, number][] = [
  ["E2", 82.41], ["A2", 110.0], ["D3", 146.83], ["G3", 196.0], ["B3", 246.94], ["E4", 329.63],
  ["E1", 41.2], ["B0", 30.87], ["C4", 261.63], ["G4", 392.0], ["A4", 440.0], ["Eb2", 77.78], ["D2", 73.42],
];
for (const [note, hz] of HZ) {
  check(`frequentie ${note}`, Math.round(midiToFreq(noteToMidi(note)!) * 100) / 100, hz);
}
check("A4 op 432", Math.round(midiToFreq(69, 432) * 100) / 100, 432);
check("Cb4 is B3", noteToMidi("Cb4"), 59);
check("B#3 is C4", noteToMidi("B#3"), 60);

// --- 16. Toonhoogte herkennen -------------------------------------------
// Nagemaakte snaar: grondtoon plus boventonen. Ook een geval waar de tweede
// boventoon sterker is dan de grondtoon, zoals bij een lage E vaak gebeurt.
function synth(freq: number, sr: number, n: number, partials: number[]): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    partials.forEach((amp, k) => (v += amp * Math.sin((2 * Math.PI * freq * (k + 1) * i) / sr + k)));
    out[i] = 0.3 * v;
  }
  return out;
}
const STRINGY = [1, 0.6, 0.4, 0.3, 0.2, 0.15, 0.1];
const STRONG_SECOND = [0.5, 1, 0.5, 0.3, 0.2];
for (const sr of [44100, 48000]) {
  for (const [note, minHz] of [["E2", 60], ["A2", 60], ["D3", 60], ["G3", 60], ["B3", 60], ["E4", 60], ["C2", 60], ["E1", 28], ["B0", 28], ["A4", 60]] as [string, number][]) {
    const f = midiToFreq(noteToMidi(note)!);
    for (const [label, partials] of [["snaar", STRINGY], ["sterke 2e", STRONG_SECOND]] as [string, number[]][]) {
      const size = minHz < 50 ? 8192 : 4096;
      const got = detectPitch(synth(f, sr, size, partials), sr, minHz);
      const err = got ? Math.abs(centsBetween(got.freq, f)) : 999;
      check(`${note} (${label}, ${sr} Hz) binnen 1 cent`, err < 1, true);
    }
    // Vijf cent te hoog moet ook als vijf cent te hoog gemeten worden.
    const sharp = f * Math.pow(2, 5 / 1200);
    const got = detectPitch(synth(sharp, sr, minHz < 50 ? 8192 : 4096, STRINGY), sr, minHz);
    check(`${note} +5 cent (${sr} Hz)`, got ? Math.round(centsBetween(got.freq, f)) : null, 5);
  }
}
check("stilte geeft niets", detectPitch(new Float32Array(4096), 48000), null);


// --- 17. De snaarklank zelf staat op toon ------------------------------
// Wat de app laat horen moet de noot zijn die er staat. Gemeten met dezelfde
// detector, een stukje na de aanslag. Ook hoge noten, want daar ging het mis.
for (const sr of [44100, 48000]) {
  for (const note of ["B0", "E2", "A2", "E4", "A4", "E5", "B5", "E6"]) {
    const f = midiToFreq(noteToMidi(note)!);
    const low = f < 50;
    const buf = renderPluck(f, sr).slice(Math.floor(sr * 0.1), Math.floor(sr * 0.1) + (low ? 8192 : 4096));
    const got = detectPitch(buf, sr, low ? 28 : 60, 2000);
    const err = got ? Math.round(centsBetween(got.freq, f) * 10) / 10 : null;
    check(`snaarklank ${note} (${sr} Hz) binnen 1 cent`, err !== null && Math.abs(err) < 1, true);
  }
}


// --- 18. Alle triad-posities over de hals -------------------------------
// Met de hand uitgerekend. Vorm "omkering:fret-fret-fret", laag naar hoog,
// gesorteerd op positie. Tot en met fret 15.
const along = (symbol: string, set: "1-3" | "2-4" | "3-5" | "4-6") =>
  allTriadShapes(parseChord(symbol)!, set).map((t) => `${t.inversion}:${t.frets.join("-")}`);
// C op G-B-E: G C E open, C E G op 5, E G C op 8, en G C E weer op 12.
check("C op snaren 1-3", along("C", "1-3"), ["2:0-1-0", "0:5-5-3", "1:9-8-8", "2:12-13-12"]);
// C op D-G-B: E G C, G C E, C E G, en E G C weer een octaaf hoger.
check("C op snaren 2-4", along("C", "2-4"), ["1:2-0-1", "2:5-5-5", "0:10-9-8", "1:14-12-13"]);
// Am op G-B-E: A C E, C E A, E A C, A C E.
check("Am op snaren 1-3", along("Am", "1-3"), ["0:2-1-0", "1:5-5-5", "2:9-10-8", "0:14-13-12"]);
// G op E-A-D: G B D vanaf fret 3, B D G op 7, D G B op 10. De lage open stand
// open stand bestaat hier niet: een losse E-snaar is geen G, B of D.
check("G op snaren 4-6", along("G", "4-6"), ["0:3-2-0", "1:7-5-5", "2:10-10-9", "0:15-14-12"]);

// En voor alle grondtonen en soorten: elke positie klinkt als de drieklank, in
// de juiste omkering, oplopend, binnen vijf frets en op de hals.
const STD = [40, 45, 50, 55, 59, 64];
const SET_IDX: Record<string, number[]> = { "4-6": [0, 1, 2], "3-5": [1, 2, 3], "2-4": [2, 3, 4], "1-3": [3, 4, 5] };
for (let root = 0; root < 12; root++) {
  for (const [kind, ivs] of [["", [0, 4, 7]], ["m", [0, 3, 7]], ["dim", [0, 3, 6]], ["aug", [0, 4, 8]]] as [string, number[]][]) {
    const chord = parseChord(noteName(root) + kind)!;
    for (const set of STRING_SETS_ORDER) {
      const shapes = allTriadShapes(chord, set);
      for (const t of shapes) {
        const pitches = t.frets.map((f, i) => STD[SET_IDX[set][i]] + f);
        const label = `${noteName(root)}${kind} ${set} ${t.frets.join("-")}`;
        const bass = (root + ivs[t.inversion]) % 12;
        check(`${label}: bas klopt bij omkering`, pitches[0] % 12, bass);
        check(`${label}: noten`, [...new Set(pitches.map((x) => x % 12))].sort((a, b) => a - b), ivs.map((i) => (root + i) % 12).sort((a, b) => a - b));
        check(`${label}: oplopend`, pitches[0] < pitches[1] && pitches[1] < pitches[2], true);
        check(`${label}: speelbaar`, Math.max(...t.frets) - Math.min(...t.frets) <= 4 && Math.max(...t.frets) <= 15, true);
      }
      // Elke omkering komt minstens een keer voor op elke set.
      check(`${noteName(root)}${kind} ${set}: alle drie omkeringen`, [...new Set(shapes.map((t) => t.inversion))].sort(), [0, 1, 2]);
    }
  }
}


// --- 19. Tijdlijn van de studio -----------------------------------------
// Met de hand: 4/4, 960 ticks per tel. Plek 0 is 1| 1| 000.
check("begin", formatBbt(0), "1| 1| 000");
check("maat 13", formatBbt(12), "13| 1| 000");
check("halverwege maat 3", formatBbt(2.5), "3| 3| 000");
check("een achtste na tel 2", formatBbt(1.375), "2| 2| 480");
check("geen 2| 4| 959 bij 3,0", formatBbt(3), "4| 1| 000");
// 92 bpm: een maat is 4 x 60/92 = 2,6087 s. 12 maten = 31,304 s.
check("12 maten op 92", formatMinSec(12, constantMap(92)), "0:31.304");
check("1 maat op 120", formatMinSec(1, constantMap(120)), "0:02.000");
check("30 maten op 120", formatMinSec(30, constantMap(120)), "1:00.000");
check("lengte 8 maten", formatLength(8), "8| 0| 000");
check("lengte anderhalve tel", formatLength(0.375), "0| 1| 480");
// Comp per spoor: een oude lijst voor het hele stuk wordt verdeeld over de
// sporen van de takes; een eigen lijst per spoor gaat voor.
{
  const mk = (id: string, trackId: string) => ({ id, trackId } as unknown as Parameters<typeof compForTrack>[1][number]);
  const takesT = [mk("a", ""), mk("b", "t2")];
  const song = { key: cMajor, sections: [], comp: { "0": "a", "1": "b", "2": "a" } };
  check("oude comp, spoor 1", compForTrack(song, takesT, "t1", "t1"), { "0": "a", "2": "a" });
  check("oude comp, spoor 2", compForTrack(song, takesT, "t2", "t1"), { "1": "b" });
  check("eigen comp gaat voor", compForTrack({ ...song, compByTrack: { t2: { "5": "b" } } }, takesT, "t2", "t1"), { "5": "b" });
}
// Kiezen per maat. Spoor t1 heeft take a (maat 0-3) en c (maat 2-5), spoor t2
// take b (maat 0-1). Uitgeschreven wat er na elke stap moet staan.
{
  const mk = (id: string, trackId: string, startBar: number, barCount: number) =>
    ({ id, trackId, startBar, barCount } as unknown as Parameters<typeof compForTrack>[1][number]);
  const takesP = [mk("a", "t1", 0, 4), mk("c", "t1", 2, 4), mk("b", "t2", 0, 2)];
  const tracksP = [{ id: "t1", name: "1", channel: 0, armed: false }, { id: "t2", name: "2", channel: 1, armed: false }];
  const song = { key: cMajor, sections: [], tracks: tracksP, comp: { "0": "a", "1": "b", "2": "a", "3": "a" } };
  const one = compWithPicks(song, takesP, [{ trackId: "t1", takeId: "c", from: 3, to: 7 }]);
  check("kiezen: alleen maten van de take", one.compByTrack, { t1: { "0": "a", "2": "a", "3": "c", "4": "c", "5": "c" }, t2: { "1": "b" } });
  check("kiezen: oude lijst schuift mee", one.comp, { "0": "a", "1": "b", "2": "a", "3": "c", "4": "c", "5": "c" });
  const back = compWithPicks({ ...song, ...one }, takesP, [{ trackId: "t1", takeId: "a", from: 4, to: 4 }]);
  check("kiezen: spoor 2 blijft staan", back.compByTrack.t2, { "1": "b" });
  check("kiezen: maat 4 buiten take a", back.compByTrack.t1["4"], "c");
  const gone = compWithoutTake({ ...song, ...one }, takesP, "c");
  check("weggooien: die maten zwijgen", gone.compByTrack, { t1: { "0": "a", "2": "a" }, t2: { "1": "b" } });
  check("weggooien: ook in de oude lijst", gone.comp, { "0": "a", "1": "b", "2": "a" });
}

// --- 20. Mengpaneel ------------------------------------------------------
// Met de hand: de fader staat op 0,78 bij 0 dB, bovenaan +12, onderaan niets.
check("fader 0 dB", faderToDb(0.78), 0);
check("fader bovenaan", faderToDb(1), 12);
check("fader onderaan", faderToDb(0), -Infinity);
check("fader halverwege -20 en -10", Math.round(faderToDb(0.475) * 1e9) / 1e9, -15);
check("0 dB op de fader", dbToFader(0), 0.78);
check("-10 dB op de fader", dbToFader(-10), 0.55);
check("-inf op de fader", dbToFader(-Infinity), 0);
check("heen en terug -7,5 dB", Math.round(dbToFader(-7.5) * 1e9) / 1e9, Math.round((0.55 + (2.5 / 7) * 0.15) * 1e9) / 1e9);
check("dB plus", formatDb(3), "+3.0");
check("dB nul", formatDb(0), "0.0");
check("dB min", formatDb(-12.46), "-12.5");
check("dB niets", formatDb(-Infinity), "-inf");
check("pan links", formatPan(-1), "<100");
check("pan rechts half", formatPan(0.5), "50>");
check("pan midden", formatPan(0), "0");

// --- 21. Diatonische akkoorden als symbool -------------------------------
// Met de hand uitgeschreven, inclusief de spelling van de toonsoort (E#dim in
// F# majeur, Cbmaj7 in Eb mineur) en de trappen zoals de app ze schrijft.
{
  const sym = (tonic: string, mode: "major" | "minor", sev = false) => diatonicSymbols({ tonic, mode }, sev).map((d) => d.symbol);
  const num = (tonic: string, mode: "major" | "minor", sev = false) => diatonicSymbols({ tonic, mode }, sev).map((d) => d.numeral);
  check("C majeur drieklanken", sym("C", "major"), ["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
  check("C majeur septiemen", sym("C", "major", true), ["Cmaj7", "Dm7", "Em7", "Fmaj7", "G7", "Am7", "Bm7b5"]);
  check("C majeur trappen", num("C", "major"), ["I", "ii", "iii", "IV", "V", "vi", "vii°"]);
  check("C majeur septiemtrappen", num("C", "major", true), ["Imaj7", "ii7", "iii7", "IVmaj7", "V7", "vi7", "viiø7"]);
  check("A mineur drieklanken", sym("A", "minor"), ["Am", "Bdim", "C", "Dm", "Em", "F", "G"]);
  check("A mineur septiemen", sym("A", "minor", true), ["Am7", "Bm7b5", "Cmaj7", "Dm7", "Em7", "Fmaj7", "G7"]);
  check("A mineur septiemtrappen", num("A", "minor", true), ["i7", "iiø7", "IIImaj7", "iv7", "v7", "VImaj7", "VII7"]);
  check("F# majeur drieklanken", sym("F#", "major"), ["F#", "G#m", "A#m", "B", "C#", "D#m", "E#dim"]);
  check("Eb majeur septiemen", sym("Eb", "major", true), ["Ebmaj7", "Fm7", "Gm7", "Abmaj7", "Bb7", "Cm7", "Dm7b5"]);
  check("Eb mineur septiemen", sym("Eb", "minor", true), ["Ebm7", "Fm7b5", "Gbmaj7", "Abm7", "Bbm7", "Cbmaj7", "Db7"]);
  check("F# mineur septiemen", sym("F#", "minor", true), ["F#m7", "G#m7b5", "Amaj7", "Bm7", "C#m7", "Dmaj7", "E7"]);
  check("Bb majeur drieklanken", sym("Bb", "major"), ["Bb", "Cm", "Dm", "Eb", "F", "Gm", "Adim"]);
}

// --- 22. Sneltoetsen en tap tempo ----------------------------------------
{
  const ev = (code: string, m: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }> = {}) =>
    ({ code, metaKey: !!m.meta, ctrlKey: !!m.ctrl, altKey: !!m.alt, shiftKey: !!m.shift });
  check("Cmd+Shift+Z op de Mac", comboOf(ev("KeyZ", { meta: true, shift: true }), true), "Mod+Shift+Z");
  check("Ctrl+Shift+Z op Windows", comboOf(ev("KeyZ", { ctrl: true, shift: true }), false), "Mod+Shift+Z");
  check("Ctrl op de Mac is eigen", comboOf(ev("ArrowUp", { ctrl: true }), true), "Ctrl+Up");
  check("Option-toets blijft de letter", comboOf(ev("KeyL", { alt: true }), true), "Alt+L");
  check("spatie", comboOf(ev("Space"), true), "Space");
  check("keypad 7", comboOf(ev("Numpad7"), false), "Num7");
  check("alleen Shift is niets", comboOf(ev("ShiftLeft", { shift: true }), true), null);
  check("Escape is niets", comboOf(ev("Escape"), true), null);
  check("toon op de Mac", formatCombo("Mod+Shift+Z", true), "⇧⌘Z");
  check("toon op Windows", formatCombo("Mod+Shift+Z", false), "Ctrl+Shift+Z");
  check("toon pijl", formatCombo("Mod+Up", true), "⌘↑");
  check("toon keypad plus", formatCombo("Num+", false), "Num+");
  check("A is voor akkoorden", reservedFor("A"), "typeChord");
  check("Shift+A is vrij", reservedFor("Shift+A"), null);
  const b = { play: ["Space"], loop: ["L"] };
  check("conflict gevonden", conflictOf(b, "L", "record"), "loop");
  check("geen conflict met zichzelf", conflictOf(b, "L", "loop"), null);
  check("toewijzen neemt over", assign(b, "record", "L"), { play: ["Space"], record: ["L"] });
  check("toewijzen vervangt", assign({ record: ["R", "F12"] }, "record", "F9"), { record: ["F9"] });
  check("toets erbij", assign({ clear: ["Delete"] }, "clear", "Backspace", "add"), { clear: ["Delete", "Backspace"] });
  check("erbij neemt het van een ander", assign({ clear: ["Delete"], undo: ["Mod+Z", "Backspace"] }, "clear", "Backspace", "add"), { clear: ["Delete", "Backspace"], undo: ["Mod+Z"] });
  check("weghalen", assign(b, "loop", null), { play: ["Space"] });
  check("één toets weghalen", removeKey({ clear: ["Delete", "Backspace"] }, "clear", "Delete"), { clear: ["Backspace"] });
  check("oude set wordt een lijst", normalize({ play: "Space", clear: ["Delete", "Delete"] }), { play: ["Space"], clear: ["Delete"] });
  check("Pro Tools op Windows", templateBindings("protools", false).taller, ["Mod+Up"]);
  check("Pro Tools op de Mac", templateBindings("protools", true).taller, ["Ctrl+Up"]);
  check("Voorkeuren onder Mod+,", templateBindings("logic", true).preferences, ["Mod+,"]);
  check("Backspace wist", templateBindings("makemusic", true).clear, ["Delete", "Backspace"]);
  check("Tab wisselt Edit en Mix", templateBindings("makemusic", true).toggleEditMix, ["Tab", "Mod+="]);
  // Geen template geeft twee commando's dezelfde toets.
  for (const [id, t] of Object.entries(TEMPLATES)) {
    const combos = Object.values(t.bindings).flat();
    check(`${id}: elke toets één keer`, new Set(combos).size, combos.length);
  }
  // Pro Tools met Commands Keyboard Focus: T zoomt in, R uit, B knipt, F fades.
  check("Pro Tools: T zoomt in", templateBindings("protools", true).zoomIn, ["Mod+]", "T"]);
  check("Pro Tools: R zoomt uit", templateBindings("protools", true).zoomOut, ["Mod+[", "R"]);
  check("Pro Tools: B knipt", templateBindings("protools", true).split, ["Mod+E", "B"]);
  // Een oude set krijgt nieuwe templatetoetsen, maar niets wat hij al anders gebruikt.
  check(
    "nieuwe templatetoetsen erbij",
    withNewTemplateKeys({ zoomIn: ["Mod+]"], play: ["R"] }, { zoomIn: ["Mod+]", "T"], zoomOut: ["Mod+[", "R"] }),
    { zoomIn: ["Mod+]", "T"], play: ["R"], zoomOut: ["Mod+["] },
  );
  // makemusic zelf laat A tot G vrij voor het typen van akkoorden.
  check("makemusic: A tot G vrij", Object.values(TEMPLATES.makemusic.bindings).flat().filter((c) => reservedFor(c)).length, 0);
  // Smart Tool op een region van 200 bij 80: de bovenband is 20 hoog (een kwart),
  // de hoeken 16 breed; de rest boven de helft van wat overblijft (20 + 30 = 50) is selecteren.
  check("zone: hoek linksboven is fade in", zoneAt(5, 5, 200, 80), "fadeIn");
  check("zone: hoek rechtsboven is fade out", zoneAt(195, 5, 200, 80), "fadeOut");
  check("zone: midden boven is volume", zoneAt(100, 5, 200, 80), "gain");
  check("zone: linkerrand is bijsnijden", zoneAt(3, 40, 200, 80), "trimStart");
  check("zone: rechterrand is bijsnijden", zoneAt(197, 40, 200, 80), "trimEnd");
  check("zone: bovenste helft is selecteren", zoneAt(100, 30, 200, 80), "select");
  check("zone: onderste helft is verplaatsen", zoneAt(100, 60, 200, 80), "move");
  check("zone: een lage region heeft toch een bovenband van 14", zoneAt(100, 10, 200, 30), "gain");
  // Drumblok van 200 bij 60: naambalk 13 hoog, daaronder de helft van 47 (tot 36,5) selecteren.
  check("drumblok: linkerrand is het begin", clipZoneAt(3, 30, 200, 60), "start");
  check("drumblok: rechterrand is de lengte", clipZoneAt(197, 30, 200, 60), "len");
  check("drumblok: naambalk verplaatst", clipZoneAt(100, 6, 200, 60), "move");
  check("drumblok: bovenste helft selecteert", clipZoneAt(100, 30, 200, 60), "select");
  check("drumblok: onderste helft verplaatst", clipZoneAt(100, 50, 200, 60), "move");
  // Tap tempo, met de hand uitgerekend: om de 500 ms is 120 bpm, om de 652 ms
  // is 60000/652 = 92,02 en dus 92; na een gat van drie seconden telt alleen
  // wat erna kwam.
  check("tap 120", tapBpm([0, 500, 1000, 1500]), 120);
  check("tap 92", tapBpm([0, 652, 1304, 1956]), 92);
  check("tap één tik", tapBpm([1000]), null);
  check("tap na een gat", tapBpm([0, 400, 3400, 4000, 4600]), 100);
  check("tap alleen de laatste acht", tapBpm([0, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000]), 120);
}

// --- 23. Regions: knippen, bijsnijden, verschuiven, fades ----------------
// Met de hand, op 120 bpm: een maat is 2 seconden.
{
  const T120 = plainTime(constantMap(120));
  const R = (id: string, start: number, offset: number, length: number, fadeIn = 0, fadeOut = 0) =>
    ({ id, takeId: "t", start, offset, length, fadeIn, fadeOut });
  const r = R("a", 2, 1, 4);
  check("eind van een region", regionEnd(r, T120), 4);
  check("knippen in het midden", splitRegion([r], "a", 3, T120, "b"), [R("a", 2, 1, 2), R("b", 3, 3, 2)]);
  check("knippen op de rand doet niets", splitRegion([r], "a", 2, T120, "b"), [r]);
  check("begin naar rechts", trimStart(r, 2.5, T120), R("a", 2.5, 2, 3));
  check("begin niet voor het bestand", trimStart(r, 1, T120), R("a", 1.5, 0, 5));
  check("eind niet voorbij het bestand", trimEnd(r, 5, T120, 6), R("a", 2, 1, 5));
  check("eind korter", trimEnd(r, 3, T120, 6), R("a", 2, 1, 2));
  check(
    "neerleggen knipt wat eronder ligt",
    place([R("A", 0, 0, 8)], R("B", 1, 0, 2), T120),
    [R("A", 0, 0, 2), R("B", 1, 0, 2), R("A-r2000", 2, 4, 4)],
  );
  check("neerleggen over alles heen", place([R("A", 1, 0, 2)], R("B", 0, 0, 8), T120), [R("B", 0, 0, 8)]);
  check("verschuiven", moveRegion([R("A", 0, 0, 2), R("B", 3, 0, 2)], "A", 3.5, T120), [R("B", 3, 0, 1), R("A", 3.5, 0, 2)]);
  check("fades te lang worden kleiner", setFades(r, 3, 3), R("a", 2, 1, 4, 2, 2));
  check("raster kwart", snap(1.37, 0.25, T120.map), 1.25);
  check("raster kwart omhoog", snap(1.38, 0.25, T120.map), 1.5);
  check("raster nooit negatief", snap(-0.2, 1, T120.map), 0);
  check("raster vrij", snap(1.37, 0, T120.map), 1.37);
  const f = R("f", 0, 0, 4, 1, 2);
  check("fade in halverwege", fadeGainAt(f, 0.5), 0.5);
  check("fade out halverwege", fadeGainAt(f, 3), 0.5);
  check("tussen de fades", fadeGainAt(f, 2), 1);
  // Uit een oud stuk: maat 0 en 1 uit take a horen bij elkaar, maat 3 los.
  const tk = { id: "a", trackId: "t1", startBar: 0, offsetMs: 100, bpm: 120, durationMs: 8000, barCount: 4 } as unknown as Parameters<typeof regionsOf>[1][number];
  const old = { key: cMajor, sections: [], bpm: 120, tracks: [{ id: "t1", name: "1", channel: 0, armed: false }], compByTrack: { t1: { "0": "a", "1": "a", "3": "a" } } };
  // Crossfades, op 120 bpm, bestanden van 10 seconden. A ligt op maat 0 tot 2,
  // B begint op maat 2. Een crossfade van 1 seconde: elk een halve seconde.
  const src = () => 10;
  const A = R("A", 0, 0, 4);
  const B = R("B", 2, 2, 4);
  check("crossfade, beide kanten", crossfade([A, B], "B", 1, T120, src), [R("A", 0, 0, 4.5, 0, 1), R("B", 1.75, 1.5, 4.5, 1, 0)]);
  // B begint vooraan zijn bestand: dan neemt A de hele seconde.
  const B0 = R("B", 2, 0, 4);
  check("crossfade, één kant", crossfade([A, B0], "B", 1, T120, src), [R("A", 0, 0, 5, 0, 1), R("B", 2, 0, 4, 1, 0)]);
  // Opnieuw zetten gaat uit van de naad, niet van de vorige crossfade.
  check("crossfade weer weg", crossfade(crossfade([A, B], "B", 1, T120, src), "B", 0, T120, src), [A, B]);
  check("crossfade zonder buur doet niets", crossfade([B], "B", 1, T120, src), [B]);
  check("volume", setGain(r, 3.04).gainDb, 3);
  check("volume begrensd", setGain(r, 20).gainDb, 12);
  check("volume nul is weg", setGain(r, 0).gainDb, undefined);
  check("regions uit de comp", regionsOf(old, [tk], "t1", "t1").map((x) => [x.start, x.offset, x.length]), [[0, 0.1, 4], [3, 6.1, 2]]);
}

// --- 24. Exporteren: WAV en zip ------------------------------------------
{
  // Met de hand: mono, 48 kHz, 16 bit, twee monsters 0,5 en -1. De kop is 44
  // bytes, de data 4 bytes. 0,5 x 32767 = 16383,5 wordt 16384 (0x4000), -1
  // wordt -32768 (0x8000).
  const src = { numberOfChannels: 1, sampleRate: 48000, length: 2, getChannelData: () => new Float32Array([0.5, -1]) };
  const w = encodeWav(src, 16, false);
  const ascii = (a: number, n: number) => String.fromCharCode(...w.slice(a, a + n));
  const dv = new DataView(w.buffer);
  check("wav: lengte", w.length, 48);
  check("wav: RIFF en WAVE", ascii(0, 4) + ascii(8, 4), "RIFFWAVE");
  check("wav: grootte na RIFF", dv.getUint32(4, true), 40);
  check("wav: bytes per seconde", dv.getUint32(28, true), 96000);
  check("wav: 16 bit", dv.getUint16(34, true), 16);
  check("wav: monsters", [dv.getInt16(44, true), dv.getInt16(46, true)], [16384, -32768]);
  const w24 = encodeWav(src, 24, false);
  check("wav 24: lengte", w24.length, 50);
  // 0,5 x 8388607 = 4194303,5 wordt 4194304 = 0x400000, klein-endiaans 00 00 40.
  check("wav 24: eerste monster", [...w24.slice(44, 47)], [0, 0, 0x40]);
  // De standaardcontrole van CRC-32: "123456789" geeft CBF43926.
  check("crc32", crc32(new TextEncoder().encode("123456789")).toString(16), "cbf43926");
  const z = zipStore([{ name: "a.txt", data: new TextEncoder().encode("hoi") }]);
  check("zip: begint met PK", [z[0], z[1], z[2], z[3]], [0x50, 0x4b, 3, 4]);
  // 30 + 5 (kop en naam) + 3 (data) + 46 + 5 (centraal) + 22 (eind) = 111.
  check("zip: lengte", z.length, 111);
}

// --- 25. Drumsequencer: waar de slagen vallen ----------------------------
// Met de hand, op 120 bpm: een maat is 2 s, een zestiende 0,125 s.
{
  const M120 = constantMap(120);
  check("stap 4 recht", stepTime(4, 0.125, 0.5, 16), 0.5);
  check("stap 1 recht", stepTime(1, 0.125, 0.5, 16), 0.125);
  // Swing 2/3 op zestienden: stap 1 ligt op 2/3 van een achtste = 0,1667 s.
  check("stap 1 met triolenswing", Math.round(stepTime(1, 0.125, 2 / 3, 16) * 1e6) / 1e6, 0.166667);
  check("stap 2 swingt niet op zestienden", stepTime(2, 0.125, 2 / 3, 16), 0.25);
  // Swing 2/3 op achtsten: stap 2 (de tweede achtste) ligt op 2/3 van een tel = 0,3333 s.
  check("achtsten-shuffle", Math.round(stepTime(2, 0.125, 2 / 3, 8) * 1e6) / 1e6, 0.333333);
  check("swing begrensd op 0,75", stepTime(1, 0.125, 0.9, 16), 0.1875);
  const pat = { id: "p", name: "p", steps: 16, swing: 0.5, swingOn: 16 as const, hits: { k: [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] } };
  const clip = { id: "c", patternId: "p", start: 2, bars: 2 };
  check("kick op 1 en 3, twee maten", hitsInRange([clip], [pat], 0, 10, 0, M120).map((h) => h.time), [4, 5, 6, 7]);
  check("vanaf maat 3, tijd vanaf maat 3", hitsInRange([clip], [pat], 3, 10, 3, M120).map((h) => h.time), [0, 1]);
  check("blok korter dan het patroon", hitsInRange([{ ...clip, bars: 0.5 }], [pat], 0, 10, 0, M120).map((h) => h.time), [4]);
  // Knippen: het rechterdeel speelt verder waar het patroon was, samen klinkt het als het geheel.
  const [l1, r1] = splitClip(clip, 2.25, "r", M120)!;
  check("knip: links tot 2,25", hitsInRange([l1], [pat], 0, 10, 0, M120).map((h) => h.time), [4]);
  check("knip: rechts vanaf 2,25 met fase", hitsInRange([r1], [pat], 0, 10, 0, M120).map((h) => h.time), [5, 6, 7]);
  check("knip: rechterdeel weet zijn fase", [r1.start, r1.bars, r1.offset], [2.25, 1.75, 0.25]);
  check("knip op de rand mag niet", splitClip(clip, 2, "x", M120), null);
  // Twee keer knippen: het middenstuk van 2,5 tot 3,5 heeft kicks op 2,5 en 3.
  const [, r2] = splitClip(r1, 2.5, "m", M120)!;
  const [mid] = splitClip(r2, 3.5, "e", M120)!;
  check("knip: middenstuk", hitsInRange([mid], [pat], 0, 10, 0, M120).map((h) => h.time), [5, 6]);
  check("groove rock: snare op 2 en 4", grooveHits("rock", defaultKit("P").pads).snare.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [4, 12]);
  check("groove house: kick op elke tel", grooveHits("house", defaultKit("P").pads).kick.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [0, 4, 8, 12]);
  check("groove shuffle swingt op achtsten", [GROOVES.shuffle.swingOn, Math.round(GROOVES.shuffle.swing * 1000)], [8, 667]);
  // Genres (Loop Starter van FL Studio, 9-12-2026): met de hand uitgeschreven, niet overgetypt uit drums.ts.
  {
    const kitPads = defaultKit("P").pads;
    const at = (row: number[]) => row.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    check("trap telt in halve tijd: clap op 3 van elke maat", at(grooveHits("trap", kitPads, grooveSteps("trap")).clap), [8, 24]);
    check("trap beslaat twee maten", grooveSteps("trap"), 32);
    check("house beslaat één maat", grooveSteps("house"), 16);
    check("drum & bass: snare op 2 en 4, ghost op de laatste zestiende", at(grooveHits("dnb", kitPads, 32).snare), [4, 12, 20, 28, 31]);
    check("drum & bass op 174", GROOVES.dnb.bpm, 174);
    check("reggaeton: dembow op de snare", at(grooveHits("reggaeton", kitPads).snare), [3, 6, 11, 14]);
    check("edm: four on the floor", at(grooveHits("edm", kitPads).kick), [0, 4, 8, 12]);
    check("een groove van 16 stappen herhaalt zich in 32", at(grooveHits("edm", kitPads, 32).kick), [0, 4, 8, 12, 16, 20, 24, 28]);
    // Een gesloten hi-hat kapt een open hi-hat af: nooit allebei op dezelfde stap, anders hoor je de open nooit.
    const clash = (Object.keys(GROOVES) as (keyof typeof GROOVES)[]).filter((g) => {
      const h = grooveHits(g, kitPads, 32);
      return h.hatOpen.some((v, i) => v > 0 && h.hatClosed[i] > 0);
    });
    check("geen open en gesloten hi-hat op dezelfde stap", clash, []);
    check("elk genre heeft een tempo", GENRES.filter((g) => !(GROOVES[g].bpm >= 60 && GROOVES[g].bpm <= 200)), []);
    // Een patroon naar een andere kit (slepen naar een ander drumspoor): op klank, niet op volgorde.
    const from = { pads: [{ id: "a", sound: "kick" as const }, { id: "b", sound: "snare" as const }], patterns: [] };
    const to = { pads: [{ id: "x", sound: "snare" as const }, { id: "y", sound: "crash" as const }], patterns: [] };
    const src = { id: "p", name: "P", steps: 16, swing: 0.5, swingOn: 16 as const, hits: { a: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], b: [0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0] } };
    const moved = patternFor(src, from, to, "q");
    check("patroon naar een andere kit: snare blijft snare", at(moved.hits.x), [4, 12]);
    check("een klank die de bron niet had blijft stil", at(moved.hits.y), []);
    check("het nieuwe patroon heeft zijn eigen id", moved.id, "q");
  }
  // Elke klank is er, niet stil, niet boven 0,9, en hi-hats zijn veel helderder dan de kick.
  const zc = (x: Float32Array) => { let n = 0; for (let i = 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++; return n / x.length; };
  for (const d of DRUM_SOUNDS) {
    const x = renderDrum(d, 48000);
    let peak = 0;
    for (const v of x) peak = Math.max(peak, Math.abs(v));
    check(`${d}: piek 0,9`, Math.round(peak * 1000) / 1000, 0.9);
  }
  check("hi-hat helderder dan kick", zc(renderDrum("hatClosed", 48000)) > 20 * zc(renderDrum("kick", 48000)), true);

  // GM-drummap (General MIDI, kanaal 10), uit de lijst overgetypt, niet uit de code.
  check("GM: kick 36, snare 38, clap 39, gesloten hihat 42, open hihat 46", [GM_NOTE.kick, GM_NOTE.snare, GM_NOTE.clap, GM_NOTE.hatClosed, GM_NOTE.hatOpen], [36, 38, 39, 42, 46]);
  check("GM: lage tom 45, hoge tom 50, crash 49", [GM_NOTE.tomLow, GM_NOTE.tomHigh, GM_NOTE.crash], [45, 50, 49]);
  const pads = defaultKit("P").pads;
  // 35 is bassdrum 1, 40 elektrische snare, 44 pedaal-hihat, 57 crash 2; 51 (ride) heeft geen klank in de kit.
  check("noot naar pad", [35, 36, 40, 44, 47, 57, 51].map((p) => padForNote(pads, p)?.sound ?? null), ["kick", "kick", "snare", "hatClosed", "tomHigh", "crash", null]);
  check("eigen noot gaat voor de GM-map", padForNote([{ id: "x", sound: "clap", note: 36 }, ...pads], 36)?.id, "x");
  // Het patroon `pat` (kick op 1 en 3) op pad k: twee maten vanaf maat 2 op 120 bpm, de pad 6 dB zachter.
  const kitK = { pads: [{ id: "k", sound: "kick" as const, volumeDb: -6 }], patterns: [{ ...pat, hits: { k: [0.8, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] } }] };
  // Aanslag: 0,8 x 10^(-6/20) x 127 = 50,9 -> 51; 1 x 0,5012 x 127 = 63,7 -> 64.
  check("patroon als GM-noten", drumNotes(kitK, [clip], M120), [
    { start: 4, length: 0.02, pitch: 36, vel: 51 },
    { start: 5, length: 0.02, pitch: 36, vel: 64 },
    { start: 6, length: 0.02, pitch: 36, vel: 51 },
    { start: 7, length: 0.02, pitch: 36, vel: 64 },
  ]);
  check("gedempte pad stuurt niets", drumNotes({ ...kitK, pads: [{ ...kitK.pads[0], mute: true }] }, [clip], M120), []);
  // MIDI-blok op maat 1 met een snare op tel 2 (tel 1 vanaf 0) en een ride die de kit niet heeft.
  const mc = [{ id: "m", start: 1, bars: 1, notes: [{ id: "a", pitch: 38, start: 1, length: 0.5, vel: 127 }, { id: "b", pitch: 51, start: 2, length: 0.5, vel: 64 }] }];
  // Maat 1 begint op 2 s, tel 2 is 2,5 s; vanaf maat 1 gerekend 0,5 s.
  check("MIDI-noten spelen de kit", noteHits(pads, mc, 0, 4, 1, M120), [{ padId: "snare", time: 0.5, velocity: 1 }]);
  check("buiten het stuk niets", noteHits(pads, mc, 1.5, 4, 0, M120), []);
}

// ------------------------------------------------------------------------- sporen verslepen
{
  const T = (id: string, extra: object = {}) => ({ id, name: id, channel: 0, armed: false, ...extra }) as TrackSpecT;
  type TrackSpecT = Parameters<typeof orderOf>[0][number];
  const base = [T("a"), T("g", { kind: "group" }), T("m1", { group: "g" }), T("m2", { group: "g" }), T("b")];
  const show = (l: TrackSpecT[]) => orderOf(l).filter((o) => !o.hidden).map((o) => (o.depth ? "-" : "") + o.tr.id).join(" ");
  check("volgorde: groep met leden eronder", show(base), "a g -m1 -m2 b");
  check("a naar het eind", show(moveTo(base, "a", 4)), "g -m1 -m2 b a");
  check("b naar het begin", show(moveTo(base, "b", 0)), "b a g -m1 -m2");
  check("tussen leden wordt lid", show(moveTo(base, "a", 2)), "g -m1 -a -m2 b");
  check("direct onder open groepskop wordt lid", show(moveTo(base, "a", 1)), "g -a -m1 -m2 b");
  check("lid naar boven verlaat de groep", show(moveTo(base, "m1", 0)), "m1 a g -m2 b");
  check("lid naar het eind verlaat de groep", show(moveTo(base, "m2", 4)), "a g -m1 b m2");
  check("groep naar het eind, leden mee", show(moveTo(base, "g", 2)), "a b g -m1 -m2");
  check("groep landt niet tussen leden", show(moveTo([T("g", { kind: "group" }), T("m1", { group: "g" }), T("h", { kind: "group" }), T("n1", { group: "h" }), T("n2", { group: "h" })], "g", 2)), "h -n1 -n2 g -m1");
  const closed = [T("a"), T("g", { kind: "group", collapsed: true }), T("m1", { group: "g" }), T("b")];
  check("onder een dichte groep blijft los", show(moveTo(closed, "a", 1)), "g a b");
}

// ------------------------------------------------------------------------- het stuk groeit mee
{
  const mk = () => ({
    bpm: 120,
    key: { tonic: "C", mode: "major" },
    sections: [{ id: "a", name: "A", bars: Array.from({ length: 4 }, () => ({ chord: "" })) }],
    tracks: [{ id: "t", name: "T", channel: 0, armed: false }],
  }) as unknown as Parameters<typeof growToFit>[0];
  const d1 = mk();
  // 120 bpm in 4/4: een maat is 2 s. Een region van maat 3 die 5 s duurt loopt tot maat 5,5.
  d1.regions = { t: [{ id: "r", takeId: "x", start: 3, offset: 0, length: 5 } as never] };
  check("region tot 5,5 maakt het stuk 6 maten", (growToFit(d1), d1.sections[0].bars.length), 6);
  const d2 = mk();
  d2.regions = { t: [{ id: "r", takeId: "x", start: 0, offset: 0, length: 4 } as never] };
  check("past het, dan blijft het 4 maten", (growToFit(d2), d2.sections[0].bars.length), 4);
  const d3 = mk();
  (d3 as { drumClips?: unknown }).drumClips = { t: [{ id: "c", patternId: "p", start: 6, bars: 2 }] };
  check("drumblok tot maat 8 maakt het stuk 8 maten", (growToFit(d3), d3.sections[0].bars.length), 8);
  const d4 = mk();
  d4.regions = { gone: [{ id: "r", takeId: "x", start: 10, offset: 0, length: 2 } as never] };
  check("regions van een verwijderd spoor tellen niet", (growToFit(d4), d4.sections[0].bars.length), 4);
}

// ------------------------------------------------------------------------- tape-stand (varispeed)
{
  // Met de hand. Het stuk staat op 120 bpm (een maat is 2 s). Take x is op 60 bpm
  // opgenomen (een maat is 4 s in het bestand), take y op 120. Met tape-stand speelt
  // x twee keer zo snel (en een octaaf hoger) en blijft hij op zijn maten.
  const takes = [
    { id: "x", bpm: 60, trackId: "t", startBar: 0, offsetMs: 0, durationMs: 100000, barCount: 25 },
    { id: "y", bpm: 120, trackId: "t", startBar: 0, offsetMs: 0, durationMs: 100000, barCount: 50 },
    { id: "z", bpm: 10, trackId: "t", startBar: 0, offsetMs: 0, durationMs: 100000, barCount: 4 },
  ] as unknown as Parameters<typeof regionsOf>[1];
  const mk = (tape: boolean) => ({
    bpm: 120,
    tape,
    key: { tonic: "C", mode: "major" },
    sections: [{ id: "a", name: "A", bars: Array.from({ length: 4 }, () => ({ chord: "" })) }],
    tracks: [{ id: "t", name: "T", channel: 0, armed: false }],
  }) as unknown as Parameters<typeof growToFit>[0];
  const T = (id: string, takeId: string, start: number, offset: number, length: number, fadeIn = 0, fadeOut = 0) =>
    ({ id, takeId, start, offset, length, fadeIn, fadeOut });
  const on = regionTime(mk(true), takes);
  const off = regionTime(mk(false), takes);
  const x = T("a", "x", 1, 0, 8);
  check("tape: uit speelt op snelheid 1", off.rate(x), 1);
  check("tape: snelheid 120/60", on.rate(x), 2);
  check("tape: take op het tempo van het stuk", on.rate(T("b", "y", 0, 0, 1)), 1);
  check("tape: niet sneller dan vier keer", on.rate(T("c", "z", 0, 0, 1)), MAX_RATE);
  check("tape: rateOf zonder tape is 1", rateOf(mk(false), takes)(x), 1);
  check("tape: eind (8 s in het bestand is 2 maten)", regionEnd(x, on), 3);
  check("tape: zonder tape-stand 4 maten", regionEnd(x, off), 5);
  check("tape: knippen op maat 2", splitRegion([x], "a", 2, on, "n"), [T("a", "x", 1, 0, 4), T("n", "x", 2, 4, 4)]);
  check("tape: eind verleggen naar 2,5", trimEnd(x, 2.5, on, 100), T("a", "x", 1, 0, 6));
  check("tape: begin verleggen naar 1,5", trimStart(x, 1.5, on), T("a", "x", 1.5, 2, 6));
  check(
    "tape: neerleggen over een snellere take",
    place([T("A", "x", 0, 0, 16)], T("B", "y", 1, 0, 2), on),
    [T("A", "x", 0, 0, 4), T("B", "y", 1, 0, 2), T("A-r2000", "x", 2, 8, 8)],
  );
  // Crossfade van 1 s, een halve seconde uit elk bestand: links 0,5 s van x is
  // 0,125 maat, rechts 0,5 s van y is 0,25 maat; samen 0,375 maat. Die fade is
  // in het bestand van x 1,5 s en in dat van y 0,75 s.
  check(
    "tape: crossfade tussen twee snelheden",
    crossfade([T("A", "x", 0, 0, 8), T("B", "y", 2, 2, 4)], "B", 1, on, () => 100),
    [T("A", "x", 0, 0, 8.5, 0, 1.5), T("B", "y", 1.75, 1.5, 4.5, 0.75, 0)],
  );
  // Het stuk groeit mee: van maat 3, 10 s uit x is 2,5 maten, tot 5,5: 6 maten.
  const g1 = mk(true);
  g1.regions = { t: [T("r", "x", 3, 0, 10)] };
  check("tape: stuk groeit tot 6 maten", (growToFit(g1, takes), g1.sections[0].bars.length), 6);
  const g2 = mk(false);
  g2.regions = { t: [T("r", "x", 3, 0, 10)] };
  check("tape uit: 10 s is 5 maten, tot maat 8", (growToFit(g2, takes), g2.sections[0].bars.length), 8);
  // Uit een oud stuk met een comp: maat 0 en 1 uit x zijn 8 s van het bestand.
  const old = { ...mk(true), compByTrack: { t: { "0": "x", "1": "x" } } } as unknown as Parameters<typeof regionsOf>[0];
  check("tape: regions uit de comp", regionsOf(old, takes, "t", "t").map((r) => [r.start, r.offset, r.length]), [[0, 0, 8]]);

  // De resampler: een toon van 1000 Hz op 48 kHz twee keer zo snel is 2000 Hz.
  const sr = 48000;
  const tone = new Float32Array(20000).map((_, i) => Math.sin((2 * Math.PI * 1000 * i) / sr));
  const [fast] = resample([tone], 0, 2, 8000);
  let err = 0;
  for (let n = 1000; n < 7000; n++) err = Math.max(err, Math.abs(fast[n] - Math.sin((2 * Math.PI * 2000 * n) / sr)));
  check("varispeed: 2x is een octaaf hoger (afwijking onder 0,003)", err < 0.003, true);
  // Tussen twee monsters (half zo snel): de golf zelf, niet een rechte lijn.
  const [slow] = resample([tone], 0.5, 0.5, 8000);
  let err2 = 0;
  for (let n = 1000; n < 7000; n++) err2 = Math.max(err2, Math.abs(slow[n] - Math.sin((2 * Math.PI * 1000 * (0.5 + n * 0.5)) / sr)));
  check("varispeed: half zo snel volgt de golf (afwijking onder 0,003)", err2 < 0.003, true);
  // 18 kHz twee keer zo snel past niet meer onder 24 kHz: weg, niet teruggevouwen.
  const high = new Float32Array(20000).map((_, i) => Math.sin((2 * Math.PI * 18000 * i) / sr));
  const [fold] = resample([high], 0, 2, 8000);
  check("varispeed: geen terugvouwen boven de helft", Math.max(...fold.slice(1000, 7000).map(Math.abs)) < 1e-3, true);
  check("varispeed: buiten het bestand stil", resample([tone], -500, 1.5, 4)[0].every((v) => v === 0), true);
}

// -------------------------------------------------------------------------
// Dupliceren en wissen op een tijdselectie (src/lib/rangeEdit.ts). Op 120 bpm is een maat 2 seconden.
{
  const T120 = plainTime(constantMap(120));
  const M120 = T120.map;
  let n = 0;
  const id = () => `n${++n}`;
  const A = { id: "a", takeId: "t", start: 8, offset: 0, length: 4, fadeIn: 0.1, fadeOut: 0.2 };
  const P = { id: "p", patternId: "x", start: 8, bars: 16, offset: 0 };
  // Selectie maat 8 tot 12 (het voorbeeld van Jasper): Take op 8-10, patroon op 8-24.
  const dr = duplicateRegionsIn([A], 8, 12, 4, T120, id);
  check("dupliceren: de take komt op maat 12, fades blijven", dr.list.map((r) => [r.start, r.offset, r.length, r.fadeIn, r.fadeOut]), [[8, 0, 4, 0.1, 0.2], [12, 0, 4, 0.1, 0.2]]);
  const dc = duplicateClipsIn([P], 8, 12, 4, M120, id);
  check("dupliceren: 4 maten patroon op 12, het oude loopt door vanaf 16", dc.list.map((c) => [c.start, c.bars, c.offset ?? 0]), [[8, 4, 0], [12, 4, 0], [16, 8, 8]]);
  // Half in de selectie: alleen het stuk erbinnen, zonder fades aan de knip.
  const A2 = { ...A, length: 8 };
  check("bijsnijden op 9-11", (({ start, offset, length, fadeIn, fadeOut }) => [start, offset, length, fadeIn, fadeOut])(cropRegion(A2, 9, 11, T120)!), [9, 2, 4, 0, 0]);
  check("buiten de selectie: niets", cropRegion(A, 10, 12, T120), null);
  check("wissen 9-11: links en rechts blijven", clearRegionsIn([A2], 9, 11, T120, id).map((r) => [r.start, r.offset, r.length, r.fadeIn, r.fadeOut]), [[8, 0, 2, 0.1, 0], [11, 6, 2, 0, 0.2]]);
  check("wissen 10-12 in een patroon", clearClipsIn([P], 10, 12, M120, id).map((c) => [c.start, c.bars, c.offset ?? 0]), [[8, 2, 0], [12, 12, 4]]);
  // Zonder tijdselectie: het stuk zelf, direct erachter.
  check("region dupliceren: op maat 10", duplicateRegions([A], ["a"], 2, T120, id).list.map((r) => r.start), [8, 10]);
  check("blok dupliceren: op maat 24", duplicateClips([P], ["p"], 16, M120, id).list.map((c) => c.start), [8, 24]);
}

// ---- MIDI-blokken (midi.ts) -----------------------------------------------
{
  const n = (id: string, pitch: number, start: number, length: number, vel = 100) => ({ id, pitch, start, length, vel });
  const clip = { id: "c", start: 2, bars: 2, offset: 0.25, notes: [n("voor", 60, 0, 2), n("a", 62, 1, 1), n("b", 64, 8.5, 2, 50), n("na", 65, 9, 1)] };
  // Venster: tellen 1 tot 9. "voor" begint ervoor (klinkt niet), "b" wordt ingekort tot 0,5, "na" valt erbuiten.
  check("midi: hoorbare noten", audibleNotes(clip), [
    { id: "a", pitch: 62, vel: 100, start: 0, length: 1 },
    { id: "b", pitch: 64, vel: 50, start: 7.5, length: 0.5 },
  ]);
  // 120 bpm: maat 2 s, tel 0,5 s. Blok begint op maat 2 = 4 s.
  check("midi: in seconden", notesInSeconds([clip], constantMap(120)), [
    { start: 4, length: 0.5, pitch: 62, vel: 100 },
    { start: 7.75, length: 0.25, pitch: 64, vel: 50 },
  ]);
  const halves = splitMidiClip(clip, 3, constantMap(120), "c2");
  check("midi: knippen", halves && [halves[0].bars, halves[1].start, halves[1].bars, halves[1].offset], [1, 3, 1, 1.25]);
  check("midi: knippen, links houdt a", halves && audibleNotes(halves[0]).map((x) => x.id), ["a"]);
  check("midi: knippen, rechts houdt b op dezelfde plek", halves && notesInSeconds([halves[1]], constantMap(120)), [{ start: 7.75, length: 0.25, pitch: 64, vel: 50 }]);
  check("midi: knippen op de rand mag niet", splitMidiClip(clip, 2, constantMap(120)), null);
  check("midi: quantize op achtsten", quantizeNotes([n("q", 60, 0.3, 0.1), n("r", 61, 1.74, 0.6)], 0.5).map((x) => [x.start, x.length]), [[0.5, 0.5], [1.5, 1]]);
  check("midi: quantize alleen de gekozen", quantizeNotes([n("q", 60, 0.3, 0.1), n("r", 61, 1.74, 0.6)], 0.5, new Set(["r"]))[0].start, 0.3);
  check("midi: maten voor noten", [barsFor([n("x", 60, 0, 4)]), barsFor([n("x", 60, 3, 1.5)]), barsFor([])], [1, 2, 1]);
  check("midi: namen", [pitchName(60), pitchName(61), pitchName(21), pitchName(127)], ["C4", "C#4", "A0", "G9"]);
  check("midi: zwarte toetsen", [60, 61, 63, 64, 66, 70, 71].map(isBlackKey), [false, true, true, false, true, true, false]);
  // Opnemen (stap 4): met de hand uitgerekend. Opname vanaf maat 2, geen lus. Een noot een 1/64 maat te
  // vroeg telt mee (vanaf 0), de laatste eindigt op 3,5 dus het blok loopt tot maat 4.
  const rec = recordedClip(
    [
      { start: 2, length: 0.25, pitch: 60, vel: 100 },
      { start: 2.5, length: 1, pitch: 64, vel: 80 },
      { start: 2 - 1 / 64, length: 1 / 64 + 1 / 8, pitch: 67, vel: 130 },
    ],
    2,
    null,
    "rec",
  );
  check("midi-opname: blok", rec && [rec.start, rec.bars], [2, 2]);
  check("midi-opname: noten in tellen", rec?.notes.map((x) => [x.pitch, x.start, x.length, x.vel]), [[60, 0, 1, 100], [67, 0, 0.5, 127], [64, 2, 4, 80]]);
  // In een lus van 4 tot 6: te vroeg valt weg, over het eind wordt ingekort, op het eind valt weg.
  const lus = recordedClip(
    [
      { start: 3.5, length: 0.25, pitch: 60, vel: 90 },
      { start: 4.25, length: 0.5, pitch: 62, vel: 90 },
      { start: 5.75, length: 0.5, pitch: 65, vel: 90 },
      { start: 6, length: 0.5, pitch: 67, vel: 90 },
    ],
    4,
    6,
    "lus",
  );
  check("midi-opname: lus is het blok", lus && [lus.start, lus.bars], [4, 2]);
  check("midi-opname: lus noten", lus?.notes.map((x) => [x.pitch, x.start, x.length]), [[62, 1, 2], [65, 7, 1]]);
  check("midi-opname: niets", recordedClip([], 1), null);
  // MIDI-bestanden (stap 5), met de hand in bytes: formaat 1, 96 tellen per kwart, een tempospoor
  // (500000 us = 120 bpm) en een spoor "Bass": C4 op 0 een tel (uit via aan met 0, running status),
  // E4 op tel 1 twee tellen (192 als VLQ 81 40).
  const bytes = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 11, 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0, 0xff, 0x2f, 0,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 27,
    0, 0xff, 0x03, 4, 0x42, 0x61, 0x73, 0x73,
    0, 0x90, 0x3c, 100, 0x60, 0x3c, 0, 0, 0x40, 80, 0x81, 0x40, 0x80, 0x40, 0,
    0, 0xff, 0x2f, 0,
  ]);
  const smf = readSmf(bytes);
  check("mid lezen: kop en tempo", [smf.division, smf.bpm, smf.tracks.length], [96, 120, 2]);
  check("mid lezen: spoor met naam en noten", smf.tracks[1], { name: "Bass", notes: [{ pitch: 60, start: 0, length: 1, vel: 100 }, { pitch: 64, start: 1, length: 2, vel: 80 }] });
  const out = writeSmf({ id: "x", start: 3, bars: 1, notes: [{ id: "a", pitch: 60, start: 0, length: 1, vel: 90 }, { id: "b", pitch: 67, start: 2, length: 1.5, vel: 70 }] }, 100, "Keys");
  check("mid schrijven: kop (formaat 0, 1 spoor, 480)", [...out.slice(0, 14)], [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0]);
  const back = readSmf(out);
  check("mid schrijven en terug lezen", [back.bpm, back.tracks[0].name, back.tracks[0].notes], [100, "Keys", [{ pitch: 60, start: 0, length: 1, vel: 90 }, { pitch: 67, start: 2, length: 1.5, vel: 70 }]]);
}

// ---- Sidechain (sends.ts, docs/sidechain.md) --------------------------------
{
  const T = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, channel: 0, armed: false, ...extra });
  const comp = (from: string, extra: Record<string, unknown> = {}) => ({ id: `c-${from}`, type: "comp", params: {}, sidechain: { from }, ...extra });
  // groep drums (met de kick) duikt op de bas; de bas wil terug op de drums (kring); de zang wil een sleutel van zijn eigen galm
  // (zang stuurt naar galm: kring); een EQ met een sidechain-veld telt niet (alleen comp en plug-in).
  const tracks = [
    T("kick", { group: "drums" }),
    T("drums", { kind: "group", inserts: [comp("bas")] }),
    T("bas", { inserts: [comp("drums")] }),
    T("zang", { sends: [{ id: "s1", to: "galm" }], inserts: [comp("galm"), { id: "e", type: "eq", params: {}, sidechain: { from: "kick" } }] }),
    T("galm"),
    T("pad", { inserts: [comp("kick", { bypass: true })] }),
  ] as never[];
  const song = { key: { tonic: "C", mode: "major" }, sections: [], tracks } as never;
  check("sidechain: wat geldt", [...routedKeys(tracks)].filter(([, v]) => v.length), [["drums", ["bas"]], ["zang", ["galm"]]]);
  check("sidechain: een kring telt niet (wie eerst komt wint)", routedKeys(tracks).get("bas"), []);
  check("sidechain: de send die een kring zou sluiten valt weg", routedSends(tracks).get("zang"), []);
  check("sidechain: mag het?", [canKey(song, "pad", "kick"), canKey(song, "bas", "bas"), canKey(song, "kick", "drums"), canKey(song, "bas", "weg")], [true, false, false, false]);
  check("sidechain: het sleutelspoor rekent eerst", routeOrder(tracks).map((r) => `${r.id}:${r.level}`), ["kick:0", "bas:0", "galm:0", "pad:0", "drums:1", "zang:1"]);
  // zang heeft zijn sleutel al van galm; galm door zang zou daarmee een kring zijn.
  check("sidechain: bestaande sleutel mag, terug is een kring", [canKey(song, "zang", "galm"), canKey(song, "galm", "zang")], [true, false]);
  const withSend = [T("a", { sends: [{ id: "x", to: "b" }] }), T("b")] as never[];
  check("sidechain: een sleutel die een send zou wegduwen mag niet", [canKey({ key: {}, sections: [], tracks: withSend } as never, "a", "b"), canKey({ key: {}, sections: [], tracks: withSend } as never, "b", "a")], [false, true]);
  const ins = routedInserts(tracks);
  check("sidechain: niet geldend gaat eraf", [ins.get("bas")![0].sidechain ?? null, ins.get("drums")![0].sidechain, ins.get("zang")![1].sidechain ?? null], [null, { from: "bas" }, null]);
}

// ---- Sends en aux-sporen (sends.ts, docs/sends.md) -------------------------
{
  const T = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, channel: 0, armed: false, ...extra });
  // gitaar en zang sturen naar de galm, zang ook naar de delay; de delay stuurt naar de galm.
  // De galm zit in groep "fx"; bas zit in groep "ritme".
  const tracks = [
    T("gitaar", { sends: [{ id: "s1", to: "galm" }] }),
    T("zang", { sends: [{ id: "s2", to: "galm", pre: true }, { id: "s3", to: "delay" }] }),
    T("bas", { group: "ritme" }),
    T("ritme", { kind: "group" }),
    T("delay", { sends: [{ id: "s4", to: "galm" }] }),
    T("galm", { group: "fx" }),
    T("fx", { kind: "group" }),
  ] as never[];
  const song = { key: { tonic: "C", mode: "major" }, sections: [], tracks, regions: { gitaar: [{}], zang: [{}] } } as never;
  check("sends: naar zichzelf mag niet", canSend(song, "galm", "galm"), false);
  check("sends: galm terug naar zang is een kring", canSend(song, "galm", "zang"), false);
  check("sends: galm naar delay is een kring (delay stuurt naar galm)", canSend(song, "galm", "delay"), false);
  check("sends: groep fx naar zang is een kring (galm zit in fx)", canSend(song, "fx", "zang"), false);
  check("sends: bas naar galm mag", canSend(song, "bas", "galm"), true);
  check("sends: naar een spoor dat er niet is", canSend(song, "bas", "weg"), false);
  // Een kring in de data zelf: de eerste wint, de tweede telt niet.
  const kring = [T("a", { sends: [{ id: "x", to: "b" }] }), T("b", { sends: [{ id: "y", to: "a" }, { id: "z", to: "c" }] }), T("c")] as never[];
  check("sends: kring in de data, eerste wint", [...liveSends(kring)].map(([k, v]) => [k, v.map((s) => s.id)]), [["a", ["x"]], ["b", ["z"]], ["c", []]]);
  check("sends: naar een verwijderd spoor telt niet", liveSends([T("a", { sends: [{ id: "x", to: "weg" }] })] as never[]).get("a"), []);
  check("sends: uitgezet klinkt niet", liveSends([T("a", { sends: [{ id: "x", to: "b", off: true }] }), T("b")] as never[]).get("a"), []);
  // Uitgezet telt wel voor kringen: aanzetten mag nooit ineens een kring maken.
  check("sends: uitgezet blokkeert een kring", canSend({ key: {}, sections: [], tracks: [T("a", { sends: [{ id: "x", to: "b", off: true }] }), T("b")] } as never, "b", "a"), false);
  // Volgorde: bronnen eerst (laag 0), dan delay (1), galm (2: na delay), fx (3); ritme (1) na bas.
  check("sends: volgorde van rekenen", routeOrder(tracks).map((r) => `${r.id}:${r.level}`), ["gitaar:0", "zang:0", "bas:0", "ritme:1", "delay:1", "galm:2", "fx:3"]);
  check("sends: lege groep is ook een bus", routeOrder([T("g", { kind: "group" })] as never[]), [{ id: "g", level: 1 }]);
  // Aux: geen regions, ontvangt sends. Gitaar heeft regions (en ontvangt niets), bas ontvangt niets.
  const tr = (id: string) => tracks.find((t: { id: string }) => t.id === id)!;
  check("sends: aux herkennen", ["gitaar", "delay", "galm", "bas", "fx"].map((id) => isAux(song, tr(id))), [false, true, true, false, false]);
  check("sends: met regions is het geen aux meer", isAux({ ...(song as object), regions: { galm: [{}] } } as never, tr("galm")), false);
  check("sends: automationsleutel", [sendKey("s1"), parseSendKey("send:s1"), parseSendKey("volume")], ["send:s1", "s1", null]);
  // Solo: zang in solo laat delay, galm en fx klinken (stroomafwaarts), gitaar en bas niet.
  const ids = ["gitaar", "zang", "bas", "ritme", "delay", "galm", "fx"];
  check("solo: stroomafwaarts", ids.map(audibleOf(song, {}, { zang: true })), [false, true, false, false, true, true, true]);
  check("solo: gedempte galm blijft stil", ids.map(audibleOf(song, { galm: true }, { zang: true })), [false, true, false, false, true, false, true]);
  check("solo: op de aux alleen de aux (en waar hij in speelt)", ids.map(audibleOf(song, {}, { galm: true })), [false, false, false, false, false, true, true]);
  check("solo: groep laat leden klinken", ids.map(audibleOf(song, {}, { ritme: true })), [false, false, true, true, false, false, false]);
  check("solo: solo safe op de aux", ids.map(audibleOf({ ...(song as object), soloSafe: ["delay"] } as never, {}, { bas: true })), [false, false, true, true, true, false, false]);
  check("solo: zonder solo alleen demp", ids.map(audibleOf(song, { bas: true }, {})), [true, true, false, true, true, true, true]);
  // New aux with Reverb: aux achteraan, nat, sends met de pan van het spoor.
  const two = [T("a", { pan: -0.5 }), T("b")] as never[];
  const made = withNewAux(two, ["a", "b"], "reverb", { aux: "aux", effect: "fx1", send: (i) => `n${i}` }, "Reverb") as { id: string; sends?: unknown[]; inserts?: { type: string; params: Record<string, number> }[] }[];
  check("new aux: sporen", made.map((t) => t.id), ["a", "b", "aux"]);
  check("new aux: sends", made.map((t) => t.sends ?? null), [[{ id: "n0", to: "aux", pan: -0.5 }], [{ id: "n1", to: "aux" }], null]);
  check("new aux: galm helemaal nat", [made[2].inserts![0].type, made[2].inserts![0].params.mix, made[2].inserts![0].params.dry], ["reverb", 100, 0]);
}


// ------------------------------------------------------------------------- opslaan met alleen de wijziging
{
  // Met de hand: wat de bewerkingen moeten zijn.
  check("patch: gelijk geeft niets", songDiff({ a: 1, b: [1, 2] }, { a: 1, b: [1, 2] }), []);
  check("patch: een getal", songDiff({ a: { x: 1 } }, { a: { x: 2 } }), [{ p: ["a", "x"], v: 2 }]);
  check("patch: sleutel weg en erbij", songDiff({ a: 1 }, { b: 2 }), [{ p: ["b"], v: 2 }, { p: ["a"] }]);
  check("patch: undefined is weg", songDiff({ a: 1, u: undefined }, { a: 1 }), []);
  check("patch: lijst langer", songDiff([1, 2], [1, 3, 4]), [{ p: [1], v: 3 }, { p: [2], v: 4 }]);
  check("patch: lijst korter is de hele lijst", songDiff({ l: [1, 2, 3] }, { l: [1, 3] }), [{ p: ["l"], v: [1, 3] }]);
  check("patch: soort anders", songDiff({ l: [1] }, { l: { 0: 1 } }), [{ p: ["l"], v: { 0: 1 } }]);
  check("patch: geen __proto__", validOps([{ p: ["__proto__", "x"], v: 1 }]), false);
  check("patch: negatieve plek", validOps([{ p: ["a", -1], v: 1 }]), false);
  let threw = false;
  try { songApply({ a: {} }, [{ p: ["b", "c"], v: 1 }]); } catch { threw = true; }
  check("patch: pad dat niet bestaat is een fout", threw, true);
  threw = false;
  try { songApply({ l: [1] }, [{ p: ["l", 3], v: 1 }]); } catch { threw = true; }
  check("patch: gat in een lijst is een fout", threw, true);

  // Willekeurig: duizenden wijzigingen op een groot project, apply(diff(a, b), a) is b.
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)];
  const big = { bpm: 92, sections: [{ bars: Array.from({ length: 64 }, (_, i) => ({ chord: i % 2 ? "C" : "G" })) }], tracks: [] as { id: string; name: string; gain?: number }[], regions: {} as Record<string, { id: string; start: number; length: number; gain?: number }[]> };
  for (let t = 0; t < 100; t++) {
    big.tracks.push({ id: `t${t}`, name: `Track ${t}` });
    big.regions[`t${t}`] = Array.from({ length: 40 }, (_, k) => ({ id: `r${t}-${k}`, start: k * 2, length: 1.5 }));
  }
  let bad = 0;
  for (let round = 0; round < 300; round++) {
    const a = JSON.parse(JSON.stringify(big));
    const b = JSON.parse(JSON.stringify(big));
    for (let n = 0; n < 1 + Math.floor(rnd() * 6); n++) {
      const tid = `t${Math.floor(rnd() * 100)}`;
      const list: { id: string; start: number; length: number; gain?: number }[] = (b.regions[tid] ??= []);
      const kind = pick(["move", "gain", "add", "del", "rename", "track", "dropKey", "chord"]);
      if (kind === "move" && list.length) pick(list).start += rnd();
      if (kind === "gain" && list.length) pick(list).gain = -rnd() * 12;
      if (kind === "add") list.push({ id: `n${round}-${n}`, start: rnd() * 100, length: 1 });
      if (kind === "del" && list.length) list.splice(Math.floor(rnd() * list.length), 1);
      if (kind === "rename") pick(b.tracks as { name: string }[]).name = "x" + round;
      if (kind === "track") b.tracks.splice(Math.floor(rnd() * b.tracks.length), 0, { id: `new${round}`, name: "new" });
      if (kind === "dropKey") delete b.regions[tid];
      if (kind === "chord") pick(b.sections[0].bars as { chord: string }[]).chord = "Am";
    }
    const ops = songDiff(a, b);
    const got = songApply(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(ops)));
    // Sleutelvolgorde telt niet (JSON-objecten hebben er geen).
    const canon = (x: unknown): unknown => Array.isArray(x) ? x.map(canon) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon((x as Record<string, unknown>)[k])])) : x;
    if (JSON.stringify(canon(got)) !== JSON.stringify(canon(b))) bad++;
    if (!validOps(JSON.parse(JSON.stringify(ops)))) bad++;
  }
  check("patch: 300 willekeurige rondes komen precies uit", bad, 0);
  // Twee vensters voegen elk een spoor toe: na het verplaatsen staan ze er allebei.
  {
    const base = { tracks: [{ id: "a" }], bpm: 90 };
    const server = { tracks: [{ id: "a" }, { id: "fromA" }], bpm: 100 };
    const mine = { tracks: [{ id: "a" }, { id: "fromB" }], bpm: 90 };
    const ops = songRebase(songDiff(base, mine), base, server);
    check("patch: toevoegen na een ander venster", songApply(structuredClone(server), ops), { tracks: [{ id: "a" }, { id: "fromA" }, { id: "fromB" }], bpm: 100 });
    check("patch: niets verplaatsen als de lijst niet groeide", songRebase([{ p: ["l", 1], v: 2 }], { l: [1] }, { l: [5] }), [{ p: ["l", 1], v: 2 }]);
  }
  // Workspaces op het account: samenvoegen raakt niets kwijt, weggooien telt overal.
  {
    const w = (id: string) => cleanSync({ own: [{ id, name: id }] }).own[0];
    const mac = { own: [w("a"), w("b")], deleted: [] };
    const pc = { own: [w("c")], deleted: ["b"] };
    check("workspaces: samen zonder wat weg is", mergeWorkspaces(mac, pc).own.map((x) => x.id), ["a", "c"]);
    check("workspaces: weggooien onthouden", mergeWorkspaces(mac, pc).deleted, ["b"]);
    {
      const at = (name: string, updatedAt?: number) => ({ ...mac.own[0], name, ...(updatedAt ? { updatedAt } : {}) });
      const pick = (a: ReturnType<typeof at>, b: ReturnType<typeof at>) => mergeWorkspaces({ own: [a], deleted: [] }, { own: [b], deleted: [] }).own[0].name;
      check("workspaces: de nieuwste wint, aan beide kanten", [pick(at("nieuw", 9), at("oud", 5)), pick(at("oud", 5), at("nieuw", 9)), pick(at("met tijd", 5), at("zonder"))], ["nieuw", "nieuw", "met tijd"]);
      check("workspaces: tijd en luidheid blijven bewaard", (({ updatedAt, loudness }) => [updatedAt, loudness])(cleanSync({ own: [{ id: "t", name: "T", updatedAt: 7, loudness: { lufs: -16, ceiling: -1 } }] }).own[0]), [7, { lufs: -16, ceiling: -1 }]);
    }
    check("workspaces: rommel eruit", cleanSync({ own: [{ id: 1 }, null, { id: "x", name: "X" }], deleted: [3, "y"] }).own.map((x) => x.id), ["x"]);
  }
  // Een wijziging in een groot project blijft klein.
  const b2 = JSON.parse(JSON.stringify(big));
  b2.regions.t50[7].start = 3.25;
  check("patch: één region verschoven is één bewerking", songDiff(big, b2), [{ p: ["regions", "t50", 7, "start"], v: 3.25 }]);
}


// ------------------------------------------------------------------------- automation opnemen
{
  console.log("\nAutomation opnemen");
  const P = (s: string) => s.split(" ").map((x) => { const [at, v] = x.split(":").map(Number); return { at, v }; });
  const id = (v: number) => v;
  check("uitdunnen: rechte lijn houdt begin en eind", thinPoints(P("0:0 1:0.25 2:0.5 3:0.75 4:1"), id), P("0:0 4:1"));
  check("uitdunnen: kleine afwijking gaat weg", thinPoints(P("0:0 1:0.001 2:0"), id), P("0:0 2:0"));
  check("uitdunnen: bult blijft", thinPoints(P("0:0 1:0 2:1 3:0 4:0"), id), P("0:0 1:0 2:1 3:0 4:0"));
  check("uitdunnen: sprong blijft", thinPoints(P("0:0 1:0 1:1 2:1"), id), P("0:0 1:0 1:1 2:1"));
  check("schrijven: in een bestaande lijn, terugglijden", writeSegment(P("0:0 4:-10"), { from: 1, to: 2, points: P("1:-3 1.5:-6"), glide: 0.5 }, 0), P("0:0 1:-2.5 1:-3 1.5:-6 2:-6 2.5:-6.25 4:-10"));
  check("schrijven: lege lijn gebruikt de fader", writeSegment([], { from: 2, to: 3, points: P("2:-6 2.5:0"), glide: 0 }, -6), P("2:-6 2.5:0 3:0 3:-6"));
  check("schrijven: loopt nog (geen eind)", writeSegment(P("0:0 4:-8"), { from: 2, to: Infinity, points: P("2:1"), glide: 0.5 }, 0), P("0:0 2:-4 2:1"));
  check("opruimen: vlak stuk", tidy(P("0:1 1:1 2:1 3:2")), P("0:1 2:1 3:2"));
  check("punt zetten: vervangt op dezelfde plek", placePoint(P("0:0 2:1"), 2, 5), P("0:0 2:5"));
  check("punt zetten: ertussen", placePoint(P("0:0 2:1"), 1, 3), P("0:0 1:3 2:1"));

  // De schrijver als geheel, met een nep-project: één spoor "a", volume -6 zonder lijn, 2 s per maat.
  const run = (mode: "touch" | "latch" | "write", steps: (w: AutoWriter, id: string) => void) => {
    const got: unknown[] = [];
    const w = new AutoWriter({
      modeOf: (o) => (o === "a" ? mode : undefined),
      lanesOf: () => undefined,
      staticOf: () => -6,
      paramOf: () => paramsOf([], true)[0],
      writeKeys: () => ["volume"],
      barDur: () => 2,
      preview: () => {},
      commit: (lanes, latch) => void got.push(lanes, latch),
    });
    w.setOwners(["a"]);
    steps(w, "a|volume");
    return got;
  };
  check("touch: schrijft tijdens vasthouden, glijdt terug", run("touch", (w, i) => {
    w.begin(0); w.tick(1); w.start(i, -6); w.tick(1.5); w.move(i, 0); w.tick(2); w.end(i, 0); w.tick(3); w.finish(3);
  }), [{ a: { volume: P("1:-6 1.5:0 2:0 2.125:-6") } }, []]);
  check("latch: blijft tot stop", run("latch", (w, i) => {
    w.begin(0); w.tick(1); w.start(i, -6); w.tick(1.5); w.move(i, 0); w.end(i, 0); w.tick(2.5); w.tick(3); w.finish(3);
  }), [{ a: { volume: P("1:-6 1.5:0 3:0 3.125:-6") } }, []]);
  check("write: alles vanaf play, daarna latch", run("write", (w) => {
    w.begin(0); w.tick(1); w.tick(2); w.finish(2);
  }), [{ a: { volume: P("0:-6 2.125:-6") } }, ["a"]]);
  check("stop: de sprong naar de cursor schrijft niets", run("latch", (w, i) => {
    w.begin(0); w.tick(1); w.start(i, -6); w.tick(1.5); w.move(i, 0); w.end(i, 0); w.tick(2); w.tick(0); w.finish(0);
  }), [{ a: { volume: P("1:-6 1.5:0 2:0 2.125:-6") } }, []]);
  check("read: schrijft niets", run("touch", (w, i) => { w.begin(0); w.finish(1); void i; }), []);
  check("lus: terugspringen begint een nieuw stuk", run("latch", (w, i) => {
    w.begin(0); w.tick(1); w.start(i, -6); w.move(i, -6); w.tick(2); w.move(i, 0); w.end(i, 0); w.tick(0.5); w.tick(1); w.finish(1);
  }), [{ a: { volume: P("0.5:-6 0.5:0 1:0 1.125:-5.25 2:0 2:-6") } }, []]);
}


// ------------------------------------------------------------------------- opslaan met alleen de wijziging
{
  // Met de hand: wat de bewerkingen moeten zijn.
  check("patch: gelijk geeft niets", songDiff({ a: 1, b: [1, 2] }, { a: 1, b: [1, 2] }), []);
  check("patch: een getal", songDiff({ a: { x: 1 } }, { a: { x: 2 } }), [{ p: ["a", "x"], v: 2 }]);
  check("patch: sleutel weg en erbij", songDiff({ a: 1 }, { b: 2 }), [{ p: ["b"], v: 2 }, { p: ["a"] }]);
  check("patch: undefined is weg", songDiff({ a: 1, u: undefined }, { a: 1 }), []);
  check("patch: lijst langer", songDiff([1, 2], [1, 3, 4]), [{ p: [1], v: 3 }, { p: [2], v: 4 }]);
  check("patch: lijst korter is de hele lijst", songDiff({ l: [1, 2, 3] }, { l: [1, 3] }), [{ p: ["l"], v: [1, 3] }]);
  check("patch: soort anders", songDiff({ l: [1] }, { l: { 0: 1 } }), [{ p: ["l"], v: { 0: 1 } }]);
  check("patch: geen __proto__", validOps([{ p: ["__proto__", "x"], v: 1 }]), false);
  check("patch: negatieve plek", validOps([{ p: ["a", -1], v: 1 }]), false);
  let threw = false;
  try { songApply({ a: {} }, [{ p: ["b", "c"], v: 1 }]); } catch { threw = true; }
  check("patch: pad dat niet bestaat is een fout", threw, true);
  threw = false;
  try { songApply({ l: [1] }, [{ p: ["l", 3], v: 1 }]); } catch { threw = true; }
  check("patch: gat in een lijst is een fout", threw, true);

  // Willekeurig: duizenden wijzigingen op een groot project, apply(diff(a, b), a) is b.
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = <T,>(l: T[]) => l[Math.floor(rnd() * l.length)];
  const big = { bpm: 92, sections: [{ bars: Array.from({ length: 64 }, (_, i) => ({ chord: i % 2 ? "C" : "G" })) }], tracks: [] as { id: string; name: string; gain?: number }[], regions: {} as Record<string, { id: string; start: number; length: number; gain?: number }[]> };
  for (let t = 0; t < 100; t++) {
    big.tracks.push({ id: `t${t}`, name: `Track ${t}` });
    big.regions[`t${t}`] = Array.from({ length: 40 }, (_, k) => ({ id: `r${t}-${k}`, start: k * 2, length: 1.5 }));
  }
  let bad = 0;
  for (let round = 0; round < 300; round++) {
    const a = JSON.parse(JSON.stringify(big));
    const b = JSON.parse(JSON.stringify(big));
    for (let n = 0; n < 1 + Math.floor(rnd() * 6); n++) {
      const tid = `t${Math.floor(rnd() * 100)}`;
      const list: { id: string; start: number; length: number; gain?: number }[] = (b.regions[tid] ??= []);
      const kind = pick(["move", "gain", "add", "del", "rename", "track", "dropKey", "chord"]);
      if (kind === "move" && list.length) pick(list).start += rnd();
      if (kind === "gain" && list.length) pick(list).gain = -rnd() * 12;
      if (kind === "add") list.push({ id: `n${round}-${n}`, start: rnd() * 100, length: 1 });
      if (kind === "del" && list.length) list.splice(Math.floor(rnd() * list.length), 1);
      if (kind === "rename") pick(b.tracks as { name: string }[]).name = "x" + round;
      if (kind === "track") b.tracks.splice(Math.floor(rnd() * b.tracks.length), 0, { id: `new${round}`, name: "new" });
      if (kind === "dropKey") delete b.regions[tid];
      if (kind === "chord") pick(b.sections[0].bars as { chord: string }[]).chord = "Am";
    }
    const ops = songDiff(a, b);
    const got = songApply(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(ops)));
    // Sleutelvolgorde telt niet (JSON-objecten hebben er geen).
    const canon = (x: unknown): unknown => Array.isArray(x) ? x.map(canon) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon((x as Record<string, unknown>)[k])])) : x;
    if (JSON.stringify(canon(got)) !== JSON.stringify(canon(b))) bad++;
    if (!validOps(JSON.parse(JSON.stringify(ops)))) bad++;
  }
  check("patch: 300 willekeurige rondes komen precies uit", bad, 0);
  // Twee vensters voegen elk een spoor toe: na het verplaatsen staan ze er allebei.
  {
    const base = { tracks: [{ id: "a" }], bpm: 90 };
    const server = { tracks: [{ id: "a" }, { id: "fromA" }], bpm: 100 };
    const mine = { tracks: [{ id: "a" }, { id: "fromB" }], bpm: 90 };
    const ops = songRebase(songDiff(base, mine), base, server);
    check("patch: toevoegen na een ander venster", songApply(structuredClone(server), ops), { tracks: [{ id: "a" }, { id: "fromA" }, { id: "fromB" }], bpm: 100 });
    check("patch: niets verplaatsen als de lijst niet groeide", songRebase([{ p: ["l", 1], v: 2 }], { l: [1] }, { l: [5] }), [{ p: ["l", 1], v: 2 }]);
  }
  // Workspaces op het account: samenvoegen raakt niets kwijt, weggooien telt overal.
  {
    const w = (id: string) => cleanSync({ own: [{ id, name: id }] }).own[0];
    const mac = { own: [w("a"), w("b")], deleted: [] };
    const pc = { own: [w("c")], deleted: ["b"] };
    check("workspaces: samen zonder wat weg is", mergeWorkspaces(mac, pc).own.map((x) => x.id), ["a", "c"]);
    check("workspaces: weggooien onthouden", mergeWorkspaces(mac, pc).deleted, ["b"]);
    check("workspaces: rommel eruit", cleanSync({ own: [{ id: 1 }, null, { id: "x", name: "X" }], deleted: [3, "y"] }).own.map((x) => x.id), ["x"]);
  }
  // Een wijziging in een groot project blijft klein.
  const b2 = JSON.parse(JSON.stringify(big));
  b2.regions.t50[7].start = 3.25;
  check("patch: één region verschoven is één bewerking", songDiff(big, b2), [{ p: ["regions", "t50", 7, "start"], v: 3.25 }]);
}

// ------------------------------------------------------------------------- tempo- en maatsoortwisselingen
// Alles met de hand uitgerekend, voor de code ernaar keek.
{
  console.log("\nTempo- en maatsoortwisselingen");
  const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
  const nearAll = (a: number[], b: number[], eps = 1e-6) => a.length === b.length && a.every((x, i) => near(x, b[i], eps));
  // Kaart A: 120 bpm, vanaf maat 2 (de derde) 3/4, vanaf maat 4 60 bpm.
  // Maat 0 en 1 in 4/4 op 120: 2 s per maat, maat 2 begint op 4 s.
  // Maat 2 en 3 in 3/4 op 120: 1,5 s per maat, maat 4 begint op 7 s.
  // Daarna 3/4 op 60: 3 s per maat, maat 5 begint op 10 s.
  const A = new TimeMap({ bpm: 120, meters: [{ bar: 2, num: 3, den: 4 }], tempos: [{ bar: 4, bpm: 60 }] });
  check("kaart: wisselt", A.changes, true);
  check("kaart: maten naar seconden", [0, 1, 2, 3, 4, 4.5, 5].map((b) => A.sec(b)), [0, 2, 4, 5.5, 7, 8.5, 10]);
  check("kaart: seconden naar maten", nearAll([0, 3, 4, 5.5, 7, 8.5, 10].map((t) => A.bar(t)), [0, 1.5, 2, 3, 4, 4.5, 5]), true);
  check("kaart: kwartnoten (4 + 4 + 3)", A.qAt(3), 11);
  check("kaart: tempo op een plek", [A.bpmAt(3.9), A.bpmAt(4)], [120, 60]);
  check("kaart: maatsoort op een plek", [A.meterAt(1.5), A.meterAt(2)], [{ num: 4, den: 4 }, { num: 3, den: 4 }]);
  check("kaart: duur van een maat", [A.barSeconds(1), A.barSeconds(3), A.barSeconds(4)], [2, 1.5, 3]);
  check("kaart: tellen van een 3/4-maat", nearAll(A.beatsIn(2), [2, 2 + 1 / 3, 2 + 2 / 3]), true);
  // Teller: halverwege maat 3 (index 2) in 3/4 is tel 2 en een halve: 3| 2| 480.
  check("kaart: teller in 3/4", A.bbt(2.5), { bar: 3, beat: 2, tick: 480 });
  // Raster kwartnoot in 3/4: stapjes van 1/3 maat. 2,4 ligt het dichtst bij 2 + 1/3.
  check("kaart: raster in 3/4", near(A.snap(2.4, 0.25), 2 + 1 / 3), true);
  check("kaart: raster in 4/4 zoals altijd", A.snap(1.37, 0.25), 1.25);
  // 6/8: een kwartnoot-raster is twee achtsten, een maat heeft 3 kwartnoten.
  const six = new TimeMap({ bpm: 120, meters: [{ bar: 0, num: 6, den: 8 }] });
  check("6/8: een maat is 1,5 s op 120", six.sec(1), 1.5);
  check("6/8: zes tellen", six.beatsIn(0).length, 6);

  // Kaart B: 60 bpm, en in twee maten (acht kwartnoten) geleidelijk naar 120.
  // Het tempo stijgt 7,5 bpm per kwartnoot. Tijd = (60 / 7,5) x ln(tempo eind / tempo begin):
  // maat 0 tot 2: 8 x ln 2 = 5,545177 s; maat 0 tot 1 (90 bpm): 8 x ln 1,5 = 3,243721 s.
  // Daarna vast 120: maat 3 begint op 5,545177 + 2.
  const B = new TimeMap({ bpm: 60, tempos: [{ bar: 2, bpm: 120, ramp: true }] });
  check("ramp: maat 1", near(B.sec(1), 3.243721), true);
  check("ramp: maat 2", near(B.sec(2), 5.545177), true);
  check("ramp: maat 3", near(B.sec(3), 7.545177), true);
  check("ramp: tempo halverwege", B.bpmAt(1), 90);
  check("ramp: terug van seconden", nearAll([1, 1.7, 2, 2.5].map((b) => B.bar(B.sec(b))), [1, 1.7, 2, 2.5], 1e-9), true);
  // Een ramp naar beneden: 120 naar 60, zelfde getallen omgekeerd (8 x ln 2 = 5,545177 s).
  const B2 = new TimeMap({ bpm: 120, tempos: [{ bar: 2, bpm: 60, ramp: true }] });
  check("ramp omlaag: maat 2", near(B2.sec(2), 5.545177), true);

  // Opruimen: niet op maat 0, op volgorde, dubbel op dezelfde plek telt de laatste.
  check("tempo's opruimen", cleanTempos([{ bar: 3, bpm: 90 }, { bar: 0, bpm: 70 }, { bar: 1, bpm: 1000 }, { bar: 3, bpm: 100, ramp: true }]), [{ bar: 1, bpm: 400 }, { bar: 3, bpm: 100, ramp: true }]);
  check("maatsoorten opruimen", cleanMeters([{ bar: 4.4, num: 7, den: 8 }, { bar: 2, num: 3, den: 3 }, { bar: 1, num: 0, den: 4 }]), [{ bar: 4, num: 7, den: 8 }]);
  // Zonder wisselingen rekent de kaart precies zoals vroeger: maat x 240 / bpm.
  const C = constantMap(92);
  check("vast: zoals vroeger", [C.sec(12), C.changes], [12 * (240 / 92), false]);

  // Regions op kaart A (zonder tape-stand): een seconde in het bestand is een seconde.
  const RA = plainTime(A);
  const R = (id: string, start: number, offset: number, length: number) => ({ id, takeId: "t", start, offset, length, fadeIn: 0, fadeOut: 0 });
  // Begint op maat 1 (2 s), duurt 4 s: tot 6 s. Maat 2 is 4 s, dan 2 s in 3/4 op 120 = 1 1/3 maat.
  const ra = R("a", 1, 0, 4);
  check("tempokaart: eind van een region", near(regionEnd(ra, RA), 3 + 1 / 3), true);
  // Knippen op maat 3 (5,5 s): links 3,5 s, rechts 0,5 s vanaf 3,5 in het bestand.
  check("tempokaart: knippen", splitRegion([ra], "a", 3, RA, "b").map((x) => [x.start, x.offset, x.length]), [[1, 0, 3.5], [3, 3.5, 0.5]]);
  // Bijsnijden: eind naar maat 2 (4 s) is 2 s lang; begin naar maat 2 begint 2 s verder in het bestand.
  check("tempokaart: eind verleggen", trimEnd(ra, 2, RA, 10).length, 2);
  check("tempokaart: begin verleggen", [trimStart(ra, 2, RA).offset, trimStart(ra, 2, RA).length], [2, 2]);

  // Tape-stand met een wisseling: op 120 bpm speelt een take van 60 twee keer zo snel, op 60 gewoon.
  const tk = [{ id: "s", bpm: 60, trackId: "t", startBar: 0, offsetMs: 0, durationMs: 60000, barCount: 10 }] as unknown as Parameters<typeof regionsOf>[1];
  const song = { bpm: 120, tape: true, tempos: [{ bar: 4, bpm: 60 }], meters: [{ bar: 2, num: 3, den: 4 }], key: cMajor, sections: [], tracks: [] } as unknown as Parameters<typeof regionsOf>[0];
  const tt = regionTime(song, tk);
  check("tape en kaart: snelheden", [tt.rate({ ...R("x", 0, 0, 1), takeId: "s" }), tt.rate({ ...R("y", 4, 0, 1), takeId: "s" })], [2, 1]);
  // Op maat 4 (7 s) 6 s uit het bestand op snelheid 1: tot 13 s = maat 5 (10 s) + 1 maat (3 s) = maat 6.
  check("tape en kaart: eind", near(regionEnd({ ...R("y", 4, 0, 6), takeId: "s" }, tt), 6), true);

  // Drums op kaart A: een patroon (vier kwartnoten) met een kick op 1 en 3, in een blok
  // van maat 2 tot 4 (zes kwartnoten in 3/4, op 120: een kwartnoot is 0,5 s, het blok begint op 4 s).
  // Kicks op kwartnoot 0, 2 en 4 van het blok (6 is het eind): 4, 5 en 6 s.
  const pat = { id: "p", name: "p", steps: 16, swing: 0.5, swingOn: 16 as const, hits: { k: [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0] } };
  const dclip = { id: "c", patternId: "p", start: 2, bars: 2 };
  check("tempokaart: drums in 3/4", hitsInRange([dclip], [pat], 0, 10, 0, A).map((h) => h.time), [4, 5, 6]);
  // Knippen op maat 3: de rechterhelft begint drie kwartnoten in het patroon (0,75 patroonmaat).
  const [, dr] = splitClip(dclip, 3, "r", A)!;
  check("tempokaart: drumblok knippen", dr.offset, 0.75);
  check("tempokaart: rechterhelft klinkt als het geheel", hitsInRange([dr], [pat], 0, 10, 0, A).map((h) => h.time), [6]);

  // MIDI op kaart A: een blok op maat 2 van één maat 3/4 heeft drie tellen. Een noot op tel 2,5 van een tel
  // wordt ingekort tot 0,5 tel; op 120 begint hij op 4 + 1,25 = 5,25 s en duurt hij 0,25 s.
  const mclip = { id: "m", start: 2, bars: 1, notes: [{ id: "n", pitch: 60, start: 2.5, length: 1, vel: 100 }] };
  check("tempokaart: MIDI in seconden", notesInSeconds([mclip], A), [{ start: 5.25, length: 0.25, pitch: 60, vel: 100 }]);
  // Over de tempowissel heen: een blok op maat 3 van twee maten, een noot op tel 3 (maat 4 = 7 s, op 60 een tel 1 s).
  const mclip2 = { id: "m2", start: 3, bars: 2, notes: [{ id: "n", pitch: 62, start: 3, length: 1, vel: 90 }] };
  check("tempokaart: MIDI na een tempowissel", notesInSeconds([mclip2], A), [{ start: 7, length: 1, pitch: 62, vel: 90 }]);

  // Tellers op kaart A: maat 4,5 is 8,5 s.
  check("tempokaart: min:sec", formatMinSec(4.5, A), "0:08.500");
  check("tempokaart: teller", formatBbt(4.5, A), "5| 2| 480");
}

// -------------------------------------------------------------------------
// Stilte weghalen (keepParts, docs/offline.md). Met de hand: 120 bpm is 2 s per maat. Region op maat 1,
// uit het bestand van 0,5 tot 4,5 s, fade in 0,1 en uit 0,2. Geluid op 0,3-1,0 / 2,0-2,6 / 4,4-5,0 s.
{
  const T = plainTime(constantMap(120));
  const r = { id: "a", takeId: "t", start: 1, offset: 0.5, length: 4, fadeIn: 0.1, fadeOut: 0.2 };
  let n = 0;
  const parts = keepParts(r, [[0.3, 1.0], [2.0, 2.6], [4.4, 5.0]], T, () => `n${++n}`);
  // Geknipt op de region: 0,5-1,0 (begint op de oude rand: zijn fade in), 2,0-2,6, 4,4-4,5 (eindigt op de oude rand).
  check("stilte weghalen: id's", parts.map((x) => x.id), ["a", "n1", "n2"]);
  check("stilte weghalen: plek in maten (1 + (van - 0,5) / 2)", parts.map((x) => Math.round(x.start * 1000) / 1000), [1, 1.75, 2.95]);
  check("stilte weghalen: offset en lengte", parts.map((x) => [x.offset, Math.round(x.length * 1000) / 1000]), [[0.5, 0.5], [2.0, 0.6], [4.4, 0.1]]);
  // Fades: aan een oude rand de oude fade, elders 5 ms. Het laatste stuk is 0,1 s maar wordt minstens MIN_LENGTH (0,05) lang: blijft 0,1.
  // Zijn fade uit is 0,2 maar niet langer dan de helft (0,05).
  check("stilte weghalen: fades", parts.map((x) => [Math.round(x.fadeIn * 1000) / 1000, Math.round(x.fadeOut * 1000) / 1000]), [[0.1, 0.005], [0.005, 0.005], [0.005, 0.05]]);
  check("stilte weghalen: niets gevonden", keepParts(r, [[6, 7]], T, () => "x"), []);
}

// -------------------------------------------------------------------------
// Elastische regions (docs/stretch.md). Met de hand: 120 bpm is 0,5 s per tel, 2 s per maat.
// Region x: maat 1, bestand 0 tot 4 s (8 tellen, 2 maten).
{
  const A = plainTime(constantMap(120));
  const B = plainTime(constantMap(60));
  // C: 120 bpm, vanaf maat 2 (tel 8) 60 bpm.
  const C = plainTime(new TimeMap({ bpm: 120, tempos: [{ bar: 2, bpm: 60 }] }));
  const x = { id: "a", takeId: "t", start: 1, offset: 0, length: 4, fadeIn: 0, fadeOut: 0 };
  const e = setElastic(x, true, A);
  check("elastisch: aan houdt het tempo waarop hij klinkt", e.elastic, { bpm: 120 });
  check("elastisch: uit haalt het weg", setElastic(e, false, A), x);
  check("elastisch: op 60 bpm nog steeds 2 maten", regionEnd(e, B), 3);
  check("elastisch: niet elastisch op 60 bpm 1 maat", regionEnd(x, B), 2);
  check("elastisch: over een tempowissel 8 tellen", regionEnd(e, C), 3);
  // Warp op C: tel 4 is 0 s, tel 8 is 2 s (bestand 2 s), tel 12 is 2 + 4 x 1 = 6 s (bestand 4 s).
  check("elastisch: warp over een tempowissel", elasticWarp(C, e), [[0, 0], [2, 2], [6, 4]]);
  check("elastisch: warp op 60 bpm (twee keer zo traag)", elasticWarp(B, e), [[0, 0], [8, 4]]);
  check("elastisch: gewone region heeft geen warp", elasticWarp(A, x), []);
  // Knippen op maat 2 (C): links 4 tellen = 2 s van het bestand, rechts de rest.
  check("elastisch: knippen", splitRegion([e], "a", 2, C, "n"), [{ ...e, length: 2 }, { ...e, id: "n", start: 2, offset: 2, length: 2 }]);
  // Uitrekken tot maat 4: 12 tellen over 4 s bestand is 180 per minuut.
  const s1 = stretchTo(x, 1, 4, A);
  check("TCE: tempo van het bestand", s1.elastic, { bpm: 180 });
  check("TCE: eind", regionEnd(s1, A), 4);
  check("TCE van links: eind blijft, begin op 0", stretchTo(x, 0, 3, A, true).start, 0);
  // Begrensd op een kwart tot vier keer het tempo (30 tot 480). Tot maat 1,1 zou 0,4 tel over 4 s zijn
  // (6 per minuut): dat wordt 30, dus 4 s x 30 / 60 = 2 tellen, eind op maat 1,5.
  check("TCE: begrensd", regionEnd(stretchTo(x, 1, 1.1, A), A), 1.5);
  check("transponeren: op een cent", setPitch(x, 3.456).pitch, 3.46);
  check("transponeren: hoogstens twee octaven", setPitch(x, 30).pitch, 24);
  check("transponeren: nul haalt het weg", setPitch({ ...x, pitch: 2 }, 0), x);
  check("transponeren: invoer", ["3", "-1.5", "25c", "-1 st 50 ct", "+2", "abc"].map(parseSemitones), [3, -1.5, 0.25, -1.5, 2, null]);
}

if (failures > 0) {
  console.log(`\n${failures} controle(s) mislukt.`);
  process.exit(1);
}
console.log("Alle theoriecontroles kloppen.");
