"use client";

// Session View (docs/sessionview.md), zoals Ableton: een weergave naast Edit en Mix. Sporen als kolommen, scènes als
// rijen, rechts de Main-kolom met de scène-knoppen, onder elke kolom zijn stopknop met de voortgang, daaronder de mixer
// in dezelfde kolommen en onderin de clip of scène die gekozen is (Launch: modus, kwantisatie, legato, follow actions).
// Het rekenwerk staat in src/lib/sessionView.ts; EditWindow laat de motor de starts als tijdlijn spelen. Wat speelt en
// wacht tekent een eigen beeldlus buiten React (klassen `on`, `queued` en `--p` op de vakken).

import { useEffect, useRef, useState } from "react";
import { SV } from "@/i18n/sessionView";
import type { StudioDict } from "@/i18n/studio";
import { inkOn } from "@/lib/ink";
import { formatDb, formatPan } from "@/lib/mixer";
import { autoId } from "@/lib/autoLive";
import {
  ARRANGEMENT, FOLLOW_ACTIONS, LAUNCH_MODES, QUANTS, captureScene, deleteScene, duplicateScene, insertScene, nowPlaying,
  type FollowAction, type Launch, type LaunchMode, type Session, type SessionClip,
} from "@/lib/sessionView";
import type { MenuItem } from "./ContextMenu";
import { MeterFader } from "./MeterFader";
import { AutoNum, Knob, SendSlot, type StripSpec } from "./MixWindow";
import { Select } from "./Select";
import "./sessionview.css";

export interface SessionCol {
  id: string;
  name: string;
  color: string;
  armed: boolean;
  /** Het spoor heeft een instrument: dubbelklik op een leeg vak maakt een lege MIDI-clip (zoals Ableton). */
  midi?: boolean;
}
export type SessionPick = { track: string; scene: string } | { scene: string; track?: undefined } | null;

export interface SessionApi {
  pick: SessionPick;
  launchPick(): void;
  duplicate(): void;
  remove(): void;
  insert(): void;
}

export function SessionView({
  s, cols, strips, session, launches, pos, rec, recording, colors, apiRef,
  onLaunch, onRelease, onScene, onStopAll, onBack, onRec, onSlotRec, edit, openMenu, onToArrangement, canDrop, onDrop, onDeviceOver, onSelectTrack,
}: {
  s: StudioDict;
  cols: SessionCol[];
  /** De stroken van de Mix (stripsNow), voor de mixer onder de kolommen; de laatste is de master. */
  strips: StripSpec[];
  session: Session;
  launches: Launch[];
  /** Waar de playhead is (null: stil). */
  pos(): number | null;
  rec: boolean;
  recording: boolean;
  colors: readonly string[];
  apiRef: React.RefObject<SessionApi | null>;
  onLaunch(track: string, scene: string | null): void;
  /** Loslaten van een vak met Gate of Repeat. */
  onRelease(track: string, scene: string): void;
  onScene(scene: string): void;
  onStopAll(): void;
  onBack(): void;
  onRec(): void;
  onSlotRec(track: string, scene: string): void;
  edit(fn: (s: Session) => void, label: string): void;
  openMenu(e: React.MouseEvent, items: MenuItem[]): void;
  onToArrangement(track: string, scene: string): void;
  canDrop(dt: DataTransfer): boolean;
  onDrop(track: string, scene: string, dt: DataTransfer, copy: boolean, e: React.DragEvent): void;
  /** Een instrument of effect uit de browser boven een kolom: het label en of het mag (true: afgehandeld). */
  onDeviceOver?(track: string, e: React.DragEvent): boolean;
  onSelectTrack(track: string, e: React.MouseEvent): void;
}) {
  const [pick, setPick] = useState<SessionPick>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const live = useRef({ session, launches, pos });
  useEffect(() => {
    live.current = { session, launches, pos };
  });
  const scenes = session.scenes;
  const clipAt = (t: string, sc: string) => session.slots[t]?.[sc];
  const anyFollow = Object.values(session.slots).some((r) => Object.values(r).some((c) => c.follow));

  // Wat speelt en wat wacht: elke beeld, buiten React.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = root.current;
      if (!el) return;
      const { session: ss, launches: ll, pos: p } = live.current;
      const at = p();
      const now = at === null ? {} : nowPlaying(ss, ll, at);
      const waiting = new Map<string, string | null>();
      if (at !== null) for (const l of ll) if (l.at > at + 1e-6 && !l.auto) waiting.set(l.track, l.scene);
      el.querySelectorAll<HTMLElement>("[data-slot]").forEach((b) => {
        const [t, sc] = b.dataset.slot!.split(":");
        const on = now[t]?.scene === sc;
        const q = waiting.get(t) === sc;
        b.classList.toggle("on", on);
        b.classList.toggle("queued", q);
        if (on) b.style.setProperty("--p", String(now[t]!.phase));
      });
      // Een scène licht op als al zijn clips spelen.
      el.querySelectorAll<HTMLElement>(".svscene[data-scene]").forEach((b) => {
        const sc = b.dataset.scene!;
        const row = Object.keys(ss.slots).filter((t) => ss.slots[t][sc] && el.querySelector(`[data-slot="${t}:${sc}"]`));
        b.classList.toggle("on", row.length > 0 && row.every((t) => now[t]?.scene === sc));
      });
      el.querySelectorAll<HTMLElement>("[data-stop]").forEach((b) => {
        const t = b.dataset.stop!;
        const n = now[t];
        const playing = !!n && n.scene !== null && n.scene !== ARRANGEMENT;
        b.classList.toggle("playing", playing);
        b.classList.toggle("queued", waiting.has(t) && waiting.get(t) === null);
        b.style.setProperty("--p", playing ? String(n!.phase) : "0");
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const pickClip = pick?.track ? clipAt(pick.track, pick.scene) : undefined;
  const pickScene = pick && !pick.track ? scenes.find((x) => x.id === pick.scene) : undefined;
  const editClip = (fn: (c: SessionClip) => void, label: string) => {
    if (!pick?.track) return;
    const { track, scene } = pick;
    edit((ss) => {
      const c = ss.slots[track]?.[scene];
      if (c) fn(c);
    }, label);
  };

  // Toetsen (EditWindow stuurt Enter, Mod+D, Delete en Mod+I hierheen); pijltjes kiezen een ander vak.
  const api: SessionApi = {
    pick,
    launchPick: () => {
      if (!pick) return;
      if (pick.track) onLaunch(pick.track, clipAt(pick.track, pick.scene) ? pick.scene : null);
      else onScene(pick.scene);
    },
    duplicate: () => {
      if (!pick) return;
      if (!pick.track) return edit((ss) => void ssDup(ss, pick.scene), "Duplicate scene");
      const { track, scene } = pick;
      edit((ss) => {
        const c = ss.slots[track]?.[scene];
        if (!c) return;
        // Ableton: de kopie in het vak eronder (een nieuwe scène als die er niet is of vol is).
        const i = ss.scenes.findIndex((x) => x.id === scene);
        let next = ss.scenes[i + 1];
        if (!next || ss.slots[track]?.[next.id]) {
          next = { id: crypto.randomUUID(), name: String(ss.scenes.length + 1) };
          ss.scenes.splice(i + 1, 0, next);
        }
        ss.slots[track][next.id] = { ...structuredClone(c), id: crypto.randomUUID() };
      }, "Duplicate clip");
    },
    remove: () => {
      if (!pick) return;
      if (pick.track) edit((ss) => void (ss.slots[pick.track!] && delete ss.slots[pick.track!][pick.scene]), "Delete clip");
      else edit((ss) => ssDelete(ss, pick.scene), "Delete scene");
    },
    insert: () => edit((ss) => void ssInsert(ss, pick?.scene ?? null), "Insert scene"),
  };
  useEffect(() => {
    apiRef.current = api;
  });

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
    const dirs: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const d = dirs[e.key];
    if (!d || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    const si = Math.max(0, scenes.findIndex((x) => x.id === pick?.scene));
    // Nog niets gekozen: het eerste vak (zoals Ableton), daarna vanaf wat gekozen is.
    if (!pick) {
      const sc = scenes[0]?.id;
      if (sc) setPick(cols.length ? { track: cols[0].id, scene: sc } : { scene: sc });
      return;
    }
    const ti = pick.track ? cols.findIndex((c) => c.id === pick.track) : cols.length;
    const nsi = Math.max(0, Math.min(scenes.length - 1, si + d[1]));
    const nti = Math.max(0, Math.min(cols.length, ti + d[0]));
    const sc = scenes[nsi]?.id;
    if (!sc) return;
    setPick(nti >= cols.length ? { scene: sc } : { track: cols[nti].id, scene: sc });
  };

  const slotMenu = (e: React.MouseEvent, t: string, sc: string) => {
    e.preventDefault();
    setPick({ track: t, scene: sc });
    const c = clipAt(t, sc);
    if (!c) return openMenu(e, [{ label: SV.insertScene, onClick: () => edit((ss) => void ssInsert(ss, sc), "Insert scene") }]);
    openMenu(e, [
      { kind: "title", label: c.name },
      { label: SV.launchHint, onClick: () => onLaunch(t, sc) },
      { label: SV.duplicate, onClick: () => api.duplicate() },
      { label: SV.toArrangement, onClick: () => onToArrangement(t, sc) },
      { kind: "sep" },
      ...LAUNCH_MODES.map((m) => ({ label: SV.modes[m], checked: (c.mode ?? "trigger") === m, onClick: () => editClipAt(t, sc, (x) => void (x.mode = m === "trigger" ? undefined : m), "Launch mode") })),
      { label: SV.legato, checked: !!c.legato, onClick: () => editClipAt(t, sc, (x) => void (x.legato = x.legato ? undefined : true), "Legato") },
      { kind: "sep" },
      { label: SV.remove, danger: true, onClick: () => edit((ss) => void delete ss.slots[t][sc], "Delete clip") },
    ] as MenuItem[]);
  };
  // Zoals Ableton: dubbelklik op een leeg vak van een spoor met een instrument maakt een lege MIDI-clip van een maat.
  const newMidiClip = (c: SessionCol, sc: string) => {
    edit((ss) => {
      if (ss.slots[c.id]?.[sc] || !ss.scenes.some((x) => x.id === sc)) return;
      ss.slots[c.id] = { ...(ss.slots[c.id] ?? {}), [sc]: { id: uid(), name: c.name, kind: "midi", bars: 1, clip: { id: uid(), start: 0, bars: 1, notes: [] } } };
    }, "New clip");
    setPick({ track: c.id, scene: sc });
  };
  const editClipAt = (t: string, sc: string, fn: (c: SessionClip) => void, label: string) =>
    edit((ss) => {
      const c = ss.slots[t]?.[sc];
      if (c) fn(c);
    }, label);
  const sceneMenu = (e: React.MouseEvent, sc: string) => {
    e.preventDefault();
    setPick({ scene: sc });
    openMenu(e, [
      { kind: "title", label: scenes.find((x) => x.id === sc)?.name ?? "" },
      { label: SV.launchHint, onClick: () => onScene(sc) },
      { label: SV.rename, onClick: () => setRenaming(sc) },
      { label: SV.insertScene, onClick: () => edit((ss) => void ssInsert(ss, sc), "Insert scene") },
      { label: SV.duplicate, onClick: () => edit((ss) => void ssDup(ss, sc), "Duplicate scene") },
      { label: SV.capture, onClick: () => captureHere(sc) },
      { kind: "sep" },
      { label: SV.deleteScene, danger: true, onClick: () => edit((ss) => ssDelete(ss, sc), "Delete scene") },
    ] as MenuItem[]);
  };
  const captureHere = (sc: string) => {
    const at = pos();
    const now = at === null ? {} : nowPlaying(session, launches, at);
    const playing = Object.fromEntries(Object.entries(now).map(([t, v]) => [t, v.scene]));
    edit((ss) => void captureScene(ss, playing, sc, uid(), uid), "Capture scene");
  };

  // Slepen: een clip naar een ander vak (Alt of Cmd/Ctrl kopieert), of uit de browser en Clips.
  const dragOver = (e: React.DragEvent, key: string) => {
    if (!e.dataTransfer.types.includes(CLIP_DRAG) && !canDrop(e.dataTransfer)) return;
    // Uit de browser: de hele kolom licht op (het spoor), het label zegt wat er gebeurt.
    if (onDeviceOver?.(key.split(":")[0], e)) {
      const col = e.defaultPrevented ? `col:${key.split(":")[0]}` : null;
      if (over !== col) setOver(col);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = e.altKey || e.metaKey || e.ctrlKey ? "copy" : "move";
    if (over !== key) setOver(key);
  };
  const drop = (e: React.DragEvent, t: string, sc: string) => {
    e.preventDefault();
    setOver(null);
    const copy = e.altKey || e.metaKey || e.ctrlKey;
    const src = e.dataTransfer.getData(CLIP_DRAG);
    if (src) {
      const [ft, fs] = src.split(":");
      if (ft === t && fs === sc) return;
      edit((ss) => {
        const c = ss.slots[ft]?.[fs];
        if (!c) return;
        ss.slots[t] = { ...(ss.slots[t] ?? {}), [sc]: copy ? { ...structuredClone(c), id: crypto.randomUUID() } : c };
        if (!copy) delete ss.slots[ft][fs];
      }, copy ? "Copy clip" : "Move clip");
      setPick({ track: t, scene: sc });
      return;
    }
    onDrop(t, sc, e.dataTransfer, copy, e);
  };

  const stripOf = (id: string) => strips.find((x) => x.id === id);
  const master = strips.find((x) => x.master);
  const quant = session.quant ?? 1;

  return (
    <div className="sessview" ref={root} tabIndex={-1} onKeyDown={onKey} onPointerDown={(e) => !(e.target as HTMLElement).closest("input") && root.current?.focus({ preventScroll: true })}>
      <div className="svbar">
        <button className={`b dark svrec ${rec ? "on" : ""}`} aria-pressed={rec} title={SV.recHint} onClick={onRec}>
          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><circle cx="6" cy="6" r="4.5" fill="currentColor" /></svg>
          {SV.rec}
        </button>
        <button className="b dark svback" title={SV.backHint} onClick={onBack}>
          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M2 6h8M5 3 2 6l3 3" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
          {SV.back}
        </button>
        <span className="svq" title={SV.quant}>
          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M1 10h10M3 10V5M6 10V2M9 10V5" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
          <Select value={String(quant)} onChange={(e) => edit((ss) => void (ss.quant = Number(e.target.value) === 1 ? undefined : Number(e.target.value)), "Launch quantization")}>
            {QUANTS.map((q) => <option key={q} value={String(q)}>{SV.quantName(q)}</option>)}
          </Select>
        </span>
        {anyFollow && (
          <button className={`b dark svfollow ${session.follow === false ? "" : "on"}`} aria-pressed={session.follow !== false} title={SV.followOn} onClick={() => edit((ss) => void (ss.follow = ss.follow === false ? undefined : false), "Follow actions")}>
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M2 3h6l-2-2M10 9H4l2 2" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
            {SV.follow}
          </button>
        )}
        {recording && <span className="svrecnote">{SV.recording}</span>}
      </div>

      <div className="svscroll">
        <div className="svgrid" style={{ ["--cols" as string]: cols.length }}>
          {/* Koppen: de naam op de kleur van het spoor, rechts Main. */}
          <div className="svrow svhead">
            {cols.map((c) => (
              <button
                key={c.id}
                className={`svtitle ${over === `col:${c.id}` ? "over" : ""}`}
                style={{ ["--tc" as string]: c.color, ["--tci" as string]: inkOn(c.color) }}
                onClick={(e) => onSelectTrack(c.id, e)}
                onDragOver={(e) => dragOver(e, `${c.id}:`)}
                onDragLeave={() => over === `col:${c.id}` && setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  if (!e.dataTransfer.types.includes(CLIP_DRAG)) onDrop(c.id, "", e.dataTransfer, false, e);
                }}
              >
                {c.name}
              </button>
            ))}
            <div className="svtitle main">{SV.main}</div>
          </div>

          <div className="svscenes">
            {scenes.map((sc, si) => (
              <div key={sc.id} className={`svrow ${pick && !pick.track && pick.scene === sc.id ? "picked" : ""}`}>
                {cols.map((c) => {
                  const clip = clipAt(c.id, sc.id);
                  const key = `${c.id}:${sc.id}`;
                  const col = clip?.color ?? c.color;
                  const picked = pick?.track === c.id && pick.scene === sc.id;
                  return (
                    <div
                      key={c.id}
                      data-slot={key}
                      className={`svslot ${clip ? "full" : "empty"} ${picked ? "picked" : ""} ${over === key || over === `col:${c.id}` ? "over" : ""} ${clip?.follow ? "follows" : ""}`}
                      style={clip ? ({ "--cc": col, "--cci": inkOn(col) } as React.CSSProperties) : undefined}
                      draggable={!!clip}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(CLIP_DRAG, key);
                        e.dataTransfer.effectAllowed = "copyMove";
                      }}
                      onDragOver={(e) => dragOver(e, key)}
                      onDragLeave={() => over === key && setOver(null)}
                      onDrop={(e) => drop(e, c.id, sc.id)}
                      onClick={() => setPick({ track: c.id, scene: sc.id })}
                      onDoubleClick={() => !clip && c.midi && newMidiClip(c, sc.id)}
                      onContextMenu={(e) => slotMenu(e, c.id, sc.id)}
                    >
                      {clip ? (
                        <>
                          <button
                            className="svlaunch"
                            aria-label={SV.launchHint}
                            title={SV.launchHint}
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              setPick({ track: c.id, scene: sc.id });
                              onLaunch(c.id, sc.id);
                              const m = clip.mode ?? "trigger";
                              if (m === "gate" || m === "repeat") {
                                const up = () => {
                                  window.removeEventListener("pointerup", up);
                                  onRelease(c.id, sc.id);
                                };
                                window.addEventListener("pointerup", up);
                              }
                            }}
                          >
                            <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><path d="M2 1.2v7.6L8.6 5z" fill="currentColor" /></svg>
                          </button>
                          <span className="svname">{clip.name}</span>
                          <span className="svprog" aria-hidden />
                        </>
                      ) : c.armed ? (
                        <button className="svslotrec" aria-label={SV.recSlot} title={SV.recSlot} onClick={(e) => { e.stopPropagation(); onSlotRec(c.id, sc.id); }}>
                          <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><circle cx="5" cy="5" r="3.6" fill="currentColor" /></svg>
                        </button>
                      ) : (
                        <button className="svslotstop" aria-label={SV.stopHint} title={SV.stopHint} onClick={(e) => { e.stopPropagation(); onLaunch(c.id, null); }}>
                          <svg viewBox="0 0 6 6" width="6" height="6" aria-hidden><rect width="6" height="6" fill="currentColor" /></svg>
                        </button>
                      )}
                    </div>
                  );
                })}
                <div
                  className={`svscene ${pick && !pick.track && pick.scene === sc.id ? "picked" : ""}`}
                  style={sc.color ? ({ "--cc": sc.color, "--cci": inkOn(sc.color) } as React.CSSProperties) : undefined}
                  data-scene={sc.id}
                  onClick={() => setPick({ scene: sc.id })}
                  onDoubleClick={() => setRenaming(sc.id)}
                  onContextMenu={(e) => sceneMenu(e, sc.id)}
                >
                  <button className="svlaunch" aria-label={SV.sceneHint} title={SV.sceneHint} onClick={(e) => { e.stopPropagation(); setPick({ scene: sc.id }); onScene(sc.id); }}>
                    <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><path d="M2 1.2v7.6L8.6 5z" fill="currentColor" /></svg>
                  </button>
                  {renaming === sc.id ? (
                    <input
                      className="svrename"
                      autoFocus
                      defaultValue={sc.name}
                      maxLength={40}
                      onFocus={(e) => e.target.select()}
                      onBlur={(e) => {
                        setRenaming(null);
                        const v = e.target.value.trim();
                        if (v && v !== sc.name) edit((ss) => void (ss.scenes.find((x) => x.id === sc.id)!.name = v), "Rename scene");
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") e.currentTarget.blur();
                        if (e.key === "Escape") setRenaming(null);
                      }}
                    />
                  ) : (
                    // Een scène zonder eigen naam toont alleen zijn nummer (zoals Ableton).
                    <span className="svname">{sc.name === String(si + 1) ? "" : sc.name}</span>
                  )}
                  <span className="svnum num">{si + 1}</span>
                </div>
              </div>
            ))}
            <div className="svrow svadd">
              {cols.map((c) => <div key={c.id} className="svslot blank" onDoubleClick={() => api.insert()} />)}
              <button className="svscene add" title={SV.addScene} aria-label={SV.addScene} onClick={() => edit((ss) => void ssInsert(ss, null), "Insert scene")}>+</button>
            </div>
          </div>

          <div className="svfoot">
          {/* Stopknop per spoor met de voortgang van wat speelt; rechts Stop all clips. */}
          <div className="svrow svstops">
            {cols.map((c) => (
              <div key={c.id} className="svstopcell">
                <button className="svstop" data-stop={c.id} title={SV.stopHint} aria-label={SV.stopHint} onClick={() => onLaunch(c.id, null)}>
                  <svg viewBox="0 0 6 6" width="6" height="6" aria-hidden><rect width="6" height="6" fill="currentColor" /></svg>
                </button>
                <span className="svpie" data-stop={c.id} aria-hidden />
              </div>
            ))}
            <div className="svstopcell main">
              <button className="svstopall" title={SV.stopAll} aria-label={SV.stopAll} onClick={onStopAll}>
                <svg viewBox="0 0 14 10" width="13" height="9" aria-hidden><rect x="0.5" y="1.5" width="7" height="7" fill="currentColor" /><path d="M9.5 2h4M9.5 5h4M9.5 8h4" stroke="currentColor" strokeWidth="1.2" /></svg>
              </button>
            </div>
          </div>

          {/* De mixer in dezelfde kolommen (zoals de mixer van de Session View). */}
          <div className="svrow svmix mixer">
            {cols.map((c) => {
              const st = stripOf(c.id);
              return <div key={c.id} className="svstrip">{st && <MiniStrip st={st} s={s} />}</div>;
            })}
            <div className="svstrip main">{master && <MiniStrip st={master} s={s} />}</div>
          </div>
          </div>
        </div>
      </div>

      {/* Onderin: de gekozen clip of scène, zoals de Clip View met zijn Launch-vak. */}
      {pickClip && pick?.track && (
        <div className="svclip" onKeyDown={(e) => e.stopPropagation()}>
          <div className="svbox">
            <span className="svk">{SV.clip}</span>
            <input
              key={pickClip.id}
              className="svinput"
              defaultValue={pickClip.name}
              maxLength={40}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== pickClip.name) editClip((c) => void (c.name = v), "Rename clip");
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            <span className="svswatches" title={SV.color}>
              {colors.map((col) => (
                <button key={col} className={`svsw ${pickClip.color === col ? "on" : ""}`} style={{ background: col }} aria-label={col} onClick={() => editClip((c) => void (c.color = c.color === col ? undefined : col), "Clip color")} />
              ))}
            </span>
            <label className="svfield">
              <span className="svk">{SV.length}</span>
              <Select value={String(pickClip.bars)} onChange={(e) => editClip((c) => void (c.bars = Number(e.target.value)), "Clip length")}>
                {lengths(pickClip.bars).map((n) => <option key={n} value={String(n)}>{SV.bars(n)}</option>)}
              </Select>
            </label>
            <button className="b dark" onClick={() => onToArrangement(pick.track!, pick.scene)}>{SV.toArrangement}</button>
          </div>
          <div className="svbox">
            <span className="svk">{SV.launch}</span>
            <label className="svfield">
              <span className="svk">{SV.mode}</span>
              <Select value={pickClip.mode ?? "trigger"} onChange={(e) => editClip((c) => void (c.mode = e.target.value === "trigger" ? undefined : (e.target.value as LaunchMode)), "Launch mode")}>
                {LAUNCH_MODES.map((m) => <option key={m} value={m}>{SV.modes[m]}</option>)}
              </Select>
            </label>
            <label className="svfield">
              <span className="svk">{SV.quant}</span>
              <Select value={pickClip.quant === undefined ? "g" : String(pickClip.quant)} onChange={(e) => editClip((c) => void (c.quant = e.target.value === "g" ? undefined : Number(e.target.value)), "Clip quantization")}>
                <option value="g">{SV.global}</option>
                {QUANTS.map((q) => <option key={q} value={String(q)}>{SV.quantName(q)}</option>)}
              </Select>
            </label>
            <button className={`b dark ${pickClip.legato ? "on" : ""}`} aria-pressed={!!pickClip.legato} onClick={() => editClip((c) => void (c.legato = c.legato ? undefined : true), "Legato")}>{SV.legato}</button>
          </div>
          <div className="svbox">
            <span className="svk">{SV.follow}</span>
            <Select value={pickClip.follow?.a ?? "none"} onChange={(e) => editClip((c) => void (c.follow = withFollow(c, { a: e.target.value as FollowAction })), "Follow action")}>
              {FOLLOW_ACTIONS.map((a) => <option key={a} value={a}>{SV.actions[a]}</option>)}
            </Select>
            <label className="svfield">
              <span className="svk">{SV.chance}</span>
              <input
                key={`${pickClip.id}-ch`}
                className="svinput num short"
                type="number"
                min={0}
                max={100}
                step={5}
                defaultValue={pickClip.follow?.chance ?? 100}
                onBlur={(e) => editClip((c) => void (c.follow = withFollow(c, { chance: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })), "Follow chance")}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </label>
            <Select value={pickClip.follow?.b ?? "none"} onChange={(e) => editClip((c) => void (c.follow = withFollow(c, { b: e.target.value as FollowAction })), "Follow action")}>
              {FOLLOW_ACTIONS.map((a) => <option key={a} value={a}>{SV.actions[a]}</option>)}
            </Select>
            <label className="svfield">
              <span className="svk">{SV.after}</span>
              <Select value={String(pickClip.follow?.bars ?? 0)} onChange={(e) => editClip((c) => void (c.follow = withFollow(c, { bars: Number(e.target.value) || undefined })), "Follow time")}>
                <option value="0">{SV.linked}</option>
                {[0.25, 0.5, 1, 2, 4, 8, 16, 32].map((n) => <option key={n} value={String(n)}>{n < 1 ? SV.quantName(n) : SV.bars(n)}</option>)}
              </Select>
            </label>
            {(pickClip.follow?.a === "jump" || pickClip.follow?.b === "jump") && (
              <label className="svfield">
                <span className="svk">{SV.jumpTo}</span>
                <Select value={pickClip.follow?.jump ?? ""} onChange={(e) => editClip((c) => void (c.follow = withFollow(c, { jump: e.target.value || undefined })), "Follow jump")}>
                  <option value="">-</option>
                  {scenes.filter((x) => clipAt(pick.track!, x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
              </label>
            )}
          </div>
        </div>
      )}
      {pickScene && (
        <div className="svclip" onKeyDown={(e) => e.stopPropagation()}>
          <div className="svbox">
            <span className="svk">{SV.scene}</span>
            <input
              key={pickScene.id}
              className="svinput"
              defaultValue={pickScene.name}
              maxLength={40}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== pickScene.name) edit((ss) => void (ss.scenes.find((x) => x.id === pickScene.id)!.name = v), "Rename scene");
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            <span className="svswatches" title={SV.color}>
              {colors.map((col) => (
                <button key={col} className={`svsw ${pickScene.color === col ? "on" : ""}`} style={{ background: col }} aria-label={col} onClick={() => edit((ss) => { const x = ss.scenes.find((y) => y.id === pickScene.id)!; x.color = x.color === col ? undefined : col; }, "Scene color")} />
              ))}
            </span>
            <button className="b dark" onClick={() => edit((ss) => void ssDup(ss, pickScene.id), "Duplicate scene")}>{SV.duplicate}</button>
            <button className="b dark" onClick={() => captureHere(pickScene.id)}>{SV.capture}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Slepen van een clip tussen vakken: "spoor:scène". */
export const CLIP_DRAG = "application/x-ohmydaw-session-clip";

function lengths(cur: number): number[] {
  const out = new Set([1, 2, 4, 8, 16, 32, Math.round(cur * 1000) / 1000]);
  return [...out].sort((a, b) => a - b);
}
function withFollow(c: SessionClip, p: Partial<NonNullable<SessionClip["follow"]>>): SessionClip["follow"] {
  const f = { a: "none" as FollowAction, b: "none" as FollowAction, chance: 100, ...(c.follow ?? {}), ...p };
  if (f.a === "none" && f.b === "none") return undefined;
  return f;
}
const uid = () => crypto.randomUUID();
const ssInsert = (ss: Session, after: string | null) => insertScene(ss, after, uid());
const ssDup = (ss: Session, scene: string) => duplicateScene(ss, scene, uid(), uid);
const ssDelete = (ss: Session, scene: string) => deleteScene(ss, scene);

/** Een smalle strook onder een kolom: sends, pan, de knoppen, fader met meter en zijn waarde. */
function MiniStrip({ st, s }: { st: StripSpec; s: StudioDict }) {
  return (
    <div className="svms">
      {st.input && <div className="svio">{st.input}</div>}
      {st.sends && (
        <div className="svsends">
          {st.sends.map((x) => <SendSlot key={x.id} x={x} st={st} />)}
          {st.onAddSend && st.sends.length < 4 && <button className="slot fx add" onClick={(e) => st.onAddSend?.(e)}>+</button>}
        </div>
      )}
      <div className="svpan">
        {st.pan !== null && st.onPan ? (
          <>
            <Knob value={st.pan} onChange={st.onPan} title={s.panHint} auto={st.auto && autoId(st.auto, "pan")} />
            <AutoNum className="lcd num" value={st.pan} format={formatPan} auto={st.auto && autoId(st.auto, "pan")} />
          </>
        ) : null}
      </div>
      <div className="svfader">
        <MeterFader vertical db={st.db} onChange={st.onDb} sources={st.meter} title={s.faderHint} auto={st.auto && autoId(st.auto, "volume")} />
        <div className="svbtns">{st.buttons}</div>
      </div>
      <AutoNum className="lcd vol num" value={st.db} format={formatDb} auto={st.auto && autoId(st.auto, "volume")} />
    </div>
  );
}
