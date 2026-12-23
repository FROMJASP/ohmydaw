// Customize zonder venster (22-12-2026, Jasper: "eigenlijk zie ik het zo ontworpen dat het customize scherm rechts niet eens
// nodig is"). De stand geeft een balk onderin; klik op een ding en zijn keuzes staan in een kaartje ernaast. Theme, Mouse,
// Keys en Preferences openen ook los, zonder de stand. De stand zelf (slepen, aan en uit): czmode.mjs.
import { done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
await newProject(p);
const wait = (ms = 250) => p.waitForTimeout(ms);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
const menu = (id) => p.evaluate((x) => window.__ohmydawTest.menu(`cmd:${x}`), id);
const show = async (x) => {
  await p.evaluate((x) => window.dispatchEvent(new CustomEvent("studio:customize", { detail: { section: x } })), x);
  await wait();
};
const win = p.locator(".czwin");
const bar = p.locator(".czbar");
const section = async () => ((await win.count()) ? win.getAttribute("data-section") : null);
const mode = () => p.evaluate(() => document.documentElement.classList.contains("cz-mode"));

// Losse kaartjes: geen stand, dezelfde sneltoets sluit.
await menu("preferences");
await wait();
ok((await section()) === "prefs" && !(await mode()) && (await bar.count()) === 0, "Preferences opent los, de studio blijft gewoon werken", await section());
ok((await win.locator(".src a").count()) >= 1, "link naar de broncode staat er (AGPL)");
await menu("hotkeys");
await wait();
ok((await section()) === "keys", "Keyboard shortcuts opent Keys", await section());
ok((await win.locator(".hkpanel").count()) === 1 && (await win.locator(".hkpanel .mousemods").count()) === 0, "Keys zonder de muis");
await menu("hotkeys");
await wait();
ok((await win.count()) === 0, "dezelfde sneltoets nog eens sluit");

// De stand: de balk, de studio blijft even breed, geen paneel.
const width = () => p.evaluate(() => document.querySelector(".studio").getBoundingClientRect().width);
const w0 = await width();
await cmd("customizeLayout");
await wait(400);
ok((await mode()) && (await bar.count()) === 1 && (await win.count()) === 0, "Customize: alleen de balk");
ok((await width()) === w0, "de studio schuift niet opzij");
const bb = await bar.boundingBox();
ok(bb.x >= 0 && bb.x + bb.width <= 1600 && bb.height < 80, "de balk past op één regel", JSON.stringify(bb));
await bar.locator(".cz-hint").hover({ position: { x: 4, y: 6 } });
await p.mouse.down();
await p.mouse.move(bb.x + 200, bb.y - 300, { steps: 6 });
await p.mouse.up();
ok((await bar.boundingBox()).y < bb.y - 200, "de balk is te verslepen");

// Aanklikken: spoorkop, tijdlijn, takes (voorbeeldspoor), en het kaartje blijft in beeld.
const inView = async (what) => {
  const b = await win.boundingBox();
  ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= 1600 && b.y + b.height <= 950, `${what}: kaartje helemaal in beeld`, JSON.stringify(b));
};
const lane = p.locator(".workmain .lane.trk[data-track]:not(.special)").first();
await lane.locator(".hd .nm").click();
await wait();
ok((await section()) === "header", "klik op een spoorkop: Track header", await section());
await inView("spoorkop");
{
  const c = await win.boundingBox(), h = await lane.locator("> .hd").boundingBox();
  ok(c.x + c.width <= h.x + 1 || c.x >= h.x + h.width - 1, "het kaartje valt niet over de spoorkop", JSON.stringify([c, h]));
}
await lane.locator(".tl").click({ position: { x: 200, y: 20 } });
await wait();
ok((await section()) === "timeline", "klik op de tijdlijn: Timeline", await section());
const demo = p.locator("[data-cz-demo]");
ok((await demo.count()) === 0, "geen voorbeeldtakes zolang je er niet om vraagt");
await bar.locator('[data-cz="takes"]').click();
await wait();
ok((await demo.count()) === 1, "Takes in de balk: zonder eigen takes staat er een voorbeeld");
await demo.locator(".take:not(.compbar) .tl").first().click({ position: { x: 200, y: 10 } });
await wait();
ok((await section()) === "takes", "klik op een voorbeeldtake: Takes", await section());
await inView("takes");
const names = () => demo.locator(".take:not(.compbar) .tname").allTextContents();
const newest = await names();
await win.locator('[data-comping="logic"]').click();
await wait();
ok((await demo.locator(".tname.tag").count()) === 3 && (await demo.locator(".cletter").count()) === 1, "Logic: het voorbeeld toont gekleurde labels en een letter");
await win.locator('[data-comping="cubase"]').click();
await wait();
ok(JSON.stringify(await names()) !== JSON.stringify(newest) && (await demo.locator(".dim.grey").count()) > 0, "Cubase: oudste boven, ongebruikt zonder kleur", JSON.stringify(await names()));
await win.locator('[data-reset="takes"]').click();
await wait();
ok(JSON.stringify(await names()) === JSON.stringify(newest), "Reset zet Takes terug");
const saved = await p.evaluate(() => Object.keys(localStorage).filter((k) => localStorage.getItem(k)?.includes("__cz-demo")));
await demo.locator(".lane.trk .czlane").first().waitFor();
await bar.locator('[data-cz="takes"]').click();
await wait();
ok((await demo.count()) === 0, "Takes dicht: het voorbeeld is weg");
ok(saved.length === 0, "het voorbeeld wordt nergens bewaard");

// Region: klik op een voorbeeldregion hoort bij takes of regions, het kaartje Regions opent via zoeken.
await bar.locator(".cz-search input").fill("corners");
await wait(150);
ok((await bar.locator('.cz-hits [data-hit="look.corners"]').count()) === 1, "zoeken vindt Corners");
await bar.locator(".cz-search input").press("Enter");
await wait(300);
ok((await section()) === "regions", "Enter opent Regions", await section());
// Zoeken naar een vak van de strook brengt de Mix in beeld.
await bar.locator(".cz-search input").fill("sections");
await bar.locator(".cz-search input").press("Enter");
await wait(500);
ok((await section()) === "mixer" && (await p.locator(".workmain .mixer, .mixmain .mixer").count()) >= 1, "Sections: het kaartje Mixer strip, met de Mix erbij", await section());
await p.locator(".mixer .strip .plate, .mixer .strip .nm").first().click();
await wait();
ok((await section()) === "mixer", "klik op een strook: Mixer strip");
await cmd("showEdit");
await wait(400);

// Esc: eerst het kaartje, dan de stand. De sneltoets sluit alles.
await p.keyboard.press("Escape");
await wait();
ok((await win.count()) === 0 && (await mode()), "Esc sluit eerst het kaartje");
await p.keyboard.press("Escape");
await wait();
ok(!(await mode()) && (await demo.count()) === 0, "dan de stand, het voorbeeld is weg");
await cmd("customizeLayout");
await wait();
await cmd("customizeLayout");
await wait();
ok(!(await mode()), "de sneltoets nog eens sluit");

// Rechtsklik op een spoorkop > Customize… opent zijn kaartje.
await lane.locator(".hd .nm").click({ button: "right" });
await p.locator(".ctxmenu").getByText("Customize…", { exact: true }).click();
await wait(300);
ok((await section()) === "header" && (await mode()), "rechtsklik spoorkop > Customize…", await section());

// Workspace in de balk: Voice-over kiezen en terug.
const wsPick = async (name) => {
  await bar.locator(".osel.cz-wssel").click();
  if (name === "Pro Tools") await p.locator(".selsub").hover();
  await p.locator(".selmenu [role=option]", { hasText: name }).first().click();
  await wait(300);
};
const ws = async () => (await bar.locator(".osel.cz-wssel").textContent()) ?? "";
await wsPick("Voice-over");
ok((await ws()).includes("Voice-over"), "Voice-over is actief");
await wsPick("Default");
ok((await ws()).includes("Default"), "Default weer actief");
ok((await bar.locator('[data-cz="layout"]').count()) === 0, "geen losse knop Layout: de workspace is het enige");
await wsPick("Pro Tools");
ok((await p.evaluate(() => { const l = JSON.parse(localStorage.getItem("ohmydaw-layout")); return `${l.look.head} ${l.theme} ${l.headers} ${l.left}`; })) === "pro classic-pro-dark left tracks", "workspace Pro Tools: koppen, thema en panelen in een keer");
await wsPick("Default");
await bar.locator(".osel.cz-wssel").click();
{
  const m = await p.locator(".selmenu:not(.selfly)").boundingBox(), b = await bar.locator(".osel.cz-wssel").boundingBox();
  ok(m.y >= 0 && m.y + m.height <= b.y + 1, "de lijst valt niet over zijn knop", JSON.stringify([m, b]));
  ok((await p.locator(".selmenu [role=option]").count()) === 2, "Default en Voice-over; de DAW's zitten in het submenu");
}
await p.keyboard.press("Escape");
await wait();
ok((await p.locator(".selmenu").count()) === 0 && (await mode()), "Esc sluit alleen de keuzelijst, niet Customize");
await bar.locator("[data-ws-more]").click();
const moreItems = await p.locator(".ctxmenu").innerText();
ok(["Reset to Default", "Browse shared", "Share this", "Export", "Import"].every((x) => moreItems.includes(x)) && !moreItems.includes("Delete"), "meer: terugzetten, delen, bekijken, bestand", moreItems);
await p.keyboard.press("Escape");
await wait();
ok((await mode()) && (await bar.locator("[data-ws-save]").count()) === 1, "Esc sluit alleen het menu; bewaren staat er");

// Een eigen workspace bewaart je wijzigingen vanzelf als je wisselt (23-12-2026).
await bar.locator("[data-ws-save]").click();
await p.locator(".askover input").fill("Mine");
await p.keyboard.press("Enter");
await wait(300);
ok((await ws()).includes("Mine"), "eigen workspace bewaard en actief", await ws());
ok((await bar.locator(".ws-tag").count()) === 0, "een eigen workspace heeft geen Built in");
await bar.locator("[data-ws-rename]").click();
await p.keyboard.type("Studio B");
await p.keyboard.press("Enter");
await wait();
ok((await ws()).includes("Studio B") && (await mode()), "hernoemen in de balk", await ws());
await bar.locator("[data-ws-rename]").click();
await p.keyboard.type("nope");
await p.keyboard.press("Escape");
await wait();
ok((await ws()).includes("Studio B") && (await mode()), "Esc breekt hernoemen af, Customize blijft open");
await bar.locator("[data-ws-rename]").click();
await p.keyboard.type("Mine");
await p.keyboard.press("Enter");
await bar.locator(".osel.cz-wssel").click();
ok((await p.locator(".emojibtn").count()) === 0, "geen los emoji-knopje na het bewaren");
ok(await p.locator(".selmenu:not(.selfly)").evaluate((e) => e.scrollHeight <= e.clientHeight + 1), "de hele lijst past zonder scrollen");
ok((await p.locator(".selmenu .selgrp").allTextContents()).join("|") === "Your workspaces|Built in", "eigen en ingebouwd apart in de lijst");
ok((await p.locator(".selfly").count()) === 0, "de DAW's staan niet open");
await p.locator(".selsub").hover();
await wait();
ok((await p.locator(".selfly button").count()) === 8, "de DAW's in een submenu", await p.locator(".selfly button").count());
{
  const f = await p.locator(".selfly").boundingBox();
  ok(f.x >= 0 && f.y >= 0 && f.y + f.height <= 950, "het submenu valt binnen beeld", JSON.stringify(f));
}
if (process.env.WSSHOT) await p.screenshot({ path: process.env.WSSHOT });
await p.keyboard.press("Escape");
await wait();
const dens = () => p.evaluate(() => document.documentElement.dataset.density);
await show("header");
await win.locator('[data-setting="look.density"] .lk-tile[data-v="roomy"]').click();
await wait(150);
await wsPick("Default");
ok((await dens()) === "normal", "Default blijft zoals hij is", await dens());
await wsPick("Mine");
ok((await dens()) === "roomy", "terug naar Mine: de wijziging is er nog", await dens());
await win.locator('[data-setting="look.density"] .lk-tile[data-v="compact"]').click();
await wait(150);
await bar.locator("[data-ws-more]").click();
await p.locator(".ctxmenu").getByText("Reset to Mine", { exact: true }).click();
await wait(200);
ok((await dens()) === "roomy", "Reset to Mine zet terug naar hoe je hem opende", await dens());
await bar.locator("[data-ws-more]").click();
await p.locator(".ctxmenu").getByText(/^Delete/).click();
await p.locator(".askover button", { hasText: "Delete" }).click();
await wait(200);
await wsPick("Voice-over");
await wsPick("Default");

// Eén plek per instelling: elke data-setting staat in precies één kaartje, en alles uit de zoeklijst staat daar ook echt.
const seen = {};
for (const sec of ["header", "regions", "timeline", "takes", "roll", "mixer", "theme", "mouse", "keys", "prefs"]) {
  await show(sec);
  ok((await section()) === sec, `kaartje ${sec}`, await section());
  await inView(sec);
  for (const id of await win.locator("[data-setting]").evaluateAll((els) => [...new Set(els.map((e) => e.dataset.setting))])) {
    ok(!seen[id], `${id} staat op één plek`, `${seen[id]} en ${sec}`);
    seen[id] = sec;
  }
}
for (const [id, sec] of await p.evaluate(() => window.__czIndex.map((e) => [e.id, e.section]))) {
  if (sec === "workspace") ok((await bar.locator(`[data-setting="${id}"]`).count()) === 1 && !seen[id], `${id} staat in de balk`);
  else ok(seen[id] === sec, `${id} staat in ${sec}`, seen[id]);
}
ok(!Object.keys(seen).some((k) => k.startsWith("look.") && seen[k] === "theme"), "Theme heeft alleen kleuren");

// Terugzetten per kaartje: alleen dat kaartje.
await cmd("showEdit");
await show("regions");
await win.locator('[data-setting="look.corners"] [data-v="round"]').click();
await show("header");
const reset = win.locator('[data-reset="header"]');
ok(await reset.isDisabled(), "spoorkop is nog standaard");
await win.locator('[data-setting="look.density"] .lk-tile[data-v="roomy"]').click();
await wait(150);
const data = (k) => p.evaluate((k) => document.documentElement.dataset[k], k);
ok((await data("density")) === "roomy" && !(await reset.isDisabled()), "Roomy, Reset kan");
await reset.click();
await wait(150);
ok((await data("density")) === "normal" && (await reset.isDisabled()), "Reset zet de spoorkop terug");
ok((await data("corners")) === "round", "en laat Regions staan");
await show("regions");
await win.locator('[data-reset="regions"]').click();

// Presets "zoals in" een DAW, voor de sporen en voor de strook.
const css = (v) => p.evaluate((x) => getComputedStyle(document.documentElement).getPropertyValue(x).trim(), v);
const ds = () => p.evaluate(() => ({ w: document.documentElement.dataset.mixw, h: document.documentElement.dataset.mixhide }));
await show("header");
await win.locator('[data-preset="logic"]').click();
await wait(150);
ok((await css("--o-mute")) === "0" && (await css("--o-rec")) === "2", "Logic: M S R I", `${await css("--o-mute")} ${await css("--o-rec")}`);
ok((await win.locator('[data-preset="logic"]').getAttribute("aria-pressed")) === "true", "de gekozen preset licht op");
await show("mixer");
await win.locator('[data-preset="ableton"]').click();
await wait(150);
ok(JSON.stringify(await ds()) === JSON.stringify({ w: "narrow", h: "ins" }), "Ableton-mixer: smal, zonder inserts", JSON.stringify(await ds()));
ok((await css("--o-mute")) === "0", "de mixer-preset laat Edit staan");
await win.locator('[data-sec="snd"]').click();
await wait(100);
ok((await ds()).h === "ins snd", "Sends verbergen", (await ds()).h);
ok((await win.locator(".ord, [data-setting='tracks.btnOrder']").count()) === 0, "geen pijltjeslijst voor de volgorde");
// Een DAW-thema zet de sporen van zijn DAW.
await bar.locator('[data-cz="theme"]').click();
await wait();
await win.locator(".thm-row", { hasText: "Classic Pro Dark" }).click();
await wait(200);
ok(JSON.stringify(await ds()) === JSON.stringify({ w: "normal", h: "" }) && (await css("--o-rec")) === "0", "Classic Pro Dark zet de Pro Tools-sporen");
ok((await win.locator('[data-look-from="classic-pro-dark"]').count()) === 1, "Theme zegt dat de Pro Tools-sporen in gebruik zijn");
await show("header");
await win.locator('[data-reset="header"]').click();
await show("theme");
ok((await win.locator("[data-use-look]").count()) === 1, "na Reset biedt Theme de Pro Tools-sporen weer aan");
await win.locator(".thm-row", { hasText: "OhMyDAW Dark" }).click();

// De studio is het voorbeeld: aanwijzen zie je in de echte sporen, weggaan zet terug.
await cmd("showEdit");
await show("header");
const realCb = () => p.locator(".workmain .lane.trk .hd.th > .cb").first().evaluate((e) => e.getBoundingClientRect().width);
const plain = await realCb();
await win.locator('[data-setting="look.strip"] .lk-tile[data-v="wide"]').hover();
await wait(100);
ok((await realCb()) === 14 && plain < 14, "aanwijzen Wide: de echte kleurstrook wordt breed", `${plain} -> ${await realCb()}`);
await win.locator(".tbwin-h b").hover();
await wait();
ok((await realCb()) === plain, "weggaan zet terug");
await show("theme");
const bg = () => p.evaluate(() => getComputedStyle(document.querySelector(".studio")).getPropertyValue("--bg15").trim());
const bg0 = await bg();
await win.locator(".thm-row", { hasText: "OhMyDAW Light" }).hover();
await wait(200);
ok((await bg()) !== bg0, "aanwijzen OhMyDAW Light kleurt de studio al", `${bg0} -> ${await bg()}`);
await win.locator(".tbwin-h b").hover();
await wait(200);
ok((await bg()) === bg0, "weggaan zet het thema terug");

// Menu's liggen boven Customize; Esc sluit eerst het menu.
const onTop = (sel) => p.locator(sel).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 0).map((e) => {
  const r = e.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return e.contains(hit) ? "" : `${e.textContent?.trim().slice(0, 24)} onder ${hit?.className}`;
}).filter(Boolean));
await p.locator("button.m", { hasText: /^View$/ }).click();
await wait(150);
const viewHidden = await onTop(".viewdrop button");
ok((await p.locator(".viewdrop button").count()) > 5 && viewHidden.length === 0, "View-menu boven Customize", viewHidden.join("; "));
ok((await p.locator(".viewdrop", { hasText: "Share this workspace" }).count()) === 0, "het View-menu heeft geen deelregels");
await p.locator("button.m", { hasText: /^View$/ }).click();
await p.locator(".appbar .ttl").first().click();
await wait(150);
const ctxHidden = await onTop(".ctxmenu button");
ok((await p.locator(".ctxmenu button").count()) > 0 && ctxHidden.length === 0, "titelmenu boven Customize", ctxHidden.join("; "));
await p.keyboard.press("Escape");
await wait(100);
ok((await win.count()) === 1, "Esc sluit eerst het menu, het kaartje blijft open");
await bar.locator("[data-cz-done]").click();
await wait();
ok((await win.count()) === 0 && !(await mode()), "Done sluit alles");

// Edit-menu in de kopbalk, ook in de Mix.
await cmd("showMix");
await wait(300);
await p.locator(".appbar button.m", { hasText: /^Edit$/ }).click();
await p.locator(".appbar .drop button", { hasText: "Undo History" }).click();
await wait(300);
ok((await p.locator(".edwin.uh").count()) === 1, "Mix: Undo History via het Edit-menu");
await p.keyboard.press("Escape");
await done(ctx, errors);
