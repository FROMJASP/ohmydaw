"use client";

// Het overzicht bovenin het exportvenster (docs/export.md): het hele stuk klein, met de delen en markers erboven,
// de sporen met hun regions en golfvorm, en het stuk dat je exporteert als een omlijnd gebied. De randen sleep je
// (op het raster, Alt vrij), het midden verschuift het, slepen op een lege plek maakt een nieuw gebied. De naklank
// staat gearceerd erachter, de playhead loopt mee als je in het venster afspeelt. Tijdens het slepen tekent alleen
// dit onderdeel (de studio krijgt het gebied pas bij loslaten), zodat het ook bij 150 sporen vloeiend blijft.

import type React from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { EXPORT as T } from "@/i18n/export";
import { autoBar } from "@/lib/autoLive";
import { dragEdge, type BarRange } from "@/lib/exportPlan";
import { onThemeChange, themeColor } from "@/lib/theme";
import { waveHeight } from "@/lib/waveform";
import { mouseHolds } from "@/lib/mouseMods";

export interface OverviewItem {
  from: number;
  to: number;
  /** De golfvorm van dit stuk in `n` stapjes (per kanaal), als het geluid is. */
  peaks?: (n: number) => Promise<Float32Array[]>;
}
export interface OverviewRow {
  id: string;
  color: string;
  items: OverviewItem[];
}
export interface OverviewData {
  /** Waar het stuk eindigt, in maten. */
  end: number;
  rows: OverviewRow[];
  sections: { name: string; from: number; to: number }[];
  markers: { at: number; name: string; color: string }[];
  /** Maten naar seconden vanaf 0 en terug (de tempokaart). */
  secAt(bar: number): number;
  barAt(sec: number): number;
  /** Een plek als tekst (maat.tel). */
  label(bar: number): string;
}

const HANDLE = 7;
/** Hoogte van de liniaal bovenin (delen en maatnummers); in het gebied verschuift slepen daar het gebied. */
const RULER = 32;
/** Hoeveel stukken hoogstens een golfvorm krijgen (daarboven alleen blokken). */
const MAX_WAVES = 400;
const AUTO_TAIL_SHOWN = 3;


export function ExportOverview({
  data,
  range,
  tailSec,
  grid,
  playing,
  onRange,
  onSection,
}: {
  data: OverviewData;
  range: BarRange;
  /** Seconden naklank, -1 automatisch. */
  tailSec: number;
  /** Het raster van de studio in maten (0: vrij). */
  grid: number;
  playing: boolean;
  onRange(r: BarRange): void;
  onSection(i: number, extend: boolean): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [live, setLive] = useState<BarRange | null>(null);
  const [peakRev, setPeakRev] = useState(0);
  const [themeRev, setThemeRev] = useState(0);
  useEffect(() => onThemeChange(() => setThemeRev((v) => v + 1)), []);
  const peaks = useRef(new Map<OverviewItem, { n: number; lanes: Float32Array[] | null }>());
  const shown = live ?? range;
  const tailBars = (sec: number) => Math.max(0, data.barAt(data.secAt(shown.to) + sec) - shown.to);
  const tailLen = tailSec === 0 ? 0 : tailBars(tailSec < 0 ? AUTO_TAIL_SHOWN : tailSec);
  // Het beeld loopt tot het eind van het stuk, of verder als het gebied plus naklank daar overheen gaat.
  const span = Math.max(1, data.end, range.to + tailLen, shown.to + tailLen) * 1.015;
  const x = (bar: number) => (bar / span) * w;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(200, el.clientWidth)));
    ro.observe(el);
    setW(Math.max(200, el.clientWidth));
    return () => ro.disconnect();
  }, []);

  // Golfvormen ophalen (een keer per stuk en breedte), daarna tekent het canvas opnieuw.
  useEffect(() => {
    let alive = true;
    let n = 0;
    for (const row of data.rows) {
      for (const it of row.items) {
        if (!it.peaks || n++ >= MAX_WAVES) continue;
        const px = Math.max(2, Math.round(((it.to - it.from) / span) * w));
        const had = peaks.current.get(it);
        if (had && Math.abs(had.n - px) < px * 0.25) continue;
        peaks.current.set(it, { n: px, lanes: had?.lanes ?? null });
        void it.peaks(px).then(
          (lanes) => {
            if (!alive) return;
            peaks.current.set(it, { n: px, lanes });
            setPeakRev((v) => v + 1);
          },
          () => {},
        );
      }
    }
    return () => {
      alive = false;
    };
  }, [data, w, span]);

  // Sporen tekenen.
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const h = c.clientHeight;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const rows = data.rows.length;
    if (!rows) return;
    const gap = rows > 24 ? 0 : rows > 10 ? 1 : 3;
    const rh = Math.max(1, Math.min(24, (h - gap * (rows - 1)) / rows));
    const total = rh * rows + gap * (rows - 1);
    let y = Math.max(0, (h - total) / 2);
    const line = themeColor("--ink3");
    // Maatstrepen, zacht.
    g.globalAlpha = 0.12;
    g.fillStyle = line;
    const step = barStep(w / span);
    for (let b = 0; b <= span; b += step) g.fillRect(Math.round(x(b)), 0, 1, h);
    g.globalAlpha = 1;
    for (const row of data.rows) {
      for (const it of row.items) {
        const a = x(it.from);
        const bw = Math.max(1, x(it.to) - a - 1);
        g.globalAlpha = 0.22;
        g.fillStyle = row.color;
        g.fillRect(a, y, bw, rh);
        g.globalAlpha = 1;
        if (rh >= 4) g.fillRect(a, y, bw, 1);
        const lanes = peaks.current.get(it)?.lanes;
        if (lanes?.length && rh >= 6) {
          const n = lanes[0].length;
          const mid = y + rh / 2;
          g.beginPath();
          for (let i = 0; i < n; i++) {
            let v = 0;
            for (const l of lanes) v = Math.max(v, l[i] ?? 0);
            const amp = waveHeight(v, "db") * (rh / 2 - 1);
            const px = a + (i / n) * bw;
            g.rect(px, mid - amp, Math.max(0.8, bw / n - 0.2), amp * 2 || 0.6);
          }
          g.globalAlpha = 0.85;
          g.fill();
          g.globalAlpha = 1;
        }
      }
      y += rh + gap;
    }
  }, [data, w, span, peakRev, themeRev]); // eslint-disable-line react-hooks/exhaustive-deps

  // De playhead: buiten React, elk beeld (zoals de studio zelf).
  useEffect(() => {
    const el = head.current;
    if (!el) return;
    if (!playing) {
      el.style.display = "none";
      return;
    }
    let raf = 0;
    const tick = () => {
      el.style.display = "block";
      el.style.transform = `translateX(${(autoBar() / span) * w}px)`;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [playing, span, w]);

  /** Een sleep op het overzicht: een rand, het midden of een nieuw gebied. */
  function down(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const el = box.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const barOf = (cx: number) => Math.max(0, Math.min(span, ((cx - rect.left) / rect.width) * span));
    const px = e.clientX - rect.left;
    const at = barOf(e.clientX);
    const kind = zoneAt(px, e.clientY - rect.top);
    const grab = at - range.from;
    const startX = e.clientX;
    let moved = false;
    let last: BarRange = range;
    el.setPointerCapture(e.pointerId);
    document.body.dataset.dragging = "export";
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return;
      moved = true;
      const step = mouseHolds(ev, "free") ? 0 : grid;
      const b = barOf(ev.clientX);
      if (kind === "new") {
        const lo = Math.min(at, b);
        const hi = Math.max(at, b);
        const snap = (v: number) => (step > 0 ? Math.round(v / step) * step : v);
        const from = snap(lo);
        last = { from, to: Math.max(snap(hi), from + (step || 1 / 64)) };
      } else last = dragEdge(range, kind, b, step, grab);
      setLive(last);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      delete document.body.dataset.dragging;
      setLive(null);
      if (moved && (last.from !== range.from || last.to !== range.to)) onRange(last);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  /** Wat een sleep hier doet: een rand rekken, in de liniaal het gebied verschuiven, in de sporen een nieuw gebied. */
  function zoneAt(px: number, py: number): "from" | "to" | "move" | "new" {
    if (Math.abs(px - x(range.from)) <= HANDLE) return "from";
    if (Math.abs(px - x(range.to)) <= HANDLE) return "to";
    return py < RULER && px > x(range.from) && px < x(range.to) ? "move" : "new";
  }
  /** De muis laat zien wat slepen doet. */
  function hover(e: React.PointerEvent) {
    const el = box.current;
    if (!el || live) return;
    const r = el.getBoundingClientRect();
    const z = zoneAt(e.clientX - r.left, e.clientY - r.top);
    el.dataset.hover = z === "from" || z === "to" ? "edge" : z;
  }

  const step = barStep(w / span);
  // Maatnummers en markerlabels delen een regel: een nummer onder een markerlabel valt weg (geen "12Drop").
  const marks = data.markers.map((m) => ({ ...m, x: x(m.at), wpx: 10 + m.name.length * 5.6 }));
  const nums: number[] = [];
  for (let b = 0; b < span; b += step) {
    const nx = x(b);
    if (!marks.some((m) => nx + 14 > m.x - 2 && nx < m.x + m.wpx)) nums.push(b);
  }
  const ax = x(shown.from);
  const bx = x(shown.to);
  const tx = x(shown.to + tailLen);

  return (
    <div className="xov" ref={box} onPointerDown={down} onPointerMove={hover} title={T.dragTip} data-testid="export-overview">
      <div className="xovrule">
        {data.sections.map((s, i) => (
          <button
            key={i}
            type="button"
            tabIndex={-1}
            onPointerDown={(e) => e.stopPropagation()}
            className={`xovsec${s.from >= shown.from - 1e-6 && s.to <= shown.to + 1e-6 ? " in" : ""}`}
            style={{ left: x(s.from), width: Math.max(2, x(s.to) - x(s.from) - 2) }}
            onClick={(e) => onSection(i, e.shiftKey)}
          >
            {x(s.to) - x(s.from) > 34 ? s.name : ""}
          </button>
        ))}
        <span className="xovnums">
          {nums.map((b) => (
            <span key={b} style={{ left: x(b) }}>{b + 1}</span>
          ))}
        </span>
        {marks.map((m, i) => {
          // Twee markers vlak naast elkaar: het label van de eerste wordt afgekapt tot de volgende.
          const next = marks[i + 1];
          const room = next ? Math.max(0, next.x - m.x - 6) : undefined;
          return (
            <span key={i} className="xovmk" style={{ left: m.x, "--c": m.color } as React.CSSProperties} title={m.name}>
              <em style={room !== undefined ? { maxWidth: room } : undefined}>{room !== undefined && room < 14 ? "" : m.name}</em>
            </span>
          );
        })}
      </div>
      <canvas ref={cv} className="xovcv" />
      <div className="xovdim" style={{ left: 0, width: ax }} />
      <div className="xovdim" style={{ left: tx, right: 0 }} />
      {tailLen > 0 && (
        <div className={`xovtail${tailSec < 0 ? " auto" : ""}`} style={{ left: bx, width: Math.max(1, tx - bx) }}>
          <em>{tailSec < 0 ? T.tailAuto : `${tailSec} s`}</em>
        </div>
      )}
      <div className={`xovarea${live ? " drag" : ""}`} style={{ left: ax, width: Math.max(2, bx - ax) }} data-testid="export-area">
        <i className="xovh l" />
        <i className="xovh r" />
        {live && (
          <span className="xovtag">
            {data.label(live.from)} – {data.label(live.to)} · {fmtSec(data.secAt(live.to) - data.secAt(live.from))}
          </span>
        )}
      </div>
      <div className="xovhead" ref={head} />
    </div>
  );
}

/** Om de hoeveel maten een nummer, zodat ze niet in elkaar lopen. */
function barStep(pxPerBar: number): number {
  for (const s of [1, 2, 4, 8, 16, 32, 64, 128, 256]) if (s * pxPerBar >= 34) return s;
  return 512;
}

export function fmtSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}
