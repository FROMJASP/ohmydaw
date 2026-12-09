// Twee sporen op dezelfde ingang, allebei scherp: allebei nemen op (Jasper, 9-12-2026: "dan neemt maar 1 track op").
// Ook in Voice-over (scherp volgt de selectie): een klik op ● van een tweede spoor zet dat spoor erbij.
// Nagebootste motor zoals .qa-out/site/punch.mjs.
import { chromium } from "playwright";
const BASE = process.env.BASE ?? "http://localhost:4027";
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("FOUT pagina", e.message));
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) fails++; console.log(`${cond ? "OK  " : "FOUT"} ${name} ${extra}`); };
await p.goto(`${BASE}/studio`, { waitUntil: "networkidle" });
await p.evaluate(() => { localStorage.removeItem("ohmydaw-layout"); localStorage.removeItem("makemusic-hotkeys-v1"); localStorage.setItem("ohmydaw-dev-engine", "new"); });
await p.getByRole("button", { name: /create/i }).first().click();
await p.waitForURL(/studio\/(local|file|project)/);
await p.waitForTimeout(800);
await ctx.addInitScript(() => {
  const SR = 48000;
  const log = (window.__calls = []);
  let playing = false, frame = 0, t0 = 0, start = 0, rec = null, loop = null, laps = 0;
  window.__rec = { startFrame: 48000, frames: 400000 };
  const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake" };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => 0,
    unregisterCallback: () => {},
    convertFileSrc: (x) => x,
    invoke: async (cmd, args) => {
      if (!/^engine_(status|status_bin|midi_activity|capture_peaks)$/.test(cmd)) log.push([cmd, args && !(args instanceof Uint8Array) ? JSON.parse(JSON.stringify(args)) : null]);
      switch (cmd) {
        case "plugin:app|version": return "0.14.0";
        case "engine_ensure": case "engine_start": return info;
        case "engine_devices": case "engine_missing_samples": case "engine_midi_ports": case "engine_midi_outputs": return [];
        case "engine_record_start": rec = "takes/take-1"; return rec;
        case "engine_play_range": playing = true; t0 = performance.now(); start = frame = args.start; loop = args.loopStart != null ? [args.loopStart, args.loopEnd] : null; laps = 0; return null;
        case "engine_stop": case "engine_record_stop": {
          playing = false;
          if (!rec) return null;
          const r = { path: rec, sampleRate: SR, channels: [0], alignedBy: "clock", startClock: null, startPosition: 0, framesExpected: 0, framesLost: 0, ...window.__rec };
          rec = null;
          return r;
        }
        case "engine_take_from_recording": {
          // Een wav van de gevraagde lengte (stil), zodat de take opgeslagen kan worden.
          const n = Math.max(1, args.to - args.from), buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf);
          const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
          w(0, "RIFF"); v.setUint32(4, 36 + n * 4, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 1, true);
          v.setUint32(24, SR, true); v.setUint32(28, SR * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 32, true); w(36, "data"); v.setUint32(40, n * 4, true);
          return buf;
        }
        case "engine_status_bin": return null;
        case "engine_status": {
          if (playing) {
            // Een lus: de plek springt terug, de rondes tellen op (zoals de motor).
            const u = start + Math.round(((performance.now() - t0) / 1000) * SR);
            if (loop && u >= loop[0]) { const L = loop[1] - loop[0]; laps = Math.floor((u - loop[0]) / L); frame = loop[0] + ((u - loop[0]) % L); }
            else frame = u;
          }
          return { playing, frame, position: { bar: 0, beat: 0, fraction: 0 }, recording: !!rec, laps, peaks: [0, 0], trackPeaks: [[0, 0]], masterPeaks: [0, 0], outputLatencyMs: null, inputLatencyMs: null, dropouts: 0, sampleRate: SR };
        }
        default: return null;
      }
    },
  };
});
await p.reload({ waitUntil: "networkidle" });
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.waitForTimeout(2000);
const calls = (cmd) => p.evaluate((c) => window.__calls.filter((x) => x[0] === c).map((x) => x[1]), cmd);
const project = () => p.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open("makemusic"); r.onsuccess = () => res(r.result); r.onerror = rej; });
  const all = await new Promise((res) => { const q = db.transaction("projects").objectStore("projects").getAll(); q.onsuccess = () => res(q.result); });
  return all.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]?.data;
});

const heads = () => p.locator(".lane.trk[data-track]:not(.special)");
async function addMono() {
  await p.locator(".hdtools button.ico:not(.hidtog)").first().click();
  await p.locator(".ctxmenu button", { hasText: /Mono track/ }).first().click();
  await p.waitForTimeout(400);
}
async function record(ms = 1500) {
  await p.locator(".tools .b.rec, .transport .b.rec").first().click();
  await p.waitForTimeout(ms);
  await p.keyboard.press("Space");
  await p.waitForTimeout(2000);
}
const armedNow = () => p.evaluate(() => [...document.querySelectorAll(".lane.trk[data-track]:not(.special)")].map((l) => !!l.querySelector(".b.rec.on")));

// 1. Default: twee sporen op In 1, allebei scherp.
await addMono();
const ids = await heads().evaluateAll((ls) => ls.map((l) => l.getAttribute("data-track")));
ok("twee sporen", ids.length === 2, String(ids.length));
// Spoor 2 krijgt vanzelf In 2: zet hem op In 1 via de ingangskeuze in de kop.
await heads().nth(1).locator(".th-in").first().click();
await p.waitForTimeout(300);
await p.locator(".selmenu [role=option], .selmenu button, .selmenu li").filter({ hasText: /^\s*(1\s*)?In 1\b|^1$/ }).first().click();
await p.waitForTimeout(1500);
let d = await project();
console.log("tracks", JSON.stringify((d?.tracks ?? []).map((t) => [t.id, t.channel])));
ok("allebei op dezelfde ingang", (d?.tracks?.length === 2) && d.tracks[0].channel === d.tracks[1].channel, JSON.stringify((d?.tracks ?? []).map((t) => t.channel)));
for (let i = 0; i < 2; i++) { await heads().nth(i).locator(".b.rec").first().click(); await p.waitForTimeout(300); }
ok("allebei scherp", (await armedNow()).every(Boolean), JSON.stringify(await armedNow()));
await record();
const takes1 = (await calls("engine_take_from_recording")).length;
d = await project();
const got = (id) => (d.regions?.[id] ?? []).length;
ok("default: een take per spoor", takes1 === 2, String(takes1));
ok("default: allebei een region", got(ids[0]) === 1 && got(ids[1]) === 1, JSON.stringify(ids.map(got)));

// 2. Voice-over: scherp volgt de selectie. Spoor 1 kiezen, dan ● van spoor 2: allebei scherp en allebei opnemen.
await p.locator("button.m:has-text('View')").click();
await p.locator(".viewdrop .wsrow", { hasText: "Voice-over" }).click();
await p.waitForTimeout(600);
const hd = p.locator(".lane.trk[data-track]:not(.special) .hd");
const bb = await hd.nth(0).boundingBox();
await p.mouse.click(bb.x + bb.width - 70, bb.y + bb.height - 6);
await p.waitForTimeout(400);
ok("vo: klik op spoor 1, alleen spoor 1 scherp", JSON.stringify(await armedNow()) === "[true,false]", JSON.stringify(await armedNow()));
await heads().nth(1).locator(".b.rec").first().click();
await p.waitForTimeout(500);
ok("vo: ● van spoor 2 zet het erbij", JSON.stringify(await armedNow()) === "[true,true]", JSON.stringify(await armedNow()));
const before = (await calls("engine_take_from_recording")).length;
await record();
const takes2 = (await calls("engine_take_from_recording")).length - before;
ok("vo: allebei nemen op", takes2 === 2, String(takes2));
// ● nog eens op spoor 2 haalt het eraf; klik op spoor 2 zelf: alleen spoor 2.
await heads().nth(1).locator(".b.rec").first().click();
await p.waitForTimeout(400);
ok("vo: ● nog eens haalt het eraf", JSON.stringify(await armedNow()) === "[true,false]", JSON.stringify(await armedNow()));
const bb2 = await hd.nth(1).boundingBox();
await p.mouse.click(bb2.x + bb2.width - 70, bb2.y + bb2.height - 6);
await p.waitForTimeout(400);
ok("vo: klik op spoor 2, alleen spoor 2", JSON.stringify(await armedNow()) === "[false,true]", JSON.stringify(await armedNow()));

await b.close();
console.log(fails ? `${fails} FOUT` : "alles OK");
process.exit(fails ? 1 : 0);
