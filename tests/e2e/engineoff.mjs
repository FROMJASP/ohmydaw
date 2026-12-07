// Motor uit (client_errors 20, 0.227.0 op Windows: "Unhandled: the audio engine is off"). Een motorcommando dat
// weigert omdat de motor niet draait is een gewone toestand: geen melding naar /api/client-error. Zonder handeling
// van de gebruiker (poll, openen van een project) blijft het stil; na een klik of toets een eigen melding in de
// studio. Een echte fout gaat wel naar de log (controle dat de wacht luistert). In de nagebootste app.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 900 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(2000);

const reports = [];
p.on("request", (r) => { if (/\/api\/client-error/.test(r.url())) reports.push(r.postData() ?? ""); });
const toast = () => p.locator(".toasts", { hasText: "audio engine is off" }).count();
// Zoals Tauri: een commando dat weigert geeft een string, en niemand vangt hem.
const offCall = () => p.evaluate(() => { window.__TAURI_INTERNALS__.invoke("engine_x").then(() => Promise.reject("the audio engine is off")); });

// Zonder handeling: stil.
await p.waitForTimeout(2500);
await offCall();
await p.waitForTimeout(800);
ok(reports.length === 0, "motor uit zonder handeling: niet in de log", reports.join(" | "));
ok((await toast()) === 0, "motor uit zonder handeling: geen melding");

// Na een toets: een eigen melding, nog steeds niet in de log.
await p.keyboard.press("Shift");
await offCall();
await p.waitForTimeout(800);
ok((await toast()) === 1, "motor uit na een toets: eigen melding");
ok(reports.length === 0, "motor uit na een toets: niet in de log", reports.join(" | "));

// Een echte fout zonder catch gaat wel naar de log.
await p.evaluate(() => { Promise.reject(new Error("engineoff-proef")); });
await p.waitForTimeout(1500);
ok(reports.some((r) => r.includes("engineoff-proef")), "een echte fout gaat wel naar de log", String(reports.length));

// De proeffout zelf is geen paginafout van de studio.
await done(ctx, errors.filter((e) => !e.includes("engineoff-proef")));
