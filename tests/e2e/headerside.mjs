// Spoorkoppen naar de andere kant slepen (Jasper, 8-12-2026: "de toolbar kan ik slepen naar links of rechts, waarom niet
// met een track en dan gaan alle tracks naar die andere kant?"). Een spoorkop ver naar de overkant slepen toont een vak aan
// die rand en zet bij loslaten `layout.headers` om; een korte zijwaartse sleep blijft gewoon verplaatsen. SHOT=<map> voor beelden.
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 900 });
await newProject(p);
const side = () => p.evaluate(() => (document.querySelector(".edit")?.classList.contains("hdr-right") ? "right" : "left"));
const grip = async () => {
  const hd = p.locator(".lane.trk[data-track]:not(.special) .hd").first();
  await hd.waitFor();
  const b = await hd.boundingBox();
  // Een lege plek in de kop: onderin, links van de knoppen.
  return { x: b.x + 8, y: b.y + b.height - 6 };
};
const edit = async () => p.locator(".edit").boundingBox();

const start = await side();
ok(start === "right" || start === "left", `begint ${start}`);

// Korte zijwaartse sleep: blijft aan dezelfde kant.
let g = await grip();
await p.mouse.move(g.x, g.y);
await p.mouse.down();
await p.mouse.move(g.x + (start === "right" ? -60 : 60), g.y + 2, { steps: 6 });
await p.mouse.up();
ok((await side()) === start, "korte sleep laat de kant staan");

// Naar de overkant: vak verschijnt, loslaten zet de koppen daar.
for (const want of [start === "right" ? "left" : "right", start]) {
  g = await grip();
  const e = await edit();
  const to = want === "left" ? e.x + 40 : e.x + e.width - 40;
  await p.mouse.move(g.x, g.y);
  await p.mouse.down();
  await p.mouse.move(to, g.y + 10, { steps: 14 });
  const zone = await p.locator(".edit .tbdrop").boundingBox();
  ok(!!zone && (want === "left" ? zone.x - e.x < 4 : e.x + e.width - (zone.x + zone.width) < 4), `vak aan de ${want === "left" ? "linker" : "rechter"}kant`);
  if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/headerside-${want}.png` });
  await p.mouse.up();
  await p.waitForTimeout(300);
  ok((await side()) === want, `koppen staan ${want}`);
  ok(!(await p.locator(".edit .tbdrop").count()), "vak weg na loslaten");
}
await done(ctx, errors);
