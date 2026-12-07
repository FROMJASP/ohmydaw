"use client";

// De EQ met acht banden (src/lib/eq.ts, docs/eq.md): een grafiek met de curve, de punten van de banden en het spectrum
// van het spoor uit de motor (scope.ts), daaronder per band soort, frequentie, gain, Q en helling. Tekenen gaat buiten
// React om (canvas per beeld); automation op frequentie en gain beweegt de punten mee en slepen schrijft mee.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Effect } from "@/lib/effects";
import { EQ_FREQ, EQ_GAIN, EQ_Q, EQ_SLOPES, EQ_TYPES, bandResponseDb, eqBands, eqResponseDb, type EqType } from "@/lib/eq";
import { autoId, subscribe, touchEnd, touchMove, touchStart } from "@/lib/autoLive";
import { fxKey } from "@/lib/automation";
import { watchScope } from "@/lib/scope";
import { logCurve, stereoPower } from "@/lib/spectrum";
import { Select } from "./Select";
import { EQ } from "@/i18n/eq";
import "./eq.css";

/** Kleur per band: geen oranje (dat is voor waarschuwingen). */
export const BAND_COLORS = ["#ff5c6c", "#f2d24b", "#4cc38a", "#2fb7c4", "#4c8dff", "#8a7bff", "#c768e8", "#ff74b1"];
const H = 210;
/** Het bereik van de gain-as (de punten en de curve), in dB. */
const RANGE = 18;
/** Het spectrum: 0 dBFS bovenaan, -90 onderaan. */
const SPEC_FLOOR = -90;
const LOG_SPAN = Math.log(EQ_FREQ.max / EQ_FREQ.min);

const k = (n: number, what: string) => `b${n}${what}`;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const hasGain = (t: EqType) => t === "bell" || t === "lowShelf" || t === "highShelf";
const isCut = (t: EqType) => t === "lowCut" || t === "highCut";
export const fmtHz = (f: number) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 1 : 2)} k` : `${Math.round(f)}`);
const fmtDb = (g: number) => `${g > 0 ? "+" : ""}${g.toFixed(1)}`;
const fmtQ = (q: number) => q.toFixed(2);

export function EqEditor({ effect, disabled, auto, onChange }: {
  effect: Effect;
  disabled: boolean;
  /** Van wie de lijnen zijn (spoor-id of `__master`): punten volgen ze en het spectrum komt van daar. */
  auto?: string;
  onChange(e: Effect): void;
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState(() => Math.max(1, eqBands(effect.params).findIndex((b) => b.on && hasGain(b.type)) + 1));
  // Buiten React om: het effect en de gekozen band van nu (na elke render gezet), wat de automation laat zien (boven
  // de eigen waarden), getallen om bij te werken, het spectrum, het tekenen.
  const eff = useRef(effect);
  const selRef = useRef(sel);
  const live = useRef<Record<string, number>>({});
  const texts = useRef<Record<string, HTMLElement | null>>({});
  const spec = useRef<Float64Array | null>(null);
  const dirty = useRef(false);
  const raf = useRef(0);

  const params = () => ({ ...eff.current.params, ...live.current });

  const draw = () => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth;
    if (c.width !== Math.round(W * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(c);
    const col = (v: string, d: string) => css.getPropertyValue(v).trim() || d;
    const p = params();
    const x = (f: number) => (W * Math.log(f / EQ_FREQ.min)) / LOG_SPAN;
    const y = (db: number) => H / 2 - (db * (H / 2 - 10)) / RANGE;
    g.clearRect(0, 0, W, H);
    // Raster.
    g.lineWidth = 1;
    g.strokeStyle = col("--eq-grid", "rgba(255,255,255,.08)");
    g.fillStyle = col("--eq-label", "rgba(255,255,255,.35)");
    g.font = "10px system-ui, sans-serif";
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const xx = Math.round(x(f)) + 0.5;
      g.beginPath();
      g.moveTo(xx, 0);
      g.lineTo(xx, H);
      g.stroke();
      g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, xx + 3, H - 4);
    }
    for (let db = -RANGE + 6; db < RANGE; db += 6) {
      const yy = Math.round(y(db)) + 0.5;
      g.strokeStyle = db === 0 ? col("--eq-zero", "rgba(255,255,255,.2)") : col("--eq-grid", "rgba(255,255,255,.08)");
      g.beginPath();
      g.moveTo(0, yy);
      g.lineTo(W, yy);
      g.stroke();
      if (db) g.fillText(`${db > 0 ? "+" : ""}${db}`, W - 22, yy - 3);
    }
    // Spectrum.
    const s = spec.current;
    if (s && s.length > 1) {
      g.beginPath();
      g.moveTo(0, H);
      for (let i = 0; i < s.length; i++) g.lineTo((i / (s.length - 1)) * W, clamp((s[i] / SPEC_FLOOR) * H, 0, H));
      g.lineTo(W, H);
      g.closePath();
      g.fillStyle = col("--eq-spec", "rgba(140,170,255,.16)");
      g.fill();
    }
    // De gekozen band, gevuld.
    const bands = eqBands(p);
    const step = 2;
    const sb = bands[selRef.current - 1];
    if (sb?.on) {
      g.beginPath();
      g.moveTo(0, y(0));
      for (let px = 0; px <= W; px += step) g.lineTo(px, clamp(y(bandResponseDb(p, selRef.current, EQ_FREQ.min * Math.exp((px / W) * LOG_SPAN))), -2, H + 2));
      g.lineTo(W, y(0));
      g.closePath();
      g.fillStyle = `${BAND_COLORS[selRef.current - 1]}33`;
      g.fill();
    }
    // De hele curve.
    g.beginPath();
    for (let px = 0; px <= W; px += step) {
      const yy = clamp(y(eqResponseDb(p, EQ_FREQ.min * Math.exp((px / W) * LOG_SPAN))), -2, H + 2);
      if (px) g.lineTo(px, yy);
      else g.moveTo(px, yy);
    }
    g.strokeStyle = col("--eq-curve", "#e8ecf4");
    g.lineWidth = 2;
    g.stroke();
    // Punten.
    bands.forEach((b, i) => {
      if (!b.on) return;
      const [hx, hy] = handleAt(p, i + 1, W);
      g.beginPath();
      g.arc(hx, hy, i + 1 === selRef.current ? 8 : 7, 0, Math.PI * 2);
      g.fillStyle = BAND_COLORS[i];
      g.fill();
      if (i + 1 === selRef.current) {
        g.strokeStyle = "#fff";
        g.lineWidth = 1.5;
        g.stroke();
      }
      g.fillStyle = "#111";
      g.font = "bold 10px system-ui, sans-serif";
      g.textAlign = "center";
      g.fillText(String(i + 1), hx, hy + 3.5);
      g.textAlign = "start";
      g.font = "10px system-ui, sans-serif";
    });
    // Getallen die de automation laat zien.
    for (const [key, el] of Object.entries(texts.current)) {
      if (!el || !(key in live.current)) continue;
      const v = live.current[key];
      el.textContent = key.endsWith("freq") ? fmtHz(v) : fmtDb(v);
    }
  };
  const later = () => {
    if (dirty.current) return;
    dirty.current = true;
    raf.current = requestAnimationFrame(() => {
      dirty.current = false;
      draw();
    });
  };
  // De eerste tekening pas na het eerste beeld: het venster staat er dan meteen (5-12-2026, openen met 150 sporen).
  const drawn = useRef(false);
  useLayoutEffect(() => {
    eff.current = effect;
    selRef.current = sel;
    if (drawn.current) return void draw();
    drawn.current = true;
    const id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  });
  // Lijnen op frequentie en gain: de punten volgen ze.
  useEffect(() => {
    if (!auto) return;
    const offs = Array.from({ length: 8 }, (_, i) =>
      ["freq", "gain"].map((w) => {
        const key = k(i + 1, w);
        return subscribe(autoId(auto, fxKey(effect.id, key)), (v) => {
          if (v === null) delete live.current[key];
          else live.current[key] = v;
          later();
        });
      }),
    ).flat();
    return () => {
      offs.forEach((off) => off());
      live.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, effect.id]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const ro = new ResizeObserver(later);
    ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Het spectrum van wat dit spoor laat horen; zonder nieuw geluid zakt het weg.
  useEffect(() => {
    if (!auto) return;
    return watchScope(auto, (f) => {
      const W = cv.current?.clientWidth ?? 600;
      const pts = Math.max(32, Math.round(W / 2));
      const old = spec.current && spec.current.length === pts ? spec.current : null;
      if (!f) {
        if (!old) return;
        let any = false;
        for (let i = 0; i < pts; i++) {
          old[i] = Math.max(SPEC_FLOOR, old[i] - 4);
          any ||= old[i] > SPEC_FLOOR;
        }
        if (!any) spec.current = null;
      } else {
        const now = logCurve(stereoPower(f.l, f.r), f.sr, pts, EQ_FREQ.min, EQ_FREQ.max, 1 / 6);
        if (old) for (let i = 0; i < pts; i++) now[i] = Math.max(now[i], old[i] - 2.5);
        spec.current = now;
      }
      later();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  // Aanraken van frequentie en gain (automation schrijft mee in Touch, Latch en Write).
  const autoOf = (key: string) => (auto && /freq$|gain$/.test(key) ? autoId(auto, fxKey(eff.current.id, key)) : null);
  const grab = (keys: string[]) => {
    for (const key of keys) {
      const id = autoOf(key);
      if (id) touchStart(id, params()[key] ?? 0);
    }
  };
  const release = (keys: string[]) => {
    for (const key of keys) {
      const id = autoOf(key);
      if (id) touchEnd(id);
    }
  };
  // Waarden zetten: volgt een lijn dit en schrijft de automation, dan alleen tonen; anders het effect zelf.
  const set = (vals: Record<string, number>) => {
    const own: Record<string, number> = {};
    for (const [key, v] of Object.entries(vals)) {
      const id = autoOf(key);
      if (id && touchMove(id, v)) live.current[key] = v;
      else own[key] = v;
    }
    if (Object.keys(own).length) onChange({ ...eff.current, params: { ...eff.current.params, ...own } });
    later();
  };

  const bandAt = (mx: number, my: number): number => {
    const c = cv.current!;
    const p = params();
    let best = 0;
    let dist = 13;
    eqBands(p).forEach((b, i) => {
      if (!b.on) return;
      const [hx, hy] = handleAt(p, i + 1, c.clientWidth);
      const d = Math.hypot(hx - mx, hy - my);
      if (d < dist) {
        dist = d;
        best = i + 1;
      }
    });
    return best;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || e.button !== 0) return;
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    const n = bandAt(e.clientX - r.left, e.clientY - r.top);
    if (!n) return;
    setSel(n);
    selRef.current = n;
    c.setPointerCapture(e.pointerId);
    const b = eqBands(params())[n - 1];
    const keys = [k(n, "freq"), ...(hasGain(b.type) ? [k(n, "gain")] : [])];
    grab(keys);
    const start = { x: e.clientX, y: e.clientY, f: b.freq, g: b.gain };
    const move = (ev: PointerEvent) => {
      const fine = ev.shiftKey ? 0.2 : 1;
      const W = c.clientWidth;
      const f = clamp(start.f * Math.exp(((ev.clientX - start.x) * fine * LOG_SPAN) / W), EQ_FREQ.min, EQ_FREQ.max);
      const vals: Record<string, number> = { [k(n, "freq")]: Math.round(f * 10) / 10 };
      if (hasGain(b.type)) {
        const gv = start.g - ((ev.clientY - start.y) * fine * RANGE) / (H / 2 - 10);
        vals[k(n, "gain")] = Math.round(clamp(gv, EQ_GAIN.min, EQ_GAIN.max) * 10) / 10;
      }
      set(vals);
    };
    const up = () => {
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", up);
      c.removeEventListener("pointercancel", up);
      release(keys);
    };
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
  };

  const onDouble = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const n = bandAt(mx, my);
    if (n) {
      set({ [k(n, "on")]: 0 });
      return;
    }
    // Een vrije band aan, als klok op de plek van de klik.
    const free = eqBands(params()).findIndex((b) => !b.on);
    if (free < 0) return;
    const f = EQ_FREQ.min * Math.exp((mx / c.clientWidth) * LOG_SPAN);
    const gv = ((H / 2 - my) * RANGE) / (H / 2 - 10);
    set({ [k(free + 1, "on")]: 1, [k(free + 1, "type")]: 0, [k(free + 1, "freq")]: Math.round(f), [k(free + 1, "gain")]: Math.round(clamp(gv, EQ_GAIN.min, EQ_GAIN.max) * 2) / 2, [k(free + 1, "q")]: 1 });
    setSel(free + 1);
  };

  // Wiel: de Q van de band onder de muis, anders van de gekozen band (een eigen listener, anders scrolt het venster).
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      if (disabled) return;
      const r = c.getBoundingClientRect();
      const n = bandAt(e.clientX - r.left, e.clientY - r.top) || selRef.current;
      const b = eqBands(params())[n - 1];
      if (!b?.on) return;
      e.preventDefault();
      const q = clamp(b.q * 2 ** (-e.deltaY / (e.shiftKey ? 1200 : 300)), EQ_Q.min, EQ_Q.max);
      set({ [k(n, "q")]: Math.round(q * 1000) / 1000 });
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const bands = eqBands(effect.params);
  return (
    <div className={`eqed${disabled ? " off" : ""}`}>
      <canvas
        ref={cv}
        className="eqgraph"
        style={{ height: H }}
        title={EQ.graphTip}
        data-midi={auto ? autoId(auto, fxKey(effect.id, k(sel, "freq"))) : undefined}
        onPointerDown={onDown}
        onDoubleClick={onDouble}
      />
      <div className="eqbands">
        {bands.map((b, i) => {
          const n = i + 1;
          return (
            <div key={n} className={`eqband${b.on ? "" : " dim"}${n === sel ? " sel" : ""}`} style={{ "--bc": BAND_COLORS[i] } as React.CSSProperties} onPointerDown={() => setSel(n)}>
              <button className="eqn" aria-pressed={b.on} title={EQ.band(n)} disabled={disabled} onClick={() => set({ [k(n, "on")]: b.on ? 0 : 1 })}>{n}</button>
              <Select value={String(EQ_TYPES.indexOf(b.type))} title={EQ.types[b.type]} disabled={disabled} onChange={(e) => set({ [k(n, "type")]: Number(e.target.value), [k(n, "on")]: 1 })}>
                {EQ_TYPES.map((t, ti) => (
                  <option key={t} value={ti}>
                    <span className="eqty">
                      <TypeIcon t={t} />
                      <span className="eqtn">{EQ.types[t]}</span>
                    </span>
                  </option>
                ))}
              </Select>
              <NumField label={EQ.freq} value={b.freq} fmt={fmtHz} disabled={disabled} textRef={(el) => (texts.current[k(n, "freq")] = el)}
                drag={(v0, d) => clamp(v0 * 2 ** (-d / 60), EQ_FREQ.min, EQ_FREQ.max)} parse={parseHz} onSet={(v) => set({ [k(n, "freq")]: Math.round(v * 10) / 10 })}
                grab={() => grab([k(n, "freq")])} release={() => release([k(n, "freq")])} />
              <NumField label={EQ.gain} value={b.gain} fmt={fmtDb} disabled={disabled || !hasGain(b.type)} textRef={(el) => (texts.current[k(n, "gain")] = el)}
                drag={(v0, d) => clamp(v0 - d * 0.1, EQ_GAIN.min, EQ_GAIN.max)} parse={Number} onSet={(v) => set({ [k(n, "gain")]: Math.round(v * 10) / 10 })}
                grab={() => grab([k(n, "gain")])} release={() => release([k(n, "gain")])} />
              <NumField label={EQ.q} value={b.q} fmt={fmtQ} disabled={disabled}
                drag={(v0, d) => clamp(v0 * 2 ** (-d / 80), EQ_Q.min, EQ_Q.max)} parse={Number} onSet={(v) => set({ [k(n, "q")]: Math.round(v * 1000) / 1000 })} />
              {isCut(b.type) ? (
                <Select value={String(cutSlope(b.slope))} disabled={disabled} onChange={(e) => set({ [k(n, "slope")]: Number(e.target.value) })}>
                  {EQ_SLOPES.map((sl) => (
                    <option key={sl} value={sl}>{sl} dB</option>
                  ))}
                </Select>
              ) : (
                <span className="eqgap" />
              )}
            </div>
          );
        })}
      </div>
      <div className="eqout">
        <NumField label={EQ.out} value={effect.params.out ?? 0} fmt={(v) => `${fmtDb(v)} dB`} disabled={disabled}
          drag={(v0, d) => clamp(v0 - d * 0.1, EQ_GAIN.min, EQ_GAIN.max)} parse={Number} onSet={(v) => set({ out: Math.round(v * 10) / 10 })} />
      </div>
    </div>
  );
}

/** De vorm van een bandsoort, klein (in de keuze van de band). */
const TYPE_PATH: Record<EqType, string> = {
  bell: "M1 10 C7 10 8 2 11 2 C14 2 15 10 21 10",
  lowShelf: "M1 3 H7 C11 3 11 10 15 10 H21",
  highShelf: "M1 10 H7 C11 10 11 3 15 3 H21",
  lowCut: "M2 11 C5 4 7 3 10 3 H21",
  highCut: "M1 3 H12 C15 3 17 4 20 11",
  notch: "M1 3 H8 C10 3 10.5 11 11 11 C11.5 11 12 3 14 3 H21",
};
function TypeIcon({ t }: { t: EqType }) {
  return (
    <svg className="eqicon" viewBox="0 0 22 13" aria-hidden>
      <path d={TYPE_PATH[t]} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

const cutSlope = (s: number) => EQ_SLOPES.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a));

/** "2.5k", "2,5 kHz", "800 Hz", "800" naar Hz. */
function parseHz(t: string): number {
  const m = /^\s*([\d.,]+)\s*(k?)/i.exec(t);
  if (!m) return NaN;
  const v = Number(m[1].replace(",", "."));
  return m[2] ? v * 1000 : v;
}

/** Waar het punt van band `n` staat: klok en plank op hun gain, cut en notch op de curve van de band. */
function handleAt(p: Record<string, number>, n: number, W: number): [number, number] {
  const b = eqBands(p)[n - 1];
  const x = (W * Math.log(b.freq / EQ_FREQ.min)) / LOG_SPAN;
  const db = hasGain(b.type) ? b.gain : b.type === "notch" ? 0 : bandResponseDb(p, n, b.freq);
  return [clamp(x, 0, W), clamp(H / 2 - (db * (H / 2 - 10)) / RANGE, 8, H - 8)];
}

/** Een getal: omhoog of omlaag slepen verzet het (Shift fijn), dubbelklik om te typen. */
export function NumField({ label, value, fmt, disabled, drag, parse, onSet, textRef, grab, release }: {
  label: string;
  value: number;
  fmt(v: number): string;
  disabled: boolean;
  /** Nieuwe waarde vanaf `v0` na `d` pixels (omlaag positief). */
  drag(v0: number, d: number): number;
  parse(t: string): number;
  onSet(v: number): void;
  textRef?: (el: HTMLElement | null) => void;
  grab?: () => void;
  release?: () => void;
}) {
  const [typing, setTyping] = useState(false);
  if (typing)
    return (
      <input
        className="eqnum typing"
        autoFocus
        defaultValue={fmt(value)}
        aria-label={label}
        onBlur={() => setTyping(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") setTyping(false);
          if (e.key === "Enter") {
            const v = parse(e.currentTarget.value);
            if (Number.isFinite(v)) onSet(v);
            setTyping(false);
          }
        }}
      />
    );
  return (
    <span
      className={`eqnum${disabled ? " off" : ""}`}
      title={label}
      aria-label={label}
      ref={textRef}
      onDoubleClick={() => !disabled && setTyping(true)}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const y0 = e.clientY;
        let last = y0;
        let d = 0;
        grab?.();
        const move = (ev: PointerEvent) => {
          d += (ev.clientY - last) * (ev.shiftKey ? 0.2 : 1);
          last = ev.clientY;
          onSet(drag(value, d));
        };
        const up = () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", up);
          el.removeEventListener("pointercancel", up);
          release?.();
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
        el.addEventListener("pointercancel", up);
      }}
    >
      {fmt(value)}
    </span>
  );
}

