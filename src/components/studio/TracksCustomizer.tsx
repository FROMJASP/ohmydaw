"use client";

// Customize > Tracks (6-12-2026, Jasper: "kunnen we niet beter gewoon TRACKS maken in customize met EDIT TRACKS en MIXER
// TRACKS ... en heb je ook opties om ze er precies zo uit te laten zien als dat je gewend bent in andere daws?").
// Twee tabs. Edit tracks: de spoorkop (kant, knoppen en hun volgorde, onderdelen, dichtheid, naam, kleurstrook), de
// regions en de tijdlijn. Mixer tracks: breedte van de strook en welke vakken erin staan, in welke volgorde. Bovenaan per
// tab de DAW's (trackPresets.ts), rechts een levend voorbeeld van een paar sporen in je eigen thema.

import { useEffect, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { BUTTON_SHAPES, CLIP_LOOKS, CORNERS, DENSITIES, GRIDS, INSETS, MIX_SECTIONS, MIX_WIDTHS, NAMES, PLAYHEADS, SELECTIONS, STRIPS, TITLES, VELOCITY_LOOKS, WAVES, cleanLook, type Look, type MixSection, type TrackButton } from "@/lib/look";
import { layoutNow, setLayout } from "@/lib/layout";
import { TRACK_PRESETS, applyPreset, presetLook, presetMatches, type TrackTab } from "@/lib/trackPresets";
import { HeaderCustomizerBody } from "./HeaderCustomizer";
import { useLayout } from "./LayoutUI";
import { LookRow, setLookKey, useActivePalette } from "./LookControls";
import { MiniMixer, MiniStudio } from "./LookPreview";

const TAB_KEY = "ohmydaw-tracks-tab";
function savedTab(): TrackTab {
  try {
    return localStorage.getItem(TAB_KEY) === "mixer" ? "mixer" : "edit";
  } catch {
    return "edit";
  }
}
/** Zoeken springt naar een instelling in een tab: eerst de tab wisselen. */
export function showTracksTab(t: TrackTab) {
  try {
    localStorage.setItem(TAB_KEY, t);
  } catch {}
  window.dispatchEvent(new CustomEvent("studio:tracks-tab", { detail: t }));
}

const BTN_LETTER: Record<TrackButton, string> = { rec: "●", monitor: "I", solo: "S", mute: "M", phase: "Ø" };

export function TracksSection({ s }: { s: StudioDict }) {
  const [tab, setTab] = useState<TrackTab>(savedTab);
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<TrackTab>).detail);
    window.addEventListener("studio:tracks-tab", on);
    return () => window.removeEventListener("studio:tracks-tab", on);
  }, []);
  const layout = useLayout();
  const look = cleanLook(layout.look);
  const p = useActivePalette();
  const pick = (t: TrackTab) => {
    setTab(t);
    showTracksTab(t);
  };

  return (
    <div className="trk-cz" data-tab={tab}>
      <div className="trk-tabs" role="tablist">
        {(["edit", "mixer"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} data-tracks-tab={t} onClick={() => pick(t)}>
            {t === "edit"
              ? <svg viewBox="0 0 14 14" aria-hidden><rect x="1.5" y="2.5" width="11" height="3" rx=".6" /><rect x="1.5" y="8.5" width="11" height="3" rx=".6" /><path d="M5 2.5v9" /></svg>
              : <svg viewBox="0 0 14 14" aria-hidden><path d="M3 2v10M7 2v10M11 2v10" /><rect x="1.6" y="7" width="2.8" height="2" rx=".4" /><rect x="5.6" y="4" width="2.8" height="2" rx=".4" /><rect x="9.6" y="8.5" width="2.8" height="2" rx=".4" /></svg>}
            <span>{t === "edit" ? CZ.editTracks : CZ.mixerTracks}</span>
          </button>
        ))}
      </div>

      <div className="trk-presets" data-setting={tab === "edit" ? "tracks.editPreset" : "tracks.mixPreset"}>
        {TRACK_PRESETS.map((pr) => {
          const on = presetMatches(layout, pr, tab);
          const pl = presetLook(pr);
          return (
            <button key={pr.id} className={`trk-preset ${on ? "on" : ""}`} aria-pressed={on} data-preset={pr.id} onClick={() => applyPreset(pr, tab)}>
              {tab === "edit" ? <MiniStudio className="trk-pthumb" p={p} look={pl} parts={pr.parts} /> : <MiniMixer className="trk-pthumb" p={p} look={pl} />}
              <span>{pr.name}</span>
            </button>
          );
        })}
      </div>

      <div className="trk-body">
        <div className="trk-ctl">
          {tab === "edit" ? (
            <>
              <div className="lk-group" data-group="header">
                <div className="lk-gh">{CZ.trackHeader}</div>
                <SideRow s={s} />
                <ButtonOrder s={s} />
                <LookRow k="density" values={DENSITIES} p={p} />
                <LookRow k="buttons" values={BUTTON_SHAPES} p={p} />
                <LookRow k="names" values={NAMES} p={p} />
                <LookRow k="strip" values={STRIPS} p={p} />
              </div>
              <div className="lk-group" data-group="parts">
                <div className="lk-gh">{CZ.parts}</div>
                <HeaderCustomizerBody s={s} />
              </div>
              <div className="lk-group" data-group="regions">
                <div className="lk-gh">{CZ.regions}</div>
                <LookRow k="clips" values={CLIP_LOOKS} p={p} />
                <LookRow k="title" values={TITLES} p={p} />
                <LookRow k="wave" values={WAVES} p={p} />
                <LookRow k="corners" values={CORNERS} p={p} />
                <LookRow k="inset" values={INSETS} p={p} />
              </div>
              <div className="lk-group" data-group="timeline">
                <div className="lk-gh">{CZ.timeline}</div>
                <LookRow k="grid" values={GRIDS} p={p} />
                <LookRow k="selection" values={SELECTIONS} p={p} />
                <LookRow k="playhead" values={PLAYHEADS} p={p} />
              </div>
              <div className="lk-group" data-group="roll">
                <div className="lk-gh">{CZ.pianoRoll}</div>
                <LookRow k="velocity" values={VELOCITY_LOOKS} p={p} />
              </div>
            </>
          ) : (
            <div className="lk-group" data-group="strip">
              <div className="lk-gh">{CZ.strip}</div>
              <LookRow k="mixWidth" values={MIX_WIDTHS} p={p} />
              <MixSections look={look} />
            </div>
          )}
        </div>
        <div className="trk-live" aria-label={CZ.preview}>
          {tab === "edit" ? <MiniStudio className="trk-big" p={p} look={look} parts={layout.parts} /> : <MiniMixer className="trk-big" p={p} look={look} />}
        </div>
      </div>
    </div>
  );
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

/** Een volgorde om te verzetten: elk item een chip met ◂ ▸ (of ▴ ▾), en zo nodig aan of uit. */
function OrderList<T extends string>({ items, vertical, label, on, canHide, onMove, onToggle, name }: {
  items: T[];
  vertical?: boolean;
  label(k: T): React.ReactNode;
  name(k: T): string;
  on(k: T): boolean;
  canHide(k: T): boolean;
  onMove(k: T, dir: -1 | 1): void;
  onToggle(k: T): void;
}) {
  return (
    <span className={`ord ${vertical ? "vert" : ""}`}>
      {items.map((k, i) => (
        <span key={k} className={`ord-i ${on(k) ? "" : "off"}`} data-ord={k} title={name(k)}>
          <button className="ord-mv" aria-label={`${name(k)} ${vertical ? "up" : "left"}`} disabled={i === 0} onClick={() => onMove(k, -1)}>{vertical ? "▴" : "◂"}</button>
          <button className="ord-t" aria-pressed={on(k)} disabled={!canHide(k)} onClick={() => onToggle(k)}>{label(k)}</button>
          <button className="ord-mv" aria-label={`${name(k)} ${vertical ? "down" : "right"}`} disabled={i === items.length - 1} onClick={() => onMove(k, 1)}>{vertical ? "▾" : "▸"}</button>
        </span>
      ))}
    </span>
  );
}

function moved<T>(list: T[], k: T, dir: -1 | 1): T[] {
  const i = list.indexOf(k), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** De knoppen van de spoorkop: volgorde en aan of uit (aan/uit is hetzelfde als in de vier hoogtes eronder). */
function ButtonOrder({ s }: { s: StudioDict }) {
  const l = useLayout();
  const look = cleanLook(l.look);
  return (
    <div className="lk-row" data-setting="tracks.btnOrder">
      <span className="lk-name">{CZ.btnOrder}</span>
      <OrderList<TrackButton>
        items={look.btnOrder}
        label={(k) => <b className={`ord-b b-${k}`}>{BTN_LETTER[k]}</b>}
        name={(k) => s.partNames[k]}
        on={(k) => !!l.parts[k]}
        canHide={() => true}
        onMove={(k, d) => setLookKey("btnOrder", moved(look.btnOrder, k, d))}
        onToggle={(k) => {
          const now = layoutNow();
          setLayout({ ...now, parts: { ...now.parts, [k]: !now.parts[k] } });
        }}
      />
    </div>
  );
}

/** De vakken van de strook van boven naar onder, verborgen of niet (de fader blijft altijd). */
function MixSections({ look }: { look: Look }) {
  return (
    <div className="lk-row" data-setting="tracks.mixOrder">
      <span className="lk-name">{CZ.mixSections}</span>
      <OrderList<MixSection>
        vertical
        items={look.mixOrder}
        label={(k) => <span>{CZ.mixSec[k]}</span>}
        name={(k) => CZ.mixSec[k]}
        on={(k) => !look.mixHide.includes(k)}
        canHide={(k) => k !== "fd"}
        onMove={(k, d) => setLookKey("mixOrder", moved(look.mixOrder, k, d))}
        onToggle={(k) => setLookKey("mixHide", look.mixHide.includes(k) ? look.mixHide.filter((x) => x !== k) : MIX_SECTIONS.filter((x) => x === k || look.mixHide.includes(x)))}
      />
    </div>
  );
}
