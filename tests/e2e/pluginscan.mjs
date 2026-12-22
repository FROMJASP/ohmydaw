// Plug-ins zoeken (Jasper, 22-12-2026: "ik zie helemaal niks bij plugins geen manier om opnieuw te scannen gebruikers
// hebben geen idee welke map wordt gescant"). Een lege lijst van vroeger wordt vanzelf bijgewerkt, een net geïnstalleerde
// plug-in staat er na terugkomen in het venster, Rescan en Stop werken, en het mappenvenster toont en beheert de mappen.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await p.evaluate(() => localStorage.setItem("ohmydaw-plugins", JSON.stringify({ plugins: [], failed: [], scannedAt: 1 })));
await ctx.addInitScript(appInit);
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-dev-engine", "new"));
await ctx.addInitScript(() => {
  const V = "C:\\Program Files\\Common Files\\VST3";
  const f = (window.__plug = { files: [`${V}\\Splice Sounds.vst3`, `${V}\\Broken.vst3`], own: [], scans: [], slow: 0, fail: false, stop: false, revealed: null });
  window.__invokeExtra = async (cmd, args) => {
    switch (cmd) {
      case "plugins_folders": return { folders: [{ path: V, format: "vst3", exists: true }, { path: "C:\\Nope\\CLAP", format: "clap", exists: false }, ...f.own.map((path) => ({ path, format: null, exists: true }))], files: [...f.files], au: false };
      case "plugins_scan": {
        f.scans.push([...args.known]); f.stop = false;
        for (let t = 0; t < f.slow && !f.stop; t += 50) await new Promise((r) => setTimeout(r, 50));
        if (f.fail) throw "could not start";
        const todo = f.stop ? [] : f.files.filter((x) => !args.known.includes(x));
        const nm = (x) => x.split("\\").pop().replace(/\.\w+$/, "");
        return { plugins: todo.filter((x) => !x.includes("Broken")).map((x) => ({ format: "vst3", path: x, id: nm(x), name: nm(x), vendor: "Splice", version: "1", features: ["instrument"] })), failed: todo.filter((x) => x.includes("Broken")), files: todo };
      }
      case "plugins_scan_progress": return { done: 3, total: 12, current: `${V}\\Splice Sounds.vst3` };
      case "plugins_scan_cancel": f.stop = true; return null;
      case "plugins_folder_pick": f.own.push("D:\\My Plugs"); f.files.push("D:\\My Plugs\\Mine.vst3"); return "D:\\My Plugs";
      case "plugins_folder_forget": f.own = f.own.filter((x) => x !== args.path); f.files = f.files.filter((x) => !x.startsWith(args.path)); return null;
      case "plugins_folder_reveal": f.revealed = args.path; return null;
    }
  };
});
await p.goto(url, { waitUntil: process.env.E2E_WAIT ?? "networkidle" });
await p.waitForTimeout(2000);
await p.evaluate(() => window.__ohmydawTest.cmd("toggleBrowser"));
await p.waitForTimeout(300);
await p.locator('.brw .pl[data-place="plugins"]').click();
await p.waitForTimeout(800);
const bar = p.locator(".brw .pscan");
const text = () => bar.locator(".ps-t").textContent();
ok((await text()) === "1 plug-in", "een oude lege lijst wordt vanzelf bijgewerkt", await text());
ok((await bar.getByRole("button", { name: "Rescan", exact: true }).count()) === 1, "Rescan staat in de Browser");

// Een net geïnstalleerde plug-in: terug in het venster en hij staat er, zonder de rest opnieuw te openen.
await p.evaluate(() => { window.__plug.files.push("C:\\Program Files\\Common Files\\VST3\\New One.vst3"); window.dispatchEvent(new Event("focus")); });
await p.waitForTimeout(600);
ok((await text()) === "2 plug-ins", "nieuwe plug-in na terugkomen", await text());
ok((await p.evaluate(() => window.__plug.scans.at(-1).length)) === 2, "alleen het nieuwe bestand geopend");
const n = await p.evaluate(() => window.__plug.scans.length);
await p.evaluate(() => window.dispatchEvent(new Event("focus")));
await p.waitForTimeout(400);
ok((await p.evaluate(() => window.__plug.scans.length)) === n, "niets nieuw: niet opnieuw zoeken (ook niet voor een mislukte)");
await p.locator(".brw .br.dir", { hasText: "Splice" }).click();
ok((await p.locator(".brw .br.device").count()) === 2, "beide staan in de lijst");

// Rescan opent alles, toont voortgang en is te stoppen; de lijst blijft gewoon staan als je stopt.
await p.evaluate(() => { window.__plug.slow = 5000; });
await bar.getByRole("button", { name: "Rescan", exact: true }).click();
await p.waitForTimeout(900);
ok(/^Scanning 3\/12/.test(await text()), "voortgang", await text());
ok((await p.evaluate(() => window.__plug.scans.at(-1).length)) === 0, "Rescan slaat niets over");
await bar.getByRole("button", { name: "Stop", exact: true }).click();
await p.waitForTimeout(400);
ok((await text()) === "2 plug-ins", "Stop gooit de lijst niet leeg", await text());
await p.evaluate(() => { window.__plug.slow = 0; });

// Mappen: vaste mappen, een eigen map erbij en weer weg, wat overgeslagen is.
await bar.getByRole("button", { name: "Folders…", exact: true }).click();
const win = p.locator(".plugfold");
await p.waitForTimeout(500);
ok((await win.locator(".pf-row").count()) === 2, "de vaste mappen staan er");
ok((await win.locator(".pf-row.off").count()) === 1, "een map die er niet is staat gedimd");
ok((await win.locator(".pf-skip").textContent()) === "Broken.vst3", "overgeslagen bestand staat er");
await win.locator("button.pf-path:not(:disabled)").first().click();
ok((await p.evaluate(() => window.__plug.revealed))?.endsWith("VST3"), "een klik toont de map");
await win.locator(".pf-add").click();
await p.waitForTimeout(600);
ok((await win.locator('.pf-row[data-folder="D:\\\\My Plugs"] .pf-n').textContent()) === "1", "eigen map erbij, plug-in gevonden");
if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/pluginscan.png` });
await win.locator("button.pf-x").click();
await p.waitForTimeout(500);
ok((await text()) === "2 plug-ins" && (await win.locator(".pf-row").count()) === 2, "map weg, zijn plug-in ook", await text());
await p.keyboard.press("Escape");
await p.waitForTimeout(200);
ok((await win.count()) === 0, "Esc sluit het venster");

// Een zoekproces dat niet start zegt dat, in plaats van een lege lijst.
await p.evaluate(() => { window.__plug.fail = true; });
await bar.getByRole("button", { name: "Rescan", exact: true }).click();
await p.waitForTimeout(400);
ok((await text()) === "Scan failed", "een fout is te zien", await text());
ok((await p.locator(".brw .br.device").count()) === 2, "en de lijst blijft");
// Rechtsklik op de plek.
await p.locator('.brw .pl[data-place="plugins"]').click({ button: "right" });
ok((await p.locator(".ctxmenu").getByText("Plug-in folders…").count()) === 1, "rechtsklik kent de mappen");
await p.keyboard.press("Escape");
await done(ctx, errors);
