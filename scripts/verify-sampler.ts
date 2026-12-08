// Controles voor de sampler (docs/sampler.md): opschonen, de spec voor de motor, noot naar stukje, stukjes uit
// aanslagen. Het rekenen van het geluid zelf staat in de motortests (sampler::) en verify:parity (variant sampler).

import { addZone, cleanSampler, layerVelocity, newSampler, noteName, rootFromName, samplerSpec, sliceOf, slicesFrom, spreadKeys, zonesOf, withZones, type SamplerInstrument } from "../src/lib/sampler";

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${e}\n      gekregen: ${a}`);
  }
}

check("nieuw", newSampler("t1", "Kick"), { type: "sampler", take: "t1", name: "Kick", mode: "classic", root: 60 });
check("nieuw met root uit de naam", newSampler("t2", "Piano C3").root, 48);
check("zonder take", cleanSampler({ type: "sampler", mode: "classic" }), null);
check("ander type", cleanSampler({ type: "synth", take: "x" }), null);
check("grenzen", cleanSampler({ type: "sampler", take: "t", mode: "boom", root: 200, start: -3, end: 2, loop: { on: 1, start: 1.5, end: 1 }, adsr: { a: -1, d: 99999, s: 2, r: "x" }, filter: { cutoff: 5, res: 3 }, gain: 99, slices: [0.5, "x", 0.1, 0.5, -1] }), {
  type: "sampler", take: "t", mode: "classic", root: 127, end: 2, loop: { on: true, start: 1.5, end: 1.5 }, adsr: { a: 0, d: 20000, s: 1, r: 120 }, filter: { cutoff: 20, res: 1 }, gain: 24, slices: [0.1, 0.5],
});
// De motor krijgt seconden (ADSR in ms wordt seconden) en standaarden waar niets staat.
check("spec standaard", samplerSpec(newSampler("t1")), { type: "sampler", takeId: "t1", mode: "classic", root: 60, start: 0, end: 0, loopOn: false, loopStart: 0, loopEnd: 0, attack: 0.005, decay: 0.2, sustain: 1, release: 0.12, cutoff: 20000, res: 0, gainDb: 0, slices: [] });
check("spec ingevuld", samplerSpec({ type: "sampler", take: "t", mode: "slice", start: 0.5, end: 2, loop: { on: true, start: 1, end: 1.5 }, adsr: { a: 20, d: 300, s: 0.5, r: 1000 }, filter: { cutoff: 800, res: 0.2 }, gain: -6, slices: [0.5, 1] }), { type: "sampler", takeId: "t", mode: "slice", root: 60, start: 0.5, end: 2, loopOn: true, loopStart: 1, loopEnd: 1.5, attack: 0.02, decay: 0.3, sustain: 0.5, release: 1, cutoff: 800, res: 0.2, gainDb: -6, slices: [0.5, 1] });
check("noot naar stukje", [sliceOf(36, 4), sliceOf(39, 4), sliceOf(40, 4), sliceOf(35, 4), sliceOf(37.4, 4)], [0, 3, null, null, 1]);
check("noot-namen", [noteName(60), noteName(36), noteName(61), noteName(0)], ["C4", "C2", "C#4", "C-1"]);
// Stukjes: de sterkste aanslagen binnen het stuk, minstens 50 ms uit elkaar, het begin altijd erbij.
const t = [0.02, 0.5, 0.52, 1.0, 1.7, 2.5];
const s = [9, 5, 8, 2, 7, 9];
check("stukjes", slicesFrom(t, s, 0, 2), [0, 0.52, 1, 1.7]);
check("hoogstens", slicesFrom(t, s, 0, 2, 2), [0, 0.52]);
check("vanaf start", slicesFrom(t, s, 0.6, 3), [0.6, 1, 1.7, 2.5]);

// Zones (multisample, aanslaglagen).
check("zones opschonen", cleanSampler({ type: "sampler", take: "t", mode: "classic", lo: 70, hi: 50, vhi: 300, zones: [{ take: "u", root: 300, lo: 10, hi: 5, vlo: 90, vhi: 40, gain: 0, loop: { on: 1, start: 2, end: 1 } }, { root: 3 }, "x"] }), {
  type: "sampler", take: "t", mode: "classic", root: 60, lo: 50, hi: 70, zones: [{ take: "u", root: 127, lo: 5, hi: 10, vlo: 40, vhi: 90, loop: { on: true, start: 2, end: 2 } }],
});
// Root uit de naam: C4 = 60, A#2 = 46, Eb1 = 27, Cs3 = 49 (s als kruis), de laatste telt, zonder noot null.
check("root uit naam", ["Piano C4", "Cello_A#2", "bass-Eb1", "Str Cs3", "Grand A0 C5", "Kick 01", "Bass2", "e-1"].map(rootFromName), [60, 46, 27, 49, 72, null, null, 4]);
// Toetsen verdelen: roots 48, 60, 64 (en een laag op 60). 48 krijgt 0 tot 54, 60 krijgt 55 tot 62, 64 krijgt 63 tot 127.
const base: SamplerInstrument = { type: "sampler", take: "c3", mode: "classic", root: 48 };
const four = addZone(addZone(addZone(base, "c4", "C4"), "c4hard", "C4 hard"), "e4", "Piano E4");
check("zone erbij met root uit de naam", zonesOf(four).map((z) => [z.take, z.root, z.lo, z.hi, z.vlo, z.vhi]), [["c3", 48, 0, 127, 0, 127], ["c4", 60, 0, 127, 0, 127], ["c4hard", 60, 0, 127, 0, 127], ["e4", 64, 0, 127, 0, 127]]);
const spread = spreadKeys(four);
check("toetsen verdelen", zonesOf(spread).map((z) => [z.lo, z.hi]), [[0, 54], [55, 62], [55, 62], [63, 127]]);
// Het hoofdgeluid houdt zijn bereik in de eigen velden: lo 0 blijft weg, hi 54.
check("hoofdgeluid bereik", [spread.lo, spread.hi, spread.vlo, spread.vhi], [undefined, 54, undefined, undefined]);
// Lagen: de twee zones op 55-62 verdelen de aanslag: 0-64 en 65-127 (127/2 = 63,5 wordt 64). De rest blijft 0-127.
const layered = layerVelocity(spread);
check("aanslaglagen", zonesOf(layered).map((z) => [z.vlo, z.vhi]), [[0, 127], [0, 64], [65, 127], [0, 127]]);
// Drie lagen: 0-42, 43-85, 86-127 (127/3 = 42,33; 254/3 = 84,67 wordt 85).
const three = layerVelocity(addZone(addZone(base, "b"), "c"));
check("drie lagen", zonesOf(three).map((z) => [z.vlo, z.vhi]), [[0, 42], [43, 85], [86, 127]]);
// De spec: zones met alle velden, het bereik van het hoofdgeluid in lo/hi/velLo/velHi.
check("spec met zones", samplerSpec(withZones(base, [{ take: "c3", root: 48, lo: 0, hi: 54, vlo: 0, vhi: 127 }, { take: "c4", root: 60, lo: 55, hi: 127, vlo: 10, vhi: 100, gain: -3, start: 0.1, loop: { on: true, start: 0.5, end: 0.8 } }])), {
  type: "sampler", takeId: "c3", mode: "classic", root: 48, start: 0, end: 0, loopOn: false, loopStart: 0, loopEnd: 0, attack: 0.005, decay: 0.2, sustain: 1, release: 0.12, cutoff: 20000, res: 0, gainDb: 0, slices: [],
  lo: 0, hi: 54, velLo: 0, velHi: 127,
  zones: [{ takeId: "c4", root: 60, lo: 55, hi: 127, velLo: 10, velHi: 100, start: 0.1, end: 0, loopOn: true, loopStart: 0.5, loopEnd: 0.8, gainDb: -3 }],
});
// Rondgang: withZones(zonesOf(x)) verandert niets.
check("rondgang", withZones(layered, zonesOf(layered)), layered);
// Overvloeien en round robin: velFade afgerond binnen 0-64, roundRobin alleen als het echt true is.
check("overvloeien schoon", [cleanSampler({ type: "sampler", take: "t", velFade: 12.6, roundRobin: true })?.velFade, cleanSampler({ type: "sampler", take: "t", velFade: 12.6, roundRobin: true })?.roundRobin], [13, true]);
check("overvloeien grens", cleanSampler({ type: "sampler", take: "t", velFade: 500 })?.velFade, 64);
check("rr geen true", cleanSampler({ type: "sampler", take: "t", roundRobin: "yes" })?.roundRobin, undefined);
check("geen overvloeien", "velFade" in (cleanSampler({ type: "sampler", take: "t", velFade: 0 }) ?? {}), false);
const xfSpec = samplerSpec({ ...newSampler("t1"), velFade: 24, roundRobin: true }) as unknown as Record<string, unknown>;
check("spec overvloeien", [xfSpec.velFade, xfSpec.roundRobin], [24, true]);
const plainSpec = samplerSpec(newSampler("t1")) as unknown as Record<string, unknown>;
check("spec zonder", ["velFade" in plainSpec, "roundRobin" in plainSpec], [false, false]);

// Druk per noot (polyfone aftertouch): alleen filter of volume, amount 0 tot 1; in de spec alleen als hij iets doet.
check("druk schoon", [cleanSampler({ type: "sampler", take: "t", press: { to: "volume", amount: 3 } })?.press, cleanSampler({ type: "sampler", take: "t", press: { to: "pitch" } })?.press], [{ to: "volume", amount: 1 }, undefined]);
check("druk in de spec", [samplerSpec({ ...newSampler("t"), press: { to: "filter", amount: 0.5 } }).pressTo, samplerSpec({ ...newSampler("t"), press: { to: "filter", amount: 0.5 } }).pressAmount, "pressTo" in samplerSpec({ ...newSampler("t"), press: { to: "volume", amount: 0 } })], ["filter", 0.5, false]);

if (failures) {
  console.log(`sampler: ${failures} fout(en)`);
  process.exit(1);
}
console.log("sampler: alle controles kloppen.");
