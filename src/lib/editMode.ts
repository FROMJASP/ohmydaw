// Bewerkstanden (stap 5 van docs/regions-ux.md): Slip (vrij, zoals altijd) of Shuffle (ripple: weghalen, bijsnijden en
// verplaatsen trekken alles wat erachter ligt mee, op hetzelfde spoor of op alle sporen), en een relatief raster
// (verplaatsen gaat in hele rasterstappen vanaf waar het stuk lag, dus een stuk dat net naast de tel ligt blijft
// daar net naast). Geen React; het rekenwerk staat in scripts/verify-editmode.ts.
//
// Alles in maten, zoals `start` van regions en blokken. Een stuk ligt "erachter" als het op of na `from` begint.

import type { TimeMap } from "./tempoMap";

export interface EditModeSet {
  /** Shuffle (ripple) aan; zonder: Slip. */
  shuffle?: boolean;
  /** Ripple op alle sporen; zonder: alleen het spoor zelf. */
  all?: boolean;
  /** Relatief raster bij verplaatsen; zonder: absoluut (het begin valt op het raster). */
  gridRel?: boolean;
}

/** Wat een stuk tijd in maten nodig heeft: een begin en een id. */
export interface Placed {
  id: string;
  start: number;
}

const EPS = 1e-6;

export function cleanEditMode(x: unknown): EditModeSet {
  const o = (x ?? {}) as EditModeSet;
  const out: EditModeSet = {};
  if (o.shuffle === true) out.shuffle = true;
  if (o.all === true) out.all = true;
  if (o.gridRel === true) out.gridRel = true;
  return out;
}

/** Alles wat op of na `from` begint schuift `delta` maten op (behalve `skip`); nooit voor nul. */
export function shiftAfter<T extends Placed>(list: T[], from: number, delta: number, skip?: string): T[] {
  if (!delta) return list;
  return list.map((x) => (x.id !== skip && x.start >= from - EPS ? { ...x, start: Math.max(0, x.start + delta) } : x));
}

/** Gaten samenvoegen die elkaar raken of overlappen, op volgorde. */
export function mergeGaps(gaps: { from: number; to: number }[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const g of [...gaps].filter((g) => g.to > g.from + EPS).sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && g.from <= last.to + EPS) last.to = Math.max(last.to, g.to);
    else out.push({ ...g });
  }
  return out;
}

/** Weggehaalde stukken tijd dichtschuiven: alles schuift terug met de lengte van de gaten die ervoor eindigen. */
export function closeGaps<T extends Placed>(list: T[], gaps: { from: number; to: number }[]): T[] {
  const gs = mergeGaps(gaps);
  if (!gs.length) return list;
  return list.map((x) => {
    let back = 0;
    for (const g of gs) if (g.to <= x.start + EPS) back += g.to - g.from;
    return back ? { ...x, start: Math.max(0, x.start - back) } : x;
  });
}

/**
 * Waar een gesleept stuk landt. Absoluut: het begin op het raster. Relatief: in hele rasterstappen vanaf waar het
 * lag (`grid` in maten, nul is vrij).
 */
export function moveSnap(start: number, dx: number, grid: number, map: TimeMap, rel = false): number {
  if (!grid) return start + dx;
  if (rel && grid < 0) {
    // Relatief op beelden: de verschuiving in hele beelden, vanaf waar het stuk lag.
    const t0 = map.sec(start);
    return map.bar(Math.max(0, t0 + Math.round((map.sec(Math.max(0, start + dx)) - t0) * -grid) / -grid));
  }
  if (rel) return start + Math.round(dx / grid) * grid;
  return map.snap(start + dx, grid);
}
