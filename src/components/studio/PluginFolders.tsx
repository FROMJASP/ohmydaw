"use client";

// Waar plug-ins gezocht worden (Jasper, 22-12-2026: "gebruikers hebben geen idee welke map wordt gescand"). Een los
// venster met de vaste mappen van het systeem, je eigen mappen, hoeveel er in elke map gevonden is en wat overgeslagen
// werd. `PluginScanBar` is dezelfde stand (aantal of voortgang, Rescan of Stop) voor de Browser en de kiezer.

import { useEffect, useState } from "react";
import { PF } from "@/i18n/pluginFolders";
import { BROWSER } from "@/i18n/browser";
import { engine } from "@/lib/engine";
import { addPluginFolder, groupPlugins, onOpenPluginFolders, openPluginFolders, removePluginFolder, scanPlugins, stopScan, useFreshPlugins, usePluginLibrary } from "@/lib/pluginLibrary";
import { useDragWindow } from "./useDragWindow";
import { useEscClose } from "./useEscClose";

/** Aantal of voortgang, met Rescan (of Stop) en, waar het past, de mappen. */
export function PluginScanBar({ count, folders = true }: { count?: number; folders?: boolean }) {
  const { lib, scanning, progress, error } = usePluginLibrary();
  const file = progress?.current && progress.current !== "au" ? progress.current.split(/[\\/]/).pop() : "";
  const n = count ?? groupPlugins(lib?.plugins ?? []).length;
  return (
    <div className={`pscan ${scanning ? "busy" : ""}`}>
      <span className="ps-t num" title={scanning ? progress?.current : (error ?? undefined)}>
        {scanning ? PF.scanning(progress?.done ?? 0, progress?.total ?? 0) : error ? PF.error : lib ? PF.count(n) : ""}
        {scanning && file && <small> {file}</small>}
      </span>
      <span className="ps-b">
        {scanning ? <button className="b dark" onClick={stopScan}>{PF.stop}</button> : <button className="b dark" onClick={() => void scanPlugins()}>{PF.rescan}</button>}
        {folders && <button className="b dark" onClick={openPluginFolders}>{PF.open}</button>}
      </span>
      {scanning && <i className="ps-bar" style={{ width: `${progress?.total ? Math.min(100, (progress.done / progress.total) * 100) : 0}%` }} />}
    </div>
  );
}

function FoldersWindow({ onClose }: { onClose(): void }) {
  const { lib, folders } = usePluginLibrary();
  const win = useDragWindow("plugin-folders", 480);
  useEscClose(onClose);
  useFreshPlugins(true);
  const plugins = lib?.plugins ?? [];
  const inside = (dir: string) => plugins.filter((p) => p.format !== "au" && (p.path.startsWith(`${dir}/`) || p.path.startsWith(`${dir}\\`))).length;
  return (
    <div className="plugpick plugfold" role="dialog" aria-label={PF.title} style={{ ...win.style, width: 480 }}>
      <div className="pp-h" {...win.handle}>
        <b>{PF.title}</b>
        <button className="x" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="pp-list">
        {folders?.folders.map((f) => (
          <div key={`${f.format}:${f.path}`} className={`pf-row ${f.exists ? "" : "off"}`} data-folder={f.path}>
            <span className="pf-tags">{(f.format ? [f.format] : ["vst3", "clap"]).map((x) => <i key={x}>{x.toUpperCase()}</i>)}</span>
            <button className="pf-path" disabled={!f.exists} title={f.exists ? `${BROWSER.reveal}: ${f.path}` : PF.missing} onClick={() => void engine.pluginsFolderReveal(f.path).catch(() => {})}>{f.path}</button>
            <span className="num pf-n">{f.exists ? inside(f.path) : "–"}</span>
            {f.format === null ? <button className="pf-x" title={PF.remove} aria-label={PF.remove} onClick={() => void removePluginFolder(f.path)}>×</button> : <span className="pf-x" />}
          </div>
        ))}
        {folders?.au && (
          <div className="pf-row">
            <span className="pf-tags"><i>AU</i></span>
            <span className="pf-path">{PF.au} <small>{PF.auFrom}</small></span>
            <span className="num pf-n">{plugins.filter((p) => p.format === "au").length}</span>
            <span className="pf-x" />
          </div>
        )}
        <button className="pf-add" onClick={() => void addPluginFolder(PF.add)}>+ {PF.add}</button>
        {!!lib?.failed.length && (
          <>
            <div className="pp-vendor">{PF.skipped}</div>
            {lib.failed.map((x) => <div key={x} className="pf-skip" title={x}>{x.split(/[\\/]/).pop()}</div>)}
          </>
        )}
      </div>
      <PluginScanBar folders={false} />
    </div>
  );
}

/** Eén venster per studio; Browser en kiezer openen het met `openPluginFolders`. */
export function PluginFoldersHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => onOpenPluginFolders(() => setOpen(true)), []);
  return open ? <FoldersWindow onClose={() => setOpen(false)} /> : null;
}
