// De kleuren van een region of drumblok op het canvas (LaneCanvas.tsx), zonder canvas of document, zodat
// scripts/verify-themes.ts elk thema, elke clipstijl en elke spoorkleur kan narekenen (ronde 5, docs/themes.md).
// Elke stijl kiest eerst zijn eigen kleur (de look van zijn DAW); haalt die zijn drempel niet op wat eronder ligt,
// dan schuift hij zo weinig mogelijk naar zwart of wit, wat het snelst leest. Zo houdt elke stijl zijn karakter.

import type { CLIP_LOOKS } from "./look";

export type RGB = [number, number, number];
export type ClipLook = (typeof CLIP_LOOKS)[number];
export type TitleLook = "bar" | "label" | "text" | "plate";

/**
 * Drempels (contrast zoals WCAG, 1 tot 21):
 * - NAME_MIN: de naam van een stuk is kleine tekst op een kleur; 4,5 zoals gewone tekst.
 * - WAVE_MIN: de golfvorm en de slagen zijn een grote gevulde vorm, geen tekst of dunne lijn: 2,5. Met 3 (WCAG 1.4.11)
 *   werd de lichte golfvorm van Logic en REAPER op een verzadigde region donker en leek het thema niet meer op zijn DAW.
 * - SEL_MIN: een gekozen stuk moet van een niet-gekozen te onderscheiden zijn op de vulling zelf. 1,25 is een
 *   duidelijke stap lichter of donkerder (de oude `brightness(1.22)` haalt dat op een middelgrijze vulling).
 */
export const NAME_MIN = 4.5;
export const WAVE_MIN = 2.5;
export const SEL_MIN = 1.25;
/** Logic tekent lichte golven op volle kleuren, ook op okergeel en groen (gemeten 1,9:1): met 2,5 werden die zwart. Studio One
 *  tekent zijn golf op donkerblauw op 2,0:1. */
export const waveMin = (look: ClipLook) => (look === "bright" ? 1.7 : look === "solid" ? 1.9 : WAVE_MIN);

const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

export function rgbHex(h: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const clamp = (v: number) => Math.max(0, Math.min(255, v));
export function blend(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
export function lum(c: RGB): number {
  const f = (v: number) => {
    const s = clamp(v) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
export function ratio(a: RGB, b: RGB): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * `fg` zo weinig mogelijk naar wit of zwart tot `min` contrast op `bg`. Eerst de kant die de kleur al op gaat (een lichte
 * golfvorm blijft licht, zoals in Logic); haalt zelfs wit of zwart daar de drempel niet, dan de andere kant.
 */
export function legible(fg: RGB, bg: RGB, min: number): RGB {
  if (ratio(fg, bg) >= min) return fg;
  const own = lum(fg) >= lum(bg) ? WHITE : BLACK;
  const to = ratio(own, bg) >= min ? own : own === WHITE ? BLACK : WHITE;
  for (let t = 0.05; t < 1; t += 0.05) {
    const c = blend(fg, to, t);
    if (ratio(c, bg) >= min) return c;
  }
  return to;
}

/** De kleuren van het thema waar een clip op of mee getekend wordt. */
export interface ClipGround {
  /** De banen (`--lanes`). */
  lanes: RGB;
  /** Het donkere vlak van `bar` en `outline` (`--bg11`). */
  well: RGB;
  /** De naambalk van een gekozen stuk (`--bg8`). */
  deep: RGB;
}

/** Het vlak van een clip in deze look; `p` is hoeveel spoorkleur er in `fill` zit. */
export function clipFill(look: ClipLook, color: RGB, p: number, g: ClipGround): RGB {
  switch (look) {
    case "line": return blend(g.lanes, color, 0.24);
    case "fill": return blend(g.lanes, color, p);
    case "solid": case "bright": case "ink": return color;
    // Gemeten (ronde 6): #712063 op #cca3c8, #33679e op #adcbe6, #183f1d op #b0d8b6: 36 tot 41% kleur op wit.
    case "pastel": return blend(WHITE, color, 0.38);
    // FL Studio: het lijf is 48% van de kleur van de kop over de donkere bodem.
    case "bar": return blend(g.well, color, 0.48);
    default: return blend(g.well, color, 0.1);
  }
}

/** Dezelfde lichtheid, `k` keer zo verzadigd (de lichte golven van Logic en FL Studio zijn gekleurd, niet grijs). */
function vivid(c: RGB, k: number): RGB {
  const grey = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map((v) => clamp(grey + (v - grey) * k)) as RGB;
}

/** Zoals `filter: brightness(1.22) saturate(1.08)`; is dat te weinig verschil (een lichte vulling), dan donkerder. */
export function selectedFill(fill: RGB): RGB {
  const b = fill.map((v) => v * 1.22) as RGB;
  const grey = 0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2];
  const up = b.map((v) => clamp(grey + (v - grey) * 1.08)) as RGB;
  if (ratio(up, fill) >= SEL_MIN) return up;
  for (let t = 0.05; t < 1; t += 0.05) {
    const c = blend(fill, BLACK, t);
    if (ratio(c, fill) >= SEL_MIN) return c;
  }
  // Bijna zwart van zichzelf (donkerblauw): dan lichter.
  for (let t = 0.05; t < 1; t += 0.05) {
    const c = blend(fill, WHITE, t);
    if (ratio(c, fill) >= SEL_MIN) return c;
  }
  return WHITE;
}

/** De golfvorm (en de slagen van een drumblok) op de vulling: de kleur van de look, leesbaar gemaakt. */
export function waveInk(look: ClipLook, color: RGB, fill: RGB): RGB {
  const over = (c: RGB, a: number) => blend(fill, c, Math.min(1, a));
  let want: RGB;
  switch (look) {
    case "line": want = color; break;
    case "ink": want = [30, 31, 35]; break;
    case "fill": want = over(BLACK, 0.62); break;
    case "solid": want = blend(BLACK, color, 0.36); break;
    case "pastel": want = color; break;
    case "bright": want = vivid(blend(WHITE, color, 0.26), 1.6); break;
    case "bar": want = vivid(blend(WHITE, color, 0.25), 2); break;
    default: want = over(blend(WHITE, color, 0.82), 0.82);
  }
  return legible(want, fill, waveMin(look));
}

/** Waar de naam van een stuk staat als de look het zegt (`auto`). */
export function titleFor(look: ClipLook, title: "auto" | TitleLook): TitleLook {
  if (title !== "auto") return title;
  if (look === "pastel") return "label";
  return look === "outline" || look === "bright" || look === "line" ? "text" : "bar";
}

/** Waar de naam op staat en welke kleur hij krijgt. `fill` is de vulling zoals getekend (gekozen: al lichter). */
export function nameColors(look: ClipLook, title: TitleLook, color: RGB, fill: RGB, selected: boolean, g: ClipGround): { ground: RGB; ink: RGB; label?: RGB; bar?: RGB } {
  if (title === "label") {
    // Pro Tools: 43% zwart over de vulling, witte vette letters.
    const label = blend(fill, BLACK, 0.43);
    return { ground: label, label, ink: legible(WHITE, label, NAME_MIN) };
  }
  if (title === "plate") {
    // REAPER: een neutrale balk boven het item, los van de kleur.
    const bar = selected ? blend(g.well, WHITE, 0.4) : blend(g.well, WHITE, 0.2);
    return { ground: bar, bar, ink: legible([183, 184, 179], bar, NAME_MIN) };
  }
  if (title === "bar") {
    const bar = selected ? g.deep : color;
    const want = selected ? blend(color, WHITE, 0.75) : ratio(WHITE, color) >= ratio([17, 17, 17], color) ? WHITE : blend(BLACK, color, 0.24);
    return { ground: bar, bar, ink: legible(want, bar, NAME_MIN) };
  }
  // Zonder balk staat de naam op de vulling zelf: de lichte spoorkleur (gekozen, outline) of zwart/wit.
  const want: RGB = selected || look === "outline" ? blend(color, WHITE, 0.75) : ratio(WHITE, fill) >= ratio([17, 17, 17], fill) ? WHITE : look === "ink" ? blend(BLACK, color, 0.24) : [17, 17, 17];
  return { ground: fill, ink: legible(want, fill, NAME_MIN) };
}

export const css = (c: RGB, a = 1) => (a >= 1 ? `rgb(${c.map((v) => Math.round(clamp(v))).join(",")})` : `rgba(${c.map((v) => Math.round(clamp(v))).join(",")},${a})`);
