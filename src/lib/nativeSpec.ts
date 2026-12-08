// Wat de eigen motor van de app moet spelen, uit een project. Los van het
// scherm en van de motor, zodat het na te rekenen is (scripts/verify-native.ts):
// elk geluid dat de browser laat horen moet hier een plek krijgen.
//
// - Een audiospoor zonder effecten: zijn regions, die de motor zelf afspeelt
//   (fades en volume live, zonder iets uit te rekenen).
// - Een spoor met de eigen drumkit als instrument: de drums (patroonblokken en
//   MIDI-blokken via de GM-map) als "stem", vooraf uitgerekend met dezelfde code
//   als de export, vóór inserts, fader en pan. De motor speelt die af als één
//   region, naast de gewone regions van het spoor.
// - Een spoor met een instrument in de motor (eigen synth of plug-in): de noten
//   van zijn MIDI-blokken en, via de GM-map, van zijn patroonblokken.
// - De klik rekent de motor zelf.
// - Automation: volume en pan (ook van de master) speelt de motor zelf per
//   monster (`volumeAuto`, `panAuto`, `masterAuto`, in seconden).
// - Inserts (de ingebouwde effecten) rekent de motor live, per spoor, groep en
//   op de master, met hun lijnen (`inserts`, `masterInserts`), vanaf app 0.24.0
//   (`fx`). Een oudere app krijgt het oude: een spoor met effecten als stem met
//   de effecten erin, een groep met effecten als stem van al zijn leden, en
//   geen effecten op de master.

import { araInsert, araModel } from "./ara";
import { isMissing, localPath } from "./missingPlugins";
import { samplerSpec } from "./sampler";
import { withModulators } from "./modulators";
import { gainKnots } from "./clipGain";
import { isLinear } from "./fadeShape";
import { timeMap, type TimeMap } from "./tempoMap";
import type { Take } from "@/db/schema";
import type { ArrangementSpec } from "@/lib/engine";
import { elasticWarp, heardRegions, isElastic, rateOf, regionTime } from "@/lib/regions";
import { tracksOf, type Freeze, type SongData, type TrackSpec } from "@/lib/song";
import { fxKey, fxLanes, inSeconds, INST_FX, PAN, parseFx, VOLUME, type Automation } from "@/lib/automation";
import { EFFECTS, takesKey, type Effect, type EffectType } from "@/lib/effects";
import type { FxSpec } from "@/lib/engine";
import { isAux, liveSends, routedInserts, sendKey } from "@/lib/sends";
import { cueSends, trackCue } from "@/lib/cue";
import { engineInstrument, instrumentOf, notesInSeconds, playsKit, type Instrument } from "@/lib/midi";
import { hasMidiFx, playedClips } from "@/lib/midiFx";
import { mpeOut, polyOut, usesMpe, usesPress } from "@/lib/mpe";
import { drumNotes } from "@/lib/drums";
import { ccInSeconds, sustainNotes } from "@/lib/midiCc";
import { articulate, hasArts } from "@/lib/articulation";
import { fullRange, inLayer, layered, layerKeys, layersOf, layerTrackId } from "@/lib/instLayers";

/** Een vooraf uitgerekend spoor zoals de motor het kent. */
export interface Stem {
  sampleId: string;
  /** Waar het geluid begint, in seconden (stilte ervoor is weggelaten). */
  start: number;
  length: number;
}

/**
 * Hoe de motor een soort spoor speelt. Komt er een soort bij in song.ts, dan
 * weigert de compiler tot hier staat hoe die klinkt: zo kan er geen spoor
 * stilletjes ontbreken in de motor.
 */
function playedAs(kind: NonNullable<TrackSpec["kind"]>): "regions" | "stem" | "bus" {
  switch (kind) {
    case "audio":
      return "regions";
    case "midi":
      // Van app 0.39.0; wordt bij openen een gewoon spoor (adoptMidiKind). Een gewoon spoor speelt zijn
      // regions en, met een instrument, zijn MIDI-blokken (de motor rekent de noten zelf).
      return "regions";
    case "drums":
      // Van voor 0.55.0; wordt bij openen een gewoon spoor met de drumkit (adoptDrumKind). Ook zonder
      // omzetten speelt `instrumentOf` hem als de kit: zijn drums als stem, zie `kitStem`.
      return "regions";
    case "vca":
      // Een VCA (docs/vca.md): geen geluid, zijn fader is in de leden gevouwen (`withVcas` in withModulators).
    case "folder":
      // Een map (docs/folders.md): geen bus en geen geluid. Hij heeft geen regions, dus een stil spoor; zijn leden
      // spelen in de master (alles wat routeert kijkt naar kind "group").
      return "regions";
    case "group":
      // Een bus in de motor, met zijn inserts live (een app van voor 0.24.0: met
      // effecten een stem van al zijn leden, zie isStemGroup).
      return "bus";
    default: {
      const nieuw: never = kind;
      throw new Error(`geen motorweg voor spoorsoort ${String(nieuw)}`);
    }
  }
}

/** Of de browser dit spoor in stereo bij zijn pan aflevert, ook als links en rechts gelijk zijn. */
export const stemIsStereo = (song: SongData, id: string) => {
  const t = tracksOf(song).find((x) => x.id === id);
  return !!t && (t.kind === "group" || playsKit(t, song));
};

/** Of de eigen drumkit dit spoor speelt (zijn patroonblokken en MIDI-blokken): dan is er een drumstem, zoals vroeger bij een drumspoor. */
export const kitStem = (tr: TrackSpec, song: SongData) => playsKit(tr, song) && !!tr.drums;

/** De groep van een spoor, als die bestaat (een groep zit nooit in een groep). */
export function groupOf(song: SongData, tr: TrackSpec): TrackSpec | null {
  if (!tr.group || tr.kind === "group") return null;
  return tracksOf(song).find((t) => t.id === tr.group && t.kind === "group") ?? null;
}

/**
 * Een groep met effecten rekent een oudere motor (zonder `fx`) vooraf uit: alle
 * leden door de inserts van de groep. Met `fx` is een groep altijd een bus.
 */
export const isStemGroup = (tr: TrackSpec, fx = false) => !fx && tr.kind === "group" && (tr.inserts?.length ?? 0) > 0;

/** Of een spoor in zo'n groep zit: dan klinkt het via de stem van de groep, niet los. */
export const inStemGroup = (song: SongData, tr: TrackSpec, fx = false) => {
  const g = groupOf(song, tr);
  return !!g && isStemGroup(g, fx);
};

/**
 * Of een spoor een stem nodig heeft: alles wat de motor niet zelf kan spelen. Met `fx` rekent de motor
 * de inserts zelf, dan is alleen de drumkit een (droge) stem, naast de regions van het spoor. Zonder `fx`
 * (een app van voor 0.24.0) wordt een spoor met effecten of met de kit als geheel een stem.
 */
export const needsStem = (tr: TrackSpec, fx = false, song?: SongData) => {
  const how = playedAs(tr.kind ?? "audio");
  if (how === "bus") return isStemGroup(tr, fx);
  return (!!song && kitStem(tr, song)) || (!fx && (tr.inserts?.length ?? 0) > 0);
};

/**
 * Of de motor een insertsoort zelf rekent (engine/src/fx). Komt er een soort bij
 * in effects.ts, dan weigert de compiler tot hier staat hoe de motor hem speelt.
 */
function fxInEngine(type: EffectType): boolean {
  switch (type) {
    case "eq":
    case "comp":
    case "reverb":
    case "delay":
    case "limiter":
      return true;
    // Stemeffecten (engine/src/fx/voice.rs, app 0.57.0; een oudere motor slaat ze over).
    case "deesser":
    case "gate":
    case "denoise":
      return true;
    // Toonhoogtecorrectie (engine/src/fx/tune.rs); een oudere motor kent de soort niet en slaat hem over.
    case "tune":
      return true;
    // Modulatie (engine/src/fx/modfx.rs); een oudere motor kent de soort niet en slaat hem over.
    case "chorus":
    case "flanger":
    case "phaser":
      return true;
    // Saturatie (engine/src/fx/satfx.rs); een oudere motor slaat hem over.
    case "saturate":
      return true;
    // Multiband-compressor (engine/src/fx/mbfx.rs); een oudere motor slaat hem over.
    case "multiband":
      return true;
    // Gitaarversterker (engine/src/fx/ampfx.rs); een oudere motor slaat hem over.
    case "amp":
      return true;
    // Tremolo en auto filter (engine/src/fx/modfx.rs); een oudere motor slaat ze over.
    case "tremolo":
    case "autofilter":
      return true;
    // Hardware-insert (engine/src/hwinsert.rs, app 0.198.0); een oudere motor slaat hem over.
    case "hwinsert":
      return true;
    // Plug-ins van anderen: in het hostproces van de app (vanaf 0.25.0).
    case "plugin":
      return true;
    default: {
      const nieuw: never = type;
      throw new Error(`geen motorweg voor effect ${String(nieuw)}`);
    }
  }
}

/** De inserts zoals de motor ze krijgt: alle parameters ingevuld, lijnen in seconden. Uitgezette vallen weg. */
export function insertSpecs(inserts: Effect[] | undefined, lanes: Automation | undefined, map: TimeMap): FxSpec[] {
  return (inserts ?? [])
    // Een plug-in die op deze computer niet is (missingPlugins.ts): overslaan, het geluid gaat erlangs.
    .filter((e) => !e.bypass && EFFECTS[e.type] && fxInEngine(e.type) && !(e.type === "plugin" && e.plugin && isMissing(e.plugin)))
    .map((e) => {
      const auto: Record<string, [number, number][]> = {};
      for (const p of EFFECTS[e.type]) {
        if (p.auto === false) continue;
        const pts = inSeconds(lanes?.[fxKey(e.id, p.key)], map);
        if (pts) auto[p.key] = pts;
      }
      // Plug-in van anderen: elke lijn `fx:<id>:<parameter-id>` (0..1); de motor stuurt de waarden per buffer (app 0.186.0).
      if (e.type === "plugin") {
        for (const [k, v] of Object.entries(lanes ?? {})) {
          const fx = parseFx(k);
          if (!fx || fx.id !== e.id || !/^\d+$/.test(fx.param)) continue;
          const pts = inSeconds(v, map);
          if (pts) auto[fx.param] = pts.map(([t, y]) => [t, Math.max(0, Math.min(1, y))]);
        }
      }
      return {
        id: e.id,
        type: e.type,
        params: Object.fromEntries(EFFECTS[e.type].map((p) => [p.key, e.params[p.key] ?? p.def])),
        ...(Object.keys(auto).length ? { auto } : {}),
        ...(e.type === "plugin" && e.plugin ? { plugin: { format: e.plugin.format, path: localPath(e.plugin) ?? e.plugin.path, id: e.plugin.id, ...(e.state ? { state: e.state } : {}) } } : {}),
        // Sidechain (app 0.48.0 en later; een oudere motor kent het veld niet en negeert het).
        // Het ruisprofiel van een ruisonderdrukking (zonder profiel gaat het geluid erlangs).
        ...(e.type === "denoise" && e.profile ? { profile: e.profile } : {}),
        ...(e.sidechain && takesKey(e) ? { key: { from: e.sidechain.from, ...(e.sidechain.pre ? { pre: true } : {}) } } : {}),
      };
    });
}

/** Alle noten die het instrument van een spoor speelt, in seconden: MIDI-blokken en patroonblokken (GM-drummap). */
export function trackNotes(song: SongData, tr: TrackSpec, map: TimeMap) {
  // Door de MIDI-effecten van het spoor (midiFx.ts), zoals de kit en de export ze ook horen.
  const notes = notesInSeconds(playedClips(song, tr, map), map);
  const drums = tr.drums ? drumNotes(tr.drums, song.drumClips?.[tr.id], map) : [];
  return drums.length ? [...notes, ...drums].sort((a, b) => a.start - b.start || a.pitch - b.pitch) : notes;
}

/** Alle takes die de motor voor dit arrangement nodig heeft: van de regions en van de samplers. */
export function specTakes(spec: ArrangementSpec): string[] {
  return [...new Set(spec.tracks.flatMap((t) => [...t.regions.map((r) => r.takeId), ...(t.instrument?.type === "sampler" ? [t.instrument.takeId, ...(t.instrument.zones ?? []).map((z) => z.takeId)] : [])]))];
}

/** Het instrument van een spoor zoals de motor het krijgt (de drumkit niet: die gaat als stem). */
export function instrumentSpec(i: Exclude<Instrument, { type: "drums" }>, lanes?: Automation, map?: TimeMap): NonNullable<ArrangementSpec["tracks"][number]["instrument"]> {

  if (i.type === "synth") return { type: "synth", preset: i.preset };
  if (i.type === "external") return { type: "external", port: i.port, channel: i.channel };
  if (i.type === "sampler") return samplerSpec(i);
  const auto = map ? instAuto(lanes, map) : null;
  return { type: "plugin", plugin: { format: i.plugin.format, path: localPath(i.plugin) ?? i.plugin.path, id: i.plugin.id, ...(i.state ? { state: i.state } : {}) }, ...(auto ? { auto } : {}) };
}

/**
 * De lijnen van een instrument-plug-in (docs/automation-modes.md, app 0.191.0): `fx:inst:<parameter-id>` op het spoor,
 * 0..1, in seconden. Null zonder lijnen (dan stuurt de spec niets mee, zoals vroeger).
 */
export function instAuto(lanes: Automation | undefined, map: TimeMap): Record<string, [number, number][]> | null {
  const auto: Record<string, [number, number][]> = {};
  for (const [k, v] of Object.entries(lanes ?? {})) {
    const fx = parseFx(k);
    if (!fx || fx.id !== INST_FX || !/^\d+$/.test(fx.param)) continue;
    const pts = inSeconds(v, map);
    if (pts) auto[fx.param] = pts.map(([t, y]) => [t, Math.max(0, Math.min(1, y))]);
  }
  return Object.keys(auto).length ? auto : null;
}

/** De leden die in de stem van een groep meeklinken: wat te horen is en niet opgenomen wordt. */
export function stemMembers(song: SongData, groupId: string, audible: (id: string) => boolean, skip: ReadonlySet<string> = new Set()): string[] {
  return tracksOf(song)
    .filter((t) => t.group === groupId && t.kind !== "group" && !skip.has(t.id) && audible(t.id))
    .map((t) => t.id);
}

/** Een vingerafdruk van alles wat het geluid van een stem bepaalt (`dry`: zonder inserts). */
export function stemKey(song: SongData, takes: Take[], id: string, members: string[] = [], dry = false): string {
  const bpm = [song.bpm ?? 92, song.tempos ?? null, song.meters ?? null];
  if (id === "__chords") return hash(JSON.stringify(["chords", bpm, song.sections.map((s) => s.bars.map((b) => b.chord))]));
  const tracks = tracksOf(song);
  const tr = tracks.find((t) => t.id === id);
  if (!tr) return hash(id);
  if (tr.kind === "group") {
    // Wat de groep laat horen: elk lid zoals het klinkt, met zijn fader, pan en fase.
    const parts = members.map((m) => {
      const mt = tracks.find((t) => t.id === m);
      return [stemKey(song, takes, m), mt?.volumeDb ?? 0, mt?.pan ?? 0, !!mt?.phase, mt?.automation ?? null];
    });
    return hash(JSON.stringify(["group", bpm, !!song.tape, tr.inserts ?? [], fxLanes(tr.automation), parts, ...(tr.mods?.length ? [tr.mods] : [])]));
  }
  // De kit: zijn pads en patronen, de blokken en de MIDI-noten die hij speelt. Een droge stem (`dry`, de
  // motor rekent inserts en regions zelf) heeft alleen de drums; anders ook de regions.
  // MIDI-effecten tellen alleen mee als ze er zijn: zonder blijft de afdruk zoals vroeger.
  const kit = playsKit(tr, song) ? [tr.drums ?? null, song.drumClips?.[tr.id] ?? [], song.midiClips?.[tr.id] ?? [], ...(hasMidiFx(tr.midiFx) ? [tr.midiFx] : [])] : null;
  const audio = [heardRegions(song, takes, tr.id, tracks[0].id), takes.filter((t) => t.trackId === tr.id || !t.trackId).map((t) => t.id)];
  // Zonder MIDI en regions precies als vroeger: [kit, blokken].
  const notes = song.midiClips?.[tr.id]?.length ?? 0;
  const sound = kit ? (dry || !(audio[0] as unknown[]).length ? (notes ? kit : kit.slice(0, 2)) : [kit, audio]) : audio;
  // Modulatoren tellen alleen mee als ze er zijn: zonder blijft de afdruk zoals vroeger.
  const fx = dry ? "dry" : [tr.inserts ?? [], fxLanes(tr.automation), ...(tr.mods?.length ? [tr.mods] : [])];
  // Een spoor met de kit heet hier "drums", zoals een drumspoor van voor 0.55.0: dezelfde afdruk, dus na omzetten geen nieuwe stem.
  return hash(JSON.stringify(["track", bpm, !!song.tape, kit ? "drums" : (tr.kind ?? "audio"), fx, sound, song.sections.map((s) => s.bars.length)]));
}

function hash(s: string): string {
  // FNV-1a, twee keer met een ander begin: genoeg om wijzigingen te zien.
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x811c9dc5) >>> 0;
  }
  return `stem-${a.toString(16)}${b.toString(16)}`;
}

export interface SpecInput {
  song: SongData;
  takes: Take[];
  audible: (id: string) => boolean;
  /** Sporen die nu niet meespelen (de sporen waarop je opneemt). */
  skip?: ReadonlySet<string>;
  /** De uitgerekende stems, per id (een spoor-id of `__chords`). */
  stems: Record<string, Stem | null>;
  /** De motor rekent de inserts zelf (app 0.24.0 en later); de stems zijn dan droog. */
  fx?: boolean;
}

/** Welke stems er voor dit project nodig zijn. */
export function stemsNeeded(song: SongData, skip: ReadonlySet<string> = new Set(), fx = false): string[] {
  // De akkoorden zijn een liniaal, geen geluid (Jasper, 30-11-2026): geen begeleidingsstem meer.
  return tracksOf(song).filter((t) => needsStem(t, fx, song) && !skip.has(t.id) && !inStemGroup(song, t, fx) && !(fx && t.freeze && frozenOf(song, t))).map((t) => t.id);
}

// ---------------------------------------------------------------- freeze (docs/offline.md)

/** Zonder de toestand van plug-ins: die meldt zich soms vanzelf anders, ook als er niets verandert. */
const noState = <T extends object>(x: T | undefined) => (x ? JSON.parse(JSON.stringify(x, (k, v) => (k === "state" || k === "ab" ? undefined : v))) : null);

/**
 * Een vingerafdruk van alles wat een bevroren spoor bepaalt: zijn regions of drumblokken, MIDI,
 * instrument, inserts met hun lijnen, en de tempokaart. Fader, pan, sends en volume horen er
 * niet bij: die blijven live, net als de lengte van het stuk (een langer stuk zonder nieuwe noten of
 * regions klinkt hetzelfde). Takes doen er alleen toe via de regions (geluid verandert nooit).
 */
export function freezeKey(song: SongData, tr: TrackSpec): string {
  const tracks = tracksOf(song);
  const sound = [tr.drums ?? null, song.drumClips?.[tr.id] ?? [], song.regions?.[tr.id] ?? null, song.compByTrack?.[tr.id] ?? null, song.midiClips?.[tr.id] ?? [], ...(hasMidiFx(tr.midiFx) ? [tr.midiFx] : []), ...(hasArts(tr) ? [tr.artMap] : [])];
  return hash(
    JSON.stringify([
      "freeze",
      tr.kind ?? "audio",
      song.bpm ?? 92,
      song.tempos ?? null,
      song.meters ?? null,
      !!song.tape,
      sound,
      noState(tr.inserts),
      fxLanes(tr.automation),
      noState(tr.instrument),
      ...(tr.mods?.length ? [tr.mods] : []),
      // Lagen (docs/layers.md): alleen als er zijn, dus oude afdrukken blijven gelijk.
      ...(layered(tr) ? [noState(tr.layers), tr.layerMain ?? null] : []),
      tracks[0]?.id === tr.id,
    ]),
  );
}

/** De freeze van een spoor als die nog klopt (anders klinkt het gewoon live). */
export function frozenOf(song: SongData, tr: TrackSpec): Freeze | null {
  const f = tr.freeze;
  return f && f.key === freezeKey(song, tr) ? f : null;
}

/** Of een spoor bevroren kan worden: het heeft eigen geluid door een keten of instrument, en geen sidechain. */
export function canFreeze(song: SongData, tr: TrackSpec): boolean {
  if (tr.kind === "group" || isAux(song, tr)) return false;
  if ((tr.inserts ?? []).some((e) => !!e.sidechain)) return false;
  return tr.kind === "drums" || !!tr.drums || (tr.inserts ?? []).some((e) => !e.bypass) || !!instrumentOf(tr, song);
}

/**
 * Wat de motor voor een freeze of bounce in place uitrekent: alleen dit spoor, op 0 dB in het
 * midden, zonder sends, groep, volume- en panlijn, recht naar een lege master. De motor vangt het
 * op na de inserts (`engine_render_take`), dus fader en pan doen er hier niet toe, maar zo is het
 * ook als mix gelijk.
 */
export function tapSpec(spec: ArrangementSpec, trackId: string): ArrangementSpec {
  const t = spec.tracks.find((x) => x.id === trackId);
  // Instrumentlagen (docs/layers.md) spelen in de ingang van het spoor: die gaan mee zoals ze zijn.
  const layers = spec.tracks.filter((x) => x.layer?.of === trackId);
  return {
    tracks: t ? [{ ...t, volumeDb: 0, pan: 0, audible: true, invert: false, bus: undefined, sends: undefined, out: undefined, volumeAuto: undefined, panAuto: undefined }, ...layers] : [],
    masterDb: 0,
    clickDb: -100,
    clickPan: 0,
    clickAudible: false,
  };
}

export function buildSpec({ song: raw, takes, audible, skip = new Set(), stems, fx = false }: SpecInput): ArrangementSpec {
  // Modulatoren (modulators.ts) als automation: de export doet hetzelfde, dus ze klinken gelijk.
  const song = withModulators(raw);
  const map = timeMap(song);
  const tracks = tracksOf(song);
  // Tape-stand: de motor resamplet zelf, met dezelfde sinc als de webkant.
  const speed = rateOf(song, takes);
  const rt = regionTime(song, takes);
  // Volume en pan als lijnen in seconden; alleen als er punten zijn (een oudere motor kent de velden niet).
  const auto = (lanes: Automation | undefined) => {
    const volumeAuto = inSeconds(lanes?.[VOLUME], map);
    const panAuto = inSeconds(lanes?.[PAN], map);
    return { ...(volumeAuto ? { volumeAuto } : {}), ...(panAuto ? { panAuto } : {}) };
  };
  // De inserts van een spoor, alleen voor een motor die ze kent (en alleen als er zijn).
  const routed = routedInserts(tracks);
  const fxOf = (tr: TrackSpec) => {
    if (!fx) return {};
    const inserts = insertSpecs(routed.get(tr.id), tr.automation, map);
    return inserts.length ? { inserts } : {};
  };
  // ARA (docs/ara.md): een spoor met een ARA-plug-in als eerste insert stuurt zijn regions als model naar die
  // plug-in (hij maakt hun geluid zelf); de motor speelt ze dan niet.
  const araOf = (tr: TrackSpec) => {
    const a = fx ? araInsert(tr) : null;
    return a ? { id: a.id, model: araModel(song, tr, takes, tracks[0].id, map), archive: a.ara?.archive } : null;
  };
  const fxAra = (tr: TrackSpec) => {
    const f = fxOf(tr);
    const a = araOf(tr);
    if (!a || !f.inserts) return f;
    return { inserts: f.inserts.map((s) => (s.id === a.id && s.plugin ? { ...s, plugin: { ...s.plugin, ara: { model: a.model, ...(a.archive ? { archive: a.archive } : {}) } } } : s)) };
  };
  // De regions van een spoor zoals de motor ze afspeelt.
  const regionSpecs = (tr: TrackSpec) =>
    heardRegions(song, takes, tr.id, tracks[0].id).map((r) => ({
      takeId: r.takeId,
      start: map.sec(r.start),
      offset: r.offset,
      length: r.length,
      fadeIn: r.fadeIn,
      fadeOut: r.fadeOut,
      // Gebogen fades (fadeShape.ts); recht stuurt niets, zodat een oude motor gewoon blijft werken.
      ...(isLinear(r.fadeInShape) ? {} : { fadeInShape: r.fadeInShape }),
      ...(isLinear(r.fadeOutShape) ? {} : { fadeOutShape: r.fadeOutShape }),
      gainDb: r.gainDb ?? 0,
      // Clip gain (clipGain.ts): [seconde vanaf offset in het bestand, versterking]; zonder lijn niets.
      ...(r.gainLine?.length ? { gainLine: gainKnots(r.gainLine, r.offset, r.length) } : {}),
      // Elastisch of getransponeerd (docs/stretch.md): de motor rekent hem vooraf uit. Anders
      // alleen een snelheid als hij afwijkt (een motor van voor de tape-stand kent het veld niet).
      ...(isElastic(r)
        ? { elastic: { warp: elasticWarp(rt, r), ...(r.pitch ? { pitch: r.pitch } : {}), ...(r.elastic?.mode ? { mode: r.elastic.mode } : {}) } }
        : Math.abs(speed(r) - 1) > 1e-9
          ? { rate: speed(r) }
          : {}),
    }));
  // `own`: de regions die naast de stem klinken (een spoor met de drumkit en eigen opnames).
  const stemTrack = (id: string, volumeDb: number, pan: number, invert = false, lanes?: Automation, own: ReturnType<typeof regionSpecs> = []) => {
    const st = stems[id];
    return {
      id,
      volumeDb,
      pan,
      audible: audible(id),
      invert,
      ...auto(lanes),
      regions: [...own, ...(st ? [{ takeId: st.sampleId, start: st.start, offset: 0, length: st.length, fadeIn: 0, fadeOut: 0, gainDb: 0, raw: true }] : [])],
    };
  };
  // Wat het instrument van een spoor krijgt: noten (zo nodig alleen die in het bereik van een laag), controllers en
  // het instrument zelf. `lanes`: de lijnen van een instrument-plug-in (alleen de eerste laag heeft ze).
  const instFor = (tr: TrackSpec, inst: Exclude<Instrument, { type: "drums" }>, lanes?: Automation, keep?: (n: { pitch: number; vel: number }) => boolean) => {
    const only = <N extends { pitch: number; vel: number }>(l: N[]) => (keep ? l.filter(keep) : l);
    // Controllers gaan naar een plug-in of extern instrument; het eigen instrument kent alleen
    // het sustainpedaal, en dat wordt langere noten.
    const ccs = ccInSeconds(song.midiClips?.[tr.id], map);
    const notes = only(trackNotes(song, tr, map));
    if (inst.type === "synth") {
      const pedal = ccs.filter((c) => c[1] === 0 && c[2] === 64).map((c) => [c[0], c[3]] as [number, number]);
      return { notes: sustainNotes(notes, pedal), instrument: instrumentSpec(inst, lanes, map) };
    }
    // MPE (stap 7 van docs/pianoroll.md): met expressie per noot elke noot een eigen kanaal,
    // de expressie als controllers op dat kanaal. Patroonblokken blijven op kanaal 1.
    const played = playedClips(song, tr, map);
    // De sampler kent geen kanalen: druk per noot als aftertouch per toets (filter of volume, sampler.rs), de rest niet.
    if (inst.type === "sampler") {
      const press = usesPress(played) ? polyOut(played, map) : [];
      const all = press.length ? [...ccs, ...press].sort((a, b) => a[0] - b[0]) : ccs;
      return { notes, ...(all.length ? { ccs: all } : {}), instrument: instrumentSpec(inst, lanes, map) };
    }
    if (usesMpe(played)) {
      const m = mpeOut(played, map);
      const pads = tr.drums ? drumNotes(tr.drums, song.drumClips?.[tr.id], map) : [];
      const all = only([...m.notes, ...pads]).sort((a, b) => a.start - b.start || a.pitch - b.pitch);
      return { notes: all, ccs: [...ccs, ...m.ccs].sort((a, b) => a[0] - b[0]), instrument: instrumentSpec(inst, lanes, map) };
    }
    // Expression map (articulation.ts): de wissels vóór de noten, ook aan het begin van elk blok.
    if (hasArts(tr)) {
      const pads = tr.drums ? drumNotes(tr.drums, song.drumClips?.[tr.id], map) : [];
      const a = articulate(only([...notesInSeconds(played, map, true), ...pads]), tr.artMap, (played ?? []).map((c) => map.sec(c.start)));
      const all = [...ccs, ...a.ccs, ...(usesPress(played) ? polyOut(played, map) : [])].sort((x, y) => x[0] - y[0]);
      return { notes: a.notes, ...(all.length ? { ccs: all } : {}), instrument: instrumentSpec(inst, lanes, map) };
    }
    // Alleen druk per noot (polyfone aftertouch): geen MPE nodig, aftertouch per toets op het kanaal van het spoor.
    const press = usesPress(played) ? polyOut(played, map) : [];
    const all = press.length ? [...ccs, ...press].sort((a, b) => a[0] - b[0]) : ccs;
    return { notes, ...(all.length ? { ccs: all } : {}), instrument: instrumentSpec(inst, lanes, map) };
  };
  // Sporen met instrumentlagen: elke laag (de eerste ook) een sub-spoor met de fader en pan van de laag, in de
  // ingang van zijn spoor. De plug-in van de eerste laag houdt zijn naam "inst:<spoor>" (venster, toestand, lijnen).
  const layeredIds = new Set<string>();
  const layerSpecs = () =>
    tracks
      .filter((tr) => layeredIds.has(tr.id))
      .flatMap((tr) =>
        layersOf(tr).map((l) => ({
          id: layerTrackId(tr.id, l.id),
          volumeDb: l.db ?? 0,
          pan: l.pan ?? 0,
          audible: audible(tr.id) && !l.mute,
          invert: false,
          regions: [],
          layer: { of: tr.id, instId: l.instId, keys: layerKeys(l) },
          ...instFor(tr, l.inst, l.main ? tr.automation : undefined, fullRange(l) ? undefined : (n) => inLayer(n, l)),
        })),
      );
  // De sends die klinken (zonder kringen, uitgezette en verdwenen doelen), niveau-lijn in seconden.
  const sends = liveSends(tracks);
  const withSends = (spec: ArrangementSpec): ArrangementSpec => ({
    ...spec,
    tracks: spec.tracks.map((t) => {
      const tr = tracks.find((x) => x.id === t.id);
      // Cue-mixen (docs/cue.md): sends naar een uitgangspaar, en een spoor dat in een uitgangspaar speelt.
      const list = [...(sends.get(t.id) ?? []), ...(tr ? cueSends(tr) : [])].map((x) => {
        const auto = inSeconds(tr?.automation?.[sendKey(x.id)], map);
        return { to: x.to, db: x.db ?? 0, pan: x.pan ?? 0, pre: !!x.pre, ...(auto ? { auto } : {}) };
      });
      const out = tr ? trackCue(tr, !!t.bus) : null;
      return { ...t, ...(list.length ? { sends: list } : {}), ...(out !== null ? { out } : {}) };
    }),
  });
  return withSends({
    tracks: [
      ...tracks
        .filter((tr) => !skip.has(tr.id) && !inStemGroup(song, tr, fx))
        .map((tr) =>
          fx && frozenOf(song, tr)
            ? {
              // Bevroren: de take in plaats van de keten; fader, pan, fase, lijnen, groep en sends blijven.
              id: tr.id,
              volumeDb: tr.volumeDb ?? 0,
              pan: tr.pan ?? 0,
              audible: audible(tr.id),
              invert: !!tr.phase,
              ...auto(tr.automation),
              bus: groupOf(song, tr)?.id,
              regions: [{ takeId: tr.freeze!.takeId, start: 0, offset: 0, length: tr.freeze!.seconds, fadeIn: 0, fadeOut: 0, gainDb: 0, raw: true }],
            }
            : needsStem(tr, fx, song)
            ? // Met `fx` is dit alleen de drumkit: zijn stem naast de eigen regions. Zonder: het hele spoor als stem.
              { ...stemTrack(tr.id, tr.volumeDb ?? 0, tr.pan ?? 0, !!tr.phase, tr.automation, fx ? regionSpecs(tr) : []), ...fxOf(tr), bus: groupOf(song, tr)?.id }
            : tr.kind === "group"
              ? { id: tr.id, volumeDb: tr.volumeDb ?? 0, pan: tr.pan ?? 0, audible: audible(tr.id), invert: !!tr.phase, ...auto(tr.automation), ...fxOf(tr), isBus: true, regions: [] }
              : {
                id: tr.id,
                volumeDb: tr.volumeDb ?? 0,
                pan: tr.pan ?? 0,
                audible: audible(tr.id),
                invert: !!tr.phase,
                ...auto(tr.automation),
                ...fxAra(tr),
                bus: groupOf(song, tr)?.id,
                regions: araOf(tr) ? [] : regionSpecs(tr),
                // Met een instrument speelt de motor ook de MIDI-blokken van dit spoor, en de patroonblokken
                // als noten volgens de GM-drummap (een drum-plug-in, of de eigen synth).
                ...(() => {
                  const inst = engineInstrument(tr, song);
                  if (!inst) return {};
                  // Instrumentlagen (docs/layers.md): elke laag een eigen sub-spoor in de ingang van dit spoor
                  // (hieronder); het spoor zelf speelt dan geen noten.
                  if (layered(tr)) {
                    layeredIds.add(tr.id);
                    return {};
                  }
                  return instFor(tr, inst, tr.automation);
                })(),
              },
        ),
      // Na alle sporen: de lagen (de motor rekent een spoor dat iets ontvangt na zijn bronnen).
      ...layerSpecs(),
    ],
    masterDb: song.mix?.masterDb ?? 0,
    ...(() => {
      const masterInserts = fx ? insertSpecs(song.mix?.masterInserts, song.mix?.masterAutomation, map) : [];
      return masterInserts.length ? { masterInserts } : {};
    })(),
    ...(() => {
      const masterAuto = inSeconds(song.mix?.masterAutomation?.[VOLUME], map);
      return masterAuto ? { masterAuto } : {};
    })(),
    clickDb: song.mix?.click?.volumeDb ?? 0,
    clickPan: song.mix?.click?.pan ?? 0,
    clickAudible: audible("__click"),
  });
}

/**
 * Een uitgerekend spoor klaarmaken voor de motor: alleen het stuk waar geluid
 * zit, en mono als links en rechts gelijk zijn (dan geldt de pan-wet voor mono,
 * net als in de browser). Null als het helemaal stil is.
 */
export function trimStem(l: Float32Array, r: Float32Array, sampleRate: number, sampleId: string, stereo = false): { stem: Stem; channels: Float32Array[] } | null {
  let first = -1;
  let last = -1;
  // Drums komen in de browser altijd in stereo bij de pan van het spoor (elke klank heeft zijn eigen pan).
  let mono = !stereo;
  for (let i = 0; i < l.length; i++) {
    if (Math.abs(l[i]) > 1e-6 || Math.abs(r[i]) > 1e-6) {
      if (first < 0) first = i;
      last = i;
    }
    if (mono && Math.abs(l[i] - r[i]) > 1e-7) mono = false;
  }
  if (first < 0) return null;
  const channels = mono ? [l.slice(first, last + 1)] : [l.slice(first, last + 1), r.slice(first, last + 1)];
  return { stem: { sampleId, start: first / sampleRate, length: (last - first + 1) / sampleRate }, channels };
}

/** Een stuk van een opname dat een take wordt. */
export interface TakeSegment {
  /** Van tot welk monster van het opnamebestand (voor nul: stilte ervoor). */
  fileFrom: number;
  fileTo: number;
  /** Waar in de take de region begint (de maatgrens). */
  offsetMs: number;
  /** Hoeveel maten de region beslaat (naar boven afgerond, niets valt weg). */
  barCount: number;
  /** De ronde in een lus (vanaf 1), of 0 zonder lus. */
  lap: number;
}

/**
 * Een opname van de motor in takes: monster k van het bestand hoort op monster
 * `startFrame + k` van de tijdbalk. In een lus elke ronde een take, precies op
 * de maatgrenzen. Zonder lus de hele opname in één take, zoals elke DAW: de
 * region toont het bereik vanaf de maatgrens, maar er gaat niets verloren, ook
 * niet als het begin verkeerd ingeschat is.
 */
export function takeSegments(o: { sampleRate: number; map: TimeMap; from: number; to: number; looping: boolean; startFrame: number; frames: number }): TakeSegment[] {
  const { sampleRate: sr, map, startFrame: S } = o;
  const A = Math.round(map.sec(o.from) * sr);
  const B = Math.round(map.sec(o.to) * sr);
  const U = S + o.frames;
  const most = o.to - o.from;
  // Hoeveel maten `frames` monsters vanaf het begin van de opname beslaan (de kaart weet hoe lang elke maat is).
  const bars = (frames: number) => Math.max(1, Math.min(most, Math.ceil(map.barAfter(o.from, frames / sr) - o.from - 1e-6)));
  const out: TakeSegment[] = [];
  if (o.looping) {
    const L = B - A;
    for (let n = 0; L > 0 && A + n * L < U; n++) {
      const a = A + n * L;
      const b = Math.min(A + (n + 1) * L, U);
      if (b - a > 0.25 * sr) out.push({ fileFrom: Math.round(a - S), fileTo: Math.round(b - S), offsetMs: 0, barCount: bars(b - a), lap: n + 1 });
    }
    return out;
  }
  const end = Math.min(B, U);
  if (end - A > 0.05 * sr) {
    out.push({
      // Begon de opname pas na de maatgrens, dan stilte ervoor.
      fileFrom: Math.min(0, Math.round(A - S)),
      fileTo: o.frames,
      offsetMs: (Math.max(0, A - S) / sr) * 1000,
      barCount: bars(end - A),
      lap: 0,
    });
  }
  return out;
}
