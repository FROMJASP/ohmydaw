// Het radial menu (RadialMenu.tsx, src/lib/radial.ts): toets vasthouden, naar een vak, loslaten voert uit; kort
// tikken laat het open (pijltjes en Enter); "More" opent een tweede ring; de inhoud volgt de plek (selectie, region,
// piano roll); elk vak toont zijn sneltoets; het vaste vak onderaan zet het uit, Preferences zet het weer aan.
// In WebKit met de bevroren app (zoals het venster van de Mac-app).
import { ENGINE, appInit, done, importWav, newProject, ok, open } from "./lib.mjs";

const APP = process.env.APP ? process.env.APP === "1" : ENGINE === "webkit";
const KEY = process.env.KEY ?? "KeyW";
const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
if (APP) {
  await ctx.addInitScript(appInit);
  await p.goto(url, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
}
await importWav(p);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const menu = (id) => p.evaluate((x) => window.__ohmydawTest.menu(x), id);
for (let i = 0; i < 4; i++) await cmd("zoomIn");
await p.waitForTimeout(600);
const lanes = () => p.evaluate(() => [...new Set([...document.querySelectorAll(".lane.trk[data-track]:not(.special)")].map((e) => e.getAttribute("data-track")))]);
const [t1] = await lanes();
const regions = () => p.locator(`.lane.trk[data-track="${t1}"] > .tl .clip.rg`).count();
const rg = await p.locator(`.lane.trk[data-track="${t1}"] > .tl .clip.rg`).first().boundingBox();
const radial = p.locator(".radial");
const place = () => radial.getAttribute("data-place");
const onId = () => p.locator(".radial-item.on").getAttribute("data-id").catch(() => null);

// Zonder selectie, op een lege plek: de playhead.
const empty = { x: rg.x + rg.width + 300, y: rg.y + rg.height + 200 };
await p.mouse.move(empty.x, empty.y);
await p.keyboard.down(KEY);
await p.waitForTimeout(150);
ok((await radial.count()) === 1, "toets vasthouden opent het menu");
ok((await place()) === "playhead", "zonder selectie: de playhead", await place());
ok((await p.locator(".radial-item[data-id='radial:off']").count()) === 1, "vast vak: Turn off radial menu");
const splitKey = await p.locator(".radial-item[data-id='cmd:split'] kbd").textContent().catch(() => "");
ok(/E/.test(splitKey ?? ""), "een vak toont zijn sneltoets", splitKey);
// Loslaten in het midden na vasthouden: dicht, niets gedaan.
await p.waitForTimeout(300);
await p.keyboard.up(KEY);
await p.waitForTimeout(150);
ok((await radial.count()) === 0, "loslaten in het midden: dicht");

// Een tijdselectie in de region: de plek "range".
const sy = rg.y + rg.height * 0.3;
await p.mouse.move(rg.x + rg.width * 0.25, sy);
await p.mouse.down();
await p.mouse.move(rg.x + rg.width * 0.6, sy, { steps: 6 });
await p.mouse.up();
await p.waitForTimeout(300);
const c = { x: rg.x + rg.width * 0.5, y: rg.y + rg.height * 0.5 };
await p.mouse.move(c.x, c.y);
await p.keyboard.down(KEY);
await p.waitForTimeout(120);
ok((await place()) === "range", "met selectie: de plek Selection", await place());
// Vasthouden, naar rechtsboven (vak 1: Capture), loslaten: de naamvraag van Capture.
const hub = await p.locator(".radial-hub").boundingBox();
const hx = hub.x, hy = hub.y;
await p.mouse.move(hx + 70, hy - 70, { steps: 5 });
await p.waitForTimeout(80);
ok((await onId()) === "cmd:capture", "naar rechtsboven: Capture licht op", await onId());
if (process.env.DEVLOG) await p.screenshot({ path: "public/devlog/radial.jpg", type: "jpeg", quality: 85, clip: { x: Math.max(0, hx - 360), y: Math.max(0, hy - 200), width: 720, height: 400 } });
await p.keyboard.up(KEY);
await p.waitForTimeout(400);
ok((await p.locator(".asktext").count()) === 1, "loslaten voert uit (naamvraag van Capture)");
await p.keyboard.press("Escape");
await p.waitForTimeout(200);

// Tikken: open laten, pijltjes kiezen, Enter voert uit (Split: de region wordt meer stukken).
const before = await regions();
await p.mouse.move(c.x, c.y);
await p.keyboard.down(KEY);
await p.keyboard.up(KEY);
await p.waitForTimeout(150);
ok((await radial.count()) === 1 && (await radial.getAttribute("class")).includes("sticky"), "kort tikken: blijft open");
await p.keyboard.press("ArrowUp");
ok((await onId()) === "cmd:split", "pijl omhoog kiest het bovenste vak", await onId());
await p.keyboard.press("Enter");
await p.waitForTimeout(500);
ok((await radial.count()) === 0, "Enter sluit");
ok((await regions()) > before, "Enter voert uit (Split)", `${before} -> ${await regions()}`);

// Tweede ring: vasthouden op "More" opent hem; daar een vak kiezen en loslaten.
await cmd("undo");
await p.waitForTimeout(300);
await p.mouse.move(c.x, c.y);
await p.keyboard.down(KEY);
await p.waitForTimeout(100);
const hub2 = await p.locator(".radial-hub").boundingBox();
await p.mouse.move(hub2.x - 80, hub2.y - 80, { steps: 5 });
await p.waitForTimeout(600);
ok((await radial.getAttribute("data-sub")) === "1", "stil op More: tweede ring");
const hub3 = await p.locator(".radial-hub").boundingBox();
await p.mouse.move(hub3.x, hub3.y - 90, { steps: 4 });
await p.waitForTimeout(80);
ok((await onId()) === "cmd:joinRegions", "in de tweede ring: Join", await onId());
await p.keyboard.press("Escape");
await p.waitForTimeout(100);
ok((await radial.getAttribute("data-sub")) !== "1" && (await radial.count()) === 1, "Esc: terug naar de eerste ring");
await p.keyboard.up(KEY);
await p.waitForTimeout(150);

// Op een region zonder selectie: de plek "region"; Fade in tot de cursor (een stap in Undo History).
// Een klik in de baan naast de region heft de selectie op.
await p.keyboard.press("Escape");
await p.mouse.click(rg.x + rg.width + 120, rg.y + rg.height / 2);
await p.waitForTimeout(200);
await p.mouse.move(rg.x + rg.width * 0.3, rg.y + rg.height - 8);
await p.keyboard.down(KEY);
await p.waitForTimeout(100);
ok((await place()) === "region", "op een region: de plek Region", await place());
const hub4 = await p.locator(".radial-hub").boundingBox();
await p.mouse.move(hub4.x, hub4.y - 90, { steps: 4 });
await p.waitForTimeout(80);
ok((await onId()) === "region:fadeIn", "omhoog: Fade in", await onId());
await p.keyboard.up(KEY);
await p.waitForTimeout(400);
await cmd("undoHistory");
await p.waitForTimeout(300);
ok((await p.getByText("Fade in", { exact: true }).count()) >= 1, "Fade in staat in Undo History");
await cmd("undoHistory");
await p.waitForTimeout(200);

// In de Mix: het menu werkt daar ook.
await cmd("showMix");
await p.waitForTimeout(500);
await p.mouse.move(700, 450);
await p.keyboard.down(KEY);
await p.waitForTimeout(100);
ok((await radial.count()) === 1, "werkt in de Mix");
await p.keyboard.press("Escape");
await p.keyboard.up(KEY);
await cmd("showEdit");
await p.waitForTimeout(500);

// Uitzetten met het vaste vak onderaan; dan opent de toets niets; Preferences zet het weer aan.
await p.mouse.move(empty.x, empty.y);
await p.keyboard.down(KEY);
await p.waitForTimeout(100);
const hub5 = await p.locator(".radial-hub").boundingBox();
await p.mouse.move(hub5.x, hub5.y + 100, { steps: 4 });
await p.waitForTimeout(80);
ok((await onId()) === "radial:off", "omlaag: Turn off radial menu", await onId());
await p.keyboard.up(KEY);
await p.waitForTimeout(300);
ok((await p.getByText(/Radial menu off/).count()) >= 1, "melding: uit, en waar je hem aanzet");
await p.keyboard.down(KEY);
await p.waitForTimeout(100);
await p.keyboard.up(KEY);
ok((await radial.count()) === 0, "uit: de toets opent niets");
await menu("cmd:preferences");
await p.waitForTimeout(400);
const box = p.locator(".radpref input[type=checkbox]").first();
ok((await box.count()) === 1 && !(await box.isChecked()), "Preferences: Radial menu staat uit");
await box.check();
await p.keyboard.press("Escape");
await p.locator(".win-overlay").count().then((n) => (n ? p.locator(".win .wt button").first().click() : null));
await p.waitForTimeout(300);
await p.mouse.move(empty.x, empty.y);
await p.keyboard.down(KEY);
await p.waitForTimeout(100);
ok((await radial.count()) === 1, "weer aan in Preferences: de toets opent hem");
await p.keyboard.press("Escape");
await p.keyboard.up(KEY);

// Piano roll: een MIDI-blok op een tweede spoor, noten zetten, dan de plek "roll" met Quantize bovenaan.
await cmd("newMono");
await p.waitForTimeout(600);
const [, t2] = await lanes();
const l2 = await p.locator(`.lane.trk[data-track="${t2}"] > .tl`).first().boundingBox();
await p.mouse.dblclick(l2.x + 30, l2.y + l2.height / 2);
await p.waitForTimeout(800);
const gb = await p.locator(".prbody").first().boundingBox().catch(() => null);
ok(!!gb, "piano roll open");
if (gb) {
  for (const [dx, dy] of [[63, 80], [141, 100]]) await p.mouse.click(gb.x + dx, gb.y + dy);
  await p.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await p.keyboard.down(KEY);
  await p.waitForTimeout(100);
  ok((await place()) === "roll", "in de piano roll: de plek Piano roll", await place());
  ok((await p.locator(".radial-item[data-id='roll:quantize'] kbd").textContent().catch(() => "")) === "Q", "Quantize toont Q");
  const hub6 = await p.locator(".radial-hub").boundingBox();
  await p.mouse.move(hub6.x, hub6.y - 90, { steps: 4 });
  await p.waitForTimeout(80);
  await p.keyboard.up(KEY);
  await p.waitForTimeout(300);
  ok((await radial.count()) === 0, "Quantize uitgevoerd, menu dicht");
}

// Indelen in het sneltoetsenvenster.
await menu("cmd:hotkeys");
await p.waitForTimeout(400);
await p.locator('.k-nav [data-cat="radial"]').click();
ok((await p.locator(".radset").count()) === 1, "sneltoetsenvenster: indeling van het radial menu");
await p.keyboard.press("Escape");

await done(ctx, errors);
