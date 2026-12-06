// Kanaalnamen van de kaart (docs/channelnames.md), in de bevroren app met een kaart zoals een UAD (32 in, 36 uit):
// de ingangskeuze toont "1 Mic/Line 1" in groepen per stam met een zoekveld, de uitgangen "3-4 Phones 1 L/R".
// Opgeslagen wordt het kanaalnummer. OLD=1: een app zonder namen; dan precies zoals vroeger ("In 11", "Out 3-4").
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const OLD = !!process.env.OLD;
const { ctx, p, errors } = await open({ width: 1440, height: 900 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await ctx.addInitScript(
  ([old]) => {
    const n = (stem, k) => Array.from({ length: k }, (_, i) => `${stem} ${i + 1}`);
    const lr = (stem) => [`${stem} L`, `${stem} R`];
    window.__engineInfo = {
      inputChannels: 32, outputChannels: 36, inputName: "UAD Apollo x8p", outputName: "UAD Apollo x8p",
      ...(old ? {} : {
        inputNames: [...n("Mic/Line", 8), ...lr("S/PDIF"), ...n("ADAT", 16), ...n("Virtual", 6)],
        outputNames: [...lr("Monitor"), ...lr("Phones 1"), ...lr("Phones 2"), ...n("Line", 8), ...n("ADAT", 16), ...n("Virtual", 6)],
      }),
    };
  },
  [OLD],
);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.waitForTimeout(1500);
const project = () => p.evaluate(async () => {
  const db = await new Promise((res) => { const r = indexedDB.open("makemusic"); r.onsuccess = () => res(r.result); });
  const all = await new Promise((res) => { const q = db.transaction("projects").objectStore("projects").getAll(); q.onsuccess = () => res(q.result); });
  return all.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]?.data;
});

await p.locator(".views.seg .b", { hasText: "Mix" }).click();
await p.waitForTimeout(600);
const strip = p.locator(".mixer:not(.inspector) .strip:not(.master)").filter({ has: p.locator(".slot.outsel") }).first();
// Meeluisteren zet de ingang van de motor open: dan komen de ingangen (en hun namen) binnen.
await strip.locator("button.b.inp").first().click();
await p.waitForTimeout(800);

// Ingangen.
const inp = strip.locator(".osel.slot.inp").first();
await inp.click();
await p.waitForTimeout(300);
const menu = p.locator(".selmenu");
ok((await menu.locator(".selsearch").count()) === 1, "32 ingangen: zoekveld in de keuze");
const groups = await menu.locator(".selgrp").allInnerTexts();
const texts = (await menu.locator("button[role=option]").allInnerTexts()).map((t) => t.replace("✓", "").replace(/\s+/g, " ").trim());
if (OLD) {
  ok(groups.length === 0, "zonder namen geen groepen", JSON.stringify(groups));
  ok(texts[0] === "In 1" && texts.includes("In 1-2") && texts.length === 32 + 16, "zonder namen de oude lijst", JSON.stringify(texts.slice(0, 3)));
} else {
  ok(JSON.stringify(groups.map((g) => g.toUpperCase())) === JSON.stringify(["MIC/LINE", "S/PDIF", "ADAT", "VIRTUAL"]), "groepen per stam", JSON.stringify(groups));
  ok(texts[0] === "1 Mic/Line 1", "nummer en naam", texts[0]);
  ok(texts.includes("9-10 S/PDIF L/R"), "paar met gemeenschappelijke stam", JSON.stringify(texts.filter((t) => t.includes("S/PDIF"))));
  ok(texts.includes("1-2 Mic/Line 1/2"), "paar met nummers");
  ok(texts.length === 32 + 16, "alle kanalen en paren", texts.length);
}
// DEVLOG=1: het beeld voor de devlog (de lijst met de namen, net onder de ADAT-kop gescrold).
if (process.env.DEVLOG && !OLD) {
  await menu.locator(".selgrp", { hasText: /adat/i }).scrollIntoViewIfNeeded();
  await menu.evaluate((m) => { m.scrollTop -= 140; });
  await p.waitForTimeout(150);
  const mb = await menu.boundingBox(), sb = await strip.boundingBox();
  const x = Math.max(0, Math.min(sb.x, mb.x) - 16), y = Math.max(0, Math.min(sb.y, mb.y) - 16);
  await p.screenshot({ path: "public/devlog/channelnames.jpg", quality: 85, clip: { x, y, width: Math.max(sb.x + sb.width, mb.x + mb.width) - x + 16, height: Math.min(900, Math.max(sb.y + sb.height, mb.y + mb.height)) - y } });
}
// Zoeken en kiezen met Enter: de eerste die past.
await menu.locator(".selsearch").fill(OLD ? "In 11" : "adat 3");
await p.waitForTimeout(150);
const found = (await menu.locator("button[role=option]").allInnerTexts()).map((t) => t.replace("✓", "").replace(/\s+/g, " ").trim());
ok(found[0] === (OLD ? "In 11" : "13 ADAT 3"), "zoeken vindt het kanaal", JSON.stringify(found.slice(0, 4)));
await p.keyboard.press("Enter");
await p.waitForTimeout(1200);
const tr0 = (await project())?.tracks?.[0];
ok(tr0?.channel === (OLD ? 10 : 12) && !tr0?.stereo, "opgeslagen is het kanaalnummer", JSON.stringify({ channel: tr0?.channel, stereo: tr0?.stereo }));
ok(((await inp.innerText()).replace(/\s+/g, " ").trim()) === (OLD ? "In 11" : "13 ADAT 3"), "de keuze toont het", await inp.innerText());

// Uitgangen: het uitgangsvak van de strook.
await strip.locator(".slot.outsel").click();
await p.waitForTimeout(200);
const outs = (await p.locator(".ctxmenu button").allInnerTexts()).map((t) => t.replace("✓", "").trim());
const want = OLD ? ["Out 3-4", "Out 5-6"] : ["3-4 Phones 1 L/R", "5-6 Phones 2 L/R", "7-8 Line 1/2"];
ok(want.every((w) => outs.includes(w)), "uitgangsparen met naam", JSON.stringify(outs.slice(0, 6)));
await p.locator(".ctxmenu button", { hasText: want[0] }).first().click();
await p.waitForTimeout(1200);
ok((await project())?.tracks?.[0]?.output === 2, "opgeslagen is het uitgangskanaal");
ok((await strip.locator(".slot.outsel").innerText()).trim() === want[0], "uitgangsvak toont de naam", await strip.locator(".slot.outsel").innerText());

await done(ctx, errors);
