// Knoppen passen in de strook (10-12-2026, Jasper: "mixer tracks zijn zo smal dat knoppen er niet eens in passen???"):
// bij elke breedte (smal, normaal, breed) ligt elke knop en elk vak van een strook binnen die strook.
import { done, newProject, ok, open } from "./lib.mjs";

const { ctx, p, errors } = await open({ width: 1500, height: 900 });
await newProject(p);
await p.evaluate(() => window.__ohmydawTest?.cmd?.("showMix"));
await p.keyboard.press("Tab");
await p.waitForTimeout(600);
ok(await p.locator(".mixer .strip").count() >= 2, "Mix open met stroken");
// Elke breedte met elke dichtheid en knopvorm (roomy maakt de knoppen groter).
for (const [w, d, b] of ["narrow", "normal", "wide"].flatMap((w) => ["compact", "normal", "roomy"].flatMap((d) => ["square", "pill"].map((b) => [w, d, b])))) {
  await p.evaluate(([w, d, b]) => { const h = document.documentElement; h.setAttribute("data-mixw", w); h.setAttribute("data-density", d); h.setAttribute("data-buttons", b); }, [w, d, b]);
  await p.waitForTimeout(150);
  const out = await p.evaluate(() => {
    const bad = [];
    for (const st of document.querySelectorAll(".mixer .strip")) {
      const r = st.getBoundingClientRect();
      for (const el of st.querySelectorAll(".sec .b, .sec .slot, .sec .osel")) {
        const e = el.getBoundingClientRect();
        if (e.width && (e.left < r.left - 0.5 || e.right > r.right + 0.5)) bad.push(`${el.className} ${Math.round(e.left - r.left)}..${Math.round(e.right - r.left)} van ${Math.round(r.width)}`);
      }
    }
    return bad;
  });
  ok(out.length === 0, `${w} ${d} ${b}: alles binnen de strook`, out.slice(0, 4).join(" | "));
}
await done(ctx, errors);
