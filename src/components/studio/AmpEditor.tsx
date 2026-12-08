"use client";

// De gitaarversterker (src/lib/ampFx.ts, docs/amp.md): een paneel zoals een versterker. Bovenaan het karakter en de kast
// als knoppenrij, daaronder een rij draaiknoppen (gain, bass, mid, treble, presence, master, mix). Een knop slepen
// (omhoog of omlaag, Shift fijn), het wiel erboven, dubbelklik of Alt-klik terug naar de standaard. Knoppen met een
// automationlijn volgen die buiten React om en schrijven mee in Touch, Latch en Write.

import { useEffect, useLayoutEffect, useRef } from "react";
import { EFFECTS, type Effect, type ParamSpec } from "@/lib/effects";
import { AMP_CABS, AMP_MODELS } from "@/lib/ampFx";
import { autoId, useAutoValue } from "@/lib/autoLive";
import { fxKey } from "@/lib/automation";
import { AMP } from "@/i18n/amp";
import "./amp.css";

const spec = (key: string) => EFFECTS.amp.find((p) => p.key === key)!;
const KNOBS = ["gain", "bass", "mid", "treble", "presence", "master", "mix"] as const;
const SWEEP = 135;

const fmt = (p: ParamSpec, v: number) =>
  p.unit === "dB" ? `${v > 0 ? "+" : ""}${v.toFixed(1)} dB` : p.unit === "%" ? `${Math.round(v)}%` : v.toFixed(1);

export function AmpEditor({ effect, disabled, auto, onChange }: {
  effect: Effect;
  disabled: boolean;
  /** Van wie de lijnen zijn (spoor-id of `__master`). */
  auto?: string;
  onChange(e: Effect): void;
}) {
  const val = (key: string) => effect.params[key] ?? spec(key).def;
  const set = (key: string, v: number) => onChange({ ...effect, params: { ...effect.params, [key]: v } });
  const model = Math.round(val("model"));
  const cab = Math.round(val("cab"));
  return (
    <div className={`amped${disabled ? " off" : ""}`} data-model={model}>
      <div className="amprow">
        <span className="amplabel">{AMP.model}</span>
        <div className="ampseg" role="radiogroup" aria-label={AMP.model}>
          {AMP_MODELS.map((n, i) => (
            <button key={n} role="radio" aria-checked={model === i} className={model === i ? "on" : ""} disabled={disabled} onClick={() => set("model", i)}>{n}</button>
          ))}
        </div>
      </div>
      <div className="ampface">
        {KNOBS.map((k) => (
          <AmpKnob
            key={k}
            name={AMP[k]}
            p={spec(k)}
            value={val(k)}
            disabled={disabled}
            auto={auto ? autoId(auto, fxKey(effect.id, k)) : undefined}
            onChange={(v) => set(k, v)}
          />
        ))}
      </div>
      <div className="amprow">
        <span className="amplabel">{AMP.cab}</span>
        <div className="ampseg" role="radiogroup" aria-label={AMP.cab}>
          {AMP_CABS.map((n, i) => (
            <button key={n} role="radio" aria-checked={cab === i} className={cab === i ? "on" : ""} disabled={disabled} onClick={() => set("cab", i)}>{n}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Eén draaiknop van de versterker. */
function AmpKnob({ name, p, value, disabled, auto, onChange }: {
  name: string;
  p: ParamSpec;
  value: number;
  disabled: boolean;
  auto?: string;
  onChange(v: number): void;
}) {
  const ptr = useRef<SVGGElement>(null);
  const arc = useRef<SVGPathElement>(null);
  const num = useRef<HTMLSpanElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ y: number; v: number } | null>(null);
  const span = p.max - p.min;
  const show = (v: number) => {
    const t = (v - p.min) / span;
    const a = -SWEEP + t * 2 * SWEEP;
    ptr.current?.setAttribute("transform", `rotate(${a} 24 24)`);
    arc.current?.setAttribute("d", arcPath(-SWEEP, a));
    if (num.current) num.current.textContent = fmt(p, v);
  };
  const ctl = useAutoValue(auto, value, show);
  const snap = (v: number) => Math.round(Math.max(p.min, Math.min(p.max, v)) / p.step) * p.step;
  const change = (v: number) => {
    const s = Number(snap(v).toFixed(4));
    if (!ctl.move(s)) onChange(s);
    show(s);
  };
  const once = (v: number) => {
    ctl.start();
    change(v);
    ctl.end();
  };
  // Het wiel met een eigen listener (niet passief), anders scrolt het venster mee.
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  useLayoutEffect(() => {
    wheel.current = (e) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      once(ctl.shown() + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? p.step : span / 40));
    };
  });
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  const t = (ctl.shown() - p.min) / span;
  const a = -SWEEP + t * 2 * SWEEP;
  return (
    <div className="ampknob" data-midi={auto} data-knob={p.key}>
      <svg
        ref={svg}
        viewBox="0 0 48 48"
        width={48}
        height={48}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={name}
        aria-valuemin={p.min}
        aria-valuemax={p.max}
        aria-valuenow={value}
        aria-disabled={disabled}
        onDoubleClick={() => !disabled && once(p.def)}
        onKeyDown={(e) => {
          if (disabled) return;
          const d = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          e.stopPropagation();
          once(ctl.shown() + d * (e.shiftKey ? p.step : span / 20));
        }}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return;
          if (e.altKey) return once(p.def);
          e.currentTarget.setPointerCapture(e.pointerId);
          ctl.start();
          drag.current = { y: e.clientY, v: ctl.shown() };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          change(d.v - ((e.clientY - d.y) / (e.shiftKey ? 600 : 150)) * span);
        }}
        onPointerUp={() => {
          if (!drag.current) return;
          drag.current = null;
          ctl.end();
        }}
        onPointerCancel={() => {
          if (!drag.current) return;
          drag.current = null;
          ctl.end();
        }}
      >
        <path className="track" d={arcPath(-SWEEP, SWEEP)} />
        <path className="lit" ref={arc} d={arcPath(-SWEEP, a)} />
        <circle className="cap" cx="24" cy="24" r="14" />
        <g ref={ptr} transform={`rotate(${a} 24 24)`}>
          <line className="ptr" x1="24" y1="13" x2="24" y2="19" />
        </g>
      </svg>
      <span className="ampname">{name}</span>
      <span className="num ampval" ref={num}>{fmt(p, ctl.shown())}</span>
    </div>
  );
}

/** Een boog rond de knop van hoek `a` tot `b` (graden, 0 is boven). */
function arcPath(a: number, b: number): string {
  const r = 20;
  const pt = (d: number) => {
    const rad = ((d - 90) * Math.PI) / 180;
    return `${(24 + r * Math.cos(rad)).toFixed(2)} ${(24 + r * Math.sin(rad)).toFixed(2)}`;
  };
  if (b - a < 0.01) return `M ${pt(a)}`;
  return `M ${pt(a)} A ${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${pt(b)}`;
}
