// Muis per handeling overal (10-12-2026, Jasper: "bij mouse kan je allerlei dingen instellen maar er veranderd niks ?").
// "Drag off the grid" gold alleen in de tijdlijn; piano roll, automation, CC, notatie, tempo, export en staand bewerken
// keken vast naar Alt. Met de instelling op Shift zet Shift-klik in de piano roll een noot los van het raster en
// Alt niet meer. In Customize > Mouse licht de handeling op van de toetsen die je vasthoudt.
import { done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 900 });
const { id } = await newProject(p);
await p.evaluate(() => localStorage.setItem("ohmydaw-mouse", JSON.stringify({ free: "Shift" })));
await p.reload({ waitUntil: "networkidle" });
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.waitForTimeout(1500);

// Customize > Mouse: Shift vasthouden licht "Drag off the grid" op.
await p.evaluate(() => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: "mouse" } })));
await p.waitForTimeout(400);
await p.locator(".czwin").getByText("Mouse", { exact: true }).first().click();
await p.waitForTimeout(200);
ok(await p.locator(".mousemods .row.held").count() === 0, "niets vast: niets licht op");
await p.keyboard.down("Shift");
await p.waitForTimeout(100);
const lit = await p.locator(".mousemods .row.held > span").allTextContents();
ok(lit.includes("Drag off the grid"), "Shift vast: Drag off the grid licht op", JSON.stringify(lit));
await p.keyboard.up("Shift");
await p.waitForTimeout(100);
ok(await p.locator(".mousemods .row.held").count() === 0, "losgelaten: niets meer");
await p.locator(".czwin [data-cz-done]").click();
await p.waitForTimeout(300);

// Piano roll: een blok, dan Shift-klik (los) en Alt-klik (op het raster).
const tl = p.locator(".lane.trk[data-track]:not(.special) > .tl").first();
const bb = await tl.boundingBox();
await p.mouse.dblclick(bb.x + 30, bb.y + bb.height / 2);
await p.waitForTimeout(1200);
if (!(await p.locator(".prgrid, .prbody").count())) await p.locator(".clip.mc").first().dblclick();
await p.waitForTimeout(800);
const grid = await p.locator(".prbody").boundingBox();
const notes = () => p.evaluate(async (id) => {
  const db = await new Promise((res) => { const r = indexedDB.open("makemusic", 2); r.onsuccess = () => res(r.result); });
  const pr = await new Promise((res) => { const t = db.transaction("projects").objectStore("projects").get(id); t.onsuccess = () => res(t.result); });
  return Object.values(pr?.data?.midiClips ?? {}).flat().flatMap((c) => c.notes ?? []).map((n) => n.start).sort((a, b) => a - b);
}, id);
await p.keyboard.down("Shift");
await p.mouse.click(grid.x + 200 + 7, grid.y + 60);
await p.keyboard.up("Shift");
await p.waitForTimeout(200);
await p.keyboard.down("Alt");
await p.mouse.click(grid.x + 400 + 7, grid.y + 120);
await p.keyboard.up("Alt");
await p.waitForTimeout(1500);
const st = await notes();
const onGrid = (x) => Math.abs(x * 4 - Math.round(x * 4)) < 1e-6;
ok(st.length === 2, "twee noten gezet", JSON.stringify(st));
ok(st.length === 2 && !onGrid(st[0]), "Shift-klik: los van het raster", JSON.stringify(st));
ok(st.length === 2 && onGrid(st[1]), "Alt-klik: gewoon op het raster (Alt is nu niets)", JSON.stringify(st));

await done(ctx, errors);
