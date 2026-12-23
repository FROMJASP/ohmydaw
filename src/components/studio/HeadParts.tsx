"use client";

// Onderdelen die de spoorkoppen per DAW nodig hebben (ronde 7 in docs/themes.md): volume en pan als waarde (Pro Tools groen op
// zwart, Ableton en Bitwig een vakje, REAPER een draaiknop: het uiterlijk staat in heads.css), het icoon van een spoor, en
// de knoppen voor uitgang, weergave, automation, freeze en inserts.

import { useRef } from "react";
import { AUTO_MODE_LABEL } from "./autoModeMenu";
import { dbToFader, faderToDb, formatDb, formatPan } from "@/lib/mixer";
import type { AutoMode } from "@/lib/automation";
import { useAutoValue } from "@/lib/autoLive";

const posOf = (kind: "vol" | "pan", v: number) => (kind === "vol" ? dbToFader(v) : (v + 1) / 2);
const valueAt = (kind: "vol" | "pan", p: number) => {
  if (kind === "pan") return Math.round((p * 2 - 1) * 100) / 100;
  const db = faderToDb(p);
  return !Number.isFinite(db) || db <= -100 ? -100 : Math.round(db * 10) / 10;
};
const text = (kind: "vol" | "pan", v: number) => (kind === "vol" ? formatDb(v) : formatPan(v));

/** Volume of pan als waarde: omhoog slepen is meer (Shift fijner), dubbelklik of Alt-klik zet terug. `--p` is de stand (0 tot 1). */
export function HeadValue({ kind, value, onChange, title, auto }: { kind: "vol" | "pan"; value: number; onChange(v: number): void; title: string; auto?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const num = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; p: number } | null>(null);
  const ctl = useAutoValue(auto, value, (v) => {
    box.current?.style.setProperty("--p", String(posOf(kind, v)));
    if (num.current) num.current.textContent = text(kind, v);
    box.current?.classList.toggle("mid", kind === "pan" && v === 0);
  });
  const change = (v: number) => {
    if (!ctl.move(v)) onChange(v);
  };
  const reset = () => {
    ctl.start();
    change(0);
    ctl.end();
  };
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    ctl.end();
  };
  return (
    <span
      ref={box}
      className={`hv hv-${kind} ${kind === "pan" && value === 0 ? "mid" : ""}`}
      data-midi={auto}
      title={title}
      style={{ "--p": posOf(kind, value) } as React.CSSProperties}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => { e.stopPropagation(); reset(); }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        if (e.altKey) return reset();
        e.currentTarget.setPointerCapture(e.pointerId);
        ctl.start();
        drag.current = { y: e.clientY, p: posOf(kind, ctl.shown()) };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        change(valueAt(kind, Math.max(0, Math.min(1, d.p + (d.y - e.clientY) / (e.shiftKey ? 800 : 160)))));
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <span className="hl">{kind}</span>
      <i className="hb" />
      <b ref={num}>{text(kind, value)}</b>
    </span>
  );
}

export type TrackIconKind = "audio" | "keys" | "drums" | "group" | "aux";

/** Het icoon van een spoor naar wat erop speelt. */
export function TrackIcon({ kind }: { kind: TrackIconKind }) {
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg className="th-ico" viewBox="0 0 20 20" aria-hidden>
      {kind === "audio" && <path {...line} d="M2.5 9v2M5.5 6.5v7M8.5 3.5v13M11.5 7v6M14.5 5v10M17.5 8.5v3" />}
      {kind === "keys" && <><rect {...line} x="2.5" y="4" width="15" height="12" rx="1.2" /><path {...line} strokeWidth={2.4} strokeLinecap="butt" d="M7.5 4v7M12.5 4v7" /></>}
      {kind === "drums" && <><ellipse {...line} cx="10" cy="7" rx="7" ry="2.8" /><path {...line} d="M3 7v6.5c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8V7M6 9.4v6.3M14 9.4v6.3" /></>}
      {kind === "group" && <path {...line} d="M2.5 5h5l1.6 2h8.4v8.5h-15z" />}
      {kind === "aux" && <path {...line} d="M3 6.5h9M9.5 4l2.8 2.5L9.5 9M17 13.5H8M10.5 11l-2.8 2.5 2.8 2.5" />}
    </svg>
  );
}

type Open = (e: React.MouseEvent) => void;
const act = (fn: Open): Open => (e) => { e.stopPropagation(); fn(e); };

/** De uitgang van het spoor (master, groep of uitgangspaar). */
export function OutButton({ name, title, onMenu }: { name: string; title: string; onMenu: Open }) {
  return <button type="button" className="th-in th-out" title={title} onClick={act(onMenu)}><span className="sv">{name}</span></button>;
}

/** Wat het spoor toont: de golfvorm of een automationlijn. */
export function ViewButton({ name, title, onMenu }: { name: string; title: string; onMenu: Open }) {
  return <button type="button" className="th-x th-view" title={title} onClick={act(onMenu)}>{name}</button>;
}

/** De automation-stand. In de kop van Cubase twee knoppen, R en W; overal elders de naam van de stand. */
export function AutoButton({ mode, title, rw, onMenu, onSet }: { mode: AutoMode; title: string; rw: boolean; onMenu: Open; onSet(m: AutoMode): void }) {
  if (!rw) return <button type="button" className={`th-x th-auto am-${mode}`} title={title} onClick={act(onMenu)} onContextMenu={act(onMenu)}>{AUTO_MODE_LABEL[mode].toLowerCase()}</button>;
  const writes = mode !== "read" && mode !== "off";
  return (
    <>
      <button type="button" className={`th-x th-auto ${mode === "off" ? "" : "am-read"}`} title={title} onClick={act(() => onSet(mode === "off" ? "read" : "off"))} onContextMenu={act(onMenu)}>R</button>
      <button type="button" className={`th-x th-auto ${writes ? "am-write" : ""}`} title={title} onClick={act(() => onSet(writes ? "read" : "touch"))} onContextMenu={act(onMenu)}>W</button>
    </>
  );
}

export function FreezeButton({ state, title, onMenu }: { state: "frozen" | "stale" | null; title: string; onMenu: Open }) {
  return (
    <button type="button" className={`th-x th-freeze ${state ?? ""}`} title={title} onClick={act(onMenu)}>
      <svg viewBox="0 0 12 12" aria-hidden><path d="M6 1v10M1.7 3.5l8.6 5M10.3 3.5l-8.6 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
    </button>
  );
}

/** De inserts van het spoor in één knop: het aantal, en een menu om er een te openen of toe te voegen. */
export function FxButton({ count, title, onMenu }: { count: number; title: string; onMenu: Open }) {
  return <button type="button" className={`th-x th-fx ${count ? "on" : ""}`} title={title} onClick={act(onMenu)}><span>FX</span>{count > 0 && <b>{count}</b>}</button>;
}
