// Tempo verzetten terwijl de motor speelt: de klik (en alles) gaat mee (Jasper, 12-12-2026: "je moet bpm aan kunnen
// passen terwijl je afspeelt en dan moet metronome ook aanpassen in snelheid"). Alleen met Link ging het tempo live naar
// de motor; nu elk tempo. Plus: de inserts in de inspector houden hun hoogte en het vak scrolt ("beter verticaal scrollen
// door inserts ipv zulke smalle inserts").
import { done, newProject, ok, open } from "./lib.mjs";

/** Een bevroren Tauri met een motor die speelt; `window.__hold` (seconden) zet de tijd vast. */
function engineInit() {
  const SR = 48000;
  let t0 = 0, playing = false;
  window.__hold = null;
  try { Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true }); } catch {}
  const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake" };
  const frame = () => (window.__hold != null ? Math.round(window.__hold * SR) : Math.round(((performance.now() - t0) / 1000) * SR));
  window.__log = [];
  const invoke = async (cmd, args) => {
    window.__log.push({ cmd, args: cmd === "engine_set_tempo_live" ? JSON.parse(JSON.stringify(args)) : null });
    switch (cmd) {
      case "plugin:app|version": return "0.14.0";
      case "engine_start": case "engine_ensure": return info;
      case "engine_play_range": case "engine_play": playing = true; t0 = performance.now(); return null;
      case "engine_stop": playing = false; return null;
      case "samples_roots": case "engine_missing_samples": case "engine_midi_ports": case "engine_midi_outputs": case "plugins_list": case "recordings_list": return [];
      case "engine_status_bin": throw new Error("command not found");
      case "engine_capture_peaks": return { sampleRate: SR, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
      case "engine_status": return { playing, frame: playing ? frame() : 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: 0, inputLatencyMs: 0, dropouts: 0, bufferFrames: 256, laps: 0 };
      case "engine_devices": return [{ id: "coreaudio:x", host: "CoreAudio", name: "Fake", inputChannels: 2, outputChannels: 2, sampleRates: [48000], bufferMin: 15, bufferMax: 4096, defaultInput: true, defaultOutput: true }];
      default: void args; return null;
    }
  };
  const internals = Object.freeze({
    plugins: Object.freeze({ event: Object.freeze({ unregisterListener: () => {} }) }),
    metadata: Object.freeze({ currentWindow: Object.freeze({ label: "main" }), currentWebview: Object.freeze({ label: "main", windowLabel: "main" }) }),
    transformCallback: () => 0, unregisterListener: () => {}, unregisterCallback: () => {}, convertFileSrc: (x) => x,
    invoke,
  });
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: internals, writable: false, configurable: false, enumerable: true });
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", { value: Object.freeze({ unregisterListener() {} }), writable: false, configurable: false });
}


const { ctx, p, errors } = await open({ width: 1400, height: 640, init: engineInit });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
await newProject(p);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const lives = () => p.evaluate(() => window.__log.filter((c) => c.cmd === "engine_set_tempo_live"));
const setTempo = async (n) => {
  await p.locator(".tempowrap .v.tempo").first().click();
  const inp = p.locator("input.v.edit.tempo");
  await inp.fill(String(n));
  await inp.press("Enter");
  await p.waitForTimeout(600);
};

// Stil: een ander tempo gaat niet live naar de motor.
await setTempo(100);
ok((await lives()).length === 0, "stil: geen engine_set_tempo_live");

// Spelen, dan 150: de motor krijgt de kaart met 150 en daarna een nieuw arrangement.
await p.evaluate(() => (window.__hold = 2));
await p.mouse.click(700, 140);
await p.keyboard.press("Enter");
await p.keyboard.press("Space");
await p.waitForTimeout(1200);
const before = await p.evaluate(() => window.__log.length);
await setTempo(150);
const l1 = await lives();
ok(l1.length === 1, "spelend: tempo live naar de motor", l1.length);
ok(l1[0]?.args?.map?.sections?.[0]?.bpm === 150, "de kaart heeft 150 bpm", JSON.stringify(l1[0]?.args?.map));
const after = await p.evaluate((b) => window.__log.slice(b).map((c) => c.cmd), before);
const iLive = after.indexOf("engine_set_tempo_live");
ok(iLive >= 0 && after.indexOf("engine_set_arrangement", iLive) > iLive, "daarna een nieuw arrangement", after.join(","));
// Nog eens, met de pijltjes in het veld: 150 + 10 = 160.
await p.locator(".tempowrap .v.tempo").first().click();
await p.keyboard.press("Shift+ArrowUp");
await p.keyboard.press("Enter");
await p.waitForTimeout(600);
const l2 = await lives();
ok(l2.length === 2 && l2[1].args.map.sections[0].bpm === 160, "tweede wijziging: 160 bpm", JSON.stringify(l2.map((x) => x.args.map.sections[0].bpm)));
// Stoppen, dan weer verzetten: niets meer live.
await p.keyboard.press("Space");
await p.waitForTimeout(600);
await setTempo(120);
ok((await lives()).length === 2, "na stoppen: geen live tempo meer");

// Inspector: tien insertvakken in een laag venster.
await cmd("inspector");
await p.waitForTimeout(500);
const ins = await p.evaluate(() => {
  const sec = document.querySelector(".mixer.inspector .strip:not(.master) .sec.ins");
  if (!sec) return null;
  const hs = [...sec.querySelectorAll(":scope > .slot")].map((s) => s.getBoundingClientRect().height);
  sec.scrollTop = 1000;
  return { n: hs.length, min: Math.min(...hs), max: Math.max(...hs), client: sec.clientHeight, scroll: sec.scrollHeight, top: sec.scrollTop };
});
ok(ins && ins.n === 10, "inspector: tien insertvakken", JSON.stringify(ins));
ok(ins && ins.min >= 17 && ins.max - ins.min < 1, "inspector: elk vak minstens 17 px hoog", JSON.stringify(ins));
ok(ins && ins.scroll > ins.client && ins.top > 0, "inspector: het insertvak scrolt", JSON.stringify(ins));
// Het Mix-venster: dezelfde hoogte per vak.
await cmd("showMix");
await p.waitForTimeout(500);
const mixH = await p.evaluate(() => Math.min(...[...document.querySelectorAll(".mixer:not(.inspector) .strip:not(.master) .sec.ins > .slot")].map((s) => s.getBoundingClientRect().height)));
ok(mixH >= 17, "Mix: vakken minstens 17 px", mixH);

await done(ctx, errors);
