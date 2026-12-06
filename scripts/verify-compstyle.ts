// Comping-stijlen (docs/comping.md, "Per DAW"): letters, kleuren per take, volgorde en namen van de banen, promoten,
// een take per stuk wisselen en Position/Length zoals in Logic. Tegen waarden die met de hand zijn uitgeschreven.
// npx tsx scripts/verify-compstyle.ts
import { COMP_STYLE, COMP_STYLES, cleanCompStyle, compLetter, compNameFor, compStyle, cycleTake, laneName, laneOrder, logicLen, logicPos, promoteSpan, takeColor } from "../src/lib/compStyle";
import { cleanLayout, LAYOUT_TEMPLATES } from "../src/lib/layout";
import { regionTime, type Region } from "../src/lib/regions";
import type { SongData } from "../src/lib/song";
import { timeMap } from "../src/lib/tempoMap";

let failures = 0;
function check(name: string, ok: boolean, detail: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? "OK  " : "FOUT"} ${name}: ${JSON.stringify(detail)}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Letters zoals kolommen in een spreadsheet.
check("letters", same([0, 1, 25, 26, 27, 701, 702].map(compLetter), ["A", "B", "Z", "AA", "AB", "ZZ", "AAA"]), [0, 1, 25, 26, 27, 701, 702].map(compLetter));
check("namen: Logic met letter", compNameFor(COMP_STYLE.logic, 1, (n) => `Comp ${n}`) === "Comp A" && compNameFor(COMP_STYLE.logic, 2, (n) => `Comp ${n}`) === "Comp B", null);
check("namen: OhMyDAW gewoon", compNameFor(COMP_STYLE.ohmydaw, 2, (n) => `Comp ${n}`) === "Comp 2", null);

// Kleuren: vanaf de kleur na die van het spoor, rond.
const pal = ["a", "b", "c"];
check("kleur per take", same([0, 1, 2, 3].map((k) => takeColor(pal, 1, k)), ["c", "a", "b", "c"]), null);
check("kleur per take vanaf de laatste", takeColor(pal, 2, 0) === "a", takeColor(pal, 2, 0));

// Volgorde en namen.
check("nieuwste boven", same(laneOrder([1, 2, 3], true), [3, 2, 1]) && same(laneOrder([1, 2, 3], false), [1, 2, 3]), null);
check("Pro Tools: playlist", laneName(COMP_STYLE.protools, 2, "Take 3", "Vocal") === "Vocal.03", laneName(COMP_STYLE.protools, 2, "Take 3", "Vocal"));
check("Studio One: laag", laneName(COMP_STYLE.studioone, 0, "Take 1", "Vocal") === "Layer 1", null);
check("Logic: de take", laneName(COMP_STYLE.logic, 3, "Take 4", "Vocal") === "Take 4", null);

// Promoten: de keuze (in volgorde), anders de hele take (tot en met de laatste maat).
check("promote: keuze", same(promoteSpan({ from: 3.5, to: 2.25 }, { from: 2, to: 5 }), [2.25, 3.5]), null);
check("promote: zonder keuze de hele take", same(promoteSpan(null, { from: 2, to: 5 }), [2, 6]), null);
check("promote: een lege keuze telt niet", same(promoteSpan({ from: 3, to: 3 }, { from: 2, to: 5 }), [2, 6]), null);

// Een take per stuk: 120 tellen per minuut, een maat is 2 s. De comp: A in maat 0, B in maat 1.
const rt = regionTime({ title: "t", bpm: 120, sections: [] } as unknown as SongData, []);
const R = (x: Partial<Region>): Region => ({ id: "?", takeId: "A", start: 0, offset: 0, length: 0, fadeIn: 0, fadeOut: 0, ...x });
const comp = [R({ id: "a", takeId: "A", start: 0, length: 2 }), R({ id: "b", takeId: "B", start: 1, offset: 2, length: 2 })];
const order = [{ id: "C", from: 0, to: 2 }, { id: "B", from: 0, to: 2 }, { id: "A", from: 0, to: 1 }];
check("volgende take voor maat 1: A", same(cycleTake(comp, 1.5, order, 1, rt), { from: 1, to: 2, takeId: "A" }), cycleTake(comp, 1.5, order, 1, rt));
check("vorige take voor maat 1: C", same(cycleTake(comp, 1.5, order, -1, rt), { from: 1, to: 2, takeId: "C" }), cycleTake(comp, 1.5, order, -1, rt));
const short = [{ id: "C", from: 0, to: 2 }, { id: "B", from: 0, to: 2 }, { id: "A", from: 0, to: 0 }];
check("een take die het stuk niet heeft wordt overgeslagen", same(cycleTake(comp, 1.5, short, 1, rt), { from: 1, to: 2, takeId: "C" }), cycleTake(comp, 1.5, short, 1, rt));
check("niets onder de cursor", cycleTake(comp, 3.5, order, 1, rt) === null, null);

// Position en Length uit het beeld van Logic: "1 3 3 157" is 2 tellen, 2 zestienden en 156 ticks in maat 1;
// "0 2 0 186" is 2 tellen en 186 ticks. In 4/4 is een tel een kwart maat.
const map = timeMap({ title: "t", bpm: 120, sections: [] } as unknown as SongData);
const pos = (2 + 2 * 0.25 + 156 / 960) / 4;
check("Position", logicPos(map, pos) === "1 3 3 157", logicPos(map, pos));
check("Position van het begin", logicPos(map, 0) === "1 1 1 1", logicPos(map, 0));
check("Length", logicLen(map, pos, pos + (2 + 186 / 960) / 4) === "0 2 0 186", logicLen(map, pos, pos + (2 + 186 / 960) / 4));
check("Length over maten", logicLen(map, 3, 8.25) === "5 1 0 0", logicLen(map, 3, 8.25));

// In de indeling: alleen bekende stijlen; de DAW-indelingen nemen hun stijl mee.
check("schoonmaken", cleanCompStyle("logic") === "logic" && cleanCompStyle("x") === undefined && cleanLayout({ comping: "nope" }).comping === undefined && cleanLayout({ comping: "reaper" }).comping === "reaper", null);
check("indelingen", LAYOUT_TEMPLATES.protools.parts.comping === "protools" && LAYOUT_TEMPLATES.logic.parts.comping === "logic" && LAYOUT_TEMPLATES.ableton.parts.comping === "ableton" && LAYOUT_TEMPLATES.default.parts.comping === "ohmydaw", null);
check("zonder keuze OhMyDAW", compStyle(undefined) === COMP_STYLE.ohmydaw, null);
// Elke stijl verschilt van elke andere (anders is hij overbodig).
const sigs = COMP_STYLES.map((id) => JSON.stringify({ ...COMP_STYLE[id], name: "" }));
check("elke stijl anders", new Set(sigs).size === COMP_STYLES.length, sigs.length);

if (failures) {
  console.log(`\n${failures} fout(en)`);
  process.exit(1);
}
console.log("\nverify-compstyle: alles klopt");
