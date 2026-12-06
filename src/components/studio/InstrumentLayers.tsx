"use client";

// Instrumentlagen van een spoor (docs/layers.md): elke laag een rij met aan/uit, het instrument (klik opent zijn
// venster), volume, pan en het bereik in toetsen en aanslag. Onderaan een laag erbij. Het rekenwerk staat in
// src/lib/instLayers.ts; dit venster zegt alleen wat er veranderde.

import { useState } from "react";
import { keyName, layerKeys, parseKey, type LayerMix, type LayerView } from "@/lib/instLayers";
import { LAYERS } from "@/i18n/layers";
import { MiniSlider } from "./MiniSlider";
import { useDragWindow } from "./useDragWindow";
import { useEscClose } from "./useEscClose";
import "./layers.css";

export function InstrumentLayers({ trackName, layers, nameOf, onMix, onOpen, onRowMenu, onAdd, onClose }: {
  trackName: string;
  layers: LayerView[];
  nameOf(l: LayerView): string;
  onMix(id: string, mix: LayerMix): void;
  /** Klik op het instrument: zijn venster (plug-in, sampler) of het menu. */
  onOpen(id: string, e: React.MouseEvent): void;
  /** Het menu van een rij: vervangen, als audio, weg. */
  onRowMenu(id: string, e: React.MouseEvent): void;
  onAdd(e: React.MouseEvent): void;
  onClose(): void;
}) {
  const W = 460;
  const win = useDragWindow("layers", W, () => ({ x: Math.round((window.innerWidth - W) / 2), y: 140 }));
  useEscClose(onClose);
  return (
    <div className="fxwin laywin" role="dialog" aria-label={LAYERS.title} style={{ ...win.style, width: W }} data-noemoji>
      <div className="wt" {...win.handle}>
        <span>{LAYERS.title} · {trackName}</span>
        <button className="b dark x" title={LAYERS.close} aria-label={LAYERS.close} onClick={onClose}>×</button>
      </div>
      <div className="fxb">
        <div className="layhead" aria-hidden>
          <span />
          <span />
          <span>Vol</span>
          <span>Pan</span>
          <span>{LAYERS.keys}</span>
          <span>{LAYERS.vel}</span>
          <span />
        </div>
        {layers.map((l) => (
          <LayerRow key={l.id} l={l} name={nameOf(l)} onMix={(m) => onMix(l.id, m)} onOpen={(e) => onOpen(l.id, e)} onMenu={(e) => onRowMenu(l.id, e)} />
        ))}
        <div className="layfoot">
          <button className="b dark layadd" onClick={onAdd} onContextMenu={(e) => { e.preventDefault(); onAdd(e); }}>
            <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.6" /></svg>
            {LAYERS.add}
          </button>
        </div>
      </div>
    </div>
  );
}

function LayerRow({ l, name, onMix, onOpen, onMenu }: { l: LayerView; name: string; onMix(m: LayerMix): void; onOpen(e: React.MouseEvent): void; onMenu(e: React.MouseEvent): void }) {
  const [lo, hi, vlo, vhi] = layerKeys(l);
  return (
    <div className={`layrow ${l.mute ? "off" : ""}`} data-layer={l.id} onContextMenu={(e) => { e.preventDefault(); onMenu(e); }}>
      <button className={`b dark pow ${l.mute ? "" : "on"}`} title={LAYERS.mute} aria-label={LAYERS.mute} aria-pressed={!l.mute} onClick={() => onMix({ mute: !l.mute })} />
      <button className="b dark layname" title={name} onClick={onOpen}>
        <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><rect x="0.5" y="2" width="11" height="8" rx="1" fill="none" stroke="currentColor" /><path d="M3.5 2v5M6 2v5M8.5 2v5" stroke="currentColor" strokeWidth="1.4" /></svg>
        <span>{name}</span>
      </button>
      <MiniSlider kind="vol" value={l.db ?? 0} title={LAYERS.volume} onChange={(db) => onMix({ db })} />
      <MiniSlider kind="pan" value={l.pan ?? 0} title={LAYERS.pan} onChange={(pan) => onMix({ pan })} />
      <span className="layrange" title={LAYERS.keysHint}>
        <Field value={keyName(lo)} parse={parseKey} onSet={(v) => onMix({ lo: v, hi: Math.max(v, hi) })} label={`${LAYERS.keys} low`} />
        <Field value={keyName(hi)} parse={parseKey} onSet={(v) => onMix({ hi: v, lo: Math.min(v, lo) })} label={`${LAYERS.keys} high`} />
      </span>
      <span className="layrange" title={LAYERS.velHint}>
        <Field value={String(Math.max(1, vlo))} parse={parseVel} onSet={(v) => onMix({ vlo: v <= 1 ? 0 : v, vhi: Math.max(v, vhi) })} label={`${LAYERS.vel} low`} />
        <Field value={String(vhi)} parse={parseVel} onSet={(v) => onMix({ vhi: v, vlo: Math.min(v <= 1 ? 0 : v, vlo) })} label={`${LAYERS.vel} high`} />
      </span>
      <button className="b dark laymore" title={LAYERS.replace} aria-label={LAYERS.replace} onClick={onMenu}>⋯</button>
    </div>
  );
}

const parseVel = (s: string) => {
  const n = Number(s.trim());
  return Number.isInteger(n) && n >= 1 && n <= 127 ? n : null;
};

/** Een klein veld: Enter of weggaan zet, Esc zet terug, een fout wordt rood en blijft niet staan. */
function Field({ value, parse, onSet, label }: { value: string; parse(s: string): number | null; onSet(v: number): void; label: string }) {
  const [text, setText] = useState<string | null>(null);
  const bad = text !== null && parse(text) === null;
  const commit = () => {
    if (text === null) return;
    const v = parse(text);
    setText(null);
    if (v !== null) onSet(v);
  };
  return (
    <input
      className={`layf ${bad ? "bad" : ""}`}
      aria-label={label}
      value={text ?? value}
      spellCheck={false}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setText(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
