// Beelden van de comping-stijlen (docs/comping.md "Per DAW") voor het bord ba ?set=comping-7 en de devlog.
// E2E_BASE=<adres> node .qa-out/site/compstyles-shots.mjs <uitmap>
import { newProject, open } from "../../tests/e2e/lib.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Een wav met frasen (aanzwellen en stilte), zodat de golfvorm iets laat zien. */
function wav(seconds, hz) {
  const SR = 44100, n = Math.round(SR * seconds), w = Buffer.alloc(44 + n * 2);
  w.write("RIFF", 0); w.writeUInt32LE(36 + n * 2, 4); w.write("WAVE", 8); w.write("fmt ", 12); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22);
  w.writeUInt32LE(SR, 24); w.writeUInt32LE(SR * 2, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write("data", 36); w.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / SR, ph = (t * hz / 220 * 1.7) % 1.3;
    const env = ph < 1 ? Math.sin(Math.PI * ph) ** 2 : 0;
    w.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * t) * env * 26000), 44 + i * 2);
  }
  const f = join(mkdtempSync(join(tmpdir(), "wav-")), `Take ${hz}.wav`);
  writeFileSync(f, w);
  return f;
}

const out = process.argv[2] ?? ".qa-out/site/compstyles";
const fs = await import("node:fs");
fs.mkdirSync(out, { recursive: true });
const { ctx, p } = await open({ width: 1500, height: 900 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
await newProject(p);
const cmd = (c) => p.evaluate((x) => window.__ohmydawTest.cmd(x), c);
const lane = () => p.locator(".lane.trk[data-track]:not(.special):not(.take)").first();
for (const hz of [220, 330, 275, 247]) {
  await p.locator(".tl").first().click({ position: { x: 2, y: 5 } }).catch(() => {});
  await lane().locator(".hd .nm").click();
  await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(wav(12, hz));
  await p.waitForTimeout(2200);
}
for (let i = 0; i < 2; i++) await cmd("zoomIn");
for (let i = 0; i < 3; i++) await cmd("taller");
await lane().locator(".hd").getByText(/4 takes/).first().click();
await p.waitForTimeout(800);
const takes = p.locator(".lane.trk.take[data-take]");
const ids = await takes.evaluateAll((els) => els.map((e) => e.getAttribute("data-take")));
const laneOf = (t) => p.locator(`.lane.trk.take[data-take="${t}"]`);
const setStyle = async (name) => {
  await p.locator(".lane.trk.take.compbar > .hd").click({ button: "right", position: { x: 6, y: 6 } });
  await p.locator(".ctxmenu").getByText(name, { exact: true }).click();
  await p.keyboard.press("Escape");
  await p.waitForTimeout(500);
};
const drag = async (t, a, b, hold = false) => {
  const box = await laneOf(t).locator(".clip.pickable").boundingBox();
  const y = box.y + box.height / 2;
  await p.mouse.move(box.x + box.width * a, y);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * b, y, { steps: 6 });
  if (!hold) await p.mouse.up();
  await p.waitForTimeout(300);
};
// Een comp uit vier takes: stukken uit elke take.
await drag(ids[1], 0.2, 0.35);
await drag(ids[2], 0.35, 0.55);
await drag(ids[3], 0.7, 0.85);
const shot = async (file) => {
  const top = await lane().boundingBox();
  const last = await takes.last().boundingBox();
  await p.screenshot({ path: `${out}/${file}.png`, clip: { x: 0, y: top.y - 4, width: 1500, height: last.y + last.height - top.y + 8 } });
};
await setStyle("OhMyDAW");
await shot("ohmydaw");
await setStyle("Logic Pro");
await shot("logic");
await drag(ids[0], 0.45, 0.62, true);
await shot("logic-swipe");
await p.mouse.up();
await p.keyboard.press(process.platform === "darwin" ? "Meta+Z" : "Control+Z");
await setStyle("Pro Tools");
await drag(ids[1], 0.55, 0.7);
await shot("protools");
for (const [n, f] of [["Cubase", "cubase"], ["Ableton Live", "ableton"], ["Studio One", "studioone"], ["REAPER", "reaper"]]) {
  await setStyle(n);
  await shot(f);
}
await ctx.close();
console.log("klaar", out);
