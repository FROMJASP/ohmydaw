// Gitaarversterker (docs/amp.md): in het insertmenu, standaardwaarden in het project, het venster met karakter, knoppen en
// kast, een knop omhoog slepen, dubbelklik terug, het wiel, pijltjes, karakter en kast kiezen, een preset. Het geluid zelf:
// verify-amp.ts, de motortests en verify:parity (variant amp).
// SHOT=<pad> bewaart een beeld van het venster (DEVLOG=1: public/devlog/amp.jpg).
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
const amp = async () => (await saved())?.mix?.masterInserts?.find((e) => e.type === "amp");

await p.locator(".views.seg .b", { hasText: "Mix" }).first().click();
await settle(600);
const master = p.locator(".mixer .strip.master");
await master.locator(".slot.fx.add").first().click();
const item = p.locator(".ctxmenu button", { hasText: /^Guitar Amp/ }).first();
ok((await item.count()) === 1, "Guitar Amp in het insertmenu");
await item.click();
await settle(700);
let e = await amp();
ok(e?.params?.model === 1 && e.params.gain === 5 && e.params.cab === 2 && e.params.master === 0 && e.params.mix === 100 && Object.keys(e.params).length === 9, "standaardwaarden in het project", JSON.stringify(e?.params ?? null));

const win = p.locator(".fxwin.ampwin");
ok((await win.count()) === 1, "het venster gaat open");
ok((await win.locator(".ampknob").count()) === 7, "zeven knoppen");
ok((await win.locator(".ampseg").first().locator("button.on")).innerText !== undefined && /Crunch/.test(await win.locator(".ampseg").first().locator("button.on").innerText()), "Crunch gekozen");

// Gain omhoog slepen.
const gain = await win.locator('.ampknob[data-knob="gain"] svg').boundingBox();
await p.mouse.move(gain.x + gain.width / 2, gain.y + gain.height / 2);
await p.mouse.down();
await p.mouse.move(gain.x + gain.width / 2, gain.y + gain.height / 2 - 45, { steps: 6 });
await p.mouse.up();
await settle();
e = await amp();
ok(e.params.gain > 7 && e.params.gain <= 10, "gain omhoog", String(e.params.gain));
ok(/^\d+\.\d$/.test(await win.locator('.ampknob[data-knob="gain"] .ampval').innerText()), "waarde onder de knop");

// Dubbelklik zet hem terug.
await win.locator('.ampknob[data-knob="gain"] svg').dblclick();
await settle();
ok((await amp()).params.gain === 5, "dubbelklik: terug op 5");

// Het wiel boven Treble (omhoog = meer).
const tr = await win.locator('.ampknob[data-knob="treble"] svg').boundingBox();
await p.mouse.move(tr.x + tr.width / 2, tr.y + tr.height / 2);
await p.mouse.wheel(0, -100);
await p.mouse.wheel(0, -100);
await settle();
e = await amp();
ok(e.params.treble > 5, "wiel: treble omhoog", String(e.params.treble));

// Pijltjes op Master.
await win.locator('.ampknob[data-knob="master"] svg').focus();
await p.keyboard.press("ArrowDown");
await p.keyboard.press("ArrowDown");
await settle();
e = await amp();
ok(e.params.master < 0, "pijltjes: master omlaag", String(e.params.master));

// Karakter High Gain en kast uit.
await win.locator(".ampseg").first().locator("button", { hasText: "High Gain" }).click();
await win.locator(".ampseg").nth(1).locator("button", { hasText: "Off" }).click();
await settle();
e = await amp();
ok(e.params.model === 2 && e.params.cab === 0, "High Gain en kast uit", `${e.params.model} ${e.params.cab}`);

// Bypass dimt het paneel.
await win.locator(".fxf input[type=checkbox]").check();
await settle();
ok(await win.locator(".amped").evaluate((el) => el.classList.contains("off")), "bypass dimt het paneel");
await win.locator(".fxf input[type=checkbox]").uncheck();
await settle();

// Preset: Blues crunch.
await win.locator(".fxpre button").click();
await p.locator(".ctxmenu button", { hasText: /^Blues crunch/ }).first().click();
await settle();
e = await amp();
ok(e.params.model === 1 && e.params.gain === 6 && e.params.mid === 6.5 && e.params.cab === 2 && e.params.master === -2, "preset Blues crunch", JSON.stringify(e.params));
ok(/Blues crunch/.test(await win.locator(".fxpre").innerText()), "de knop toont de preset");

if (process.env.SHOT || process.env.DEVLOG) {
  await win.locator(".fxpre button").click();
  await p.locator(".ctxmenu button", { hasText: /^Modern lead/ }).first().click();
  await p.mouse.move(5, 5);
  await settle(600);
  const wb = await win.boundingBox();
  const clip = { x: wb.x - 16, y: wb.y - 16, width: wb.width + 32, height: wb.height + 32 };
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, clip });
  if (process.env.DEVLOG) await p.screenshot({ path: "public/devlog/amp.jpg", quality: 84, clip });
}

await done(ctx, errors);
