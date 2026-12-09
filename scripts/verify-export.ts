// De export (src/lib/exportPlan.ts en src/lib/audioOut.ts) nagerekend: bereik, namen,
// oude instellingen, wat een formaat toelaat, omzetten van samplerate, en elk
// bestandsformaat heen en terug door ffmpeg (FLAC en AIFF moeten monster voor
// monster gelijk zijn). Zonder ffmpeg worden alleen de bestanden zelf overgeslagen.
//
// tsx scripts/verify-export.ts

import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanExport, effective, fileName, resolveRange, defaultExport, safeName, dragEdge, previewFiles, rangeButton, sectionSpans } from "../src/lib/exportPlan";
import { applyExportPreset, BUILT_IN_EXPORT_PRESETS, cleanExportPresets, matchExportPreset, presetFrom } from "../src/lib/exportPresets";
import { cleanPresetSync, mergePresets } from "../src/lib/presetClean";
import { loudnessTo } from "../src/lib/loudness";
import { aiffFile, flacFile, fitLength, lastSound, mp3File, mp3KeepLevel, normalizePeak, padSilence, peakOf, quantize, resampleTo, toDb, toMono, wavFile } from "../src/lib/audioOut";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${b}\n      gekregen: ${a}`);
  }
}
function near(name: string, got: number, want: number, tol: number) {
  if (!(Math.abs(got - want) <= tol)) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${want} ± ${tol}\n      gekregen: ${got}`);
  }
}

// --- bereik -----------------------------------------------------------------
{
  const song = { sections: [{ bars: new Array(4) }, { bars: new Array(8) }, { bars: new Array(2) }] } as never;
  const r = (range: string, from = 0, to = 0, sel: { from: number; to: number } | null = null, loop: { from: number; to: number } | null = null) =>
    resolveRange({ range: range as never, markers: { from, to } }, song, 14, sel, loop);
  check("bereik: het hele stuk", r("song"), { from: 0, to: 14 });
  check("bereik: selectie", r("sel", 0, 0, { from: 2.5, to: 6 }), { from: 2.5, to: 6 });
  check("bereik: geen selectie is het hele stuk", r("sel"), { from: 0, to: 14 });
  check("bereik: lus", r("loop", 0, 0, null, { from: 4, to: 8 }), { from: 4, to: 8 });
  check("bereik: deel 2 tot en met 3", r("markers", 1, 2), { from: 4, to: 14 });
  check("bereik: één deel", r("markers", 1, 1), { from: 4, to: 12 });
  check("bereik: tot voor van wordt van", r("markers", 2, 0), { from: 12, to: 14 });
}

// --- namen ------------------------------------------------------------------
{
  const date = new Date(2026, 11, 3, 9, 5);
  const v = { project: "My Song", target: "Master", version: 3, date };
  check("naam: project en doel", fileName("{project} - {target}", v), "My Song - Master");
  check("naam: spoor en nummer", fileName("{project} - {n} {track}", { ...v, track: "Lead: Vox", n: 4 }), "My Song - 04 Lead Vox");
  check("naam: versie en datum", fileName("{project} {version} {date}", v), "My Song v3 2026-12-03");
  check("naam: tijdstempel erachter", fileName("{project}", v, true), "My Song 2026-12-03 0905");
  check("naam: tijdstempel niet dubbel", fileName("{project} {time}", v, true), "My Song 0905");
  check("naam: onbekend blijft staan", fileName("{project} {x}", v), "My Song {x}");
  check("naam: veilig", safeName(' ..a/b:c*? '), "a b c");
}

// --- instellingen -----------------------------------------------------------
{
  const old = cleanExport({ bits: 16, rate: 44100, click: true, stems: true, loudness: null });
  check("oud: stems wordt Stems met de mix", [old.target, old.per.stems.withMix, old.per.stems.bits, old.per.mix.rate, old.per.mix.click], ["stems", true, 16, 44100, true]);
  const loud = cleanExport({ bits: 24, loudness: { lufs: -16, ceiling: -1 } });
  check("oud: luidheidsdoel wordt Master", [loud.target, loud.per.master.loudness], ["master", { lufs: -16, ceiling: -1 }]);
  check("workspace Voice-over: Master op -16", [defaultExport({ lufs: -16, ceiling: -1 }).target, defaultExport({ lufs: -16, ceiling: -1 }).per.master.loudness.lufs], ["master", -16]);
  check("nieuw: zonder workspace Mix", defaultExport().target, "mix");
  const round = cleanExport(JSON.parse(JSON.stringify({ ...defaultExport(), target: "premaster", tail: -1, per: { ...defaultExport().per, mix: { ...defaultExport().per.mix, format: "flac", normalize: { kind: "peak", db: -1 } } } })));
  check("bewaren en terug", [round.target, round.tail, round.per.mix.format, round.per.mix.normalize], ["premaster", -1, "flac", { kind: "peak", db: -1 }]);
  check("onzin wordt standaard", cleanExport({ per: { mix: { format: "ogg", bits: 12, rate: 12345 } } } as never).per.mix.format, "wav");
  const t = defaultExport().per;
  check("AIFF kan geen 32", effective({ ...t.premaster, format: "aiff" }, 48000).bits, 24);
  check("MP3 op 96 kHz wordt 48", effective({ ...t.mix, format: "mp3", rate: 96000 }, 48000).sampleRate, 48000);
  check("MP3 op 88,2 kHz wordt 44,1", effective({ ...t.mix, format: "mp3", rate: 88200 }, 48000).sampleRate, 44100);
  check("rate 0 is die van het project", effective(t.mix, 44100).sampleRate, 44100);
}

// --- nabewerking --------------------------------------------------------------
const sine = (f: number, sr: number, sec: number, amp = 0.5) => {
  const x = new Float32Array(Math.round(sr * sec));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * f * i) / sr);
  return x;
};
const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
};
{
  // 1 kHz van 48 naar 44,1 kHz: zelfde lengte in tijd, zelfde niveau, zelfde toon.
  const [y] = resampleTo([sine(1000, 48000, 1)], 48000, 44100);
  check("omzetten: lengte", y.length, 44100);
  near("omzetten: niveau (dB)", toDb(rms(y, 2000, 42000) / (0.5 / Math.SQRT2)), 0, 0.05);
  let cross = 0;
  for (let i = 2001; i < 42000; i++) if (y[i - 1] < 0 && y[i] >= 0) cross++;
  near("omzetten: toonhoogte (doorgangen)", cross, (1000 * 40000) / 44100, 1);
  // 23 kHz past niet in 44,1 kHz: het filter moet hem wegnemen in plaats van terugvouwen.
  const [z] = resampleTo([sine(23000, 48000, 1)], 48000, 44100);
  const leak = toDb(rms(z, 2000, 42000) / (0.5 / Math.SQRT2));
  const [pass] = resampleTo([sine(18000, 48000, 1)], 48000, 44100);
  near("omzetten: 18 kHz blijft (dB)", toDb(rms(pass, 2000, 42000) / (0.5 / Math.SQRT2)), 0, 0.1);
  if (!(leak < -85)) { failures++; console.log(`FOUT  omzetten: 23 kHz vouwt terug (${leak.toFixed(1)} dB)`); }
  // Omhoog en terug blijft gelijk.
  const x = sine(440, 44100, 0.5);
  const [back] = resampleTo(resampleTo([x], 44100, 96000), 96000, 44100);
  let err = 0;
  for (let i = 1000; i < x.length - 1000; i++) err = Math.max(err, Math.abs(back[i] - x[i]));
  if (!(toDb(err) < -70)) { failures++; console.log(`FOUT  omzetten heen en terug: ${toDb(err).toFixed(1)} dB`); }
}
{
  const a = new Float32Array([0.5, 0.5, 0, 0]);
  const b = new Float32Array([-0.5, 0.5, 0, 0.001]);
  check("mono: het gemiddelde", [...toMono([a, b])[0]], [0, 0.5, 0, 0.0005].map((v) => Math.fround(v)));
  check("laatste geluid boven -90 dB", lastSound([a, b]), 3);
  check("laatste geluid zonder het zachte", lastSound([a, b], -40), 1);
  check("stilte ervoor en erna", [...padSilence([new Float32Array([1, 2])], 2, 1)[0]], [0, 0, 1, 2, 0]);
  check("precies zo lang", [...fitLength([new Float32Array([1, 2, 3])], 2)[0], ...fitLength([new Float32Array([1])], 3)[0]], [1, 2, 1, 0, 0]);
  const c = [sine(100, 48000, 0.1, 0.9)];
  normalizePeak(c, -6);
  near("piek op -6 dBFS", toDb(peakOf(c)), -6, 1e-4);
}

// --- bestanden door ffmpeg --------------------------------------------------
let ffmpeg = true;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  ffmpeg = false;
  console.log("(geen ffmpeg: de bestanden zelf overgeslagen)");
}
async function files() {
  const dir = mkdtempSync(join(tmpdir(), "omd-export-"));
  const sr = 48000;
  // Stereo, links een toon, rechts ruis en stilte: zo krijgt FLAC elke soort subframe.
  const n = sr * 2 + 123;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < n; i++) {
    L[i] = 0.6 * Math.sin((2 * Math.PI * 440 * i) / sr) * (i < n / 2 ? 1 : 0.3);
    R[i] = i > sr ? 0 : 0.2 * (rnd() * 2 - 1);
  }
  const ch = [L, R];
  /** Een bestand door ffmpeg naar ruwe s32 of f32, met het aantal kanalen en de samplerate. */
  const decode = (file: string, fmt: "s32le" | "f32le") => {
    const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", fmt, "-"], { maxBuffer: 1 << 28 });
    const info = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=sample_rate,channels", "-of", "csv=p=0", file]).toString().trim();
    return { raw, info };
  };
  const same = (name: string, file: string, bytes: Uint8Array, bits: 16 | 24, src = ch) => {
    writeFileSync(file, bytes);
    const { raw, info } = decode(file, "s32le");
    check(`${name}: kanalen en samplerate`, info, `${sr},2`);
    const got = new Int32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    const want = quantize(src, bits, false);
    check(`${name}: lengte`, got.length, want.length);
    let diff = 0;
    for (let i = 0; i < want.length; i++) if (got[i] >> (32 - bits) !== want[i]) diff++;
    check(`${name}: monster voor monster gelijk`, diff, 0);
  };
  same("WAV 16", join(dir, "a.wav"), wavFile(ch, sr, 16, false), 16);
  same("WAV 24", join(dir, "b.wav"), wavFile(ch, sr, 24, false), 24);
  same("AIFF 16", join(dir, "c.aif"), aiffFile(ch, sr, 16, false), 16);
  same("AIFF 24", join(dir, "d.aif"), aiffFile(ch, sr, 24, false), 24);
  same("FLAC 16", join(dir, "e.flac"), flacFile(ch, sr, 16, false), 16);
  same("FLAC 24", join(dir, "f.flac"), flacFile(ch, sr, 24, false), 24);
  // FLAC moet ook echt kleiner zijn dan WAV.
  const flacSize = readFileSync(join(dir, "f.flac")).length;
  const wavSize = readFileSync(join(dir, "b.wav")).length;
  if (!(flacSize < wavSize * 0.8)) { failures++; console.log(`FOUT  FLAC is niet kleiner: ${flacSize} tegen ${wavSize}`); }
  // Lang genoeg voor framenummers van twee en drie bytes (vanaf 128 en 2048 blokken).
  {
    const long = new Float32Array(4096 * 2100 + 77);
    for (let i = 0; i < long.length; i++) long[i] = 0.3 * Math.sin(i * 0.013) + ((i * 7919) % 101) / 4000;
    same("FLAC lang (2100 blokken)", join(dir, "k.flac"), flacFile([long, long], sr, 16, false), 16, [long, long]);
  }
  // Mono FLAC en een hele stille.
  same("FLAC mono", join(dir, "g.flac"), flacFile([L, L], sr, 16, false), 16, [L, L]);
  {
    writeFileSync(join(dir, "h.flac"), flacFile([new Float32Array(5000), new Float32Array(5000)], 44100, 16, false));
    const { raw } = decode(join(dir, "h.flac"), "s32le");
    check("FLAC stilte", [raw.length, raw.every((b) => b === 0)], [5000 * 2 * 4, true]);
  }
  // 32 bit float: exact.
  {
    writeFileSync(join(dir, "i.wav"), wavFile(ch, sr, 32));
    const { raw } = decode(join(dir, "i.wav"), "f32le");
    const got = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    let diff = 0;
    for (let i = 0; i < n; i++) if (got[2 * i] !== L[i] || got[2 * i + 1] !== R[i]) diff++;
    check("WAV 32 float: gelijk", diff, 0);
  }
  // Dither bij 16 bit: hooguit één stapje ernaast, en gemiddeld niet scheef.
  {
    const d = quantize([new Float32Array(48000).fill(0.25)], 16, true);
    let mx = 0;
    let sum = 0;
    for (const v of d) { mx = Math.max(mx, Math.abs(v - 0.25 * 32767)); sum += v - 0.25 * 32767; }
    check("dither: hooguit één stapje", mx <= 1.25, true);
    near("dither: gemiddeld op de waarde", sum / d.length, 0, 0.02);
  }
  // MP3: leesbaar, zelfde lengte (op een frame na), zelfde niveau.
  {
    const bytes = await mp3File([sine(1000, 44100, 3), sine(1000, 44100, 3)], 44100, 320);
    writeFileSync(join(dir, "j.mp3"), bytes);
    const { raw, info } = decode(join(dir, "j.mp3"), "f32le");
    check("MP3: kanalen en samplerate", info, "44100,2");
    const got = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    near("MP3: lengte (s)", got.length / 2 / 44100, 3, 0.06);
    const left = got.filter((_, i) => i % 2 === 0);
    near("MP3: niveau (dB)", toDb(rms(left, 10000, 120000) / (0.5 / Math.SQRT2)), 0, 0.3);
  }
  // MP3 met een luidheidsdoel (Master, of Mix op LUFS): zoals runExport, eerst naar het doel, dan coderen
  // met mp3KeepLevel. LAME zet een vaste bitrate tot 160 kbps 0,45 dB zachter; ffmpeg moet het doel meten.
  {
    const sr = 48000;
    const n = sr * 8;
    let seed = 3;
    let lp = 0;
    const voice = Array.from({ length: 2 }, () => new Float32Array(n));
    for (let i = 0; i < n; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      lp += 0.15 * (seed / 2 ** 32 - 0.5 - lp);
      const env = Math.max(0, Math.sin(Math.PI * 3 * (i / sr))) ** 2;
      const v = (lp * 2 + 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr)) * env * 0.08;
      voice[0][i] = v;
      voice[1][i] = v * 0.8;
    }
    const lufsOf = (bytes: Uint8Array) => {
      writeFileSync(join(dir, "loud.mp3"), bytes);
      const out = execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -i '${join(dir, "loud.mp3")}' -af ebur128=peak=true -f null - 2>&1`]).toString();
      const sum = out.slice(out.lastIndexOf("Summary"));
      return { I: Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1]), TP: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)?.[1]) };
    };
    for (const [lufs, kbps] of [[-16, 128], [-14, 192], [-16, 320]] as const) {
      const ch = voice.map((c) => c.slice());
      const done = loudnessTo(ch, sr, { lufs, ceiling: -1 });
      check(`MP3 ${kbps} kbps op ${lufs}: niveau houden mag`, mp3KeepLevel(ch, kbps, !!done), true);
      const r = lufsOf(await mp3File(ch, sr, kbps, mp3KeepLevel(ch, kbps, !!done)));
      near(`MP3 ${kbps} kbps met doel ${lufs} LUFS (ffmpeg)`, r.I, lufs, 0.1);
      check(`MP3 ${kbps} kbps: true peak onder 0`, r.TP < 0, true);
    }
    // Zonder doel blijft het zoals het was; met pieken tegen vol bereik ook (anders zou het clippen).
    check("MP3 zonder luidheidsdoel: geen keepLevel", mp3KeepLevel(voice, 128, false), false);
    check("MP3 met pieken op vol bereik: geen keepLevel", mp3KeepLevel([new Float32Array([0, 0.99, -0.5])], 128, true), false);
  }
  rmSync(dir, { recursive: true, force: true });
}

// --- het venster: gesleept gebied, randen, knoppen, namen, presets -------------
{
  const song = { sections: [{ bars: new Array(4) }, { bars: new Array(8) }, { bars: new Array(2) }] } as never;
  check("bereik: gesleept gebied", resolveRange({ range: "custom", markers: { from: 0, to: 0 }, custom: { from: 3, to: 7.5 } }, song, 14, null, null), { from: 3, to: 7.5 });
  check("bereik: gesleept zonder gebied is het hele stuk", resolveRange({ range: "custom", markers: { from: 0, to: 0 }, custom: null }, song, 14, null, null), { from: 0, to: 14 });
  check("delen in maten", sectionSpans(song), [{ from: 0, to: 4 }, { from: 4, to: 12 }, { from: 12, to: 14 }]);
  const spans = sectionSpans(song);
  check("knop: hele stuk", rangeButton({ from: 0, to: 14 }, { from: 0, to: 14 }, null, null, spans), "song");
  check("knop: deel 2", rangeButton({ from: 4, to: 12 }, { from: 0, to: 14 }, null, null, spans), "s1");
  check("knop: selectie gaat voor een deel", rangeButton({ from: 4, to: 12 }, { from: 0, to: 14 }, { from: 4, to: 12 }, null, spans), "sel");
  check("knop: niets", rangeButton({ from: 1, to: 2 }, { from: 0, to: 14 }, null, { from: 0, to: 1 }, spans), null);
  // Randen slepen: op het raster van een kwart maat, nooit voorbij de andere rand, nooit voor 0.
  const r = { from: 4, to: 8 };
  check("rand begin op het raster", dragEdge(r, "from", 2.6, 0.25), { from: 2.5, to: 8 });
  check("rand begin vrij", dragEdge(r, "from", 2.6, 0), { from: 2.6, to: 8 });
  check("rand begin niet voorbij het eind", dragEdge(r, "from", 9, 0.25), { from: 7.75, to: 8 });
  check("rand begin niet voor 0", dragEdge(r, "from", -3, 1), { from: 0, to: 8 });
  check("rand eind op het raster", dragEdge(r, "to", 10.4, 1), { from: 4, to: 10 });
  check("rand eind niet voor het begin", dragEdge(r, "to", 1, 1), { from: 4, to: 5 });
  check("verschuiven houdt de lengte", dragEdge(r, "move", 7.3, 1, 1), { from: 6, to: 10 });
  check("verschuiven niet voor 0", dragEdge(r, "move", 0.5, 1, 3), { from: 0, to: 4 });

  // Namen zoals runExport ze maakt: bij stems eerst de mix (00), dan de sporen, de klik als laatste.
  const date = new Date(2026, 11, 5, 9, 7);
  const v = { project: "My Song", version: 3, date, targets: { mix: "Mix", stems: "Stems", premaster: "Premaster", master: "Master" }, mix: "Mix", click: "Click" };
  const ex = defaultExport();
  check("voorbeeld: mix", previewFiles(ex, v, [], false), { names: ["My Song.wav"], total: 1, sub: null });
  const master = { ...ex, target: "master" as const, per: { ...ex.per, master: { ...ex.per.master, format: "flac" as const, name: "{project} - Master {version}" } } };
  check("voorbeeld: master flac met versie", previewFiles(master, v, [], false), { names: ["My Song - Master v3.flac"], total: 1, sub: null });
  const stems = { ...ex, target: "stems" as const, per: { ...ex.per, stems: { ...ex.per.stems, withMix: true, click: true } } };
  check("voorbeeld: stems, de eerste drie en het totaal", previewFiles(stems, v, ["Kick", "Bass", "Vox", "Gtr"], false), {
    names: ["My Song - 00 Mix.wav", "My Song - 01 Kick.wav", "My Song - 02 Bass.wav"],
    total: 6,
    sub: "My Song stems",
  });
  check("voorbeeld: stems in een zip", previewFiles(stems, v, ["Kick"], true), { names: ["My Song stems.zip"], total: 1, sub: null });
  check("voorbeeld: tijdstempel", previewFiles({ ...ex, stamp: true }, v, [], false).names, ["My Song 2026-12-05 0907.wav"]);

  // Oude projecten zonder de nieuwe velden: meenemen staat aan, geen gesleept gebied.
  const old = cleanExport({ per: {} } as never);
  check("nieuw veld: meenemen standaard aan", old.syncSel, true);
  check("nieuw veld: geen gebied", old.custom, null);
  check("gesleept gebied bewaard", cleanExport({ per: {}, range: "custom", custom: { from: 2, to: 5 } } as never).custom, { from: 2, to: 5 });
  check("verkeerd gebied valt weg", cleanExport({ per: {}, range: "custom", custom: { from: 5, to: 2 } } as never).custom, null);

  // Presets: terugzetten kiest het doel; herkennen; bewaren en schoonmaken; samenvoegen en weggooien.
  const stream = BUILT_IN_EXPORT_PRESETS.find((p) => p.id === "x-streaming")!;
  const applied = applyExportPreset(ex, stream);
  check("preset: doel", applied.target, "master");
  check("preset: luidheid", applied.per.master.loudness, { lufs: -14, ceiling: -1 });
  check("preset: 24 bit 44,1", [applied.per.master.bits, applied.per.master.rate], [24, 44100]);
  check("preset: de mix blijft", applied.per.mix, ex.per.mix);
  check("preset: herkend", matchExportPreset(applied, BUILT_IN_EXPORT_PRESETS)?.id, "x-streaming");
  check("preset: na een wijziging niet meer", matchExportPreset({ ...applied, per: { ...applied.per, master: { ...applied.per.master, bits: 16 } } }, BUILT_IN_EXPORT_PRESETS), null);
  const podcast = applyExportPreset(ex, BUILT_IN_EXPORT_PRESETS.find((p) => p.id === "x-podcast")!);
  check("preset podcast: mono -16", [podcast.per.master.mono, podcast.per.master.loudness.lufs], [true, -16]);
  const mine = presetFrom({ ...applied, folder: "download" }, "pre-1", "  Club  ");
  check("eigen preset: naam en map", [mine.name, mine.folder, mine.target], ["Club", "download", "master"]);
  check("eigen preset: terug gelijk", matchExportPreset({ ...applied, folder: "download" }, [mine])?.id, "pre-1");
  check("eigen preset: map anders telt", matchExportPreset({ ...applied, folder: "bounces" }, [mine]), null);
  const cleaned = cleanExportPresets([mine, { id: "x", name: "", target: "mix", settings: {} }, { id: "y", name: "Y", target: "nope" }, { id: "z", name: "Z", target: "mix", settings: { bits: 99, format: "ogg" } }]);
  check("schoonmaken: lege naam en onbekend doel weg", cleaned.map((p) => p.id), ["pre-1", "z"]);
  check("schoonmaken: verkeerde waarden naar de standaard", [cleaned[1].settings.bits, cleaned[1].settings.format], [24, "wav"]);
  const a = cleanPresetSync({ own: [], exports: [mine], deleted: [] });
  const b = cleanPresetSync({ own: [], exports: [{ ...mine, id: "pre-2", name: "Other" }], deleted: ["pre-1"] });
  check("samenvoegen: weggooien telt overal", mergePresets(a, b).exports?.map((p) => p.id), ["pre-2"]);
  check("samenvoegen: beide", mergePresets(a, cleanPresetSync({ own: [], exports: [{ ...mine, id: "pre-3" }], deleted: [] })).exports?.map((p) => p.id), ["pre-1", "pre-3"]);
}

void (async () => {
if (ffmpeg) await files();
if (failures > 0) {
  console.log(`\n${failures} controle(s) mislukt.`);
  process.exit(1);
}
console.log("De export klopt.");
})();
