// Gitaarversterker (docs/amp.md): de rekensom van ampFx.ts (dezelfde als engine/src/fx/ampfx.rs) tegen waarden die met de
// hand zijn uitgerekend. npx tsx scripts/verify-amp.ts
import { readFileSync } from "node:fs";
import { ampCore, ampParamKeys, ampParamSpecs, AMP_CABS, AMP_LATENCY, AMP_MODELS } from "../src/lib/ampFx";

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
const { AmpCore, ampBiquad, ampShape } = ampCore();
const SR = 48000;
const db = (x: number) => 20 * Math.log10(x);
// Parameters: karakter, gain, bass, mid, treble, presence, master (dB), kast, mix (%).
const P = (o: Partial<Record<string, number>> = {}) => ampParamSpecs().map((p) => o[p.key] ?? p.def);

check("vertraging: 48 monsters, zoals de saturatie", AMP_LATENCY, 48);
check("karakters en kasten", [AMP_MODELS.length, AMP_CABS.length], [3, 4]);

// --- de filters
const c = new Float64Array(5);
const at = (z: number) => {
  // |H| op z = e^{i w} met w = 0 (z = 1) of pi (z = -1).
  return Math.abs((c[0] + c[1] * z + c[2]) / (1 + c[3] * z + c[4]));
};
for (const kind of [2, 3, 4]) {
  ampBiquad(c, 0, kind, 1000, 0, 0.7, SR);
  // 0 dB: teller gelijk aan noemer, dus b0 = 1, b1 = a1, b2 = a2.
  near(`soort ${kind} op 0 dB: b0 = 1`, c[0], 1, 1e-12);
  near(`soort ${kind} op 0 dB: b1 = a1`, c[1] - c[3], 0, 1e-12);
  near(`soort ${kind} op 0 dB: b2 = a2`, c[2] - c[4], 0, 1e-12);
}
ampBiquad(c, 0, 3, 100, 12, 0.707, SR);
near("laag schap +12 dB: op 0 Hz precies +12 dB", db(at(1)), 12, 1e-9);
near("laag schap +12 dB: op Nyquist 0 dB", db(at(-1)), 0, 1e-9);
ampBiquad(c, 0, 4, 3000, -12, 0.707, SR);
near("hoog schap -12 dB: op Nyquist precies -12 dB", db(at(-1)), -12, 1e-9);
near("hoog schap -12 dB: op 0 Hz 0 dB", db(at(1)), 0, 1e-9);
ampBiquad(c, 0, 0, 70, 0, 0.707, SR);
near("hoogdoorlaat: niets op 0 Hz", at(1), 0, 1e-12);
ampBiquad(c, 0, 1, 5000, 0, 0.707, SR);
near("laagdoorlaat: niets op Nyquist", at(-1), 0, 1e-12);
// Piek op zijn eigen frequentie: precies de gain (RBJ). w = 2 pi 600 / 48000.
ampBiquad(c, 0, 2, 600, 7, 0.7, SR);
{
  const w = (2 * Math.PI * 600) / SR;
  const re = (a: number, b: number, d: number) => a + b * Math.cos(w) + d * Math.cos(2 * w);
  const im = (b: number, d: number) => -(b * Math.sin(w) + d * Math.sin(2 * w));
  const num = Math.hypot(re(c[0], c[1], c[2]), im(c[1], c[2]));
  const den = Math.hypot(re(1, c[3], c[4]), im(c[3], c[4]));
  near("piek +7 dB op 600 Hz: precies +7 dB", db(num / den), 7, 1e-9);
}
ampBiquad(c, 0, 5, 1000, 6, 1, SR);
check("soort 5 laat door", Array.from(c), [1, 0, 0, 0, 0]);

// --- de vervormer
for (const md of [0, 1, 2]) near(`karakter ${md}: stilte blijft stilte`, ampShape(0, md), 0, 1e-15);
// Clean: tanh(0,5 + 0,1) - tanh(0,1) = 0,5370495669980353 - 0,09966799462495582.
near("clean: tanh(0,6) - tanh(0,1)", ampShape(0.5, 0), 0.5370495669980353 - 0.09966799462495582, 1e-15);
// High gain op een enorme ingang: tanh(2,5 * (1 - tanh(0,35))) / tanh(2,5); tanh(0,35) = 0,3363755443363322.
near("high gain verzadigd", ampShape(1e6, 2), Math.tanh(2.5 * (1 - 0.3363755443363322)) / Math.tanh(2.5), 1e-12);

// --- het hele effect
function run(n: number, input: (i: number) => [number, number], p: number[], sr = SR) {
  const fx = new AmpCore(sr);
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [a, b] = input(i);
    const o = fx.tick(a, b, p);
    l[i] = o[0];
    r[i] = o[1];
  }
  return { l, r };
}
// Droog (mix 0): precies de ingang, 48 monsters later, ook met high gain op vol.
{
  const { l } = run(100, (i) => [i === 0 ? 1 : 0, 0], P({ model: 2, gain: 10, mix: 0 }));
  near("droog: 1 op monster 48", l[48], 1, 0);
  near("droog: verder niets", l.reduce((s, v, i) => s + (i === 48 ? 0 : Math.abs(v)), 0), 0, 0);
}
// Amplitude van een sinus in de stabiele toestand (hele perioden, RMS maal wortel 2).
function amp(freq: number, a: number, p: number[]) {
  const n = SR; // een seconde
  const { l } = run(n, (i) => {
    const x = a * Math.sin((2 * Math.PI * freq * i) / SR);
    return [x, x];
  }, p);
  let s = 0;
  const from = n / 2;
  for (let i = from; i < n; i++) s += l[i] * l[i];
  return Math.sqrt((2 * s) / (n - from));
}
// Clean, knop 0: gain -6 dB, kleine sinus van 1 kHz. De vervormer is daar lineair met helling sech^2(0,1) =
// 1 - tanh(0,1)^2 = 0,9900662908474398; de filters zijn vlak (alle knoppen op 5, voorbuiging 0 dB, kast uit) en de
// hoogdoorlaten van 70 en 10 Hz kosten op 1 kHz minder dan 0,0001 dB. Verwacht: 1e-4 maal 10^(-6/20) maal de helling.
const clean = P({ model: 0, gain: 0, cab: 0 });
const lin = amp(1000, 1e-4, clean);
near("clean op knop 0: 1e-4 x -6 dB x sech^2(0,1)", lin, 1e-4 * Math.pow(10, -6 / 20) * 0.9900662908474398, 1e-4 * 0.002);
// De knoppen per 2,4 dB: mid op 10 is +12 dB op zijn frequentie (clean: 600 Hz), treble op 10 op 15 kHz bijna de hele
// +12 dB van het hoge schap (de presence op 5 doet niets).
near("mid 10: +12 dB op 600 Hz", db(amp(600, 1e-4, P({ model: 0, gain: 0, cab: 0, mid: 10 })) / amp(600, 1e-4, clean)), 12, 0.05);
near("mid 0: -12 dB op 600 Hz", db(amp(600, 1e-4, P({ model: 0, gain: 0, cab: 0, mid: 0 })) / amp(600, 1e-4, clean)), -12, 0.05);
const treb = db(amp(15000, 1e-4, P({ model: 0, gain: 0, cab: 0, treble: 10 })) / amp(15000, 1e-4, clean));
near("treble 10: tussen +11 en +12 dB op 15 kHz", treb, 11.5, 0.5);
near("presence 10: +8 dB op 4,5 kHz", db(amp(4500, 1e-4, P({ model: 0, gain: 0, cab: 0, presence: 10 })) / amp(4500, 1e-4, clean)), 8, 0.05);
// Master: -6,02 dB is de helft (alles is daarvoor gerekend).
near("master -6,02 dB: de helft", amp(1000, 1e-4, P({ model: 0, gain: 0, cab: 0, master: -6.020599913279624 })) / lin, 0.5, 1e-6);
// De kast 4x12: op 10 kHz minstens 20 dB minder dan op 1 kHz (twee laagdoorlaten rond 4 tot 5 kHz).
{
  const p = P({ model: 0, gain: 0, cab: 3 });
  const drop = db(amp(10000, 1e-4, p) / amp(1000, 1e-4, p));
  near("kast 4x12: 10 kHz minstens 20 dB onder 1 kHz", drop < -20 ? 1 : 0, 1, 0);
}
// High gain op vol met een harde sinus: begrensd (de vorm hooguit 1,02, maal niveau 0,32 en de filters).
{
  const { l } = run(SR, (i) => {
    const x = Math.sin((2 * Math.PI * 110 * i) / SR);
    return [x, x];
  }, P({ model: 2, gain: 10, cab: 0 }));
  let top = 0, sum = 0;
  for (let i = SR / 2; i < SR; i++) {
    top = Math.max(top, Math.abs(l[i]));
    sum += l[i];
  }
  near("high gain: begrensd onder 1,3", top < 1.3 ? 1 : 0, 1, 0);
  near("high gain: geen gelijkstroom", sum / (SR / 2), 0, 1e-3);
}
// Links en rechts los: niets op rechts als alleen links speelt.
{
  const { r } = run(4000, (i) => [0.5 * Math.sin(i * 0.05), 0], P({ model: 1, gain: 6 }));
  near("rechts stil als alleen links speelt", r.reduce((s, v) => s + Math.abs(v), 0), 0, 0);
}
// Zelfde uitkomst na reset als vers.
{
  const p = P({ model: 2, gain: 8, cab: 2 });
  const fx = new AmpCore(SR);
  for (let i = 0; i < 500; i++) fx.tick(Math.sin(i), Math.cos(i), p);
  fx.reset();
  const a = [] as number[];
  for (let i = 0; i < 300; i++) a.push(fx.tick(Math.sin(i * 0.1), 0, p)[0]);
  const b = run(300, (i) => [Math.sin(i * 0.1), 0], p).l;
  near("reset is vers", a.reduce((s, v, i) => Math.max(s, Math.abs(v - b[i])), 0), 0, 0);
}

// --- de parameters op dezelfde plek als de motor (PARAM_LIST in ampfx.rs)
{
  const rs = readFileSync(new URL("../engine/src/fx/ampfx.rs", import.meta.url), "utf8");
  const list = rs.slice(rs.indexOf("PARAM_LIST"), rs.indexOf("];", rs.indexOf("PARAM_LIST")));
  const rows = [...list.matchAll(/\("(\w+)", (-?[\d.]+)\)/g)].map((m) => [m[1], Number(m[2])]);
  check("parameterlijst gelijk aan de motor", rows, ampParamSpecs().map((p) => [p.key, p.def]));
  check("sleutels", ampParamKeys(), ["model", "gain", "bass", "mid", "treble", "presence", "master", "cab", "mix"]);
}

console.log(failures ? `\n${failures} fout(en)` : "\nAlles klopt.");
process.exit(failures ? 1 : 0);
