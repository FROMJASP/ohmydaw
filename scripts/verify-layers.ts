// Instrumentlagen en slepen uit de browser (docs/layers.md): het rekenwerk van instLayers.ts en deviceDrop.ts, en wat
// de motor krijgt, tegen waarden die met de hand zijn uitgeschreven. npx tsx scripts/verify-layers.ts
import { addLayer, cleanLayers, inLayer, keyName, layerKeys, layersOf, layerInstId, MAX_LAYERS, parseInstId, parseKey, removeLayer, setLayerInst, setLayerMix, type InstrumentLayer } from "../src/lib/instLayers";
import { planDrop, canLayerOn } from "../src/lib/deviceDrop";
import { buildSpec, freezeKey, tapSpec } from "../src/lib/nativeSpec";
import type { SongData, TrackSpec } from "../src/lib/song";
import type { Instrument } from "../src/lib/midi";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "OK  " : "FOUT"} ${name}: ${JSON.stringify(actual)}${ok ? "" : ` (verwacht ${JSON.stringify(expected)})`}`);
}

const keys: Instrument = { type: "synth", preset: "keys" };
const bass: Instrument = { type: "synth", preset: "bass" };
const pad = { type: "synth", preset: "pad" } as const;
const surge = { type: "plugin", plugin: { format: "clap", path: "/x/Surge XT.clap", id: "org.surge", name: "Surge XT" }, state: "QUJD" } as const;

// Bereik: zonder velden alles; een hoogste toets onder de laagste wordt de laagste; buiten 0..127 geknipt.
check("bereik leeg", layerKeys({}), [0, 127, 0, 127]);
check("bereik omgedraaid", layerKeys({ lo: 70, hi: 60 }), [70, 70, 0, 127]);
check("bereik geknipt", layerKeys({ lo: -5, hi: 300, vlo: 40, vhi: 20 }), [0, 127, 40, 40]);
check("in de laag", [inLayer({ pitch: 59, vel: 100 }, { hi: 59 }), inLayer({ pitch: 60, vel: 100 }, { hi: 59 }), inLayer({ pitch: 60, vel: 30 }, { vlo: 31 })], [true, false, false]);

// Toetsnamen: C4 is 60 (zoals de piano roll), C-1 is 0, G9 is 127.
check("toetsnamen", [keyName(60), keyName(0), keyName(127), keyName(61)], ["C4", "C-1", "G9", "C#4"]);
check("toetsen lezen", [parseKey("C4"), parseKey("c#3"), parseKey("Eb3"), parseKey("C-1"), parseKey("36"), parseKey("H2"), parseKey("128")], [60, 49, 51, 0, 36, null, null]);

// Namen in de motor: de eerste laag heet als zonder lagen.
check("plug-in-namen", [layerInstId("t", "main"), layerInstId("t", "ab12")], ["inst:t", "inst:t:ab12"]);
check("terug lezen", [parseInstId("inst:t"), parseInstId("inst:t:ab12"), parseInstId("fx1")], [{ track: "t", layer: "main" }, { track: "t", layer: "ab12" }, null]);

// Erbij en weg.
const T = (t: Partial<TrackSpec>): TrackSpec => ({ name: t.id!, channel: 0, armed: false, ...t }) as TrackSpec;
const bare = T({ id: "t" });
check("zonder instrument wordt het het instrument", addLayer(bare, pad, "l1"), { ...bare, instrument: pad });
const two = addLayer(T({ id: "t", instrument: keys }), pad, "l1");
check("laag erbij", two.layers, [{ id: "l1", inst: pad }]);
check("lagen zien", layersOf(two).map((l) => [l.id, l.inst.type === "synth" ? l.inst.preset : "", l.instId, l.main]), [["main", "keys", "inst:t", true], ["l1", "pad", "inst:t:l1", false]]);
check("kit heeft geen lagen", layersOf(T({ id: "t", instrument: { type: "drums" }, layers: [{ id: "l1", inst: pad }] })).length, 0);
let full = T({ id: "t", instrument: keys });
for (let i = 0; i < 10; i++) full = addLayer(full, pad, `l${i}`);
check("hooguit MAX_LAYERS", layersOf(full).length, MAX_LAYERS);
// De eerste weg: de volgende wordt de eerste, met zijn instellingen.
const three = { ...T({ id: "t", instrument: keys, layerMain: { db: -3 } }), layers: [{ id: "a", inst: bass, db: -6, hi: 59 }, { id: "b", inst: pad }] as InstrumentLayer[] };
const noMain = removeLayer(three, "main");
check("eerste weg", [noMain.instrument, noMain.layerMain, noMain.layers?.map((l) => l.id)], [bass, { db: -6, hi: 59 }, ["b"]]);
const one = removeLayer(removeLayer(three, "a"), "b");
check("laatste laag weg: geen lagen meer", [one.layers, one.layerMain, one.instrument], [undefined, undefined, keys]);
check("instrument van een laag", setLayerInst(three, "b", surge).layers?.[1].inst, surge);
// Mix: standaardwaarden verdwijnen, de rest blijft; aanslag 1 is hetzelfde als alles.
check("mix", setLayerMix(three, "a", { db: 0, pan: 0.5, lo: 0, mute: true }).layers?.[0], { id: "a", inst: bass, pan: 0.5, mute: true, hi: 59 });
check("mix eerste", setLayerMix(three, "main", { db: 0 }).layerMain, undefined);
check("opruimen", cleanLayers([{ id: "a", inst: pad, db: 2, hi: 200 }, { id: "main", inst: pad }, { id: "x:y", inst: pad }, { id: "k", inst: { type: "drums" } }, { id: "a", inst: pad }, "rommel"]), [{ id: "a", inst: pad, db: 2 }]);

// Loslaten uit de browser.
const synthDev = { kind: "synth", preset: "pad" } as const;
const kitDev = { kind: "kit" } as const;
const fxDev = { kind: "fx", fx: "reverb" } as const;
const plugInst = { kind: "plugin", plugin: { format: "clap", path: "/x", id: "x", name: "Surge XT", vendor: "", version: "", features: [], instrument: true }, instrument: true } as never;
check("effect op een spoor", planDrop(fxDev, { instrument: keys }), "insert");
check("effect op de master", planDrop(fxDev, { master: true }), "insert");
check("instrument op de master: nee", planDrop(synthDev, { master: true }), null);
check("effect op een groep, niet op een map of VCA", [planDrop(fxDev, { box: "group" }), planDrop(fxDev, { box: "folder" }), planDrop(fxDev, { box: "vca" })], ["insert", null, null]);
check("instrument op een groep: nee", planDrop(synthDev, { box: "group" }), null);
check("instrument op een leeg spoor", planDrop(plugInst, { instrument: null }), "instrument");
check("instrument op een spoor met instrument: kiezen", planDrop(synthDev, { instrument: keys }), "ask");
check("met de laag-toets", planDrop(synthDev, { instrument: keys }, "layer"), "layer");
check("met de vervang-toets", planDrop(synthDev, { instrument: keys }, "replace"), "replace");
check("kit als laag kan niet: kiezen", [planDrop(kitDev, { instrument: keys }, "layer"), canLayerOn(kitDev, { instrument: keys })], ["ask", false]);
check("op een kit geen laag", canLayerOn(synthDev, { instrument: { type: "drums" } }), false);
check("vol: geen laag", [planDrop(synthDev, { instrument: keys, layers: MAX_LAYERS }, "layer"), canLayerOn(synthDev, { instrument: keys, layers: MAX_LAYERS })], ["ask", false]);
check("lege plek: nieuw spoor", [planDrop(fxDev, { fresh: true }), planDrop(synthDev, { fresh: true })], ["newTrack", "newTrack"]);

// Naar de motor: het spoor speelt zelf geen noten, elke laag is een sub-spoor in zijn ingang met de fader, pan en
// noten van de laag (gefilterd op het bereik). Een gedempte laag is niet hoorbaar; een gedempt spoor ook zijn lagen niet.
const song = {
  title: "t", bpm: 120, sections: [{ name: "A", bars: [{ chords: [] }, { chords: [] }] }],
  tracks: [
    T({ id: "t", volumeDb: -2, instrument: keys, layerMain: { hi: 59, pan: -0.5 }, layers: [{ id: "b", inst: surge, db: -6, lo: 60, vlo: 64 }, { id: "c", inst: pad, mute: true }] }),
    T({ id: "u", instrument: bass }),
  ],
  midiClips: {
    t: [{ id: "m", start: 0, bars: 1, notes: [
      { id: "n1", pitch: 48, start: 0, length: 1, vel: 100 },
      { id: "n2", pitch: 72, start: 1, length: 1, vel: 100 },
      { id: "n3", pitch: 72, start: 2, length: 1, vel: 50 },
    ] }],
    u: [{ id: "m2", start: 0, bars: 1, notes: [{ id: "n4", pitch: 40, start: 0, length: 1, vel: 90 }] }],
  },
} as unknown as SongData;
const spec = buildSpec({ song, takes: [], stems: {}, audible: (id) => id !== "u", fx: true });
const of = (id: string) => spec.tracks.find((t) => t.id === id);
check("sporen in de spec", spec.tracks.map((t) => t.id), ["t", "u", "t:main", "t:b", "t:c"]);
check("spoor zelf: geen noten of instrument, wel zijn fader", [of("t")?.notes, of("t")?.instrument, of("t")?.volumeDb], [undefined, undefined, -2]);
check("eerste laag: onder C4, pan, naam van de plug-in", [of("t:main")?.notes?.map((n) => n.pitch), of("t:main")?.pan, of("t:main")?.volumeDb, of("t:main")?.layer], [[48], -0.5, 0, { of: "t", instId: "inst:t", keys: [0, 59, 0, 127] }]);
check("tweede laag: vanaf C4 en aanslag 64, plug-in met toestand", [of("t:b")?.notes?.map((n) => n.pitch), of("t:b")?.volumeDb, of("t:b")?.layer?.instId, (of("t:b")?.instrument as { plugin?: { state?: string } })?.plugin?.state], [[72], -6, "inst:t:b", "QUJD"]);
check("gedempte laag", of("t:c")?.audible, false);
check("spoor zonder lagen blijft gewoon", [of("u")?.notes?.length, of("u")?.instrument?.type, of("u")?.layer], [1, "synth", undefined]);
const muted = buildSpec({ song, takes: [], stems: {}, audible: (id) => id !== "t", fx: true });
check("gedempt spoor: lagen stil", muted.tracks.filter((t) => t.layer).map((t) => t.audible), [false, false, false]);
// Freeze en bounce in place rekenen het spoor alleen: zijn lagen gaan mee, die van een ander spoor niet.
check("freeze met lagen", tapSpec(spec, "t").tracks.map((t) => t.id), ["t", "t:main", "t:b", "t:c"]);
check("freeze zonder lagen", tapSpec(spec, "u").tracks.map((t) => t.id), ["u"]);
// Bevroren afdruk: lagen tellen mee, maar alleen als er zijn (oude afdrukken blijven gelijk).
const plain = T({ id: "u", instrument: bass });
check("afdruk zonder lagen gelijk", freezeKey(song, plain) === freezeKey(song, { ...plain, layers: [] }), true);
check("afdruk met lagen anders", freezeKey(song, song.tracks![0]) !== freezeKey(song, { ...song.tracks![0], layers: [] }), true);

if (failures) {
  console.log(`\n${failures} fout(en)`);
  process.exit(1);
}
console.log("\nLagen: alles klopt");
