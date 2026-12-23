"use client";

// De inhoud van een spoorkop: per stijl (Look.head, ronde 6 in docs/themes.md) zijn eigen opbouw, voor elke hoogte. Wie hem tekent geeft
// de onderdelen mee (knoppen, ingang, takes, pan, fader, inserts); wat uit staat
// of niet past bij deze hoogte laat je weg of valt hier weg. Zo zien de echte
// spoorkop en de voorbeelden in "Customize track headers" er precies hetzelfde uit.
//
// Drie soorten dingen, drie vormen, zodat je ze niet door elkaar haalt:
// - een keuzelijst (ingang): verzonken vak met een stekkerbusje ervoor;
// - een knop die iets openklapt (takes): bolle pil met een stapel-icoon;
// - alleen uitleg (Group, Drum track): kale grijze tekst.

import { Fragment } from "react";
import type { TrackPart } from "@/lib/layout";
import { cleanLook } from "@/lib/look";
import { useLayout } from "./LayoutUI";

export type HeadSize = "xs" | "s" | "m" | "l";

/** Lager dan 36 px één smalle rij, tot 50 één rij, tot 90 twee rijen, daarboven drie. */
export function headSize(h: number): HeadSize {
  return h < 36 ? "xs" : h < 50 ? "s" : h < 90 ? "m" : "l";
}

/** Op welke hoogtes een onderdeel past. */
export const PART_SIZES: Record<TrackPart, HeadSize[]> = {
  rec: ["xs", "s", "m", "l"],
  monitor: ["s", "m", "l"],
  solo: ["xs", "s", "m", "l"],
  mute: ["xs", "s", "m", "l"],
  phase: ["m", "l"],
  lanes: ["m", "l"],
  input: ["m", "l"],
  takeCount: ["s", "m", "l"],
  volume: ["xs", "s", "m", "l"],
  pan: ["m", "l"],
  inserts: ["m", "l"],
  icon: ["s", "m", "l"],
  output: ["m", "l"],
  auto: ["s", "m", "l"],
  freeze: ["m", "l"],
  fx: ["s", "m", "l"],
};

export interface HeadSlots {
  rec?: React.ReactNode;
  monitor?: React.ReactNode;
  solo?: React.ReactNode;
  mute?: React.ReactNode;
  phase?: React.ReactNode;
  /** De knop naast M: takebanen, groep open/dicht of de sequencer. */
  extra?: React.ReactNode;
  input?: React.ReactNode;
  takes?: React.ReactNode;
  /** Uitleg in plaats van ingang en takes (Group · 2 tracks). */
  kind?: React.ReactNode;
  pan?: React.ReactNode;
  fader?: React.ReactNode;
  inserts?: React.ReactNode;
  /** De niveaumeter (HeadMeter): links als kleurstreep in onze eigen kop, rechts in de DAW-koppen. */
  meter?: React.ReactNode;
  /** Ronde 7 (HeadParts.tsx): wat de DAW-koppen verder tonen. `vol` en `panv` zijn volume en pan als waarde in plaats van schuif en knop. */
  icon?: React.ReactNode;
  out?: React.ReactNode;
  view?: React.ReactNode;
  auto?: React.ReactNode;
  freeze?: React.ReactNode;
  fx?: React.ReactNode;
  vol?: React.ReactNode;
  panv?: React.ReactNode;
}

/** Vanaf deze hoogte past een derde rij (de fader over de hele breedte); lager staat hij klein naast de naam. */
const TALL = 78;

export function TrackHeadBody({ size, height, name, slots: x }: { size: HeadSize; height: number; name: React.ReactNode; slots: HeadSlots }) {
  const head = cleanLook(useLayout().look).head;
  const fits = (k: TrackPart) => PART_SIZES[k].includes(size);
  const low = size === "xs" || size === "s";
  const tall = height >= TALL;
  const rec = fits("rec") && x.rec, monitor = fits("monitor") && x.monitor, phase = fits("phase") && x.phase, extra = !low && x.extra;
  const btns = <div className="th-btns">{rec}{monitor}{x.solo}{x.mute}{phase}{extra}</div>;
  // Een vaste baan zonder knoppen (Always recording): geen lege bediening ernaast.
  const style = !x.fader && !x.pan && !x.solo && !x.mute ? "signal" : head;
  const own = style === "signal";
  if (low) {
    // Pro Tools, Logic, Ableton, FL Studio en Bitwig: eerst de naam. Cubase en Studio One: eerst de knoppen. REAPER: opnemen, naam, rest.
    const first = style === "console" || style === "slate";
    const value = (style === "session" || style === "modular") && x.vol;
    return (
      <>
        <div className="th-main one">
          <div className="th-r">
            {!own && !first && size === "s" && x.icon}
            {first && btns}
            {name}
            {size === "s" && x.takes}
            {!first && btns}
            {size === "s" && <>{style === "pro" && x.view}{own && x.auto}{own && x.fx}</>}
            {value || (x.fader && style !== "pro" ? <div className="th-hfader">{x.fader}</div> : style === "pro" ? (x.vol ?? (x.fader && <div className="th-hfader">{x.fader}</div>)) : null)}
          </div>
        </div>
        {x.meter}
      </>
    );
  }
  const fader = x.fader && <div className="th-hfader">{x.fader}</div>;
  const mix = (x.fader || x.pan) && <div className="th-fad">{fader}{x.pan}</div>;
  const row = (cls: string, ...c: React.ReactNode[]) => (c.some(Boolean) ? <div className={`th-r ${cls}`}>{c.map((n, i) => <Fragment key={i}>{n}</Fragment>)}</div> : null);
  const inserts = <>{size === "l" && x.inserts && <div className="th-r th-insrow">{x.inserts}</div>}</>;
  const wrap = (body: React.ReactNode, after?: React.ReactNode) => (
    <>
      <div className={`th-main ${tall ? "tall" : ""} ${height > 130 ? "big" : ""}`}>{body}{inserts}</div>
      {size === "m" && x.inserts && <div className="th-inscol">{x.inserts}</div>}
      {after ?? x.meter}
    </>
  );
  const box = (cls: string, ...c: React.ReactNode[]) => (c.some(Boolean) ? <div className={cls}>{c.map((n, i) => <Fragment key={i}>{n}</Fragment>)}</div> : null);
  switch (style) {
    // Pro Tools: naam in een vak met de losse knoppen eronder, dan de meter, dan ingang, uitgang en de groene cijfers.
    case "pro": {
      const lcd = box("th-lcd", x.vol, x.panv);
      const io = x.input || x.out;
      return wrap(
        <>
          {row("r1", name)}
          {row("r2", btns, !tall && x.view, !tall && !x.vol && mix)}
          {tall && row("r3", x.freeze, x.view, x.auto, x.takes, x.kind)}
          {tall && !x.vol && row("r4", mix)}
        </>,
        <>
          {x.meter}
          {(io || (x.vol && lcd)) && <div className="th-io">{x.input}{x.out}{(tall || !io) && x.vol && lcd}</div>}
          {x.fx && <div className="th-tail">{x.fx}</div>}
        </>,
      );
    }
    // Ableton: de naam in het gekleurde vak, rechts een raster van vakjes: nummer, solo, arm, daaronder volume en pan.
    case "session":
      return wrap(
        <div className="th-split">
          <div className="th-side"><div className="th-r r1">{x.icon ?? <i className="th-fold" />}{name}</div>{row("r-sub", x.takes, x.kind)}</div>
          <div className="th-ctl">
            {btns}
            {x.vol ? box("th-vals", x.vol, x.panv) : mix}
            {tall && box("th-vals", x.input, x.out)}
            {tall && height >= 100 && box("th-vals", x.view, x.auto, x.freeze, x.fx)}
          </div>
        </div>,
      );
    // Bitwig: icoon en naam bovenin, rechts de knoppen, het panbalkje en het volume in oranje cijfers.
    case "modular":
      return wrap(
        <div className="th-split">
          <div className="th-side"><div className="th-r r1">{x.icon}{name}</div>{row("r-sub", x.takes, x.kind)}{tall && row("r-sub", x.input, x.out)}</div>
          <div className="th-ctl">{btns}{tall && x.panv}{x.vol ?? mix}{tall && height >= 100 && box("th-vals", x.view, x.auto, x.freeze, x.fx)}</div>
        </div>,
      );
    // Cubase: M en S voor de naam; eronder een rij kleine knoppen (opnemen, meeluisteren, FX, R en W).
    case "console":
      return wrap(
        <>
          {row("r1", <div className="th-btns">{x.mute}{x.solo}</div>, name, x.takes, x.kind)}
          {row("r2", (rec || monitor || phase || extra) && <div className="th-btns">{rec}{monitor}{phase}{extra}</div>, x.fx, x.auto, x.freeze, !tall && mix)}
          {tall && row("r3", x.input, x.out, x.view)}
          {tall && row("r4", mix)}
        </>,
        <>{x.icon && <div className="th-lead">{x.icon}</div>}{x.meter}</>,
      );
    // REAPER: opnemen, naam en de volumeknop in een plaat; daaronder M S, ROUTE, FX en de panknop.
    case "workshop":
      return wrap(
        <>
          {row("r1", <div className="th-plate">{rec && <div className="th-btns">{rec}</div>}{x.icon}{name}{x.vol}</div>)}
          {row("r2", <div className="th-btns ms">{x.mute}{x.solo}</div>, x.out, x.fx, x.panv, !x.vol && mix, (monitor || extra) && <div className="th-btns">{monitor}{extra}</div>)}
          {tall && row("r3", x.input, x.kind, x.takes)}
          {tall && height >= 100 && row("r4", x.auto, x.view, x.freeze, phase && <div className="th-btns">{phase}</div>)}
        </>,
      );
    // Studio One: de knoppen in één plaat met de naam ernaast, een dunne schuif eronder, dan ingang en uitgang.
    case "slate":
      return wrap(
        <>
          {row("r1", btns, x.icon, name, x.takes, x.kind)}
          {row("r2", fader, x.pan)}
          {tall && row("r3", x.input, x.out)}
          {tall && height >= 100 && row("r4", x.view, x.auto, x.freeze, x.fx)}
        </>,
      );
    // FL Studio: de naam linksboven, rechtsonder het opneemvakje, het icoon en het groene lampje.
    case "pattern":
      return wrap(
        <>
          {row("r1", name, x.takes, x.kind)}
          {tall && row("r3", x.input, x.out, mix)}
          {row("r2", x.fx, x.view, x.auto, x.freeze, (rec || monitor || phase || extra) && <div className="th-btns pill">{monitor}{phase}{extra}{rec}</div>, x.icon, <div className="th-btns lamp">{x.solo}{x.mute}</div>)}
        </>,
      );
    // Logic: een groot gekleurd icoon, de naam, en eronder de knoppen, de volumeschuif met de meter erin en de panknop.
    case "aluminium":
      return wrap(
        <div className="th-split">
          {x.icon ?? <i />}
          <div className="th-col">
            {row("r1", name, x.takes, x.kind)}
            {row("r2", btns, mix)}
            {tall && row("r3", x.input, x.out, x.view, x.auto, x.freeze, x.fx)}
          </div>
        </div>,
      );
    default:
      return wrap(
        <>
          {row("r1", x.icon, name, x.takes, x.kind, !tall && mix)}
          {row("r2", btns, x.input, x.out)}
          {tall && row("r3", mix, x.view, x.auto, x.freeze, x.fx)}
        </>,
      );
  }
}

/** Het takes-knopje: een stapel, het aantal, een pijltje dat openklapt. */
export function TakesChip({ count, hidden, open, disabled, title, label, onClick }: {
  count: number; hidden?: string; open: boolean; disabled?: boolean; title: string; label: string; onClick?: (e: React.MouseEvent) => void;
}) {
  return (
    <button className={`th-takes ${open ? "on" : ""} ${count ? "" : "none"}`} disabled={disabled} title={title} onClick={onClick}>
      <svg className="stack" viewBox="0 0 12 12" aria-hidden>
        <path d="M1.5 4 6 1.8 10.5 4 6 6.2z" fill="currentColor" />
        <path d="M1.5 6.4 6 8.6l4.5-2.2M1.5 8.6 6 10.8l4.5-2.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
      <span className="n">{count}</span>
      <span className="tk">{label}</span>
      {hidden && <small>{hidden}</small>}
      {count > 1 && (
        <svg className="chev" viewBox="0 0 10 10" aria-hidden><path d={open ? "M1.5 3.5h7L5 7.5z" : "M3.5 1.5v7L7.5 5z"} fill="currentColor" /></svg>
      )}
    </button>
  );
}
