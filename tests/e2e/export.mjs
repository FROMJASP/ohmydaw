// Het exportvenster (docs/export.md): het overzicht met het gebied, slepen (nieuw gebied wordt de selectie van het
// project), spatie speelt het gebied en stopt weer, Enter in een getalveld zet het getal (exporteert niet), de echte
// bestandsnaam staat eronder, een preset kiest zijn doel, Esc sluit. In WebKit met de bevroren app.
import { ENGINE, appInit, done, importWav, newProject, ok, open } from "./lib.mjs";

const APP = process.env.APP ? process.env.APP === "1" : ENGINE === "webkit";
const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
if (APP) {
  await ctx.addInitScript(appInit);
  await p.goto(url, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
}
// Stems op een project zonder geluid (geen stems, Mix en Click niet mee): geen bestand om te tonen. Tot 0.241
// las de naamregel dan `undefined.length` en viel de studio om (client_errors 29, 0.233.0 op Windows).
await p.evaluate(() => window.__ohmydawTest.cmd("bounce"));
await p.locator(".xwin").waitFor({ timeout: 5000 });
await p.locator(".xgoal", { hasText: "Stems" }).click();
await p.waitForTimeout(300);
// Alleen in een map wordt er niet gezipt (Downloads zipt altijd): in de app een gekozen map.
if (APP) await p.locator(".xseg button", { hasText: "Other folder" }).click();
await p.waitForTimeout(400);
ok((await p.locator(".xwin [data-testid=export-path]").count()) === 1, "Stems zonder sporen: het venster blijft staan");
ok((await p.locator(".xgo:disabled").count()) === 1, "Stems zonder sporen: exporteren kan niet");
await p.locator(".xgoal", { hasText: "Mix" }).first().click();
await p.keyboard.press("Escape");
await p.locator(".xwin").waitFor({ state: "detached", timeout: 3000 });
await importWav(p);
await p.evaluate(() => window.__ohmydawTest.cmd("bounce"));
await p.locator(".xwin").waitFor({ timeout: 5000 });
await p.waitForTimeout(400);
ok((await p.locator("[data-testid=export-overview]").count()) === 1, "overzicht");
ok(/\.wav$/.test((await p.locator("[data-testid=export-files]").innerText()).trim()), "echte bestandsnaam", await p.locator("[data-testid=export-files]").innerText());

// Een nieuw gebied slepen in de sporen.
const box = await p.locator("[data-testid=export-overview]").boundingBox();
const w0 = (await p.locator("[data-testid=export-area]").boundingBox()).width;
await p.mouse.move(box.x + box.width * 0.2, box.y + 90);
await p.mouse.down();
await p.mouse.move(box.x + box.width * 0.35, box.y + 90, { steps: 5 });
await p.mouse.move(box.x + box.width * 0.5, box.y + 90, { steps: 5 });
await p.mouse.up();
await p.waitForTimeout(400);
const w1 = (await p.locator("[data-testid=export-area]").boundingBox()).width;
ok(w1 < w0 - 50, "slepen maakt een nieuw gebied", `${w0} -> ${w1}`);
ok((await p.locator(".xline .xseg button.on", { hasText: /^Selection$/ }).count()) === 1, "het gebied is de selectie van het project");

// Spatie speelt, nog een keer stopt (in de app speelt de motor niet: dan alleen geen fout).
await p.locator(".xgoal.on").focus();
await p.keyboard.press("Space");
await p.waitForTimeout(700);
const played = (await p.locator(".xplay.on").count()) >= 1;
if (!APP) ok(played, "spatie speelt het gebied");
await p.keyboard.press("Space");
await p.waitForTimeout(500);
if (!APP) ok((await p.locator("button.xplay[aria-label='Play range']").count()) === 1, "spatie stopt weer");

// Enter in een getalveld zet het getal en exporteert niet.
const num = p.locator(".xline", { hasText: "Tail" }).locator(".numbox input").first();
await num.fill("1");
await num.press("Enter");
await p.waitForTimeout(300);
ok((await num.inputValue()) === "1", "Enter zet het getal", await num.inputValue());
ok((await p.locator(".xfoot .xbar, .xmeas").count()) === 0, "Enter in een getalveld exporteert niet");
await num.fill("0");
await num.press("Enter");

// Een preset kiest zijn doel.
await p.locator(".xpre button").click();
await p.locator(".ctxmenu button", { hasText: "Podcast (-16 LUFS mono)" }).click();
ok((await p.locator(".xgoal.on b").innerText()) === "Master", "preset kiest Master");
ok((await p.locator(".xr .xseg button.on", { hasText: /^Mono$/ }).count()) === 1, "preset zet mono");

// Esc sluit.
await p.keyboard.press("Escape");
await p.waitForTimeout(200);
ok((await p.locator(".xwin").count()) === 0, "Esc sluit");
await done(ctx, errors);
