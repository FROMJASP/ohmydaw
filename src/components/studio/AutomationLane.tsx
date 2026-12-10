"use client";

// Een automationbaan: de lijn van één parameter over de tijdlijn. Klik zet een
// punt en sleept hem meteen, slepen verplaatst een punt (Alt los van het raster,
// Shift fijn), dubbelklik gooit hem weg. Tijdens het slepen tekent de baan zelf
// (SVG, buiten React om); pas bij loslaten gaat het project één stap verder,
// zodat Ctrl+Z het hele slepen terugzet.

import { useEffect, useRef } from "react";
import { sorted, VOLUME, type AutoParam, type AutoPoint } from "@/lib/automation";
import { mouseHolds } from "@/lib/mouseMods";

interface Props {
  points: AutoPoint[];
  param: AutoParam;
  /** De waarde zonder punten (de fader of de knop): een stippellijn. */
  fallback: number;
  width: number;
  height: number;
  barW: number;
  /** Raster in maten (0 is uit). */
  grid: number;
  color: string;
  format(v: number): string;
  hint: string;
  onCommit(points: AutoPoint[]): void;
  /** Rechtsklik, op een punt (zijn index in `points` op volgorde) of op de baan. */
  onMenu(e: React.MouseEvent, point: number | null, at: number): void;
}

const PAD = 5;
const HIT = 7;
const SVG = "http://www.w3.org/2000/svg";

export function AutomationLane({ points, param, fallback, width, height, barW, grid, color, format, hint, onCommit, onMenu }: Props) {
  const line = useRef<SVGPathElement>(null);
  const area = useRef<SVGPathElement>(null);
  const dots = useRef<SVGGElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  /** Wat er nu getekend wordt: de punten van het project, of die van het slepen. */
  const live = useRef<AutoPoint[]>(sorted(points));
  const drag = useRef<{ index: number; y0: number; v0: number; moved: boolean; added: boolean } | null>(null);

  const y = (v: number) => PAD + (1 - Math.max(0, Math.min(1, param.toY(v)))) * (height - 2 * PAD);
  const valueAtY = (py: number) => param.fromY(1 - (py - PAD) / Math.max(1, height - 2 * PAD));
  const round = (v: number) => Math.max(param.min, Math.min(param.max, Math.round(v / param.step) * param.step));

  function draw(pts: AutoPoint[], active: number | null = null) {
    const empty = pts.length === 0;
    const at = (p: AutoPoint) => [p.at * barW, y(p.v)] as const;
    let d = "";
    if (empty) {
      d = `M0 ${y(fallback)} H${width}`;
    } else {
      d = `M0 ${y(pts[0].v)}`;
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = at(pts[i]);
        // Volume staat op de schaal van de fader: tussen twee punten een paar
        // tussenstappen, zodat de getekende lijn klopt met wat je hoort.
        if (i > 0 && param.key === VOLUME && pts[i].at > pts[i - 1].at) {
          const a = pts[i - 1];
          for (let k = 1; k < 16; k++) {
            const f = k / 16;
            d += ` L${(a.at + (pts[i].at - a.at) * f) * barW} ${y(a.v + (pts[i].v - a.v) * f)}`;
          }
        }
        d += ` L${x1} ${y1}`;
      }
      d += ` H${width}`;
    }
    line.current?.setAttribute("d", d);
    line.current?.classList.toggle("empty", empty);
    area.current?.setAttribute("d", empty ? "" : `${d} V${height} H0 Z`);
    const g = dots.current;
    if (!g) return;
    while (g.childNodes.length > pts.length) g.lastChild!.remove();
    while (g.childNodes.length < pts.length) g.appendChild(document.createElementNS(SVG, "circle"));
    pts.forEach((p, i) => {
      const c = g.childNodes[i] as SVGCircleElement;
      const [cx, cy] = at(p);
      c.setAttribute("cx", String(cx));
      c.setAttribute("cy", String(cy));
      c.setAttribute("r", i === active ? "4.5" : "3.5");
      c.classList.toggle("on", i === active);
    });
  }

  useEffect(() => {
    if (drag.current) return;
    live.current = sorted(points);
    draw(live.current);
  });

  function hitPoint(x: number, py: number): number | null {
    let best: number | null = null;
    let bestD = HIT;
    live.current.forEach((p, i) => {
      const d = Math.hypot(p.at * barW - x, y(p.v) - py);
      if (d <= bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  }

  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left, py: e.clientY - box.top };
  };
  const snapAt = (bar: number, free: boolean) => Math.max(0, free || grid <= 0 ? bar : Math.round(bar / grid) * grid);

  function showTip(p: AutoPoint | null) {
    const el = tip.current;
    if (!el) return;
    if (!p) {
      el.style.display = "none";
      return;
    }
    el.style.display = "block";
    el.style.left = `${p.at * barW + 8}px`;
    el.style.top = `${Math.max(0, y(p.v) - 22)}px`;
    el.textContent = format(p.v);
  }

  return (
    <div className="autobox" style={{ width, height }}>
      <svg
        width={width}
        height={height}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          const { x, py } = local(e);
          let index = hitPoint(x, py);
          let added = false;
          if (index === null) {
            // Een nieuw punt, meteen vast te pakken.
            const p = { at: snapAt(x / barW, mouseHolds(e, "free")), v: round(valueAtY(py)) };
            const pts = [...live.current, p].sort((a, b) => a.at - b.at);
            index = pts.indexOf(p);
            live.current = pts;
            added = true;
          }
          drag.current = { index, y0: py, v0: live.current[index].v, moved: false, added };
          e.currentTarget.setPointerCapture(e.pointerId);
          draw(live.current, index);
          showTip(live.current[index]);
        }}
        onPointerMove={(e) => {
          const dr = drag.current;
          if (!dr) return;
          const { x, py } = local(e);
          const pts = live.current;
          const lo = dr.index > 0 ? pts[dr.index - 1].at : 0;
          const hi = dr.index < pts.length - 1 ? pts[dr.index + 1].at : Infinity;
          // Shift: fijn, een tiende van de beweging.
          const v = e.shiftKey ? dr.v0 + (valueAtY(py) - valueAtY(dr.y0)) / 10 : valueAtY(py);
          const p = { at: Math.max(lo, Math.min(hi, snapAt(x / barW, mouseHolds(e, "free")))), v: round(v) };
          if (!dr.moved && Math.abs(py - dr.y0) < 2 && Math.abs(p.at - pts[dr.index].at) * barW < 2) return;
          dr.moved = true;
          pts[dr.index] = p;
          draw(pts, dr.index);
          showTip(p);
        }}
        onPointerUp={() => {
          const dr = drag.current;
          drag.current = null;
          showTip(null);
          if (dr && (dr.moved || dr.added)) onCommit(live.current.map((p) => ({ ...p })));
          else draw(live.current);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const { x, py } = local(e);
          const i = hitPoint(x, py);
          if (i === null) return;
          onCommit(live.current.filter((_, k) => k !== i));
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const { x, py } = local(e);
          onMenu(e, hitPoint(x, py), x / barW);
        }}
      >
        <title>{hint}</title>
        <path ref={area} className="afill" style={{ fill: color }} />
        <path ref={line} className="aline" style={{ stroke: color }} />
        <g ref={dots} className="adots" style={{ fill: color }} />
      </svg>
      <div ref={tip} className="atip" />
    </div>
  );
}
