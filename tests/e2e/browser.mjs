// De browser (5-12-2026): Clips staat alleen nog in de browser (de hele lijst: hernoemen, stukken, Capture),
// favorieten met zeven gekleurde labels (rechtsklik of 1 tot 7, een eigen plek per label, hernoemen), en een
// samplemap gaat weg via rechtsklik > Remove from Browser met een melding plus Undo (geen kruisje meer).
import { mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENGINE, appInit, done, importWav, newProject, ok, open, wav } from "./lib.mjs";

// In WebKit als de bevroren app (WKWebView): samplemappen op schijf via samples_*. APP=0/1 kiest zelf.
const APP = process.env.APP ? process.env.APP === "1" : ENGINE === "webkit";

const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
if (APP) {
  await ctx.addInitScript(appInit);
  await p.goto(url, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
}
await importWav(p);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);

ok((await p.locator(".dtab button", { hasText: "CLIPS" }).count()) === 0, "geen tab CLIPS meer in het zijpaneel");
await cmd("toggleBrowser");
await p.waitForTimeout(300);
await p.locator('.brw .pl[data-place="clips"]').click();
await p.waitForTimeout(300);
const row = p.locator(".brw .clipslist .clrow").first();
ok((await p.locator(".brw .clipslist .clrow").count()) === 1, "Clips in de browser toont de take");
ok((await p.locator(".brw .clipslist .clmode button").count()) === 2, "stand bestanden en stukken");
ok((await p.locator(".brw .clipslist .clq").count()) === 0, "geen tweede zoekveld (de browser zoekt)");

// Hernoemen met dubbelklik op de naam.
await row.locator(".clname").dblclick();
await p.locator(".brw .clipslist input.clname").fill("Bass DI");
await p.keyboard.press("Enter");
await p.waitForTimeout(300);
ok((await row.locator(".clname").textContent()) === "Bass DI", "hernoemen in de browser");

// Label via rechtsklik.
await row.click({ button: "right" });
await p.locator(".ctxmenu .lblpick button").first().click();
await p.keyboard.press("Escape");
await p.waitForTimeout(300);
ok((await row.locator(".lbldots i").count()) === 1, "label 1 staat op de clip");
ok((await p.locator('.brw .pl[data-place="col:1"]').count()) === 1, "label 1 heeft een eigen plek");

// Label via de toets 2 op de gekozen clip.
await row.click();
await p.keyboard.press("2");
await p.waitForTimeout(300);
ok((await row.locator(".lbldots i").count()) === 2, "toets 2 zet label 2 erbij");
await p.keyboard.press("2");
await p.waitForTimeout(300);
ok((await row.locator(".lbldots i").count()) === 1, "nog eens 2 haalt hem weg");

// Een effect een label geven en de plek openen.
await p.locator('.brw .pl[data-place="effects"]').click();
await p.locator(".brw .br.device").first().click({ button: "right" });
await p.locator(".ctxmenu .lblpick button").nth(2).click();
await p.keyboard.press("Escape");
await p.locator('.brw .pl[data-place="col:3"]').click();
await p.waitForTimeout(300);
ok((await p.locator(".brw .blist .br.device").count()) === 1, "plek van label 3 toont het effect");
await p.locator('.brw .pl[data-place="col:1"]').click();
await p.waitForTimeout(300);
ok((await p.locator(".brw .blist .br.bclip", { hasText: "Bass DI" }).count()) === 1, "plek van label 1 toont de clip");
// En hij staat ook echt in de lijst (Jasper, 9-12-2026: de rij hing als chipje in de kop, want `.clip` is een region).
const inList = await p.evaluate(() => {
  const r = document.querySelector(".brw .blist .br.bclip")?.getBoundingClientRect();
  const l = document.querySelector(".brw .blist")?.getBoundingClientRect();
  return !!r && !!l && r.top >= l.top && r.bottom <= l.bottom && r.left >= l.left;
});
ok(inList, "de clip staat in de lijst, niet in de kop");
// Alle zeven collecties staan er, onder een kopje, met de categorieën en Places eronder.
ok((await p.locator('.brw .pl[data-place^="col:"]').count()) === 7, "zeven collecties");
ok((await p.locator(".brw .places .plh").allTextContents()).join(",") === "Collections,Categories,Places", "kopjes in de plekkenlijst");
// De speler staat er op elke plek, even hoog.
const heights = [];
for (const pl of ["clips", "instruments", "col:1"]) {
  await p.locator(`.brw .pl[data-place="${pl}"]`).click();
  await p.waitForTimeout(200);
  heights.push(Math.round((await p.locator(".brw .bprev").boundingBox())?.height ?? 0));
}
ok(heights.every((h) => h > 40 && h === heights[0]), "speler overal even hoog", heights.join(","));
// Het zoekveld staat in de kop van het paneel.
ok((await p.locator('[data-panel="browser"] .ph.bph .bq input').count()) === 1, "zoekveld in de kop");

// Label hernoemen via rechtsklik op de plek.
await p.locator('.brw .pl[data-place="col:1"]').click({ button: "right" });
await p.locator(".ctxmenu").getByText("Rename label").click();
await p.locator(".asktext").fill("Keepers");
await p.keyboard.press("Enter");
await p.waitForTimeout(300);
ok((await p.locator('.brw .pl[data-place="col:1"]').textContent()).includes("Keepers"), "label hernoemd");

// Een samplemap in de app (op schijf): + kiest hem, rechtsklik Show in Finder, Remove from Browser met Undo.
if (APP) {
  await p.locator(".brw .pl.add").click();
  await p.waitForTimeout(800);
  const roots = () => p.locator('.brw .pl[data-place^="root:"]').count();
  ok((await roots()) === 1, "app: map toegevoegd");
  await p.locator('.brw .pl[data-place^="root:"]').click();
  await p.waitForTimeout(600);
  ok((await p.locator(".brw .blist", { hasText: "Kick.wav" }).count()) === 1, "app: de map toont Kick.wav");
  await p.locator('.brw .pl[data-place^="root:"]').click({ button: "right" });
  await p.locator(".ctxmenu").getByText(/Show in (Finder|Explorer)/).click();
  await p.waitForTimeout(200);
  ok((await p.evaluate(() => window.__samples.revealed)) === "/Samples", "app: Show in Finder");
  await p.locator('.brw .pl[data-place^="root:"]').click({ button: "right" });
  await p.locator(".ctxmenu").getByText("Remove from Browser").click();
  await p.waitForTimeout(300);
  ok((await roots()) === 0, "app: map weg uit de browser");
  await p.locator(".toast", { hasText: "removed from Browser" }).getByRole("button", { name: "Undo" }).click();
  await p.waitForTimeout(500);
  ok((await roots()) === 1, "app: Undo zet de map terug");
}

// Een samplemap (gewoon mapvenster): geen kruisje, rechtsklik weghalen met Undo.
if (ENGINE === "chromium" && !APP) {
  const dir = mkdtempSync(join(tmpdir(), "smp-"));
  copyFileSync(wav(1), join(dir, "Kick.wav"));
  await p.locator(".brw input[type=file]").setInputFiles(dir);
  await p.waitForTimeout(500);
  const roots = () => p.locator('.brw .pl[data-place^="root:"]').count();
  ok((await roots()) === 1, "map toegevoegd");
  ok((await p.locator(".brw .pl .pdel").count()) === 0, "geen kruisje bij de map");
  await p.locator('.brw .pl[data-place^="root:"]').click({ button: "right" });
  ok((await p.locator(".ctxmenu").getByText("Rescan").count()) === 1, "menu heeft Rescan");
  await p.locator(".ctxmenu").getByText("Remove from Browser").click();
  await p.waitForTimeout(300);
  ok((await roots()) === 0, "map weg uit de browser");
  const toast = p.locator(".toast", { hasText: "removed from Browser" });
  ok((await toast.count()) === 1, "melding met Undo");
  await toast.getByRole("button", { name: "Undo" }).click();
  await p.waitForTimeout(400);
  ok((await roots()) === 1, "Undo zet de map terug");
}

await done(ctx, errors);
