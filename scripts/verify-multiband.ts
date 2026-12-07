// Multiband-compressor (docs/multiband.md): de rekensom van mbFx.ts (dezelfde als engine/src/fx/mbfx.rs) tegen waarden
// die met de hand zijn uitgerekend. npx tsx scripts/verify-multiband.ts
import { readFileSync } from "node:fs";
import { mbBandDb, mbCore, mbParamKeys, mbParamSpecs, mbParams } from "../src/lib/mbFx";
import { EFFECTS } from "../src/lib/effects";

let failures = 0;
function near(name: string, actual: number, expected: number, tol = 1e-9) {
  const ok = Math.abs(actual - expected) <= tol;
  if (!ok) failures++;
  console.log(`${ok ? "OK  " : "FOUT"} ${name}: ${actual}${ok ? "" : ` (verwacht ${expected})`}`);
}
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "OK  " : "FOUT"} ${name}: ${JSON.stringify(actual)}${ok ? "" : ` (verwacht ${JSON.stringify(expected)})`}`);
}
const { MbCore, mbCoefs } = mbCore();
const SR = 48000;
const p = (over: Record<string, number> = {}) => mbParams(over);
/** Zonder compressie: ratio 1 op elke band. */
const flat = (over: Record<string, number> = {}) => p({ b1ratio: 1, b2ratio: 1, b3ratio: 1, b4ratio: 1, ...over });
function run(n: number, input: (i: number) => number, params: Float64Array) {
  const fx = new MbCore(SR);
  const l = new Float64Array(n);
  for (let i = 0; i < n; i++) l[i] = fx.tick(input(i), input(i), params)[0];
  return { l, fx };
}

// De volgorde: banden, drie wissels, vier banden van zeven, uitgang, mix (34). Gelijk aan PARAM_LIST in mbfx.rs.
check("aantal parameters", mbParamKeys().length, 34);
check("EFFECTS.multiband is mbParamSpecs", EFFECTS.multiband.map((x) => x.key), mbParamKeys());
const rust = readFileSync(new URL("../engine/src/fx/mbfx.rs", import.meta.url), "utf8");
const list = [...rust.matchAll(/\("(\w+)", (-?[\d.]+)\)/g)].map((m) => [m[1], Number(m[2])]);
check("PARAM_LIST in de motor: zelfde namen en standaard", list, mbParamSpecs().map((x) => [x.key, x.def]));

// Coëfficiënten op een kwart van de samplerate (w = pi/2, cos 0, sin 1, alpha = 1/wortel 2): b0 = (2 - wortel 2)/2,
// b1 = 2 - wortel 2, a1 = 0, a2 = 3 - 2 wortel 2. Hoog: b1 = -(2 - wortel 2). Allpass: b0 = a2, b2 = 1.
const c = new Float64Array(15);
mbCoefs(12000, SR, c);
near("laag b0", c[0], 0.2928932188134524, 1e-15);
near("laag b1", c[1], 0.5857864376269049, 1e-15);
near("laag a1", c[3], 0, 1e-15);
near("laag a2", c[4], 0.1715728752538097, 1e-15);
near("hoog b1", c[6], -0.5857864376269049, 1e-15);
near("allpass b0 = a2", c[10], 0.1715728752538097, 1e-15);
near("allpass b2 = 1", c[12], 1, 1e-15);

// Op de wissel zelf is een LR4-tak precies -6,0206 dB (elke biquad -3,0103 dB); band 1 en 2 elk de helft.
near("band 1 op wissel 1: -6,0206 dB", mbBandDb({ bands: 3, x1: 500, x2: 4000 }, 0, 500), -6.020599913279624, 1e-9);
// Band 2 heeft drie octaven hoger ook de laagdoorlaat van wissel 2: daar 1/(1 + (1/8)^4) = -0,0021 dB extra.
near("band 2 op wissel 1: -6,0206 dB plus de staart van wissel 2", mbBandDb({ bands: 3, x1: 500, x2: 4000 }, 1, 500), -6.020599913279624 - 20 * Math.log10(1 + (500 / 4000) ** 4), 2e-4);
near("band 2 op wissel 2 (twee wissels): ook bijna -6,02", mbBandDb({ bands: 3, x1: 500, x2: 4000 }, 1, 4000), -6.020599913279624, 0.01);
near("gain van een band telt erbij", mbBandDb({ bands: 3, x1: 500, x2: 4000, b3gain: 4 }, 2, 4000), -6.020599913279624 + 4, 0.01);

// De som is een allpass: een impuls houdt energie 1 (Parseval), met drie en met vier banden, ook met wissels dicht bij
// elkaar en ver uit elkaar.
for (const [name, over] of [
  ["drie banden", { bands: 3, x1: 120, x2: 2500 }],
  ["vier banden", { bands: 4, x1: 120, x2: 2500, x3: 8000 }],
  ["vier banden dicht op elkaar", { bands: 4, x1: 900, x2: 1000, x3: 1100 }],
  ["wissels in een andere volgorde", { bands: 4, x1: 6000, x2: 300, x3: 2000 }],
] as [string, Record<string, number>][]) {
  const { l } = run(1 << 16, (i) => (i === 0 ? 1 : 0), flat(over));
  let e = 0;
  for (const v of l) e += v * v;
  near(`som vlak (${name}): energie van de impuls 1`, e, 1, 1e-6);
}
// En een sinus komt even hard terug (RMS over de tweede helft), op en tussen de wissels.
for (const f of [40, 120, 700, 2500, 5000, 8000, 16000]) {
  const n = SR;
  const { l } = run(n, (i) => 0.25 * Math.sin((2 * Math.PI * f * i) / SR), flat({ bands: 4 }));
  let a = 0;
  let b = 0;
  for (let i = n / 2; i < n; i++) {
    const x = 0.25 * Math.sin((2 * Math.PI * f * i) / SR);
    a += x * x;
    b += l[i] * l[i];
  }
  near(`sinus van ${f} Hz: 0 dB`, 10 * Math.log10(b / a), 0, 0.005);
}

// De compressor: een constante 0,5 (-6,0206 dBFS) komt alleen in band 1 (de laagdoorlaat laat gelijkstroom door, de
// allpass ook). Drempel -20, ratio 4: 13,9794 dB erboven wordt 3,4949, dus -16,50515 dB = 0,149534878; 10,48455 dB eraf.
{
  const { l, fx } = run(SR, () => 0.5, p({ b1thr: -20, b1ratio: 4, b1att: 10, b1rel: 100 }));
  near("drempel -20, ratio 4: -16,505 dB", l[SR - 1], 0.14953487812212204, 1e-6);
  near("reductie van band 1: 10,4846 dB", fx.gr[0], 10.484550065040281, 1e-6);
  // Alleen het aanzetten van de constante geeft band 2 en 3 even geluid; na een seconde is dat bijna weg.
  near("band 2 en 3 zonder blijvend geluid: bijna geen reductie", fx.gr[1] + fx.gr[2], 0, 1e-3);
}
// Precies op de drempel: de zachte knie van 6 dB geeft (1 - 1/4) * 3^2 / 12 = 0,5625 dB.
{
  const { fx } = run(SR, () => 0.1, p({ b1thr: -20, b1ratio: 4 }));
  near("knie op de drempel: 0,5625 dB", fx.gr[0], 0.5625, 1e-6);
}
// Attack: na precies de attacktijd is 1 - 1/e van de reductie bereikt (eerste orde). De wissels hoog (19 kHz), zodat de
// band de stap binnen een paar monsters volgt (anders telt de stapreactie van de laagdoorlaat mee).
{
  const att = 10;
  const n = Math.round((att / 1000) * SR);
  const { fx } = run(n, () => 0.5, p({ x1: 19000, x2: 19000, b1thr: -20, b1ratio: 4, b1att: att }));
  near("attack: 63,2% na 10 ms", fx.gr[0] / 10.484550065040281, 1 - Math.exp(-1), 5e-3);
}
// Bypass: band 1 ongemoeid (0,5), geen reductie te zien. Mix 0: het droge signaal (0,5), ook met compressie.
near("bypass van band 1: 0,5", run(SR, () => 0.5, p({ b1thr: -40, b1ratio: 10, b1byp: 1 })).l[SR - 1], 0.5, 1e-9);
check("bypass: reductie 0", run(SR, () => 0.5, p({ b1thr: -40, b1ratio: 10, b1byp: 1 })).fx.gr[0], 0);
near("mix 0: droog", run(SR, () => 0.5, p({ b1thr: -40, b1ratio: 10, mix: 0 })).l[SR - 1], 0.5, 1e-9);
near("mix 50: het midden", run(SR, () => 0.5, p({ b1thr: -20, b1ratio: 4, mix: 50 })).l[SR - 1], (0.5 + 0.14953487812212204) / 2, 1e-6);
// Uitgang +6,0206 dB is twee keer; gain van band 1 +6,0206 dB ook (zonder compressie).
near("uitgang +6,0206 dB", run(SR, () => 0.25, flat({ output: 6.020599913279624 })).l[SR - 1], 0.5, 1e-9);
near("gain band 1 +6,0206 dB", run(SR, () => 0.25, flat({ b1gain: 6.020599913279624 })).l[SR - 1], 0.5, 1e-9);
// Solo: alleen band 3 laat een sinus van 50 Hz nauwelijks door (twee hoogdoorlaten, onder -60 dB); solo op band 1 wel.
{
  const sine = (i: number) => 0.5 * Math.sin((2 * Math.PI * 50 * i) / SR);
  const peak = (a: Float64Array) => a.subarray(SR / 2).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const b3 = peak(run(SR, sine, flat({ b3solo: 1 })).l);
  check("solo band 3: 50 Hz onder -60 dB", 20 * Math.log10(b3 / 0.5) < -60, true);
  const b1 = peak(run(SR, sine, flat({ b1solo: 1 })).l);
  // LR4 is Butterworth in het kwadraat: |H| = 1/(1 + (f/fc)^4), bij 50 tegen 120 Hz -0,258 dB.
  near("solo band 1: 50 Hz met de LR4-helling", 20 * Math.log10(b1 / 0.5), -20 * Math.log10(1 + (50 / 120) ** 4), 0.005);
}
// Drie banden: band 4 speelt niet mee, ook niet met een solo erop.
near("drie banden: solo op band 4 telt niet", run(SR, () => 0.25, flat({ bands: 3, b4solo: 1 })).l[SR - 1], 0.25, 1e-9);

if (failures) {
  console.error(`${failures} fout(en)`);
  process.exit(1);
}
console.log("multiband: alles klopt");
