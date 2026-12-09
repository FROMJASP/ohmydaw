// De Customize-stand (9-12-2026, Jasper: "het moet niet in een scherm zijn maar het moet gewoon een soort mode zijn ...
// dan kan je ook gelijk echt ervaren wat de impact van iets is"). Customize zit vast aan de rechterkant, de studio
// schuift opzij, en de echte balk is aan te passen: klik zet aan of uit, slepen verplaatst een blok.
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open();
await newProject(p);
const hidden = () => p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").toolbar?.hide ?? []);
const zones = () => p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").toolbar?.zones ?? null);
const tempo = () => p.evaluate(() => document.querySelector(".tempobox")?.textContent?.match(/\d+(\.\d+)?/)?.[0]);

const w0 = await p.evaluate(() => document.querySelector(".studio").getBoundingClientRect().width);
await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: "toolbar" } })));
await p.waitForTimeout(400);
ok(await p.evaluate(() => document.documentElement.classList.contains("cz-mode")), "Customize zet de stand aan");
const w1 = await p.evaluate(() => document.querySelector(".studio").getBoundingClientRect().width);
const panel = await p.locator(".czwin.docked").boundingBox();
ok(w1 < w0 && panel && Math.abs(panel.x - w1) < 2, "de studio schuift opzij voor het paneel", `${w0} > ${w1}, paneel op ${panel?.x}`);
ok(await p.locator(".tools.cz-live").count() === 1, "de echte balk is aan te passen");
ok(await p.locator(".czwin .tbc-box").isHidden(), "geen nagebootste balk meer in het paneel");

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

// Klaar: de stand gaat uit, TAP blijft weg, de studio is weer breed.
await p.locator(".czwin [data-cz-done]").click();
await p.waitForTimeout(400);
ok(!(await p.evaluate(() => document.documentElement.classList.contains("cz-mode"))), "Done zet de stand uit");
ok(await p.locator(".tools [data-tbi=tap]").count() === 0, "TAP blijft uit de balk");
const w2 = await p.evaluate(() => document.querySelector(".studio").getBoundingClientRect().width);
ok(Math.abs(w2 - w0) < 2, "de studio is weer even breed");
// Esc sluit de stand ook.
await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: "theme" } })));
await p.waitForTimeout(300);
await p.keyboard.press("Escape");
await p.waitForTimeout(300);
ok(!(await p.evaluate(() => document.documentElement.classList.contains("cz-mode"))), "Esc zet de stand uit");
await done(ctx, errors);
