// Gain reduction van de multiband-compressor live uit de motor (docs/multiband.md, engine/src/fxmeter.rs), met een
// nagebootste app: het venster volgt de insert-id via engine_fx_meter, toont per band het getal en een balkje, en zakt
// rustig terug als de motor niets meer schrijft. Sluiten meldt zich af (lege lijst). Zonder app: niets gevraagd.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 950 });
await ctx.addInitScript(appInit);
await newProject(p);
const settle = (ms = 400) => p.waitForTimeout(ms);

await p.locator(".views.seg .b", { hasText: "Mix" }).first().click();
await settle(600);
await p.locator(".mixer .strip.master .slot.fx.add").first().click();
await p.locator(".ctxmenu button", { hasText: /^Multiband/ }).first().click();
await settle(700);
const win = p.locator(".fxwin.mbwin");
ok((await win.count()) === 1, "het venster gaat open");
ok((await win.locator(".mbgr").count()) === 3, "een meter per band");

await p.evaluate(() => (window.__fxMeter = [6, 2.25, 0, 0]));
await settle(500);
const txt = (b) => win.locator(`.mbgr[data-gr="${b}"] .num`).textContent();
ok((await txt(1)) === "-6.0" && (await txt(2)) === "-2.3" && (await txt(3)) === "0.0", "getallen uit de motor", `${await txt(1)} ${await txt(2)} ${await txt(3)}`);
const g1 = await win.locator('.mbgr[data-gr="1"]').evaluate((el) => Number(el.style.getPropertyValue("--g")));
ok(Math.abs(g1 - 6 / 24) < 0.01, "balkje op de juiste lengte", String(g1));
const ids = await p.evaluate(() => window.__fxMeterState?.ids ?? []);
ok(ids.length === 1 && ids[0].length > 0, "volgt de insert-id", JSON.stringify(ids));
const calls = await p.evaluate(() => window.__calls.filter((c) => c === "engine_fx_meter").length);
ok(calls > 5, "één lus, ongeveer 30 per seconde", String(calls));

// De motor schrijft niets meer (stilstand): rustig terug naar nul.
await p.evaluate(() => (window.__fxMeter = null));
await settle(150);
const mid = Number((await txt(1)).replace("-", ""));
ok(mid > 0 && mid < 6, "zakt terug", String(mid));
await settle(1500);
ok((await txt(1)) === "0.0", "na anderhalve seconde op nul", await txt(1));

// Venster dicht: afgemeld.
await p.keyboard.press("Escape");
await settle(500);
ok((await win.count()) === 0, "venster dicht");
ok((await p.evaluate(() => window.__fxMeterState?.ids ?? [])).length === 0, "afgemeld bij de motor");

await done(ctx, errors);
