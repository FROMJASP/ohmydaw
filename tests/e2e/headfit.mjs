// Niets in een spoorkop ligt over iets anders (22-12-2026, Jasper: "onze tracks hebben spacing issues"): een lange
// kanaalnaam van de kaart duwde de ingang door de pan en de fader heen. Elke hoogte, elke dichtheid en kleurstrook.
import { appInit, open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open({
  init: () => {
    const names = Array.from({ length: 18 }, (_, i) => `IN ${i + 1} [Out ${i + 1} Block L]`);
    window.__engineInfo = { inputChannels: 18, inputNames: names };
  },
});
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(2000);

/** Zichtbare onderdelen van de kop die elkaar meer dan 1 px raken, of buiten de kop vallen. */
const clashes = () => p.evaluate(() => {
  const out = [];
  for (const h of document.querySelectorAll(".workmain .lane.trk > .hd.th")) {
    const H = h.getBoundingClientRect();
    const els = [...h.querySelectorAll(".name, .th-btns > .b, .th-in, .th-takes, .th-pan, .th-kind, .mfader, .th-inscol, .th-x, .hv, .hdmeter, .th-ico")].map((e) => ({ n: e.className.toString().split(" ").slice(0, 2).join("."), r: e.getBoundingClientRect() })).filter((x) => x.r.width && x.r.height);
    els.forEach((a, i) => {
      if (a.r.right > H.right + 1 || a.r.left < H.left - 1 || a.r.bottom > H.bottom + 1) out.push(`${a.n} buiten de kop`);
      for (const b of els.slice(i + 1)) {
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), v = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 1 && v > 1) out.push(`${a.n} x ${b.n} ${Math.round(w)}x${Math.round(v)}`);
      }
    });
  }
  return [...new Set(out)];
});

// Meeluisteren opent de ingang van de motor: dan komen de kanaalnamen binnen.
const openInput = async () => {
  await p.locator(".workmain .lane.trk[data-track]:not(.special) .th-btns .b.inp").first().click();
  await p.waitForTimeout(900);
};
await openInput();
ok((await p.locator(".workmain .th-in").first().innerText()).includes("Block L"), "de lange kanaalnaam staat er");
const setLook = (look) => p.evaluate((l) => {
  const k = "ohmydaw-layout", x = JSON.parse(localStorage.getItem(k) ?? "{}");
  localStorage.setItem(k, JSON.stringify({ ...x, look: { ...(x.look ?? {}), ...l } }));
}, look);
const head = p.locator(".workmain .lane.trk[data-track]:not(.special) > .hd.th").first();
// Elke stijl van de kop (ronde 6), en onze eigen met elke dichtheid en kleurstrook.
const HEADS = ["pro", "aluminium", "session", "console", "slate", "workshop", "pattern", "modular"];
for (const look of [{ head: "signal" }, { head: "signal", density: "roomy", strip: "number" }, { head: "signal", density: "compact", strip: "wide" }, ...HEADS.map((head) => ({ head, density: "normal", strip: "thin" }))]) {
  await setLook(look);
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(1500);
  if (!(await p.locator(".workmain .th-in").first().innerText()).includes("Block L")) await openInput();
  for (const to of [100, 70, 46, 160]) {
    const b = await head.boundingBox();
    await p.mouse.move(b.x + 80, b.y + b.height - 2);
    await p.mouse.down();
    await p.mouse.move(b.x + 80, b.y + to - 2, { steps: 6 });
    await p.mouse.up();
    await p.waitForTimeout(250);
    const c = await clashes();
    ok(c.length === 0, `${JSON.stringify(look)} op ${Math.round((await head.boundingBox()).height)} px: niets over elkaar`, c.join(", "));
    if (process.env.SHOT && to === 160) await p.screenshot({ path: `${process.env.SHOT}/head-${look.head}-${look.density ?? "std"}.png`, clip: { x: b.x - 40, y: b.y - 80, width: b.width + 60, height: 280 } });
  }
}
await done(ctx, errors);
