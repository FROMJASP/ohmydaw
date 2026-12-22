"use client";

// Plug-ins kiezen (3-12-2026, uit de testronde: honderden UADx-plug-ins in één lijst die
// niet scrolde). Een los venster: zoeken, per maker, één regel per plug-in met zijn
// formaten als knopjes (klik op de regel neemt CLAP, dan VST3, dan AU), en tijdens het
// zoeken de voortgang met een knop om te stoppen.

import { araFeature } from "@/lib/ara";
import { ARA } from "@/i18n/ara";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import type { PluginInfo } from "@/lib/engine";
import { groupPlugins, isEffectPlugin, useFreshPlugins, usePluginLibrary } from "@/lib/pluginLibrary";
import { PluginScanBar } from "./PluginFolders";
import { useDragWindow } from "./useDragWindow";

const FORMAT_LABEL: Record<string, string> = { clap: "CLAP", vst3: "VST3", au: "AU" };

export function PluginPicker({ s, mode, title, onPick, onClose }: {
  s: StudioDict;
  mode: "effect" | "instrument";
  title: string;
  onPick(p: PluginInfo): void;
  onClose(): void;
}) {
  const { lib, scanning } = usePluginLibrary();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const win = useDragWindow("plugins", 440);

  useFreshPlugins(true);

  const rows = useMemo(() => {
    const wanted = (lib?.plugins ?? []).filter((p) => (mode === "effect" ? isEffectPlugin(p) : !isEffectPlugin(p)));
    const needle = q.trim().toLowerCase();
    return groupPlugins(wanted).filter((g) => !needle || g.name.toLowerCase().includes(needle) || g.vendor.toLowerCase().includes(needle));
  }, [lib, mode, q]);

  const pick = (p: PluginInfo) => {
    onPick(p);
    onClose();
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector(".plugfold")) return; // het venster met de mappen ligt erboven
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setAt((i) => Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
      } else if (e.key === "Enter" && rows[at]) {
        e.preventDefault();
        e.stopPropagation();
        pick(rows[at].versions[0]);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-row="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  return (
    <div className="plugpick" role="dialog" style={{ ...win.style, width: 440 }}>
      <div className="pp-h" {...win.handle}>
        <b>{title}</b>
        <button className="x" title={s.close} onClick={onClose}>×</button>
      </div>
      <input
        className="field pp-q"
        autoFocus
        placeholder={s.ppSearch}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setAt(0);
        }}
      />
      <div className="pp-list" ref={listRef}>
        {rows.length === 0 && <div className="pp-empty">{scanning ? s.fxScanning : q ? s.clipsNone : s.ppNone}</div>}
        {rows.map((g, i) => {
          const head = i === 0 || rows[i - 1].vendor !== g.vendor ? <div key={`v:${g.vendor}`} className="pp-vendor">{g.vendor || "–"}</div> : null;
          return [
            head,
            <div key={`${g.vendor}:${g.name}`} data-row={i} className={`pp-row ${i === at ? "on" : ""}`} onMouseEnter={() => setAt(i)} onClick={() => pick(g.versions[0])}>
              <span className="pp-name">{g.name}{g.versions.some((v) => araFeature(v.features)) && <span className="pp-ara" title={ARA.tagHint}>{ARA.tag}</span>}</span>
              <span className="pp-formats">
                {g.versions.map((v) => (
                  <button
                    key={v.format + v.id}
                    className="pp-fmt"
                    title={v.path || v.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      pick(v);
                    }}
                  >
                    {FORMAT_LABEL[v.format] ?? v.format.toUpperCase()}
                  </button>
                ))}
              </span>
            </div>,
          ];
        })}
      </div>
      <PluginScanBar count={rows.length} />
    </div>
  );
}
