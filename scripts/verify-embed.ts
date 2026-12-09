// De insluitbare opnemer (docs/embed.md) nagerekend zonder browser: wie hem mag insluiten, wat de pagina
// mag instellen, knippen en bijsnijden met fades, en het bestand: luidheid op het doel (ook in de mp3,
// LAME zet bij een vaste bitrate het geluid zachter) en de lengte. Bestanden door ffmpeg als die er is.
//
// tsx scripts/verify-embed.ts

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { embedSettings, frameAncestors, originAllowed, partnerOf } from "../src/lib/embedPartners";
import { cutRange, CUT_XFADE, finishRecording, peaksOf, trimFade } from "../src/lib/embedEdit";
import { lameScale, mp3File } from "../src/lib/audioOut";
import { measureLoudness } from "../src/lib/loudness";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${JSON.stringify(want)}\n      gekregen: ${JSON.stringify(got)}`);
  }
}
function near(name: string, got: number, want: number, tol: number) {
  if (!(Math.abs(got - want) <= tol)) {
    failures++;
    console.log(`FOUT  ${name}\n      verwacht: ${want} ± ${tol}\n      gekregen: ${got}`);
  }
}

(async () => {
  // --- partners ----------------------------------------------------------------
  const st = partnerOf("stemacteren")!;
  check("partner bestaat", !!st, true);
  check("onbekende partner", partnerOf("nope"), null);
  check("stemacteren.nl mag", originAllowed(st, "https://stemacteren.nl"), true);
  check("www mag", originAllowed(st, "https://www.stemacteren.nl"), true);
  check("x.dev mag", originAllowed(st, "https://x.dev.stemacteren.nl"), true);
  check("http (zonder s) mag niet", originAllowed(st, "http://stemacteren.nl"), false);
  check("een ander subdomein mag niet", originAllowed(st, "https://evil.stemacteren.nl"), false);
  check("lijkt erop, is het niet", originAllowed(st, "https://stemacteren.nl.evil.com"), false);
  check("localhost met poort", originAllowed(st, "http://localhost:3000"), true);
  check("localhost zonder poort", originAllowed(st, "http://localhost"), true);
  check("localhost met rare poort", originAllowed(st, "http://localhost:3000.evil.com"), false);
  check("127.0.0.1 met poort", originAllowed(st, "http://127.0.0.1:3000"), true);
  check("dev en predev", [originAllowed(st, "https://dev.stemacteren.nl"), originAllowed(st, "https://predev.stemacteren.nl")], [true, true]);
  check("demo kent 127.0.0.1 niet", originAllowed(partnerOf("demo")!, "http://127.0.0.1:3000"), false);
  check("1plek-hub is geen ouder (berichten)", originAllowed(st, "https://iam.1plek.com"), false);
  check("1plek-hub wel in frame-ancestors", ["https://iam.1plek.com", "https://iam.mini.1plek.com", "https://dev.iam.1plek.com", "https://iam.predev.1plek.com"].every((o) => frameAncestors(st).split(" ").includes(o)), true);
  check("demo heeft geen voorouders erbij", frameAncestors(partnerOf("demo")!).includes("1plek"), false);
  check("leeg", originAllowed(st, null), false);
  check("frame-ancestors onbekend", frameAncestors(null), "'none'");
  check("frame-ancestors bevat localhost", frameAncestors(st).includes("http://localhost:*"), true);

  // --- instellingen --------------------------------------------------------------
  const d = embedSettings(st, {});
  check("standaard Stemacteren", [d.format, d.bitrate, d.lang, d.loudness], ["mp3", 128, "nl", { lufs: -16, ceiling: -1 }]);
  check("wav mag", embedSettings(st, { format: "wav" }).format, "wav");
  check("onbekend formaat valt terug", embedSettings(st, { format: "ogg" }).format, "mp3");
  check("bitrate uit de lijst", embedSettings(st, { bitrate: "192" }).bitrate, 192);
  check("vreemde bitrate valt terug", embedSettings(st, { bitrate: "100" }).bitrate, 128);
  check("maxSeconds begrensd", [embedSettings(st, { maxSeconds: "1" }).maxSeconds, embedSettings(st, { maxSeconds: "99999" }).maxSeconds], [5, 3600]);
  check("luidheid uit", embedSettings(st, { loudness: "off" }).loudness, null);
  check("luidheid eigen doel", embedSettings(st, { loudness: "-23" }).loudness, { lufs: -23, ceiling: -1 });
  check("luidheid begrensd", embedSettings(st, { loudness: "0" }).loudness?.lufs, -6);
  check("taal en", embedSettings(st, { lang: "en" }).lang, "en");

  // --- knippen -------------------------------------------------------------------
  const SR = 1000;
  const ramp = Float32Array.from({ length: 1000 }, (_, i) => i);
  const c = cutRange(ramp, SR, 0.2, 0.5);
  check("knippen: 300 monsters eruit", c.length, 700);
  const x = Math.round(CUT_XFADE * SR);
  check("knippen: vóór de naad onaangeroerd", c[200 - x - 1], 200 - x - 1);
  check("knippen: na de naad het stuk van na het gat", c[200], 500);
  check("knippen: het eind blijft", c[699], 999);
  // De naad: 190..199 vloeit over in 490..499 met gelijk vermogen (cos en sin van een kwart sinus).
  const p0 = 0.5 / x;
  near("knippen: naad, eerste monster", c[200 - x], 190 * Math.cos((p0 * Math.PI) / 2) + 490 * Math.sin((p0 * Math.PI) / 2), 1e-3);
  const p1 = (x - 0.5) / x;
  near("knippen: naad, laatste monster", c[199], 199 * Math.cos((p1 * Math.PI) / 2) + 499 * Math.sin((p1 * Math.PI) / 2), 1e-3);
  check("knippen: leeg stuk doet niets", cutRange(ramp, SR, 0.5, 0.5), ramp);
  check("knippen: alles eruit", cutRange(ramp, SR, 0, 1).length, 0);

  // --- bijsnijden met fades ------------------------------------------------------------
  const ones = new Float32Array(1000).fill(1);
  const tf = trimFade(ones, SR, 0.1, 0.6, 0.05);
  check("bijsnijden: lengte", tf.length, 500);
  check("fade in begint bij nul", tf[0] < 0.05, true);
  check("fade in eindigt vol", tf[49] > 0.99 && tf[50] === 1, true);
  check("fade uit eindigt bij nul", tf[499] < 0.05, true);
  check("bijsnijden raakt het origineel niet", ones[100], 1);
  const pk = peaksOf(Float32Array.from([0, 0.5, -0.25, 0, 1, -1]), 0, 6, 2);
  check("golfvorm: min en max per kolom", Array.from(pk), [-0.25, 0.5, -1, 1]);

  // --- het bestand ------------------------------------------------------------------
  // Spraakachtig: ruis door een laagdoorlaat met lettergrepen, zacht (rond -30 dBFS).
  const sr = 48000;
  const n = sr * 6;
  const voice = new Float32Array(n);
  let seed = 3;
  let lp = 0;
  let lp2 = 0;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    lp += 0.2 * (seed / 2 ** 32 - 0.5 - lp);
    lp2 += 0.2 * (lp - lp2);
    const t = i / sr;
    voice[i] = (lp2 * 1.8 + 0.35 * Math.sin(2 * Math.PI * 180 * t)) * Math.max(0, Math.sin(Math.PI * 4 * t)) ** 2 * 0.09;
  }
  const settings = { format: "wav" as const, bitrate: 128, loudness: { lufs: -16, ceiling: -1 } };
  const w = await finishRecording({ audio: voice, sr, start: 1, end: 5, fade: 0.03, settings });
  check("wav: mono 16 bit", [w.mime, w.ext, w.sampleRate], ["audio/wav", "wav", 48000]);
  near("wav: lengte", w.duration, 4, 1e-9);
  near("wav: luidheid op het doel", w.lufs ?? 0, -16, 0.05);
  check("wav: echte piek onder het plafond", w.peak <= -1 + 1e-6, true);
  const off = await finishRecording({ audio: voice, sr, start: 0, end: 6, fade: 0, settings: { ...settings, loudness: null } });
  near("zonder doel: het niveau blijft", off.lufs ?? 0, measureLoudness([voice], sr).integrated ?? 0, 0.01);
  // Een apparaat op 16 kHz: mp3 gaat naar 44,1.
  const low = await finishRecording({ audio: voice.subarray(0, sr), sr: 16000, start: 0, end: 3, fade: 0, settings: { ...settings, format: "mp3" } });
  check("16 kHz naar 44,1 voor mp3", low.sampleRate, 44100);

  check("LAME schaalt: 128 kbps", lameScale(128), 0.95);
  check("LAME schaalt: 192, 224, 256", [lameScale(192), lameScale(224), lameScale(256)], [0.97, 0.98, 1]);

  let ffmpeg = true;
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  } catch {
    ffmpeg = false;
    console.log("ffmpeg ontbreekt: de mp3 wordt niet nagemeten.");
  }
  if (ffmpeg) {
    const dir = mkdtempSync(join(tmpdir(), "verify-embed-"));
    const measure = (bytes: Uint8Array, ext: string) => {
      const f = join(dir, `x.${ext}`);
      writeFileSync(f, bytes);
      const out = execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -i '${f}' -af ebur128=peak=true -f null - 2>&1`]).toString();
      const sum = out.slice(out.lastIndexOf("Summary"));
      const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", f]).toString()).streams[0];
      return { I: Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1]), TP: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)?.[1]), ch: info.channels, br: Number(info.bit_rate) };
    };
    near("ffmpeg: wav op -16", measure(w.bytes, "wav").I, -16, 0.1);
    for (const kbps of [96, 128, 192]) {
      const m = await finishRecording({ audio: voice, sr, start: 1, end: 5, fade: 0.03, settings: { ...settings, format: "mp3", bitrate: kbps } });
      const r = measure(m.bytes, "mp3");
      near(`ffmpeg: mp3 ${kbps} kbps op -16`, r.I, -16, 0.2);
      check(`ffmpeg: mp3 ${kbps} kbps mono`, r.ch, 1);
      near(`ffmpeg: mp3 ${kbps} kbps bitrate`, r.br, kbps * 1000, 1000);
      check(`ffmpeg: mp3 ${kbps} kbps true peak onder 0`, r.TP < 0, true);
    }
    // Zonder keepLevel blijft mp3File zoals de export hem kent (0,45 dB zachter bij 128).
    const sine = Float32Array.from({ length: sr * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr));
    const plain = measure(await mp3File([sine], sr, 128), "mp3").I;
    const kept = measure(await mp3File([sine], sr, 128, true), "mp3").I;
    near("keepLevel heft het zachter zetten van LAME op", kept - plain, 0.45, 0.05);
    rmSync(dir, { recursive: true, force: true });
  }

  if (failures) {
    console.log(`\n${failures} controle(s) mislukt.`);
    process.exit(1);
  }
  console.log("De opnemer klopt.");
})();
