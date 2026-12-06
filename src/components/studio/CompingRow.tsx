"use client";

// De comping-stijl kiezen (compStyle.ts, docs/comping.md): een rij in Customize > Layout, per indeling en dus per workspace.

import { COMP_STYLE, COMP_STYLES } from "@/lib/compStyle";
import { layoutNow, setLayout } from "@/lib/layout";
import { useLayout } from "./LayoutUI";

export function CompingRow({ label }: { label: string }) {
  const l = useLayout();
  const now = l.comping ?? "ohmydaw";
  return (
    <div className="cz-row cz-comping" data-setting="layout.comping">
      <span className="cz-name">{label}</span>
      <span className="seg">
        {COMP_STYLES.map((id) => (
          <button key={id} className={`b ${now === id ? "on" : ""}`} data-comping={id} onClick={() => setLayout({ ...layoutNow(), comping: id })}>
            {COMP_STYLE[id].name}
          </button>
        ))}
      </span>
    </div>
  );
}
