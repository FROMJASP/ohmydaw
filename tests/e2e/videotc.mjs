// Timecode en framerate van het project (10-12-2026, docs/video.md; Jasper: "video moet flink verbeterd worden je moet
// bijv fps kunnen instellen enzo zoals je bij pro video software kan"). Een video met een tmcd-spoor (01:00:10:00, 25 fps,
// fixtures/tc25.mp4) zet de timecode van het project; de liniaal Timecode, raster op beelden, een beeld verder, naar een
// timecode, Video settings (starttimecode, offset), wat er over het beeld staat, volledig scherm en bewaren na herladen.
import { fileURLToPath } from "node:url";
import { open, newProject, ok, done } from "./lib.mjs";

const file = fileURLToPath(new URL("./fixtures/tc25.mp4", import.meta.url));
const { ctx, p, errors } = await open();
await newProject(p);
const mod = process.platform === "darwin" ? "Meta" : "Control";
const clock = () => p.evaluate(() => window.__ohmydawVideoClock().sec);

// Importeren via + New track.
await p.locator(".hdtools button.ico:not(.hidtog)").first().click();
const chooser = p.waitForEvent("filechooser");
await p.locator(".ctxmenu button", { hasText: "Import video" }).click();
await (await chooser).setFiles(file);
await p.locator(".lane.special-video").waitFor({ timeout: 20000 });
await p.waitForTimeout(800);
ok(true, "videospoor verschijnt");

// Liniaal Timecode aanzetten (rechtsklik op een liniaal).
await p.locator(".rulers .lane.ruler .tl.num").first().click({ button: "right", position: { x: 40, y: 5 } });
await p.locator(".ctxmenu button", { hasText: /^Timecode/ }).first().click();
await p.waitForTimeout(400);
ok(await p.locator(".lane.ruler.tcl .tccv canvas").count() === 1, "liniaal Timecode staat erbij");
ok((await p.locator(".lane.ruler.tcl .tccv").getAttribute("data-tc")) === "25", "de liniaal telt op 25 fps (uit het bestand)");
const inked = await p.evaluate(() => {
  const c = document.querySelector(".lane.ruler.tcl canvas");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return n;
});
ok(inked > 200, "de liniaal tekent labels en streepjes", String(inked));

// De eerste video met timecode zet de starttimecode: het eerste beeld is 01:00:10:00.
await p.locator(".lane.special-video .hd").click({ button: "right" });
await p.locator(".ctxmenu button", { hasText: "Video settings" }).click();
await p.locator(".vswin").waitFor();
const startField = p.locator(".vswin .vs-tc").first();
ok((await startField.inputValue()) === "01:00:10:00", "starttimecode uit het bestand", await startField.inputValue());
ok((await p.locator(".vswin .osel.vs-rate").textContent())?.includes("25"), "framerate 25");

// Starttimecode op 01:00:00:00 (knop 01h).
await p.locator(".vswin .vs-quick .b", { hasText: "01h" }).click();
await p.waitForTimeout(200);
ok((await startField.inputValue()) === "01:00:00:00", "starttimecode 01:00:00:00");

// Sync-offset een beeld later.
await p.locator(".vswin .vs-quick .b", { hasText: "+1f" }).click();
await p.waitForTimeout(150);
ok((await p.locator(".vswin .vs-off").inputValue()) === "40", "+1f is 40 ms op 25 fps", await p.locator(".vswin .vs-off").inputValue());
ok(/later by 1 frame/.test((await p.locator(".vswin .vs-note").textContent()) ?? ""), "de regel eronder zegt een beeld later");
// Een timecode die niet bestaat wordt rood en verandert niets.
await startField.fill("01:00:00:30");
await startField.press("Enter");
ok(await p.locator(".vswin .vs-tc.bad").count() === 1, "beeld 30 op 25 fps: rood");
await p.keyboard.press("Escape");
await p.keyboard.press("Escape");
await p.waitForTimeout(200);
ok(await p.locator(".vswin").count() === 0, "Esc sluit Video settings");

// Raster op beelden: een klik in de tijdlijn landt op een heel beeld.
await p.locator(".tools .gridbtn").click();
await p.locator(".ctxmenu button", { hasText: /^Frames$/ }).click();
await p.waitForTimeout(150);
const lane = await p.locator(".lane.special-video .tl").boundingBox();
await p.mouse.click(lane.x + 173, lane.y + 5);
await p.waitForTimeout(200);
const s1 = await clock();
ok(Math.abs(s1 * 25 - Math.round(s1 * 25)) < 1e-6, "op het raster Frames: een hele beeld", String(s1));

// Een beeld verder (Shift+pijl rechts).
await p.keyboard.press("Shift+ArrowRight");
await p.waitForTimeout(150);
const s2 = await clock();
ok(Math.abs(s2 - s1 - 0.04) < 1e-6, "Shift+pijl rechts: een beeld verder", `${s1} -> ${s2}`);
await p.keyboard.press("Shift+ArrowLeft");
await p.keyboard.press("Shift+ArrowLeft");
await p.waitForTimeout(150);
ok(Math.abs((await clock()) - (s1 - 0.04)) < 1e-6, "twee keer terug: een beeld voor waar het was");

// Naar een timecode (Mod+Shift+J).
await p.keyboard.press(`${mod}+Shift+J`);
const ask = p.locator(".askover input");
await ask.waitFor();
await ask.fill("01:00:02:05");
await ask.press("Enter");
await p.waitForTimeout(250);
ok(Math.abs((await clock()) - 2.2) < 1e-6, "01:00:02:05 is 2,2 s na het begin", String(await clock()));
ok((await p.locator(".vidwin .vidtc").textContent()) === "01:00:02:05", "de timecode in het beeld is die van het project");

// Wat er over het beeld staat (rechtsklik op het beeld).
const view = p.locator(".vidwin .vidview");
await view.click({ button: "right" });
await p.locator(".ctxmenu button", { hasText: /^Safe areas/ }).click();
await p.waitForTimeout(100);
ok(await p.locator(".vidwin .vidsafe").count() === 2, "veilige zones: action en title");
await view.click({ button: "right" });
await p.locator(".ctxmenu .choice").filter({ hasText: "Mask" }).locator("button", { hasText: "2.39:1" }).click();
await p.waitForTimeout(100);
ok(await p.locator(".vidwin .vidmask").count() === 2, "masker 2.39: balken boven en onder");
await view.click({ button: "right" });
await p.locator(".ctxmenu .choice").filter({ hasText: "Timecode" }).locator("button", { hasText: "File" }).click();
await p.waitForTimeout(150);
// De timecode van het bestand: het eerste beeld is 01:00:10:00, de cursor 2,2 s na het begin van de video.
ok((await p.locator(".vidwin .vidtc").textContent()) === "01:00:12:05", "timecode van het bestand", await p.locator(".vidwin .vidtc").textContent());

// Streamers op markers: een marker op de cursor (2,2 s), streamer 2 s; afspelen vanaf 0 laat de lijn naar de marker lopen.
await view.click({ button: "right" });
await p.locator(".ctxmenu .choice").filter({ hasText: "Streamers" }).locator("button", { hasText: "2 s" }).click();
await view.click({ button: "right" });
await p.locator(".ctxmenu button", { hasText: /^Streamers at markers/ }).click();
await p.keyboard.press("M");
await p.waitForTimeout(150);
await p.keyboard.press("Enter");
await p.waitForTimeout(200);
await p.keyboard.press("Space");
const seen = await p.waitForFunction(() => {
  const st = document.querySelector(".vidwin .vidstreamer");
  const t = window.__ohmydawVideoClock().sec;
  // Op 0,2 tot 2,2 s loopt hij van 0 naar 100%: halverwege (1,2 s) ongeveer de helft.
  return st && st.style.display === "block" && t > 1 && t < 1.4 ? [t, parseFloat(st.style.left)] : false;
}, null, { timeout: 4000, polling: "raf" }).then((h) => h.jsonValue()).catch(() => null);
await p.keyboard.press("Space");
ok(seen != null && Math.abs(seen[1] - (1 - (2.2 - seen[0]) / 2) * 100) < 3, "streamer loopt naar de marker op 2,2 s", JSON.stringify(seen));

// Volledig scherm en terug.
await view.hover();
await p.locator(".vidwin [data-vidfull]").click();
await p.waitForTimeout(150);
const full = await p.locator(".vidview.full").boundingBox();
ok(full && full.width >= 1400, "volledig scherm: het beeld over het hele venster");
await p.keyboard.press("Escape");
await p.waitForTimeout(150);
ok(await p.locator(".vidview.full").count() === 0, "Esc gaat terug");

// Bewaren: herladen houdt de starttimecode, de offset, de liniaal en wat er over het beeld staat.
await p.waitForTimeout(1200);
await p.reload({ waitUntil: "networkidle" });
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.locator(".lane.special-video").waitFor({ timeout: 20000 });
await p.waitForTimeout(800);
ok(await p.locator(".lane.ruler.tcl").count() === 1, "na herladen: liniaal Timecode");
ok(await p.locator(".vidsafe").count() === 2 && (await p.locator(".vidmask").count()) === 2, "na herladen: veilige zones en masker");
await p.keyboard.press(`${mod}+Shift+J`);
await p.locator(".askover input").waitFor();
ok((await p.locator(".askover input").inputValue()).startsWith("01:00:"), "na herladen: timecode van het project vanaf 01:00:00:00", await p.locator(".askover input").inputValue());
await p.keyboard.press("Escape");

await done(ctx, errors);
