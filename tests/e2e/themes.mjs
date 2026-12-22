// Thema's (docs/themes.md): kiezen in het venster verandert de kleuren meteen, het blijft na herladen
// (ook vóór de eerste tekening, via THEME_SCRIPT), een eigen kopie bewerken werkt live, en een licht
// thema zet het grid en de playhead op kleuren die je op een lichte tijdlijn ziet.
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open();
await newProject(p);
const bgOf = (sel) => p.evaluate((s) => getComputedStyle(document.querySelector(s)).backgroundColor, sel);
const dark = await bgOf(".studio .edit");
ok(dark === "rgb(38, 38, 40)", "OhMyDAW Dark is de oude tijdlijn", dark);

await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
await p.locator(".czwin[data-section=theme]").waitFor();
await p.locator(".thm-row", { hasText: "OhMyDAW Light" }).click();
await p.waitForTimeout(300);
const light = await bgOf(".studio .edit");
ok(light !== dark && /rgb\((2[0-9]{2}), /.test(light), "OhMyDAW Light maakt de tijdlijn licht", light);
const ph = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--playhead").trim());
ok(ph !== "#ffffff", "de playhead is niet wit op een licht thema", ph);

// Een DAW-thema neemt zijn uiterlijk mee (5-12-2026): Session Grey de spoornaam in de spoorkleur, Classic Pro Dark
// donkere knoppen met witte letters in de spoorkop, een lichtgrijze tijdlijn (rol lanes) en pastel clips, zoals gemeten in Pro Tools 2026.
await p.locator(".thm-row", { hasText: "Session Grey" }).click();
await p.waitForTimeout(300);
ok((await p.evaluate(() => document.documentElement.dataset.names)) === "color", "Session Grey: namen in de spoorkleur");
await p.locator(".thm-row", { hasText: "Classic Pro Dark" }).click();
await p.waitForTimeout(300);
ok((await p.evaluate(() => document.documentElement.dataset.names)) === "plain", "Classic Pro Dark: gewone namen");
const ptEdit = await bgOf(".studio .edit");
ok(ptEdit === "rgb(183, 183, 183)", "Classic Pro Dark: de lichtgrijze tijdlijn van Pro Tools (gemeten)", ptEdit);
ok((await p.evaluate(() => document.documentElement.dataset.clips)) === "pastel", "Classic Pro Dark: pastel clips");
const ptBtn = await p.evaluate(() => { const b = document.querySelector(".hd.th .th-btns .b.solo:not(.on)"); return b ? getComputedStyle(b).color : ""; });
ok(ptBtn === "rgb(255, 255, 255)", "Classic Pro Dark: witte letters op de donkere knoppen (gemeten)", ptBtn);
await p.locator(".thm-row", { hasText: "OhMyDAW Light" }).click();
await p.waitForTimeout(300);

// Een kopie bewerken: live te zien.
await p.getByRole("button", { name: "Edit a copy" }).click();
await p.locator(".thm-c", { hasText: "Timeline" }).locator(".thm-hex").fill("#123456");
await p.waitForTimeout(200);
ok((await bgOf(".studio .edit")) === "rgb(18, 52, 86)", "een kleur in de editor is meteen te zien");
// Uiterlijk: per keuze een attribuut op html, bewaard in de indeling (dus per workspace).
// Elke keuze op één plek: sporen en regions in hun eigen kaartje (22-12-2026), meeschuiven onder Preferences.
for (const [sec, row, btn, attr, val] of [["regions", "Clips", "Title bar", "clips", "bar"], ["timeline", "Playhead", "With head", "playhead", "head"], ["prefs", "Scrolling", "Centered", "scroll", "center"], ["header", "Density", "Compact", "density", "compact"]]) {
  await p.evaluate((x) => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: x } })), sec);
  await p.locator(`.czwin[data-section=${sec}]`).waitFor();
  await p.locator(".lk-row", { hasText: row }).getByRole("button", { name: btn, exact: true }).click();
  ok((await p.evaluate((a) => document.documentElement.dataset[a], attr)) === val, `uiterlijk ${row}: ${btn}`);
}
const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").look);
ok(saved?.clips === "bar" && saved?.playhead === "head", "het uiterlijk staat in de indeling", JSON.stringify(saved));
await p.locator(".czwin .tbwin-h b").click();
await p.keyboard.press("Escape");
await p.waitForTimeout(300);
ok(!(await p.locator(".czwin").count()), "Esc sluit het kaartje");
await p.keyboard.press("Escape");
await p.waitForTimeout(400);
ok(!(await p.locator(".czbar").count()), "en nog eens de stand");

// Herladen: het eigen thema staat er meteen (de CSS uit localStorage, vóór React).
await p.reload({ waitUntil: "domcontentloaded" });
const early = await p.evaluate(() => document.getElementById("omd-theme")?.textContent?.includes("#123456") ?? false);
ok(early, "na herladen staat het thema er vóór de eerste tekening");
await p.waitForTimeout(1500);
ok((await bgOf(".studio .edit")) === "rgb(18, 52, 86)", "na herladen het eigen thema");
const own = await p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-themes") ?? "[]").length);
ok(own === 1, "het eigen thema is bewaard", String(own));
ok((await p.evaluate(() => document.documentElement.dataset.clips)) === "bar", "na herladen hetzelfde uiterlijk");

await done(ctx, errors);
