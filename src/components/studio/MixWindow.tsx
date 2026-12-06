"use client";

// Het Mix-venster van de studio, zoals in Pro Tools: per kanaal een strook met
// inserts, in- en uitgang, pan, de knoppen, een fader met meter en de naam.
// Rechts de master. Alles werkt meteen, ook tijdens het afspelen: elk kanaal is
// een vaste weg in het mengpaneel (src/lib/mixer.ts).

import { MISSING } from "@/i18n/rack";
import { FrozenMark } from "./FrozenMark";
import { PinMark } from "./PinMark";
import { usePinOffsets } from "./usePinOffsets";
import { memo, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import { dbToFader, faderToDb, formatDb, formatPan } from "@/lib/mixer";
import { MeterFader, mfPos } from "./MeterFader";
import { useFlip } from "./useFlip";
import { effectName, MAX_INSERTS, type Effect } from "@/lib/effects";
import { MAX_SENDS } from "@/lib/sends";
import { inkOn } from "@/lib/ink";
import { SENDS } from "@/i18n/sends";
import type { SendView } from "./sendMenu";
import { autoId, useAutoValue } from "@/lib/autoLive";
import { AUTO_MODE_LABEL } from "./autoModeMenu";
import type { AutoMode } from "@/lib/automation";

export interface StripSpec {
  id: string;
  name: string;
  color: string;
  /** In decibel; -100 of minder is niets. */
  db: number;
  pan: number | null;
  onDb(db: number): void;
  onPan?(pan: number): void;
  /** Hernoemen met een dubbelklik op het naambordje (alleen echte sporen). */
  onRename?(name: string): void;
  meter(): (AnalyserNode | null)[];
  /** Een rij met de ingang (alleen echte sporen). */
  input?: React.ReactNode;
  output: string;
  /** Cue-mixen (docs/cue.md): het uitgangsvak opent de keuze master of uitgangspaar. */
  onOutput?: (e: React.MouseEvent) => void;
  buttons?: React.ReactNode;
  master?: boolean;
  /** Het instrument, het eerste in de signaalweg: een vak boven de inserts (`auto`: vanzelf het eigen instrument). */
  instrument?: { name: string; auto?: boolean; /** Meer dan één instrumentlaag (docs/layers.md). */ layers?: number };
  /** Klik op het instrument: zijn venster (of het menu); rechtsklik: een ander instrument kiezen. */
  onInstrument?(e: React.MouseEvent): void;
  onInstrumentMenu?(e: React.MouseEvent): void;
  /** De effecten in de inserts; zonder dit veld heeft de strook geen inserts. */
  inserts?: Effect[];
  /** Plug-ins die op deze computer niet zijn (docs/rack.md): id naar "Naam (FORMAAT)". */
  missingFx?: ReadonlyMap<string, string>;
  /** Een leeg vakje aangeklikt: kies een effect. */
  onAddInsert?(e: React.MouseEvent): void;
  /** Een effect aangeklikt: open het. */
  onOpenInsert?(id: string, e?: React.MouseEvent): void;
  /** Rechtermuisknop op een effect. */
  onInsertMenu?(id: string, e: React.MouseEvent): void;
  /** Geselecteerd (zoals in de sporenlijst); klik selecteert, Shift reeks, Ctrl/Cmd erbij. */
  selected?: boolean;
  /** Vastgezet (Track Pin): blijft links staan bij horizontaal scrollen, met een speldje. */
  pinned?: boolean;
  onSelect?(e: React.MouseEvent): void;
  /** Mag in een andere volgorde gesleept worden (echte sporen, niet Click of Master). */
  movable?: boolean;
  /** De sends onder de inserts; zonder dit veld heeft de strook geen sends. */
  sends?: SendView[];
  /** Een leeg send-vak aangeklikt: kies een doel (of een nieuwe aux). */
  onAddSend?(e: React.MouseEvent): void;
  /** Klik of rechtermuisknop op een send. */
  onSendMenu?(id: string, e: React.MouseEvent): void;
  /** Niveau (slepen in het vak) en pan (slepen in het puntje rechts). */
  onSendDb?(id: string, db: number): void;
  onSendPan?(id: string, pan: number): void;
  /** Een aux (ontvangt sends, geen eigen geluid): een klein teken op het naambordje. */
  aux?: boolean;
  /** Bevroren (freeze): een sneeuwvlok op het naambordje, de inserts staan vast. */
  frozen?: "frozen" | "stale";
  /** Rechtsklik op het naambordje: het menu van het spoor (freeze, bounce in place). */
  onMenu?(e: React.MouseEvent): void;
  /** Automation: van wie de lijnen zijn (spoor-id of `__master`), en de modus met zijn menu. */
  auto?: string;
  autoMode?: AutoMode;
  onAutoMode?(e: React.MouseEvent): void;
}

/** Hoeveel send-vakken alle stroken tonen: genoeg voor de drukste plus een lege, minstens twee. */
export function sendRows(strips: StripSpec[]): number {
  const most = Math.max(0, ...strips.map((x) => (x.sends ? x.sends.length + (x.sends.length < MAX_SENDS ? 1 : 0) : 0)));
  return Math.min(MAX_SENDS, Math.max(2, most));
}

/** Waar de streepjes naast de fader staan. */
const SCALE = [12, 6, 0, -5, -10, -20, -40, -60];

export function MixWindow({ strips, s, onAdd, onReorder, canDrop, onDropOn, onDropOver }: {
  strips: StripSpec[];
  s: StudioDict;
  onAdd?: (e: React.MouseEvent) => void;
  /** Een strook verslepen: neerzetten vóór `before` (of achteraan als null). */
  onReorder?: (id: string, before: string | null) => void;
  /** Iets uit de browser op een strook (id) of naast de stroken (null: een nieuw spoor). */
  canDrop?: (dt: DataTransfer) => boolean;
  onDropOn?: (id: string | null, e: React.DragEvent) => void;
  /** Er hangt iets uit de browser boven een strook: het label bij de muis (docs/layers.md). True: afgehandeld (met
   *  preventDefault als het mag), anders het gewone slepen. */
  onDropOver?: (id: string | null, e: React.DragEvent) => boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<string | null | undefined>(undefined);
  const dropAt = (e: React.DragEvent) => (e.target as Element).closest<HTMLElement>(".strip[data-strip]")?.dataset.strip ?? null;
  // Slepen aan het naambordje: de strook volgt de muis, een lijn toont waar hij landt.
  const [drag, setDrag] = useState<{ id: string; dx: number; line: number } | null>(null);
  const dragged = useRef(false);
  function startDrag(id: string, e: React.PointerEvent<HTMLElement>) {
    if (e.button !== 0 || !onReorder || !box.current) return;
    const root = box.current;
    const x0 = e.clientX;
    const items = [...root.querySelectorAll<HTMLElement>("[data-strip][data-movable]")].map((el) => ({ id: el.dataset.strip!, r: el.getBoundingClientRect() }));
    if (!items.length) return;
    let on = false;
    let before: string | null = null;
    const calc = (cx: number) => {
      before = null;
      let x = items[items.length - 1].r.right;
      for (const it of items) {
        if (cx < it.r.left + it.r.width / 2) {
          before = it.id;
          x = it.r.left;
          break;
        }
      }
      return x - root.getBoundingClientRect().left + root.scrollLeft;
    };
    dragged.current = false;
    const move = (ev: PointerEvent) => {
      if (!on && Math.abs(ev.clientX - x0) < 5) return;
      on = true;
      dragged.current = true;
      document.body.classList.add("strip-dragging");
      setDrag({ id, dx: ev.clientX - x0, line: calc(ev.clientX) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("strip-dragging");
      if (on) {
        calc(ev.clientX);
        if (before !== id) onReorder(id, before);
        setTimeout(() => void (dragged.current = false), 0);
      }
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  // Eén vaste functie voor elke strook (anders is elke strook bij elke render nieuw voor memo).
  const startRef = useRef(startDrag);
  // eslint-disable-next-line react-hooks/refs
  startRef.current = startDrag;
  const [plateDown] = useState(() => (id: string, e: React.PointerEvent<HTMLElement>) => startRef.current(id, e));
  useFlip(box, "data-strip", strips.map((x) => x.id).join(","), drag?.id ?? null, "x");
  usePinOffsets(box, ".strip.pinned", "x");
  const tracks = strips.filter((x) => !x.master);
  const master = strips.find((x) => x.master);
  const rows = sendRows(strips);
  // Het instrumentvak staat er alleen als een strook een instrument heeft; dan bij allemaal, zodat de vakken gelijk lopen.
  const inst = strips.some((x) => x.instrument);
  return (
    <div
      className={`mixer ${inst ? "with-inst" : ""} ${over === null ? "dropnew" : ""}`}
      ref={box}
      style={{ "--snd-rows": rows } as React.CSSProperties}
      onDragOver={(e) => {
        if (!canDrop?.(e.dataTransfer)) return;
        const at = dropAt(e);
        // Een instrument of effect uit de browser: het doel zegt zelf of het kan en toont wat er gebeurt (true).
        if (onDropOver?.(at, e)) {
          const ok = e.defaultPrevented;
          if (over !== (ok ? at : undefined)) setOver(ok ? at : undefined);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (over !== at) setOver(at);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(undefined)}
      onDrop={(e) => {
        setOver(undefined);
        if (!canDrop?.(e.dataTransfer)) return;
        e.preventDefault();
        onDropOn?.(dropAt(e), e);
      }}
    >
      <div className="labels">
        {inst && <div className="sec inst">{s.instrumentWord.toUpperCase()}</div>}
        <div className="sec ins">{s.inserts}</div>
        <div className="sec snd">{SENDS.sends}</div>
        <div className="sec io">I/O</div>
        <div className="sec pn" />
        <div className="sec bt" />
        <div className="sec fd" />
        {/* Onzichtbaar, even hoog als het getal en het naambordje onder elke strook: zo
            lopen de kopjes links gelijk met de vakken van de stroken. */}
        <div className="lcd vol num" style={{ visibility: "hidden" }} aria-hidden>0.0</div>
        <div className="plate" style={{ visibility: "hidden" }} aria-hidden>x</div>
      </div>
      {tracks.map((st) => (
        <Strip
          key={st.id}
          st={st}
          s={s}
          rows={rows}
          inst={inst}
          dx={drag?.id === st.id ? drag.dx : 0}
          dropOver={over === st.id}
          onPlateDown={st.movable ? plateDown : undefined}
          wasDragged={dragged}
        />
      ))}
      {onAdd && (
        <button className="addstrip" onClick={onAdd} onContextMenu={onAdd} title={s.addTrackHint}>
          <svg viewBox="0 0 10 10" width="14" height="14" aria-hidden><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.4" /></svg>
          <span>{s.addTrack}</span>
        </button>
      )}
      {master && <Strip st={master} s={s} rows={rows} inst={inst} dropOver={over === master.id} />}
      {drag && <span className="stripdrop" style={{ left: drag.line }} />}
    </div>
  );
}

/** De inspector links in het Edit-venster: de strook van het gekozen spoor en de master. */
export function Inspector({ strips, selected, s, canDrop, onDropOn, onDropOver }: {
  strips: StripSpec[];
  selected: string;
  s: StudioDict;
  /** Iets uit de browser op de strook van het spoor of de master (docs/layers.md). */
  canDrop?: (dt: DataTransfer) => boolean;
  onDropOn?: (id: string, e: React.DragEvent) => void;
  onDropOver?: (id: string, e: React.DragEvent) => boolean;
}) {
  const track = strips.find((x) => x.id === selected) ?? strips.find((x) => !x.master);
  const master = strips.find((x) => x.master);
  const rows = sendRows([track, master].filter((x): x is StripSpec => !!x));
  const inst = !!track?.instrument;
  const [over, setOver] = useState<string | null>(null);
  const at = (e: React.DragEvent) => (e.target as Element).closest<HTMLElement>(".strip[data-strip]")?.dataset.strip ?? null;
  return (
    <div
      className={`mixer inspector ${inst ? "with-inst" : ""}`}
      style={{ "--snd-rows": rows } as React.CSSProperties}
      onDragOver={(e) => {
        const id = at(e);
        if (!id || !canDrop?.(e.dataTransfer)) return setOver(null);
        if (onDropOver?.(id, e)) return setOver(e.defaultPrevented ? id : null);
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (over !== id) setOver(id);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
      onDrop={(e) => {
        const id = at(e);
        setOver(null);
        if (!id || !canDrop?.(e.dataTransfer)) return;
        e.preventDefault();
        onDropOn?.(id, e);
      }}
    >
      {track && <Strip key={track.id} st={track} s={s} rows={rows} inst={inst} dropOver={over === track.id} />}
      {master && <Strip st={master} s={s} rows={rows} inst={inst} dropOver={over === master.id} />}
    </div>
  );
}

// Gememoïseerd: EditWindow bewaart de stroken per spoor, dus een venster openen of een ander spoor kiezen tekent alleen
// de stroken die echt veranderden (5-12-2026).
const Strip = memo(function Strip({ st, s, rows, inst = false, dx = 0, dropOver = false, onPlateDown, wasDragged }: {
  st: StripSpec;
  s: StudioDict;
  rows: number;
  /** Een rij voor het instrument (leeg bij een strook zonder). */
  inst?: boolean;
  dx?: number;
  /** Er hangt iets uit de browser boven deze strook. */
  dropOver?: boolean;
  onPlateDown?: (id: string, e: React.PointerEvent<HTMLElement>) => void;
  wasDragged?: React.RefObject<boolean>;
}) {
  const [renaming, setRenaming] = useState(false);
  return (
    <div
      data-strip={st.id}
      data-movable={st.movable ? "" : undefined}
      className={`strip ${st.pinned ? "pinned" : ""} ${st.master ? "master" : ""} ${st.selected ? "sel" : ""} ${dx ? "dragging" : ""} ${dropOver ? "dropover" : ""}`}
      style={dx ? { transform: `translateX(${dx}px)` } : undefined}
      onClick={(e) => {
        // Klikken op de strook zelf (niet op een knop, fader of veld) selecteert hem.
        if (wasDragged?.current || (e.target as Element).closest("button, input, .mfader, .knob, .osel, .slot")) return;
        st.onSelect?.(e);
      }}
    >
      {inst && (
        <div className="sec inst">
          {st.instrument ? (
            <button
              className={`slot fx on instslot ${st.instrument.auto ? "auto" : ""}`}
              title={`${s.instrumentWord}: ${st.instrument.name}`}
              onClick={(e) => st.onInstrument?.(e)}
              onContextMenu={(e) => st.onInstrumentMenu?.(e)}
            >
              <svg className="ico" viewBox="0 0 12 12" width="11" height="11" aria-hidden><rect x="0.5" y="2" width="11" height="8" rx="1" fill="none" stroke="currentColor" /><path d="M3.5 2v5M6 2v5M8.5 2v5" stroke="currentColor" strokeWidth="1.4" /></svg>
              <span>{st.instrument.name}</span>
              {!!st.instrument.layers && <span className="laycount">{st.instrument.layers}</span>}
            </button>
          ) : (
            <span className="slot off" />
          )}
        </div>
      )}
      <div className={`sec ins ${st.frozen === "frozen" ? "frozen" : ""}`}>
        {["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].slice(0, MAX_INSERTS).map((x, i) => {
          const fx = st.inserts?.[i];
          if (!st.inserts) return <span key={x} className="slot off" />;
          if (!fx) {
            // Alleen het eerste lege vakje neemt een nieuw effect; zo blijft de volgorde dicht.
            const next = i === st.inserts.length && !!st.onAddInsert;
            return (
              <button key={x} data-ins={st.inserts.length} className={`slot fx ${next ? "add" : "off"}`} disabled={!next} title={next ? s.fxAdd : undefined} onClick={(e) => st.onAddInsert?.(e)} onContextMenu={(e) => next && st.onAddInsert?.(e)}>
                {next ? "+" : ""}
              </button>
            );
          }
          return (
            <button
              key={x}
              data-ins={i}
              className={`slot fx on ${fx.bypass ? "bypass" : ""}${st.missingFx?.has(fx.id) ? " missing" : ""}`}
              title={st.missingFx?.has(fx.id) ? MISSING.slot(st.missingFx.get(fx.id)!) : `${effectName(fx, s.fxNames)}${fx.bypass ? ` (${s.fxBypass})` : ""}`}
              onClick={(e) => st.onOpenInsert?.(fx.id, e)}
              onContextMenu={(e) => st.onInsertMenu?.(fx.id, e)}
            >
              {effectName(fx, s.fxNames)}
            </button>
          );
        })}
      </div>
      <div className="sec snd">
        {Array.from({ length: rows }, (_, i) => {
          const x = st.sends?.[i];
          if (!st.sends) return <span key={i} className="slot off" />;
          if (!x) {
            const next = i === st.sends.length && !!st.onAddSend;
            return (
              <button key={i} className={`slot fx ${next ? "add" : "off"}`} disabled={!next} onClick={(e) => st.onAddSend?.(e)} onContextMenu={(e) => next && st.onAddSend?.(e)}>
                {next ? "+" : ""}
              </button>
            );
          }
          return <SendSlot key={x.id} x={x} st={st} />;
        })}
      </div>
      <div className="sec io">
        {st.input ?? <span className="slot" />}
        {st.onOutput ? (
          <button className="slot outsel" onClick={(e) => st.onOutput?.(e)} onContextMenu={(e) => st.onOutput?.(e)}>
            {st.output}
          </button>
        ) : (
          <span className="slot">{st.output}</span>
        )}
        {st.autoMode ? (
          <button className={`slot automode am-${st.autoMode}`} onClick={(e) => st.onAutoMode?.(e)} onContextMenu={(e) => st.onAutoMode?.(e)}>
            {AUTO_MODE_LABEL[st.autoMode]}
          </button>
        ) : (
          <span className="slot off" />
        )}
      </div>
      <div className="sec pn">
        {st.pan !== null && st.onPan ? (
          <>
            <Knob value={st.pan} onChange={st.onPan} title={s.panHint} auto={st.auto && autoId(st.auto, "pan")} />
            <AutoNum className="lcd num" value={st.pan} format={formatPan} auto={st.auto && autoId(st.auto, "pan")} />
          </>
        ) : null}
      </div>
      <div className="sec bt">{st.buttons}</div>
      <div className="sec fd">
        <div className="scale num">
          {SCALE.map((d) => (
            <span key={d} style={{ bottom: `calc(var(--cap) / 2 + ${mfPos(d)} * (100% - var(--cap)))` }}>{d > 0 ? `+${d}` : d}</span>
          ))}
        </div>
        {/* Fader en meter in één: het niveau loopt door de fader, het greepje is het volume. */}
        <MeterFader vertical db={st.db} onChange={st.onDb} sources={st.meter} title={s.faderHint} auto={st.auto && autoId(st.auto, "volume")} />
      </div>
      <AutoNum className="lcd vol num" value={st.db} format={formatDb} auto={st.auto && autoId(st.auto, "volume")} />
      {renaming && st.onRename ? (
        <input
          className="plate edit"
          style={{ borderTopColor: st.color }}
          defaultValue={st.name}
          autoFocus
          maxLength={40}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            setRenaming(false);
            const v = e.target.value.trim();
            if (v && v !== st.name) st.onRename?.(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setRenaming(false);
          }}
        />
      ) : (
        <div
          className="plate"
          style={{ borderTopColor: st.color, ...({ "--tc": st.color, "--tci": inkOn(st.color) } as React.CSSProperties) }}
          title={st.onRename ? `${st.name}. ${s.renameHint}` : st.name}
          onDoubleClick={() => st.onRename && setRenaming(true)}
          onPointerDown={onPlateDown ? (e) => onPlateDown(st.id, e) : undefined}
          onContextMenu={st.onMenu && ((e) => { e.preventDefault(); st.onMenu!(e); })}
        >
          <span>{st.name}</span>
          {st.pinned && <PinMark />}
          {st.frozen && <FrozenMark state={st.frozen} onClick={st.onMenu} />}
          {st.aux && <em className="auxmark">{SENDS.aux}</em>}
        </div>
      )}
    </div>
  );
});

/**
 * Een send-vak: de naam van het doel, het niveau als balkje (op de schaal van de fader)
 * en rechts een puntje voor de pan. Slepen zijwaarts verzet het niveau (Shift fijner),
 * in het puntje de pan; dubbelklik of Alt-klik zet terug (0 dB, midden). Een klik zonder
 * slepen of de rechtermuisknop opent het menu. Tijdens slepen staat de waarde in het vak.
 */
export function SendSlot({ x, st }: { x: SendView; st: StripSpec }) {
  const [live, setLive] = useState<string | null>(null);
  const drag = useRef<{ x0: number; v: number; w: number; pan: boolean; moved: boolean } | null>(null);
  const pos = dbToFader(x.db);
  // Het niveau volgt zijn lijn (`send:<id>`); slepen schrijft in Touch, Latch en Write.
  const lvl = useRef<HTMLSpanElement>(null);
  const ctl = useAutoValue(st.auto && autoId(st.auto, `send:${x.id}`), x.db, (v) => {
    if (lvl.current) lvl.current.style.width = `${dbToFader(v) * 100}%`;
  });
  const setDb = (db: number) => {
    if (!ctl.move(db)) st.onSendDb?.(x.id, db);
  };
  const onceDb = (db: number) => {
    ctl.start();
    setDb(db);
    ctl.end();
  };
  return (
    <div
      className={`slot snd ${x.off ? "isoff" : ""} ${x.pre ? "pre" : ""}`}
      data-midi={st.auto && autoId(st.auto, `send:${x.id}`)}
      style={{ "--sc": x.color ?? "var(--hl)" } as React.CSSProperties}
      title={SENDS.slotTitle(x.name, formatDb(x.db), formatPan(x.pan), !!x.pre, !!x.off)}
      onContextMenu={(e) => st.onSendMenu?.(x.id, e)}
      onDoubleClick={(e) => {
        const pan = (e.target as Element).closest(".sp");
        if (pan) st.onSendPan?.(x.id, 0);
        else onceDb(0);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const pan = !!(e.target as Element).closest(".sp");
        if (e.altKey) {
          if (pan) st.onSendPan?.(x.id, 0);
          else onceDb(0);
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        if (!pan) ctl.start();
        drag.current = { x0: e.clientX, v: pan ? x.pan : dbToFader(ctl.shown()), w: e.currentTarget.getBoundingClientRect().width, pan, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x0;
        if (!d.moved && Math.abs(dx) < 3) return;
        d.moved = true;
        const k = e.shiftKey ? 0.2 : 1;
        if (d.pan) {
          const v = Math.round(Math.max(-1, Math.min(1, d.v + (dx / 60) * k)) * 100) / 100;
          setLive(formatPan(v));
          st.onSendPan?.(x.id, v);
        } else {
          const db = store(faderToDb(Math.max(0, Math.min(1, d.v + (dx / d.w) * k))));
          setLive(formatDb(db));
          setDb(db);
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        setLive(null);
        if (d && !d.pan) ctl.end();
        if (d && !d.moved) st.onSendMenu?.(x.id, e);
      }}
    >
      <span className="lvl" ref={lvl} style={{ width: `${pos * 100}%` }} />
      <span className="nm">{live ?? x.name}</span>
      <span className="sp"><i style={{ left: `${((x.pan + 1) / 2) * 100}%` }} /></span>
    </div>
  );
}

/**
 * De fader. Slepen schuift, met Shift fijner; Alt-klik (Option op de Mac) zet
 * hem op 0 dB, net als dubbelklikken, zoals in elke DAW.
 */
export function Fader({ db, onChange, title }: { db: number; onChange(db: number): void; title: string }) {
  const drag = useRef<{ y: number; p: number; h: number } | null>(null);
  const p = dbToFader(db);
  return (
    <div
      className="fader"
      title={title}
      onDoubleClick={() => onChange(0)}
      onPointerDown={(e) => {
        if (e.altKey) return onChange(0);
        e.currentTarget.setPointerCapture(e.pointerId);
        const box = e.currentTarget.getBoundingClientRect();
        // Naast de kap klikken springt erheen; op de kap pak je hem vast.
        const at = 1 - (e.clientY - box.top) / box.height;
        const start = Math.abs(at - p) * box.height > 10 ? at : p;
        if (start !== p) onChange(store(faderToDb(start)));
        drag.current = { y: e.clientY, p: start, h: box.height };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const next = d.p - ((e.clientY - d.y) / d.h) * (e.shiftKey ? 0.2 : 1);
        onChange(store(faderToDb(next)));
      }}
      onPointerUp={() => void (drag.current = null)}
    >
      <span className="groove" />
      <span className="cap" style={{ bottom: `calc(${p * 100}% - 10px)` }} />
    </div>
  );
}

/** Op een tiende afgerond, en niets als -100 zodat het in JSON past. */
function store(db: number): number {
  if (!Number.isFinite(db) || db <= -100) return -100;
  return Math.round(db * 10) / 10;
}

/** De panknop. Omhoog slepen is naar rechts; Alt-klik of dubbelklik zet hem in het midden. */
export function Knob({ value, onChange, title, auto }: { value: number; onChange(v: number): void; title: string; auto?: string }) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const angle = value * 135;
  const line = useRef<SVGLineElement>(null);
  const ctl = useAutoValue(auto, value, (v) => line.current?.setAttribute("transform", `rotate(${v * 135} 15 15)`));
  const change = (v: number) => {
    if (!ctl.move(v)) onChange(v);
  };
  const once = (v: number) => {
    ctl.start();
    change(v);
    ctl.end();
  };
  return (
    <svg
      className="knob"
      data-midi={auto}
      viewBox="0 0 30 30"
      width={30}
      height={30}
      role="slider"
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      onDoubleClick={() => once(0)}
      onPointerDown={(e) => {
        if (e.altKey) return once(0);
        e.currentTarget.setPointerCapture(e.pointerId);
        ctl.start();
        drag.current = { y: e.clientY, v: ctl.shown() };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const next = Math.max(-1, Math.min(1, d.v - (e.clientY - d.y) / (e.shiftKey ? 400 : 100)));
        change(Math.round(next * 100) / 100);
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = null;
        ctl.end();
      }}
    >
      <title>{title}</title>
      <circle cx="15" cy="15" r="12" fill="#1c1c1d" stroke="#0e0e0f" />
      <circle cx="15" cy="15" r="9.5" fill="url(#knobface)" />
      <defs>
        <linearGradient id="knobface" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6a6a6d" />
          <stop offset="1" stopColor="#3c3c3f" />
        </linearGradient>
      </defs>
      <line ref={line} x1="15" y1="15" x2="15" y2="6.5" style={{ stroke: "var(--hl-text, var(--hl))" }} strokeWidth="2" strokeLinecap="round" transform={`rotate(${angle} 15 15)`} />
    </svg>
  );
}

/** Een getal dat zijn automationlijn volgt (buiten React om), zoals het volume onder een strook. */
export function AutoNum({ value, format, auto, className }: { value: number; format(v: number): string; auto?: string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  useAutoValue(auto, value, (v) => {
    if (el.current) el.current.textContent = format(v);
  });
  return <span className={className} ref={el}>{format(value)}</span>;
}
