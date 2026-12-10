// Edit | Mix | Session (6-12-2026, Jasper: "Moet session niet precies naast editmix staan samen in 1 ding?"): Session is
// de derde knop in hetzelfde vak als Edit en Mix en een volwaardige weergave op hun plek, geen zwevend venster. Klik, het
// commando sessionView (wisselt terug naar de vorige weergave) en het rechtsklikmenu. Customize > Toolbar zet Session aan
// en uit, Voice-over verbergt hem, een oude indeling met het losse blok `session` wordt netjes omgezet. Bevroren app.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1440, height: 900 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
// Een indeling van 0.231.0 tot 0.234.0: Session als eigen blok achter Edit | Mix.
await ctx.addInitScript(() => {
  if (sessionStorage.getItem("old-layout")) return;
  sessionStorage.setItem("old-layout", "1");
  const raw = localStorage.getItem("ohmydaw-layout");
  const l = raw ? JSON.parse(raw) : { v: 1 };
  l.toolbar = { ...(l.toolbar ?? {}), place: "top", hide: [], zones: { left: ["views", "session", "grid", "tempo", "link"], mid: ["transport", "lowLatency"], right: ["countIn", "preRoll", "tuner", "remote"] } };
  localStorage.setItem("ohmydaw-layout", JSON.stringify(l));
});
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(1500);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const seg = p.locator(".tools:not(.tbc-demo) .views.intools");
const btn = seg.locator(".sessbtn");
const view = p.locator(".sessview");

ok((await p.locator(".tools:not(.tbc-demo) .sessbtn").count()) === 1, "Session staat één keer in de balk (oude indeling omgezet)");
ok((await btn.count()) === 1, "in hetzelfde vak als Edit en Mix");
ok(JSON.stringify(await seg.locator("button").allInnerTexts()) === JSON.stringify(["Edit", "Mix", "Session"]), "Edit | Mix | Session", JSON.stringify(await seg.locator("button").allInnerTexts()));
ok(!(await btn.evaluate((e) => e.classList.contains("on"))), "uit in Edit");

await btn.click();
await p.waitForTimeout(400);
ok((await view.count()) === 1, "klik toont de Session View");
ok((await p.locator(".sesswin").count()) === 0, "geen zwevend venster meer");
ok((await p.locator(".lane.trk").count()) === 0, "op de plek van Edit");
ok(await btn.evaluate((e) => e.classList.contains("on")), "Session licht op");
ok(!(await seg.locator("button", { hasText: "Edit" }).evaluate((e) => e.classList.contains("on"))), "Edit niet meer");
const vb = await view.boundingBox();
ok(vb && vb.width > 1000 && vb.height > 500, "vult het werkgebied", JSON.stringify(vb));

// Het commando wisselt terug naar de vorige weergave (zoals Tab in Live), ook vanuit de Mix.
await cmd("sessionView");
await p.waitForTimeout(300);
ok((await view.count()) === 0 && (await p.locator(".lane.trk").count()) > 0, "sessionView gaat terug naar Edit");
await cmd("showMix");
await p.waitForTimeout(300);
await cmd("sessionView");
await p.waitForTimeout(300);
ok((await view.count()) === 1, "vanuit de Mix naar Session");
await cmd("sessionView");
await p.waitForTimeout(300);
ok((await p.locator(".main.mixmain:not(.sessmain)").count()) === 1, "en terug naar de Mix");

// Rechtsklik op het vak: Session staat in het menu.
await seg.click({ button: "right" });
await p.waitForTimeout(200);
await p.locator(".ctxmenu").getByText("Session", { exact: true }).click();
await p.waitForTimeout(300);
ok((await view.count()) === 1, "rechtsklikmenu kiest Session");
// Herladen houdt de weergave.
await p.waitForTimeout(900);
await p.reload({ waitUntil: "networkidle" });
await p.waitForTimeout(1500);
ok((await view.count()) === 1, "na herladen nog Session");
await seg.locator("button", { hasText: "Edit" }).click();
await p.waitForTimeout(300);

// Customize-stand (ronde 5): een klik op Session in de echte balk zet hem uit (gedimd zolang Customize open is) en weer aan.
await cmd("customizeLayout");
const cz = p.locator(".czwin");
await cz.locator('[data-cz="toolbar"]').click();
await p.waitForTimeout(200);
const real = p.locator(".tools [data-tbi=session]");
ok((await real.count()) === 1, "Customize: Session staat in de echte balk");
await real.click();
await p.waitForTimeout(200);
ok((await real.getAttribute("data-off")) !== null, "een klik zet hem uit");
await cz.locator("[data-cz-done]").click();
await p.waitForTimeout(300);
ok((await btn.count()) === 0, "uitzetten haalt hem uit het vak");
await cmd("customizeLayout");
await p.waitForTimeout(200);
await p.locator(".tools [data-tbi=session]").click();
await p.waitForTimeout(200);
ok((await btn.count()) === 1 && (await p.locator(".tools [data-tbi=session]").getAttribute("data-off")) === null, "en weer aan");

// Voice-over verbergt hem, Default zet hem terug.
// De workspace staat bovenin Customize (10-12-2026).
const wsPick = async (name) => {
  await cz.locator(".cz-wsbar .osel.cz-wssel").click();
  await p.locator(".selmenu [role=option]", { hasText: name }).first().click();
};
await wsPick("Voice-over");
await p.waitForTimeout(400);
// In de Customize-stand blijft een verborgen knop gedimd staan (data-off).
const hiddenNow = async () => (await btn.count()) === 0 || (await btn.getAttribute("data-off")) !== null;
ok(await hiddenNow(), "Voice-over: geen Session");
await wsPick("Default");
await p.waitForTimeout(400);
ok(!(await hiddenNow()), "Default: Session terug");
await p.keyboard.press("Escape");
await done(ctx, errors);
