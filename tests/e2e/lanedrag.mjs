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
ok(after[0] === before[before.length - 1], "laatste spoor staat nu bovenaan");
ok(after.slice(1).join() === before.slice(0, -1).join(), "de rest in dezelfde volgorde");
const rest = await lanes().evaluateAll((els) => els.map((e) => e.style.transform).filter(Boolean));
ok(rest.length === 0, "geen verschuiving over na loslaten");
await done(ctx, errors);
