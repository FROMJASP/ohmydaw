// Kanaalnamen van de geluidskaart (docs/channelnames.md): stam, paren, labels en groepen, tegen waarden die met de
// hand zijn uitgeschreven. npx tsx scripts/verify-channelnames.ts
import { channelText, groupChannels, pairName, splitName } from "../src/lib/channelNames";
import { outLabel } from "../src/lib/cue";
import { hwChannels } from "../src/lib/hwInsert";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "OK  " : "FOUT"} ${name}: ${JSON.stringify(actual)}${ok ? "" : ` (verwacht ${JSON.stringify(expected)})`}`);
}

check("stam en staart", ["Mic/Line 1", "ADAT 3", "Monitor L", "S/PDIF R", "ADAT3", "Channel", "Hi-Z 2", "Phones 1 L", "Talkback"].map(splitName), [
  ["Mic/Line", "1"], ["ADAT", "3"], ["Monitor", "L"], ["S/PDIF", "R"], ["ADAT", "3"], ["Channel", ""], ["Hi-Z", "2"], ["Phones 1", "L"], ["Talkback", ""],
]);
check("paren", [pairName("Monitor L", "Monitor R"), pairName("Mic/Line 1", "Mic/Line 2"), pairName("Mic/Line 8", "ADAT 1"), pairName("", "ADAT 2"), pairName("", ""), pairName("Phones 1 L", "Phones 1 R")], [
  "Monitor L/R", "Mic/Line 1/2", "Mic/Line 8 + ADAT 1", "ADAT 2", "", "Phones 1 L/R",
]);
const names = ["Mic/Line 1", "Mic/Line 2", "Mic/Line 3", "ADAT 1", "ADAT 2", ""];
check("labels", [channelText(names, 0, false, "In 1"), channelText(names, 0, true, "In 1-2"), channelText(names, 5, false, "In 6"), channelText(undefined, 2, false, "In 3"), channelText([], 2, true, "In 3-4")], [
  "1 Mic/Line 1", "1-2 Mic/Line 1/2", "In 6", "In 3", "In 3-4",
]);
// Groepen: Mic/Line 0..2 (paar 0), ADAT 3..4 (paar 4 begint in ADAT), kanaal 5 zonder naam onder Other.
check("groepen", groupChannels(names, 6), [
  { name: "Mic/Line", mono: [0, 1, 2], pairs: [0, 2] },
  { name: "ADAT", mono: [3, 4], pairs: [4] },
  { name: "Other", mono: [5], pairs: [] },
]);
check("geen namen: één lijst zoals vroeger", groupChannels(undefined, 3), [{ name: "", mono: [0, 1, 2], pairs: [0] }]);
check("één stam: niet groeperen", groupChannels(["In 1", "In 2", "In 3"], 3), [{ name: "", mono: [0, 1, 2], pairs: [0] }]);
check("uitgang", [outLabel(2), outLabel(2, ["Main L", "Main R", "Phones L", "Phones R"]), outLabel(4, ["Main L"])], ["Out 3-4", "3-4 Phones L/R", "Out 5-6"]);
check("hardware-insert", hwChannels(4, true, 0, ["A 1", "A 2", "ADAT 1", "ADAT 2"]).map((c) => c.label), ["1-2 A 1/2", "3-4 ADAT 1/2"]);
check("hardware-insert zonder namen", hwChannels(3, false, 0).map((c) => c.label), ["1", "2", "3"]);

if (failures) {
  console.log(`\n${failures} fout(en)`);
  process.exit(1);
}
console.log("\nKanaalnamen kloppen.");
