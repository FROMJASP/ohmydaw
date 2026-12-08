"use client";

// Het voorbeeld in Customize (8-12-2026, Jasper: "de voorbeelden lijken volgens mij nog niet eens op hoe het er echt uit
// ziet"). Geen natekening: dezelfde onderdelen als de studio (TrackHeadBody, de knoppen, MeterFader, Knob, het canvas van
// een baan via DemoLane, het hele MixWindow) met nepsporen, in dezelfde CSS. Alles wat de look zet staat op <html>, dus
// wat je aanwijst of kiest is hier meteen zo te zien als in de studio erachter. `inert`: het is een plaatje, geen bediening.

import { useMemo } from "react";
import type { StudioDict } from "@/i18n/studio";
import type { Take } from "@/db/schema";
import { newEffect } from "@/lib/effects";
import { inkOn } from "@/lib/ink";
import { cleanLook } from "@/lib/look";
import { plainTime, type Region } from "@/lib/regions";
import { constantMap } from "@/lib/tempoMap";
import { DEMO_TAKE, DemoLane, type LaneItem } from "./LaneCanvas";
import { useLayout } from "./LayoutUI";
import { MeterFader } from "./MeterFader";
import { Knob, MixWindow, type StripSpec } from "./MixWindow";
import { Select } from "./Select";
import { TakesChip, TrackHeadBody, headSize } from "./TrackHead";

/** Spoorkleuren zoals een nieuw project ze geeft (de eerste drie standaardkleuren van EditWindow). */
const COLORS = ["#3aa0c9", "#3fbf9f", "#7b7bf0"];
const BAR_W = 46;
const TL_W = 200;
const RT = plainTime(constantMap(120));

interface DemoTrack { id: string; name: string; color: string; height: number; regions: [number, number][]; armed?: boolean; solo?: boolean; sel?: boolean }

function demoTracks(s: StudioDict): DemoTrack[] {
  return [
    { id: "cz1", name: s.thDemoName, color: COLORS[0], height: 104, regions: [[0.4, 2.4], [3, 3.6]], armed: true, sel: true },
    { id: "cz2", name: "Guitar", color: COLORS[1], height: 64, regions: [[1, 4.2]] },
    { id: "cz3", name: "Bass", color: COLORS[2], height: 40, regions: [[0, 2], [2, 2.2]], solo: true },
  ];
}

function items(tr: DemoTrack): LaneItem[] {
  return tr.regions.map(([start, bars], i): LaneItem => {
    const length = bars * 2; // 120 BPM in 4/4: twee seconden per maat
    const take = { id: `${DEMO_TAKE}${tr.id}-${i}`, name: `${tr.name} ${i + 1}` } as Take;
    const region: Region = { id: `${tr.id}-${i}`, takeId: take.id, start, offset: 0, length, fadeIn: 0.15, fadeOut: 0.3 };
    return { kind: "region", id: region.id, region, rt: RT, take, selected: !!tr.sel && i === 0, follow: 0 };
  });
}

/** Wat de spoorkoppen tonen, met de echte knoppen en regelaars; `parts` uit de indeling zoals in EditWindow. */
function Head({ tr, s }: { tr: DemoTrack; s: StudioDict }) {
  const parts = useLayout().parts;
  const size = headSize(tr.height);
  return (
    <div className={`hd th s-${size}`} style={{ height: tr.height }}>
      <span className="cb" style={{ background: tr.color }} />
      <TrackHeadBody
        size={size}
        name={<div className="name"><span className="nm">{tr.name}</span></div>}
        slots={{
          rec: parts.rec && <button className={`b rec ${tr.armed ? "on" : ""}`}>●</button>,
          monitor: parts.monitor && <button className="b inp">I</button>,
          solo: parts.solo && <button className={`b solo ${tr.solo ? "on" : ""}`}>S</button>,
          mute: parts.mute && <button className="b mute">M</button>,
          phase: parts.phase && <button className="b phase">Ø</button>,
          extra: parts.lanes && <button className="b lanes"><svg className="ico" viewBox="0 0 10 10"><path d="M3 1v8l5-4z" fill="currentColor" /></svg></button>,
          takes: parts.takeCount && <TakesChip count={3} label={s.takes(3)} open={false} title={s.partNames.takeCount} />,
          input: parts.input && (
            <span className="th-in num">
              <span className="sv">{s.input(1, true)}</span>
              <svg className="schev" viewBox="0 0 10 10" aria-hidden><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
            </span>
          ),
          pan: parts.pan && <div className="th-pan"><Knob value={0} title={s.partNames.pan} onChange={() => {}} /><span className="pv">C</span></div>,
          fader: parts.volume && <MeterFader vertical={size === "m" || size === "l"} db={0} inHeader sources={() => [null]} title={s.partNames.volume} onChange={() => {}} />,
          inserts: parts.inserts && (
            <div className="tins">
              <span className="slot fx on">EQ</span>
              <span className="slot fx on">Compressor</span>
              <span className="slot fx add">+</span>
            </div>
          ),
        }}
      />
    </div>
  );
}

/** Drie sporen zoals in het Edit-venster: kop, raster, regions op het canvas, een selectie en de playhead. */
export function TracksPreview({ s }: { s: StudioDict }) {
  const layout = useLayout();
  const tracks = useMemo(() => demoTracks(s), [s]);
  const scale = layout.waveform ?? "db";
  const grid = [
    `repeating-linear-gradient(90deg, var(--grid-bar) 0 1px, transparent 1px ${BAR_W}px)`,
    `repeating-linear-gradient(90deg, var(--grid-beat) 0 1px, transparent 1px ${BAR_W / 4}px)`,
    `repeating-linear-gradient(90deg, transparent 0 ${BAR_W}px, var(--grid-tile) ${BAR_W}px ${2 * BAR_W}px)`,
  ].join(", ");
  return (
    <div className={`edit cz-real ${layout.headers === "right" ? "hdr-right" : ""}`} inert data-preview="edit" aria-hidden>
      {tracks.map((tr, i) => (
        <div key={tr.id} data-track={tr.id} className={`lane trk ${tr.sel ? "sel" : ""}`} style={{ "--tc": tr.color, "--tci": inkOn(tr.color) } as React.CSSProperties}>
          <Head tr={tr} s={s} />
          <div className="tl" style={{ width: TL_W, height: tr.height }}>
            <div className="grid" style={{ background: grid }} />
            {tr.sel && <div className="selr" style={{ left: BAR_W * 0.4, width: BAR_W * 1.6 }} />}
            <div className="lanecv" style={{ width: TL_W, position: "absolute", left: 0 }}>
              <DemoLane items={items(tr)} color={tr.color} barW={BAR_W} height={tr.height} width={TL_W} scale={scale} />
            </div>
            <div className={`playhead ${i === 0 ? "cz-first" : ""}`} style={{ left: BAR_W * 2.7 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Het echte mengpaneel met drie nepsporen en de master. */
export function MixerPreview({ s }: { s: StudioDict }) {
  const layout = useLayout();
  void cleanLook(layout.look); // de look staat op <html>; opnieuw tekenen bij elke indeling
  const strips = useMemo((): StripSpec[] => {
    const fx = (types: Parameters<typeof newEffect>[0][]) => types.map((t, i) => ({ ...newEffect(t), id: `cz-fx-${t}-${i}` }));
    const input = (
      <Select value="1" onChange={() => {}}>
        <option value="1">{s.input(1, false)}</option>
      </Select>
    );
    const buttons = (armed: boolean, solo: boolean) => (
      <>
        <div className="row"><button className={`b rec ${armed ? "on" : ""}`}>●</button><button className="b inp">I</button></div>
        <div className="row"><button className={`b solo ${solo ? "on" : ""}`}>S</button><button className="b mute">M</button><button className="b phase">Ø</button></div>
      </>
    );
    const base = { meter: () => [null], onDb: () => {}, onPan: () => {}, output: s.master, input };
    return [
      { ...base, id: "cz1", name: s.thDemoName, color: COLORS[0], db: 0, pan: 0, inserts: fx(["eq", "comp"]), sends: [{ id: "cz-s1", to: "cz-aux", name: "Reverb", db: -12, pan: 0 }], buttons: buttons(true, false), selected: true },
      { ...base, id: "cz2", name: "Guitar", color: COLORS[1], db: -4, pan: -0.3, inserts: fx(["eq"]), sends: [], buttons: buttons(false, false) },
      { ...base, id: "cz3", name: "Bass", color: COLORS[2], db: -2, pan: 0, inserts: [], sends: [], buttons: buttons(false, true) },
      { id: "__master", name: s.master, color: "#e4e4e4", output: s.out, master: true, db: 0, pan: null, onDb: () => {}, meter: () => [null], inserts: fx(["limiter"]) },
    ];
  }, [s]);
  return (
    <div className="cz-real cz-realmix" inert data-preview="mixer" aria-hidden>
      <MixWindow strips={strips} s={s} />
    </div>
  );
}
