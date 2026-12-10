"use client";

// Een controllerbaan onderin de piano roll (stap 3 van docs/pianoroll.md): CC, pitch bend, aftertouch of
// program change van het blok als lijn met punten. Klik zet een punt (en sleept hem meteen), een punt slepen
// verplaatst hem, Alt-klik wist. Shift-slepen tekent uit de vrije hand, Ctrl/Cmd-slepen een rechte lijn.
// Tijdens slepen tekent de baan zelf; pas bij loslaten gaat er één wijziging naar het blok (één undo-stap).
// Het rekenwerk staat in src/lib/midiCc.ts.

import { useState } from "react";
import { addCc, clearCc, drawCc, laneDefault, laneMax, moveCc, removeCc, stepsOnly, thinCc, type CcLane, type CcPoint } from "@/lib/midiCc";
import { PR } from "@/i18n/pianoroll";
import type { MenuItem } from "./ContextMenu";
import { mouseHolds } from "@/lib/mouseMods";

type Drag =
  | { mode: "move"; i: number; pts: CcPoint[] }
  | { mode: "line"; a: [number, number]; b: [number, number] }
  | { mode: "free"; path: [number, number][] };

export function CcLaneView({
  lane, pts, ppb, keyw, width, height, step, color, laneRef, onChange, openMenu,
}: {
  lane: CcLane;
  pts: CcPoint[] | undefined;
  ppb: number;
  keyw: number;
  width: number;
  height: number;
  /** De rasterstap in tellen. */
  step: number;
  color: string;
  /** Het scrollende vak (de baan), voor de plek van de muis. */
  laneRef: React.RefObject<HTMLDivElement | null>;
  onChange(pts: CcPoint[] | undefined): void;
  openMenu(e: React.MouseEvent, items: MenuItem[]): void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const max = laneMax(lane);
  const inner = height - 6;
  const yOf = (v: number) => 3 + inner - (v / max) * inner;
  const xOf = (at: number) => at * ppb;
  const shown = drag?.mode === "move" ? drag.pts : pts ?? [];

  const pos = (e: { clientX: number; clientY: number }) => {
    const el = laneRef.current!;
    const r = el.getBoundingClientRect();
    const beat = Math.max(0, (e.clientX - r.left - keyw + el.scrollLeft) / ppb);
    const v = Math.max(0, Math.min(max, Math.round(((r.bottom - 3 - e.clientY) / inner) * max)));
    return { beat, v };
  };
  const snap = (b: number, free: boolean) => (free ? b : Math.round(b / step) * step);
  const hit = (e: { clientX: number; clientY: number }) => {
    const el = laneRef.current!;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left - keyw + el.scrollLeft;
    const y = e.clientY - r.top;
    let best = -1;
    let d = 7;
    (pts ?? []).forEach((p, i) => {
      const dd = Math.hypot(xOf(p.at) - x, yOf(p.v) - y);
      if (dd < d) {
        d = dd;
        best = i;
      }
    });
    return best;
  };

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pos(e);
    const i = hit(e);
    if (i >= 0 && e.altKey) {
      onChange(removeCc(lane, pts ?? [], [i]));
      return;
    }
    // Een lijn of de vrije hand mag ook op een punt beginnen (aansluiten op wat er ligt).
    if (i >= 0 && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
      setDrag({ mode: "move", i, pts: pts ?? [] });
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      // Op een punt begonnen: de lijn sluit daarop aan (dezelfde plek en waarde, dan glijden).
      const on = i >= 0 ? pts![i] : null;
      const a: [number, number] = on ? [on.at, on.v] : [snap(p.beat, mouseHolds(e, "free")), p.v];
      setDrag({ mode: "line", a, b: a });
      return;
    }
    if (e.shiftKey) {
      setDrag({ mode: "free", path: [[p.beat, p.v]] });
      return;
    }
    const at = snap(p.beat, mouseHolds(e, "free"));
    const next = addCc(lane, pts, { at, v: p.v });
    setDrag({ mode: "move", i: next.findIndex((q) => Math.abs(q.at - at) < 1e-6), pts: next });
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = pos(e);
    if (drag.mode === "move") {
      if (drag.i < 0) return;
      setDrag({ ...drag, pts: moveCc(lane, drag.pts, drag.i, snap(p.beat, mouseHolds(e, "free")), p.v) });
    } else if (drag.mode === "line") setDrag({ ...drag, b: [snap(p.beat, mouseHolds(e, "free")), p.v] });
    else {
      const last = drag.path[drag.path.length - 1];
      // Uit de vrije hand loopt alleen vooruit (een tel terug overschrijft niet).
      if (p.beat > last[0]) setDrag({ ...drag, path: [...drag.path, [p.beat, p.v]] });
      else setDrag({ ...drag, path: [...drag.path.slice(0, -1), [last[0], p.v]] });
    }
  };
  const up = () => {
    if (!drag) return;
    setDrag(null);
    if (drag.mode === "move") onChange(drag.pts);
    else if (drag.mode === "line") onChange(drawCc(lane, pts, drag.a[0], drag.b[0], { line: [drag.a[1], drag.b[1]] }, step));
    else if (drag.path.length > 1) onChange(drawCc(lane, pts, drag.path[0][0], drag.path[drag.path.length - 1][0], { free: drag.path }, Math.min(step, 1 / 8)));
  };
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const i = hit(e);
    const list = pts ?? [];
    const items: MenuItem[] =
      i >= 0
        ? [
            ...(i > 0 && !stepsOnly(lane)
              ? [{ label: PR.ramp, checked: !!list[i].ramp, onClick: () => onChange(list.map((q, k) => (k === i ? { ...q, ramp: !q.ramp || undefined } : q))) }]
              : []),
            { label: PR.delPoint, hint: "Alt-click", onClick: () => onChange(removeCc(lane, list, [i])) },
          ]
        : [
            { label: PR.thin, disabled: list.length < 3, onClick: () => onChange(thinCc(lane, list, max > 127 ? 64 : 1)) },
            { label: PR.clearLane, disabled: !list.length, onClick: () => onChange(clearCc(lane, list, 0, Infinity)) },
          ];
    openMenu(e, items);
  };

  // De lijn: voor het eerste punt de beginwaarde (gestreept), dan springen of glijden, door tot de rechterrand.
  const dflt = laneDefault(lane);
  const first = shown[0];
  let d = "";
  if (first) {
    d = `M${xOf(first.at)},${yOf(first.v)}`;
    for (let k = 1; k < shown.length; k++) {
      const q = shown[k];
      d += q.ramp ? ` L${xOf(q.at)},${yOf(q.v)}` : ` H${xOf(q.at)} V${yOf(q.v)}`;
    }
    d += ` H${width}`;
  }
  const fill = d ? `${d} V${height} H${xOf(first!.at)} Z` : "";
  const mid = lane === "bend" ? yOf(8192) : null;
  const preview =
    drag?.mode === "line"
      ? `M${xOf(drag.a[0])},${yOf(drag.a[1])} L${xOf(drag.b[0])},${yOf(drag.b[1])}`
      : drag?.mode === "free"
        ? `M${drag.path.map(([b, v]) => `${xOf(b)},${yOf(v)}`).join(" L")}`
        : "";
  const moving = drag?.mode === "move" && drag.i >= 0 ? drag.pts[drag.i] : null;
  const label = (v: number) => (lane === "bend" ? String(v - 8192) : lane === "program" ? String(v + 1) : String(v));

  return (
    <div className="prcc" style={{ left: keyw, width, height, ["--nc" as string]: color }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onContextMenu={menu}>
      <svg width={width} height={height} aria-hidden>
        {mid !== null && <line className="mid" x1={0} x2={width} y1={mid} y2={mid} />}
        {first && first.at > 0 && <line className="dflt" x1={0} x2={xOf(first.at)} y1={yOf(dflt)} y2={yOf(dflt)} />}
        {fill && <path className="area" d={fill} />}
        {d && <path className="ln" d={d} />}
        {preview && <path className="pre" d={preview} />}
        {shown.map((p, i) => (
          <circle key={i} className={moving === p ? "on" : ""} cx={xOf(p.at)} cy={yOf(p.v)} r={3.2} />
        ))}
      </svg>
      {moving && (
        <span className="ccnum" style={{ left: xOf(moving.at), top: Math.max(0, yOf(moving.v) - 18) }}>
          {label(moving.v)}
        </span>
      )}
    </div>
  );
}
