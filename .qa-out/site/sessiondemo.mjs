// Beeld van de Session View (docs/sessionview.md) voor het bord en de devlog: een project met zes sporen en vijf scènes,
// een scène die speelt en een clip die wacht, de mixer onder de kolommen en een gekozen clip met zijn Launch-vak.
// node .qa-out/site/sessiondemo.mjs [basis-url]   OUT=<bestand.jpg> (standaard public/devlog/session.jpg), THEME=<naam>
import { chromium, webkit } from "playwright";
const base = process.argv[2] ?? "http://localhost:4027";
const out = process.env.OUT ?? "public/devlog/session.jpg";
const b = await (process.env.ENGINE === "webkit" ? webkit : chromium).launch(process.env.ENGINE === "webkit" ? {} : { args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2 });
await ctx.addInitScript(() => {
  const SR = 48000;
  let playing = false;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    plugins: { event: { unregisterListener: () => {} } }, metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => 0, unregisterListener: () => {}, unregisterCallback: () => {}, convertFileSrc: (x) => x,
    invoke: async (cmd) => {
      const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake" };
      switch (cmd) {
        case "plugin:app|version": return "0.14.0";
        case "engine_start": case "engine_ensure": return info;
        case "engine_play_range": playing = true; return null;
        case "engine_stop": playing = false; return null;
        case "engine_missing_samples": return [];
        case "engine_status_bin": throw new Error("command not found");
        case "engine_capture_peaks": return { sampleRate: SR, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
        // Spelend 5,5 s in: maat 2,75 bij 120 bpm.
        case "engine_status": return { playing, frame: playing ? SR * 5.5 : 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0.3, 0.3], trackPeaks: [], masterPeaks: [0.4, 0.38], outputLatencyMs: 0, inputLatencyMs: 0, dropouts: 0, bufferFrames: 256, laps: 0 };
        case "engine_devices": return [{ id: "coreaudio:x", host: "CoreAudio", name: "Fake", inputChannels: 2, outputChannels: 2, sampleRates: [48000], bufferMin: 15, bufferMax: 4096, defaultInput: true, defaultOutput: true }];
        default: return null;
      }
    },
  };
});
const p = await ctx.newPage();
await p.goto(`${base}/studio`, { waitUntil: "networkidle" });
await p.getByRole("button", { name: /new project/i }).first().click().catch(() => {});
await p.getByRole("button", { name: /create/i }).first().click();
await p.waitForURL(/studio\/(local|project)/);
await p.waitForTimeout(1200);
const id = new URL(p.url()).pathname.split("/").pop() || new URL(p.url()).searchParams.get("id");
await p.evaluate(async (pid) => {
  const db = await new Promise((ok, no) => { const r = indexedDB.open("makemusic"); r.onsuccess = () => ok(r.result); r.onerror = no; });
  const get = () => new Promise((ok) => { const q = db.transaction("projects").objectStore("projects").get(pid); q.onsuccess = () => ok(q.result); });
  const rec = await get();
  const cols = ["#3aa0c9", "#3fbf9f", "#7b7bf0", "#e0629a", "#a8c94f", "#b58ae8", "#c9b45a"];
  const names = [["Drums", ["Groove A", "Groove B", "Fill", "Break", "Groove A"]], ["Bass", ["Root", "Walk", null, "Octaves", "Root"]], ["Keys", ["Chords", null, "Stabs", "Chords 2", null]], ["Pads", ["Wash", "Wash", null, "Swell", "Wash"]], ["Lead", [null, "Hook", "Hook 2", null, "Outro"]], ["Vox", [null, "Verse", "Chorus", "Bridge", null]]];
  const tracks = names.map(([n], i) => ({ id: `t${i}`, name: n, channel: 0, armed: false, color: cols[i], instrument: { type: "synth", preset: "keys" } }));
  const scenes = ["Intro", "Verse", "Chorus", "Bridge", "Outro"].map((n, i) => ({ id: `s${i}`, name: n }));
  const slots = {};
  names.forEach(([, clips], ti) => {
    clips.forEach((c, si) => {
      if (!c) return;
      const bars = [1, 2, 4][(ti + si) % 3];
      const notes = Array.from({ length: bars * 4 }, (_, k) => ({ id: `n${ti}${si}${k}`, pitch: 48 + ti * 4 + (k % 5), start: k, length: 0.5, vel: 90 }));
      slots[`t${ti}`] = { ...(slots[`t${ti}`] ?? {}), [`s${si}`]: { id: `c${ti}${si}`, name: c, kind: "midi", bars, clip: { id: `k${ti}${si}`, start: 0, bars, notes }, ...(si === 3 && ti === 0 ? { color: cols[6] } : {}), ...(si === 2 && ti === 2 ? { follow: { a: "next", b: "again", chance: 70 } } : {}), ...(si === 1 && ti === 3 ? { mode: "gate" } : {}) } };
    });
  });
  rec.data = { ...rec.data, tracks, session: { scenes, slots } };
  await new Promise((ok) => { const t = db.transaction("projects", "readwrite"); t.objectStore("projects").put(rec, pid); t.oncomplete = ok; });
}, id);
await p.reload({ waitUntil: "networkidle" });
await p.addStyleTag({ content: "nextjs-portal{display:none!important} .explain{display:none!important}" });
await p.waitForTimeout(1200);
if (process.env.THEME) {
  // Een ingebouwd thema op naam (Customize > Theme), bijvoorbeeld THEME="Session Light".
  await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
  await p.locator(".thm-row", { hasText: process.env.THEME }).first().click();
  await p.waitForTimeout(300);
  await p.keyboard.press("Escape");
}
await p.locator(".tools .sessbtn").click();
await p.waitForTimeout(600);
if (process.env.DEBUG) { console.log(p.url(), id, await p.locator(".svscene").count(), await p.locator(".svtitle").allInnerTexts()); await p.screenshot({ path: "/tmp/dbg.png" }); }
// Verse speelt, het refrein van de bas wacht.
await p.locator('.svscene[data-scene="s1"] .svlaunch').click();
await p.waitForTimeout(900);
await p.locator('[data-slot="t1:s3"] .svlaunch').dispatchEvent("pointerdown", { button: 0 });
await p.waitForTimeout(300);
await p.locator('[data-slot="t1:s3"] .svname').click();
await p.waitForTimeout(500);
await p.screenshot({ path: out, quality: 88 });
console.log("beeld:", out);
await b.close();
