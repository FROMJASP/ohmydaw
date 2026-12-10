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
import { askConfirm, askText } from "./Dialog";
import { useEffect, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import type { TrackSpec } from "@/lib/song";
import { pitchName } from "@/lib/midi";
import { DRUM_SOUNDS } from "@/lib/drumSynth";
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
  type Pad,
  type Pattern,
  PATTERN_DRAG,
  setDraggingPattern,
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
    // Zo hoog als wat er nu staat (geen lege ruimte onder de rijen).
    const h = Math.min(window.innerHeight - 80, (winRef.current?.offsetHeight ?? 440) + 4);
    onFloat(clampBox({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.18), w, h }));
  };

  const beats = Array.from({ length: pattern.steps }, (_, i) => i);
  const setPad = (id: string, patch: Partial<Pad>) => onKit((k) => ({ ...k, pads: k.pads.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  // Een klank erbij, zoals + in de channel rack: een van de eigen klanken (nog een kick, anders gestemd) of een sample.
  // Elk patroon krijgt een lege rij voor hem.
  const [dropAdd, setDropAdd] = useState(false);
  const addPad = (sound: Pad["sound"], dt?: DataTransfer) => {
    const id = crypto.randomUUID();
    onKit((k) => ({ ...k, pads: [...k.pads, { id, sound }], patterns: k.patterns.map((p) => ({ ...p, hits: { ...p.hits, [id]: Array.from({ length: p.steps }, () => 0) } })) }));
    setVelPad(id);
    if (dt && onPadDrop) onPadDrop(id, dt);
  };
  const removePad = (id: string) =>
    onKit((k) =>
      k.pads.length <= 1
        ? k
        : { ...k, pads: k.pads.filter((p) => p.id !== id), patterns: k.patterns.map((p) => ({ ...p, hits: Object.fromEntries(Object.entries(p.hits).filter(([pid]) => pid !== id)) })) },
    );
  const sampleDrag = (dt: DataTransfer) => dt.types.includes(SAMPLE_DRAG) || dt.types.includes(TAKE_DRAG) || dt.types.includes("Files");
  // Solo zoals in FL Studio: rechtsklik op het lampje laat alleen deze klank spelen (de rest gedempt); nog eens: alles terug.
  const soloPad = (id: string) =>
    onKit((k) => {
      const alone = k.pads.every((p) => (p.id === id ? !p.mute : p.mute));
      return { ...k, pads: k.pads.map((p) => ({ ...p, mute: alone ? false : p.id !== id })) };
    });
  // Het menu van het patroon: nieuw, kopie, hernoemen, wissen, weggooien.
  const patternItems = (): MenuItem[] => [
    { kind: "title", label: pattern.name },
    { label: s.newPattern, onClick: () => newPattern(false) },
    { label: s.duplicatePattern, onClick: () => newPattern(true) },
    {
      label: s.renamePattern,
      onClick: async () => {
        const name = await askText(s.renamePattern.replace("…", ""), { value: pattern.name, ok: s.renamePattern.replace("…", ""), cancel: s.askCancel });
        if (name?.trim()) editPattern((p) => ({ ...p, name: name.trim().slice(0, 30) }));
      },
    },
    { label: s.clearPattern, onClick: () => editPattern((p) => ({ ...p, hits: emptyHits(kit.pads, p.steps) })) },
    { kind: "sep" },
    {
      label: s.deletePattern,
      disabled: kit.patterns.length < 2,
      onClick: async () => {
        if (!(await askConfirm(s.deletePatternAsk(pattern.name), { danger: true, ok: s.askDelete, cancel: s.askCancel }))) return;
        const rest = kit.patterns.filter((p) => p.id !== pattern.id);
        onKit((k) => ({ ...k, patterns: k.patterns.filter((p) => p.id !== pattern.id) }));
        onPattern(rest[0].id);
      },
    },
  ];
  // De aanslagbaan: per computer aan of uit (de stappen tonen hun sterkte zelf al als vulling).
  const [velOpen, setVelOpen] = useState(() => {
    try {
      return localStorage.getItem("ohmydaw-rack-vel") === "1";
    } catch {
      return false;
    }
  });
  const toggleVel = () =>
    setVelOpen((v) => {
      try {
        localStorage.setItem("ohmydaw-rack-vel", v ? "0" : "1");
      } catch {}
      return !v;
    });
  // Wiel boven een stap die aan staat: hoe hard (een native listener, want React luistert passief naar het wiel).
  const setStepRef = useRef(setStep);
  useEffect(() => {
    setStepRef.current = setStep;
  });
  useEffect(() => {
    const box = rowsRef.current;
    if (!box) return;
    const wheel = (e: WheelEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(".st[data-pad]");
      const v = Number(el?.dataset.v ?? 0);
      if (!el || v <= 0) return;
      e.preventDefault();
      const next = Math.round(Math.max(0.05, Math.min(1, v + (e.deltaY < 0 ? 0.05 : -0.05))) * 100) / 100;
      if (next !== v) setStepRef.current(el.dataset.pad!, Number(el.dataset.step), next);
    };
    box.addEventListener("wheel", wheel, { passive: false });
    return () => box.removeEventListener("wheel", wheel);
  }, []);

  return (
    <div
      ref={winRef}
      className={`drumed rack ${float ? "float" : ""}`}
      style={{ ...(float ? { left: float.x, top: float.y, width: float.w, height: float.h } : {}), ["--steps" as string]: pattern.steps }}
      onPointerUp={keepSize}
    >
      {float && <EscClose onClose={onClose} />}
      <div
        className="dh"
        onPointerDown={(e) => {
          if (!float || e.button !== 0 || (e.target as HTMLElement).closest("button,select,input,label,.osel")) return;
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
        {/* Links: wat je bewerkt (spoor, instrument, patroon). Midden: hoe het loopt. Rechts: luisteren en het venster. */}
        <div className="rk-grp rk-what">
          <span className="ttl" title={track.name}>{track.name}</span>
          {instrument}
          <span className="rk-pat">
            {/* Slepen naar de tijdlijn legt het patroon neer (op een drumspoor, of een nieuw spoor op een lege plek). */}
            <span
              className="rk-grab"
              draggable
              title={s.dragPattern}
              aria-label={s.dragPattern}
              onDragStart={(e) => {
                e.dataTransfer.setData(PATTERN_DRAG, JSON.stringify({ track: track.id, pattern: pattern.id }));
                e.dataTransfer.effectAllowed = "copy";
                setDraggingPattern({ track: track.id, pattern: pattern.id, name: pattern.name });
                // Het sleepbeeld: de naam van het patroon in de kleur van de highlight.
                const ghost = document.createElement("div");
                ghost.className = "rk-dragimg";
                ghost.textContent = pattern.name;
                document.querySelector(".studio")?.appendChild(ghost);
                e.dataTransfer.setDragImage(ghost, 10, 12);
                setTimeout(() => ghost.remove(), 0);
              }}
              onDragEnd={() => setDraggingPattern(null)}
            >
              <svg viewBox="0 0 10 14" width="8" height="12" aria-hidden>{[2, 7, 12].flatMap((y) => [2.5, 7.5].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.2" fill="currentColor" />))}</svg>
            </span>
            <Select value={pattern.id} onChange={(e) => onPattern(e.target.value)} title={s.patternWord}>
              {kit.patterns.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
            <button className="b dark rk-add" title={s.newPattern} aria-label={s.newPattern} onClick={() => newPattern(false)}>
              <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.5" /></svg>
            </button>
            {openMenu && (
              <button className="b dark rk-more" title={s.patternMenu} aria-label={s.patternMenu} onClick={(e) => openMenu(e, patternItems())}>
                <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden><circle cx="2.5" cy="6" r="1.2" fill="currentColor" /><circle cx="6" cy="6" r="1.2" fill="currentColor" /><circle cx="9.5" cy="6" r="1.2" fill="currentColor" /></svg>
              </button>
            )}
          </span>
        </div>
        <div className="rk-grp rk-how">
          <span className="seg rk-len" title={s.stepsWord}>
            {([16, 32] as const).map((n) => (
              <button key={n} className={`b dark ${pattern.steps === n ? "on" : ""}`} onClick={() => setSteps(n)}>{n}</button>
            ))}
          </span>
          <span className="rk-swing" title={s.swingHint}>
            <RackKnob value={pattern.swing} min={0.5} max={0.75} reset={0.5} from="min" title={s.swingHint} onChange={(v) => editPattern((p) => ({ ...p, swing: v }))} />
            <span className="rk-k">
              <small>Swing</small>
              <b className="num">{Math.round(pattern.swing * 100)}%</b>
            </span>
            <span className="seg rk-on">
              {([16, 8] as const).map((n) => (
                <button key={n} className={`b dark ${pattern.swingOn === n ? "on" : ""}`} title={s.swingOnHint} onClick={() => editPattern((p) => ({ ...p, swingOn: n }))}>1/{n}</button>
              ))}
            </span>
          </span>
          {/* Genre, zoals de Loop Starter van FL Studio: een kiezen zet het patroon (een of twee maten) en, met de
              metronoom aan, het tempo van het stuk. Daaronder de grooves die er al waren. */}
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
            <button className={`b dark gtempo ${setTempo ? "on" : ""}`} title={`${s.grooveTempo}: ${s.grooveTempoHint}`} aria-label={s.grooveTempo} aria-pressed={setTempo} onClick={() => toggleSetTempo()}>
              {/* Een metronoom: het tempo gaat mee met het genre. */}
              <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden><path d="M5 1.5h4l2.5 11h-9z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /><path d="M7 10 10.5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
            </button>
          )}
        </div>
        <span className="sp" />
        <div className="rk-grp rk-win">
          <button className={`b dark rk-vel ${velOpen ? "on" : ""}`} title={s.velLane} aria-label={s.velLane} aria-pressed={velOpen} onClick={toggleVel}>
            <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden><path d="M2 12V6M5 12V3M8 12V8M11 12V5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
          {!external && (
            <button className={`b dark rk-play ${previewing ? "on" : ""}`} title={previewing ? s.stopPattern : s.playPattern} aria-label={previewing ? s.stopPattern : s.playPattern} aria-pressed={previewing} onClick={() => setPreviewing((v) => !v)}>
              {previewing ? (
                <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><rect x="2.5" y="2.5" width="7" height="7" fill="currentColor" /></svg>
              ) : (
                <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M3 1.5v9l7-4.5z" fill="currentColor" /></svg>
              )}
            </button>
          )}
          <button className="b dark" title={float ? s.dockWindow : s.floatWindow} aria-label={float ? s.dockWindow : s.floatWindow} onClick={() => (float ? onFloat(null) : popOut())}>
            {float ? (
              <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M1.5 9.5h9" stroke="currentColor" strokeWidth="1.5" /></svg>
            ) : (
              <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><rect x="1.5" y="3.5" width="7" height="7" rx="1" fill="none" stroke="currentColor" /><path d="M5 1.5h5.5V7" fill="none" stroke="currentColor" /></svg>
            )}
          </button>
          <button className="b dark" onClick={onClose} aria-label={s.close} title={s.close}>
            <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" /></svg>
          </button>
        </div>
      </div>
      <div className="rows" ref={rowsRef}>
        {/* De tellen boven de stappen: een cijfer op elke tel, de maat vet. */}
        <div className="pr rk-ruler" aria-hidden>
          <span className="rk-ctl" />
          <div className="steps">
            {beats.map((i) => (
              <span key={i} className={`rk-n ${i % 16 === 0 ? "bar" : ""}`}>{i % 4 === 0 ? (i % 16 === 0 ? `${i / 16 + 1}` : `${(i % 16) / 4 + 1}`) : ""}</span>
            ))}
          </div>
        </div>
        {kit.pads.map((pad) => {
          const row = pattern.hits[pad.id] ?? [];
          const color = PAD_COLORS[pad.sound] ?? "var(--hl)";
          return (
            <div key={pad.id} className={`pr ${pad.mute ? "muted" : ""} ${vpad?.id === pad.id ? "rk-sel" : ""}`} style={{ ["--pc" as string]: color }}>
              <span className="rk-ctl">
                <button
                  className={`rk-led ${pad.mute ? "" : "on"}`}
                  title={s.rackMute}
                  aria-label={s.rackMute}
                  aria-pressed={!pad.mute}
                  onClick={() => setPad(pad.id, { mute: !pad.mute })}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    soloPad(pad.id);
                  }}
                />
                {!external && (
                  <RackKnob value={pad.pan ?? 0} min={-1} max={1} reset={0} from="mid" title={s.padPan} onChange={(v) => setPad(pad.id, { pan: Math.round(v * 100) / 100 })} />
                )}
                <RackKnob value={pad.volumeDb ?? 0} min={-24} max={6} reset={0} from="min" title={`${s.padVolume}: ${(pad.volumeDb ?? 0).toFixed(1)} dB`} onChange={(v) => setPad(pad.id, { volumeDb: Math.round(v * 2) / 2 })} />
                <button
                  className={`pn ${vpad?.id === pad.id ? "rk-sel" : ""} ${pad.sample ? "smp" : ""} ${dropPad === pad.id ? "drop" : ""}`}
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
                    const set = (patch: Partial<Pad>) => setPad(pad.id, patch);
                    openMenu(e, [
                      { kind: "title", label: pad.sample?.name ?? s.drumNames[pad.sound] },
                      { kind: "choice", label: DPADS.decay, options: DPADS.decays.map((d) => ({ label: d ? `${d}` : DPADS.full, value: d })), value: pad.decay ?? 0, onPick: (v) => set({ decay: Number(v) || undefined }) },
                      { kind: "choice", label: DPADS.choke, options: [0, 1, 2, 3, 4].map((g) => ({ label: g ? String(g) : DPADS.off, value: g })), value: pad.choke ?? 0, onPick: (v) => set({ choke: Number(v) || undefined }) },
                      { kind: "choice", label: s.padTune, options: [-12, -7, -5, -2, 0, 2, 5, 7, 12].map((t) => ({ label: t > 0 ? `+${t}` : String(t), value: t })), value: pad.tune ?? 0, onPick: (v) => set({ tune: Number(v) || undefined }) },
                      ...(pad.sample ? [{ label: DPADS.remove, onClick: () => set({ sample: undefined }) }] : []),
                      ...(kit.pads.length > 1 ? [{ kind: "sep" as const }, { label: s.removeSound, onClick: () => removePad(pad.id) }] : []),
                    ]);
                  }}
                >
                  {pad.sample && <svg className="rk-smp" viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M1 6h1.5l1-3 1.5 6 1.5-8 1.5 7 1-2H11" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" /></svg>}
                  <span className="rk-name">{pad.sample?.name ?? s.drumNames[pad.sound]}</span>
                </button>
                {external ? (
                  <input
                    className="tune note num" type="number" min={0} max={127} step={1} title={`${s.padNote}: ${pitchName(padNote(pad))}`}
                    value={padNote(pad)}
                    onChange={(e) => {
                      const n = Math.max(0, Math.min(127, Math.round(Number(e.target.value) || 0)));
                      setPad(pad.id, { note: n });
                    }}
                  />
                ) : (
                  <input
                    className={`tune num ${pad.tune ? "set" : ""}`} type="number" min={-12} max={12} step={1} title={s.padTune}
                    value={pad.tune ?? 0}
                    onChange={(e) => setPad(pad.id, { tune: Math.max(-12, Math.min(12, Math.round(Number(e.target.value) || 0))) || undefined })}
                  />
                )}
              </span>
              <div className="steps">
                {beats.map((i) => {
                  const v = row[i] ?? 0;
                  const kind = kindOf(v);
                  return (
                    <span
                      key={i}
                      data-step={i}
                      data-pad={pad.id}
                      data-v={v || undefined}
                      className={`st ${kind} ${Math.floor(i / 4) % 2 ? "odd" : ""}`}
                      title={v > 0 ? `${Math.round(v * 100)}%` : i === 0 ? s.stepHint : undefined}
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
                    >
                      {v > 0 && <i style={{ height: `${Math.round(30 + v * 70)}%` }} />}
                    </span>
                  );
                })}
              </div>
            </div>
          );
        })}
        {/* + Klank: een eigen klank kiezen, of een sample erop laten vallen (alleen met de eigen kit). */}
        {!external && (
          <div className="pr rk-addrow">
            <span className="rk-ctl">
              <button
                className={`rk-addsnd ${dropAdd ? "drop" : ""}`}
                title={s.addSoundHint}
                onClick={(e) =>
                  openMenu?.(e, [
                    { kind: "title", label: s.addSound.toUpperCase() },
                    ...DRUM_SOUNDS.map((snd) => ({ label: s.drumNames[snd], onClick: () => addPad(snd) })),
                  ])
                }
                onDragOver={(e) => {
                  if (!onPadDrop || !sampleDrag(e.dataTransfer)) return;
                  e.preventDefault();
                  setDropAdd(true);
                }}
                onDragLeave={() => setDropAdd(false)}
                onDrop={(e) => {
                  if (!onPadDrop) return;
                  e.preventDefault();
                  setDropAdd(false);
                  addPad("clap", e.dataTransfer);
                }}
              >
                <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.5" /></svg>
                <span>{s.addSound}</span>
              </button>
            </span>
          </div>
        )}
      </div>
      {vpad && velOpen && (
        <div className="vel" style={{ ["--pc" as string]: PAD_COLORS[vpad.sound] ?? "var(--hl)" }}>
          <div className="vh">
            <span>{s.velocity}</span>
            <b>{vpad.sample?.name ?? s.drumNames[vpad.sound]}</b>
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
                <span key={i} data-step={i} className={`vb st-col ${v > 0 ? kindOf(v) : "off"} ${Math.floor(i / 4) % 2 ? "odd" : ""}`}>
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

/** Per klank een eigen kleur (rij, stappen, aanslag), uit de themakleuren: zo lees je het patroon in één oogopslag. */
const PAD_COLORS: Record<string, string> = {
  kick: "var(--red65)",
  snare: "var(--yellow62)",
  clap: "var(--pink63)",
  hatClosed: "var(--cyan61)",
  hatOpen: "var(--blue68)",
  tomLow: "var(--purple73)",
  tomHigh: "var(--purple83)",
  crash: "var(--blue78)",
};

/**
 * Een kleine draaiknop voor het rack (volume, pan, swing): omhoog of omlaag slepen (Shift fijner), wiel, dubbelklik
 * terug. `from` is waar de boog begint: onderaan links (volume, swing) of in het midden (pan).
 */
function RackKnob({ value, min, max, reset, from, title, onChange }: { value: number; min: number; max: number; reset: number; from: "min" | "mid"; title: string; onChange(v: number): void }) {
  const ref = useRef<SVGSVGElement>(null);
  const live = useRef({ value, onChange });
  useEffect(() => {
    live.current = { value, onChange };
  });
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  const t = (value - min) / (max - min);
  const a0 = -135;
  const a = a0 + t * 270;
  const am = from === "mid" ? 0 : a0;
  const pt = (deg: number, r: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${11 + r * Math.cos(rad)} ${11 + r * Math.sin(rad)}`;
  };
  const arc = (d1: number, d2: number) => (Math.abs(d2 - d1) < 0.5 ? "" : `M${pt(Math.min(d1, d2), 8.5)}A8.5 8.5 0 ${Math.abs(d2 - d1) > 180 ? 1 : 0} 1 ${pt(Math.max(d1, d2), 8.5)}`);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = ((max - min) / 60) * (e.shiftKey ? 0.25 : 1);
      live.current.onChange(clamp(live.current.value + (e.deltaY < 0 ? step : -step)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });
  return (
    <svg
      ref={ref}
      className="rk-knob"
      viewBox="0 0 22 22"
      width={22}
      height={22}
      role="slider"
      aria-label={title}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onDoubleClick={() => onChange(reset)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const y0 = e.clientY;
        const v0 = value;
        e.currentTarget.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => live.current.onChange(clamp(v0 + ((y0 - ev.clientY) / (ev.shiftKey ? 600 : 150)) * (max - min)));
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    >
      <title>{title}</title>
      <path className="rk-track" d={arc(a0, a0 + 270)} />
      <path className="rk-fill" d={arc(am, a)} />
      <circle className="rk-cap" cx="11" cy="11" r="5.5" />
      <path className="rk-tick" d={`M${pt(a, 2)}L${pt(a, 5.5)}`} />
    </svg>
  );
}
