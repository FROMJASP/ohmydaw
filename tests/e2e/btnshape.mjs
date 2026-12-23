// Button shape (Look.buttons) is te zien in elke stijl van de spoorkop (23-12-2026: de koppen van ronde 6 zetten hun eigen
// ronding en die won, dus Square, Round en Pill gaven hetzelfde). SHOT=<map> maakt per stijl een beeld.
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1300, height: 700 });
await newProject(p);
await p.waitForTimeout(600);
const T = ".workmain .lane.trk[data-track]:not(.special)";
const h = await p.locator(`${T} > .hd`).first().boundingBox();
await p.mouse.move(h.x + 90, h.y + h.height - 2);
await p.mouse.down();
await p.mouse.move(h.x + 90, h.y + 110, { steps: 5 });
await p.mouse.up();
for (const c of ["rec", "solo"]) await p.locator(`${T} .th-btns .b.${c}`).first().click();
const shape = (sel) => p.evaluate((s) => {
  const b = document.querySelector(s), r = b.getBoundingClientRect(), row = b.closest(".th-btns, .row");
  const radius = Math.min(parseFloat(getComputedStyle(b).borderTopLeftRadius), r.height / 2);
  return { w: Math.round(r.width), h: Math.round(r.height), full: radius >= r.height / 2 - 0.6, clipped: row.scrollWidth > row.clientWidth + 1 };
}, sel);
for (const name of ["OhMyDAW Dark", "Classic Pro Dark", "Aluminium", "Session Grey", "Modular Dark", "Console Dark", "Workshop Dark", "Slate Dark", "Pattern Dark"]) {
  await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
  await p.locator(".thm-row", { hasText: name }).first().click();
  await p.waitForTimeout(150);
  await p.keyboard.press("Escape");
  const got = {};
  for (const v of ["square", "round", "pill"]) {
    // Via de keuze zelf: Customize, kaartje van de spoorkop.
    await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: "header" } })));
    await p.locator(`.czwin [data-setting="look.buttons"] [data-v="${v}"]`).click();
    await p.keyboard.press("Escape");
    await p.keyboard.press("Escape");
    await p.mouse.move(700, 600);
    await p.waitForTimeout(200);
    got[v] = await shape(`${T} .th-btns .b.mute`);
    if (process.env.SHOT) await p.locator(`${T} > .hd`).first().screenshot({ path: `${process.env.SHOT}/shape-${name.split(" ")[0]}-${v}.png` });
  }
  const { square: s, round: r, pill: l } = got;
  ok(!s.full && r.full && l.full && r.w === r.h && l.w > r.w && !r.clipped && !l.clipped, `${name}: Square, Round en Pill zijn elk anders`, JSON.stringify(got));
}
await done(ctx, errors);
