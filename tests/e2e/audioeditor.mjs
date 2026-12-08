// De audio-editor (docs/audioeditor.md) in een nagebootste app: dubbelklik op een region opent hem onderin, twee gekozen
// regions staan onder elkaar, een aanslag slepen zet een warp-marker en verschuift hem op beide (fasevast), dubbelklik op
// de marker haalt hem weg, undo zet hem terug, de kop (transponeren, Follow tempo, Quantize, los en terug), en in Mix weg.
// Het rekenwerk: scripts/verify-audioeditor.ts.
// SHOT=<map> bewaart voor- en na-beelden (DEVLOG=1 ook public/devlog/audio-editor.jpg).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const SR = 48000;
// Aanslagen in het bestand, net naast de achtsten van 120 bpm (0,25 s).
const HITS = [0.012, 0.262, 0.488, 0.771, 1.004, 1.236, 1.519, 1.746, 2.03, 2.247, 2.512, 2.738];
const wavFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aed-")), "Drums.wav");
{
  const n = SR * 3, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  const x = new Float64Array(n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  HITS.forEach((t, k) => { for (let i = 0; i < SR * 0.15; i++) x[Math.round(t * SR) + i] += rnd() * Math.exp(-i / (SR * (k % 2 ? 0.012 : 0.03))); });
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i] * 0.6)) * 32000), 44 + i * 2);
  fs.writeFileSync(wavFile, buf);
}

const { ctx, p, errors } = await open({ width: 1500, height: 950, init: appInit });
await ctx.addInitScript((hits) => { window.__transients = hits; }, HITS);
const { id } = await newProject(p);
const settle = (ms = 400) => p.waitForTimeout(ms);
const mod = process.platform === "darwin" ? "Meta" : "Control";
const shot = process.env.SHOT;
if (shot) fs.mkdirSync(shot, { recursive: true });
const saved = async () => {
  await p.waitForTimeout(1300);
  return p.evaluate((id) => new Promise((res) => {
    const rq = indexedDB.open("makemusic");
    rq.onsuccess = () => { const g = rq.result.transaction("projects").objectStore("projects").get(id); g.onsuccess = () => res(g.result?.data ?? null); };
  }), id);
};
const regionsNow = async () => {
  const d = await saved();
  return Object.values(d?.regions ?? {}).flat();
};

// Tempo 120, twee sporen, op elk dezelfde opname (twee microfoons op een drumstel).
await p.locator(".v.click.tempo").first().click();
await p.locator("input.v.edit.tempo").fill("120");
await p.keyboard.press("Enter");
await settle();
const lanes = () => p.locator(".lane.trk[data-track]:not(.special):not(.isgroup)");
await lanes().first().locator(".hd .nm").click();
await p.keyboard.press(`${mod}+Shift+N`);
await settle(600);
for (let i = 0; i < 2; i++) {
  await lanes().nth(i).locator(".hd .nm").click();
  await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(wavFile);
  await settle(1500);
}
const rg = (i) => lanes().nth(i).locator(".clip.rg").first();
ok((await lanes().nth(0).locator(".clip.rg").count()) === 1 && (await lanes().nth(1).locator(".clip.rg").count()) === 1, "op elk spoor een region");
// Wat ruimer ingezoomd, zodat de regions groot genoeg zijn om op te klikken.
for (let i = 0; i < 4; i++) await p.keyboard.press(`${mod}+Equal`).catch(() => {});
await settle(600);
if (shot) await p.screenshot({ path: path.join(shot, "voor.jpg"), quality: 85 });

// Dubbelklik op een region: de editor met één region.
const dbl = async (i) => {
  const b = await rg(i).boundingBox();
  await p.mouse.dblclick(b.x + Math.min(60, b.width / 3), b.y + b.height * 0.75);
  await settle(700);
};
await dbl(0);
const ed = p.locator(".drumed.aed");
ok((await ed.count()) === 1, "dubbelklik op een region opent de audio-editor");
ok((await ed.locator(".aedcount").count()) === 0, "één region");
ok((await ed.locator(".aedpe").count()) === 1, "knop Edit pitch in de kop");
await ed.locator(".dh button", { hasText: "×" }).click();
await settle();
ok((await ed.count()) === 0, "× sluit");

// Twee regions kiezen (Shift-klik) en dubbelklikken: onder elkaar.
const b0 = await rg(0).boundingBox();
await p.mouse.click(b0.x + 40, b0.y + b0.height * 0.75);
const b1 = await rg(1).boundingBox();
await p.keyboard.down("Shift");
await p.mouse.click(b1.x + 40, b1.y + b1.height * 0.75);
await p.keyboard.up("Shift");
await settle();
await dbl(1);
ok((await ed.count()) === 1 && /2 regions/.test(await ed.locator(".aedcount").innerText().catch(() => "")), "twee gekozen regions onder elkaar");
await settle(800);

// Een aanslag slepen: van 0,262 s (kwartnoot 0,524) naar kwartnoot 0,75 (op het raster van 1/16).
const cv = ed.locator("canvas.aedcv");
const geo = async () => {
  const bb = await cv.boundingBox();
  const { q0, ppq } = await cv.evaluate((c) => ({ q0: Number(c.dataset.q0), ppq: Number(c.dataset.ppq) }));
  const sx = await ed.locator(".aedbody").evaluate((b) => b.scrollLeft);
  return { x: (q) => bb.x + 96 + (q - q0) * ppq - sx, y: bb.y + 11, mid: bb.y + bb.height / 2 };
};
let g = await geo();
await p.mouse.move(g.x(0.524), g.mid);
await p.mouse.down();
await p.mouse.move(g.x(0.64), g.mid, { steps: 4 });
await p.mouse.move(g.x(0.76), g.mid, { steps: 4 });
await settle(200);
if (shot) await p.screenshot({ path: path.join(shot, "slepen.jpg"), quality: 85 });
await p.mouse.up();
let rs = await regionsNow();
const mk = (r) => JSON.stringify((r.elastic?.markers ?? []).map(([f, v]) => [Math.round(f * 1e4) / 1e4, Math.round(v * 1e4) / 1e4]));
ok(rs.length === 2 && rs.every((r) => mk(r) === "[[0,0],[0.262,0.375],[3,3]]"), "marker gezet en verschoven op beide regions (fasevast)", rs.map(mk).join(" "));
if (shot) {
  await settle(300);
  await p.screenshot({ path: path.join(shot, "na.jpg"), quality: 85 });
  await ed.screenshot({ path: path.join(shot, "editor.jpg"), quality: 88 });
  if (process.env.DEVLOG) await ed.screenshot({ path: "public/devlog/audio-editor.jpg", quality: 82 });
}

// Dubbelklik op de marker haalt hem weg; undo zet hem terug.
g = await geo();
await p.mouse.dblclick(g.x(0.75), g.y);
rs = await regionsNow();
ok(rs.every((r) => !r.elastic?.markers), "dubbelklik op de marker haalt hem weg", rs.map(mk).join(" "));
await cv.focus();
await p.keyboard.press(`${mod}+Z`);
rs = await regionsNow();
ok(rs.every((r) => mk(r) === "[[0,0],[0.262,0.375],[3,3]]"), "undo zet de marker terug", rs.map(mk).join(" "));

// De kop: transponeren geldt voor beide.
await ed.locator("input.aedpitch").fill("3");
await ed.locator("input.aedpitch").press("Enter");
rs = await regionsNow();
ok(rs.every((r) => r.pitch === 3), "transponeren op beide regions", rs.map((r) => r.pitch).join(","));
ok(await ed.locator(".aedfollow").evaluate((b) => b.classList.contains("on")), "Follow tempo staat aan (markers maken hem elastisch)");
await ed.locator(".aedq").click();
await settle(600);
ok((await p.locator(".qzwin").count()) === 1, "Q opent Quantize audio");
await p.keyboard.press("Escape");
await settle(300);

// Los en terug.
await ed.locator(".dh button[title='Pop out']").click();
await settle(400);
ok((await p.locator(".drumed.aed.float").count()) === 1, "los zwevend");
await p.locator(".drumed.aed .dh button[title='Dock at the bottom']").click();
await settle(400);
ok((await p.locator(".drumed.aed:not(.float)").count()) === 1, "weer onderin");

// In Mix niet (onderin hoort bij Edit, net als de piano roll).
await p.locator(".views.seg .b", { hasText: "Mix" }).first().click();
await settle(600);
ok((await p.locator(".drumed.aed").count()) === 0, "in Mix niet onderin");
await p.locator(".views.seg .b", { hasText: "Edit" }).first().click();
await settle(600);
ok((await p.locator(".drumed.aed").count()) === 1, "terug in Edit weer open");

await done(ctx, errors);
