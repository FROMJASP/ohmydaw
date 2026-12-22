// Ronde 4 van de DAW-thema's (docs/themes.md, "Ronde 4: sporen en regions"): elk DAW-thema zet met zijn uiterlijk ook
// de vorm van sporen en regions. Per thema: de attributen op html, de kleurstrook in de spoorkop (smal, breed, of een
// kolom met het spoornummer), de rasterlaag, en op het canvas de hoeken en de marge van een region.
import { open, newProject, importWav, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open();
await newProject(p);
await importWav(p);

const EXPECT = {
  "Classic Pro Dark": { head: "pro", clips: "pastel", corners: "square", title: "label", wave: "fill", inset: "gap", strip: "wide", grid: "lines" },
  "Session Grey": { head: "session", clips: "ink", corners: "square", title: "bar", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
  "Aluminium": { head: "aluminium", clips: "bright", corners: "round", title: "text", wave: "fill", inset: "gap", strip: "number", grid: "lines" },
  "Console Dark": { head: "console", clips: "solid", corners: "square", title: "text", wave: "fill", inset: "flush", strip: "wide", grid: "lines" },
  "Workshop Dark": { head: "workshop", clips: "solid", corners: "square", title: "plate", wave: "fill", inset: "flush", strip: "number", grid: "lines" },
  "Slate Dark": { head: "slate", clips: "solid", corners: "soft", title: "text", wave: "fill", inset: "gap", strip: "number", grid: "lines" },
  "Pattern Dark": { head: "pattern", clips: "bar", corners: "square", title: "bar", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
  "Modular Dark": { head: "modular", clips: "solid", corners: "soft", title: "text", wave: "fill", inset: "flush", strip: "thin", grid: "tiles" },
};
const WIDTH = { wide: 14, number: 24 }, THIN = { session: 5, pattern: 4, modular: 8 };

/** Kleur van het lane-canvas op een plek (css-pixels vanaf de linkerbovenhoek van de region), en ver rechts daarvan in de baan. */
const probe = () => p.evaluate(() => {
  const lane = document.querySelector(".lane.trk[data-track]:not(.special)");
  const cv = lane?.querySelector(".lanecv canvas");
  const clip = lane?.querySelector(".tl .clip.rg");
  if (!cv || !clip) return null;
  const c = cv.getBoundingClientRect(), r = clip.getBoundingClientRect(), tl = lane.querySelector(".tl").getBoundingClientRect();
  const g = cv.getContext("2d");
  const sx = cv.width / c.width, sy = cv.height / c.height;
  // De dekking (alfa): het canvas is doorzichtig waar geen clip is, en de kleur zelf komt zonder voorvermenigvuldiging terug.
  const at = (x, y) => g.getImageData(Math.round(x * sx), Math.round(y * sy), 1, 1).data[3];
  const x0 = r.left - c.left, y0 = tl.top - c.top;
  return { corner: at(x0 + 1, y0 + 3), top: at(x0 + r.width / 2, y0 + 0.6), lane: at(x0 + r.width + 40, y0 + tl.height / 2) };
});

for (const [name, want] of Object.entries(EXPECT)) {
  await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
  await p.locator(".czwin[data-section=theme]").waitFor();
  await p.locator(".thm-row", { hasText: name }).first().click();
  await p.waitForTimeout(250);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(500);
  const ds = await p.evaluate(() => ({ ...document.documentElement.dataset }));
  for (const [k, v] of Object.entries(want)) ok(ds[k] === v, `${name}: ${k} ${v}`, ds[k]);
  const strip = await p.evaluate(() => {
    const cb = document.querySelector(".lane.trk[data-track]:not(.special) > .hd.th > .cb");
    return cb ? { w: cb.getBoundingClientRect().width, n: getComputedStyle(cb, "::after").content } : null;
  });
  ok(strip && Math.abs(strip.w - (WIDTH[want.strip] ?? THIN[want.head])) < 0.6, `${name}: kleurstrook ${want.strip}`, JSON.stringify(strip));
  if (want.strip === "number") ok(/counter/.test(strip?.n ?? ""), `${name}: het spoornummer in de strook`, strip?.n);
  else ok(!strip || strip.n === "none" || strip.n === "normal", `${name}: geen nummer`, strip?.n);
  const tile = await p.evaluate(() => getComputedStyle(document.querySelector(".studio")).getPropertyValue("--grid-tile").trim());
  ok((want.grid === "tiles") === (tile !== "transparent" && tile !== ""), `${name}: rastervlakken ${want.grid}`, tile);
  await p.waitForTimeout(300);
  const px = await probe();
  ok(px, `${name}: region op het canvas`);
  if (px) {
    if (want.corners === "round") ok(px.corner < 100, `${name}: ronde hoek (de hoek is baan)`, JSON.stringify(px));
    if (want.corners === "square") ok(px.corner > 200, `${name}: rechte hoek (de hoek is clip)`, JSON.stringify(px));
    if (want.inset === "flush") ok(px.top > 100, `${name}: region tegen de bovenrand`, JSON.stringify(px));
    if (want.inset === "gap") ok(px.top < 30 && px.lane === 0, `${name}: marge boven de region`, JSON.stringify(px));
  }
}

// Een keuze in Customize werkt los van het thema en staat in de indeling.
const card = async (x) => {
  await p.evaluate((x) => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: x } })), x);
  await p.locator(`.czwin[data-section=${x}]`).waitFor();
};
await card("regions");
await p.locator(".lk-row", { hasText: "Corners" }).getByRole("button", { name: "Round", exact: true }).click();
await card("header");
await p.locator(".lk-row", { hasText: "Track color" }).getByRole("button", { name: "Number", exact: true }).click();
const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").look);
ok(saved?.corners === "round" && saved?.strip === "number", "vormkeuzes staan in de indeling", JSON.stringify(saved));
await p.keyboard.press("Escape");

await done(ctx, errors);
