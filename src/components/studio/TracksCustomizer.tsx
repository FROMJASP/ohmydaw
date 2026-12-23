"use client";

// De kaartjes van Customize over sporen: spoorkop, regions, tijdlijn, piano roll en mixerstrook (22-12-2026; tot dan één
// onderdeel Tracks met twee tabs in het paneel). Klik in de Customize-stand op het ding en zijn keuzes staan ernaast; de
// studio zelf is het voorbeeld. Bij de spoorkop en de strook ook de DAWs als knoppen (trackPresets.ts).

import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { BUTTON_SHAPES, CLIP_LOOKS, CORNERS, DENSITIES, GRIDS, INSETS, MIX_SECTIONS, MIX_WIDTHS, NAMES, PLAYHEADS, SELECTIONS, STRIPS, TITLES, VELOCITY_LOOKS, WAVES, cleanLook, type Look } from "@/lib/look";
import { layoutNow, setLayout, type TrackPart } from "@/lib/layout";
import { TRACK_PRESETS, applyPreset, presetMatches, type TrackTab } from "@/lib/trackPresets";
import { useLayout } from "./LayoutUI";
import { Field, LookRow, Seg, setLookKey } from "./LookControls";

/** Wat de kop kan tonen. De volgorde van de knoppen sleep je in de spoorkop zelf (dragOrder.ts). */
const SHOW_PARTS: TrackPart[] = ["rec", "monitor", "solo", "mute", "phase", "input", "takeCount", "lanes", "volume", "pan", "inserts", "icon", "output", "auto", "freeze", "fx"];

/** Een groep instellingen met een kopje, zoals de voorkeurvensters van Logic en Ableton: één kolom, rustig. */
export function Group({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section className="lk-group" data-group={id}>
      <h3 className="lk-gh">{title}</h3>
      {children}
    </section>
  );
}

/** Sporen zoals in een andere DAW: de spoorkop neemt regions en tijdlijn mee, de strook alleen zichzelf. */
function Presets({ tab }: { tab: TrackTab }) {
  const layout = useLayout();
  return (
    <Field name={CZ.presets} setting={tab === "edit" ? "tracks.editPreset" : "tracks.mixPreset"}>
      <span className="cz-seg wrap">
        {TRACK_PRESETS.map((pr) => {
          const on = presetMatches(layout, pr, tab);
          return (
            <button key={pr.id} type="button" className={`lk-tile trk-preset ${on ? "on" : ""}`} aria-pressed={on} data-preset={pr.id} onClick={() => applyPreset(pr, tab)}>{pr.name}</button>
          );
        })}
      </span>
    </Field>
  );
}

export function HeaderCard({ s }: { s: StudioDict }) {
  const layout = useLayout();
  return (
    <>
      <Presets tab="edit" />
      <Field name={CZ.side} setting="headers.side">
        <Seg values={["left", "right"] as const} value={layout.headers} label={(v) => (v === "left" ? s.layLeft : s.layRight)} onPick={(v) => setLayout({ ...layoutNow(), headers: v })} />
      </Field>
      <ShowParts s={s} />
      <LookRow k="density" values={DENSITIES} />
      <LookRow k="buttons" values={BUTTON_SHAPES} />
      <LookRow k="names" values={NAMES} />
      <LookRow k="strip" values={STRIPS} />
    </>
  );
}

export function RegionsCard() {
  return (
    <>
      <LookRow k="clips" values={CLIP_LOOKS} />
      <LookRow k="title" values={TITLES} />
      <LookRow k="wave" values={WAVES} />
      <LookRow k="corners" values={CORNERS} />
      <LookRow k="inset" values={INSETS} />
    </>
  );
}

export function TimelineCard() {
  return (
    <>
      <LookRow k="grid" values={GRIDS} />
      <LookRow k="selection" values={SELECTIONS} />
      <LookRow k="playhead" values={PLAYHEADS} />
    </>
  );
}

export const RollCard = () => <LookRow k="velocity" values={VELOCITY_LOOKS} />;

export function MixerCard() {
  const look = cleanLook(useLayout().look);
  return (
    <>
      <Presets tab="mixer" />
      <LookRow k="mixWidth" values={MIX_WIDTHS} />
      <MixSections look={look} />
    </>
  );
}

/** Wat de kop toont: aan of uit (een klik op het onderdeel zelf doet hetzelfde). */
function ShowParts({ s }: { s: StudioDict }) {
  const l = useLayout();
  return (
    <Field name={CZ.parts} setting="headers.parts">
      <span className="cz-seg multi wrap">
        {SHOW_PARTS.map((k) => (
          <button key={k} type="button" className={`lk-tile ${l.parts[k] ? "on" : ""}`} aria-pressed={!!l.parts[k]} data-part={k} onClick={() => {
            const now = layoutNow();
            setLayout({ ...now, parts: { ...now.parts, [k]: !now.parts[k] } });
          }}>{s.partNames[k]}</button>
        ))}
      </span>
    </Field>
  );
}

/** De vakken van de strook, aan of uit (de fader blijft altijd). De volgorde sleep je in de strook zelf. */
function MixSections({ look }: { look: Look }) {
  return (
    <Field name={CZ.parts} setting="tracks.mixHide">
      <span className="cz-seg multi wrap">
        {look.mixOrder.filter((k) => k !== "fd").map((k) => {
          const on = !look.mixHide.includes(k);
          return (
            <button key={k} type="button" className={`lk-tile ${on ? "on" : ""}`} aria-pressed={on} data-sec={k}
              onClick={() => setLookKey("mixHide", on ? MIX_SECTIONS.filter((x) => x === k || look.mixHide.includes(x)) : look.mixHide.filter((x) => x !== k))}>{CZ.mixSec[k]}</button>
          );
        })}
      </span>
    </Field>
  );
}
