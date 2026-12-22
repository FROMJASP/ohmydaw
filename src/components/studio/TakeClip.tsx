"use client";

// Een take op zijn baan (docs/comping.md): golfvorm, wat klinkt licht op, het gekozen stuk. Stond tot 22-12-2026 in
// EditWindow.tsx; een eigen bestand, zodat het voorbeeldspoor van Customize (DemoTakes.tsx) precies hetzelfde tekent.

import { useEffect, useRef, useState } from "react";
import type { Take } from "@/db/schema";
import { takeIsHere } from "@/lib/comp";
import { rangePeaks } from "@/lib/wavePeaks";
import { waveHeight } from "@/lib/waveform";
import { DEMO_TAKE, demoPeaks } from "./LaneCanvas";
import { useLayout } from "./LayoutUI";

/**
 * Een stuk van een opname op de tijdlijn, maat `from` tot en met `to`, met de
 * golfvorm van precies dat stuk. Maten waarvoor `dim` waar is worden gedimd.
 */
export function Clip({ take, from, to, color, barW, bpm, away, lit, grey, chosen, title, handlers, h = 0 }: {
  take: Take; from: number; to: number; color: string; barW: number; bpm: number; away: string;
  /** Wat niet oplicht zonder kleur (Cubase, REAPER) in plaats van gedimd. */
  grey?: boolean;
  /** Het gekozen stuk in een promote-stijl (Pro Tools, Ableton), in maten. */
  chosen?: [number, number] | null;
  /** De hoogte van de baan; verandert die, dan wordt de golfvorm opnieuw getekend. */
  h?: number;
  /** Wat oplicht (maten, van en tot); de rest is gedimd. Zonder: niets gedimd. */
  lit?: [number, number][]; title?: string;
  handlers?: Pick<React.HTMLAttributes<HTMLDivElement>, "onPointerDown" | "onPointerMove" | "onPointerUp">;
}) {
  const bars = to - from + 1;
  const w = bars * barW;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [here, setHere] = useState(true);
  const scale = useLayout().waveform ?? "db";

  useEffect(() => {
    let alive = true;
    const demo = take.id.startsWith(DEMO_TAKE);
    void (demo ? Promise.resolve(true) : takeIsHere(take)).then((ok) => {
      if (!alive) return;
      setHere(ok);
      if (!ok) return;
      // Welk deel van het bestand hier ligt: de verschuiving eraf, dan de
      // maten op het tempo waarop de opname gemaakt is.
      const barSec = (4 * 60) / (take.bpm || bpm);
      const start = take.offsetMs / 1000 + (from - take.startBar) * barSec;
      const cols = Math.max(1, Math.round((canvas.current?.clientWidth ?? w) * (window.devicePixelRatio || 1)));
      void (demo ? Promise.resolve(demoPeaks(take.id, cols).lanes) : rangePeaks(take, start, start + bars * barSec, Math.min(20000, cols))).then((lanes) => {
        const c = canvas.current;
        if (!alive || !c || !lanes.length) return;
        const a = 0;
        const b = 1;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        const dpr = window.devicePixelRatio || 1;
        c.width = Math.max(1, Math.round(c.clientWidth * dpr));
        c.height = Math.max(1, Math.round(c.clientHeight * dpr));
        ctx.fillStyle = "rgba(0,0,0,.62)";
        // Een baan per kanaal: stereo staat links boven en rechts onder, zodat
        // je aan het blokje ziet wat je opgenomen hebt.
        const rows = Math.min(2, lanes.length);
        const rowH = c.height / rows;
        for (let r = 0; r < rows; r++) {
          const lane = lanes[r];
          const n = lane.length;
          const mid = rowH * r + rowH / 2;
          for (let x = 0; x < c.width; x++) {
            const i = Math.floor((a + (x / c.width) * (b - a)) * n);
            const v = lane[Math.min(n - 1, Math.max(0, i))] ?? 0;
            const hh = Math.max(1, waveHeight(v, scale) * (rowH - 2));
            ctx.fillRect(x, mid - hh / 2, 1, hh);
          }
          if (r > 0) ctx.fillRect(0, Math.round(rowH * r), c.width, 1);
        }
      }).catch(() => {});
    });
    return () => {
      alive = false;
    };
  }, [take, from, bars, w, bpm, h, scale]);

  return (
    <div
      className={`clip ${here ? "" : "away"} ${handlers ? "pickable" : ""}`}
      style={{ left: from * barW, width: w - 1, background: `color-mix(in srgb, ${color} 62%, #262628)` }}
      title={here ? (title ? `${take.name}. ${title}` : take.name) : `${take.name}: ${away}`}
      {...handlers}
    >
      <span className="cn" style={{ background: color }}>{take.name}</span>
      <canvas ref={canvas} />
      {lit && dimSpans(lit, from, to + 1).map(([a, b]) => <span key={a} className={`dim ${grey ? "grey" : ""}`} style={{ left: (a - from) * barW, width: (b - a) * barW }} />)}
      {chosen && <span className="chosen" style={{ left: (chosen[0] - from) * barW, width: (chosen[1] - chosen[0]) * barW }} />}
    </div>
  );
}

/** Het gedimde deel van [from, to): alles behalve de oplichtende stukken. */
function dimSpans(lit: [number, number][], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  let at = from;
  for (const [a, b] of [...lit].sort((p, q) => p[0] - q[0])) {
    if (a > at + 1e-6) out.push([at, Math.min(a, to)]);
    at = Math.max(at, b);
  }
  if (at < to - 1e-6) out.push([at, to]);
  return out.filter(([a, b]) => b > a);
}
