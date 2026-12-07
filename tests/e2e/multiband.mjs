// Multiband-compressor (docs/multiband.md): in het insertmenu, standaardwaarden in het project, het venster met drie
// banden, naar vier, een wissel zijwaarts slepen, een band omhoog slepen voor zijn gain, solo en bypass, een getal
// slepen, een preset. Het geluid zelf: verify-multiband.ts, de motortests en verify:parity (variant multiband).
// SHOT=<pad> bewaart een beeld van het venster (DEVLOG=1: public/devlog/multiband.jpg).
import { done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 950 });
const { id } = await newProject(p);
const settle = (ms = 400) => p.waitForTimeout(ms);
const saved = async () => {
  await p.waitForTimeout(1300);
  return p.evaluate((id) => new Promise((res) => {
    const rq = indexedDB.open("makemusic");
    rq.onsuccess = () => { const g = rq.result.transaction("projects").objectStore("projects").get(id); g.onsuccess = () => res(g.result?.data ?? null); };
  }), id);
};
const mb = async () => (await saved())?.mix?.masterInserts?.find((e) => e.type === "multiband");

await p.locator(".views.seg .b", { hasText: "Mix" }).first().click();
await settle(600);
const master = p.locator(".mixer .strip.master");
await master.locator(".slot.fx.add").first().click();
const item = p.locator(".ctxmenu button", { hasText: /^Multiband/ }).first();
ok((await item.count()) === 1, "Multiband in het insertmenu");
await item.click();
await settle(700);
let e = await mb();
ok(e?.params?.bands === 3 && e.params.x1 === 120 && e.params.x2 === 2500 && e.params.b1att === 30 && e.params.mix === 100 && Object.keys(e.params).length === 34, "standaardwaarden in het project", JSON.stringify(e?.params ?? null).slice(0, 120));

const win = p.locator(".fxwin.mbwin");
ok((await win.count()) === 1, "het venster gaat open");
ok((await win.locator(".mbband").count()) === 3, "drie banden");
ok((await win.locator("canvas.mbgraph").count()) === 1, "de grafiek");

// Vier banden.
await win.locator(".mbcount button", { hasText: "4" }).click();
await settle();
ok((await win.locator(".mbband").count()) === 4, "vier banden na een klik op 4");
ok((await mb())?.params.bands === 4, "bands 4 in het project");

// Wissel 1 (120 Hz) een stuk naar rechts slepen.
const cv = await win.locator("canvas.mbgraph").boundingBox();
const xAt = (f) => cv.x + (cv.width * Math.log(f / 20)) / Math.log(1000);
await p.mouse.move(xAt(120), cv.y + cv.height / 2);
await p.mouse.down();
await p.mouse.move(xAt(120) + 30, cv.y + cv.height / 2, { steps: 6 });
await p.mouse.up();
await settle();
e = await mb();
ok(e.params.x1 > 150 && e.params.x1 < 1000, "wissel 1 schuift op", String(e.params.x1));

// Band 2 (tussen 1 en 2,5 kHz) omhoog slepen: gain erbij.
await p.mouse.move(xAt(900), cv.y + cv.height / 2);
await p.mouse.down();
await p.mouse.move(xAt(900), cv.y + cv.height / 2 - 30, { steps: 6 });
await p.mouse.up();
await settle();
e = await mb();
ok(e.params.b2gain > 2, "band 2 omhoog: gain", String(e.params.b2gain));
ok(await win.locator(".mbband").nth(1).evaluate((el) => el.classList.contains("sel")), "band 2 gekozen");

// Solo op band 2, bypass op band 3.
await win.locator('.mbband[data-band="2"] .mbtog.solo').click();
await win.locator('.mbband[data-band="3"] .mbtog.byp').click();
await settle();
e = await mb();
ok(e.params.b2solo === 1 && e.params.b3byp === 1, "solo en bypass", `${e.params.b2solo} ${e.params.b3byp}`);
ok(await win.locator('.mbband[data-band="3"]').evaluate((el) => el.classList.contains("byp")), "bypass zichtbaar");

// De drempel van band 1 omlaag slepen.
const thr = await win.locator('.mbband[data-band="1"] .eqnum').first().boundingBox();
await p.mouse.move(thr.x + thr.width / 2, thr.y + thr.height / 2);
await p.mouse.down();
await p.mouse.move(thr.x + thr.width / 2, thr.y + thr.height / 2 + 40, { steps: 5 });
await p.mouse.up();
await settle();
e = await mb();
ok(e.params.b1thr < -25, "drempel band 1 omlaag", String(e.params.b1thr));

if (process.env.SHOT || process.env.DEVLOG) {
  // Voor het beeld: geen solo, een rustige stand.
  await win.locator('.mbband[data-band="2"] .mbtog.solo').click();
  await win.locator('.mbband[data-band="3"] .mbtog.byp').click();
  await p.mouse.move(5, 5);
  await settle(600);
  const wb = await win.boundingBox();
  const clip = { x: wb.x - 16, y: wb.y - 16, width: wb.width + 32, height: wb.height + 32 };
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, clip });
  if (process.env.DEVLOG) await p.screenshot({ path: "public/devlog/multiband.jpg", quality: 84, clip });
}

// Preset: Mastering 4-band.
await win.locator(".fxpre button").click();
await p.locator(".ctxmenu button", { hasText: /^Mastering 4-band/ }).first().click();
await settle();
e = await mb();
ok(e.params.bands === 4 && e.params.x1 === 100 && e.params.x3 === 8000 && e.params.b4ratio === 2 && e.params.b2solo === 0, "preset Mastering 4-band", JSON.stringify(e.params).slice(0, 100));
ok(/Mastering 4-band/.test(await win.locator(".fxpre").innerText()), "de knop toont de preset");

await done(ctx, errors);
