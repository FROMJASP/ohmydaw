// Elk ingebouwd thema in de bevroren app (5-12-2026, kwaliteitsronde; ronde 5 op 6-12-2026): wisselen geeft geen
// paginafout, en alles blijft leesbaar in Edit (spoorkoppen gekozen en niet, solo, demp, scherp, meeluisteren, Count In
// aan), een menu, Mix, Session, het stemapparaat, het Remote-paneel, Export en Customize > Theme.
// Gemeten met tests/e2e/contrast.mjs (drempels met uitleg in LIMITS): tekst, iconen, randen van knoppen en
// invoervelden, aan tegen uit, gekozen tegen niet gekozen, en kleurparen die vloeken. Regions (canvas) rekent
// scripts/verify-themes.ts na met src/lib/clipColors.ts. LIST=1 toont elk probleem met zijn kleuren.
// Een probleem oplossen: bij de bron (themeClean.ts `readable`/`roleVars`, of het thema in themes.ts), nooit per element.
import { appInit, done, importWav, newProject, ok, open } from "./lib.mjs";
import { problems } from "./contrast.mjs";

const { ctx, p, errors } = await open({ width: 1440, height: 860 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(2000);
const cmd = (c) => p.evaluate((c) => window.__ohmydawTest?.cmd(c), c);
const esc = async () => { await p.keyboard.press("Escape"); await p.waitForTimeout(150); await p.keyboard.press("Escape"); await p.waitForTimeout(150); };

// Drie sporen: een region op het eerste; solo, demp, scherp en meeluisteren aan; het eerste gekozen.
await importWav(p);
for (let i = 0; i < 2; i++) { await cmd("newMono"); await p.waitForTimeout(300); }
const ids = await p.evaluate(() => [...new Set([...document.querySelectorAll(".lane.trk[data-track]:not(.special)")].map((e) => e.getAttribute("data-track")))]);
const btn = async (i, cls) => { const b = p.locator(`.lane.trk[data-track="${ids[i]}"] .hd .b.${cls}`).first(); if (await b.count()) await b.click().catch(() => {}); };
await btn(0, "solo"); await btn(1, "mute"); await btn(2, "rec"); await btn(2, "mon");
await p.locator(".lane.trk[data-track]:not(.special) .hd .nm").first().click();
await cmd("countIn");

await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
await p.locator(".czwin[data-section=theme]").waitFor();
const themes = await p.locator(".czwin .thm-row[data-theme]").evaluateAll((els) => els.map((e) => e.getAttribute("data-theme")));
await esc();
ok(themes.length >= 10, "ingebouwde thema's", String(themes.length));

const SCENES = [
  ["Edit", async () => {}, null, async () => {}],
  ["menu", () => p.locator(`.lane.trk[data-track="${ids[0]}"] .hd`).first().click({ button: "right", position: { x: 150, y: 20 } }), ".ctxmenu", esc],
  ["stemapparaat", () => p.locator(".tools .tnblock").first().click(), null, esc],
  ["Remote", () => p.locator(".tools .rmbtn").first().click(), null, esc],
  ["Mix", () => cmd("showMix"), null, () => cmd("showEdit")],
  ["Session", () => cmd("sessionView"), null, () => cmd("showEdit")],
  ["Export", () => cmd("bounce"), ".xwin", esc],
  ["Theme", () => p.evaluate(() => window.dispatchEvent(new Event("studio:theme"))), ".czwin", esc],
];

// THEMES=a,b: alleen die thema's (om een reparatie snel na te lopen).
for (const id of themes.filter((t) => !process.env.THEMES || process.env.THEMES.split(",").includes(t))) {
  await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
  await p.locator(".czwin[data-section=theme]").waitFor();
  await p.locator(`.czwin .thm-row[data-theme="${id}"]`).click();
  await p.waitForTimeout(200);
  await esc();
  const before = errors.length;
  const all = [];
  for (const [scene, go, root, back] of SCENES) {
    await go();
    await p.waitForTimeout(400);
    for (const x of await problems(p, root ?? ".studio")) all.push({ ...x, scene });
    await back();
    await p.waitForTimeout(200);
  }
  const uniq = [...new Map(all.map((x) => [`${x.kind}|${x.el}|${x.what}`, x])).values()];
  ok(errors.length === before, `${id}: geen paginafout`);
  for (const kind of ["text", "icon", "edge", "onoff", "select", "clash"]) {
    const bad = uniq.filter((x) => x.kind === kind).sort((a, b) => a.value - b.value);
    ok(bad.length === 0, `${id}: ${kind}`, bad.slice(0, 6).map((x) => `${x.scene} ${x.el} "${x.what}" ${x.value}<${x.need} (${x.fg} op ${x.bg})`).join(", "));
  }
  if (process.env.LIST) for (const x of uniq) console.log("   ", x.scene, x.kind, x.el, JSON.stringify(x.what), x.value, x.fg, x.bg);
}
await done(ctx, errors);
