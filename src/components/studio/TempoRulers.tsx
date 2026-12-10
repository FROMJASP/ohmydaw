"use client";

// De tempoliniaal en de maatsoortliniaal, zoals het tempospoor in Pro Tools en Logic.
// Punten zetten (dubbelklik), slepen (op het raster, Alt vrij), bewerken (dubbelklik op
// een punt of rechtsklik) en wissen (Alt-klik of rechtsklik). Het rekenwerk staat in
// src/lib/tempoMap.ts; hier alleen het tekenen en de muis.

import { useMemo, useState } from "react";
import type { SongData } from "@/lib/song";
import { cleanMeters, cleanTempos, DENOMINATORS, MAX_BPM, MIN_BPM, type MeterPoint, type TempoPoint, type TimeMap } from "@/lib/tempoMap";
import { TEMPO } from "@/i18n/tempo";
import { askText, askTextCheck } from "./Dialog";
import type { MenuItem } from "./ContextMenu";
import { mouseHolds } from "@/lib/mouseMods";

interface Common {
  map: TimeMap;
  data: SongData;
  barW: number;
  width: number;
  /** Hoeveel maten er getekend worden. */
  shown: number;
  grid: number;
  update(fn: (d: SongData) => void): void;
  openMenu(e: React.MouseEvent, items: MenuItem[]): void;
  /** Het gewone menu van een liniaal (welke linialen je ziet). */
  rulerItems(): MenuItem[];
  /** Klik op een lege plek: de cursor erheen (zoals de andere linialen). */
  tl: Record<string, unknown>;
  hd: React.ReactNode;
  first: boolean;
}

const fmtBpm = (b: number) => (Math.abs(b - Math.round(b)) < 0.005 ? String(Math.round(b)) : b.toFixed(2).replace(/0$/, ""));

/** Een getal uit wat iemand typte, binnen de grenzen; null als het geen tempo is. */
export function parseBpm(text: string): number | null {
  const n = Number(text.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(n * 100) / 100));
}

/** "3/4", "6 / 8": teller en noemer, of null. */
export function parseMeter(text: string): { num: number; den: number } | null {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/.exec(text);
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  if (num < 1 || num > 32 || !(DENOMINATORS as readonly number[]).includes(den)) return null;
  return { num, den };
}

const xOf = (e: React.PointerEvent | React.MouseEvent, barW: number) => {
  const r = (e.currentTarget as HTMLElement).closest(".tl")!.getBoundingClientRect();
  return Math.max(0, (e.clientX - r.left) / barW);
};

export function TempoRuler({ map, data, barW, width, shown, grid, update, openMenu, rulerItems, tl, hd, first }: Common) {
  const [drag, setDrag] = useState<{ i: number; bar: number; x0: number; moved: boolean } | null>(null);
  const points = data.tempos ?? [];
  const shownPts = points.map((p, i) => (drag && drag.i === i ? { ...p, bar: drag.bar } : p));
  // De lijn van het tempo over het hele beeld, tussen het laagste en hoogste tempo.
  const line = useMemo(() => {
    const m = map;
    const step = Math.max(4, Math.min(16, barW / 8));
    const xs: number[] = [];
    for (let x = 0; x <= width; x += step) xs.push(x);
    const bpms = xs.map((x) => m.bpmAt(x / barW));
    const lo = Math.min(...bpms);
    const hi = Math.max(...bpms);
    if (hi - lo < 1e-6) return null;
    const y = (b: number) => 15 - ((b - lo) / (hi - lo)) * 12;
    return xs.map((x, k) => `${k ? "L" : "M"}${x.toFixed(1)} ${y(bpms[k]).toFixed(1)}`).join(" ");
  }, [map, barW, width]);

  const edit = async (i: number | null) => {
    if (i === null) {
      const v = await askText(TEMPO.tempo, { title: TEMPO.tempoRuler, value: fmtBpm(data.bpm ?? 92) });
      const b = v === null ? null : parseBpm(v);
      if (b !== null) update((d) => void (d.bpm = b));
      return;
    }
    const p = points[i];
    const v = await askTextCheck(TEMPO.tempo, { title: TEMPO.tempoRuler, value: fmtBpm(p.bpm), check: TEMPO.ramp, checked: !!p.ramp });
    const b = v === null ? null : parseBpm(v.text);
    if (b === null || !v) return;
    update((d) => {
      const list = [...(d.tempos ?? [])];
      list[i] = { ...list[i], bpm: b, ...(v.checked ? { ramp: true } : {}) };
      if (!v.checked) delete list[i].ramp;
      d.tempos = cleanTempos(list);
    });
  };
  const remove = (i: number) => update((d) => {
    const list = (d.tempos ?? []).filter((_, k) => k !== i);
    if (list.length) d.tempos = list;
    else delete d.tempos;
  });
  const add = async (at: number) => {
    const bar = map.snap(at, grid) || at;
    if (bar <= 1e-6) return edit(null);
    const v = await askTextCheck(TEMPO.tempo, { title: TEMPO.tempoRuler, value: fmtBpm(map.bpmAt(bar)), check: TEMPO.ramp });
    const b = v === null ? null : parseBpm(v.text);
    if (b === null || !v) return;
    update((d) => void (d.tempos = cleanTempos([...(d.tempos ?? []), { bar, bpm: b, ...(v.checked ? { ramp: true } : {}) }])));
  };
  const toggleRamp = (i: number) => update((d) => {
    const list = [...(d.tempos ?? [])];
    list[i] = list[i].ramp ? { bar: list[i].bar, bpm: list[i].bpm } : { ...list[i], ramp: true };
    d.tempos = list;
  });
  const pointMenu = (e: React.MouseEvent, i: number | null) => {
    e.preventDefault();
    e.stopPropagation();
    openMenu(e, [
      { kind: "title", label: i === null ? `${TEMPO.tempoRuler} ${fmtBpm(data.bpm ?? 92)}` : `${TEMPO.tempoRuler} ${fmtBpm(points[i].bpm)}` },
      { label: TEMPO.edit, onClick: () => void edit(i) },
      ...(i === null ? [] : [
        { label: TEMPO.rampItem, checked: !!points[i].ramp, onClick: () => toggleRamp(i) },
        { label: TEMPO.remove, onClick: () => remove(i) },
      ]),
    ]);
  };

  return (
    <div className={`lane ruler tempo-ruler ${first ? "first" : ""}`}>
      <div className="hd" onContextMenu={(e) => openMenu(e, rulerItems())}>{hd}</div>
      <div
        className="tl num" style={{ width }} title={TEMPO.tempoHint} {...tl}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest(".tp")) return;
          void add(xOf(e, barW));
        }}
        onContextMenu={(e) => {
          const at = xOf(e, barW);
          openMenu(e, [{ label: TEMPO.add, onClick: () => void add(at) }, { kind: "sep" }, ...rulerItems()]);
        }}
      >
        {line && <svg className="tline" width={width} height={18} aria-hidden><path d={line} /></svg>}
        <span className="tp fixed" style={{ left: 0 }} onDoubleClick={() => void edit(null)} onContextMenu={(e) => pointMenu(e, null)} onPointerDown={(e) => e.stopPropagation()}>
          {fmtBpm(data.bpm ?? 92)}
        </span>
        {shownPts.map((p, i) => (
          <span
            key={i}
            className={`tp ${p.ramp ? "ramp" : ""} ${drag?.i === i ? "drag" : ""}`}
            style={{ left: p.bar * barW }}
            onDoubleClick={() => void edit(i)}
            onContextMenu={(e) => pointMenu(e, i)}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.button !== 0) return;
              if (e.altKey) return remove(i);
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ i, bar: p.bar, x0: e.clientX, moved: false });
            }}
            onPointerMove={(e) => {
              if (!drag || drag.i !== i) return;
              const moved = drag.moved || Math.abs(e.clientX - drag.x0) > 3;
              const raw = Math.max(1e-3, points[i].bar + (e.clientX - drag.x0) / barW);
              const bar = mouseHolds(e, "free") ? raw : map.snap(raw, grid) || raw;
              setDrag({ ...drag, bar: Math.max(grid > 0 && !mouseHolds(e, "free") ? Math.min(grid, 1) : 0.001, Math.min(shown, bar)), moved });
            }}
            onPointerUp={() => {
              if (drag?.moved && drag.i === i && Math.abs(drag.bar - points[i].bar) > 1e-9) {
                const bar = drag.bar;
                update((d) => {
                  const list = [...(d.tempos ?? [])];
                  list[i] = { ...list[i], bar };
                  d.tempos = cleanTempos(list);
                });
              }
              setDrag(null);
            }}
          >
            {p.ramp && <i className="rampmark" aria-hidden />}
            {fmtBpm(p.bpm)}
          </span>
        ))}
      </div>
    </div>
  );
}

export function MeterRuler({ map, data, barW, width, shown, update, openMenu, rulerItems, tl, hd, first }: Common) {
  const [drag, setDrag] = useState<{ i: number; bar: number; x0: number; moved: boolean } | null>(null);
  const list = data.meters ?? [];
  const hasZero = list[0]?.bar === 0;
  // Wat er getekend wordt: de maatsoort op maat 0 (ook als die er niet staat: 4/4) en de wisselingen.
  const shownPts: (MeterPoint & { i: number | null })[] = [
    ...(hasZero ? [] : [{ bar: 0, num: 4, den: 4, i: null }]),
    ...list.map((m, i) => ({ ...m, i, bar: drag && drag.i === i ? drag.bar : m.bar })),
  ];
  const set = (fn: (l: MeterPoint[]) => MeterPoint[]) => update((d) => {
    const next = cleanMeters(fn([...(d.meters ?? [])]));
    // Alleen 4/4 op maat 0 is hetzelfde als niets.
    const plain = next.filter((m) => !(m.bar === 0 && m.num === 4 && m.den === 4));
    if (plain.length) d.meters = next;
    else delete d.meters;
  });
  const ask = async (cur: { num: number; den: number }, message: string = TEMPO.meter, value = `${cur.num}/${cur.den}`): Promise<{ num: number; den: number } | null> => {
    const v = await askText(message, { title: TEMPO.meterRuler, value });
    if (v === null) return null;
    // Iets dat geen maatsoort is: nog eens vragen, met wat er mis was.
    return parseMeter(v) ?? ask(cur, TEMPO.meterBad, v);
  };
  const edit = async (i: number | null) => {
    const m = await ask(i === null ? map.meterAt(0) : list[i]);
    if (!m) return;
    if (i === null) set((l) => [{ bar: 0, ...m }, ...l]);
    else set((l) => l.map((x, k) => (k === i ? { ...x, ...m } : x)));
  };
  const add = async (at: number) => {
    const bar = Math.max(0, Math.round(at));
    const m = await ask(map.meterAt(bar));
    if (m) set((l) => [...l, { bar, ...m }]);
  };
  const remove = (i: number) => set((l) => l.filter((_, k) => k !== i));
  const pointMenu = (e: React.MouseEvent, i: number | null) => {
    e.preventDefault();
    e.stopPropagation();
    const m = i === null ? map.meterAt(0) : list[i];
    openMenu(e, [
      { kind: "title", label: `${TEMPO.meterRuler} ${m.num}/${m.den}` },
      { label: TEMPO.edit, onClick: () => void edit(i) },
      ...(i === null || list[i].bar === 0 ? [] : [{ label: TEMPO.remove, onClick: () => remove(i) }]),
    ]);
  };
  return (
    <div className={`lane ruler meter-ruler ${first ? "first" : ""}`}>
      <div className="hd" onContextMenu={(e) => openMenu(e, rulerItems())}>{hd}</div>
      <div
        className="tl num" style={{ width }} title={TEMPO.meterHint} {...tl}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest(".tp")) return;
          void add(xOf(e, barW));
        }}
        onContextMenu={(e) => {
          const at = xOf(e, barW);
          openMenu(e, [{ label: TEMPO.addMeter, onClick: () => void add(at) }, { kind: "sep" }, ...rulerItems()]);
        }}
      >
        {shownPts.map((p) => (
          <span
            key={p.i ?? "zero"}
            className={`tp ${p.bar === 0 ? "fixed" : ""} ${drag && drag.i === p.i ? "drag" : ""}`}
            style={{ left: p.bar * barW }}
            onDoubleClick={() => void edit(p.i)}
            onContextMenu={(e) => pointMenu(e, p.i)}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.button !== 0 || p.i === null || p.bar === 0) return;
              if (e.altKey) return remove(p.i);
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ i: p.i, bar: p.bar, x0: e.clientX, moved: false });
            }}
            onPointerMove={(e) => {
              if (!drag || drag.i !== p.i) return;
              const moved = drag.moved || Math.abs(e.clientX - drag.x0) > 3;
              const bar = Math.max(1, Math.min(shown, Math.round(list[drag.i].bar + (e.clientX - drag.x0) / barW)));
              if (bar !== drag.bar || moved !== drag.moved) setDrag({ ...drag, bar, moved });
            }}
            onPointerUp={() => {
              if (drag?.moved && drag.i === p.i && drag.bar !== list[drag.i].bar) {
                const { i, bar } = drag;
                set((l) => l.map((x, k) => (k === i ? { ...x, bar } : x)));
              }
              setDrag(null);
            }}
          >
            {p.num}/{p.den}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Rasterlijnen die de maatsoort volgen: per stuk met dezelfde maatsoort een eigen laag. */
export function meterGrid(map: TimeMap, barW: number, grid: number, shown: number): string | null {
  if (!map.meters.length || grid <= 0 || grid >= 1) return null;
  const pts = map.meters[0].bar === 0 ? map.meters : [{ bar: 0, num: 4, den: 4 }, ...map.meters];
  const layers: string[] = [];
  pts.forEach((m, k) => {
    const end = Math.min(shown, pts[k + 1]?.bar ?? shown);
    if (end <= m.bar) return;
    const sub = ((grid * 4) / ((m.num * 4) / m.den)) * barW;
    if (sub < 5) return;
    layers.push(`repeating-linear-gradient(90deg, rgba(255,255,255,.07) 0 1px, transparent 1px ${sub}px) ${m.bar * barW}px 0 / ${(end - m.bar) * barW}px 100% no-repeat`);
  });
  return layers.join(", ");
}

export type { TempoPoint };
