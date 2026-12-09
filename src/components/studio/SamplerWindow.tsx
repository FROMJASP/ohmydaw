"use client";

// De sampler (docs/sampler.md): golfvorm met start, eind, lus en stukjes (te slepen), modus, root, ADSR, filter en gain.
// Het rekenen gebeurt in de motor (engine/src/sampler.rs); dit venster verandert alleen het instrument in het project.
// Zones (multisample, aanslaglagen): een kaart van noten tegen aanslag, een tab per zone; de golfvorm, root en lus horen
// bij de gekozen zone. Een sample op het venster slepen (of +) voegt een zone toe.

import { useEffect, useRef, useState } from "react";
import type { Take } from "@/db/schema";
import { SMP } from "@/i18n/sampler";
import { DEFAULT_ADSR, layerVelocity, MAX_VEL_FADE, noteName, OPEN, PRESS_CUTOFF, SAMPLER_MODES, SAMPLER_PRESS, SLICE_BASE, spreadKeys, withZones, zonesOf, type SamplerInstrument, type SamplerPress, type SamplerZone } from "@/lib/sampler";
import { SAMPLE_DRAG } from "@/lib/sampleLibrary";
import { rangePeaks } from "@/lib/wavePeaks";
import { onThemeChange, themeColor } from "@/lib/theme";
import { TAKE_DRAG } from "./ClipsList";
import { useDragWindow } from "./useDragWindow";
import "./sampler.css";
import { useEscClose } from "./useEscClose";

type Marker = "start" | "end" | "loopStart" | "loopEnd" | `slice:${number}`;

export function SamplerWindow({ inst, takeOf, secondsOf, onChange, onDetect, onAddZones, onClose }: {
  inst: SamplerInstrument;
  takeOf(id: string): Take | null;
  /** Lengte van een take in seconden. */
  secondsOf(take: Take | null): number;
  onChange(next: SamplerInstrument): void;
  onDetect(): void;
  /** Samples erbij als zones (gesleept of gekozen). */
  onAddZones(dt: DataTransfer): void;
  onClose(): void;
}) {
  useEscClose(onClose);
  const win = useDragWindow("sampler", 560);
  const cv = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [peaks, setPeaks] = useState<Float32Array[] | null>(null);
  const [drag, setDrag] = useState<Marker | null>(null);
  const [near, setNear] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const [pick, setPick] = useState(0);
  const zones = zonesOf(inst);
  const sliced = inst.mode === "slice";
  const zi = sliced ? 0 : Math.min(pick, zones.length - 1);
  const zone = zones[zi];
  const take = takeOf(zone.take);
  const setZone = (patch: Partial<SamplerZone>) => onChange(withZones(inst, zones.map((z, k) => (k === zi ? { ...z, ...patch } : z))));
  const dur = Math.max(0.001, secondsOf(take));
  const start = zone.start ?? 0;
  const end = zone.end ?? dur;
  const loop = zone.loop ?? { on: false, start, end };
  const adsr = inst.adsr ?? DEFAULT_ADSR;
  const filter = inst.filter ?? { cutoff: OPEN, res: 0 };

  useEffect(() => {
    if (!take) return;
    let alive = true;
    void rangePeaks(take, 0, dur, 540).then((p) => alive && setPeaks(p)).catch(() => {});
    return () => void (alive = false);
  }, [take, dur]);

  const [themeGen, setThemeGen] = useState(0);
  useEffect(() => onThemeChange(() => setThemeGen((n) => n + 1)), []);

  // Golfvorm en streepjes, in de kleuren van het thema.
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = h * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const x = (t: number) => (t / dur) * w;
    g.fillStyle = themeColor("--bg17");
    g.fillRect(x(start), 0, x(end) - x(start), h);
    if (inst.mode === "classic" && loop.on) {
      g.fillStyle = themeColor("--green13");
      g.fillRect(x(loop.start), 0, x(loop.end) - x(loop.start), h);
    }
    const ch = peaks?.[0];
    if (ch) {
      g.fillStyle = themeColor("--tx54");
      const n = ch.length;
      for (let i = 0; i < n; i++) {
        const v = Math.min(1, Math.abs(ch[i])) * (h / 2 - 4);
        g.fillRect((i / n) * w, h / 2 - v, Math.max(1, w / n), v * 2 || 1);
      }
    }
    const line = (t: number, color: string) => {
      g.fillStyle = color;
      g.fillRect(Math.round(x(t)) - 1, 0, 2, h);
    };
    const edge = themeColor("--tx89"), green = themeColor("--green64"), slice = themeColor("--yellow61");
    line(start, edge);
    line(end, edge);
    if (inst.mode === "classic" && loop.on) {
      line(loop.start, green);
      line(loop.end, green);
    }
    if (inst.mode === "slice") {
      g.font = "10px system-ui";
      (inst.slices ?? [start]).forEach((t, i) => {
        line(t, slice);
        g.fillStyle = slice;
        g.fillText(noteName(36 + i), x(t) + 3, 11);
      });
    }
  }, [peaks, start, end, loop.on, loop.start, loop.end, inst.mode, inst.slices, dur, themeGen]);

  const markers = (): [Marker, number][] => {
    const m: [Marker, number][] = [["start", start], ["end", end]];
    if (inst.mode === "classic" && loop.on) m.push(["loopStart", loop.start], ["loopEnd", loop.end]);
    if (inst.mode === "slice") (inst.slices ?? []).forEach((t, i) => i > 0 && m.push([`slice:${i}`, t]));
    return m;
  };
  const timeAt = (e: { clientX: number }) => {
    const b = cv.current!.getBoundingClientRect();
    return Math.min(dur, Math.max(0, ((e.clientX - b.left) / b.width) * dur));
  };
  const hit = (e: { clientX: number }): Marker | null => {
    const b = cv.current!.getBoundingClientRect();
    const px = e.clientX - b.left;
    let best: [Marker, number] | null = null;
    for (const [k, t] of markers()) {
      const d = Math.abs((t / dur) * b.width - px);
      if (d <= 6 && (!best || d < best[1])) best = [k, d];
    }
    return best?.[0] ?? null;
  };
  const move = (k: Marker, t: number) => {
    if (k === "start") setZone({ start: Math.min(t, end - 0.001) });
    else if (k === "end") setZone({ end: Math.max(t, start + 0.001) });
    else if (k === "loopStart") setZone({ loop: { ...loop, start: Math.min(t, loop.end - 0.001) } });
    else if (k === "loopEnd") setZone({ loop: { ...loop, end: Math.max(t, loop.start + 0.001) } });
    else {
      const i = Number(k.split(":")[1]);
      const s = [...(inst.slices ?? [])];
      s[i] = t;
      onChange({ ...inst, slices: s.sort((a, b) => a - b) });
    }
  };

  const num = (label: string, value: number, min: number, max: number, step: number, show: string, set: (v: number) => void, wide = false) => (
    <label className={wide ? "wide" : ""}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} />
      <em>{show}</em>
    </label>
  );
  // Filter op een log-schaal: 0 is 20 Hz, 1 is open.
  const cutPos = Math.log(filter.cutoff / 20) / Math.log(OPEN / 20);
  const canDrop = (dt: DataTransfer) => !sliced && (dt.types.includes(SAMPLE_DRAG) || dt.types.includes(TAKE_DRAG) || dt.types.includes("Files"));
  const range = (label: string, lo: number, hi: number, set: (lo: number, hi: number) => void, names: boolean) => (
    <span className="smprange">
      <span>{label}</span>
      <Num7 value={lo} fits={(v) => v <= hi} onCommit={(v) => set(v, hi)} />
      <i>–</i>
      <Num7 value={hi} fits={(v) => v >= lo} onCommit={(v) => set(lo, v)} />
      {names && <em>{noteName(lo)}–{noteName(hi)}</em>}
    </span>
  );
  return (
    <div
      className={`smpwin ${dropOver ? "dropover" : ""}`}
      role="dialog"
      aria-label={SMP.title}
      style={win.style}
      tabIndex={-1}
      onDragOver={(e) => {
        if (!canDrop(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropOver(false)}
      onDrop={(e) => {
        if (!canDrop(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropOver(false);
        setPick(zones.length);
        onAddZones(e.dataTransfer);
      }}
    >
      <div className="wt" {...win.handle}>
        <span>{SMP.title}</span>
        <span className="nm">{zone.name ?? take?.name ?? ""}</span>
        <button className="b dark" onClick={onClose} aria-label={SMP.close}>×</button>
      </div>
      {!sliced && (
        <>
          <ZoneMap zones={zones} pick={zi} onPick={setPick} />
          <div className="smpzones">
            {zones.map((z, k) => (
              <button key={k} className={`b ${k === zi ? "on" : "dark"}`} data-zone={k} title={z.name ?? takeOf(z.take)?.name ?? ""} onClick={() => setPick(k)}>
                {noteName(z.root)}
              </button>
            ))}
            <button className="b dark" data-add title={SMP.addZone} onClick={() => fileRef.current?.click()}>+</button>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,.wav,.aif,.aiff,.flac,.mp3,.ogg"
              multiple
              hidden
              onChange={(e) => {
                const dt = new DataTransfer();
                for (const f of e.target.files ?? []) dt.items.add(f);
                e.target.value = "";
                if (dt.files.length) {
                  setPick(zones.length);
                  onAddZones(dt);
                }
              }}
            />
            {zones.length > 1 && (
              <>
                <button className="b dark" data-act="keys" onClick={() => onChange(spreadKeys(inst))}>{SMP.mapKeys}</button>
                <button className="b dark" data-act="vel" onClick={() => onChange(layerVelocity(inst))}>{SMP.layerVel}</button>
                <button
                  className={`b dark${inst.roundRobin ? " on" : ""}`}
                  data-act="rr"
                  title={SMP.roundRobinTip}
                  onClick={() => {
                    const next = { ...inst };
                    if (inst.roundRobin) delete next.roundRobin;
                    else next.roundRobin = true;
                    onChange(next);
                  }}
                >
                  {SMP.roundRobin}
                </button>
                <span className="smpzgain" title={SMP.velFadeTip}>
                  <input
                    type="range"
                    min={0}
                    max={MAX_VEL_FADE}
                    step={1}
                    value={inst.velFade ?? 0}
                    data-act="vfade"
                    aria-label={SMP.velFade}
                    onChange={(e) => {
                      const v = Math.round(Number(e.target.value) || 0);
                      const next = { ...inst };
                      if (v > 0) next.velFade = v;
                      else delete next.velFade;
                      onChange(next);
                    }}
                  />
                  <em>{SMP.velFade} {inst.velFade ?? 0}</em>
                </span>
              </>
            )}
          </div>
          <div className="smprow">
            {range(SMP.keys, zone.lo, zone.hi, (lo, hi) => setZone({ lo: Math.min(lo, hi), hi: Math.max(lo, hi) }), true)}
            {range(SMP.vel, zone.vlo, zone.vhi, (lo, hi) => setZone({ vlo: Math.min(lo, hi), vhi: Math.max(lo, hi) }), false)}
            {zi > 0 && (
              <>
                <span className="smpzgain">
                  <input type="range" min={-36} max={12} step={0.5} value={zone.gain ?? 0} onChange={(e) => setZone({ gain: Number(e.target.value) || undefined })} aria-label={SMP.gain} />
                  <em>{(zone.gain ?? 0).toFixed(1)} dB</em>
                </span>
                <button
                  className="b dark"
                  data-act="remove"
                  aria-label={SMP.removeZone}
                  title={SMP.removeZone}
                  onClick={() => {
                    onChange(withZones(inst, zones.filter((_, k) => k !== zi)));
                    setPick(zi - 1);
                  }}
                >
                  ×
                </button>
              </>
            )}
          </div>
        </>
      )}
      <canvas
        ref={cv}
        className={near || drag ? "grab" : ""}
        onPointerDown={(e) => {
          const k = hit(e);
          if (!k) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(k);
        }}
        onPointerMove={(e) => {
          if (drag) move(drag, timeAt(e));
          else setNear(!!hit(e));
        }}
        onPointerUp={() => setDrag(null)}
      />
      <div className="smprow">
        <span className="seg">
          {SAMPLER_MODES.map((m) => (
            <button key={m} className={`b ${inst.mode === m ? "on" : "dark"}`} data-mode={m} onClick={() => onChange({ ...inst, mode: m })}>{SMP.modes[m]}</button>
          ))}
        </span>
        {inst.mode === "classic" && (
          <>
            <span>{SMP.root}</span>
            <input type="number" min={0} max={127} value={zone.root} onChange={(e) => setZone({ root: clamp7(e.target.value) })} />
            <em>{noteName(zone.root)}</em>
            <button className={`b ${loop.on ? "on" : "dark"}`} onClick={() => setZone({ loop: { ...loop, on: !loop.on } })}>{SMP.loop}</button>
          </>
        )}
        {inst.mode === "slice" && (
          <>
            <button className="b dark" onClick={onDetect}>{SMP.detect}</button>
            <span>{SMP.slices((inst.slices ?? [start]).length, noteName(SLICE_BASE))}</span>
          </>
        )}
      </div>
      <div className="smpgrid">
        {inst.mode === "classic" && (
          <>
            {num(SMP.attack, adsr.a, 0, 2000, 1, `${adsr.a} ms`, (v) => onChange({ ...inst, adsr: { ...adsr, a: v } }))}
            {num(SMP.decay, adsr.d, 0, 4000, 5, `${adsr.d} ms`, (v) => onChange({ ...inst, adsr: { ...adsr, d: v } }))}
            {num(SMP.sustain, adsr.s, 0, 1, 0.01, `${Math.round(adsr.s * 100)}%`, (v) => onChange({ ...inst, adsr: { ...adsr, s: v } }))}
            {num(SMP.release, adsr.r, 0, 6000, 5, `${adsr.r} ms`, (v) => onChange({ ...inst, adsr: { ...adsr, r: v } }))}
            {num(SMP.cutoff, cutPos, 0, 1, 0.001, filter.cutoff >= OPEN ? "Off" : `${Math.round(filter.cutoff)} Hz`, (v) => onChange({ ...inst, filter: { ...filter, cutoff: v >= 0.999 ? OPEN : Math.round(20 * (OPEN / 20) ** v) } }), true)}
            {num(SMP.res, filter.res, 0, 1, 0.01, `${Math.round(filter.res * 100)}%`, (v) => onChange({ ...inst, filter: { ...filter, res: v } }))}
          </>
        )}
        {num(SMP.gain, inst.gain ?? 0, -36, 12, 0.5, `${(inst.gain ?? 0).toFixed(1)} dB`, (v) => onChange({ ...inst, gain: v }))}
        {inst.press && num(SMP.pressAmount, inst.press.amount, 0, 1, 0.01, `${Math.round(inst.press.amount * 100)}%`, (v) => onChange({ ...inst, press: { ...inst.press!, amount: v } }))}
      </div>
      {/* Druk per noot (polyfone aftertouch): opent het filter of geeft volume erbij. */}
      <div className="smprow smppress" title={SMP.pressTip}>
        <span>{SMP.press}</span>
        <span className="seg">
          {([undefined, ...SAMPLER_PRESS] as (SamplerPress | undefined)[]).map((to) => (
            <button
              key={to ?? "off"}
              data-press={to ?? "off"}
              className={`b ${inst.press?.to === to ? "on" : "dark"}`}
              aria-pressed={inst.press?.to === to}
              onClick={() => {
                const next = { ...inst };
                if (to) next.press = { to, amount: inst.press?.amount ?? 1 };
                else delete next.press;
                // Druk op het filter doet niets met een open filter: dan dicht tot PRESS_CUTOFF, zodat drukken het opent.
                if (to === "filter" && filter.cutoff >= OPEN) next.filter = { ...filter, cutoff: PRESS_CUTOFF };
                onChange(next);
              }}
            >
              {SMP.pressTo[to ?? "off"]}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}

const clamp7 = (v: string) => Math.max(0, Math.min(127, Math.round(Number(v)) || 0));

/**
 * Een grens 0 tot 127. Past de waarde (onder blijft onder boven), dan geldt hij meteen; anders pas bij Enter of blur,
 * zodat onder en boven niet omwisselen terwijl je nog typt ("1", "10", "100").
 */
function Num7({ value, fits, onCommit }: { value: number; fits(v: number): boolean; onCommit(v: number): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== "") onCommit(clamp7(draft));
    setDraft(null);
  };
  return (
    <input
      type="number"
      min={0}
      max={127}
      value={draft ?? value}
      onChange={(e) => {
        const v = e.target.value;
        if (v.trim() !== "" && fits(clamp7(v))) {
          setDraft(null);
          return onCommit(clamp7(v));
        }
        setDraft(v);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape" && draft !== null) {
          e.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}

/** De zones als vakken: noten van links naar rechts, aanslag van onder naar boven. Klik kiest de bovenste onder de muis. */
function ZoneMap({ zones, pick, onPick }: { zones: SamplerZone[]; pick: number; onPick(k: number): void }) {
  const W = 128;
  const H = 128;
  return (
    <svg
      className="smpmap"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      onPointerDown={(e) => {
        const b = e.currentTarget.getBoundingClientRect();
        const key = ((e.clientX - b.left) / b.width) * W;
        const vel = 127 - ((e.clientY - b.top) / b.height) * H;
        for (let k = zones.length - 1; k >= 0; k--) {
          const z = zones[k];
          if (key >= z.lo && key < z.hi + 1 && vel >= z.vlo - 0.5 && vel <= z.vhi + 0.5) return onPick(k);
        }
      }}
    >
      {[0, 12, 24, 36, 48, 60, 72, 84, 96, 108, 120].map((c) => (
        <line key={c} x1={c} x2={c} y1={0} y2={H} className="oct" />
      ))}
      {zones.map((z, k) => (
        <rect key={k} data-zone={k} className={k === pick ? "on" : ""} x={z.lo} width={z.hi - z.lo + 1} y={127 - z.vhi} height={z.vhi - z.vlo + 1} />
      ))}
      {zones.map((z, k) => (
        <line key={`r${k}`} className={`root ${k === pick ? "on" : ""}`} x1={z.root + 0.5} x2={z.root + 0.5} y1={127 - z.vhi} y2={128 - z.vlo} />
      ))}
    </svg>
  );
}
