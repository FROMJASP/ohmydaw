// Een instrument-plug-in bij stilstand (23-12-2026: Splice Sounds stond op 120 BPM in een project van 92 en bleef laden).
// De motor laat een plug-in met een open venster doorrekenen (engine/examples/open_window.rs); het scherm geeft daarvoor het
// tempo en de mix ook door als er niet gespeeld wordt.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 800 });
await ctx.addInitScript(() => {
  localStorage.setItem("ohmydaw-test", "1");
  localStorage.setItem("ohmydaw-dev-engine", "new");
  localStorage.setItem("ohmydaw-plugins", JSON.stringify({ plugins: [{ format: "vst3", id: "AAAA", path: "/Lib/Splice.vst3", name: "Splice", vendor: "S", version: "1", features: ["instrument"] }], failed: [], scannedAt: 1 }));
});
const { url } = await newProject(p);
await p.waitForTimeout(900);
await p.evaluate(() => new Promise((res, rej) => {
  const rq = indexedDB.open("makemusic");
  rq.onerror = () => rej(rq.error);
  rq.onsuccess = () => {
    const st = rq.result.transaction("projects", "readwrite").objectStore("projects");
    st.getAll().onsuccess = (e) => {
      const row = e.target.result[0];
      row.data.tracks[0].instrument = { type: "plugin", plugin: { format: "vst3", id: "AAAA", path: "/Lib/Splice.vst3", name: "Splice" } };
      st.put(row, row.id).onsuccess = () => res();
    };
  };
}));
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(2000);
const tempos = () => p.evaluate(() => (window.__tempos ?? []).map((t) => t.map.sections[0].bpm));
const specs = () => p.evaluate(() => (window.__specs ?? []).map((s) => ({ inst: s.tracks[0].instrument?.type, db: s.tracks[0].volumeDb, audible: s.tracks[0].audible })));
ok((await specs()).at(-1)?.inst === "plugin", "de plug-in is geladen zonder Play", JSON.stringify((await specs()).at(-1)));
ok((await tempos()).length > 0, "het tempo ging naar de motor zonder Play", JSON.stringify(await tempos()));
await p.locator(".tempowrap .v.tempo").first().click();
await p.locator("input.v.edit.tempo").fill("97");
await p.locator("input.v.edit.tempo").press("Enter");
await p.waitForTimeout(500);
ok((await tempos()).at(-1) === 97, "een ander tempo in stilstand gaat mee", JSON.stringify(await tempos()));
await p.locator(".lane.trk[data-track]:not(.special) .b.mute").first().click();
await p.waitForTimeout(600);
ok((await specs()).at(-1)?.audible === false, "demp in stilstand werkt meteen", JSON.stringify((await specs()).at(-1)));
await done(ctx, errors);
