"use client";

// De multiband-compressor (src/lib/mbFx.ts, docs/multiband.md): bovenaan de banden als grafiek (elke band zijn eigen
// kromme in zijn kleur, de som erover, het spectrum van het spoor uit de motor erachter), wissels zijwaarts te slepen en
// een band omhoog of omlaag voor zijn gain. Daaronder per band drempel, ratio, attack, release, gain, solo en bypass.
// Tekenen gaat buiten React om (canvas per beeld); automation op de wissels en gains beweegt de grafiek mee. In de app
// komt de gain reduction per band live uit de motor (`watchFxMeter`): een vlak onder de gain van de band in de grafiek
// en een balkje met het getal per band, beide in dezelfde beeldlus.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { EFFECTS, type Effect } from "@/lib/effects";
import { MB_X, mbBandDb } from "@/lib/mbFx";
import { autoId, subscribe, touchEnd, touchMove, touchStart } from "@/lib/autoLive";
import { fxKey } from "@/lib/automation";
import { watchScope } from "@/lib/scope";
import { meterFall, watchFxMeter } from "@/lib/fxMeter";
import { logCurve, stereoPower } from "@/lib/spectrum";
import { BAND_COLORS, NumField, fmtHz } from "./EqEditor";
import { MB } from "@/i18n/multiband";
import "./eq.css";
import "./multiband.css";

const H = 170;
const RANGE = 18;
const SPEC_FLOOR = -90;
const LOG_SPAN = Math.log(MB_X.max / MB_X.min);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fmtDb = (g: number) => `${g > 0 ? "+" : ""}${g.toFixed(1)}`;
const fmtMs = (v: number) => (v < 10 ? v.toFixed(1) : `${Math.round(v)}`);
const spec = (key: string) => EFFECTS.multiband.find((p) => p.key === key)!;
/** Hoe ver een wissel van zijn buren blijft (een sixte, zodat een band nooit leeg is). */
const GAP = 1.6;
/** Gain reduction: zoveel dB is het hele balkje, zoveel zakt het per meting (~30 per seconde). */
const GR_FULL = 24;
const GR_FALL = 0.8;

export function MultibandEditor({ effect, disabled, auto, onChange }: {
  effect: Effect;
  disabled: boolean;
  /** Van wie de lijnen zijn (spoor-id of `__master`): de grafiek volgt ze en het spectrum komt van daar. */
  auto?: string;
  onChange(e: Effect): void;
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [sel, setSel] = useState(1);
  const eff = useRef(effect);
  const selRef = useRef(sel);
  const live = useRef<Record<string, number>>({});
  const texts = useRef<Record<string, HTMLElement | null>>({});
  const spectrum = useRef<Float64Array | null>(null);
  const gr = useRef(new Float64Array(4));
  const grEls = useRef<(HTMLElement | null)[]>([]);
  const dirty = useRef(false);
  const raf = useRef(0);

  const val = (key: string) => live.current[key] ?? eff.current.params[key] ?? spec(key).def;
  const params = () => {
    const out: Record<string, number> = {};
    for (const p of EFFECTS.multiband) out[p.key] = val(p.key);
    return out;
  };
  const bandCount = (p: Record<string, number>) => (Math.round(p.bands) >= 4 ? 4 : 3);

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
    const n = bandCount(p);
    const x = (f: number) => (W * Math.log(f / MB_X.min)) / LOG_SPAN;
    const fAt = (px: number) => MB_X.min * Math.exp((px / W) * LOG_SPAN);
    const y = (db: number) => H / 2 - (db * (H / 2 - 10)) / RANGE;
    g.clearRect(0, 0, W, H);
    g.lineWidth = 1;
    g.fillStyle = col("--eq-label", "transparent");
    g.font = "10px system-ui, sans-serif";
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const xx = Math.round(x(f)) + 0.5;
      g.strokeStyle = col("--eq-grid", "transparent");
      g.beginPath();
      g.moveTo(xx, 0);
      g.lineTo(xx, H);
      g.stroke();
      g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, xx + 3, H - 4);
    }
    for (let db = -RANGE + 6; db < RANGE; db += 6) {
      const yy = Math.round(y(db)) + 0.5;
      g.strokeStyle = db === 0 ? col("--eq-zero", "transparent") : col("--eq-grid", "transparent");
      g.beginPath();
      g.moveTo(0, yy);
      g.lineTo(W, yy);
      g.stroke();
    }
    const s = spectrum.current;
    if (s && s.length > 1) {
      g.beginPath();
      g.moveTo(0, H);
      for (let i = 0; i < s.length; i++) g.lineTo((i / (s.length - 1)) * W, clamp((s[i] / SPEC_FLOOR) * H, 0, H));
      g.lineTo(W, H);
      g.closePath();
      g.fillStyle = col("--eq-spec", "transparent");
      g.fill();
    }
    // Elke band zijn kromme, gevuld in zijn kleur (de gekozen sterker); solo dempt de rest, bypass is gestippeld.
    const solo = [1, 2, 3, 4].slice(0, n).some((b) => p[`b${b}solo`] >= 0.5);
    const step = 2;
    for (let b = 0; b < n; b++) {
      const heard = !solo || p[`b${b + 1}solo`] >= 0.5;
      g.beginPath();
      g.moveTo(0, H);
      for (let px = 0; px <= W; px += step) g.lineTo(px, clamp(y(mbBandDb(p, b, fAt(px))), -2, H + 2));
      g.lineTo(W, H);
      g.closePath();
      g.fillStyle = `${BAND_COLORS[b * 2]}${b + 1 === selRef.current ? "40" : "1c"}`;
      if (heard) g.fill();
      g.beginPath();
      for (let px = 0; px <= W; px += step) {
        const yy = clamp(y(mbBandDb(p, b, fAt(px))), -2, H + 2);
        if (px) g.lineTo(px, yy);
        else g.moveTo(px, yy);
      }
      g.strokeStyle = BAND_COLORS[b * 2];
      g.lineWidth = b + 1 === selRef.current ? 2 : 1.25;
      g.setLineDash(p[`b${b + 1}byp`] >= 0.5 ? [3, 3] : []);
      g.globalAlpha = heard ? 1 : 0.35;
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    // De som (zonder compressie) is vlak op de gain van de banden: de lijn die je hoort.
    g.beginPath();
    for (let px = 0; px <= W; px += step) {
      const f = fAt(px);
      let pow = 0;
      for (let b = 0; b < n; b++) if (!solo || p[`b${b + 1}solo`] >= 0.5) pow += 10 ** (mbBandDb(p, b, f) / 20);
      const yy = clamp(y(20 * Math.log10(Math.max(pow, 1e-6))), -2, H + 2);
      if (px) g.lineTo(px, yy);
      else g.moveTo(px, yy);
    }
    g.strokeStyle = col("--eq-curve", "transparent");
    g.lineWidth = 2;
    g.stroke();
    // Gain reduction uit de motor: per band een vlak van zijn gain omlaag, over de breedte van de band.
    for (let b = 0; b < n; b++) {
      const d = gr.current[b];
      if (d < 0.05) continue;
      const lo = b === 0 ? 0 : x(p[`x${b}`]);
      const hi = b === n - 1 ? W : x(p[`x${b + 1}`]);
      const top = clamp(y(p[`b${b + 1}gain`]), 0, H);
      const bot = clamp(y(p[`b${b + 1}gain`] - d), 0, H);
      g.fillStyle = `${BAND_COLORS[b * 2]}66`;
      g.fillRect(lo, top, hi - lo, bot - top);
      g.fillStyle = BAND_COLORS[b * 2];
      g.fillRect(lo, bot - 1, hi - lo, 2);
    }
    for (let b = 0; b < 4; b++) {
      const el = grEls.current[b];
      if (!el) continue;
      const d = gr.current[b];
      el.style.setProperty("--g", `${clamp(d / GR_FULL, 0, 1)}`);
      const t = el.lastElementChild;
      const txt = d >= 0.05 ? `-${d.toFixed(1)}` : "0.0";
      if (t && t.textContent !== txt) t.textContent = txt;
    }
    // Wissels: een lijn met een greep bovenaan en de frequentie erbij.
    for (let i = 1; i < n; i++) {
      const xx = Math.round(x(p[`x${i}`])) + 0.5;
      g.strokeStyle = col("--mb-xline", "transparent");
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(xx, 14);
      g.lineTo(xx, H);
      g.stroke();
      g.fillStyle = col("--mb-xgrip", "transparent");
      g.beginPath();
      g.roundRect(xx - 5, 2, 10, 12, 3);
      g.fill();
      g.fillStyle = col("--eq-label", "transparent");
      const label = fmtHz(p[`x${i}`]);
      const tw = g.measureText(label).width;
      g.fillText(label, xx + 8 + tw > W ? xx - 8 - tw : xx + 8, 12);
    }
    for (const [key, el] of Object.entries(texts.current)) {
      if (!el || !(key in live.current)) continue;
      const v = live.current[key];
      el.textContent = /^x\d$/.test(key) ? fmtHz(v) : /att$|rel$/.test(key) ? fmtMs(v) : /ratio$/.test(key) ? `${v.toFixed(1)}:1` : fmtDb(v);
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
  const drawn = useRef(false);
  useLayoutEffect(() => {
    eff.current = effect;
    selRef.current = sel;
    if (drawn.current) return void draw();
    drawn.current = true;
    const id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  });
  // Lijnen op elke parameter die automation kent: grafiek en getallen volgen ze.
  useEffect(() => {
    if (!auto) return;
    const offs = EFFECTS.multiband.filter((p) => p.auto !== false).map((p) =>
      subscribe(autoId(auto, fxKey(effect.id, p.key)), (v) => {
        if (v === null) delete live.current[p.key];
        else live.current[p.key] = v;
        later();
      }),
    );
    return () => {
      offs.forEach((off) => off());
      live.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, effect.id]);
  // Een afgebroken beeld mag `dirty` niet laten staan (anders tekent `later` nooit meer, bv. na het dubbel mounten in dev).
  useEffect(() => () => {
    cancelAnimationFrame(raf.current);
    dirty.current = false;
  }, []);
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
      const W = cv.current?.clientWidth ?? 500;
      const pts = Math.max(32, Math.round(W / 2));
      const old = spectrum.current && spectrum.current.length === pts ? spectrum.current : null;
      if (!f) {
        if (!old) return;
        let any = false;
        for (let i = 0; i < pts; i++) {
          old[i] = Math.max(SPEC_FLOOR, old[i] - 4);
          any ||= old[i] > SPEC_FLOOR;
        }
        if (!any) spectrum.current = null;
      } else {
        const now = logCurve(stereoPower(f.l, f.r), f.sr, pts, MB_X.min, MB_X.max, 1 / 6);
        if (old) for (let i = 0; i < pts; i++) now[i] = Math.max(now[i], old[i] - 2.5);
        spectrum.current = now;
      }
      later();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  // De gain reduction per band uit de motor (alleen in de app, alleen tijdens live afspelen).
  useEffect(() => {
    gr.current.fill(0);
    return watchFxMeter(effect.id, (vals) => {
      let moved = false;
      for (let b = 0; b < 4; b++) {
        const old = gr.current[b];
        const now = meterFall(old, vals ? Math.max(0, vals[b]) : null, GR_FALL);
        gr.current[b] = now;
        moved ||= now !== old;
      }
      if (moved) later();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effect.id]);

  const autoOf = (key: string) => (auto && spec(key).auto !== false ? autoId(auto, fxKey(eff.current.id, key)) : null);
  const grab = (keys: string[]) => {
    for (const key of keys) {
      const id = autoOf(key);
      if (id) touchStart(id, val(key));
    }
  };
  const release = (keys: string[]) => {
    for (const key of keys) {
      const id = autoOf(key);
      if (id) touchEnd(id);
    }
  };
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

  /** De wissel onder de muis (binnen 7 px), of 0. */
  const crossAt = (mx: number): number => {
    const c = cv.current!;
    const p = params();
    let best = 0;
    let dist = 7;
    for (let i = 1; i < bandCount(p); i++) {
      const d = Math.abs((c.clientWidth * Math.log(p[`x${i}`] / MB_X.min)) / LOG_SPAN - mx);
      if (d < dist) {
        dist = d;
        best = i;
      }
    }
    return best;
  };
  /** De band op deze plek: tussen welke wissels. */
  const bandAt = (mx: number): number => {
    const c = cv.current!;
    const p = params();
    const f = MB_X.min * Math.exp((mx / c.clientWidth) * LOG_SPAN);
    let b = 1;
    for (let i = 1; i < bandCount(p); i++) if (f > p[`x${i}`]) b = i + 1;
    return b;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || e.button !== 0) return;
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const xi = crossAt(mx);
    c.setPointerCapture(e.pointerId);
    const p0 = params();
    const n = bandCount(p0);
    const keys = xi ? [`x${xi}`] : [`b${bandAt(mx)}gain`];
    const band = xi ? 0 : bandAt(mx);
    if (band) {
      setSel(band);
      selRef.current = band;
    }
    grab(keys);
    const start = { x: e.clientX, y: e.clientY, v: p0[keys[0]] };
    const move = (ev: PointerEvent) => {
      const fine = ev.shiftKey ? 0.2 : 1;
      if (xi) {
        // Tussen de buren blijven (GAP), binnen het bereik.
        const lo = xi > 1 ? params()[`x${xi - 1}`] * GAP : MB_X.min;
        const hi = xi < n - 1 ? params()[`x${xi + 1}`] / GAP : MB_X.max;
        const f = clamp(start.v * Math.exp(((ev.clientX - start.x) * fine * LOG_SPAN) / c.clientWidth), lo, hi);
        set({ [keys[0]]: Math.round(f) });
      } else {
        const gv = start.v - ((ev.clientY - start.y) * fine * RANGE) / (H / 2 - 10);
        set({ [keys[0]]: Math.round(clamp(gv, -24, 24) * 10) / 10 });
      }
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
  // De muis wordt een pijl zijwaarts boven een wissel.
  const onHover = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.classList.toggle("onx", !disabled && !!crossAt(e.clientX - r.left));
  };

  const p = effect.params;
  const v = (key: string) => p[key] ?? spec(key).def;
  const n = Math.round(v("bands")) >= 4 ? 4 : 3;
  const field = (key: string, label: string, fmt: (x: number) => string, drag: (v0: number, d: number) => number, round: (x: number) => number, parse: (t: string) => number = Number) => (
    <NumField key={key} label={label} value={v(key)} fmt={fmt} disabled={disabled} textRef={(el) => (texts.current[key] = el)}
      drag={drag} parse={parse} onSet={(x) => set({ [key]: round(clamp(x, spec(key).min, spec(key).max)) })}
      grab={() => grab([key])} release={() => release([key])} />
  );
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return (
    <div className={`eqed mbed${disabled ? " off" : ""}`}>
      <canvas
        ref={cv}
        className="eqgraph mbgraph"
        style={{ height: H }}
        title={MB.graphTip}
        data-midi={auto ? autoId(auto, fxKey(effect.id, `b${sel}gain`)) : undefined}
        onPointerDown={onDown}
        onPointerMove={onHover}
      />
      <div className="mbbands" style={{ "--n": n } as React.CSSProperties}>
        {Array.from({ length: n }, (_, i) => {
          const b = i + 1;
          const k = (w: string) => `b${b}${w}`;
          const solo = v(k("solo")) >= 0.5;
          const byp = v(k("byp")) >= 0.5;
          return (
            <div key={b} data-band={b} className={`mbband${b === sel ? " sel" : ""}${byp ? " byp" : ""}`} style={{ "--bc": BAND_COLORS[i * 2] } as React.CSSProperties} onPointerDown={() => setSel(b)}>
              <div className="mbhead">
                <span className="mbname">{MB.band(b)}</span>
                <button className={`mbtog solo${solo ? " on" : ""}`} aria-pressed={solo} title={MB.solo} aria-label={MB.solo} disabled={disabled} onClick={() => set({ [k("solo")]: solo ? 0 : 1 })}>S</button>
                <button className={`mbtog byp${byp ? " on" : ""}`} aria-pressed={byp} title={MB.bypass} aria-label={MB.bypass} disabled={disabled} onClick={() => set({ [k("byp")]: byp ? 0 : 1 })}>
                  <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M6 1.5v4M3.4 3.2a4 4 0 1 0 5.2 0" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
                </button>
              </div>
              <span className="mbgr" data-gr={b} title={MB.gr} ref={(el) => void (grEls.current[i] = el)}><i /><span className="num">0.0</span></span>
              <span className="mbrange num">{b === 1 ? `< ${fmtHz(v("x1"))}` : b === n ? `> ${fmtHz(v(`x${b - 1}`))}` : `${fmtHz(v(`x${b - 1}`))}-${fmtHz(v(`x${b}`))}`}</span>
              <label><span>{MB.thr}</span>{field(k("thr"), MB.thr, (x) => `${x.toFixed(1)} dB`, (v0, d) => v0 - d * 0.2, r1)}</label>
              <label><span>{MB.ratio}</span>{field(k("ratio"), MB.ratio, (x) => `${x.toFixed(1)}:1`, (v0, d) => v0 * 2 ** (-d / 80), r1)}</label>
              <label><span>{MB.att}</span>{field(k("att"), MB.att, (x) => `${fmtMs(x)} ms`, (v0, d) => v0 * 2 ** (-d / 50), r1)}</label>
              <label><span>{MB.rel}</span>{field(k("rel"), MB.rel, (x) => `${fmtMs(x)} ms`, (v0, d) => v0 * 2 ** (-d / 50), (x) => Math.round(x))}</label>
              <label><span>{MB.gain}</span>{field(k("gain"), MB.gain, (x) => `${fmtDb(x)} dB`, (v0, d) => v0 - d * 0.1, r1)}</label>
            </div>
          );
        })}
      </div>
      <div className="mbfoot">
        <span className="mbbandslabel">{MB.bands}</span>
        <span className="seg mbcount" role="group" aria-label={MB.bands}>
          {[3, 4].map((c) => (
            <button key={c} className={n === c ? "on" : ""} aria-pressed={n === c} disabled={disabled} onClick={() => set({ bands: c, ...(c === 4 && v("x3") <= v("x2") * GAP ? { x3: Math.min(MB_X.max, Math.round(v("x2") * 3)) } : {}) })}>{c}</button>
          ))}
        </span>
        <span />
        <label><span>{MB.output}</span>{field("output", MB.output, (x) => `${fmtDb(x)} dB`, (v0, d) => v0 - d * 0.1, r1)}</label>
        <label><span>{MB.mix}</span>{field("mix", MB.mix, (x) => `${Math.round(x)}%`, (v0, d) => v0 - d * 0.5, (x) => Math.round(x))}</label>
      </div>
    </div>
  );
}
