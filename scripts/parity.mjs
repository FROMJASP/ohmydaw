// Klinkt de motor van de app hetzelfde als de browser? Rekent een vast
// proefproject uit via de export van de browser (/dev/parity) en via de motor
// (cargo example render), en vergelijkt het geluid monster voor monster.
// Faalt als het verschil boven de drempel komt.
//
// Twee keer: het gewone proefproject en hetzelfde met de tape-stand aan op een
// ander tempo dan de opnames (varispeed: de motor en de export resamplen allebei).
// En een derde keer met automation: volume, pan, een EQ-parameter, een groep en de master.
// Een vierde met alle vijf ingebouwde effecten op sporen, een groep en de master, live
// in de motor (app 0.24.0 en later), en een vijfde zoals een oudere app het krijgt
// (sporen met effecten als vooraf uitgerekende stem). En sends: pre en post naar aux-sporen
// met effecten, een aux in een groep, een aux die naar een aux stuurt. En sidechain: compressors
// met een sleutel van een ander spoor (post en pre fader, via een stille aux, een geweigerde kring).
// En tempo: tempo- en maatsoortwisselingen (sprong, ramp, 3/4 en 7/8) onder regions, drums,
// automation en een MIDI-spoor. En drumoud: het drumspoor als oud `kind: "drums"`, zonder omzetten.
// Bij elke variant ook freeze: elk spoor met inserts of instrument bevroren moet als live klinken
// (engine/examples/freeze.rs, onder -100 dB).
// En stretch: elastische regions over tempowissels heen, getransponeerd (docs/stretch.md). Die rekent
// alleen de motor, ook bij exporteren; hier dus afspelen (rekenthread, takes van schijf) tegen de
// export van de motor (BounceJob). En warp: warp-markers binnen regions, gekwantiseerd (docs/quantize.md),
// ook twee regions gekoppeld; zelfde weg als stretch.
//
// node scripts/parity.mjs [adres]      (standaard http://localhost:4027)
// Playwright: PLAYWRIGHT=<pad naar node_modules/playwright> als hij niet in dit project staat.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const base = process.argv[2] ?? "http://localhost:4027";
const only = process.env.ONLY ? `?only=${process.env.ONLY}` : "";
const LIMIT_DB = -50; // verschil ten opzichte van het signaal, als RMS

async function run(variant) {
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const page = await b.newPage();
// De geluidscontext van de pagina op een vaste samplerate (CTX_SR; standaard die van het proefproject). Zonder geluidskaart
// (CI) kiest Chromium 44,1 kHz: dan decodeert de export de takes eerst naar 44,1 en zet hij ze terug naar 48 kHz, en
// krijgt de motor iets anders dan de export.
await page.addInitScript((sr) => {
  const O = window.AudioContext;
  if (!O || !sr) return;
  window.AudioContext = class extends O {
    constructor(o = {}) {
      super({ ...o, sampleRate: sr });
    }
  };
}, Number(process.env.CTX_SR ?? 48000));
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const q = new URLSearchParams(only.slice(1));
if (variant === "tape") q.set("tape", "1");
if (variant === "automation") q.set("auto", "1");
if (variant === "effecten") q.set("fx", "1");
if (variant === "oud") q.set("legacy", "1");
if (variant === "midi") q.set("midi", "1");
if (variant === "sends") q.set("sends", "1");
if (variant === "sidechain") q.set("sc", "1");
if (variant === "tempo") q.set("tempo", "1");
if (variant === "drumoud") q.set("raw", "1");
if (variant === "stretch") q.set("stretch", "1");
if (variant === "warp") q.set("warp", "1");
if (variant === "stem") q.set("voice", "1");
if (variant === "tune") q.set("tune", "1");
if (variant === "modfx") q.set("modfx", "1");
if (variant === "sat") q.set("sat", "1");
if (variant === "trem") q.set("trem", "1");
if (variant === "multiband") q.set("mb", "1");
if (variant === "amp") q.set("amp", "1");
if (variant === "mod") q.set("mod", "1");
if (variant === "vca") q.set("vca", "1");
if (variant === "eq") q.set("eq", "1");
if (variant === "session") q.set("session", "1");
if (variant === "sampler") q.set("sampler", "1");
if (variant === "drumsamples") q.set("padsmp", "1");
if (variant === "layers") q.set("layers", "1");
await page.goto(`${base}/dev/parity${q.size ? `?${q}` : ""}`, { waitUntil: "networkidle" });
await page.waitForFunction(() => /klaar|fout/.test(document.querySelector("#parity")?.textContent ?? ""), null, { timeout: 120000 });
const state = await page.textContent("#parity");
if (state !== "klaar") throw new Error(`pagina: ${state} ${errors.join(" ")}`);
const data = await page.evaluate(() => window.__parity);
await b.close();

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohmydaw-parity-"));
const f32 = (b64) => {
  const buf = Buffer.from(b64, "base64");
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
};
data.samples.forEach((s, i) => s.channels.forEach((c, k) => fs.writeFileSync(path.join(dir, `${i}-${k}.f32`), Buffer.from(c, "base64"))));
fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ sampleRate: data.sampleRate, frames: data.frames, samples: data.samples.map((s) => ({ id: s.id, channels: s.channels.length })) }));
fs.writeFileSync(path.join(dir, "spec.json"), JSON.stringify(data.spec));
// Rust staat vaak alleen in ~/.cargo/bin, niet in het pad van een script.
const env = { ...process.env, PATH: `${path.join(os.homedir(), ".cargo", "bin")}${path.delimiter}${process.env.PATH}` };
const stretch = variant === "stretch" || variant === "warp";
execFileSync("cargo", ["run", "-q", "-p", "ohmydaw-engine", "--example", "render", "--", dir], { stdio: "inherit", env: stretch ? { ...env, DISK: "1", OHMYDAW_STRETCH_DIR: path.join(dir, "stretch"), OHMYDAW_STRETCH_DISK_SECONDS: "0.5" } : env });
if (stretch) execFileSync("cargo", ["run", "-q", "-p", "ohmydaw-engine", "--example", "render", "--", dir], { stdio: "inherit", env: { ...env, BOUNCE: "1" } });
// Freeze (docs/offline.md): elk spoor met inserts of instrument bevroren klinkt als live (in de motor zelf).
let freezeFail = false;
try {
  execFileSync("cargo", ["run", "-q", "-p", "ohmydaw-engine", "--example", "freeze", "--", dir], { stdio: "inherit", env });
} catch {
  freezeFail = true;
}

// MIDI-sporen klinken alleen in de motor: hier een losse rekensom van het eigen
// instrument (dezelfde formule als engine/src/synth.rs, apart uitgeschreven) erbij.
const ref = data.midiRef && !process.env.NOREF ? midiMix(data.midiRef, data.sampleRate, data.frames) : null;
// De sampler (engine/src/sampler.rs) ook los nagerekend.
const sref = data.samplerRef && !process.env.NOREF ? samplerMix(data.samplerRef, data.sampleRate, data.frames, data.samples) : null;
let fail = freezeFail;
for (const c of [0, 1]) {
  const web = stretch ? new Float32Array(fs.readFileSync(path.join(dir, `bounce-${c}.f32`)).buffer.slice(0)) : f32(data.mix[c]);
  if (ref && !stretch) for (let i = 0; i < web.length; i++) web[i] += ref[c][i];
  if (sref) for (let i = 0; i < web.length; i++) web[i] += sref[c][i];
  const eng = new Float32Array(fs.readFileSync(path.join(dir, `engine-${c}.f32`)).buffer.slice(0));
  let sig = 0, err = 0, max = 0, at = 0;
  for (let i = 0; i < web.length; i++) {
    const d = eng[i] - web[i];
    sig += web[i] * web[i];
    err += d * d;
    if (Math.abs(d) > max) { max = Math.abs(d); at = i; }
  }
  const rel = 10 * Math.log10(err / Math.max(sig, 1e-12));
  const side = c ? "rechts" : "links";
  console.log(`${side}: verschil ${rel.toFixed(1)} dB t.o.v. het signaal, grootste afwijking ${max.toFixed(5)} op ${(at / data.sampleRate).toFixed(3)} s`);
  if (!(rel < LIMIT_DB)) fail = true;
}
// Vingerafdruk van wat de motor en de export maakten: zo is na een ombouw te zien of het bit voor bit gelijk bleef.
const sha = (bufs) => { const h = createHash("sha256"); for (const x of bufs) h.update(x); return h.digest("hex").slice(0, 16); };
// Wat de motor voor het drumspoor krijgt (spec en stem): gelijk voor en na een ombouw is bit voor bit hetzelfde geluid.
const drm = data.spec.tracks.find((t) => t.id === "drm");
const drmIn = data.samples.filter((x) => drm?.regions.some((r) => r.takeId === x.id));
console.log(`drumspoor: spec ${sha([JSON.stringify(drm ?? null)])} stem ${sha(drmIn.flatMap((x) => x.channels.map((c) => Buffer.from(c, "base64"))))}`);
console.log(`afdruk: motor ${sha([0, 1].map((c) => fs.readFileSync(path.join(dir, `engine-${c}.f32`))))} export ${sha(stretch ? [0, 1].map((c) => fs.readFileSync(path.join(dir, `bounce-${c}.f32`))) : data.mix.map((m) => Buffer.from(m, "base64")))}`);
// Stretch: de elastische regions moeten echt anders klinken dan de browser (die ze als tape speelt).
if (stretch) {
  const spec = JSON.stringify(data.spec);
  if (!spec.includes('"elastic"')) { console.log("stretch: geen elastische regions in de spec"); fail = true; }
  // Warp: elke gekwantiseerde region moet meer dan twee punten hebben (de markers knikken de lijn).
  if (variant === "warp") {
    const warps = data.spec.tracks.flatMap((t) => t.regions).filter((r) => r.elastic).map((r) => r.elastic.warp.length);
    console.log(`warp: punten per region ${warps.join(", ")}`);
    if (warps.length < 4 || warps.some((n) => n < 4)) { console.log("warp: markers kwamen niet in de spec"); fail = true; }
  }
}
// KEEP=1: de map laten staan (om de motor er los opnieuw op te draaien).
if (!process.env.KEEP) fs.rmSync(dir, { recursive: true, force: true });
else console.log(`map: ${dir}`);
return fail;
}

const PRESETS = {
  keys: { ratio: 1, i0: 3, i1: 0.3, idecay: 0.4, attack: 0.003, decay: 1.5, sustain: 0, release: 0.25, level: 0.22, detune: 0 },
  bass: { ratio: 1, i0: 2.2, i1: 0.8, idecay: 0.15, attack: 0.003, decay: 0.6, sustain: 0.5, release: 0.08, level: 0.24, detune: 0 },
  pluck: { ratio: 2, i0: 4, i1: 0, idecay: 0.08, attack: 0.002, decay: 0.35, sustain: 0, release: 0.1, level: 0.22, detune: 0 },
  pad: { ratio: 1, i0: 1.2, i1: 1.2, idecay: 1, attack: 0.4, decay: 1, sustain: 0.8, release: 0.8, level: 0.13, detune: 1.006 },
  lead: { ratio: 1, i0: 2.5, i1: 2, idecay: 0.3, attack: 0.01, decay: 0.3, sustain: 0.8, release: 0.12, level: 0.15, detune: 1.003 },
};

function midiMix(m, sr, frames) {
  const out = [new Float64Array(frames), new Float64Array(frames)];
  const barDur = 240 / m.bpm;
  const beat = barDur / 4;
  const master = 10 ** ((m.masterDb ?? 0) / 20);
  for (const tr of m.tracks) {
    const p = PRESETS[tr.preset];
    const held = (t) => (t < p.attack ? t / p.attack : p.sustain + (1 - p.sustain) * Math.exp(-(t - p.attack) / p.decay));
    const x = ((tr.pan + 1) * Math.PI) / 4;
    const g = 10 ** (tr.volumeDb / 20) * master;
    const gl = g * Math.cos(x), gr = g * Math.sin(x);
    // Met een tempokaart komen de noten al in seconden mee (`timed`); anders hier uit het vaste tempo.
    const notes = tr.timed ?? tr.clips.flatMap((c) => {
      const a = (c.offset ?? 0) * 4, b = a + c.bars * 4;
      return c.notes
        .filter((n) => n.start >= a && Math.min(n.start + n.length, b) - n.start > 0)
        .map((n) => ({ start: c.start * barDur + (n.start - a) * beat, length: (Math.min(n.start + n.length, b) - n.start) * beat, pitch: n.pitch, vel: n.vel }));
    });
    {
      for (const n of notes) {
        const len = n.length;
        const s0 = Math.round(n.start * sr);
        const f = 440 * 2 ** ((n.pitch - 69) / 12);
        const vg = p.level * (n.vel / 127) ** 1.6;
        for (let k = 0; s0 + k < frames; k++) {
          const t = k / sr;
          let e;
          if (t < len) e = held(t);
          else {
            const r = (t - len) / p.release;
            if (r >= 1) break;
            e = held(len) * (1 - r) ** 3;
          }
          const idx = p.i1 + (p.i0 - p.i1) * Math.exp(-t / p.idecay);
          let v = Math.sin(2 * Math.PI * f * t + idx * Math.sin(2 * Math.PI * f * p.ratio * t));
          if (p.detune > 0) {
            const fd = f * p.detune;
            v = 0.5 * (v + Math.sin(2 * Math.PI * fd * t + idx * Math.sin(2 * Math.PI * fd * p.ratio * t)));
          }
          out[0][s0 + k] += vg * e * v * gl;
          out[1][s0 + k] += vg * e * v * gr;
        }
      }
    }
  }
  return out;
}

let failed = false;
for (const variant of process.env.VARIANT ? process.env.VARIANT.split(",") : ["gewoon", "tape", "automation", "effecten", "oud", "midi", "sends", "sidechain", "tempo", "drumoud", "stem", "tune", "modfx", "sat", "trem", "multiband", "amp", "mod", "vca", "eq", "session", "sampler", "drumsamples", "layers", "stretch", "warp"]) {
  console.log(`Proefproject ${variant}:`);
  if (await run(variant)) failed = true;
}
if (failed) {
  console.log(`Motor en browser klinken niet gelijk (drempel ${LIMIT_DB} dB).`);
  process.exit(1);
}
console.log("Motor en browser klinken gelijk.");

// Losse rekensom van de sampler: dezelfde stappen als engine/src/sampler.rs (Hermite, lus, ADSR, RBJ-laagdoorlaat,
// slices), apart uitgeschreven. Fader: mono gelijk vermogen, stereo zoals de StereoPannerNode (arrange.rs).
function samplerMix(m, sr, frames, samples) {
  const out = [new Float64Array(frames), new Float64Array(frames)];
  const master = 10 ** ((m.masterDb ?? 0) / 20);
  const MIN = 0.002;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const chOf = (id) => {
    const src = samples.find((s) => s.id === id);
    return src ? src.channels.slice(0, 2).map((c) => new Float32Array(Buffer.from(c, "base64").buffer.slice(0)).subarray(0, Math.floor(600 * sr))) : null;
  };
  // Een zone in monsters (het hoofdgeluid is zone 0 met gain 1, zonder take valt een zone weg).
  const zoneOf = (z, ch) => {
    const len0 = ch[0].length;
    const start = Math.min(Math.max(z.start, 0) * sr, len0);
    const end = Math.max(z.end > 0 ? Math.min(z.end * sr, len0) : len0, start);
    const ls = clamp(z.loopStart * sr, start, end);
    const le = z.loopEnd > 0 ? clamp(z.loopEnd * sr, ls, end) : end;
    return { ch, start, end, ls, le, loopOn: z.loopOn && le - ls >= 4, root: z.root, gain: z.gainDb ? 10 ** (z.gainDb / 20) : 1, lo: z.lo ?? 0, hi: z.hi ?? 127, vlo: z.velLo ?? 0, vhi: z.velHi ?? 127 };
  };
  for (const tr of m.tracks) {
    const sp = tr.spec;
    const zones = [zoneOf({ ...sp, gainDb: 0 }, chOf(sp.takeId))];
    for (const z of sp.zones ?? []) {
      const c = chOf(z.takeId);
      if (c) zones.push(zoneOf(z, c));
    }
    // Round robin: zones met hetzelfde bereik vormen een rij in de volgorde van de lijst (sampler.rs `with_zones`).
    for (const [i, z] of zones.entries()) {
      const same = (y) => y.lo === z.lo && y.hi === z.hi && y.vlo === z.vlo && y.vhi === z.vhi;
      z.rrN = sp.roundRobin ? zones.filter(same).length : 1;
      z.rrK = sp.roundRobin ? zones.slice(0, i).filter(same).length : 0;
    }
    const fade = Number.isFinite(sp.velFade) ? clamp(sp.velFade ?? 0, 0, 127) : 0;
    const stereo = zones.some((z) => z.ch.length === 2);
    const { start, end } = zones[0];
    let edges = sp.slices.map((x) => clamp(x * sr, start, end)).filter((x) => x < end).sort((a, b) => a - b);
    edges = edges.filter((x, i) => i === 0 || Math.abs(x - edges[i - 1]) >= 1);
    if (!edges.length || edges[0] > start + 0.5) edges.unshift(start);
    edges.push(end);
    const A = Math.max(sp.attack, MIN), D = Math.max(sp.decay, 0), S = clamp(sp.sustain, 0, 1), R = Math.max(sp.release, MIN);
    const gain = 10 ** (sp.gainDb / 20);
    let f = null;
    if (Number.isFinite(sp.cutoff) && sp.cutoff < 19999 && sp.cutoff < sr * 0.49) {
      const w0 = (2 * Math.PI * Math.max(sp.cutoff, 10)) / sr;
      const q = Math.SQRT1_2 + clamp(sp.res, 0, 1) * 9.3;
      const sn = Math.sin(w0), cs = Math.cos(w0);
      const al = sn / (2 * q), a0 = 1 + al;
      f = [(1 - cs) / 2 / a0, (1 - cs) / a0, (1 - cs) / 2 / a0, (-2 * cs) / a0, (1 - al) / a0];
    }
    // Hoe hard een zone klinkt (`Zone::weight`): binnen het bereik 1, met een overgang aan de binnenranden van de aanslag.
    const weight = (z, p, v, rr) => {
      p = Math.round(p);
      v = Math.round(v);
      if (p < z.lo || p > z.hi || (z.rrN > 1 && rr % z.rrN !== z.rrK)) return 0;
      if (fade <= 0) return v >= z.vlo && v <= z.vhi ? 1 : 0;
      const low = z.vlo === 0 ? 1 : clamp((v - (z.vlo - 0.5 - fade / 2)) / fade, 0, 1);
      const high = z.vhi >= 127 ? 1 : clamp((z.vhi + 0.5 + fade / 2 - v) / fade, 0, 1);
      return low * high;
    };
    const playing = (p, v, rr) => (sp.mode === "slice" ? [[zones[0], 1]] : zones.map((z) => [z, weight(z, p, v, rr)]).filter(([, w]) => w > 0));
    const region = (z, p) => {
      if (sp.mode === "classic") return [z.start, z.end, 2 ** ((p - z.root) / 12), true];
      if (sp.mode === "oneshot") return [z.start, z.end, 1, false];
      const k = Math.round(p) - 36;
      return k < 0 || k + 1 >= edges.length ? null : [edges[k], edges[k + 1], 1, false];
    };
    const held = (t) => (t < A ? t / A : t < A + D && D > 0 ? 1 - ((1 - S) * (t - A)) / D : S);
    const env = (t, len) => (t < len ? held(t) : Math.max(held(len) * (1 - (t - len) / R), 0));
    const duration = (len, p, v, rr) => {
      let d = 0;
      for (const [z] of playing(p, v, rr)) {
        const r = region(z, p);
        if (!r) continue;
        const smp = (r[1] - r[0]) / r[2] / sr;
        d = Math.max(d, r[3] ? (z.loopOn ? len + R : Math.min(len + R, smp)) : smp);
      }
      return d;
    };
    const herm = (s, x) => {
      const i = Math.floor(x), fr = x - i;
      const at = (k) => (k >= 0 && k < s.length ? s[k] : 0);
      const y0 = at(i - 1), y1 = at(i), y2 = at(i + 1), y3 = at(i + 2);
      const c = (y2 - y0) * 0.5;
      return y1 + fr * (c + fr * (y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3 + fr * (1.5 * (y1 - y2) + 0.5 * (y3 - y0))));
    };
    const zoneVoice = (z, i, len, p, vel, w) => {
      const r = region(z, p);
      if (!r) return null;
      const [b, stop, rate, gated] = r;
      let pos = b + i * rate;
      if (gated && z.loopOn && pos >= z.le) pos = z.ls + ((pos - z.ls) % (z.le - z.ls));
      else if (pos >= stop) return null;
      const t = i / sr;
      let g = ((gain * vel) / 127) * z.gain;
      if (w !== 1) g *= w;
      if (gated) g *= env(t, len);
      else g *= Math.min(t / MIN, 1) * Math.min((stop - pos) / (MIN * sr * rate), 1);
      const l = herm(z.ch[0], pos) * g;
      return [l, z.ch.length === 2 ? herm(z.ch[1], pos) * g : l];
    };
    // De som van de zones die de noot laat klinken; null als ze allemaal voorbij zijn.
    const voice = (i, len, p, vel, rr) => {
      let o = null;
      for (const [z, w] of playing(p, vel, rr)) {
        const v = zoneVoice(z, i, len, p, vel, w);
        if (v) o = o ? [o[0] + v[0], o[1] + v[1]] : [0 + v[0], 0 + v[1]];
      }
      return o;
    };
    const L = new Float64Array(frames), Rr = new Float64Array(frames), M = new Float64Array(frames);
    // Round robin: per noot de hoeveelste op zijn toets, op volgorde van begin (`round_robin_counts`).
    const rrOf = new Map();
    const seen = new Map();
    for (const n of tr.notes.filter((n) => n.length > 0 && Number.isFinite(n.start)).sort((a, b) => a.start - b.start)) {
      const k = Math.round(n.pitch);
      rrOf.set(n, seen.get(k) ?? 0);
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    for (const n of tr.notes) {
      if (!(n.length > 0)) continue;
      const rr = rrOf.get(n) ?? 0;
      const d = duration(n.length, n.pitch, n.vel, rr);
      if (d <= 0) continue;
      const s0 = Math.round(n.start * sr);
      const e0 = s0 + Math.ceil(d * sr) + 1;
      const z = [[0, 0], [0, 0]];
      for (let at = Math.max(s0, 0); at < Math.min(e0, frames); at++) {
        const v = voice(at - s0, n.length, n.pitch, n.vel, rr);
        if (!v) break;
        if (f) for (let c = 0; c < 2; c++) {
          const x = v[c];
          const y = f[0] * x + z[c][0];
          z[c][0] = f[1] * x - f[3] * y + z[c][1];
          z[c][1] = f[2] * x - f[4] * y;
          v[c] = y;
        }
        if (stereo) { L[at] += Math.fround(v[0]); Rr[at] += Math.fround(v[1]); } else M[at] += Math.fround(v[0]);
      }
    }
    const g = 10 ** (tr.volumeDb / 20) * master;
    const p = Math.min(1, Math.max(-1, tr.pan));
    for (let i = 0; i < frames; i++) {
      if (stereo) {
        const l = L[i] * g, r = Rr[i] * g;
        if (p <= 0) { const a = ((p + 1) * Math.PI) / 2; out[0][i] += l + r * Math.cos(a); out[1][i] += r * Math.sin(a); }
        else { const a = (p * Math.PI) / 2; out[0][i] += l * Math.cos(a); out[1][i] += r + l * Math.sin(a); }
      } else {
        const x = ((p + 1) * Math.PI) / 4;
        out[0][i] += M[i] * g * Math.cos(x);
        out[1][i] += M[i] * g * Math.sin(x);
      }
    }
  }
  return out;
}
