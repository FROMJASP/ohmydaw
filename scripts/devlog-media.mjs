// Beeld voor de devlog: plaatjes en korte stille video's van de studio, headless
// tegen de dev-server (standaard :4027). Elke opname is een functie hieronder; draai
//   node scripts/devlog-media.mjs <naam> [<naam> ...]
// en het resultaat komt in public/devlog/<naam>.jpg of .mp4. Zet het daarna bij de
// regel in src/content/devlog.ts (`media`). Video's hebben geen geluid en lopen in
// een lus, dus ze gedragen zich als een gif maar zijn veel kleiner.

import { execSync } from "node:child_process";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE ?? "http://localhost:4027";
const OUT = "public/devlog";
const VIEW = { width: 1440, height: 860 };
/** Video's sneller afspelen dan opgenomen: headless is traag, op het scherm moet het vlot. */
const SPEED = Number(process.env.SPEED ?? 2);
mkdirSync(OUT, { recursive: true });

/** Een vers project met een paar sporen, en de drum-editor dicht. */
async function project(p, { tracks = 4, drums = true } = {}) {
  await p.goto(`${BASE}/studio`, { waitUntil: "networkidle" });
  // Altijd de standaard (Jasper: rustig, panelen dicht), tenzij een opname zelf iets opent.
  await p.evaluate(() => ["ohmydaw-layout", "ohmydaw-workspace", "ohmydaw-workspaces"].forEach((k) => localStorage.removeItem(k)));
  // Het formulier staat alleen open als er nog geen projecten zijn; anders eerst "New project".
  if (!(await p.getByRole("button", { name: /create/i }).count())) await p.locator(".pj-btn.primary").click();
  await p.getByRole("button", { name: /create/i }).first().click();
  await p.waitForURL(/studio\/(local|file)/);
  await p.waitForTimeout(1500);
  // Het knopje van de dev-server hoort niet in de devlog.
  await p.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const add = async (kind) => {
    await p.locator(".hdtools button.ico:not(.hidtog)").first().click();
    await p.locator(".ctxmenu button", { hasText: kind }).first().click();
    await p.waitForTimeout(150);
  };
  if (drums) {
    // Drums is een instrument op een gewoon spoor: rechtsklik in de kop, Instrument..., Drums.
    await add(/Mono track/);
    const hd = p.locator(".lane.trk[data-track] > .hd").last();
    const bb = await hd.boundingBox();
    await hd.dispatchEvent("contextmenu", { bubbles: true, clientX: bb.x + 40, clientY: bb.y + 10, button: 2 });
    await p.locator(".ctxmenu button", { hasText: "Instrument" }).click();
    await p.locator(".ctxmenu button", { hasText: /^Drums/ }).click();
    await p.waitForTimeout(300);
    await hd.locator(".nm").dblclick().catch(() => {});
    await p.keyboard.press("ControlOrMeta+a").catch(() => {});
    await p.keyboard.type("Drums");
    await p.keyboard.press("Enter");
  }
  for (let i = 1; i < tracks; i++) await add(/Mono track/);
  // De drum-editor die bij een nieuw drumspoor opent weer dicht.
  await p.getByRole("button", { name: /^Close$/ }).last().click({ timeout: 1500 }).catch(() => {});
  await p.mouse.click(700, 500);
  await p.waitForTimeout(300);
}

/** Een scherpe schermafdruk van een stuk van de pagina. */
async function still(name, run, clip, launch = {}) {
  const b = await chromium.launch(launch);
  const p = await b.newPage({ viewport: VIEW, deviceScaleFactor: 2 });
  const area = await run(p);
  await p.screenshot({ path: join(OUT, `${name}.jpg`), type: "jpeg", quality: 84, clip: area ?? clip });
  await b.close();
  console.log(`${OUT}/${name}.jpg`);
}

/** Een korte video: `setup` loopt buiten beeld, `act` wordt opgenomen. */
async function clip(name, setup, act, area) {
  const dir = mkdtempSync(join(tmpdir(), "devlog-"));
  // Zonder klik start de geluidscontext niet, en zonder die tekent de browser geen golfvormen.
  const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
  const ctx = await b.newContext({ viewport: VIEW, recordVideo: { dir, size: VIEW } });
  const p = await ctx.newPage();
  const t0 = Date.now();
  await setup(p);
  const from = (Date.now() - t0) / 1000;
  // Het stuk in beeld mag van de indeling afhangen: dan vragen we het na de voorbereiding.
  if (typeof area === "function") area = await area(p);
  await act(p);
  await p.waitForTimeout(600);
  const dur = (Date.now() - t0) / 1000 - from;
  await ctx.close();
  await b.close();
  const src = join(dir, readdirSync(dir).find((f) => f.endsWith(".webm")));
  // libx264 met yuv420p wil even maten.
  const even = (v) => Math.max(2, Math.floor(v / 2) * 2);
  const { x, y } = area;
  const width = even(area.width);
  const height = even(area.height);
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-ss", String(from), "-t", String(dur), "-i", src,
    "-vf", `crop=${width}:${height}:${x}:${y},setpts=PTS/${SPEED},fps=60`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "24", "-preset", "slow", "-movflags", "+faststart", "-an",
    join(OUT, `${name}.mp4`),
  ]);
  rmSync(dir, { recursive: true, force: true });
  console.log(`${OUT}/${name}.mp4`);
}

/** Muis rustig van a naar b, zodat je in de video ziet wat er gebeurt. */
async function glide(p, from, to, ms = 700) {
  const steps = Math.max(8, Math.round(ms / 16));
  await p.mouse.move(from.x, from.y);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    await p.mouse.move(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
    await p.waitForTimeout(16);
  }
}

/**
 * Een nagebootste app (freeze en bewerken kunnen alleen in de app): de motor geeft een lege take terug.
 * Voor `still`/`clip`: vóór het eerste `goto` aanroepen.
 */
async function fakeApp(p) {
  await p.context().addInitScript(() => {
    try { localStorage.setItem("ohmydaw-dev-engine", "new"); } catch {}
    const SR = 48000;
    const made = (frames, channels) => {
      const n = 480, w = new ArrayBuffer(44 + n * 2), v = new DataView(w);
      const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
      s(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); s(8, "WAVE"); s(12, "fmt "); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, "data"); v.setUint32(40, n * 2, true);
      const out = new Uint8Array(8 + w.byteLength), h = new DataView(out.buffer);
      h.setUint32(0, frames, true); h.setUint32(4, channels, true); out.set(new Uint8Array(w), 8);
      return out.buffer;
    };
    const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Interface", outputName: "Interface" };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    window.__TAURI_INTERNALS__ = {
      plugins: { event: { unregisterListener: () => {} } },
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      transformCallback: () => 0, unregisterCallback: () => {}, convertFileSrc: (x) => x,
      invoke: async (cmd, args) => {
        switch (cmd) {
          case "plugin:app|version": return "0.14.0";
          case "engine_ensure": case "engine_start": return info;
          case "engine_missing_samples": case "engine_devices": case "engine_midi_ports": return [];
          case "engine_render_take": return made(args.frames, 2);
          case "engine_edit_take": return made(args.to - args.from, 1);
          case "engine_status": return { playing: false, frame: 0, position: { bar: 0, beat: 0, tick: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: null, inputLatencyMs: null, dropouts: 0, laps: 0 };
          case "engine_capture_peaks": return { sampleRate: SR, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
          case "engine_loudness": return [{ momentary: -15.4, short: -16.2, integrated: -16.1, truePeak: -1.8 }, ...args.tracks.map(() => ({ momentary: -15.4, short: -16.2, integrated: -16.1, truePeak: -1.8 }))];
          default: return null;
        }
      },
    };
  });
}

/** Een wav van een paar seconden (toon, stilte, toon) om in een spoor te zetten. */
function toneWav() {
  const SR = 48000, n = SR * 6, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / SR, env = t % 1.5 < 1 ? Math.exp(-3 * (t % 1.5)) : 0;
    buf.writeInt16LE(Math.round(14000 * env * Math.sin(2 * Math.PI * 196 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t))), 44 + i * 2);
  }
  const f = join(tmpdir(), "devlog-tone.wav");
  writeFileSync(f, buf);
  return f;
}

/** Aanslagen net naast de achtsten van 120 bpm (0,25 s), met de sterkte, voor een drumopname. */
function drumHits() {
  const out = [];
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let k = 0; k < 24; k++) out.push([Math.max(0.005, k * 0.25 + rnd() * 0.03), k % 2 ? 0.55 : 0.95]);
  return out;
}

/** De drumopname bij `drumHits`: kick en snare om en om met hihats, `mic` 1 is wat zachter en 3 ms later. */
function drumWav(mic = 0) {
  const SR = 48000, n = SR * 6, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  const x = new Float64Array(n);
  let seed = 9;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  drumHits().forEach(([t, s], k) => {
    const at = Math.round((t + mic * 0.003) * SR);
    for (let i = 0; i < SR * 0.3 && at + i < n; i++) {
      const u = i / SR;
      const v = k % 4 === 0 ? Math.sin(2 * Math.PI * (55 * u + 2 * (1 - Math.exp(-u * 30)))) * Math.exp(-u * 9) : k % 4 === 2 ? rnd() * Math.exp(-u * 16) : rnd() * Math.exp(-u * 60) * 0.5;
      x[at + i] += v * s * (mic ? 0.7 : 1);
    }
  });
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i] * 0.6)) * 32000), 44 + i * 2);
  const f = join(tmpdir(), `devlog-drums-${mic}.wav`);
  writeFileSync(f, buf);
  return f;
}

/** Een project in de workspace Voice-over met een opname op het VO-spoor. */
async function voiceProject(p) {
  await project(p, { tracks: 1, drums: false });
  await p.locator("button.m:has-text('View')").click();
  await p.locator(".viewdrop button:has-text('Voice-over')").click();
  await p.waitForTimeout(800);
}

const SHOTS = {
  // 2026-12-06: instrumentlagen en slepen uit de browser (docs/layers.md): drie lagen op één spoor, het lagenvenster
  // open, en een synth die boven een ander spoor hangt met het label wat loslaten doet.
  layers: () =>
    still("layers", async (p) => {
      await project(p, { tracks: 3, drums: false });
      await p.keyboard.press("ControlOrMeta+b");
      await p.locator('.brw .pl[data-place="instruments"]').click();
      await p.waitForTimeout(300);
      const drag = (row, target, o = {}) =>
        p.evaluate(({ row, target, o }) => {
          const src = [...document.querySelectorAll(".brw .br.device")].find((r) => r.textContent.trim().startsWith(row));
          const el = document.querySelectorAll(target)[o.n ?? 0];
          const dt = new DataTransfer();
          const r = el.getBoundingClientRect();
          const x = r.left + (o.dx ?? r.width / 2), y = r.top + r.height / 2;
          const ev = (type, node) => node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y, shiftKey: !!o.shift }));
          ev("dragstart", src);
          ev("dragover", document.elementFromPoint(x, y) ?? el);
          if (!o.hang) {
            ev("drop", document.elementFromPoint(x, y) ?? el);
            ev("dragend", src);
          }
        }, { row, target, o });
      const lane = ".lane.trk[data-track]:not(.special) > .tl";
      await drag("Keys", lane);
      await p.waitForTimeout(250);
      await drag("Pad", lane, { shift: true });
      await p.waitForTimeout(250);
      await drag("Bass", lane, { shift: true });
      await p.waitForTimeout(300);
      await p.locator(".lane.trk[data-track]:not(.special) .instbtn").first().click();
      await p.locator(".laywin").waitFor();
      const rows = p.locator(".laywin .layrow");
      const set = async (i, k, v) => {
        const f = rows.nth(i).locator("input.layf").nth(k);
        await f.fill(v);
        await f.press("Enter");
      };
      await set(0, 1, "B3");
      await set(2, 0, "C4");
      await set(1, 2, "64");
      await drag("Lead", ".lane.trk[data-track]:not(.special) > .hd", { n: 1, dx: 90, hang: true });
      await p.waitForTimeout(200);
      return { x: 20, y: 60, width: VIEW.width - 20, height: 300 };
    }),
  // 2026-12-22: Customize zonder venster: het voorbeeldspoor met takes in de Logic-stijl, het kaartje en de balk.
  customizeInplace: () =>
    still("customize-inplace", async (p) => {
      await project(p, { tracks: 3, drums: true });
      await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: {} })));
      await p.locator("[data-cz-demo] .take:not(.compbar) .tl").first().click({ position: { x: 420, y: 10 } });
      await p.locator('.czwin [data-comping="logic"]').click();
      await p.waitForTimeout(700);
    }),
  // 2026-12-05: leesbaarheid in elk thema: de Mix in Classic Pro (licht), met panwaarden, schaal en LCD-getallen.
  readable: () =>
    still("readable", async (p) => {
      await project(p, { tracks: 4, drums: true });
      await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
      await p.locator(".thmwin, .czwin[data-section=theme]").first().waitFor();
      await p.locator(".thm-row", { hasText: "Classic Pro" }).nth(1).click();
      await p.keyboard.press("Escape");
      await p.locator(".views.seg button", { hasText: /^Mix$/ }).first().click();
      await p.waitForTimeout(900);
    }),
  // 2026-12-05: thema's (docs/themes.md): het themavenster open, de studio in Classic Pro (licht).
  themes: () =>
    still("themes", async (p) => {
      await project(p, { tracks: 4, drums: true });
      await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
      await p.locator(".thmwin").waitFor();
      await p.locator(".thm-row", { hasText: "Classic Pro" }).nth(1).click();
      await p.waitForTimeout(800);
    }),
  // 2026-12-04: het Notes-paneel (docs/notes.md): lyrics met koppen en emoji, blokken aan een plek,
  // het stuk van nu licht op, en de emoji-kiezer.
  notes: () =>
    still("notes", async (p) => {
      await project(p, { tracks: 4, drums: true });
      await p.keyboard.press("ControlOrMeta+Alt+N");
      await p.locator(".notedoc").waitFor({ timeout: 15000 });
      await p.locator(".notedoc").click();
      await p.evaluate(() => {
        const dt = new DataTransfer();
        dt.setData("text/plain", "# Midnight Drive 🌙\n## Verse 1\nHeadlights on the empty road\nRadio low, the city glows\n## Chorus\nWe keep on driving 🚗 till the morning comes\nSinging louder than the engine hums 🎶\n## Verse 2\nCoffee cold and the windows down\n- [x] double the chorus vocal\n- [ ] try a softer bridge");
        document.querySelector(".notedoc").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      await p.waitForTimeout(400);
      const tl = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
      for (const [text, bar] of [["Verse 1", 0], ["Chorus", 4], ["Verse 2", 8]]) {
        await p.mouse.click(tl.x + 72 * bar + 2, tl.y + tl.height * 0.75);
        await p.waitForTimeout(150);
        await p.locator(".notedoc h2", { hasText: text }).click();
        await p.locator('.ntools [data-act="pin"]').click();
      }
      await p.mouse.click(tl.x + 72 * 5.5, tl.y + tl.height * 0.75);
      await p.waitForTimeout(300);
      await p.locator(".notedoc p", { hasText: "engine hums" }).click({ position: { x: 2, y: 30 } });
      await p.keyboard.press("End");
      await p.keyboard.type(" :fir");
      await p.waitForTimeout(500);
    }),
  // 2026-12-04: een paneel in een eigen venster (panelWindows.ts): de inspector los naast het Edit-venster.
  panelwin: () =>
    still("panelwin", async (p) => {
      await project(p, { tracks: 4, drums: true });
      await p.keyboard.press("ControlOrMeta+Alt+I");
      await p.waitForTimeout(400);
      await p.locator('[data-panel="inspector"] > .ph').click({ button: "right", position: { x: 5, y: 5 } });
      const [w] = await Promise.all([p.context().waitForEvent("page"), p.locator(".ctxmenu button", { hasText: /own window/ }).click()]);
      await w.waitForSelector('.studio.solo-panel [data-panel="inspector"]', { timeout: 20000 });
      await w.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await w.setViewportSize({ width: 300, height: 860 });
      await w.waitForTimeout(1000);
      const a = (await p.screenshot({ type: "jpeg", quality: 90 })).toString("base64");
      const m = (await w.screenshot({ type: "jpeg", quality: 90 })).toString("base64");
      await p.setContent(
        `<body style="margin:0;background:#101112;display:flex;gap:18px;padding:18px;box-sizing:border-box;height:100vh;align-items:center;justify-content:center">` +
          `<img src="data:image/jpeg;base64,${a}" style="width:1000px;height:auto;border-radius:8px;box-shadow:0 8px 30px #0008">` +
          `<img src="data:image/jpeg;base64,${m}" style="width:208px;height:auto;border-radius:8px;box-shadow:0 8px 30px #0008"></body>`,
      );
      await p.waitForTimeout(300);
    }),
  // 2026-12-03: audio kwantiseren (docs/quantize.md): twee drumsporen in een groep, streepjes bij de
  // aanslagen, het venster met voorbeeld (markers op beide sporen).
  quantize: () =>
    still("quantize", async (p) => {
      await fakeApp(p);
      // De motor geeft de aanslagen van de drumopname (seconden, sterkte).
      await p.context().addInitScript((hits) => {
        const inv = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
          if (cmd !== "engine_take_transients") return inv(cmd, args);
          const out = new ArrayBuffer(hits.length * 12), v = new DataView(out);
          hits.forEach(([t, s], i) => { v.setFloat64(i * 12, t, true); v.setFloat32(i * 12 + 8, s, true); });
          return out;
        };
      }, drumHits());
      await project(p, { tracks: 2, drums: false });
      const lanes = p.locator(".lane.trk[data-track]:not(.isgroup)");
      await p.locator(".v.click.tempo").first().click();
      await p.locator("input.v.edit.tempo").fill("120");
      await p.keyboard.press("Enter");
      for (let i = 0; i < 2; i++) {
        await lanes.nth(i).locator(".hd .nm").click();
        await p.locator("input[type=file][accept^=audio]").first().setInputFiles(drumWav(i));
        await p.waitForTimeout(1500);
      }
      await lanes.nth(0).locator(".hd .nm").click();
      await lanes.nth(1).locator(".hd .nm").click({ modifiers: ["Shift"] });
      await p.keyboard.press("ControlOrMeta+g");
      await p.waitForTimeout(400);
      await p.keyboard.type("Drums");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(500);
      // Inzoomen en hoger, zodat de streepjes te zien zijn.
      for (let i = 0; i < 4; i++) await p.keyboard.press("ControlOrMeta+]");
      for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) {
        await lanes.nth(i).locator(".hd .nm").click();
        await p.keyboard.press("ControlOrMeta+ArrowUp");
      }
      await p.waitForTimeout(500);
      const menu = async () => {
        const r = await lanes.nth(0).locator(".clip.rg").first().boundingBox();
        await p.mouse.click(r.x + 40, r.y + r.height - 8, { button: "right" });
        await p.waitForTimeout(300);
        if (!(await p.locator(".ctxmenu").count()))
          await p.evaluate(([x, y]) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })), [r.x + 40, r.y + r.height - 8]);
        await p.waitForSelector(".ctxmenu");
      };
      await menu();
      await p.locator(".ctxmenu button", { hasText: /^Show transients/ }).click();
      await p.waitForTimeout(400);
      await menu();
      await p.locator(".ctxmenu button", { hasText: /^Quantize audio/ }).click();
      await p.waitForSelector(".qzwin");
      await p.locator(".qzwin .qz-grid button", { hasText: /^1\/8$/ }).click();
      await p.waitForTimeout(800);
      // Het venster naast de sporen.
      const w = await p.locator(".qzwin").boundingBox();
      const l = await lanes.nth(1).boundingBox();
      const t = await lanes.nth(0).boundingBox();
      const x = Math.max(0, t.x - 4), y = Math.max(0, Math.min(t.y, w.y) - 30);
      return { x, y, width: Math.min(1440 - x, Math.max(w.x + w.width, t.x + 900) - x + 10), height: Math.max(l.y + l.height, w.y + w.height) - y + 10 };
    }),
  // 2026-12-04: meer vensters (docs/vensters.md): Edit in het hoofdvenster, een nieuw Mix-venster ernaast.
  windows: () =>
    still("windows", async (p) => {
      await project(p, { tracks: 4, drums: true });
      await p.locator(".views").first().click({ button: "right" });
      const [w] = await Promise.all([p.context().waitForEvent("page"), p.locator(".ctxmenu button", { hasText: /New Mix window/ }).click()]);
      await w.waitForSelector(".mixer .strip", { timeout: 20000 });
      await w.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await w.waitForTimeout(800);
      const a = (await p.screenshot({ type: "jpeg", quality: 90 })).toString("base64");
      const m = (await w.screenshot({ type: "jpeg", quality: 90 })).toString("base64");
      await p.setContent(
        `<body style="margin:0;background:#101112;display:flex;gap:18px;padding:18px;box-sizing:border-box;height:100vh;align-items:center">` +
          `<img src="data:image/jpeg;base64,${a}" style="width:calc(50% - 9px);border-radius:8px;box-shadow:0 8px 30px #0008">` +
          `<img src="data:image/jpeg;base64,${m}" style="width:calc(50% - 9px);border-radius:8px;box-shadow:0 8px 30px #0008"></body>`,
      );
      await p.waitForTimeout(300);
      return { x: 0, y: 200, width: VIEW.width, height: 460 };
    }),
  // 2026-12-04: de piano roll op de toonsoort: rijen van C majeur licht, een C# gedimd.
  keysnap: () =>
    still("keysnap", async (p) => {
      await project(p, { tracks: 1, drums: false });
      const lane = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
      await p.mouse.dblclick(lane.x + 10, lane.y + lane.height - 8);
      await p.waitForTimeout(700);
      const g = await p.locator(".proll .prgrid").boundingBox();
      const at = (beat, pitch) => p.mouse.click(g.x + beat * 40 + 3, g.y + (127 - pitch) * 12 + 6);
      // Eerst een C# zonder toonsoort, dan aan: die blijft staan maar gedimd.
      await at(3, 61);
      await p.locator(".proll .prkeybtn").click();
      for (const [b, n] of [[0, 60], [0, 64], [0, 67], [1, 65], [1, 69], [2, 67], [2, 71], [2, 62], [4, 60], [4, 64], [5, 72]]) await at(b, n);
      await p.keyboard.press("Escape");
      await p.waitForTimeout(400);
      const box = await p.locator(".proll").boundingBox();
      await p.locator(".proll .prbody").evaluate((e) => (e.scrollTop = (127 - 76) * 12));
      await p.waitForTimeout(300);
      return { x: box.x, y: box.y, width: Math.min(820, box.width), height: box.height };
    }),
  // 2026-12-04: Detect chords: de Chords-liniaal gevuld uit een opname, per tel.
  chordid: () =>
    still("chordid", async (p) => {
      await project(p, { tracks: 1, drums: false });
      await p.locator(".rulers.bottom .lane.ruler .tl").first().click({ button: "right", position: { x: 300, y: 8 } });
      await p.locator(".ctxmenu button", { hasText: "Chords" }).first().click();
      // Een opname van C Am F G C Am Dm G (laatste maat half C); maken met node .qa-out/site/chordid.mjs.
      await p.locator('input[type=file][accept*=".wav"]').first().setInputFiles(".qa-out/site/chordid.wav");
      await p.waitForTimeout(2500);
      const hd = p.locator(".lane.trk[data-track] .hd").first();
      await hd.click({ button: "right", position: { x: 60, y: 8 } });
      await p.locator(".ctxmenu .choice", { hasText: "Detect chords" }).locator("button", { hasText: "Per beat" }).click();
      await p.waitForFunction(() => [...document.querySelectorAll(".ruler .tl > .ch")].some((x) => x.textContent.trim()), null, { timeout: 30000 });
      await p.waitForTimeout(800);
      await hd.click({ button: "right", position: { x: 60, y: 8 } });
      await p.waitForTimeout(300);
      await p.locator(".ctxmenu .choice", { hasText: "Detect chords" }).hover();
      return { x: 0, y: 30, width: 1440, height: 420 };
    }, undefined, { args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] }),
  // 2026-12-03: sporen vastzetten: twee sporen bovenaan met een speldje, de rest eronder gescrold.
  trackpin: () =>
    still("trackpin", async (p) => {
      await p.setViewportSize({ width: 1440, height: 620 });
      await project(p, { tracks: 12, drums: false });
      const names = ["Kick", "Snare", "Bass", "Keys", "Gtr L", "Gtr R", "Lead Vox", "Bg Vox 1", "Bg Vox 2", "Pad", "FX", "Room"];
      const heads = p.locator(".lane.trk[data-track]:not(.masterlane) > .hd");
      for (let i = 0; i < names.length; i++) {
        await heads.nth(i).locator(".nm").dblclick();
        await p.keyboard.press("ControlOrMeta+a");
        await p.keyboard.type(names[i]);
        await p.keyboard.press("Enter");
      }
      for (const n of ["Lead Vox", "Bass"]) {
        await p.locator(".lane.trk[data-track] > .hd .nm", { hasText: n }).click({ button: "right" });
        await p.locator(".ctxmenu button", { hasText: "Pin to top" }).first().evaluate((e) => e.click());
        await p.waitForTimeout(300);
      }
      await p.mouse.click(900, 560);
      await p.locator(".edit").first().evaluate((e) => (e.scrollTop = 9999));
      await p.waitForTimeout(500);
      return { x: 0, y: 30, width: 1440, height: 560 };
    }),
  // 2026-12-03: Undo History: alle stappen, klik gaat erheen.
  undohistory: () =>
    still("undohistory", async (p) => {
      await project(p, { tracks: 3, drums: false });
      const heads = p.locator(".lane.trk[data-track]:not(.masterlane) > .hd");
      await heads.nth(0).locator(".nm").dblclick();
      await p.keyboard.press("ControlOrMeta+a");
      await p.keyboard.type("Guitar");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(700);
      await p.mouse.click(700, 600);
      for (let i = 0; i < 2; i++) {
        await p.keyboard.press("ControlOrMeta+Shift+N");
        await p.waitForTimeout(700);
      }
      await heads.nth(1).locator(".nm").dblclick();
      await p.keyboard.press("ControlOrMeta+a");
      await p.keyboard.type("Bass");
      await p.keyboard.press("Enter");
      await p.waitForTimeout(700);
      await p.mouse.click(700, 600);
      await p.keyboard.press("ControlOrMeta+Alt+z");
      await p.waitForTimeout(400);
      await p.locator(".edwin.uh .uh-row").nth(3).click();
      await p.waitForTimeout(400);
      const box = await p.locator(".edwin.uh").boundingBox();
      return { x: box.x - 260, y: Math.max(0, box.y - 40), width: box.width + 300, height: box.height + 80 };
    }),
  // 2026-12-03: meer sporen samen hernoemen, met het voorbeeld.
  renamemany: () =>
    still("renamemany", async (p) => {
      await project(p, { tracks: 4, drums: false });
      const heads = p.locator(".lane.trk[data-track]:not(.masterlane) > .hd");
      await heads.nth(0).locator(".nm").click();
      await heads.nth(3).locator(".nm").click({ modifiers: ["Shift"] });
      await heads.nth(1).locator(".nm").click({ button: "right" });
      await p.locator(".ctxmenu button", { hasText: "Rename 4 tracks" }).first().evaluate((e) => e.click());
      await p.locator(".edwin.rm .rm-f input").first().fill("Vox");
      await p.waitForTimeout(300);
      const box = await p.locator(".edwin.rm").boundingBox();
      return { x: box.x - 30, y: box.y - 30, width: box.width + 60, height: box.height + 60 };
    }),
  // 2026-12-03: A/B per insert: het effectvenster met A|B en kopiëren, B gekozen.
  abcompare: () =>
    still("abcompare", async (p) => {
      await project(p, { tracks: 2, drums: false });
      await p.locator(".views .b", { hasText: /^Mix$/ }).click();
      await p.waitForTimeout(500);
      const strip = p.locator(".mixer .strip:not(.master)").filter({ has: p.locator(".slot.fx.add") }).first();
      await strip.locator(".slot.fx.add").first().click();
      await p.locator(".ctxmenu button", { hasText: /^Compressor/ }).first().click();
      await p.waitForTimeout(500);
      await p.locator(".fxwin .abswitch .seg button", { hasText: "B" }).click();
      const r = p.locator(".fxwin input[type=range]").first();
      await r.evaluate((el) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "-30"); el.dispatchEvent(new Event("input", { bubbles: true })); });
      await p.waitForTimeout(400);
      const box = await p.locator(".fxwin").boundingBox();
      return { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 };
    }),
  // 2026-12-03: de automation-stand: na Alt+A en de pan aanraken staat op elk spoor de pan.
  autofocus: () =>
    still("autofocus", async (p) => {
      await project(p, { tracks: 3, drums: false });
      await p.mouse.click(600, 600);
      await p.keyboard.press("Alt+a");
      const knob = p.locator(".lane.trk[data-track] > .hd svg.knob").first();
      const kb = await knob.boundingBox();
      await p.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
      await p.mouse.down();
      await p.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2 - 12);
      await p.mouse.up();
      await p.waitForTimeout(600);
      return { x: 0, y: 28, width: VIEW.width, height: 420 };
    }),
  // 2026-12-03: de browser als eigen paneel (zoals Ableton): plekken links, een samplemap open, een sample gekozen.
  browser: () =>
    still("browser", async (p) => {
      const dir = mkdtempSync(join(tmpdir(), "devlog-samples-"));
      const wav = (sec, f, decay) => {
        const SR = 44100, n = Math.round(SR * sec), b = Buffer.alloc(44 + n * 2);
        b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
        b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
        for (let i = 0; i < n; i++) { const t = i / SR; b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * f * t * (1 + 2 * Math.exp(-t * 30))) * 20000 * Math.exp(-t * decay)), 44 + i * 2); }
        return b;
      };
      const root = join(dir, "Drums");
      for (const d of ["Kicks", "Snares", "Hats", "Loops 92 bpm"]) mkdirSync(join(root, d), { recursive: true });
      for (const [f, hz, sec, dec] of [["Kicks/Kick 808 Long.wav", 50, 1.8, 2], ["Kicks/Kick Dry 01.wav", 60, 0.45, 9], ["Kicks/Kick Dry 02.wav", 64, 0.4, 10], ["Kicks/Kick Room.wav", 55, 0.9, 5], ["Snares/Snare Tight.wav", 190, 0.3, 14], ["Hats/Hat Closed.wav", 900, 0.12, 40], ["Loops 92 bpm/Brush Groove.wav", 140, 2.6, 1], ["Clap Stack.wav", 700, 0.7, 8]])
        writeFileSync(join(root, f), wav(sec, hz, dec));
      await project(p, { tracks: 3, drums: true });
      await p.locator("button.m", { hasText: /^View$/ }).click();
      await p.locator(".viewdrop button", { hasText: /^Browser/ }).click();
      await p.waitForTimeout(400);
      await p.locator(".brw input[type=file][webkitdirectory]").setInputFiles(root);
      await p.waitForTimeout(800);
      await p.locator(".brw .br", { hasText: "Kicks" }).click();
      await p.locator(".brw .br", { hasText: "Loops 92 bpm" }).click();
      await p.locator(".brw .br", { hasText: "Kick Dry 01" }).click();
      await p.waitForTimeout(900);
      return { x: 0, y: 28, width: 980, height: 832 };
    }),
  // 2026-12-04: Count In en Pre-roll als één knop met het menu open, Low Latency als bliksem.
  // Met een nagebootste app, want Pre-roll en LL bestaan alleen met de motor.
  precount: () =>
    still("precount", async (p) => {
      await p.addInitScript(() => {
        window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
        const info = { sampleRate: 48000, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Interface", outputName: "Interface" };
        window.__TAURI_INTERNALS__ = {
          plugins: { event: { unregisterListener: () => {} } }, metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
          transformCallback: () => 0, unregisterListener: () => {}, unregisterCallback: () => {}, convertFileSrc: (x) => x,
          invoke: async (cmd) => {
            if (cmd === "plugin:app|version") return "0.14.0";
            if (cmd === "engine_start" || cmd === "engine_ensure") return info;
            if (cmd === "engine_missing_samples") return [];
            if (cmd === "engine_status_bin") throw new Error("command not found");
            if (cmd === "engine_capture_peaks") return { sampleRate: 48000, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
            if (cmd === "engine_status") return { playing: false, frame: 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: 0, inputLatencyMs: 0, dropouts: 0, bufferFrames: 256, laps: 0 };
            return null;
          },
        };
      });
      await project(p, { tracks: 2, drums: false });
      await p.locator(".tools .cisplit .cichev").click();
      await p.waitForTimeout(300);
      const m = await p.locator(".ctxmenu").boundingBox();
      const x = Math.min(m.x, VIEW.width - 520);
      return { x, y: 28, width: VIEW.width - x, height: Math.max(m.y + m.height + 12, 120) - 28 };
    }),
  // 2026-12-03: de balk met 1234, PRE, LL en het stemapparaat, en het instrument bovenaan de kanaalstrook (Mix).
  // Met een nagebootste app, want Pre-roll en LL bestaan alleen met de motor.
  toolbar3: () =>
    still("toolbar3", async (p) => {
      await p.addInitScript(() => {
        window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
        const info = { sampleRate: 48000, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Interface", outputName: "Interface" };
        window.__TAURI_INTERNALS__ = {
          plugins: { event: { unregisterListener: () => {} } }, metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
          transformCallback: () => 0, unregisterListener: () => {}, unregisterCallback: () => {}, convertFileSrc: (x) => x,
          invoke: async (cmd) => {
            if (cmd === "plugin:app|version") return "0.14.0";
            if (cmd === "engine_start" || cmd === "engine_ensure") return info;
            if (cmd === "engine_missing_samples") return [];
            if (cmd === "engine_status_bin") throw new Error("command not found");
            if (cmd === "engine_capture_peaks") return { sampleRate: 48000, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
            if (cmd === "engine_status") return { playing: false, frame: 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: 0, inputLatencyMs: 0, dropouts: 0, bufferFrames: 256, laps: 0 };
            return null;
          },
        };
      });
      await project(p, { tracks: 3, drums: false });
      const lane = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
      await p.mouse.dblclick(lane.x + 10, lane.y + lane.height - 8);
      await p.waitForTimeout(600);
      await p.keyboard.press("Escape");
      await p.locator(".tools .cibtn", { hasText: "1234" }).click();
      await p.locator(".views .b", { hasText: /^Mix$/ }).click();
      await p.waitForTimeout(800);
      return { x: 0, y: 28, width: VIEW.width, height: 300 };
    }),
  // 2026-12-03: het nieuwe exportvenster: vier doelen bovenaan, Stems gekozen.
  export: () =>
    still("export", async (p) => {
      await project(p, { tracks: 3, drums: true });
      await p.locator("button.m", { hasText: /^Export$/ }).first().click();
      await p.waitForSelector(".xwin");
      await p.locator(".xgoal", { hasText: "Stems" }).click();
      await p.waitForTimeout(300);
      const box = await p.locator(".xwin").boundingBox();
      return { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: box.height + 32 };
    }),
  // 2026-12-03: videospoor: miniaturen op de tijdlijn, het beeld in het zijpaneel met timecode (Chrome: H.264).
  video: () =>
    still("video", async (p) => {
      const f = join(tmpdir(), "devlog-video.mp4");
      execSync(`ffmpeg -y -loglevel error -f lavfi -i "mandelbrot=size=960x540:rate=25" -f lavfi -i "sine=frequency=220:duration=20" -t 20 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${f}"`);
      await project(p, { tracks: 1, drums: false });
      const hd = p.locator(".lane.trk[data-track] .nm").first();
      await hd.dblclick();
      await p.keyboard.press("ControlOrMeta+a");
      await p.keyboard.type("VO");
      await p.keyboard.press("Enter");
      const chooser = p.waitForEvent("filechooser");
      await p.locator(".hdtools button.ico:not(.hidtog)").first().click();
      await p.locator(".ctxmenu button", { hasText: "Import video" }).click();
      await (await chooser).setFiles(f);
      await p.locator(".lane.special-video").waitFor();
      await p.waitForTimeout(6000);
      const head = await p.locator(".lane.special-video > .hd").boundingBox();
      await p.mouse.click(head.x + 30, head.y + head.height / 2, { button: "right" });
      await p.locator(".ctxmenu button", { hasText: "In side panel" }).click();
      await p.waitForTimeout(500);
      const tl = await p.locator(".lane.special-video .tl").boundingBox();
      await p.mouse.click(tl.x + 380, tl.y + 6);
      await p.waitForTimeout(1500);
    }, undefined, { channel: "chrome" }),
  // 2026-12-03: stem: de luidheidsmeter in de balk en de stemketen op het spoor (Mix).
  voice: () =>
    still("voice", async (p) => {
      await fakeApp(p);
      await voiceProject(p);
      await p.keyboard.press("Tab");
      await p.waitForTimeout(600);
      const strip = p.locator(".mixer:not(.inspector) .strip:not(.master)", { has: p.locator(".sec.ins .slot.add") }).first();
      await strip.locator(".sec.ins .slot.add").click();
      await p.locator(".ctxmenu button", { hasText: "Voice chain" }).click();
      await p.waitForTimeout(400);
      await p.mouse.move(5, 400);
      return { x: 0, y: 0, width: VIEW.width, height: 420 };
    }),
  // 2026-12-03: exporteren op een luidheidsdoel (Podcast -16 LUFS, plafond -1 dBTP).
  "loudness-export": () =>
    still("loudness-export", async (p) => {
      await fakeApp(p);
      await voiceProject(p);
      await p.mouse.click(700, 600);
      await p.keyboard.press("Meta+Alt+b");
      await p.waitForTimeout(400);
      if (!(await p.locator(".exportwin").count())) await p.keyboard.press("Control+Alt+b");
      await p.waitForSelector(".exportwin");
      await p.waitForTimeout(300);
      const box = await p.locator(".win:has(.exportwin)").boundingBox();
      return { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: box.height + 32 };
    }),
  // 2026-12-03: stem: de luidheidsmeter in de balk en de stemketen op het spoor (Mix).
  voice: () =>
    still("voice", async (p) => {
      await fakeApp(p);
      await voiceProject(p);
      await p.keyboard.press("Tab");
      await p.waitForTimeout(600);
      const strip = p.locator(".mixer:not(.inspector) .strip:not(.master)", { has: p.locator(".sec.ins .slot.add") }).first();
      await strip.locator(".sec.ins .slot.add").click();
      await p.locator(".ctxmenu button", { hasText: "Voice chain" }).click();
      await p.waitForTimeout(400);
      await p.mouse.move(5, 400);
      return { x: 0, y: 0, width: VIEW.width, height: 420 };
    }),
  // 2026-12-03: exporteren op een luidheidsdoel (Podcast -16 LUFS, plafond -1 dBTP).
  "loudness-export": () =>
    still("loudness-export", async (p) => {
      await fakeApp(p);
      await voiceProject(p);
      await p.mouse.click(700, 600);
      await p.keyboard.press("Meta+Alt+b");
      await p.waitForTimeout(400);
      if (!(await p.locator(".exportwin").count())) await p.keyboard.press("Control+Alt+b");
      await p.waitForSelector(".exportwin");
      await p.waitForTimeout(300);
      const box = await p.locator(".win:has(.exportwin)").boundingBox();
      return { x: box.x - 16, y: box.y - 16, width: box.width + 32, height: box.height + 32 };
    }),
  // 2026-12-03: drums als instrument: patroonblok en MIDI-blok op één spoor, de sequencer met de instrumentkeuze.
  drums: () =>
    still("drums", async (p) => {
      await project(p, { tracks: 3, drums: true });
      // Op het drumspoor: het patroon vier maten, dan een MIDI-blok met een fill (GM-noten: toms en crash).
      await p.waitForTimeout(1500);
      const url = p.url();
      const id = new URL(url).searchParams.get("id") ?? url.split("/").pop();
      await p.evaluate(async (id) => {
        const db = await new Promise((res) => { const r = indexedDB.open("makemusic", 2); r.onsuccess = () => res(r.result); });
        const proj = await new Promise((res) => { const t = db.transaction("projects").objectStore("projects").get(id); t.onsuccess = () => res(t.result); });
        const d = proj.data;
        const tr = d.tracks.find((t) => t.drums);
        d.drumClips[tr.id] = [{ ...d.drumClips[tr.id][0], start: 0, bars: 4 }];
        const fill = [[50, 0], [50, 0.5], [45, 1], [45, 1.5], [45, 2], [41, 2.5], [41, 3], [36, 3], [49, 4], [36, 4]];
        d.midiClips = { ...(d.midiClips ?? {}), [tr.id]: [{ id: "fill", start: 4, bars: 2, notes: fill.map(([pitch, start], i) => ({ id: `f${i}`, pitch, start, length: 0.25, vel: 100 })) }] };
        await new Promise((res) => { const t = db.transaction("projects", "readwrite"); t.objectStore("projects").put(proj, id); t.oncomplete = res; });
      }, id);
      await p.reload({ waitUntil: "networkidle" });
      await p.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await p.waitForTimeout(1500);
      const lane = p.locator(".lane.trk[data-track]").nth(1);
      await lane.locator(".hd .b.grid").click();
      await p.waitForSelector(".drumed");
      await p.waitForTimeout(400);
      await p.locator(".drumed .instbtn").click();
      await p.waitForTimeout(500);
    }),
  // 2026-12-03: freeze: de mixer met een bevroren zangspoor (sneeuwvlok, inserts vast).
  freeze: () =>
    still("freeze", async (p) => {
      await fakeApp(p);
      await project(p, { tracks: 4, drums: true });
      await p.keyboard.press("Tab");
      await p.waitForTimeout(600);
      const strips = p.locator(".mixer:not(.inspector) .strip:not(.master)");
      const vocal = strips.nth(2);
      await vocal.locator(".plate").dblclick();
      await p.keyboard.type("Vocal");
      await p.keyboard.press("Enter");
      for (const fx of ["EQ", "Compressor", "Reverb"]) {
        await vocal.locator(".sec.ins .slot.add").click();
        await p.locator(".ctxmenu button", { hasText: fx }).first().click();
        await p.waitForTimeout(250);
        await p.keyboard.press("Escape");
        while (await p.locator(".fxwin").count()) await p.locator(".fxwin button[aria-label=Close]").first().click();
      }
      await strips.nth(1).locator(".sec.ins .slot.add").click();
      await p.locator(".ctxmenu button", { hasText: "Compressor" }).first().click();
      await p.waitForTimeout(250);
      await p.keyboard.press("Escape");
      while (await p.locator(".fxwin").count()) await p.locator(".fxwin button[aria-label=Close]").first().click();
      await vocal.locator(".plate").click({ button: "right" });
      await p.locator(".ctxmenu button", { hasText: /^Freeze$/ }).click();
      await p.waitForTimeout(1200);
      await p.mouse.move(5, 5);
      const box = await p.locator(".mixer:not(.inspector)").boundingBox();
      return { x: box.x, y: box.y, width: Math.min(box.width, 760), height: box.height };
    }),
  // 2026-12-03: elastisch (docs/stretch.md): het regionmenu met ELASTIC (Follow tempo, Algorithm,
  // Transpose) op een elastische, getransponeerde region.
  stretch: () =>
    still("stretch", async (p) => {
      await fakeApp(p);
      await project(p, { tracks: 2, drums: false });
      await p.locator(".lane.trk[data-track] .hd .nm").first().click();
      await p.locator("input[type=file][accept^=audio]").first().setInputFiles(toneWav());
      await p.waitForTimeout(1500);
      const menu = async () => {
        const r = await p.locator(".lane.trk[data-track] .clip.rg").first().boundingBox();
        await p.mouse.click(r.x + r.width / 2, r.y + r.height - 8, { button: "right" });
        await p.waitForTimeout(300);
        if (!(await p.locator(".ctxmenu").count()))
          await p.evaluate(([x, y]) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })), [r.x + r.width / 2, r.y + r.height - 8]);
        await p.waitForSelector(".ctxmenu");
        return r;
      };
      await menu();
      await p.locator(".ctxmenu button", { hasText: /^Follow tempo/ }).click();
      await p.waitForTimeout(300);
      await menu();
      await p.locator(".ctxmenu button", { hasText: /^\+5$/ }).first().click();
      await p.waitForTimeout(300);
      const r = await menu();
      // Alleen het stuk met de region en het ELASTIC-blok.
      const items = p.locator(".ctxmenu .ttl", { hasText: "ELASTIC" });
      const t = await items.boundingBox();
      const m = await p.locator(".ctxmenu").boundingBox();
      const x = Math.max(0, r.x - 20), y = Math.max(0, r.y - 20);
      return { x, y, width: Math.max(m.x + m.width, r.x + r.width) - x + 30, height: t.y + 150 - y };
    }),
  // 2026-12-03: uitrekken met Cmd op de rand (TCE): de region wordt langer, de toon blijft.
  tce: () =>
    clip(
      "tce",
      async (p) => {
        await fakeApp(p);
        await project(p, { tracks: 2, drums: false });
        await p.locator(".lane.trk[data-track] .hd .nm").first().click();
        await p.locator("input[type=file][accept^=audio]").first().setInputFiles(toneWav());
        await p.waitForTimeout(1500);
      },
      async (p) => {
        const r = await p.locator(".lane.trk[data-track] .clip.rg").first().boundingBox();
        const y = r.y + r.height * 0.7;
        await glide(p, { x: r.x + r.width / 2, y }, { x: r.x + r.width - 3, y }, 600);
        await p.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
        await p.mouse.move(r.x + r.width - 2, y);
        await p.waitForTimeout(400);
        await p.mouse.down();
        await glide(p, { x: r.x + r.width - 2, y }, { x: r.x + r.width * 1.6, y }, 1200);
        await p.mouse.up();
        await p.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
        await p.waitForTimeout(500);
        await glide(p, { x: r.x + r.width * 1.6, y }, { x: r.x + r.width * 1.6 - 2, y: y + 60 }, 300);
      },
      async (p) => {
        const r = await p.locator(".lane.trk[data-track] .clip.rg").first().boundingBox();
        return { x: Math.max(0, r.x - 20), y: Math.max(0, r.y - 60), width: r.width * 2 + 60, height: r.height + 100 };
      },
    ),
  // 2026-12-03: het regionmenu met PROCESS (normaliseren, omkeren, stilte weghalen, bounce in place).
  process: () =>
    still("process", async (p) => {
      await fakeApp(p);
      await project(p, { tracks: 2, drums: false });
      await p.locator(".lane.trk[data-track] .hd .nm").first().click();
      await p.locator("input[type=file]").first().setInputFiles(toneWav());
      await p.waitForTimeout(1500);
      const r = await p.locator(".lane.trk[data-track] .clip.rg").first().boundingBox();
      await p.mouse.click(r.x + r.width / 2, r.y + r.height - 8, { button: "right" });
      await p.waitForTimeout(300);
      // Headless komt de rechtsklik op een region (canvas) niet altijd aan: dan het event zelf.
      if (!(await p.locator(".ctxmenu").count()))
        await p.evaluate(([x, y]) => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })), [r.x + r.width / 2, r.y + r.height - 8]);
      await p.waitForSelector(".ctxmenu");
      const m = await p.locator(".ctxmenu").boundingBox();
      const x = Math.max(0, r.x - 20), y = Math.max(0, Math.min(r.y, m.y) - 20);
      return { x, y, width: Math.max(m.x + m.width, r.x + r.width) - x + 40, height: Math.max(m.y + m.height, r.y + r.height) - y + 20 };
    }),
  // 2026-12-03: tempo- en maatsoortwisselingen: de tempoliniaal (een sprong en een ramp) en de
  // maatsoortliniaal (3/4 en 7/8), het raster op kwartnoten volgt de maatsoort.
  tempo: () =>
    still("tempo", async (p) => {
      await project(p, { tracks: 2, drums: true });
      for (const name of ["Tempo ruler", "Time signature ruler"]) {
        await p.locator(".tempowrap").click({ button: "right" });
        await p.locator(".ctxmenu button", { hasText: name }).click();
        await p.keyboard.press("Escape");
      }
      // Raster op kwartnoten.
      await p.locator(".gridbtn").click();
      await p.locator(".ctxmenu button", { hasText: /1\/4/ }).first().click().catch(() => p.keyboard.press("Escape"));
      await p.waitForTimeout(300);
      const tl = await p.locator(".tempo-ruler > .tl").boundingBox();
      const ml = await p.locator(".meter-ruler > .tl").boundingBox();
      const barW = await p.evaluate(() => {
        const t = [...document.querySelectorAll(".lane.ruler .tl .t")].filter((x) => !x.closest(".tempo-ruler,.meter-ruler"));
        return t[1].getBoundingClientRect().left - t[0].getBoundingClientRect().left;
      });
      const answer = async (text, ramp) => {
        await p.locator(".asktext").fill(text);
        if (ramp) await p.locator(".askcheck input").setChecked(true);
        await p.locator(".askb .b.on").click();
        await p.waitForTimeout(250);
      };
      await p.locator(".tempo-ruler .tp.fixed").dblclick();
      await answer("120");
      await p.mouse.dblclick(tl.x + 4 * barW + 2, tl.y + tl.height / 2);
      await answer("96");
      await p.mouse.dblclick(tl.x + 8 * barW + 2, tl.y + tl.height / 2);
      await answer("132", true);
      await p.mouse.dblclick(ml.x + 4 * barW + 4, ml.y + ml.height / 2);
      await answer("3/4");
      await p.mouse.dblclick(ml.x + 8 * barW + 4, ml.y + ml.height / 2);
      await answer("7/8");
      const lane = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
      await p.mouse.click(lane.x + 6 * barW, lane.y + 10);
      await p.waitForTimeout(500);
      return { x: 0, y: 40, width: 1180, height: 330 };
    }),
  // 2026-12-03: sidechain: compressor op de gitaar met de drums als sleutel, in het Mix-venster
  sidechain: () =>
    still("sidechain", async (p) => {
      await project(p, { tracks: 2, drums: true });
      await p.keyboard.press("Tab");
      await p.waitForTimeout(600);
      const gtr = p.locator(".mixer:not(.inspector) .strip", { has: p.locator(".plate span", { hasText: /^Guitar$/ }) });
      await gtr.locator(".sec.ins .slot.add").click();
      await p.locator(".ctxmenu button", { hasText: "Compressor" }).click();
      await p.waitForTimeout(400);
      if (!(await p.locator(".fxwin").count())) await gtr.locator(".sec.ins .slot.fx.on").first().click();
      await p.locator(".fxwin .fxkey .osel").click();
      await p.locator(".selmenu [role=option]", { hasText: /Drum/ }).first().click();
      await p.waitForTimeout(200);
      await p.locator(".fxwin .fxkey .osel").click();
      await p.waitForTimeout(300);
      const w = await p.locator(".fxwin").boundingBox();
      await p.locator(".fxwin").evaluate((el, x) => (el.style.left = `${x}px`), 560);
      await p.waitForTimeout(100);
      await p.locator(".fxwin .fxkey .osel").click();
      await p.locator(".fxwin .fxkey .osel").click();
      await p.waitForTimeout(300);
      return { x: 0, y: 70, width: 560 + w.width + 30, height: 380 };
    }),
  // 2026-12-03: MIDI-invoer: een opgenomen keyboardpartij in de piano roll, en de keuze van de MIDI-ingang
  // (rechtsklik op ●). De app wordt nagebootst: de motor geeft een opgenomen take terug.
  midirec: () =>
    still("midirec", async (p) => {
      await project(p, { tracks: 1, drums: false });
      await p.addInitScript(() => {
        const SR = 48000, BAR = (240 / 92) * SR, B = BAR / 4;
        let playing = false, t0 = 0;
        // Akkoorden C, Am, F, G met een baslijn, zoals iemand ze inspeelt (niet precies op de tel).
        const chords = [[48, 60, 64, 67], [45, 57, 60, 64], [41, 57, 60, 65], [43, 55, 59, 62]];
        const notes = [];
        chords.forEach((c, k) => {
          c.forEach((pitch, j) => notes.push({ start: k * BAR + (j * 0.006 + (k % 2) * 0.01) * SR, length: BAR * 0.92, pitch, vel: 70 + ((j * 13 + k * 7) % 40), lap: 0, port: 0 }));
          [0, 2, 3].forEach((beat, j) => notes.push({ start: k * BAR + beat * B + 0.004 * SR, length: B * (j === 0 ? 1.7 : 0.8), pitch: c[1] + 12 + [0, 4, 7][j], vel: 90 - j * 12, lap: 0, port: 0 }));
        });
        window.__TAURI_INTERNALS__ = {
          metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
          transformCallback: () => 0,
          unregisterCallback: () => {},
          convertFileSrc: (x) => x,
          invoke: async (cmd, args) => {
            switch (cmd) {
              case "plugin:app|version": return "0.14.0";
              case "engine_ensure": case "engine_start": return { sampleRate: SR, bufferFrames: 128, inputChannels: 2, outputChannels: 2, inputName: "Interface", outputName: "Interface" };
              case "engine_midi_ports": return [{ name: "Keystation 49", open: true }, { name: "Digital Piano", open: true }];
              case "engine_midi_take": return { ports: ["Keystation 49"], notes };
              case "engine_play_range": playing = true; t0 = performance.now(); return null;
              case "engine_stop": playing = false; return null;
              case "engine_missing_samples": case "engine_devices": return [];
              case "engine_status": return { playing, frame: playing ? Math.round(((performance.now() - t0) / 1000) * SR) : 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [[0.2, 0.2]], masterPeaks: [0.2, 0.2], outputLatencyMs: null, inputLatencyMs: null, dropouts: 0, laps: 0 };
              default: return null;
            }
          },
        };
      });
      await p.reload({ waitUntil: "networkidle" });
      await p.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await p.waitForTimeout(1500);
      const tl = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
      await p.mouse.dblclick(tl.x + 10, tl.y + tl.height - 8);
      await p.waitForTimeout(600);
      const head = p.locator(".lane.trk[data-track]").first();
      await head.locator(".b.rec").click();
      await p.waitForTimeout(800);
      await p.mouse.click(700, 600);
      await p.keyboard.press("Enter");
      await p.waitForTimeout(300);
      await p.locator(".tools .b.rec").first().click();
      await p.waitForTimeout(1200);
      await p.locator(".tools .b.rec").first().click();
      await p.waitForTimeout(1200);
      const cb = await p.locator(".clip.mc").last().boundingBox();
      await p.mouse.dblclick(cb.x + cb.width / 2, cb.y + cb.height - 6);
      await p.waitForTimeout(800);
      await p.locator(".proll .prbody").evaluate((el) => (el.scrollTop = Math.max(0, (127 - 76) * 12 - 20)));
      await p.waitForTimeout(200);
      await head.locator(".b.rec").click({ button: "right" });
      await p.waitForTimeout(400);
      return { x: 0, y: 70, width: 1440, height: 790 };
    }),
  // 2026-12-03: de Clips-lijst in het zijpaneel
  clips: () =>
    still("clips", async (p) => {
      await project(p, { tracks: 2, drums: false });
      const dir = mkdtempSync(join(tmpdir(), "devlog-clips-"));
      const wav = (sec, f) => {
        const SR = 44100, n = SR * sec, b = Buffer.alloc(44 + n * 2);
        b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
        b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
        for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * f * i / SR) * Math.sin(Math.PI * i / n) * 9000 * (0.6 + 0.4 * Math.sin(i / 900))), 44 + i * 2);
        return b;
      };
      const names = ["Verse take 1", "Verse take 2", "Chorus double", "Room tone"];
      const files = names.map((n, i) => { const f = join(dir, `${n}.wav`); writeFileSync(f, wav(3 + i, 180 + i * 40)); return f; });
      await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(files.slice(0, 3));
      await p.waitForTimeout(2500);
      await p.locator("button.m", { hasText: "View" }).click();
      await p.locator(".viewdrop button", { hasText: /^Side panel/ }).click();
      await p.waitForTimeout(400);
      await p.locator(".dock button", { hasText: "CLIPS" }).click();
      await p.waitForTimeout(400);
      await p.locator(".clrow", { hasText: "Verse take 2" }).click();
      await p.mouse.move(700, 700);
      const d = await p.locator(".dock").boundingBox();
      return { x: 0, y: 70, width: d.x + d.width, height: 230 };
    }),
  // 2026-12-03: projecttemplates: in New project Band kiezen, en de studio opent met de sporen erin
  templates: () =>
    clip(
      "templates",
      async (p) => {
        await p.goto(`${BASE}/studio`, { waitUntil: "networkidle" });
        await p.evaluate(() => ["ohmydaw-layout", "ohmydaw-workspace", "ohmydaw-workspaces"].forEach((k) => localStorage.removeItem(k)));
        await p.reload({ waitUntil: "networkidle" });
        await p.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
        // Een stilstaande pagina geeft headless geen beelden, en dan loopt de video niet gelijk met de klok.
        const tick = () => p.evaluate(() => { const d = document.createElement("div"); d.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:.01;animation:askin 1s linear infinite alternate"; document.body.appendChild(d); });
        await tick();
        if (!(await p.locator("form.pj-new").count())) await p.locator(".pj-btn.primary").click();
        await p.waitForSelector("form.pj-new");
      },
      async (p) => {
        const at = async (loc, ms = 600) => {
          const r = await loc.boundingBox();
          const to = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          await glide(p, { x: to.x - 120, y: to.y + 90 }, to, ms);
          await p.mouse.click(to.x, to.y);
        };
        await p.waitForTimeout(700);
        await p.locator("form.pj-new input[name=title]").pressSequentially("Friday rehearsal", { delay: 60 });
        await at(p.locator(".pj-tpl .osel"));
        await p.waitForTimeout(1200);
        await at(p.locator(".selmenu [role=option]", { hasText: "Band" }), 400);
        await p.waitForTimeout(500);
        await at(p.locator("form.pj-new button[type=submit]"));
        await p.waitForURL(/studio\/(local|file)/);
        await p.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
        await p.waitForTimeout(1800);
        await p.keyboard.press("Tab");
        await p.waitForTimeout(1800);
      },
      { x: 0, y: 0, width: VIEW.width, height: VIEW.height },
    ),
  // 2026-12-03: workspaces: View > Workspace van Default naar Voice-over en terug
  workspaces: () =>
    clip(
      "workspaces",
      async (p) => {
        await project(p, { tracks: 3, drums: true });
      },
      async (p) => {
        const view = async () => {
          const v = await p.locator("button.m", { hasText: "View" }).boundingBox();
          await glide(p, { x: v.x + 200, y: v.y + 200 }, { x: v.x + v.width / 2, y: v.y + v.height / 2 }, 500);
          await p.mouse.click(v.x + v.width / 2, v.y + v.height / 2);
          await p.waitForTimeout(500);
        };
        const pick = async (name) => {
          const it = await p.locator(".viewdrop .wsrow", { hasText: name }).boundingBox();
          await glide(p, { x: it.x + 20, y: it.y - 30 }, { x: it.x + 60, y: it.y + it.height / 2 }, 500);
          await p.mouse.click(it.x + 60, it.y + it.height / 2);
          await p.waitForTimeout(1600);
        };
        await p.waitForTimeout(800);
        await view();
        await pick("Voice-over");
        await view();
        await pick("Default");
      },
      { x: 0, y: 0, width: VIEW.width, height: VIEW.height },
    ),
  // 2026-12-03: sends en aux-sporen: New aux with Reverb vanuit een send-vak, niveau slepen, tweede spoor erbij
  sends: () =>
    clip(
      "sends",
      async (p) => {
        await project(p, { tracks: 3, drums: false });
        await p.locator("button", { hasText: /^Mix$/ }).first().click();
        await p.waitForTimeout(600);
      },
      async (p) => {
        const strip = (i) => p.locator(".mixer:not(.inspector) .strip:not(.master)").nth(i);
        const add = async (i) => {
          const b = await strip(i).locator(".sec.snd .slot.add").boundingBox();
          await glide(p, { x: b.x + 40, y: b.y + 120 }, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, 500);
          await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await p.waitForTimeout(700);
        };
        const pick = async (re) => {
          const it = await p.locator(".ctxmenu button", { hasText: re }).first().boundingBox();
          await glide(p, { x: it.x + 10, y: it.y - 20 }, { x: it.x + 40, y: it.y + it.height / 2 }, 400);
          await p.mouse.click(it.x + 40, it.y + it.height / 2);
          await p.waitForTimeout(900);
        };
        const level = async (i, frac) => {
          const b = await strip(i).locator(".slot.snd").first().boundingBox();
          const y = b.y + b.height / 2;
          await glide(p, { x: b.x + 20, y: y + 30 }, { x: b.x + b.width * 0.78, y }, 300);
          await p.mouse.down();
          await glide(p, { x: b.x + b.width * 0.78, y }, { x: b.x + b.width * frac, y }, 700);
          await p.mouse.up();
          await p.waitForTimeout(700);
        };
        await add(1);
        await pick(/New aux with Reverb/);
        await level(1, 0.55);
        await add(2);
        await pick(/^Reverb$/);
        await level(2, 0.4);
      },
      { x: 0, y: 70, width: 900, height: 420 },
    ),
  // 2026-12-03: MIDI-sporen: spoor erbij, noten tekenen in de piano roll, blok op de tijdlijn
  midi: () =>
    clip(
      "midi",
      async (p) => {
        await project(p, { tracks: 2, drums: true });
      },
      async (p) => {
        // Eén soort spoor: dubbelklik op een lege plek van een gewoon spoor maakt een MIDI-blok.
        const lane = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
        await glide(p, { x: lane.x + 300, y: lane.y - 40 }, { x: lane.x + 20, y: lane.y + lane.height - 10 }, 600);
        await p.mouse.dblclick(lane.x + 20, lane.y + lane.height - 10);
        await p.waitForSelector(".proll");
        await p.waitForTimeout(900);
        const g = await p.locator(".proll .prgrid").boundingBox();
        const y = (pitch) => g.y + (127 - pitch) * 12 + 6;
        const x = (beat) => g.x + beat * 40;
        // Een akkoordje en een melodie, rustig getekend.
        const draw = async (beat, pitch, len) => {
          await glide(p, { x: x(beat) - 30, y: y(pitch) - 20 }, { x: x(beat) + 3, y: y(pitch) }, 260);
          await p.mouse.down();
          for (let i = 1; i <= 8; i++) {
            await p.mouse.move(x(beat) + 3 + ((x(beat + len) - x(beat) - 6) * i) / 8, y(pitch));
            await p.waitForTimeout(16);
          }
          await p.mouse.up();
          await p.waitForTimeout(650);
        };
        for (const [b, pt, l] of [[0, 60, 2], [0, 64, 2], [0, 67, 2], [2, 62, 1], [3, 65, 1], [4, 64, 2], [4, 60, 2], [6, 67, 0.5], [6.5, 69, 0.5], [7, 71, 1]]) await draw(b, pt, l);
        // Een noot verslepen.
        await glide(p, { x: x(7) + 10, y: y(71) }, { x: x(7) + 10, y: y(71) }, 100);
        await p.mouse.down();
        await glide(p, { x: x(7) + 10, y: y(71) }, { x: x(7) + 10, y: y(72) }, 400);
        await p.mouse.up();
        await p.waitForTimeout(500);
        // Velocity: de eerste noten zachter.
        const v = await p.locator(".proll .prvel").boundingBox();
        await glide(p, { x: x(0) + 1, y: v.y + 10 }, { x: x(0) + 1, y: v.y + 10 }, 100);
        await p.mouse.down();
        await glide(p, { x: x(0) + 1, y: v.y + 10 }, { x: x(0) + 1, y: v.y + 40 }, 400);
        await p.mouse.up();
        await p.waitForTimeout(900);
      },
      { x: 0, y: 70, width: 1440, height: 790 },
    ),
  // 2026-12-03: de tijdlijn op canvas (zware sessies stap 8): 80 sporen met 3200 regions
  bigsession: () =>
    clip(
      "bigsession",
      async (p) => {
        await project(p, { tracks: 1, drums: false });
        // Een opname met een golfvorm die je ziet: tonen die aanzwellen en wegsterven.
        const SR = 44100, n = SR * 4;
        const wav = Buffer.alloc(44 + n * 2);
        wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVE", 8); wav.write("fmt ", 12);
        wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(SR, 24);
        wav.writeUInt32LE(SR * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
        for (let i = 0; i < n; i++) {
          const t = i / SR;
          const env = Math.pow(Math.abs(Math.sin(Math.PI * t * 2.2)), 1.5) * (0.35 + 0.65 * Math.abs(Math.sin(t * 7.3)));
          wav.writeInt16LE(Math.round(env * 0.9 * 32000 * Math.sin(2 * Math.PI * 147 * t)), 44 + i * 2);
        }
        const file = join(mkdtempSync(join(tmpdir(), "devlog-big-")), "Take.wav");
        writeFileSync(file, wav);
        await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(file);
        await p.waitForSelector(".clip.rg");
        await p.waitForTimeout(1500);
        const url = p.url();
        const id = new URL(url).searchParams.get("id") ?? url.split("/").pop();
        await p.goto(`${BASE}/studio`, { waitUntil: "networkidle" });
        // Het project vol zetten: 80 sporen met elk 40 regions.
        await p.evaluate(async (id) => {
          const db = await new Promise((res) => { const r = indexedDB.open("makemusic", 2); r.onsuccess = () => res(r.result); });
          const get = (s, k) => new Promise((res) => { const t = db.transaction(s).objectStore(s).get(k); t.onsuccess = () => res(t.result); });
          const all = (s) => new Promise((res) => { const t = db.transaction(s).objectStore(s).getAll(); t.onsuccess = () => res(t.result); });
          const proj = await get("projects", id);
          const take = (await all("takemeta")).find((t) => t.songId === id);
          const d = proj.data;
          const base = d.tracks[0];
          const names = ["Violin", "Viola", "Cello", "Bass", "Flute", "Oboe", "Clarinet", "Horn", "Trumpet", "Trombone"];
          d.tracks = [];
          d.regions = {};
          for (let i = 0; i < 80; i++) {
            const tid = i === 0 ? base.id : crypto.randomUUID();
            d.tracks.push({ ...base, id: tid, name: `${names[Math.floor(i / 8) % names.length]} ${(i % 8) + 1}`, channel: i, armed: false });
            const list = [];
            let at = (i % 3) * 0.25;
            for (let k = 0; k < 40; k++) {
              const len = 1.2 + ((k * 5 + i) % 4) * 0.6;
              list.push({ id: crypto.randomUUID(), takeId: take.id, start: at, offset: ((k + i) % 3) * 0.3, length: Math.min(3.6, len), fadeIn: 0.08, fadeOut: 0.3 });
              at += Math.min(3.6, len) / (240 / (d.bpm ?? 92)) + ((k + i) % 2) * 0.5;
            }
            d.regions[tid] = list;
          }
          delete d.compByTrack; delete d.comp;
          await new Promise((res) => { const t = db.transaction("projects", "readwrite"); t.objectStore("projects").put(proj, id); t.oncomplete = res; });
        }, id);
        await p.goto(url, { waitUntil: "networkidle" });
        await p.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
        await p.waitForSelector(".lane.trk[data-track]");
        // De browser start de geluidscontext (en dus de golfvormen) pas na een klik.
        await p.locator(".lane.trk[data-track] .hd .nm").first().click();
        await p.waitForTimeout(4000);
      },
      async (p) => {
        const tl = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
        // Door de sporen, door de tijd, en glijdend in- en uitzoomen.
        await p.mouse.move(tl.x - 150, 500);
        for (let i = 0; i < 30; i++) { await p.mouse.wheel(0, 70); await p.waitForTimeout(45); }
        await p.mouse.move(tl.x + 300, 500);
        for (let i = 0; i < 30; i++) { await p.mouse.wheel(0, 70); await p.waitForTimeout(45); }
        await p.keyboard.down("Control");
        for (let i = 0; i < 14; i++) { await p.mouse.wheel(0, -60); await p.waitForTimeout(40); }
        await p.waitForTimeout(500);
        for (let i = 0; i < 20; i++) { await p.mouse.wheel(0, 70); await p.waitForTimeout(40); }
        await p.keyboard.up("Control");
        await p.waitForTimeout(500);
      },
      { x: 240, y: 70, width: 1200, height: 790 },
    ),

  // 2026-12-02: de ingebouwde effecten rekent de motor live (0.24.0)
  inserts: () =>
    still("inserts", async (p) => {
      await project(p, { tracks: 4 });
      await p.locator(".views.seg .b", { hasText: "Mix" }).click();
      await p.waitForTimeout(500);
      const add = async (strip, name) => {
        const st = strip === "master" ? p.locator(".mixer:not(.inspector) .strip.master") : p.locator(".mixer:not(.inspector) .strip:not(.master)").filter({ has: p.locator(".slot.fx.add") }).nth(strip);
        await st.locator(".slot.fx.add").first().click();
        await p.getByRole("menuitem", { name }).click();
        await p.waitForTimeout(250);
        // Het effectvenster dat opengaat weer dicht, behalve het laatste.
        await p.locator(".fxwin button[aria-label]").last().click();
        await p.waitForTimeout(150);
      };
      await add(0, "Compressor");
      await add(1, "EQ");
      await add(1, "Compressor");
      await add(1, "Reverb");
      await add(2, "Delay");
      await add(3, "EQ");
      await add("master", "EQ");
      await add("master", "Limiter");
      // Het venster van de limiter op de master open, naast de stroken.
      await p.locator(".mixer:not(.inspector) .strip.master .slot.fx.on", { hasText: "Limiter" }).first().click();
      await p.waitForTimeout(400);
      await p.mouse.move(1300, 845);
      const m = await p.locator(".mixer:not(.inspector)").first().boundingBox();
      return { x: m.x, y: m.y, width: m.width, height: Math.min(m.height, 860 - m.y) };
    }),

  // 2026-12-03: automation opnemen (Touch) en de fader die meebeweegt
  autowrite: () =>
    clip(
      "autowrite",
      async (p) => {
        await project(p, { tracks: 2, drums: false });
        const head = p.locator(".edit .lane.trk[data-track] > .hd").first();
        // Een hoger spoor, zodat de fader staat.
        await head.locator(".nm").first().click();
        for (let i = 0; i < 3; i++) await p.keyboard.press(`${process.platform === "darwin" ? "Meta" : "Control"}+ArrowUp`);
        const hd = await head.boundingBox();
        await p.mouse.click(hd.x + 8, hd.y + hd.height - 4, { button: "right" });
        await p.locator(".ctxmenu button", { hasText: "Show automation" }).click();
        await p.waitForTimeout(300);
        await p.mouse.move(900, 600);
      },
      async (p) => {
        // Touch kiezen in de baan.
        const am = await p.locator(".lane.trk.autolane button.am").first().boundingBox();
        await glide(p, { x: 900, y: 600 }, { x: am.x + am.width / 2, y: am.y + am.height / 2 }, 600);
        await p.mouse.click(am.x + am.width / 2, am.y + am.height / 2);
        await p.waitForTimeout(400);
        const touch = await p.locator(".ctxmenu .choice button", { hasText: /^Touch$/ }).boundingBox();
        await glide(p, { x: am.x + am.width / 2, y: am.y + am.height / 2 }, { x: touch.x + touch.width / 2, y: touch.y + touch.height / 2 }, 400);
        await p.mouse.click(touch.x + touch.width / 2, touch.y + touch.height / 2);
        await p.waitForTimeout(300);
        // Spelen en de fader bewegen.
        const fb = await p.locator(".edit .lane.trk[data-track] > .hd .mfader").first().boundingBox();
        const v = fb.height > fb.width;
        const at = (f) => (v ? { x: fb.x + fb.width / 2, y: fb.y + fb.height * (1 - f) } : { x: fb.x + fb.width * f, y: fb.y + fb.height / 2 });
        await p.keyboard.press("Space");
        await p.waitForTimeout(500);
        await glide(p, { x: touch.x, y: touch.y }, at(0.75), 400);
        await p.mouse.down();
        await glide(p, at(0.75), at(0.35), 900);
        await glide(p, at(0.35), at(0.85), 900);
        await glide(p, at(0.85), at(0.6), 600);
        await p.mouse.up();
        await p.mouse.move(900, 600);
        await p.waitForTimeout(1200);
        await p.keyboard.press("Space");
        await p.waitForTimeout(500);
        // Nog eens afspelen: de fader volgt de lijn.
        await p.keyboard.press("Enter");
        await p.keyboard.press("Space");
        await p.waitForTimeout(3500);
        await p.keyboard.press("Space");
      },
      { x: 0, y: 70, width: 1440, height: 330 },
    ),

  // 2026-12-02: automation (volume, pan, effecten)
  automation: () =>
    clip(
      "automation",
      async (p) => {
        await project(p, { tracks: 3, drums: false });
        const hd = await p.locator(".edit .lane.trk[data-track] > .hd").first().boundingBox();
        await p.mouse.click(hd.x + hd.width - 12, hd.y + hd.height - 6, { button: "right" });
        await p.locator(".ctxmenu button", { hasText: "Show automation" }).click();
        await p.waitForTimeout(300);
        await p.mouse.move(900, 600);
      },
      async (p) => {
        const box = await p.locator(".lane.trk.autolane .autobox svg").first().boundingBox();
        const pt = (bar, f) => ({ x: box.x + bar * 72, y: box.y + 5 + f * (box.height - 10) });
        let at = { x: 900, y: 600 };
        // Een paar punten: zacht beginnen, aanzwellen, terug.
        for (const [bar, f] of [[0.5, 0.75], [2, 0.22], [3.5, 0.3], [5, 0.7]]) {
          const to = pt(bar, f);
          await glide(p, at, to, 450);
          await p.mouse.click(to.x, to.y);
          await p.waitForTimeout(250);
          at = to;
        }
        // Een punt slepen.
        const grab = pt(2, 0.22);
        await glide(p, at, grab, 500);
        await p.mouse.down();
        await glide(p, grab, pt(2.5, 0.1), 700);
        await p.waitForTimeout(200);
        await p.mouse.up();
        await p.waitForTimeout(500);
        // Een andere lijn: pan.
        await p.locator(".lane.trk.autolane .autosel").first().click();
        await p.waitForTimeout(400);
        await p.locator(".selmenu [role=option]", { hasText: /^\s*Pan/ }).first().click();
        await p.waitForTimeout(300);
        at = pt(2.5, 0.1);
        for (const [bar, f] of [[1, 0.1], [3, 0.9], [5, 0.5]]) {
          const to = pt(bar, f);
          await glide(p, at, to, 450);
          await p.mouse.click(to.x, to.y);
          await p.waitForTimeout(250);
          at = to;
        }
        await p.waitForTimeout(500);
      },
      { x: 0, y: 70, width: 1440, height: 300 },
    ),

  // 2026-12-01: Customize track headers
  "track-headers": () =>
    still("track-headers", async (p) => {
      await project(p);
      const hd = p.locator(".edit .lane.trk[data-track] .hd").nth(1);
      const bb = await hd.boundingBox();
      await p.mouse.click(bb.x + 200, bb.y + bb.height - 6, { button: "right" });
      await p.locator(".ctxmenu button", { hasText: "Customize track headers" }).click();
      await p.waitForTimeout(400);
      await p.mouse.move(700, 800);
      await p.waitForTimeout(200);
      return await p.locator(".thc").boundingBox();
    }),

  // 2026-12-01: sporen verslepen in de Tracks-lijst
  "tracks-reorder": () =>
    clip(
      "tracks-reorder",
      async (p) => {
        await project(p, { tracks: 5 });
        await p.locator("button.m", { hasText: "View" }).click();
        await p.locator(".viewdrop button", { hasText: /^Track list/ }).click();
        await p.mouse.move(700, 700);
        await p.waitForTimeout(500);
      },
      async (p) => {
        const rows = p.locator(".side .list > div[data-row]");
        const a = await rows.nth(4).boundingBox();
        const top = await rows.nth(0).boundingBox();
        await p.waitForTimeout(500);
        await glide(p, { x: a.x + 120, y: 300 }, { x: a.x + 60, y: a.y + 10 }, 500);
        await p.mouse.down();
        await glide(p, { x: a.x + 60, y: a.y + 10 }, { x: a.x + 60, y: top.y + 6 }, 1100);
        await p.waitForTimeout(250);
        await p.mouse.up();
        await p.waitForTimeout(900);
        const b = await rows.nth(2).boundingBox();
        const end = await rows.nth(4).boundingBox();
        await glide(p, { x: a.x + 60, y: top.y + 6 }, { x: b.x + 60, y: b.y + 10 }, 500);
        await p.mouse.down();
        await glide(p, { x: b.x + 60, y: b.y + 10 }, { x: b.x + 60, y: end.y + 14 }, 900);
        await p.waitForTimeout(250);
        await p.mouse.up();
        await p.waitForTimeout(900);
      },
      async (p) => {
        const t = await p.locator('[data-panel="tracks"]').boundingBox();
        const x = Math.max(0, Math.round(t.x - 640));
        return { x, y: 70, width: Math.round(t.x + t.width - x), height: 460 };
      },
    ),

  // 2026-12-01: de master onderaan
  "master-bottom": () =>
    still("master-bottom", async (p) => {
      await project(p, { tracks: 3 });
      const e = await p.locator(".edit").boundingBox();
      return { x: e.x, y: e.y, width: e.width, height: e.height };
    }),

  // 2026-12-01: faders met een verchroomde kap
  faders: () =>
    still("faders", async (p) => {
      await project(p, { tracks: 4 });
      await p.locator(".views.seg .b", { hasText: "Mix" }).click();
      await p.waitForTimeout(500);
      // Een paar faders op een andere stand, zoals in een echte mix.
      const fs = p.locator(".mixer .sec.fd .mfader");
      const n = await fs.count();
      for (let i = 0; i < n; i++) {
        const b = await fs.nth(i).boundingBox();
        await p.mouse.move(b.x + 8, b.y + b.height * 0.42);
        await p.mouse.wheel(0, [600, -900, 1400, -400, 800, 0][i % 6]);
      }
      await p.mouse.move(1300, 840);
      await p.waitForTimeout(200);
      // Tot en met het laatste spoor, zonder het lege stuk voor de master.
      const m = await p.locator(".mixer:not(.inspector)").first().boundingBox();
      const last = await fs.nth(n - 2).boundingBox();
      return { x: m.x, y: m.y + m.height * 0.36, width: last.x + last.width + 70 - m.x, height: m.height * 0.64 };
    }),

  // Voorpagina: de studio naar je hand zetten (panelen slepen, koppen rechts, breedte).
  // Voorpagina: van de rustige standaard naar je eigen indeling en terug (3-12-2026).
  layout: async () => {
    await clip(
      "layout",
      async (p) => {
        await project(p, { tracks: 4 });
        await p.mouse.move(900, 700);
        await p.waitForTimeout(400);
        await p.screenshot({ path: join(OUT, "layout.jpg"), type: "jpeg", quality: 82 });
      },
      async (p) => {
        const view = async (re) => {
          const v = p.locator(".appbar button.m", { hasText: /^View$/ }).first();
          const vb = await v.boundingBox();
          await glide(p, { x: 900, y: 400 }, { x: vb.x + vb.width / 2, y: vb.y + vb.height / 2 }, 500);
          await v.click();
          await p.waitForTimeout(450);
          const it = p.locator(".viewdrop button", { hasText: re }).first();
          const ib = await it.boundingBox();
          await glide(p, { x: vb.x + 20, y: vb.y + 10 }, { x: ib.x + 60, y: ib.y + ib.height / 2 }, 450);
          await it.click();
          await p.waitForTimeout(1000);
        };
        await p.waitForTimeout(600);
        // Het Tracks-paneel open, en aan zijn kop naar links slepen.
        await view(/^Track list/);
        const ph = await p.locator('[data-panel="tracks"] .ph').boundingBox();
        await glide(p, { x: 900, y: 400 }, { x: ph.x + 30, y: ph.y + ph.height / 2 }, 500);
        await p.mouse.down();
        await glide(p, { x: ph.x + 30, y: ph.y + ph.height / 2 }, { x: 60, y: 300 }, 1300);
        await p.waitForTimeout(200);
        await p.mouse.up();
        await p.waitForTimeout(900);
        // De spoorkoppen naar links.
        await view(/headers on the right/i);
        // De inspector erbij.
        await view(/^Inspector/);
        // En in een keer terug naar rustig: de Voice-over-workspace.
        await view(/^Voice-over/);
        await p.mouse.move(900, 700);
        await p.waitForTimeout(800);
      },
      { x: 0, y: 0, width: 1440, height: 860 },
    );
  },

  // 2026-12-02: tape-stand (varispeed)
  tape: () =>
    clip(
      "tape",
      async (p) => {
        await project(p, { tracks: 1, drums: false });
        // Twee maten op 80 bpm met een tik op elke tel, zodat je ziet dat ze op het raster blijven.
        const SR = 48000, bpm = 80, beat = 60 / bpm, n = Math.round(SR * beat * 8);
        const wav = Buffer.alloc(44 + n * 2);
        wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVE", 8); wav.write("fmt ", 12);
        wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(SR, 24);
        wav.writeUInt32LE(SR * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
        for (let i = 0; i < n; i++) {
          const t = (i / SR) % beat;
          const v = Math.exp(-t * 9) * Math.sin(2 * Math.PI * 196 * (i / SR)) * ((i / SR / beat) % 4 < 1 ? 0.9 : 0.55);
          wav.writeInt16LE(Math.round(v * 32000), 44 + i * 2);
        }
        const file = join(mkdtempSync(join(tmpdir(), "devlog-tape-")), "Riff.wav");
        writeFileSync(file, wav);
        await p.locator(".tempobox .v.click.tempo").click();
        await p.locator(".tempobox input.v.edit.tempo").fill(String(bpm));
        await p.keyboard.press("Enter");
        await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(file);
        await p.waitForSelector(".clip.rg");
        await p.mouse.click(1000, 600);
        await p.waitForTimeout(1200);
      },
      async (p) => {
        const tempo = p.locator(".tempobox .v.click.tempo");
        const tb = await tempo.boundingBox();
        const at = { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 };
        await glide(p, { x: 700, y: 300 }, at, 600);
        await tempo.click({ button: "right" });
        await p.waitForTimeout(900);
        const item = p.locator(".ctxmenu button", { hasText: "Tape mode" });
        const ib = await item.boundingBox();
        await glide(p, at, { x: ib.x + 60, y: ib.y + ib.height / 2 }, 400);
        await item.click();
        await p.waitForTimeout(700);
        // Tempo omhoog slepen: de opname blijft op zijn maten en speelt sneller (en hoger).
        await glide(p, { x: ib.x + 60, y: ib.y + 10 }, at, 400);
        await p.mouse.down();
        await glide(p, at, { x: at.x, y: at.y - 120 }, 1500);
        await p.mouse.up();
        await p.waitForTimeout(700);
        await p.mouse.down();
        await glide(p, at, { x: at.x, y: at.y + 60 }, 1200);
        await p.mouse.up();
        await p.mouse.move(900, 600);
        await p.waitForTimeout(900);
      },
      { x: 0, y: 30, width: 1140, height: 240 },
    ),

  // 2026-12-01: Edit | Mix
  "edit-mix": () =>
    still("edit-mix", async (p) => {
      await project(p, { tracks: 2, drums: false });
      await p.locator(".views.seg").click({ button: "right" });
      await p.waitForTimeout(200);
      const v = await p.locator(".views.seg").boundingBox();
      const m = await p.locator(".ctxmenu").boundingBox();
      const x = Math.min(v.x, m.x) - 16;
      return { x, y: 0, width: Math.min(VIEW.width, Math.max(v.x + v.width, m.x + m.width) + 16) - x, height: m.y + m.height + 16 };
    }),
};

const names = process.argv.slice(2);
if (!names.length) {
  console.log(`Kies: ${Object.keys(SHOTS).join(", ")}`);
  process.exit(1);
}
for (const n of names) {
  if (!SHOTS[n]) throw new Error(`Onbekend: ${n}`);
  await SHOTS[n]();
}
