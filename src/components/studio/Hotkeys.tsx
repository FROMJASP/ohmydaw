"use client";

// Sneltoetsen instellen, zoals de Key Map-stand in Ableton: zet de mapping-stand
// aan, dan staat bij elke knop zijn toets. Klik een knop en druk een toets. Heeft
// een ander commando die toets al, dan zie je dat en kies je of je hem overneemt.
// Sets staan op deze computer (localStorage), zodat iedereen die hier werkt een
// eigen set kan kiezen. Het rekenwerk staat in src/lib/hotkeys.ts.

import { MouseMappings } from "./MouseMappings";
import { ScriptsSection } from "./ScriptsSection";
import { RadialSection } from "./RadialSettings";
import { AppMenu } from "./AppMenu";
import { Select } from "./Select";
import { askConfirm, DialogHost } from "./Dialog";
import { SharedWorkspacesHost } from "./SharedWorkspaces";
import { EmojiInputs, EmojiPicker } from "./EmojiPicker";
import { installKeepInView } from "@/lib/keepInView";
import { installErrorWatch, installHangWatch } from "@/lib/hangWatch";
import { installTestHook } from "@/lib/testHook";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  assign,
  Bindings,
  browserReserved,
  CommandId,
  COMMANDS,
  comboOf,
  conflictOf,
  formatCombo,
  normalize,
  removeKey,
  reservedFor,
  TemplateId,
  templateBindings,
  TEMPLATE_REV,
  withNewTemplateKeys,
  TEMPLATES,
} from "@/lib/hotkeys";
import { STUDIO, type StudioDict } from "@/i18n/studio";
import { RemoteHost } from "@/components/remote/RemoteHost";
import { MidiControl, midiLearn, idOfTarget, useMidiLearn, useMidiMap } from "./MidiControl";
import { activeSet, midiSets, MIDI_TEMPLATES, removeBinding as removeMidiBinding, updateBinding, type MidiTemplateId } from "@/lib/midiMap";
import { MODE_NAMES, sourceLabel, targetLabel, type MidiBinding, type MidiMode, type MidiTarget } from "@/lib/midiLearn";
import { MIDI_CTL } from "@/i18n/midiCtl";
import type { Lang } from "@/i18n/dict";

// ---------------------------------------------------------------- opslag

export interface HotkeySet {
  id: string;
  name: string;
  template: TemplateId;
  bindings: Bindings;
}
interface Stored {
  active: string;
  sets: HotkeySet[];
  /** De TEMPLATE_REV waarmee de sets voor het laatst zijn aangevuld. */
  rev?: number;
}

const KEY = "makemusic-hotkeys-v1";
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

function fresh(mac: boolean): Stored {
  return { active: "default", rev: TEMPLATE_REV, sets: [{ id: "default", name: "OhMyDAW", template: "makemusic", bindings: templateBindings("makemusic", mac) }] };
}

let cache: Stored | null = null;
const listeners = new Set<() => void>();
function read(): Stored {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Stored) : null;
    if (parsed?.sets?.length) {
      const old = (parsed.rev ?? 1) < TEMPLATE_REV;
      cache = {
        ...parsed,
        rev: TEMPLATE_REV,
        sets: parsed.sets.map((x) => {
          const b = normalize(x.bindings as Record<string, string | string[]>);
          // Ronde 5: in de OhMyDAW-set wordt Mod+G groeperen (zoals Pro Tools); het raster schuift naar Mod+Alt+G.
          if ((parsed.rev ?? 1) < 5 && x.template === "makemusic" && b.gridCycle?.includes("Mod+G") && !b.groupTracks) {
            b.gridCycle = [...b.gridCycle.filter((c) => c !== "Mod+G"), "Mod+Alt+G"];
          }
          // Ronde 34: het radial menu krijgt W erbij als die toets in deze set nog vrij is.
          if ((parsed.rev ?? 1) < 34 && b.radialMenu && !Object.values(b).some((v) => v?.includes("W"))) b.radialMenu = ["W", ...b.radialMenu];
          // Een set van voor de laatste ronde krijgt de nieuwe toetsen van zijn template erbij.
          return { ...x, bindings: old ? withNewTemplateKeys(b, templateBindings(x.template, isMac())) : b };
        }),
      };
      if (old) localStorage.setItem(KEY, JSON.stringify(cache));
    } else cache = fresh(isMac());
  } catch {
    cache = fresh(isMac());
  }
  return cache;
}
function write(next: Stored) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Geen opslag (privévenster): dan geldt het voor nu.
  }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const SERVER: Stored = fresh(false);

/** De sets zoals ze nu zijn (gedeelde workspaces: onthouden voor Try, `sharedTry.ts`). */
export type HotkeyStore = Stored;
export function hotkeysNow(): HotkeyStore {
  return read();
}
/** Alles terug zoals het was (Revert na Try). */
export function restoreHotkeys(s: HotkeyStore): void {
  write(s);
}
/** Een set erbij (of vervangen met dezelfde id) en meteen actief. */
export function addHotkeySet(set: HotkeySet): void {
  const cur = read();
  write({ ...cur, active: set.id, sets: [...cur.sets.filter((x) => x.id !== set.id), set] });
}

// ---------------------------------------------------------------- context

interface Pending {
  cmd: CommandId;
  combo: string;
  /** Wie de toets al heeft, of dat hij een akkoordletter is. */
  taken: CommandId | null;
  chordLetter: boolean;
  browser: boolean;
}

export interface HotkeysApi {
  mac: boolean;
  sets: HotkeySet[];
  active: HotkeySet;
  bindings: Bindings;
  /** Alle toetsen van een commando, om te tonen. */
  label(cmd: CommandId): string;
  keys(cmd: CommandId): string[];
  commandFor(combo: string): CommandId | null;
  /** Props voor een knop: zo weet de mapping-stand welke knop wat doet. */
  hk(cmd: CommandId): { "data-cmd": CommandId; "data-key": string };
  mapping: boolean;
  setMapping(on: boolean): void;
  listening: CommandId | null;
  /** Luisteren naar een toets; "add" zet hem erbij in plaats van te vervangen. */
  listen(cmd: CommandId | null, mode?: "replace" | "add"): void;
  addMode: boolean;
  setAddMode(on: boolean): void;
  setActive(id: string): void;
  createSet(name: string, template: TemplateId): void;
  renameSet(id: string, name: string): void;
  deleteSet(id: string): void;
  resetSet(id: string): void;
  setBinding(cmd: CommandId, combo: string | null, mode?: "replace" | "add"): void;
  removeBinding(cmd: CommandId, combo: string): void;
}

const Ctx = createContext<HotkeysApi | null>(null);

export function useHotkeys(): HotkeysApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useHotkeys buiten HotkeysProvider");
  return v;
}

export function HotkeysProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const s = STUDIO[lang];
  // Menu's en vensters altijd binnen beeld, waar de panelen ook staan.
  useEffect(() => installKeepInView(), []);
  useEffect(() => installHangWatch(), []);
  useEffect(() => installErrorWatch(), []);
  useEffect(() => installTestHook(), []);
  const store = useSyncExternalStore(subscribe, read, () => SERVER);
  const mac = useSyncExternalStore(subscribe, isMac, () => false);
  const active = store.sets.find((x) => x.id === store.active) ?? store.sets[0];
  const bindings = active.bindings;
  const [mapping, setMappingState] = useState(false);
  const [listening, setListening] = useState<CommandId | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Knoppen houden na een klik geen focus. Anders drukt de spatie (play en
  // stop) ook de knop in die je het laatst aanklikte: na een klik op opnemen
  // begon de volgende spatie zo een nieuwe opname.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const b = (e.target as HTMLElement | null)?.closest?.("button");
      if (!b || !b.closest(".studio")) return;
      // Een open tekstveld eerst afsluiten, zodat wat je typte vastgelegd wordt.
      const el = document.activeElement as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) el.blur();
      e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if ((e.key === " " || e.key === "Enter") && el?.tagName === "BUTTON" && el.closest(".studio") && !el.closest(".win-overlay")) {
        if (e.key === " ") {
          e.preventDefault();
          el.blur();
        }
      }
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  const update = useCallback(
    (fn: (st: Stored) => Stored) => write(fn(read())),
    [],
  );
  const setBinding = useCallback(
    (cmd: CommandId, combo: string | null, mode: "replace" | "add" = "replace") =>
      update((st) => ({ ...st, sets: st.sets.map((x) => (x.id === st.active ? { ...x, bindings: assign(x.bindings, cmd, combo, mode) } : x)) })),
    [update],
  );
  const removeBinding = useCallback(
    (cmd: CommandId, combo: string) =>
      update((st) => ({ ...st, sets: st.sets.map((x) => (x.id === st.active ? { ...x, bindings: removeKey(x.bindings, cmd, combo) } : x)) })),
    [update],
  );
  /** Vervangen (zoals Ableton) of een toets erbij zetten. */
  const [addMode, setAddMode] = useState(false);

  const setMapping = useCallback((on: boolean) => {
    setMappingState(on);
    if (!on) midiLearn.setOn(false);
    setListening(null);
    setPending(null);
    setNotice(null);
  }, []);

  /** Een toets die je net drukte: vrij is meteen toewijzen, bezet vraagt eerst. */
  const offer = useCallback(
    (cmd: CommandId, combo: string) => {
      const taken = conflictOf(bindings, combo, cmd);
      const chordLetter = !!reservedFor(combo);
      const browser = browserReserved(combo);
      if (!taken && !chordLetter && !browser) {
        setBinding(cmd, combo, addMode ? "add" : "replace");
        setListening(null);
        setNotice(s.hkAssigned(s.cmds[cmd], formatCombo(combo, mac)));
        return;
      }
      setPending({ cmd, combo, taken, chordLetter, browser });
    },
    [bindings, setBinding, s, mac, addMode],
  );

  // Geen browsermenu (afbeelding opslaan, inspecteren) in de studio; waar het
  // zin heeft staat een eigen menu. In tekstvelden blijft knippen en plakken.
  useEffect(() => {
    const off = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest?.("input, textarea, [contenteditable]")) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", off);
    return () => window.removeEventListener("contextmenu", off);
  }, []);

  // Klikken in de mapping-stand: niet de knop indrukken, maar hem kiezen.
  useEffect(() => {
    if (!mapping) return;
    const onClick = (e: MouseEvent) => {
      if (midiLearn.get().on) {
        const t = e.target as HTMLElement;
        if (t.closest?.("[data-hk-ui]")) return;
        const cmd = (t.closest?.("[data-cmd]") as HTMLElement | null)?.dataset.cmd;
        const tempo = t.closest?.(".tempobox, .tempowrap");
        if (!cmd && !tempo) return;
        e.preventDefault();
        e.stopPropagation();
        midiLearn.listen(cmd ? { type: "cmd", cmd } : { type: "param", param: { scope: "song", key: "tempo" } });
        return;
      }
      const el = (e.target as HTMLElement).closest?.("[data-cmd]") as HTMLElement | null;
      if (!el || el.closest("[data-hk-ui]")) return;
      e.preventDefault();
      e.stopPropagation();
      setPending(null);
      setNotice(null);
      setListening(el.dataset.cmd as CommandId);
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, [mapping]);

  // MIDI-stand: Escape stopt met luisteren, Delete of Backspace haalt de koppelingen van de gekozen knop weg.
  const midi = useMidiLearn();
  useEffect(() => {
    if (!midi.on) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (midi.target) midiLearn.listen(null);
        else setMapping(false);
      } else if ((e.code === "Delete" || e.code === "Backspace") && midi.target) {
        e.preventDefault();
        e.stopImmediatePropagation();
        bindingsOf(midi.target).forEach((b) => removeMidiBinding(b.id));
        midiLearn.listen(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [midi.on, midi.target, setMapping]);

  // Luisteren naar de nieuwe toets. Escape annuleert, Backspace haalt hem weg.
  useEffect(() => {
    if (!listening || pending || midi.on) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === "Escape") return setListening(null);
      const combo = comboOf(e, mac);
      if (combo) offer(listening, combo);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [listening, pending, mac, offer, setBinding, s, midi.on]);

  const api = useMemo<HotkeysApi>(
    () => ({
      mac,
      sets: store.sets,
      active,
      bindings,
      label: (cmd) => (bindings[cmd] ?? []).map((k) => formatCombo(k, mac)).join(" / "),
      keys: (cmd) => bindings[cmd] ?? [],
      commandFor: (combo) => conflictOf(bindings, combo),
      hk: (cmd) => ({ "data-cmd": cmd, "data-key": (bindings[cmd] ?? []).map((k) => formatCombo(k, mac)).join(" ") }),
      mapping,
      setMapping,
      listening,
      listen: (cmd, mode) => {
        setPending(null);
        setNotice(null);
        if (mode) setAddMode(mode === "add");
        setListening(cmd);
      },
      addMode,
      setAddMode,
      setActive: (id) => update((st) => ({ ...st, active: id })),
      createSet: (name, template) =>
        update((st) => {
          const id = crypto.randomUUID();
          return { ...st, active: id, sets: [...st.sets, { id, name, template, bindings: templateBindings(template, mac) }] };
        }),
      renameSet: (id, name) => update((st) => ({ ...st, sets: st.sets.map((x) => (x.id === id ? { ...x, name } : x)) })),
      deleteSet: (id) =>
        update((st) => {
          const sets = st.sets.filter((x) => x.id !== id);
          if (!sets.length) return fresh(mac);
          return { active: st.active === id ? sets[0].id : st.active, sets };
        }),
      resetSet: (id) =>
        update((st) => ({ ...st, sets: st.sets.map((x) => (x.id === id ? { ...x, bindings: templateBindings(x.template, mac) } : x)) })),
      setBinding,
      removeBinding,
    }),
    [mac, store.sets, active, bindings, mapping, setMapping, listening, update, setBinding, removeBinding, addMode],
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      <DialogHost />
      <SharedWorkspacesHost />
      <EmojiPicker />
      <EmojiInputs keys={() => bindings.emoji ?? []} mac={mac} />
      <AppMenu s={s} hot={api} />
      <MidiControl />
      <RemoteHost />
      {mapping && <KeyBadges listening={listening} midi={midi.on} />}
      {(mapping || listening) && (
        <MapBar
          s={s}
          api={api}
          pending={pending}
          notice={notice}
          onAccept={() => {
            if (!pending) return;
            setBinding(pending.cmd, pending.combo, addMode ? "add" : "replace");
            setNotice(s.hkAssigned(s.cmds[pending.cmd], formatCombo(pending.combo, mac)));
            setPending(null);
            setListening(null);
          }}
          onCancel={() => {
            setPending(null);
            setListening(null);
          }}
        />
      )}
    </Ctx.Provider>
  );
}

// ---------------------------------------------------------------- labels in de mapping-stand
// Bij elke knop zijn toets, in een eigen laag bovenop alles (Jasper, 3-12-2026: "sommige
// hotkeys kun je niet zien of zitten in elkaar"). Een label kan dus nooit wegvallen achter
// een rand van zijn vak, en elk label zoekt een vrije plek: onder de knop, erboven, ernaast,
// en anders een stukje verder. Knoppen die je niet ziet (onder een venster, buiten beeld)
// krijgen geen label.

interface Badge {
  key: string;
  text: string;
  x: number;
  y: number;
  w: number;
  on: boolean;
  empty: boolean;
}

const BADGE_H = 15;
/** De breedte van een label, gemeten met precies de stijl van een label (en onthouden). */
const widths = new Map<string, number>();
function textW(t: string): number {
  let w = widths.get(t);
  if (w === undefined) {
    const probe = document.createElement("span");
    probe.className = "hkb";
    probe.style.cssText = "position:fixed;visibility:hidden;left:-999px;top:0";
    probe.textContent = t;
    document.body.appendChild(probe);
    w = Math.ceil(probe.getBoundingClientRect().width) + 1;
    probe.remove();
    if (w > 1) widths.set(t, w);
  }
  return w;
}

/** Waar de labels komen: per knop de eerste plek die vrij is en in beeld. Los na te rekenen. */
export function placeBadges(
  items: { id: string; text: string; w: number; r: { x: number; y: number; w: number; h: number } }[],
  view: { w: number; h: number },
): { id: string; x: number; y: number }[] {
  const taken: { x: number; y: number; w: number; h: number }[] = [];
  const hit = (a: { x: number; y: number; w: number; h: number }) =>
    taken.some((b) => a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2 && a.y < b.y + b.h + 1 && b.y < a.y + a.h + 1);
  const inView = (a: { x: number; y: number; w: number; h: number }) => a.x >= 2 && a.y >= 2 && a.x + a.w <= view.w - 2 && a.y + a.h <= view.h - 2;
  const out: { id: string; x: number; y: number }[] = [];
  // Van boven naar beneden, links naar rechts: zo landen labels van een rij knoppen netjes naast elkaar.
  const order = [...items].sort((p, q) => p.r.y - q.r.y || p.r.x - q.r.x);
  for (const it of order) {
    const { r, w } = it;
    const cx = r.x + r.w / 2 - w / 2;
    const cy = r.y + r.h / 2 - BADGE_H / 2;
    const below = r.y + r.h - 5;
    const tries = [
      { x: cx, y: below },
      // Eerst een stukje opzij onder de knop, zodat labels van knoppen naast elkaar allebei onder blijven.
      ...[4, 8, 12].flatMap((d) => [{ x: cx + d, y: below }, { x: cx - d, y: below }]),
      { x: cx, y: r.y - BADGE_H + 5 },
      { x: r.x + r.w + 2, y: cy },
      { x: r.x - w - 2, y: cy },
      { x: cx, y: cy },
    ];
    for (let k = 1; k <= 6; k++) tries.push({ x: cx, y: r.y + r.h - 5 + k * (BADGE_H + 1) }, { x: cx + k * 14, y: r.y + r.h - 5 });
    const clamp = (p: { x: number; y: number }) => ({ x: Math.max(2, Math.min(view.w - w - 2, p.x)), y: Math.max(2, Math.min(view.h - BADGE_H - 2, p.y)) });
    let pick = tries.map((p) => ({ ...p, w, h: BADGE_H })).find((a) => inView(a) && !hit(a));
    if (!pick) pick = { ...clamp(tries[0]), w, h: BADGE_H };
    taken.push(pick);
    out.push({ id: it.id, x: Math.round(pick.x), y: Math.round(pick.y) });
  }
  return out;
}

/** Welke MIDI-koppelingen bij een doel horen (een commando, of de knop met dit id). */
function bindingsOf(t: MidiTarget): MidiBinding[] {
  const set = activeSet();
  if (t.type === "cmd") return set.bindings.filter((b) => b.target.type === "cmd" && b.target.cmd === t.cmd);
  const want = idOfTarget(t) ?? JSON.stringify(t.param);
  return set.bindings.filter((b) => b.target.type === "param" && (idOfTarget(b.target) ?? JSON.stringify(b.target.param)) === want);
}

/** In de MIDI-stand: per knop de labels van zijn koppelingen ("CC 7", "C3"). */
function midiLabels(): { cmd: Map<string, string>; id: Map<string, string> } {
  const cmd = new Map<string, string>();
  const id = new Map<string, string>();
  const add = (m: Map<string, string>, k: string, v: string) => m.set(k, m.has(k) ? `${m.get(k)} ${v}` : v);
  for (const b of activeSet().bindings) {
    const label = sourceLabel(b.src);
    if (b.target.type === "cmd") add(cmd, b.target.cmd, label);
    else {
      const k = idOfTarget(b.target);
      if (k) add(id, k, label);
    }
  }
  return { cmd, id };
}

function KeyBadges({ listening, midi }: { listening: CommandId | null; midi: boolean }) {
  const [badges, setBadges] = useState<Badge[]>([]);
  const learning = useMidiLearn();
  const want = learning.target ? (learning.target.type === "cmd" ? `cmd:${learning.target.cmd}` : `id:${idOfTarget(learning.target)}`) : null;
  useEffect(() => {
    let raf = 0;
    let last = "";
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (midi) return midiTick();
      const els = [...document.querySelectorAll<HTMLElement>(".studio [data-cmd], .remote-mix [data-cmd]")].filter((el) => !el.closest("[data-hk-ui]"));
      const items: Parameters<typeof placeBadges>[0] = [];
      const meta = new Map<string, { text: string; on: boolean; empty: boolean }>();
      els.forEach((el, i) => {
        const b = el.getBoundingClientRect();
        if (b.width < 2 || b.height < 2 || b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) return;
        // Ligt er iets anders bovenop (een venster, een menu)? Dan geen label.
        const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, b.left + b.width / 2)), Math.min(innerHeight - 1, Math.max(0, b.top + b.height / 2)));
        if (top && !el.contains(top) && !top.contains(el) && !top.closest("[data-hk-badges]")) return;
        const key = el.dataset.key ?? "";
        const id = `${el.dataset.cmd}#${i}`;
        const text = key || "+";
        meta.set(id, { text, on: el.dataset.cmd === listening, empty: !key });
        items.push({ id, text, w: textW(text), r: { x: b.left, y: b.top, w: b.width, h: b.height } });
      });
      const placed = placeBadges(items, { w: innerWidth, h: innerHeight });
      const next = placed.map((p) => {
        const m = meta.get(p.id)!;
        return { key: p.id, text: m.text, x: p.x, y: p.y, w: items.find((x) => x.id === p.id)!.w, on: m.on, empty: m.empty };
      });
      const sig = JSON.stringify(next);
      if (sig !== last) {
        last = sig;
        setBadges(next);
      }
    };
    // De MIDI-stand: knoppen met een commando, knoppen met een waarde (data-midi) en het tempo.
    const midiTick = () => {
      const labels = midiLabels();
      const els = [...document.querySelectorAll<HTMLElement>(".studio [data-cmd], .studio [data-midi], .studio .tempobox")].filter((el) => !el.closest("[data-hk-ui]"));
      const items: Parameters<typeof placeBadges>[0] = [];
      const meta = new Map<string, { text: string; on: boolean; empty: boolean }>();
      els.forEach((el, i) => {
        const b = el.getBoundingClientRect();
        if (b.width < 2 || b.height < 2 || b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth) return;
        const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, b.left + b.width / 2)), Math.min(innerHeight - 1, Math.max(0, b.top + b.height / 2)));
        if (top && !el.contains(top) && !top.contains(el) && !top.closest("[data-hk-badges]")) return;
        const key = el.dataset.cmd ? `cmd:${el.dataset.cmd}` : `id:${el.dataset.midi ?? "__song|tempo"}`;
        const text = el.dataset.cmd ? labels.cmd.get(el.dataset.cmd) : labels.id.get(el.dataset.midi ?? "__song|tempo");
        const id = `${key}#${i}`;
        meta.set(id, { text: text ?? "+", on: key === want, empty: !text });
        items.push({ id, text: text ?? "+", w: textW(text ?? "+"), r: { x: b.left, y: b.top, w: b.width, h: b.height } });
      });
      const placed = placeBadges(items, { w: innerWidth, h: innerHeight });
      const next = placed.map((p) => {
        const m = meta.get(p.id)!;
        return { key: p.id, text: m.text, x: p.x, y: p.y, w: items.find((x) => x.id === p.id)!.w, on: m.on, empty: m.empty };
      });
      const sig = JSON.stringify(next);
      if (sig !== last) {
        last = sig;
        setBadges(next);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [listening, midi, want]);
  return (
    <div className={`hkbadges ${midi ? "midi" : ""}`} data-hk-badges aria-hidden>
      {badges.map((b) => (
        <span key={b.key} className={`hkb ${b.on ? "on" : ""} ${b.empty ? "empty" : ""}`} style={{ left: b.x, top: b.y, width: b.w }}>
          {b.text}
        </span>
      ))}
    </div>
  );
}

/** De balk onderin tijdens de mapping-stand: wat je doet, en de keuze bij een conflict. */
function MapBar({ s, api, pending, notice, onAccept, onCancel }: {
  s: StudioDict; api: HotkeysApi; pending: Pending | null; notice: string | null; onAccept(): void; onCancel(): void;
}) {
  const key = pending ? formatCombo(pending.combo, api.mac) : "";
  const midi = useMidiLearn();
  const map = useMidiMap();
  const modeToggle = api.mapping && (
    <span className="seg mapmode">
      <button className={`b ${midi.on ? "" : "on"}`} onClick={() => midiLearn.setOn(false)}>{MIDI_CTL.keys}</button>
      <button className={`b ${midi.on ? "on" : ""}`} onClick={() => { api.listen(null); midiLearn.setOn(true); }}>{MIDI_CTL.midi}</button>
    </span>
  );
  if (midi.on) {
    const cmdName = (c: string) => s.cmds[c as CommandId] ?? c;
    const existing = midi.target ? bindingsOf(midi.target) : [];
    return (
      <div className="mapbar" data-hk-ui>
        <span className="mtag">{s.hkMapping}</span>
        {modeToggle}
        <Select value={map.active} onChange={(e) => midiSets.setActive(e.target.value)} title={MIDI_CTL.set}>
          {map.sets.map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </Select>
        {midi.target ? (
          <span className="msg live">
            {MIDI_CTL.move(targetLabel(midi.target, cmdName))}
            {existing.length > 0 && (
              <button className="b" onClick={() => { existing.forEach((b) => removeMidiBinding(b.id)); midiLearn.listen(null); }}>{MIDI_CTL.remove}</button>
            )}
          </span>
        ) : midi.last ? (
          <span className="msg">
            {MIDI_CTL.learned(sourceLabel(midi.last.src), targetLabel(midi.last.target, cmdName))}
            {midi.last.target.type === "param" && (
              <Select value={midi.last.mode} title={MIDI_CTL.mode} onChange={(e) => { updateBinding(midi.last!.id, { mode: e.target.value as MidiMode }); midiLearn.listen(null); }}>
                {(Object.keys(MODE_NAMES) as MidiMode[]).map((m) => (
                  <option key={m} value={m}>{MODE_NAMES[m]}</option>
                ))}
              </Select>
            )}
          </span>
        ) : (
          <span className="msg">{MIDI_CTL.intro}</span>
        )}
        <span className="sp" />
        <button className="b dark" onClick={() => window.dispatchEvent(new CustomEvent("studio:open", { detail: "hotkeys" }))}>{s.hkAll}</button>
        <button className="b on" onClick={() => api.setMapping(false)}>{s.hkDone}</button>
      </div>
    );
  }
  return (
    <div className="mapbar" data-hk-ui>
      <span className="mtag">{s.hkMapping}</span>
      {modeToggle}
      <Select value={api.active.id} onChange={(e) => api.setActive(e.target.value)} title={s.hkSet}>
        {api.sets.map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>
        ))}
      </Select>
      {pending ? (
        <span className="msg warn">
          {pending.taken && <>{s.hkTaken(key, s.cmds[pending.taken])} </>}
          {pending.chordLetter && <>{s.hkChordLetter(key)} </>}
          {pending.browser && <>{s.hkBrowser(key)} </>}
          <b>{s.hkUseFor(key, s.cmds[pending.cmd])}</b>
          <button className="b on" onClick={onAccept}>{pending.taken ? s.hkReplace : s.hkUse}</button>
          <button className="b" onClick={onCancel}>{s.hkCancel}</button>
        </span>
      ) : api.listening ? (
        <span className="msg live">
          {s.hkPress(s.cmds[api.listening])}
          <label className="add">
            <input type="checkbox" checked={api.addMode} onChange={(e) => api.setAddMode(e.target.checked)} />
            {s.hkAddExtra}
          </label>
          {api.keys(api.listening).length > 0 && (
            <button className="b" onClick={() => { api.setBinding(api.listening!, null); api.listen(null); }}>{s.hkRemoveAll}</button>
          )}
        </span>
      ) : (
        <span className="msg">{notice ?? s.hkIntro}</span>
      )}
      <span className="sp" />
      <button className="b dark" onClick={() => window.dispatchEvent(new CustomEvent("studio:open", { detail: "hotkeys" }))}>{s.hkAll}</button>
      {api.mapping && <button className="b on" onClick={() => api.setMapping(false)}>{s.hkDone}</button>}
    </div>
  );
}

/** Het venster met alle sneltoetsen, per groep, en het beheer van de sets. */
export function HotkeysPanel({ s, noMouse }: { s: StudioDict; /** De muis staat in Customize als eigen onderdeel. */ noMouse?: boolean }) {
  const api = useHotkeys();
  const [template, setTemplate] = useState<TemplateId>("protools");
  const groups = ["transport", "windows", "tracks", "edit"] as const;
  return (
    <div className="hkpanel">
      <div className="sets">
        <label>
          <span>{s.hkSet}</span>
          <Select value={api.active.id} onChange={(e) => api.setActive(e.target.value)}>
            {api.sets.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </Select>
        </label>
        <input
          key={api.active.id}
          className="name"
          defaultValue={api.active.name}
          title={s.hkRenameSet}
          onBlur={(e) => e.target.value.trim() && api.renameSet(api.active.id, e.target.value.trim())}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        <button className="b dark" title={s.hkResetHint(TEMPLATES[api.active.template].name)} onClick={async () => (await askConfirm(s.hkResetAsk, { ok: s.hkReset, cancel: s.askCancel })) && api.resetSet(api.active.id)}>{s.hkReset}</button>
        <button className="b dark" disabled={api.sets.length < 2} onClick={async () => (await askConfirm(s.hkDeleteAsk(api.active.name), { danger: true, ok: s.askDelete, cancel: s.askCancel })) && api.deleteSet(api.active.id)}>{s.hkDelete}</button>
      </div>
      <div className="sets">
        <span>{s.hkNewFrom}</span>
        <Select value={template} onChange={(e) => setTemplate(e.target.value as TemplateId)}>
          {(Object.keys(TEMPLATES) as TemplateId[]).map((t) => (
            <option key={t} value={t}>{TEMPLATES[t].name}</option>
          ))}
        </Select>
        <button className="b" onClick={() => api.createSet(TEMPLATES[template].name, template)}>{s.hkCreate}</button>
        <span className="hint">{s.hkTemplateNote}</span>
      </div>
      <p className="hint">{s.hkPanelHint}</p>
      <div className="groups">
        {groups.map((g) => (
          <section key={g}>
            <h3>{s.cmdGroups[g]}</h3>
            {COMMANDS.filter((c) => c.group === g).map((c) => (
              <div key={c.id} className={`row ${api.listening === c.id ? "listening" : ""}`}>
                <span>{s.cmds[c.id]}</span>
                <span className="chips">
                  {api.keys(c.id).map((k) => (
                    <span key={k} className="chip">
                      <button className="key" data-hk-ui title={s.hkChangeKey} onClick={() => api.listen(c.id, "replace")}>{formatCombo(k, api.mac)}</button>
                      <button className="x" data-hk-ui title={s.hkRemove} onClick={() => api.removeBinding(c.id, k)}>×</button>
                    </span>
                  ))}
                  {api.listening === c.id ? (
                    <span className="key live">{s.hkPressShort}</span>
                  ) : (
                    <button className="key add" data-hk-ui title={s.hkAddExtra} onClick={() => api.listen(c.id, "add")}>+</button>
                  )}
                </span>
              </div>
            ))}
          </section>
        ))}
        <MidiMappings s={s} />
        {!noMouse && <MouseMappings mac={api.mac} />}
        <RadialSection s={s} api={api} />
        <ScriptsSection mac={api.mac} commandFor={api.commandFor} cmdName={(c) => s.cmds[c]} />
        <section>
          <h3>{s.cmdGroups.fixed}</h3>
          <div className="row"><span>{s.hkTypeChord}</span><span className="key fixed">A … G</span></div>
          <div className="row"><span>{s.hkCancelKey}</span><span className="key fixed">Esc</span></div>
        </section>
      </div>
    </div>
  );
}

/** Alle MIDI-koppelingen van de actieve set, met hun bron, modus en pickup; sets en templates. */
function MidiMappings({ s }: { s: StudioDict }) {
  const map = useMidiMap();
  const set = map.sets.find((x) => x.id === map.active) ?? map.sets[0];
  const [template, setTemplate] = useState<MidiTemplateId>("selected");
  const cmdName = (c: string) => s.cmds[c as CommandId] ?? c;
  return (
    <section className="midimaps" data-hk-ui>
      <h3>{MIDI_CTL.mappings}</h3>
      <div className="sets">
        <Select value={set.id} onChange={(e) => midiSets.setActive(e.target.value)} title={MIDI_CTL.set}>
          {map.sets.map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </Select>
        <input key={set.id} className="name" defaultValue={set.name} onBlur={(e) => e.target.value.trim() && midiSets.rename(set.id, e.target.value.trim())} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        <button className="b dark" onClick={async () => (await askConfirm(MIDI_CTL.resetAsk, { ok: MIDI_CTL.reset, cancel: s.askCancel })) && midiSets.reset(set.id)}>{MIDI_CTL.reset}</button>
        <button className="b dark" disabled={map.sets.length < 2} onClick={async () => (await askConfirm(MIDI_CTL.deleteAsk(set.name), { danger: true, ok: s.askDelete, cancel: s.askCancel })) && midiSets.remove(set.id)}>{MIDI_CTL.delete}</button>
      </div>
      <div className="sets">
        <span>{MIDI_CTL.newFrom}</span>
        <Select value={template} onChange={(e) => setTemplate(e.target.value as MidiTemplateId)}>
          {(Object.keys(MIDI_TEMPLATES) as MidiTemplateId[]).map((t) => (
            <option key={t} value={t}>{MIDI_TEMPLATES[t].name}</option>
          ))}
        </Select>
        <button className="b" onClick={() => midiSets.create(MIDI_TEMPLATES[template].name, template)}>{MIDI_CTL.create}</button>
      </div>
      {set.bindings.length === 0 ? (
        <p className="hint">{MIDI_CTL.none}</p>
      ) : (
        set.bindings.map((b) => (
          <div key={b.id} className="row midirow">
            <span>{targetLabel(b.target, cmdName)}</span>
            <span className="chips">
              <span className="chip"><span className="key" title={b.port === "*" ? MIDI_CTL.anyPort : b.port}>{sourceLabel(b.src)}</span></span>
              {b.target.type === "param" && b.target.param.scope !== "song" && b.target.param.scope !== "master" && (
                <Select
                  value={b.target.param.scope}
                  onChange={(e) => {
                    const t = b.target as Extract<MidiTarget, { type: "param" }>;
                    updateBinding(b.id, { target: { type: "param", param: { ...t.param, scope: e.target.value as "sel" | "pos", pos: t.param.pos ?? 0 } } });
                  }}
                >
                  <option value="pos">{MIDI_CTL.scopePos}</option>
                  <option value="sel">{MIDI_CTL.scopeSel}</option>
                </Select>
              )}
              {b.target.type === "param" && (b.src.kind === "cc" ? (
                <Select value={b.mode} title={MIDI_CTL.mode} onChange={(e) => updateBinding(b.id, { mode: e.target.value as MidiMode })}>
                  {(Object.keys(MODE_NAMES) as MidiMode[]).map((m) => (
                    <option key={m} value={m}>{MODE_NAMES[m]}</option>
                  ))}
                </Select>
              ) : null)}
              {b.target.type === "param" && b.mode === "abs" && b.src.kind !== "note" && (
                <label className="add" title={MIDI_CTL.pickupHint}>
                  <input type="checkbox" checked={b.pickup !== false} onChange={(e) => updateBinding(b.id, { pickup: e.target.checked })} />
                  {MIDI_CTL.pickup}
                </label>
              )}
              <button className="x" title={MIDI_CTL.remove} onClick={() => removeMidiBinding(b.id)}>×</button>
            </span>
          </div>
        ))
      )}
    </section>
  );
}
