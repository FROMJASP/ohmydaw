// Schermafdrukken van elk ingebouwd thema met zijn eigen uiterlijk (Edit en Mix), voor het bord voor/na.
// E2E_BASE=http://localhost:4061 OUT=<map> [ONLY=classic] node .qa-out/site/themeshots.mjs
import { appInit, newProject } from "../../tests/e2e/lib.mjs";
import { writeFileSync } from "node:fs";

/** Een wav met aanslagen die uitsterven (zoals een instrument), zodat de golfvorm iets laat zien. */
function wav(seconds, hz, beat = 0.65, seed = 1) {
  const SR = 44100, n = Math.round(SR * seconds), w = Buffer.alloc(44 + n * 2);
  w.write("RIFF", 0); w.writeUInt32LE(36 + n * 2, 4); w.write("WAVE", 8); w.write("fmt ", 12); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22);
  w.writeUInt32LE(SR, 24); w.writeUInt32LE(SR * 2, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write("data", 36); w.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / SR, k = Math.floor(t / beat), u = t - k * beat;
    const acc = 0.35 + 0.65 * Math.abs(Math.sin(k * 1.7 + seed));
    const env = acc * Math.exp(-u * 14);
    const v = Math.sin(2 * Math.PI * hz * t) * 0.7 + Math.sin(2 * Math.PI * hz * 2.01 * t) * 0.3;
    w.writeInt16LE(Math.round(v * env * 26000), 44 + i * 2);
  }
  const f = join(mkdtempSync(join(tmpdir(), "wav-")), ["Vocal", "Guitar", "Bass", "Keys"][seed % 4] + ".wav");
  writeFileSync(f, w);
  return f;
}
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

const OUT = process.env.OUT ?? ".qa-out/designs/themes/na";
mkdirSync(OUT, { recursive: true });
const WIN = ".thmwin, .czwin[data-section=theme]";
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "shot-")), { viewport: { width: 1440, height: 860 }, args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] });
await ctx.route(/^https:\/\/(www\.)?ohmydaw\.com\//, (r) => r.fulfill({ status: 401, contentType: "application/json", body: "{}" }));
const p = ctx.pages()[0] ?? (await ctx.newPage());
ctx.on("page", (pg) => { if (pg !== p) pg.close().catch(() => {}); });
const { url } = await newProject(p);
if (process.env.APP) await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(1500);
await p.addStyleTag({ content: "nextjs-portal{display:none!important} .xinfo{display:none!important}" });

// Vier sporen met elk een clip.
const mod = process.platform === "darwin" ? "Meta" : "Control";
for (let i = 0; i < 3; i++) {
  await p.keyboard.press(`${mod}+Shift+N`);
  await p.waitForTimeout(300);
}
const tracks = p.locator(".lane.trk[data-track]:not(.special) .hd .nm");
const n = await tracks.count();
for (let i = 0; i < n; i++) {
  await tracks.nth(i).click();
  await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(wav(9 + 3 * i, 110 * (i + 1), [0.65, 0.33, 1.3, 0.5][i % 4], i));
  await p.waitForTimeout(1200);
}
// Het tweede spoor kiezen, een tijdselectie op de derde baan.
await tracks.nth(1).click();
const tl = p.locator(".lane.trk[data-track]:not(.special) .tl").nth(2);
const b = await tl.boundingBox();
if (b) {
  await p.mouse.move(b.x + 620, b.y + b.height * 0.5);
  await p.mouse.down();
  await p.mouse.move(b.x + 820, b.y + b.height * 0.5, { steps: 5 });
  await p.mouse.up();
}

await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
await p.locator(WIN).first().waitFor();
const rows = await p.locator(`:is(${WIN}) .thm-row`).evaluateAll((els) => els.map((e) => (e.querySelector(".thm-n b")?.textContent ?? e.querySelector(".thm-n")?.firstChild?.textContent ?? e.textContent).trim()));
await p.keyboard.press("Escape");
const only = process.env.ONLY?.toLowerCase();
for (let i = 0; i < rows.length; i++) {
  const name = rows[i];
  if (only && !name.toLowerCase().includes(only)) continue;
  await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
  await p.locator(WIN).first().waitFor();
  await p.locator(`:is(${WIN}) .thm-row`).nth(i).click();
  await p.waitForTimeout(200);
  const use = p.locator(`:is(${WIN}) .thm-uselook`);
  if (await use.count()) await use.first().click();
  await p.waitForTimeout(200);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(500);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  await p.screenshot({ path: `${OUT}/${slug}-edit.png` });
  await p.locator(".views.seg button", { hasText: /^Mix$/ }).first().click();
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/${slug}-mix.png` });
  await p.locator(".views.seg button", { hasText: /^Edit$/ }).first().click();
  await p.waitForTimeout(300);
  console.log("shot", slug);
}
await ctx.close();
