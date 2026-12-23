"use client";

// De fader: volume en meter in één, staand of liggend. Het niveau loopt door de
// balk en het greepje erop is het volume. Slepen verzet hem (Shift fijner),
// dubbelklik of Alt-klik zet hem op 0 dB. Rechtsklik kiest hoe de meter meet:
// piek, RMS, piek en RMS samen, of VU; en hoe lang de pieklijn blijft staan.
// Meter en fader delen één schaal, dus 0 dB staat voor allebei op dezelfde plek.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatDb } from "@/lib/mixer";
import { layoutNow, setLayout, type MeterMode, type PeakHold } from "@/lib/layout";
import { cleanLook } from "@/lib/look";
import { useLayout } from "./LayoutUI";
import { ownValue, useAutoValue } from "@/lib/autoLive";

const FLOOR = -60;
const CEIL = 12;
const CURVE = 1.6;
/** Een piekmeter zakt met een vaste snelheid (dB per seconde). */
const PEAK_RELEASE_DB_S = 24;
const PEAK_FALL_DB_S = 12;
/** RMS en VU middelen het vermogen over ongeveer 300 ms, zoals een VU-meter. */
const RMS_TAU = 0.3;
/** Een VU-meter staat op 0 bij -18 dBFS (de gangbare ijking). */
const VU_REF = 18;
const HOLD_MS: Record<PeakHold, number> = { off: 0, short: 1500, long: 4000, infinite: Infinity };

/** dB naar een plek van 0 tot 1 (bovenin ruimer, zoals een fader). */
export function mfPos(db: number): number {
  const x = Math.max(0, Math.min(1, (db - FLOOR) / (CEIL - FLOOR)));
  return Math.pow(x, CURVE);
}
/** En terug; helemaal onder of links is niets (-100, zoals overal in de app). */
export function mfDb(pos: number): number {
  if (pos <= 0.0005) return -100;
  return FLOOR + Math.pow(Math.max(0, Math.min(1, pos)), 1 / CURVE) * (CEIL - FLOOR);
}
/**
 * Alle meters in één beeldlus (zware sessies stap 8): één requestAnimationFrame voor het
 * hele venster in plaats van één per meter. Een meter buiten beeld rekent wel door (de
 * clip-lamp en de pieklijn blijven kloppen) maar schrijft niets in de pagina, en een
 * meter schrijft alleen wat veranderd is. Anders rekent de browser bij 150 sporen elk
 * beeld de stijl van de hele studio opnieuw uit.
 */
const meterTicks = new Set<(now: number) => void>();
let meterRaf = 0;
function meterLoop(now: number) {
  meterRaf = meterTicks.size ? requestAnimationFrame(meterLoop) : 0;
  for (const t of meterTicks) t(now);
}
function onMeterFrame(t: (now: number) => void): () => void {
  meterTicks.add(t);
  if (!meterRaf) meterRaf = requestAnimationFrame(meterLoop);
  return () => void meterTicks.delete(t);
}
const seen = new WeakMap<Element, (on: boolean) => void>();
let seer: IntersectionObserver | null = null;
/** Of een element in beeld is; één waarnemer voor alle meters. */
function watchSeen(el: Element, fn: (on: boolean) => void): () => void {
  seer ??= new IntersectionObserver((list) => {
    for (const e of list) seen.get(e.target)?.(e.isIntersecting);
  });
  seen.set(el, fn);
  seer.observe(el);
  return () => {
    seer?.unobserve(el);
    seen.delete(el);
  };
}

const store = (db: number) => (db <= -100 ? -100 : Math.round(db * 10) / 10);
const toDb = (v: number) => (v > 0 ? 20 * Math.log10(v) : FLOOR);

export function MeterFader({
  db, onChange, sources, meter = true, title, vertical = false, inHeader = false, auto,
}: {
  db: number;
  onChange(db: number): void;
  sources: () => (AnalyserNode | null)[];
  /** Zonder meter is het alleen de fader. */
  meter?: boolean;
  title: string;
  /** Staand (een fader van onder naar boven), anders liggend. */
  vertical?: boolean;
  /** In een spoorkop: dan geldt "Meter in track headers" uit het rechtsklikmenu. */
  inHeader?: boolean;
  /** De automationlijn die de fader volgt (`<spoor>|volume`); aanraken schrijft. */
  auto?: string;
}) {
  const knobEl = useRef<HTMLSpanElement>(null);
  const valEl = useRef<HTMLSpanElement>(null);
  const ctl = useAutoValue(auto, db, (v) => {
    knobEl.current?.style.setProperty("--p", String(mfPos(v)));
    if (valEl.current) valEl.current.textContent = formatDb(v);
  });
  /** Verzetten: blijft het bij de lijn (lezen of schrijven), dan zet de fader het project niet. */
  // In een VCA toont de fader zijn eigen stand plus die van de VCA's (vca.ts); verzetten zet zijn eigen stand.
  const change = (v: number, own = false) => {
    const o = own ? v : ownValue(auto, v);
    if (!ctl.move(o)) onChange(o);
  };
  /** Eén keer verzetten (dubbelklik, Alt-klik, menu): als een korte aanraking. De eigen stand (0 dB is terug op 0). */
  const once = (v: number) => {
    ctl.start();
    change(v, true);
    ctl.end();
  };
  const layout = useLayout();
  const mode: MeterMode = layout.meter?.mode ?? "peak";
  const hold: PeakHold = layout.meter?.hold ?? "short";
  const covers = useRef<(HTMLSpanElement | null)[]>([]);
  const fills = useRef<(HTMLSpanElement | null)[]>([]);
  const peaks = useRef<(HTMLSpanElement | null)[]>([]);
  const clip = useRef<HTMLSpanElement>(null);
  const src = useRef(sources);
  const drag = useRef<{ x: number; p: number; w: number } | null>(null);
  const vert = useRef(vertical);
  const cfg = useRef({ mode, hold });
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [clipReset, setClipReset] = useState(0);
  useEffect(() => {
    clip.current?.classList.remove("on");
  }, [clipReset]);
  useEffect(() => {
    src.current = sources;
    vert.current = vertical;
    cfg.current = { mode, hold };
  });
  const headersMeter = layout.meter?.headers !== false;
  // Zonder meter blijft er één lege balk staan: dat is de baan van de kap. In een spoorkop staat de meter los
  // (HeadMeter), behalve in de stijl van Logic: daar loopt hij door de volumeschuif.
  const showMeter = meter && (!inHeader || (headersMeter && cleanLook(layout.look).head === "aluminium"));
  const lanes = showMeter ? Math.max(1, sources().length) : 1;

  // Het scrollwiel boven de fader verzet hem (Shift fijner); de tijdlijn scrolt dan niet mee.
  const box = useRef<HTMLDivElement>(null);
  const now = useRef({ shown: ctl.shown, change, ctl });
  useEffect(() => {
    now.current = { shown: ctl.shown, change, ctl };
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let wheelEnd = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const d = e.deltaY || e.deltaX;
      if (!d) return;
      // Een klik van een muiswiel is ongeveer 100; dat is rond 0 dB zo'n 1 dB.
      const lines = e.deltaMode === 1 ? d / 3 : d / 100;
      const step = -lines * 0.02 * (e.shiftKey ? 0.25 : 1);
      const { shown, change: set, ctl: c } = now.current;
      // Het wiel is een aanraking zolang het draait (schrijven in Touch).
      if (!wheelEnd) c.start();
      clearTimeout(wheelEnd);
      wheelEnd = window.setTimeout(() => {
        wheelEnd = 0;
        now.current.ctl.end();
      }, 400);
      set(store(mfDb(Math.max(0, Math.min(1, mfPos(shown()) + step)))));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      if (wheelEnd) {
        clearTimeout(wheelEnd);
        now.current.ctl.end();
      }
    };
  }, []);

  useEffect(() => {
    if (!lanes || !showMeter) return;
    let buf: Float32Array<ArrayBuffer> | null = null;
    const peakLvl: number[] = [];
    const power: number[] = [];
    const line: number[] = [];
    const lineAt: number[] = [];
    let last = performance.now();
    let shown = true;
    // Wat er al in de pagina staat: alleen schrijven wat verandert.
    const wrote = new WeakMap<HTMLElement, Record<string, string>>();
    const put = (el: HTMLElement, key: "transform" | "clipPath" | "opacity" | "--p", v: string) => {
      const m = wrote.get(el) ?? {};
      if (m[key] === v) return;
      m[key] = v;
      wrote.set(el, m);
      if (key === "--p") el.style.setProperty("--p", v);
      else el.style[key] = v;
    };
    const place = (el: HTMLSpanElement | null, d: number) => {
      if (!el || !shown) return;
      const f = (1 - mfPos(d)).toFixed(4);
      put(el, "transform", vert.current ? `scaleY(${f})` : `scaleX(${f})`);
    };
    // De kleurbalk zelf afknippen op het niveau, in plaats van hem af te dekken: een
    // afdekking liet na verslepen naar een ander scherm de hele balk in kleur zien.
    const clipTo = (el: HTMLSpanElement | null, d: number) => {
      if (!el || !shown) return;
      const f = ((1 - mfPos(d)) * 100).toFixed(2);
      put(el, "clipPath", vert.current ? `inset(${f}% 0 0 0)` : `inset(0 ${f}% 0 0)`);
    };
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const { mode: m, hold: h } = cfg.current;
      src.current().forEach((node, i) => {
        let p = 0;
        let sq = 0;
        if (node) {
          if (!buf || buf.length !== node.fftSize) buf = new Float32Array(node.fftSize);
          node.getFloatTimeDomainData(buf);
          for (const v of buf) {
            p = Math.max(p, Math.abs(v));
            sq += v * v;
          }
          sq /= buf.length;
        }
        const d = toDb(p);
        const cur = peakLvl[i] ?? FLOOR;
        peakLvl[i] = d >= cur ? d : Math.max(d, cur - PEAK_RELEASE_DB_S * dt);
        // RMS: het vermogen, langzaam gemiddeld. De motor geeft alleen pieken; dan
        // is het een gemiddelde van die pieken (voor een sinus de helft van het vermogen).
        const k = 1 - Math.exp(-dt / RMS_TAU);
        power[i] = (power[i] ?? 0) + ((sq || p * p * 0.5) - (power[i] ?? 0)) * k;
        const rms = toDb(Math.sqrt(power[i]));
        const main = m === "peak" ? peakLvl[i] : m === "vu" ? rms + VU_REF : rms;
        // Piek en RMS samen: de balk tot de piek, en boven de RMS half afgedekt.
        clipTo(fills.current[i], m === "peakrms" ? Math.max(peakLvl[i], main) : main);
        if (m === "peakrms") place(covers.current[i], main);
        const ref = m === "vu" || m === "rms" ? main : peakLvl[i];
        if (ref >= (line[i] ?? FLOOR)) {
          line[i] = ref;
          lineAt[i] = now;
        } else if (now - (lineAt[i] ?? 0) > HOLD_MS[h]) {
          line[i] = Math.max(ref, (line[i] ?? FLOOR) - PEAK_FALL_DB_S * dt);
        }
        const pk = peaks.current[i];
        if (pk && shown) {
          put(pk, "--p", mfPos(line[i]).toFixed(4));
          put(pk, "opacity", h !== "off" && line[i] > FLOOR + 1 ? "1" : "0");
        }
        if (d >= 0) clip.current?.classList.add("on");
      });
    };
    const stop = onMeterFrame(tick);
    const el = box.current;
    const unwatch = el ? watchSeen(el, (on) => void (shown = on)) : () => {};
    return () => {
      stop();
      unwatch();
    };
  }, [lanes, showMeter]);

  const p = mfPos(db);
  const setMeter = (next: Partial<{ mode: MeterMode; hold: PeakHold; headers: boolean }>) => {
    const l = layoutNow();
    setLayout({ ...l, meter: { mode: l.meter?.mode ?? "peak", hold: l.meter?.hold ?? "short", headers: l.meter?.headers !== false, ...next } });
    setMenu(null);
  };
  const item = (label: string, on: boolean, fn: () => void) => (
    <button onClick={fn}>
      <span className="mark">{on ? "✓" : ""}</span>
      <span>{label}</span>
      <span />
    </button>
  );

  return (
    <>
      <div
        ref={box}
        className={`mfader ${vertical ? "v" : ""} m-${mode} ${showMeter ? "" : "nometer"}`}
        data-midi={auto}
        title={title}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          once(0);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button !== 0) return;
          if (e.altKey) return once(0);
          e.currentTarget.setPointerCapture(e.pointerId);
          ctl.start();
          const p = mfPos(ctl.shown());
          const r = e.currentTarget.getBoundingClientRect();
          // De kap loopt van rand tot rand; zijn midden is de waarde. Naast de kap
          // klikken springt erheen, op de kap pak je hem vast.
          const cap = parseFloat(getComputedStyle(e.currentTarget).getPropertyValue("--cap")) || 0;
          const len = Math.max(1, (vertical ? r.height : r.width) - cap);
          const raw = vertical ? 1 - (e.clientY - r.top - cap / 2) / len : (e.clientX - r.left - cap / 2) / len;
          const at = Math.max(0, Math.min(1, raw));
          const start = Math.abs(at - p) * len > Math.max(6, cap / 2) ? at : p;
          if (start !== p) change(store(mfDb(start)));
          drag.current = { x: vertical ? -e.clientY : e.clientX, p: start, w: len };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const now = vertical ? -e.clientY : e.clientX;
          change(store(mfDb(d.p + ((now - d.x) / d.w) * (e.shiftKey ? 0.2 : 1))));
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
        <span className="lanes">
          {Array.from({ length: lanes }, (_, i) => (
            <span key={i} className="lane">
              <span className="fill" ref={(el) => void (fills.current[i] = el)} />
              <span className="cover" ref={(el) => void (covers.current[i] = el)} />
              <span className="peak" ref={(el) => void (peaks.current[i] = el)} />
            </span>
          ))}
        </span>
        <span className="groove" />
        <span className="zero" style={{ ["--p" as string]: mfPos(0) }} />
        <span className="clip" ref={clip} onClick={(e) => { e.stopPropagation(); e.currentTarget.classList.remove("on"); }} />
        <span className="knob" ref={knobEl} style={{ ["--p" as string]: p }} />
        <span className="val num" ref={valEl}>{formatDb(db)}</span>
      </div>
      {menu &&
        createPortal(
          <MeterMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
            <div className="ttl">METER</div>
            {item("Peak", mode === "peak", () => setMeter({ mode: "peak" }))}
            {item("RMS", mode === "rms", () => setMeter({ mode: "rms" }))}
            {item("Peak + RMS", mode === "peakrms", () => setMeter({ mode: "peakrms" }))}
            {item("VU (0 VU = -18 dBFS)", mode === "vu", () => setMeter({ mode: "vu" }))}
            <hr />
            <div className="ttl">PEAK HOLD</div>
            {item("Off", hold === "off", () => setMeter({ hold: "off" }))}
            {item("1.5 s", hold === "short", () => setMeter({ hold: "short" }))}
            {item("4 s", hold === "long", () => setMeter({ hold: "long" }))}
            {item("Until clicked", hold === "infinite", () => setMeter({ hold: "infinite" }))}
            <hr />
            {item("Meter in track headers", headersMeter, () => setMeter({ headers: !headersMeter }))}
            {item("Reset clip light", false, () => { setClipReset((n) => n + 1); setMenu(null); })}
            {item("Volume to 0 dB", false, () => { once(0); setMenu(null); })}
          </MeterMenu>,
          document.body,
        )}
    </>
  );
}

/**
 * De meter van een spoorkop, los van de fader (ronde 6): een smalle staande kolom per kanaal. In onze eigen kop is dat de
 * kleurstreep links, in blokjes in de spoorkleur; in de DAW-koppen staat hij rechts. Het uiterlijk staat in heads.css.
 * Zelfde beeldlus en dezelfde schaal en stand (piek, RMS, VU) als de fader; schrijft alleen wat verandert.
 */
export function HeadMeter({ sources, color }: { sources: () => (AnalyserNode | null)[]; color?: string }) {
  const layout = useLayout();
  const mode: MeterMode = layout.meter?.mode ?? "peak";
  const cfg = useRef({ sources, mode });
  useEffect(() => {
    cfg.current = { sources, mode };
  });
  const box = useRef<HTMLSpanElement>(null);
  const bars = useRef<(HTMLElement | null)[]>([]);
  const clip = useRef<HTMLElement>(null);
  const lanes = Math.max(1, sources().length);
  useEffect(() => {
    let buf: Float32Array<ArrayBuffer> | null = null;
    const lvl: number[] = [], power: number[] = [], wrote: string[] = [];
    let last = performance.now(), shown = true;
    const stop = onMeterFrame((now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      cfg.current.sources().forEach((node, i) => {
        let p = 0, sq = 0;
        if (node) {
          if (!buf || buf.length !== node.fftSize) buf = new Float32Array(node.fftSize);
          node.getFloatTimeDomainData(buf);
          for (const v of buf) {
            p = Math.max(p, Math.abs(v));
            sq += v * v;
          }
          sq /= buf.length;
        }
        const d = toDb(p), cur = lvl[i] ?? FLOOR;
        if (d >= 0) clip.current?.classList.add("on");
        lvl[i] = d >= cur ? d : Math.max(d, cur - PEAK_RELEASE_DB_S * dt);
        power[i] = (power[i] ?? 0) + ((sq || p * p * 0.5) - (power[i] ?? 0)) * (1 - Math.exp(-dt / RMS_TAU));
        const m = cfg.current.mode, rms = toDb(Math.sqrt(power[i]));
        const at = m === "rms" ? rms : m === "vu" ? rms + VU_REF : lvl[i];
        const v = `inset(${((1 - mfPos(at)) * 100).toFixed(1)}% 0 0 0)`;
        const el = bars.current[i];
        if (!el || !shown || wrote[i] === v) return;
        wrote[i] = v;
        el.style.clipPath = v;
      });
    });
    const unwatch = box.current ? watchSeen(box.current, (on) => void (shown = on)) : () => {};
    return () => {
      stop();
      unwatch();
    };
  }, [lanes]);
  if (layout.meter?.headers === false) return null;
  return (
    <span ref={box} className="hdmeter" style={color ? ({ "--mc": color } as React.CSSProperties) : undefined} aria-hidden>
      {Array.from({ length: lanes }, (_, i) => (
        <span key={i}><i ref={(el) => void (bars.current[i] = el)} /></span>
      ))}
      <b className="hdclip" ref={clip} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); e.currentTarget.classList.remove("on"); }} />
    </span>
  );
}

/** Het rechtsklikmenu van een fader, in de stijl van de andere menu's. */
function MeterMenu({ x, y, onClose, children }: { x: number; y: number; onClose(): void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="ctxmenu" style={{ left: x, top: y }}>
      {children}
    </div>
  );
}
