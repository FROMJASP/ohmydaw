"use client";

// Eén keuze van het uiterlijk als rij tegels: elke tegel een getekend stukje studio met precies die waarde
// (LookPreview.tsx) en een kort woord eronder. Aanwijzen laat de studio erachter de keuze al tonen; weggaan
// zet terug. Gebruikt door Customize > Theme (tijdlijn en clips), Track headers (spoorkop) en Preferences
// (meeschuiven): elke keuze staat op één plek (docs/customize.md).

import { useEffect, useMemo } from "react";
import { TH } from "@/i18n/themes";
import { applyLook, cleanLook, type Look } from "@/lib/look";
import { layoutNow, setLayout } from "@/lib/layout";
import { activeThemeId, themeById, useThemes } from "@/lib/theme";
import { DEFAULT_THEME } from "@/lib/themes";
import { ACCENT_SWATCH, useLayout } from "./LayoutUI";
import { MiniMixer, MiniScroll, MiniStudio, MiniVelocity, paletteOf, type Focus, type Palette } from "./LookPreview";

/** De kleuren van het thema dat nu actief is (met de accentkleur van de indeling). */
export function useActivePalette(): Palette {
  const l = useLayout();
  const { own } = useThemes();
  const id = l.theme ?? activeThemeId();
  return useMemo(() => paletteOf(themeById(id) ?? DEFAULT_THEME, l.accent !== "neutral" ? ACCENT_SWATCH[l.accent] : undefined), [id, own, l.accent]); // eslint-disable-line react-hooks/exhaustive-deps
}

const ATTR: Partial<Record<keyof Look, string>> = { velocity: "vel", mixWidth: "mixw" };
/** De keuzes met één waarde (de volgordes hebben hun eigen lijst in TracksCustomizer.tsx). */
export type SimpleLookKey = Exclude<keyof Look, "btnOrder" | "mixOrder" | "mixHide">;
const FOCUS: Record<SimpleLookKey, Focus> = {
  clips: "clip", title: "clip", wave: "clip", corners: "clip", inset: "lanes", grid: "lanes", selection: "lanes", playhead: "lanes",
  velocity: "clip", scroll: "lanes", density: "head", buttons: "head", names: "head", strip: "head", mixWidth: "all",
};

/** Een keuze even op de studio zetten (aanwijzen); null zet het uiterlijk van de indeling terug. */
function previewAttr(attr: string, v: string | null) {
  if (typeof document === "undefined") return;
  if (v === null) applyLook(cleanLook(layoutNow().look));
  else document.documentElement.dataset[attr] = v;
}

export function setLookKey<K extends keyof Look>(k: K, v: Look[K]) {
  const l = layoutNow();
  setLayout({ ...l, look: { ...cleanLook(l.look), [k]: v } });
}

export function lookLabel<K extends SimpleLookKey>(k: K, v: Look[K]): string {
  return k === "velocity" && v === "bar" ? TH.velBar : (TH.lookValuesBy[k]?.[v as string] ?? TH.lookValues[v as string] ?? String(v));
}

export function LookRow<K extends SimpleLookKey>({ k, values, p }: { k: K; values: readonly Look[K][]; p: Palette }) {
  const layout = useLayout();
  const look = cleanLook(layout.look);
  const attr = ATTR[k] ?? k;
  const show = (v: Look[K] | null) => previewAttr(attr, v === null ? null : String(v));
  // Gaat het venster dicht terwijl de muis op een tegel staat, dan krijgt de studio zijn eigen uiterlijk terug.
  useEffect(() => () => previewAttr(attr, null), [attr]);
  return (
    <div className="lk-row thm-look" data-setting={`look.${k}`} title={TH.lookTips[k]}>
      <span className="lk-name">{TH.lookNames[k]}</span>
      <span className="lk-tiles">
        {values.map((v) => (
          <button
            key={v}
            aria-pressed={look[k] === v}
            className={`lk-tile ${look[k] === v ? "on" : ""}`}
            data-v={v}
            onMouseEnter={() => show(v)}
            onMouseLeave={() => show(null)}
            onFocus={() => show(v)}
            onBlur={() => show(null)}
            onClick={() => setLookKey(k, v)}
          >
            <span className="lk-pv">
              {k === "names" ? <span className="lk-duo"><MiniStudio p={p} look={{ ...look, [k]: v }} focus="head" /><MiniMixer p={p} look={{ ...look, [k]: v }} /></span> : k === "velocity" ? <MiniVelocity p={p} mode={v as Look["velocity"]} /> : k === "mixWidth" ? <MiniMixer p={p} look={{ ...look, [k]: v }} /> : k === "scroll" ? <MiniScroll p={p} mode={v as Look["scroll"]} /> : <MiniStudio p={p} look={{ ...look, [k]: v }} focus={FOCUS[k]} />}
            </span>
            <span className="lk-l">{lookLabel(k, v)}</span>
          </button>
        ))}
      </span>
    </div>
  );
}
