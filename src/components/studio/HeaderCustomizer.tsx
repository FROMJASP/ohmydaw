"use client";

// Customize > Track headers (sinds 0.209.0 een onderdeel van het ene Customize-venster): hetzelfde spoor op vier hoogtes, met alle onderdelen
// erin. Wat uit staat is grijs; klik erop en het gaat aan of uit (de naam staat in
// de tooltip). Een los venster dat je overal heen sleept, zonder uitlegtekst, net als
// Customize toolbar (Jasper, 2-12-2026).

import type { StudioDict } from "@/i18n/studio";
import { DEFAULT_PARTS, LAYOUT_TEMPLATES, layoutNow, setLayout, type TrackPart } from "@/lib/layout";
import { BUTTON_SHAPES, DEFAULT_LOOK, DENSITIES, NAMES, STRIPS, cleanLook } from "@/lib/look";
import { CZ } from "@/i18n/customize";
import { LookRow, useActivePalette } from "./LookControls";
import { useLayout } from "./LayoutUI";
import { MeterFader } from "./MeterFader";
import { Knob } from "./MixWindow";
import { TakesChip, TrackHeadBody, type HeadSize } from "./TrackHead";

const SIZES: { size: HeadSize; h: number }[] = [
  { size: "xs", h: 30 },
  { size: "s", h: 44 },
  { size: "m", h: 64 },
  { size: "l", h: 112 },
];

/** Wat onder Track headers staat en terug kan: onderdelen, kant, dichtheid, knoppen, naam en kleurstrook. */
const HEAD_LOOK = ["density", "buttons", "names", "strip"] as const;
export function resetHeaders() {
  const l = layoutNow();
  const look = cleanLook(l.look);
  for (const k of HEAD_LOOK) (look as unknown as Record<string, unknown>)[k] = DEFAULT_LOOK[k];
  setLayout({ ...l, parts: { ...DEFAULT_PARTS }, headers: LAYOUT_TEMPLATES.default.parts.headers, look });
}
export function headersAreDefault(): boolean {
  const l = layoutNow();
  const look = cleanLook(l.look);
  return l.headers === LAYOUT_TEMPLATES.default.parts.headers && HEAD_LOOK.every((k) => look[k] === DEFAULT_LOOK[k]) && (Object.keys(DEFAULT_PARTS) as TrackPart[]).every((k) => !!l.parts[k] === !!DEFAULT_PARTS[k]);
}

/** Spoorkoppen links of rechts van de tijdlijn, als twee getekende tegels. */
function SideRow({ s }: { s: StudioDict }) {
  const l = useLayout();
  const tile = (side: "left" | "right") => (
    <button key={side} className={`lk-tile ${l.headers === side ? "on" : ""}`} aria-pressed={l.headers === side} data-v={side} onClick={() => setLayout({ ...layoutNow(), headers: side })}>
      <span className="lk-pv">
        <svg viewBox="0 0 60 34" aria-hidden className="lk-side">
          <rect width="60" height="34" className="ls-tl" />
          {[3, 13, 23].map((y) => <rect key={y} x={side === "left" ? 2 : 41} y={y} width="17" height="8" rx="1" className="ls-hd" />)}
          {[3, 13, 23].map((y, i) => <rect key={`r${y}`} x={(side === "left" ? 24 : 4) + i * 4} y={y + 1} width="16" height="6" rx="1" className="ls-rg" />)}
        </svg>
      </span>
      <span className="lk-l">{side === "left" ? s.layLeft : s.layRight}</span>
    </button>
  );
  return (
    <div className="lk-row" data-setting="headers.side">
      <span className="lk-name">{CZ.side}</span>
      <span className="lk-tiles">{tile("left")}{tile("right")}</span>
    </div>
  );
}

export function HeaderCustomizerBody({ s }: { s: StudioDict }) {
  const layout = useLayout();
  const pal = useActivePalette();
  const parts = layout.parts;
  const demoW = 540;
  const toggle = (k: TrackPart) => {
    const l = layoutNow();
    setLayout({ ...l, parts: { ...l.parts, [k]: !l.parts[k] } });
  };

  /** Een onderdeel in het voorbeeld: klikbaar, grijs als het uit staat. */
  const part = (k: TrackPart, node: React.ReactNode) => (
    <span
      className={`thc-p ${parts[k] ? "" : "off"}`}
      onClickCapture={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle(k);
      }}
      onPointerDownCapture={(e) => e.stopPropagation()}
      title={s.partNames[k]}
      data-setting={`part.${k}`}
    >
      {node}
    </span>
  );

  const demo = (size: HeadSize, h: number) => (
    <div className="lane trk thc-demo" style={{ width: demoW }}>
      <div className={`hd th s-${size}`} style={{ height: h }}>
        <span className="cb" style={{ background: "#d9a23a" }} />
        <TrackHeadBody
          size={size}
          name={<div className="name"><span className="nm">{s.thDemoName}</span></div>}
          slots={{
            rec: part("rec", <button className="b rec">●</button>),
            monitor: part("monitor", <button className="b inp">I</button>),
            solo: part("solo", <button className="b solo">S</button>),
            mute: part("mute", <button className="b mute">M</button>),
            phase: part("phase", <button className="b phase">Ø</button>),
            extra: part("lanes", (
              <button className="b lanes"><svg className="ico" viewBox="0 0 10 10"><path d="M3 1v8l5-4z" fill="currentColor" /></svg></button>
            )),
            takes: part("takeCount", <TakesChip count={3} label={s.takes(3)} open={false} title={s.partNames.takeCount} />),
            input: part("input", (
              <span className="th-in num">
                <span className="sv">{s.input(1, true)}</span>
                <svg className="schev" viewBox="0 0 10 10" aria-hidden><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
              </span>
            )),
            pan: part("pan", (
              <div className="th-pan">
                <Knob value={0} title={s.partNames.pan} onChange={() => {}} />
                <span className="pv">C</span>
              </div>
            )),
            fader: part("volume", (
              <MeterFader vertical={size === "m" || size === "l"} db={0} inHeader sources={() => [null]} title={s.partNames.volume} onChange={() => {}} />
            )),
            inserts: part("inserts", (
              <div className="tins">
                <span className="slot fx on">EQ</span>
                <span className="slot fx on">Compressor</span>
                <span className="slot fx add">+</span>
              </div>
            )),
          }}
        />
      </div>
    </div>
  );

  return (
    <div className="thw cz-th">
      <div className="thw-demos" data-setting="headers.parts">
        {SIZES.map(({ size, h }) => (
          <div key={size} className="thw-size">
            <span className="thw-lbl">{s.thSizes[size]}</span>
            {demo(size, h)}
          </div>
        ))}
      </div>
      <div className="lk-group" data-group="headlook">
        <div className="lk-gh">{CZ.look}</div>
        <SideRow s={s} />
        <LookRow k="density" values={DENSITIES} p={pal} />
        <LookRow k="buttons" values={BUTTON_SHAPES} p={pal} />
        <LookRow k="names" values={NAMES} p={pal} />
        <LookRow k="strip" values={STRIPS} p={pal} />
      </div>
    </div>
  );
}
