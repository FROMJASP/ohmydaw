// Gereedschapsbalk ronde 3 (3-12-2026): Count In "1234" en Pre-roll (sinds 5-12 weer twee knoppen, samen aan), Low Latency en stemapparaat in de balk;
// knoppen boven de spoorkoppen aanpasbaar (Automation erbij, rechtsklik Customize toolbar);
// het instrument bovenaan de kanaalstrook (Mix, inspector, los Mix-venster); nieuwe namen.
// Met een nagebootste motor (Pre-roll en LL bestaan alleen in de app).
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://localhost:4027";
const out = process.argv[3] ?? "/tmp";
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const ctx = await b.newContext({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: Number(process.env.SCALE ?? 1) });
await ctx.addInitScript(() => {
  const SR = 48000;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    plugins: { event: { unregisterListener: () => {} } }, metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => 0, unregisterListener: () => {}, unregisterCallback: () => {}, convertFileSrc: (x) => x,
    invoke: async (cmd) => {
      const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake" };
      switch (cmd) {
        case "plugin:app|version": return "0.14.0";
        case "engine_start": case "engine_ensure": return info;
        case "engine_missing_samples": return [];
        case "engine_status_bin": throw new Error("command not found");
        case "engine_capture_peaks": return { sampleRate: SR, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
        case "engine_status": return { playing: false, frame: 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: 0, inputLatencyMs: 0, dropouts: 0, bufferFrames: 256, laps: 0 };
        case "engine_devices": return [{ id: "coreaudio:x", host: "CoreAudio", name: "Fake", inputChannels: 2, outputChannels: 2, sampleRates: [48000], bufferMin: 15, bufferMax: 4096, defaultInput: true, defaultOutput: true }];
        default: return null;
      }
    },
  };
});
const p = await ctx.newPage();
let fails = 0;
p.on("pageerror", (e) => { fails++; console.log("FOUT pagina", e.message); });
const ok = (c, m) => { if (!c) fails++; console.log(c ? "OK  " : "FOUT", m); };
await p.goto(`${base}/studio`, { waitUntil: "networkidle" });
await p.evaluate(() => { localStorage.removeItem("ohmydaw-layout"); localStorage.removeItem("ohmydaw-workspace"); });
await p.reload({ waitUntil: "networkidle" });
await p.getByRole("button", { name: /new project/i }).first().click().catch(() => {});
await p.getByRole("button", { name: /create/i }).first().click();
await p.waitForURL(/studio\/(local|project)/);
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.waitForTimeout(2000);

// ---- 1. De balk
// Count In en Pre-roll los (5-12-2026): elk een knop, samen aan te zetten; aan heeft een eigen kleur.
const ci = p.locator(".tools .cibtn.cntin");
const pre = p.locator(".tools .cibtn.preroll");
const on = async (l) => (await l.getAttribute("class")).split(" ").includes("on");
const lit = () => ci.locator("i.lit").count();
const color = (l) => l.evaluate((e) => getComputedStyle(e).color);
ok((await ci.count()) === 1 && (await pre.count()) === 1, "Count In en Pre-roll zijn twee knoppen");
ok((await ci.textContent()).replace(/\s/g, "") === "1234" && !/×/.test(await ci.textContent()), `Count In toont 1234 zonder ×n (${await ci.textContent()})`);
const grey = await color(ci);
if (process.env.SHOT) await p.locator(".tools").screenshot({ path: `${out}/toolbar-off.png` });
  await p.locator(".tools .tgroup.right").screenshot({ path: `${out}/toolbar-off-right.png` });
await ci.click();
await p.waitForTimeout(200);
ok(await on(ci), "klik zet Count In aan");
ok((await color(ci)) !== grey, `aan heeft een eigen kleur (${await color(ci)})`);
ok((await lit()) === Number(await ci.getAttribute("data-bars")), `zoveel cijfers in kleur als maten (${await lit()} van ${await ci.getAttribute("data-bars")})`);
await ci.click({ button: "right" });
await p.waitForTimeout(200);
ok(!/Pre-roll/.test(await p.locator(".ctxmenu").textContent()), "het menu van Count In heeft geen Pre-roll");
await p.locator(".ctxmenu button", { hasText: /^4 bars$/ }).first().click().catch(() => ok(false, "4 bars in het menu"));
await p.waitForTimeout(200);
ok((await lit()) === 4 && (await on(ci)), `4 maten: alle cijfers in kleur (${await lit()})`);
await p.keyboard.press("Escape");
await pre.click({ button: "right" });
await p.waitForTimeout(200);
await p.locator(".ctxmenu button", { hasText: /^3 s$/ }).first().click().catch(() => ok(false, "lengte 3 s in het menu"));
await p.waitForTimeout(200);
await p.keyboard.press("Escape");
ok((await on(pre)) && /3s/.test(await pre.textContent()), `Pre-roll aan met 3 s (${await pre.textContent()})`);
ok(await on(ci), "Count In blijft aan naast Pre-roll");
ok((await color(pre)) !== (await color(ci)), "Pre-roll heeft een andere kleur dan Count In");
if (process.env.SHOT) {
  await ci.click({ button: "right" });
  await p.locator(".ctxmenu button", { hasText: /^2 bars$/ }).first().click();
  await p.keyboard.press("Escape");
  await p.locator(".tools .llbtn").click();
  await p.waitForTimeout(400);
  await p.mouse.move(5, 500);
  await p.locator(".tools").screenshot({ path: `${out}/toolbar-on.png` });
  await p.locator(".tools .tgroup.right").screenshot({ path: `${out}/toolbar-on-right.png` });
  await p.locator(".tools .llbtn").click();
  await p.waitForTimeout(300);
}
await pre.click();
await p.waitForTimeout(200);
ok(!(await on(pre)) && /3s/.test(await pre.textContent()), `klik zet Pre-roll uit, de waarde blijft zichtbaar (${await pre.textContent()})`);
await pre.click();
await p.waitForTimeout(200);
ok((await on(pre)) && /3s/.test(await pre.textContent()), "klik zet Pre-roll weer aan met 3 s");
await pre.click();
await ci.click();
await p.waitForTimeout(200);
ok(!(await on(ci)) && !(await on(pre)), "beide uit met een klik elk");
const ll = p.locator(".tools .llbtn");
ok((await ll.count()) === 1 && (await ll.locator("svg").count()) === 1 && !(await ll.textContent()).trim(), "Low Latency als icoon in de balk");
await ll.click();
await p.waitForTimeout(400);
ok((await ll.getAttribute("class")).includes("on"), "LL aan");
ok((await p.locator(".tools .lltag").count()) === 0, "geen oranje LL-label naast de knop");
await ll.click();
const tuner = p.locator(".tools .tnblock");
await tuner.click();
await p.waitForTimeout(500);
ok((await p.locator(".tunwin").count()) === 1, "stemapparaat opent, zwevend");
ok((await tuner.getAttribute("class")).includes("on"), "knop licht op zolang het open is");
{ const bb = await tuner.boundingBox(); await p.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); }
await p.waitForTimeout(400);
ok((await p.locator(".tunwin").count()) === 0, "tweede klik sluit het");
ok(!(await tuner.getAttribute("class")).includes(" on"), "knop weer uit");
await p.screenshot({ path: `${out}/toolbar3-balk.png`, clip: { x: 0, y: 30, width: 1500, height: 60 } });

// ---- 5. Knoppen boven de spoorkoppen
const hd = p.locator(".hdtools").first();
ok((await hd.locator("button").count()) === 3, `drie knoppen boven de spoorkoppen (${await hd.locator("button").count()})`);
await hd.locator(".autotog").click();
await p.waitForTimeout(400);
const lanes = await p.locator(".lane.auto, .autolane, [class*=autolane]").count();
ok(lanes >= 1, `Automation opent banen (${lanes})`);
ok((await hd.locator(".autotog").getAttribute("class")).includes("on"), "Automation licht op");
await hd.locator(".autotog").click();
await p.waitForTimeout(300);
ok((await p.locator(".lane.auto, .autolane, [class*=autolane]").count()) === 0, "tweede klik sluit ze");
await hd.click({ button: "right", position: { x: 4, y: 4 } });
await p.waitForTimeout(200);
await p.locator(".ctxmenu button", { hasText: /^Customize…/ }).click();
await p.waitForTimeout(400);
ok((await p.locator(".tbc-hd .thc-p").count()) === 3, "customizer toont het balkje boven de spoorkoppen");
await p.screenshot({ path: `${out}/toolbar3-custom.png` });
await p.locator(".tbc-hd .thc-p").nth(2).click();
await p.waitForTimeout(300);
ok((await p.locator(".hdtools").first().locator(".autotog").count()) === 0, "Automation uitgezet in de customizer");
await p.locator(".tbc-hd .thc-p").nth(2).click();
await p.locator(".czwin .x").click();

// ---- 3. Save current setup as workspace
await p.locator("button.m:has-text('View')").click();
await p.waitForTimeout(200);
await p.locator(".viewdrop button", { hasText: /^Customize/ }).click();
await p.locator('.czwin [data-cz="workspace"]').click();
ok((await p.locator(".czwin .cz-btns button", { hasText: /Save current setup as workspace/ }).count()) === 1, "Customize: Save current setup as workspace…");
await p.locator(".czwin .cz-btns button", { hasText: /Save current setup as workspace/ }).click();
await p.waitForTimeout(300);
const askTxt = await p.locator(".ask, [role=dialog]").last().textContent();
ok(/switch back/i.test(askTxt ?? ""), `naamvenster heeft één regel uitleg`);
await p.keyboard.press("Escape");

// ---- 2. Record on the selected track
await p.locator(".tools .b.rec").click({ button: "right" });
await p.waitForTimeout(200);
ok((await p.locator(".ctxmenu button", { hasText: /Record on the selected track/ }).count()) === 1, "Record-menu: Record on the selected track");
await p.keyboard.press("Escape");

// Voice-over: geen count in, geen Hide en Automation boven de koppen
await p.locator("button.m:has-text('View')").click();
await p.locator(".viewdrop .wsrow", { hasText: "Voice-over" }).click();
await p.waitForTimeout(600);
ok((await p.locator(".tools .cntin, .tools .preroll").count()) === 0, "Voice-over: geen Count In en geen Pre-roll");
ok((await p.locator(".hdtools").first().locator(".hidtog, .autotog").count()) === 0, "Voice-over: geen Hide en Automation");
ok((await p.locator(".lane.masterlane").count()) === 0, "Voice-over: geen masterbaan");
ok((await p.locator(".tools .tloud").count()) === 0, "geen luidheidsmeter in de balk");
await p.locator("button.m:has-text('View')").click();
await p.locator(".viewdrop .wsrow", { hasText: "Default" }).click();
await p.waitForTimeout(600);
ok((await p.locator(".lane.masterlane").count()) === 1, "Default: masterbaan terug");

// ---- 4. Instrument bovenaan de strook
const lane0 = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
await p.mouse.dblclick(lane0.x + 10, lane0.y + lane0.height - 8);
await p.waitForTimeout(700);
await p.keyboard.press("Escape");
await p.locator(".views .b", { hasText: /^Mix$/ }).click();
await p.waitForTimeout(600);
const slot = p.locator(".mixer .sec.inst .instslot");
ok((await slot.count()) === 1, "Mix: instrument bovenaan de strook");
ok((await p.locator(".mixer .labels .sec.inst").count()) === 1, "kopje Instrument links");
await p.screenshot({ path: `${out}/toolbar3-mix.png` });
await slot.click({ button: "right" });
await p.waitForTimeout(300);
const instItems = await p.locator(".ctxmenu button").allTextContents();
ok(instItems.some((t) => /Bass/i.test(t)), `rechtsklik kiest een ander instrument (${instItems.length} regels)`);
await p.locator(".ctxmenu button", { hasText: /Bass/ }).first().click();
await p.waitForTimeout(400);
ok(/Bass/i.test(await slot.textContent()), `instrument gewisseld (${await slot.textContent()})`);
await p.locator(".views .b", { hasText: /^Edit$/ }).click();
await p.waitForTimeout(400);
await p.keyboard.press("i");
await p.waitForTimeout(500);
ok((await p.locator(".inspector .sec.inst .instslot").count()) === 1, "inspector: instrument bovenaan");

// Los Mix-venster: in de browser (zonder nagebootste app) is dat een popup.
const ctx2 = await b.newContext({ viewport: { width: 1500, height: 900 } });
const q = await ctx2.newPage();
q.on("pageerror", (e) => { fails++; console.log("FOUT hoofd2", e.message); });
await q.goto(`${base}/studio`, { waitUntil: "networkidle" });
await q.getByRole("button", { name: /new project/i }).first().click().catch(() => {});
await q.getByRole("button", { name: /create/i }).first().click();
await q.waitForURL(/studio\/(local|project)/);
await q.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await q.waitForTimeout(1500);
const l2 = await q.locator(".lane.trk[data-track] > .tl").first().boundingBox();
await q.mouse.dblclick(l2.x + 10, l2.y + l2.height - 8);
await q.waitForTimeout(700);
await q.keyboard.press("Escape");
await q.locator("button.m:has-text('View')").click();
const [pop] = await Promise.all([ctx2.waitForEvent("page"), q.locator(".viewdrop button", { hasText: "New Mix window" }).click()]);
pop.on("pageerror", (e) => { fails++; console.log("FOUT los", e.message); });
await pop.waitForSelector(".mixer .strip", { timeout: 15000 });
await pop.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await pop.waitForTimeout(800);
const pslot = pop.locator(".mixer .sec.inst .instslot");
ok((await pslot.count()) === 1, "los Mix-venster: instrument bovenaan");
await pslot.click({ button: "right" });
await pop.waitForSelector(".ctxmenu", { timeout: 3000 }).catch(() => {});
await pop.locator(".ctxmenu button", { hasText: /Keys/ }).first().click().catch(() => ok(false, "Keys in het menu van het losse venster"));
await pop.waitForTimeout(800);
ok(/Keys/i.test(await pslot.textContent()), `los venster: instrument gewisseld (${await pslot.textContent()})`);
await pop.screenshot({ path: `${out}/toolbar3-remote.png` });
await b.close();
console.log(fails ? `${fails} FOUT` : "alles goed");
