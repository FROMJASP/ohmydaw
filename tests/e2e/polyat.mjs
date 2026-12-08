// Polyfone aftertouch (docs/sampler.md, docs/pianoroll.md stap 7): een .mid met aftertouch per toets (0xA0) wordt de
// druklijn van de noot (Note expression > Pressure in de piano roll); de sampler kiest wat druk doet (Off, Filter,
// Volume) en de motor krijgt de druk als controller soort 4 op de toets. Nagebootste app. DEVLOG=1 maakt public/devlog/polyat.jpg.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 950 });
await ctx.addInitScript(appInit);
await newProject(p);
const settle = (ms = 450) => p.waitForTimeout(ms);

// Een wav op de spoorkop: het spoor wordt een sampler en zijn venster gaat open (eerst een klik: zonder gebaar start de
// geluidscontext niet, en die pakt de wav uit).
await p.mouse.click(700, 120);
await p.evaluate(() => {
  const sr = 48000, n = sr / 2;
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const put = (s, at) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  put("RIFF", 0); v.setUint32(4, 36 + n * 2, true); put("WAVE", 8); put("fmt ", 12); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put("data", 36); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(i * 0.06) * 8000), true);
  const dt = new DataTransfer();
  dt.items.add(new File([buf], "Pad.wav", { type: "audio/wav" }));
  const hd = document.querySelector(".lane.trk[data-track]:not(.special) .hd");
  hd.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
  hd.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
});
await settle(2500);
const win = p.locator(".smpwin");
ok((await win.count()) === 1, "sampler-venster open");
const press = (to) => win.locator(`.smppress button[data-press="${to}"]`);
ok((await press("off").getAttribute("aria-pressed")) === "true", "druk staat standaard uit");
// Filter met een open filter: het filter gaat dicht tot 800 Hz, zodat drukken iets opent.
await press("filter").click();
await settle();
ok((await press("filter").getAttribute("aria-pressed")) === "true", "Filter gekozen");
ok((await win.innerText()).includes("800 Hz"), "filter dicht tot 800 Hz");
ok((await win.locator(".smpgrid").innerText()).includes("100%"), "Amount verschijnt op 100%");
await press("volume").click();
await settle();
ok((await press("volume").getAttribute("aria-pressed")) === "true", "Volume gekozen");
await p.keyboard.press("Escape");
await settle();

// Een .mid met noot C4 (een tel) en aftertouch per toets: 40 op het begin, 100 na een halve tel.
const bytes = [
  0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 0, 96,
  0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 20,
  0, 0x90, 0x3c, 100, 0, 0xa0, 0x3c, 40, 0x30, 0xa0, 0x3c, 100, 0x30, 0x80, 0x3c, 0, 0, 0xff, 0x2f, 0,
];
const tl = p.locator(".lane.trk[data-track]:not(.special) > .tl").first();
const box = await tl.boundingBox();
const dt = await p.evaluateHandle((arr) => {
  const d = new DataTransfer();
  d.items.add(new File([new Uint8Array(arr)], "press.mid", { type: "audio/midi" }));
  return d;
}, bytes);
await tl.dispatchEvent("drop", { dataTransfer: dt, clientX: box.x + 5, clientY: box.y + 10 });
await settle(1200);
const clip = p.locator(".lane.trk[data-track]:not(.special) .clip.mc").first();
ok((await clip.count()) === 1, "MIDI-blok uit het bestand");

// Piano roll: baan Pressure (per note), de noot kiezen toont zijn twee punten.
const cb = await clip.boundingBox();
await p.mouse.dblclick(cb.x + 8, cb.y + cb.height / 2);
await settle(800);
ok((await p.locator(".proll").count()) === 1, "piano roll open");
await p.locator(".proll .pvl").click();
await settle();
await p.locator(".ctxmenu button", { hasText: /^Pressure \(per note\)/ }).click();
await settle();
await p.locator(".proll .prn").first().click();
await settle();
ok((await p.locator(".proll .prvel.expr .prxspan").count()) === 1, "stuk van de noot in de baan");
const pts = await p.locator(".proll .prvel.expr .cpt, .proll .prvel.expr circle").count();
ok(pts === 2, "twee drukpunten", String(pts));
if (process.env.DEVLOG) {
  await p.keyboard.press("z");
  await settle(600);
  await p.locator(".proll").screenshot({ path: "public/devlog/polyat.jpg", quality: 85 });
}

// Afspelen: de motor krijgt de sampler met druk op volume en de druk als soort 4 op toets 60.
await p.mouse.click(700, 120);
await p.keyboard.press("Space");
await settle(1500);
await p.keyboard.press("Space");
const tr = await p.evaluate(() => window.__specs?.at(-1)?.tracks?.find((t) => t.instrument?.type === "sampler"));
ok(tr?.instrument?.pressTo === "volume" && tr?.instrument?.pressAmount === 1, "sampler met druk op volume", JSON.stringify(tr?.instrument ?? null).slice(0, 200));
const poly = (tr?.ccs ?? []).filter((c) => c[1] === 4).map((c) => [c[2], c[3]]);
// De lijn loopt recht van 40 naar 100 (zoals elke expressielijn), per 1/32 tel uitgeschreven.
ok(poly.length > 2 && poly.every(([k], i) => k === 60 && (i === 0 || poly[i][1] > poly[i - 1][1])) && poly[0][1] === 40 && poly.at(-1)[1] === 100, "druk naar de motor op toets 60", JSON.stringify(poly));

await done(ctx, errors);
