// De koppen per DAW (ronde 7, docs/themes.md): de opbouw klopt en de nieuwe onderdelen werken echt (23-12-2026, Jasper: "onze
// pro tools versie en onze andere versies lijken helemaal niet op het origineel").
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1300, height: 800 });
await newProject(p);
await p.waitForTimeout(600);
const H = ".workmain .lane.trk[data-track]:not(.special) > .hd.th";
const h = await p.locator(H).first().boundingBox();
await p.mouse.move(h.x + 90, h.y + h.height - 2);
await p.mouse.down();
await p.mouse.move(h.x + 90, h.y + 110, { steps: 5 });
await p.mouse.up();
const theme = async (name) => {
  await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
  await p.locator(".thm-row", { hasText: name }).first().click();
  await p.waitForTimeout(150);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
};
const box = (sel) => p.locator(`${H} ${sel}`).first().boundingBox();
const seen = (sel) => p.locator(`${H} ${sel}`).first().isVisible();

await theme("Classic Pro Dark");
const [name, rec, read, meter, inp, out, vol, pan] = await Promise.all([".name", ".b.rec", ".th-auto", ".hdmeter", ".th-io .th-in", ".th-out", ".hv-vol", ".hv-pan"].map(box));
ok(name.y < rec.y && rec.y < read.y, "Pro Tools: naam, knoppen, dan wave en read");
ok(name.x + name.width <= meter.x && meter.x < inp.x, "Pro Tools: de meter tussen naam en ingang");
ok(inp.y < out.y && out.y < vol.y && vol.y < pan.y, "Pro Tools: ingang, uitgang, vol, pan onder elkaar");
const drag = async (sel, dy) => {
  const b = await box(sel);
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + dy, { steps: 6 });
  await p.mouse.up();
  await p.waitForTimeout(200);
};
const txt = (sel) => p.locator(`${H} ${sel} b`).first().innerText();
await drag(".hv-vol", 40);
const down = await txt(".hv-vol");
ok(parseFloat(down.replace("−", "-")) < -3, "volume slepen: omlaag is zachter", down);
await p.locator(`${H} .hv-vol`).first().dblclick();
await p.waitForTimeout(200);
ok(parseFloat(await txt(".hv-vol")) === 0, "dubbelklik zet terug op 0", await txt(".hv-vol"));
await drag(".hv-pan", -40);
ok((await txt(".hv-pan")) !== "0", "pan slepen", await txt(".hv-pan"));
const menu = p.locator(".ctxmenu");
await p.locator(`${H} .th-out`).first().click();
ok(/Master/.test(await menu.innerText()), "uitgang: menu met Master");
await p.keyboard.press("Escape");
await p.locator(`${H} .th-auto`).first().click();
await menu.getByText("Touch", { exact: true }).click();
await p.waitForTimeout(250);
ok((await p.locator(`${H} .th-auto`).first().innerText()) === "touch", "automation-stand wisselt naar touch");
await p.keyboard.press("Escape");
await p.locator(`${H} .th-view`).first().click();
await menu.getByText("Volume", { exact: false }).first().click();
await p.waitForTimeout(250);
ok(/volume/.test(await p.locator(`${H} .th-view`).first().innerText()), "wave wisselt naar de volumelijn");
await p.keyboard.press("Escape");
await p.locator(`${H} .th-fx`).first().click();
ok(await menu.isVisible(), "+ opent het insertmenu");
await p.keyboard.press("Escape");

const NEED = { Aluminium: [".th-ico", ".mfader", ".th-pan"], "Session Grey": [".hv-vol", ".hv-pan", ".b.mute"], "Console Dark": [".th-fx", ".th-auto", ".th-lead .th-ico"], "Workshop Dark": [".th-plate .hv-vol", ".th-out", ".th-fx", ".hv-pan"], "Slate Dark": [".mfader", ".th-out", ".th-ico"], "Pattern Dark": [".th-ico", ".lamp .b.mute"], "Modular Dark": [".th-ico", ".hv-vol", ".hv-pan"] };
for (const [t, parts] of Object.entries(NEED)) {
  await theme(t);
  const miss = [];
  for (const s of parts) if (!(await seen(s))) miss.push(s);
  ok(!miss.length, `${t}: alle onderdelen staan er`, miss.join(", "));
}
const st = await p.evaluate(() => getComputedStyle(document.querySelector(".workmain .edit")).getPropertyValue("--hd"));
ok(parseInt(st) > 0, "de kopbreedte volgt de stijl", st);
await done(ctx, errors);
