// De browser als eigen paneel: oude indeling opent zonder fouten, tonen via View, Clips, instrumenten,
// effecten, zoeken, toetsenbord, slepen naar een spoor, de lege plek en een strook in Mix, een samplemap.
import { chromium } from "playwright";
import { writeFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const out = process.argv[2] ?? "/tmp";
const wav = (sec, f) => {
  const SR = 44100, n = SR * sec, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * f * i / SR) * 8000 * Math.exp(-i / SR)), 44 + i * 2);
  return b;
};
const dir = mkdtempSync(join(tmpdir(), "brw-"));
writeFileSync(join(dir, "Intro VO.wav"), wav(3, 220)); writeFileSync(join(dir, "Outro VO.wav"), wav(2, 330));
const lib = join(dir, "Drums"); mkdirSync(join(lib, "Kicks"), { recursive: true });
writeFileSync(join(lib, "Kicks", "Kick Dry 01.wav"), wav(1, 60)); writeFileSync(join(lib, "Kicks", "Kick Room.wav"), wav(1, 55)); writeFileSync(join(lib, "Clap.wav"), wav(1, 900));
let fails = 0;
const ok = (c, m) => { console.log(c ? "OK  " : "FOUT", m); if (!c) fails++; };
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
// Een indeling van voor deze versie (zonder browser, met het oude Ableton-template) en een oud project-tabblad "files".
await p.addInitScript(() => {
  if (!sessionStorage.getItem("brw-init")) {
    sessionStorage.setItem("brw-init", "1");
    localStorage.setItem("ohmydaw-layout", JSON.stringify({ v: 1, rev: 3, left: ["panel"], right: [], headers: "right", accent: "neutral", updatedAt: 1, parts: {} }));
    localStorage.removeItem("ohmydaw-sample-browser");
  }
});
await p.goto(`${process.env.BASE ?? "http://localhost:4027"}/studio`, { waitUntil: "networkidle" });
const nw = p.getByRole("button", { name: /new project/i }).first();
if (await nw.count()) await nw.click().catch(() => {});
await p.getByRole("button", { name: /create/i }).first().click();
await p.waitForURL(/studio\/(local|file)/);
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.waitForTimeout(1500);
ok(errors.length === 0, `oude indeling opent zonder fouten ${errors.join(" | ")}`);
ok(await p.locator(".bpanel").count() === 0, "browser standaard dicht");
ok(await p.locator(".prail.left button", { hasText: "Browser" }).count() === 1, "rand van de browser links");
ok(!(await p.locator(".dock .dtab").textContent()).includes("FILES"), "geen FILES meer in het zijpaneel");
await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles([join(dir, "Intro VO.wav"), join(dir, "Outro VO.wav")]);
await p.waitForTimeout(2500);
// tonen via het View-menu
await p.locator("button.m:has-text('View')").click();
await p.locator(".viewdrop button", { hasText: /^Browser/ }).click();
await p.waitForTimeout(500);
const box = await p.locator(".bpanel").boundingBox();
ok(box && box.x < 60, `browser staat links (x=${box?.x})`);
ok(await p.locator(".brw .pl.on", { hasText: "Clips" }).count() === 1, "Clips is de eerste plek");
const clipNames = await p.locator(".brw .br.bclip .n").allTextContents();
ok(clipNames.length === 2, `twee clips: ${clipNames}`);
// Regions per spoor uit het bewaarde project (het scherm tekent ze op een canvas).
const regions = async () => {
  await p.waitForTimeout(1200);
  return p.evaluate(async () => {
    const id = location.pathname.split("/").pop();
    const db = await new Promise((res, rej) => { const r = indexedDB.open("makemusic"); r.onsuccess = () => res(r.result); r.onerror = rej; });
    const proj = await new Promise((res) => { const t = db.transaction("projects").objectStore("projects").get(id); t.onsuccess = () => res(t.result); });
    const tracks = proj.data.tracks ?? [];
    return tracks.filter((t) => t.kind !== "group").map((t) => (proj.data.regions?.[t.id] ?? []).length);
  });
};
// een leeg tweede spoor (gekozen): Enter zet de clip daarop bij de cursor
await p.locator(".hdtools button.ico:not(.hidtog)").first().click();
await p.locator(".ctxmenu button", { hasText: /Mono track/ }).first().click();
await p.waitForTimeout(400);
const before = await regions();
// toetsenbord: pijltje omlaag, Enter zet hem op het gekozen spoor bij de cursor
await p.locator(".brw .blist").focus();
await p.keyboard.press("ArrowDown");
await p.waitForTimeout(400);
ok(await p.locator(".brw .br.s").count() === 1, "pijltje kiest een clip");
await p.keyboard.press("Enter");
await p.waitForTimeout(600);
const after = await regions();
ok(after[1] === 1 && after[0] === before[0], `Enter legt de clip neer (${before} -> ${after})`);
// letter typen zoekt
await p.locator(".brw .blist").focus();
await p.keyboard.type("re");
await p.waitForTimeout(500);
ok((await p.locator(".brw .bq input").inputValue()) === "re", "typen in de lijst zoekt");
const heads = await p.locator(".brw .bhead").allTextContents();
ok(heads.some((h) => /effects/i.test(h)), `zoeken over alles: ${heads}`);
ok(await p.locator(".brw .br.device", { hasText: "Reverb" }).count() === 1, "Reverb gevonden");
await p.keyboard.press("Escape");
await p.waitForTimeout(200);
ok((await p.locator(".brw .bq input").inputValue()) === "", "Esc wist het zoeken");
// slepen helper
const drag = (rowSel, rowText, targetFn) => p.evaluate(({ rowSel, rowText, target }) => {
  const row = [...document.querySelectorAll(rowSel)].find((r) => r.textContent.includes(rowText));
  const el = new Function(`return (${target})()`)();
  const dt = new DataTransfer();
  row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
  const r = el.getBoundingClientRect();
  const at = { clientX: r.left + Math.min(300, r.width / 2), clientY: r.top + Math.min(10, r.height / 2), bubbles: true, cancelable: true, dataTransfer: dt };
  el.dispatchEvent(new DragEvent("dragenter", at));
  el.dispatchEvent(new DragEvent("dragover", at));
  return new Promise((res) => setTimeout(() => {
    const line = !!document.querySelector(".dropline, .lanefill.drop, .strip.dropover");
    el.dispatchEvent(new DragEvent("drop", at));
    res(line);
  }, 120));
}, { rowSel, rowText, target: targetFn.toString() });
// instrumenten: Keys op het eerste spoor
await p.locator(".brw .pl", { hasText: "Instruments" }).click();
await p.waitForTimeout(200);
const lane0 = () => document.querySelectorAll(".lane.trk[data-track]:not(.special)")[0].querySelector(".tl");
await drag(".brw .br.device", "Keys", lane0);
await p.waitForTimeout(600);
const head0 = await p.evaluate(() => document.querySelectorAll(".lane.trk[data-track]:not(.special)")[0].textContent);
ok(/Keys/.test(head0), "Keys slepen op een spoor zet het instrument");
// clip slepen naar het spoor (lijn waar hij landt)
await p.locator(".brw .pl", { hasText: "Clips" }).click();
await p.waitForTimeout(200);
const r1 = await regions();
const lined = await drag(".brw .br.bclip", "Outro", lane0);
await p.waitForTimeout(600);
ok(lined, "tijdens slepen een lijn waar het landt");
ok((await regions())[0] === r1[0] + 1, "clip slepen legt een region");
// instrument op de lege plek: nieuw spoor
const nTracks = async () => (await regions()).length;
const t0 = await nTracks();
await p.locator(".brw .pl", { hasText: "Instruments" }).click();
await drag(".brw .br.device", "Bass", () => document.querySelector(".lanefill"));
await p.waitForTimeout(900);
ok((await nTracks()) === t0 + 1, `instrument op de lege plek maakt een spoor (${t0} -> ${await nTracks()})`);
await p.screenshot({ path: `${out}/browser-edit.png` });
// Mix: browser staat er ook, effect op een strook
await p.keyboard.press("Escape");
await p.locator(".views button", { hasText: "Mix" }).first().click();
await p.waitForTimeout(700);
ok(await p.locator(".mixmain .bpanel").count() === 1, "browser ook in Mix");
await p.locator(".brw .pl", { hasText: "Audio Effects" }).click();
await p.waitForTimeout(200);
const strips0 = await p.evaluate(() => [...document.querySelectorAll(".mixer:not(.inspector) .strip:not(.master)")].find((x) => !/Click/.test(x.textContent)).textContent);
await drag(".brw .br.device", "Reverb", () => [...document.querySelectorAll(".mixer:not(.inspector) .strip:not(.master)")].find((x) => !/Click/.test(x.textContent)));
await p.waitForTimeout(700);
const strips1 = await p.evaluate(() => [...document.querySelectorAll(".mixer:not(.inspector) .strip:not(.master)")].find((x) => !/Click/.test(x.textContent)).textContent);
ok(/Reverb/.test(strips1) && !/Reverb/.test(strips0), "effect slepen op een strook in Mix");
await p.screenshot({ path: `${out}/browser-mix.png` });
// sneltoets verbergt (Mod+B), ook in Mix; de rand brengt hem terug
await p.mouse.click(1000, 600);
await p.keyboard.press(process.platform === "darwin" ? "Meta+b" : "Control+b");
await p.waitForTimeout(400);
ok(await p.locator(".bpanel").count() === 0, "Mod+B verbergt de browser in Mix");
await p.locator(".prail button", { hasText: "Browser" }).first().click();
await p.waitForTimeout(400);
ok(await p.locator(".bpanel").count() === 1, "de rand brengt hem terug in Mix");
await p.locator(".views button", { hasText: "Edit" }).first().click();
await p.waitForTimeout(500);
// samplemap (gewoon mapvenster, deze sessie)
await p.locator(".brw input[type=file][webkitdirectory]").setInputFiles(lib);
await p.waitForTimeout(800);
ok(await p.locator(".brw .pl.on", { hasText: "Drums" }).count() === 1, "map komt als plek en is gekozen");
const tree = await p.locator(".brw .br .n").allTextContents();
ok(tree.includes("Kicks") && tree.includes("Clap.wav"), `boom: ${tree}`);
await p.locator(".brw .br", { hasText: "Kicks" }).click();
await p.waitForTimeout(500);
await p.keyboard.press("ArrowDown");
await p.waitForTimeout(800);
const selName = await p.locator(".brw .br.s .n").textContent();
ok(/Kick/.test(selName), `pijltje in de map: ${selName}`);
ok(await p.locator(".brw .bctl small").textContent().then((t) => /kHz/.test(t)), "voorluisteren toont het formaat");
const r2 = await regions();
await p.keyboard.press("Enter");
await p.waitForTimeout(1500);
const r3 = await regions();
ok(r3.reduce((a, c) => a + c, 0) === r2.reduce((a, c) => a + c, 0) + 1, "Enter zet de sample in het project");
// links gaat naar de plekken, pijltjes kiezen een plek
await p.keyboard.press("ArrowLeft");
await p.keyboard.press("ArrowLeft");
await p.keyboard.press("ArrowLeft");
await p.waitForTimeout(200);
ok(await p.evaluate(() => document.activeElement?.classList.contains("places")), "links gaat naar de plekken");
await p.keyboard.press("ArrowUp");
await p.waitForTimeout(200);
ok(await p.locator(".brw .pl.on", { hasText: "Audio Effects" }).count() === 1, "pijltje kiest de plek erboven");
await p.screenshot({ path: `${out}/browser-folder.png` });
// paneel naar rechts slepen en breder maken
const ph = await p.locator(".bpanel .ph").boundingBox();
await p.mouse.move(ph.x + 40, ph.y + 10); await p.mouse.down(); await p.mouse.move(800, 300, { steps: 5 }); await p.mouse.move(1590, 300, { steps: 8 }); await p.mouse.up();
await p.waitForTimeout(500);
const box2 = await p.locator(".bpanel").boundingBox();
ok(box2 && box2.x > 1000, `naar rechts gesleept (x=${box2?.x})`);
const lay = await p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout")));
ok(lay.right.includes("browser"), "indeling bewaart de browser rechts");
await p.waitForTimeout(1000);
await p.reload({ waitUntil: "networkidle" });
await p.locator(".bpanel").waitFor({ timeout: 8000 }).catch(() => {});
await p.screenshot({ path: `${out}/browser-reload.png` });
ok(await p.locator(".bpanel").count() === 1, "na herladen staat de browser er nog");
ok(errors.length === 0, `geen paginafouten ${errors.join(" | ")}`);
await b.close();
console.log(fails ? `${fails} FOUT` : "ALLES OK");
