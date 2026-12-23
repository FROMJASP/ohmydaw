// Sporen verslepen in de tijdlijn laat zien hoe het wordt (Jasper, 8-12-2026: een blauwe lijn "is helemaal niet een fijne
// sleep ervaring, je wil kunnen zien hoe het eruit zal zien als je muisknop loslaat"): de andere sporen schuiven opzij naar
// hun plek, het gesleepte spoor hangt aan de muis, geen lijn. Loslaten zet de volgorde zo. SHOT=<map> voor een beeld.
import { open, newProject, ok, done } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 900, init: () => localStorage.setItem("ohmydaw-test", "1") });
await newProject(p);
for (let i = 0; i < 3; i++) await p.evaluate(() => window.__ohmydawTest.cmd("newMono"));
await p.waitForTimeout(400);
const lanes = () => p.locator(".lane.trk[data-track]:not(.special)");
const order = () => lanes().evaluateAll((els) => els.map((e) => e.dataset.track));
const before = await order();
ok(before.length >= 4, `${before.length} sporen`);

// Het laatste spoor naar boven slepen, aan een lege plek van zijn kop.
const last = lanes().nth(before.length - 1).locator(".hd");
const first = lanes().nth(0);
const lb = await last.boundingBox();
const fb = await first.boundingBox();
await p.mouse.move(lb.x + 8, lb.y + lb.height - 6);
await p.mouse.down();
await p.mouse.move(lb.x + 8, fb.y + 4, { steps: 16 });
await p.waitForTimeout(250);
const mid = await lanes().evaluateAll((els) => els.map((e) => ({ id: e.dataset.track, t: e.style.transform, lifted: e.classList.contains("lifted") })));
ok(!(await p.locator(".lanedrop").count()), "geen lijn");
ok(mid[0].t.includes("translateY(") && parseFloat(mid[0].t.match(/-?[\d.]+/)[0]) > 0, `bovenste spoor schuift omlaag (${mid[0].t})`);
ok(mid[mid.length - 1].lifted, "gesleept spoor is opgetild");
if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/lanedrag.png` });
await p.mouse.up();
await p.waitForTimeout(500);
const after = await order();
ok(!(await p.locator(".colorpick").count()), "slepen aan de kleurstreep opent geen kleuren");
ok(after[0] === before[before.length - 1], "laatste spoor staat nu bovenaan");
ok(after.slice(1).join() === before.slice(0, -1).join(), "de rest in dezelfde volgorde");
const rest = await lanes().evaluateAll((els) => els.map((e) => e.style.transform).filter(Boolean));
ok(rest.length === 0, "geen verschuiving over na loslaten");
// Esc tijdens slepen breekt af: niets verplaatst, geen verschuiving over (bugjacht 9-12-2026).
{
  const b2 = await lanes().nth(after.length - 1).locator(".hd").boundingBox();
  const t2 = await lanes().nth(0).boundingBox();
  await p.mouse.move(b2.x + 8, b2.y + b2.height - 6);
  await p.mouse.down();
  await p.mouse.move(b2.x + 8, t2.y + 4, { steps: 12 });
  await p.waitForTimeout(200);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(150);
  await p.mouse.up();
  await p.waitForTimeout(400);
  ok((await order()).join() === after.join(), "Esc tijdens slepen: volgorde blijft");
  const left = await p.evaluate(() => [...document.querySelectorAll(".lane.trk")].filter((e) => e.style.transform || e.classList.contains("lifted")).length);
  ok(left === 0, "Esc tijdens slepen: geen verschuiving over", String(left));
}

// Een spoor met een open automation-baan: de baan gaat mee, en het spoor eronder schuift ook over de baan heen.
{
  const ids = await order();
  await p.evaluate(() => window.__ohmydawTest.cmd("showAutomation"));
  await p.waitForTimeout(500);
  const autos = await p.locator(".lane.trk:not([data-track]):not(.special):not(.masterlane)").count();
  if (!autos) console.log("INFO geen automation-banen, rest overgeslagen");
  else {
    const top = lanes().nth(0);
    const tb = await top.locator(".hd").boundingBox();
    // Onderkant van het laatste spoor met zijn automation-baan eronder.
    const lastB = await p.evaluate((id) => {
      let el = document.querySelector(`.lane.trk[data-track="${id}"]`);
      while (el?.nextElementSibling?.matches(".lane.trk:not([data-track]):not(.special):not(.masterlane)")) el = el.nextElementSibling;
      const r = el.getBoundingClientRect();
      return { y: r.y, height: r.height };
    }, ids[ids.length - 1]);
    await p.mouse.move(tb.x + 8, tb.y + tb.height - 6);
    await p.mouse.down();
    await p.mouse.move(tb.x + 8, lastB.y + lastB.height - 4, { steps: 16 });
    await p.waitForTimeout(250);
    // De automation-baan direct onder het bovenste spoor beweegt mee.
    const follow = await p.evaluate((id) => {
      const el = document.querySelector(`.lane.trk[data-track="${id}"]`);
      const nx = el?.nextElementSibling;
      return nx && !nx.hasAttribute("data-track") ? nx.style.transform : null;
    }, ids[0]);
    ok(!!follow && follow.includes("translateY("), "automation-baan van het gesleepte spoor gaat mee", String(follow));
    await p.mouse.up();
    await p.waitForTimeout(500);
    const now = await order();
    ok(now[now.length - 1] === ids[0], "bovenste spoor staat onderaan", now.join());
    const stuck = await p.evaluate(() => [...document.querySelectorAll(".lane.trk")].filter((e) => e.style.transform).length);
    ok(stuck === 0, "geen verschuiving over (ook niet op automation-banen)", String(stuck));
  }
}
// Vastgezette sporen (bugjacht 9-12-2026: slepen deed niets): een vastgezet spoor schuift tussen de vastgezette, een los
// spoor tussen de losse; naar boven slepen zet het los spoor direct onder de vastgezette.
{
  await p.evaluate(() => window.__ohmydawTest.cmd("showAutomation"));
  await p.waitForTimeout(400);
  const ids = await order();
  const pin = async (i) => {
    await lanes().nth(i).locator(".hd .nm").click();
    await p.evaluate(() => window.__ohmydawTest.cmd("pinTrack"));
    await p.waitForTimeout(300);
  };
  await pin(2);
  await pin(3);
  const pinnedNow = await p.evaluate(() => [...document.querySelectorAll(".lane.trk.pinned[data-track]")].map((e) => e.dataset.track));
  ok(pinnedNow.join() === [ids[2], ids[3]].join(), "twee sporen vastgezet, bovenaan", pinnedNow.join());
  const drag = async (from, toY) => {
    const hb = await lanes().nth(from).locator(".hd").boundingBox();
    await p.mouse.move(hb.x + 8, hb.y + hb.height - 6);
    await p.mouse.down();
    await p.mouse.move(hb.x + 8, toY, { steps: 14 });
    await p.waitForTimeout(250);
    await p.mouse.up();
    await p.waitForTimeout(500);
  };
  // Het tweede vastgezette spoor boven het eerste.
  const top = await lanes().nth(0).boundingBox();
  await drag(1, top.y + 3);
  const o1 = await order();
  ok(o1[0] === ids[3] && o1[1] === ids[2], "vastgezet spoor slepen wisselt de vastgezette", o1.join());
  const stillPinned = await p.evaluate(() => [...document.querySelectorAll(".lane.trk.pinned[data-track]")].map((e) => e.dataset.track));
  ok(stillPinned.length === 2, "beide blijven vastgezet", stillPinned.join());
  // Een los spoor (onderaan) helemaal naar boven: direct onder de vastgezette.
  const t0 = await lanes().nth(0).boundingBox();
  await drag(o1.length - 1, t0.y + 3);
  const o2 = await order();
  ok(o2[2] === o1[o1.length - 1], "los spoor naar boven: direct onder de vastgezette", o2.join());
  ok(o2.slice(0, 2).join() === o1.slice(0, 2).join(), "vastgezette blijven bovenaan", o2.join());
  const stuck = await p.evaluate(() => [...document.querySelectorAll(".lane.trk")].filter((e) => e.style.transform).length);
  ok(stuck === 0, "geen verschuiving over na slepen met vastgezette", String(stuck));
  if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/lanedrag-pinned.png` });
}
await done(ctx, errors);
