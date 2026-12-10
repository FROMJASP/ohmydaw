import type { Note } from "./notes";
import type { MeterPoint, TempoPoint } from "./tempoMap";
import type { SavedExport } from "./exportPlan";
import { Key } from "./theory";
import { Inversion, StringSet } from "./fretboard";
import type { Region } from "./regions";
import type { DrumClip, DrumKit } from "./drums";
import type { Effect } from "./effects";
import type { Automation, AutoMode } from "./automation";
import type { Send } from "./sends";
import type { Instrument, MidiClip } from "./midi";
import type { VideoRef } from "./video";
import type { FocusParam } from "./autoFocus";

export interface Bar {
  chord: string;
  /** Wisselingen binnen de maat (herkend per tel): vanaf kwartnoot `at` (meer dan 0) klinkt `chord`. */
  beats?: { at: number; chord: string }[];
  /** Optionele tweede partij: hetzelfde akkoord als triad-greep. */
  triad?: { inversion: Inversion; stringSet: StringSet } | null;
}

export interface Section {
  id: string;
  name: string;
  /** De tekst bij dit deel. */
  lyrics?: string;
  /** Alleen gezet als deze sectie in een andere toonsoort staat dan de song. */
  key?: Key | null;
  bars: Bar[];
}

/** Een geluidsspoor: één kanaal van je geluidskaart, met zijn eigen opnames. */
export interface TrackSpec {
  id: string;
  name: string;
  /** Welk kanaal van je geluidskaart, geteld vanaf nul. */
  channel: number;
  /** Scherpgesteld: dit spoor neemt mee als je op opnemen drukt. */
  armed: boolean;
  /** Record safe: dit spoor kan niet scherp gezet worden (een goede take beschermen). */
  recSafe?: boolean;
  /**
   * Twee kanalen tegelijk opnemen in plaats van één. Uit is de gewone stand:
   * een gitaar komt op één kanaal binnen en hoort niet als stereo op schijf.
   */
  stereo?: boolean;
  /**
   * Versterking in decibel, voordat er iets anders mee gebeurt. Komt je gitaar
   * zacht binnen, dan draai je hem hier op; het geldt meteen voor je meter, je
   * golfvorm, het meeluisteren en wat er opgenomen wordt.
   */
  gainDb?: number;
  /** Afspeelvolume in decibel (de fader in de studio), los van de ingang. */
  volumeDb?: number;
  /** Panorama van -1 (links) tot 1 (rechts). */
  pan?: number;
  /** Fase omgedraaid (Ø): het signaal maal min een, ook bij meeluisteren en in de export. */
  phase?: boolean;
  /** De effecten in de inserts, van boven naar beneden. */
  inserts?: Effect[];
  /** De sends onder de inserts: naar een ander spoor (een aux of groep), zie sends.ts. */
  sends?: Send[];
  /**
   * Cue-mix (docs/cue.md): het eerste kanaal (vanaf nul, minstens 2) van het uitgangspaar waar dit spoor in speelt in
   * plaats van de master. Een lid van een groep speelt in zijn groep. Niet in de export.
   */
  output?: number;
  /**
   * Automation: per parameter (`volume`, `pan`, `fx:<effect>:<parameter>`) punten
   * in maten. Een lijn met punten gaat voor de fader of knop (zie automation.ts).
   */
  automation?: Automation;
  /** Modulatoren (LFO, envelope) op knoppen van dit spoor (modulators.ts). */
  mods?: import("./modulators").Modulator[];
  /** Hoe het spoor automation leest of schrijft (Read, Touch, Latch, Write); zonder: Read. */
  autoMode?: AutoMode;
  /** Takes die je niet meer wilt zien maar niet weggooit (hun id's). */
  hiddenTakes?: string[];
  /** Verborgen in het Edit-venster (en de mixer); in de Tracks-lijst grijs, H laat hem even zien. */
  hidden?: boolean;
  /**
   * Een gewoon spoor (standaard) of een groep (een bus voor andere sporen). Een gewoon spoor kan
   * audio-regions, MIDI-blokken en patroonblokken hebben (zoals in REAPER): wat het is volgt uit wat erop
   * staat. "midi" (app 0.39.0) en "drums" (tot 0.54.0) worden bij openen een gewoon spoor met een
   * instrument (`adoptMidiKind`, `adoptDrumKind`).
   */
  kind?: "audio" | "drums" | "midi" | "group" | "folder" | "vca";
  /**
   * Het instrument vooraan in de keten: het speelt de MIDI-blokken en patroonblokken van dit spoor (het
   * eigen instrument, de eigen drumkit of een plug-in). Zonder: patroonblokken de drumkit, MIDI-blokken
   * het eigen instrument (`instrumentOf`).
   */
  instrument?: Instrument;
  /**
   * Instrumentlagen (docs/layers.md, instLayers.ts): meer instrumenten die dezelfde noten krijgen, opgeteld vóór de
   * inserts. `instrument` is de eerste laag, met zijn volume, pan, demp en bereik in `layerMain`.
   */
  layers?: import("./instLayers").InstrumentLayer[];
  layerMain?: import("./instLayers").LayerMix;
  /** MIDI-effecten vóór het instrument, in volgorde (`midiFx.ts`, stap 6b van docs/pianoroll.md). */
  midiFx?: import("./midiFx").MidiFx[];
  /** Expression map (articulation.ts): articulaties per noot voor een instrument-plug-in of extern instrument. */
  artMap?: import("./articulation").ArtMap;
  /** Notatie van dit spoor (docs/notatie.md): balk en weergave-kwantiseren; de noten veranderen er niet door. */
  score?: import("./notation/score").TrackScore;
  /** Met een instrument: de MIDI-ingang (naam) waar dit spoor naar luistert; zonder: alle ingangen. */
  midiIn?: string;
  /** Het id van de groep waar dit spoor in speelt (in plaats van de master). */
  group?: string;
  /** Het id van de VCA die het volume van dit spoor mee stuurt (docs/vca.md); los van `group`. */
  vca?: string;
  /** Bij een groep: de leden samen bewerken (stap 6 van docs/regions-ux.md, src/lib/editGroups.ts). */
  editTogether?: boolean;
  /** Bij een groep: de leden ingeklapt in het Edit-venster. */
  collapsed?: boolean;
  /** De drumsequencer van dit spoor: de pads (met hun GM-noot) en de patronen van de patroonblokken. */
  drums?: DrumKit;
  /** Hoogte van het spoor in de studio, in pixels. Zonder: de standaard. */
  height?: number;
  /** Kleur in de studio. */
  color?: string;
  /**
   * Bevroren (freeze, docs/offline.md): het spoor na zijn inserts en instrument, vooraf uitgerekend
   * als take. De motor speelt die in plaats van de keten; fader, pan en sends blijven live. Geldt
   * alleen zolang `key` klopt (`frozenOf` in nativeSpec.ts), anders klinkt het spoor gewoon live.
   */
  freeze?: Freeze;
}

/** Een bevroren spoor: welke take, waarvan (vingerafdruk) en hoe lang. */
export interface Freeze {
  takeId: string;
  key: string;
  /** Lengte van de take in seconden, vanaf het begin van het stuk. */
  seconds: number;
}

/**
 * Meeluisteren wordt met opzet niet bewaard. Het is een keuze voor nu, met een
 * koptelefoon op; zou het in je stuk blijven staan, dan zet je het bij het
 * openen zonder het te weten weer open naar je speakers. Dat is precies één
 * keer misgegaan en dat is één keer te veel.
 */

/** Samplerates die je voor een project kunt kiezen. */
export const PROJECT_RATES = [44100, 48000, 88200, 96000] as const;
export type ProjectRate = (typeof PROJECT_RATES)[number];

export interface SongData {
  key: Key;
  /** Tempo voor het afspelen: het tempo op maat 0. */
  bpm?: number;
  /** Tempowisselingen na maat 0 (src/lib/tempoMap.ts). Zonder: overal `bpm`. */
  tempos?: TempoPoint[];
  /** Maatsoortwisselingen, op hele maten. Zonder (of zonder punt op 0): 4/4. */
  meters?: MeterPoint[];
  /**
   * Tape-stand (varispeed), zoals een bandrecorder: opnames spelen met snelheid
   * `bpm / tempo van de opname`, dus sneller en hoger als je het tempo verhoogt,
   * en ze blijven op hun maten staan. Uit (of afwezig): een seconde is een seconde.
   */
  tape?: boolean;
  /** De gekozen metgezel(len) van de quest, als toonsoort. */
  questKeys?: Key[];
  sections: Section[];
  /**
   * De samplerate van het project, zoals een sessie in Pro Tools. Bij openen in
   * de app draait de motor hierop als de kaart dat kan. Zonder: wat Setup > Audio zegt.
   */
  sampleRate?: ProjectRate;
  /** De geluidssporen. Zonder deze lijst is er stilzwijgend één spoor. */
  tracks?: TrackSpec[];
  /** De lus: een maatbereik dat je blijft herhalen, geteld over alle delen heen. */
  loop?: { from: number; to: number } | null;
  /**
   * Het samenstellen: per maat welke opname je houdt. De sleutel is het
   * maatnummer over alle delen heen, de waarde de take.
   */
  comp?: Record<string, string>;
  /**
   * Hetzelfde, maar per spoor: elk spoor zijn eigen keuze per maat. De studio
   * schrijft dit; zonder deze lijst geldt `comp` voor het spoor van de take.
   */
  compByTrack?: Record<string, Record<string, string>>;
  /**
   * Hoe de studio erbij stond: zoom, cursor, selectie, Click, Count In, Loop,
   * demp en solo, welk venster en welk paneel. Zoals een DAW dat in de sessie
   * bewaart, zodat het project er bij heropenen precies zo uitziet. Geen stap
   * voor ongedaan maken. Meeluisteren staat hier bewust niet in (zie
   * TrackSpec).
   */
  studio?: StudioState;
  /**
   * Per spoor de regions: stukken uit opnames op hun plek, met fades. Zonder
   * deze lijst worden ze gemaakt uit de keuze per maat (`compByTrack`).
   */
  regions?: Record<string, Region[]>;
  /**
   * Weggegooide takes: weg uit beeld, maar het geluid blijft tot "Clean up unused audio",
   * zodat Ctrl+Z ze altijd terugzet.
   */
  removedTakes?: string[];
  /** Een eigen naam per take (hernoemd in de Clips-lijst); het bestand en de opslag blijven zoals ze zijn. */
  clipNames?: Record<string, string>;
  /** Clips uit Capture (capture.ts): een stuk van een take met een eigen naam, alleen in de Clips-lijst. */
  captured?: import("./capture").CapturedClip[];
  /**
   * Per spoor meerdere comps om tussen te kiezen (zie src/lib/comps.ts). De
   * actieve comp staat altijd in `regions`; hier staan de andere bewaard.
   */
  /** Solo safe: deze sporen (of __click, __chords) blijven klinken als een ander solo staat. */
  soloSafe?: string[];
  comps?: Record<string, { active: number; sets: { name: string; regions: Region[] }[] }>;
  /** Per drumspoor de patroonblokken op de tijdlijn. */
  drumClips?: Record<string, DrumClip[]>;
  /** Per MIDI-spoor de blokken met noten op de tijdlijn (zie midi.ts). */
  midiClips?: Record<string, MidiClip[]>;
  /** De video van het project (videospoor, src/lib/video.ts); het geluid ervan is een gewoon spoor. */
  video?: VideoRef | null;
  /** Timecode van het project: framerate, drop frame, starttimecode, sync-offset van het beeld (src/lib/timecode.ts). */
  timecode?: import("./timecode").TcSettings | null;
  /** Notities bij het project (lyrics, script; src/lib/notes.ts, docs/notes.md). */
  notes?: Note[];
  /** Markers (markers.ts, docs/markers.md): plekken met naam, kleur en nummer, los van de delen. */
  markers?: import("./markers").Marker[];
  /** Scratch Pads (scratchPads.ts): de inhoud die nu niet getoond wordt (de song als `song` zolang een pad open is). */
  pads?: import("./scratchPads").ScratchPad[];
  /** Session View (sessionView.ts): scènes en clips in vakken. */
  session?: import("./sessionView").Session;
  /** Welke pad de gewone velden nu tonen; zonder: de song. */
  padActive?: string;
  /** De naam van de getoonde pad, en de volgorde van de pads in de tabs. */
  padName?: string;
  padOrder?: string[];
  /**
   * Het mengpaneel buiten de sporen om: klik, akkoordbegeleiding en de master.
   * De sporen dragen hun eigen fader en pan (`volumeDb`, `pan`).
   */
  mix?: {
    click?: { volumeDb?: number; pan?: number; color?: string };
    chords?: { volumeDb?: number; pan?: number };
    masterDb?: number;
    /** De effecten op de master, bijvoorbeeld een limiter. */
    masterInserts?: Effect[];
    /** Automation van de master: `volume` en de parameters van zijn effecten. */
    /** Modulatoren op de master (modulators.ts). */
    masterMods?: import("./modulators").Modulator[];
    masterAutomation?: Automation;
    masterAutoMode?: AutoMode;
  };
}

/** Een project zonder challenge. De kolom is verplicht, dus dit is de vaste waarde. */
export const FREE_PROJECT = "free";

export interface StudioState {
  /** Welke notitie open staat in het Notes-paneel. */
  notesTab?: string;
  /** Streepjes bij de aanslagen in de regions (audio kwantiseren, docs/quantize.md). */
  transients?: boolean;
  zoom?: number;
  cursor?: number;
  sel?: { from: number; to: number } | null;
  click?: boolean;
  countIn?: boolean;
  loop?: boolean;
  /** De lus (cycle) in de Bars|Beats-liniaal, los van de selectie. In maten, `to` telt niet mee. */
  loopRange?: { from: number; to: number } | null;
  /** Welke linialen te zien zijn (Bars|Beats altijd). */
  rulers?: { bars?: boolean; minsec?: boolean; tc?: boolean; key?: boolean; chords?: boolean; markers?: boolean; tempo?: boolean; meter?: boolean; arranger?: boolean };
  /** De kanaalstrook van het gekozen spoor links in het Edit-venster, zoals de inspector van Logic. */
  inspector?: boolean;
  /** Hoogte van het klik- en akkoordspoor (`__click`, `__chords`). */
  pseudoHeights?: Record<string, number>;
  /** Verborgen vaste sporen: `__click`, `__master`. */
  hiddenLanes?: string[];
  /** Vastgezette sporen (Track Pin): bovenaan het Edit-venster, links in staand bewerken en de mixer. */
  pinned?: string[];
  mute?: Record<string, boolean>;
  solo?: Record<string, boolean>;
  view?: "edit" | "mix" | "session";
  tab?: "theory" | "key" | "song" | "challenge" | "files" | "clips";
  openTakes?: Record<string, boolean>;
  /** Per spoor (of `__master`) welke automationlijn open staat. */
  autoLanes?: Record<string, string>;
  /** De automation-stand: welke parameter nu op elk spoor staat (`autoLanes` blijft de eigen keuze). */
  autoFocus?: { focus: FocusParam };
  selected?: string;
  /** Het raster in maten (1, 0.25, 0.125), 0 is uit. */
  grid?: number;
  /** De klik: eerste tel hoger, en alleen tijdens opnemen. */
  clickAccent?: boolean;
  clickRecOnly?: boolean;
  /** Aftellen: hoeveel maten, en alleen tijdens opnemen. */
  countInBars?: number;
  countInRecOnly?: boolean;
  /** Na stoppen terug naar de cursor ("cursor") of doorgaan waar je stopte ("continue"). */
  playFrom?: "cursor" | "continue";
  /** Klikken in de tijdlijn terwijl het speelt: daarheen springen, of alleen de cursor zetten. */
  clickWhilePlaying?: "jump" | "cursor";
  /** Het beeld schuift mee met de playhead. */
  follow?: boolean;
  /** Staat er niets scherp, dan neemt het geselecteerde spoor op. */
  autoArm?: boolean;
  /** Scherp volgt de selectie (Pro Tools: Link Record and Track Selection). */
  armFollows?: boolean;
  /** Maten pre-roll bij opnemen via de motor (0, 1 of 2). */
  preRoll?: number;
  /** Pre-roll in seconden (vervangt `preRoll` in maten). */
  preRollSec?: number;
  /** Punch in/out (docs/punch.md): het vaste bereik in maten, auto-punch, quick punch en post-roll in seconden. */
  punch?: { from: number; to: number } | null;
  autoPunch?: boolean;
  quickPunch?: boolean;
  /** Auto input monitoring (docs/punch.md): scherpe sporen horen de ingang bij stilstand en binnen het punch-bereik. */
  autoInput?: boolean;
  postRollSec?: number;
  /** Opnemen als nieuwe take (standaard) of over wat er lag heen (`replace`). */
  recMode?: "takes" | "replace";
  /** Automatische crossfade als een region over een andere valt (regions stap 2). */
  autoXfade?: boolean;
  /** Soort crossfade voor Mod+F en de automatische: gelijk vermogen (standaard) of gelijke versterking. */
  xfadeKind?: "power" | "gain";
  /** Clip gain-lijn bewerken (stap 3 van docs/regions-ux.md). */
  gainEdit?: boolean;
  /** Nudge-stap (stap 4 van docs/regions-ux.md, src/lib/nudge.ts); zonder 10 ms. */
  nudge?: import("./nudge").NudgeStep;
  /** Spot: plekken als maten, tijd of timecode (spotView.ts). */
  spotView?: import("./spotView").SpotView;
  /** Bewerkstand (stap 5 van docs/regions-ux.md, src/lib/editMode.ts): Shuffle, ripple op alle sporen, relatief raster. */
  editMode?: import("./editMode").EditModeSet;
  /** MIDI opnemen over een bestaand blok: samenvoegen (stap 5 van docs/pianoroll.md); zonder: vervangen. */
  midiRecMode?: "merge" | "takes";
  /** Wat de piano roll laat zien: zoom, raster, kleur, vouwen, spoken (src/lib/rollView.ts). */
  rollView?: import("./rollView").RollView;
  /** Het drumvenster los: plek en maat. */
  drumFloat?: { x: number; y: number; w: number; h: number } | null;
  /** De piano roll los (plek en grootte) of onderin (null). */
  midiFloat?: { x: number; y: number; w: number; h: number } | null;
  /** Het rack (docs/rack.md): open, vast op een spoor of volgend, richting, los of onderin. */
  rack?: { open: boolean; strip?: string | null; vertical?: boolean; float?: { x: number; y: number; w: number; h: number } | null; h?: number };
  /** Piano roll op de toonsoort (snappen, rijen gemarkeerd, noten erbuiten gedimd). */
  midiKeySnap?: boolean;
  /** Het videovenster: zwevend, in het zijpaneel (tab Video) of dicht. */
  videoWin?: "float" | "dock" | "off";
  /** Wat er over het beeld staat: timecode, veilige zones, masker, streamers (src/lib/video.ts). */
  videoLook?: import("./video").VideoLook;
  /** Drie piepjes vóór het opnamepunt (opnemen op beeld). */
  beeps?: boolean;
  /** Hoe je het laatst exporteerde: zo staat het de volgende keer weer klaar. */
  /** Het exportvenster (exportPlan.ts); oudere projecten hebben de vorm van voor 0.66. */
  export?: SavedExport;
}

export function emptySong(key: Key, names: { verse: string; chorus: string }): SongData {
  return {
    key,
    sections: [
      { id: "verse", name: names.verse, bars: bars(4) },
      { id: "chorus", name: names.chorus, bars: bars(4) },
    ],
  };
}

export function bars(n: number): Bar[] {
  return Array.from({ length: n }, () => ({ chord: "", triad: null }));
}

/** Hoeveel maten het stuk in totaal heeft, over alle delen heen. */
export function totalBars(song: SongData): number {
  return song.sections.reduce((n, s) => n + s.bars.length, 0);
}

/** Het maatnummer over alle delen heen waar een deel begint. */
export function sectionOffset(song: SongData, index: number): number {
  return song.sections.slice(0, index).reduce((n, s) => n + s.bars.length, 0);
}

/** De maat op een plek in het hele stuk, met de toonsoort van zijn deel erbij. */
export function flatBars(song: SongData): { chord: string; key: Key; beats?: Bar["beats"] }[] {
  const out: { chord: string; key: Key; beats?: Bar["beats"] }[] = [];
  for (const section of song.sections) {
    const key = sectionKey(song, section);
    for (const bar of section.bars) out.push(bar.beats?.length ? { chord: bar.chord, key, beats: bar.beats } : { chord: bar.chord, key });
  }
  return out;
}

/**
 * De sporen van een stuk. Een stuk zonder sporen krijgt er stilzwijgend een,
 * zodat oudere stukken het gewoon blijven doen.
 */
export function tracksOf(song: SongData): TrackSpec[] {
  if (song.tracks?.length) return song.tracks;
  return [{ id: "track-1", name: "Gitaar", channel: 0, armed: false }];
}

export function sectionKey(song: SongData, section: Section): Key {
  return section.key ?? song.key;
}
