"use client";

// Eén baan van de tijdlijn als canvas (zware sessies stap 8). Regions, golfvormen,
// fades, drumblokken en het overzicht van een groep worden getekend in plaats van als
// HTML neergezet: één canvas per baan, zo breed als wat je ziet (sticky), en alleen
// voor banen die in beeld zijn. Klikken, slepen en menu's blijven bij RegionClip en
// DrumClipView, maar die zetten alleen nog een doorzichtig klikvlak neer, en alleen
// voor wat in de buurt van het beeld ligt. Wie sleept tekent zichzelf (zoals vroeger)
// en meldt dat hier, zodat het canvas hem dan overslaat.

import { CLIP_LOOKS, CORNERS, INSETS, TITLES, WAVES } from "@/lib/look";
import { onThemeChange, themeColor } from "@/lib/theme";
import { fadeLine } from "@/lib/fadeShape";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { regionName } from "@/i18n/stretch";
import type { Take } from "@/db/schema";
import { clipFill as fillOf, css, nameColors, selectedFill, titleFor, waveInk, type ClipGround, type RGB, type TitleLook } from "@/lib/clipColors";
import { takeIsHere } from "@/lib/comp";
import { rangePeaks } from "@/lib/wavePeaks";
import { barAfterFile, fileSec, hasMarkers, regionEnd, type Region, type RegionTime } from "@/lib/regions";
import { knownTransients, onTransients, transientView, transientsOf } from "@/lib/transients";
import { minStrength } from "@/lib/audioQuantize";
import type { TimeMap } from "@/lib/tempoMap";
import { waveHeight } from "@/lib/waveform";
import { gainLinePath } from "./gainLine";
import { dbToFader, formatDb } from "@/lib/mixer";
import { clipPhase, patternBars, type DrumClip, type Pad, type Pattern } from "@/lib/drums";

export type LaneItem =
  | {
      kind: "region";
      id: string;
      region: Region;
      /** Hoe de region in de tijd ligt (tempokaart en tape-stand). */
      rt: RegionTime;
      take: Take | undefined;
      selected: boolean;
      /** Meeschuiven met een ander stuk dat gesleept wordt, in maten. */
      follow: number;
      /** Alleen tekenen: de kleur van zijn take (comping in Logic-stijl, compStyle.ts), als de region geen eigen kleur heeft. */
      tint?: string;
    }
  | {
      kind: "drum";
      id: string;
      clip: DrumClip;
      /** De tempokaart als de maatsoort wisselt: een patroonmaat is vier kwartnoten, niet een maat. */
      map?: TimeMap;
      pattern: Pattern | undefined;
      pads: Pad[];
      selected: boolean;
      follow: number;
    }
  | {
      /** Een blok in het overzicht van een groep (alleen kijken). */
      kind: "block";
      id: string;
      at: number;
      len: number;
      top: number;
      height: number;
      color: string;
    };

/** Begin en eind in maten (voor het klikvlak: wat in de buurt van het beeld ligt). */
function spanOf(it: LaneItem): [number, number] {
  if (it.kind === "region") return [it.region.start, regionEnd(it.region, it.rt)];
  if (it.kind === "drum") return [it.clip.start, it.clip.start + it.clip.bars];
  return [it.at, it.at + it.len];
}

/** Een stuk dat zichzelf tekent omdat het gesleept wordt. */
const LaneDrag = createContext<(id: string, on: boolean) => void>(() => {});
/** Voor RegionClip en DrumClipView: tijdens slepen tekent het stuk zichzelf, niet het canvas. */
export const useLaneDrag = () => useContext(LaneDrag);

// ---- kleuren -------------------------------------------------------------------------

let probe: CanvasRenderingContext2D | null = null;
const rgbCache = new Map<string, [number, number, number]>();
/** Een CSS-kleur als r, g, b (via een canvas, dat elke schrijfwijze kent). */
function rgbOf(color: string): [number, number, number] {
  const hit = rgbCache.get(color);
  if (hit) return hit;
  probe ??= document.createElement("canvas").getContext("2d");
  let out: [number, number, number] = [128, 128, 128];
  if (probe) {
    probe.fillStyle = "#808080";
    probe.fillStyle = color;
    const v = String(probe.fillStyle);
    const m = /^#([0-9a-f]{6})$/i.exec(v);
    if (m) {
      const n = parseInt(m[1], 16);
      out = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    } else {
      const r = /rgba?\(([^)]+)\)/.exec(v);
      if (r) {
        const p = r[1].split(",").map((x) => parseFloat(x));
        out = [p[0], p[1], p[2]];
      }
    }
  }
  rgbCache.set(color, out);
  return out;
}
/** Een kleur met doorzichtigheid, voor op het canvas. */
function withAlpha(color: string, a: number): string {
  const [r, g, b] = rgbOf(color);
  return `rgba(${r},${g},${b},${a})`;
}
const hex = (c: [number, number, number]) => `rgb(${c.map((v) => Math.round(Math.max(0, Math.min(255, v)))).join(",")})`;
/** Zoals `color-mix(in srgb, kleur p%, var(--lanes))` in de CSS van de clips (de banen van het thema). */
function mix(color: string, p: number, base: [number, number, number] = rgbOf(themeColor("--lanes", themeColor("--bg15")))): [number, number, number] {
  const c = rgbOf(color);
  return [c[0] * p + base[0] * (1 - p), c[1] * p + base[1] * (1 - p), c[2] * p + base[2] * (1 - p)];
}

// ---- golfvormen ----------------------------------------------------------------------

type Peaks = { cols: number; lanes: Float32Array[] };
/** Per stuk van een take de laatst opgehaalde golfvorm, op welke resolutie ook. */
const peakCache = new Map<string, Peaks>();
/** Zoveel stukken golfvorm onthouden (een paar kB per stuk op gewone zoom). */
const PEAK_CACHE_MAX = 6000;
const peakWant = new Map<string, { cols: number; timer: number }>();
const hereCache = new Map<string, boolean | "pending">();
/** Banen die opnieuw moeten tekenen als er een golfvorm binnenkomt. */
const redrawAll = new Set<() => void>();
let redrawQueued = false;
function redrawSoon() {
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(() => {
    redrawQueued = false;
    for (const f of redrawAll) f();
  });
}

// Aanslagen die binnenkomen, of de stand die aan of uit gaat: opnieuw tekenen.
if (typeof window !== "undefined") {
  onTransients(redrawSoon);
  // Een ander thema: alles opnieuw met de nieuwe kleuren (themeColor leest ze opnieuw).
  onThemeChange(redrawSoon);
}

const askedTransients = new Set<string>();

/**
 * Hoe clips eruitzien (Layout.look.clips, docs/themes.md, gemeten in schermafdrukken van elke DAW):
 * `fill` de spoorkleur gemengd met de baan en een zwarte golfvorm; `solid` de volle kleur met een donkere
 * tint als golfvorm; `bright` de volle kleur met een lichte golfvorm en de naam zonder balk; `pastel` een
 * lichte vulling met de golfvorm in de donkere spoorkleur en de naam in een donker label; `bar` een donker
 * vlak met een gekleurde naambalk en een gekleurde golfvorm; `outline` donker met een gekleurde rand.
 * Gelezen van <html data-clips>, bij elke andere indeling opnieuw.
 */
type ClipLook = (typeof CLIP_LOOKS)[number];
let clipLook: ClipLook = "fill";
/**
 * De vorm (ronde 4, docs/themes.md): hoeken (`R`), marge boven en onder in de baan (`PAD`), waar de naam staat
 * (`titleLook`) en hoe de golfvorm getekend wordt (`waveLook`). Ook van <html>, zoals de clips.
 */
let R = 3;
let PAD = 2;
let titleLook: (typeof TITLES)[number] = "auto";
let waveLook: (typeof WAVES)[number] = "fill";
const RADIUS: Record<(typeof CORNERS)[number], number> = { soft: 3, square: 0, round: 6 };
const PADS: Record<(typeof INSETS)[number], number> = { gap: 2, flush: 0.5 };
const oneOf = <T extends string>(list: readonly T[], v: string | undefined, d: T): T => ((list as readonly string[]).includes(v ?? "") ? (v as T) : d);
function readLook() {
  if (typeof document === "undefined") return;
  const ds = document.documentElement.dataset;
  const next: ClipLook = oneOf(CLIP_LOOKS, ds.clips, "fill");
  const r = RADIUS[oneOf(CORNERS, ds.corners, "soft")];
  const pad = PADS[oneOf(INSETS, ds.inset, "gap")];
  const title = oneOf(TITLES, ds.title, "auto");
  const wave = oneOf(WAVES, ds.wave, "fill");
  if (next !== clipLook || r !== R || pad !== PAD || title !== titleLook || wave !== waveLook) {
    clipLook = next;
    R = r;
    PAD = pad;
    titleLook = title;
    waveLook = wave;
    redrawSoon();
  }
}
/** Waar de naam van een stuk staat: een eigen keuze, of (auto) wat bij de clips hoort, zoals tot 0.232.0. */
function titleOf(): TitleLook {
  return titleFor(clipLook, titleLook);
}
if (typeof window !== "undefined") {
  readLook();
  // Op het attribuut zelf letten: applyLook zet het pas nadat de indeling veranderde (een microtask erna was te vroeg,
  // dan bleven de clips in de oude look tot er toevallig iets anders opnieuw tekende).
  new MutationObserver(readLook).observe(document.documentElement, { attributes: true, attributeFilter: ["data-clips", "data-corners", "data-inset", "data-title", "data-wave"] });
}
const WHITE: [number, number, number] = [255, 255, 255];
const BLACK: [number, number, number] = [0, 0, 0];
/** De kleuren van het thema onder en rond een clip (clipColors.ts). */
function ground(): ClipGround {
  return { lanes: rgbOf(themeColor("--lanes", themeColor("--bg15"))), well: rgbOf(themeColor("--bg11")), deep: rgbOf(themeColor("--bg8")) };
}
/** Het vlak van een clip in deze look. */
function clipFill(color: string, p: number): RGB {
  return fillOf(clipLook, rgbOf(color), p, ground());
}
/** De golfvorm en de slagen op deze vulling (clipColors.ts: leesbaar gemaakt), met doorzichtigheid voor zachte slagen. */
function inkInClip(color: string, fill: RGB, alpha = 1): string {
  return css(waveInk(clipLook, rgbOf(color), fill), alpha);
}

/** De kleur van de highlight (`--hl`), één keer gelezen. */
let hlColor = "";
let hlAt = 0;
function highlight(): string {
  // Opnieuw lezen na een seconde: de accentkleur kan omgezet zijn.
  const now = performance.now();
  if ((!hlColor || now - hlAt > 1000) && typeof document !== "undefined") {
    hlColor = themeColor("--hl", themeColor("--green64"));
    hlAt = now;
  }
  return hlColor || themeColor("--green64");
}

/**
 * Warp-markers (altijd) en, als die stand aan is, de aanslagen van de take (docs/quantize.md).
 * Alleen wat in beeld is, en de aanslagen alleen als ze minstens 4 px uit elkaar liggen (genoeg zoom).
 */
function drawMarks(d: DrawCtx, it: Extract<LaneItem, { kind: "region" }>, left: number, width: number, top: number) {
  const { ctx, barW, h } = d;
  const r = it.region;
  const xOf = (f: number) => left - d.x0 + (barAfterFile(it.rt, r, r.start, f - r.offset) - r.start) * barW;
  const view = transientView();
  ctx.save();
  ctx.beginPath();
  ctx.rect(left - d.x0 + 1, top, width - 2, h - 3 - top);
  ctx.clip();
  if (view.on && it.take) {
    const tr = knownTransients(it.take.id);
    if (!tr) {
      // Eén keer vragen per take (in de browser of een oude app komt er niets).
      if (!askedTransients.has(it.take.id)) {
        askedTransients.add(it.take.id);
        void transientsOf(it.take.id);
      }
    }
    else {
      const min = minStrength(view.sensitivity);
      // Eerst de eerste in de region (binair zoeken), dan tot het eind of de rand van het beeld.
      let lo = 0;
      let hi = tr.t.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (tr.t[m] < r.offset) lo = m + 1;
        else hi = m;
      }
      const end = r.offset + r.length;
      let count = 0;
      for (let i = lo; i < tr.t.length && tr.t[i] < end; i++) if (tr.s[i] >= min) count++;
      if (count && width / count >= 4) {
        ctx.fillStyle = "rgba(255,255,255,.5)";
        let last = -Infinity;
        for (let i = lo; i < tr.t.length && tr.t[i] < end; i++) {
          if (tr.s[i] < min) continue;
          const x = Math.round(xOf(tr.t[i])) + 0.5;
          if (x < -2) continue;
          if (x > d.w + 2) break;
          if (x - last < 2) continue;
          last = x;
          // Een streepje over de golfvorm, sterker bovenaan.
          ctx.fillRect(x - 0.5, top, 1, Math.max(4, (h - 3 - top) * (0.35 + 0.65 * tr.s[i])));
        }
      }
    }
  }
  const m = r.elastic?.markers;
  if (m?.length) {
    ctx.fillStyle = highlight();
    for (const [f] of m) {
      if (f <= r.offset + 1e-6 || f >= r.offset + r.length - 1e-6) continue;
      const x = Math.round(xOf(f)) + 0.5;
      if (x < -4 || x > d.w + 4) continue;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(x - 0.5, top, 1, h - 3 - top);
      ctx.globalAlpha = 1;
      // Een driehoekje bovenaan, zoals een warp-marker.
      ctx.beginPath();
      ctx.moveTo(x - 3.5, top);
      ctx.lineTo(x + 3.5, top);
      ctx.lineTo(x, top + 4.5);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Of het geluid van een take op deze computer staat; tot het antwoord er is: ja. */
function hereOf(take: Take, rev: number): boolean {
  if (take.id.startsWith(DEMO_TAKE)) return true;
  const key = `${take.id}|${rev}`;
  const v = hereCache.get(key);
  if (v === undefined) {
    hereCache.set(key, "pending");
    void takeIsHere(take).then((ok) => {
      hereCache.set(key, ok);
      if (!ok) redrawSoon();
    });
    return true;
  }
  return v !== false;
}

/** Wat er al is voor dit stuk take, op welke resolutie ook (voor een region die gaat slepen). */
export function cachedPeaks(take: Take, offset: number, length: number, rev: number): Float32Array[] | undefined {
  return peakCache.get(`${take.id}|${offset.toFixed(6)}|${length.toFixed(6)}|${rev}`)?.lanes;
}

/**
 * De golfvorm van een stuk take op `cols` kolommen. Geeft wat er al is (ook op een
 * andere resolutie, dan rekt het canvas hem op) en haalt de juiste even later op, zodat
 * glijdend zoomen niet per beeld honderden verzoeken doet.
 */
function peaksOf(take: Take, offset: number, length: number, cols: number, rev: number): Peaks | undefined {
  if (take.id.startsWith(DEMO_TAKE)) return demoPeaks(take.id, cols);
  const key = `${take.id}|${offset.toFixed(6)}|${length.toFixed(6)}|${rev}`;
  const have = peakCache.get(key);
  if (have && have.cols === cols) return have;
  const want = peakWant.get(key);
  if (!want || want.cols !== cols) {
    if (want) window.clearTimeout(want.timer);
    const timer = window.setTimeout(() => {
      void rangePeaks(take, offset, offset + length, cols)
        .then((lanes) => {
          if (peakWant.get(key)?.cols !== cols) return;
          peakWant.delete(key);
          // Nieuwste achteraan; boven de grens gaat de oudste eruit.
          peakCache.delete(key);
          peakCache.set(key, { cols, lanes });
          if (peakCache.size > PEAK_CACHE_MAX) peakCache.delete(peakCache.keys().next().value!);
          redrawSoon();
        })
        .catch(() => peakWant.delete(key));
    }, have ? 120 : 0);
    peakWant.set(key, { cols, timer });
  }
  return have;
}

// ---- voorbeeld (Customize > Tracks) ----------------------------------------------------

/**
 * Customize > Tracks laat de echte studio zien, niet een natekening (Jasper, 8-12-2026: "de voorbeelden lijken volgens mij
 * nog niet eens op hoe het er echt uit ziet"). Een take waarvan de id hiermee begint heeft geen geluid: zijn golfvorm wordt
 * uitgerekend (vast, uit de id), de rest tekent precies zoals elke baan (drawRegion, dezelfde look van <html>).
 */
export const DEMO_TAKE = "__cz-demo:";
const demoCache = new Map<string, Peaks>();
export function demoPeaks(id: string, cols: number): Peaks {
  const key = `${id}|${cols}`;
  const have = demoCache.get(key);
  if (have) return have;
  let seed = 0;
  for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const lane = new Float32Array(cols);
  // Aanslagen met een staart, zoals gespeeld geluid: een paar per maat, wisselend hard.
  const hits = 6 + (seed % 5);
  for (let i = 0; i < cols; i++) {
    const t = (i / cols) * hits;
    const ph = t - Math.floor(t);
    const k = Math.floor(t);
    const amp = 0.45 + 0.4 * Math.abs(Math.sin(k * 1.7 + seed));
    // Ruis uit een vaste reeks, zodat elke tekening hetzelfde is.
    const n = Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453;
    const noise = 0.55 + 0.45 * (n - Math.floor(n));
    lane[i] = Math.min(1, amp * Math.exp(-ph * 2.2) * noise + 0.04);
  }
  const out = { cols, lanes: [lane] };
  if (demoCache.size > 64) demoCache.clear();
  demoCache.set(key, out);
  return out;
}

/** Eén baan van het voorbeeld: de echte tekencode op een canvas zo breed als `width`, zonder klikvlakken. */
export function DemoLane({ items, color, barW, height, width, scale }: {
  items: LaneItem[];
  color: string;
  barW: number;
  height: number;
  width: number;
  scale: "linear" | "db";
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const props = useRef({ items, color, barW, height, width, scale });
  const draw = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const { items, color, barW, height, width, scale } = props.current;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(width * dpr));
    c.height = Math.max(1, Math.round(height * dpr));
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const font = `600 9.5px ${getComputedStyle(c).fontFamily || "system-ui"}`;
    const d: DrawCtx = { ctx, x0: 0, w: width, h: height, barW, color, scale, rev: 0, font, skip: new Set(), gainEdit: false };
    for (const pass of [false, true]) {
      for (const it of items) {
        if (it.kind !== "region" || it.selected !== pass) continue;
        drawRegion(d, it);
      }
    }
  }, []);
  useLayoutEffect(() => {
    props.current = { items, color, barW, height, width, scale };
    draw();
  });
  useEffect(() => {
    redrawAll.add(draw);
    return () => void redrawAll.delete(draw);
  }, [draw]);
  return <canvas ref={canvas} className="czlane" style={{ width, height }} />;
}

// ---- tekenen -------------------------------------------------------------------------

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

let stripes: CanvasPattern | null = null;
function awayPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (stripes) return stripes;
  const c = document.createElement("canvas");
  c.width = 12;
  c.height = 12;
  const g = c.getContext("2d");
  if (!g) return null;
  g.strokeStyle = "rgba(0,0,0,.25)";
  g.lineWidth = 6 / Math.SQRT2 * 1.4;
  for (const o of [-12, 0, 12]) {
    g.beginPath();
    g.moveTo(o, 0);
    g.lineTo(o + 12, 12);
    g.stroke();
  }
  stripes = ctx.createPattern(c, "repeat");
  return stripes;
}

interface DrawCtx {
  ctx: CanvasRenderingContext2D;
  x0: number;
  w: number;
  h: number;
  barW: number;
  color: string;
  scale: "linear" | "db";
  rev: number;
  font: string;
  skip: Set<string>;
  /** Clip gain-lijn bewerken: de lijn op elke region, met punten. */
  gainEdit: boolean;
}

/** Het kader en de naambalk van een stuk, zoals `.clip` en `.cn` in studio.css. */
function body(d: DrawCtx, left: number, width: number, fill: RGB, selected: boolean, name: string, away: boolean): RGB {
  const { ctx, h, color } = d;
  const x = left - d.x0;
  const y = PAD;
  const hh = h - 2 * PAD;
  const shown = selected ? selectedFill(fill) : fill;
  ctx.save();
  roundRect(ctx, x, y, width, hh, R);
  ctx.fillStyle = hex(shown);
  ctx.fill();
  ctx.clip();
  if (away) {
    const pat = awayPattern(ctx);
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(x, y, width, hh);
    }
  }
  // Naambalk (`bar`): geselecteerd donker met de spoorkleur als tekst. `text` (Logic, Studio One): geen balk, de naam op
  // de vulling; `label` (Pro Tools): de naam in een donker label. Bij een volle vulling krijgt de balk een donkere
  // lijn eronder, anders valt hij weg in de kleur (Ableton, Cubase). Kleuren uit clipColors.ts, altijd leesbaar.
  const title = titleOf();
  const nc = nameColors(clipLook, title, rgbOf(color), shown, selected, ground());
  if (nc.bar) {
    ctx.fillStyle = hex(nc.bar);
    ctx.fillRect(x, y + 1, width, 12);
    if (!selected && (clipLook === "solid" || clipLook === "bright" || clipLook === "ink")) {
      ctx.fillStyle = hex(mix(color, 0.5, BLACK));
      ctx.fillRect(x, y + 13, width, 1);
    }
  }
  // Onze eigen regions: een lijn in de spoorkleur bovenin.
  if (clipLook === "line") {
    ctx.fillStyle = hex(rgbOf(color));
    ctx.fillRect(x, y, width, 2);
  }
  if (name && width > 12) {
    ctx.font = title === "label" ? d.font.replace(/^\S+/, "700") : d.font;
    ctx.textBaseline = "middle";
    const tx = Math.max(x, 0) + 5;
    const room = Math.max(0, x + width - Math.max(x, 0) - 8);
    if (nc.label) {
      const tw = Math.min(room, ctx.measureText(name).width) + 6;
      ctx.fillStyle = hex(nc.label);
      roundRect(ctx, tx - 3, y + 1.5, tw, 12, 2);
      ctx.fill();
    }
    ctx.fillStyle = hex(nc.ink);
    ctx.fillText(name, tx, y + 7.5, room);
  }
  ctx.restore();
  return shown;
}

function border(d: DrawCtx, left: number, width: number) {
  const { ctx, h } = d;
  ctx.save();
  roundRect(ctx, left - d.x0 + 0.5, PAD + 0.5, width - 1, h - 2 * PAD - 1, R);
  ctx.strokeStyle = clipLook === "outline" ? d.color : "rgba(0,0,0,.55)";
  ctx.lineWidth = clipLook === "outline" ? 1.5 : 1;
  ctx.stroke();
  ctx.restore();
}

function drawRegion(d0: DrawCtx, it: Extract<LaneItem, { kind: "region" }>) {
  // Een eigen kleur wint van die van het spoor (Region.color).
  const own = it.region.color ?? it.tint;
  const d = own ? { ...d0, color: own } : d0;
  const { ctx, barW, h } = d;
  const r = it.region;
  const rt = it.rt;
  const end = regionEnd(r, rt);
  const left = (r.start + it.follow) * barW;
  const width = Math.max(3, (end - r.start) * barW);
  // Met een tempowissel in de region ligt het bestand niet rechtlijnig onder de maten.
  const warp = (rt.map.changes || hasMarkers(r)) && r.length > 0 ? (f: number) => Math.max(0, Math.min(1, fileSec(rt, r, r.start, r.start + f * (end - r.start)) / r.length)) : (f: number) => f;
  if (left - d.x0 > d.w || left + width - d.x0 < 0) return;
  const away = !it.take || !hereOf(it.take, d.rev);
  // Gedempt: alles doorschijnend, zoals een gedempte region in Logic en Pro Tools.
  ctx.save();
  if (r.mute) ctx.globalAlpha = 0.38;
  const shown = body(d, left, width, clipFill(d.color, 0.62), it.selected, regionName(it.take?.name ?? "", r), away);
  // De golfvorm onder de naambalk, alleen het stuk in beeld.
  const inX = left - d.x0 + 1;
  const inW = width - 2;
  const top = PAD + 13;
  const wh = h - PAD - 1 - top;
  if (!away && it.take && wh > 2 && inW > 1) {
    const dpr = window.devicePixelRatio || 1;
    const cols = Math.max(1, Math.min(20000, Math.round(inW * dpr)));
    const pk = peaksOf(it.take, r.offset, r.length, cols, d.rev);
    if (pk?.lanes.length) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(inX, top, inW, wh);
      ctx.clip();
      // `outline` (Studio One, FL Studio): een zachte vulling en de omtrek als lijn.
      const outline = waveLook === "outline";
      ctx.fillStyle = inkInClip(d.color, shown, outline ? 0.12 : 1);
      const level = Math.min(2, Math.pow(10, (r.gainDb ?? 0) / 20));
      const rows = Math.min(2, pk.lanes.length);
      const rowH = wh / rows;
      // In apparaatpixels tekenen, zoals het oude canvas per region.
      const from = Math.max(0, Math.floor(-inX * dpr));
      const to = Math.min(Math.round(inW * dpr), Math.ceil((d.w - inX) * dpr));
      for (let k = 0; k < rows; k++) {
        const lane = pk.lanes[k];
        const n = lane.length;
        const mid = top + rowH * k + rowH / 2;
        const full = inW * dpr;
        const edge: number[] = [];
        for (let px = from; px < to; px++) {
          const v = lane[Math.min(n - 1, Math.floor(warp(px / full) * n))] ?? 0;
          const hh = Math.max(1, waveHeight(v * level, d.scale) * (rowH * dpr - 2)) / dpr;
          ctx.fillRect(inX + px / dpr, mid - hh / 2, 1 / dpr, hh);
          if (outline) edge.push(hh / 2);
        }
        if (outline && edge.length) {
          ctx.save();
          ctx.strokeStyle = inkInClip(d.color, shown);
          ctx.lineWidth = 1;
          for (const sign of [-1, 1]) {
            ctx.beginPath();
            edge.forEach((e, i) => {
              const ex = inX + (from + i) / dpr;
              const ey = mid + sign * e;
              if (i) ctx.lineTo(ex, ey);
              else ctx.moveTo(ex, ey);
            });
            ctx.stroke();
          }
          ctx.restore();
        }
        if (k > 0) ctx.fillRect(inX, Math.round(top + rowH * k), inW, 1);
      }
      ctx.restore();
    }
  }
  if (!away && (hasMarkers(r) || transientView().on)) drawMarks(d, it, left, width, top);
  // De fades: de stilte donker, een witte lijn van stil naar vol.
  const fi = (barAfterFile(rt, r, r.start, r.fadeIn) - r.start) * barW;
  const fo = (end - barAfterFile(rt, r, end, -r.fadeOut)) * barW;
  if (fi > 0 || fo > 0) {
    const x = left - d.x0;
    const b = h - 3;
    ctx.save();
    ctx.fillStyle = "rgba(10,10,12,.55)";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.2;
    // De lijn volgt de vorm van de fade (fadeShape.ts); boven de lijn is het stil.
    const fade = (x0: number, w: number, out: boolean, shape: Region["fadeInShape"]) => {
      const pts = fadeLine(shape, out).map(([u, v]) => [x0 + u * w, b - v * (b - top)] as const);
      ctx.beginPath();
      ctx.moveTo(x0, top);
      ctx.lineTo(x0 + w, top);
      for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.stroke();
    };
    if (fi > 0) fade(x, fi, false, r.fadeInShape);
    if (fo > 0) fade(x + width - fo, fo, true, r.fadeOutShape);
    ctx.restore();
  }
  // Volume: de lijn bij een geselecteerde region, het getal als hij niet op 0 dB staat
  // (zoals `.gain` in RegionClip; bij aanwijzen tekent het klikvlak de lijn zelf).
  const g = r.gainDb ?? 0;
  // Clip gain (gainLine.ts): de lijn als hij punten heeft of in de bewerkstand, dan ook de punten.
  if (!away && (d.gainEdit || r.gainLine?.length)) {
    const x = left - d.x0;
    const geo = gainLinePath(r, rt, barW, width, h);
    ctx.save();
    roundRect(ctx, x, PAD, width, h - 2 * PAD, R);
    ctx.clip();
    ctx.strokeStyle = d.gainEdit ? themeColor("--green64") : withAlpha(themeColor("--green64"), 0.55);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    geo.path.forEach(([px, py], i) => (i ? ctx.lineTo(x + px, 3 + py) : ctx.moveTo(x + px, 3 + py)));
    ctx.stroke();
    if (d.gainEdit) {
      for (const p of geo.handles) {
        ctx.beginPath();
        ctx.arc(x + p.x, 3 + p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = themeColor("--bg7");
        ctx.fill();
        ctx.strokeStyle = themeColor("--green64");
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  if (!away && !d.gainEdit && (it.selected || g !== 0)) {
    const gy = PAD + 13 + (1 - dbToFader(g)) * Math.max(0, h - 2 * PAD - 12);
    const x = left - d.x0;
    ctx.save();
    roundRect(ctx, x, PAD, width, h - 2 * PAD, R);
    ctx.clip();
    if (it.selected) {
      ctx.fillStyle = "rgba(255,255,255,.75)";
      ctx.fillRect(x + 8, Math.round(gy), Math.max(0, width - 16), 1);
    }
    if (g !== 0) {
      const label = `${formatDb(g)} dB`;
      ctx.font = d.font;
      const tw = ctx.measureText(label).width + 8;
      const rx = x + width - 1 - 7 - 2 - tw;
      const ry = gy - 16;
      roundRect(ctx, rx, ry, tw, 13, 2);
      ctx.fillStyle = themeColor("--bg7");
      ctx.fill();
      ctx.fillStyle = themeColor("--green64");
      ctx.textBaseline = "middle";
      ctx.fillText(label, rx + 4, ry + 7);
    }
    ctx.restore();
  }
  border(d, left, width);
  ctx.restore();
  if (r.locked && width > 22) drawLock(ctx, left - d.x0 + width - 12, 4);
}

/** Een klein slotje in de naambalk van een vergrendelde region. */
function drawLock(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,.7)";
  ctx.fillRect(x - 2, y - 1, 11, 11);
  ctx.strokeStyle = "#e8e8ea";
  ctx.fillStyle = "#e8e8ea";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(x + 3.5, y + 3.5, 2.2, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(x + 0.5, y + 3.5, 6, 4.5);
  ctx.restore();
}

function drawDrum(d: DrawCtx, it: Extract<LaneItem, { kind: "drum" }>) {
  const { ctx, barW, h } = d;
  const c = it.clip;
  const left = (c.start + it.follow) * barW;
  const width = Math.max(4, c.bars * barW - 1);
  if (left - d.x0 > d.w || left + width - d.x0 < 0) return;
  const shown = body(d, left, width, clipFill(d.color, 0.55), it.selected, it.pattern?.name ?? "?", false);
  const p = it.pattern;
  if (p) {
    if (it.map) return drawDrumQuarters(d, it, it.map, left, width, shown);
    const len = patternBars(p);
    const phase = clipPhase(c, len);
    const rows = it.pads.length || 1;
    const top = PAD + 14;
    const dh = h - 2 * PAD - 16;
    const stepW = (len * barW) / p.steps;
    const rowH = dh / rows;
    const x = left - d.x0 + 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(Math.max(0, x), 3, Math.min(d.w, x + width - 2) - Math.max(0, x), h - 6);
    ctx.clip();
    const reps = Math.min(64, Math.ceil((c.bars + phase) / len));
    const base = x - phase * barW;
    // Alleen de herhalingen in beeld.
    const r0 = Math.max(0, Math.floor((-base) / (len * barW)));
    const r1 = Math.min(reps, Math.ceil((d.w - base) / (len * barW)));
    for (let r = r0; r < r1; r++) {
      const rx = base + r * len * barW;
      it.pads.forEach((pad, y) => {
        (p.hits[pad.id] ?? []).forEach((v, sx) => {
          if (v <= 0) return;
          ctx.fillStyle = inkInClip(d.color, shown, Math.min(1, 0.4 + v * 0.6));
          ctx.fillRect(rx + (sx + 0.12) * stepW, top + (y + 0.15) * rowH, 0.76 * stepW, 0.7 * rowH);
        });
      });
      if (r > 0) {
        // Zoals de lijn van .15 px in de oude SVG: nauwelijks te zien.
        ctx.fillStyle = "rgba(0,0,0,.1)";
        ctx.fillRect(Math.round(rx), top, 1, dh);
      }
    }
    ctx.restore();
  }
  border(d, left, width);
}

/** Een drumblok als de maatsoort wisselt: elke stap via de kaart op zijn plek (een stap is een zestiende). */
function drawDrumQuarters(d: DrawCtx, it: Extract<LaneItem, { kind: "drum" }>, map: TimeMap, left: number, width: number, shown: RGB) {
  const { ctx, barW, h } = d;
  const c = it.clip;
  const p = it.pattern!;
  const rows = it.pads.length || 1;
  const top = PAD + 14;
  const dh = h - 2 * PAD - 16;
  const rowH = dh / rows;
  const x = left - d.x0 + 1;
  const xOfQ = (q: number) => x + (map.barOfQ(q) - c.start) * barW;
  const qs = map.qAt(c.start);
  const qe = map.qAt(c.start + c.bars);
  const len = patternBars(p) * 4;
  const base = qs - clipPhase(c, patternBars(p)) * 4;
  ctx.save();
  ctx.beginPath();
  ctx.rect(Math.max(0, x), 3, Math.min(d.w, x + width - 2) - Math.max(0, x), h - 6);
  ctx.clip();
  for (let r = 0; r < 256 && base + r * len < qe; r++) {
    const rq = base + r * len;
    if (xOfQ(rq + len) < 0) continue;
    if (xOfQ(rq) > d.w) break;
    it.pads.forEach((pad, y) => {
      (p.hits[pad.id] ?? []).forEach((v, sx) => {
        if (v <= 0) return;
        const a = xOfQ(rq + sx / 4);
        const w = xOfQ(rq + (sx + 1) / 4) - a;
        ctx.fillStyle = inkInClip(d.color, shown, Math.min(1, 0.4 + v * 0.6));
        ctx.fillRect(a + 0.12 * w, top + (y + 0.15) * rowH, 0.76 * w, 0.7 * rowH);
      });
    });
    if (r > 0) {
      ctx.fillStyle = "rgba(0,0,0,.1)";
      ctx.fillRect(Math.round(xOfQ(rq)), top, 1, dh);
    }
  }
  ctx.restore();
  border(d, left, width);
}

function drawBlock(d: DrawCtx, it: Extract<LaneItem, { kind: "block" }>) {
  const { ctx, barW } = d;
  const x = it.at * barW - d.x0;
  const w = Math.max(2, it.len * barW - 1);
  if (x > d.w || x + w < 0) return;
  ctx.save();
  ctx.globalAlpha = 0.9;
  roundRect(ctx, x, it.top, w, it.height, 2);
  ctx.fillStyle = hex(mix(it.color, 0.7));
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = hex(rgbOf(it.color));
  ctx.fillRect(x, it.top, w, 2);
  ctx.restore();
}

/** Tekenen deze twee hetzelfde? Per stuk dezelfde velden (de objecten erin komen uit het project, dus vergelijken op wie ze zijn). */
function sameLook(
  a: { items: LaneItem[]; color: string; barW: number; height: number; scale: string; rev: number; gainEdit: boolean },
  b: typeof a,
): boolean {
  if (a.color !== b.color || a.barW !== b.barW || a.height !== b.height || a.scale !== b.scale || a.rev !== b.rev || a.gainEdit !== b.gainEdit) return false;
  if (a.items.length !== b.items.length) return false;
  for (let i = 0; i < a.items.length; i++) {
    const x = a.items[i] as Record<string, unknown>;
    const y = b.items[i] as Record<string, unknown>;
    for (const k in y) if (x[k] !== y[k]) return false;
    for (const k in x) if (!(k in y)) return false;
  }
  return true;
}

// ---- het onderdeel -------------------------------------------------------------------

export function LaneCanvas({
  items, color, barW, height, viewW, scale, rev, renderHit, keep, gainEdit = false,
}: {
  items: LaneItem[];
  color: string;
  barW: number;
  height: number;
  /** Hoe breed het zichtbare deel van de tijdlijn is. */
  viewW: number;
  scale: "linear" | "db";
  /** Verandert als er geluid teruggezet is: dan opnieuw kijken en tekenen. */
  rev: number;
  /** Het klikvlak van een stuk (RegionClip, DrumClipView); alleen voor wat bij het beeld ligt. */
  renderHit(it: LaneItem): React.ReactNode;
  /** Stukken die altijd een klikvlak houden (geselecteerd), ook buiten beeld. */
  keep?(it: LaneItem): boolean;
  /** Clip gain-lijn bewerken (View > Clip gain line). */
  gainEdit?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const skip = useRef(new Set<string>());
  const visible = useRef(false);
  /** Welk stuk van de baan (in pixels) klikvlakken krijgt; null buiten beeld. */
  const [win, setWin] = useState<[number, number] | null>(null);
  const [dragging, setDragging] = useState<string[]>([]);
  const props = useRef({ items, color, barW, height, scale, rev, gainEdit });

  const draw = useCallback(() => {
    const c = canvas.current;
    const w0 = wrap.current;
    if (!c || !w0) return;
    if (!visible.current) {
      if (c.width !== 0) {
        c.width = 0;
        c.height = 0;
      }
      return;
    }
    const tl = w0.parentElement;
    if (!tl) return;
    const { items, color, barW, height, scale, rev, gainEdit } = props.current;
    const dpr = window.devicePixelRatio || 1;
    const w = w0.clientWidth;
    const h = height;
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const x0 = w0.getBoundingClientRect().left - tl.getBoundingClientRect().left;
    const font = `600 9.5px ${getComputedStyle(w0).fontFamily || "system-ui"}`;
    const d: DrawCtx = { ctx, x0, w, h, barW, color, scale, rev, font, skip: skip.current, gainEdit };
    for (const it of items) if (it.kind === "block") drawBlock(d, it);
    // Geselecteerde stukken bovenop, zoals hun z-index in de CSS.
    for (const pass of [false, true]) {
      for (const it of items) {
        if (it.kind === "block" || it.selected !== pass || skip.current.has(it.id)) continue;
        if (it.kind === "region") drawRegion(d, it);
        else drawDrum(d, it);
      }
    }
  }, []);

  // Welk deel klikvlakken krijgt: wat je ziet plus ruim een half scherm aan elke kant.
  const fit = useCallback(() => {
    const w0 = wrap.current;
    const tl = w0?.parentElement;
    if (!w0 || !tl) return;
    if (!visible.current) return setWin((v) => (v ? null : v));
    const x0 = w0.getBoundingClientRect().left - tl.getBoundingClientRect().left;
    const w = w0.clientWidth || 1;
    setWin((v) => (v && x0 >= v[0] + w / 4 && x0 + w <= v[1] - w / 4 ? v : [x0 - w * 0.6, x0 + w * 1.6]));
  }, []);

  useLayoutEffect(() => {
    const was = props.current;
    props.current = { items, color, barW, height, scale, rev, gainEdit };
    // Een spoor kiezen tekent de baan opnieuw met nieuwe, maar gelijke stukken: dan niet tekenen.
    if (was.items !== items && sameLook(was, props.current)) return;
    draw();
  });
  useEffect(() => {
    const w0 = wrap.current;
    const scroller = w0?.closest<HTMLElement>(".edit");
    if (!w0 || !scroller) return;
    let raf = 0;
    const tick = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!visible.current) return;
        draw();
        fit();
      });
    };
    const io = new IntersectionObserver(
      ([e]) => {
        visible.current = e.isIntersecting;
        draw();
        fit();
      },
      { root: scroller, rootMargin: "150px 0px" },
    );
    io.observe(w0.parentElement ?? w0);
    scroller.addEventListener("scroll", tick, { passive: true });
    const ro = new ResizeObserver(tick);
    ro.observe(w0);
    redrawAll.add(draw);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      scroller.removeEventListener("scroll", tick);
      redrawAll.delete(draw);
    };
  }, [draw, fit]);
  // Na zoomen schuift het beeld; de klikvlakken volgen.
  useEffect(fit, [barW, fit]);

  const onDrag = useCallback(
    (id: string, on: boolean) => {
      if (on) skip.current.add(id);
      else skip.current.delete(id);
      setDragging([...skip.current]);
      draw();
    },
    [draw],
  );

  const hits = useMemo(() => {
    const out: React.ReactNode[] = [];
    for (const it of items) {
      if (it.kind === "block") continue;
      const [a, b] = spanOf(it);
      const near = win && b * barW >= win[0] && a * barW <= win[1];
      if (near || dragging.includes(it.id) || keep?.(it)) out.push(renderHit(it));
    }
    return out;
    // renderHit verandert bij elke tekening van het Edit-venster; dan ook opnieuw.
  }, [items, win, barW, dragging, keep, renderHit]);

  return (
    <LaneDrag.Provider value={onDrag}>
      <div ref={wrap} className="lanecv" style={{ width: viewW }}>
        <canvas ref={canvas} />
      </div>
      {hits}
    </LaneDrag.Provider>
  );
}
