// Slepen uit de browser en instrumentlagen (docs/layers.md). Een effect op een spoorkop, baan, strook in de Mix, de
// inspector, het rack en een Session-kolom komt in de inserts (op een insertvak: op die plek); een instrument op een spoor
// zonder instrument wordt het instrument; op een spoor met een instrument een eigen keuzemenu (Esc breekt af), Shift
// legt meteen een laag en Alt vervangt; de lege plek maakt een nieuw spoor. Het label naast de muis zegt wat er gebeurt.
// De lagen: aantal op de instrumentknop, het lagenvenster (dempen, bereik, weg), en wat de motor krijgt.
// In WebKit als de bevroren app met plug-ins (APP=1/0 kiest zelf).
import { readFileSync } from "node:fs";
import { ENGINE, appInit, done, newProject, ok, open, wav } from "./lib.mjs";

const APP = process.env.APP ? process.env.APP === "1" : ENGINE === "webkit";
const LIB = { plugins: [
  { format: "clap", id: "org.surge-synth-team.surge-xt", path: "/Lib/Surge XT.clap", name: "Surge XT", vendor: "Surge", version: "1", features: ["instrument", "synthesizer"] },
  { format: "clap", id: "com.fabfilter.pro-q.3", path: "/Lib/Pro-Q 3.clap", name: "Pro-Q 3", vendor: "FabFilter", version: "3", features: ["audio-effect"] },
], failed: [], scannedAt: 1 };

const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript((lib) => {
  localStorage.setItem("ohmydaw-test", "1");
  localStorage.setItem("ohmydaw-dev-engine", "new");
  if (!localStorage.getItem("ohmydaw-plugins")) localStorage.setItem("ohmydaw-plugins", JSON.stringify(lib));
}, LIB);
const { url } = await newProject(p);
if (APP) await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(2000);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const settle = () => p.waitForTimeout(350);

await cmd("toggleBrowser");
await settle();
const place = async (id) => {
  await p.locator(`.brw .pl[data-place="${id}"]`).click();
  await settle();
};

/**
 * Slepen zoals de browser het doet (dragstart, dragenter, dragover, drop, dragend) met een eigen DataTransfer: zo zijn
 * Shift en Alt te zetten, in Chromium en WebKit. Geeft het label bij de muis tijdens het hangen.
 */
const drag = (row, target, o = {}) =>
  p.evaluate(({ row, target, o }) => {
    const src = [...document.querySelectorAll(".brw .br.device")].find((r) => r.querySelector(".bn, span")?.textContent?.trim() === row || r.textContent.trim().startsWith(row));
    const el = typeof target === "string" ? document.querySelector(target) : null;
    if (!src || !el) return { err: `${!src ? `rij ${row}` : `doel ${target}`} niet gevonden` };
    const dt = new DataTransfer();
    const r = el.getBoundingClientRect();
    const x = r.left + (o.dx ?? r.width / 2), y = r.top + (o.dy ?? r.height / 2);
    const hit = o.direct ? el : (document.elementFromPoint(x, y) ?? el);
    const ev = (type, node) => node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y, shiftKey: !!o.shift, altKey: !!o.alt }));
    ev("dragstart", src);
    ev("dragenter", hit);
    ev("dragover", hit);
    const h = document.querySelector(".drophint.on");
    const hint = h ? h.querySelector("b").textContent : "";
    const sub = h ? h.querySelector("small").textContent : "";
    const bad = !!h?.classList.contains("bad");
    if (!o.noDrop) ev("drop", hit);
    ev("dragend", src);
    return { hint, sub, bad };
  }, { row, target, o });

const TRK = ".lane.trk[data-track]:not(.special)";
const firstName = async () => (await p.locator(`${TRK} .hd .nm`).first().textContent())?.trim();
const tname = await firstName();
const instText = async (i = 0) => ((await p.locator(`${TRK} .instbtn`).nth(i).textContent().catch(() => "")) ?? "").trim();

// 1. Een effect op de spoorkop: de inserts.
await place("effects");
let r = await drag("Reverb", `${TRK} .hd`);
ok(r.hint === `Add Reverb to ${tname}`, "label: effect op de kop", JSON.stringify(r));
await settle();

// 2. Een instrument op de baan van een spoor zonder instrument.
await place("instruments");
r = await drag("Keys", `${TRK} > .tl`);
ok(r.hint === `Keys on ${tname}`, "label: instrument op een leeg spoor", JSON.stringify(r));
await settle();
ok(/Keys/.test(await instText()), "Keys is het instrument", await instText());

// 3. Nog een instrument: een keuzemenu, Esc breekt af.
r = await drag("Pad", `${TRK} > .tl`);
ok(r.hint === `Pad on ${tname}…` && /Shift: layer/.test(r.sub), "label: kiezen, met de toetsen", JSON.stringify(r));
await settle();
const menu = await p.locator(".ctxmenu").innerText().catch(() => "");
ok(/Replace Keys/.test(menu) && /Add as layer/.test(menu) && /New track below/.test(menu), "keuzemenu: vervangen, laag, nieuw spoor", menu.replace(/\n/g, " | "));
await p.keyboard.press("Escape");
await settle();
ok((await p.locator(".ctxmenu").count()) === 0 && /Keys/.test(await instText()) && !(await p.locator(`${TRK} .instbtn .laycount`).count()), "Esc: niets veranderd");

// 4. Shift: meteen een laag.
r = await drag("Pad", `${TRK} > .tl`, { shift: true });
ok(r.hint === `Layer Pad on ${tname}`, "label: Shift is een laag", JSON.stringify(r));
await settle();
ok((await p.locator(`${TRK} .instbtn .laycount`).first().textContent()) === "2", "instrumentknop toont 2 lagen");

// 5. Alt: vervangt de eerste laag, de andere blijft.
r = await drag("Bass", `${TRK} .hd`, { alt: true });
ok(r.hint === "Replace Keys with Bass", "label: Alt vervangt", JSON.stringify(r));
await settle();
ok(/Bass/.test(await instText()) && (await p.locator(`${TRK} .instbtn .laycount`).first().textContent()) === "2", "Bass vooraan, nog 2 lagen", await instText());

// 6. Het lagenvenster: twee rijen, dempen, bereik, weg.
await p.locator(`${TRK} .instbtn`).first().click();
await settle();
ok((await p.locator(".laywin .layrow").count()) === 2, "lagenvenster met twee rijen");
const row2 = p.locator(".laywin .layrow").nth(1);
await row2.locator(".pow").click();
await settle();
ok(await row2.evaluate((e) => e.classList.contains("off")), "laag gedempt");
const lo = row2.locator("input.layf").first();
await lo.fill("C4");
await lo.press("Enter");
await settle();
ok((await row2.locator("input.layf").first().inputValue()) === "C4", "bereik vanaf C4");
await row2.locator("input.layf").nth(1).fill("x9");
ok(await row2.locator("input.layf").nth(1).evaluate((e) => e.classList.contains("bad")), "fout bereik is rood");
await row2.locator("input.layf").nth(1).press("Escape");
await row2.locator(".laymore").click();
await settle();
await p.locator(".ctxmenu button", { hasText: "Remove layer" }).click();
await settle();
ok((await p.locator(".laywin").count()) === 0 && !(await p.locator(`${TRK} .instbtn .laycount`).count()), "laatste extra laag weg: venster dicht, geen aantal");
await cmd("undo");
await settle();
ok((await p.locator(`${TRK} .instbtn .laycount`).first().textContent()) === "2", "Undo zet de laag terug");

// 7. Keuzemenu: nieuw spoor eronder met het instrument.
const before = await p.locator(TRK).count();
await drag("Lead", `${TRK} > .tl`);
await settle();
await p.locator(".ctxmenu button", { hasText: "New track below" }).click();
await settle();
ok((await p.locator(TRK).count()) === before + 1 && (await p.locator(`${TRK} .hd .nm`).nth(1).textContent())?.trim() === "Lead", "nieuw spoor Lead direct eronder");

// 8. De lege plek onder de sporen: een nieuw spoor met het effect.
await place("effects");
r = await drag("Delay", ".lanefill");
ok(r.hint === "New track with Delay", "label: lege plek", JSON.stringify(r));
await settle();
ok((await p.locator(TRK).count()) === before + 2, "nieuw spoor voor Delay");

// 8b. Elke andere plek in Edit die zelf niets aanneemt geeft ook een nieuw spoor, met het label (Jasper, 9-12-2026: "als
// ik een plugin mn edit scherm insleep gebeurt er niks"): de rij "+ New track", een liniaal, Click, en een instrument op
// de master. Een effect op de master gaat in de master.
const count = () => p.locator(TRK).count();
for (const [row, target, what] of [["Delay", ".lane.addrow > .tl", "rij + New track"], ["Delay", ".rulers:not(.bottom) .tl", "liniaal"], ["Delay", ".lane.special-click > .tl", "Click"]]) {
  if (!(await p.locator(target).count())) continue;
  const n = await count();
  r = await drag(row, target);
  await settle();
  ok(r.hint === `New track with ${row}` && (await count()) === n + 1, `${what}: nieuw spoor`, JSON.stringify(r));
}
let n0 = await count();
r = await drag("Chorus", ".masterlane > .tl");
await settle();
ok(/^Add Chorus to /.test(r.hint) && (await count()) === n0, "effect op de master-baan: in de master", JSON.stringify(r));
await place("instruments");
r = await drag("Keys", ".masterlane > .tl");
await settle();
ok(r.hint === "New track with Keys" && (await count()) === n0 + 1, "instrument op de master-baan: nieuw spoor", JSON.stringify(r));
// En een echte sleep met de muis (Playwright), niet alleen nagebootste events.
n0 = await count();
await p.locator(".brw .br.device", { hasText: "Lead" }).first().dragTo(p.locator(".lanefill > .tl"), { targetPosition: { x: 120, y: 10 } });
await settle();
ok((await count()) === n0 + 1 && (await p.locator(`${TRK} .hd .nm`).last().textContent())?.trim() === "Lead", "echte muissleep: nieuw spoor Lead");

// 8c. Geluid op een lege plek (Jasper: "zelfde geldt voor het slepen van audio files/clips etc he?"): een bestand uit de
// Finder op de rij "+ New track" en op een liniaal geeft een nieuw spoor met een region op de plek van de muis; een clip
// uit Clips ook, met zijn naam in het label; op een spoor zegt het label waar hij heen gaat.
const WAV = readFileSync(wav(1)).toString("base64");
const fileDrag = (target, o = {}) =>
  p.evaluate(({ target, WAV, o }) => {
    const el = document.querySelector(target);
    if (!el) return { err: `doel ${target} niet gevonden` };
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(WAV), (c) => c.charCodeAt(0))], "Kick.wav", { type: "audio/wav" }));
    const r = el.getBoundingClientRect();
    const x = r.left + (o.dx ?? r.width / 2), y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y) ?? el;
    const ev = (t) => hit.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
    ev("dragenter");
    ev("dragover");
    const hint = document.querySelector(".drophint.on b")?.textContent ?? "";
    ev("drop");
    return { hint };
  }, { target, WAV, o });
for (const [target, what] of [[".lane.addrow > .tl", "rij + New track"], [".rulers:not(.bottom) .tl", "liniaal"]]) {
  if (!(await p.locator(target).count())) continue;
  const n = await count();
  r = await fileDrag(target, { dx: 300 });
  await p.waitForTimeout(1800);
  ok(r.hint === "New track" && (await count()) === n + 1 && (await p.locator(TRK).last().locator(".tl .clip").count()) > 0, `bestand op ${what}: nieuw spoor met region`, JSON.stringify(r));
}
// Hij ligt waar de muis was (300 px in de tijdlijn), niet op de cursor.
const lastClip = await p.locator(`${TRK}`).last().locator(".tl .clip").first().boundingBox();
const tlBox = await p.locator(`${TRK} > .tl`).last().boundingBox();
ok(lastClip && tlBox && lastClip.x - tlBox.x > 150, "region op de plek van de muis", JSON.stringify({ clip: lastClip?.x, tl: tlBox?.x }));
r = await fileDrag(`${TRK} > .tl`, { noDrop: true });
ok(/^Add audio to /.test(r.hint), "label: bestand op een spoor", JSON.stringify(r));
await place("clips");
const clipName = (await p.locator(".brw .clrow .clname").first().textContent())?.trim();
n0 = await count();
await p.locator(".brw .clrow").first().dragTo(p.locator(".lane.addrow > .tl"), { targetPosition: { x: 200, y: 10 } });
await settle();
ok((await count()) === n0 + 1, `clip ${clipName} op de rij + New track: nieuw spoor`);
r = await p.evaluate(() => {
  const src = document.querySelector(".brw .clrow");
  const el = document.querySelector(".lane.addrow > .tl");
  const dt = new DataTransfer();
  const b = el.getBoundingClientRect();
  const x = b.left + 80, y = b.top + b.height / 2;
  const hit = document.elementFromPoint(x, y);
  const ev = (t, n) => n.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
  ev("dragstart", src);
  ev("dragover", hit);
  const hint = document.querySelector(".drophint.on b")?.textContent ?? "";
  ev("dragend", src);
  return { hint };
});
ok(r.hint === `New track with ${clipName}`, "label: clip op een lege plek", JSON.stringify(r));
await place("effects");

// 9. Mix: op een insertvak op die plek, op de master geen instrument, de Click neemt niets, naast de stroken een nieuw spoor.
await cmd("showMix");
await p.waitForTimeout(600);
const strip = `.mixer:not(.inspector) .strip[data-strip]:not(.master):not([data-strip="__click"])`;
r = await drag("Chorus", `${strip} .sec.ins .slot.fx.on`);
ok(r.hint === `Add Chorus to ${tname}`, "label: effect op een strook", JSON.stringify(r));
await settle();
ok((await p.locator(`${strip}`).first().locator(".sec.ins .slot.fx.on").first().textContent()) === "Chorus", "Chorus op het eerste vak (voor Reverb)");
await place("instruments");
// Links op de strook: met meer sporen schuift de master onder de rand van de panelen.
r = await drag("Keys", ".mixer:not(.inspector) .strip.master", { noDrop: true, dx: 12 });
ok(r.bad && r.hint === "Instruments go on a track", "master: geen instrument", JSON.stringify(r));
r = await drag("Keys", '.mixer:not(.inspector) .strip[data-strip="__click"]', { noDrop: true });
ok(r.bad, "Click-strook neemt niets", JSON.stringify(r));
const strips = await p.locator(strip).count();
r = await drag("Pluck", ".mixer:not(.inspector) .addstrip", { direct: true });
await settle();
ok(r.hint === "New track with Pluck" && (await p.locator(strip).count()) === strips + 1, "naast de stroken: nieuw spoor", JSON.stringify(r));

// 10. Inspector (in Edit).
await cmd("showEdit");
await settle();
await p.locator(`${TRK} .hd .nm`).first().click();
await cmd("inspector");
await settle();
await place("effects");
r = await drag("Phaser", ".mixer.inspector .strip:not(.master)");
ok(r.hint === `Add Phaser to ${tname}`, "label: inspector", JSON.stringify(r));
await settle();
ok(/Phaser/.test(await p.locator(".mixer.inspector .strip:not(.master) .sec.ins").innerText()), "Phaser in de inspector");
await cmd("inspector");

// 11. Rack.
await cmd("rack");
await settle();
const cols = await p.locator(".rack .rkcol").count();
r = await drag("Flanger", ".rack .rkbody", { dx: 4 });
ok(r.hint === `Add Flanger to ${tname}`, "label: rack", JSON.stringify(r));
await settle();
const rk = await p.locator(".rack .rkcol .rkt").allTextContents();
ok(rk.length === cols + 1 && rk[0] === "Flanger", "Flanger vooraan in het rack", rk.join(", "));
await cmd("rack");

// 12. Session: een kolom.
await cmd("sessionView");
await p.waitForTimeout(600);
await place("instruments");
r = await drag("Pad", ".sessview .svtitle:not(.main)", { shift: true });
ok(r.hint === `Layer Pad on ${tname}`, "label: Session-kolom", JSON.stringify(r));
await settle();
await cmd("sessionView");
await settle();
ok((await p.locator(`${TRK} .instbtn .laycount`).first().textContent()) === "3", "Session: een derde laag");

// 13. Plug-ins (alleen in de app): een instrument-plug-in als laag en op de lege plek.
if (APP) {
  // Plug-ins staan per maker ingeklapt: zoeken.
  const q = p.locator(".brw .bq input");
  await q.fill("Surge");
  await settle();
  r = await drag("Surge XT", ".lanefill");
  await settle();
  ok(r.hint === "New track with Surge XT" && /Surge XT/.test(await p.locator(`${TRK} .hd .nm`).last().textContent()), "Surge XT: nieuw spoor", JSON.stringify(r));
  r = await drag("Surge XT", `${TRK} > .tl`, { shift: true });
  await settle();
  ok((await p.locator(`${TRK} .instbtn .laycount`).first().textContent()) === "4", "Surge XT als vierde laag");
  await q.fill("Pro-Q");
  await settle();
  r = await drag("Pro-Q 3", `${TRK} .hd`);
  ok(r.hint === `Add Pro-Q 3 to ${tname}`, "label: effect-plug-in", JSON.stringify(r));
}

const snag = await p.getByText("This screen hit a snag").count();
ok(!snag, "geen foutscherm");
await done(ctx, errors);
