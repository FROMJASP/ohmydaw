// Controles voor muis per handeling (stap 9c van docs/regions-ux.md). Draait in `pnpm verify:theory`.
// Verwachte waarden met de hand.

import { clashes, cleanMouse, holds, modsOf, MOUSE_TEMPLATES, normalizeMods, pickAction } from "../src/lib/mouseMods";
import { withStretch } from "../src/components/studio/RegionClip";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}
const ev = (k: string) => ({ altKey: k.includes("a"), shiftKey: k.includes("s"), metaKey: k.includes("m"), ctrlKey: k.includes("c") });
check("volgorde", normalizeMods("Shift+Alt+Mod"), "Alt+Mod+Shift".split("+").sort((a, b) => ["Mod", "Ctrl", "Alt", "Shift"].indexOf(a) - ["Mod", "Ctrl", "Alt", "Shift"].indexOf(b)).join("+"));
check("onbekend weg", normalizeMods("Alt+Hyper"), "Alt");
// Mac: Cmd is Mod, Ctrl is Ctrl. Elders: Ctrl is Mod, Cmd telt niet.
check("mac", modsOf(ev("mca"), true), "Mod+Ctrl+Alt");
check("windows", modsOf(ev("mca"), false), "Mod+Alt");
// Minstens de toetsen: Alt+Shift houdt ook Alt vast; leeg is nooit.
check("houdt vast", holds(ev("as"), "Alt", true), true);
check("niet genoeg", holds(ev("a"), "Alt+Shift", true), false);
check("leeg is nooit", holds(ev(""), "", true), false);
// Een vreemde instelling wordt de standaard, een goede blijft.
check("opruimen", cleanMouse({ free: "Shift", slip: "Hyper", razor: 3 }), { free: "Shift", slip: "Alt+Mod", stretch: "Mod", razor: "Alt+Shift", razorAdd: "Mod", scrub: "Mod+Shift", layerDrop: "Shift", replaceDrop: "Alt" });
// Een keuze uit de lijst blijft na opslaan en herladen staan, in welke volgorde ook geschreven.
check("keuze blijft", cleanMouse({ razor: "Alt+Mod", scrub: "Shift+Mod+Alt", free: "Ctrl+Alt" }), { free: "Ctrl+Alt", slip: "Alt+Mod", stretch: "Mod", razor: "Alt+Mod", razorAdd: "Mod", scrub: "Alt+Mod+Shift", layerDrop: "Shift", replaceDrop: "Alt" });
check("botsing", clashes({ ...MOUSE_TEMPLATES.makemusic, slip: "Alt+Shift" }), [["slip", "razor"]]);
// Cmd+Shift is scrub; Alt+Shift+Cmd (razor plus een extra gebied) houdt beide vast: even lang, razor staat eerst.
check("scrub", pickAction(ev("smc"), ["razor", "scrub"], MOUSE_TEMPLATES.makemusic, false), "scrub");
check("extra razor-gebied is geen scrub", pickAction(ev("asmc"), ["razor", "scrub"], MOUSE_TEMPLATES.makemusic, false), "razor");
// Langer wint: scrub op Alt+Cmd+Shift gaat voor razor op Alt+Shift, en botst dan met razor plus "erbij".
check("langste wint", pickAction(ev("asmc"), ["razor", "scrub"], { ...MOUSE_TEMPLATES.makemusic, scrub: "Alt+Mod+Shift" }, false), "scrub");
check("laag en vervangen niet gelijk", clashes({ ...MOUSE_TEMPLATES.makemusic, replaceDrop: "Shift" }), [["layerDrop", "replaceDrop"]]);
check("botsing met erbij", clashes({ ...MOUSE_TEMPLATES.makemusic, scrub: "Alt+Mod+Shift" }), [["scrub", "razorAdd"]]);
check("alleen razor", pickAction(ev("as"), ["razor", "scrub"], MOUSE_TEMPLATES.makemusic, false), "razor");
check("niets", pickAction(ev("s"), ["razor", "scrub"], MOUSE_TEMPLATES.makemusic, false), null);
check("templates zonder botsing", Object.values(MOUSE_TEMPLATES).map((m) => clashes(m).length), [0, 0, 0, 0, 0, 0]);
// De zones met de standaard (geen localStorage hier): Cmd op de rand rekt uit, Alt+Cmd in het midden schuift.
// Cmd en Ctrl allebei, zodat het op de Mac en elders (CI) hetzelfde is.
check("rand met Cmd", withStretch("trimEnd", ev("mc")), "stretchEnd");
check("midden met Alt+Cmd", withStretch("move", ev("amc")), "slip");
check("zonder toetsen", withStretch("trimStart", ev("")), "trimStart");

if (failures) {
  console.log(`\n${failures} controle(s) mislukt (muis per handeling).`);
  process.exit(1);
}
console.log("Muis per handeling: alle controles kloppen.");
