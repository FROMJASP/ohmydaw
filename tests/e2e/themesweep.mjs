// Elk ingebouwd thema in de bevroren app (5-12-2026, kwaliteitsronde): wisselen geeft geen paginafout, en tekst blijft
// leesbaar op zijn achtergrond (contrast minstens 3:1, zoals WCAG voor grote tekst en bedieningselementen) in Edit, Mix,
// het stemapparaat, het Remote-paneel en een menu. Gedimde of uitgeschakelde tekst telt niet mee. Onder 3:1 (letters en
// cijfers, geen tekens als ● die een kleur als betekenis hebben) is een fout; LIST=1 toont alles onder 3. De afleiding in
// themeClean.ts (`readable`) zorgt voor 4,5:1 bij gewone tekst en 3:1 bij labels en schalen, ook in een eigen thema.
import { appInit, done, newProject, ok, open } from "./lib.mjs";

/** Het themavenster: los (tot 0.224.0) of het onderdeel Theme van Customize. */
const WIN = ".thmwin, .czwin[data-section=theme]";
const { ctx, p, errors } = await open({ width: 1440, height: 860 });
const { url } = await newProject(p);
await ctx.addInitScript(appInit);
await p.goto(url, { waitUntil: "networkidle" });
await p.waitForTimeout(2000);

/** Tekst die slecht te lezen is: [selector, tekst, contrast, voor, achter]. */
const weak = () =>
  p.evaluate(() => {
    const rgb = (s) => {
      const n = (s.match(/[\d.]+/g) ?? []).map(Number);
      // color-mix geeft color(srgb r g b / a) met 0 tot 1.
      return s.startsWith("color(") ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : n;
    };
    const lum = ([r, g, b]) => {
      const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const mix = (top, bot) => { const a = top[3] ?? 1; return [0, 1, 2].map((i) => top[i] * a + bot[i] * (1 - a)); };
    /** De kleur achter een element: vlakken van boven naar beneden gestapeld (verlopen: hun eerste kleur). */
    const bgOf = (el) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        let c = rgb(cs.backgroundColor);
        if ((c[3] ?? 1) === 0 && cs.backgroundImage.includes("gradient")) c = rgb(cs.backgroundImage.match(/rgba?\([^)]*\)/)?.[0] ?? "");
        if (c.length >= 3 && (c[3] ?? 1) > 0) { layers.push(c); if ((c[3] ?? 1) >= 1) break; }
      }
      let out = [0, 0, 0];
      for (let i = layers.length - 1; i >= 0; i--) out = mix(layers[i], out);
      return out;
    };
    const op = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
    const bad = [];
    const walk = document.createTreeWalker(document.querySelector(".studio") ?? document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent.trim()) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || op(el) < 0.75 || el.closest(":disabled, [aria-disabled=true], .off, .dim, .ghost, .nextjs-portal")) continue;
      const fg = rgb(cs.color);
      const bg = bgOf(el);
      const f = mix(fg, bg);
      const [a, b] = [lum(f), lum(bg)].sort((x, y) => y - x);
      const c = (a + 0.05) / (b + 0.05);
      if (c < 3 && /[A-Za-z0-9]/.test(n.textContent)) bad.push([el.className && typeof el.className === "string" ? `${el.tagName.toLowerCase()}.${el.className.split(" ").filter(Boolean).slice(0, 2).join(".")}` : el.tagName.toLowerCase(), n.textContent.trim().slice(0, 24), Math.round(c * 100) / 100, cs.color, `rgb(${bg.map(Math.round).join(",")})`]);
    }
    return bad;
  });

await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
await p.locator(WIN).first().waitFor();
const names = await p.locator(`:is(${WIN}) .thm-row`).evaluateAll((els) => els.map((e) => e.querySelector("b, .thm-name")?.textContent?.trim() || e.textContent.trim()));
await p.keyboard.press("Escape");
ok(names.length >= 10, "ingebouwde thema's", String(names.length));

const report = [];
for (let i = 0; i < names.length; i++) {
  await p.evaluate(() => window.dispatchEvent(new Event("studio:theme")));
  await p.locator(WIN).first().waitFor();
  await p.locator(`:is(${WIN}) .thm-row`).nth(i).click();
  await p.waitForTimeout(250);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(250);
  const before = errors.length;
  const all = [];
  // Edit met stemapparaat en een menu.
  all.push(...(await weak()));
  await p.locator(".tools .tnblock").click();
  await p.waitForTimeout(400);
  all.push(...(await weak()));
  await p.keyboard.press("Escape");
  await p.locator(".tools .rmbtn").click();
  await p.waitForTimeout(400);
  all.push(...(await weak()));
  await p.keyboard.press("Escape");
  await p.locator(".lane.trk[data-track]:not(.special) .hd").first().click({ button: "right", position: { x: 200, y: 30 } });
  await p.waitForTimeout(300);
  all.push(...(await weak()));
  await p.keyboard.press("Escape");
  // Mix.
  await p.keyboard.press("Control+Equal").catch(() => {});
  await p.locator(".views.seg button", { hasText: /^Mix$/ }).first().click();
  await p.waitForTimeout(500);
  all.push(...(await weak()));
  // Session (6-12-2026): rooster, Main, stoprij en mixer in elk thema leesbaar.
  await p.locator(".views.seg button", { hasText: /^Session$/ }).first().click();
  await p.waitForTimeout(500);
  all.push(...(await weak()));
  await p.locator(".views.seg button", { hasText: /^Edit$/ }).first().click();
  await p.waitForTimeout(400);
  const uniq = [...new Map(all.map((x) => [`${x[0]}|${x[1]}`, x])).values()];
  report.push([names[i], uniq]);
  ok(errors.length === before, `${names[i]}: geen paginafout`);
  const unreadable = uniq.filter((x) => x[2] < 3).sort((a, b) => a[2] - b[2]);
  ok(unreadable.length === 0, `${names[i]}: tekst leesbaar`, unreadable.map((x) => `${x[0]} "${x[1]}" ${x[2]}`).join(", "));
  if (process.env.LIST) for (const x of uniq) console.log("   ", x.join("  "));
}
await done(ctx, errors);
