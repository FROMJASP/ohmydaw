"use client";

// Het rack (docs/rack.md): alle inserts van één spoor naast (of onder) elkaar, elk als kolom met
// zijn knoppen. Onze eigen effecten tekenen hun knoppen hier zelf (FxBody); een plug-in van
// anderen heeft een eigen venster in zijn host, dat de host naast de andere vensters vastzet
// (het gekoppelde rack). Volgorde slepen aan de greep, A/B, bypass en weghalen in de kop.

import { useEffect, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import { effectName, type Effect } from "@/lib/effects";
import { abCopy, abSelect } from "@/lib/abCompare";
import { hasPresets } from "@/lib/presetClean";
import { dropIndex, type FloatBox } from "@/lib/rack";
import { RACK } from "@/i18n/rack";
import { AbSwitch, FxBody, PresetButton } from "./FxWindow";
import "./rack.css";

export interface RackPlugin { name: string | null; latency: number; error: string | null; sidechain?: number }

export function RackPanel({
  title, inserts, s, vertical, float, height, pinned, chain, missing,
  status, auto, keys, focus,
  onChange, onAb, onRemove, onMove, onAdd, onMenu, onOpen, onVertical, onFloat, onHeight, onPin, onClose, onDropOver, onDropAt,
}: {
  title: string;
  inserts: Effect[];
  s: StudioDict;
  vertical: boolean;
  float: FloatBox | null;
  height: number;
  /** Vast op dit spoor (anders volgt het rack het gekozen spoor). */
  pinned: boolean;
  /** De knop van chains (opslaan, laden), van buiten. */
  chain?: React.ReactNode;
  /** Plug-ins die hier niet zijn: naam en formaat per insert-id (ontbrekend, docs/rack.md). */
  missing?: ReadonlyMap<string, string>;
  /** Hoe de motor een plug-in laadde (null: nog niet bekend). */
  status(id: string): RackPlugin | null;
  auto?: string;
  keys?: { id: string; name: string; ok: boolean }[];
  /** Deze insert in beeld brengen (een klik op een insert die het rack opende). */
  focus?: string | null;
  onChange(e: Effect): void;
  onAb(id: string, op: "a" | "b" | "copy"): void;
  onRemove(id: string): void;
  onMove(from: number, to: number): void;
  onAdd(e: React.MouseEvent): void;
  onMenu(id: string, e: React.MouseEvent): void;
  /** Het eigen venster van een plug-in naar voren (of ons eigen venster als hij er geen heeft). */
  onOpen(id: string): void;
  onVertical(v: boolean): void;
  onFloat(box: FloatBox | null): void;
  onHeight(h: number): void;
  onPin(): void;
  onClose(): void;
  /** Iets uit de browser boven het rack (docs/layers.md): het label en of het mag (true: afgehandeld). */
  onDropOver?(e: React.DragEvent): boolean;
  /** Loslaten: een effect op plek `at` in de keten. True als het iets uit de browser was. */
  onDropAt?(e: React.DragEvent, at: number): boolean;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; d: number; to: number } | null>(null);
  // Uit de browser: een streep waar het effect in de keten komt.
  const [devAt, setDevAt] = useState<number | null>(null);
  const devIndex = (e: React.DragEvent) => {
    const cols = [...(body.current?.querySelectorAll<HTMLElement>(".rkcol") ?? [])];
    const mids = cols.map((c) => {
      const r = c.getBoundingClientRect();
      return vertical ? r.top + r.height / 2 : r.left + r.width / 2;
    });
    return dropIndex(mids, vertical ? e.clientY : e.clientX);
  };

  // Een insert die het rack opende in beeld schuiven.
  useEffect(() => {
    if (!focus || !body.current) return;
    body.current.querySelector<HTMLElement>(`[data-rk="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [focus]);

  // Volgorde slepen aan de greep: de kolom volgt de muis, een streep toont waar hij landt.
  const startDrag = (e: React.PointerEvent, from: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const cols = [...(body.current?.querySelectorAll<HTMLElement>(".rkcol") ?? [])];
    const mids = cols.map((c) => {
      const r = c.getBoundingClientRect();
      return vertical ? r.top + r.height / 2 : r.left + r.width / 2;
    });
    const start = vertical ? e.clientY : e.clientX;
    setDrag({ from, d: 0, to: from });
    const move = (ev: PointerEvent) => {
      const at = vertical ? ev.clientY : ev.clientX;
      setDrag({ from, d: at - start, to: dropIndex(mids, at) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
      setDrag(null);
      const to = dropIndex(mids, vertical ? ev.clientY : ev.clientX);
      if (to !== from && to !== from + 1) onMove(from, to);
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", esc, true);
  };

  // Los: de kop verslepen; vast onderin: de bovenrand verslepen voor de hoogte.
  const moveFloat = (e: React.PointerEvent) => {
    if (!float || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const sx = e.clientX, sy = e.clientY, b = float;
    const move = (ev: PointerEvent) => onFloat({ ...b, x: Math.max(0, Math.min(window.innerWidth - 120, b.x + ev.clientX - sx)), y: Math.max(0, Math.min(window.innerHeight - 40, b.y + ev.clientY - sy)) });
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const resizeDock = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const sy = e.clientY, h0 = height;
    const move = (ev: PointerEvent) => onHeight(Math.round(Math.max(140, Math.min(window.innerHeight * 0.8, h0 + sy - ev.clientY))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const keepSize = (el: HTMLDivElement | null) => {
    if (!el || !float) return;
    if (Math.abs(el.offsetWidth - float.w) > 2 || Math.abs(el.offsetHeight - float.h) > 2) onFloat({ ...float, w: el.offsetWidth, h: el.offsetHeight });
  };
  const popOut = () => {
    const w = Math.min(window.innerWidth - 40, 1100);
    onFloat({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.2), w, h: Math.max(260, height) });
  };

  return (
    <div
      className={`rack${vertical ? " vert" : ""}${float ? " float" : " dock"}`}
      role="region"
      aria-label={`${RACK.title}: ${title}`}
      style={float ? { left: float.x, top: float.y, width: float.w, height: float.h } : { height }}
      onPointerUp={(e) => float && keepSize(e.currentTarget)}
    >
      {!float && <div className="rkedge" onPointerDown={resizeDock} aria-hidden />}
      <div className="rkhead" onPointerDown={moveFloat}>
        <b className="rkname" title={title}>{title}</b>
        <button className={`b dark rkpin${pinned ? " on" : ""}`} title={pinned ? RACK.unpin : RACK.pin} aria-pressed={pinned} onClick={onPin}>
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M4 1h4l-.6 3.5L9.5 6.5h-7L4.6 4.5zM6 6.5V11" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
        </button>
        {chain}
        <span className="sp" />
        <span className="seg rkdir" title={RACK.direction}>
          <button className={!vertical ? "on" : ""} aria-pressed={!vertical} aria-label={RACK.horizontal} title={RACK.horizontal} onClick={() => onVertical(false)}>
            <svg viewBox="0 0 14 10" width="13" height="9" aria-hidden><rect x="0.5" y="0.5" width="4" height="9" fill="none" stroke="currentColor" /><rect x="5" y="0.5" width="4" height="9" fill="none" stroke="currentColor" /><rect x="9.5" y="0.5" width="4" height="9" fill="none" stroke="currentColor" /></svg>
          </button>
          <button className={vertical ? "on" : ""} aria-pressed={vertical} aria-label={RACK.vertical} title={RACK.vertical} onClick={() => onVertical(true)}>
            <svg viewBox="0 0 10 14" width="9" height="13" aria-hidden><rect x="0.5" y="0.5" width="9" height="4" fill="none" stroke="currentColor" /><rect x="0.5" y="5" width="9" height="4" fill="none" stroke="currentColor" /><rect x="0.5" y="9.5" width="9" height="4" fill="none" stroke="currentColor" /></svg>
          </button>
        </span>
        <button className="b dark" title={float ? s.dockBottom : s.popOut} onClick={() => (float ? onFloat(null) : popOut())}>{float ? "▁" : "⧉"}</button>
        <button className="b dark" title={s.close} aria-label={s.close} onClick={onClose}>×</button>
      </div>
      <div
        className="rkbody"
        ref={body}
        onDragOver={(e) => {
          if (!onDropOver?.(e)) return;
          const at = e.defaultPrevented ? devIndex(e) : null;
          if (at !== devAt) setDevAt(at);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDevAt(null)}
        onDrop={(e) => {
          setDevAt(null);
          if (onDropAt?.(e, devIndex(e))) e.preventDefault();
        }}
      >
        {inserts.map((fx, i) => {
          const plug = fx.type === "plugin";
          const st = plug ? status(fx.id) : null;
          const miss = missing?.get(fx.id);
          const moving = drag?.from === i;
          return (
            <div
              key={fx.id}
              data-rk={fx.id}
              className={`rkcol${fx.bypass ? " byp" : ""}${plug ? " plug" : ""}${miss ? " missing" : ""}${moving ? " moving" : ""}${focus === fx.id ? " focus" : ""}${fx.type === "eq" ? " wide" : ""}`}
              style={moving ? { transform: vertical ? `translateY(${drag.d}px)` : `translateX(${drag.d}px)` } : undefined}
            >
              {((drag && !moving && drag.to === i) || (!drag && devAt === i)) && <span className="rkdrop" aria-hidden />}
              <div className="rkh" onContextMenu={(e) => { e.preventDefault(); onMenu(fx.id, e); }}>
                <span className="rkgrip" title={RACK.drag} onPointerDown={(e) => startDrag(e, i)} aria-hidden>
                  <svg viewBox="0 0 6 10" width="6" height="10"><circle cx="1.5" cy="2" r="1" /><circle cx="4.5" cy="2" r="1" /><circle cx="1.5" cy="5" r="1" /><circle cx="4.5" cy="5" r="1" /><circle cx="1.5" cy="8" r="1" /><circle cx="4.5" cy="8" r="1" /></svg>
                </span>
                <button
                  className={`rkpow${fx.bypass ? "" : " on"}`}
                  title={s.fxBypassAction}
                  aria-label={s.fxBypassAction}
                  aria-pressed={!fx.bypass}
                  onClick={() => onChange({ ...fx, bypass: !fx.bypass })}
                >
                  <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M3.6 3.2a4 4 0 1 0 4.8 0M6 1.2v4.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
                </button>
                <span className="rkt" title={miss ?? effectName(fx, s.fxNames)} onDoubleClick={() => plug && onOpen(fx.id)}>
                  {miss ? RACK.missing(miss) : effectName(fx, s.fxNames)}
                </span>
                {hasPresets(fx.type) && <PresetButton effect={fx} onChange={onChange} />}
                <AbSwitch effect={fx} onAb={(op) => (plug ? onAb(fx.id, op) : onChange(op === "copy" ? abCopy(fx) : abSelect(fx, op)))} />
                <button className="rkx" title={s.fxRemove} aria-label={s.fxRemove} onClick={() => onRemove(fx.id)}>×</button>
              </div>
              <div className="rkb">
                {plug ? (
                  <div className="rkplug">
                    <span className="rkfmt">{(fx.plugin?.format ?? "").toUpperCase()}</span>
                    <span className="rkvendor">{fx.plugin?.vendor}</span>
                    {miss ? (
                      <span className="err">{RACK.missingHint}</span>
                    ) : st?.error ? (
                      <span className="err" title={st.error}>{s.fxPluginFailed}</span>
                    ) : st?.latency ? (
                      <span className="num">{st.latency} smp</span>
                    ) : null}
                    {!miss && <button className="b dark" onClick={() => onOpen(fx.id)}>{RACK.window}</button>}
                    {miss && <button className="b dark" onClick={(e) => onMenu(fx.id, e)}>{RACK.replace}</button>}
                  </div>
                ) : (
                  <FxBody effect={fx} s={s} compact auto={auto} keys={keys} onChange={onChange} onRemove={() => onRemove(fx.id)} />
                )}
              </div>
            </div>
          );
        })}
        {((drag && drag.to >= inserts.length) || (!drag && devAt !== null && devAt >= inserts.length)) && <span className="rkdrop end" aria-hidden />}
        <button className="rkadd" title={s.fxAdd} aria-label={s.fxAdd} onClick={onAdd}>+</button>
      </div>
    </div>
  );
}
