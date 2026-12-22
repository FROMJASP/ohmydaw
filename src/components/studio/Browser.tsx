"use client";

// De browser: een eigen paneel zoals de browser van Ableton (Jasper, 3-12-2026).
// Links de plekken (Clips van dit project, de eigen instrumenten en effecten, de
// plug-ins van deze computer en je samplemappen), rechts de boom van de gekozen plek
// met zoeken bovenaan (zoeken gaat over alles). Onderin voorluisteren met een kleine
// golfvorm en Auto. Alles is te slepen naar een spoor of de lege plek eronder, en de
// hele browser werkt met het toetsenbord: pijltjes, Enter zet erin, spatie luistert,
// links en rechts klappen in en uit of wisselen tussen plekken en lijst, een letter zoekt.
// De mappen zelf staan in src/lib/sampleLibrary.ts (ook schijfmappen van de app).

import { CHAIN } from "@/i18n/rack";
import { useChains } from "@/lib/presets";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Take } from "@/db/schema";
import type { StudioDict } from "@/i18n/studio";
import { BROWSER as B } from "@/i18n/browser";
import { audioContext } from "@/lib/audio";
import { decodedTake } from "@/lib/comp";
import { takeSeconds } from "@/lib/regions";
import { DRUM_KIT, instrumentName, PRESET_NAMES, SYNTH_PRESETS } from "@/lib/midi";
import { groupPlugins, isEffectPlugin, openPluginFolders, scanPlugins, useFreshPlugins, usePluginLibrary } from "@/lib/pluginLibrary";
import { PF } from "@/i18n/pluginFolders";
import { PluginScanBar } from "./PluginFolders";
import type { PluginInfo } from "@/lib/engine";
import { DEVICE_DRAG, dragImage, isInstrumentDevice, type BrowserDevice } from "@/lib/browserItems";
import { setDragDevice, setDragName } from "@/lib/deviceDrop";
import {
  access, addFileList, canKeepFolders, canReveal, children, fileAt, finishRemovals, forgetIndex, hasDisk, hideRoot, listRoots,
  pendingRemovals, pickDiskFolder, pickFolder, revealRoot, SAMPLE_DRAG, search, unhideRoot, type SampleNode, type SampleRoot,
} from "@/lib/sampleLibrary";
import { labelsOf, pullCollections, renameCollection, toggleCollection, useCollections, type CollItem } from "@/lib/collections";
import { itemsWith } from "@/lib/collectionClean";
import { ClipsList, TAKE_DRAG, type ClipsListProps } from "./ClipsList";
import type { MenuItem } from "./ContextMenu";
import { askText } from "./Dialog";

type Perm = "granted" | "denied" | "prompt";
type Place = "clips" | "instruments" | "effects" | "plugins" | "chains" | `root:${string}` | `col:${number}`;
type Info = { seconds: number; rate: number; channels: number; peaks: Float32Array };

interface Row {
  key: string;
  kind: "dir" | "file" | "clip" | "device" | "head";
  name: string;
  depth: number;
  meta?: string;
  /** Bibliotheekpad van een sample of map. */
  path?: string;
  take?: Take;
  /** Een clip uit Capture: het stuk van de echte take. */
  cap?: { takeId: string; offset: number; length: number };
  device?: BrowserDevice;
  /** Plug-in in meer formaten: de keuzes (CLAP, VST3, AU). */
  versions?: PluginInfo[];
  dim?: boolean;
  /** Pad van de ouder (om met links omhoog te gaan). */
  parent?: string;
}

// ---------------------------------------------------------------- voorkeuren (per computer)

const PREFS = "ohmydaw-sample-browser";
type Prefs = { auto: boolean; vol: number; place: Place };
function readPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? "{}");
    return { auto: p.auto !== false, vol: typeof p.vol === "number" ? p.vol : 0.8, place: typeof p.place === "string" ? p.place : "clips" };
  } catch {
    return { auto: true, vol: 0.8, place: "clips" };
  }
}

/** De browser openen op een plek (een bewaarde tab Clips van voor 0.210.0 opent hem op Clips). */
export function browserGoTo(place: "clips") {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? "{}");
    localStorage.setItem(PREFS, JSON.stringify({ ...p, place }));
  } catch {
    // geldt dan alleen nu
  }
  window.dispatchEvent(new CustomEvent("ohmydaw:browser-place", { detail: place }));
}

type Item = Omit<CollItem, "labels" | "t">;

/** De klasse van een rij: een clip heet `bclip`, want `.clip` is een region op de tijdlijn (position absolute). */
const rowClass = (kind: string) => (kind === "clip" ? "bclip" : kind);

/** Een rij met de zeven labels als bolletjes, voor het rechtsklikmenu (sneltoetsen 1 tot 7). */
function LabelPick({ item }: { item: Item }) {
  const coll = useCollections();
  const on = labelsOf(coll, item.key);
  return (
    <div className="lblpick">
      {coll.labels.map((l) => (
        <button
          key={l.id}
          className={on.includes(l.id) ? "on" : ""}
          style={{ ["--lc" as string]: l.color }}
          title={`${l.name} (${l.id})`}
          aria-pressed={on.includes(l.id)}
          onClick={() => toggleCollection(item, l.id)}
        />
      ))}
    </div>
  );
}

/** De gekleurde labels van een ding, klein achter de naam. */
export function LabelDots({ k }: { k: string }) {
  const coll = useCollections();
  const on = labelsOf(coll, k);
  if (!on.length) return null;
  return (
    <span className="lbldots">
      {on.map((id) => {
        const l = coll.labels.find((x) => x.id === id)!;
        return <i key={id} style={{ background: l.color }} title={l.name} />;
      })}
    </span>
  );
}

// ---------------------------------------------------------------- geluid

/** Uitgepakt geluid blijft even bewaard, zodat opnieuw luisteren meteen klinkt. */
const decoded = new Map<string, Promise<AudioBuffer | null>>();
function bufferOf(key: string, load: () => Promise<AudioBuffer | null>): Promise<AudioBuffer | null> {
  let p = decoded.get(key);
  if (!p) {
    p = load().catch(() => null);
    void p.then((b) => !b && decoded.delete(key));
    decoded.set(key, p);
    if (decoded.size > 40) decoded.delete(decoded.keys().next().value!);
  }
  return p;
}
const sampleBuffer = (path: string) =>
  bufferOf(`s:${path}`, async () => {
    const f = await fileAt(path);
    if (!f || /\.midi?$/i.test(f.name)) return null;
    return (await audioContext()).decodeAudioData(await f.arrayBuffer());
  });
const clipBuffer = (id: string) => bufferOf(`c:${id}`, () => decodedTake(id));
/** Een clip uit Capture: alleen zijn stuk van de take. */
const partBuffer = (id: string, p: { takeId: string; offset: number; length: number }) =>
  bufferOf(`k:${id}`, async () => {
    const b = await clipBuffer(p.takeId);
    if (!b) return null;
    const from = Math.max(0, Math.floor(p.offset * b.sampleRate));
    const n = Math.max(1, Math.min(b.length - from, Math.round(p.length * b.sampleRate)));
    const out = new AudioBuffer({ length: n, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate });
    for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(from, from + n), c);
    return out;
  });

function peaksOf(buf: AudioBuffer, n = 300): Float32Array {
  const out = new Float32Array(n);
  const step = Math.max(1, Math.floor(buf.length / n));
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let m = 0;
      const end = Math.min(d.length, (i + 1) * step);
      for (let j = i * step; j < end; j += 4) m = Math.max(m, Math.abs(d[j]));
      out[i] = Math.max(out[i], m);
    }
  }
  return out;
}

const fmt = (sec: number) => (sec < 60 ? `${sec.toFixed(sec < 10 ? 2 : 1)} s` : `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`);

// ---------------------------------------------------------------- iconen

const Ico = {
  clips: <svg viewBox="0 0 14 14"><rect x="2" y="3" width="10" height="8" rx="1.5" /><path d="M4.5 7h0M6.5 5.5v3M8.5 6v2" /></svg>,
  inst: <svg viewBox="0 0 14 14"><rect x="1.5" y="3" width="11" height="8" rx="1" /><path d="M4.5 3v5M7 3v5M9.5 3v5" /></svg>,
  fx: <svg viewBox="0 0 14 14"><path d="M2 10.5c1.5 0 2-7 3.5-7s2 7 3.5 7 2-4 3-4" /></svg>,
  plug: <svg viewBox="0 0 14 14"><path d="M5 2v3M9 2v3M3.5 5h7v2.5a3.5 3.5 0 0 1-7 0zM7 11v2" /></svg>,
  dir: <svg viewBox="0 0 14 14"><path d="M1.5 3.5h4l1.2 1.2h5.8v6.3h-11z" /></svg>,
  disk: <svg viewBox="0 0 14 14"><path d="M1.5 3.5h4l1.2 1.2h5.8v6.3h-11z" /><path d="M4 8.5h6" /></svg>,
  plus: <svg viewBox="0 0 14 14"><path d="M7 3v8M3 7h8" /></svg>,
  wave: <svg viewBox="0 0 14 14"><path d="M1.5 7h1M4 4.5v5M6 3v8M8 5v4M10 4v6M12.5 6.5v1" /></svg>,
  midi: <svg viewBox="0 0 14 14"><rect x="1.5" y="3.5" width="11" height="7" rx="1" /><path d="M4 6.5h1M6.5 6.5h1M9 6.5h1M4 8.5h6" /></svg>,
  chev: <svg viewBox="0 0 10 10"><path d="M3.5 2 6.5 5l-3 3" /></svg>,
  q: <svg viewBox="0 0 14 14"><circle cx="6" cy="6" r="3.8" /><path d="M9 9l3 3" /></svg>,
  x: <svg viewBox="0 0 10 10"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" /></svg>,
  phones: <svg viewBox="0 0 14 14"><path d="M2.5 9V7a4.5 4.5 0 0 1 9 0v2" /><rect x="1.8" y="8.5" width="2.4" height="3.6" rx=".8" /><rect x="9.8" y="8.5" width="2.4" height="3.6" rx=".8" /></svg>,
  play: <svg viewBox="0 0 14 14"><path d="M4 2.5v9l7.5-4.5z" className="f" /></svg>,
  stop: <svg viewBox="0 0 14 14"><rect x="3.5" y="3.5" width="7" height="7" className="f" /></svg>,
};
const ICON_HTML = {
  wave: '<svg viewBox="0 0 14 14"><path d="M1.5 7h1M4 4.5v5M6 3v8M8 5v4M10 4v6M12.5 6.5v1"/></svg>',
  inst: '<svg viewBox="0 0 14 14"><rect x="1.5" y="3" width="11" height="8" rx="1"/><path d="M4.5 3v5M7 3v5M9.5 3v5"/></svg>',
  fx: '<svg viewBox="0 0 14 14"><path d="M2 10.5c1.5 0 2-7 3.5-7s2 7 3.5 7 2-4 3-4"/></svg>',
};

const rowIcon = (r: Row) =>
  r.kind === "dir" ? Ico.dir : r.kind === "device" ? (r.device && isInstrumentDevice(r.device) ? Ico.inst : r.device?.kind === "plugin" ? Ico.plug : Ico.fx) : /\.midi?$/i.test(r.name) ? Ico.midi : Ico.wave;

const BUILT_IN_FX = ["eq", "comp", "multiband", "reverb", "delay", "limiter", "chorus", "flanger", "phaser", "tremolo", "autofilter", "saturate", "amp"] as const;
const VOICE_FX = ["deesser", "gate", "denoise", "tune"] as const;

// ---------------------------------------------------------------- de browser

export function Browser({ s, clipsList, plugins, onAddFile, onPlaceClip, onDevice, openMenu, onNote, head }: {
  s: StudioDict;
  /** De kop van het paneel (titel, slepen, sluiten): het zoekveld staat erin, zoals in Ableton. */
  head?: { title: string; dragTitle?: string; onPointerDown?(e: React.PointerEvent): void; close: React.ReactNode };
  /** De Clips van dit project: de hele lijst (hernoemen, stukken, Capture), sinds 0.210.0 alleen hier. */
  clipsList: ClipsListProps;
  openMenu(e: React.MouseEvent, items: MenuItem[]): void;
  /** Een melding met Undo (een map weggehaald). */
  onNote(n: { text: string; undo(): void } | null): void;
  /** Of deze app plug-ins van anderen kan laden. */
  plugins: boolean;
  onAddFile(file: File): void;
  onPlaceClip(take: Take): void;
  onDevice(d: BrowserDevice): void;
}) {
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [roots, setRoots] = useState<SampleRoot[]>([]);
  const [perm, setPerm] = useState<Record<string, Perm>>({});
  const [open, setOpen] = useState<Set<string>>(() => new Set(["h:voice"]));
  const [kids, setKids] = useState<Record<string, SampleNode[]>>({});
  const [sel, setSel] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ root: string; nodes: SampleNode[] }[] | null>(null);
  const [scanned, setScanned] = useState<number | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [fmtPick, setFmtPick] = useState<Record<string, string>>({});
  const listInput = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const placesRef = useRef<HTMLDivElement>(null);
  const qRef = useRef<HTMLInputElement>(null);
  const lib = usePluginLibrary();
  const clips = clipsList.rows;
  const coll = useCollections();
  useEffect(() => void pullCollections(), []);
  useEffect(() => {
    const go = (e: Event) => {
      setQuery("");
      setPrefs((p) => ({ ...p, place: (e as CustomEvent<Place>).detail }));
    };
    window.addEventListener("ohmydaw:browser-place", go);
    return () => window.removeEventListener("ohmydaw:browser-place", go);
  }, []);

  const savePrefs = (next: Partial<Prefs>) =>
    setPrefs((p) => {
      const n = { ...p, ...next };
      try {
        localStorage.setItem(PREFS, JSON.stringify(n));
      } catch {
        // geldt dan alleen nu
      }
      return n;
    });
  // Een plek die er niet meer is (map weggehaald, plug-ins in de browser, label zonder iets) toont Clips.
  const usedLabels = coll.labels.filter((l) => coll.items.some((i) => i.labels.includes(l.id)));
  const place: Place =
    (prefs.place.startsWith("root:") && !roots.some((r) => `root:${r.id}` === prefs.place)) ||
    (prefs.place.startsWith("col:") && !coll.labels.some((l) => `col:${l.id}` === prefs.place)) ||
    (prefs.place === "plugins" && !plugins)
      ? "clips"
      : prefs.place;

  const refreshRoots = useCallback(
    (): Promise<SampleRoot[]> =>
      listRoots().then(async (all) => {
        const hidden = pendingRemovals();
        const list = all.filter((r) => !hidden.includes(r.id));
        const p: Record<string, Perm> = {};
        for (const r of list) p[r.id] = await access(r.id);
        setRoots(list);
        setPerm(p);
        return list;
      }),
    [],
  );
  useEffect(() => {
    // Wat de vorige keer weggehaald werd en niet teruggezet: nu echt vergeten.
    void finishRemovals().then(refreshRoots);
  }, [refreshRoots]);

  // Plug-ins: zoeken als je de plek opent, en opnieuw kijken als je terugkomt van een installatie.
  useFreshPlugins(place === "plugins" && plugins);

  // ---------------------------------------------------------------- voorluisteren
  const player = useRef<{ src: AudioBufferSourceNode; gain: GainNode; started: number; seconds: number } | null>(null);
  const progress = useRef<HTMLDivElement>(null);
  const stop = useCallback(() => {
    const p = player.current;
    player.current = null;
    if (p) {
      p.src.onended = null;
      try {
        p.src.stop();
      } catch {
        // al gestopt
      }
    }
    setPlaying(null);
  }, []);
  useEffect(() => stop, [stop]);

  const volRef = useRef(prefs.vol);
  const bufFor = (r: Row) => (r.kind === "file" && r.path ? sampleBuffer(r.path) : r.kind === "clip" && r.take ? (r.cap ? partBuffer(r.take.id, r.cap) : clipBuffer(r.take.id)) : null);

  /** Pieken en gegevens van een rij ophalen (zonder te spelen), voor de golfvorm onderin. */
  const look = useCallback(async (r: Row) => {
    const b = await bufFor(r);
    if (b) setInfo((m) => (m[r.key] ? m : { ...m, [r.key]: { seconds: b.duration, rate: b.sampleRate, channels: b.numberOfChannels, peaks: peaksOf(b) } }));
    return b;
  }, []);

  const preview = useCallback(
    async (r: Row) => {
      stop();
      const buf = await look(r);
      if (!buf) return;
      const ctx = await audioContext();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = volRef.current;
      src.connect(gain).connect(ctx.destination);
      src.onended = () => {
        if (player.current?.src === src) {
          player.current = null;
          setPlaying(null);
        }
      };
      src.start();
      player.current = { src, gain, started: ctx.currentTime, seconds: buf.duration };
      setPlaying(r.key);
      // De voortgang loopt buiten React om, net als de playhead.
      const tick = () => {
        const p = player.current;
        const el = progress.current;
        if (!p || p.src !== src) {
          if (el) el.style.width = "0";
          return;
        }
        if (el) el.style.width = `${Math.min(1, (ctx.currentTime - p.started) / p.seconds) * 100}%`;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    [look, stop],
  );
  useEffect(() => {
    volRef.current = prefs.vol;
    if (player.current) player.current.gain.gain.value = prefs.vol;
  }, [prefs.vol]);

  // ---------------------------------------------------------------- mappen
  async function toggle(key: string, force?: boolean, path?: string) {
    const isOpen = open.has(key);
    const want = force ?? !isOpen;
    if (want === isOpen) return;
    const next = new Set(open);
    if (want) {
      next.add(key);
      if (path && !kids[path]) {
        const list = await children(path).catch(() => []);
        setKids((k) => ({ ...k, [path]: list }));
      }
    } else next.delete(key);
    setOpen(next);
  }

  // De inhoud van de gekozen map laden als hij gekozen wordt.
  const rootId = place.startsWith("root:") ? place.slice(5) : null;
  useEffect(() => {
    if (!rootId || perm[rootId] !== "granted" || kids[rootId]) return;
    void children(rootId).then((list) => setKids((k) => ({ ...k, [rootId]: list }))).catch(() => {});
  }, [rootId, perm, kids]);

  async function addFolder() {
    let r: SampleRoot | null = null;
    if (await hasDisk()) r = await pickDiskFolder(B.addFolder);
    else if (canKeepFolders()) r = await pickFolder();
    else return listInput.current?.click();
    if (!r) return;
    await refreshRoots();
    savePrefs({ place: `root:${r.id}` });
  }
  /** Weghalen met een melding en Undo: eerst verborgen, na 12 s echt vergeten. */
  async function removeFolder(r: SampleRoot) {
    hideRoot(r.id);
    await refreshRoots();
    const timer = setTimeout(() => {
      void finishRemovals(r.id);
      onNote(null);
    }, 12000);
    onNote({
      text: B.removed(r.name),
      undo: () => {
        clearTimeout(timer);
        unhideRoot(r.id);
        void refreshRoots();
        onNote(null);
      },
    });
  }
  /** Opnieuw lezen van schijf (nieuwe bestanden in de map). */
  function rescan(id: string) {
    forgetIndex(id);
    const under = (p: string) => p === id || p.startsWith(`${id}/`);
    setKids((k) => Object.fromEntries(Object.entries(k).filter(([p]) => !under(p))));
    setOpen((o) => new Set([...o].filter((k) => !(k.startsWith("f:") && under(k.slice(2))))));
    setInfo((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !(k.startsWith("f:") && under(k.slice(2))))));
  }
  function placeMenu(e: React.MouseEvent, id: Place) {
    if (id.startsWith("root:")) {
      const r = roots.find((x) => `root:${x.id}` === id);
      if (!r) return;
      return openMenu(e, [
        { kind: "title", label: r.name },
        ...(canReveal(r.id) ? [{ label: B.reveal, onClick: () => void revealRoot(r.id) }] : []),
        { label: B.rescan, onClick: () => rescan(r.id) },
        { kind: "sep" },
        { label: B.removeFolder, onClick: () => void removeFolder(r) },
      ]);
    }
    if (id === "plugins") {
      return openMenu(e, [
        { kind: "title", label: B.plugins },
        { label: PF.rescan, onClick: () => void scanPlugins() },
        { label: `${PF.title}…`, onClick: openPluginFolders },
      ]);
    }
    if (id.startsWith("col:")) {
      const l = coll.labels.find((x) => `col:${x.id}` === id);
      if (!l) return;
      return openMenu(e, [
        { kind: "title", label: l.name },
        { label: B.renameLabel, onClick: () => void askText(B.renameLabel, { value: l.name, ok: B.rename }).then((n) => n && renameCollection(l.id, n)) },
      ]);
    }
    e.preventDefault();
  }
  async function allow(id: string) {
    const p = await access(id, true);
    setPerm((m) => ({ ...m, [id]: p }));
  }

  // ---------------------------------------------------------------- rijen
  const chains = useChains();
  const allPlugins = useMemo(() => groupPlugins(lib.lib?.plugins ?? []), [lib.lib]);

  const deviceRows = useCallback(
    (which: "instruments" | "effects" | "plugins" | "chains", needle?: string): Row[] => {
      const has = (name: string, extra = "") => !needle || `${name} ${extra}`.toLowerCase().includes(needle);
      const out: Row[] = [];
      if (which === "chains") {
        // Chains (docs/rack.md): je eigen lijst; slepen of Enter zet ze achter de inserts van het spoor.
        for (const c of chains) if (has(c.name, "chain")) out.push({ key: `ch:${c.id}`, kind: "device", name: c.name, depth: 0, meta: String(c.chain.inserts.length), device: { kind: "chain", id: c.id } });
      } else if (which === "instruments") {
        for (const p of SYNTH_PRESETS) if (has(PRESET_NAMES[p], "synth")) out.push({ key: `i:${p}`, kind: "device", name: PRESET_NAMES[p], depth: 0, device: { kind: "synth", preset: p } });
        const kit = instrumentName(DRUM_KIT);
        if (has(kit, "drums")) out.push({ key: "i:kit", kind: "device", name: kit, depth: 0, device: { kind: "kit" } });
      } else if (which === "effects") {
        for (const t of BUILT_IN_FX) if (has(s.fxNames[t])) out.push({ key: `e:${t}`, kind: "device", name: s.fxNames[t], depth: 0, device: { kind: "fx", fx: t } });
        const voice: Row[] = [];
        for (const t of VOICE_FX) if (has(s.fxNames[t], "voice")) voice.push({ key: `e:${t}`, kind: "device", name: s.fxNames[t], depth: 1, device: { kind: "fx", fx: t }, parent: "h:voice" });
        if (has("Voice chain", "voice")) voice.push({ key: "e:chain", kind: "device", name: "Voice chain", depth: 1, device: { kind: "voiceChain" }, parent: "h:voice" });
        if (voice.length) {
          const isOpen = !!needle || open.has("h:voice");
          out.push({ key: "h:voice", kind: "dir", name: B.voice, depth: 0 });
          if (isOpen) out.push(...voice);
        }
      } else {
        const groups = new Map<string, Row[]>();
        for (const g of allPlugins) {
          if (!has(g.name, g.vendor)) continue;
          const pick = g.versions.find((v) => v.format === fmtPick[`${g.vendor}/${g.name}`]) ?? g.versions[0];
          const vendor = g.vendor || "Other";
          const row: Row = {
            key: `p:${g.vendor}/${g.name}`,
            kind: "device",
            name: g.name,
            depth: needle ? 0 : 1,
            meta: g.versions.map((v) => v.format.toUpperCase()).join(" "),
            versions: g.versions,
            device: { kind: "plugin", plugin: pick, instrument: !isEffectPlugin(pick) },
            parent: `v:${vendor}`,
          };
          if (!groups.has(vendor)) groups.set(vendor, []);
          groups.get(vendor)!.push(row);
        }
        for (const [vendor, rows] of groups) {
          if (needle) {
            out.push(...rows);
            continue;
          }
          out.push({ key: `v:${vendor}`, kind: "dir", name: vendor, depth: 0, meta: String(rows.length) });
          if (open.has(`v:${vendor}`)) out.push(...rows);
        }
      }
      return out;
    },
    [s.fxNames, open, allPlugins, fmtPick, chains],
  );

  const clipRows = useCallback(
    (needle?: string): Row[] =>
      clips
        .filter((c) => !needle || c.take.name.toLowerCase().includes(needle) || (c.track?.name ?? "").toLowerCase().includes(needle))
        .map((c) => ({
          key: `c:${c.take.id}`,
          kind: "clip" as const,
          name: c.take.name,
          depth: 0,
          meta: fmt(takeSeconds(c.take)),
          take: c.take,
          cap: c.capture,
          dim: !c.used || c.missing,
        })),
    [clips],
  );

  /** De dingen met een label (zoals een Collection van Ableton). */
  const colRows = useCallback(
    (label: number): Row[] =>
      itemsWith(coll, label).flatMap((i): Row[] => {
        if (i.kind === "sample" && i.path) {
          const root = i.path.split("/")[0];
          if (!roots.some((r) => r.id === root)) return [];
          return [{ key: i.key, kind: "file", name: i.name, depth: 0, path: i.path, dim: perm[root] !== "granted", meta: info[i.key] ? fmt(info[i.key].seconds) : undefined }];
        }
        if (i.kind === "device" && i.device) return [{ key: i.key, kind: "device", name: i.name, depth: 0, device: i.device as BrowserDevice }];
        const c = i.kind === "clip" ? clips.find((x) => x.take.id === i.take) : undefined;
        if (!c) return [];
        return [{ key: i.key, kind: "clip", name: c.take.name, depth: 0, meta: fmt(takeSeconds(c.take)), take: c.take, cap: c.capture, dim: !c.used || c.missing }];
      }),
    [coll, roots, perm, info, clips],
  );

  const treeRows = useMemo((): Row[] => {
    if (!rootId) return [];
    const out: Row[] = [];
    const walk = (path: string, depth: number) => {
      for (const n of kids[path] ?? []) {
        const key = `f:${n.path}`;
        out.push({ key, kind: n.kind, name: n.name, depth, path: n.path, parent: path === rootId ? undefined : `f:${path}`, meta: n.kind === "file" && info[key] ? fmt(info[key].seconds) : undefined });
        if (n.kind === "dir" && open.has(key)) walk(n.path, depth + 1);
      }
    };
    walk(rootId, 0);
    return out;
  }, [rootId, kids, open, info]);

  // ---------------------------------------------------------------- zoeken (over alles)
  const needle = query.trim().toLowerCase();
  const searching = needle.length >= 2;
  useEffect(() => {
    if (!searching) return;
    let live = true;
    const timer = setTimeout(() => {
      const ids = roots.filter((r) => perm[r.id] === "granted").map((r) => r.id);
      setScanned(0);
      void Promise.all(ids.map((id) => search([id], needle, (n) => live && setScanned(n)).then((nodes) => ({ root: id, nodes })))).then((res) => {
        if (!live) return;
        setFound(res.filter((x) => x.nodes.length));
        setScanned(null);
      });
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [needle, searching, roots, perm]);

  const rows = useMemo((): Row[] => {
    if (searching) {
      const out: Row[] = [];
      const section = (key: string, name: string, list: Row[]) => {
        if (!list.length) return;
        out.push({ key: `h:${key}`, kind: "head", name, depth: 0 });
        out.push(...list.map((r) => ({ ...r, depth: 0 })));
      };
      section("clips", B.clips, clipRows(needle));
      for (const f of found ?? []) {
        const root = roots.find((r) => r.id === f.root);
        section(
          `r:${f.root}`,
          root?.name ?? "",
          f.nodes.map((n) => ({ key: `f:${n.path}`, kind: "file" as const, name: n.path.slice(n.path.indexOf("/") + 1), path: n.path, depth: 0, meta: info[`f:${n.path}`] ? fmt(info[`f:${n.path}`].seconds) : undefined })),
        );
      }
      section("instruments", B.instruments, deviceRows("instruments", needle));
      section("effects", B.effects, deviceRows("effects", needle));
      if (plugins) section("plugins", B.plugins, deviceRows("plugins", needle));
      section("chains", CHAIN.place, deviceRows("chains", needle));
      return out;
    }
    if (place === "clips") return clipRows();
    if (place === "instruments" || place === "effects" || place === "plugins" || place === "chains") return deviceRows(place);
    if (place.startsWith("col:")) return colRows(Number(place.slice(4)));
    return treeRows;
  }, [searching, needle, found, roots, info, place, clipRows, deviceRows, treeRows, colRows, plugins]);

  const pickable = rows.filter((r) => r.kind !== "head");
  const selRow = rows.find((r) => r.key === sel) ?? null;

  /** Wat een rij als favoriet bewaart. */
  const itemOf = (r: Row): Item | null =>
    r.kind === "file" && r.path
      ? { key: r.key, name: r.name.slice(r.name.lastIndexOf("/") + 1), kind: "sample", path: r.path }
      : r.kind === "device" && r.device
        ? { key: r.key, name: r.name, kind: "device", device: r.device }
        : r.kind === "clip" && r.take
          ? { key: r.key, name: r.name, kind: "clip", take: r.take.id }
          : null;
  const clipItem = (id: string): Item | null => {
    const c = clips.find((x) => x.take.id === id);
    return c ? { key: `c:${id}`, name: c.take.name, kind: "clip", take: id } : null;
  };
  const labelRow = (item: Item): MenuItem => ({ kind: "custom", render: () => <LabelPick item={item} /> });
  function rowMenu(e: React.MouseEvent, r: Row) {
    const item = itemOf(r);
    if (!item) return e.preventDefault();
    setSel(r.key);
    openMenu(e, [
      { kind: "title", label: item.name },
      { label: B.add, hint: "Enter", onClick: () => void add(r) },
      ...(sound(r) ? [{ label: B.play, hint: "Space", onClick: () => void (playing === r.key ? stop() : preview(r)) }] : []),
      { kind: "sep" },
      { kind: "title", label: B.labels },
      labelRow(item),
    ]);
  }
  /** 1 tot 7 zet een label aan of uit, 0 haalt ze weg (zoals de Collections van Ableton). */
  const labelKey = (key: string, item: Item | null) => {
    if (!item || !/^[0-7]$/.test(key)) return false;
    toggleCollection(item, Number(key));
    return true;
  };

  // ---------------------------------------------------------------- kiezen, luisteren, erin zetten
  const sound = (r: Row | null) => !!r && (r.kind === "file" || r.kind === "clip");
  function choose(r: Row, listen: boolean) {
    setSel(r.key);
    if (!sound(r)) return;
    if (listen) void preview(r);
    else void look(r);
  }
  async function add(r: Row) {
    if (r.kind === "dir") return void toggle(r.key, undefined, r.path);
    if (r.kind === "file" && r.path) {
      const f = await fileAt(r.path);
      if (f) onAddFile(f);
    } else if (r.kind === "clip" && r.take) onPlaceClip(r.take);
    else if (r.kind === "device" && r.device) onDevice(r.device);
  }
  const scrollTo = (key: string) => listRef.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" });

  function onListKey(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLInputElement) return;
    const i = pickable.findIndex((r) => r.key === sel);
    const row = pickable[i];
    const go = (j: number) => {
      const next = pickable[Math.max(0, Math.min(pickable.length - 1, j))];
      if (!next) return;
      choose(next, prefs.auto);
      scrollTo(next.key);
    };
    if (!e.metaKey && !e.ctrlKey && !e.altKey && row && labelKey(e.key, itemOf(row))) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Een letter zoekt, zoals in Ableton.
    if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      setQuery((q) => q + e.key);
      qRef.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Enter", " ", "Escape", "Home", "End"].includes(e.key) || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i < 0 ? 0 : i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(pickable.length - 1);
    else if (e.key === "Escape") {
      if (playing) stop();
      else if (query) setQuery("");
    } else if (!row) {
      if (e.key === "ArrowLeft") placesRef.current?.focus();
    } else if (e.key === "ArrowRight") {
      if (row.kind === "dir") void toggle(row.key, true, row.path);
    } else if (e.key === "ArrowLeft") {
      if (row.kind === "dir" && open.has(row.key)) void toggle(row.key, false);
      else if (row.parent && pickable.some((r) => r.key === row.parent)) {
        setSel(row.parent);
        scrollTo(row.parent);
      } else placesRef.current?.focus();
    } else if (e.key === " ") {
      if (sound(row)) void (playing === row.key ? stop() : preview(row));
    } else if (e.key === "Enter") void add(row);
  }

  const placeList: { id: Place; name: string; icon: React.ReactNode; empty?: boolean }[] = [
    // Alle zeven collecties met hun kleur, zoals Ableton; een lege staat er gedimd.
    ...coll.labels.map((l) => ({ id: `col:${l.id}` as Place, name: l.name, icon: <i className="lbldot" style={{ background: l.color }} />, empty: !usedLabels.includes(l) })),
    { id: "clips", name: B.clips, icon: Ico.clips },
    { id: "instruments", name: B.instruments, icon: Ico.inst },
    { id: "effects", name: B.effects, icon: Ico.fx },
    ...(plugins ? [{ id: "plugins" as Place, name: B.plugins, icon: Ico.plug }] : []),
    { id: "chains", name: CHAIN.place, icon: Ico.fx },
    ...roots.map((r) => ({ id: `root:${r.id}` as Place, name: r.name, icon: r.kind === "disk" ? Ico.dir : Ico.dir })),
  ];
  const focusList = () => (listRef.current?.querySelector<HTMLElement>(".clipslist") ?? listRef.current)?.focus();
  /** Clips (de hele lijst) staat in de browser, met het zoekveld van de browser. */
  const clipsHere = place === "clips" && !searching;
  function onPlacesKey(e: React.KeyboardEvent) {
    const i = placeList.findIndex((p) => p.id === place);
    if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      setQuery((q) => q + e.key);
      qRef.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "Enter"].includes(e.key) || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const next = placeList[Math.max(0, Math.min(placeList.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) {
        setQuery("");
        savePrefs({ place: next.id });
      }
    } else {
      focusList();
      if (place === "clips") return;
      if (!sel || !pickable.some((r) => r.key === sel)) {
        const first = pickable[0];
        if (first) choose(first, false);
      }
    }
  }

  // ---------------------------------------------------------------- golfvorm onderin
  const selInfo = selRow && sound(selRow) ? info[selRow.key] : undefined;
  // De Clips-lijst kiest zelf; de speler onderin volgt (de rij van die clip in `clipRows`).
  const latest = useRef({ look, clips });
  // eslint-disable-next-line react-hooks/refs
  latest.current = { look, clips };
  const [clipSel] = useState(() => (id: string | null) => {
    setSel(id ? `c:${id}` : null);
    const c = id ? latest.current.clips.find((x) => x.take.id === id) : null;
    if (c) void latest.current.look({ key: `c:${id}`, kind: "clip", name: c.take.name, depth: 0, take: c.take });
  });
  const wave = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = wave.current;
    if (!c) return;
    const g = c.getContext("2d");
    if (!g) return;
    const w = (c.width = Math.max(1, c.clientWidth * devicePixelRatio));
    const h = (c.height = Math.max(1, c.clientHeight * devicePixelRatio));
    g.clearRect(0, 0, w, h);
    if (!selInfo) return;
    g.fillStyle = getComputedStyle(c).color || "#8a8a8e";
    const n = selInfo.peaks.length;
    for (let i = 0; i < n; i++) {
      const v = Math.max(1 / h, selInfo.peaks[i]) * (h / 2 - 1);
      g.fillRect((i / n) * w, h / 2 - v, Math.max(1, w / n - 0.6), v * 2);
    }
  }, [selInfo, playing]);

  // ---------------------------------------------------------------- slepen
  function dragStart(e: React.DragEvent, r: Row) {
    // Wat er gesleept wordt, voor het label bij de doelen (tijdens slepen geeft de browser de inhoud niet).
    setDragDevice(r.kind === "device" && r.device ? r.device : null);
    setDragName(r.kind === "file" ? r.name.slice(r.name.lastIndexOf("/") + 1) : r.kind === "clip" ? r.name : "");
    if (r.kind === "file" && r.path) {
      e.dataTransfer.setData(SAMPLE_DRAG, r.path);
      dragImage(e.dataTransfer, r.name.slice(r.name.lastIndexOf("/") + 1), ICON_HTML.wave);
    } else if (r.kind === "clip" && r.take) {
      e.dataTransfer.setData(TAKE_DRAG, r.take.id);
      dragImage(e.dataTransfer, r.name, ICON_HTML.wave);
    } else if (r.kind === "device" && r.device) {
      e.dataTransfer.setData(DEVICE_DRAG, JSON.stringify(r.device));
      dragImage(e.dataTransfer, r.name, isInstrumentDevice(r.device) ? ICON_HTML.inst : ICON_HTML.fx);
    } else return e.preventDefault();
    e.dataTransfer.effectAllowed = "copy";
  }

  const blocked = rootId && perm[rootId] && perm[rootId] !== "granted" ? rootId : null;
  /** Het zoekveld (in de kop van het paneel als die er is: zoals in Ableton). */
  const searchBox = (
    <label className="bq" onPointerDown={(e) => e.stopPropagation()}>
    {Ico.q}
    <input
      ref={qRef}
      type="text"
      placeholder={B.search}
      value={query}
      spellCheck={false}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" && pickable.length) {
          e.preventDefault();
          e.stopPropagation();
          choose(pickable[0], prefs.auto);
          listRef.current?.focus();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setQuery("");
          listRef.current?.focus();
        } else if (e.key === "Enter" && pickable[0]) {
          e.preventDefault();
          e.stopPropagation();
          void add(pickable[0]);
        }
        e.stopPropagation();
      }}
    />
    {query && (
      <button className="qx" aria-label="Clear" onClick={() => (setQuery(""), qRef.current?.focus())}>{Ico.x}</button>
    )}
    </label>
  );

  return (
    <div className="brw">
      {head && (
        <div className="ph bph" onPointerDown={head.onPointerDown} title={head.dragTitle}>
          <span className="pt">{head.title}</span>
          {searchBox}
          {head.close}
        </div>
      )}
      {!head && searchBox}

      <div className="bbody">
        <div className="places" ref={placesRef} tabIndex={0} onKeyDown={onPlacesKey}>
          {placeList.map((p, i) => {
            const root = p.id.startsWith("root:") ? roots.find((r) => `root:${r.id}` === p.id) : null;
            const group = (id: Place) => (id.startsWith("col:") ? "col" : id.startsWith("root:") ? "root" : "cat");
            const head = i === 0 || group(placeList[i - 1].id) !== group(p.id) ? { col: B.collections, cat: B.categories, root: B.places }[group(p.id)] : null;
            return (
              <Fragment key={p.id}>
              {head && <div className="plh">{head}</div>}
              <div className={`pl ${place === p.id && !searching ? "on" : ""} ${p.empty ? "empty" : ""}`}
                data-place={p.id}
                title={root?.kind === "list" ? `${p.name} (${B.sessionOnly})` : p.name}
                onContextMenu={(e) => placeMenu(e, p.id)}
                onClick={() => {
                  setQuery("");
                  savePrefs({ place: p.id });
                  placesRef.current?.focus();
                }}
              >
                {p.icon}
                <span>{p.name}</span>
              </div>
              </Fragment>
            );
          })}
          {!roots.length && <div className="plh">{B.places}</div>}
          <button className="pl add" onClick={() => void addFolder()}>{Ico.plus}<span>{B.addFolder}</span></button>
        </div>

        {clipsHere ? (
          <div className="blist clipsin" ref={listRef} data-place="clips">
            <ClipsList
              s={s}
              {...clipsList}
              query={query}
              onType={(ch, id) => {
                if (labelKey(ch, id ? clipItem(id) : null)) return;
                setQuery((q) => q + ch);
                qRef.current?.focus();
              }}
              dots={(id) => <LabelDots k={`c:${id}`} />}
              onSel={clipSel}
              menuExtra={(id) => {
                const item = clipItem(id);
                return item ? [{ kind: "sep" }, { kind: "title", label: B.labels }, labelRow(item)] : [];
              }}
            />
          </div>
        ) : (
        <div className="blist" ref={listRef} tabIndex={0} onKeyDown={onListKey} data-place={searching ? "search" : place}>
          {searching && scanned !== null && <div className="bscan">{B.scanning(scanned)}</div>}
          {place === "plugins" && !searching && <PluginScanBar />}
          {place === "plugins" && !searching && !lib.scanning && lib.lib && !lib.lib.plugins.length && <div className="bscan">{PF.none}</div>}
          {blocked && !searching && (
            <button className="b on mini ballow" onClick={() => void allow(blocked)}>{B.allow}</button>
          )}
          {rows.map((r) =>
            r.kind === "head" ? (
              <div key={r.key} className="bhead">{r.name}</div>
            ) : (
              <div
                key={r.key}
                data-key={r.key}
                className={`br ${rowClass(r.kind)} ${sel === r.key ? "s" : ""} ${playing === r.key ? "play" : ""} ${r.dim ? "dim" : ""} ${open.has(r.key) ? "open" : ""}`}
                style={{ paddingLeft: 6 + r.depth * 14 }}
                draggable={r.kind !== "dir"}
                onDragStart={(e) => dragStart(e, r)}
                onClick={() => {
                  listRef.current?.focus();
                  if (r.kind === "dir") void toggle(r.key, undefined, r.path);
                  choose(r, prefs.auto);
                }}
                onDoubleClick={() => r.kind !== "dir" && void add(r)}
                onContextMenu={(e) => rowMenu(e, r)}
              >
                <span className="tw">{r.kind === "dir" ? Ico.chev : null}</span>
                {rowIcon(r)}
                <span className="n">{r.name}</span>
                <LabelDots k={r.key} />
                {r.meta && <small>{r.meta}</small>}
              </div>
            ),
          )}
        </div>
        )}
      </div>

      {/* De speler staat er altijd, even hoog: hij toont wat gekozen is, en speelt het als het geluid is. */}
      <div className={`bprev ${selRow?.kind === "device" ? "dev" : ""}`}>
        <div className={`bwave ${playing && playing === sel ? "playing" : ""} ${sound(selRow) ? "" : "none"}`} onClick={() => selRow && sound(selRow) && void (playing === selRow.key ? stop() : preview(selRow))}>
          <canvas ref={wave} />
          <div className="bprog" ref={progress} />
        </div>
        <div className="bctl">
          {selRow?.kind === "device" ? (
            <>
              <span className="bn">{selRow.name}</span>
              <small>{selRow.device && isInstrumentDevice(selRow.device) ? B.instrument : B.effect}</small>
              {selRow.versions && selRow.versions.length > 1 && (
                <span className="fmts">
                  {selRow.versions.map((v) => (
                    <button
                      key={v.format}
                      className={selRow.device?.kind === "plugin" && selRow.device.plugin.format === v.format ? "on" : ""}
                      onClick={() => setFmtPick((m) => ({ ...m, [selRow.key.slice(2)]: v.format }))}
                    >{v.format.toUpperCase()}</button>
                  ))}
                </span>
              )}
              <button className="bico" title={B.add} onClick={() => void add(selRow)}>{Ico.plus}</button>
            </>
          ) : (
            <>
              <button className={`bico ${playing && playing === sel ? "on" : ""}`} title={B.play} disabled={!sound(selRow)} onClick={() => selRow && void (playing === selRow.key ? stop() : preview(selRow))}>
                {playing && playing === sel ? Ico.stop : Ico.play}
              </button>
              <span className="bn">{selRow && sound(selRow) ? selRow.name.slice(selRow.name.lastIndexOf("/") + 1) : ""}</span>
              <small>{selInfo ? `${(selInfo.rate / 1000).toFixed(1)} kHz · ${selInfo.channels === 1 ? "mono" : "stereo"}` : ""}</small>
              <button className={`bico ${prefs.auto ? "on" : ""}`} title={B.auto} aria-pressed={prefs.auto} onClick={() => savePrefs({ auto: !prefs.auto })}>{Ico.phones}</button>
              <input type="range" className="bvol" min={0} max={1} step={0.01} value={prefs.vol} title={B.volume} onChange={(e) => savePrefs({ vol: Number(e.target.value) })} />
            </>
          )}
        </div>
      </div>

      <input
        ref={listInput}
        type="file"
        hidden
        multiple
        {...{ webkitdirectory: "" }}
        onChange={(e) => {
          const r = addFileList([...(e.target.files ?? [])]);
          e.target.value = "";
          if (!r) return;
          void refreshRoots().then(() => savePrefs({ place: `root:${r.id}` }));
        }}
      />
    </div>
  );
}
