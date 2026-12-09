"use client";

// De drumsequencer onder in het Edit-venster, zoals de channel rack van FL
// Studio: per klank een rij stappen. Klik zet een stap aan of uit, slepen
// schildert een hele rij, rechtermuisknop of Shift-klik wisselt tussen normaal,
// accent en ghost. Bovenin het patroon, de lengte, de swing en de grooves.
// "Patroon spelen" laat alleen dit patroon in een lus horen. Onderaan de
// velocitybaan van de gekozen klank: slepen zet per stap hoe hard. Het venster
// kan los zweven (en groter); tijdens het afspelen van het stuk loopt de
// playhead mee over de stappen.

import { EscClose } from "./useEscClose";
import { constantMap } from "@/lib/tempoMap";
import { Select } from "./Select";
import { askConfirm } from "./Dialog";
import { useEffect, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import type { TrackSpec } from "@/lib/song";
import { pitchName } from "@/lib/midi";
import {
  emptyHits,
  padNote,
  grooveHits,
  grooveSteps,
  CLASSIC_GROOVES,
  GENRES,
  GROOVES,
  patternBars,
  stepTime,
  STEPS_PER_BAR,
  VELOCITY,
  type DrumClip,
  type DrumKit,
  type GrooveId,
  type Pattern,
} from "@/lib/drums";
import { auditionPad, loadKitSamples, scheduleDrums } from "@/lib/drumPlay";
import { decodedTake } from "@/lib/comp";
import { SAMPLE_DRAG } from "@/lib/sampleLibrary";
import { TAKE_DRAG } from "./ClipsList";
import type { MenuItem } from "./ContextMenu";
import { DPADS } from "@/i18n/drumPads";
import "./sampler.css";
import { audioContext } from "@/lib/audio";
import { getMixer } from "@/lib/mixer";

/** Waar en hoe groot het losse venster staat. */
export interface FloatBox { x: number; y: number; w: number; h: number }

export function DrumEditor({
  track, patternId, bpm, s, clips, followRef, float, onFloat, onKit, onPattern, onClose, instrument, external = false, onPadDrop, openMenu, onTempo,
}: {
  /** Het tempo van het stuk zetten (een genre kiezen met "Set tempo" aan, zoals de Loop Starter van FL Studio). */
  onTempo?(bpm: number): void;
  /** Een sample op een pad laten vallen (docs/sampler.md, stap 2). */
  onPadDrop?(padId: string, dt: DataTransfer): void;
  openMenu?(e: React.MouseEvent, items: MenuItem[]): void;
  /** De instrumentknop van het spoor (kiezen: de eigen kit, de synth of een plug-in). */
  instrument?: React.ReactNode;
  /** Een ander instrument dan de eigen kit speelt de patronen (via de GM-drummap): dan per pad de noot, geen klank van de kit. */
  external?: boolean;
  track: TrackSpec;
  patternId: string;
  bpm: number;
  s: StudioDict;
  /** De blokken van dit spoor, om de playhead van het stuk te volgen. */
  clips: DrumClip[];
  /** Hier hangt de studio de plek van de playhead aan (in maten, null is gestopt). */
  followRef: React.MutableRefObject<((bar: number | null) => void) | null>;
  float: FloatBox | null;
  onFloat(box: FloatBox | null): void;
  onKit(fn: (kit: DrumKit) => DrumKit): void;
  onPattern(id: string): void;
  onClose(): void;
}) {
  const kit = track.drums!;
  const [dropPad, setDropPad] = useState<string | null>(null);
  const pattern = kit.patterns.find((p) => p.id === patternId) ?? kit.patterns[0];
  const kitRef = useRef(kit);
  const patRef = useRef(pattern);
  const clipsRef = useRef(clips);
  useEffect(() => {
    kitRef.current = kit;
    patRef.current = pattern;
    clipsRef.current = clips;
  });

  // ---------------------------------------------------------------- de lopende stap
  // Buiten React om: per stap een kolom oplichten.
  const rowsRef = useRef<HTMLDivElement>(null);
  const lit = useRef(-1);
  const light = (step: number) => {
    if (step === lit.current) return;
    const box = rowsRef.current;
    if (!box) return;
    box.querySelectorAll(".st.now").forEach((el) => el.classList.remove("now"));
    if (step >= 0) box.querySelectorAll(`[data-step="${step}"]`).forEach((el) => el.classList.add("now"));
    lit.current = step;
  };
  const stepAt = (into: number, p: Pattern, barDur: number) => {
    const stepDur = barDur / STEPS_PER_BAR;
    let step = 0;
    for (let i = 0; i < p.steps; i++) if (stepTime(i, stepDur, p.swing, p.swingOn) <= into + 1e-6) step = i;
    return step;
  };

  const editPattern = (fn: (p: Pattern) => Pattern) =>
    onKit((k) => ({ ...k, patterns: k.patterns.map((p) => (p.id === pattern.id ? fn(p) : p)) }));

  // ---------------------------------------------------------------- patroon spelen
  const [previewing, setPreviewing] = useState(false);
  const previewingRef = useRef(false);
  useEffect(() => {
    previewingRef.current = previewing;
  });
  // De playhead van het stuk: welk blok van dit patroon ligt er, en welke stap is het.
  useEffect(() => {
    followRef.current = (bar) => {
      if (previewingRef.current) return;
      const p = patRef.current;
      if (bar === null) return light(-1);
      const c = clipsRef.current.find((x) => x.patternId === p.id && bar >= x.start && bar < x.start + x.bars);
      if (!c) return light(-1);
      const len = patternBars(p);
      const barDur = 240 / bpm;
      light(stepAt(((bar - c.start) % len) * barDur, p, barDur));
    };
    return () => {
      followRef.current = null;
    };
  });
  useEffect(() => {
    if (!previewing) return;
    let alive = true;
    let timer = 0;
    let raf = 0;
    let stopAll = () => {};
    void Promise.all([audioContext(), getMixer()]).then(([ctx, mixer]) => {
      if (!alive) return;
      const barDur = 240 / bpm;
      let next = ctx.currentTime + 0.08;
      const first = next;
      const sources: AudioBufferSourceNode[] = [];
      const pump = () => {
        const p = patRef.current;
        const len = patternBars(p);
        while (next < ctx.currentTime + 0.3) {
          sources.push(
            ...scheduleDrums(
              ctx, kitRef.current, [{ id: "pv", patternId: p.id, start: 0, bars: len }],
              { startAt: next, originBar: 0, from: 0, to: len, map: constantMap(bpm), now: ctx.currentTime },
              mixer.input(track.id),
            ),
          );
          next += len * barDur;
        }
        if (sources.length > 400) sources.splice(0, sources.length - 400);
      };
      pump();
      timer = window.setInterval(pump, 60);
      // De lopende stap oplichten, buiten React om.
      const run = () => {
        raf = requestAnimationFrame(run);
        const p = patRef.current;
        const into = (ctx.currentTime - first) % (patternBars(p) * barDur);
        if (into < 0) return;
        light(stepAt(into, p, barDur));
      };
      run();
      stopAll = () => {
        sources.forEach((src) => {
          try {
            src.stop();
          } catch {
            // al klaar
          }
        });
        light(-1);
      };
    });
    return () => {
      alive = false;
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
      stopAll();
    };
  }, [previewing, bpm, track.id]);

  async function audition(padId: string) {
    const [ctx, mixer] = await Promise.all([audioContext(), getMixer(), loadKitSamples(kitRef.current, decodedTake)]);
    auditionPad(ctx, kitRef.current, padId, mixer.input(track.id), ctx.currentTime + 0.01);
  }

  // ---------------------------------------------------------------- stappen zetten
  const paint = useRef<{ padId: string; value: number } | null>(null);
  useEffect(() => {
    const up = () => (paint.current = null);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);
  const setStep = (padId: string, step: number, value: number) =>
    editPattern((p) => {
      const row = [...(p.hits[padId] ?? Array.from({ length: p.steps }, () => 0))];
      row[step] = value;
      return { ...p, hits: { ...p.hits, [padId]: row } };
    });
  const cycle = (v: number) => (v >= 0.95 ? VELOCITY.ghost : v <= 0.5 ? VELOCITY.normal : VELOCITY.accent);

  // ---------------------------------------------------------------- velocity
  // De baan onderaan toont de gekozen klank; slepen zet de sterkte van de stappen
  // die aan staan, als een lijn die je over de stappen trekt.
  const [velPad, setVelPad] = useState(kit.pads[0]?.id ?? "");
  const vpad = kit.pads.find((p) => p.id === velPad) ?? kit.pads[0];
  const velDrag = useRef<{ box: DOMRect } | null>(null);
  const velAt = (e: React.PointerEvent, box: DOMRect) => {
    const step = Math.floor(((e.clientX - box.left) / box.width) * pattern.steps);
    const v = Math.round(Math.max(0.05, Math.min(1, 1 - (e.clientY - box.top) / box.height)) * 100) / 100;
    return { step, v };
  };
  const setVel = (e: React.PointerEvent) => {
    const d = velDrag.current;
    if (!d || !vpad) return;
    const { step, v } = velAt(e, d.box);
    if (step < 0 || step >= pattern.steps) return;
    const cur = pattern.hits[vpad.id]?.[step] ?? 0;
    if (cur > 0 && cur !== v) setStep(vpad.id, step, v);
  };
  const kindOf = (v: number) => (v <= 0 ? "" : v >= 0.95 ? "acc" : v <= 0.5 ? "ghost" : "on");

  // "Set tempo" bij een genre: per computer onthouden, standaard aan (zoals in FL Studio).
  const [setTempo, setSetTempo] = useState(() => {
    try {
      return localStorage.getItem("ohmydaw-groove-tempo") !== "0";
    } catch {
      return true;
    }
  });
  function toggleSetTempo() {
    setSetTempo((v) => {
      try {
        localStorage.setItem("ohmydaw-groove-tempo", v ? "0" : "1");
      } catch {}
      return !v;
    });
  }

  function setSteps(n: 16 | 32) {
    editPattern((p) => ({
      ...p,
      steps: n,
      // Naar 32: de eerste maat wordt herhaald. Naar 16: de eerste maat blijft.
      hits: Object.fromEntries(Object.entries(p.hits).map(([id, row]) => [id, Array.from({ length: n }, (_, i) => row[i % p.steps] ?? 0)])),
    }));
  }

  function newPattern(copy: boolean) {
    const id = crypto.randomUUID();
    const n = kit.patterns.length + 1;
    onKit((k) => ({
      ...k,
      patterns: [
        ...k.patterns,
        copy
          ? { ...pattern, id, name: `${pattern.name} (2)`, hits: structuredClone(pattern.hits) }
          : { id, name: `${s.patternWord} ${n}`, steps: 16, swing: 0.5, swingOn: 16, hits: emptyHits(k.pads, 16) },
      ],
    }));
    onPattern(id);
  }

  // ---------------------------------------------------------------- los venster
  const winRef = useRef<HTMLDivElement>(null);
  const move = useRef<{ x: number; y: number; box: FloatBox } | null>(null);
  const clampBox = (b: FloatBox): FloatBox => ({
    w: Math.max(520, Math.min(window.innerWidth, b.w)),
    h: Math.max(220, Math.min(window.innerHeight, b.h)),
    x: Math.max(0, Math.min(window.innerWidth - 120, b.x)),
    y: Math.max(0, Math.min(window.innerHeight - 40, b.y)),
  });
  // Groter of kleiner trekken gaat met de hoek (CSS resize); bij loslaten bewaren.
  const keepSize = () => {
    const el = winRef.current;
    if (!float || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (Math.abs(w - float.w) > 2 || Math.abs(h - float.h) > 2) onFloat(clampBox({ ...float, w, h }));
  };
  const popOut = () => {
    const w = Math.min(window.innerWidth - 40, 1060);
    onFloat(clampBox({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.18), w, h: 460 }));
  };

  const beats = Array.from({ length: pattern.steps }, (_, i) => i);
  return (
    <div
      ref={winRef}
      className={`drumed ${float ? "float" : ""}`}
      style={float ? { left: float.x, top: float.y, width: float.w, height: float.h } : undefined}
      onPointerUp={keepSize}
    >
      {float && <EscClose onClose={onClose} />}
      <div
        className="dh"
        onPointerDown={(e) => {
          if (!float || e.button !== 0 || (e.target as HTMLElement).closest("button,select,input,label")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          move.current = { x: e.clientX, y: e.clientY, box: float };
        }}
        onPointerMove={(e) => {
          const m = move.current;
          if (!m || !winRef.current) return;
          // Meeschuiven zonder React; bij loslaten bewaren.
          winRef.current.style.left = `${m.box.x + e.clientX - m.x}px`;
          winRef.current.style.top = `${m.box.y + e.clientY - m.y}px`;
        }}
        onPointerUp={(e) => {
          const m = move.current;
          move.current = null;
          if (m) onFloat(clampBox({ ...m.box, x: m.box.x + e.clientX - m.x, y: m.box.y + e.clientY - m.y }));
        }}
      >
        <span className="ttl">{track.name}</span>
        {instrument}
        <Select value={pattern.id} onChange={(e) => onPattern(e.target.value)} title={s.patternWord}>
          {kit.patterns.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </Select>
        <input
          key={pattern.id}
          className="pname"
          defaultValue={pattern.name}
          title={s.renameHint}
          onBlur={(e) => e.target.value.trim() && editPattern((p) => ({ ...p, name: e.target.value.trim().slice(0, 30) }))}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        <button className="b dark" title={s.newPattern} onClick={() => newPattern(false)}>+</button>
        <button className="b dark" title={s.duplicatePattern} onClick={() => newPattern(true)}>⧉</button>
        <button
          className="b dark"
          title={s.deletePattern}
          disabled={kit.patterns.length < 2}
          onClick={async () => {
            if (!(await askConfirm(s.deletePatternAsk(pattern.name), { danger: true, ok: s.askDelete, cancel: s.askCancel }))) return;
            const rest = kit.patterns.filter((p) => p.id !== pattern.id);
            onKit((k) => ({ ...k, patterns: k.patterns.filter((p) => p.id !== pattern.id) }));
            onPattern(rest[0].id);
          }}
        >×</button>
        <span className="sep" />
        <span className="seg">
          {([16, 32] as const).map((n) => (
            <button key={n} className={`b dark ${pattern.steps === n ? "on" : ""}`} onClick={() => setSteps(n)}>{n}</button>
          ))}
        </span>
        <label className="swing" title={s.swingHint}>
          <span>Swing</span>
          <input
            type="range" min={50} max={75} step={1}
            value={Math.round(pattern.swing * 100)}
            onChange={(e) => editPattern((p) => ({ ...p, swing: Number(e.target.value) / 100 }))}
          />
          <span className="num">{Math.round(pattern.swing * 100)}%</span>
        </label>
        <span className="seg">
          {([16, 8] as const).map((n) => (
            <button key={n} className={`b dark ${pattern.swingOn === n ? "on" : ""}`} title={s.swingOnHint} onClick={() => editPattern((p) => ({ ...p, swingOn: n }))}>1/{n}</button>
          ))}
        </span>
        {/* Genre, zoals de Loop Starter van FL Studio: een kiezen zet het patroon (een of twee maten) en, met "Set tempo"
            aan, het tempo van het stuk. Daaronder de grooves die er al waren. */}
        <label className="genre">
          <span>{s.genre}</span>
          <Select
            value=""
            title={s.grooveHint}
            onChange={(e) => {
              const g = e.target.value as GrooveId;
              if (!g) return;
              const n = grooveSteps(g);
              editPattern((p) => ({ ...p, steps: n, swing: GROOVES[g].swing, swingOn: GROOVES[g].swingOn, hits: grooveHits(g, kit.pads, n) }));
              if (setTempo && onTempo) onTempo(GROOVES[g].bpm);
            }}
          >
            <option value="">{s.loadGroove}</option>
            {GENRES.map((g) => (
              <option key={g} value={g}>{s.genreNames[g] ?? s.grooves[g]}</option>
            ))}
            <optgroup label={s.moreGrooves}>
              {CLASSIC_GROOVES.map((g) => (
                <option key={g} value={g}>{s.grooves[g]}</option>
              ))}
            </optgroup>
          </Select>
        </label>
        {onTempo && (
          <button className={`b dark gtempo ${setTempo ? "on" : ""}`} title={s.grooveTempoHint} aria-pressed={setTempo} onClick={() => toggleSetTempo()}>
            {s.grooveTempo}
          </button>
        )}
        <button className="b dark" title={s.clearPattern} onClick={() => editPattern((p) => ({ ...p, hits: emptyHits(kit.pads, p.steps) }))}>{s.clear}</button>
        <span className="sp" />
        {!external && (
          <button className={`b ${previewing ? "on" : ""}`} onClick={() => setPreviewing((v) => !v)}>
            {previewing ? s.stopPattern : s.playPattern}
          </button>
        )}
        <button className="b dark" title={float ? s.dockWindow : s.floatWindow} onClick={() => (float ? onFloat(null) : popOut())}>
          {float ? "▁" : "⧉"}
        </button>
        <button className="b dark" onClick={onClose} aria-label={s.close}>×</button>
      </div>
      <div className="rows" ref={rowsRef} style={{ ["--steps" as string]: pattern.steps }}>
        {kit.pads.map((pad) => {
          const row = pattern.hits[pad.id] ?? [];
          return (
            <div key={pad.id} className={`pr ${pad.mute ? "muted" : ""}`}>
              <button
                className={`pn ${vpad?.id === pad.id ? "vsel" : ""} ${pad.sample ? "smp" : ""} ${dropPad === pad.id ? "drop" : ""}`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  setVelPad(pad.id);
                  if (!external) void audition(pad.id);
                }}
                title={external ? undefined : pad.sample ? `${pad.sample.name ?? ""}` : s.auditionHint}
                // Een sample erop: de pad speelt die (Browser, Clips of een bestand).
                onDragOver={(e) => {
                  if (external || !onPadDrop || !(e.dataTransfer.types.includes(SAMPLE_DRAG) || e.dataTransfer.types.includes(TAKE_DRAG) || e.dataTransfer.types.includes("Files"))) return;
                  e.preventDefault();
                  setDropPad(pad.id);
                }}
                onDragLeave={() => setDropPad(null)}
                onDrop={(e) => {
                  if (!onPadDrop || external) return;
                  e.preventDefault();
                  setDropPad(null);
                  onPadDrop(pad.id, e.dataTransfer);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!openMenu || external) return;
                  const set = (patch: Partial<typeof pad>) => onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === pad.id ? { ...p, ...patch } : p)) }));
                  openMenu(e, [
                    { kind: "title", label: pad.sample?.name ?? s.drumNames[pad.sound] },
                    { kind: "choice", label: DPADS.decay, options: DPADS.decays.map((d) => ({ label: d ? `${d}` : DPADS.full, value: d })), value: pad.decay ?? 0, onPick: (v) => set({ decay: Number(v) || undefined }) },
                    { kind: "choice", label: DPADS.choke, options: [0, 1, 2, 3, 4].map((g) => ({ label: g ? String(g) : DPADS.off, value: g })), value: pad.choke ?? 0, onPick: (v) => set({ choke: Number(v) || undefined }) },
                    ...(pad.sample ? [{ label: DPADS.remove, onClick: () => set({ sample: undefined }) }] : []),
                  ]);
                }}
              >{pad.sample?.name ?? s.drumNames[pad.sound]}</button>
              <button
                className={`b mute ${pad.mute ? "on" : ""}`}
                onClick={() => onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === pad.id ? { ...p, mute: !p.mute } : p)) }))}
              >M</button>
              <input
                className="vol" type="range" min={-24} max={6} step={0.5} title={s.padVolume}
                value={pad.volumeDb ?? 0}
                onChange={(e) => onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === pad.id ? { ...p, volumeDb: Number(e.target.value) } : p)) }))}
              />
              {external ? (
                <input
                  className="tune note num" type="number" min={0} max={127} step={1} title={`${s.padNote}: ${pitchName(padNote(pad))}`}
                  value={padNote(pad)}
                  onChange={(e) => {
                    const n = Math.max(0, Math.min(127, Math.round(Number(e.target.value) || 0)));
                    onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === pad.id ? { ...p, note: n } : p)) }));
                  }}
                />
              ) : (<>
              <input
                className="pan" type="range" min={-1} max={1} step={0.05} title={s.padPan}
                value={pad.pan ?? 0}
                onDoubleClick={() => onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === pad.id ? { ...p, pan: 0 } : p)) }))}
                onChange={(e) => onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === pad.id ? { ...p, pan: Number(e.target.value) } : p)) }))}
              />
              <input
                className="tune num" type="number" min={-12} max={12} step={1} title={s.padTune}
                value={pad.tune ?? 0}
                onChange={(e) => onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === pad.id ? { ...p, tune: Math.max(-12, Math.min(12, Math.round(Number(e.target.value) || 0))) } : p)) }))}
              />
              </>)}
              <div className="steps">
                {beats.map((i) => {
                  const v = row[i] ?? 0;
                  const kind = kindOf(v);
                  return (
                    <span
                      key={i}
                      data-step={i}
                      className={`st ${kind} ${Math.floor(i / 4) % 2 ? "odd" : ""}`}
                      style={v > 0 ? { ["--v" as string]: v } : undefined}
                      title={v > 0 ? `${Math.round(v * 100)}%` : undefined}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        if (e.button === 2 || e.shiftKey) {
                          setStep(pad.id, i, v > 0 ? cycle(v) : VELOCITY.accent);
                          return;
                        }
                        const value = v > 0 ? 0 : VELOCITY.normal;
                        paint.current = { padId: pad.id, value };
                        setStep(pad.id, i, value);
                      }}
                      onPointerEnter={() => {
                        const pnt = paint.current;
                        if (pnt && pnt.padId === pad.id && (row[i] ?? 0) !== pnt.value) setStep(pad.id, i, pnt.value);
                      }}
                      onContextMenu={(e) => e.preventDefault()}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {vpad && (
        <div className="vel" style={{ ["--steps" as string]: pattern.steps }}>
          <div className="vh">
            <span>{s.velocity}</span>
            <b>{s.drumNames[vpad.sound]}</b>
            <small>{s.velocityHint}</small>
          </div>
          <div
            className="vbars"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              velDrag.current = { box: e.currentTarget.getBoundingClientRect() };
              setVel(e);
            }}
            onPointerMove={setVel}
            onPointerUp={() => (velDrag.current = null)}
            onPointerCancel={() => (velDrag.current = null)}
          >
            {beats.map((i) => {
              const v = pattern.hits[vpad.id]?.[i] ?? 0;
              return (
                <span key={i} data-step={i} className={`vb st-col ${v > 0 ? kindOf(v) : "off"}`}>
                  {v > 0 && <i style={{ height: `${v * 100}%` }} />}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
