// Leesbaarheid van een thema meten in de pagina (ronde 5, docs/themes.md "Ronde 5: leesbaarheid"). Gedeeld door
// tests/e2e/themesweep.mjs (CI) en .qa-out/site/themeaudit.mjs (alle schermen met schermafdrukken).
//
// Drempels (contrast zoals WCAG, 1 tot 21; kleurverschil als afstand in OKLab, 0 tot ongeveer 1):
export const LIMITS = {
  /** Tekst: 3:1, zoals WCAG voor grote tekst en bedieningselementen. De afleiding (`readable`) mikt op 4,5. */
  text: 3,
  /** Iconen (SVG fill of stroke): 3:1 zoals WCAG 1.4.11 voor niet-tekst. */
  icon: 3,
  /**
   * De rand van een knop of invoerveld tegen zijn achtergrond: 1,5:1, anders zie je niet waar hij is. Op donkere vlakken
   * rekent WCAG alles klein (#1a1a1a op #2a2a2c is 1,2:1 en toch goed te zien), dus een verschil in OKLab van
   * `edgeStep` telt ook (ongeveer wat 1,5:1 op middelgrijs is).
   */
  edge: 1.5,
  edgeStep: 0.075,
  /** Onder deze rand telt een knop als randloos (alleen tekst of icoon; die worden zelf gemeten). */
  edgeless: 1.12,
  edgelessStep: 0.03,
  /** Aan tegen uit (solo, demp, opnemen, Count In ...): 1,3:1 in lichtheid, of een duidelijk andere kleur. */
  onOff: 1.3,
  /** Een duidelijk andere kleur in OKLab (rood op grijs is 0,2; twee grijzen van 1,3:1 ongeveer 0,08). */
  hueStep: 0.12,
  /** Gekozen tegen niet gekozen (spoorkop, strook): 1,15:1 of een andere kleur (OKLab 0,06). */
  sel: 1.15,
  selStep: 0.06,
  /**
   * Kleurparen die vloeken: twee verzadigde kleuren (OKLCH chroma boven 0,08) met een duidelijk andere tint
   * (meer dan 50 graden) trillen tegen elkaar als hun lichtheid dicht bij elkaar ligt. Dan minstens 4,5:1.
   */
  clashChroma: 0.08,
  clashHue: 50,
  clash: 4.5,
};

/** Draait in de pagina: geeft de problemen in `root` (standaard de hele studio). */
export function measure([L, rootSel]) {
  const parse = (s) => {
    if (!s || s === "none" || s === "transparent") return null;
    const n = (s.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
    if (s.startsWith("color(")) return [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1];
    if (s.startsWith("rgb")) return [n[0], n[1], n[2], n[3] ?? 1];
    if (s.startsWith("#")) {
      const h = s.slice(1);
      const f = h.length === 3 ? [...h].map((c) => c + c) : h.match(/../g);
      return [...f.slice(0, 3).map((x) => parseInt(x, 16)), f[3] ? parseInt(f[3], 16) / 255 : 1];
    }
    return null;
  };
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const over = (top, bot) => { const a = top[3] ?? 1; return [0, 1, 2].map((i) => top[i] * a + bot[i] * (1 - a)); };
  const oklab = ([r, g, b]) => {
    const [R, G, B] = [r, g, b].map(lin);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const dE = (a, b) => { const x = oklab(a), y = oklab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
  const lch = (c) => { const [, a, b] = oklab(c); return [Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]; };
  const clashes = (fg, bg) => {
    const [c1, h1] = lch(fg), [c2, h2] = lch(bg);
    const dh = Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2));
    return c1 > L.clashChroma && c2 > L.clashChroma && dh > L.clashHue && ratio(fg, bg) < L.clash;
  };
  /** De kleur achter een element: vlakken van boven naar beneden gestapeld (verloop: de middelste kleur). */
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      let c = parse(cs.backgroundColor);
      if ((!c || c[3] === 0) && cs.backgroundImage.includes("gradient")) {
        const all = cs.backgroundImage.match(/(rgba?|color)\([^)]*\)/g) ?? [];
        c = parse(all[Math.floor(all.length / 2)] ?? "");
      }
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let out = [0, 0, 0];
    for (let i = layers.length - 1; i >= 0; i--) out = over(layers[i], out);
    return out;
  };
  const op = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") return false;
    // Iets anders ligt eroverheen (een venster): niet wat je ziet.
    const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const top = document.elementFromPoint(x, y);
    return !top || el.contains(top) || top.contains(el) || top === el;
  };
  // Uit, gedimd, een tekening van de studio (voorbeelden in Customize), of een kleur als betekenis (spoorkleur).
  const SKIP = ":disabled, [aria-disabled=true], .off, .dim, .ghost, .nextjs-portal, .lk-mini, .mini-studio, .thm-mini, .wsprev, .tbc-demo, .lanecv, canvas, .cb, .swatch, .colorpick, .omd-logo, svg.knob";
  const name = (el) => (typeof el.className === "string" && el.className ? `${el.tagName.toLowerCase()}.${el.className.split(" ").filter(Boolean).slice(0, 2).join(".")}` : el.tagName.toLowerCase()) + (el.closest("[data-panel]") ? `@${el.closest("[data-panel]").getAttribute("data-panel")}` : "");
  const root = document.querySelector(rootSel ?? "body") ?? document.body;
  const out = [];
  const push = (kind, el, value, need, fg, bg, what = "") => out.push({ kind, el: name(el), what: what.slice(0, 24), value: Math.round(value * 100) / 100, need, fg: fg.map(Math.round).join(","), bg: bg.map(Math.round).join(",") });

  // 1. Tekst (en kleurparen die vloeken).
  const seen = new Set();
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !/[A-Za-z0-9]/.test(n.textContent)) continue;
    seen.add(el);
    if (el.closest(SKIP) || !visible(el) || op(el) < 0.75) continue;
    const bg = bgOf(el), fg = over(parse(getComputedStyle(el).color) ?? [0, 0, 0, 1], bg);
    const c = ratio(fg, bg);
    if (c < L.text) push("text", el, c, L.text, fg, bg, n.textContent.trim());
    else if (clashes(fg, bg)) push("clash", el, c, L.clash, fg, bg, n.textContent.trim());
  }
  // 2. Iconen: elke getekende vorm in een svg met een kleur (geen tekening van de studio).
  for (const svg of root.querySelectorAll("svg")) {
    if (svg.closest(SKIP) || !visible(svg) || op(svg) < 0.75) continue;
    const r = svg.getBoundingClientRect();
    if (r.width > 64 || r.height > 64) continue;
    const bg = bgOf(svg.parentElement);
    let worst = null;
    for (const s of svg.querySelectorAll("path, rect, circle, ellipse, line, polyline, polygon")) {
      const cs = getComputedStyle(s);
      if (Number(cs.opacity) * Number(cs.fillOpacity) < 0.5 && Number(cs.opacity) * Number(cs.strokeOpacity) < 0.5) continue;
      for (const c of [cs.fill, cs.stroke]) {
        const p = parse(c);
        if (!p || p[3] < 0.5) continue;
        const fg = over(p, bg), v = ratio(fg, bg);
        if (!worst || v > worst.v) worst = { v, fg }; // het sterkste deel telt (een icoon met een zachte vulling)
      }
    }
    if (worst && worst.v < L.icon) push("icon", svg.closest("button, [role=button], span, i, div") ?? svg, worst.v, L.icon, worst.fg, bg);
    else if (worst && clashes(worst.fg, bg)) push("clash", svg.closest("button, span, div") ?? svg, worst.v, L.clash, worst.fg, bg, "icoon");
  }
  // 3. Randen van knoppen en invoervelden.
  for (const el0 of root.querySelectorAll("button, input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=color]), textarea, [role=button], .osel")) {
    if (el0.closest(SKIP) || !visible(el0) || op(el0) < 0.75) continue;
    // Spoorkop in de stijl van een andere DAW (ronde 6): vlak en achtergrond zijn daar gemeten, en de rand is er soms zo zacht
    // (Logic, Cubase). De letter zelf moet wel gewoon te lezen zijn (deel 1). Onze eigen stijl volgt de regel.
    if (document.documentElement.dataset.head !== "signal" && el0.closest(".hd.th")) continue;
    // Een kaal invoerveld in een omhulsel met de rand (zoekvelden): het omhulsel is het veld.
    const bare = (e) => { const c = getComputedStyle(e); return !(parse(c.backgroundColor)?.[3] > 0) && !(parseFloat(c.borderTopWidth) >= 1 && parse(c.borderTopColor)?.[3] > 0.05); };
    const el = /^(INPUT|TEXTAREA)$/.test(el0.tagName) && bare(el0) && el0.parentElement && !bare(el0.parentElement) ? el0.parentElement : el0;
    const cs = getComputedStyle(el);
    const outer = bgOf(el.parentElement);
    const own = parse(cs.backgroundColor);
    const fill = own && own[3] > 0 ? over(own, outer) : outer;
    const bw = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
    const bc = parse(cs.borderTopColor);
    const border = bw >= 1 && bc && bc[3] > 0.05 ? over(bc, outer) : null;
    // Een lichtrandje binnenin (inset box-shadow, zoals de knoppen van OhMyDAW) telt ook als rand.
    const inset = (cs.boxShadow.match(/(rgba?|color)\([^)]*\)[^,]*inset|inset[^,]*?(rgba?|color)\([^)]*\)/g) ?? []).map((s) => parse(s.match(/(rgba?|color)\([^)]*\)/)[0])).filter(Boolean).map((c) => over(c, fill));
    const sides = [[fill, outer], ...(border ? [[border, outer], [border, fill]] : []), ...inset.map((c) => [c, outer])];
    const edge = Math.max(...sides.map(([a, b]) => ratio(a, b)));
    const step = Math.max(...sides.map(([a, b]) => dE(a, b)));
    const field = /^(INPUT|TEXTAREA)$/.test(el0.tagName);
    if (edge < L.edgeless && step < L.edgelessStep && !field) continue;
    if (edge < L.edge && step < L.edgeStep) push("edge", el, edge, L.edge, border ?? fill, outer, el.textContent?.trim() || el.getAttribute("aria-label") || "");
  }
  /** Wat een toestand zichtbaar maakt naast het vlak: tekst of icoon, rand, outline, ring (box-shadow). */
  const marks = (el, bg) => {
    const cs = getComputedStyle(el);
    const out = [over(parse(cs.color) ?? [0, 0, 0, 1], bg)];
    if (parseFloat(cs.borderTopWidth) >= 1 && parse(cs.borderTopColor)) out.push(over(parse(cs.borderTopColor), bg));
    if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 1 && parse(cs.outlineColor)) out.push(over(parse(cs.outlineColor), bg));
    const ring = cs.boxShadow.match(/(rgba?|color)\([^)]*\)/);
    if (ring && parse(ring[0])) out.push(over(parse(ring[0]), bg));
    return out;
  };
  // 4. Aan tegen uit: een knop die aan staat tegen een gelijke die uit staat (zelfde eerste klasse, zelfde ouder of rij).
  for (const on of root.querySelectorAll(".on, [aria-pressed=true]")) {
    if (on.closest(SKIP) || !visible(on)) continue;
    const key = (el) => (typeof el.className === "string" ? el.className.split(" ").filter((c) => c && c !== "on").sort().join(".") : "");
    const k = key(on);
    if (!k) continue;
    // Dezelfde soort knop die uit staat: dezelfde klassen zonder `on`, in dezelfde rij (of een rij hoger).
    const row = on.parentElement?.parentElement ?? on.parentElement;
    const off = [...(row?.querySelectorAll(on.tagName) ?? [])].find((x) => x !== on && !x.classList.contains("on") && x.getAttribute("aria-pressed") !== "true" && key(x) === k && visible(x));
    if (!off) continue;
    const a = bgOf(on), b = off ? bgOf(off) : bgOf(on.parentElement);
    // Ook de tekst, het icoon, de rand of een ring (box-shadow, outline) mag het verschil maken.
    // Ook de onderdelen (een tegel met een rand om zijn plaatje): de eerste acht, op dezelfde plek vergeleken.
    const deep = (el, bg) => [...marks(el, bg), ...[...el.querySelectorAll("*")].slice(0, 8).flatMap((c) => marks(c, bgOf(c)))];
    const ma = deep(on, a), mb = off ? deep(off, b) : [];
    const pairs2 = [[a, b], ...ma.map((x, i) => [x, mb[i] ?? (off ? b : x)])];
    const v = Math.max(...pairs2.map(([x, y]) => ratio(x, y))), d = Math.max(...pairs2.map(([x, y]) => dE(x, y)));
    if (v < L.onOff && d < L.hueStep) push("onoff", on, v, L.onOff, a, b, on.textContent?.trim() || on.getAttribute("aria-label") || "");
  }
  // 5. Gekozen tegen niet gekozen: spoorkoppen en stroken.
  const pairs = [[".lane.trk.sel > .hd", ".lane.trk:not(.sel):not(.special) > .hd"], [".strip.sel", ".strip:not(.sel):not(.master)"], [".mstrip.sel", ".mstrip:not(.sel)"]];
  for (const [s1, s2] of pairs) {
    const a = [...root.querySelectorAll(s1)].find(visible), b = [...root.querySelectorAll(s2)].find(visible);
    if (!a || !b) continue;
    const ca = bgOf(a), cb = bgOf(b);
    const ma = marks(a, ca), mb = marks(b, cb);
    const prs = [[ca, cb], ...ma.map((x, i) => [x, mb[i] ?? cb])];
    const v = Math.max(...prs.map(([x, y]) => ratio(x, y))), d = Math.max(...prs.map(([x, y]) => dE(x, y)));
    if (v < L.sel && d < L.selStep) push("select", a, v, L.sel, ca, cb, s1);
  }
  return out;
}

/** Problemen in de pagina, zonder dubbele (zelfde soort, element en tekst). */
export async function problems(p, root) {
  const all = await p.evaluate(measure, [LIMITS, root]);
  return [...new Map(all.map((x) => [`${x.kind}|${x.el}|${x.what}`, x])).values()];
}
