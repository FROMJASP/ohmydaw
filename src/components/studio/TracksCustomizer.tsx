"use client";

// De kaartjes van Customize over sporen: spoorkop, regions, tijdlijn, piano roll en mixerstrook (22-12-2026; tot dan één
// onderdeel Tracks met twee tabs in het paneel). Klik in de Customize-stand op het ding en zijn keuzes staan ernaast; de
// studio zelf is het voorbeeld. Bij de spoorkop en de strook ook de DAWs als knoppen (trackPresets.ts).

import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { BUTTON_SHAPES, CLIP_LOOKS, CORNERS, DENSITIES, GRIDS, INSETS, MIX_SECTIONS, MIX_WIDTHS, NAMES, PLAYHEADS, SELECTIONS, STRIPS, TITLES, VELOCITY_LOOKS, WAVES, cleanLook, type Look, type MixSection, type TrackButton } from "@/lib/look";
import { layoutNow, setLayout, type TrackPart } from "@/lib/layout";
import { TRACK_PRESETS, applyPreset, presetMatches, type TrackTab } from "@/lib/trackPresets";
import { useLayout } from "./LayoutUI";
import { Field, LookRow, Seg, setLookKey } from "./LookControls";

const BTN_LETTER: Record<TrackButton, string> = { rec: "●", monitor: "I", solo: "S", mute: "M", phase: "Ø" };
/** Wat de kop verder kan tonen (de knoppen staan bij Buttons, met hun volgorde). */
const SHOW_PARTS: TrackPart[] = ["input", "takeCount", "lanes", "volume", "pan", "inserts"];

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
      <ButtonOrder s={s} />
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

/** Wat de kop verder toont: aan of uit (een klik op het onderdeel zelf doet hetzelfde). */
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

/** De knoppen van de spoorkop: volgorde en aan of uit. */
function ButtonOrder({ s }: { s: StudioDict }) {
  const l = useLayout();
  const look = cleanLook(l.look);
  return (
    <Field name={CZ.btnOrder} setting="tracks.btnOrder">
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
    </Field>
  );
}

/** De vakken van de strook van boven naar onder, verborgen of niet (de fader blijft altijd). */
function MixSections({ look }: { look: Look }) {
  return (
    <Field name={CZ.mixSections} setting="tracks.mixOrder">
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
    </Field>
  );
}
