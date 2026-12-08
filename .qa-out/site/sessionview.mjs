// Session View (docs/sessionview.md), als weergave naast Edit en Mix. Met een nagebootste motor: een MIDI-blok naar de sessie sturen, het vak starten
// (stil: afspelen vanaf de maat van de cursor, de clip herhaald in wat de motor krijgt), tijdens het spelen het spoor
// stoppen (nieuw arrangement, de noten houden op na de volgende maat) en met ● bij Stop alles op de tijdlijn (één undo).
// node .qa-out/site/sessionview.mjs [basis-url]   DEVLOG=1 maakt het devlog-beeld.
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://localhost:4027";
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 860 } });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
await ctx.addInitScript(() => {
  const SR = 48000;
  window.__specs = [];
  window.__calls = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  let playing = false;
  window.__TAURI_INTERNALS__ = {
    plugins: { event: { unregisterListener: () => {} } }, metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => 0, unregisterListener: () => {}, unregisterCallback: () => {}, convertFileSrc: (x) => x,
    invoke: async (cmd, args) => {
      const info = { sampleRate: SR, bufferFrames: 256, inputChannels: 2, outputChannels: 2, inputName: "Fake", outputName: "Fake" };
      if (cmd.startsWith("engine_play") || cmd === "engine_stop") window.__calls.push([cmd, args]);
      if (cmd === "engine_set_arrangement") window.__specs.push(args.spec);
      switch (cmd) {
        case "plugin:app|version": return "0.14.0";
        case "engine_start": case "engine_ensure": return info;
        case "engine_play_range": playing = true; return null;
        case "engine_stop": playing = false; return null;
        case "engine_missing_samples": return [];
        case "engine_status_bin": throw new Error("command not found");
        case "engine_capture_peaks": return { sampleRate: SR, hop: 480, total: 0, oldest: 0, first: 0, peaks: [], channels: [], keepSeconds: 0 };
        // Spelend staat de motor op 5 s: maat 2,5 bij 120 bpm.
        case "engine_status": return { playing, frame: playing ? SR * 5 : 0, position: { bar: 0, beat: 0, fraction: 0 }, recording: false, peaks: [0, 0], trackPeaks: [], masterPeaks: [0, 0], outputLatencyMs: 0, inputLatencyMs: 0, dropouts: 0, bufferFrames: 256, laps: 0 };
        case "engine_devices": return [{ id: "coreaudio:x", host: "CoreAudio", name: "Fake", inputChannels: 2, outputChannels: 2, sampleRates: [48000], bufferMin: 15, bufferMax: 4096, defaultInput: true, defaultOutput: true }];
        default: return null;
      }
    },
  };
});
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => { errors.push(e.message); console.log("FOUT", e.message); });
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) fails++; console.log(`${cond ? "OK  " : "FOUT"} ${name} ${extra}`); };
await p.goto(`${base}/studio`, { waitUntil: "networkidle" });
await p.getByRole("button", { name: /new project/i }).first().click().catch(() => {});
await p.getByRole("button", { name: /create/i }).first().click();
await p.waitForURL(/studio\/(local|project)/);
await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await p.waitForTimeout(1500);
const mod = process.platform === "darwin" ? "Meta" : "Control";

// Een MIDI-blok met een noot.
const lane0 = await p.locator(".lane.trk[data-track] > .tl").first().boundingBox();
await p.mouse.dblclick(lane0.x + 10, lane0.y + lane0.height - 8);
await p.waitForTimeout(700);
const g = await p.locator(".proll .prgrid").boundingBox();
await p.mouse.click(g.x + 3, g.y + (127 - 60) * 12 + 6);
await p.waitForTimeout(500);
await p.keyboard.press("Escape");
const clip = p.locator(".clip.mc").first();
const cb = await clip.boundingBox();
await p.mouse.click(cb.x + cb.width / 2, cb.y + 4, { button: "right" });
await p.getByText("Send to session", { exact: true }).click();
await p.waitForTimeout(500);
// De Session staat in Edit | Mix | Session; het MIDI-blok staat in het eerste vak.
await p.locator(".tools .sessbtn").click();
await p.waitForTimeout(500);
ok("Session is de weergave", (await p.locator(".sessview").count()) === 1 && (await p.locator(".lane.trk").count()) === 0);
ok("clip in het eerste vak", (await p.locator(".svslot.full").count()) === 1);
ok("Main-kolom met scène", (await p.locator(".svscene[data-scene]").count()) >= 1 && (await p.locator(".svtitle.main").count()) === 1);
ok("mixer onder de kolommen", (await p.locator(".svmix .svstrip .mfader").count()) >= 2);
ok("nieuw: acht scènes zoals Ableton", (await p.locator(".svscene[data-scene]").count()) === 8);
// + onder de scènes voegt er een toe; een leeg vak heeft een stopknop, een scherp spoor een opnameknop.
await p.locator(".svscene.add").click({ force: true });
await p.waitForTimeout(300);
ok("scène erbij", (await p.locator(".svscene[data-scene]").count()) === 9);
ok("leeg vak met stopknop", (await p.locator(".svslot.empty .svslotstop").count()) >= 1);
await p.locator(".svmix .svstrip").first().locator("button.rec, .rec").first().click().catch(() => {});
await p.waitForTimeout(300);
ok("scherp: opnameknop in het lege vak", (await p.locator(".svslot.empty .svslotrec").count()) >= 1);
await p.locator(".svmix .svstrip").first().locator("button.rec, .rec").first().click().catch(() => {});
await p.waitForTimeout(300);

// Stil: een klik op het driehoekje start het afspelen en de motor krijgt de clip herhaald.
await p.evaluate(() => { window.__calls.length = 0; window.__specs.length = 0; });
await p.locator(".svslot.full .svlaunch").dispatchEvent("pointerdown", { button: 0 });
await p.waitForTimeout(1200);
const calls = await p.evaluate(() => window.__calls);
ok("afspelen gestart", calls.some(([c]) => c === "engine_play_range"), JSON.stringify(calls.map(([c]) => c)));
const notesIn = (spec) => (spec?.tracks ?? []).reduce((n, t) => n + (t.notes?.length ?? 0), 0);
const first = await p.evaluate(() => window.__specs.at(-1));
ok("clip herhaald in de motor", notesIn(first) > 10, String(notesIn(first)));
await p.waitForTimeout(300);
ok("vak speelt (groen, voortgang)", (await p.locator(".svslot.on").count()) === 1 && (await p.locator(".svpie.playing").count()) === 1);

// Spelend (5 s in): ■ stopt het spoor op de volgende maat, de motor krijgt meteen een nieuw arrangement.
await p.evaluate(() => (window.__specs.length = 0));
await p.locator(".svstop").first().click();
await p.waitForTimeout(800);
const second = await p.evaluate(() => window.__specs.at(-1));
ok("nieuw arrangement na stoppen", !!second);
ok("noten houden op na de volgende maat", notesIn(second) > 0 && notesIn(second) <= 3, String(notesIn(second)));
ok("wacht en knippert", (await p.locator(".svstop.queued").count()) === 1);

// ● aan en Stop: wat klonk (tot de maat van de stop) komt op de tijdlijn, één undo-stap.
await p.locator(".svbar .svrec").click();
await p.keyboard.press("Space");
await p.waitForTimeout(900);
await p.locator(".tools .views button", { hasText: "Edit" }).click();
await p.waitForTimeout(600);
const after = await p.locator(".clip.mc").count();
ok("opgenomen op de tijdlijn (een blok per herhaling)", after === notesIn(second), `${after} blokken, ${notesIn(second)} noten`);
await p.keyboard.press(`${mod}+z`);
await p.waitForTimeout(600);
ok("één undo terug", (await p.locator(".clip.mc").count()) === 1);

// Terug naar Session: clip kiezen, launch mode Toggle: een tweede klik stopt.
await p.locator(".tools .sessbtn").click();
await p.waitForTimeout(400);
await p.locator(".svbar .svrec").click();
await p.locator(".svslot.full .svname").click();
await p.waitForTimeout(200);
ok("Clip-paneel onderin", (await p.locator(".svclip").count()) === 1);
const sel = async (label, value) => {
  await p.locator(".svclip .svfield", { hasText: label }).locator(".osel").first().click();
  await p.waitForTimeout(150);
  await p.locator(".ctxmenu, .oselmenu, [role=listbox]").last().getByText(value, { exact: true }).click();
  await p.waitForTimeout(250);
};
await sel("Mode", "Toggle");
await p.evaluate(() => { window.__calls.length = 0; window.__specs.length = 0; });
await p.locator(".svslot.full .svlaunch").dispatchEvent("pointerdown", { button: 0 });
await p.waitForTimeout(900);
ok("Toggle: eerste klik start", notesIn(await p.evaluate(() => window.__specs.at(-1))) > 10);
await p.evaluate(() => (window.__specs.length = 0));
await p.locator(".svslot.full .svlaunch").dispatchEvent("pointerdown", { button: 0 });
await p.waitForTimeout(900);
ok("Toggle: tweede klik stopt", notesIn(await p.evaluate(() => window.__specs.at(-1))) <= 3);
await p.keyboard.press("Space");
await p.waitForTimeout(500);

// Scènes: Cmd+D op het vak kopieert de clip naar het vak eronder, een tweede scène erbij.
await p.locator(".svslot.full .svname").first().click();
await p.keyboard.press(`${mod}+d`);
await p.waitForTimeout(500);
ok("Mod+D dupliceert de clip naar het vak eronder", (await p.locator(".svslot.full").count()) === 2 && (await p.locator(".svscene[data-scene]").count()) === 9);
await p.locator(".svscene.add").click({ force: true });
await p.waitForTimeout(300);
// Follow action op de eerste: Next na 1 maat; de motor speelt dan na 1 maat de tweede clip.
await p.locator(".svslot.full .svname").first().click();
await p.locator(".svclip .svbox", { hasText: "Follow actions" }).locator(".osel").first().click();
await p.waitForTimeout(150);
await p.locator(".ctxmenu, .oselmenu, [role=listbox]").last().getByText("Next", { exact: true }).click();
await p.waitForTimeout(300);
ok("gestreept driehoekje bij een follow action", (await p.locator(".svslot.follows").count()) === 1);
ok("knop Follow actions in de balk", (await p.locator(".svbar .svfollow.on").count()) === 1);
// Slepen van een clip naar een ander vak (verplaatsen).
const src = p.locator(".svslot.full").nth(1);
const dst = p.locator(".svslot.empty").last();
const [srcKey, dstKey] = [await src.getAttribute("data-slot"), await dst.getAttribute("data-slot")];
await src.dragTo(dst);
await p.waitForTimeout(500);
const cls = (k) => p.locator(`[data-slot="${k}"]`).getAttribute("class");
ok("slepen verplaatst de clip", (await p.locator(".svslot.full").count()) === 2 && (await cls(srcKey)).includes("empty") && (await cls(dstKey)).includes("full"));
// Scène starten met het driehoekje in Main.
await p.evaluate(() => { window.__calls.length = 0; window.__specs.length = 0; });
await p.locator(".svscene[data-scene] .svlaunch").first().click();
await p.waitForTimeout(900);
ok("scène starten speelt", (await p.evaluate(() => window.__calls)).some(([c]) => c === "engine_play_range"));
// Dubbelklik op een leeg vak van een spoor met een instrument: een lege MIDI-clip van een maat (zoals Ableton); Delete haalt hem weg.
const fullBefore = await p.locator(".svslot.full").count();
const firstCol = (await p.locator(".svslot.full").first().getAttribute("data-slot")).split(":")[0];
const emptyVak = p.locator(`.svslot.empty[data-slot^="${firstCol}:"]`).last();
const emptyKey = await emptyVak.getAttribute("data-slot");
await emptyVak.dblclick({ position: { x: 60, y: 8 } });
await p.waitForTimeout(400);
ok("dubbelklik maakt een MIDI-clip", (await p.locator(".svslot.full").count()) === fullBefore + 1 && (await cls(emptyKey)).includes("full") && (await cls(emptyKey)).includes("picked"));
await p.keyboard.press("Delete");
await p.waitForTimeout(400);
ok("Delete haalt hem weg", (await p.locator(".svslot.full").count()) === fullBefore);
await p.keyboard.press("ArrowUp");
await p.waitForTimeout(200);
ok("pijltje kiest het vak erboven", (await p.locator(".svslot.picked").count()) === 1 && (await p.locator(".svslot.picked").getAttribute("data-slot")) !== emptyKey);
if (process.env.DEVLOG || process.env.SHOT) {
  await p.waitForTimeout(400);
  await p.locator(".sessview").screenshot({ path: process.env.SHOT ?? "public/devlog/session.jpg", quality: 85 });
}
await p.keyboard.press("Space");
await p.waitForTimeout(300);
// Tab-commando (sessionView) wisselt terug naar de vorige weergave.
await p.evaluate(() => window.__ohmydawTest?.cmd("sessionView"));
await p.waitForTimeout(400);
ok("sessionView wisselt terug", (await p.locator(".sessview").count()) === 0);
ok("geen fouten", errors.length === 0, errors.join(" | "));
await b.close();
console.log(fails ? `\n${fails} FOUT` : "\nalles OK");
process.exit(fails ? 1 : 0);
