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
  if (low) {
    return (
      <>
        <div className="th-main one">
          <div className="th-r">
            {name}
            {size === "s" && x.takes}
            {btns}
            {x.fader && <div className="th-hfader">{x.fader}</div>}
          </div>
        </div>
        {x.meter}
      </>
    );
  }
  const mix = (x.fader || x.pan) && <div className="th-fad">{x.fader && <div className="th-hfader">{x.fader}</div>}{x.pan}</div>;
  const row = (cls: string, ...c: React.ReactNode[]) => (c.some(Boolean) ? <div className={`th-r ${cls}`}>{c.map((n, i) => <Fragment key={i}>{n}</Fragment>)}</div> : null);
  const body = () => {
    // Een vaste baan zonder knoppen (Always recording): geen lege bediening ernaast.
    switch (!mix && !x.solo && !x.mute ? "signal" : head) {
      // Ableton en Bitwig: de naam in een vak links, de bediening rechts ernaast.
      case "session":
      case "modular":
        return (
          <div className="th-split">
            <div className="th-side">{name}{row("r-sub", x.takes, x.kind)}{tall && row("r-sub", x.input)}</div>
            <div className="th-ctl">{btns}{mix}{!tall && !mix && x.input}</div>
          </div>
        );
      // Cubase: M en S voor de naam, de rest eronder.
      case "console":
        return <>{row("r1", <div className="th-btns">{x.mute}{x.solo}</div>, name, x.takes, x.kind)}{row("r2", (rec || monitor || phase || extra) && <div className="th-btns">{rec}{monitor}{phase}{extra}</div>, x.input, !tall && mix)}{tall && row("r3", mix)}</>;
      // REAPER: opnemen, naam en pan in een plaat, M en S ernaast.
      case "workshop":
        return <>{row("r1", <div className="th-plate">{rec && <div className="th-btns">{rec}</div>}{name}{x.pan}</div>, <div className="th-btns">{x.solo}{x.mute}{phase}</div>)}{row("r2", (monitor || extra) && <div className="th-btns">{monitor}{extra}</div>, x.takes, x.kind, x.input, x.fader && <div className="th-fad"><div className="th-hfader">{x.fader}</div></div>)}</>;
      // Studio One: alles op één rij, de knoppen zo hoog als de rij.
      case "slate":
        return <>{row("r1", btns, name, mix)}{row("r2", x.takes, x.kind, x.input)}</>;
      // FL Studio: de naam bovenin, de bediening rechtsonder.
      case "pattern":
        return <>{row("r1", name, x.takes, x.kind)}{row("r2", x.input, mix, btns)}</>;
      // Pro Tools: de naam als balk over de hele breedte, de knoppen als één blok met keuzevelden ernaast.
      case "pro":
        return <>{row("r1", name)}{row("r2", btns, x.input, x.takes, x.kind, !tall && mix)}{tall && row("r3", mix)}</>;
      // Logic: de knoppen en de volumeschuif naast elkaar.
      case "aluminium":
        return <>{row("r1", name, x.takes, x.kind, !tall && x.input)}{row("r2", btns, mix)}{tall && row("r3", x.input)}</>;
      default:
        return <>{row("r1", name, x.takes, x.kind, !tall && mix)}{row("r2", btns, x.input)}{tall && row("r3", mix)}</>;
    }
  };
  return (
    <>
      <div className={`th-main ${tall ? "tall" : ""} ${height > 130 ? "big" : ""}`}>
        {body()}
        {size === "l" && x.inserts && <div className="th-r th-insrow">{x.inserts}</div>}
      </div>
      {size === "m" && x.inserts && <div className="th-inscol">{x.inserts}</div>}
      {x.meter}
    </>
  );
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
