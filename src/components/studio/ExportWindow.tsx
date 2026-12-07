"use client";

// Het exportvenster (docs/export.md). Bovenaan de vier doelen (Mix, Stems, Premaster, Master), daaronder het stuk
// als overzicht met het gebied dat je exporteert (slepen, afspelen, in een lus), dan twee groepen: Sound (wat bij
// het doel hoort) en File (naam met de echte bestandsnamen eronder, de map als pad). Rechtsboven presets. Spatie
// speelt het gebied, Enter exporteert, Esc sluit. Elk doel onthoudt zijn eigen instellingen (exportPlan.ts).

import type React from "react";
import { useEffect, useRef, useState } from "react";
import { EXPORT as T } from "@/i18n/export";
import { NAME_TOKENS, RATES, effective, previewFiles, rangeButton, type BarRange, type ExportSettings, type ExportTarget, type TargetSettings, type Tail } from "@/lib/exportPlan";
import { applyExportPreset, BUILT_IN_EXPORT_PRESETS, matchExportPreset, type ExportPreset } from "@/lib/exportPresets";
import type { ExportProgress, ExportResult } from "@/lib/exportJob";
import { LOUD_PRESETS } from "@/lib/loudness";
import { deleteExportPreset, pullPresets, renameExportPreset, saveExportPreset, useExportPresets } from "@/lib/presets";
import { ContextMenu, useContextMenu, type MenuItem } from "./ContextMenu";
import { askConfirm, askText } from "./Dialog";
import { ExportOverview, fmtSec, type OverviewData } from "./ExportOverview";
import { NumBox } from "./LoudnessMeter";
import "./export.css";

export interface ExportInfo {
  /** Het gebied dat nu geëxporteerd wordt, in maten. */
  range: BarRange;
  /** Het hele stuk, de selectie en de lus van het project (voor de knoppen). */
  song: BarRange;
  sel: BarRange | null;
  loop: BarRange | null;
  sections: string[];
  sectionSpans: BarRange[];
  overview: OverviewData;
  /** Het raster van de studio in maten (0: vrij). */
  grid: number;
  /** De stems die er nu zouden komen (naam, kleur). */
  stems: { id: string; name: string; color: string }[];
  projectRate: number;
  /** Een projectmap: Bounces kan. De naam van de map, voor het pad. */
  bounces: boolean;
  projectFolder: string | null;
  /** In de app: een map kiezen kan. */
  canPick: boolean;
  missing: boolean;
  project: string;
  names: { mix: string; click: string };
}

const ICON: Record<ExportTarget, React.ReactNode> = {
  mix: <path d="M1 13h4l3-9 4 18 4-14 3 8 3-5 3 4h8" />,
  stems: <path d="M2 5h30M2 11h30M2 17h30M2 23h30" strokeDasharray="7 3" />,
  premaster: (
    <>
      <path d="M2 13h3l3-6 4 12 4-9 3 6 3-4 3 3h7" />
      <path d="M2 3h30M2 23h30" strokeDasharray="2 2" />
    </>
  ),
  master: (
    <>
      <path d="M2 13h2l2-9 3 18 3-17 3 16 3-15 3 14 3-13 3 12 3-6h2" />
      <path d="M2 2h30M2 24h30" />
    </>
  ),
};

const khz = (r: number) => (r / 1000).toLocaleString("en", { maximumFractionDigits: 1 });

/** De korte samenvatting onder een doel. */
function summary(t: ExportTarget, p: TargetSettings, rate: number, stems: number): string {
  const e = effective(p, rate);
  const fmt = e.format === "mp3" ? `MP3 ${e.kbps}` : `${e.format.toUpperCase()} ${e.bits === 32 ? "32f" : e.bits}`;
  if (t === "stems") return `${stems} · ${p.dry ? T.dry : T.wet}`;
  if (t === "premaster") return `${p.headroom} dBFS · ${fmt}`;
  if (t === "master") return `${p.loudness.lufs} LUFS · ${fmt}`;
  return `${fmt} · ${khz(e.sampleRate)}k`;
}

function Seg<V extends string | number>({ value, options, onPick, disabled, label }: { value: V | null; options: { v: V; label: string; off?: boolean; title?: string }[]; onPick(v: V): void; disabled?: boolean; label?: string }) {
  return (
    <span className="xseg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={o.v === value} title={o.title} className={o.v === value ? "on" : ""} disabled={disabled || o.off} onClick={() => onPick(o.v)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

function Check({ on, label, onChange, disabled, title }: { on: boolean; label: string; onChange(v: boolean): void; disabled?: boolean; title?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} title={title} className={`xck${on ? " on" : ""}`} disabled={disabled} onClick={() => onChange(!on)}>
      {label}
    </button>
  );
}

const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
  <div className="xr">
    <span className="k">{k}</span>
    <span className="v">{children}</span>
  </div>
);

const LOOP_KEY = "ohmydaw-export-loop";

export function ExportWindow({
  settings: s,
  set,
  info,
  busy,
  result,
  error,
  playing,
  onRun,
  onCancel,
  onClose,
  onPickFolder,
  onReveal,
  onOpenFolder,
  onPlay,
  onSel,
}: {
  settings: ExportSettings;
  set(fn: (s: ExportSettings) => ExportSettings): void;
  info: ExportInfo;
  busy: ExportProgress | null;
  result: ExportResult | null;
  error: string | null;
  playing: boolean;
  onRun(): void;
  onCancel(): void;
  onClose(): void;
  onPickFolder(): void;
  onReveal(): void;
  /** De map waar het heen gaat openen in Finder of Verkenner. */
  onOpenFolder(): void;
  /** Het gebied afspelen (of stoppen), in een lus of met de naklank erachter. */
  onPlay(range: BarRange, loop: boolean): void;
  /** De tijdselectie van het project zetten (als het venster hem meeneemt). */
  onSel(r: BarRange): void;
}) {
  const target = s.target;
  const p = s.per[target];
  const e = effective(p, info.projectRate);
  const put = (patch: Partial<TargetSettings>) => set((x) => ({ ...x, per: { ...x.per, [x.target]: { ...x.per[x.target], ...patch } } }));
  const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  const folder: "bounces" | "folder" | "download" = s.folder === "bounces" && !info.bounces ? "download" : s.folder === "folder" && !s.folderPath ? "download" : s.folder;
  const zipped = target === "stems" && (p.zip || folder === "download");
  const files = previewFiles(s, { project: info.project, version: s.version + 1, date: new Date(), targets: T.targets, mix: info.names.mix, click: info.names.click }, info.stems.map((x) => x.name), zipped);
  const noStems = target === "stems" && info.stems.length === 0 && !p.withMix;
  const [loopPlay, setLoopPlayState] = useState(() => {
    try {
      return localStorage.getItem(LOOP_KEY) === "1";
    } catch {
      return false;
    }
  });
  const setLoopPlay = (v: boolean) => {
    setLoopPlayState(v);
    try {
      localStorage.setItem(LOOP_KEY, v ? "1" : "0");
    } catch {}
  };
  const nameRef = useRef<HTMLInputElement>(null);
  const r = info.range;
  const which = rangeButton(r, info.song, info.sel, info.loop, info.sectionSpans);
  const len = info.overview.secAt(r.to) - info.overview.secAt(r.from);

  /** Het gebied uit het overzicht: met "meenemen" de selectie van het project, anders los. */
  const setRange = (next: BarRange) => {
    if (s.syncSel) {
      onSel(next);
      set((x) => ({ ...x, range: "sel" }));
    } else set((x) => ({ ...x, range: "custom", custom: next }));
  };
  const pickSection = (i: number, extend: boolean) => {
    set((x) => {
      const cur = x.range === "markers" ? x.markers : { from: i, to: i };
      const markers = extend ? { from: Math.min(cur.from, i), to: Math.max(cur.to, i) } : { from: i, to: i };
      return { ...x, range: "markers", markers };
    });
  };

  // Toetsen: Esc sluit, Enter exporteert, spatie speelt het gebied (in plaats van het hele stuk). Vangen vóór de studio.
  const keys = useRef({ onClose, onRun, onPlay, busy, r, loopPlay, noStems });
  useEffect(() => {
    keys.current = { onClose, onRun, onPlay, busy, r, loopPlay, noStems };
  });
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const k = keys.current;
      if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (document.querySelector(".ctxmenu, .selmenu, .askover")) return; // eerst een open menu of vraag
      const el = ev.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (ev.key === "Escape") {
        if (k.busy) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        k.onClose();
      } else if (ev.key === "Enter") {
        if (el?.tagName === "BUTTON" && !el.classList.contains("xgo")) return; // Enter op een knop is die knop
        if (typing && !el.classList.contains("xname")) return; // een getalveld zet zijn waarde met Enter
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!k.busy && !k.noStems) k.onRun();
      } else if (ev.key === " " && !typing) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!k.busy) k.onPlay(k.r, k.loopPlay);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const insertToken = (tok: string) => {
    const el = nameRef.current;
    const at = el?.selectionStart ?? p.name.length;
    const end = el?.selectionEnd ?? at;
    const before = p.name.slice(0, at);
    const pad = before && !before.endsWith(" ") ? " " : "";
    const text = `${pad}{${tok}}`;
    put({ name: before + text + p.name.slice(end) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };

  const crumbs: { text: string; kind: "dir" | "here"; title?: string }[] = [];
  if (folder === "bounces") {
    if (info.projectFolder) crumbs.push({ text: info.projectFolder, kind: "dir" });
    crumbs.push({ text: T.bounces, kind: "here", title: T.bouncesTip });
  } else if (folder === "folder" && s.folderPath) {
    const parts = s.folderPath.split(/[\\/]/).filter(Boolean);
    if (parts.length > 1) crumbs.push({ text: parts[parts.length - 2], kind: "dir" });
    crumbs.push({ text: parts[parts.length - 1] ?? s.folderPath, kind: "here", title: s.folderPath });
  } else crumbs.push({ text: T.downloads, kind: "here" });
  // Stems los in een gekozen map komen in een eigen submap (exportJob.ts).
  if (folder === "folder" && files.sub) crumbs.push({ text: files.sub, kind: "dir" });

  return (
    <div className="win-overlay" onPointerDown={(ev) => ev.target === ev.currentTarget && !busy && onClose()}>
      <div className="win xwin xwin2" role="dialog" aria-label={T.title}>
        <div className="wt">
          <span>{T.title}</span>
          <span className="xsp" />
          <PresetMenu settings={s} set={set} disabled={!!busy} />
          <button className="b dark" disabled={!!busy} onClick={onClose} aria-label={T.close}>×</button>
        </div>
        <div className="xgoals" role="tablist">
          {(["mix", "stems", "premaster", "master"] as ExportTarget[]).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === target}
              className={`xgoal${t === target ? " on" : ""}`}
              disabled={!!busy}
              onClick={() => set((x) => ({ ...x, target: t }))}
            >
              <svg viewBox="0 0 34 26" aria-hidden>{ICON[t]}</svg>
              <span>
                <b>{T.targets[t]}</b>
                <i>{summary(t, s.per[t], info.projectRate, info.stems.length)}</i>
              </span>
            </button>
          ))}
        </div>
        <fieldset className="xbody" disabled={!!busy}>
          <ExportOverview data={info.overview} range={r} tailSec={s.tail} grid={info.grid} playing={playing} onRange={setRange} onSection={pickSection} />
          <div className="xline">
            <button type="button" className={`xplay${playing ? " on" : ""}`} aria-label={playing ? T.stop : T.play} title={`${playing ? T.stop : T.play} (Space)`} onClick={() => onPlay(r, loopPlay)}>
              <svg viewBox="0 0 12 12" aria-hidden>{playing ? <path d="M2.5 2.5h7v7h-7z" /> : <path d="M3 1.8v8.4L10 6z" />}</svg>
            </button>
            <button type="button" role="checkbox" aria-checked={loopPlay} className={`xplay${loopPlay ? " on" : ""}`} aria-label={T.loopPlay} title={T.loopPlay} onClick={() => setLoopPlay(!loopPlay)}>
              <svg viewBox="0 0 12 12" aria-hidden>
                <path d="M2 6.5V5a2 2 0 0 1 2-2h5M7.5 1.3 9.3 3 7.5 4.7M10 5.5V7a2 2 0 0 1-2 2H3M4.5 7.3 2.7 9l1.8 1.7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <Seg<string>
              label={T.range}
              value={which}
              onPick={(v) => {
                if (v.startsWith("s")) return pickSection(+v.slice(1), false);
                set((x) => ({ ...x, range: v as ExportSettings["range"] }));
              }}
              options={[
                { v: "song", label: T.ranges.song },
                { v: "sel", label: T.ranges.sel, off: !info.sel },
                { v: "loop", label: T.ranges.loop, off: !info.loop },
                ...info.sections.slice(0, 8).map((n, i) => ({ v: `s${i}`, label: n })),
              ]}
            />
            <span className="xsp" />
            <span className="xtime" data-testid="export-time">
              <b>{info.overview.label(r.from)} – {info.overview.label(r.to)}</b> · {fmtSec(len)}
            </span>
          </div>
          <div className="xline">
            <span className="xk">{T.tail}</span>
            <Seg<Tail> label={T.tail} value={s.tail} onPick={(tail) => set((x) => ({ ...x, tail }))} options={[{ v: 0, label: T.tailOff }, { v: 2, label: "2 s" }, { v: 5, label: "5 s" }, { v: -1, label: T.tailAuto }]} />
            <span className="xk">{T.silence}</span>
            <NumBox value={s.pre} min={0} max={10} unit={T.before} onChange={(pre) => set((x) => ({ ...x, pre }))} />
            <NumBox value={s.post} min={0} max={10} unit={T.after} onChange={(post) => set((x) => ({ ...x, post }))} />
            <span className="xsp" />
            <button
              type="button"
              role="checkbox"
              aria-checked={s.syncSel}
              className={`xsync${s.syncSel ? " on" : ""}`}
              title={T.syncTip}
              onClick={() => set((x) => (x.syncSel ? { ...x, syncSel: false, ...(x.range === "sel" && info.sel ? { range: "custom" as const, custom: info.sel } : {}) } : { ...x, syncSel: true }))}
            >
              <svg viewBox="0 0 14 14" aria-hidden>
                <path d="M6 8a2.5 2.5 0 0 0 3.5 0l2-2A2.5 2.5 0 0 0 8 2.5l-.6.6M8 6a2.5 2.5 0 0 0-3.5 0l-2 2A2.5 2.5 0 0 0 6 11.5l.6-.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                {!s.syncSel && <path d="M2 2l10 10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
              </svg>
              {s.syncSel ? T.syncSel : T.syncSelOff}
            </button>
          </div>
          <div className="xcards">
            <section className="xcard" aria-label={T.sound}>
              <h4>{T.sound}</h4>
              <Row k={T.format}>
                <Seg label={T.format} value={p.format} onPick={(format) => put({ format })} options={[{ v: "wav", label: "WAV" }, { v: "aiff", label: "AIFF" }, { v: "flac", label: "FLAC" }, { v: "mp3", label: "MP3" }]} />
                {p.format === "mp3" ? (
                  <Seg label="kbps" value={p.kbps} onPick={(kbps) => put({ kbps })} options={[{ v: 320, label: "320" }, { v: 256, label: "256" }, { v: 192, label: "192" }]} />
                ) : (
                  <Seg label="bits" value={e.bits} onPick={(bits) => put({ bits })} options={[{ v: 16, label: "16" }, { v: 24, label: "24" }, { v: 32, label: T.float, off: p.format !== "wav" }]} />
                )}
              </Row>
              <Row k={T.rate}>
                <Seg
                  label={T.rate}
                  value={p.rate}
                  onPick={(rate) => put({ rate })}
                  options={[{ v: 0, label: T.projectRate(khz(info.projectRate)) }, ...RATES.map((x) => ({ v: x as number, label: khz(x), off: p.format === "mp3" && x > 48000 }))]}
                />
              </Row>
              <Row k={T.channels}>
                <Seg label={T.channels} value={p.mono ? "m" : "s"} onPick={(v) => put({ mono: v === "m" })} options={[{ v: "s", label: T.stereo }, { v: "m", label: T.mono }]} />
                {e.bits === 16 && p.format !== "mp3" && <Check on={p.dither} label={T.dither} onChange={(dither) => put({ dither })} />}
              </Row>
              {target === "mix" && (
                <>
                  <Row k={T.normalize}>
                    <Seg
                      label={T.normalize}
                      value={p.normalize.kind}
                      onPick={(k) => put({ normalize: k === "peak" ? { kind: "peak", db: -1 } : k === "lufs" ? { kind: "lufs", lufs: -14, ceiling: -1 } : { kind: "off" } })}
                      options={[{ v: "off", label: T.normOff }, { v: "peak", label: T.normPeak }, { v: "lufs", label: T.normLufs }]}
                    />
                    {p.normalize.kind === "peak" && <NumBox value={p.normalize.db} min={-30} max={0} unit="dBFS" onChange={(db) => put({ normalize: { kind: "peak", db } })} />}
                    {p.normalize.kind === "lufs" && (
                      <>
                        <NumBox value={p.normalize.lufs} min={-40} max={-5} unit="LUFS" onChange={(lufs) => put({ normalize: { kind: "lufs", lufs, ceiling: p.normalize.kind === "lufs" ? p.normalize.ceiling : -1 } })} />
                        <NumBox value={p.normalize.ceiling} min={-12} max={0} unit="dBTP" onChange={(ceiling) => put({ normalize: { kind: "lufs", lufs: p.normalize.kind === "lufs" ? p.normalize.lufs : -14, ceiling } })} />
                      </>
                    )}
                  </Row>
                  <Row k={T.include}>
                    <Check on={p.click} label={T.click} onChange={(click) => put({ click })} />
                  </Row>
                </>
              )}
              {target === "stems" && (
                <>
                  <Row k={T.stems}>
                    <Seg label={T.stems} value={p.stemsBy} onPick={(stemsBy) => put({ stemsBy })} options={[{ v: "tracks", label: T.byTracks }, { v: "groups", label: T.byGroups }]} />
                    <Seg label={T.dry} value={p.dry ? "d" : "w"} onPick={(v) => put({ dry: v === "d" })} options={[{ v: "d", label: T.dry }, { v: "w", label: T.wet }]} />
                  </Row>
                  <Row k={T.include}>
                    <Check on={p.withMix} label={T.withMix} onChange={(withMix) => put({ withMix })} />
                    <Check on={p.click} label={T.click} onChange={(click) => put({ click })} />
                    <Check on={p.zip} label={T.zip} onChange={(zip) => put({ zip })} />
                  </Row>
                  <div className="xtrks">
                    {info.stems.length ? (
                      info.stems.map((x) => (
                        <span key={x.id} style={{ "--c": x.color } as React.CSSProperties}>{x.name}</span>
                      ))
                    ) : (
                      <span className="dim">{T.noStems}</span>
                    )}
                  </div>
                </>
              )}
              {target === "premaster" && (
                <Row k={T.headroom}>
                  <NumBox value={p.headroom} min={-24} max={0} unit={T.peakUnit} onChange={(headroom) => put({ headroom })} />
                  <Check on={p.bypassLimiter} label={T.bypassLimiter} onChange={(bypassLimiter) => put({ bypassLimiter })} />
                </Row>
              )}
              {target === "master" && (
                <>
                  <Row k={T.loudness}>
                    <Seg
                      label={T.loudness}
                      value={LOUD_PRESETS.find((x) => x.lufs === p.loudness.lufs)?.id ?? "custom"}
                      onPick={(id) => {
                        const pr = LOUD_PRESETS.find((x) => x.id === id);
                        put({ loudness: pr ? { lufs: pr.lufs, ceiling: p.loudness.ceiling } : { ...p.loudness, lufs: -18 } });
                      }}
                      options={[...LOUD_PRESETS.map((x) => ({ v: x.id as string, label: `${T.presets[x.id]} ${x.lufs}` })), { v: "custom", label: T.custom }]}
                    />
                  </Row>
                  <Row k={T.ceiling}>
                    {!LOUD_PRESETS.some((x) => x.lufs === p.loudness.lufs) && (
                      <NumBox value={p.loudness.lufs} min={-40} max={-5} unit="LUFS" onChange={(lufs) => put({ loudness: { ...p.loudness, lufs } })} />
                    )}
                    <NumBox value={p.loudness.ceiling} min={-12} max={0} unit="dBTP" onChange={(ceiling) => put({ loudness: { ...p.loudness, ceiling } })} />
                  </Row>
                </>
              )}
            </section>
            <section className="xcard" aria-label={T.file}>
              <h4>{T.file}</h4>
              <Row k={T.name}>
                <input ref={nameRef} className="xname" value={p.name} spellCheck={false} onChange={(ev) => put({ name: ev.target.value })} aria-label={T.name} />
              </Row>
              <Row k="">
                <span className="xtoks">
                  {NAME_TOKENS.map((k) => (
                    <button key={k} type="button" className="xtok" onClick={() => insertToken(k)}>+{k}</button>
                  ))}
                </span>
                <Check on={s.stamp} label={T.stamp} onChange={(stamp) => set((x) => ({ ...x, stamp }))} />
              </Row>
              <Row k={T.savesAs}>
                <span className="xfiles" data-testid="export-files">
                  {files.names.map((n) => (
                    <span key={n}>{n}</span>
                  ))}
                  {files.total > files.names.length && <i>{T.more(files.total - files.names.length)} · {T.files(files.total)}</i>}
                </span>
              </Row>
              <Row k={T.folder}>
                <Seg<string>
                  label={T.folder}
                  value={folder}
                  onPick={(v) => {
                    if (v === "folder") {
                      if (s.folderPath && s.folder !== "folder") set((x) => ({ ...x, folder: "folder" }));
                      else onPickFolder();
                    } else set((x) => ({ ...x, folder: v as "bounces" | "download" }));
                  }}
                  options={[
                    ...(info.bounces ? [{ v: "bounces", label: T.bounces, title: T.bouncesTip }] : []),
                    ...(info.canPick ? [{ v: "folder", label: s.folderPath ? (s.folderPath.split(/[\\/]/).pop() ?? T.otherFolder) : T.otherFolder, title: s.folderPath ?? undefined }] : []),
                    { v: "download", label: T.downloads },
                  ]}
                />
                {info.canPick && folder === "folder" && (
                  <button type="button" className="xsmall" onClick={onPickFolder}>{T.choose}</button>
                )}
              </Row>
              <Row k="">
                <span className="xcrumb" data-testid="export-path">
                  <svg viewBox="0 0 13 13" aria-hidden><path d="M1 3h4l1 1.5h6V11H1z" /></svg>
                  {crumbs.map((c, i) => (
                    <span key={i} className={`c ${c.kind}`} title={c.title}>{c.text}<b>▸</b></span>
                  ))}
                  {files.names[0] !== undefined && <FileName name={files.names[0]} />}
                </span>
                {folder !== "download" && (
                  <button type="button" className="xsmall" title={T.openFolderTip} onClick={onOpenFolder}>{T.openFolder}</button>
                )}
              </Row>
              {folder !== "download" && (
                <Row k="">
                  <Check on={s.reveal} label={T.openWhenDone} onChange={(reveal) => set((x) => ({ ...x, reveal }))} />
                </Row>
              )}
            </section>
          </div>
        </fieldset>
        <div className="xfoot">
          {busy ? (
            <>
              <span className="dim xstep">{busy.label} {busy.total > 2 ? `${Math.min(busy.done + 1, busy.total)} / ${busy.total}` : ""}</span>
              <span className="xbar"><i style={{ width: `${Math.round((busy.done / Math.max(1, busy.total)) * 100)}%` }} /></span>
              <button className="b" onClick={onCancel}>{T.cancel}</button>
            </>
          ) : result ? (
            <>
              <span className="xmeas">
                <span title={result.where}>{result.files.length > 1 ? T.done(result.files.length) : result.where.split(/[\\/]/).pop()}</span>
                {result.lufs != null && <span>I <b>{result.lufs.toFixed(1)} LUFS</b></span>}
                {result.truePeak != null && <span>TP <b className={result.truePeak > 0 ? "hot" : ""}>{result.truePeak.toFixed(1)} dBTP</b></span>}
                <span>{fmtSec(result.seconds)}</span>
              </span>
              {result.where.includes("/") || result.where.includes("\\") ? <button className="b" onClick={onReveal}>{isMac ? T.reveal : T.revealWin}</button> : null}
              <button className="b on xgo" onClick={onRun}>{T.go} <kbd>⏎</kbd></button>
            </>
          ) : (
            <>
              <span className="xout">
                {error ? (
                  <span className="warn">{error}</span>
                ) : info.missing ? (
                  <span className="warn">{T.missing}</span>
                ) : (
                  <>
                    <b>{T.targets[target]}</b> · {fmtSec(len)}
                    {s.tail !== 0 ? ` + ${T.tailTag}` : ""} · {e.format === "mp3" ? `MP3 ${e.kbps}` : `${e.format.toUpperCase()} ${e.bits === 32 ? "32 float" : `${e.bits} bit`}`} {khz(e.sampleRate)} kHz
                    {target === "master" ? ` · ${p.loudness.lufs} LUFS` : ""}
                  </>
                )}
              </span>
              <button className="b on xgo" disabled={noStems} onClick={onRun}>{T.go} <kbd>⏎</kbd></button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Presets (docs/export.md): ingebouwd en eigen, bewaren, hernoemen en weggooien (rood). */
function PresetMenu({ settings: s, set, disabled }: { settings: ExportSettings; set(fn: (s: ExportSettings) => ExportSettings): void; disabled: boolean }) {
  const own = useExportPresets();
  const ctx = useContextMenu();
  useEffect(() => void pullPresets(), []);
  const current = matchExportPreset(s, [...own, ...BUILT_IN_EXPORT_PRESETS]);
  const items = (): MenuItem[] => {
    const row = (p: ExportPreset): MenuItem => ({ label: p.name, hint: T.targets[p.target], checked: current?.id === p.id, onClick: () => set((x) => applyExportPreset(x, p)) });
    const out: MenuItem[] = [{ kind: "title", label: T.builtIn }, ...BUILT_IN_EXPORT_PRESETS.map(row)];
    if (own.length) out.push({ kind: "title", label: T.mine }, ...own.map(row));
    out.push({ kind: "sep" }, {
      label: T.savePreset,
      onClick: async () => {
        const name = await askText(T.savePresetAsk, { title: T.savePreset, ok: T.savePresetOk });
        if (name?.trim()) saveExportPreset(name, s);
      },
    });
    if (current && !current.builtIn) {
      const p = current;
      out.push(
        {
          label: T.renamePreset(p.name),
          onClick: async () => {
            const name = await askText(T.renamePresetAsk, { title: T.renamePreset(p.name), value: p.name, ok: T.renamePresetOk });
            if (name?.trim()) renameExportPreset(p.id, name);
          },
        },
        {
          label: T.deletePreset(p.name),
          onClick: async () => {
            if (await askConfirm(T.deletePresetAsk(p.name), { title: T.deletePreset(p.name), ok: T.deletePresetOk, danger: true })) deleteExportPreset(p.id);
          },
        },
      );
    }
    return out;
  };
  return (
    <span className="xpre">
      <button type="button" className={current ? "on" : ""} disabled={disabled} title={T.presetsTitle} aria-label={T.presetsTitle} onClick={(e) => ctx.open(e, items())}>
        <svg viewBox="0 0 12 12" aria-hidden><path d="M2 3h8M2 6h8M2 9h5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
        <span>{current?.name ?? T.presetsNone}</span>
        <svg viewBox="0 0 8 8" width="7" height="7" aria-hidden><path d="M1 2.5 4 5.5 7 2.5" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
      </button>
      <ContextMenu menu={ctx.menu} onClose={ctx.close} />
    </span>
  );
}

/** Een bestandsnaam die in het midden inkort (… ervoor het eind met de extensie blijft altijd staan). */
function FileName({ name }: { name: string }) {
  const keep = Math.min(name.length, 14);
  return (
    <span className="c file" title={name}>
      <span className="a">{name.slice(0, name.length - keep)}</span>
      <span className="z">{name.slice(name.length - keep)}</span>
    </span>
  );
}
