// Tools > Audio (testronde 0.227.0 op Jaspers MacBook): Preferences > Audio… opent het, het venster is te verslepen aan
// de kop zonder dat er tekst geselecteerd wordt, en Low Latency aan is blauw (nooit oranje), in de bevroren app.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1440, height: 900 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(1500);
const menu = (id) => p.evaluate((x) => window.__ohmydawTest.menu(x), id);

await menu("cmd:preferences");
await p.waitForTimeout(300);
const btn = p.locator(".czwin [data-audio-setup]");
ok((await btn.count()) === 1, "Preferences heeft Audio…", await btn.count());
ok((await btn.innerText()) === "Audio…", "één naam: Audio…", await btn.innerText());
await btn.click();
await p.waitForTimeout(500);
const win = p.locator('.win[data-setup="engine"]');
ok((await win.count()) === 1, "Audio… opent Tools > Audio");
ok((await p.locator(".czwin").count()) === 0, "Customize gaat dicht");

const before = await win.boundingBox();
const head = await win.locator(".wt").boundingBox();
await p.mouse.move(head.x + 80, head.y + head.height / 2);
await p.mouse.down();
await p.mouse.move(head.x + 180, head.y + head.height / 2 + 60, { steps: 8 });
await p.mouse.up();
await p.waitForTimeout(200);
const after = await win.boundingBox();
ok(Math.abs(after.x - before.x - 100) < 3 && Math.abs(after.y - before.y - 60) < 3, "slepen aan de kop verplaatst het venster", `${before.x},${before.y} -> ${after.x},${after.y}`);
ok((await p.evaluate(() => String(window.getSelection()))) === "", "slepen selecteert geen tekst");
// Over de labels slepen selecteert ook niets.
const lab = await win.locator(".wb").boundingBox();
await p.mouse.move(lab.x + 10, lab.y + 10);
await p.mouse.down();
await p.mouse.move(lab.x + lab.width - 10, lab.y + Math.min(200, lab.height - 10), { steps: 6 });
await p.mouse.up();
const picked = await p.evaluate(() => String(window.getSelection()).trim());
ok(picked === "", "labels zijn geen selecteerbare tekst", picked.slice(0, 80));

// Low Latency aan: blauw, geen oranje.
const sw = win.locator(".llswitch > button");
await sw.waitFor({ timeout: 4000 }).catch(() => {});
ok((await sw.count()) === 1, "Low Latency-schakelaar staat er");
if (!(await win.locator(".llswitch.on").count())) await sw.click();
await p.waitForTimeout(400);
const hue = (css) => p.evaluate((c) => {
  const cv = document.createElement("canvas").getContext("2d");
  cv.fillStyle = "#000"; cv.fillStyle = c;
  cv.fillRect(0, 0, 1, 1);
  const [r, g, b] = cv.getImageData(0, 0, 1, 1).data;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx - mn < 12) return -1;
  let h = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
  return Math.round(((h * 60) + 360) % 360);
}, css);
const knob = await hue(await win.locator(".llswitch .knob").evaluate((e) => getComputedStyle(e, "::after").backgroundColor));
const tag = await hue(await win.locator(".llswitch .lltag").evaluate((e) => getComputedStyle(e).backgroundColor));
ok(knob >= 190 && knob <= 250, "knop van Low Latency is blauw", knob);
ok(tag >= 190 && tag <= 250, "LL-label is blauw", tag);
ok((await win.locator(".llswitch.on").count()) === 1, "Low Latency staat aan");

await p.keyboard.press("Escape");
await p.waitForTimeout(200);
ok((await win.count()) === 0, "Esc sluit Audio");
await menu("setup:audio");
await p.waitForTimeout(300);
const again = await win.boundingBox();
ok(again && Math.abs(again.x - after.x) < 3 && Math.abs(again.y - after.y) < 3, "Audio opent waar je hem liet", again && `${again.x},${again.y}`);
await done(ctx, errors);
