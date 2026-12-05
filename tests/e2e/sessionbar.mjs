// Session in de gereedschapsbalk (5-12-2026, Jasper: "moet die niet als knop in je toolbar net als bijv mix window?"):
// een knop direct naast Edit | Mix, licht op zolang de Session View open is, klik en de sneltoets wisselen, in Edit en
// Mix. Customize > Toolbar zet hem aan en uit, Voice-over verbergt hem. In de bevroren app (WKWebView-achtig).
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1440, height: 900 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(1500);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const btn = p.locator(".tools:not(.tbc-demo) .sessbtn");
const win = p.locator(".sesswin");

ok((await btn.count()) === 1, "Session staat in de balk");
ok((await btn.innerText()) === "Session", "met de naam Session", await btn.innerText());
const next = await p.evaluate(() => document.querySelector(".tools:not(.tbc-demo) .views.intools")?.nextElementSibling?.classList.contains("sessbtn"));
ok(next === true, "direct naast Edit | Mix");
const h = await btn.evaluate((e) => e.getBoundingClientRect().height);
const hv = await p.locator(".tools:not(.tbc-demo) .views.intools").evaluate((e) => e.getBoundingClientRect().height);
ok(Math.abs(h - hv) < 1, "even hoog als Edit en Mix", `${h} / ${hv}`);
ok(!(await btn.evaluate((e) => e.classList.contains("on"))), "uit zolang de Session View dicht is");

const bgOff = await btn.evaluate((e) => getComputedStyle(e).backgroundImage);
await btn.click();
await p.waitForTimeout(300);
ok((await win.count()) === 1, "klik opent de Session View");
ok(await btn.evaluate((e) => e.classList.contains("on")), "de knop licht op");
const bgOn = await btn.evaluate((e) => getComputedStyle(e).backgroundImage);
ok(bgOn !== bgOff, "aan heeft een ander vlak", `${bgOff} -> ${bgOn}`);
await btn.click();
await p.waitForTimeout(300);
ok((await win.count()) === 0 && !(await btn.evaluate((e) => e.classList.contains("on"))), "nog een klik sluit hem");

// Het commando (sneltoets, menu) en de sluitknop van het venster: de knop volgt.
await cmd("sessionView");
await p.waitForTimeout(300);
ok((await win.count()) === 1 && (await btn.evaluate((e) => e.classList.contains("on"))), "het commando opent en de knop volgt");
await win.locator(".wt button").click();
await p.waitForTimeout(300);
ok((await win.count()) === 0 && !(await btn.evaluate((e) => e.classList.contains("on"))), "× sluit en de knop gaat uit");

// In de Mix ook.
await cmd("showMix");
await p.waitForTimeout(400);
ok((await btn.count()) === 1, "Session staat ook in de balk van de Mix");
await btn.click();
await p.waitForTimeout(300);
ok((await win.count()) === 1, "en opent daar de Session View");
await btn.click();
await cmd("showEdit");
await p.waitForTimeout(300);

// Customize > Toolbar: uit en weer aan.
await cmd("customizeLayout");
const cz = p.locator(".czwin");
await cz.locator('[data-cz="toolbar"]').click();
await p.waitForTimeout(200);
const demo = cz.locator(".tbc-demo .sessbtn");
ok((await demo.count()) === 1, "Customize toont Session in het voorbeeld");
await demo.click();
await p.waitForTimeout(200);
ok((await btn.count()) === 0, "uitzetten haalt hem uit de balk");
await cz.locator(".tbc-demo .sessbtn").click();
await p.waitForTimeout(200);
ok((await btn.count()) === 1, "en weer aan");

// Voice-over verbergt hem, Default zet hem terug.
await cz.locator('[data-cz="workspace"]').click();
await cz.locator('[data-ws="voiceover"] .cz-pick').click();
await p.waitForTimeout(400);
ok((await btn.count()) === 0, "Voice-over: geen Session");
await cz.locator('[data-ws="default"] .cz-pick').click();
await p.waitForTimeout(400);
ok((await btn.count()) === 1, "Default: Session terug");
await p.keyboard.press("Escape");
await done(ctx, errors);
