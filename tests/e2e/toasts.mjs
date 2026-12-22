// Meldingen sluiten met hun × (0.204.0): .toast had pointer-events none en `.x` zette met `all: unset`
// pointer-events terug op de erfwaarde, dus het kruisje was niet te raken. Elke soort melding met een
// kruisje: ontbrekende audio, Undo na het weggooien van een spoor, en een gewone melding. Echte klikken,
// geen force: wat de muis niet raakt faalt hier.
import { done, importWav, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 900 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await importWav(p);
await p.waitForTimeout(1500);

/** Klikt het kruisje van de melding die `sel` vindt en kijkt of hij weg is. */
async function closes(sel, what) {
  const t = p.locator(sel).first();
  ok((await t.count()) > 0 && (await t.isVisible()), `${what}: melding staat er`);
  const x = t.locator("button.x");
  ok((await x.count()) === 1, `${what}: heeft een kruisje`);
  // Raakt de muis het kruisje zelf? (elementFromPoint, zoals een klik)
  const hit = await x.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return at === el || el.contains(at);
  });
  ok(hit, `${what}: het kruisje is te raken`);
  await x.click({ timeout: 3000 }).catch((e) => ok(false, `${what}: klik op het kruisje`, e.message.split("\n")[0]));
  await p.waitForTimeout(400);
  ok((await p.locator(sel).count()) === 0, `${what}: weg na een klik op ×`);
}

// 1. Ontbrekende audio: het geluid uit IndexedDB halen en opnieuw openen.
await p.evaluate(async () => {
  const db = await new Promise((res) => { const r = indexedDB.open("makemusic", 2); r.onsuccess = () => res(r.result); });
  await new Promise((res) => { const t = db.transaction("takes", "readwrite"); t.objectStore("takes").clear(); t.oncomplete = res; });
  db.close();
});
await p.goto(url, { waitUntil: "networkidle" });
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.waitForTimeout(2500);
await closes(".toasts .toast.warn", "ontbrekende audio");

// 2. Undo-melding: een spoor weggooien (klik in de kop, Delete).
await p.evaluate(() => window.__ohmydawTest.cmd("newMono"));
await p.waitForTimeout(800);
await p.locator(".lane.trk[data-track]:not(.special) .hd .nm").last().click();
await p.keyboard.press("Delete");
await p.waitForTimeout(600);
await closes(".toasts .toast:has(button.b.dark):not(.warn)", "undo na weggooien");

// 3. Een gewone melding: een van deze commando's meldt iets (zonder motor of zonder keuze); welke het ook is,
// elke melding zonder knop ernaast moet met × dicht.
for (const c of ["joinRegions", "consolidate", "freezeTrack", "bounceInPlace", "quantizeAudio", "detectChords"]) {
  if ((await p.locator(".toasts .toast:not(.warn):not(:has(button.b))").count()) > 0) break;
  await p.evaluate((c) => window.__ohmydawTest.cmd(c), c).catch(() => {});
  await p.waitForTimeout(700);
  await p.keyboard.press("Escape");
}
if ((await p.locator(".toasts .toast:not(.warn):not(:has(button.b))").count()) > 0) await closes(".toasts .toast:not(.warn):not(:has(button.b))", "gewone melding");
else console.log("(geen gewone melding opgeroepen; ontbrekende audio en undo zijn getest)");

await done(ctx, errors);
