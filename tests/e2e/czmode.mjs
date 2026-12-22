// De Customize-stand (9 en 22-12-2026): de studio blijft waar hij is en is ter plekke aan te passen. De echte balk (klik aan
// of uit, slepen verplaatst een blok, de greep verzet de hele balk), panelen slepen, spoorkoppen en mixerstroken.
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open();
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
await newProject(p);
const hidden = () => p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").toolbar?.hide ?? []);
const zones = () => p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").toolbar?.zones ?? null);
const tempo = () => p.evaluate(() => document.querySelector(".tempobox")?.textContent?.match(/\d+(\.\d+)?/)?.[0]);

const w0 = await p.evaluate(() => document.querySelector(".studio").getBoundingClientRect().width);
await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: {} })));
await p.waitForTimeout(400);
ok(await p.evaluate(() => document.documentElement.classList.contains("cz-mode")), "Customize zet de stand aan");
const w1 = await p.evaluate(() => document.querySelector(".studio").getBoundingClientRect().width);
ok(w1 === w0 && (await p.locator(".czwin").count()) === 0, "de studio blijft even breed, geen paneel", `${w0} > ${w1}`);
ok(await p.locator(".tools.cz-live").count() === 1, "de echte balk is aan te passen");

// Klik op het stemapparaat: uit (gedimd, blijft zichtbaar), nog eens: aan.
const tuner = p.locator(".tools [data-czb=tuner]");
await tuner.click();
await p.waitForTimeout(200);
ok((await hidden()).includes("tuner"), "klik zet het stemapparaat uit");
ok(await tuner.getAttribute("data-off") !== null && (await tuner.isVisible()), "uit staat gedimd in de balk");
ok(await p.locator(".win, .tunerwin").count() === 0, "het stemapparaat ging niet open");
await tuner.click();
await p.waitForTimeout(200);
ok(!(await hidden()).includes("tuner"), "nog een klik zet hem weer aan");

// TAP: zet hem uit, en tikt niet.
const t0 = await tempo();
await p.locator(".tools [data-tbi=tap]").click();
await p.waitForTimeout(300);
ok((await hidden()).includes("tap"), "TAP gaat uit");
ok((await tempo()) === t0 && (await p.locator(".tempobox.tapping").count()) === 0, "TAP tikt niet in de stand");
// Raster en bewerkstand gaan elk apart (10-12-2026): Edit mode uit laat het raster staan, en geen menu open.
await p.locator(".tools [data-tbi=editMode]").click();
await p.waitForTimeout(200);
ok((await hidden()).includes("editMode") && !(await hidden()).includes("grid"), "Edit mode los uit, raster blijft");
ok(await p.locator(".ctxmenu").count() === 0, "geen bewerkstandmenu in de stand");
await p.locator(".tools [data-tbi=editMode]").click();
await p.waitForTimeout(200);
ok(!(await hidden()).includes("editMode"), "Edit mode weer aan");
// Play doet niets in de stand.
await p.locator(".tools.cz-live .transport .play").click();
await p.waitForTimeout(300);
ok(await p.locator(".tools .play.on").count() === 0, "Play speelt niet in de stand");

// Het stemapparaat slepen naar links, voor Edit | Mix.
const from = await tuner.boundingBox();
const to = await p.locator(".tools [data-czb=views]").boundingBox();
await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
await p.mouse.down();
await p.mouse.move(from.x - 40, from.y + 10, { steps: 5 });
await p.mouse.move(to.x + 4, to.y + to.height / 2, { steps: 10 });
ok(await p.locator(".tools .czdrop").count() === 1, "tijdens slepen een streep waar hij landt");
await p.mouse.up();
await p.waitForTimeout(300);
const z = await zones();
ok(z?.left?.[0] === "tuner" && !z.right.includes("tuner"), "het stemapparaat staat nu vooraan links", JSON.stringify(z));
ok(!(await hidden()).includes("tuner"), "slepen zet niets aan of uit");

// De hele balk aan zijn greep naar onderen, en terug.
const place = () => p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").toolbar?.place ?? "top");
const vp = p.viewportSize();
const dragGrip = async (x, y) => {
  const g = await p.locator(".tools .czgrip").boundingBox();
  await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await p.mouse.down();
  await p.mouse.move(x, y, { steps: 10 });
  ok((await p.locator(".tbdrop").count()) === 1, "tijdens slepen licht de rand op");
  await p.mouse.up();
  await p.waitForTimeout(400);
};
await dragGrip(vp.width / 2, vp.height - 12);
ok((await place()) === "bottom", "de balk aan de greep naar onderen", await place());
await dragGrip(vp.width / 2, 40);
ok((await place()) === "top", "en terug naar boven", await place());

// Panelen: een verborgen paneel van de rand halen, naar de andere kant slepen, verbergen.
const sides = () => p.evaluate(() => { const l = JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}"); return { left: l.left ?? [], right: l.right ?? [] }; });
await p.locator(".prail button", { hasText: /inspector/i }).click();
await p.waitForTimeout(400);
const ov = p.locator('[data-layov="inspector"]');
ok((await ov.count()) === 1 && (await sides()).left.includes("inspector"), "klik op de rand haalt de inspector terug", JSON.stringify(await sides()));
const o = await ov.boundingBox();
await p.mouse.move(o.x + o.width / 2, o.y + 60);
await p.mouse.down();
await p.mouse.move(vp.width / 2 + 100, o.y + 80, { steps: 6 });
await p.mouse.move(vp.width - 20, o.y + 80, { steps: 8 });
await p.mouse.up();
await p.waitForTimeout(500);
ok((await sides()).right.includes("inspector"), "de inspector naar rechts gesleept", JSON.stringify(await sides()));
await ov.locator("button").last().click();
await p.waitForTimeout(300);
ok(!(await sides()).right.includes("inspector") && (await ov.count()) === 0, "× verbergt hem");

// De echte spoorkop: Solo uit en weer aan, Phase (standaard uit) staat gedimd en gaat aan met een klik.
const layoutParts = () => p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").parts ?? {});
const head = p.locator(".workmain .lane.trk .hd.th:has([data-thp])").first();
const solo = head.locator("[data-thp=solo]");
const phase = head.locator("[data-thp=phase]");
ok(await phase.count() === 1 && (await phase.getAttribute("data-off")) !== null, "Phase staat er gedimd (uit)");
await solo.locator("> *").first().click();
await p.waitForTimeout(200);
ok((await layoutParts()).solo === false && (await solo.getAttribute("data-off")) !== null, "klik op S in de spoorkop zet Solo uit");
ok(await p.locator(".workmain .lane.trk .b.solo.on, .workmain .lane.trk .solo.on").count() === 0, "en soloot het spoor niet");
await solo.locator("> *").first().click();
await phase.locator("> *").first().click();
await p.waitForTimeout(200);
const pp = await layoutParts();
ok(pp.solo === true && pp.phase === true, "Solo weer aan, Phase aan", JSON.stringify(pp));
await phase.locator("> *").first().click();
await p.waitForTimeout(150);

// De mixer: Sends uit (gedimd zolang de stand aan is) en weer aan.
await p.evaluate(() => window.__ohmydawTest.cmd("toggleEditMix"));
await p.waitForTimeout(500);
const mixHide = () => p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").look?.mixHide ?? []);
const snd = p.locator(".mixer .strip:not(.master) > .sec.snd").first();
await snd.click();
await p.waitForTimeout(200);
ok((await mixHide()).includes("snd") && (await snd.isVisible()), "klik op Sends in een strook zet ze uit (gedimd te zien)");
await snd.click();
await p.waitForTimeout(200);
ok(!(await mixHide()).includes("snd"), "nog een klik zet ze terug");
await p.evaluate(() => window.__ohmydawTest.cmd("toggleEditMix"));
await p.waitForTimeout(400);

// Klaar: de stand gaat uit, TAP blijft weg, de studio is weer breed.
await p.locator(".czbar [data-cz-done]").click();
await p.waitForTimeout(400);
ok(!(await p.evaluate(() => document.documentElement.classList.contains("cz-mode"))), "Done zet de stand uit");
ok(await p.locator(".tools [data-tbi=tap]").count() === 0, "TAP blijft uit de balk");
ok(await p.locator(".workmain .lane.trk [data-thp]").count() === 0, "buiten de stand geen omlijnde onderdelen");
const w2 = await p.evaluate(() => document.querySelector(".studio").getBoundingClientRect().width);
ok(Math.abs(w2 - w0) < 2, "de studio is weer even breed");
// Esc sluit de stand ook.
await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: {} })));
await p.waitForTimeout(300);
await p.keyboard.press("Escape");
await p.waitForTimeout(300);
ok(!(await p.evaluate(() => document.documentElement.classList.contains("cz-mode"))), "Esc zet de stand uit");
await done(ctx, errors);
