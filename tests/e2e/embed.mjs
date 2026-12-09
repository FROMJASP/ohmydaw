// De insluitbare opnemer (docs/embed.md), van buiten bekeken: een pagina op een andere oorsprong zet hem
// met embed.js neer, er wordt opgenomen, geknipt, bijgesneden en op Klaar gedrukt, en de pagina krijgt een
// mp3 die ffprobe/ffmpeg nameten (mono, bitrate, lengte, luidheid binnen 0,5 LU van het doel). Daarnaast:
// herladen midden in een opname geeft hem terug, een geweigerde microfoon geeft het eigen scherm, een
// oorsprong die geen partner is krijgt de opnemer niet, een onbekende partner ook niet.
//
// Tegen een Next-server (niet de statische studio): E2E_BASE=http://127.0.0.1:4131 node tests/e2e/embed.mjs
// ENGINE=chromium (nep-microfoon van Chromium met een wav) of webkit (nagebootste getUserMedia).
// SHOT=<map> bewaart schermafdrukken (telefoon en desktop).
import { chromium, webkit } from "playwright";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ok as check } from "./lib.mjs";

let fails = 0;
const ok = (c, m, x) => { if (!c) fails++; check(c, m, x); };

const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:4131";
const ENGINE = process.env.ENGINE ?? "chromium";
const SHOT = process.env.SHOT;
if (SHOT) mkdirSync(SHOT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "embed-"));

// Spraakachtig signaal: ruis door een bandfilter met lettergrepen (4 per seconde), rond -30 dBFS: zacht,
// dus de luidheid moet omhoog naar -16. 48 kHz mono 16 bit.
function voiceWav(seconds = 30) {
  const SR = 48000, n = SR * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  let seed = 7, lp = 0, lp2 = 0;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const w = seed / 2 ** 32 - 0.5;
    // Twee keer laagdoorlaat (~1,5 kHz): weinig boven de 8 kHz, zoals een stem.
    lp += 0.2 * (w - lp);
    lp2 += 0.2 * (lp - lp2);
    const t = i / SR;
    const env = Math.max(0, Math.sin(Math.PI * 4 * t)) ** 2;
    const v = (lp2 * 1.8 + 0.35 * Math.sin(2 * Math.PI * 180 * t)) * env * 0.09;
    b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  const f = join(tmp, "voice.wav");
  writeFileSync(f, b);
  return f;
}

// WebKit kent geen nep-microfoon: getUserMedia geeft een stroom uit een eigen AudioContext.
// De stroom komt uit de AudioContext die de opnemer zelf in de tik maakte (een eigen context zou zonder
// tik stil blijven staan).
const FAKE_MIC = `(() => {
  const Real = window.AudioContext;
  let last = null;
  window.AudioContext = class extends Real { constructor(...a) { super(...a); last = this; } };
  // Op het prototype: WebKit maakt navigator.mediaDevices later opnieuw aan.
  MediaDevices.prototype.getUserMedia = async function () {
    if (window.__denyMic) { const e = new Error("denied"); e.name = "NotAllowedError"; throw e; }
    const c = last || new Real();
    const o = c.createOscillator(); o.frequency.value = 180;
    const lfo = c.createOscillator(); lfo.frequency.value = 2;
    const g = c.createGain(); g.gain.value = 0.02;
    const lg = c.createGain(); lg.gain.value = 0.02;
    lfo.connect(lg).connect(g.gain);
    const d = c.createMediaStreamDestination();
    o.connect(g).connect(d); o.start(); lfo.start();
    return d.stream;
  };
})();`;
const DENY = `window.__denyMic = true;` + (ENGINE === "chromium" ? `MediaDevices.prototype.getUserMedia = async function () { const e = new Error("denied"); e.name = "NotAllowedError"; throw e; };` : "");

// De pagina van de "partner": een eigen server op een andere oorsprong dan de opnemer.
const parentHtml = (extra = "") => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="margin:0;padding:12px;background:#eef0f3;font-family:system-ui"><h3 style="margin:4px 0 12px">Opdracht 3: lees de tekst voor</h3><div id="rec"></div>
<script src="${BASE}/embed.js"></script><script>
window.__msgs = []; window.__ready = false;
OhMyDAW.recorder({ el: "#rec", partner: "stemacteren", lang: "nl", format: "mp3", bitrate: 128, id: "opdracht-3"${extra},
  onReady() { window.__ready = true; },
  async onDone(file, info) {
    const b = new Uint8Array(await file.arrayBuffer());
    let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    window.__got = { b64: btoa(s), name: file.name, type: file.type, isFile: file instanceof File, info };
  },
});
</script></body>`;

function serve(port) {
  const srv = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(parentHtml());
  });
  return new Promise((r) => srv.listen(port, "127.0.0.1", () => r(srv)));
}

const OK_PORT = 4141;
const BAD_PORT = 4142;
const okSrv = await serve(OK_PORT);
const badSrv = await serve(BAD_PORT);
// Toegestaan: http://localhost:* (partner stemacteren). Niet toegestaan: 127.0.0.1 op een andere poort.
const PARENT = `http://localhost:${OK_PORT}/`;
const STRANGER = `http://127.0.0.1:${BAD_PORT}/`;

async function launch({ width, height, deny = false, mobile = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-embed-"));
  const type = ENGINE === "webkit" ? webkit : chromium;
  const args = ENGINE === "chromium" ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${voiceWav()}`, "--autoplay-policy=no-user-gesture-required", "--mute-audio"] : [];
  const ctx = await type.launchPersistentContext(dir, {
    viewport: { width, height },
    args,
    ...(mobile ? { deviceScaleFactor: 3, isMobile: ENGINE === "chromium", hasTouch: true } : {}),
    ...(ENGINE === "chromium" ? { permissions: ["microphone"] } : {}),
  });
  if (ENGINE === "webkit") await ctx.addInitScript(FAKE_MIC);
  // Het knopje van de dev-server hoort niet op de schermafdrukken.
  await ctx.addInitScript(() => addEventListener("DOMContentLoaded", () => {
    const st = document.createElement("style");
    st.textContent = "nextjs-portal{display:none!important}";
    document.head.appendChild(st);
  }));
  if (deny) await ctx.addInitScript(DENY);
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  return { ctx, p, errors };
}

const rec = (p) => p.frameLocator("iframe");

async function recordFor(p, ms) {
  const f = rec(p);
  await f.locator(".omde-big").click();
  await f.locator(".omde-big.on").waitFor({ timeout: 15000 }).catch(async (e) => {
    console.log("opname begon niet:", await f.locator(".omde").getAttribute("data-phase"), await f.locator(".omde").innerText());
    throw e;
  });
  await p.waitForTimeout(ms);
}

// ---------------------------------------------------------------- 1. opnemen, knippen, mp3 krijgen
{
  const { ctx, p, errors } = await launch({ width: 390, height: 844, mobile: true });
  await p.goto(PARENT);
  await p.waitForFunction(() => window.__ready, null, { timeout: 60000 });
  ok(true, `${ENGINE}: de opnemer meldt ready aan een pagina op een andere oorsprong`);
  const f = rec(p);
  ok((await f.locator(".omde-big").getAttribute("aria-label")) === "Opnemen", "Nederlandse tekst (lang nl)");
  if (SHOT) await p.screenshot({ path: join(SHOT, `phone-1-idle-${ENGINE}.png`) });
  await recordFor(p, 4500);
  if (SHOT) await p.screenshot({ path: join(SHOT, `phone-2-recording-${ENGINE}.png`) });
  await f.locator(".omde-big").click();
  await f.locator(".omde-wave").waitFor({ timeout: 15000 });
  const timeOf = async () => {
    const [m, s] = (await f.locator(".omde-time").innerText()).split("·")[0].trim().split(":").map(Number);
    return m * 60 + s;
  };
  const t0 = await timeOf();
  ok(t0 >= 3 && t0 <= 6, "na opnemen staat de lengte er", `${t0} s`);

  // Een stuk eruit: slepen van 30% naar 55% in de golfvorm, dan Knip eruit.
  const box = await f.locator(".omde-wave").boundingBox();
  const y = box.y + box.height / 2;
  const select = async () => {
    await p.mouse.move(box.x + box.width * 0.3, y);
    await p.mouse.down();
    await p.mouse.move(box.x + box.width * 0.45, y, { steps: 5 });
    await p.mouse.move(box.x + box.width * 0.55, y, { steps: 5 });
    await p.mouse.up();
  };
  await select();
  ok(await f.locator(".omde-sel").isVisible(), "slepen kiest een stuk");
  await f.getByRole("button", { name: /knip eruit/i }).click();
  const t1 = await timeOf();
  ok(t1 < t0, "knippen maakt hem korter", `${t0} -> ${t1} s`);
  await f.getByRole("button", { name: "Ongedaan maken" }).click();
  ok((await timeOf()) === t0, "ongedaan maken zet het stuk terug");
  await select();
  await f.getByRole("button", { name: /knip eruit/i }).click();
  // Begin bijsnijden: de greep een stukje naar rechts.
  const g = await f.locator(".omde-grip.start").boundingBox();
  await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await p.mouse.down();
  await p.mouse.move(g.x + g.width / 2 + box.width * 0.15, g.y + g.height / 2, { steps: 6 });
  await p.mouse.up();
  await f.getByRole("button", { name: "Lang" }).click();
  await f.getByRole("button", { name: "Kort" }).click();
  if (SHOT) await p.screenshot({ path: join(SHOT, `phone-3-edit-${ENGINE}.png`) });
  await f.getByRole("button", { name: "Klaar" }).click();
  await p.waitForFunction(() => window.__got, null, { timeout: 60000 });
  const got = await p.evaluate(() => window.__got);
  if (SHOT) await p.screenshot({ path: join(SHOT, `phone-4-sent-${ENGINE}.png`) });
  ok(got.isFile && got.type === "audio/mpeg" && got.name.endsWith(".mp3"), "de pagina krijgt een File (mp3)", `${got.name} ${got.type}`);
  const file = join(tmp, `out-${ENGINE}.mp3`);
  writeFileSync(file, Buffer.from(got.b64, "base64"));
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]).toString());
  const st = probe.streams[0];
  ok(st.codec_name === "mp3" && st.channels === 1, "ffprobe: mp3, mono", `${st.codec_name} ${st.channels} kanaal`);
  ok(Math.abs(Number(st.bit_rate) - 128000) < 2000, "ffprobe: 128 kbps", st.bit_rate);
  const dur = Number(probe.format.duration);
  ok(Math.abs(dur - got.info.duration) < 0.1, "lengte van het bestand klopt met info.duration", `${dur.toFixed(3)} / ${got.info.duration}`);
  ok(got.info.duration < t1 + 0.99 - 0.3, "bijgesneden: korter dan na het knippen", `${got.info.duration} s (na knippen ${t1}+ s)`);
  const ebOut = execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -i '${file}' -af ebur128=peak=true -f null - 2>&1`]).toString();
  const I = Number(/I:\s+(-?[\d.]+) LUFS/.exec(ebOut.slice(ebOut.lastIndexOf("Summary")))?.[1]);
  const TP = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(ebOut.slice(ebOut.lastIndexOf("Summary")))?.[1]);
  ok(Math.abs(I - -16) <= 0.5, "ffmpeg: luidheid binnen 0,5 LU van -16", `${I} LUFS (info ${got.info.lufs})`);
  ok(TP <= -0.5, "ffmpeg: true peak onder het plafond (met marge voor mp3)", `${TP} dBTP`);
  ok(!errors.length, "geen fouten op de pagina", errors.join(" | "));
  // Na Klaar is de opname uit IndexedDB: herladen begint leeg.
  await p.reload();
  await p.waitForFunction(() => window.__ready, null, { timeout: 60000 });
  ok(await rec(p).locator(".omde-big").isVisible(), "na Klaar begint herladen met een lege opnemer");
  await ctx.close();
}

// ---------------------------------------------------------------- 2. herladen midden in een opname
{
  const { ctx, p } = await launch({ width: 1200, height: 800 });
  await p.goto(PARENT);
  await p.waitForFunction(() => window.__ready, null, { timeout: 60000 });
  if (SHOT) await p.screenshot({ path: join(SHOT, `desktop-1-idle-${ENGINE}.png`) });
  await recordFor(p, 3500);
  await p.reload();
  await p.waitForFunction(() => window.__ready, null, { timeout: 60000 });
  const f = rec(p);
  await f.locator(".omde-wave").waitFor({ timeout: 15000 }).catch(() => {});
  ok(await f.locator(".omde-wave").isVisible(), "herladen midden in een opname: de opname is terug");
  ok(/teruggezet/.test(await f.locator(".omde-note").innerText().catch(() => "")), "met de melding dat hij is teruggezet");
  const [m, s] = (await f.locator(".omde-time").innerText()).trim().split(":").map(Number);
  ok(m * 60 + s >= 2, "het meeste van de opname is er nog", `${m * 60 + s} s`);
  if (SHOT) await p.screenshot({ path: join(SHOT, `desktop-2-edit-${ENGINE}.png`) });
  // Begin en eind bijsnijden (begin naar 20%, eind naar 50%).
  const wb = await f.locator(".omde-wave").boundingBox();
  const wy = wb.y + wb.height / 2;
  const timeNow = async () => {
    const [mm, ss] = (await f.locator(".omde-time").innerText()).split("·")[0].trim().split(":").map(Number);
    return mm * 60 + ss;
  };
  const before = await timeNow();
  const dragGrip = async (which, toFrac) => {
    const gr = await f.locator(`.omde-grip.${which}`).boundingBox();
    await p.mouse.move(gr.x + gr.width / 2, gr.y + gr.height / 2);
    await p.mouse.down();
    await p.mouse.move(wb.x + wb.width * toFrac, gr.y + gr.height / 2, { steps: 6 });
    await p.mouse.up();
  };
  await dragGrip("end", 0.5);
  await dragGrip("start", 0.2);
  const trimmed = await timeNow();
  ok(trimmed < before, "bijsnijden maakt hem korter", `${before} -> ${trimmed} s`);
  const grips = async () => [await f.locator(".omde-grip.start").getAttribute("style"), await f.locator(".omde-grip.end").getAttribute("style")].join(" ");
  const gripsBefore = await grips();
  // Een stuk kiezen dat het hele bijgesneden stuk bedekt: knippen zou niets overlaten, dus de knop staat uit.
  await p.mouse.move(wb.x + wb.width * 0.1, wy);
  await p.mouse.down();
  await p.mouse.move(wb.x + wb.width * 0.4, wy, { steps: 5 });
  await p.mouse.move(wb.x + wb.width * 0.7, wy, { steps: 5 });
  await p.mouse.up();
  ok(await f.locator(".omde-sel").isVisible(), "een stuk over het hele bijgesneden deel gekozen");
  ok(await f.getByRole("button", { name: /knip eruit/i }).isDisabled(), "dan staat Knip eruit uit (er zou niets overblijven)");
  // Bijsnijden overleeft herladen.
  await p.waitForTimeout(900);
  await p.reload();
  await p.waitForFunction(() => window.__ready, null, { timeout: 60000 });
  await f.locator(".omde-wave").waitFor({ timeout: 15000 }).catch(() => {});
  const gripsAfter = await grips();
  ok(gripsAfter === gripsBefore && !/left: 0%.*left: 100%/.test(gripsAfter), "herladen houdt het bijgesneden stuk", `${gripsAfter} (was ${gripsBefore})`);
  // Opnieuw opnemen vraagt het in de kaart zelf (nooit browser-UI).
  let dialog = false;
  p.on("dialog", (d) => { dialog = true; void d.dismiss(); });
  await f.getByRole("button", { name: "Opnieuw opnemen" }).click();
  ok(await f.locator(".omde-ask").isVisible(), "opnieuw opnemen vraagt het eerst in de kaart");
  await f.getByRole("button", { name: "Annuleren" }).click();
  ok(!dialog && !(await f.locator(".omde-ask").count()), "annuleren sluit de vraag, geen browserdialoog");
  await ctx.close();
}

// ---------------------------------------------------------------- 3. geweigerde microfoon
{
  const { ctx, p } = await launch({ width: 390, height: 844, deny: true, mobile: true });
  await p.goto(PARENT);
  await p.waitForFunction(() => window.__ready, null, { timeout: 60000 });
  await rec(p).locator(".omde-big").click();
  const prob = rec(p).locator(".omde-problem");
  await prob.waitFor({ timeout: 15000 }).catch(() => {});
  ok(await prob.isVisible(), "geweigerde microfoon: eigen scherm");
  ok((await prob.locator("li").count()) >= 1, "met uitleg voor deze browser");
  ok(await rec(p).getByRole("button", { name: "Probeer opnieuw" }).isVisible(), "en een knop om het opnieuw te proberen");
  if (SHOT) await p.screenshot({ path: join(SHOT, `phone-5-denied-${ENGINE}.png`) });
  await ctx.close();
}

// ---------------------------------------------------------------- 4. oorsprong die geen partner is, onbekende partner
{
  const { ctx, p } = await launch({ width: 800, height: 600 });
  await p.goto(STRANGER);
  await p.waitForTimeout(6000);
  ok(!(await p.evaluate(() => window.__ready)), "een oorsprong die geen partner is krijgt de opnemer niet (frame-ancestors)");
  const fr = p.frames().find((x) => x !== p.mainFrame());
  const inside = fr ? await fr.locator(".omde-big").count().catch(() => 0) : 0;
  ok(!inside, "het iframe blijft leeg");
  await p.goto(`${BASE}/embed/record?partner=bestaatniet`);
  ok(/niet goed ingesteld|not set up/.test(await p.locator("body").innerText()), "onbekende partner: alleen een melding");
  const h = await (await fetch(`${BASE}/embed/record?partner=bestaatniet`)).headers.get("content-security-policy");
  ok(h === "frame-ancestors 'none'", "onbekende partner: frame-ancestors 'none'", h);
  // Wie een andere oorsprong opgeeft dan hij heeft, krijgt geen berichten (ancestorOrigins of de targetOrigin).
  await ctx.close();
}

// ---------------------------------------------------------------- 5. de voorbeeldpagina (Engels), beeld voor de devlog
if (SHOT) {
  const { ctx, p } = await launch({ width: 900, height: 900 });
  await p.goto(BASE.replace("127.0.0.1", "localhost") + "/embed-demo.html");
  const f = rec(p);
  await f.locator(".omde-big").waitFor({ timeout: 60000 });
  await p.waitForTimeout(1500);
  await recordFor(p, 6000);
  await f.locator(".omde-big").click();
  await f.locator(".omde-wave").waitFor({ timeout: 15000 });
  const box = await f.locator(".omde-wave").boundingBox();
  await p.mouse.move(box.x + box.width * 0.42, box.y + 40);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.58, box.y + 40, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  await p.locator("iframe").screenshot({ path: join(SHOT, `demo-edit-${ENGINE}.png`) });
  await f.getByRole("button", { name: "Done" }).click();
  await p.locator("#out.show").waitFor({ timeout: 60000 });
  ok(/\.mp3 · audio\/mpeg/.test(await p.locator("#meta").innerText()), "voorbeeldpagina: krijgt de mp3");
  await p.screenshot({ path: join(SHOT, `demo-done-${ENGINE}.png`), fullPage: true });
  await ctx.close();
}

okSrv.close();
badSrv.close();
console.log(fails ? `\n${ENGINE}: ${fails} FOUT` : `\n${ENGINE}: alles goed`);
process.exit(fails ? 1 : 0);
