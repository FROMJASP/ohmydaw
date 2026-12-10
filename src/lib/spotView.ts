// Spot in een andere weergave (lijst punt 5): plekken en lengtes in de inspector als maat.tel.tick, als tijd (m:ss.mmm)
// of als timecode (uu:mm:ss:ff, op de framerate van het project of de video). Typen kan in elke vorm (nudge.ts
// `parsePos`); dit is alleen wat er staat. Timecode hier is de omkering van wat `parseDur` leest: hele seconden en dan
// beelden, zonder drop frame. Geen React: scripts/verify-spotview.ts.

import { formatBars, formatPos } from "./nudge";
import type { TimeMap } from "./tempoMap";
import { tcAt, tcLabel, type ProjectTc } from "./timecode";

export type SpotView = "bars" | "time" | "tc";
export const SPOT_VIEWS: SpotView[] = ["bars", "time", "tc"];

export const cleanSpotView = (x: unknown): SpotView => (SPOT_VIEWS.includes(x as SpotView) ? (x as SpotView) : "bars");

/** Seconden als m:ss.mmm (met uren erbij boven het uur). */
export function formatTime(sec: number): string {
  const ms = Math.round(Math.max(0, sec) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rest = `${String(s).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

/** Seconden als uu:mm:ss:ff op `fps` beelden per seconde. */
export function formatTc(sec: number, fps: number): string {
  const n = Math.max(1, Math.round(fps));
  let whole = Math.floor(Math.max(0, sec) + 1e-9);
  let f = Math.round((Math.max(0, sec) - whole) * fps);
  if (f >= n) {
    whole += 1;
    f = 0;
  }
  const p = (v: number) => String(v).padStart(2, "0");
  return `${p(Math.floor(whole / 3600))}:${p(Math.floor((whole % 3600) / 60))}:${p(whole % 60)}:${p(f)}`;
}

/** Een plek (maten) in de gekozen weergave. */
export function formatAt(view: SpotView, map: TimeMap, bar: number, fps: number, tc?: ProjectTc): string {
  if (view === "time") return formatTime(map.sec(bar));
  // Met de timecode van het project: vanaf de starttimecode, met drop frame (src/lib/timecode.ts).
  if (view === "tc" && tc) return tcAt(tc, map.sec(bar));
  if (view === "tc") return formatTc(map.sec(bar), fps);
  return formatPos(map, bar);
}

/** Een lengte van `start` tot `end` (maten) in de gekozen weergave; `bars` als lengte in maten.tellen. */
export function formatSpan(view: SpotView, map: TimeMap, start: number, end: number, fps: number, tc?: ProjectTc): string {
  const sec = map.secBetween(start, end);
  if (view === "time") return formatTime(sec);
  if (view === "tc" && tc) return tcLabel(tc, Math.round(sec * tc.fps));
  if (view === "tc") return formatTc(sec, fps);
  return formatBars(map, start, end - start);
}
