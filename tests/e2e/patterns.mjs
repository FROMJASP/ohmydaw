// Patterns (9-12-2026, Jasper: "het werken met patterns ... zoals in fl studio", met een beeld van de Loop Starter in de
// channel rack). De knop Patterns in de balk opent de drumsequencer; zonder drumspoor komt er een spoor "Drums" bij.
// Een genre kiezen zet het patroon (trap: twee maten) en, met "Set tempo" aan, het tempo van het stuk.
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open();
await newProject(p);

const tempo = () => p.evaluate(() => Number(document.querySelector(".tempobox")?.textContent?.match(/\d+(\.\d+)?/)?.[0] ?? 0));
const hitsOf = (row) => p.evaluate((n) => {
  const rows = [...document.querySelectorAll(".drumed .rows .pr")];
  const r = rows.find((x) => x.querySelector(".pn")?.textContent?.trim().toLowerCase().startsWith(n));
  return r ? [...r.querySelectorAll(".st")].filter((s) => /\b(on|acc|ghost)\b/.test(s.className)).map((s) => Number(s.dataset.step)) : null;
}, row);

ok(await p.locator(".tools .patbtn").count() === 1, "knop Patterns staat in de balk");
const before = (await p.locator(".lane.trk").count());
await p.locator(".tools .patbtn").click();
await p.waitForTimeout(400);
ok(await p.locator(".drumed").count() === 1, "de sequencer gaat open");
ok((await p.locator(".lane.trk").count()) === before + 1, "zonder drumspoor komt er een spoor bij");
ok(await p.locator(".tools .patbtn.on").count() === 1, "de knop licht op zolang de sequencer open is");

// Genre Trap met Set tempo aan (standaard).
ok(await p.locator(".drumed .gtempo.on").count() === 1, "Set tempo staat standaard aan");
await p.locator(".drumed .genre .osel").click();
await p.locator(".selmenu [role=option], .selmenu button").filter({ hasText: /^Trap$/ }).first().click();
await p.waitForTimeout(300);
ok(await tempo() === 140, "trap zet het tempo op 140", String(await tempo()));
ok((await p.locator(".drumed .seg .b.on").first().textContent())?.trim() === "32", "trap beslaat 32 stappen");
const clap = await hitsOf("clap");
ok(JSON.stringify(clap) === JSON.stringify([8, 24]), "clap op 3 van elke maat", JSON.stringify(clap));

// Het rack (ronde 2): elke klank een eigen kleur, het wiel zet hoe hard, rechtsklik op het lampje is solo.
ok(await p.locator(".drumed.rack .rk-ruler .rk-n.bar").count() === 2, "tellen boven de stappen, met de maten vet");
const kick0 = p.locator(".drumed .pr:has(.pn) .st[data-v]").first();
const v0 = Number(await kick0.getAttribute("data-v"));
await kick0.hover();
await p.mouse.wheel(0, -100);
await p.waitForTimeout(200);
const v1 = Number(await p.locator(".drumed .pr:has(.pn) .st[data-v]").first().getAttribute("data-v"));
ok(v1 > v0, "wiel omhoog boven een stap maakt hem harder", `${v0} -> ${v1}`);
await p.locator(".drumed .pr:has(.pn)").nth(1).locator(".rk-led").click({ button: "right" });
await p.waitForTimeout(200);
ok(await p.locator(".drumed .pr.muted").count() === 7, "rechtsklik op het lampje: alleen die klank speelt");
await p.locator(".drumed .pr:has(.pn)").nth(1).locator(".rk-led").click({ button: "right" });
await p.waitForTimeout(200);
ok(await p.locator(".drumed .pr.muted").count() === 0, "nog eens: alles speelt weer");

// + Klank: nog een Tom low erbij, en via rechtsklik weer weg.
const padsN = () => p.locator(".drumed .pr .pn").count();
const n0 = await padsN();
await p.locator(".drumed .rk-addsnd").click();
await p.locator(".ctxmenu").getByText("Tom low", { exact: true }).click();
await p.waitForTimeout(200);
ok((await padsN()) === n0 + 1, "+ Klank zet een klank erbij", `${n0} -> ${await padsN()}`);
const added = p.locator(".drumed .pr .pn").last();
await added.click({ button: "right" });
await p.locator(".ctxmenu").getByText("Remove sound", { exact: true }).click();
await p.waitForTimeout(200);
ok((await padsN()) === n0, "rechtsklik > Remove sound haalt hem weg");

// Set tempo uit: House laat het tempo staan en gaat terug naar 16 stappen.
await p.locator(".drumed .gtempo").click();
await p.locator(".drumed .genre .osel").click();
await p.locator(".selmenu [role=option], .selmenu button").filter({ hasText: /^House$/ }).first().click();
await p.waitForTimeout(300);
ok(await tempo() === 140, "met Set tempo uit blijft het tempo", String(await tempo()));
ok((await p.locator(".drumed .seg .b.on").first().textContent())?.trim() === "16", "house beslaat 16 stappen");
ok(await p.evaluate(() => localStorage.getItem("ohmydaw-groove-tempo")) === "0", "Set tempo uit wordt onthouden");

// Nog eens de knop: dicht. Dan de sneltoets: weer open, op hetzelfde spoor (geen tweede drumspoor).
await p.locator(".tools .patbtn").click();
await p.waitForTimeout(300);
ok(await p.locator(".drumed").count() === 0, "tweede klik sluit de sequencer");
await p.locator(".tl").first().click({ position: { x: 40, y: 10 } }).catch(() => {});
await p.keyboard.press(process.platform === "darwin" ? "Meta+Alt+KeyD" : "Control+Alt+KeyD");
await p.waitForTimeout(400);
ok(await p.locator(".drumed").count() === 1, "Mod+Alt+D opent hem weer");
ok((await p.locator(".lane.trk").count()) === before + 1, "geen tweede drumspoor");

// Slepen naar de tijdlijn (10-12-2026): op het drumspoor een blok erbij, op een lege plek een nieuw drumspoor.
const drumLane = p.locator(".workmain .lane.trk:has(.drumhit)").first();
const clipsNow = () => drumLane.locator(".clip").count();
const c0 = await clipsNow();
const lanes0 = await p.locator(".lane.trk").count();
const tl = drumLane.locator(".tl").first();
const tb = await tl.boundingBox();
await p.locator(".drumed .rk-grab").dragTo(tl, { targetPosition: { x: 300, y: tb.height / 2 } });
await p.waitForTimeout(400);
ok((await clipsNow()) > c0, "patroon op het drumspoor: een blok erbij", `${c0} -> ${await clipsNow()}`);
ok((await p.locator(".lane.trk").count()) === lanes0, "geen nieuw spoor");
const fill = p.locator(".lane.lanefill .tl").first();
await p.locator(".drumed .rk-grab").dragTo(fill, { targetPosition: { x: 80, y: 20 } });
await p.waitForTimeout(500);
ok((await p.locator(".lane.trk").count()) === lanes0 + 1, "op een lege plek: een nieuw drumspoor");
ok(await p.locator(".workmain .lane.trk:has(.drumhit)").count() === 2, "het nieuwe spoor is een drumspoor");

await done(ctx, errors);
