// De brug naar de geluidsmotor van de desktop-app (src-tauri en engine/).
// In de browser bestaat die motor niet; `hasEngine()` zegt of we in de app zitten.

import type { InvokeArgs } from "@tauri-apps/api/core";
import type { PluginParam } from "./pluginParams";

export interface DeviceInfo {
  id: string;
  host: string;
  name: string;
  inputChannels: number;
  outputChannels: number;
  sampleRates: number[];
  bufferMin: number | null;
  bufferMax: number | null;
  defaultInput: boolean;
  defaultOutput: boolean;
}

export interface EngineConfig {
  inputDevice?: string | null;
  outputDevice?: string | null;
  sampleRate?: number | null;
  bufferFrames?: number | null;
  /** Low Latency Mode (vanaf app 0.21.0; oudere apps negeren het). */
  lowLatency?: boolean;
  useInput: boolean;
}

export interface RunningInfo {
  sampleRate: number;
  bufferFrames: number | null;
  inputChannels: number;
  outputChannels: number;
  inputName: string | null;
  outputName: string;
  /** Low Latency Mode stond aan bij het starten (ontbreekt bij apps van voor 0.21.0). */
  lowLatency?: boolean;
  /** Low Latency Mode stond aan, maar de kaart nam geen kleine buffer aan. */
  lowLatencyRefused?: boolean;
  /** De namen die de kaart aan zijn kanalen geeft, leeg = geen naam (vanaf app 0.239.0, docs/channelnames.md). */
  inputNames?: string[];
  outputNames?: string[];
}

export interface EngineStatus {
  playing: boolean;
  frame: number;
  position: { bar: number; beat: number; fraction: number };
  recording: boolean;
  peaks: number[];
  /** Per spoor van het arrangement (in die volgorde) links en rechts, na fader en pan. */
  trackPeaks: [number, number][];
  masterPeaks: [number, number];
  outputLatencyMs: number | null;
  inputLatencyMs: number | null;
  dropouts: number;
  /** De buffer die de uitgang echt kreeg (vanaf 0.21.0). */
  bufferFrames?: number;
  laps: number;
  /** Afspelen van schijf (vanaf 0.30.0): blokken die niet op tijd geladen waren, en MB in het geheugen. */
  diskMisses?: number;
  diskMb?: number;
}

/** Wat de motor afspeelt: alles in seconden op de tijdbalk (zie engine/src/arrange.rs). */
/** Een spoor waarnaar je meeluistert: ingang (vanaf 0), rechts voor stereo, fader, pan. */
export type MonitorSpec = {
  channel: number;
  right: number | null;
  volumeDb: number;
  pan: number;
  audible: boolean;
  invert?: boolean;
  /** Cue-mixen (vanaf 0.187.0, docs/cue.md): vals als het spoor in een cue speelt in plaats van de master. */
  main?: boolean;
  cues?: { ch: number; volumeDb: number; pan: number }[];
  /** Auto input (vanaf 0.190.0, docs/punch.md): de ingang alleen bij stilstand en binnen het punch-venster tijdens opnemen. */
  auto?: boolean;
};

/** Een ingebouwd effect zoals de motor hem krijgt: alle parameters, en de lijnen in seconden. */
export interface FxSpec {
  id: string;
  type: string;
  params: Record<string, number>;
  auto?: Record<string, [number, number][]>;
  /** Een plug-in van anderen (vanaf 0.25.0). */
  plugin?: { format: string; path: string; id: string; state?: string; ara?: { model: import("./ara").AraModel; archive?: string } };
  /** Sidechain: de sleutel komt van dit spoor (vanaf 0.48.0). */
  key?: { from: string; pre?: boolean };
  /** Ruisonderdrukking: het ruisprofiel (513 waarden, vanaf 0.57.0). */
  profile?: number[];
}

/** Wat een luidheidsmeter zegt (LUFS en dBTP; -200 of lager is nog niets). */
export interface LoudnessReading {
  momentary: number;
  short: number;
  integrated: number;
  truePeak: number;
}

/** Een plug-in zoals de scanner hem vond. */
export interface PluginInfo {
  format: string;
  path: string;
  id: string;
  name: string;
  vendor: string;
  version: string;
  features: string[];
}

export type { PluginParam } from "./pluginParams";

export interface PluginStatus {
  /** `sidechain`: kanalen van de sidechain-ingang (vanaf 0.48.0; ontbreekt bij oudere apps). */
  plugins: { id: string; name: string | null; latency: number; error: string | null; sidechain?: number }[];
  /** Inserts waarvan de plug-in meldde dat zijn toestand veranderde. */
  dirty: string[];
  crashed: boolean;
  restarted: boolean;
}

export interface ArrangementSpec {
  tracks: {
    id: string;
    volumeDb: number;
    pan: number;
    audible: boolean;
    /** Fase omgedraaid; oudere motoren negeren dit. */
    invert?: boolean;
    /** Een groep: de som van zijn leden door fader en pan (vanaf 0.12.0). */
    isBus?: boolean;
    /** De groep waar dit spoor in speelt. */
    bus?: string;
    /** Automation: [seconden, dB] en [seconden, pan], op volgorde (vanaf 0.23.0). */
    volumeAuto?: [number, number][];
    panAuto?: [number, number][];
    /** De inserts, live in de motor (vanaf 0.24.0; daarvoor een stem met effecten). */
    inserts?: FxSpec[];
    regions: { takeId: string; start: number; offset: number; length: number; fadeIn: number; fadeOut: number; gainDb: number; raw?: boolean; rate?: number }[];
    /** Een MIDI-spoor: de noten in seconden (vanaf 0.39.0). */
    notes?: { start: number; length: number; pitch: number; vel: number; rel?: number; ch?: number }[];
    /** Controllers van de MIDI-blokken: [seconde, soort (0 CC, 1 bend, 2 aftertouch, 3 program), nummer, waarde]
     *  (vanaf 0.95.0, docs/pianoroll.md stap 3; een oudere motor negeert het veld). */
    ccs?: [number, number, number, number][];
    /** Wat de noten speelt: het eigen instrument of een plug-in (vanaf 0.39.0). */
    instrument?:
      | { type: "synth"; preset: string }
      | { type: "plugin"; plugin: { format: string; path: string; id: string; state?: string }; auto?: Record<string, [number, number][]> }
      | { type: "external"; port: string; channel: number }
      | ReturnType<typeof import("./sampler").samplerSpec>;
    /** De sends naar de ingang van een ander spoor (docs/sends.md); `auto` is [seconden, dB]. */
    sends?: { to: string; db: number; pan: number; pre: boolean; auto?: [number, number][] }[];
    /** Cue-mix (vanaf 0.187.0): het uitgangspaar vanaf dit kanaal in plaats van de master. */
    out?: number;
    /** Een instrumentlaag (vanaf 0.237.0, docs/layers.md): speelt in de ingang van spoor `of`, vóór diens inserts. */
    layer?: { of: string; instId?: string; keys: [number, number, number, number] };
  }[];
  masterDb: number;
  /** Automation van het mastervolume: [seconden, dB]. */
  masterAuto?: [number, number][];
  /** De inserts van de master (vanaf 0.24.0). */
  masterInserts?: FxSpec[];
  clickDb: number;
  clickPan: number;
  clickAudible: boolean;
}

export interface Recording {
  path: string;
  frames: number;
  sampleRate: number;
  channels: number[];
  /** Monster op de tijdbalk waar de opname begint, al gecorrigeerd voor vertraging. */
  startFrame: number;
  /** "clock": tijdstempels van de driver; "position": de positie van de afspeelkop. */
  alignedBy: "clock" | "position";
  startClock: number | null;
  startPosition: number;
  /** Hoeveel er had moeten binnenkomen, en hoeveel er verloren ging. */
  framesExpected: number;
  framesLost: number;
}

/** Tempo in kwartnoten per minuut, maten vanaf nul. */
export interface TempoSection {
  startBar: number;
  bpm: number;
  num: number;
  den: number;
}

/** Wat er meeliep (altijd meeopnemen): pieken per `hop` monsters, de tijd als teller sinds het aanzetten. */
export interface CapturePeaks {
  sampleRate: number;
  hop: number;
  total: number;
  oldest: number;
  first: number;
  /** Wortel van de piek, 0 tot 255. */
  peaks: number[];
  channels: number[];
  keepSeconds: number;
  /** Waar het terugluisteren is (monster van de capture-teller), of null. Vanaf app 0.20.0. */
  audition?: number | null;
}

export interface CaptureExport {
  path: string;
  from: number;
  frames: number;
}

export function hasEngine(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function call<T>(cmd: string, args?: InvokeArgs, headers?: Record<string, string>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args, headers ? { headers } : undefined);
}

// Rust gebruikt snake_case in de tempokaart; hier vertaald.
const toRustMap = (m: { sections: TempoSection[]; tempos?: { bar: number; bpm: number; ramp: boolean }[] }) => ({
  sections: m.sections.map((s) => ({ start_bar: s.startBar, bpm: s.bpm, num: s.num, den: s.den })),
  ...(m.tempos ? { tempos: m.tempos } : {}),
});

export interface PluginFolders {
  /** format null: een eigen map (VST3 en CLAP). */
  folders: { path: string; format: "vst3" | "clap" | null; exists: boolean }[];
  files: string[];
  /** Audio Units meldt macOS zelf. */
  au: boolean;
}

export const engine = {
  devices: () => call<DeviceInfo[]>("engine_devices"),
  start: (config: EngineConfig) => call<RunningInfo>("engine_start", { config }),
  shutdown: () => call<void>("engine_shutdown"),
  status: () => call<EngineStatus>("engine_status"),
  play: () => call<void>("engine_play"),
  stop: () => call<Recording | null>("engine_stop"),
  seek: (frame: number) => call<void>("engine_seek", { frame }),
  setTempo: (map: { sections: TempoSection[]; tempos?: { bar: number; bpm: number; ramp: boolean }[] }) => call<void>("engine_set_tempo", { map: toRustMap(map) }),
  setClick: (on: boolean) => call<void>("engine_set_click", { on }),
  setMonitor: (channel: number | null, gain: number) => call<void>("engine_set_monitor", { channel, gain }),
  setExtraLatency: (frames: number) => call<void>("engine_set_extra_latency", { frames }),
  recordStart: (channels: number[]) => call<string>("engine_record_start", { channels }),
  position: (frame: number) => call<EngineStatus["position"]>("engine_position", { frame }),
  recordStop: () => call<Recording | null>("engine_record_stop"),
  /** Aanzetten als hij uit staat; anders blijft hij zoals hij is. */
  ensure: (config: EngineConfig) => call<RunningInfo>("engine_ensure", { config }),
  /** Per kanaal na elkaar, 32-bit float, al op de samplerate van de motor. */
  loadSample: (takeId: string, channels: number, pcm: Uint8Array) =>
    call<void>("engine_load_sample", pcm, { "x-take": takeId, "x-channels": String(channels) }),
  /** Een wav uit een projectmap rechtstreeks in de motor (app 0.16.0 en nieuwer). */
  loadFile: (take: string, dir: string, rel: string) => call<void>("engine_load_file", { take, dir, rel }),
  missingSamples: (ids: string[]) => call<string[]>("engine_missing_samples", { ids }),
  keepSamples: (ids: string[]) => call<void>("engine_keep_samples", { ids }),
  setArrangement: (spec: ArrangementSpec) => call<void>("engine_set_arrangement", { spec }),
  /** Plug-ins van anderen zoeken. `known`: bestanden die al in de lijst staan en overgeslagen worden. */
  pluginsScan: (known: string[] = []) => call<{ plugins: PluginInfo[]; failed: string[]; files?: string[] }>("plugins_scan", { known }),
  /** De mappen waarin gezocht wordt en welke plug-in-bestanden er nu staan. */
  pluginsFolders: () => call<PluginFolders>("plugins_folders"),
  /** Een eigen map erbij, gekozen in een systeemvenster (null: geannuleerd). */
  pluginsFolderPick: (title: string) => call<string | null>("plugins_folder_pick", { title }),
  pluginsFolderForget: (path: string) => call<void>("plugins_folder_forget", { path }),
  pluginsFolderReveal: (path: string) => call<void>("plugins_folder_reveal", { path }),
  /** Hoe ver het zoeken is (vanaf 0.62.0; ontbreekt bij oudere apps). */
  pluginsScanProgress: () => call<{ done: number; total: number; current: string }>("plugins_scan_progress"),
  pluginsScanCancel: () => call<void>("plugins_scan_cancel"),
  pluginState: (id: string) => call<string | null>("engine_plugin_state", { id }),
  /** ARA (docs/ara.md): de bewerkingen van de ARA-plug-in achter een insert, of null. */
  araArchive: (id: string) => call<string | null>("engine_ara_archive", { id }),
  araSelect: (id: string, region: string) => call<void>("engine_ara_select", { id, region }),
  pluginSetState: (id: string, state: string) => call<boolean>("engine_plugin_set_state", { id, state }),
  pluginStatus: () => call<PluginStatus>("engine_plugin_status"),
  /** Automation van plug-ins (vanaf 0.186.0): de parameters achter een insert, 0..1. */
  pluginParams: (id: string) => call<PluginParam[]>("engine_plugin_params", { id }),
  /** Wat de gebruiker in plug-in-vensters aanraakte sinds de vorige vraag (phase 1 begin, 0 bewegen, 2 los). */
  pluginTouches: () => call<{ id: string; param: number; value: number; phase: number }[]>("engine_plugin_touches"),
  /** Het stuk offline via de motor (met plug-ins): links dan rechts als 32-bit floats (vanaf 0.28.0). */
  bounce: (spec: ArrangementSpec, from: number, frames: number, click: boolean) => call<ArrayBuffer>("engine_bounce", { spec, from, frames, click }),
  /** Het eigen venster van een plug-in openen of sluiten. */
  pluginEditor: (id: string, open: boolean, title: string) => call<void>("engine_plugin_editor", { id, open, title }),
  /** Het gekoppelde rack (vanaf 0.210.0, docs/rack.md): deze vensters naast (of onder) elkaar vast; leeg laat los. */
  pluginRack: (list: [string, string][], vertical: boolean) => call<void>("engine_plugin_rack", { list, vertical }),
  /** Scrubben met snelheid (vanaf 0.131.0, engine/src/scrub.rs): een stuk mix klaarzetten, dan de leeskop sturen. */
  scrubPrepare: (spec: ArrangementSpec, from: number, frames: number) => call<void>("engine_scrub_prepare", { spec, from, frames }),
  scrub: (frame: number, active: boolean) => call<void>("engine_scrub", { frame, active }),
  /** Toonhoogte van een stuk take per stap (vanaf 0.144.0): eerst de stap in seconden, dan Hz per stap (0 is geen toon). */
  takePitch: (take: string, from: number, to: number) => call<ArrayBuffer>("engine_take_pitch", { take, from, to }),
  /** Spectrogram van een stuk take in `cols` kolommen (spectraal bewerken, readSpectrum in spectral.ts). */
  takeSpectrum: (take: string, from: number, to: number, cols: number) => call<ArrayBuffer>("engine_take_spectrum", { take, from, to, cols }),
  playRange: (start: number, end: number | null, loop: [number, number] | null, countIn = 0) =>
    call<void>("engine_play_range", { start, end, loopStart: loop?.[0] ?? null, loopEnd: loop?.[1] ?? null, countIn }),
  setInputGain: (channel: number, db: number) => call<void>("engine_set_input_gain", { channel, db }),
  setMonitorPair: (channel: number | null, right: number | null, gain: number) =>
    call<void>("engine_set_monitor_pair", { channel, right, gain }),
  /** Meeluisteren naar alle sporen tegelijk (vanaf 0.9.0); een lege lijst zet het uit. */
  setMonitors: (list: MonitorSpec[], masterDb: number) => call<void>("engine_set_monitors", { list, masterDb }),
  /** Het punch-venster voor auto input in monsters van de tijdbalk (null: geen grens); `closed` houdt de ingang dicht tijdens opnemen. */
  monitorGate: (from: number | null, to: number | null, closed = false) => call<void>("engine_monitor_gate", { from, to, closed }),
  /** Een take uit een opname; de motor houdt het geluid meteen onder `take`. Geeft een wav terug. */
  takeFromRecording: (path: string, channels: number[], from: number, to: number, take: string) =>
    call<ArrayBuffer>("engine_take_from_recording", { path, channels, from, to, take }),
  discardRecording: (path: string) => call<void>("engine_discard_recording", { path }),
  /** De golfvorm van een take (vanaf 0.30.1): van monster `from` tot `to` in `buckets` stapjes, per kanaal na elkaar. */
  takePeaks: (take: string, from: number, to: number, buckets: number) => call<ArrayBuffer>("engine_take_peaks", { take, from, to, buckets }),
  /** De aanslagen van een take (audio kwantiseren): per aanslag seconde (f64) en sterkte (f32). */
  takeTransients: (take: string) => call<ArrayBuffer>("engine_take_transients", { take }),
  /** Altijd meeopnemen (vanaf 0.17.0): deze ingangen, zoveel seconden terug; 0 is uit. */
  captureSet: (channels: number[], seconds: number) => call<boolean>("engine_capture_set", { channels, seconds }),
  capturePeaks: (since: number) => call<CapturePeaks>("engine_capture_peaks", { since }),
  /** Stemapparaat (vanaf app 0.109.0): samplerate (u32) en de laatste `frames` monsters van een ingang; -1 zet uit. */
  inputTap: (channel: number, frames: number) => call<ArrayBuffer>("engine_input_tap", { channel, frames }),
  /** Spectrum en analyzer (scope.rs, app 0.176.0): 0 uit, 1 master, 2 + i spoor i. */
  /** Hardware-insert: een tik op uitgang `out`, luisteren op ingang `input` (docs/hwinsert.md). */
  hwPing: (out: number, input: number) => call<void>("engine_hw_ping", { out, input }),
  hwPingResult: () => call<{ frames: number; level: number; sampleRate: number } | null>("engine_hw_ping_result"),
  scope: (targets: number[], frames: number) => call<ArrayBuffer>("engine_scope", { targets, frames }),
  /** Meters van effecten (fxmeter.rs, app 0.252.0): per insert-id een teller (u64) en vier f32 (gain reduction per band). */
  fxMeter: (ids: string[]) => call<ArrayBuffer>("engine_fx_meter", { ids }),
  /** Luidheid: de master en de gegeven sporen (index in het arrangement), vanaf 0.57.0. */
  loudness: (tracks: number[], reset: boolean) => call<LoudnessReading[]>("engine_loudness", { tracks, reset }),
  /** Een stuk van wat er meeliep als opname in de map van de app; daarna als elke opname naar een take. */
  captureTake: (from: number, to: number, channels: number[]) => call<CaptureExport>("engine_capture_take", { from, to, channels }),
  /** Een stuk terugluisteren (vanaf app 0.20.0), los van het project. */
  captureAudition: (from: number, to: number, channels: number[]) => call<CaptureExport>("engine_capture_audition", { from, to, channels }),
  captureAuditionStop: () => call<void>("engine_capture_audition_stop"),
  /** MIDI-invoer (vanaf 0.44.0): de ingangen van nu. */
  midiPorts: () => call<MidiPort[]>("engine_midi_ports"),
  /** Welke sporen live noten krijgen (scherp of meeluisteren, met een instrument); port null is alle ingangen. */
  midiTargets: (list: { track: string; port: string | null; fx?: unknown }[]) => call<void>("engine_midi_targets", { list }),
  midiRecord: (on: boolean) => call<void>("engine_midi_record", { on }),
  /** Wat er sinds midiRecord(true) gespeeld is, als noten in monsters op de tijdbalk. */
  midiTake: () => call<MidiTake>("engine_midi_take"),
  /** Capture MIDI (vanaf 0.103.0): wat er in de laatste afspeelronde gespeeld is, ook zonder opnemen. */
  midiCapture: () => call<MidiTake>("engine_midi_capture"),
  midiInject: (bytes: number[], port: string | null = null) => call<boolean>("engine_midi_inject", { bytes, port }),
  midiActivity: () => call<number>("engine_midi_activity"),
  /** Bediening (vanaf 0.70.0): kanaalberichten, MMC, klok en MTC van alle ingangen sinds de vorige keer. */
  midiPoll: () => call<MidiPoll>("engine_midi_poll"),
  midiOutputs: () => call<MidiOutPort[]>("engine_midi_outputs"),
  midiSend: (port: string, bytes: number[]) => call<boolean>("engine_midi_send", { port, bytes }),
  /** Wat aan een knop hangt (speelt geen instrument), welke ingangen alleen bedienen, en of er geleerd wordt. */
  midiControl: (swallow: { port: number; kind: "note" | "cc"; channel: number; number: number }[], controlPorts: string[], learning: boolean) =>
    call<void>("engine_midi_control", { swallow, controlPorts, learning }),
  midiOutConfig: (config: { clock: string[]; mtc: string[]; mtcKind: number }) => call<void>("engine_midi_out_config", { config }),
  /**
   * Freeze en bounce in place (vanaf 0.56.0): spoor `track` uit `spec` na zijn inserts, als nieuwe take
   * `take`. Met `keep` zonder de stilte achteraan (minstens `keep` monsters). Met `dir` in `Audio Files` van die
   * projectmap. Zie `madeAudio` in offline.ts voor wat terugkomt.
   */
  renderTake: (a: { spec: ArrangementSpec; from: number; frames: number; track: string; keep?: number; take: string; dir?: string; name?: string }) =>
    call<ArrayBuffer>("engine_render_take", a),
  /** Bewerken zoals AudioSuite (vanaf 0.56.0): monster `from` tot `to` van `source` met `ops`, als nieuwe take. */
  editTake: (a: { source: string; from: number; to: number; ops: EditOp[]; take: string; dir?: string; name?: string }) => call<ArrayBuffer>("engine_edit_take", a),
  /** Stilte weghalen (vanaf 0.56.0): de stukken met geluid, in monsters van de take. */
  takeSoundParts: (a: { take: string; from: number; to: number; thresholdDb: number; minSilence: number; minSound: number; pad: number }) =>
    call<[number, number][]>("engine_take_sound_parts", a),
};

/** Een bewerking van `engine_edit_take` (engine/src/edit.rs). */
export type EditOp =
  | { type: "normalize"; db: number }
  | { type: "reverse" }
  | { type: "gain"; db: number }
  | { type: "fadeIn"; sec: number }
  | { type: "fadeOut"; sec: number }
  /** Toonhoogte per noot (engine/src/pitchedit.rs): verhouding per stap van `hop` seconden. */
  | { type: "pitchCurve"; hop: number; ratios: number[] }
  /** Spectraal bewerken (engine/src/spectral.rs): vlakken [t0, t1, f0, f1] in seconden vanaf het begin en Hz. */
  | { type: "spectral"; areas: [number, number, number, number][]; mode: "attenuate" | "remove" | "heal"; db: number };

export interface MidiPort {
  name: string;
  open: boolean;
  /** Vanaf 0.70.0: het nummer in de berichten van midiPoll, en berichten tot nu toe (het lampje). */
  id?: number;
  activity?: number;
}

export interface MidiOutPort {
  name: string;
  open: boolean;
  activity: number;
}

export interface MidiPoll {
  events: { port: number; bytes: [number, number, number]; ms: number }[];
  dropped: number;
  clocks: [string, number][];
  mtc: [string, number][];
}

/** Een opgenomen noot: begin en lengte in monsters op de tijdbalk, lusronde, ingang (index in `ports`). */
export interface MidiRecNote {
  start: number;
  length: number;
  pitch: number;
  vel: number;
  lap: number;
  port: number;
  /** MIDI-kanaal 0 tot 15 (vanaf 0.125.0; een MPE-keyboard geeft elke noot een eigen kanaal). */
  ch?: number;
}

/** Een opgenomen controller (vanaf 0.124.0): soort 0 CC, 1 pitch bend (0 tot 16383), 2 aftertouch, 3 program. */
export interface MidiRecCc {
  pos: number;
  lap: number;
  port: number;
  kind: number;
  num: number;
  v: number;
  /** MIDI-kanaal 0 tot 15 (vanaf 0.125.0). */
  ch?: number;
}

export interface MidiTake {
  notes: MidiRecNote[];
  /** Ontbreekt bij een app van voor 0.124.0. */
  ccs?: MidiRecCc[];
  ports: string[];
}

/** Spraak naar tekst (vanaf 0.146.0, src-tauri/src/stt.rs). */
export const stt = {
  status: () => call<{ ready: boolean; bytes: number }>("stt_status"),
  download: () => call<void>("stt_download"),
  progress: () => call<import("./stt").SttProgress>("stt_progress"),
  cancel: () => call<void>("stt_cancel"),
  transcribe: (take: string, from: number, to: number, language?: string) => call<import("./stt").SttSegment[]>("stt_transcribe", { take, from, to, language: language ?? null }),
};
