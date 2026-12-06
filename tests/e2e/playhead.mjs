// De playhead staat altijd op de plek die klinkt, ook als je tijdens het afspelen zoomt, scrollt of het beeld
// smaller maakt (Jasper, 6-12-2026: "als ik afspeel en inzoom blijft playhead niet op juiste plek lopen"). De
// callbacks van het afspelen werden bij Play gemaakt en rekenden met de zoom van toen. Twee wegen:
// - de app (nagebootste, bevroren Tauri-motor; de tijd staat stil op een vaste frame, dus de playhead moet op
//   de pixel gelijk blijven aan de maat van 9 s in het tempo van het project, hooguit 1 px ernaast), ook via
//   Session en met tempowisselingen (sprong en ramp);
// - de browserweg (alleen Chromium; de tijd loopt): na het zoomen loopt de playhead door op dezelfde lijn.
import { ENGINE, done, newProject, ok, open } from "./lib.mjs";

/** Een bevroren Tauri met een motor die speelt; `window.__hold` (seconden) zet de tijd vast. */
function engineInit() {
  const SR = 48000;
  let t0 = 0, playing = false;
  window.__hold = null;
  try { Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true }); } catch {}
  const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake" };
  const frame = () => (window.__hold != null ? Math.round(window.__hold * SR) : Math.round(((performance.now() - t0) / 1000) * SR));
  const invoke = async (cmd, args) => {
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

const APP = process.env.APP ? process.env.APP === "1" : true;
const BROWSER = ENGINE === "chromium" && process.env.BROWSER !== "0";

/** Waar de playhead staat, in maten, gemeten tegen de maatnummers van de Bars|Beats-liniaal (geen code van ons). */
const measure = (p) =>
  p.evaluate(() => {
    const head = document.querySelector(".edit .playhead");
    const ts = [...document.querySelectorAll(".rulers .lane.ruler .tl.num > .t")];
    if (!head || ts.length < 3) return null;
    const x0 = ts[0].getBoundingClientRect().left, x1 = ts[1].getBoundingClientRect().left;
    const w = x1 - x0;
    const hx = head.getBoundingClientRect().left;
    const sc = document.querySelector(".edit");
    const tl = document.querySelector(".lane.trk[data-track] > .tl")?.getBoundingClientRect();
    const hd = document.querySelector(".lane.trk[data-track] > .hd")?.getBoundingClientRect();
    return { bar: (hx - x0) / w, px: hx - x0, barW: w, hx, visible: !!tl && hx >= Math.max(tl.left, hd && hd.right <= tl.left + 4 ? hd.right : -1e9) - 1 && hx <= (hd && hd.left >= hx ? hd.left : innerWidth) + 1, scroll: sc?.scrollLeft ?? 0 };
  });
const cmd = (p, id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const settle = (p) => p.waitForTimeout(700);

if (APP) {
  const { ctx, p, errors } = await open({ width: 1500, height: 900, init: engineInit });
  if (process.env.WHY) p.on("pageerror", (e) => console.log("STACK", e.stack?.slice(0, 900)));
  await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
  const { url, id } = await newProject(p);
  // Spelen vanaf het begin, de tijd vast op 9 s.
  await p.evaluate(() => (window.__hold = 9));
  await p.mouse.click(700, 140);
  await p.keyboard.press("Enter");
  await p.keyboard.press("Space");
  await p.waitForTimeout(1200);
  // Het tempo van een nieuw project (seconden naar maten in 4/4).
  const bpm = parseFloat((await p.locator(".tempowrap").first().innerText()).replace(",", "."));
  ok(bpm > 20 && bpm < 400, "app: tempo gelezen", bpm);
  let want = (9 * bpm) / 240;
  const check = async (label) => {
    const m = await measure(p);
    const off = m ? Math.abs(m.px - want * m.barW) : Infinity;
    ok(off <= 1, `app, ${label}: playhead op maat ${want.toFixed(3)}`, m ? `(${m.bar.toFixed(3)}, ${off.toFixed(1)} px ernaast, zoom ${m.barW.toFixed(1)})` : "(niet gevonden)");
    return m;
  };
  await check("na Play");
  for (let i = 0; i < 4; i++) await cmd(p, "zoomIn");
  await settle(p);
  const zin = await check("na inzoomen");
  ok(zin?.visible, "app: na inzoomen blijft de playhead in beeld");
  for (let i = 0; i < 6; i++) await cmd(p, "zoomOut");
  await settle(p);
  await check("na uitzoomen");
  // Ctrl/Cmd + wiel rond de muis.
  const tl = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
  await p.mouse.move(tl.x + tl.width * 0.6, tl.y + 10);
  await p.keyboard.down("Control");
  for (let i = 0; i < 5; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(30); }
  await p.keyboard.up("Control");
  await settle(p);
  await check("na Ctrl+wiel");
  // Tijdens het glijden van de zoom: elk beeld klopt.
  const glide = await p.evaluate(async (want) => {
    window.__ohmydawTest.cmd("zoomIn");
    window.__ohmydawTest.cmd("zoomIn");
    let worst = 0;
    for (let f = 0; f < 20; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const ts = [...document.querySelectorAll(".rulers .lane.ruler .tl.num > .t")];
      const x0 = ts[0].getBoundingClientRect().left, w = ts[1].getBoundingClientRect().left - x0;
      const hx = document.querySelector(".edit .playhead").getBoundingClientRect().left;
      worst = Math.max(worst, Math.abs(hx - x0 - want * w));
    }
    return worst;
  }, want);
  ok(glide <= 1, "app: tijdens het glijden van de zoom op de goede plek", `(slechtste beeld ${glide.toFixed(1)} px)`);
  // Scrollen tijdens het spelen.
  await p.evaluate(() => (document.querySelector(".edit").scrollLeft += 150));
  await settle(p);
  await check("na scrollen");
  // Een paneel open: de tijdlijn wordt smaller.
  await cmd(p, "toggleBrowser");
  await settle(p);
  await check("met de Browser open");
  await cmd(p, "toggleBrowser");
  await settle(p);
  // De tijd loopt weer: de playhead loopt door op de nieuwe zoom en het meeschuiven houdt hem in beeld.
  await p.evaluate(() => (window.__hold = null));
  for (let i = 0; i < 3; i++) await cmd(p, "zoomIn");
  await p.waitForTimeout(1500);
  const run = await measure(p);
  ok(run?.visible, "app: lopend na inzoomen in beeld", run ? `(maat ${run.bar.toFixed(2)})` : "");
  await p.keyboard.press("Space");
  await settle(p);

  // Opnieuw met de tijd vast: spoorkoppen links (de standaard is rechts) en staand bewerken.
  const replay = async () => {
    await p.evaluate(() => (window.__hold = 9));
    await p.mouse.click(700, 140);
    await p.keyboard.press("Enter");
    await p.keyboard.press("Space");
    await p.waitForTimeout(1200);
  };
  const stop = async () => {
    await p.keyboard.press("Space");
    await settle(p);
  };
  // Session-weergave tijdens het spelen: zoomen daar en terug naar Edit, de playhead staat op de plek die klinkt.
  await replay();
  await cmd(p, "sessionView");
  await settle(p);
  ok((await p.locator(".sessview").count()) > 0, "app: Session open tijdens het spelen");
  for (let i = 0; i < 2; i++) await cmd(p, "zoomOut");
  await settle(p);
  await cmd(p, "sessionView");
  await settle(p);
  await check("terug uit Session (gezoomd in Session)");
  for (let i = 0; i < 2; i++) await cmd(p, "zoomIn");
  await settle(p);
  await check("na Session, inzoomen");
  await stop();

  // Tempowisselingen: 92 tot maat 2, daar een sprong naar 140, vanaf maat 6 een ramp naar 60 op maat 10.
  // Met de hand: 2 maten op 92 = 480/92 s; 9 s valt op maat 2 + (9 - 480/92) * 140 / 240 = 4,2068.
  await p.goto(`${new URL(url).origin}/studio/`, { waitUntil: "networkidle" });
  await p.evaluate(async (id) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("makemusic"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const store = () => db.transaction("projects", "readwrite").objectStore("projects");
    const song = await new Promise((res) => { const r = store().get(id); r.onsuccess = () => res(r.result); });
    song.data.bpm = 92;
    song.data.tempos = [{ bar: 2, bpm: 140 }, { bar: 6, bpm: 140 }, { bar: 10, bpm: 60, ramp: true }];
    await new Promise((res) => { const r = store().put(song, id); r.onsuccess = res; });
    db.close();
  }, id);
  await p.goto(url, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const jump = 2 + (9 - 480 / 92) * (140 / 240);
  const tcheck = async (label, bar) => {
    const m = await measure(p);
    const off = m ? Math.abs(m.px - bar * m.barW) : Infinity;
    ok(off <= 1, `app, tempo, ${label}: playhead op maat ${bar.toFixed(3)}`, m ? `(${m.bar.toFixed(3)}, ${off.toFixed(1)} px ernaast)` : "(niet gevonden)");
  };
  await replay();
  await tcheck("na de sprong", jump);
  for (let i = 0; i < 3; i++) await cmd(p, "zoomIn");
  await settle(p);
  await tcheck("na de sprong, inzoomen", jump);
  for (let i = 0; i < 5; i++) await cmd(p, "zoomOut");
  await settle(p);
  await tcheck("na de sprong, uitzoomen", jump);
  await stop();
  // In de ramp (16 s, na maat 6 op 12,07 s): de plek vóór en na zoomen gelijk en binnen de ramp.
  await p.evaluate(() => (window.__hold = 16));
  await p.mouse.click(700, 140);
  await p.keyboard.press("Enter");
  await p.keyboard.press("Space");
  await p.waitForTimeout(1200);
  const r0 = await measure(p);
  for (let i = 0; i < 3; i++) await cmd(p, "zoomIn");
  await settle(p);
  const r1 = await measure(p);
  const rOff = r0 && r1 ? Math.abs(r1.px - r0.bar * r1.barW) : Infinity;
  ok(r0 && r0.bar > 6 && r0.bar < 10 && rOff <= 1, "app, tempo: in de ramp gelijk na inzoomen", r0 && r1 ? `(maat ${r0.bar.toFixed(3)} en ${r1.bar.toFixed(3)}, ${rOff.toFixed(1)} px)` : "");
  await stop();
  // Verder met deze tempokaart: 9 s is nu maat `jump`.
  want = jump;

  await p.evaluate(() => localStorage.setItem("ohmydaw-layout", JSON.stringify({ ...JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}"), headers: "left" })));
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const left = await p.evaluate(() => !document.querySelector(".edit")?.classList.contains("hdr-right"));
  ok(left, "app: spoorkoppen links");
  await replay();
  await check("koppen links, na Play");
  for (let i = 0; i < 4; i++) await cmd(p, "zoomOut");
  await settle(p);
  await check("koppen links, na uitzoomen");
  await stop();

  // Staand bewerken: de tijd loopt naar beneden, de playhead is een liggende lijn (vheadRef).
  await p.evaluate(() => localStorage.setItem("ohmydaw-layout", JSON.stringify({ ...JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}"), vertical: true })));
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const vmeasure = () =>
    p.evaluate(() => {
      const head = document.querySelector(".vplayhead");
      const bars = [...document.querySelectorAll(".vbar")];
      if (!head || bars.length < 3) return null;
      const y0 = bars[0].getBoundingClientRect().top, h = bars[1].getBoundingClientRect().top - y0;
      return { px: head.getBoundingClientRect().top - y0, barH: h };
    });
  if (await p.locator(".vplayhead").count()) {
    await replay();
    const vcheck = async (label) => {
      const m = await vmeasure();
      const off = m ? Math.abs(m.px - want * m.barH) : Infinity;
      ok(off <= 1, `app, staand, ${label}: playhead op maat ${want.toFixed(3)}`, m ? `(${off.toFixed(1)} px ernaast)` : "(niet gevonden)");
    };
    await vcheck("na Play");
    for (let i = 0; i < 3; i++) await cmd(p, "zoomIn");
    await settle(p);
    await vcheck("na inzoomen");
    await stop();
  } else ok(false, "app: staand bewerken staat aan");

  if (BROWSER) {
    ok(errors.length === 0, "app: geen paginafouten", errors.slice(0, 3).join(" | "));
    await ctx.close();
  } else await done(ctx, errors);
}

if (BROWSER) {
  const { ctx, p, errors } = await open({ width: 1500, height: 900 });
  await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
  await newProject(p);
  await p.mouse.click(700, 140);
  await p.keyboard.press("Enter");
  await p.keyboard.press("Space");
  await p.waitForTimeout(1500);
  // Twee metingen voor, twee na: de lijn (maten per seconde) loopt door, geen sprong.
  const sample = async () => {
    const [m, t] = await Promise.all([measure(p), p.evaluate(() => performance.now())]);
    return { bar: m?.bar ?? NaN, t };
  };
  const a = await sample();
  await p.waitForTimeout(500);
  const b = await sample();
  const rate = (b.bar - a.bar) / (b.t - a.t);
  for (let i = 0; i < 4; i++) await cmd(p, "zoomIn");
  await settle(p);
  const c = await sample();
  const off = Math.abs(c.bar - (b.bar + rate * (c.t - b.t)));
  const m = await measure(p);
  ok(rate > 0 && off * (m?.barW ?? 0) < 12, "browser: na inzoomen loopt de playhead door op dezelfde lijn", `(${(off * (m?.barW ?? 0)).toFixed(1)} px ernaast)`);
  await p.keyboard.press("Space");
  await done(ctx, errors);
}
