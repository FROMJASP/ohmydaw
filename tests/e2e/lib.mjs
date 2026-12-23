// Gedeeld door de headless tests in CI (bugjacht 4-12-2026): adres, browser, een nieuw lokaal project,
// een wav, en OK/FOUT met een exitcode. Een test hier houdt een eerder gerepareerde bug vast.
// E2E_BASE (standaard de statische build van scripts/serve-studio.mjs op 4097), ENGINE chromium of webkit.
import { chromium, webkit } from "playwright";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BASE = process.env.E2E_BASE ?? "http://localhost:4097";
export const ENGINE = process.env.ENGINE ?? "chromium";

let fails = 0;
export function ok(cond, msg, extra = "") {
  if (!cond) fails++;
  console.log(cond ? "OK  " : "FOUT", msg, extra);
}

/** Een browser met een eigen profielmap (WebKit bewaart zonder profiel geen Blobs in IndexedDB). */
export async function open({ width = 1500, height = 900, init } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-"));
  const type = ENGINE === "webkit" ? webkit : chromium;
  const ctx = await type.launchPersistentContext(dir, { viewport: { width, height }, ...(ENGINE === "webkit" ? {} : { args: ["--mute-audio"] }) });
  if (init) await ctx.addInitScript(init);
  // Afgesloten: de statische studio praat met ohmydaw.com (account, voorkeuren, foutmeldingen). Een test
  // mag de echte site niet raken: foutmeldingen kwamen zo in client_errors van prod. Zonder account (401).
  await ctx.route(/^https:\/\/(www\.)?ohmydaw\.com\//, (r) => r.fulfill({ status: 401, contentType: "application/json", body: "{}" }));
  await ctx.route(/\/api\/client-error/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{\"ok\":true}" }));
  // Een los venster (Mix in eigen venster) hoort niet bij de test.
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  ctx.on("page", (pg) => { if (pg !== p) pg.close().catch(() => {}); });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  return { ctx, p, errors };
}

/** Een nieuw lokaal project; geeft adres en id. */
export async function newProject(p) {
  // E2E_WAIT=load voor de dev-server (zijn HMR-verbinding wordt nooit stil).
  await p.goto(`${BASE}/studio/`, { waitUntil: process.env.E2E_WAIT ?? "networkidle" });
  await p.evaluate(() => { localStorage.removeItem("ohmydaw-layout"); localStorage.removeItem("ohmydaw-workspace"); });
  const nw = p.getByRole("button", { name: /new project/i }).first();
  if (!(await p.getByRole("button", { name: /create/i }).count()) && (await nw.count())) await nw.click().catch(() => {});
  await p.getByRole("button", { name: /create/i }).first().click();
  await p.waitForURL(/studio\/(local|project)/);
  await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await p.waitForTimeout(1500);
  const url = p.url();
  return { url, id: new URL(url).searchParams.get("id") ?? url.replace(/\/$/, "").split("/").pop() };
}

/** Een wav (sinus, mono 16 bit) in een tijdelijke map. */
export function wav(seconds = 4, hz = 220) {
  const SR = 44100, n = Math.round(SR * seconds), w = Buffer.alloc(44 + n * 2);
  w.write("RIFF", 0); w.writeUInt32LE(36 + n * 2, 4); w.write("WAVE", 8); w.write("fmt ", 12); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22);
  w.writeUInt32LE(SR, 24); w.writeUInt32LE(SR * 2, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write("data", 36); w.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) w.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / SR) * 9000), 44 + i * 2);
  const f = join(mkdtempSync(join(tmpdir(), "wav-")), "Take.wav");
  writeFileSync(f, w);
  return f;
}

/** Geluid importeren op het eerste gewone spoor. */
export async function importWav(p, file = wav()) {
  await p.locator(".lane.trk[data-track]:not(.special) .hd .nm").first().click();
  await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(file);
  await p.waitForTimeout(2500);
}

export async function done(ctx, errors) {
  ok(errors.length === 0, "geen paginafouten", errors.slice(0, 3).join(" | "));
  await ctx.close();
  console.log(fails ? `\n${ENGINE}: ${fails} FOUT` : `\n${ENGINE}: alles goed`);
  process.exit(fails ? 1 : 0);
}

/**
 * De app nagebootst, zoals Tauri hem in het venster zet: __TAURI_INTERNALS__ en de event-internals
 * zijn alleen-lezen en bevroren. Code die invoke of iets anders daarop overschrijft, gooit dan net als
 * in WKWebView (0.142.0: hangWatch liet zo elk scherm in de Mac-app vastlopen). Voor `ctx.addInitScript`.
 * Geeft de motor een A van 440 Hz op elke ingang (stemapparaat) en verder lege, geldige antwoorden.
 */
export function appInit() {
  const SR = 48000;
  const t0 = performance.now();
  window.__calls = [];
  try { Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true }); } catch {}
  // window.__engineInfo (uit een eerder init-script) zet een andere kaart neer, bijvoorbeeld met kanaalnamen.
  const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake", ...(window.__engineInfo ?? {}) };
  // Remote (telefoon en tablet): een server die aan en uit kan, met een koppelcode en apparaten (window.__remote).
  const rm = (window.__remote = { enabled: false, running: false, open: false, devices: [] });
  const qr = '<svg viewBox="0 0 21 21" xmlns="http://www.w3.org/2000/svg"><path d="M1 1h7v7H1zM13 1h7v7h-7zM1 13h7v7H1z"/></svg>';
  const remote = () => ({ enabled: rm.enabled, running: rm.running, port: 4848, urls: ["http://192.168.1.20:4848/"], error: null, pairing: rm.running && rm.open ? { code: "482913", until: Date.now() + 6e5, url: "x", qr } : null, devices: rm.devices });
  const sm = (window.__samples = { roots: [], revealed: null });
  const kick = () => {
    const n = 4410, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), s = (o, x) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    s(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); s(8, "WAVE"); s(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(i / 20) * 8000 * (1 - i / n)), true);
    return b;
  };
  const invoke = async (cmd, args) => {
    window.__calls.push(cmd);
    // Een test met eigen antwoorden (window.__invokeExtra); undefined: gewoon verder.
    const own = await window.__invokeExtra?.(cmd, args);
    if (own !== undefined) return own;
    switch (cmd) {
      // Samplemappen op schijf (Browser): samples_pick kiest /Samples met Kick.wav (window.__samples).
      case "samples_roots": return [...sm.roots];
      case "samples_pick": if (!sm.roots.includes("/Samples")) sm.roots.push("/Samples"); return "/Samples";
      case "samples_forget": sm.roots = sm.roots.filter((r) => r !== args.path); return null;
      case "samples_list": return args.dir === "/Samples" ? [{ name: "Kick.wav", dir: false }] : [];
      case "samples_read": return kick();
      case "samples_reveal": sm.revealed = args.path; return null;
      // Exportvenster: "Other folder…" kiest /Exports.
      case "export_pick_folder": return "/Exports";
      case "remote_get": return remote();
      case "remote_set": rm.enabled = rm.running = !!args.enabled; if (!rm.running) rm.open = false; return remote();
      case "remote_pair": rm.open = !!args.open; return remote();
      case "remote_revoke": rm.devices = rm.devices.filter((d) => d.id !== args.id); return remote();
      case "plugin:app|version": return "0.14.0";
      case "engine_start": case "engine_ensure": return info;
      case "engine_missing_samples": return [];
      // Aanslagen van een take (audio kwantiseren, audio-editor): window.__transients = [seconde, ...], sterkte 0,9.
      case "engine_take_transients": {
        const hits = window.__transients;
        if (!hits) return null;
        const out = new ArrayBuffer(hits.length * 12), v = new DataView(out);
        hits.forEach((t, i) => { v.setFloat64(i * 12, t, true); v.setFloat32(i * 12 + 8, 0.9, true); });
        return out;
      }
      // Wat de motor zou spelen (window.__specs, de nieuwste achteraan).
      case "engine_set_arrangement": (window.__specs ??= []).push(args.spec); return null;
      case "engine_set_tempo": (window.__tempos ??= []).push(JSON.parse(JSON.stringify(args))); return null;
      case "engine_devices": return [{ id: "coreaudio:x", host: "CoreAudio", name: "Fake", inputChannels: 2, outputChannels: 2, sampleRates: [48000], bufferMin: 15, bufferMax: 4096, defaultInput: true, defaultOutput: true }];
      case "engine_midi_ports": case "engine_midi_outputs": return [];
      // Lijsten die de echte app altijd geeft (nooit null).
      case "plugins_list": case "recordings_list": return [];
      case "engine_capture_peaks": return { sampleRate: SR, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
      case "engine_status": return { playing: false, frame: 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: 6, inputLatencyMs: 6, dropouts: 0, bufferFrames: 256, laps: 0 };
      // Meters van effecten (fxmeter.rs): window.__fxMeter is de gain reduction per band; null = de motor schrijft niets.
      case "engine_fx_meter": {
        const fm = (window.__fxMeterState ??= { gen: 0n, ids: [] });
        fm.ids = [...args.ids];
        if (window.__fxMeter) fm.gen++;
        const out = new ArrayBuffer(args.ids.length * 24), v = new DataView(out);
        args.ids.forEach((_, k) => {
          v.setBigUint64(k * 24, fm.gen, true);
          (window.__fxMeter ?? [0, 0, 0, 0]).forEach((x, i) => v.setFloat32(k * 24 + 8 + i * 4, x, true));
        });
        return out;
      }
      case "engine_input_tap": {
        if (args.channel < 0) return new ArrayBuffer(4);
        const n = args.frames, out = new ArrayBuffer(4 + n * 4);
        new DataView(out).setUint32(0, SR, true);
        const f = new Float32Array(out, 4);
        const end = Math.floor(((performance.now() - t0) / 1000) * SR);
        for (let i = 0; i < n; i++) f[i] = 0.5 * Math.sin((2 * Math.PI * 440 * (end - n + i)) / SR);
        return out;
      }
      default: return null;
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

/** Staat het foutscherm van de studio in beeld? */
export const snag = (p) => p.getByText("This screen hit a snag").count();
