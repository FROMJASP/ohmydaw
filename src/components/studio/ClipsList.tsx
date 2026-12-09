"use client";

// Clips: alle opnames en geïmporteerde bestanden van dit project in één lijst, zoals
// de Clips-lijst van Pro Tools (Jasper, 3-12-2026). Nieuwste bovenaan; wat nergens op
// de tijdlijn ligt is gedimd, wat niet op deze computer staat is rood. Klik kiest,
// spatie of het knopje luistert voor, slepen naar een spoor (of dubbelklik, Enter)
// legt hem op de tijdlijn.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Take } from "@/db/schema";
import type { StudioDict } from "@/i18n/studio";
import { playTake, type CompTransport } from "@/lib/comp";
import { takeSeconds } from "@/lib/regions";
import type { MenuItem } from "./ContextMenu";
import { ED } from "@/i18n/edits";
import { CAP } from "@/i18n/capture";
import { setDragName } from "@/lib/deviceDrop";

/** Het type bij slepen uit de lijst naar een spoor. */
export const TAKE_DRAG = "application/x-ohmydaw-take";

export interface ClipRow {
  take: Take;
  track: { name: string; color?: string } | null;
  used: boolean;
  missing: boolean;
  /** Een clip uit Capture: `take` is dan een kopie met de id, naam en lengte van de clip; dit is het stuk van de echte take. */
  capture?: { takeId: string; offset: number; length: number };
}

const time = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
};

/** Een stuk op de tijdlijn (region), voor de stand "stukken" van de lijst. */
export interface RegionRow {
  id: string;
  trackId: string;
  name: string;
  track: { name: string; color: string };
  /** Begin in maten (vanaf nul). */
  start: number;
  seconds: number;
}

export interface ClipsListProps {
  rows: ClipRow[]; regions: RegionRow[]; onPlace(take: Take): void; onRename(id: string, name: string): void;
  /** Een clip uit Capture uit de lijst halen (de take blijft). */
  onRemove?(id: string): void;
  /** Meer clips samen hernoemen (Shift- of Cmd/Ctrl-klik kiest er meer). */
  onRenameMany?(ids: string[]): void;
  /** Naar een stuk op de tijdlijn: kiezen en in beeld brengen. */
  onGo(r: RegionRow): void;
  openMenu(e: React.MouseEvent, items: MenuItem[]): void;
}

export function ClipsList({ s, rows, regions, onPlace, onRename, onRenameMany, onGo, openMenu, onRemove, query, onType, menuExtra, dots, onSel }: ClipsListProps & {
  /** De gekozen clip (de speler onderin de browser). */
  onSel?(id: string | null): void;
  s: StudioDict;
  /** Zoeken van buiten (de browser): dan geen eigen zoekveld. */
  query?: string;
  /** Een letter in de lijst: de browser begint met zoeken. */
  onType?(ch: string, selected: string | null): void;
  /** Iets achter de naam (de labels van de browser). */
  dots?(id: string): React.ReactNode;
  /** Extra regels onderaan het menu van een clip (labels van de browser). */
  menuExtra?(id: string): MenuItem[];
}) {
  const [editing, setEditing] = useState<string | null>(null);
  /** Bestanden (zoals de Clips-lijst van Pro Tools met alleen hele clips) of alle stukken op de tijdlijn. */
  const [mode, setMode] = useState<"files" | "regions">("files");
  const [selR, setSelR] = useState<string | null>(null);
  const [ownQ, setQ] = useState("");
  const q = query ?? ownQ;
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => onSel?.(sel), [sel, onSel]);
  /** Meer clips gekozen (Shift: reeks, Cmd/Ctrl: erbij); leeg of één is gewoon `sel`. */
  const [multi, setMulti] = useState<string[]>([]);
  const [playing, setPlaying] = useState<string | null>(null);
  const [onlyUnused, setOnlyUnused] = useState(false);
  const player = useRef<CompTransport | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => (!onlyUnused || !r.used) && (!needle || r.take.name.toLowerCase().includes(needle) || r.track?.name.toLowerCase().includes(needle)))
      .sort((a, b) => new Date(b.take.createdAt).getTime() - new Date(a.take.createdAt).getTime());
  }, [rows, q, onlyUnused]);

  const shownRegions = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return regions
      .filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.track.name.toLowerCase().includes(needle))
      .sort((a, b) => a.start - b.start || a.track.name.localeCompare(b.track.name));
  }, [regions, q]);

  const stop = () => {
    player.current?.stop();
    player.current = null;
    setPlaying(null);
  };
  useEffect(() => () => player.current?.stop(), []);
  const listen = async (id: string) => {
    if (playing === id) return stop();
    stop();
    setPlaying(id);
    const cap = rows.find((r) => r.take.id === id)?.capture;
    const p = await playTake(cap?.takeId ?? id, () => setPlaying((cur) => (cur === id ? null : cur)), cap).catch(() => null);
    if (!p) setPlaying(null);
    player.current = p;
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    const i = shown.findIndex((r) => r.take.id === sel);
    if (onType && e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      onType(e.key, sel);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      const n = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (n) {
        setSel(n.take.id);
        setMulti([]);
      }
    } else if (e.key === " " && sel) {
      e.preventDefault();
      e.stopPropagation();
      void listen(sel);
    } else if (e.key === "F2" && sel) {
      e.preventDefault();
      if (multi.length > 1 && onRenameMany) renameMany(multi);
      else setEditing(sel);
    } else if (e.key === "Enter" && sel) {
      e.preventDefault();
      e.stopPropagation();
      const r = shown[i];
      if (r && !r.missing) onPlace(r.take);
    }
  };

  const unused = rows.filter((r) => !r.used).length;
  /** Samen hernoemen in opnamevolgorde (oudste eerst), zodat "Take 1" de eerste opname is. */
  const renameMany = (ids: string[]) => {
    const at = (id: string) => new Date(rows.find((r) => r.take.id === id)?.take.createdAt ?? 0).getTime();
    onRenameMany?.([...ids].sort((a, b) => at(a) - at(b)));
  };
  return (
    <div className="clipslist" tabIndex={0} ref={listRef} onKeyDown={onKey}>
      <div className="clh">
        {query === undefined && <input className="field clq" placeholder={s.clipsSearch} value={q} onChange={(e) => setQ(e.target.value)} />}
        <span className="seg clmode">
          <button className={`b dark ${mode === "files" ? "on" : ""}`} title={s.clipsFiles} onClick={() => setMode("files")}>
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M2 1.5h5l3 3v6H2z" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
          <button className={`b dark ${mode === "regions" ? "on" : ""}`} title={s.clipsRegions} onClick={() => setMode("regions")}>
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M1 3h4v2H1zM6 3h5v2H6zM2 7h6v2H2z" fill="currentColor" /></svg>
          </button>
        </span>
        {mode === "files" && (unused > 0 || onlyUnused) && (
          <button className={`b dark clu ${onlyUnused ? "on" : ""}`} title={s.clipsUnused} onClick={() => setOnlyUnused((v) => !v)}>
            {unused}
          </button>
        )}
      </div>
      {mode === "regions" ? (
        <div className="clrows">
          {shownRegions.length === 0 && <div className="clempty">{regions.length ? s.clipsNone : s.clipsEmpty}</div>}
          {shownRegions.map((r) => (
            <div
              key={`${r.trackId}:${r.id}`}
              className={`clrow ${selR === r.id ? "on" : ""}`}
              onClick={() => {
                setSelR(r.id);
                onGo(r);
              }}
            >
              <span className="cldot" style={{ background: r.track.color }} />
              <span className="clname">{r.name}</span>
              <span className="cltrack">{r.track.name}</span>
              <span className="cllen num">{Math.floor(r.start) + 1}</span>
            </div>
          ))}
        </div>
      ) : (<>
      {shown.length === 0 && <div className="clempty">{rows.length ? s.clipsNone : s.clipsEmpty}</div>}
      <div className="clrows">
        {shown.map((r) => {
          const id = r.take.id;
          return (
            <div
              key={id}
              className={`clrow ${sel === id || multi.includes(id) ? "on" : ""} ${r.used ? "" : "unused"} ${r.missing ? "missing" : ""}`}
              draggable={!r.missing && editing !== id}
              title={r.missing ? s.clipsMissing : r.used ? undefined : s.clipsUnused}
              onClick={(e) => {
                if (e.shiftKey && sel) {
                  const a = shown.findIndex((x) => x.take.id === sel);
                  const b = shown.findIndex((x) => x.take.id === id);
                  setMulti(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.take.id));
                } else if (e.metaKey || e.ctrlKey) {
                  const base = multi.length ? multi : sel ? [sel] : [];
                  setMulti(base.includes(id) ? base.filter((x) => x !== id) : [...base, id]);
                  setSel(id);
                } else {
                  setSel(id);
                  setMulti([]);
                }
                listRef.current?.focus();
              }}
              onDoubleClick={(e) => {
                // Dubbelklik op de naam hernoemt, elders legt hem op de tijdlijn.
                if ((e.target as Element).closest(".clname")) return setEditing(id);
                if (!r.missing) onPlace(r.take);
              }}
              onContextMenu={(e) => {
                const many = multi.length > 1 && multi.includes(id) ? multi : null;
                if (!many) {
                  setSel(id);
                  setMulti([]);
                }
                if (many && onRenameMany) return openMenu(e, [
                  { kind: "title", label: `${many.length} CLIPS` },
                  { label: ED.renameMany(many.length, "clips"), hint: "F2", onClick: () => renameMany(many) },
                ]);
                openMenu(e, [
                  { kind: "title", label: r.take.name },
                  { label: s.clipsPlace, disabled: r.missing, onClick: () => onPlace(r.take) },
                  { label: s.clipsListen, disabled: r.missing, onClick: () => void listen(id) },
                  { label: s.clipsRename, hint: "F2", onClick: () => setEditing(id) },
                  ...(r.capture && onRemove ? [{ label: CAP.remove, onClick: () => onRemove(id) }] : []),
                  ...(menuExtra?.(id) ?? []),
                ]);
              }}
              onDragStart={(e) => {
                setSel(id);
                setDragName(r.take.name);
                e.dataTransfer.setData(TAKE_DRAG, id);
                e.dataTransfer.effectAllowed = "copy";
              }}
            >
              <button
                className={`clplay ${playing === id ? "on" : ""}`}
                disabled={r.missing}
                onClick={(e) => {
                  e.stopPropagation();
                  setSel(id);
                  void listen(id);
                }}
              >
                {playing === id ? (
                  <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><rect x="2" y="2" width="6" height="6" fill="currentColor" /></svg>
                ) : (
                  <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><path d="M2.5 1.5v7l6-3.5z" fill="currentColor" /></svg>
                )}
              </button>
              <span className={`cldot ${r.capture ? "cap" : ""}`} title={r.capture ? CAP.tag : undefined} style={{ background: r.track?.color ?? "#777" }} />
              {editing === id ? (
                <input
                  className="clname edit"
                  autoFocus
                  defaultValue={r.take.name}
                  maxLength={120}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    onRename(id, e.target.value);
                    setEditing(null);
                    listRef.current?.focus();
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      setEditing(null);
                      listRef.current?.focus();
                    }
                  }}
                />
              ) : (
                <span className="clname">{r.take.name}</span>
              )}
              {dots?.(id)}
              <span className="cltrack">{r.track?.name ?? ""}</span>
              <span className="cllen num">{time(takeSeconds(r.take))}</span>
            </div>
          );
        })}
      </div>
      </>)}
    </div>
  );
}
