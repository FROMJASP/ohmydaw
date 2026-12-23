// Het venster Keys (KeysPanel.tsx, 23-12-2026, Jasper: "mega overweldigend"): categorieën, zoeken, een toets zetten,
// vervangen en weghalen, en sets beheren.
import { readFileSync } from "node:fs";
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1300, height: 800 });
await newProject(p);
await p.waitForTimeout(500);
await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: "keys" } })));
const k = p.locator(".keys2");
await k.waitFor();
const row = (c) => k.locator(`[data-key-row="${c}"]`);
const keys = (c) => p.evaluate((c) => { const h = JSON.parse(localStorage.getItem("makemusic-hotkeys-v1") ?? "null"); return h?.sets.find((x) => x.id === h.active)?.bindings[c] ?? null; }, c);

// Elke categorie, en alle commando's samen precies een keer.
const cats = await k.locator(".k-nav [data-cat]").evaluateAll((e) => e.map((x) => x.dataset.cat));
const seen = [];
for (const c of cats.slice(0, 8)) {
  await k.locator(`[data-cat="${c}"]`).click();
  if (c === "navigate") await k.locator(".fold").click();
  const r = await k.locator("[data-key-row]").evaluateAll((e) => e.map((x) => x.dataset.keyRow));
  ok(r.length > 4 && r.length <= 30, `${c}: een korte lijst`, r.length);
  const cut = await k.locator("[data-key-row] .nm").evaluateAll((e) => e.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent));
  ok(!cut.length, `${c}: geen afgekapte namen`, cut.join(", "));
  seen.push(...r);
}
const src = readFileSync(new URL("../../src/lib/hotkeys.ts", import.meta.url), "utf8");
const all = [...src.slice(0, src.indexOf("] as const")).matchAll(/\{ id: "(\w+)"/g)].map((m) => m[1]);
ok(seen.length === all.length && new Set(seen).size === all.length, "elk commando staat op precies één plek", `${seen.length} van ${all.length}`);
for (const [c, sel] of [["midimap", ".midimaps"], ["radial", ".radset"], ["scripts", ".scripts"]]) {
  await k.locator(`[data-cat="${c}"]`).click();
  ok(await k.locator(sel).isVisible(), `${c} heeft een eigen pagina`);
}

// Zoeken op naam, over alle categorieën, en op een toets.
const search = k.locator(".k-search input");
await search.fill("split");
ok(await row("split").isVisible() && (await k.locator("[data-key-row]").count()) < 6, "zoeken op naam");
await search.fill(await p.evaluate(() => (/Mac/.test(navigator.platform) ? "cmd+l" : "ctrl+l")));
ok(await row("loopSelection").isVisible(), "zoeken op een toets");
await search.fill("qqqq");
ok((await k.locator("[data-key-row]").count()) === 0, "niets gevonden");
await search.press("Escape");
ok((await search.inputValue()) === "" && await k.isVisible(), "Esc wist eerst het zoeken");

// Een toets erbij, een ervan vervangen, weghalen.
await k.locator('[data-cat="playback"]').click();
const add = async (c, key) => { await row(c).hover(); await row(c).locator(".key.add").click(); await p.keyboard.press(key); await p.waitForTimeout(150); };
await add("stop", "F7");
await add("stop", "F8");
ok(JSON.stringify(await keys("stop")) === '["F7","F8"]', "twee toetsen op Stop", JSON.stringify(await keys("stop")));
await row("stop").locator(".chip .key").first().click();
await p.keyboard.press("F9");
await p.waitForTimeout(150);
ok(JSON.stringify([...(await keys("stop"))].sort()) === '["F8","F9"]', "een klik op een toets vervangt alleen die toets", JSON.stringify(await keys("stop")));
await row("stop").hover();
await row("stop").locator(".x").first().click();
await p.waitForTimeout(100);
ok((await keys("stop")).length === 1, "× haalt een toets weg");

// Een set zoals een andere DAW.
await k.locator(".k-more").click();
await p.locator(".ctxmenu").getByText("New set like Pro Tools", { exact: true }).click();
await p.waitForTimeout(150);
ok(/Pro Tools/.test(await k.locator(".k-set").innerText()), "nieuwe set zoals Pro Tools is gekozen");
await done(ctx, errors);
