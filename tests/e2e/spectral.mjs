// Spectraal bewerken (docs/spectral.md) met een nagebootste motor: Edit spectrum… in het regionmenu opent het venster,
// de motor geeft een spectrogram (engine_take_spectrum: een band op rij 150), slepen kiest een vlak, Shift+penseel voegt
// tikken toe, Cmd/Ctrl+wiel zoomt (een nieuwe vraag voor minder tijd), Delete wist, Apply laat de motor de region
// uitrekenen (engine_edit_take met "spectral") en de region speelt de nieuwe take; één undo zet hem terug. Zonder geluid.
// node tests/e2e/spectral.mjs   (E2E_BASE, ENGINE; DEVLOG=1 maakt public/devlog/spectral.jpg)
import { ok, open, newProject, importWav, wav, done } from "./lib.mjs";

const init = () => {
  try { localStorage.setItem("ohmydaw-dev-engine", "new"); } catch {}
  const SR = 48000;
  window.__calls = [];
  const wavOut = (frames) => {
    const b = new ArrayBuffer(8 + 44 + frames * 4);
    const v = new DataView(b);
    v.setUint32(0, frames, true); v.setUint32(4, 2, true);
    const o = 8, put = (s, at) => [...s].forEach((c, i) => v.setUint8(o + at + i, c.charCodeAt(0)));
    put("RIFF", 0); v.setUint32(o + 4, 36 + frames * 4, true); put("WAVE", 8); put("fmt ", 12); v.setUint32(o + 16, 16, true); v.setUint16(o + 20, 1, true); v.setUint16(o + 22, 2, true);
    v.setUint32(o + 24, SR, true); v.setUint32(o + 28, SR * 4, true); v.setUint16(o + 32, 4, true); v.setUint16(o + 34, 16, true); put("data", 36); v.setUint32(o + 40, frames * 4, true);
    return b;
  };
  const spectrum = (cols) => {
    const rows = 256, b = new ArrayBuffer(20 + rows * cols), v = new DataView(b);
    v.setUint32(0, rows, true); v.setUint32(4, cols, true); v.setFloat32(8, 20, true); v.setFloat32(12, SR / 2, true); v.setFloat32(16, -120, true);
    const d = new Uint8Array(b, 20);
    // Noten met boventonen (elke 200 kolommen een andere), zachte ruis, en een klik op kolom 430.
    for (let c = 0; c < cols; c++) {
      const f0 = [220, 330, 262, 196, 294][Math.floor(c / 200) % 5];
      const age = (c % 200) / 200;
      for (let r = 0; r < rows; r++) {
        const hz = 20 * Math.pow(SR / 2 / 20, (r + 0.5) / rows);
        let val = 70 - r * 0.18 + ((c * 31 + r * 17) % 23);
        for (let k = 1; k <= 16; k++) if (Math.abs(Math.log2(hz / (k * f0))) < 0.025) val = Math.max(val, 225 - k * 7 - age * 60);
        if (Math.abs(c - 430) < 2) val = Math.max(val, 190 - r * 0.15);
        d[c * rows + r] = Math.max(0, Math.min(255, Math.round(val)));
      }
    }
    return b;
  };
  const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake" };
  const invoke = async (cmd, args) => {
    if (cmd.startsWith("engine_")) window.__calls.push([cmd, args]);
    switch (cmd) {
      case "plugin:app|version": return "0.14.0";
      case "engine_start": case "engine_ensure": return info;
      case "engine_take_spectrum": return spectrum(args.cols);
      case "engine_edit_take": return wavOut(Math.max(1, args.to - args.from));
      case "engine_missing_samples": case "engine_midi_ports": case "engine_midi_outputs": case "plugins_list": case "recordings_list": return [];
      case "engine_status_bin": throw new Error("command not found");
      case "engine_capture_peaks": return { sampleRate: SR, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
      case "engine_status": return { playing: false, frame: 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: 0, inputLatencyMs: 0, dropouts: 0, bufferFrames: 256, laps: 0 };
      case "engine_devices": return [{ id: "coreaudio:x", host: "CoreAudio", name: "Fake", inputChannels: 2, outputChannels: 2, sampleRates: [48000], bufferMin: 15, bufferMax: 4096, defaultInput: true, defaultOutput: true }];
      default: return null;
    }
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    plugins: { event: { unregisterListener: () => {} } }, metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => 0, unregisterListener: () => {}, unregisterCallback: () => {}, convertFileSrc: (x) => x, invoke,
  };
};

const { ctx, p, errors } = await open({ init });
const { id } = await newProject(p);
await importWav(p, wav(4, 220));
const settle = (ms = 400) => p.waitForTimeout(ms);
const mod = process.platform === "darwin" ? "Meta" : "Control";
const rg = p.locator(".lane.trk[data-track]:not(.special) > .tl .clip.rg").first();
ok((await rg.count()) === 1, "region er");
const saved = async () => {
  await p.waitForTimeout(1500);
  return p.evaluate((id) => new Promise((res) => {
    const rq = indexedDB.open("makemusic");
    rq.onsuccess = () => { const g = rq.result.transaction("projects").objectStore("projects").get(id); g.onsuccess = () => res(g.result?.data ?? null); };
  }), id);
};
const takeOf = async () => Object.values((await saved())?.regions ?? {}).flat()[0]?.takeId;
const t0 = await takeOf();
const calls = (c) => p.evaluate((c) => window.__calls.filter(([x]) => x === c).map(([, a]) => a), c);

const box = await rg.boundingBox();
await p.mouse.click(box.x + 30, box.y + box.height - 8, { button: "right" });
await settle();
await p.locator(".ctxmenu button", { hasText: /^Edit spectrum/ }).click();
await settle(900);
const win = p.locator(".specwin");
ok((await win.count()) === 1, "venster open");
const asked = await calls("engine_take_spectrum");
ok(asked.length >= 1 && asked[0].cols === 860 && asked[0].to > asked[0].from, "spectrogram gevraagd", JSON.stringify(asked[0]));
const cv = win.locator("canvas");
const lit = await cv.evaluate((c) => {
  const g = c.getContext("2d"), d = g.getImageData(0, 0, c.width, c.height).data;
  const seen = new Set();
  for (let i = 0; i < d.length; i += 4 * 97) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
  return seen.size;
});
ok(lit > 10, "spectrogram getekend", `${lit} kleuren`);
const apply = win.locator('button[data-act="apply"]');
ok(await apply.isDisabled(), "Apply uit zonder keuze");

// Een rechthoek slepen.
const cb = await cv.boundingBox();
await p.mouse.move(cb.x + 200, cb.y + 80);
await p.mouse.down();
await p.mouse.move(cb.x + 320, cb.y + 140, { steps: 6 });
await p.mouse.up();
await settle();
ok(!(await apply.isDisabled()), "Apply aan na kiezen");
// Delete wist, opnieuw kiezen.
await cv.click({ position: { x: 5, y: 5 } }).catch(() => {});
await p.keyboard.press("Delete");
await settle();
ok(await apply.isDisabled(), "klik plus Delete wist de keuze");
await p.mouse.move(cb.x + 200, cb.y + 80);
await p.mouse.down();
await p.mouse.move(cb.x + 320, cb.y + 140, { steps: 6 });
await p.mouse.up();
// Penseel met Shift: tikken erbij.
await win.locator('button[data-tool="brush"]').click();
await p.keyboard.down("Shift");
await p.mouse.move(cb.x + 500, cb.y + 200);
await p.mouse.down();
await p.mouse.move(cb.x + 600, cb.y + 210, { steps: 8 });
await p.mouse.up();
await p.keyboard.up("Shift");
await settle();
// Zoomen in tijd: een nieuwe vraag voor een kleiner stuk.
const before = (await calls("engine_take_spectrum")).length;
await p.mouse.move(cb.x + 400, cb.y + 150);
await p.keyboard.down(mod);
await p.mouse.wheel(0, -200);
await p.keyboard.up(mod);
await settle(600);
const after = await calls("engine_take_spectrum");
const last = after[after.length - 1];
ok(after.length > before && last.to - last.from < asked[0].to - asked[0].from, "zoomen vraagt minder tijd", `${last.from}..${last.to}`);
await cv.dblclick({ position: { x: 700, y: 300 }, modifiers: ["Shift"] });
await settle(600);
await win.locator('button[data-mode="heal"]').click();
if (process.env.DEVLOG) await win.screenshot({ path: "public/devlog/spectral.jpg", type: "jpeg", quality: 85 });
await apply.click();
await p.waitForTimeout(2500);
const edits = await calls("engine_edit_take");
const op = edits[0]?.ops?.[0];
ok(op?.type === "spectral" && op.mode === "heal" && op.areas.length > 2, "motor kreeg de vlakken", JSON.stringify(op && { type: op.type, mode: op.mode, n: op.areas.length, first: op.areas[0] }));
ok(op && op.areas.every((a) => a[0] >= 0 && a[1] <= 4.01 && a[0] < a[1] && a[2] < a[3] && a[3] <= 24000), "vlakken binnen de region en het spectrum");
ok((await win.count()) === 0, "venster dicht");
const t1 = await takeOf();
ok(!!t1 && t1 !== t0, "region speelt de nieuwe take");
await p.keyboard.press(`${mod}+z`);
await settle(1200);
ok((await takeOf()) === t0, "undo");
// Esc sluit.
await p.mouse.click(box.x + 30, box.y + box.height - 8, { button: "right" });
await settle();
await p.locator(".ctxmenu button", { hasText: /^Edit spectrum/ }).click();
await settle(500);
await p.keyboard.press("Escape");
await settle();
ok((await win.count()) === 0, "Esc sluit");
await done(ctx, errors);
