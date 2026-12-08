"use client";

// Eén keuze van het uiterlijk als een rij compacte knoppen (8-12-2026, ronde "rustig en eerlijk"; tot dan grote tegels met
// een natekening). Aanwijzen of focus zet de waarde al op <html>: de studio erachter en het echte voorbeeld in Customize
// (RealPreview.tsx) tonen hem meteen; weggaan zet terug. Elke keuze staat op één plek (docs/customize.md).

import { useEffect } from "react";
import { TH } from "@/i18n/themes";
import { applyLook, cleanLook, type Look } from "@/lib/look";
import { layoutNow, setLayout } from "@/lib/layout";
import { useLayout } from "./LayoutUI";

const ATTR: Partial<Record<keyof Look, string>> = { velocity: "vel", mixWidth: "mixw" };
/** De keuzes met één waarde (de volgordes hebben hun eigen lijst in TracksCustomizer.tsx). */
export type SimpleLookKey = Exclude<keyof Look, "btnOrder" | "mixOrder" | "mixHide">;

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

/** Een rij in Customize: naam links, de keuze rechts. */
export function Field({ name, setting, title, children }: { name: string; setting?: string; title?: string; children: React.ReactNode }) {
  return (
    <div className="lk-row" data-setting={setting} title={title}>
      <span className="lk-name">{name}</span>
      <span className="lk-ctl">{children}</span>
    </div>
  );
}

/** Gesegmenteerde knoppen; `preview` laat aanwijzen de waarde al tonen. */
export function Seg<T extends string>({ values, value, label, onPick, onPreview }: {
  values: readonly T[];
  value: T;
  label(v: T): string;
  onPick(v: T): void;
  onPreview?(v: T | null): void;
}) {
  return (
    <span className="cz-seg">
      {values.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          className={`lk-tile ${value === v ? "on" : ""}`}
          data-v={v}
          onMouseEnter={() => onPreview?.(v)}
          onMouseLeave={() => onPreview?.(null)}
          onFocus={() => onPreview?.(v)}
          onBlur={() => onPreview?.(null)}
          onClick={() => onPick(v)}
        >{label(v)}</button>
      ))}
    </span>
  );
}

export function LookRow<K extends SimpleLookKey>({ k, values }: { k: K; values: readonly Look[K][] }) {
  const layout = useLayout();
  const look = cleanLook(layout.look);
  const attr = ATTR[k] ?? k;
  // Gaat het venster dicht terwijl de muis op een knop staat, dan krijgt de studio zijn eigen uiterlijk terug.
  useEffect(() => () => previewAttr(attr, null), [attr]);
  return (
    <Field name={TH.lookNames[k]} setting={`look.${k}`} title={TH.lookTips[k]}>
      <Seg<string>
        values={values as readonly string[]}
        value={String(look[k])}
        label={(v) => lookLabel(k, v as Look[K])}
        onPick={(v) => setLookKey(k, v as Look[K])}
        onPreview={(v) => previewAttr(attr, v)}
      />
    </Field>
  );
}
