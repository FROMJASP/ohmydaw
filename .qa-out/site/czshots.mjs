// Beelden van elk onderdeel van Customize, donker en licht (8-12-2026, ronde "rustig en eerlijk").
// OUT=<map> node .qa-out/site/czshots.mjs   (E2E_BASE zoals de e2e-tests; standaard de statische build op 4097)
import { newProject, open } from "../../tests/e2e/lib.mjs";
const OUT = process.env.OUT ?? ".qa-out/designs/customize-6/na";
const { ctx, p } = await open({ width: 1600, height: 1000 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
await newProject(p);
const win = p.locator(".czwin");
await p.evaluate(() => window.__ohmydawTest.cmd("customizeLayout"));
await p.waitForTimeout(400);
const shots = [["workspace"], ["layout"], ["toolbar"], ["headers", "edit"], ["headers", "mixer"], ["mouse"], ["keys"], ["theme"], ["prefs"]];
for (const mode of ["dark", "light"]) {
  await win.locator('[data-cz="theme"]').click();
  await win.locator(".thm-row", { hasText: mode === "dark" ? "OhMyDAW Dark" : "OhMyDAW Light" }).first().click();
  await p.waitForTimeout(400);
  for (const [sec, tab] of shots) {
    await win.locator(`[data-cz="${sec}"]`).click();
    if (tab) await win.locator(`[data-tracks-tab="${tab}"]`).click();
    await p.mouse.move(5, 5);
    await p.waitForTimeout(350);
    await p.screenshot({ path: `${OUT}/${mode}-${sec}${tab ? "-" + tab : ""}.png` });
  }
}
await win.locator('[data-cz="theme"]').click();
await win.locator(".thm-row", { hasText: "OhMyDAW Dark" }).first().click();
await ctx.close();
console.log("klaar", OUT);
