// Alle headless tests die een gerepareerde bug vasthouden, in Chromium en WebKit, één voor één.
// `pnpm test:e2e` tegen de statische build: `pnpm build:studio && node scripts/serve-studio.mjs 4097`.
// Een test hier toevoegen: een bestand in tests/e2e dat lib.mjs gebruikt, en zijn naam in TESTS.
import { spawn } from "node:child_process";

const TESTS = (process.env.E2E_TESTS ?? "appshell,menus,midireload,tuner,toasts,sweep,commands,capture,radial,browser,themes,rack,chains,export,missingplug,toolbar-app,customize,btnshape,dawheads,keys,pluginidle,explain,themesweep,setupwin,sessionbar,tracklook,compstyles,playhead,channelnames,layers,audioeditor,engineoff,multiband,amp,spectral,mbmeter,polyat,bugjacht9,lanedrag,headerside,patterns,czmode,mousefree,videotc,mixfit,livetempo,pluginscan,update,headfit").split(",");
const ENGINES = (process.env.ENGINES ?? "chromium,webkit").split(",");
const LIMIT = 180_000;
/** Langere tests: commands doet elke handeling (op CI in WebKit ruim drie minuten); themesweep meet 15 thema's op 8 plekken (ronde 5). */
const LIMITS = { commands: 420_000, themesweep: 900_000, headfit: 420_000 };

// Opwarmen: de eerste lading na het starten van de server is traag (alle stukken JavaScript koud).
{
  const { chromium, webkit } = await import("playwright");
  const BASE = process.env.E2E_BASE ?? "http://localhost:4097";
  for (const engine of ENGINES) {
    const b = await (engine === "webkit" ? webkit : chromium).launch();
    const p = await b.newPage();
    await p.goto(`${BASE}/studio/`, { waitUntil: "networkidle" }).catch(() => {});
    await p.getByRole("button", { name: /create/i }).first().click({ timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(3000);
    await b.close();
  }
}

/** Eén test; een test die faalt mag één keer opnieuw (een echte regressie faalt twee keer). */
function runOnce(engine, t) {
  return new Promise((res) => {
      const c = spawn("node", [`tests/e2e/${t}.mjs`], { env: { ...process.env, ENGINE: engine }, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      c.stdout.on("data", (d) => (out += d));
      c.stderr.on("data", (d) => (out += d));
      const limit = LIMITS[t] ?? LIMIT;
      const kill = setTimeout(() => { out += `\nte lang (meer dan ${limit / 1000} s)`; c.kill("SIGKILL"); }, limit);
      c.on("exit", (code) => {
        clearTimeout(kill);
        res({ code, out });
      });
  });
}

const failed = [];
for (const engine of ENGINES) {
  for (const t of TESTS) {
    const start = Date.now();
    let { code, out } = await runOnce(engine, t);
    if (code !== 0) {
      console.log(`(${engine} ${t} faalde, nog één keer)\n${out}`);
      ({ code, out } = await runOnce(engine, t));
      if (code !== 0) console.log(out);
    }
    console.log(`${code === 0 ? "OK  " : "FOUT"} ${engine} ${t} (${Math.round((Date.now() - start) / 1000)} s)`);
    if (code !== 0) failed.push(`${engine} ${t}`);
  }
}
if (failed.length) {
  console.log(`\nMislukt: ${failed.join(", ")}`);
  process.exit(1);
}
console.log("\nAlle headless tests geslaagd.");
