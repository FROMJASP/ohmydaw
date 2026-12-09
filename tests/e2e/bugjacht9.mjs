// Bugjacht 9-12-2026 (functies 0.243 tot 0.252). Houdt vast:
// - Session View: dubbelklik op een leeg vak van een spoor met instrument maakt een MIDI-clip (was weg na een overschreven commit).
// - Radial menu ligt boven Customize, en gaat niet open zolang een keuzelijst (.selmenu) open is.
// - Esc sluit de zwevende piano roll; het menu van de onderste baan ligt niet over zijn eigen knop (tweede klik sluit).
// - Herladen vlak na een wijziging van de studiostand (binnen de 400 ms) houdt die wijziging.
import { ENGINE, appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(1500);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const wait = (ms = 400) => p.waitForTimeout(ms);
const lanes = () => p.evaluate(() => [...new Set([...document.querySelectorAll(".lane.trk[data-track]:not(.special)")].map((e) => e.getAttribute("data-track")))]);

// Een tweede spoor met een MIDI-blok (dus een instrument).
await cmd("newMono");
await wait(500);
const t2 = (await lanes())[1];
const l2 = await p.locator(`.lane.trk[data-track="${t2}"] > .tl`).first().boundingBox();
await p.mouse.dblclick(l2.x + 30, l2.y + l2.height / 2);
await wait(800);
ok((await p.locator(".proll").count()) === 1, "dubbelklik maakt een MIDI-blok en opent de piano roll");

// Piano roll: menu van de onderste baan en tweede klik.
const pvl = p.locator(".proll .pvl");
await pvl.click();
await wait(300);
ok((await p.locator(".ctxmenu").count()) === 1, "baanmenu open");
const pb = await pvl.boundingBox();
const covered = await p.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".ctxmenu"), [pb.x + pb.width / 2, pb.y + pb.height / 2]);
ok(!covered, "baanmenu ligt niet over zijn knop");
await p.mouse.click(pb.x + pb.width / 2, pb.y + pb.height / 2);
await wait(300);
ok((await p.locator(".ctxmenu").count()) === 0, "tweede klik op de knop sluit het menu");

// Zwevend: Esc sluit.
await p.locator(".proll .b.dark", { hasText: "⧉" }).first().click();
await wait(400);
ok((await p.locator(".proll.float").count()) === 1, "piano roll zweeft");
await p.evaluate(() => document.activeElement?.blur());
await p.keyboard.press("Escape");
await wait(300);
ok((await p.locator(".proll").count()) === 0, "Esc sluit de zwevende piano roll");

// Session View: dubbelklik op een leeg vak van het MIDI-spoor.
await cmd("sessionView");
await wait(500);
const slot = p.locator(`.svslot[data-slot="${t2}:s3"]`);
ok((await slot.count()) === 1, "vak voor het MIDI-spoor in scène 3");
await slot.dblclick();
await wait(400);
ok(((await slot.getAttribute("class")) ?? "").includes("full"), "dubbelklik in Session maakt een MIDI-clip");
await cmd("sessionView");
await wait(400);

// Radial boven Customize.
await cmd("customizeLayout");
await wait(500);
await p.evaluate(() => document.activeElement?.blur());
await p.mouse.move(800, 420);
await p.keyboard.down("KeyW");
await wait(150);
const radialTop = await p.evaluate(() => {
  const items = [...document.querySelectorAll(".radial-item")];
  if (!items.length) return null;
  // Het menu laat de muis erdoor (pointer-events: none); voor elementFromPoint even niet.
  const st = document.createElement("style");
  st.textContent = ".radial, .radial * { pointer-events: auto !important; }";
  document.head.append(st);
  const res = items.every((e) => {
    const r = e.getBoundingClientRect();
    return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".radial");
  });
  st.remove();
  return res;
});
ok(radialTop === true, "radial menu ligt boven Customize", String(radialTop));
await p.mouse.move(800, 420);
await wait(200);
await p.keyboard.up("KeyW");
await wait(150);
if (await p.locator(".radial").count()) await p.keyboard.press("Escape");
await cmd("customizeLayout");
await wait(300);

// Radial niet over een open keuzelijst.
await p.evaluate(() => {
  const m = document.createElement("div");
  m.className = "selmenu";
  document.body.append(m);
});
await p.mouse.move(800, 420);
await p.keyboard.down("KeyW");
await wait(150);
ok((await p.locator(".radial").count()) === 0, "geen radial menu zolang een keuzelijst open is");
await p.keyboard.up("KeyW");
await p.evaluate(() => document.querySelectorAll(".selmenu").forEach((e) => e.remove()));
await wait(200);

// Herladen binnen 400 ms na een wijziging van de studiostand.
await cmd("showMix");
await wait(2000);
await cmd("showEdit");
await wait(80);
await p.reload({ waitUntil: "networkidle" });
await wait(2500);
const view = await p.locator(".views .on").first().innerText().catch(() => "?");
ok(/edit/i.test(view), "Edit blijft na herladen binnen 400 ms", view);

await done(ctx, errors);
console.log(`bugjacht9 (${ENGINE}): klaar`);
