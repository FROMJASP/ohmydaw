"use client";

// De audio-editor (docs/audioeditor.md), zoals de Audio Track Editor van Logic en de Clip View van Ableton: dubbelklik op
// een region en hij staat groot onderin (of los, zelfde plek en wissel als de piano roll). Meer regions tegelijk (gekozen,
// of de leden van een groep met "samen bewerken") staan onder elkaar op één tijdas; hun aanslagen zijn samen één rij
// streepjes en een warp-marker verschuiven doet het in alle regions even ver (fasevast, audioEditor.ts).
//
// Alles op één canvas zo breed als het beeld (sticky in een scrollvlak), getekend buiten React: tijdens slepen tekent het
// venster zelf, pas bij loslaten gaat er één wijziging naar het project (één stap voor undo).

import { EscClose } from "./useEscClose";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Take } from "@/db/schema";
import type { StudioDict } from "@/i18n/studio";
import { AED } from "@/i18n/audioEditor";
import { QZ } from "@/i18n/quantize";
import { STRETCH, parseSemitones, pitchLabel, regionName } from "@/i18n/stretch";
import { PE } from "@/i18n/pitchEdit";
import { SPEC } from "@/i18n/spectral";
import { addMarker, fileAt, markerPlaces, moveMarker, nearest, qOf, removeMarker, snapQ, spanOf, spanQ, transientPlaces, withResult, type Row } from "@/lib/audioEditor";
import { hasMarkers } from "@/lib/audioQuantize";
import { setElastic, setPitch, type Region, type RegionTime } from "@/lib/regions";
import { knownTransients, onTransients, transientsOf } from "@/lib/transients";
import { transientsIn } from "@/lib/audioQuantize";
import { rangePeaks } from "@/lib/wavePeaks";
import { waveHeight, type WaveScale } from "@/lib/waveform";
import { onThemeChange, themeColor } from "@/lib/theme";
import { mouseHolds } from "@/lib/mouseMods";
import { ContextMenu, useContextMenu, type MenuItem } from "./ContextMenu";
import type { FloatBox } from "./DrumEditor";
import "./audioeditor.css";

export interface EditorRow extends Row {
  name: string;
  color: string;
}

/** Breedte van de namen links, hoogte van de liniaal. */
const LABEL = 96;
const RULER = 22;
const GRIDS: { label: string; q: number }[] = [
  { label: "1/4", q: 1 },
  { label: "1/8", q: 0.5 },
  { label: "1/16", q: 0.25 },
  { label: "1/32", q: 0.125 },
];
const KEY = "ohmydaw-audioeditor";
/** Hoe dicht (px) de muis bij een marker of aanslag moet zijn. */
const HIT = 5;

type Drag = { q: number; base: EditorRow[]; added: Map<string, Region> | null; to: number; moved: boolean; x: number };

export function AudioEditor({
  rows, rt, takeOf, s, float, onFloat, followRef, scale, sensitivity, onCommit, onApply, onQuantize, onPitch, onSpectrum, onClose,
}: {
  rows: EditorRow[];
  rt: RegionTime;
  takeOf(id: string): Take | undefined;
  s: StudioDict;
  float: FloatBox | null;
  onFloat(box: FloatBox | null): void;
  followRef: React.MutableRefObject<((bar: number | null) => void) | null>;
  scale: WaveScale;
  /** Welke aanslagen meedoen (0 tot 100, zoals bij kwantiseren). */
  sensitivity: number;
  /** Eén wijziging van de markers (na loslaten): per region-id de nieuwe region. */
  onCommit(res: Map<string, Region>, label: string): void;
  /** Iets op alle regions tegelijk (Follow tempo, algoritme, transponeren, gain). */
  onApply(fn: (r: Region) => Region, label: string): void;
  onQuantize(): void;
  onPitch?(): void;
  onSpectrum?(): void;
  onClose(): void;
}) {
  const winRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const menu = useContextMenu();
  const [grid, setGrid] = useState<number>(() => {
    try {
      return Number(JSON.parse(localStorage.getItem(KEY) ?? "{}").grid) || 0.25;
    } catch {
      return 0.25;
    }
  });
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify({ grid }));
  }, [grid]);
  const [q0, q1] = spanOf(rows, rt);
  const span = Math.max(0.25, q1 - q0);
  const [ppq, setPpq] = useState<number | null>(null);
  const [selQ, setSelQ] = useState<number | null>(null);
  const [, setTick] = useState(0);

  // Live waarden voor het tekenen buiten React.
  const live = useRef({ rows, rt, ppq: ppq ?? 60, q0, grid, scale, sensitivity, selQ, drag: null as Drag | null, hover: null as number | null });
  useLayoutEffect(() => {
    live.current = { ...live.current, rows, rt, ppq: ppq ?? live.current.ppq, q0, grid, scale, sensitivity, selQ };
  });

  // Aanslagen per take (de motor; in de browser geen) en golfvormen per region.
  const takeIds = [...new Set(rows.map((r) => r.region.takeId))].join(",");
  useEffect(() => {
    for (const id of takeIds.split(",")) if (id) void transientsOf(id);
    return onTransients(() => setTick((t) => t + 1));
  }, [takeIds]);
  const peaks = useRef(new Map<string, { key: string; lanes: Float32Array[] | null }>());
  const onsetsOf = (r: Region) => {
    const tr = knownTransients(r.takeId);
    return tr ? transientsIn(tr, r.offset, r.offset + r.length, live.current.sensitivity) : [];
  };

  // ------------------------------------------------------------ tekenen
  const draw = () => {
    const cv = cvRef.current;
    const body = bodyRef.current;
    if (!cv || !body) return;
    const L = live.current;
    const showRows = L.drag ? withResult(L.drag.base, moveMarker(L.drag.base, L.rt, L.drag.q, L.drag.to)) : L.rows;
    const W = body.clientWidth;
    const H = body.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
    }
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Voor tests en het scherm: waar de tijdas begint en hoe breed een kwartnoot is.
    cv.dataset.q0 = String(L.q0);
    cv.dataset.ppq = String(L.ppq);
    const sx = body.scrollLeft;
    const X = (q: number) => LABEL + (q - L.q0) * L.ppq - sx;
    const Q = (x: number) => L.q0 + (x - LABEL + sx) / L.ppq;
    const n = showRows.length;
    const rowH = n ? (H - RULER) / n : 0;
    g.fillStyle = themeColor("--bg11");
    g.fillRect(0, 0, W, H);
    // Raster: maten, tellen en de stap van het raster.
    const qa = Q(LABEL);
    const qb = Q(W);
    const map = L.rt.map;
    const step = L.ppq * L.grid >= 6 ? L.grid : L.ppq >= 6 ? 1 : 4;
    for (let q = Math.floor(qa / step) * step; q <= qb; q += step) {
      const x = Math.round(X(q)) + 0.5;
      const bar = map.barOfQ(q);
      const isBar = Math.abs(bar - Math.round(bar)) < 1e-6;
      const isBeat = Math.abs(q - Math.round(q)) < 1e-6;
      g.strokeStyle = themeColor(isBar ? "--grid-bar" : isBeat ? "--grid-beat" : "--grid-off", themeColor("--ln12"));
      g.beginPath();
      g.moveTo(x, RULER);
      g.lineTo(x, H);
      g.stroke();
    }
    // Liniaal met maatnummers.
    g.fillStyle = themeColor("--bg15");
    g.fillRect(0, 0, W, RULER);
    g.font = "10px system-ui, sans-serif";
    g.fillStyle = themeColor("--tx71");
    for (let b = Math.max(0, Math.floor(map.barOfQ(qa))); map.qAt(b) <= qb; b++) {
      const x = X(map.qAt(b));
      if (x < LABEL - 1) continue;
      g.fillRect(Math.round(x), RULER - 8, 1, 8);
      g.fillText(String(b + 1), x + 3, 11);
    }
    // De aanslagen van alle regions samen, als streepjes onderin de liniaal.
    const trans = transientPlaces(showRows, L.rt, onsetsOf);
    g.fillStyle = themeColor("--tx54");
    for (const q of trans) {
      const x = X(q);
      if (x >= LABEL && x <= W) g.fillRect(Math.round(x), RULER - 5, 1, 5);
    }
    // Per region: vlak, golfvorm, eigen aanslagen, markers.
    const hl = themeColor("--hl", themeColor("--green64"));
    showRows.forEach((row, i) => {
      const r = row.region;
      const y0 = RULER + i * rowH;
      const [ra, rb] = spanQ(L.rt, r);
      const xa = Math.max(LABEL, X(ra));
      const xb = Math.min(W, X(rb));
      if (i) {
        g.fillStyle = themeColor("--ln7");
        g.fillRect(0, Math.round(y0), W, 1);
      }
      if (xb > xa) {
        g.fillStyle = themeColor("--bg15");
        g.fillRect(xa, y0 + 1, xb - xa, rowH - 1);
        const p = peaks.current.get(r.id)?.lanes;
        if (p?.length) {
          const len = p[0].length;
          const mid = y0 + rowH / 2;
          const half = rowH / 2 - 3;
          g.fillStyle = row.color;
          g.globalAlpha = r.mute ? 0.35 : 0.85;
          let fPrev = fileAt(L.rt, r, Q(Math.floor(xa)));
          for (let x = Math.floor(xa); x < xb; x++) {
            const fNext = fileAt(L.rt, r, Q(x + 1));
            const ia = Math.max(0, Math.floor(((Math.min(fPrev, fNext) - r.offset) / r.length) * len));
            const ib = Math.min(len, Math.max(ia + 1, Math.ceil(((Math.max(fPrev, fNext) - r.offset) / r.length) * len)));
            let v = 0;
            for (const lane of p) for (let k = ia; k < ib; k++) if (lane[k] > v) v = lane[k];
            const h = Math.max(0.5, waveHeight(v, L.scale) * half);
            g.fillRect(x, mid - h, 1, h * 2);
            fPrev = fNext;
          }
          g.globalAlpha = 1;
        }
        // De eigen aanslagen van deze region, klein bovenin.
        g.fillStyle = themeColor("--tx54");
        for (const f of onsetsOf(r)) {
          const x = X(qOf(L.rt, r, f));
          if (x >= xa && x <= xb) g.fillRect(Math.round(x), y0 + 1, 1, 6);
        }
      }
      // Markers van deze region.
      const m = r.elastic?.markers ?? [];
      for (const [f] of m) {
        if (f <= r.offset + 0.004 || f >= r.offset + r.length - 0.004) continue;
        const x = Math.round(X(qOf(L.rt, r, f))) + 0.5;
        if (x < LABEL || x > W) continue;
        g.strokeStyle = hl;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, y0 + 1);
        g.lineTo(x, y0 + rowH);
        g.stroke();
        g.lineWidth = 1;
      }
      // Naam links.
      g.fillStyle = themeColor("--bg19");
      g.fillRect(0, y0 + 1, LABEL, rowH - 1);
      g.fillStyle = row.color;
      g.fillRect(0, y0 + 1, 3, rowH - 1);
      g.fillStyle = themeColor("--tx89");
      g.fillText(row.name.slice(0, 16), 8, y0 + 14);
      const take = takeOf(r.takeId);
      if (take && rowH > 30) {
        g.fillStyle = themeColor("--tx71");
        g.fillText(regionName(take.name, r).slice(0, 16), 8, y0 + 27);
      }
    });
    // Grepen van de markers (alle regions samen) in de liniaal; de gekozen en die je sleept voller.
    const places = markerPlaces(showRows, L.rt);
    for (const q of places) {
      const x = Math.round(X(q)) + 0.5;
      if (x < LABEL || x > W) continue;
      const on = (L.drag && Math.abs(q - L.drag.to) < 1e-6) || (L.selQ !== null && Math.abs(q - L.selQ) < 1e-6) || (L.hover !== null && Math.abs(q - L.hover) < 1e-6);
      g.fillStyle = hl;
      g.globalAlpha = on ? 1 : 0.8;
      g.beginPath();
      g.moveTo(x - (on ? 6 : 5), 2);
      g.lineTo(x + (on ? 6 : 5), 2);
      g.lineTo(x, RULER - 2);
      g.closePath();
      g.fill();
      g.globalAlpha = 1;
    }
    // Tijdens slepen: waar hij vandaan kwam (gestippeld) en hoeveel (ms).
    if (L.drag?.moved) {
      const x0 = Math.round(X(L.drag.q)) + 0.5;
      g.setLineDash([3, 3]);
      g.strokeStyle = themeColor("--tx54");
      g.beginPath();
      g.moveTo(x0, RULER);
      g.lineTo(x0, H);
      g.stroke();
      g.setLineDash([]);
      const ms = (map.secOfQ(L.drag.to) - map.secOfQ(L.drag.q)) * 1000;
      const label = `${ms >= 0 ? "+" : ""}${ms.toFixed(1)} ms`;
      const x = X(L.drag.to);
      const w = g.measureText(label).width + 8;
      g.fillStyle = themeColor("--bg7");
      g.fillRect(x + 8, RULER + 4, w, 16);
      g.fillStyle = themeColor("--tx89");
      g.fillText(label, x + 12, RULER + 15);
    }
  };
  const drawRef = useRef(draw);
  useLayoutEffect(() => {
    drawRef.current = draw;
  });

  const peakKey = rows.map(({ region: r }) => `${r.takeId}:${r.offset}:${r.length}`).join("|");
  useEffect(() => {
    for (const { region: r } of rows) {
      const key = `${r.takeId}:${r.offset}:${r.length}`;
      if (peaks.current.get(r.id)?.key === key) continue;
      const take = takeOf(r.takeId);
      peaks.current.set(r.id, { key, lanes: null });
      if (!take) continue;
      const n = Math.max(400, Math.min(24000, Math.ceil(r.length * 1000)));
      void rangePeaks(take, r.offset, r.offset + r.length, n).then((lanes) => {
        if (peaks.current.get(r.id)?.key !== key) return;
        peaks.current.set(r.id, { key, lanes });
        drawRef.current();
      }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peakKey]);


  // Inpassen bij openen (en bij een ander aantal regions of breedte zolang er niet gezoomd is).
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || ppq !== null) return;
    setPpq(Math.max(4, (body.clientWidth - LABEL - 24) / span));
  }, [ppq, span]);
  useEffect(() => {
    drawRef.current();
  });
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const ro = new ResizeObserver(() => drawRef.current());
    ro.observe(body);
    const off = onThemeChange(() => drawRef.current());
    return () => {
      ro.disconnect();
      off();
    };
  }, []);
  // Zoomen met Ctrl/Cmd + wiel rond de muis (eigen listener: niet passief).
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const L = live.current;
      const x = e.clientX - body.getBoundingClientRect().left;
      const q = L.q0 + (x - LABEL + body.scrollLeft) / L.ppq;
      const next = Math.max(4, Math.min(4000, L.ppq * Math.exp(-e.deltaY * 0.0025)));
      live.current.ppq = next;
      setPpq(next);
      requestAnimationFrame(() => {
        body.scrollLeft = Math.max(0, (q - L.q0) * next + LABEL - x);
        drawRef.current();
      });
    };
    body.addEventListener("wheel", wheel, { passive: false });
    return () => body.removeEventListener("wheel", wheel);
  }, []);

  // De playhead van het stuk (in maten, null is gestopt).
  useEffect(() => {
    followRef.current = (bar) => {
      const el = headRef.current;
      const body = bodyRef.current;
      if (!el || !body) return;
      if (bar === null) return void (el.style.display = "none");
      const L = live.current;
      const x = LABEL + (L.rt.map.qAt(bar) - L.q0) * L.ppq - body.scrollLeft;
      el.style.display = x < LABEL || x > body.clientWidth ? "none" : "block";
      el.style.transform = `translateX(${x + body.scrollLeft}px)`;
    };
    return () => {
      followRef.current = null;
    };
  }, [followRef]);

  // ------------------------------------------------------------ muis
  const qAtX = (clientX: number) => {
    const body = bodyRef.current!;
    const L = live.current;
    return L.q0 + (clientX - body.getBoundingClientRect().left - LABEL + body.scrollLeft) / L.ppq;
  };
  const hitMarker = (q: number) => nearest(markerPlaces(live.current.rows, rt), q, HIT / live.current.ppq);
  const hitTransient = (q: number) => nearest(transientPlaces(live.current.rows, rt, onsetsOf), q, HIT / live.current.ppq);
  const setHover = (kind: string) => {
    if (cvRef.current && cvRef.current.dataset.hover !== kind) cvRef.current.dataset.hover = kind;
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    if (x < LABEL) return;
    e.currentTarget.focus();
    const q = qAtX(e.clientX);
    const m = hitMarker(q);
    if (m !== null) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setSelQ(m);
      live.current.drag = { q: m, base: rows, added: null, to: m, moved: false, x: e.clientX };
      setHover("drag");
      return;
    }
    // Op een aanslag: een marker erbij en meteen slepen (Flex in Logic).
    const t = hitTransient(q);
    if (t !== null) {
      const added = addMarker(rows, rt, t);
      if (!added.size) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const base = withResult(rows, added);
      const at = markerPlaces(base, rt).find((p) => Math.abs(p - t) < 1e-9) ?? t;
      setSelQ(at);
      live.current.drag = { q: at, base, added, to: at, moved: false, x: e.clientX };
      setHover("drag");
      drawRef.current();
      return;
    }
    setSelQ(null);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = live.current.drag;
    if (!d) {
      const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
      if (x < LABEL) return setHover("");
      const q = qAtX(e.clientX);
      const m = hitMarker(q);
      const was = live.current.hover;
      live.current.hover = m;
      setHover(m !== null ? "marker" : hitTransient(q) !== null ? "transient" : "");
      if (was !== m) drawRef.current();
      return;
    }
    if (!d.moved && Math.abs(e.clientX - d.x) < 3) return;
    d.moved = true;
    const q = qAtX(e.clientX);
    d.to = mouseHolds(e, "free") ? q : snapQ(q, live.current.grid);
    // Waar hij echt landt (begrensd door de buren).
    const res = moveMarker(d.base, rt, d.q, d.to);
    const after = markerPlaces(withResult(d.base, res), rt);
    d.to = nearest(after, d.to, Infinity) ?? d.q;
    drawRef.current();
  };
  const up = () => {
    const d = live.current.drag;
    live.current.drag = null;
    setHover("");
    if (!d) return;
    if (d.moved && Math.abs(d.to - d.q) > 1e-9) {
      const res = new Map([...(d.added ?? []), ...moveMarker(d.base, rt, d.q, d.to)]);
      setSelQ(d.to);
      onCommit(res, AED.moveMarker);
    } else if (d.added) onCommit(d.added, AED.addMarker);
    drawRef.current();
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    if (x < LABEL) return;
    const q = qAtX(e.clientX);
    const m = hitMarker(q);
    if (m !== null) return remove(m);
    // Een nieuwe marker: op de aanslag als die vlakbij ligt, anders precies hier.
    const t = nearest(transientPlaces(rows, rt, onsetsOf), q, (HIT * 2) / (ppq ?? 60));
    const res = addMarker(rows, rt, t ?? q);
    if (res.size) {
      setSelQ(t ?? q);
      onCommit(res, AED.addMarker);
    }
  };
  const remove = (q: number) => {
    const res = removeMarker(rows, rt, q);
    if (res.size) onCommit(res, AED.removeMarker);
    setSelQ(null);
  };
  const anyMarkers = rows.some((r) => hasMarkers(r.region));
  const ctxMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const q = qAtX(e.clientX);
    const m = hitMarker(q);
    const items: MenuItem[] = [];
    if (m !== null) items.push({ label: AED.removeMarker, onClick: () => remove(m) });
    else items.push({ label: AED.addMarker, onClick: () => {
      const res = addMarker(rows, rt, hitTransient(q) ?? q);
      if (res.size) onCommit(res, AED.addMarker);
    } });
    items.push({ kind: "sep" }, { label: QZ.menu, onClick: onQuantize }, { label: QZ.clear, disabled: !anyMarkers, onClick: clearAll });
    menu.open(e, items);
  };
  const clearAll = () => onApply((r) => {
    if (!r.elastic?.markers) return r;
    const el = { ...r.elastic };
    delete el.markers;
    return { ...r, elastic: el };
  }, QZ.clear);
  const key = (e: React.KeyboardEvent) => {
    if ((e.key === "Delete" || e.key === "Backspace") && selQ !== null) {
      e.preventDefault();
      e.stopPropagation();
      remove(selQ);
    } else if (e.key === "Escape" && live.current.drag) {
      e.preventDefault();
      e.stopPropagation();
      live.current.drag = null;
      drawRef.current();
    }
  };

  // ------------------------------------------------------------ los venster (zoals de piano roll)
  const mv = useRef<{ x: number; y: number; box: FloatBox } | null>(null);
  const clampBox = useCallback((b: FloatBox): FloatBox => ({
    w: Math.max(520, Math.min(window.innerWidth, b.w)),
    h: Math.max(220, Math.min(window.innerHeight, b.h)),
    x: Math.max(0, Math.min(window.innerWidth - 120, b.x)),
    y: Math.max(0, Math.min(window.innerHeight - 40, b.y)),
  }), []);
  const keepSize = () => {
    const el = winRef.current;
    if (!float || !el) return;
    if (Math.abs(el.offsetWidth - float.w) > 2 || Math.abs(el.offsetHeight - float.h) > 2) onFloat(clampBox({ ...float, w: el.offsetWidth, h: el.offsetHeight }));
  };
  const popOut = () => {
    const w = Math.min(window.innerWidth - 40, 1060);
    onFloat(clampBox({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.18), w, h: 420 }));
  };

  // ------------------------------------------------------------ kop
  const first = rows[0].region;
  const same = <T,>(f: (r: Region) => T) => rows.every((x) => f(x.region) === f(first));
  const elastic = rows.every((x) => !!x.region.elastic);
  const mode = same((r) => r.elastic?.mode ?? "poly") ? (first.elastic?.mode ?? "poly") : null;
  const pitch = same((r) => r.pitch ?? 0) ? (first.pitch ?? 0) : null;
  const gain = same((r) => r.gainDb ?? 0) ? (first.gainDb ?? 0) : null;
  const field = (shown: string, apply: (text: string) => void, title: string, cls: string) => (
    <input
      key={shown}
      className={`aedin ${cls}`}
      defaultValue={shown}
      title={title}
      data-noemoji
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          (e.target as HTMLInputElement).value = shown;
          (e.target as HTMLInputElement).blur();
        }
      }}
      onBlur={(e) => {
        if (e.target.value.trim() !== shown) apply(e.target.value);
      }}
    />
  );

  return (
    <div
      ref={winRef}
      className={`drumed aed ${float ? "float" : ""}`}
      style={float ? { left: float.x, top: float.y, width: float.w, height: float.h } : undefined}
      onPointerUp={keepSize}
    >
      {/* Los zwevend sluit Esc het venster; een lopende sleep breekt eerst af. */}
      {float && <EscClose onClose={() => (live.current.drag ? ((live.current.drag = null), drawRef.current()) : onClose())} />}
      <div
        className="dh"
        onPointerDown={(e) => {
          if (!float || e.button !== 0 || (e.target as HTMLElement).closest("button,select,input,label,.osel")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          mv.current = { x: e.clientX, y: e.clientY, box: float };
        }}
        onPointerMove={(e) => {
          const m = mv.current;
          if (!m || !winRef.current) return;
          winRef.current.style.left = `${m.box.x + e.clientX - m.x}px`;
          winRef.current.style.top = `${m.box.y + e.clientY - m.y}px`;
        }}
        onPointerUp={(e) => {
          const m = mv.current;
          mv.current = null;
          if (m) onFloat(clampBox({ ...m.box, x: m.box.x + e.clientX - m.x, y: m.box.y + e.clientY - m.y }));
        }}
      >
        <span className="ttl">{rows.length > 1 ? AED.title : rows[0].name}</span>
        {rows.length > 1 && <span className="aedcount">{AED.regions(rows.length)}</span>}
        <span className="sep" />
        <span className="seg aedgrid" title={s.gridWord}>
          {GRIDS.map((x) => (
            <button key={x.label} className={`b dark ${grid === x.q ? "on" : ""}`} onClick={() => setGrid(x.q)}>{x.label}</button>
          ))}
        </span>
        <button className="b dark aedq" title={QZ.menu} onClick={onQuantize}>Q</button>
        <button className="b dark aedclear" title={QZ.clear} disabled={!anyMarkers} onClick={clearAll}>
          <svg width="13" height="11" viewBox="0 0 13 11" aria-hidden><path d="M1 1h6L4 5.5z" fill="currentColor" /><path d="M4 5.5V10M8 4l4 4M12 4l-4 4" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
        </button>
        <span className="sep" />
        <button className={`b dark aedfollow ${elastic ? "on" : ""}`} aria-pressed={elastic} onClick={() => onApply((r) => setElastic(r, !elastic, rt), STRETCH.elastic)}>{STRETCH.elastic}</button>
        <span className="seg aedmode" title={STRETCH.mode}>
          {(["poly", "rhythmic"] as const).map((m) => (
            <button key={m} className={`b dark ${elastic && mode === m ? "on" : ""}`} disabled={!elastic} onClick={() => onApply((r) => {
              if (!r.elastic) return r;
              const el = { ...r.elastic };
              if (m === "rhythmic") el.mode = "rhythmic";
              else delete el.mode;
              return { ...r, elastic: el };
            }, STRETCH.mode)}>{m === "poly" ? STRETCH.poly : STRETCH.rhythmic}</button>
          ))}
        </span>
        <label className="aedlab">
          {STRETCH.transpose}
          {field(pitch === null ? "" : pitchLabel(pitch), (t) => {
            const n = parseSemitones(t);
            if (n !== null && Number.isFinite(n)) onApply((r) => setPitch(r, n), STRETCH.transpose);
          }, STRETCH.transposeAsk, "aedpitch")}
        </label>
        <label className="aedlab">
          {AED.gain}
          {field(gain === null ? "" : `${Math.round(gain * 10) / 10}`, (t) => {
            const n = Number(t.replace(",", ".").replace(/db$/i, "").trim());
            if (!Number.isFinite(n)) return;
            const db = Math.max(-48, Math.min(24, n));
            onApply((r) => {
              const { gainDb: _old, ...rest } = r;
              void _old;
              return db ? { ...rest, gainDb: db } : rest;
            }, AED.gain);
          }, "dB", "aedgain")}
        </label>
        {(onPitch || onSpectrum) && <span className="sep" />}
        {onPitch && <button className="b dark aedpe" onClick={onPitch}>{PE.title}</button>}
        {onSpectrum && <button className="b dark aedspec" onClick={onSpectrum}>{SPEC.title}</button>}
        <span className="sp" />
        <button className="b dark" title={float ? s.dockBottom : s.popOut} onClick={() => (float ? onFloat(null) : popOut())}>{float ? "▁" : "⧉"}</button>
        <button className="b dark" title={s.close} onClick={onClose}>×</button>
      </div>
      <div className="aedbody" ref={bodyRef} onScroll={() => drawRef.current()}>
        <canvas
          ref={cvRef}
          className="aedcv"
          tabIndex={0}
          title={AED.hint}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={() => {
            if (live.current.hover !== null && !live.current.drag) {
              live.current.hover = null;
              drawRef.current();
            }
          }}
          onDoubleClick={dbl}
          onContextMenu={ctxMenu}
          onKeyDown={key}
        />
        <div className="aedspace" style={{ width: LABEL + span * (ppq ?? 60) + 40 }} />
        <div className="aedhead" ref={headRef} />
      </div>
      <ContextMenu menu={menu.menu} onClose={menu.close} />
    </div>
  );
}
