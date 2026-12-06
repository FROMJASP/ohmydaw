"use client";

// Een patroonblok op een drumspoor. Je ziet het patroon klein terug, herhaald
// over de lengte van het blok. Slepen verplaatst, de rechterrand slepen maakt
// het blok langer of korter, dubbelklik opent het patroon in de sequencer.

import { mouseHolds } from "@/lib/mouseMods";
import { slipPattern } from "@/lib/clipSlip";
import type { TimeMap } from "@/lib/tempoMap";
import { moveSnap } from "@/lib/editMode";
import { inkOn } from "@/lib/ink";
import { useLayoutEffect, useState } from "react";
import { useLaneDrag } from "./LaneCanvas";

export type ClipZone = "move" | "start" | "len" | "select";
/**
 * Waar de muis op een drumblok staat. De naambalk en de onderste helft
 * verplaatsen, de bovenste helft selecteert tijd, de randen zetten begin en
 * lengte. Geen fades of volume: een patroon heeft die niet.
 */
export function clipZoneAt(x: number, y: number, w: number, h: number): ClipZone {
  if (x < 7) return "start";
  if (x > w - 7) return "len";
  if (y < 13) return "move";
  return y < 13 + (h - 13) / 2 ? "select" : "move";
}
import { clipPhase, contentShift, patternBars, type DrumClip, type Pad, type Pattern } from "@/lib/drums";

export function DrumClipView({
  clip, map, pattern, pads, color, barW, grid, selected, hint, onSelect, onCommit, onOpen, onMenu, onDrag, follow = 0, gridRel = false, canvas: cv = false,
}: {
  clip: DrumClip;
  pattern: Pattern | undefined;
  pads: Pad[];
  color: string;
  barW: number;
  /** De tempokaart: raster in de maatsoort, inhoud in kwartnoten. */
  map: TimeMap;
  grid: number;
  /** Relatief raster: verplaatsen in hele rasterstappen vanaf waar hij lag. */
  gridRel?: boolean;
  selected: boolean;
  hint: string;
  onSelect(): void;
  onCommit(c: DrumClip): void;
  /** Tijdens verplaatsen: hoeveel maten hij verschoven is (null bij loslaten). */
  onDrag?(deltaBars: number | null): void;
  /** Meeschuiven met een ander geselecteerd stuk dat gesleept wordt (in maten). */
  follow?: number;
  onOpen(): void;
  onMenu(e: React.MouseEvent): void;
  /** De baan tekent hem (LaneCanvas): alleen een klikvlak, behalve tijdens slepen. */
  canvas?: boolean;
}) {
  const [drag, setDrag] = useState<{ mode: "move" | "len" | "start" | "slip"; x: number; orig: DrumClip; cur: DrumClip; moved: boolean } | null>(null);
  const laneDrag = useLaneDrag();
  const own = !cv || !!drag;
  const [hot, setHot] = useState(false);
  const dragging = !!drag;
  useLayoutEffect(() => {
    if (!cv || !dragging) return;
    laneDrag(clip.id, true);
    return () => laneDrag(clip.id, false);
  }, [cv, dragging, laneDrag, clip.id]);
  const [zone, setZone] = useState<ClipZone>("move");
  const c = drag?.cur ?? clip;
  // Een patroonmaat is vier kwartnoten: in 3/4 beslaat hij 4/3 maat op de tijdlijn.
  const k = map.changes ? 4 / map.quartersIn(clip.start) : 1;
  const len = pattern ? patternBars(pattern) : 1;
  // Een blok kan midden in zijn patroon beginnen (na knippen of bijsnijden).
  const phase = clipPhase(c, len);
  const reps = Math.min(64, Math.ceil((c.bars + phase) / len));

  const down = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const b = e.currentTarget.getBoundingClientRect();
    const z = clipZoneAt(e.clientX - b.left, e.clientY - b.top, b.width, b.height);
    // Bovenste helft: een tijdselectie, de tijdlijn krijgt de klik.
    if (z === "select") return;
    // Met de slip-toetsen (standaard Alt+Cmd) in het midden: het patroon schuift binnen dezelfde randen.
    const mode = z === "move" && mouseHolds(e, "slip") ? "slip" : z;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ mode, x: e.clientX, orig: clip, cur: clip, moved: false });
  };
  const move = (e: React.PointerEvent<HTMLElement>) => {
    if (!drag) {
      const b = e.currentTarget.getBoundingClientRect();
      const z = clipZoneAt(e.clientX - b.left, e.clientY - b.top, b.width, b.height);
      if (z !== zone) setZone(z);
      return;
    }
    const dx = (e.clientX - drag.x) / barW;
    // Drumblokken liggen standaard op hele maten; een fijner raster mag ook, Alt is vrij.
    const g = mouseHolds(e, "free") ? 0 : grid || 1;
    const o = drag.orig;
    const end = o.start + o.bars;
    const cur =
      drag.mode === "slip"
        ? slipPattern(o, g ? Math.round(dx / g) * g : dx, len, map)
        : drag.mode === "move"
        ? { ...o, start: Math.max(0, moveSnap(o.start, dx, g, map, gridRel)) }
        : drag.mode === "start"
          ? (() => {
              const st = Math.min(end - 0.25, map.snap(o.start + dx, g));
              return { ...o, start: st, bars: end - st, offset: (o.offset ?? 0) + contentShift(map, o.start, st) };
            })()
          : { ...o, bars: Math.max(0.25, map.snap(o.bars + dx, g)) };
    const moved = drag.moved || Math.abs(e.clientX - drag.x) > 2;
    setDrag({ ...drag, cur, moved });
    if (drag.mode === "move" && moved) onDrag?.(cur.start - drag.orig.start);
  };
  const up = (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    if (!drag) return;
    const { moved, cur } = drag;
    setDrag(null);
    if (drag.mode === "move" && moved) onDrag?.(null);
    if (moved) onCommit(cur);
    else onSelect();
  };

  const rows = pads.length || 1;
  return (
    <div
      className={`clip dc ${own ? "" : "cv"} ${selected ? "selected" : ""} ${drag ? "dragging" : ""}`}
      data-zone={drag ? (drag.mode === "slip" ? "move" : drag.mode) : zone}
      style={{ left: c.start * barW, width: Math.max(4, c.bars * barW - 1), ...(own ? { background: `color-mix(in srgb, ${color} 55%, var(--bg15))`, ["--tc" as string]: color, ["--tci" as string]: inkOn(color) } : {}), ...(follow ? { transform: `translateX(${follow * barW}px)` } : {}) }}
      title={pattern?.name ?? ""}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerEnter={cv ? () => setHot(true) : undefined}
      onPointerLeave={cv ? () => setHot(false) : undefined}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onContextMenu={onMenu}
    >
      {own && <span className="cn" style={{ background: color, color: inkOn(color), ["--tc" as string]: color, ["--tci" as string]: inkOn(color) }}>{pattern?.name ?? "?"}</span>}
      {own && pattern && (
        <svg className="dots" viewBox={`0 0 ${reps * pattern.steps} ${rows}`} preserveAspectRatio="none" style={{ width: reps * len * k * barW, marginLeft: -phase * k * barW }}>
          {Array.from({ length: reps }, (_, r) =>
            pads.map((pad, y) =>
              (pattern.hits[pad.id] ?? []).map((v, x) =>
                v > 0 ? <rect key={`${r}-${pad.id}-${x}`} x={r * pattern.steps + x + 0.12} y={y + 0.15} width={0.76} height={0.7} opacity={0.35 + v * 0.6} /> : null,
              ),
            ),
          )}
          {Array.from({ length: reps - 1 }, (_, r) => (
            <line key={r} x1={(r + 1) * pattern.steps} x2={(r + 1) * pattern.steps} y1={0} y2={rows} />
          ))}
        </svg>
      )}
      {(own || hot) && <span className={`edge l ${zone === "start" ? "on" : ""}`} />}
      {(own || hot) && <span className={`edge r ${zone === "len" ? "on" : ""}`} />}
    </div>
  );
}
