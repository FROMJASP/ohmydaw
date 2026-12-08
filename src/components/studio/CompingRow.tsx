"use client";

// De comping-stijl kiezen (compStyle.ts, docs/comping.md): een rij in Customize > Layout, per indeling en dus per workspace.

import { COMP_STYLE, COMP_STYLES } from "@/lib/compStyle";
import { layoutNow, setLayout } from "@/lib/layout";
import { useLayout } from "./LayoutUI";
import { Field } from "./LookControls";

export function CompingRow({ label }: { label: string }) {
  const l = useLayout();
  const now = l.comping ?? "ohmydaw";
  return (
    <Field name={label} setting="layout.comping">
      <span className="cz-seg wrap">
        {COMP_STYLES.map((id) => (
          <button key={id} type="button" className={`lk-tile ${now === id ? "on" : ""}`} aria-pressed={now === id} data-comping={id} onClick={() => setLayout({ ...layoutNow(), comping: id })}>
            {COMP_STYLE[id].name}
          </button>
        ))}
      </span>
    </Field>
  );
}
