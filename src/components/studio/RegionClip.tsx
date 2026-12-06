"use client";

// Eén region op de tijdlijn, met de grepen van een slim gereedschap zoals in
// Pro Tools: het midden slepen verplaatst, een rand slepen snijdt bij, een
// bovenhoek slepen maakt een fade. Tijdens het slepen ziet alleen dit blokje de
// nieuwe stand; bij loslaten gaat hij in één keer het stuk in (en is het één
// stap om terug te draaien). Alt houdt hem los van het raster. Cmd/Ctrl op een rand
// rekt hem uit in plaats van bijsnijden (TCE, docs/stretch.md): dan wordt hij elastisch.

import { mouseHolds, type ModEvent } from "@/lib/mouseMods";
import { bendBy, cleanShape, fadeLine } from "@/lib/fadeShape";
import { moveSnap } from "@/lib/editMode";
import { inkOn } from "@/lib/ink";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Take } from "@/db/schema";
import { takeIsHere } from "@/lib/comp";
import { rangePeaks } from "@/lib/wavePeaks";
import { barAfterFile, fileSec, Region, regionEnd, setFades, setGain, snap, stretchTo, takeSeconds, trimEnd, trimStart, type RegionTime } from "@/lib/regions";
import { regionName } from "@/i18n/stretch";
import { dbToFader, faderToDb, formatDb } from "@/lib/mixer";
import { addPoint, movePoint, removePoint } from "@/lib/clipGain";
import { atOfX, dbY, gainLinePath, xOfAt, yDb } from "./gainLine";
import { waveHeight } from "@/lib/waveform";
import { useLayout } from "./LayoutUI";
import { cachedPeaks, useLaneDrag } from "./LaneCanvas";
import { slipRegion } from "@/lib/nudge";
import { blend, css, legible, WAVE_MIN, type RGB } from "@/lib/clipColors";

/** Een golfvorm op een canvas: een of twee banen, het volume van de region erin. */
function paintPeaks(c: HTMLCanvasElement, lanes: Float32Array[], gainDb: number, scale: "db" | "linear") {
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.max(1, Math.round(c.clientWidth * dpr));
  c.height = Math.max(1, Math.round(c.clientHeight * dpr));
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, c.width, c.height);
  // Zwart over de vulling, zo nodig leesbaar gemaakt (clipColors.ts, zoals op het canvas).
  const bgText = getComputedStyle(c.closest(".clip") ?? c).backgroundColor;
  const bg = (bgText.match(/[\d.]+/g) ?? ["128", "128", "128"]).slice(0, 3).map(Number) as RGB;
  ctx.fillStyle = css(legible(blend(bg, [0, 0, 0], 0.62), bg, WAVE_MIN));
  // Het volume van de region zie je terug in de golfvorm, zoals clip gain in Pro Tools.
  const level = Math.min(2, Math.pow(10, gainDb / 20));
  const rows = Math.min(2, lanes.length);
  const rowH = c.height / rows;
  for (let k = 0; k < rows; k++) {
    const lane = lanes[k];
    const n = lane.length;
    const mid = rowH * k + rowH / 2;
    for (let x = 0; x < c.width; x++) {
      const v = lane[Math.min(n - 1, Math.floor((x / c.width) * n))] ?? 0;
      const hh = Math.max(1, waveHeight(v * level, scale) * (rowH - 2));
      ctx.fillRect(x, mid - hh / 2, 1, hh);
    }
    if (k > 0) ctx.fillRect(0, Math.round(rowH * k), c.width, 1);
  }
}

/** Een fade als SVG-punten (y 0 bovenaan tot 100), eventueel achterstevoren voor de vulling. */
function svgFade(x0: number, w: number, out: boolean, shape: Region["fadeInShape"], reverse = false): string {
  const pts = fadeLine(shape, out).map(([u, v]) => `${x0 + u * w},${100 - v * 100}`);
  return (reverse ? pts.reverse() : pts).join(" ");
}

type FadeMode = "fadeIn" | "fadeOut";
const shapeOf = (r: Region, m: FadeMode) => (m === "fadeIn" ? r.fadeInShape : r.fadeOutShape);
/** Een region met een andere vorm voor een fade; recht haalt het veld weg. */
function withShape(r: Region, m: FadeMode, shape: Region["fadeInShape"]): Region {
  const key = m === "fadeIn" ? "fadeInShape" : "fadeOutShape";
  const out = { ...r };
  const c = cleanShape(shape);
  if (c) out[key] = c;
  else delete out[key];
  return out;
}

/** Een plek als maat.tel (met ticks als hij niet op de tel valt). */
function posLabel(rt: RegionTime, bar: number): string {
  const p = rt.map.bbt(bar);
  return p.tick ? `${p.bar}.${p.beat}.${String(p.tick).padStart(3, "0")}` : `${p.bar}.${p.beat}`;
}
const secLabel = (s: number) => (s < 10 ? `${s.toFixed(2)} s` : `${s.toFixed(1)} s`);
/** Hoe ver het geluid buiten de rand mag tonen tijdens bijsnijden, in pixels per kant. */
const GHOST_PX = 4000;

export type Mode = "move" | "trimStart" | "trimEnd" | "stretchStart" | "stretchEnd" | "fadeIn" | "fadeOut" | "gain" | "line" | "slip";
/** Waar de muis op een region staat, zoals de Smart Tool van Pro Tools. */
export type Zone = Mode | "select";

/**
 * De zone onder de muis. Boven in de hoeken een fade, boven in het midden het
 * volume, aan de randen bijsnijden, in de bovenste helft een tijdselectie, in de
 * onderste helft verplaatsen. Met de hand uitgerekend in verify:theory.
 */
export function zoneAt(x: number, y: number, w: number, h: number): Zone {
  const corner = Math.min(16, w * 0.25);
  const top = Math.max(14, h * 0.25);
  if (y < top) return x < corner ? "fadeIn" : x > w - corner ? "fadeOut" : "gain";
  if (x < 7) return "trimStart";
  if (x > w - 7) return "trimEnd";
  return y < top + (h - top) / 2 ? "select" : "move";
}

/**
 * Met de toetsen van "stretch" (standaard Cmd/Ctrl) wordt bijsnijden uitrekken (TCE); met die van "slip" (standaard
 * Alt+Cmd/Ctrl) op het midden schuift het geluid binnen de randen. Welke toetsen: instelbaar (mouseMods.ts).
 */
export function withStretch(z: Zone, e: ModEvent): Zone {
  if ((z === "move" || z === "select") && mouseHolds(e, "slip")) return "slip";
  if (!mouseHolds(e, "stretch")) return z;
  return z === "trimStart" ? "stretchStart" : z === "trimEnd" ? "stretchEnd" : z;
}

export function RegionClip({
  region, take, color: trackColor, barW, rt, h, grid, selected, rev, hint, missingLabel, locateLabel,
  onSelect, onCommit, onLocate, onMenu, onDrag, follow = 0, canvas: cv = false, gainEdit = false, gridRel = false,
}: {
  region: Region;
  take: Take | undefined;
  color: string;
  barW: number;
  /** Hoe regions in de tijd liggen (tempokaart en tape-stand). */
  rt: RegionTime;
  h: number;
  grid: number;
  /** Relatief raster: verplaatsen in hele rasterstappen vanaf waar hij lag. */
  gridRel?: boolean;
  selected: boolean;
  /** Verandert als er geluid teruggezet is: dan opnieuw kijken en tekenen. */
  rev: number;
  hint: string;
  missingLabel: string;
  locateLabel: string;
  onSelect(atBar: number): void;
  /** Bij loslaten; `mode` zegt wat er gesleept is, zodat fades en volume een crossfade laten staan. */
  onCommit(r: Region, mode: Mode): void;
  onLocate(): void;
  onMenu(e: React.MouseEvent): void;
  /** Tijdens verplaatsen: hoeveel maten hij verschoven is (null bij loslaten), voor de rest van de selectie. */
  onDrag?(deltaBars: number | null): void;
  /** Meeschuiven met een ander geselecteerd stuk dat gesleept wordt (in maten). */
  follow?: number;
  /**
   * De baan tekent hem (LaneCanvas): dan alleen een doorzichtig klikvlak, behalve
   * tijdens slepen, want dan tekent hij zichzelf en slaat het canvas hem over.
   */
  canvas?: boolean;
  /** Clip gain-lijn bewerken (View > Clip gain line): klik op de lijn zet een punt, slepen verzet het, Alt-klik haalt het weg. */
  gainEdit?: boolean;
}) {
  const [drag, setDrag] = useState<{
    mode: Mode; x: number; y: number; h: number; orig: Region; cur: Region; moved: boolean;
    /** Clip gain: welk punt, en de linkerkant van de region in beeld. */
    pt?: number; left?: number; added?: boolean;
    /** De region en de baan in beeld, voor de snaplijn en het label tijdens slepen. */
    el: HTMLElement;
    guide?: { x: number; top: number; height: number; tagTop: number; text: string; line: boolean };
  } | null>(null);
  /** Tijdens bijsnijden: het hele bestand gedimd achter de region (in maten), met zijn golfvorm. */
  const [ghost, setGhost] = useState<{ from: number; to: number } | null>(null);
  const ghostCv = useRef<HTMLCanvasElement>(null);
  const r = drag?.cur ?? region;
  const color = region.color ?? trackColor;
  const locked = !!region.locked;
  const end = regionEnd(r, rt);
  const left = r.start * barW;
  const width = Math.max(3, (end - r.start) * barW);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [here, setHere] = useState(true);
  const scale = useLayout().waveform ?? "db";
  const laneDrag = useLaneDrag();
  /** Tekent hij zichzelf? Zonder canvas altijd, met canvas alleen tijdens slepen. */
  const own = !cv || !!drag;
  const dragging = !!drag;
  useLayoutEffect(() => {
    if (!cv || !dragging) return;
    laneDrag(region.id, true);
    return () => laneDrag(region.id, false);
  }, [cv, dragging, laneDrag, region.id]);

  // De golfvorm van precies dit stuk van het bestand.
  useEffect(() => {
    let alive = true;
    if (!take) return;
    // Wat het canvas van de baan al had: meteen tekenen, dan geen lege region bij het oppakken.
    const early = cachedPeaks(take, r.offset, r.length, rev);
    if (own && early && canvas.current) paint(canvas.current, early);
    void takeIsHere(take).then((ok) => {
      if (!alive) return;
      setHere(ok);
      if (!ok || !own) return;
      // Precies het stuk van het bestand dat deze region speelt, op de breedte van het canvas.
      const c0 = canvas.current;
      const cols = Math.max(1, Math.round((c0?.clientWidth ?? width) * (window.devicePixelRatio || 1)));
      void rangePeaks(take, r.offset, r.offset + r.length, Math.min(20000, cols)).then((lanes) => {
        const c = canvas.current;
        if (!alive || !c || !lanes.length) return;
        paint(c, lanes);
      }).catch(() => {});
    });
    function paint(c: HTMLCanvasElement, lanes: Float32Array[]) {
      paintPeaks(c, lanes, r.gainDb ?? 0, scale);
    }
    return () => {
      alive = false;
    };
  }, [take, r.offset, r.length, r.gainDb, width, h, rev, scale, own]);

  // De gedimde golfvorm van het hele bestand tijdens bijsnijden.
  useEffect(() => {
    if (!ghost || !take) return;
    let alive = true;
    const o = region;
    const a = o.offset + fileSec(rt, o, o.start, ghost.from);
    const b = o.offset + fileSec(rt, o, o.start, ghost.to);
    const cols = Math.max(1, Math.min(20000, Math.round((ghost.to - ghost.from) * barW * (window.devicePixelRatio || 1))));
    void rangePeaks(take, Math.max(0, a), b, cols).then((lanes) => {
      if (alive && ghostCv.current && lanes.length) paintPeaks(ghostCv.current, lanes, o.gainDb ?? 0, scale);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [ghost, take, region, rt, barW, scale]);

  function down(mode: Mode) {
    return (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const el = e.currentTarget.closest(".rg") as HTMLElement;
      const b = el.getBoundingClientRect();
      // Clip gain: op een punt slepen (Alt-klik weg), op de lijn een punt erbij.
      const hit = mode === "move" ? lineHit(e.clientX - b.left, e.clientY - b.top) : null;
      if (hit) {
        e.stopPropagation();
        if (hit.i !== undefined && e.altKey) {
          onCommit({ ...region, gainLine: removePoint(region.gainLine!, hit.i) }, "line");
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        const at = atOfX(region, rt, barW, e.clientX - b.left);
        const line = hit.i !== undefined ? region.gainLine! : addPoint(region.gainLine, at);
        const pt = hit.i ?? line.findIndex((p) => Math.abs(p.at - Math.max(0, Math.round(at * 1e6) / 1e6)) < 1e-6);
        const cur = { ...region, gainLine: line };
        setDrag({ mode: "line", x: e.clientX, y: e.clientY, h: b.height, orig: cur, cur, moved: false, el, pt, left: b.left, added: hit.i === undefined });
        return;
      }
      const zone = withStretch(mode === "move" ? zoneAt(e.clientX - b.left, e.clientY - b.top, b.width, b.height) : mode, e);
      // Bovenste helft: een tijdselectie, zoals de tijdlijn zelf (die krijgt de klik).
      if (zone === "select") return;
      mode = zone;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      const box = el.getBoundingClientRect();
      setDrag({ mode, x: e.clientX, y: e.clientY, h: box.height - 12, orig: region, cur: region, moved: false, el });
      if ((mode === "trimStart" || mode === "trimEnd" || mode === "slip") && take && !region.locked) {
        // Waar het bestand begint en eindigt op de tijdlijn, hooguit GHOST_PX naast de region.
        const o = region;
        const total = takeSeconds(take);
        const oEnd = regionEnd(o, rt);
        const from = Math.max(barAfterFile(rt, o, o.start, -o.offset), o.start - GHOST_PX / barW);
        const to = Math.min(barAfterFile(rt, o, o.start, total - o.offset), oEnd + GHOST_PX / barW);
        if (to > from) setGhost({ from, to });
      }
    };
  }
  function moveTo(e: React.PointerEvent<HTMLElement>) {
    // Vergrendeld: een klik kiest hem nog, slepen doet niets.
    if (!drag || drag.orig.locked) return;
    const dx = (e.clientX - drag.x) / barW;
    const g = mouseHolds(e, "free") ? 0 : grid;
    const o = drag.orig;
    let cur = o;
    const oEnd = regionEnd(o, rt);
    if (drag.mode === "move") cur = { ...o, start: Math.max(0, moveSnap(o.start, dx, g, rt.map, gridRel)) };
    if (drag.mode === "trimStart") cur = trimStart(o, snap(o.start + dx, g, rt.map), rt);
    if (drag.mode === "trimEnd") cur = trimEnd(o, snap(oEnd + dx, g, rt.map), rt, take ? takeSeconds(take) : o.offset + o.length);
    if (drag.mode === "slip") {
      // Het geluid schuift met de muis mee, binnen dezelfde randen (vrij, niet op het raster).
      const d = dx >= 0 ? fileSec(rt, o, o.start, o.start + dx) : -fileSec(rt, o, o.start + dx, o.start);
      cur = slipRegion(o, d, take ? takeSeconds(take) : o.offset + o.length);
    }
    if (drag.mode === "stretchEnd") cur = stretchTo(o, o.start, Math.max(o.start + 1e-3, snap(oEnd + dx, g, rt.map)), rt);
    if (drag.mode === "stretchStart") cur = stretchTo(o, Math.min(oEnd - 1e-3, snap(o.start + dx, g, rt.map)), oEnd, rt, true);
    if (drag.mode === "fadeIn") cur = setFades(o, o.fadeIn + fileSec(rt, o, o.start, o.start + dx), o.fadeOut);
    if (drag.mode === "fadeOut") cur = setFades(o, o.fadeIn, o.fadeOut - fileSec(rt, o, oEnd, oEnd + dx));
    // Omhoog of omlaag slepen buigt de fade (omlaag trager, omhoog sneller), zoals in Logic.
    if ((drag.mode === "fadeIn" || drag.mode === "fadeOut") && Math.abs(e.clientY - drag.y) > 4) cur = withShape(cur, drag.mode, bendBy(shapeOf(o, drag.mode), (e.clientY - drag.y) / 80));
    if (drag.mode === "line" && drag.pt !== undefined && o.gainLine) {
      // Shift: alleen omhoog of omlaag (de plek blijft).
      const p = o.gainLine[drag.pt];
      const at = e.shiftKey ? p.at : atOfX(o, rt, barW, e.clientX - (drag.left ?? 0));
      const db = yDb(dbY((o.gainDb ?? 0) + p.db, h) + (e.clientY - drag.y), h) - (o.gainDb ?? 0);
      cur = { ...o, gainLine: movePoint(o.gainLine, drag.pt, at, db) };
    }
    if (drag.mode === "gain") {
      // Omhoog is harder, langs dezelfde curve als de fader; met Shift fijner.
      // Altijd minstens 160 pixels voor het hele bereik, ook op een laag spoor.
      const p = dbToFader(o.gainDb ?? 0) - ((e.clientY - drag.y) / Math.max(160, drag.h)) * (e.shiftKey ? 0.25 : 1);
      cur = setGain(o, faderToDb(Math.max(0, Math.min(1, p))));
    }
    const moved = drag.moved || Math.abs(e.clientX - drag.x) > 2 || Math.abs(e.clientY - drag.y) > 2;
    setDrag({ ...drag, cur, moved, guide: moved ? guideFor(drag.mode, cur, drag.el) : undefined });
    if (drag.mode === "move" && moved) onDrag?.(cur.start - drag.orig.start);
  }
  /** De snaplijn over alle sporen en het label met plek en lengte (in schermpixels). */
  function guideFor(mode: Mode, cur: Region, el: HTMLElement) {
    const tl = el.parentElement;
    const edit = el.closest(".edit");
    if (!tl || !edit) return undefined;
    const end = regionEnd(cur, rt);
    const len = secLabel(rt.map.secBetween(cur.start, end));
    const edge =
      mode === "trimEnd" || mode === "stretchEnd" ? end
      : mode === "fadeIn" ? barAfterFile(rt, cur, cur.start, cur.fadeIn)
      : mode === "fadeOut" ? barAfterFile(rt, cur, end, -cur.fadeOut)
      : cur.start;
    const slipMs = Math.round((drag?.orig.offset ?? cur.offset) * 1000 - cur.offset * 1000);
    const text =
      mode === "slip" ? `${slipMs > 0 ? "+" : slipMs < 0 ? "\u2212" : ""}${Math.abs(slipMs)} ms`
      : mode === "move" ? posLabel(rt, cur.start)
      : mode === "trimStart" || mode === "stretchStart" ? `${posLabel(rt, cur.start)}  ${len}`
      : mode === "trimEnd" || mode === "stretchEnd" ? `${posLabel(rt, end)}  ${len}`
      : mode === "fadeIn" ? `${Math.round(cur.fadeIn * 1000)} ms`
      : mode === "fadeOut" ? `${Math.round(cur.fadeOut * 1000)} ms`
      : "";
    if (!text) return undefined;
    const t = tl.getBoundingClientRect();
    const b = edit.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return { x: t.left + edge * barW, top: b.top, height: b.height, tagTop: Math.max(b.top + 2, box.top - 18), text, line: mode !== "fadeIn" && mode !== "fadeOut" && mode !== "slip" };
  }
  function up(e: React.PointerEvent<HTMLElement>) {
    e.stopPropagation();
    if (!drag) return;
    const { moved, cur, orig, mode } = drag;
    setDrag(null);
    setGhost(null);
    if (mode === "move" && moved) onDrag?.(null);
    if (moved || drag.added) onCommit(cur, mode);
    else if (mode === "line") return;
    else {
      const box = e.currentTarget.closest(".rg")!.getBoundingClientRect();
      onSelect(orig.start + (e.clientX - box.left) / barW);
    }
  }

  const fi = (barAfterFile(rt, r, r.start, r.fadeIn) - r.start) * barW;
  const fo = (end - barAfterFile(rt, r, end, -r.fadeOut)) * barW;
  const missing = !take || !here;
  const handlers = (mode: Mode) => ({ onPointerDown: down(mode), onPointerMove: moveTo, onPointerUp: up });
  // De muis volgt de zone, ook zonder te klikken.
  const [zone, setZone] = useState<Zone>("move");
  const hover = (e: React.PointerEvent<HTMLElement>) => {
    if (drag) return;
    const b = e.currentTarget.getBoundingClientRect();
    const onLine = !!lineHit(e.clientX - b.left, e.clientY - b.top);
    if (onLine !== lineHot) setLineHot(onLine);
    const z0 = withStretch(zoneAt(e.clientX - b.left, e.clientY - b.top, b.width, b.height), e);
    const z = locked && z0 !== "select" ? "move" : z0;
    if (z !== zone) setZone(z);
  };
  // Clip gain-lijn: alleen in de bewerkstand of als hij punten heeft.
  const showLine = !missing && (gainEdit || !!r.gainLine?.length);
  const lineGeo = showLine ? gainLinePath(r, rt, barW, width, h) : null;
  const [lineHot, setLineHot] = useState(false);
  /** Raakt (x, y) in de region een punt (dan `i`) of de lijn? Alleen in de bewerkstand en niet vergrendeld. */
  function lineHit(x: number, y: number): { i?: number } | null {
    if (!gainEdit || locked || missing) return null;
    const geo = gainLinePath(region, rt, barW, width, h);
    const p = geo.handles.find((q) => Math.abs(q.x - x) <= 6 && Math.abs(q.y - y) <= 6);
    if (p) return { i: p.i };
    let ly = geo.path[0]?.[1] ?? 0;
    for (let k = 1; k < geo.path.length; k++) {
      const [x0, y0] = geo.path[k - 1];
      const [x1, y1] = geo.path[k];
      if (x >= x0 && x <= x1) {
        ly = x1 > x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y1;
        break;
      }
    }
    return Math.abs(ly - y) <= 5 ? {} : null;
  }
  // Op het canvas: randjes en volumelijn alleen als de muis erop staat (minder HTML).
  const [hot, setHot] = useState(false);
  const bare = !own && !hot;
  // De volumelijn: bovenaan is +12 dB, zoals de fader.
  const gainY = 12 + (1 - dbToFader(r.gainDb ?? 0)) * Math.max(0, h - 4 - 12);

  // Het wiel boven het stille deel van een fade (bovenste helft) buigt hem. Een eigen listener,
  // anders scrolt de tijdlijn (die het wiel zelf vangt) eerst.
  const rootEl = useRef<HTMLDivElement>(null);
  const onWheel = useRef<(e: WheelEvent) => void>(() => {});
  useLayoutEffect(() => {
    onWheel.current = (e) => {
      if (locked || drag || e.ctrlKey || e.metaKey || !rootEl.current) return;
      const b = rootEl.current.getBoundingClientRect();
      const x = e.clientX - b.left;
      if (e.clientY - b.top > b.height / 2) return;
      const m: FadeMode | null = fi > 0 && x <= fi ? "fadeIn" : fo > 0 && x >= b.width - fo ? "fadeOut" : null;
      if (!m) return;
      e.preventDefault();
      e.stopPropagation();
      const d = e.deltaY || e.deltaX;
      if (!d) return;
      onCommit(withShape(region, m, bendBy(shapeOf(region, m), (d > 0 ? 1 : -1) * (e.shiftKey ? 0.02 : 0.1))), m);
    };
  });
  useEffect(() => {
    const el = rootEl.current;
    if (!el) return;
    const h = (e: WheelEvent) => onWheel.current(e);
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, []);

  const guide = drag?.guide;
  const root = drag?.el.closest(".studio");
  return (
    <>
    {ghost && (
      <div
        className="rgghost"
        style={{
          left: ghost.from * barW,
          width: (ghost.to - ghost.from) * barW,
          // Slip: het hele bestand schuift mee met het geluid.
          ...(drag?.mode === "slip" ? { transform: `translateX(${(barAfterFile(rt, drag.cur, drag.cur.start, -drag.cur.offset) - barAfterFile(rt, drag.orig, drag.orig.start, -drag.orig.offset)) * barW}px)` } : {}),
        }}
      >
        <canvas ref={ghostCv} />
      </div>
    )}
    {guide && root && createPortal(
      <>
        {guide.line && <div className="rgsnap" style={{ left: Math.round(guide.x), top: guide.top, height: guide.height }} />}
        <div className="rgtag" style={{ left: Math.round(guide.x), top: guide.tagTop }}>
          {guide.text.split("  ").map((t, i) => <span key={i}>{t}</span>)}
        </div>
      </>,
      root,
    )}
    <div
      ref={rootEl}
      className={`clip rg ${own ? "" : "cv"} ${selected ? "selected" : ""} ${missing ? "away" : ""} ${drag ? "dragging" : ""} ${region.mute ? "muted" : ""} ${locked ? "locked" : ""}`}
      style={{ left, width, ...(own ? { background: `color-mix(in srgb, ${color} 62%, var(--bg15))`, ["--tc" as string]: color } : {}), ...(follow ? { transform: `translateX(${follow * barW}px)` } : {}) }}
      title={missing ? `${take?.name ?? ""}: ${missingLabel}` : (take?.name ?? "")}
      data-zone={drag ? drag.mode : lineHot ? "line" : zone}
      {...handlers("move")}
      onPointerMove={(e) => (drag ? moveTo(e) : hover(e))}
      onPointerEnter={cv ? () => setHot(true) : undefined}
      onPointerLeave={cv ? () => setHot(false) : undefined}
      onContextMenu={onMenu}
    >
      {own && <span className="cn" style={{ background: color, color: inkOn(color), ["--tc" as string]: color, ["--tci" as string]: inkOn(color) }}>{regionName(take?.name ?? "", r)}</span>}
      {own && <canvas ref={canvas} />}
      {/* de fades: een lijn van stil naar vol, met de stilte erboven donker */}
      {own && (fi > 0 || fo > 0) && (
        <svg className="fades" viewBox={`0 0 ${width} 100`} preserveAspectRatio="none">
          {fi > 0 && <polygon points={`0,0 ${fi},0 ${svgFade(0, fi, false, r.fadeInShape, true)}`} />}
          {fo > 0 && <polygon points={`${width - fo},0 ${width},0 ${svgFade(width - fo, fo, true, r.fadeOutShape, true)}`} />}
          {fi > 0 && <polyline points={svgFade(0, fi, false, r.fadeInShape)} />}
          {fo > 0 && <polyline points={svgFade(width - fo, fo, true, r.fadeOutShape)} />}
        </svg>
      )}
      {missing ? (
        <button className="locate" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onLocate(); }}>
          {locateLabel}
        </button>
      ) : null}
      {lineGeo && !bare && (
        <svg className={`gline ${gainEdit ? "on" : ""}`} viewBox={`0 0 ${width} ${h}`} preserveAspectRatio="none" style={{ height: h }}>
          <polyline points={lineGeo.path.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")} />
        </svg>
      )}
      {lineGeo && !bare && gainEdit && lineGeo.handles.map((p) => (
        <span key={p.i} className={`gpt ${drag?.mode === "line" && drag.pt === p.i ? "on" : ""}`} style={{ left: p.x - 3, top: p.y - 3 }} />
      ))}
      {drag?.mode === "line" && drag.pt !== undefined && r.gainLine?.[drag.pt] && (
        <b className="num gnum" style={{ left: Math.min(width - 50, Math.max(0, xOfAt(r, rt, barW, r.gainLine[drag.pt].at) + 6)), top: Math.max(0, dbY((r.gainDb ?? 0) + r.gainLine[drag.pt].db, h) - 16) }}>
          {formatDb(r.gainLine[drag.pt].db)} dB
        </b>
      )}
      {!missing && !bare && !locked && !gainEdit && (
        <span className={`gain ${drag?.mode === "gain" || zone === "gain" ? "on" : ""}`} style={{ top: gainY - 3 }}>
          <i />
          {(drag?.mode === "gain" || (r.gainDb ?? 0) !== 0) && <b className="num">{formatDb(r.gainDb ?? 0)} dB</b>}
        </span>
      )}
      {/* de zones zijn alleen beeld: de klik bepaalt zelf wat hij doet (zoneAt) */}
      {!bare && !locked && <span className={`edge l ${zone === "trimStart" ? "on" : zone === "stretchStart" ? "on tce" : ""}`} />}
      {!bare && !locked && <span className={`edge r ${zone === "trimEnd" ? "on" : zone === "stretchEnd" ? "on tce" : ""}`} />}
      {/* grepen voor de fades, alleen bij aanwijzen: waar de fade eindigt */}
      {!bare && !missing && !locked && width > 24 && <span className="fh l" style={{ left: Math.max(0, Math.min(width - 9, fi - 4)) }} {...handlers("fadeIn")} />}
      {!bare && !missing && !locked && width > 24 && <span className="fh r" style={{ right: Math.max(0, Math.min(width - 9, fo - 4)) }} {...handlers("fadeOut")} />}
    </div>
    </>
  );
}
