// Eén Customize-venster (5-12-2026): links de onderdelen, rechts de instellingen. Rechtsklik > Customize… opent op het
// juiste onderdeel; Preferences en Keyboard shortcuts openen hun onderdeel (nog eens: dicht); Esc sluit; de oude losse
// vensters bestaan niet meer; de balk verandert meteen mee.
import { done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
await newProject(p);
const cmd = (id) => p.evaluate((x) => window.__ohmydawTest.cmd(x), id);
// Preferences en Keyboard shortcuts horen bij StudioMenus (ook op Projects): via hun menu-item.
const menu = (id) => p.evaluate((x) => window.__ohmydawTest.menu(`cmd:${x}`), id);
const win = p.locator(".czwin");
const section = () => win.getAttribute("data-section");

await cmd("customizeLayout");
await p.waitForTimeout(300);
ok((await win.count()) === 1, "Customize gaat open");
ok((await win.locator(".cz-nav button").count()) === 8, "acht onderdelen", await win.locator(".cz-nav button").count());
ok((await section()) === "workspace", "eerste keer op Workspace", await section());

// Toolbar: het stemapparaat uit en weer aan, de echte balk volgt.
await win.locator('[data-cz="toolbar"]').click();
const tunerReal = () => p.locator(".tools:not(.tbc-demo) .tnblock, .tools:not(.tbc-demo) .tunerbtn").count();
ok((await tunerReal()) === 1, "stemapparaat staat in de balk");
await win.locator(".tbc-demo .tunerbtn").click();
await p.waitForTimeout(200);
ok((await tunerReal()) === 0, "uitzetten in Customize haalt hem uit de balk");
await win.locator(".tbc-demo .tunerbtn").click();
await p.waitForTimeout(200);
ok((await tunerReal()) === 1, "en weer aan");

// Esc sluit; het onderdeel blijft onthouden.
await p.keyboard.press("Escape");
await p.waitForTimeout(200);
ok((await win.count()) === 0, "Esc sluit Customize");
await cmd("customizeLayout");
await p.waitForTimeout(200);
ok((await section()) === "toolbar", "opent waar je was", await section());
await cmd("customizeLayout");
await p.waitForTimeout(200);
ok((await win.count()) === 0, "de sneltoets nog eens sluit");

// Rechtsklik op een spoorkop > Customize… opent op Track headers.
await p.locator(".lane.trk[data-track]:not(.special) .hd .nm").first().click({ button: "right" });
await p.locator(".ctxmenu").getByText("Customize…", { exact: true }).click();
await p.waitForTimeout(300);
ok((await section()) === "headers", "rechtsklik spoorkop opent Track headers", await section());
// Het voorbeeld is de echte studio (8-12-2026): echte spoorkoppen met een canvas, geen natekening.
ok((await win.locator('[data-preview="edit"] .lane.trk > .hd.th .th-btns .b.solo').count()) === 3 && (await win.locator('[data-preview="edit"] canvas.czlane').count()) === 3, "voorbeeld met drie echte sporen");
ok((await win.locator(".cz-main svg.mini, .cz-main .lk-pv").count()) === 0, "geen getekende tegels meer");

// Preferences en Keyboard shortcuts.
await menu("preferences");
await p.waitForTimeout(200);
ok((await section()) === "prefs", "Preferences opent zijn onderdeel", await section());
ok((await win.locator(".src a").count()) >= 1, "link naar de broncode staat er (AGPL)");
await menu("hotkeys");
await p.waitForTimeout(200);
ok((await section()) === "keys", "Keyboard shortcuts opent Keys", await section());
ok((await win.locator(".hkpanel").count()) === 1 && (await win.locator(".hkpanel .mousemods").count()) === 0, "Keys zonder de muis");
await win.locator('[data-cz="mouse"]').click();
ok((await win.locator(".mousemods").count()) === 1, "Mouse als eigen onderdeel");
await menu("hotkeys");
await p.waitForTimeout(200);
ok((await section()) === "keys", "andere sneltoets wisselt van onderdeel", await section());
await menu("hotkeys");
await p.waitForTimeout(200);
ok((await win.count()) === 0, "dezelfde sneltoets nog eens sluit");

// Layout: de browser links zetten en weer verbergen.
await cmd("customizeLayout");
await win.locator('[data-cz="layout"]').click();
await win.locator('[data-panel-row="browser"] button', { hasText: "Left" }).click();
await p.waitForTimeout(300);
ok((await p.locator('[data-panel="browser"]').count()) === 1, "Layout zet de browser neer");
await win.locator('[data-panel-row="browser"] button', { hasText: "Hidden" }).click();
await p.waitForTimeout(300);
ok((await p.locator('[data-panel="browser"]').count()) === 0, "en verbergt hem");

// Workspace: Voice-over kiezen en terug.
await win.locator('[data-cz="workspace"]').click();
await win.locator('[data-ws="voiceover"] .cz-pick').click();
await p.waitForTimeout(300);
ok((await win.locator('[data-ws="voiceover"].on').count()) === 1, "Voice-over is actief");
await win.locator('[data-ws="default"] .cz-pick').click();
await p.waitForTimeout(300);
ok((await win.locator('[data-ws="default"].on').count()) === 1, "Default weer actief");

// Delen staat op één plek: in Workspace, niet meer in het View-menu.
ok((await win.locator("[data-ws-share]").count()) === 1 && (await win.locator("[data-ws-browse]").count()) === 1, "Workspace heeft Share en Browse shared");
await p.keyboard.press("Escape");
await p.locator(".appbar button.m", { hasText: /^View$/ }).click();
ok((await p.locator(".viewdrop", { hasText: "Share this workspace" }).count()) === 0, "het View-menu heeft geen deelregels meer");
await p.locator(".appbar button.m", { hasText: /^View$/ }).click();
await cmd("customizeLayout");
await p.waitForTimeout(200);

// Edit-menu in de kopbalk, ook in de Mix.
await p.keyboard.press("Escape");
await cmd("showMix");
await p.waitForTimeout(300);
await p.locator(".appbar button.m", { hasText: /^Edit$/ }).click();
await p.locator(".appbar .drop button", { hasText: "Undo History" }).click();
await p.waitForTimeout(300);
ok((await p.locator(".edwin.uh").count()) === 1, "Mix: Undo History via het Edit-menu");
await p.keyboard.press("Escape");
await cmd("showEdit");
await cmd("customizeLayout");
await p.waitForTimeout(200);

// Eén plek per instelling (6-12-2026): elke data-setting staat in precies één onderdeel, en alles uit de zoeklijst
// staat ook echt in zijn onderdeel.
const seen = {};
for (const sec of ["workspace", "layout", "toolbar", "headers", "mouse", "keys", "theme", "prefs"]) {
  await win.locator(`[data-cz="${sec}"]`).click();
  await p.waitForTimeout(150);
  for (const tab of sec === "headers" ? ["edit", "mixer"] : [null]) {
    if (tab) await win.locator(`[data-tracks-tab="${tab}"]`).click();
    for (const id of await win.locator(".cz-main [data-setting]").evaluateAll((els) => [...new Set(els.map((e) => e.dataset.setting))])) {
      ok(!seen[id] || seen[id] === sec, `${id} staat op één plek`, `${seen[id]} en ${sec}`);
      seen[id] = sec;
    }
  }
}
const index = await p.evaluate(() => window.__czIndex.map((e) => [e.id, e.section]));
for (const [id, sec] of index) ok(seen[id] === sec, `${id} staat onder ${sec}`, seen[id]);
ok(!Object.keys(seen).some((k) => k.startsWith("look.") && seen[k] === "theme"), "Theme heeft alleen kleuren (6-12-2026)");
ok(seen["look.clips"] === "headers" && seen["look.strip"] === "headers" && seen["look.mixWidth"] === "headers" && seen["look.scroll"] === "prefs", "sporen en regions onder Tracks, meeschuiven onder Preferences");
ok((await p.locator(".czwin .lc.parts, .czwin .acc").count()) === 0, "geen onderdelen van de kop of accent onder Layout");

// Zoeken over alle onderdelen: Enter springt erheen.
await win.locator(".cz-search input").fill("track color");
await p.waitForTimeout(150);
ok((await win.locator('.cz-hits [data-hit="look.strip"]').count()) === 1, "zoeken vindt Track color");
await win.locator(".cz-search input").press("Enter");
await p.waitForTimeout(300);
ok((await section()) === "headers", "Enter opent Tracks", await section());
// Zoeken naar iets in de andere tab wisselt de tab.
await win.locator(".cz-search input").fill("sections");
await p.waitForTimeout(150);
await win.locator(".cz-search input").press("Enter");
await p.waitForTimeout(300);
ok((await win.locator('[data-tracks-tab="mixer"]').getAttribute("aria-selected")) === "true", "zoeken naar Sections opent Mixer tracks");
await win.locator('[data-tracks-tab="edit"]').click();

// Terugzetten per onderdeel.
const reset = win.locator('[data-reset="headers"]');
await win.locator('[data-setting="look.density"] .lk-tile[data-v="roomy"]').click();
await p.waitForTimeout(150);
ok((await p.evaluate(() => document.documentElement.dataset.density)) === "roomy" && !(await reset.isDisabled()), "Roomy, Reset kan");
await reset.click();
await p.waitForTimeout(150);
ok((await p.evaluate(() => document.documentElement.dataset.density)) === "normal" && (await reset.isDisabled()), "Reset zet de spoorkop terug");

// Presets "zoals in" een DAW, per tab (6-12-2026, Jasper: "In ableton ziet een track er in je edit window bijv heel anders
// uit dan in pro tools").
await win.locator('[data-preset="logic"]').click();
await p.waitForTimeout(150);
const css = (v) => p.evaluate((x) => getComputedStyle(document.documentElement).getPropertyValue(x).trim(), v);
ok((await css("--o-mute")) === "0" && (await css("--o-rec")) === "2", "Logic: M S R I", `${await css("--o-mute")} ${await css("--o-rec")}`);
ok((await win.locator('[data-preset="logic"]').getAttribute("aria-pressed")) === "true", "de gekozen preset licht op");
await win.locator('[data-tracks-tab="mixer"]').click();
await win.locator('[data-preset="ableton"]').click();
await p.waitForTimeout(150);
const ds = () => p.evaluate(() => ({ w: document.documentElement.dataset.mixw, h: document.documentElement.dataset.mixhide }));
ok(JSON.stringify(await ds()) === JSON.stringify({ w: "narrow", h: "ins" }), "Ableton-mixer: smal, zonder inserts", JSON.stringify(await ds()));
ok((await css("--o-mute")) === "0", "de mixer-preset laat Edit staan");
// Vakken verzetten en verbergen.
await win.locator('[data-ord="snd"] .ord-t').click();
await p.waitForTimeout(100);
ok((await ds()).h === "ins snd", "Sends verbergen", (await ds()).h);
await win.locator('[data-ord="fd"] .ord-mv').first().click();
await p.waitForTimeout(100);
const order = await p.evaluate(() => JSON.parse(localStorage.getItem("ohmydaw-layout") ?? "{}").look.mixOrder.join(" "));
ok(order === "io snd pn fd bt ins", "Fader een plek omhoog", order);
// Een DAW-thema zet de sporen van zijn DAW.
await win.locator('[data-cz="theme"]').click();
await win.locator(".thm-row", { hasText: "Classic Pro Dark" }).click();
await p.waitForTimeout(200);
ok(JSON.stringify(await ds()) === JSON.stringify({ w: "normal", h: "" }) && (await css("--o-rec")) === "0", "Classic Pro Dark zet de Pro Tools-sporen");
ok((await win.locator('[data-look-from="classic-pro-dark"]').count()) === 1, "Theme zegt dat de Pro Tools-sporen in gebruik zijn");
await win.locator('[data-cz="headers"]').click();
await win.locator('[data-reset="headers"]').click();
await p.waitForTimeout(150);
await win.locator('[data-cz="theme"]').click();
ok((await win.locator("[data-use-look]").count()) === 1, "na Reset biedt Theme de Pro Tools-sporen weer aan");
await win.locator(".thm-row", { hasText: "OhMyDAW Dark" }).click();

// Het voorbeeld volgt wat je aanwijst en kiest: het is dezelfde CSS en hetzelfde canvas als de studio.
await win.locator('[data-cz="headers"]').click();
await win.locator('[data-tracks-tab="edit"]').click();
await p.waitForTimeout(200);
const cbW = () => win.locator('[data-preview="edit"] .lane.trk .hd.th > .cb').first().evaluate((e) => e.getBoundingClientRect().width);
const plain = await cbW();
await win.locator('[data-setting="look.strip"] .lk-tile[data-v="wide"]').hover();
await p.waitForTimeout(100);
ok((await cbW()) === 12 && plain < 12, "aanwijzen Wide: de kleurstrook in het voorbeeld wordt breed", `${plain} -> ${await cbW()}`);
const pix = () => win.locator('[data-preview="edit"] canvas.czlane').first().evaluate((c) => c.toDataURL());
const before = await pix();
await win.locator('[data-setting="look.clips"] .lk-tile[data-v="outline"]').hover();
await p.waitForTimeout(250);
ok((await pix()) !== before, "aanwijzen Outline tekent de regions in het voorbeeld anders");
await win.locator('[data-setting="look.grid"] .lk-tile[data-v="tiles"]').hover();
ok((await p.evaluate(() => document.documentElement.dataset.grid)) === "tiles", "aanwijzen toont Bar tiles in de studio");
await win.locator(".cz-head h2").hover();
await p.waitForTimeout(250);
ok((await p.evaluate(() => document.documentElement.dataset.grid)) === "lines", "weggaan zet terug");
ok((await pix()) === before, "en het voorbeeld ook");
await win.locator('[data-part="inserts"]').click();
await p.waitForTimeout(150);
ok((await win.locator('[data-preview="edit"] .tins').count()) >= 1, "Inserts aan: het voorbeeld toont ze");
await win.locator('[data-part="inserts"]').click();
await win.locator('[data-tracks-tab="mixer"]').click();
await p.waitForTimeout(200);
ok((await win.locator('[data-preview="mixer"] .mixer .strip').count()) === 4, "Mixer tracks: het echte mengpaneel");
await win.locator('[data-setting="look.mixWidth"] .lk-tile[data-v="wide"]').hover();
const stripW = await win.locator('[data-preview="mixer"] .strip:not(.master)').first().evaluate((e) => getComputedStyle(e).width);
ok(Math.abs(parseFloat(stripW) - 132) < 0.5, "aanwijzen Wide: de strook in het voorbeeld wordt breed", stripW);
await win.locator(".cz-head h2").hover();
await win.locator('[data-tracks-tab="edit"]').click();
// Theme: aanwijzen laat het thema al zien, weggaan zet terug.
await win.locator('[data-cz="theme"]').click();
await p.waitForTimeout(200);
const bg = () => p.evaluate(() => getComputedStyle(document.querySelector(".studio")).getPropertyValue("--lanes").trim() || getComputedStyle(document.querySelector(".studio")).getPropertyValue("--bg15").trim());
const bg0 = await bg();
await win.locator(".thm-row", { hasText: "OhMyDAW Light" }).hover();
await p.waitForTimeout(200);
ok((await bg()) !== bg0, "aanwijzen OhMyDAW Light kleurt de studio al", `${bg0} -> ${await bg()}`);
await win.locator(".cz-head h2").hover();
await p.waitForTimeout(200);
ok((await bg()) === bg0, "weggaan zet het thema terug");

// Menu's liggen boven Customize (7-12-2026: het View-menu en het titelmenu openden erachter, want .studio is een
// eigen stapel en de menu's hadden z 50 en 300 tegen 1400 van zwevende vensters).
const onTop = (sel) => p.locator(sel).evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 0).map((e) => {
  const r = e.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return e.contains(hit) ? "" : `${e.textContent?.trim().slice(0, 24)} onder ${hit?.className}`;
}).filter(Boolean));
await p.locator("button.m", { hasText: /^View$/ }).click();
await p.waitForTimeout(150);
const viewHidden = await onTop(".viewdrop button");
ok((await p.locator(".viewdrop button").count()) > 5 && viewHidden.length === 0, "View-menu boven Customize", viewHidden.join("; "));
await p.locator("button.m", { hasText: /^View$/ }).click();
await p.locator(".appbar .ttl").first().click();
await p.waitForTimeout(150);
const ctxHidden = await onTop(".ctxmenu button");
ok((await p.locator(".ctxmenu button").count()) > 0 && ctxHidden.length === 0, "titelmenu boven Customize", ctxHidden.join("; "));
await p.keyboard.press("Escape");
await p.waitForTimeout(100);
ok((await win.count()) === 1, "Esc sluit eerst het menu, Customize blijft open");

// Geen oude losse vensters.
ok((await p.locator(".thc.tbc:not(.czwin), .thc.thw:not(.czwin)").count()) === 0, "geen losse Customize-vensters meer");
await p.keyboard.press("Escape");
await done(ctx, errors);
