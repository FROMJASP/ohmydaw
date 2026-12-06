"use client";

// Een MIDI-blok op de tijdlijn, met een kleine weergave van zijn noten. Zelfde
// bediening als een drumblok: onderste helft verplaatsen, randen bijsnijden,
// bovenste helft is een tijdselectie, dubbelklik opent de piano roll.

import type { TimeMap } from "@/lib/tempoMap";
import { moveSnap } from "@/lib/editMode";
import { useState } from "react";
import { inkOn } from "@/lib/ink";
import { audibleNotes, clipWindow, stretchClip, type MidiClip } from "@/lib/midi";
import { mouseHolds } from "@/lib/mouseMods";
import { PR } from "@/i18n/pianoroll";
import { contentShift } from "@/lib/drums";
import { clipZoneAt, type ClipZone } from "./DrumClip";

export function MidiClipView({
  clip, map, name, color, barW, grid, selected, hint, onSelect, onCommit, onOpen, onMenu, onDrag, follow = 0, gridRel = false, linkCount = 0,
}: {
  clip: MidiClip;
  /** Clip alias: hoeveel blokken deze inhoud delen. */
  linkCount?: number;
  name: string;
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
  onCommit(c: MidiClip): void;
  onDrag?(deltaBars: number | null): void;
  follow?: number;
  onOpen(): void;
  onMenu(e: React.MouseEvent): void;
}) {
  // Wat het slepen doet hangt af van de plek en de toetsen bij het indrukken (mouseMods.ts, zoals regions): inhoud
  // schuiven in het midden, uitrekken op een rand.
  const [drag, setDrag] = useState<{ mode: "move" | "len" | "start" | "slip" | "stretchEnd" | "stretchStart"; x: number; orig: MidiClip; cur: MidiClip; moved: boolean } | null>(null);
  const [zone, setZone] = useState<ClipZone>("move");
  const c = drag?.cur ?? clip;

  const down = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const b = e.currentTarget.getBoundingClientRect();
    const z = clipZoneAt(e.clientX - b.left, e.clientY - b.top, b.width, b.height);
    if (z === "select") return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const mode = z === "move" && mouseHolds(e, "slip") ? "slip" : z === "len" && mouseHolds(e, "stretch") ? "stretchEnd" : z === "start" && mouseHolds(e, "stretch") ? "stretchStart" : z;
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
    const g = mouseHolds(e, "free") ? 0 : grid || 1;
    const o = drag.orig;
    const end = o.start + o.bars;
    // Uitrekken: de nieuwe lengte, de inhoud rekt mee (het andere eind blijft staan).
    const stretched = (start: number, bars: number) => {
      const was = clipWindow(o, map);
      const now = map.quartersBetween(start, start + bars);
      return { ...stretchClip(o, now / (was[1] - was[0]), map), start, bars };
    };
    const cur =
      drag.mode === "slip"
        ? (() => {
            // Inhoud schuiven: het blok blijft staan, de noten gaan met de muis mee (niet voor het begin van de inhoud).
            const d = g ? Math.round(dx / g) * g : dx;
            return { ...o, offset: Math.max(0, (o.offset ?? 0) - contentShift(map, o.start, o.start + d)) };
          })()
        : drag.mode === "stretchEnd"
          ? stretched(o.start, Math.max(0.25, map.snap(o.bars + dx, g)))
          : drag.mode === "stretchStart"
            ? (() => {
                const st = Math.max(0, Math.min(end - 0.25, map.snap(o.start + dx, g)));
                return stretched(st, end - st);
              })()
            : drag.mode === "move"
              ? { ...o, start: Math.max(0, moveSnap(o.start, dx, g, map, gridRel)) }
              : drag.mode === "start"
                ? (() => {
                    const st = Math.max(0, Math.min(end - 0.25, map.snap(o.start + dx, g)));
                    return { ...o, start: st, bars: end - st, offset: Math.max(0, (o.offset ?? 0) + contentShift(map, o.start, st)) };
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

  const notes = audibleNotes(c, map);
  const lo = notes.length ? Math.min(...notes.map((n) => n.pitch)) : 60;
  const hi = notes.length ? Math.max(...notes.map((n) => n.pitch)) : 60;
  // Minstens een octaaf hoog, zodat één noot niet het hele blok vult.
  const span = Math.max(12, hi - lo + 1);
  const base = lo - Math.floor((span - (hi - lo + 1)) / 2);
  const beats = map.quartersBetween(c.start, c.start + c.bars);
  return (
    <div
      className={`clip dc mc ${selected ? "selected" : ""} ${drag ? "dragging" : ""}`}
      data-zone={drag ? ({ slip: "move", stretchEnd: "len", stretchStart: "start" } as Record<string, string>)[drag.mode] ?? drag.mode : zone}
      style={{ left: c.start * barW, width: Math.max(4, c.bars * barW - 1), background: `color-mix(in srgb, ${color} 40%, var(--bg15))`, ["--tc" as string]: color, ["--tci" as string]: inkOn(color), ...(follow ? { transform: `translateX(${follow * barW}px)` } : {}) }}
      title={`${name}. ${hint}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onContextMenu={onMenu}
    >
      <span className="cn" style={{ background: color, color: inkOn(color), ["--tc" as string]: color, ["--tci" as string]: inkOn(color) }}>
        {name}
        {c.link ? (
          <i className="mclink" title={PR.linked(linkCount)} aria-label={PR.linked(linkCount)}>
            <svg width="11" height="8" viewBox="0 0 11 8" aria-hidden><path d="M4.5 2H3a2 2 0 0 0 0 4h1.5M6.5 2H8a2 2 0 0 1 0 4H6.5M3.5 4h4" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
          </i>
        ) : null}
        {c.laps && c.laps.length > 1 ? <i className="mclap">{(c.lap ?? c.laps.length - 1) < 0 ? `${c.laps.length}+` : `${(c.lap ?? c.laps.length - 1) + 1}/${c.laps.length}`}</i> : null}
      </span>
      <svg className="dots notes" viewBox={`0 0 ${beats} ${span}`} preserveAspectRatio="none">
        {notes.map((n) => (
          <rect key={n.id} x={n.start} y={span - 1 - (n.pitch - base)} width={Math.max(n.length, beats / 400)} height={0.8} opacity={0.45 + (n.vel / 127) * 0.55} />
        ))}
      </svg>
      <span className={`edge l ${zone === "start" ? "on" : ""}`} />
      <span className={`edge r ${zone === "len" ? "on" : ""}`} />
    </div>
  );
}
