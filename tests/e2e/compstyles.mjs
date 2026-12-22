// Comping-stijlen (compStyle.ts, docs/comping.md "Per DAW"): twee takes op één spoor, takebanen open, en per stijl
// wat je ziet en hoe je kiest. Logic: letter, gekleurde labels, kleur per take, Position/Length tijdens vegen. Pro Tools:
// playlistnamen, slepen kiest alleen, promoten met het commando en het pijltje. Cubase en REAPER: oudste boven, wat
// niet klinkt zonder kleur. Ableton: kiezen, promoten, dan per stuk naar de volgende take. Studio One: lagen, pijltje
// zet de hele take. Plus het kaartje Takes van Customize. node tests/e2e/compstyles.mjs (ENGINE=webkit voor WebKit)
import { done, newProject, ok, open, wav } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1600, height: 950 });
await ctx.addInitScript(() => localStorage.setItem("ohmydaw-test", "1"));
const { id } = await newProject(p);
const cmd = (c) => p.evaluate((x) => window.__ohmydawTest.cmd(x), c);
const lane = () => p.locator(".lane.trk[data-track]:not(.special):not(.take)").first();
for (const hz of [220, 330]) {
  await p.locator(".tl").first().click({ position: { x: 2, y: 5 } }).catch(() => {});
  await lane().locator(".hd .nm").click();
  await p.locator('input[type="file"][accept^="audio"]').first().setInputFiles(wav(16, hz));
  await p.waitForTimeout(2500);
}
const project = async () => {
  await p.waitForTimeout(900);
  return p.evaluate((id) => new Promise((res) => {
    const rq = indexedDB.open("makemusic");
    rq.onsuccess = () => {
      const g = rq.result.transaction("projects").objectStore("projects").get(id);
      g.onsuccess = () => res(g.result?.data ?? null);
    };
  }), id);
};
const regs = async () => Object.values((await project()).regions ?? {}).flat().sort((a, b) => a.start - b.start);
let L = await regs();
const B = L[0].takeId; // de laatste opname klinkt
await lane().locator(".hd").getByText(/2 takes/).first().click();
await p.waitForTimeout(800);
const takes = p.locator(".lane.trk.take[data-take]");
ok((await takes.count()) === 2, "twee takebanen", await takes.count());
const heights = await p.locator(".lane.trk.take").evaluateAll((els) => els.map((e) => [e.querySelector(".hd").offsetHeight, e.querySelector(".tl").offsetHeight]));
ok(heights.length === 3 && heights.every(([a, b]) => a === b), "kop en baan van elke take even hoog (geen gat ertussen)", JSON.stringify(heights));
const laneOf = (take) => p.locator(`.lane.trk.take[data-take="${take}"]`);
const A = (await takes.evaluateAll((els) => els.map((e) => e.getAttribute("data-take")))).find((x) => x !== B);

const setStyle = async (name) => {
  await p.locator(".lane.trk.take.compbar > .hd").click({ button: "right", position: { x: 6, y: 6 } });
  await p.locator(".ctxmenu").getByText(name, { exact: true }).click();
  await p.keyboard.press("Escape");
  await p.waitForTimeout(400);
};
const firstTake = () => takes.first().getAttribute("data-take");
/** Slepen over een take, van en tot als deel van de breedte van zijn clip. */
const drag = async (take, a, b, during) => {
  const box = await laneOf(take).locator(".clip.pickable").boundingBox();
  const y = box.y + box.height / 2;
  await p.mouse.move(box.x + box.width * a, y);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * ((a + b) / 2), y, { steps: 4 });
  await p.mouse.move(box.x + box.width * b, y, { steps: 4 });
  if (during) await during();
  await p.mouse.up();
  await p.waitForTimeout(300);
};
const takeIds = (list) => list.map((r) => (r.takeId === A ? "A" : "B")).join("");

// Logic: take folder.
await setStyle("Logic Pro");
ok((await p.locator(".compbar .cletter").textContent()) === "A", "Logic: comp-letter A");
ok((await p.locator(".lane.take .tname.tag").count()) === 2, "Logic: namen in gekleurde labels");
const cbs = await takes.locator(".cb").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
ok(cbs[0] !== cbs[1], "Logic: elke take een eigen kleur", cbs.join(" "));
ok((await firstTake()) === B, "Logic: nieuwste boven");
let tip = "";
await drag(A, 0.3, 0.5, async () => { tip = (await p.locator(".comptip").textContent().catch(() => "")) ?? ""; });
ok(/Position:\s*\d+ \d+ \d+ \d+/.test(tip) && /Length:\s*\d+ \d+ \d+ \d+/.test(tip), "Logic: Position en Length tijdens vegen", tip);
L = await regs();
ok(takeIds(L) === "BAB", "Logic: vegen zet het stuk meteen", takeIds(L));
ok((await p.locator(".comptip").count()) === 0, "Logic: vakje weg na loslaten");

// Pro Tools: playlists, eerst kiezen, dan promoten.
await setStyle("Pro Tools");
ok((await takes.locator(".promote").count()) === 2, "Pro Tools: pijltje per baan");
ok(/\.\d\d$/.test((await takes.first().locator(".tname").textContent()) ?? ""), "Pro Tools: playlistnaam", await takes.first().locator(".tname").textContent());
ok((await p.locator(".compbar .cletter").count()) === 0, "Pro Tools: geen letter");
await drag(A, 0.7, 0.85);
ok(takeIds(await regs()) === "BAB", "Pro Tools: slepen kiest alleen", takeIds(await regs()));
ok((await laneOf(A).locator(".chosen").count()) === 1, "Pro Tools: het gekozen stuk licht op");
await cmd("compPromote");
L = await regs();
ok(takeIds(L) === "BABAB", "Pro Tools: promoten zet het gekozen stuk", takeIds(L));
await laneOf(B).locator(".promote").click();
L = await regs();
ok(takeIds(L) === "B" && L.length === 1, "Pro Tools: pijltje zonder keuze zet de hele take", takeIds(L));

// Cubase: oudste boven, wat niet klinkt zonder kleur.
await setStyle("Cubase");
ok((await firstTake()) === A, "Cubase: oudste boven");
await drag(A, 0.2, 0.4);
ok(takeIds(await regs()) === "BAB", "Cubase: vegen zet meteen", takeIds(await regs()));
ok((await laneOf(A).locator(".dim.grey").count()) >= 1, "Cubase: niet gebruikt zonder kleur");

// Ableton: kiezen, promoten met het commando, dan per stuk de volgende take.
await setStyle("Ableton Live");
ok((await takes.locator(".promote").count()) === 0 && (await p.locator(".lane.take .tname.tag").count()) === 2, "Ableton: geen pijltje, labels");
await drag(A, 0.6, 0.7);
ok(takeIds(await regs()) === "BAB", "Ableton: slepen kiest alleen");
await cmd("compPromote");
L = await regs();
ok(takeIds(L) === "BABAB", "Ableton: promoten", takeIds(L));
// Het eerste stuk van A aanklikken, dan de volgende take: B (oudste boven, dus A dan B); het stuk smelt weer met B.
// Het eerste A-stuk in de hoofdbaan (tweede stuk van links) in zijn onderste helft aanklikken: dat kiest hem.
const hits = await lane().locator(".clip.rg").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })).sort((a, b) => a.x - b.x));
const h1 = hits[1];
await p.mouse.click(h1.x + h1.w / 2, h1.y + h1.h * 0.8);
await p.waitForTimeout(300);
await cmd("compNextTake");
L = await regs();
ok(takeIds(L) === "BAB", "Ableton: volgende take voor het stuk", takeIds(L));

// Studio One: lagen, pijltje zet de hele laag.
await setStyle("Studio One");
ok((await takes.first().locator(".tname").textContent()) === "Layer 1", "Studio One: Layer 1 boven", await takes.first().locator(".tname").textContent());
await laneOf(A).locator(".promote").click();
L = await regs();
ok(takeIds(L) === "A" && L.length === 1, "Studio One: hele laag naar de comp", takeIds(L));

// REAPER: letters, oudste boven, zonder kleur.
await setStyle("REAPER");
ok((await p.locator(".compbar .cletter").count()) === 1 && (await firstTake()) === A, "REAPER: letter, oudste boven");
await drag(B, 0.4, 0.6);
ok(takeIds(await regs()) === "ABA" && (await laneOf(B).locator(".dim.grey").count()) >= 1, "REAPER: vegen, rest zonder kleur", takeIds(await regs()));

// OhMyDAW: zoals het was.
await setStyle("OhMyDAW");
ok((await p.locator(".compbar .cletter").count()) === 0 && (await takes.locator(".promote").count()) === 0 && (await firstTake()) === B, "OhMyDAW: zoals het was");

// Customize: een klik op een takebaan geeft de stijlen, en die kiest. Met eigen takes open geen voorbeeldspoor.
await cmd("customizeLayout");
await p.waitForTimeout(300);
const win = p.locator(".czwin");
ok((await p.locator("[data-cz-demo]").count()) === 0, "eigen takes open: geen voorbeeldspoor");
await takes.first().locator(".tl").click({ position: { x: 700, y: 10 } });
await p.waitForTimeout(300);
ok((await win.getAttribute("data-section")) === "takes", "klik op een takebaan: het kaartje Takes");
ok((await win.locator('[data-setting="layout.comping"] [data-comping]').count()) === 7, "Customize: zeven stijlen");
await win.locator('[data-comping="logic"]').click();
await p.waitForTimeout(300);
ok((await p.locator(".compbar .cletter").count()) === 1, "Customize: Logic gekozen");
await p.keyboard.press("Escape");
await p.keyboard.press("Escape");
await done(ctx, errors);
