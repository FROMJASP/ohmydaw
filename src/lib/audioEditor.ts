// De audio-editor (docs/audioeditor.md), zoals de Audio Track Editor van Logic en de Clip View van
// Ableton: een of meer regions groot onder elkaar op één tijdas (kwartnoten van het stuk), met hun
// aanslagen en warp-markers. Een marker verschuiven verschuift wat er op die plek klinkt; de motor
// rekt het stuk ertussen (docs/quantize.md, docs/stretch.md).
//
// Meer regions tegelijk (een drumstel met meer microfoons, Beat Detective en Flex in groepen): de
// markers van alle regions samen zijn één lijst plekken (binnen 15 ms is één plek), en een plek
// verschuiven verschuift hem in elke region even ver, zodat de fase tussen de microfoons blijft.
//
// Zonder React, in `verify:theory` (scripts/verify-audioeditor.ts).

import { LINK_SECONDS, cleanMarkers } from "./audioQuantize";
import { MAX_STRETCH, MIN_STRETCH, barAfterFile, fileAtQ, fileSec, qOfFile, setElastic, warpOf, type Region, type RegionTime } from "./regions";

export interface Row {
  trackId: string;
  region: Region;
}

/** Hoe dicht een marker bij een rand van de region mag (seconden), net als bij kwantiseren. */
const EDGE = 0.004;

/** Kwartnoot van het stuk waarop seconde `f` van het bestand klinkt (elastisch of niet). */
export function qOf(rt: RegionTime, r: Region, f: number): number {
  if (r.elastic) return qOfFile(rt, r, f);
  return rt.map.qAt(barAfterFile(rt, r, r.start, f - r.offset));
}

/** Seconde van het bestand die op kwartnoot `q` klinkt. */
export function fileAt(rt: RegionTime, r: Region, q: number): number {
  if (r.elastic) return fileAtQ(rt, r, q);
  return r.offset + fileSec(rt, r, r.start, rt.map.barOfQ(q));
}

/** Van waar tot waar de region klinkt, in kwartnoten. */
export function spanQ(rt: RegionTime, r: Region): [number, number] {
  return [rt.map.qAt(r.start), qOf(rt, r, r.offset + r.length)];
}

/** Van waar tot waar alle regions samen klinken. */
export function spanOf(rows: readonly Row[], rt: RegionTime): [number, number] {
  let a = Infinity;
  let b = -Infinity;
  for (const { region } of rows) {
    const [x, y] = spanQ(rt, region);
    a = Math.min(a, x);
    b = Math.max(b, y);
  }
  return Number.isFinite(a) ? [a, b] : [0, 4];
}

/** Plekken in kwartnoten samennemen als ze binnen `LINK_SECONDS` liggen (de vroegste telt). */
export function cluster(rt: RegionTime, qs: number[]): number[] {
  const sorted = [...qs].sort((a, b) => a - b);
  const out: number[] = [];
  for (const q of sorted) {
    const prev = out[out.length - 1];
    if (prev !== undefined && rt.map.secOfQ(q) - rt.map.secOfQ(prev) < LINK_SECONDS) continue;
    out.push(q);
  }
  return out;
}

/** De markers binnen een region (niet de ankers op de randen), als kwartnoot waarop ze klinken. */
export function innerMarkers(rt: RegionTime, r: Region): { f: number; q: number }[] {
  const m = r.elastic?.markers ?? [];
  return m.filter(([f]) => f > r.offset + EDGE && f < r.offset + r.length - EDGE).map(([f]) => ({ f, q: qOfFile(rt, r, f) }));
}

/** Alle markers van alle regions samen, in kwartnoten (een plek per groepje binnen 15 ms). */
export function markerPlaces(rows: readonly Row[], rt: RegionTime): number[] {
  return cluster(rt, rows.flatMap(({ region }) => innerMarkers(rt, region).map((m) => m.q)));
}

/** De aanslagen van alle regions samen (seconden in het bestand per region), als kwartnoten. */
export function transientPlaces(rows: readonly Row[], rt: RegionTime, onsets: (r: Region) => number[]): number[] {
  const qs: number[] = [];
  for (const { region: r } of rows) for (const f of onsets(r)) if (f > r.offset + EDGE && f < r.offset + r.length - EDGE) qs.push(qOf(rt, r, f));
  return cluster(rt, qs);
}

/** Het dichtstbijzijnde in een lijst, als het binnen `tol` (kwartnoten) ligt. */
export function nearest(list: readonly number[], q: number, tol: number): number | null {
  let best: number | null = null;
  for (const x of list) if (Math.abs(x - q) <= tol && (best === null || Math.abs(x - q) < Math.abs(best - q))) best = x;
  return best;
}

/** Of twee kwartnoten binnen `LINK_SECONDS` van elkaar liggen. */
function near(rt: RegionTime, a: number, b: number): boolean {
  return Math.abs(rt.map.secOfQ(a) - rt.map.secOfQ(b)) < LINK_SECONDS;
}

/** De region elastisch (zonder dat er iets verschuift) en met ankers op de randen, zodat een marker erbij niets
 *  anders verplaatst. Bestaande markers blijven. */
export function anchored(r: Region, rt: RegionTime): Region {
  const e = setElastic(r, true, rt).elastic!;
  const m = e.markers ?? [];
  const a = r.offset;
  const b = r.offset + r.length;
  const list: [number, number][] = m.filter(([f]) => f > a + EDGE && f < b - EDGE).map(([f, v]) => [f, v]);
  list.unshift([a, warpOf(m, a)]);
  list.push([b, warpOf(m, b)]);
  return { ...r, elastic: { ...e, markers: list } };
}

/** "Zoals het klinkt" (seconde) van kwartnoot `q` in een elastische region (het nulpunt hangt alleen aan het anker op `offset`). */
function vOf(rt: RegionTime, r: Region, q: number): number {
  const e = r.elastic!;
  const zero = rt.map.qAt(r.start) - (warpOf(e.markers ?? [], r.offset) * e.bpm) / 60;
  return ((q - zero) * 60) / e.bpm;
}

/**
 * Een marker op kwartnoot `q`, in elke region die daar klinkt (een pin: er verschuift niets). Ligt er binnen 15 ms al een,
 * dan niets. Geeft per region-id de nieuwe region (alleen wat verandert). Vergrendelde regions doen niet mee.
 */
export function addMarker(rows: readonly Row[], rt: RegionTime, q: number): Map<string, Region> {
  const out = new Map<string, Region>();
  for (const { region: r0 } of rows) {
    if (r0.locked) continue;
    const [a, b] = spanQ(rt, r0);
    if (q <= a || q >= b) continue;
    const f = fileAt(rt, r0, q);
    if (f <= r0.offset + EDGE || f >= r0.offset + r0.length - EDGE) continue;
    if (innerMarkers(rt, r0).some((m) => near(rt, m.q, q))) continue;
    const r = anchored(r0, rt);
    const m = r.elastic!.markers!;
    const list = [...m, [f, warpOf(m, f)] as [number, number]].sort((x, y) => x[0] - y[0]);
    out.set(r.id, { ...r, elastic: { ...r.elastic!, markers: list } });
  }
  return out;
}

/** De marker van region `r` bij plek `q` (binnen 15 ms), of null. */
function markerAt(rt: RegionTime, r: Region, q: number): { f: number; q: number } | null {
  let best: { f: number; q: number } | null = null;
  for (const m of innerMarkers(rt, r)) if (near(rt, m.q, q) && (!best || Math.abs(m.q - q) < Math.abs(best.q - q))) best = m;
  return best;
}

/**
 * Hoe ver de plek `q` mag schuiven (verschil in kwartnoten, [min, max]): in elke region met een marker daar blijft hij tussen
 * zijn buren, met de stukken ertussen niet sneller of trager dan `MIN_STRETCH`/`MAX_STRETCH` en minstens 4 ms lang.
 */
export function moveRange(rows: readonly Row[], rt: RegionTime, q: number): [number, number] {
  let lo = -Infinity;
  let hi = Infinity;
  for (const { region: r0 } of rows) {
    if (r0.locked) continue;
    const hit = markerAt(rt, r0, q);
    if (!hit) continue;
    const r = anchored(r0, rt);
    const m = r.elastic!.markers!;
    const i = m.findIndex(([f]) => f === hit.f);
    if (i <= 0 || i >= m.length - 1) continue;
    const [fp, vp] = m[i - 1];
    const [f, v] = m[i];
    const [fn, vn] = m[i + 1];
    // Toegestane "zoals het klinkt" voor deze marker, dan als verschil in kwartnoten.
    const vLo = Math.max(vp + Math.max(MIN_STRETCH * (f - fp), EDGE), vn - MAX_STRETCH * (fn - f));
    const vHi = Math.min(vp + MAX_STRETCH * (f - fp), vn - Math.max(MIN_STRETCH * (fn - f), EDGE));
    const k = r.elastic!.bpm / 60;
    lo = Math.max(lo, (vLo - v) * k);
    hi = Math.min(hi, (vHi - v) * k);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return [0, 0];
  return [lo, hi];
}

/**
 * De plek `q` verschuiven naar `to` (kwartnoten). In elke region met een marker daar schuift die even ver (fasevast: een
 * microfoon die de klap 3 ms later hoort blijft 3 ms later). Begrensd met `moveRange`. Geeft per region-id de nieuwe region.
 */
export function moveMarker(rows: readonly Row[], rt: RegionTime, q: number, to: number): Map<string, Region> {
  const [lo, hi] = moveRange(rows, rt, q);
  const d = Math.max(lo, Math.min(hi, to - q));
  const out = new Map<string, Region>();
  if (Math.abs(d) < 1e-12) return out;
  for (const { region: r0 } of rows) {
    if (r0.locked) continue;
    const hit = markerAt(rt, r0, q);
    if (!hit) continue;
    const r = anchored(r0, rt);
    const v = vOf(rt, r, hit.q + d);
    const markers = cleanMarkers(r.elastic!.markers!.map(([f, x]) => (f === hit.f ? [f, v] : [f, x])) as [number, number][]);
    out.set(r.id, { ...r, elastic: { ...r.elastic!, markers } });
  }
  return out;
}

/** De marker op plek `q` weg, in elke region (blijven alleen de ankers over, dan gaan de markers helemaal weg). */
export function removeMarker(rows: readonly Row[], rt: RegionTime, q: number): Map<string, Region> {
  const out = new Map<string, Region>();
  for (const { region: r } of rows) {
    if (r.locked) continue;
    const hit = markerAt(rt, r, q);
    if (!hit) continue;
    const e = { ...r.elastic! };
    const left = (e.markers ?? []).filter(([f]) => f !== hit.f);
    const inner = left.filter(([f]) => f > r.offset + EDGE && f < r.offset + r.length - EDGE);
    // Alleen de ankers over en die klinken onverschoven: de markers weg. Anders blijven ze.
    const plain = !inner.length && left.every(([f, v]) => Math.abs(v - f) < 1e-9);
    if (plain) delete e.markers;
    else e.markers = left;
    out.set(r.id, { ...r, elastic: e });
  }
  return out;
}

/** Een plek op het raster (in kwartnoten, `grid` is de stap in kwartnoten). */
export function snapQ(q: number, grid: number): number {
  return Math.round(q / grid) * grid;
}

/** De regions bijwerken met een uitkomst (wat niet in de map staat blijft). */
export function withResult<T extends Row>(rows: readonly T[], res: Map<string, Region>): T[] {
  return rows.map((x) => (res.has(x.region.id) ? { ...x, region: res.get(x.region.id)! } : x));
}
