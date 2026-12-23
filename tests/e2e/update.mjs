// Bijwerken en afsluiten als er iets niet antwoordt (23-12-2026, Jasper: "hij loopt vast op downloaden en ik kan de app ook
// niet afsluiten"). Een download die stilvalt geeft een melding met uitwegen, opnieuw proberen werkt, het kruisje gaat via
// app_close, en een plug-in die zwijgt laat de vragen niet opstapelen.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 800 });
await ctx.addInitScript(() => {
  localStorage.setItem("ohmydaw-test", "1");
  localStorage.setItem("ohmydaw-dev-engine", "new");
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
await ctx.addInitScript(() => {
  // Windows: daar tekent de studio de vensterknoppen zelf.
  Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", configurable: true });
  window.__ohmydawUpdateStall = 1500;
  window.__silent = true;
  window.__invokeExtra = (cmd) => {
    if (cmd === "plugin:updater|check") return { rid: 7, currentVersion: "0.14.0", version: "9.9.9", date: null, body: "", rawJson: {} };
    // Het downloaden begint en er komt nooit iets.
    if (cmd === "plugin:updater|download") return window.__silent ? new Promise(() => {}) : 8;
    if (cmd === "plugin:updater|install") return null;
    if (cmd === "plugin:window|is_decorated" || cmd === "plugin:window|is_maximized") return false;
    if (cmd === "engine_plugin_status") return new Promise(() => {});
  };
});
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
const calls = (c) => p.evaluate((x) => window.__calls.filter((y) => y === x).length, c);
await p.getByRole("button", { name: "Update", exact: true }).click({ timeout: 15000 });
ok(await p.getByText("Downloading").count(), "downloaden is begonnen");
await p.getByText("The update didn't work", { exact: false }).waitFor({ timeout: 15000 }).catch(() => {});
ok(await p.getByText("The update didn't work", { exact: false }).count(), "een stille download wordt een melding");
ok(await p.getByRole("button", { name: "Download from the site" }).count(), "met een uitweg naar de site");
ok((await calls("plugin:updater|install")) === 0, "een opgegeven download installeert niets");
await p.evaluate(() => void (window.__silent = false));
await p.getByRole("button", { name: "Try again" }).click();
await p.getByRole("button", { name: "Update", exact: true }).click({ timeout: 8000 });
await p.waitForTimeout(1500);
ok((await calls("plugin:updater|install")) === 1, "opnieuw proberen installeert wel", String(await calls("plugin:updater|install")));
ok((await calls("engine_plugin_status")) <= 2, "een zwijgende plug-in: de vragen stapelen niet op", String(await calls("engine_plugin_status")));
await p.locator(".winbtns .close").click();
await p.waitForTimeout(300);
ok((await calls("app_close")) === 1, "het kruisje gaat via app_close");
await done(ctx, errors);
