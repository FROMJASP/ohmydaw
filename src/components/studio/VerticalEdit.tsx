"use client";

// Het Edit-venster staand: bovenaan de sporen naast elkaar (naam, knoppen, fader,
// meter), daaronder loopt de tijd naar beneden en de playhead als een lijn mee.
// Zelfde project, zelfde regions: alleen gedraaid. Klikken zet de cursor, slepen
// maakt een selectie, een region klik je aan en sleep je naar een andere tijd.

import { useEffect, useRef, useState } from "react";
import type { Take } from "@/db/schema";
import type { TrackSpec } from "@/lib/song";
import { barAfterFile, fileSec, regionEnd, setFades, snap, takeSeconds, trimEnd, trimStart, type Region, type RegionTime } from "@/lib/regions";
import type { DrumClip } from "@/lib/drums";
import { rangePeaks } from "@/lib/wavePeaks";
import { inkOn } from "@/lib/ink";
import { waveHeight } from "@/lib/waveform";
import { useLayout } from "./LayoutUI";
import { mouseHolds } from "@/lib/mouseMods";

export interface VColumn {
  tr: TrackSpec;
  color: string;
  depth: 0 | 1;
  /** Vastgezet (Track Pin): blijft links staan bij horizontaal scrollen. */
  pinned?: boolean;
  regions: Region[];
  drums: DrumClip[];
}

export function VerticalEdit({
  columns, takes, barH, shown, total, rt, grid, cursor, sel, selRegion, sections, headRef,
  renderHead, onCursor, onSel, onSelectRegion, onMoveRegion, onChangeRegion, onRegionMenu, playing,
}: {
  columns: VColumn[];
  takes: Take[];
  /** Pixels per maat, langs de tijd (dezelfde zoom als liggend). */
  barH: number;
  shown: number;
  total: number;
  /** Hoe regions in de tijd liggen (tempokaart en tape-stand). */
  rt: RegionTime;
  grid: number;
  cursor: number;
  sel: { from: number; to: number } | null;
  selRegion: { trackId: string; id: string } | null;
  sections: { name: string; start: number }[];
  headRef: React.RefObject<HTMLDivElement | null>;
  renderHead(c: VColumn): React.ReactNode;
  onCursor(at: number): void;
  onSel(range: { from: number; to: number } | null): void;
  onSelectRegion(trackId: string, r: Region): void;
  onMoveRegion(trackId: string, r: Region): void;
  /** Fades: de region vervangen zonder iets eronder bij te snijden. */
  onChangeRegion(trackId: string, r: Region): void;
  onRegionMenu(e: React.MouseEvent, trackId: string, r: Region): void;
  playing: boolean;
}) {
  const height = shown * barH;
  const drag = useRef<{ start: number; moved: boolean } | null>(null);
  const atY = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(total, (e.clientY - r.top) / barH));
  };
  const grid0 = (e: React.PointerEvent) => (mouseHolds(e, "free") ? 0 : grid);

  return (
    <div className="vedit" style={{ ["--barh" as string]: `${barH}px` }}>
      <div className="vhead">
        <div className="vcorner" />
        {columns.map((c) => (
          <div key={c.tr.id} className={`vcol-h ${c.pinned ? "pinned" : ""} ${c.depth ? "member" : ""} ${c.tr.kind === "group" ? "isgroup" : ""}`} style={{ borderTopColor: c.color }}>
            {renderHead(c)}
          </div>
        ))}
      </div>
      <div className="vbody" style={{ height }}>
        <div className="vruler">
          {Array.from({ length: Math.ceil(shown) }, (_, i) => (
            <span key={i} className={`vbar ${i >= total ? "after" : ""}`} style={{ top: i * barH }}>
              {i + 1}
            </span>
          ))}
          {sections.map((sec) => (
            <span key={`${sec.name}-${sec.start}`} className="vsec" style={{ top: sec.start * barH }}>
              {sec.name}
            </span>
          ))}
        </div>
        <div
          className="vlanes"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const at = snap(atY(e), grid0(e), rt.map);
            drag.current = { start: at, moved: false };
            onCursor(Math.min(total, at));
            onSel(null);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const b = snap(atY(e), grid0(e), rt.map);
            if (Math.abs(b - d.start) < 1e-6) return;
            d.moved = true;
            onSel({ from: Math.min(d.start, b), to: Math.max(d.start, b) });
          }}
          onPointerUp={() => void (drag.current = null)}
        >
          {columns.map((c) => (
            <div key={c.tr.id} className={`vlane ${c.pinned ? "pinned" : ""} ${c.tr.kind === "group" ? "isgroup" : ""}`}>
              {c.regions.map((r) => (
                <VRegion
                  key={r.id}
                  r={r}
                  take={takes.find((t) => t.id === r.takeId)}
                  color={c.color}
                  barH={barH}
                  rt={rt}
                  grid={grid}
                  selected={selRegion?.id === r.id}
                  onSelect={() => onSelectRegion(c.tr.id, r)}
                  onMove={(next) => onMoveRegion(c.tr.id, next)}
                  onChange={(next) => onChangeRegion(c.tr.id, next)}
                  onMenu={(e) => onRegionMenu(e, c.tr.id, r)}
                />
              ))}
              {c.drums.map((d) => (
                <div key={d.id} className="vclip drum" style={{ top: d.start * barH, height: d.bars * barH, background: `color-mix(in srgb, ${c.color} 55%, var(--bg15))`, ["--tc" as string]: c.color }}>
                  <span className="cn" style={{ background: c.color, color: inkOn(c.color) }}>{c.tr.name}</span>
                </div>
              ))}
            </div>
          ))}
          {total < shown && <div className="vend" style={{ top: total * barH }} />}
          {sel && <div className="vsel" style={{ top: sel.from * barH, height: (sel.to - sel.from) * barH }} />}
          <div className={`vcursor ${playing ? "blink" : ""}`} style={{ top: cursor * barH }} />
          <div className="vplayhead" ref={headRef} style={{ opacity: playing ? 1 : 0 }} />
        </div>
      </div>
    </div>
  );
}

/** Waar in een staande region je grijpt: randen snijden bij, hoekjes rechts zijn fades, de rest verplaatst. */
type VZone = "move" | "trimStart" | "trimEnd" | "fadeIn" | "fadeOut";
const EDGE = 6;
const CORNER = 14;
function vzoneAt(y: number, x: number, h: number, w: number): VZone {
  if (x > w - CORNER && y < CORNER + 13 && h > 3 * CORNER) return "fadeIn";
  if (x > w - CORNER && y > h - CORNER && h > 3 * CORNER) return "fadeOut";
  if (y < EDGE) return "trimStart";
  if (y > h - EDGE) return "trimEnd";
  return "move";
}
const ZONE_CURSOR: Record<VZone, string> = {
  move: "var(--cur-grab)", trimStart: "var(--cur-vtrimstart)", trimEnd: "var(--cur-vtrimend)", fadeIn: "var(--cur-fadein)", fadeOut: "var(--cur-fadeout)",
};

/** Een region staand: naam bovenaan, de golfvorm van boven naar beneden. */
function VRegion({ r, take, color, barH, rt, grid, selected, onSelect, onMove, onChange, onMenu }: {
  r: Region; take: Take | undefined; color: string; barH: number; rt: RegionTime; grid: number; selected: boolean;
  onSelect(): void; onMove(next: Region): void; onChange(next: Region): void; onMenu(e: React.MouseEvent): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scale = useLayout().waveform ?? "db";
  const [drag, setDrag] = useState<{ y: number; zone: VZone; moved: boolean; cur: Region } | null>(null);
  const [hover, setHover] = useState<VZone>("move");
  const endOf = (x: Region) => regionEnd(x, rt);
  const shownR = drag ? drag.cur : r;
  const start = shownR.start;
  const h = Math.max(3, (endOf(shownR) - shownR.start) * barH);
  const src = take ? takeSeconds(take) : shownR.offset + shownR.length;

  useEffect(() => {
    let alive = true;
    if (!take) return;
    const rowsPx = Math.max(1, Math.round((canvas.current?.clientHeight ?? h) * (window.devicePixelRatio || 1)));
    void rangePeaks(take, shownR.offset, shownR.offset + shownR.length, Math.min(20000, rowsPx)).then((lanes) => {
      const c = canvas.current;
      if (!alive || !c || !lanes.length) return;
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.max(1, Math.round(c.clientWidth * dpr));
      c.height = Math.max(1, Math.round(c.clientHeight * dpr));
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = "rgba(0,0,0,.62)";
      const level = Math.min(2, Math.pow(10, (r.gainDb ?? 0) / 20));
      const cols = Math.min(2, lanes.length);
      const colW = c.width / cols;
      for (let k = 0; k < cols; k++) {
        const lane = lanes[k];
        const n = lane.length;
        const mid = colW * k + colW / 2;
        for (let y = 0; y < c.height; y++) {
          const v = waveHeight((lane[Math.min(n - 1, Math.floor((y / c.height) * n))] ?? 0) * level, scale);
          const half = Math.max(0.5, v * (colW / 2 - 1));
          ctx.fillRect(mid - half, y, half * 2, 1);
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [take, shownR.offset, shownR.length, r.gainDb, h, scale]);

  const fadeInPx = (barAfterFile(rt, shownR, shownR.start, shownR.fadeIn) - shownR.start) * barH;
  const fadeOutPx = (endOf(shownR) - barAfterFile(rt, shownR, endOf(shownR), -shownR.fadeOut)) * barH;
  return (
    <div
      className={`vclip ${selected ? "selected" : ""} ${drag?.moved ? "dragging" : ""}`}
      style={{ top: start * barH, height: h, background: `color-mix(in srgb, ${color} 62%, var(--bg15))`, ["--tc" as string]: color, cursor: drag?.moved && drag.zone === "move" ? "var(--cur-grabbing)" : ZONE_CURSOR[drag?.zone ?? hover] }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        const box = e.currentTarget.getBoundingClientRect();
        const zone = vzoneAt(e.clientY - box.top, e.clientX - box.left, box.height, box.width);
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ y: e.clientY, zone, moved: false, cur: r });
      }}
      onPointerMove={(e) => {
        if (!drag) {
          const box = e.currentTarget.getBoundingClientRect();
          const z = vzoneAt(e.clientY - box.top, e.clientX - box.left, box.height, box.width);
          if (z !== hover) setHover(z);
          return;
        }
        const dBars = (e.clientY - drag.y) / barH;
        const moved = drag.moved || Math.abs(e.clientY - drag.y) > 2;
        const free = mouseHolds(e, "free") ? 0 : grid;
        let cur: Region = r;
        if (drag.zone === "move") cur = { ...r, start: Math.max(0, snap(r.start + dBars, free, rt.map)) };
        else if (drag.zone === "trimStart") cur = trimStart(r, snap(r.start + dBars, free, rt.map), rt);
        else if (drag.zone === "trimEnd") cur = trimEnd(r, snap(regionEnd(r, rt) + dBars, free, rt.map), rt, src);
        else if (drag.zone === "fadeIn") cur = setFades(r, Math.max(0, r.fadeIn + fileSec(rt, r, r.start, r.start + dBars)), r.fadeOut);
        else cur = setFades(r, r.fadeIn, Math.max(0, r.fadeOut - fileSec(rt, r, endOf(r), endOf(r) + dBars)));
        setDrag({ ...drag, moved, cur });
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const d = drag;
        setDrag(null);
        if (!d?.moved) return onSelect();
        if (d.zone === "move" || d.zone === "trimStart" || d.zone === "trimEnd") onMove(d.cur);
        else onChange(d.cur);
      }}
      onPointerLeave={() => !drag && setHover("move")}
      onContextMenu={onMenu}
    >
      <span className="cn" style={{ background: color, color: inkOn(color), ["--tc" as string]: color }}>{take?.name ?? ""}</span>
      <canvas ref={canvas} />
      {fadeInPx > 0.5 && <svg className="vfade in" style={{ height: fadeInPx }} viewBox="0 0 10 10" preserveAspectRatio="none" aria-hidden><path d="M0 0 L10 0 L10 10 Z" /></svg>}
      {fadeOutPx > 0.5 && <svg className="vfade out" style={{ height: fadeOutPx }} viewBox="0 0 10 10" preserveAspectRatio="none" aria-hidden><path d="M0 10 L10 10 L10 0 Z" /></svg>}
      {(selected || hover !== "move" || drag) && h > 3 * CORNER && <span className="vfh in" style={{ top: 13 + Math.max(2, fadeInPx - 3.5) }} />}
      {(selected || hover !== "move" || drag) && h > 3 * CORNER && <span className="vfh out" style={{ bottom: Math.max(2, fadeOutPx - 3.5) }} />}
    </div>
  );
}
