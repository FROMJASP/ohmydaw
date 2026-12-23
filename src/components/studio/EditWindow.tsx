"use client";

// Het Edit-venster van de studio, in de stijl van Pro Tools (docs/architectuur.md).
// Tijdlijn met rulers (maten, tijd, toonsoort, akkoorden, markers), sporen met
// de echte opnames, en rechts het Theory-paneel. Alles wat er staat komt uit het
// stuk en uit de gecontroleerde theoriecode; hier wordt niets met de hand gezet.
//
// De tellers en de afspeelpositie gaan buiten React om (refs), zoals de meters
// elders in de app: zestig keer per seconde de staat verzetten laat alles
// hertekenen.

import { Select } from "./Select";
import { askConfirm, askText } from "./Dialog";
import { Brand } from "@/components/Brand";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Song, Take } from "@/db/schema";
import type { Lang } from "@/i18n/dict";
import { STUDIO, StudioDict } from "@/i18n/studio";
import { WIN } from "@/i18n/windows";
import { flatBars, sectionKey, SongData, StudioState, totalBars, TrackSpec, tracksOf } from "@/lib/song";
import {
  analyzeChord,
  chordSpelling,
  degreeOf,
  diatonicSymbols,
  Key,
  noteName,
  parseChord,
} from "@/lib/theory";
import { keySignature } from "@/lib/keyfacts";
import { voicingsFor, Voicing } from "@/lib/chords";
import { audioContext, playBars, Transport } from "@/lib/audio";
import { CompTransport, decodedTake, forgetTake, playRegions, playTake, takeIsHere, takeRange } from "@/lib/comp";
import { projectFiles } from "@/lib/projectFiles";
import { compWithoutTake, CompPick, formatBbt, formatMinSec, trackOfTake } from "@/lib/timeline";
import { useAudioSettings } from "@/lib/audioSettings";
import { useRecorder, Recording } from "@/lib/useRecorder";
import { formatDb, formatPan, getMixer, mixerNow } from "@/lib/mixer";
import { AutoNum, Inspector, Knob, MixWindow, StripSpec } from "./MixWindow";
import { VerticalEdit } from "./VerticalEdit";
import { ColorPicker } from "./ColorPicker";
import { TRACK_COLORS, colorSlot, paletteOf, trackColor } from "@/lib/trackColors";
import { regionLookItems } from "./regionLook";
import { fadeItems } from "./fadeMenu";
import { lineFrom, reverseLine } from "@/lib/clipGain";
import { drumRowNames, gridStep, type RollView } from "@/lib/rollView";
import { quantizeNotes } from "@/lib/midiTiming";
import { headSize, TakesChip, TrackHeadBody, type HeadSlots } from "./TrackHead";
import { AutoButton, FreezeButton, FxButton, HeadValue, OutButton, TrackIcon, ViewButton } from "./HeadParts";
import { Clip } from "./TakeClip";
import { DemoTakes } from "./DemoTakes";
import { AutomationLane } from "./AutomationLane";
import { autoModeItem, AUTO_MODE_LABEL } from "./autoModeMenu";
import { autoBar, autoId, autoPlaying, onTouched, setAutoBar, setModLanes, setVcaOffsets, setAutoLanes as setLiveLanes, setAutoPlaying, setTouchSink, touchEnd, touchMove, touchStart, splitId } from "@/lib/autoLive";
import { focusLanes, focusOf, sameFocus, type FocusParam } from "@/lib/autoFocus";
import { abApply, abInstrument, abSide, type AbOp } from "@/lib/abCompare";
import { AB } from "@/i18n/ab";
import { AutoWriter, withLanes, type WriterEnv } from "@/lib/autoWrite";
import { moveTo, orderOf } from "@/lib/trackOrder";
import { useFlip } from "./useFlip";
import { captureNow, setCapture, useCaptureSettings } from "@/lib/captureSettings";
import { CaptureStrip, type CaptureDrop } from "./CaptureStrip";
import { VideoLane } from "./VideoLane";
import { TcRuler } from "./TcRuler";
import { VideoSettingsWindow } from "./VideoSettings";
import { FRAME_GRID, projectTc, secOfTc, snapFrame, spotToSource, tcAt, tcLabel, frameOfSec } from "@/lib/timecode";
import { setVideoWidth, VideoFloat, VideoView } from "./VideoWindow";
import { BEEPS, beepPcm, cleanVideoLook, exactFps, isVideoFile, MASKS, probeVideo, setVideoClock, setVideoCues, storeVideo, STREAMERS, videoUrl, type VideoLook, type VideoRef } from "@/lib/video";
import { readMp4Info } from "@/lib/mp4info";
import { VIDEO } from "@/i18n/video";
import { encodeWav } from "@/lib/wav";
import { PanelResizer, PanelOverlay, PanelRail, useLayout, usePanelDrag, useSlidePanels, ViewMenu } from "./LayoutUI";
import { VOICE } from "@/i18n/voice";
import { activeWorkspace, allWorkspaces, applyWorkspace, pullWorkspaces, saveWorkspace, useWorkspaces, type WorkspaceStudio } from "@/lib/workspace";
import { openSharedWorkspaces } from "@/lib/sharedOpen";
import { dropMenuOwner, runMenu, setMenuOwner } from "@/lib/appMenu";
import { setControlHost } from "@/lib/controlHost";
import { midiStatusNow } from "./MidiControl";
import { MIDI_CTL } from "@/i18n/midiCtl";
import { setPrefsAccount } from "@/lib/prefsAccount";
import { cleanZones, DEFAULT_ZONES, layoutNow, pullLayout, TOOL_ITEMS, TRACK_PARTS, setLayout, togglePanel, TOOL_HIDDEN, type PanelId, type ToolBlock, type ToolbarPlace, type ToolItem, type TrackPart } from "@/lib/layout";
import { HeadMeter, MeterFader } from "./MeterFader";

/** Elders (mixer, inspector) staan alle knoppen er altijd. */
const ALL_PARTS: Partial<Record<TrackPart, boolean>> = { rec: true, monitor: true, solo: true, mute: true };
import type { MixAction, RemoteStrip } from "@/lib/mixLink";
import { closeThisWindow, openProjectWindow, type SharedStudio, type WinFull, type WinTx } from "@/lib/winLink";
import { awayPanels, panelCss, panelLabel, panelLayout, panelOfHeader, soloPanelOf } from "@/lib/panelWindows";
import { applyShallow, FollowerConn, peaksOf, remoteSources, sendEdit, useWindowSync } from "./windowSync";
import { keepStorage } from "@/lib/takeStore";
import { localBackend, serverBackend, type ProjectBackend } from "@/lib/projectStore";
import { diff as songDiff, apply as songApply } from "@/lib/songPatch";
import { clearUnsaved, stashUnsaved, unsavedFor } from "@/lib/saveRescue";
import { fitsEdited, onEditedTake } from "@/lib/editedRegion";
import { engineCatch } from "@/lib/engineOff";
import { engineBounce, engineOffline, enginePlugins, engineFx, engineStatus, engineMasterSources, enginePeakSource, engineTrackSources, ensureEngine, setEngineArrangement, setProjectRate, stemsFor, syncTakes, useEngineEpoch, useLowLatency, useNativePlayback, runningSampleRate, watchEngine, setTrackOrder, trackOrderNow } from "@/lib/nativePlayback";
import { LowLatencyTag, lowLatencyNow } from "./LowLatency";
import { buildSpec, canFreeze, frozenOf, specTakes, takeSegments } from "@/lib/nativeSpec";
import { useLink, setLink, linkTempo, setTempoLive } from "@/lib/link";
import { LINK } from "@/i18n/link";
import { bounceTrack, consolidateRegions, editRegionAudio, FREEZE_TAIL, FREEZE_TRACK, freezeTrack, REGION_FX_TRACK, renderRegionFx, soundParts, STRIP_DEFAULT, type EditKind, type OfflineCtx } from "@/lib/offline";
import { OFFLINE } from "@/i18n/offline";
import { FrozenMark } from "./FrozenMark";
import { compsOf, deleteComp, newComp, renameComp, switchComp, toggleHidden } from "@/lib/comps";
import { rememberProject } from "@/lib/lastProject";
import { engine, stt, hasEngine, type PluginInfo, type EditOp, type ArrangementSpec, type MidiPort, type MidiTake, type MonitorSpec, type PluginStatus, type Recording as EngineRecording } from "@/lib/engine";
import { StudioMenus, toggleStudioWindow, useOpenWindow, type Account } from "./StudioMenus";
import { AutoIcon, EyeIcon, LowLatencyIcon, PatternsIcon, PlusIcon } from "./ToolIcons";
import { useCustomizeMode } from "./useCustomizeMode";
import { setLookKey } from "./LookControls";
import { applyLook, cleanLook, MIX_SECTIONS, type MixSection, type TrackButton } from "@/lib/look";
import { mergeOrder, startOrderDrag } from "@/lib/dragOrder";
import { InlineTuner, tunerMenu } from "./TunerViews";
import { RemoteButton } from "./RemoteButton";
import { setTunerInputs, setTunerTrackChannel } from "@/lib/tunerFeed";
import { WindowChrome } from "./WindowChrome";
import { RegionClip } from "./RegionClip";
import { LaneCanvas, type LaneItem } from "./LaneCanvas";
import { renderStem, saveFile, stemParts } from "@/lib/bounce";
import { cleanExport, resolveRange, sectionSpans, type ExportSettings } from "@/lib/exportPlan";
import { drySong, runExport as runExportJob, type ExportDest, type ExportProgress, type ExportResult } from "@/lib/exportJob";
import { ExportWindow, type ExportInfo } from "./ExportWindow";
import { buildExportOverview } from "./exportOverviewData";
import { EXPORT } from "@/i18n/export";
import { learnProfile, quietestPart } from "@/lib/voiceFx";
import { DrumEditor, type FloatBox } from "./DrumEditor";
import { FxWindow } from "./FxWindow";
import { effectName, MAX_INSERTS, newEffect, newPluginEffect, withVoiceChain, type Effect, type EffectType } from "@/lib/effects";
import { MidiClipView } from "./MidiClip";
import { PianoRoll } from "./PianoRoll";
import { readSmf, writeSmf } from "@/lib/smf";
import { splitByPitch } from "@/lib/noteTools";
import { PR } from "@/i18n/pianoroll";
import { upgradeEqSong } from "@/lib/eqUpgrade";
import { audibleNotes, adoptDrumKind, playsKit, DRUM_KIT, adoptMidiKind, barsFor, midiClipId, noteId, pitchName, DEFAULT_INSTRUMENT, instrumentName, instrumentOf, PRESET_NAMES, SYNTH_PRESETS, type Instrument, type MidiClip, type Note } from "@/lib/midi";
import { addLayer, layered, layerable, layerInstId, layersOf, MAIN, MAX_LAYERS, parseInstId, removeLayer, setLayerInst, setLayerMix, type LayerInstrument } from "@/lib/instLayers";
import { withLane } from "@/lib/midiCc";
import { DrumClipView } from "./DrumClip";
import { defaultKit, draggingPattern, type DrumClip, drumGrooveHits, type DrumKit, PATTERN_DRAG, patternBars, patternFor, splitClip } from "@/lib/drums";
import { clearClipsIn, clearRegionsIn, duplicateClips, duplicateClipsIn, duplicateRegions, duplicateRegionsIn, overlaps, placeClip } from "@/lib/rangeEdit";
import { loadKitSamples, scheduleDrums } from "@/lib/drumPlay";
import { ContextMenu, useContextMenu, type MenuItem } from "./ContextMenu";
import { useTouch } from "./useTouch";
import { groupPlugins, isEffectPlugin, pluginLibrary, checkPlugins, usePluginLibrary } from "@/lib/pluginLibrary";
import { inkOn } from "@/lib/ink";
import { dbToFader, faderToDb } from "@/lib/mixer";
import { fxKey, INST_FX, isActive, paramsOf, parseFx, type Automation, type AutoMode, type AutoPoint } from "@/lib/automation";
import { cueChannel, cueTo, monitorCues, outLabel, outputPairs, trackCue } from "@/lib/cue";
import { channelText, SEARCH_FROM } from "@/lib/channelNames";
import { inputChoices, useSameList } from "./ChannelChoices";
import { CUE, CUE_COLOR } from "@/i18n/cue";
import { forgetPluginParams, isPluginParam, pluginParamsOf, pluginParamsVersion, setPluginParams, setPluginParamValue, subscribePluginParams } from "@/lib/pluginParams";
import { cleanEditMode, closeGaps, shiftAfter, type EditModeSet } from "@/lib/editMode";
import { edgeFor, fadeFor, partnersOf, type Span } from "@/lib/editGroups";
import { healRegions, joinMidiClips, nextTransient as nextHit, spanOf, trimClipTo, trimRegionTo } from "@/lib/joinTrim";
import { captureRange, cleanTyping, lapClip, mpeExpr, mergeRecorded, mergeTarget, pickLap, recordedWithCc, type TypingState } from "@/lib/midiRecord";
import { noteIn } from "@/lib/noteInput";
import { MusicalTyping } from "./MusicalTyping";
import { clipStartTo, cleanNudge, clipEndTo, DEFAULT_FPS, DEFAULT_NUDGE, formatSec, nudgeAt, nudgeClip, nudgeClipContent, nudgeClipEdge, nudgeContent, nudgeEdge, nudgeLabel, nudgeRegion, NUDGE_CHOICES, parseDur, parseLengthEnd, parsePos, sameNudge, spotOffset, spotRegion, spotRegionEnd, type NudgeStep } from "@/lib/nudge";
import { SPOT } from "@/i18n/spot";
import { SpotPanel, type SpotRow } from "./SpotPanel";
import { barAfterFile, growToFit, crossfade, placeWithXfade, keepParts, heardRegions, leftNeighbour, MIN_LENGTH, place, qOfFile, rateOf, Region, regionEnd, regionsOf, regionTime, setElastic, setFades, setGain as regionGain, setPitch, snap, split as splitRegion, takeSeconds, trimEnd as trimRegionEnd, trimStart as trimRegionStart, type RegionTime } from "@/lib/regions";
import { parseSemitones, pitchLabel, STRETCH } from "@/i18n/stretch";
import { QZ } from "@/i18n/quantize";
import { clearMarkers, hasMarkers, minStrength, quantize as quantizeAudio, transientsIn } from "@/lib/audioQuantize";
import { adaptTempos, detectBeats, downbeatsFor, followMarkers, guessMeter, meterSpan } from "@/lib/tempoDetect";
import { clickSpan, COMP_XFADE, compSwipe, litSpans } from "@/lib/compSwipe";
import { COMP_STYLE, COMP_STYLES, compLetter, compNameFor, type CompStyleId, compStyle, cycleTake, laneName, laneOrder, logicLen, logicPos, promoteSpan, takeColor } from "@/lib/compStyle";
import { TD } from "@/i18n/tempoDetect";
import { setTransientView, transientsOf, type Transients } from "@/lib/transients";
import { QuantizeWindow, lastQuantize, type QuantizeSettings } from "./QuantizeWindow";
import { MidiFxWindow } from "./MidiFxWindow";
import { InstrumentLayers } from "./InstrumentLayers";
import { ExpressionMapWindow } from "./ExpressionMapWindow";
import { ScoreEditor } from "./ScoreEditor";
import { SC } from "@/i18n/score";
import { ART } from "@/i18n/articulation";
import { MFX } from "@/i18n/midiFx";
import { bakeMidiFx, hasMidiFx, liveFxSpec } from "@/lib/midiFx";
import { aliasCount, makeAlias, makeUnique, syncAliases } from "@/lib/clipAlias";
import { timeMap, type TimeMap } from "@/lib/tempoMap";
import { transposeClip } from "@/lib/transpose";
import { mouseHolds, mouseMods } from "@/lib/mouseMods";
import { canLayerOn, claimDrop, dragDevice, dragName, dropClaimed, planDrop, showDropHint, type DropHow, type DropTarget } from "@/lib/deviceDrop";
import { DROP, LAYERS } from "@/i18n/layers";
import { cleanSpotView, formatAt, formatSpan, type SpotView } from "@/lib/spotView";
import { autoTrack, razorClear, razorCopy, razorDuplicate, razorMove, razorPaste, razorSplit, type RazorArea, type RazorClip } from "@/lib/razor";
import { RazorLayer, razorOrder } from "./RazorLayer";
import { ScrubLayer } from "./ScrubLayer";
import { ArrangerRuler } from "./ArrangerRuler";
import { PunchBar } from "./PunchBar";
import { MarkerRuler } from "./MarkerRuler";
import { MarkerList } from "./MarkerList";
import { CommandPalette } from "./CommandPalette";
import { isBox, isFolder, withFolders } from "@/lib/folders";
import { FOLDERS, FOLDER_GREY } from "@/i18n/folders";
import { VCA, VCA_BLUE } from "@/i18n/vca";
import { canVcaInto, isVca, vcaChain, vcaOffset, vcaShown } from "@/lib/vca";
import { PALETTE } from "@/i18n/palette";
import { MK } from "@/i18n/markers";
import { SP } from "@/i18n/strips";
import { applyStrip, stripFrom } from "@/lib/stripPreset";
import { deleteStripPreset, saveStripPreset, stripPresets } from "@/lib/presets";
import { addMarker as addMarkerTo, markerByNum, MARKER_PALETTE, nextMarker as markerAfter, numberByPosition, prevMarker as markerBefore, renumber, sortMarkers, type Marker } from "@/lib/markers";
import { cleanPunch, punchRun, punchSegment, quickPieces, QUICK_HANDLE_SEC, unwrapNear, type LoopFrames, type PunchRange } from "@/lib/punch";
import { PUNCH } from "@/i18n/punch";
import { PadTabs } from "./PadTabs";
import { PitchEditor } from "./PitchEditor";
import { AudioEditor, type EditorRow } from "./AudioEditor";
import { AED } from "@/i18n/audioEditor";
import { SpectralEditor } from "./SpectralEditor";
import { SPEC } from "@/i18n/spectral";
import type { SpecArea, SpecMode } from "@/lib/spectral";
import { SttProgress } from "./SttProgress";
import { ModulatorWindow } from "./ModulatorWindow";
import { AnalyzerWindow } from "./AnalyzerWindow";
import { SessionView, type SessionApi } from "./SessionView";
import { LanePart, TrackLane } from "./TrackLane";
import { forwarders, liveSet } from "@/lib/latest";
import { TOMIDI } from "@/i18n/toMidi";
import { CLASSIFY_SR, chordNotes, drumNotes, melodyNotes, toNotes, type RawNote } from "@/lib/audioToMidi";
import { SamplerWindow } from "./SamplerWindow";
import { SMP } from "@/i18n/sampler";
import { addZone, newSampler, slicesFrom } from "@/lib/sampler";
import { araFeature, araInsert, isAraEffect } from "@/lib/ara";
import { ARA } from "@/i18n/ara";
import { ScriptHost } from "./ScriptHost";
import { SCR } from "@/i18n/scripting";
import { requestedPerms, runScript, setUserScripts, userScripts, type ScriptContext, type UserScript } from "@/lib/scripting";
import { SV } from "@/i18n/sessionView";
import { ARRANGEMENT, bakeLaunches, clipFromMidi, clipFromRegion, emptySession, firstFree, nextBar, nextQuant, nowPlaying, quantOf, type Launch, type Session } from "@/lib/sessionView";
import { withModulators } from "@/lib/modulators";
import { STT } from "@/i18n/stt";
import { TRANSCRIPT_ID, transcriptBlocks, transcriptInto, type SttProgress as SttProgressT } from "@/lib/stt";
import type { PMNode } from "@/lib/notes";
import { PE } from "@/i18n/pitchEdit";
import { readPitch, type PitchTrack } from "@/lib/pitchEdit";
import { PADS } from "@/i18n/pads";
import { activePad, copyToPad, createPad, deletePad, duplicatePad, nextPadName, padList, renamePad, SONG, switchPad } from "@/lib/scratchPads";
import { ARR } from "@/i18n/arranger";
import { deleteSection, moveSection, splitSection } from "@/lib/arranger";
import { liveChain, needsRender, REGION_FX_TYPES, regionFxKey } from "@/lib/regionFx";
import { RFX } from "@/i18n/regionFx";
import { scrubNeedsMore, scrubSpan, snippetFrames } from "@/lib/scrub";
import { MOUSE } from "@/i18n/mouse";
import { insertTime, rangeAfterInsert, rangeAfterRemove, removeTime, rippleMarksClose, rippleMarksShift, wholeBars } from "@/lib/timeEdit";
import { keyAtBar, keySegments } from "@/lib/keySnap";
import { detectChordsInWorker } from "@/lib/chordWorker";
import type { DetectSegment } from "@/lib/chordDetect";
import { KEYTOOLS } from "@/i18n/keytools";
import { TEMPO } from "@/i18n/tempo";
import { MeterRuler, meterGrid, TempoRuler } from "./TempoRulers";
import { useHotkeys } from "./Hotkeys";
import { COMMANDS, comboOf, formatCombo, tapBpm, TAP_RESET_MS, type CommandId } from "@/lib/hotkeys";
import { ChallengePanel, KeyPanel, SongPanel } from "./Panels";
import { Browser, browserGoTo } from "./Browser";
import { EditMenu } from "./EditMenu";
import { openCustomize, setCustomizeHost, type CustomizeSection } from "@/lib/customize";
import { CZ } from "@/i18n/customize";
import { NotesPanel } from "./NotesPanel";
import { notesOf } from "@/lib/notes";
import { DEVICE_DRAG, isInstrumentDevice, readDevice, type BrowserDevice } from "@/lib/browserItems";
import { BROWSER } from "@/i18n/browser";
import { NOTES } from "@/i18n/notes";
import { fileAt, SAMPLE_DRAG } from "@/lib/sampleLibrary";
import { PluginPicker } from "./PluginPicker";
import { PluginFoldersHost } from "./PluginFolders";
import { TAKE_DRAG, type ClipRow, type RegionRow } from "./ClipsList";
import { historyRows, jump, newHistory, remember, step as historyStep, type History } from "@/lib/undoHistory";
import { pinFirst, pinOffsets, togglePins } from "@/lib/trackPin";
import { ED } from "@/i18n/edits";
import { UndoHistory } from "./UndoHistory";
import { VersionsWindow } from "./VersionsWindow";
import { VER } from "@/i18n/versions";
import { restoreData } from "@/lib/versions";
import { VX } from "@/i18n/videoExport";
import { RenameMany } from "./RenameMany";
import { PinMark } from "./PinMark";
import { usePinOffsets } from "./usePinOffsets";
import { checkAll, type Constraint } from "@/lib/constraints";
import { DICTS } from "@/i18n/dict";
import { audibleOf, canKey, canSend, isAux, liveSends, MAX_SENDS, routedInserts, sendKey, sendTargetSet, withNewAux, type Send } from "@/lib/sends";
import { SENDS } from "@/i18n/sends";
import { MIDI_IN } from "@/i18n/midiIn";
import { TPL } from "@/i18n/templates";
import { askSaveTemplate } from "./saveTemplate";
import { exportDawprojectNow } from "./DawprojectImport";
import { DAWP } from "@/i18n/dawproject";
import { CAP } from "@/i18n/capture";
import { RadialMenu, openRadial, radialPoint, radialTarget, type RadialWhere } from "./RadialMenu";
import { fileSec } from "@/lib/regions";
import { captureNames, captureRange as captureParts, captureRegion, clipPart, clipUsed, makeClips, suggestName } from "@/lib/capture";
import { addSendMenu, sendMenu, type SendOp, type SendView } from "./sendMenu";
import { ALL_KEYS, keyFromId, keyId } from "@/lib/keys";
import { RackPanel } from "./RackPanel";
import { cleanOpens, cleanRack, moveInsert, rackStrip, type RackState } from "@/lib/rack";
import { usePluginRack } from "@/lib/usePluginRack";
import { RACK, CHAIN, MISSING } from "@/i18n/rack";
import { isMissing, localPath, missingLabel, replacements, setKnownPlugins } from "@/lib/missingPlugins";
import { chainItems, loadChain, type ChainHost } from "./chainActions";
import { chainList } from "@/lib/presets";
import { parseNote, transposeChord } from "@/lib/theory";

// Standaardkleuren per plek; geel en oranje niet meer vooraan (Jasper, 3-12-2026: "lelijk").
/** Seconden als m:ss.s. */
const MARKER_COLORS = ["#8fb4ff", "#4fd3b5", "#b58ae8", "#e0629a", "#a8c94f", "#6f8796"];
const ROLE_COLOR: Record<number, string> = { 1: "var(--root)", 3: "var(--third)", 5: "var(--fifth)", 7: "#b79cff" };


/** De kleur van een groep (aux), zoals de groene aux-sporen in Pro Tools. */
const GROUP_GREEN = "#3fb468";
/** Minimale hoogte van de knoppenbalk boven de spoorkoppen (px). */
const HDTOOLS_H = 36;

function keyName(k: Key, s: StudioDict) {
  return `${k.tonic} ${k.mode === "major" ? s.major : s.minor}`;
}


type Armed = { id: string; channel: number; stereo: boolean };

export interface ChallengeInfo {
  title: string;
  brief: string;
  constraints: Constraint[];
}

/** Welk project de motor speelt, zodat een herladen scherm het afspelen kan overnemen (per venster). */
const NATIVE_RUN = "ohmydaw-native-run";
/** Commando's die een extra venster aan het hoofdvenster vraagt (motor, opslag, undo; docs/vensters.md). */
const FORWARDED: CommandId[] = ["play", "stop", "toStart", "record", "undo", "redo", "bounce", "importAudio", "importVideo", "freezeTrack", "bounceInPlace", "lowLatency"];
function rememberNativeRun(r: { song: string; from: number; looping: boolean }) {
  try {
    sessionStorage.setItem(NATIVE_RUN, JSON.stringify(r));
  } catch {}
}
function recallNativeRun(): { song: string; from: number; looping: boolean } | null {
  try {
    return JSON.parse(sessionStorage.getItem(NATIVE_RUN) ?? "null");
  } catch {
    return null;
  }
}
function forgetNativeRun() {
  try {
    sessionStorage.removeItem(NATIVE_RUN);
  } catch {}
}


/** Instrument-plug-ins in de instrumentkeuze (stap 3 van docs/midi.md, nog niet in de motor). */
const INSTRUMENT_PLUGINS = true;

/** Een drum- of MIDI-blok: dezelfde bediening op de tijdlijn. */
type AnyClip = DrumClip | MidiClip;
/** Een spoor met blokken: elk gewoon spoor (regions, MIDI-blokken en patroonblokken naast elkaar). */
const isClipTrack = (t: TrackSpec | undefined) => !!t && !isBox(t);
/** Een gewoon spoor (geen groep). */
const hasRegions = (t: TrackSpec | undefined) => !!t && !isBox(t);
/** Een patroonblok (drums) of een MIDI-blok. */
const isDrumClip = (c: AnyClip): c is DrumClip => "patternId" in c;
/** Alle blokken van een spoor, patroonblokken en MIDI-blokken samen: één baan, dezelfde bediening. */
function clipsIn(d: SongData, tid: string): AnyClip[] {
  return [...(d.drumClips?.[tid] ?? []), ...(d.midiClips?.[tid] ?? [])].sort((a, b) => a.start - b.start);
}
function putClips(d: SongData, tid: string, list: AnyClip[]) {
  const drums = list.filter(isDrumClip);
  const midi = list.filter((c) => !isDrumClip(c)) as MidiClip[];
  if (drums.length || d.drumClips?.[tid]) d.drumClips = { ...(d.drumClips ?? {}), [tid]: drums };
  if (midi.length || d.midiClips?.[tid]) d.midiClips = { ...(d.midiClips ?? {}), [tid]: midi };
}

/** In de Customize-stand staat elk onderdeel van de spoorkop erin (wat uit staat gedimd). */
const CZ_ALL_PARTS = Object.fromEntries(TRACK_PARTS.map((k) => [k, true])) as Record<TrackPart, boolean>;

/** Blokken met eigen onderdelen (data-tbi) die elk apart aan en uit gaan; het blok zelf heeft dan geen aan/uit. */
const CZ_SUBS = new Set<ToolBlock>(["views", "grid", "tempo", "transport"]);

export function EditWindow({ song, takes: initialTakes, lang, challenge, account, local = false, backend, follower = null, followInit }: { song: Song; takes: Take[]; lang: Lang; challenge: ChallengeInfo | null; account: Account | null; local?: boolean; backend?: ProjectBackend; /** Een extra venster (docs/vensters.md): het hoofdvenster is de baas. */ follower?: FollowerConn | null; followInit?: WinFull }) {
  const s = STUDIO[lang];
  /** Waar dit project staat: op de server bij je account, of alleen op deze computer. */
  const store = backend ?? (local ? localBackend : serverBackend);
  // Een project waar al iets voorbij het eind staat, groeit bij openen meteen mee.
  const [data, setData] = useState<SongData>(() => {
    const d = structuredClone(song.data) as SongData;
    growToFit(d, initialTakes);
    // MIDI-sporen van 0.39.0 worden een gewoon spoor met een instrument (één soort spoor, zoals in REAPER).
    adoptMidiKind(d);
    // Drumsporen van voor 0.55.0 worden een gewoon spoor met de drumkit als instrument.
    adoptDrumKind(d);
    // De EQ met vijf knoppen van voor 0.176.0 wordt de EQ met acht banden (klinkt hetzelfde, eqUpgrade.ts).
    upgradeEqSong(d);
    // Groepen van voor de groene aux krijgen die kleur alsnog (een eigen kleur blijft).
    for (const t of d.tracks ?? []) if (t.kind === "group" && !t.color) t.color = GROUP_GREEN;
    // Net herladen of gesloten voordat de laatste wijziging was opgeslagen: die weer erop (saveRescue.ts).
    const r = unsavedFor(song.id);
    if (r?.ops.length) {
      try {
        return songApply(structuredClone(d), r.ops);
      } catch {}
    }
    return d;
  });
  /** Alle takes van het project, ook weggegooide (die blijven tot opruimen, voor Ctrl+Z). */
  const [allTakes, setTakes] = useState<Take[]>(initialTakes);
  const takes = useMemo(() => {
    const gone = new Set(data.removedTakes ?? []);
    const named = data.clipNames;
    const list = gone.size ? allTakes.filter((t) => !gone.has(t.id)) : allTakes;
    // Hernoemd in de Clips-lijst: die naam overal (regions, takebanen, export).
    return named ? list.map((t) => (named[t.id] ? { ...t, name: named[t.id] } : t)) : list;
  }, [allTakes, data.removedTakes, data.clipNames]);
  const [title, setTitle] = useState(() => unsavedFor(song.id)?.title ?? song.title);
  /** Het tempo op maat 0 (wisselingen staan in de tempokaart). */
  const bpm = data.bpm ?? 92;
  /**
   * Ableton Link (docs/link.md): zolang Link aan staat speelt het stuk in het tempo van de
   * sessie, zonder tempowisselingen (de maatsoorten blijven). Het project zelf verandert niet.
   */
  const link = useLink();
  const linkBpm = link.on && link.bpm > 0 ? link.bpm : null;
  const linked = (d: SongData): SongData => (linkBpm ? { ...d, bpm: linkBpm, tempos: undefined } : d);
  /** De tempo- en maatsoortkaart (src/lib/tempoMap.ts): waar een maat in seconden valt. */
  const tmap = useMemo(() => timeMap(linkBpm ? { bpm: linkBpm, meters: data.meters } : { bpm: data.bpm, tempos: data.tempos, meters: data.meters }), [data.bpm, data.tempos, data.meters, linkBpm]);
  // De timecode van het project (src/lib/timecode.ts): framerate, drop frame, starttimecode, sync-offset van het beeld.
  const ptc = useMemo(() => projectTc(data.timecode, data.video), [data.timecode, data.video]);
  /** Hoe regions in de tijd liggen: kaart plus tape-stand (zie regions.ts). */
  const rtime = useMemo(() => regionTime({ bpm: linkBpm ?? data.bpm, tempos: linkBpm ? undefined : data.tempos, meters: data.meters, tape: data.tape } as SongData, takes), [data.bpm, data.tempos, data.meters, data.tape, takes, linkBpm]);
  /** In een callback met de nieuwste stand van het stuk. */
  const rtimeOf = (d: SongData) => regionTime(d, takesRef.current);
  const bars = useMemo(() => flatBars(data), [data]);
  const total = Math.max(1, totalBars(data));
  const tracks = tracksOf(data);
  const firstTrackId = tracks[0].id;
  const [settings] = useAudioSettings();
  // De motor volgt de samplerate van dit project (ensureEngine).
  useEffect(() => {
    setProjectRate(data.sampleRate);
    return () => setProjectRate(null);
  }, [data.sampleRate]);

  // ---------------------------------------------------------------- opslaan
  // Net als de werkplek: geen opslaan-knop. Elke wijziging wordt na een korte
  // pauze bewaard, op de server of op deze computer.
  // Kwam er een wijziging terug uit saveRescue, dan is er meteen iets op te slaan.
  const [pending, setPending] = useState(() => !!unsavedFor(song.id));
  // Opslaan met alleen de wijziging: de server-kant moet weten wat er nu staat.
  useState(() => !follower && store.opened?.(song));
  const [, setSavedAt] = useState(() => new Date(song.updatedAt));
  // Herladen voor een nieuwe versie wacht hierop (src/components/NewVersion.tsx).
  useEffect(() => {
    window.__makemusicSaving = pending;
    return () => {
      window.__makemusicSaving = false;
    };
  }, [pending]);
  const dirty = useRef(pending);
  /** Hoeveel opslagen er onderweg zijn; "bezig" gaat pas uit bij nul. */
  const inflight = useRef(0);
  /** Wat het laatst is opgeslagen (voor saveRescue bij sluiten). */
  const savedRef = useRef(data);
  // Een wijziging uit saveRescue is gelezen (zie `data`); de opslag hieronder gaat vanzelf.
  useEffect(() => clearUnsaved(song.id), [song.id]);
  // Ongedaan maken: de stand van voor elke wijziging. Wijzigingen kort achter
  // elkaar (een fader slepen, een rij akkoorden typen) zijn samen één stap.
  const dataRef = useRef(data);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  const history = useRef<History>(newHistory());
  /** Een wijziging, als één stap voor ongedaan maken; `label` is de naam in Undo History (anders afgeleid). */
  /** Extra venster: de stand waarop de volgende bewerking gaat, tot het hoofdvenster hem terugstuurt. */
  const predicted = useRef<SongData | null>(null);
  function update(fn: (draft: SongData) => void, label?: string) {
    if (follower) {
      const base = predicted.current ?? dataRef.current;
      const next = structuredClone(base) as SongData;
      fn(next);
      syncAliases(base, next);
      growToFit(next, takesRef.current);
      predicted.current = next;
      sendEdit(follower, base, next, label);
      return;
    }
    remember(history.current, dataRef.current, label);
    dirty.current = true;
    setPending(true);
    setData((prev) => {
      const next = structuredClone(prev) as SongData;
      fn(next);
      // Clip aliases: wat in een gekoppeld blok veranderde komt in al zijn aliassen (clipAlias.ts).
      syncAliases(prev, next);
      // Komt er iets voorbij het eind, dan wordt het stuk langer (afspelen, motor en export volgen).
      growToFit(next, takesRef.current);
      return next;
    });
  }
  function travel(back: boolean) {
    // De undo van alle vensters staat in het hoofdvenster.
    if (follower) return follower.call(back ? "undo" : "redo");
    const to = historyStep(history.current, dataRef.current, back);
    if (!to) return;
    dirty.current = true;
    setPending(true);
    setData(to);
  }
  /** Undo History: naar na stap `i` (0 = zoals geopend), vooruit of terug, in één keer. */
  function travelTo(i: number) {
    if (follower) return follower.call("travelTo", i);
    const to = jump(history.current, dataRef.current, i);
    if (!to) return;
    dirty.current = true;
    setPending(true);
    setData(to);
  }

  /** Akkoorden zetten vanaf een maat, geteld over alle delen heen. */
  function setChords(from: number, chords: string[]) {
    update((d) => {
      let i = 0;
      for (const section of d.sections) {
        for (const bar of section.bars) {
          const k = i - from;
          if (k >= 0 && k < chords.length) {
            bar.chord = chords[k];
            delete bar.beats;
          }
          i++;
        }
      }
    });
  }
  // Herladen of sluiten binnen de wachttijd van opslaan: meteen versturen (keepalive),
  // anders was de laatste wijziging weg.
  const titleRef = useRef(title);
  useEffect(() => {
    titleRef.current = title;
  }, [title]);
  // De studiostand gaat pas na 400 ms in het project (zie "studiostand bewaren"); herladen daarvoor neemt hem toch mee.
  const studioPending = useRef<((prev: SongData) => SongData) | null>(null);
  useEffect(() => {
    const flush = () => {
      const pend = studioPending.current;
      if (follower || (!pend && !dirty.current && !window.__makemusicSaving)) return;
      const data = pend ? pend(dataRef.current) : dataRef.current;
      const t = titleRef.current.trim() || s.untitled;
      stashUnsaved({ id: song.id, ops: songDiff(savedRef.current, data), title: t });
      store.flush?.(song.id, song.challengeId, t, data);
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [store, song.id, song.challengeId, s.untitled]);
  // Mislukt opslaan (geen verbinding, server even weg) wordt herhaald en staat
  // in de statusbalk; het blijft nooit stil hangen.
  const [saveFailed, setSaveFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!dirty.current || follower) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      inflight.current++;
      void store
        .save(song.id, song.challengeId, title.trim() || s.untitled, data)
        .then(() => {
          inflight.current--;
          savedRef.current = data;
          // Kwam er tijdens het opslaan nog iets bij, dan blijft het "bezig" (herladen wacht erop).
          if (!dirty.current && inflight.current === 0) setPending(false);
          setSaveFailed(false);
          setSavedAt(new Date());
        })
        .catch(() => {
          inflight.current--;
          dirty.current = true;
          setSaveFailed(true);
          window.setTimeout(() => setRetry((n) => n + 1), 3000);
        });
    }, 700);
    return () => clearTimeout(timer);
  }, [data, title, song.id, song.challengeId, s.untitled, store, retry]);

  /**
   * De regions van een spoor wijzigen. Heeft het spoor ze nog niet (een ouder
   * stuk met alleen een keuze per maat), dan worden ze eerst daaruit gemaakt.
   */
  function editRegions(trackId: string, fn: (list: Region[], d: SongData) => Region[], extra: Take[] = [], label?: string) {
    update((d) => {
      const first = tracksOf(d)[0].id;
      const list = regionsOf(d, [...takesRef.current, ...extra], trackId, first);
      d.regions = { ...(d.regions ?? {}), [trackId]: fn(list.map((r) => ({ ...r })), d) };
    }, label);
  }

  /** De patroonblokken van een drumspoor wijzigen. */
  function editClips(trackId: string, fn: (list: DrumClip[]) => DrumClip[]) {
    update((d) => void (d.drumClips = { ...(d.drumClips ?? {}), [trackId]: fn([...(d.drumClips?.[trackId] ?? [])]) }));
  }
  /** De blokken van een drum- of MIDI-spoor (zelfde bediening: knippen, dupliceren, wissen). */
  function editAnyClips(trackId: string, fn: (list: AnyClip[]) => AnyClip[], label?: string) {
    update((d) => putClips(d, trackId, fn([...clipsIn(d, trackId)])), label);
  }
  function editMidiClip(trackId: string, id: string, fn: (c: MidiClip) => MidiClip) {
    update((d) => void (d.midiClips = { ...(d.midiClips ?? {}), [trackId]: (d.midiClips?.[trackId] ?? []).map((c) => (c.id === id ? fn(c) : c)) }));
  }
  /** De kit van een drumspoor wijzigen; blokken van een weggegooid patroon gaan mee. */
  function editKit(trackId: string, fn: (kit: DrumKit) => DrumKit) {
    update((d) => {
      d.tracks = tracksOf(d).map((t) => (t.id === trackId && t.drums ? { ...t, drums: fn(t.drums) } : t));
      const kit = tracksOf(d).find((t) => t.id === trackId)?.drums;
      if (kit && d.drumClips?.[trackId]) {
        d.drumClips = { ...d.drumClips, [trackId]: d.drumClips[trackId].filter((c) => kit.patterns.some((p) => p.id === c.patternId)) };
      }
    });
  }

  function updateTrack(id: string, fn: (track: TrackSpec) => void, label?: string) {
    update((d) => {
      d.tracks = tracksOf(d).map((track) => {
        if (track.id !== id) return track;
        const copy = { ...track };
        fn(copy);
        return copy;
      });
    }, label);
  }

  const takesRef = useRef(takes);
  useEffect(() => {
    takesRef.current = takes;
  }, [takes]);
  async function refreshTakes() {
    setTakes(await store.listTakes(song.id));
  }

  // ---------------------------------------------------------------- weergave
  // Alles hieronder begint zoals het in het project bewaard is (SongData.studio).
  // De studiostand waarmee het venster opent: met wat saveRescue na een snelle herlaad terugzette (zie `data`).
  const [saved0] = useState(() => data.studio ?? {});
  const [barW, setBarW] = useState(saved0.zoom ?? 72);
  const [cursor, setCursor] = useState(saved0.cursor ?? 0); // in maten, vanaf nul
  /** De cursor voor wie hem buiten een render nodig heeft (het anker van de zoom). */
  const cursorRef = useRef(cursor);
  /** Het tempo waar de cursor staat (in een ramp: op dat moment), afgerond op honderdsten. */
  const cursorBpm = Math.round(tmap.bpmAt(cursor) * 100) / 100;
  useEffect(() => {
    cursorRef.current = cursor;
  }, [cursor]);
  const [sel, setSel] = useState<{ from: number; to: number } | null>(
    saved0.sel !== undefined ? saved0.sel : data.loop ? { from: data.loop.from, to: data.loop.to + 1 } : null,
  );
  const selNow = sel;
  const [selected, setSelected] = useState(saved0.selected && tracks.some((t) => t.id === saved0.selected) ? saved0.selected : firstTrackId);
  // Click en de M van het clickspoor zijn één schakelaar: Click uit is het spoor gedempt.
  // De indeling hoort bij jou, niet bij het project (src/lib/layout.ts).
  const layoutSaved = useLayout();
  /** De spoorkleuren van deze stijl (trackColors.ts): in het project blijft de basiskleur staan. */
  const pal = paletteOf(layoutSaved.look);
  // Tijdens het verslepen van een paneel: de voorlopige indeling, zodat de rest al opzij schuift.
  /** De plug-in-kiezer: voor een insert (effect) of het instrument van een spoor. */
  const [pluginPick, setPluginPick] = useState<{ mode: "effect" | "instrument"; strip: string; layer?: string } | null>(null);
  /** Verborgen sporen even tonen (H), zoals in Pro Tools; niet bewaard. */
  const [revealHidden, setRevealHidden] = useState(false);
  /** Verborgen vaste sporen (Click, Master), bewaard in de studiostand. */
  const [hiddenLanes, setHiddenLanes] = useState<string[]>(saved0.hiddenLanes ?? []);
  /** Vastgezette sporen (Track Pin): bovenaan, of links in staand bewerken en de mixer (trackPin.ts). */
  const [pinned, setPinned] = useState<string[]>(saved0.pinned ?? []);
  const laneHidden = (id: "__click" | "__master" | "__video") => hiddenLanes.includes(id);
  const toggleLane = (id: "__click" | "__master" | "__video") => setHiddenLanes((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  /** De melding over ontbrekende audio weggeklikt (tot het project opnieuw opent). */
  const [missingDismissed, setMissingDismissed] = useState(false);
  const panelDrag = usePanelDrag(s);
  /** Een paneel in een eigen venster (panelWindows.ts): dit venster is dat paneel, of (hoofdvenster) welke panelen los staan. */
  const soloPanel = soloPanelOf(follower?.win);
  const [away, setAway] = useState<PanelId[]>([]);
  /** Open Mix-vensters (`mix-2` ...): de knop Mix brengt dan dat venster naar voren in plaats van hier te wisselen. */
  const [mixWins, setMixWins] = useState<string[]>([]);
  const mixWinsRef = useRef(mixWins);
  mixWinsRef.current = mixWins;
  const layout = soloPanel ? panelLayout(panelDrag.preview ?? layoutSaved, soloPanel) : (panelDrag.preview ?? layoutSaved);
  useSlidePanels(`${layout.left.join()}|${layout.right.join()}`);
  const layoutRef = useRef(layout);
  useEffect(() => {
    layoutRef.current = layout;
  });
  const shownPanel = (p: PanelId) => layout.left.includes(p) || layout.right.includes(p);
  const inspector = shownPanel("inspector");
  // De Customize-stand (src/lib/customize.ts): de echte spoorkoppen tonen dan elk onderdeel, wat uit staat gedimd
  // (`czPart`), en een klik zet het aan of uit (`czPick` hieronder). Ook de vakken van de mixerstroken.
  const czMode = useCustomizeMode();
  const partsSaved = layout.parts;
  const parts = czMode ? CZ_ALL_PARTS : partsSaved;
  /** Een onderdeel van de spoorkop in de Customize-stand: aanklikbaar, gedimd als het uit staat. */
  const czPart = (k: TrackPart, node: React.ReactNode) =>
    czMode && node ? <span className="czp" data-thp={k} data-off={partsSaved[k] ? undefined : true}>{node}</span> : node;
  /** Meer sporen tegelijk: Shift-klik voor een reeks, Ctrl/Cmd-klik om er een bij te doen of weg te halen. */
  const [selTracks, setSelTracks] = useState<ReadonlySet<string>>(new Set());

  /** Links van buiten naar binnen (0, 1, ...), dan de tijdlijn (50), dan rechts (60, ...). */
  const panelOrder = (p: PanelId) => (layout.left.includes(p) ? layout.left.indexOf(p) : 60 + layout.right.indexOf(p));
  const panelAt = (p: PanelId) => (layout.left.includes(p) ? "at-left" : "at-right");
  // Met een account: de indeling van de server, als die nieuwer is.
  useEffect(() => {
    if (!follower) setPrefsAccount(!!account);
    if (account) {
      void pullLayout();
      void pullWorkspaces();
    }
  }, [account]);
  /** Het kleurenpalet voor een spoor, bij de muis. */
  const [colorPick, setColorPick] = useState<{ id: string; x: number; y: number } | null>(null);
  /** Net dichtgegaan door een klik op hetzelfde vakje: die klik opent hem niet opnieuw. */
  const colorClosed = useRef<{ id: string; t: number } | null>(null);
  const openColorPick = (id: string, e: React.MouseEvent) => {
    const c = colorClosed.current;
    colorClosed.current = null;
    if (c && c.id === id && performance.now() - c.t < 800) return;
    // Onder het vakje, niet eroverheen: dan kun je er nog eens op klikken om hem te sluiten.
    const r = (e.currentTarget as Element).getBoundingClientRect();
    setColorPick({ id, x: r.left, y: r.bottom + 4 });
  };
  const [click, setClick] = useState((saved0.click ?? true) && !saved0.mute?.__click);
  const [countIn, setCountIn] = useState(saved0.countIn ?? false);
  const [clickAccent, setClickAccent] = useState(saved0.clickAccent ?? true);
  const [clickRecOnly, setClickRecOnly] = useState(saved0.clickRecOnly ?? false);
  const [countInBars, setCountInBars] = useState(saved0.countInBars ?? 1);
  const [countInRecOnly, setCountInRecOnly] = useState(saved0.countInRecOnly ?? false);
  const [playFrom, setPlayFrom] = useState<"cursor" | "continue">(saved0.playFrom ?? "cursor");
  const [clickWhilePlaying, setClickWhilePlaying] = useState<"jump" | "cursor">(saved0.clickWhilePlaying ?? "cursor");
  /** De cursor is tijdens het afspelen verzet: stoppen laat hem dan staan. */
  const cursorMoved = useRef(false);
  const [follow, setFollow] = useState(saved0.follow ?? true);
  const followRef = useRef(follow);
  useEffect(() => {
    followRef.current = follow;
  }, [follow]);
  const [autoArm, setAutoArm] = useState(saved0.autoArm ?? true);
  /** Scherp volgt de selectie: klik een spoor en het staat klaar om op te nemen (Voice-over: aan). */
  const [armFollows, setArmFollows] = useState(saved0.armFollows ?? false);
  // Audio kwantiseren (docs/quantize.md): streepjes bij de aanslagen (bij het project bewaard).
  const [showTransients, setShowTransients] = useState(saved0.transients ?? false);
  useEffect(() => setTransientView(showTransients), [showTransients]);
  /** Maten die al meespelen (en opgenomen worden, verborgen) voor het begin van de opname. */
  // Pre-roll in seconden, zoals in de meeste DAW's (oude projecten hadden hem in maten).
  const [preRollSec, setPreRollSec] = useState(saved0.preRollSec ?? (saved0.preRoll ? Math.round(saved0.preRoll * (240 / (song.data.bpm ?? 92)) * 10) / 10 : 0));
  /** De pre-roll in maten op het huidige tempo, voor het rekenwerk van het opnemen. */
  /** Hoeveel maten de pre-roll voor maat `at` begint (het tempo daar). */
  const preRollBars = (at: number, sec = preRollSec) => Math.max(0, at - tmap.barAfter(at, -sec));
  /** Opnemen op beeld: drie piepjes voor het opnamepunt (de pre-roll is dan minstens zo lang). */
  const [beeps, setBeeps] = useState(saved0.beeps ?? false);
  /** Het videovenster: zwevend, in het zijpaneel of dicht. */
  const [videoWin, setVideoWin] = useState<"float" | "dock" | "off">(saved0.videoWin ?? "float");
  // Hoe het beeld getoond wordt (timecode, veilige zones, masker, streamers) en of Video settings open staat.
  const [videoLook, setVideoLook] = useState<VideoLook>(() => cleanVideoLook(saved0.videoLook));
  const [vsOpen, setVsOpen] = useState(false);
  // Het opnamepunt (seconden) als cue voor de streamer; gezet bij elke start van de motor.
  const recCue = useRef<number | null>(null);
  /**
   * Count In of pre-roll, nooit allebei (Jasper, 2-12-2026: "anders is het dubbelop"):
   * Count In telt af met alleen de klik, pre-roll speelt het stuk ervoor al af en neemt het
   * verborgen op. Het een aanzetten zet het ander uit.
   */
  function toggleCountIn() {
    setCountIn((v) => !v);
  }
  /** De laatst gekozen pre-roll, zodat aanzetten in het menu die lengte terugzet. */
  const lastPreRoll = useRef(preRollSec || 1);
  /** Opnemen als nieuwe take (de oude blijven in de takebanen) of over wat er lag heen. */
  const [recMode, setRecMode] = useState<"takes" | "replace">(saved0.recMode ?? "takes");
  const recModeRef = useRef(recMode);
  // Punch in/out (docs/punch.md): een vast bereik op de liniaal, auto-punch, quick punch tijdens afspelen en post-roll.
  const [punch, setPunch] = useState<PunchRange | null>(cleanPunch(saved0.punch));
  const [autoPunch, setAutoPunch] = useState(!!saved0.autoPunch);
  const [quickPunch, setQuickPunch] = useState(!!saved0.quickPunch);
  const [autoInput, setAutoInput] = useState(!!saved0.autoInput);
  const [postRollSec, setPostRollSec] = useState(saved0.postRollSec ?? 0);
  /** Quick punch: de opname die loopt zolang er gespeeld wordt, en wanneer opnemen aan en uit ging. */
  const quickRec = useRef<{ path: string; union: number[]; armed: Armed[]; sr: number; map: TimeMap; toggles: number[]; loop?: LoopFrames | null } | null>(null);
  /** Automatische crossfade bij overlap, en de soort voor Mod+F (regions stap 2). */
  const [autoXfade, setAutoXfade] = useState(!!saved0.autoXfade);
  const [xfadeKind, setXfadeKind] = useState<"power" | "gain">(saved0.xfadeKind ?? "power");
  /** Clip gain-lijn bewerken (commando clipGain): punten zetten en slepen op elke region. */
  const [gainEdit, setGainEdit] = useState<boolean>(saved0.gainEdit ?? false);
  /** Hoe ver een nudge-toets verschuift (regions stap 4). */
  const [nudge, setNudge] = useState<NudgeStep>(() => cleanNudge(saved0.nudge));
  const [spotView, setSpotView] = useState<SpotView>(() => cleanSpotView(saved0.spotView));
  /** Bewerkstand (regions stap 5): Slip of Shuffle (ripple, dit spoor of alle sporen) en het relatieve raster. */
  const [editMode, setEditMode] = useState<EditModeSet>(() => cleanEditMode(saved0.editMode));
  /** MIDI opnemen over een blok dat er al ligt: samenvoegen of (zonder) vervangen (piano roll stap 5). */
  const [midiRecMode, setMidiRecMode] = useState<"merge" | "takes" | undefined>(saved0.midiRecMode === "merge" || saved0.midiRecMode === "takes" ? saved0.midiRecMode : undefined);
  /** Het computertoetsenbord als keyboard: aan of uit, en octaaf en aanslag (per computer). */
  const [typingOn, setTypingOn] = useState(false);
  const [typing, setTypingState] = useState<TypingState>(() => {
    try {
      return cleanTyping(JSON.parse(localStorage.getItem("ohmydaw-typing") ?? "null"));
    } catch {
      return cleanTyping(null);
    }
  });
  const setTyping = (t: TypingState) => {
    setTypingState(t);
    try {
      localStorage.setItem("ohmydaw-typing", JSON.stringify(t));
    } catch {}
  };
  /** Wat de piano roll laat zien (zoom, raster, kleur, vouwen, spoken). */
  const [rollView, setRollView] = useState<RollView>(saved0.rollView ?? {});
  useEffect(() => {
    recModeRef.current = recMode;
  }, [recMode]);
  /** Waar de playhead nu is, in maten; om na stoppen door te kunnen gaan. */
  const lastPos = useRef<number | null>(null);
  const ctx = useContextMenu();
  // De export: vier doelen, elk met zijn laatste instellingen (exportPlan.ts); zonder eigen keuze
  // die van de workspace (Voice-over: Master op Podcast -16).
  const [exportSet, setExportSet] = useState<ExportSettings>(() => cleanExport(saved0.export, activeWorkspace().loudness ?? null));
  // Een andere workspace kiezen zet ook het doel van de export (Voice-over: Master op -16 LUFS).
  const wsActive = useWorkspaces().active;
  const [wsSeen, setWsSeen] = useState(wsActive);
  if (wsSeen !== wsActive) {
    setWsSeen(wsActive);
    const loud = activeWorkspace().loudness ?? null;
    setExportSet((x) => (loud ? { ...x, target: "master", per: { ...x.per, master: { ...x.per.master, loudness: { ...loud } } } } : x.target === "master" ? { ...x, target: "mix" } : x));
  }
  const [showExport, setShowExport] = useState(false);
  const [exportBusy, setExportBusy] = useState<ExportProgress | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  const exporting = !!exportBusy;

  const [loop, setLoop] = useState(saved0.loop ?? !!data.loop);
  /** De lus in de liniaal (cycle), los van de selectie. */
  const [loopRange, setLoopRange] = useState<{ from: number; to: number } | null>(saved0.loopRange ?? null);
  const [loopDrag, setLoopDrag] = useState<{ start: number; to: number; moved: boolean } | null>(null);
  /** Welke linialen te zien zijn. */
  // Zonder eigen keuze: Bars|Beats bovenaan en de tijd onderaan (de standaard-workspace).
  const [rulers, setRulers] = useState({ bars: true, minsec: true, tc: false, key: false, chords: false, markers: false, tempo: false, meter: false, arranger: false, ...(saved0.rulers ?? {}) });
  /** Het raster in maten: 1, een kwart, een achtste, of uit (0). */
  const GRIDS = [1, 0.25, 0.125, 0];
  /** Het raster van voor rechtsklik-uit, om terug te zetten. */
  const lastGrid = useRef(1);
  const [grid, setGrid] = useState<number>(saved0.grid ?? 1);
  // Het raster zoals snappen het wil: in maten, of negatief op beelden van het project (`FRAME_GRID`, TimeMap.snap).
  const gridSnap = grid === FRAME_GRID ? -ptc.fps : grid;
  const [selRegion, setSelRegion] = useState<{ trackId: string; id: string } | null>(null);
  // De akkoorden zijn een liniaal, geen geluid: geen begeleiding bij afspelen (Jasper, 30-11-2026).
  const chordGuide = false;
  const [mute, setMute] = useState<Record<string, boolean>>(() => {
    const m = { ...(saved0.mute ?? {}) };
    delete m.__click; // dat is Click zelf geworden
    return m;
  });
  const [solo, setSolo] = useState<Record<string, boolean>>(saved0.solo ?? {});
  const [playing, setPlaying] = useState(false);
  /** Edit of Mix, zoals de twee hoofdvensters van Pro Tools. Cmd/Ctrl + = wisselt. */
  const [view, setView] = useState<"edit" | "mix" | "session">(saved0.view === "session" && follower ? "edit" : (saved0.view ?? "edit"));
  /** Waar Session (Tab in de Ableton-set) naar teruggaat. */
  const viewBack = useRef<"edit" | "mix">("edit");
  if (view !== "session") viewBack.current = view;
  /** Wat een workspace aan het open project doet: linialen, raster, Click. */
  const applyWsStudio = (w: WorkspaceStudio) => {
    setRulers((r) => ({ ...r, ...w.rulers }));
    if (w.grid === 0) {
      if (grid) lastGrid.current = grid;
      setGrid(0);
    } else setGrid(w.grid);
    setClick(w.click);
    // Click en de masterbaan verborgen of zichtbaar zoals de workspace zegt (de mixer houdt de master).
    const lane = (l: string[], id: string, hide: boolean) => (hide ? (l.includes(id) ? l : [...l, id]) : l.filter((x) => x !== id));
    setHiddenLanes((l) => lane(lane(l, "__click", w.hideClick), "__master", !!w.hideMaster));
    setArmFollows(!!w.armFollows);
    if (w.video) setVideoWin(w.video);
  };
  /** De huidige stand, om als eigen workspace te bewaren. */
  const wsStudioNow = (): WorkspaceStudio => ({ rulers, grid, click, hideClick: hiddenLanes.includes("__click"), hideMaster: hiddenLanes.includes("__master"), armFollows, ...(videoWin !== "off" ? { video: videoWin } : {}) });
  // Een nieuw project (nog nooit iets bewaard in de studio) begint zoals de gekozen workspace:
  // in een effect, zodat de eerste tekening gelijk is aan die van de server.
  useEffect(() => {
    if (song.data.studio) return;
    /* eslint-disable react-hooks/set-state-in-effect -- eenmalig, na de eerste tekening */
    const w = activeWorkspace();
    applyWsStudio(w.studio);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Zoomen met Ctrl of Cmd en het scrollwiel (of knijpen op een trackpad), rond
  // de plek onder de muis, zoals in elke DAW. Een gewone listener, want React
  // kan wheel niet tegenhouden en dan zoomt de browser de hele pagina.
  const editRef = useRef<HTMLDivElement>(null);
  const zoomAnchor = useRef<{ bar: number; x: number } | null>(null);
  /** Hoe breed de tijdlijn in beeld is, zodat het raster altijd tot de rechterrand doorloopt. */
  const [viewW, setViewW] = useState(0);
  useEffect(() => {
    const el = editRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const hd = parseFloat(getComputedStyle(el).getPropertyValue("--hd")) || 330;
      setViewW(Math.max(0, el.clientWidth - hd));
    });
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        // Boven de clips scrolt het wiel door de tijd, boven de sporenkoppen door de
        // sporen (zoals in Logic en Pro Tools). Een zijwaartse veeg op een trackpad
        // en Shift (de browser maakt daar zelf horizontaal van) blijven zoals ze zijn.
        const t = e.target as Element | null;
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !t?.closest(".tl")) return;
        e.preventDefault();
        const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
        el.scrollLeft += px;
        return;
      }
      e.preventDefault();
      const box = el.getBoundingClientRect();
      // Waar de tijdlijn begint: na de spoorkoppen, of meteen als die rechts staan.
      const hd = parseFloat(getComputedStyle(el).getPropertyValue("--hdl")) || 0;
      const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      zoomBy(Math.exp(-dy * 0.0025), e.clientX - box.left - hd);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [view]);
  // Vloeiend zoomen: elke tik van het wiel (of de zoomtoets) zet een doel, de zoom glijdt
  // er in een paar beelden naartoe, rond dezelfde plek onder de muis (of de cursor).
  const zoomGlide = useRef<{ target: number; cur: number; anchorBar: number; anchorX: number; raf: number } | null>(null);
  const barWNow = useRef(barW);
  useEffect(() => {
    barWNow.current = barW;
  }, [barW]);
  function zoomBy(factor: number, anchorX?: number) {
    const el = editRef.current;
    const g = zoomGlide.current;
    const cur = g?.cur ?? barWNow.current;
    const target = Math.max(24, Math.min(240, (g?.target ?? cur) * factor));
    if (g) {
      g.target = target;
      return;
    }
    // Het anker: de maat onder de muis, of anders de cursor als die in beeld is, anders het midden.
    const vis = el ? el.clientWidth - (parseFloat(getComputedStyle(el).getPropertyValue("--hd")) || 330) : 600;
    const x = anchorX ?? Math.max(0, Math.min(vis, (cursorRef.current ?? 0) * cur - (el?.scrollLeft ?? 0)));
    const glide = { target, cur, anchorBar: ((el?.scrollLeft ?? 0) + x) / cur, anchorX: x, raf: 0 };
    const step = () => {
      glide.cur += (glide.target - glide.cur) * 0.35;
      const done = Math.abs(glide.target - glide.cur) < 0.05;
      if (done) glide.cur = glide.target;
      zoomAnchor.current = { bar: glide.anchorBar, x: glide.anchorX };
      setBarW(glide.cur);
      if (done) zoomGlide.current = null;
      else glide.raf = requestAnimationFrame(step);
    };
    zoomGlide.current = glide;
    glide.raf = requestAnimationFrame(step);
  }
  // Na het zoomen de maat onder de muis op zijn plek houden.
  useEffect(() => {
    const el = editRef.current;
    const a = zoomAnchor.current;
    if (!el || !a) return;
    zoomAnchor.current = null;
    el.scrollLeft = Math.max(0, a.bar * barW - a.x);
  }, [barW]);
  // Aanraken (useTouch.ts): knijpen zoomt, twee vingers scrollen, lang drukken opent het menu.
  useTouch(
    editRef,
    {
      pinch: (w, bar, x) => {
        if (zoomGlide.current) cancelAnimationFrame(zoomGlide.current.raf);
        zoomGlide.current = null;
        zoomAnchor.current = { bar, x };
        barWNow.current = w;
        setBarW(w);
      },
      barW: () => barWNow.current,
      timelineLeft: () => (editRef.current ? parseFloat(getComputedStyle(editRef.current).getPropertyValue("--hdl")) || 0 : 0),
      // Lang drukken op een stuk: de cursor op de vinger, zodat Split in het menu daar knipt.
      onLongPress: (x, _y, t) => {
        const tl = t.closest(".clip") ? t.closest(".tl") : null;
        if (!tl || playing) return;
        const at = (x - tl.getBoundingClientRect().left) / barWNow.current;
        setCursor(Math.max(0, Math.min(total - 0.001, snap(at, gridSnap, tmap))));
      },
    },
    [view],
  );
  /** Welke notitie open staat in het Notes-paneel. */
  const [notesTab, setNotesTab] = useState(saved0.notesTab);
  /** Welk paneel rechts open staat. */
  const [tab, setTab] = useState<"theory" | "key" | "song" | "challenge" | "files" | "clips" | "video">(
    // Files staat sinds 0.69.0 in de browser (een eigen paneel); een project dat daar stond opent op Clips.
    // Clips staat sinds 0.210.0 alleen nog in de browser; een project dat daar stond opent de browser op Clips.
    saved0.tab === "files" || saved0.tab === "clips" ? "theory" : saved0.tab && (saved0.tab !== "challenge" || challenge) ? saved0.tab : challenge ? "challenge" : "theory",
  );
  useEffect(() => {
    if ((saved0.tab !== "files" && saved0.tab !== "clips") || follower) return;
    browserGoTo("clips");
    const l = layoutNow();
    if (!l.left.includes("browser") && !l.right.includes("browser")) setLayout(togglePanel(l, "browser"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Customize (CustomizeWindow.tsx): een workspace op dit project zetten en de panelen verslepen.
  const czHost = useRef<{ applyStudio(w: WorkspaceStudio): void; studioNow(): WorkspaceStudio; reveal(x: CustomizeSection): void } | null>(null);
  czHost.current = { applyStudio: (w) => applyWsStudio(w), studioNow: () => wsStudioNow(), reveal: (x) => {
    if (x === "mixer") setView("mix");
    else if (["header", "regions", "timeline", "takes"].includes(x)) setView("edit");
    // Takes: het voorbeeld (of je eigen comp) in beeld brengen.
    if (x === "takes") setTimeout(() => document.querySelector(".workmain .compbar")?.scrollIntoView({ block: "nearest" }), 80);
  } };
  useEffect(() => {
    setCustomizeHost({ applyStudio: (w) => czHost.current?.applyStudio(w), studioNow: () => czHost.current!.studioNow(), reveal: (x) => czHost.current?.reveal(x) });
    return () => setCustomizeHost(null);
  }, []);
  /** Een melding met een eigen Undo (een map uit de browser gehaald). */
  const [actNote, setActNote] = useState<{ text: string; undo(): void } | null>(null);
  /** Welk spoor hernoemd wordt, en waar: in de sporenlijst of in de spoorkop. */
  const [renaming, setRenaming] = useState<{ id: string; at: "side" | "head" } | null>(null);
  const [addMenu, setAddMenu] = useState(false);
  /** Welk drumspoor open staat in de sequencer, en welk patroon je per spoor bewerkt. */
  const [drumEditor, setDrumEditor] = useState<string | null>(null);
  /** Het losse drumvenster: plek en maat, of null als hij onderin vastzit. */
  const [drumFloat, setDrumFloat] = useState<FloatBox | null>(saved0.drumFloat ?? null);
  /** De piano roll: welk MIDI-blok open staat, en of hij los zweeft. */
  const [midiEdit, setMidiEdit] = useState<{ trackId: string; clipId: string } | null>(null);
  const [midiFloat, setMidiFloat] = useState<FloatBox | null>(saved0.midiFloat ?? null);
  // Het rack (docs/rack.md): alle inserts van één spoor naast elkaar; volgt het gekozen spoor tenzij vast.
  const [rackSt, setRackSt] = useState<RackState>(() => cleanRack(saved0.rack) ?? { open: false });
  const [rackFocus, setRackFocus] = useState<string | null>(null);
  const [midiKeySnap, setMidiKeySnap] = useState(!!saved0.midiKeySnap);
  const midiFollow = useRef<((bar: number | null) => void) | null>(null);
  /** De audio-editor (docs/audioeditor.md): de regions die erin staan (sleutels `r:spoor:id`), op de plek van de piano roll. */
  const [audioEdit, setAudioEdit] = useState<{ keys: string[] } | null>(null);
  useEffect(() => {
    if (midiEdit) setAudioEdit(null);
  }, [midiEdit]);
  const drumFollow = useRef<((bar: number | null) => void) | null>(null);
  const [patternOf, setPatternOf] = useState<Record<string, string>>({});
  const [selClip, setSelClip] = useState<{ trackId: string; id: string } | null>(null);
  useEffect(() => {
    if (!addMenu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.(".addw")) setAddMenu(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [addMenu]);
  const [meta, setMeta] = useState<"title" | "tempo" | "key" | null>(null);
  const [transposeToo, setTransposeToo] = useState(true);
  const results = useMemo(() => (challenge ? checkAll(challenge.constraints, data, DICTS[lang]) : []), [challenge, data, lang]);

  function rename(next: string) {
    setMeta(null);
    const t = next.trim();
    if (!t || t === title) return;
    dirty.current = true;
    setPending(true);
    setTitle(t);
  }

  /** De toonsoort van het stuk wijzigen, desgewenst met alle akkoorden mee. */
  function changeKey(id: string) {
    setMeta(null);
    const to = keyFromId(id);
    if (!to) return;
    update((d) => {
      const from = d.key;
      // Meeverplaatsen kan alleen bij dezelfde modus: C majeur naar D majeur
      // schuift alles een hele toon. Van majeur naar mineur is geen verschuiving
      // maar een ander stuk, dus dan blijven de akkoorden staan.
      if (transposeToo && from.mode === to.mode) {
        const delta = ((parseNote(to.tonic) ?? 0) - (parseNote(from.tonic) ?? 0) + 12) % 12;
        for (const sec of d.sections) {
          for (const bar of sec.bars) if (bar.chord.trim()) bar.chord = transposeChord(bar.chord, from, to);
          // Een deel in een eigen toonsoort schuift even ver mee, gespeld zoals gangbaar.
          const own = sec.key;
          if (own) {
            const pc = ((parseNote(own.tonic) ?? 0) + delta) % 12;
            sec.key = ALL_KEYS.find((k) => k.mode === own.mode && parseNote(k.tonic) === pc) ?? own;
          }
        }
      }
      d.key = to;
    });
  }

  /**
   * Een spoor erbij, mono of stereo, zoals bij New Track in Pro Tools. Het krijgt
   * de eerste ingang die nog vrij is; een stereospoor een vrij paar (1-2, 3-4).
   */
  function addTrack(stereo: boolean, kind: "audio" | "group" | "folder" | "vca" = "audio", members: string[] = []) {
    setAddMenu(false);
    // Een VCA (docs/vca.md): een spoor zonder geluid; de leden wijzen ernaar met `vca` (los van hun groep of map).
    if (kind === "vca") {
      const id = crypto.randomUUID();
      update((d) => {
        const list = tracksOf(d);
        const n = list.filter((t) => isVca(t)).length + 1;
        for (const t of list) if (members.includes(t.id)) t.vca = id;
        d.tracks = [...list, { id, name: `${VCA.word} ${n}`, channel: 0, armed: false, kind, color: VCA_BLUE }];
      }, members.length ? "VCA tracks" : "Add VCA");
      setSelected(id);
      setSelTracks(new Set([id]));
      setRenaming({ id, at: "head" });
      return id;
    }
    if (kind === "group" || kind === "folder") {
      const id = crypto.randomUUID();
      update((d) => {
        const list = tracksOf(d);
        const n = list.filter((t) => t.kind === kind).length + 1;
        for (const t of list) if (members.includes(t.id)) t.group = id;
        // Een groep is een aux, en een aux is groen (zoals in Pro Tools). Een map (docs/folders.md) is geen bus en grijs.
        d.tracks = [...list, kind === "folder"
          ? { id, name: `${FOLDERS.word} ${n}`, channel: 0, armed: false, kind, color: FOLDER_GREY }
          : { id, name: `${s.groupWord} ${n}`, channel: 0, armed: false, kind, color: GROUP_GREEN }];
      }, kind === "folder" ? (members.length ? "Folder tracks" : "Add folder") : members.length ? "Group tracks" : "Add group");
      setSelected(id);
      setSelTracks(new Set([id]));
      // Meteen een naam geven: het veld staat open en geselecteerd, met snelle keuzes eronder.
      setRenaming({ id, at: "head" });
      return id;
    }
    const newId = crypto.randomUUID();
    update((d) => {
      const list = tracksOf(d);
      const used = new Set(list.flatMap((t) => (t.stereo ? [t.channel, t.channel + 1] : [t.channel])));
      let channel = 0;
      while (stereo ? used.has(channel) || used.has(channel + 1) : used.has(channel)) channel += stereo ? 2 : 1;
      // Een nieuw spoor krijgt de hoogte van het gekozen spoor, zoals in de meeste DAW's.
      const like = list.find((t) => t.id === selected)?.height;
      d.tracks = [...list, { id: newId, name: `${s.trackWord} ${list.length + 1}`, channel, stereo, armed: false, ...(like ? { height: like } : {}) }];
    });
    setSelected(newId);
    setSelTracks(new Set([newId]));
    return newId;
  }

  // ---------------------------------------------------------------- spoorhoogte
  // Zoals in Pro Tools: van heel klein tot heel groot. Slepen aan de onderrand,
  // of Ctrl/Cmd + pijl omhoog/omlaag voor het geselecteerde spoor.
  // Kleiner dan 46 past de kop niet meer: dan vallen de naam en de knoppen weg.
  // Vanaf 24 px: lager dan ~50 wordt de kop één rij (naam, knoppen, volume).
  const HEIGHTS = [24, 40, 56, 80, 120, 170, 250];
  const DEFAULT_H = 56;
  const PSEUDO_LOW = 34;
  /** Welke sporen geselecteerd zijn: de reeks, of anders alleen het gekozen spoor. */
  const chosen: ReadonlySet<string> = selTracks.has(selected) ? selTracks : new Set([selected]);
  // Scherp volgt de selectie: de gekozen sporen staan scherp, de rest niet. Geen stap in undo
  // (een klik op een spoor is geen bewerking); record safe en groepen blijven buiten schot.
  const chosenKey = [...chosen].sort().join("|");
  useEffect(() => {
    if (!armFollows || recordingRef.current) return;
    const want = new Set(chosenKey.split("|"));
    const armable = (t: TrackSpec) => (t.kind ?? "audio") === "audio" && !t.recSafe;
    const cur = tracksOf(dataRef.current);
    if (!cur.some((t) => armable(t) && !!t.armed !== want.has(t.id))) return;
    dirty.current = true;
    setPending(true);
    setData((d) => ({ ...d, tracks: tracksOf(d).map((t) => (armable(t) && !!t.armed !== want.has(t.id) ? { ...t, armed: want.has(t.id) } : t)) }));
  }, [armFollows, chosenKey]);
  /** Tijdens het slepen alleen hier, pas bij loslaten in het stuk. */
  const [dragH, setDragH] = useState<{ id: string; h: number } | null>(null);
  const [resizing, setResizing] = useState<{ id: string; y: number; h: number } | null>(null);
  /** Sleep je de hoogte van een geselecteerd spoor, dan gaan de andere geselecteerde mee. */
  const heightOf = (tr: TrackSpec) =>
    dragH && (dragH.id === tr.id || (chosen.has(dragH.id) && chosen.has(tr.id))) ? dragH.h : (tr.height ?? DEFAULT_H);
  function setHeight(id: string, h: number) {
    const v = Math.max(HEIGHTS[0], Math.min(320, Math.round(h)));
    // Alleen precies de standaard weglaten; kleiner moet bewaard blijven (sprong anders terug naar 56).
    const ids = chosen.has(id) ? [...chosen] : [id];
    update((d) => {
      for (const x of tracksOf(d)) if (ids.includes(x.id)) { if (v === DEFAULT_H) delete x.height; else x.height = v; }
    });
  }
  /** Hoogte van het klik- en akkoordspoor: studiostand, net als de zoom. */
  const [pseudoHeights, setPseudoHeights] = useState<Record<string, number>>(saved0.pseudoHeights ?? {});
  /** Click en Master zijn standaard laag (een rij, liggende fader), de rest zoals een spoor. */
  const pseudoDef = (id: string) => (id === "__click" || id === "__master" ? PSEUDO_LOW : DEFAULT_H);
  const pseudoH = (id: "__click" | "__chords" | "__master" | "__capture" | "__video") => (dragH?.id === id ? dragH.h : (pseudoHeights[id] ?? pseudoDef(id)));
  /** De greep onderaan het klik- of akkoordspoor; alleen state, geen projectdata. */
  const pseudoResizer = (id: "__click" | "__chords" | "__master" | "__capture" | "__video", base = pseudoDef(id)) => (
    <div
      className="resize"
      title={s.resizeHint}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setPseudoHeights((m) => { const n = { ...m }; delete n[id]; return n; });
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setResizing({ id, y: e.clientY, h: pseudoHeights[id] ?? base });
      }}
      onPointerMove={(e) => {
        if (!resizing || resizing.id !== id) return;
        setDragH({ id, h: Math.max(HEIGHTS[0], Math.min(320, resizing.h + e.clientY - resizing.y)) });
      }}
      onPointerUp={() => {
        if (dragH?.id === id) setPseudoHeights((m) => ({ ...m, [id]: Math.round(dragH.h) }));
        setResizing(null);
        setDragH(null);
      }}
    />
  );
  function stepHeight(dir: 1 | -1) {
    const tr = tracks.find((t) => t.id === selected);
    if (!tr) return;
    const h = tr.height ?? DEFAULT_H;
    const next = dir > 0 ? HEIGHTS.find((x) => x > h) : [...HEIGHTS].reverse().find((x) => x < h);
    if (next) setHeight(tr.id, next);
  }
  const resizer = (tr: { id: string; height?: number }) => (
    <div
      className="resize"
      title={s.resizeHint}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => { e.stopPropagation(); setHeight(tr.id, DEFAULT_H); }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setResizing({ id: tr.id, y: e.clientY, h: tr.height ?? DEFAULT_H });
      }}
      onPointerMove={(e) => {
        const r = resizing;
        if (!r || r.id !== tr.id) return;
        setDragH({ id: r.id, h: Math.max(HEIGHTS[0], Math.min(320, r.h + e.clientY - r.y)) });
      }}
      onPointerUp={() => {
        const r = resizing;
        setResizing(null);
        if (r && dragH?.id === r.id) setHeight(r.id, dragH.h);
        setDragH(null);
      }}
    />
  );

  /** Een spoor in een groep zetten, of eruit (null). */
  function setGroup(id: string, group: string | null) {
    updateTrack(id, (x) => void (group ? (x.group = group) : delete x.group));
  }
  /** Een groep opheffen: de leden blijven, en spelen weer op de master. */
  function ungroup(groupId: string) {
    update((d) => {
      d.tracks = tracksOf(d).filter((t) => t.id !== groupId);
      for (const t of d.tracks) if (t.group === groupId) delete t.group;
    });
    if (selected === groupId) setSelected(tracks.find((t) => t.group === groupId)?.id ?? tracks[0]?.id ?? "");
  }

  /**
   * Sporen verwijderen zonder iets weg te gooien: alleen uit de lijst. Regions,
   * drumblokken, effecten en het geluid blijven in het project, dus Ctrl+Z (of
   * Undo in de melding) zet alles in één keer terug. Opruimen doet "Clean up unused audio".
   */
  function deleteTracks(ids: string[], withMembers = false) {
    const all = tracksOf(dataRef.current);
    const gone = new Set(ids);
    if (withMembers) for (const t of all) if (t.group && gone.has(t.group)) gone.add(t.id);
    const left = all.filter((t) => !isBox(t) && !gone.has(t.id));
    if (!left.length) return setNotice(s.keepOneTrack);
    update((d) => {
      d.tracks = tracksOf(d).filter((t) => !gone.has(t.id));
      for (const t of d.tracks) if (t.group && gone.has(t.group)) delete t.group;
    });
    if (gone.has(selected)) setSelected(left[0].id);
    setSelTracks(new Set());
    setUndoNote(s.deletedTracks(all.filter((t) => gone.has(t.id)).map((t) => t.name).join(", ")));
  }
  /**
   * Sporen dupliceren, direct onder het origineel: dezelfde instellingen (kleur, effecten,
   * fader, pan, fase, ingang, groep, hoogte, drumkit), leeg of met de regions en drumblokken.
   */
  function duplicateTracks(ids: string[], withContent: boolean) {
    const made: string[] = [];
    update((d) => {
      const list = tracksOf(d);
      const out = [...list];
      const first = list[0]?.id ?? "";
      for (const id of ids) {
        const src = list.find((t) => t.id === id);
        if (!src) continue;
        const nid = crypto.randomUUID();
        made.push(nid);
        const copy = structuredClone(src) as TrackSpec;
        copy.id = nid;
        copy.name = s.copyName(src.name);
        copy.armed = false;
        delete copy.hiddenTakes;
        delete copy.collapsed;
        if (copy.inserts) {
          // Nieuwe id's voor de effecten; hun automationlijnen gaan mee.
          const ren = new Map<string, string>();
          copy.inserts = copy.inserts.map((fx) => {
            const fid = crypto.randomUUID();
            ren.set(fx.id, fid);
            return { ...fx, id: fid };
          });
          if (copy.automation) {
            copy.automation = Object.fromEntries(Object.entries(copy.automation).map(([k, v]) => {
              const fx = parseFx(k);
              return [fx && ren.has(fx.id) ? fxKey(ren.get(fx.id)!, fx.param) : k, v];
            }));
          }
        }
        out.splice(out.findIndex((t) => t.id === id) + 1, 0, copy);
        if (withContent && !isBox(src)) {
          const regs = d.regions?.[id] ?? regionsOf(d, takesRef.current, id, first);
          if (regs.length) d.regions = { ...(d.regions ?? {}), [nid]: regs.map((r) => ({ ...r, id: crypto.randomUUID() })) };
          const clips = d.drumClips?.[id];
          if (clips?.length) d.drumClips = { ...(d.drumClips ?? {}), [nid]: clips.map((c) => ({ ...c, id: crypto.randomUUID() })) };
          const mclips = d.midiClips?.[id];
          if (mclips?.length) d.midiClips = { ...(d.midiClips ?? {}), [nid]: mclips.map((c) => ({ ...c, id: crypto.randomUUID(), notes: c.notes.map((n) => ({ ...n })) })) };
        }
      }
      d.tracks = out;
    }, ids.length > 1 ? "Duplicate tracks" : "Duplicate track");
    if (made.length) {
      setSelected(made[0]);
      setSelTracks(new Set(made));
    }
  }
  /**
   * Een MIDI-blok splitsen per toonhoogte naar nieuwe sporen onder dit spoor (stap 6a van docs/pianoroll.md, zoals
   * Separate by note pitch in Logic): elk spoor krijgt de instellingen van het origineel en de noten van één toon;
   * het blok gaat van het origineel af. Bij een drumkit heet een spoor naar zijn klank.
   */
  function splitClipByPitch(trackId: string, clipId: string) {
    const d0 = dataRef.current;
    const tr = tracksOf(d0).find((t) => t.id === trackId);
    const c = d0.midiClips?.[trackId]?.find((x) => x.id === clipId);
    if (!tr || !c) return;
    const parts = splitByPitch(c, () => crypto.randomUUID());
    if (parts.length < 2) return;
    const names = instrumentOf(tr, d0)?.type === "drums" ? drumRowNames(tr.drums?.pads ?? defaultKit("").pads, s.drumNames) : null;
    const made: string[] = [];
    update((d) => {
      const out = [...tracksOf(d)];
      const at = out.findIndex((t) => t.id === trackId);
      if (at < 0) return;
      const mc = { ...(d.midiClips ?? {}) };
      parts.forEach(({ pitch, clip }, k) => {
        const copy = structuredClone(tr) as TrackSpec;
        copy.id = crypto.randomUUID();
        copy.name = names?.get(pitch) ?? `${tr.name} ${pitchName(pitch)}`;
        copy.armed = false;
        delete copy.hiddenTakes;
        delete copy.collapsed;
        delete copy.automation;
        delete copy.freeze;
        if (copy.inserts) copy.inserts = copy.inserts.map((fx) => ({ ...fx, id: crypto.randomUUID() }));
        if (copy.sends) copy.sends = copy.sends.map((x) => ({ ...x, id: crypto.randomUUID() }));
        out.splice(at + 1 + k, 0, copy);
        mc[copy.id] = [clip];
        made.push(copy.id);
      });
      mc[trackId] = (mc[trackId] ?? []).filter((x) => x.id !== clipId);
      d.midiClips = mc;
      d.tracks = out;
    }, "Split by pitch");
    if (made.length) {
      setSelected(made[0]);
      setSelTracks(new Set(made));
    }
  }
  // ---------------------------------------------------------------- freeze, bounce in place, bewerken
  // Alles rekent de motor (src/lib/offline.ts, docs/offline.md). Het origineel blijft: een freeze
  // laat de keten staan, een bounce legt een nieuw spoor neer, een bewerking een nieuwe take.
  const offlineOk = () => hasEngine() && engineOffline();
  const offlineCtx = (): OfflineCtx => ({ song: dataRef.current, takes: takesRef.current, store, songId: song.id });
  const [offlineBusy, setOfflineBusy] = useState(false);
  async function offlineRun<T>(label: string, job: () => Promise<T>): Promise<T | null> {
    if (offlineBusy) return null;
    if (!offlineOk()) {
      setNotice(OFFLINE.needsApp);
      return null;
    }
    if (transport.current) stop();
    setOfflineBusy(true);
    setNotice(label);
    try {
      const out = await job();
      setNotice(null);
      return out;
    } catch (e) {
      console.error("offline", e);
      setNotice(OFFLINE.failed(e instanceof Error ? e.message : String(e)));
      return null;
    } finally {
      setOfflineBusy(false);
    }
  }
  /** Bevroren en nog geldig, bevroren maar veranderd, of niet. */
  const freezeState = (tr: TrackSpec): "frozen" | "stale" | null => (!tr.freeze ? null : frozenOf(data, tr) ? "frozen" : "stale");
  async function freezeTracks(ids: string[]) {
    for (const id of ids) {
      const tr = tracksOf(dataRef.current).find((t) => t.id === id);
      if (!tr || !canFreeze(dataRef.current, tr)) continue;
      const old = tr.freeze?.takeId;
      const got = await offlineRun(OFFLINE.freezing(tr.name), () => freezeTrack(offlineCtx(), id, `${tr.name} (freeze)`));
      if (!got) return;
      update((d) => {
        d.tracks = tracksOf(d).map((t) => (t.id === id ? { ...t, freeze: got.freeze } : t));
        // Een oude freeze telt als weggegooid (opruimen haalt hem weg, Ctrl+Z zet hem terug).
        if (old) d.removedTakes = [...new Set([...(d.removedTakes ?? []), old])];
      }, `Freeze ${tr.name}`);
      await refreshTakes();
    }
  }
  function unfreezeTracks(ids: string[]) {
    update((d) => {
      const gone: string[] = [];
      d.tracks = tracksOf(d).map((t) => {
        if (!ids.includes(t.id) || !t.freeze) return t;
        gone.push(t.freeze.takeId);
        const c = { ...t };
        delete c.freeze;
        return c;
      });
      if (gone.length) d.removedTakes = [...new Set([...(d.removedTakes ?? []), ...gone])];
    });
  }
  // ---------------------------------------------------------------- akkoorden herkennen
  const [chordBusy, setChordBusy] = useState(false);
  /**
   * Akkoorden herkennen (zoals Chord ID): het geluid van een spoor (of alleen `regionIds`) droog
   * uitrekenen, in een worker analyseren (chordDetect.ts) en per maat of per tel in de Chords-liniaal
   * zetten. Bereik: de stukken, anders de tijdselectie, anders alles wat op het spoor ligt. Bestaande
   * akkoorden pas na een vraag overschrijven; één undo-stap.
   */
  async function detectChordsFor(trackId: string, regionIds: ReadonlySet<string> | null, per: "bar" | "beat") {
    const d0 = dataRef.current;
    const tr = tracksOf(d0).find((t) => t.id === trackId);
    if (!tr || isBox(tr) || chordBusy) return;
    const rt = rtimeOf(d0);
    const list = regionsOf(d0, takesRef.current, trackId, firstTrackId).filter((r) => !regionIds || regionIds.has(r.id));
    if (!list.length) return setNotice(KEYTOOLS.noAudio);
    const total = totalBars(d0);
    const useSel = !regionIds && sel && sel.to > sel.from;
    let from = useSel ? sel.from : Math.min(...list.map((r) => r.start));
    let to = useSel ? sel.to : Math.max(...list.map((r) => regionEnd(r, rt)));
    from = Math.max(0, Math.floor(from + 1e-9));
    to = Math.min(total, Math.ceil(to - 1e-9));
    if (to <= from) return setNotice(KEYTOOLS.noAudio);
    setChordBusy(true);
    setNotice(KEYTOOLS.detecting(tr.name));
    try {
      const song2: SongData = structuredClone(d0);
      song2.regions = { ...(song2.regions ?? {}), [trackId]: list };
      const sr = 22050;
      const buf = await renderStem(song2, takesRef.current, trackId, sr, 0, [], true);
      const map = timeMap(d0);
      const t0 = map.sec(from);
      const a = Math.max(0, Math.floor(t0 * sr));
      const b = Math.min(buf.length, Math.ceil(map.sec(to) * sr));
      const mono = new Float32Array(Math.max(0, b - a));
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const ch = buf.getChannelData(c);
        for (let i = 0; i < mono.length; i++) mono[i] += ch[a + i] / buf.numberOfChannels;
      }
      // Stukken: per maat, of per kwartnoot (een maat in 6/8 heeft er drie).
      const segs: (DetectSegment & { bar: number; at: number })[] = [];
      for (let bar = from; bar < to; bar++) {
        const key = keyAtBar(d0, bar);
        if (per === "bar") segs.push({ from: map.sec(bar) - t0, to: map.sec(bar + 1) - t0, key, bar, at: 0 });
        else {
          const q0 = map.qAt(bar);
          const n = map.quartersIn(bar);
          for (let k = 0; k < n - 1e-9; k++) segs.push({ from: map.secOfQ(q0 + k) - t0, to: map.secOfQ(q0 + Math.min(k + 1, n)) - t0, key, bar, at: k });
        }
      }
      const names = await detectChordsInWorker(mono, sr, segs.map(({ from, to, key }) => ({ from, to, key })), per === "beat" ? { stay: 0.8 } : undefined);
      // Per maat: het akkoord op tel 0 en de wissels erna. Niets herkend (stil) laat staan wat er stond.
      const found = new Map<number, { chord: string; beats: { at: number; chord: string }[] }>();
      segs.forEach((g, i) => {
        const name = names[i] ?? "";
        const cur = found.get(g.bar);
        if (!cur) {
          found.set(g.bar, { chord: name, beats: [] });
          return;
        }
        const last = cur.beats.at(-1)?.chord ?? cur.chord;
        if (name && name !== last) cur.beats.push({ at: g.at, chord: name });
      });
      for (const [bar, f] of found) {
        if (!f.chord && f.beats.length) f.chord = f.beats.shift()!.chord;
        if (!f.chord) found.delete(bar);
      }
      if (!found.size) return setNotice(KEYTOOLS.none);
      const old = flatBars(dataRef.current);
      const sig = (x: { chord: string; beats?: { at: number; chord: string }[] }) => JSON.stringify([x.chord.trim(), x.beats?.length ? x.beats : []]);
      const replaced = [...found].filter(([bar, f]) => old[bar]?.chord.trim() && sig(old[bar]) !== sig(f)).length;
      if (replaced && !(await askConfirm(KEYTOOLS.overwrite(replaced), { title: KEYTOOLS.detect, ok: KEYTOOLS.replace, cancel: s.askCancel, danger: true }))) return setNotice(null);
      update((d) => {
        let i = 0;
        for (const section of d.sections) {
          for (const bar of section.bars) {
            const f = found.get(i++);
            if (!f) continue;
            bar.chord = f.chord;
            if (f.beats.length) bar.beats = f.beats;
            else delete bar.beats;
          }
        }
      });
      setNotice(KEYTOOLS.found(found.size));
    } catch (e) {
      console.error("detect chords", e);
      setNotice(KEYTOOLS.failed);
    } finally {
      setChordBusy(false);
    }
  }
  /** "Detect chords" met Bar of Beat (spoorkop, mixer, region). */
  function chordItems(trackId: string, regionIds: ReadonlySet<string> | null = null): MenuItem[] {
    const tr = tracks.find((t) => t.id === trackId);
    if (!tr || isBox(tr) || !regionsOf(data, takes, trackId, firstTrackId).length) return [];
    return [
      {
        kind: "choice",
        label: KEYTOOLS.detect,
        options: [
          { label: KEYTOOLS.perBar, value: "bar" },
          { label: KEYTOOLS.perBeat, value: "beat" },
        ],
        value: null,
        onPick: (v) => void detectChordsFor(trackId, regionIds, v === "beat" ? "beat" : "bar"),
      },
    ];
  }
  /** De freeze-regels voor een spoor (spoorkop, mixer). */
  function freezeItems(tr: TrackSpec): MenuItem[] {
    if (isBox(tr)) return [];
    const ids = (chosen.has(tr.id) ? [...chosen] : [tr.id]).filter((id) => {
      const t = tracks.find((x) => x.id === id);
      return !!t && !isBox(t);
    });
    const st = freezeState(tr);
    const can = canFreeze(data, tr) && offlineOk() && !offlineBusy;
    return [
      st
        ? { label: OFFLINE.unfreeze, onClick: () => unfreezeTracks(ids) }
        : { label: ids.length > 1 ? OFFLINE.freezeTracks(ids.length) : OFFLINE.freeze, disabled: !can, hint: offlineOk() ? undefined : OFFLINE.needsApp, onClick: () => void freezeTracks(ids) },
      ...(st === "stale" ? [{ label: OFFLINE.refreeze, disabled: !can, onClick: () => void freezeTracks([tr.id]) }] : []),
      { label: OFFLINE.bounce, disabled: !offlineOk() || offlineBusy || isAux(data, tr), onClick: () => void bounceTrackInPlace(tr.id) },
    ];
  }
  /**
   * Bounce in place: het spoor (of `regionIds`, van maat `from` tot `to`) met zijn inserts als
   * nieuwe take op een nieuw spoor eronder, met dezelfde fader, pan, sends en groep. Het origineel:
   * een heel spoor wordt gedempt, gekozen stukken gaan van het spoor af (hun takes blijven, Ctrl+Z).
   */
  async function bounceTrackInPlace(trackId: string, part?: { from: number; to: number; regionIds: ReadonlySet<string>; list?: Region[] }, layer?: string) {
    const tr = tracksOf(dataRef.current).find((t) => t.id === trackId);
    // Met net geknipte stukken: rekenen met de lijst na het knippen.
    const ctx0 = offlineCtx();
    if (part?.list) ctx0.song = { ...ctx0.song, regions: { ...(ctx0.song.regions ?? {}), [trackId]: part.list } };
    if (!tr) return;
    // Eén instrumentlaag als audio (docs/layers.md): de andere lagen even gedempt; daarna gaat de laag van het spoor.
    const lay = layer ? layersOf(tr).find((l) => l.id === layer) : undefined;
    if (layer && !lay) return;
    if (lay) {
      let only: TrackSpec = tr;
      for (const l of layersOf(tr)) only = setLayerMix(only, l.id, { mute: l.id !== layer });
      ctx0.song = { ...ctx0.song, tracks: tracksOf(ctx0.song).map((t) => (t.id === trackId ? only : t)) };
    }
    const from = part?.from ?? 0;
    const to = part?.to ?? Math.max(1, songEnd());
    const name = OFFLINE.bounceName(lay ? `${tr.name} ${instrumentName(lay.inst)}` : tr.name);
    const got = await offlineRun(OFFLINE.bouncing(tr.name), () => bounceTrack(ctx0, trackId, from, to, part ? 0 : FREEZE_TAIL, name, part?.regionIds));
    if (!got) return;
    const nid = crypto.randomUUID();
    update((d) => {
      const list = tracksOf(d);
      const keepLanes = Object.fromEntries(Object.entries(tr.automation ?? {}).filter(([k]) => !parseFx(k)));
      const copy: TrackSpec = {
        id: nid,
        name,
        channel: tr.channel,
        armed: false,
        ...(tr.volumeDb !== undefined ? { volumeDb: tr.volumeDb } : {}),
        ...(tr.pan !== undefined ? { pan: tr.pan } : {}),
        ...(tr.phase ? { phase: true } : {}),
        ...(tr.group ? { group: tr.group } : {}),
        ...(tr.color ? { color: tr.color } : {}),
        ...(tr.sends?.length ? { sends: tr.sends.map((x) => ({ ...x, id: crypto.randomUUID() })) } : {}),
        ...(Object.keys(keepLanes).length ? { automation: keepLanes } : {}),
        ...(got.channels > 1 ? { stereo: true } : {}),
      };
      // Sends met een lijn: de lijn hoort bij het nieuwe send-id.
      if (copy.sends && copy.automation) {
        const ren = new Map((tr.sends ?? []).map((x, i) => [sendKey(x.id), sendKey(copy.sends![i].id)]));
        copy.automation = Object.fromEntries(Object.entries(copy.automation).map(([k, v]) => [ren.get(k) ?? k, v]));
      }
      const at = list.findIndex((t) => t.id === trackId);
      d.tracks = [...list.slice(0, at + 1), copy, ...list.slice(at + 1)];
      // De laag is nu audio: hij gaat van het spoor.
      if (lay) d.tracks = tracksOf(d).map((t) => (t.id === trackId ? removeLayer(t, lay.id) : t));
      d.regions = { ...(d.regions ?? {}), [nid]: [{ id: crypto.randomUUID(), takeId: got.take.id, start: from, offset: 0, length: got.seconds, fadeIn: 0, fadeOut: 0 }] };
      if (part) {
        const first = list[0].id;
        const gone = (x: { id: string }) => !part.regionIds.has(x.id);
        d.regions[trackId] = (d.regions[trackId] ?? regionsOf(d, takesRef.current, trackId, first)).filter(gone);
        if (d.midiClips?.[trackId]) d.midiClips = { ...d.midiClips, [trackId]: d.midiClips[trackId].filter(gone) };
        if (d.drumClips?.[trackId]) d.drumClips = { ...d.drumClips, [trackId]: d.drumClips[trackId].filter(gone) };
      }
    }, lay ? "Bounce layer" : "Bounce in place");
    if (lay) setNotice(LAYERS.bounced(instrumentName(lay.inst)));
    if (!part && !lay) setMute((m) => ({ ...m, [trackId]: true }));
    setSelected(nid);
    setSelTracks(new Set([nid]));
    await refreshTakes();
  }

  /**
   * Waar een bewerking op werkt: de region (of alle gekozen regions als hij erbij hoort), met
   * een tijdselectie alleen het stuk erin (de region wordt daar geknipt). Per spoor de knippen
   * (vaste id's, zodat ze later in één keer met de uitkomst vastgelegd worden) en de doelen.
   */
  function editTargets(trackId: string, r: Region, pickedIn?: { trackId: string; id: string }[]): { trackId: string; cuts: { id: string; at: number; newId: string }[]; regions: Region[]; list: Region[] }[] {
    const picked = pickedIn ?? (multi.has(`r:${trackId}:${r.id}`) ? [...multi].filter((k) => k.startsWith("r:")).map((k) => ({ trackId: k.split(":")[1], id: k.split(":").slice(2).join(":") })) : [{ trackId, id: r.id }]);
    const byTrack = new Map<string, string[]>();
    for (const p of picked) byTrack.set(p.trackId, [...(byTrack.get(p.trackId) ?? []), p.id]);
    const out: { trackId: string; cuts: { id: string; at: number; newId: string }[]; regions: Region[]; list: Region[] }[] = [];
    for (const [tid, ids] of byTrack) {
      let list = regionsOf(data, takes, tid, firstTrackId);
      const cuts: { id: string; at: number; newId: string }[] = [];
      // Vergrendelde regions doen niet mee (PROCESS, strip silence, kwantiseren, bounce).
      let want = new Set(ids.filter((id) => !list.find((x) => x.id === id)?.locked));
      if (sel) {
        // Alleen het stuk in de selectie: knippen op begin en eind, het middelste stuk telt.
        for (const at of [sel.from, sel.to]) {
          for (const x of list) {
            if (!want.has(x.id) || at <= x.start + 1e-9 || at >= regionEnd(x, rtime) - 1e-9) continue;
            const newId = crypto.randomUUID();
            cuts.push({ id: x.id, at, newId });
            list = splitRegion(list, x.id, at, rtime, newId);
            if (at === sel.from) want = new Set([...want].filter((w) => w !== x.id).concat(newId));
            else want.add(newId);
            break;
          }
        }
        want = new Set([...want].filter((w) => {
          const x = list.find((y) => y.id === w);
          return !!x && x.start >= sel.from - 1e-9 && regionEnd(x, rtime) <= sel.to + 1e-9;
        }));
      }
      out.push({ trackId: tid, cuts, regions: list.filter((x) => want.has(x.id)), list });
    }
    return out;
  }
  /** Een bewerking (normaliseren, omkeren, gain, fades) op de doelen: per region een nieuwe take. */
  async function processAudio(trackId: string, r: Region, what: EditKind, ops: (x: Region) => EditOp[], after: (x: Region) => Partial<Region> = () => ({})) {
    const targets = editTargets(trackId, r);
    const byTake = new Map(takes.map((t) => [t.id, t]));
    const made = await offlineRun(OFFLINE.processing(OFFLINE.opNames[what]), async () => {
      const res: { trackId: string; id: string; take: Take; region: Region }[] = [];
      for (const t of targets)
        for (const x of t.regions) {
          const name = OFFLINE.editedName(byTake.get(x.takeId)?.name ?? "", OFFLINE.opNames[what]);
          const take = await editRegionAudio(offlineCtx(), x, ops(x), name);
          res.push({ trackId: t.trackId, id: x.id, take, region: x });
        }
      return res;
    });
    if (!made?.length) return;
    // De clip gain-lijn gaat mee naar het nieuwe bestand (dat begint waar de region begon).
    applyEdits(targets, made.map((m) => ({ ...m, fn: (x: Region) => ({ ...x, takeId: m.take.id, offset: 0, gainLine: lineFrom(x.gainLine, x.offset, x.length), ...after(x) }) })), made.map((m) => m.take));
    await refreshTakes();
  }
  /** De knippen en de nieuwe regions in één keer (één Ctrl+Z). */
  function applyEdits(targets: ReturnType<typeof editTargets>, edits: { trackId: string; id: string; fn: (x: Region) => Region | Region[] }[], extra: Take[] = []) {
    update((d) => {
      const first = tracksOf(d)[0].id;
      const all = [...takesRef.current, ...extra];
      const rt = rtimeOf(d);
      for (const t of targets) {
        let list = regionsOf(d, all, t.trackId, first).map((x) => ({ ...x }));
        for (const c of t.cuts) list = splitRegion(list, c.id, c.at, rt, c.newId);
        list = list.flatMap((x) => {
          const e = edits.find((m) => m.trackId === t.trackId && m.id === x.id);
          return e ? e.fn(x) : [x];
        });
        d.regions = { ...(d.regions ?? {}), [t.trackId]: list.sort((p, q) => p.start - q.start) };
      }
    });
  }
  /** Stilte weghalen: de regions opgeknipt in de stukken met geluid (zelfde take, niets nieuws op schijf). */
  async function stripSilence(trackId: string, r: Region) {
    const v = await askText(OFFLINE.stripAsk, { title: OFFLINE.stripSilence.replace("…", ""), value: String(STRIP_DEFAULT.thresholdDb) });
    if (v === null) return;
    const thresholdDb = Math.max(-120, Math.min(0, Number(v.replace(",", ".")) || STRIP_DEFAULT.thresholdDb));
    const targets = editTargets(trackId, r);
    const found = await offlineRun(OFFLINE.processing(OFFLINE.stripSilence.replace("…", "")), async () => {
      const res: { trackId: string; id: string; parts: [number, number][] }[] = [];
      for (const t of targets) for (const x of t.regions) res.push({ trackId: t.trackId, id: x.id, parts: await soundParts(x, { ...STRIP_DEFAULT, thresholdDb }) });
      return res;
    });
    if (!found) return;
    if (found.every((f) => !f.parts.length)) return setNotice(OFFLINE.stripNone);
    applyEdits(targets, found.map((f) => ({ trackId: f.trackId, id: f.id, fn: (x: Region) => keepParts(x, f.parts, rtimeOf(dataRef.current), () => crypto.randomUUID()) })));
  }
  /**
   * Elastisch en transponeren (docs/stretch.md), op de gekozen regions of anders deze ene, in één
   * undo-stap. Wat langer of korter wordt schuift wat eronder ligt opzij (`place`).
   */
  function elasticItems(trackId: string, r: Region): MenuItem[] {
    const picked = multi.has(`r:${trackId}:${r.id}`)
      ? [...multi].filter((k) => k.startsWith("r:")).map((k) => ({ trackId: k.split(":")[1], id: k.split(":").slice(2).join(":") }))
      : [{ trackId, id: r.id }];
    const apply = (f: (x: Region, rt: RegionTime, d: SongData) => Region) =>
      update((d) => {
        const first = tracksOf(d)[0].id;
        const rt = rtimeOf(d);
        for (const tid of new Set(picked.map((p) => p.trackId))) {
          const ids = new Set(picked.filter((p) => p.trackId === tid).map((p) => p.id));
          let list = regionsOf(d, takesRef.current, tid, first).map((x) => ({ ...x }));
          for (const id of ids) {
            const x = list.find((y) => y.id === id);
            if (x) list = place(list.filter((y) => y.id !== id), f(x, rt, d), rt);
          }
          d.regions = { ...(d.regions ?? {}), [tid]: list };
        }
      });
    const take = takes.find((t) => t.id === r.takeId);
    const pitch = r.pitch ?? 0;
    const steps = [-12, -7, -5, -1, 1, 5, 7, 12];
    return [
      { kind: "title", label: STRETCH.title },
      { label: STRETCH.elastic, checked: !!r.elastic, onClick: () => apply((x, rt) => setElastic(x, !r.elastic, rt)) },
      // Op het tempo van de opname zetten, als hij nu op een ander tempo klinkt.
      ...(take && take.bpm > 0 && Math.abs(240 / rtime.perBar(r) - take.bpm) > 1e-6
        ? [{ label: STRETCH.takeTempo(take.bpm), onClick: () => apply((x) => ({ ...x, elastic: { ...x.elastic, bpm: takes.find((t) => t.id === x.takeId)?.bpm || take.bpm } })) }]
        : []),
      ...(r.elastic
        ? [{
            kind: "choice" as const,
            label: STRETCH.mode,
            options: [{ label: STRETCH.poly, value: "poly" }, { label: STRETCH.rhythmic, value: "rhythmic" }],
            value: r.elastic.mode ?? "poly",
            onPick: (v: number | string) => apply((x) => { if (!x.elastic) return x; const e = { ...x.elastic, bpm: x.elastic.bpm, mode: "rhythmic" as const }; if (v !== "rhythmic") delete (e as { mode?: string }).mode; return { ...x, elastic: e }; }),
          }]
        : []),
      {
        kind: "choice",
        label: STRETCH.transpose,
        options: steps.map((v) => ({ label: pitchLabel(v), value: v })),
        value: steps.includes(pitch) ? pitch : null,
        onPick: (v) => apply((x) => setPitch(x, (x.pitch ?? 0) + Number(v))),
      },
      {
        label: STRETCH.transposeMore,
        hint: pitch ? pitchLabel(pitch) : undefined,
        onClick: async () => {
          const v = await askText(STRETCH.transposeAsk, { title: STRETCH.transpose, value: pitch ? pitchLabel(pitch) : "0" });
          const n = v === null ? null : parseSemitones(v);
          if (n !== null && Number.isFinite(n)) apply((x) => setPitch(x, n));
        },
      },
      ...(pitch ? [{ label: STRETCH.resetPitch, onClick: () => apply((x) => setPitch(x, 0)) }] : []),
      { label: AED.menu, onClick: () => openAudioEditor(trackId, r) },
      { label: PE.menu, onClick: () => void openPitch(trackId, r) },
      { label: SPEC.menu, onClick: () => openSpectrum(trackId, r) },
      { label: STT.menu, onClick: () => void transcribe([{ trackId, r }]) },
      // Audio kwantiseren (docs/quantize.md).
      { kind: "sep" },
      { label: QZ.menu, hint: hot.label("quantizeAudio"), onClick: () => void openQuantize(trackId, r) },
      // Tempo uit audio (docs/tempodetect.md): de kaart naar de opname, of de opname naar de kaart.
      {
        kind: "choice",
        label: TD.menu,
        options: [{ label: TD.adapt, value: "adapt" }, { label: TD.follow, value: "follow" }],
        value: null,
        onPick: (v) => void detectTempo(trackId, r, v === "adapt" ? "adapt" : "follow"),
      },
      ...(hasMarkers(r) || picked.length > 1 ? [{ label: QZ.clear, onClick: () => apply((x) => clearMarkers(x)) }] : []),
      { label: QZ.show, checked: showTransients, onClick: () => setShowTransients((v) => !v) },
    ];
  }

  // ---------------------------------------------------------------- audio kwantiseren
  /**
   * Waarop audio kwantiseren werkt: de gekozen regions (of deze), alles op de gekozen sporen in de
   * tijdselectie, en de regions van andere sporen in dezelfde groep die er tegelijk liggen (meer
   * microfoons op één drumstel: samen kwantiseren houdt de fase gelijk).
   */
  function quantizeTargets(trackId: string, r: Region | null): { trackId: string; id: string }[] {
    const d = dataRef.current;
    const rt = rtimeOf(d);
    const first = tracksOf(d)[0].id;
    const listOf = (tid: string) => regionsOf(d, takesRef.current, tid, first);
    const picked: { trackId: string; id: string }[] = [];
    const add = (tid: string, id: string) => {
      if (!picked.some((p) => p.trackId === tid && p.id === id)) picked.push({ trackId: tid, id });
    };
    const fromMulti = () => {
      for (const k of multi) if (k.startsWith("r:")) add(k.split(":")[1], k.split(":").slice(2).join(":"));
    };
    if (r && multi.has(`r:${trackId}:${r.id}`)) fromMulti();
    else if (r) add(trackId, r.id);
    else {
      fromMulti();
      if (selRegion) add(selRegion.trackId, selRegion.id);
    }
    if (sel) for (const t of rangeTracks) for (const x of listOf(t.id)) if (x.start < sel.to - 1e-9 && regionEnd(x, rt) > sel.from + 1e-9) add(t.id, x.id);
    const all = tracksOf(d);
    for (const p of [...picked]) {
      const g = all.find((t) => t.id === p.trackId)?.group;
      const x = g ? listOf(p.trackId).find((y) => y.id === p.id) : undefined;
      if (!g || !x) continue;
      const a = sel ? Math.max(sel.from, x.start) : x.start;
      const b = sel ? Math.min(sel.to, regionEnd(x, rt)) : regionEnd(x, rt);
      for (const t of all) if (t.group === g && t.id !== p.trackId) for (const y of listOf(t.id)) if (y.start < b - 1e-9 && regionEnd(y, rt) > a + 1e-9) add(t.id, y.id);
    }
    return picked;
  }
  // MIDI-effecten van een spoor (stap 6b van docs/pianoroll.md): het spoor waarvan het venster open is.
  const [midiFxWin, setMidiFxWin] = useState<string | null>(null);
  /** Het lagenvenster van dit spoor (docs/layers.md). */
  const [layersWin, setLayersWin] = useState<string | null>(null);
  /** Spoor waarvan het expression map-venster open is (articulation.ts). */
  const [artWin, setArtWin] = useState<string | null>(null);
  const [qz, setQz] = useState<null | { targets: ReturnType<typeof editTargets>; tr: Map<string, Transients>; base: SongData }>(null);
  /**
   * Tempo uit audio (docs/tempodetect.md). `adapt`: de tempokaart zo zetten dat de maatstrepen op de opname vallen (de
   * region wordt gewoon, niet elastisch, en schuift zo dat tel 1 op een hele maat valt). `follow`: de region volgt het tempo van het
   * project met een warp-marker op elke tel, tel 1 op de dichtstbijzijnde maatstreep.
   */
  async function detectTempo(trackId: string, r: Region, mode: "adapt" | "follow") {
    const tr = await transientsOf(r.takeId);
    if (!tr) return setNotice(QZ.needsApp);
    const d0 = dataRef.current;
    const map = timeMap(d0);
    const perBar = Math.max(1, Math.round(map.quartersIn(Math.floor(r.start))));
    const min = minStrength(70);
    const t: number[] = [];
    const s: number[] = [];
    for (let i = 0; i < tr.t.length; i++) {
      if (tr.s[i] < min) continue;
      t.push(tr.t[i]);
      s.push(tr.s[i]);
    }
    const b = detectBeats({ t, s }, r.offset, r.offset + r.length, perBar);
    if (!b) return setNotice(TD.none);
    // Maatsoort: wisselt de kaart binnen de region, dan die (meer maatsoorten per region); anders geraden uit de accenten.
    const startBar = Math.floor(r.start);
    const endBar = map.bar(map.sec(r.start) + r.length);
    const changes = map.meters.some((m) => m.bar > startBar && m.bar < endBar);
    const g = changes || !b.strength ? { perBar, phase: b.downbeat } : guessMeter(b.strength, perBar);
    const guessed = g.perBar !== perBar;
    const fromMap = (first: number) => (k: number) => (guessed ? g.perBar : Math.max(1, Math.round(map.quartersIn(first + k))));
    let downs = downbeatsFor(b.beats, g.phase, fromMap(startBar));
    let bars = Math.max(0, downs.length - 1);
    if (mode === "adapt") {
      const rt0 = rtimeOf(d0);
      const plain = r.elastic ? setElastic(r, false, rt0) : r;
      const secOf = (f: number) => map.sec(barAfterFile(rt0, plain, plain.start, f - plain.offset));
      // De region schuift zo dat de eerste maatstreep precies op een hele maat valt (nooit voor 0).
      const first = secOf(b.beats[g.phase]);
      let bar = Math.round(map.bar(first));
      if (map.sec(plain.start) + map.sec(bar) - first < 0) bar++;
      downs = downbeatsFor(b.beats, g.phase, fromMap(bar));
      bars = Math.max(0, downs.length - 1);
      const raw = downs.map(secOf);
      const shift = map.sec(bar) - raw[0];
      const startSec = map.sec(plain.start) + shift;
      // Een geraden maatsoort gaat in de kaart voor de maten van de region; daarna weer wat er stond.
      const meters = guessed ? meterSpan(map, bar, bar + bars, g.perBar, 4) : null;
      const map2 = meters ? timeMap({ bpm: d0.bpm, tempos: d0.tempos, meters }) : map;
      const res = adaptTempos(map2, raw.map((x) => x + shift));
      if (!res) return setNotice(TD.none);
      update((d) => {
        if (meters) d.meters = meters.length ? meters : undefined;
        d.bpm = res.bpm;
        d.tempos = res.tempos.length ? res.tempos : undefined;
        const m = timeMap(d);
        const first = tracksOf(d)[0].id;
        const list = regionsOf(d, takesRef.current, trackId, first).map((x) => (x.id === r.id ? { ...plain, start: m.bar(startSec) } : x));
        d.regions = { ...(d.regions ?? {}), [trackId]: list };
      }, "Detect tempo");
    } else {
      update((d) => {
        const rt = rtimeOf(d);
        const first = tracksOf(d)[0].id;
        let list = regionsOf(d, takesRef.current, trackId, first).map((x) => ({ ...x }));
        const x = list.find((y) => y.id === r.id);
        if (!x) return;
        const e = { bpm: b.bpm, ...(x.elastic?.mode ? { mode: x.elastic.mode } : {}), markers: followMarkers(b) };
        let next: Region = { ...x, elastic: e };
        // Tel 1 op de dichtstbijzijnde maatstreep.
        const qd = qOfFile(rt, next, downs[0]);
        let bar = Math.round(rt.map.barOfQ(qd));
        if (rt.map.qAt(next.start) + rt.map.qAt(bar) - qd < 0) bar++;
        next = { ...next, start: Math.max(0, rt.map.barOfQ(rt.map.qAt(next.start) + rt.map.qAt(bar) - qd)) };
        list = place(list.filter((y) => y.id !== r.id), next, rt);
        d.regions = { ...(d.regions ?? {}), [trackId]: list };
      }, "Detect tempo");
    }
    setNotice(TD.found(b.bpm, bars, guessed ? g.perBar : null));
  }
  async function openQuantize(trackId: string, r: Region | null) {
    const picked = quantizeTargets(trackId, r);
    if (!picked.length) return;
    const targets = editTargets(trackId, r ?? ({ id: "" } as Region), picked);
    const tr = new Map<string, Transients>();
    for (const id of new Set(targets.flatMap((t) => t.regions.map((x) => x.takeId)))) {
      const v = await transientsOf(id);
      if (!v) return setNotice(QZ.needsApp);
      tr.set(id, v);
    }
    setQz({ targets, tr, base: dataRef.current });
  }
  /** Kwantiseren op een stand van het project: eerst de knippen van een tijdselectie, dan de markers. */
  function quantizeInto(d: SongData, q: NonNullable<typeof qz>, o: QuantizeSettings) {
    const first = tracksOf(d)[0].id;
    const rt = rtimeOf(d);
    const lists = new Map<string, Region[]>();
    for (const t of q.targets) {
      let list = regionsOf(d, takesRef.current, t.trackId, first).map((x) => ({ ...x }));
      for (const c of t.cuts) list = splitRegion(list, c.id, c.at, rt, c.newId);
      lists.set(t.trackId, list);
    }
    const items = q.targets.flatMap((t) =>
      t.regions.map((x) => {
        const region = lists.get(t.trackId)!.find((y) => y.id === x.id) ?? x;
        return { region, onsets: transientsIn(q.tr.get(x.takeId)!, region.offset, region.offset + region.length, o.sensitivity) };
      }),
    );
    const res = quantizeAudio(items, rt, o, o.linked, o.mode);
    for (const [tid, list] of lists) d.regions = { ...(d.regions ?? {}), [tid]: list.map((x) => res.get(x.id) ?? x).sort((a, b) => a.start - b.start) };
  }
  /** Voorbeeld: de stand van het project zonder stap voor ongedaan maken (de motor laat het meteen horen). */
  function previewQuantize(o: QuantizeSettings | null) {
    if (!qz) return;
    if (!o) return setData(qz.base);
    const next = structuredClone(qz.base) as SongData;
    quantizeInto(next, qz, o);
    growToFit(next, takesRef.current);
    setData(next);
  }
  function commitQuantize(o: QuantizeSettings) {
    if (!qz) return;
    const q = qz;
    setQz(null);
    // Eerst terug naar de stand van voor het voorbeeld, dan als één stap (Ctrl+Z gaat in één keer terug).
    dataRef.current = q.base;
    setData(q.base);
    update((d) => quantizeInto(d, q, o), QZ.undo);
  }
  function cancelQuantize() {
    if (qz) setData(qz.base);
    setQz(null);
  }

  /** De PROCESS-regels in het menu van een region. */
  function processItems(trackId: string, r: Region): MenuItem[] {
    const off = !offlineOk() || offlineBusy;
    const hint = offlineOk() ? undefined : OFFLINE.needsApp;
    const num = async (ask: string, title: string, def: number) => {
      const v = await askText(ask, { title: title.replace("…", ""), value: String(def) });
      if (v === null) return null;
      const n = Number(v.replace(",", "."));
      return Number.isFinite(n) ? n : null;
    };
    return [
      { kind: "title", label: OFFLINE.processTitle },
      { label: OFFLINE.normalize, disabled: off, hint, onClick: async () => {
        const db = await num(OFFLINE.normalizeAsk, OFFLINE.normalize, -0.1);
        if (db !== null) void processAudio(trackId, r, "normalize", () => [{ type: "normalize", db: Math.min(0, Math.max(-60, db)) }]);
      } },
      { label: OFFLINE.gain, disabled: off, hint, onClick: async () => {
        const db = await num(OFFLINE.gainAsk, OFFLINE.gain, 3);
        if (db !== null) void processAudio(trackId, r, "gain", () => [{ type: "gain", db: Math.min(48, Math.max(-96, db)) }]);
      } },
      { label: OFFLINE.reverse, disabled: off, hint, onClick: () => void processAudio(trackId, r, "reverse", () => [{ type: "reverse" }], (x) => ({ fadeIn: x.fadeOut, fadeOut: x.fadeIn, fadeInShape: x.fadeOutShape, fadeOutShape: x.fadeInShape, gainLine: reverseLine(lineFrom(x.gainLine, x.offset, x.length), x.length) })) },
      { label: OFFLINE.fadeIn, disabled: off, hint, onClick: async () => {
        const ms = await num(OFFLINE.fadeAsk, OFFLINE.fadeIn, Math.round((r.fadeIn || 0.5) * 1000));
        if (ms !== null && ms > 0) void processAudio(trackId, r, "fadeIn", () => [{ type: "fadeIn", sec: ms / 1000 }], () => ({ fadeIn: 0 }));
      } },
      { label: OFFLINE.fadeOut, disabled: off, hint, onClick: async () => {
        const ms = await num(OFFLINE.fadeAsk, OFFLINE.fadeOut, Math.round((r.fadeOut || 0.5) * 1000));
        if (ms !== null && ms > 0) void processAudio(trackId, r, "fadeOut", () => [{ type: "fadeOut", sec: ms / 1000 }], () => ({ fadeOut: 0 }));
      } },
      { label: OFFLINE.stripSilence, disabled: off, hint, onClick: () => void stripSilence(trackId, r) },
      { label: OFFLINE.bounceRegions(editTargets(trackId, r).reduce((n, t) => n + t.regions.length, 0)), disabled: off, hint, onClick: () => {
        const t = editTargets(trackId, r).find((x) => x.trackId === trackId);
        if (!t?.regions.length) return;
        const from = Math.min(...t.regions.map((x) => x.start));
        const to = Math.max(...t.regions.map((x) => regionEnd(x, rtime)));
        if (t.cuts.length) applyEdits([t], []);
        void bounceTrackInPlace(trackId, { from, to, regionIds: new Set(t.regions.map((x) => x.id)), list: t.list });
      } },
    ];
  }

  function deleteTrack(id: string) {
    deleteTracks(chosen.has(id) ? [...chosen] : [id]);
  }
  // ---------------------------------------------------------------- opruimen
  // Verwijderen gooit nooit geluid weg (zie deleteTracks, removeTake). Hier wel: wat
  // het project niet meer gebruikt, voorgoed, na een rode vraag. Daarna is er geen
  // weg terug, dus de geschiedenis voor ongedaan maken gaat leeg.
  const [cleanOpen, setCleanOpen] = useState(false);
  const [cleanHidden, setCleanHidden] = useState(false);
  const [cleanRaw, setCleanRaw] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const trackIdSet = new Set(tracks.map((t) => t.id));
  const removedSet = new Set(data.removedTakes ?? []);
  // De take van een freeze hoort bij geen spoor, maar is in gebruik zolang een spoor ernaar wijst.
  // Freeze-takes en de gerekende takes van effecten per region horen bij hun spoor of region, niet bij opruimen.
  const freezeTakes = new Set([...tracks.flatMap((t) => (t.freeze ? [t.freeze.takeId] : [])), ...Object.values(data.regions ?? {}).flat().flatMap((r) => (r.fx?.take ? [r.fx.take] : []))]);
  const unusedTakes = allTakes.filter((t) => !freezeTakes.has(t.id) && (removedSet.has(t.id) || !trackIdSet.has(trackOfTake(t, firstTrackId))));
  const hiddenUnused = takes.filter((t) => !unusedTakes.includes(t) && tracks.some((tr) => tr.hiddenTakes?.includes(t.id)));
  const durOf = (list: Take[]) => {
    const sec = Math.round(list.reduce((n, t) => n + t.durationMs, 0) / 1000);
    return sec >= 60 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : `${sec} s`;
  };
  async function runCleanup() {
    const list = [...unusedTakes, ...(cleanHidden ? hiddenUnused : [])];
    if (!(await askConfirm(s.cleanupAsk, { title: s.cleanup, danger: true, ok: s.cleanupGo, cancel: s.askCancel }))) return;
    setCleaning(true);
    let bytes = 0;
    for (const t of list) {
      bytes += await store.purgeAudio(t).catch(() => 0);
      await store.deleteTake(t.id).catch(() => {});
      forgetTake(t.id);
    }
    if (cleanRaw && native) bytes += await projectFiles.clearRecordings().catch(() => 0);
    const ids = new Set(list.map((t) => t.id));
    // Ook de gegevens die bij weggegooide sporen hoorden (regions, comps, drumblokken).
    update((d) => {
      const keep = new Set(tracksOf(d).map((t) => t.id));
      d.removedTakes = (d.removedTakes ?? []).filter((id) => !ids.has(id));
      if (!d.removedTakes.length) delete d.removedTakes;
      for (const rec of [d.regions, d.comps, d.drumClips, d.midiClips, d.compByTrack] as (Record<string, unknown> | undefined)[]) {
        if (rec) for (const k of Object.keys(rec)) if (!keep.has(k)) delete rec[k];
      }
      for (const t of tracksOf(d)) if (t.hiddenTakes) t.hiddenTakes = t.hiddenTakes.filter((id) => !ids.has(id));
    });
    history.current = newHistory();
    await refreshTakes();
    setCleaning(false);
    setCleanOpen(false);
    setNotice(s.cleanupDone(list.length, bytes ? `${(bytes / 1048576).toFixed(1)} MB` : ""));
  }

  /** De instellingen van de klik (accent, alleen bij opnemen, volume): rechtsklik op het Click-spoor. */
  const openClickMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    ctx.open(e, [
                  { kind: "title", label: s.clickSettings },
                  { label: s.click, checked: click, onClick: () => setClick((v) => !v) },
                  { label: s.clickAccent, checked: clickAccent, onClick: () => setClickAccent((v) => !v) },
                  { label: s.onlyRecording, checked: clickRecOnly, onClick: () => setClickRecOnly((v) => !v) },
                  { kind: "sep" },
                  {
                    kind: "custom",
                    render: () => (
                      <ClickVolume
                        label={s.clickVolume}
                        db={data.mix?.click?.volumeDb ?? 0}
                        onChange={(db) => setMix("click", (x) => void (x.volumeDb = db))}
                      />
                    ),
                  },
                ]);
  };
  /** Het menu om een spoor toe te voegen, op de plek van de muis (rij onder de sporen, lege plek, mixer). */
  /**
   * De audio-editor openen op een region (dubbelklik of regionmenu). Gekozen regions samen, of zonder keuze de stukken van een
   * groep met "samen bewerken" die tegelijk liggen (editPartners): onder elkaar op één tijdas, markers fasevast.
   */
  function openAudioEditor(trackId: string, r: Region) {
    const key = keyR(trackId, r.id);
    const before = lastMulti.current && performance.now() - lastMulti.current.t < 800 ? lastMulti.current.set : null;
    const chosen = multi.size > 1 && multi.has(key) ? multi : before && before.size > 1 && before.has(key) ? before : null;
    if (chosen && chosen !== multi) setMulti(chosen);
    const keys = chosen ? [...chosen].filter((k) => k.startsWith("r:")) : [key, ...editPartners(key).filter((k) => k.startsWith("r:"))];
    setMidiEdit(null);
    setAudioEdit({ keys });
  }
  /** De regions in de audio-editor zoals ze nu zijn, in de volgorde van de sporen. */
  function audioRows(): EditorRow[] {
    if (!audioEdit) return [];
    const out: (EditorRow & { at: number })[] = [];
    for (const k of audioEdit.keys) {
      const [, tid, ...rest] = k.split(":");
      const id = rest.join(":");
      const at = tracks.findIndex((t) => t.id === tid);
      const r = at < 0 ? undefined : regionsOf(data, takes, tid, firstTrackId).find((x) => x.id === id);
      if (r) out.push({ trackId: tid, region: r, name: tracks[at].name, color: colorOfTrack(tid), at });
    }
    return out.sort((a, b) => a.at - b.at);
  }
  /** Regions in de audio-editor wijzigen: per region-id de nieuwe (markers), of een functie op elke region (kop). Eén undo-stap. */
  function editAudioRows(change: Map<string, Region> | ((r: Region) => Region), label: string) {
    const rows = audioRows();
    const ids = new Set(rows.map((x) => x.region.id));
    update((d) => {
      const first = tracksOf(d)[0].id;
      for (const tid of new Set(rows.map((x) => x.trackId))) {
        const list = regionsOf(d, takesRef.current, tid, first).map((x) => {
          if (!ids.has(x.id) || x.locked) return x;
          return change instanceof Map ? (change.get(x.id) ?? x) : change(x);
        });
        d.regions = { ...(d.regions ?? {}), [tid]: list };
      }
    }, label);
  }
  /** De piano roll van een MIDI-spoor open of dicht: het geselecteerde blok, of het eerste. */
  function toggleMidiEditor(trackId: string) {
    if (midiEdit?.trackId === trackId) return setMidiEdit(null);
    const list = data.midiClips?.[trackId] ?? [];
    const c = list.find((x) => selClip?.trackId === trackId && x.id === selClip.id) ?? list.find((x) => cursor >= x.start && cursor < x.start + x.bars) ?? list[0];
    if (c) return setMidiEdit({ trackId, clipId: c.id });
    const id = crypto.randomUUID();
    editAnyClips(trackId, (l) => [...l, { id, start: Math.max(0, Math.floor(cursor)), bars: 4, notes: [] } as MidiClip]);
    setMidiEdit({ trackId, clipId: id });
  }
  function setInstrument(trackId: string, inst: Instrument) {
    if (inst.type === "drums") return takeKit(trackId);
    updateTrack(trackId, (x) => {
      x.instrument = inst;
      // Een instrument dat geen laag kan hebben: de lagen gaan weg (undo zet ze terug).
      if (!layerable(inst)) {
        delete x.layers;
        delete x.layerMain;
      }
    });
    // Een instrument-plug-in: zijn venster zodra de motor hem geladen heeft.
    if (inst.type === "plugin") pendingEditor.current = { strip: trackId, id: `inst:${trackId}`, at: Date.now() };
  }
  /**
   * De eigen drumkit op een spoor. Zonder sequencer krijgt het spoor er een, met een eerste patroon als
   * blok over het hele stuk (of vanaf de cursor tot het eind, als er al iets op staat), en gaat de
   * sequencer open.
   */
  function takeKit(trackId: string) {
    const tr = tracks.find((t) => t.id === trackId);
    if (!tr) return;
    const fresh = !tr.drums;
    const kit = tr.drums ?? defaultKit(`${s.patternWord} 1`);
    update((d) => {
      // De kit is geen laag (zijn geluid gaat als stem): de lagen gaan weg (undo zet ze terug).
      d.tracks = tracksOf(d).map((t) => (t.id === trackId ? { ...t, instrument: { ...DRUM_KIT }, drums: kit, layers: undefined, layerMain: undefined } : t));
      if (fresh && !(d.drumClips?.[trackId]?.length)) {
        const busy = clipsIn(d, trackId).length > 0 || (d.regions?.[trackId]?.length ?? 0) > 0;
        const start = busy ? Math.max(0, Math.floor(cursor)) : 0;
        d.drumClips = { ...(d.drumClips ?? {}), [trackId]: [{ id: crypto.randomUUID(), patternId: kit.patterns[0].id, start, bars: Math.max(1, total - start) }] };
      }
    });
    setSelected(trackId);
    setDrumEditor(trackId);
    // In Mix (of vanuit het losse Mix-venster) zweeft de sequencer, anders zou hij niet te zien zijn.
    if (view !== "edit" && !drumFloat) {
      const w = Math.min(window.innerWidth - 40, 1060);
      setDrumFloat({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.18), w, h: 460 });
    }
  }
  /**
   * Patterns (knop in de balk, commando `patterns`, zoals de channel rack van FL Studio): de drumsequencer van het
   * gekozen spoor met de kit, anders van het eerste; zonder zo'n spoor komt er een spoor "Drums" bij met de kit en een
   * eerste patroon over het hele stuk. Nog eens: dicht.
   */
  function openPatterns() {
    if (drumEditor && tracks.some((t) => t.id === drumEditor && t.drums)) {
      setDrumEditor(null);
      return;
    }
    const kitTrack = (t: TrackSpec) => !!t.drums && !isBox(t) && !t.hidden;
    let id = (tracks.find((t) => t.id === selected && kitTrack(t)) ?? tracks.find(kitTrack))?.id;
    if (!id) {
      const newId = crypto.randomUUID();
      const kit = defaultKit(`${s.patternWord} 1`);
      update((d) => {
        d.tracks = [...tracksOf(d), { id: newId, name: s.drumTrackName, channel: 0, armed: false, instrument: { ...DRUM_KIT }, drums: kit }];
        d.drumClips = { ...(d.drumClips ?? {}), [newId]: [{ id: crypto.randomUUID(), patternId: kit.patterns[0].id, start: 0, bars: Math.max(1, total) }] };
      }, "Add drum track");
      setSelTracks(new Set([newId]));
      id = newId;
    }
    setSelected(id);
    setDrumEditor(id);
    if (view !== "edit" && !drumFloat) {
      const w = Math.min(window.innerWidth - 40, 1060);
      setDrumFloat({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.18), w, h: 460 });
    }
  }
  /** Het instrument van een spoor: het eigen instrument met een preset, de drumkit, of een instrument-plug-in. */
  function openInstrumentMenu(e: React.MouseEvent, tr: TrackSpec) {
    e.stopPropagation();
    ctx.open(e, instrumentItems(tr));
  }
  /** De regels van het instrumentmenu (ook voor het losse Mix-venster). */
  function instrumentItems(tr: TrackSpec, layer?: string): MenuItem[] {
    // Een laag kiezen (docs/layers.md): "add" voor een nieuwe, of het id van de laag die je vervangt. Geen drumkit.
    if (layer) return layerInstrumentItems(tr, layer);
    const cur = instrumentOf(tr, data) ?? DEFAULT_INSTRUMENT;
    if (native && enginePlugins() && !plugins.lib && !plugins.scanning) void checkPlugins().catch(() => {});
    const plugs = (plugins.lib?.plugins ?? pluginLibrary()?.plugins ?? []).filter((p) => !isEffectPlugin(p));
    const lays = layersOf(tr);
    return ([
      // Lagen: het venster, en een laag erbij als het instrument er een kan hebben.
      ...(layerable(tr.instrument)
        ? [
            ...(lays.length > 1 ? [{ label: LAYERS.layersItem, hint: String(lays.length), onClick: () => setLayersWin(tr.id) }] : []),
            ...(lays.length < MAX_LAYERS ? [{ label: `${LAYERS.add}…`, onClick: (e: React.MouseEvent) => ctx.open(e, layerInstrumentItems(tr, "add")) }] : []),
            { kind: "sep" as const },
          ]
        : []),
      // De sampler van dit spoor: het venster weer openen (een sampler maak je door een sample op de kop te slepen).
      ...(cur.type === "sampler" ? [{ label: SMP.menu, checked: true, onClick: () => setSamplerOpen(tr.id) }, { kind: "sep" as const }] : []),
      { kind: "title" as const, label: s.builtInSynth.toUpperCase() },
      ...SYNTH_PRESETS.map((p) => ({ label: PRESET_NAMES[p], checked: cur.type === "synth" && cur.preset === p, onClick: () => setInstrument(tr.id, { type: "synth", preset: p }) })),
      { label: instrumentName(DRUM_KIT), checked: cur.type === "drums", onClick: () => takeKit(tr.id) },
      // Instrument-plug-ins klinken pas met stap 3 van docs/midi.md; tot dan niet in het menu.
      ...(!INSTRUMENT_PLUGINS || !native || !enginePlugins() ? [] : [
      { kind: "sep" as const },
      { kind: "title" as const, label: s.instrumentPlugins.toUpperCase() },
      ...(cur.type === "plugin"
        ? [
            { label: cur.plugin.name, hint: cur.plugin.format.toUpperCase(), checked: true, onClick: () => openInsert(tr.id, `inst:${tr.id}`) },
            // A/B op de plug-in (abCompare.ts): twee toestanden om te vergelijken.
            { label: AB.switchTo(abSide(cur) === "a" ? "B" : "A"), hint: abSide(cur).toUpperCase(), onClick: () => void abInstrumentOf(tr.id, "switch") },
            { label: abSide(cur) === "a" ? AB.copyAB : AB.copyBA, onClick: () => void abInstrumentOf(tr.id, "copy") },
          ]
        : []),
      { label: `${s.instrumentPlugins}…`, hint: plugins.scanning ? s.fxScanning : plugs.length ? String(plugs.length) : undefined, onClick: () => setPluginPick({ mode: "instrument", strip: tr.id }) },
      ]),
      // Hardware: de noten naar een MIDI-uitgang (midictl.rs), met het kanaal ernaast.
      ...(!native || !midiStatusNow().outputs.length ? [] : [
      { kind: "sep" as const },
      { kind: "title" as const, label: MIDI_CTL.externalOut.toUpperCase() },
      ...midiStatusNow().outputs.map((o) => ({ label: o.name, checked: cur.type === "external" && cur.port === o.name, onClick: () => setInstrument(tr.id, { type: "external", port: o.name, channel: cur.type === "external" ? cur.channel : 0 }) })),
      ...(cur.type === "external" ? [{ kind: "choice" as const, label: MIDI_CTL.channel, options: Array.from({ length: 16 }, (_, i) => ({ label: String(i + 1), value: i })), value: cur.channel, onPick: (v: number | string) => setInstrument(tr.id, { ...cur, channel: Number(v) }) }] : []),
      ]),
      { kind: "sep" as const },
      { label: MFX.menu, hint: tr.midiFx?.length ? String(tr.midiFx.length) : undefined, onClick: () => setMidiFxWin(tr.id) },
      // Articulaties per noot (expression map): alleen voor een plug-in of extern instrument.
      ...(cur.type === "plugin" || cur.type === "external" ? [{ label: ART.menu, hint: tr.artMap?.arts.length ? String(tr.artMap.arts.length) : undefined, onClick: () => setArtWin(tr.id) }] : []),
      ...(tr.instrument ? [{ kind: "sep" as const }, { label: s.removeInstrument, onClick: () => updateTrack(tr.id, (x) => void delete x.instrument) }] : []),
    ] as MenuItem[]);
  }
  /** Een instrument voor een laag: een nieuwe ("add") of in plaats van laag `layer`. */
  function layerInstrumentItems(tr: TrackSpec, layer: string): MenuItem[] {
    const put = (inst: LayerInstrument) => {
      if (layer === "add") {
        addInstrumentLayer(tr.id, inst);
        setLayersWin(tr.id);
      } else updateTrack(tr.id, (x) => void Object.assign(x, setLayerInst(x, layer, inst)), "Replace layer");
    };
    const cur = layer === "add" ? null : layersOf(tr).find((l) => l.id === layer)?.inst;
    const plugs = (plugins.lib?.plugins ?? pluginLibrary()?.plugins ?? []).filter((p) => !isEffectPlugin(p));
    return [
      { kind: "title", label: layer === "add" ? LAYERS.addMenu : LAYERS.replaceMenu },
      ...SYNTH_PRESETS.map((p) => ({ label: PRESET_NAMES[p], checked: cur?.type === "synth" && cur.preset === p, onClick: () => put({ type: "synth", preset: p }) })),
      ...(!INSTRUMENT_PLUGINS || !native || !enginePlugins()
        ? []
        : [
            { kind: "sep" as const },
            { label: `${s.instrumentPlugins}…`, hint: plugs.length ? String(plugs.length) : undefined, onClick: () => setPluginPick({ mode: "instrument", strip: tr.id, layer }) },
          ]),
      ...(!native || !midiStatusNow().outputs.length
        ? []
        : [{ kind: "sep" as const }, { kind: "title" as const, label: MIDI_CTL.externalOut.toUpperCase() }, ...midiStatusNow().outputs.map((o) => ({ label: o.name, checked: cur?.type === "external" && cur.port === o.name, onClick: () => put({ type: "external", port: o.name, channel: 0 }) }))]),
    ] as MenuItem[];
  }
  /** Het menu van een laag in het lagenvenster: vervangen, als audio, weg. */
  function layerRowMenu(tr: TrackSpec, id: string, e: React.MouseEvent) {
    const l = layersOf(tr).find((x) => x.id === id);
    if (!l) return;
    ctx.open(e, [
      { kind: "title", label: instrumentName(l.inst).toUpperCase() },
      { label: LAYERS.replace, onClick: (ev: React.MouseEvent) => ctx.open(ev, layerInstrumentItems(tr, id)) },
      ...(native ? [{ label: LAYERS.bounce, onClick: () => void bounceTrackInPlace(tr.id, undefined, id) }] : []),
      { kind: "sep" },
      { label: LAYERS.remove, onClick: () => removeInstrumentLayer(tr.id, id) },
    ] as MenuItem[]);
  }
  function removeInstrumentLayer(trackId: string, id: string) {
    update((d) => {
      d.tracks = tracksOf(d).map((t) => (t.id === trackId ? removeLayer(t, id) : t));
    }, "Remove layer");
    const tr = tracksOf(dataRef.current).find((t) => t.id === trackId);
    if (tr && layersOf(tr).length <= 2) setLayersWin(null);
  }
  /** Klik op een laag: zijn venster (een plug-in, de sampler van de eerste laag), anders kiezen. */
  function openLayer(tr: TrackSpec, id: string, e: React.MouseEvent) {
    const l = layersOf(tr).find((x) => x.id === id);
    if (!l) return;
    if (l.inst.type === "plugin" && native && enginePlugins()) return openInsert(tr.id, l.instId, false, true);
    if (l.inst.type === "sampler" && l.main) return setSamplerOpen(tr.id);
    ctx.open(e, layerInstrumentItems(tr, id));
  }
  /** Het instrument heeft een eigen venster: een plug-in (in de app) of de drumsequencer. */
  const instrumentOpens = (tr: TrackSpec) => {
    const inst = instrumentOf(tr, data);
    return (inst?.type === "plugin" && native && enginePlugins()) || (inst?.type === "drums" && !!tr.drums);
  };
  /** Klik op het instrument: zijn venster openen, of (eigen synth) het menu. */
  function instrumentClick(tr: TrackSpec, e?: React.MouseEvent) {
    // Meer lagen: het lagenvenster (docs/layers.md).
    if (layered(tr)) return setLayersWin((w) => (w === tr.id ? null : tr.id));
    const inst = instrumentOf(tr, data);
    if (inst?.type === "sampler") return setSamplerOpen(tr.id);
    if (inst?.type === "plugin" && native && enginePlugins()) return openInsert(tr.id, `inst:${tr.id}`);
    if (inst?.type === "drums" && tr.drums) {
      setSelected(tr.id);
      setDrumEditor(tr.id);
      if (view !== "edit" && !drumFloat) {
        const w = Math.min(window.innerWidth - 40, 1060);
        setDrumFloat({ x: (window.innerWidth - w) / 2, y: Math.max(60, window.innerHeight * 0.18), w, h: 460 });
      }
      return;
    }
    if (e) openInstrumentMenu(e, tr);
  }
  function instrumentButton(tr: TrackSpec) {
    return (
      <button
        className={`instbtn ${tr.instrument ? "" : "auto"}`}
        title={s.instrumentWord}
        onClick={(e) => (layered(tr) ? (e.stopPropagation(), setLayersWin((w) => (w === tr.id ? null : tr.id))) : tr.instrument?.type === "plugin" && native && enginePlugins() ? (e.stopPropagation(), openInsert(tr.id, `inst:${tr.id}`)) : tr.instrument?.type === "sampler" ? (e.stopPropagation(), setSamplerOpen(tr.id)) : openInstrumentMenu(e, tr))} onContextMenu={(e) => { e.preventDefault(); openInstrumentMenu(e, tr); }}>
        <svg className="ico" viewBox="0 0 12 12" width="11" height="11"><rect x="0.5" y="2" width="11" height="8" rx="1" fill="none" stroke="currentColor" /><path d="M3.5 2v5M6 2v5M8.5 2v5" stroke="currentColor" strokeWidth="1.4" /></svg>
        {instrumentName(instrumentOf(tr, data) ?? undefined)}
        {layered(tr) && <span className="laycount" title={LAYERS.count(layersOf(tr).length)}>{layersOf(tr).length}</span>}
        {hasMidiFx(tr.midiFx) && <span className="mfxmark" title={MFX.title}>FX</span>}
      </button>
    );
  }
  /** De MIDI-effecten in de blokken schrijven (wat je hoorde wordt noten) en de keten leegmaken: één undo-stap. */
  function bakeFx(trackId: string) {
    update((d) => {
      const tr = tracksOf(d).find((t) => t.id === trackId);
      if (!tr || !d.midiClips?.[trackId]?.length) return;
      d.midiClips = { ...d.midiClips, [trackId]: bakeMidiFx(d, tr, tmap, noteId) };
      d.tracks = tracksOf(d).map((t) => {
        if (t.id !== trackId) return t;
        const c = { ...t };
        delete c.midiFx;
        return c;
      });
    }, MFX.bake);
    setNotice(MFX.baked);
  }
  function openAddMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (recording) return;
    ctx.open(e, [
      { kind: "title", label: s.addTrack.toUpperCase() },
      { label: s.monoTrack, hint: hot.label("newMono") || undefined, onClick: () => addTrack(false) },
      { label: s.stereoTrack, hint: hot.label("newStereo") || undefined, onClick: () => addTrack(true) },
      { label: s.groupTrack, onClick: () => addTrack(false, "group") },
      { label: FOLDERS.track, hint: hot.label("folderTracks") || undefined, onClick: () => addTrack(false, "folder") },
      { label: VCA.track, hint: hot.label("vcaTracks") || undefined, onClick: () => addTrack(false, "vca") },
      { kind: "sep" },
      { label: s.importAudioMenu, hint: hot.label("importAudio") || undefined, onClick: () => askImport() },
      { label: VIDEO.importMenu, hint: hot.label("importVideo") || undefined, onClick: () => videoInput.current?.click() },
    ]);
  }
  // ---------------------------------------------------------------- meer stukken tegelijk
  // Shift of Ctrl/Cmd bij een klik op een region of drumblok zet hem erbij (of haalt hem
  // eraf). Versleep je er een, dan schuift de rest live mee en landt alles even ver
  // verderop, in één stap (één keer Ctrl+Z zet het terug). Delete gooit ze samen weg.
  const [multi, setMulti] = useState<ReadonlySet<string>>(new Set());
  const [groupDrag, setGroupDrag] = useState<{ key: string; d: number } | null>(null);
  const addMods = useRef(false);
  useEffect(() => {
    const down = (e: PointerEvent) => void (addMods.current = e.shiftKey || e.metaKey || e.ctrlKey);
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, []);
  const keyR = (trackId: string, id: string) => `r:${trackId}:${id}`;
  const keyC = (trackId: string, id: string) => `c:${trackId}:${id}`;
  /** Een stuk aangeklikt: met Shift/Ctrl/Cmd erbij of eraf, anders alleen dit. */
  /** De keuze van vlak voor de laatste gewone klik: de eerste klik van een dubbelklik maakt er één van (audio-editor). */
  const lastMulti = useRef<{ set: ReadonlySet<string>; t: number } | null>(null);
  function pickItem(key: string) {
    if (!addMods.current) {
      if (multi.size > 1) lastMulti.current = { set: multi, t: performance.now() };
      // Een lid van een groep met "samen bewerken": de stukken op de andere leden in dezelfde tijd gaan mee.
      const p = editPartners(key);
      return setMulti(p.length ? new Set([key, ...p]) : new Set());
    }
    setMulti((m) => {
      const n = new Set(m);
      const cur = selRegion ? keyR(selRegion.trackId, selRegion.id) : selClip ? keyC(selClip.trackId, selClip.id) : null;
      if (cur) n.add(cur);
      if (n.has(key) && n.size > 1) n.delete(key);
      else n.add(key);
      return n;
    });
  }
  const inMulti = (key: string) => multi.size > 1 && multi.has(key);
  /** Bewerkgroepen (regions stap 6): de stukken op de andere leden van de groep die met `key` meegaan. */
  function editPartners(key: string): string[] {
    const groupOf = (tid: string) => {
      const g = groupIdOf(tid);
      return g && tracks.find((t) => t.id === g)?.editTogether ? g : null;
    };
    const spans: Span[] = [];
    for (const t of tracks) {
      if (!groupOf(t.id)) continue;
      for (const r of regionsOf(data, takes, t.id, firstTrackId)) spans.push({ key: keyR(t.id, r.id), track: t.id, start: r.start, end: regionEnd(r, rtime) });
      for (const c of clipsIn(data, t.id)) spans.push({ key: keyC(t.id, c.id), track: t.id, start: c.start, end: c.start + c.bars });
    }
    const item = spans.find((x) => x.key === key);
    return item ? partnersOf(item, spans, groupOf) : [];
  }
  /** Een rand verzet op een stuk uit de selectie: de andere gekozen stukken krijgen dezelfde rand (bewerkgroepen). */
  function trimMulti(srcKey: string, edge: "start" | "end", to: number, nextR: Region | null, nextC: AnyClip | null) {
    update((dd) => {
      const rtD = rtimeOf(dd);
      for (const k of multi) {
        const [kind, tid, id] = k.split(":");
        if (kind === "r") {
          const list = regionsOf(dd, takesRef.current, tid, firstTrackId);
          dd.regions = {
            ...(dd.regions ?? {}),
            [tid]: list.map((x) => {
              if (x.id !== id || x.locked) return x;
              if (k === srcKey && nextR) return nextR;
              const e = edgeFor(edge, to, { start: x.start, end: regionEnd(x, rtD) });
              if (e === null) return x;
              return edge === "start" ? trimRegionStart(x, e, rtD) : trimRegionEnd(x, e, rtD, sourceSeconds(x.takeId));
            }),
          };
        } else {
          putClips(dd, tid, clipsIn(dd, tid).map((c) => {
            if (c.id !== id) return c;
            if (k === srcKey && nextC) return nextC;
            const e = edgeFor(edge, to, { start: c.start, end: c.start + c.bars });
            if (e === null) return c;
            return edge === "start" ? clipStartTo(c, e, timeMap(dd)) : clipEndTo(c, e);
          }));
        }
      }
    }, "Trim");
  }
  /** Hoe ver een geselecteerd stuk meeschuift terwijl een ander gesleept wordt. */
  const followOf = (key: string) => (groupDrag && groupDrag.key !== key && inMulti(key) ? groupDrag.d : 0);
  /** Alles in de selectie `d` maten verschuiven, in één wijziging. */
  /** Een fade op alle gekozen regions: dezelfde lengte en vorm als die je net sleepte. */
  function fadeMulti(src: Region, mode: "fadeIn" | "fadeOut", srcKey?: string) {
    const shapeKey = mode === "fadeIn" ? "fadeInShape" : "fadeOutShape";
    // Bewerkgroepen: de partners krijgen de fade op dezelfde plek in de tijd (fadeFor), de rest dezelfde lengte.
    const partners = new Set(srcKey ? editPartners(srcKey) : []);
    const keys = new Set([...multi, ...partners, ...(srcKey ? [srcKey] : [])]);
    update((dd) => {
      const rtD = rtimeOf(dd);
      const map = timeMap(dd);
      const srcStart = map.sec(src.start);
      const srcEnd = map.sec(regionEnd(src, rtD));
      const edge = mode === "fadeIn" ? srcStart + src.fadeIn : srcEnd - src.fadeOut;
      for (const k of keys) {
        const [kind, trackId, id] = k.split(":");
        const list = kind === "r" ? regionsOf(dd, takesRef.current, trackId, firstTrackId) : undefined;
        if (!list?.length) continue;
        dd.regions = { ...(dd.regions ?? {}), [trackId]: list };
        dd.regions![trackId] = list.map((x) => {
          if (x.id !== id || x.locked) return x;
          if (k === srcKey) return src;
          let len = mode === "fadeIn" ? src.fadeIn : src.fadeOut;
          if (partners.has(k)) {
            const f = fadeFor(mode, edge, { start: map.sec(x.start), end: map.sec(regionEnd(x, rtD)) });
            if (f === null) return x;
            len = f;
          }
          const y = mode === "fadeIn" ? setFades(x, len, x.fadeOut) : setFades(x, x.fadeIn, len);
          if (src[shapeKey]) y[shapeKey] = src[shapeKey];
          else delete y[shapeKey];
          return y;
        });
      }
    }, "Fades");
  }
  function moveMulti(d: number) {
    update((dd) => {
      for (const k of multi) {
        const [kind, trackId, id] = k.split(":");
        if (kind === "r") {
          const list = dd.regions?.[trackId];
          if (list) dd.regions![trackId] = list.map((x) => (x.id === id && !x.locked ? { ...x, start: Math.max(0, x.start + d) } : x));
        } else {
          const list = clipsIn(dd, trackId);
          if (list.length) putClips(dd, trackId, list.map((x) => (x.id === id ? { ...x, start: Math.max(0, x.start + d) } : x)));
        }
      }
    }, "Move");
  }
  // ---------------------------------------------------------------- bewerken op een tijdselectie
  // Een tijdselectie geldt voor de geselecteerde sporen (slepen over meer banen kiest
  // die banen erbij, zoals in Pro Tools en Ableton). Wat erin ligt licht op als
  // geselecteerd; Ctrl/Cmd+D dupliceert het, Delete wist dat stuk tijd.
  const rangeTracks = sel ? tracks.filter((t) => chosen.has(t.id) && !isBox(t)) : [];
  const inRange = (trackId: string, start: number, end: number) =>
    !!sel && rangeTracks.some((t) => t.id === trackId) && overlaps(start, end, sel.from, sel.to);
  /** Ligt er iets (region of drumblok) binnen de selectie op de geselecteerde sporen? */
  const rangeHasContent = () =>
    !!sel &&
    rangeTracks.some((t) =>
      clipsIn(data, t.id).some((c) => overlaps(c.start, c.start + c.bars, sel.from, sel.to)) ||
      (hasRegions(t) && regionsOf(data, takes, t.id, firstTrackId).some((r) => overlaps(r.start, regionEnd(r, rtime), sel.from, sel.to))),
    );
  /**
   * Ctrl/Cmd+D. Met een tijdselectie: wat erin ligt direct achter de selectie, en de
   * selectie schuift mee (nog eens drukken herhaalt verder). Anders de geselecteerde
   * regions en drumblokken, verschoven over hun eigen lengte.
   */
  function duplicateSelection() {
    if (view !== "edit" || recordingRef.current) return;
    const id = () => crypto.randomUUID();
    if (sel) {
      const len = sel.to - sel.from;
      if (len <= 1e-6 || !rangeHasContent()) return;
      const ids = rangeTracks.map((t) => t.id);
      update((d) => {
        const rtD = rtimeOf(d);
        for (const tid of ids) {
          const tr = tracksOf(d).find((t) => t.id === tid);
          if (isClipTrack(tr)) {
            const res = duplicateClipsIn(clipsIn(d, tid), sel.from, sel.to, len, rtD.map, id);
            if (res.ids.length) putClips(d, tid, res.list);
          }
          if (hasRegions(tr)) {
            const res = duplicateRegionsIn(regionsOf(d, takesRef.current, tid, firstTrackId), sel.from, sel.to, len, rtD, id);
            if (res.ids.length) d.regions = { ...(d.regions ?? {}), [tid]: res.list };
          }
        }
      }, "Duplicate");
      setSel({ from: sel.to, to: sel.to + len });
      setCursor(sel.to);
      setMulti(new Set());
      setSelRegion(null);
      setSelClip(null);
      return;
    }
    // Losse stukken: de multi-selectie, of anders het ene geselecteerde stuk.
    const keys = multi.size > 1 ? [...multi] : selRegion ? [keyR(selRegion.trackId, selRegion.id)] : selClip ? [keyC(selClip.trackId, selClip.id)] : [];
    if (!keys.length) return;
    const items = keys.flatMap((k) => {
      const [kind, trackId, iid] = k.split(":");
      if (kind === "c") {
        const c = clipsIn(data, trackId).find((x) => x.id === iid);
        return c ? [{ kind, trackId, id: iid, start: c.start, end: c.start + c.bars }] : [];
      }
      const r = regionsOf(data, takes, trackId, firstTrackId).find((x) => x.id === iid);
      return r ? [{ kind, trackId, id: iid, start: r.start, end: regionEnd(r, rtime) }] : [];
    });
    if (!items.length) return;
    const shift = Math.max(...items.map((x) => x.end)) - Math.min(...items.map((x) => x.start));
    if (shift <= 1e-6) return;
    // De id's van de kopieën vooraf, zodat ze meteen geselecteerd kunnen worden
    // (update rekent pas later, binnen de state-updater).
    const copyId = new Map(items.map((x) => [`${x.kind}:${x.trackId}:${x.id}`, crypto.randomUUID()]));
    const fresh = items.map((x) => `${x.kind}:${x.trackId}:${copyId.get(`${x.kind}:${x.trackId}:${x.id}`)}`);
    update((d) => {
      const rtD = rtimeOf(d);
      for (const tid of new Set(items.map((x) => x.trackId))) {
        const regIds = items.filter((x) => x.trackId === tid && x.kind === "r").map((x) => x.id);
        const clipIds = items.filter((x) => x.trackId === tid && x.kind === "c").map((x) => x.id);
        if (regIds.length) {
          d.regions = { ...(d.regions ?? {}), [tid]: duplicateRegions(regionsOf(d, takesRef.current, tid, firstTrackId), regIds, shift, rtD, (o) => copyId.get(`r:${tid}:${o}`)!).list };
        }
        if (clipIds.length) {
          putClips(d, tid, duplicateClips(clipsIn(d, tid), clipIds, shift, rtD.map, (o) => copyId.get(`c:${tid}:${o}`)!).list);
        }
      }
    }, "Duplicate");
    // De kopieën zijn nu geselecteerd, zodat nog eens Ctrl+D verder herhaalt.
    const [kind, trackId, first] = (fresh[0] ?? "").split(":");
    setMulti(new Set(fresh));
    setSelRegion(kind === "r" ? { trackId, id: first } : null);
    setSelClip(kind === "c" ? { trackId, id: first } : null);
  }
  /** Delete met een tijdselectie: dat stuk tijd weg op de geselecteerde sporen. */
  function clearRange() {
    if (!sel) return;
    const id = () => crypto.randomUUID();
    const ids = rangeTracks.map((t) => t.id);
    update((d) => {
      const rtD = rtimeOf(d);
      for (const tid of ids) {
        const tr = tracksOf(d).find((t) => t.id === tid);
        if (isClipTrack(tr) && clipsIn(d, tid).length) putClips(d, tid, clearClipsIn(clipsIn(d, tid), sel.from, sel.to, rtD.map, id));
        if (hasRegions(tr)) {
          d.regions = { ...(d.regions ?? {}), [tid]: clearRegionsIn(regionsOf(d, takesRef.current, tid, firstTrackId), sel.from, sel.to, rtD, id) };
        }
      }
      // Shuffle: het stuk tijd dicht, op deze sporen of op alle sporen.
      if (editMode.shuffle) rippleClose(d, editMode.all ? rippleIds(d, "") : ids, [{ from: sel.from, to: sel.to }]);
    }, editMode.shuffle ? "Shuffle clear" : "Clear selection");
    setSelRegion(null);
    setSelClip(null);
  }
  /** Was de laatste klik op een spoor (kop of lijst)? Dan verwijdert Delete het spoor. */
  const [trackFocus, setTrackFocus] = useState(false);
  /** Na verwijderen: een melding met Undo. */
  const [undoNote, setUndoNote] = useState<string | null>(null);
  useEffect(() => {
    if (!undoNote) return;
    const t = setTimeout(() => setUndoNote(null), 10_000);
    return () => clearTimeout(t);
  }, [undoNote]);

  const mainRef = useRef<HTMLSpanElement>(null);
  const subRef = useRef<HTMLSpanElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  /** De playhead in de staande Edit-stand: een lijn die naar beneden loopt. */
  const vheadRef = useRef<HTMLDivElement>(null);
  const transport = useRef<Transport | null>(null);
  const comps = useRef<CompTransport[]>([]);
  /** Afspelen via de motor van de desktop-app: aan, en wat er nu loopt. */
  const captureCfg = useCaptureSettings();
  const [nativeHere, nativeAvailable, setNative, nativeState] = useNativePlayback();
  /** Een extra venster stuurt de motor niet aan: dat doet het hoofdvenster. */
  const native = follower ? false : nativeHere;
  const plugins = usePluginLibrary();
  const [lowLatency, setLowLatency, llInfo] = useLowLatency();
  // Na een herstart van de motor (Low Latency Mode, Setup > Audio) alles wat hij moet weten opnieuw.
  const engineEpoch = useEngineEpoch();
  const nativeRun = useRef<{ sr: number; map: TimeMap; from: number; looping: boolean; loopFrames?: LoopFrames | null; unwatch: () => void } | null>(null);
  /** Wat de motor teruggaf bij het stoppen: de opname, als die liep. */
  const nativeStopped = useRef<Promise<EngineRecording | null> | null>(null);
  /** Een opname via de motor: het bestand, welke ingangen erin staan, en het bereik. */
  const nativeRec = useRef<{ path: string; union: number[]; midi: string[]; from: number; to: number; looping: boolean; sr: number; map: TimeMap; punch?: PunchRange } | null>(null);
  /** Hoeveel ingangen de motor heeft, voor de keuze per spoor. */
  const [engineInputs, setEngineInputs] = useState(0);
  useEffect(() => setTunerInputs(engineInputs), [engineInputs]);
  // Het stemapparaat luistert naar de ingang van het gekozen spoor, anders van het eerste scherpe.
  const tunerCh = (tracks.find((x) => x.id === selected && !x.kind) ?? tracks.find((x) => x.armed))?.channel ?? null;
  useEffect(() => {
    if (follower) return;
    setTunerTrackChannel(tunerCh);
  }, [tunerCh, follower]);
  /** Uitgangen van de kaart (cue-mixen, docs/cue.md); 0 zolang de motor niets meldde. */
  const [engineOutputs, setEngineOutputs] = useState(0);
  /** De namen die de kaart aan zijn kanalen geeft (docs/channelnames.md); leeg bij een oude app of zonder namen. */
  const [inNames, setInNames] = useSameList();
  const [outNames, setOutNames] = useSameList();

  // Automation opnemen (autoWrite.ts): één schrijver per venster; wat hij nodig heeft
  // van het project staat in `autoEnv` (elke render bijgewerkt, zie het blok automation).
  const autoEnv = useRef<WriterEnv | null>(null);
  const [autoWriter] = useState(
    () =>
      new AutoWriter({
        modeOf: (o) => autoEnv.current?.modeOf(o),
        lanesOf: (o) => autoEnv.current?.lanesOf(o),
        staticOf: (id) => autoEnv.current?.staticOf(id) ?? 0,
        paramOf: (id) => autoEnv.current?.paramOf(id) ?? null,
        writeKeys: (o) => autoEnv.current?.writeKeys(o) ?? [],
        barDur: () => autoEnv.current?.barDur() ?? 2,
        preview: (l) => autoEnv.current?.preview(l),
        commit: (l, latch) => autoEnv.current?.commit(l, latch),
      }),
  );
  /** Play begon: de eerste plek van de playhead begint de pas. */
  const autoBegin = useRef(false);
  // Tijd naar pixel rekent altijd met de stand van nu (zoom, tempokaart, breedte van het beeld). De callbacks van het
  // afspelen (onTick van de browser, watchEngine van de motor) worden bij Play gemaakt en houden hun functies vast;
  // rekenden die met `barW` uit hun closure, dan liep de playhead na inzoomen op de oude schaal door en schoof het
  // meeschuiven het beeld naar de verkeerde plek (Jasper, 6-12-2026). Dus nooit `barW` of `tmap` in een closure van
  // het afspelen: lees `viewNow`.
  const viewNow = useRef({ barW, tmap, viewW });
  viewNow.current = { barW, tmap, viewW };
  const showPos = useCallback(
    (pos: number) => {
      const { barW, tmap } = viewNow.current;
      // Knoppen volgen hun lijn op deze plek; de schrijver schrijft hier.
      if (autoBegin.current) {
        autoBegin.current = false;
        autoWriter.begin(pos);
      } else autoWriter.tick(pos);
      setAutoBar(pos);
      // Het videovenster volgt de playhead (src/lib/video.ts).
      setVideoClock(tmap.sec(pos), !!(transport.current || nativeRun.current));
      if (mainRef.current) mainRef.current.textContent = formatBbt(pos, tmap);
      if (subRef.current) subRef.current.textContent = formatMinSec(pos, tmap);
      if (headRef.current) headRef.current.style.transform = `translateX(${pos * barW}px)`;
      if (vheadRef.current) vheadRef.current.style.transform = `translateY(${pos * barW}px)`;
    },
    [autoWriter],
  );
  useEffect(() => showPos(cursor), [cursor, showPos]);
  // Zoom of tempokaart veranderd: de playhead meteen op de nieuwe schaal, op de plek die nu klinkt (tijdens het
  // spelen niet terug naar de cursor), in hetzelfde beeld als de nieuwe maatstrepen.
  useLayoutEffect(() => {
    showPos(playingRef.current ? (lastPos.current ?? cursorRef.current) : cursorRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barW, tmap]);
  /** Loopt de playhead uit beeld, dan een pagina verder, zoals in Pro Tools. */
  function keepInView(at: number) {
    const el = editRef.current;
    const { barW, viewW } = viewNow.current;
    if (!el || !viewW) return;
    const x = at * barW;
    if (layoutRef.current.vertical) {
      // Staand: de tijd loopt naar beneden, dus een pagina omlaag.
      const head = 150;
      const viewH = el.clientHeight - head;
      if (x > el.scrollTop + viewH - 24 || x < el.scrollTop) el.scrollTop = Math.max(0, x - 24);
      return;
    }
    // Uiterlijk (docs/themes.md): de playhead in het midden en de tijdlijn schuift, of per pagina.
    if (playingRef.current && document.documentElement.dataset.scroll === "center") el.scrollLeft = Math.max(0, x - viewW / 2);
    else if (x > el.scrollLeft + viewW - 24 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 24);
  }
  // De tijdlijn wordt breder of smaller (een paneel open of dicht, de koppen naar de andere kant) terwijl
  // er niet gespeeld wordt: cursor en playhead opnieuw neerzetten en in beeld houden. Anders stonden ze
  // tot de volgende klik op hun oude plek, met de koppen rechts dwars door de kolom van de spoorkoppen.
  const placedFor = useRef("");
  useEffect(() => {
    const key = `${viewW}|${layout.headers}|${layout.vertical ? 1 : 0}`;
    if (placedFor.current === key) return;
    const first = !placedFor.current;
    placedFor.current = key;
    if (first || !viewW) return;
    const at = lastPos.current ?? cursorRef.current;
    showPos(at);
    keepInView(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewW, layout.headers, layout.vertical]);

  // ---------------------------------------------------------------- ingang
  // De ingang gaat open zodra er een spoor scherpstaat, zodat de meter meteen
  // laat zien of er iets binnenkomt. Eén poging per samenstelling.
  const rec = useRecorder();
  const [recording, setRecording] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Een handeling die de motor nodig had terwijl hij uit stond (engineOff.ts).
  useEffect(() => {
    const on = () => setNotice(s.engineOff);
    window.addEventListener("studio:engine-off", on);
    return () => window.removeEventListener("studio:engine-off", on);
  }, [s.engineOff]);
  // Plug-ins van anderen: hun toestand gaat het project in (elke keer dat ze melden
  // dat hij veranderde, en bij het sluiten van hun venster), undo zet hem terug in
  // de plug-in, en een crash van de host krijgt een melding.
  const [pluginStatus, setPluginStatus] = useState<PluginStatus | null>(null);
  const pluginSynced = useRef(new Map<string, string | undefined>());
  const pendingEditor = useRef<{ strip: string; id: string; at: number } | null>(null);
  const pluginInserts = (d: SongData) =>
    [
      ...tracksOf(d).flatMap((t) => (t.inserts ?? []).map((e) => [t.id, e] as const)),
      ...(d.mix?.masterInserts ?? []).map((e) => ["__master", e] as const),
      // Een instrument-plug-in heet in de motor "inst:<spoor>" (het eerste vak van de keten), een instrumentlaag
      // "inst:<spoor>:<laag>" (docs/layers.md).
      ...tracksOf(d).flatMap((t) =>
        t.instrument?.type === "plugin"
          ? [[t.id, { id: `inst:${t.id}`, type: "plugin", params: {}, plugin: t.instrument.plugin, state: t.instrument.state } as unknown as Effect] as const]
          : [],
      ),
      ...tracksOf(d).flatMap((t) =>
        layered(t)
          ? layersOf(t).filter((l) => !l.main && l.inst.type === "plugin").map((l) => [t.id, { id: l.instId, type: "plugin", params: {}, plugin: (l.inst as Extract<Instrument, { type: "plugin" }>).plugin, state: (l.inst as Extract<Instrument, { type: "plugin" }>).state } as unknown as Effect] as const)
          : [],
      ),
    ].filter(([, e]) => e.type === "plugin");
  const hasPlugins = pluginInserts(data).length > 0;
  function storePluginState(id: string, state: string) {
    pluginSynced.current.set(id, state);
    const where = pluginInserts(dataRef.current).find(([, e]) => e.id === id);
    if (!where || where[1].state === state) return;
    if (id.startsWith("inst:")) {
      const lay = parseInstId(id);
      if (lay && lay.layer !== MAIN) {
        updateTrack(where[0], (x) => void (x.layers = (x.layers ?? []).map((l) => (l.id === lay.layer && l.inst.type === "plugin" ? { ...l, inst: { ...l.inst, state } } : l))));
        return;
      }
      updateTrack(where[0], (x) => void (x.instrument?.type === "plugin" && (x.instrument = { ...x.instrument, state })));
      return;
    }
    editInserts(where[0], (l) => l.map((x) => (x.id === id ? { ...x, state } : x)));
  }
  async function fetchPluginState(id: string) {
    const state = await engine.pluginState(id).catch(() => null);
    if (state) storePluginState(id, state);
    // ARA: ook de bewerkingen op de regions (een verschoven noot in Melodyne), in het project.
    const where = pluginInserts(dataRef.current).find(([, e]) => e.id === id);
    if (where && isAraEffect(where[1])) {
      const archive = await engine.araArchive(id).catch(() => null);
      if (archive && archive !== where[1].ara?.archive) editInserts(where[0], (l) => l.map((x) => (x.id === id ? { ...x, ara: { archive } } : x)));
    }
  }
  /** ARA: een region openen in de ARA-plug-in van zijn spoor; zonder ARA-insert eerst `p` als eerste insert. */
  function editInAra(trackId: string, r: Region, p?: PluginInfo) {
    const tr = tracks.find((t) => t.id === trackId);
    if (!tr) return;
    const cur = araInsert(tr);
    if (cur) {
      openInsert(trackId, cur.id);
      setTimeout(() => void engine.araSelect(cur.id, r.id).catch(() => {}), 400);
      return;
    }
    if (!p) return;
    pickPlugin(p, { mode: "effect", strip: trackId });
    araSelectAfter.current = { id: r.id, track: trackId };
  }
  const araSelectAfter = useRef<{ id: string; track: string } | null>(null);
  /** De ARA-regels van het regionmenu: de plug-in van het spoor, of de ARA-plug-ins die er zijn. */
  function araItems(trackId: string, r: Region): MenuItem[] {
    if (!native || !enginePlugins()) return [];
    const tr = tracks.find((t) => t.id === trackId);
    const cur = tr ? araInsert(tr) : null;
    if (cur) return [{ label: ARA.editIn(cur.plugin.name), onClick: () => editInAra(trackId, r) }];
    if (!plugins.lib && !plugins.scanning) void checkPlugins().catch(() => {});
    const list = groupPlugins((plugins.lib?.plugins ?? pluginLibrary()?.plugins ?? []).filter((p) => araFeature(p.features))).slice(0, 6);
    return list.map((g) => ({ label: ARA.editIn(g.name), onClick: () => editInAra(trackId, r, g.versions[0]) }));
  }
  useEffect(() => {
    if (!native || !hasPlugins || !enginePlugins()) return;
    let live = true;
    // Nooit twee tegelijk: antwoordt een plug-in niet, dan stapelden de vragen zich elke seconde op.
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      await look().catch(() => {});
      busy = false;
    };
    const look = async () => {
      const st = await engine.pluginStatus().catch(() => null);
      if (!live || !st) return;
      setPluginStatus(st);
      if (st.crashed) setNotice(s.fxPluginCrashed);
      for (const p of st.plugins) {
        if (!p.error && !pluginSynced.current.has(p.id)) pluginSynced.current.set(p.id, pluginInserts(dataRef.current).find(([, e]) => e.id === p.id)?.[1].state);
      }
      for (const id of st.dirty) if (live) await fetchPluginState(id);
      // Automation van plug-ins: de parameters van elke geladen plug-in, één keer per insert (app 0.186.0).
      forgetPluginParams(new Set(st.plugins.map((p) => p.id)));
      for (const p of st.plugins) {
        if (p.error || !p.name || paramsAsked.current.has(p.id)) continue;
        paramsAsked.current.add(p.id);
        void engine.pluginParams(p.id).then((list) => setPluginParams(p.id, list)).catch(() => paramsAsked.current.delete(p.id));
      }
      const want = pendingEditor.current;
      if (want && Date.now() - want.at < 30_000) {
        const p = st.plugins.find((x) => x.id === want.id);
        // Pas als hij echt geladen is (naam bekend) of niet laden kon; daarvoor opent er nog geen venster.
        if (p && (p.name || p.error)) {
          pendingEditor.current = null;
          if (p.error) setOpenFx({ strip: want.strip, id: want.id });
          else openInsert(want.strip, want.id, true);
          // ARA: de region die "Edit in" vroeg meteen tonen.
          const sel = araSelectAfter.current;
          if (sel && sel.track === want.strip && !p.error) {
            araSelectAfter.current = null;
            setTimeout(() => void engine.araSelect(want.id, sel.id).catch(() => {}), 400);
          }
        }
      }
    };
    const t = setInterval(() => void tick(), 1000);
    void tick();
    return () => {
      live = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, hasPlugins]);
  const paramsAsked = useRef(new Set<string>());
  // Opnieuw tekenen als er parameters binnenkomen (baankeuze en namen).
  useSyncExternalStore(subscribePluginParams, pluginParamsVersion, pluginParamsVersion);
  // Aanrakingen in het venster van een plug-in: zoals een eigen knop (Touch, Latch, Write, Trim volgen ze).
  useEffect(() => {
    if (!native || !hasPlugins || !enginePlugins()) return;
    let live = true;
    let busy = false;
    let unknown = 0;
    const ownerOf = (fx: string) => {
      const d = dataRef.current;
      if (fx.startsWith("inst:")) return fx.slice(5);
      if ((d.mix?.masterInserts ?? []).some((e) => e.id === fx)) return "__master";
      return tracksOf(d).find((t) => (t.inserts ?? []).some((e) => e.id === fx))?.id ?? null;
    };
    const t = setInterval(() => {
      if (busy || unknown > 2) return;
      busy = true;
      void engine
        .pluginTouches()
        .then((list) => {
          if (!live) return;
          for (const x of list) {
            const owner = ownerOf(x.id);
            setPluginParamValue(x.id, x.param, x.value);
            if (!owner) continue;
            const id = autoId(owner, fxKey(x.id.startsWith("inst:") ? INST_FX : x.id, String(x.param)));
            if (x.phase === 1) touchStart(id, x.value);
            else if (x.phase === 2) touchEnd(id);
            else touchMove(id, x.value);
          }
        })
        // Een app van voor 0.186.0 kent het commando niet: na een paar keer niet meer vragen.
        .catch(() => void unknown++)
        .finally(() => void (busy = false));
    }, 40);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [native, hasPlugins]);
  // Undo en redo: staat er een andere toestand in het project, dan gaat die naar de plug-in.
  useEffect(() => {
    if (!native || !enginePlugins()) return;
    for (const [, e] of pluginInserts(data)) {
      if (!e.state || !pluginSynced.current.has(e.id) || pluginSynced.current.get(e.id) === e.state) continue;
      pluginSynced.current.set(e.id, e.state);
      void engine.pluginSetState(e.id, e.state).catch(() => {});
    }
  }, [data, native]);
  // Een melding verdwijnt vanzelf na twaalf seconden (of eerder met ×).
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 12_000);
    return () => clearTimeout(t);
  }, [notice]);
  /** Welke sporen je nu meeluistert. Bewust niet in het stuk: zie song.ts. */
  const [monitoring, setMonitoring] = useState<ReadonlySet<string>>(new Set());
  const armedKey = tracks.filter((tr) => tr.armed).map((tr) => `${tr.id}:${tr.channel}`).join(",");
  const tried = useRef("");
  const connect = rec.connect;
  useEffect(() => {
    // Met de eigen motor opent die de ingang; de browser vraagt dan niets.
    // In de app nooit de browser: daar bestaat navigator.mediaDevices niet, en de motor is de weg.
    if (native || hasEngine() || follower || !armedKey || tried.current === armedKey) return;
    tried.current = armedKey;
    void connect();
  }, [armedKey, connect, native]);
  // Eigen motor: bij scherpstellen of meeluisteren de ingang van de motor open, en de meters lezen.
  const engineInputKey = native ? `${armedKey}|${monitoring.size}` : "";
  useEffect(() => {
    if (!engineInputKey || engineInputKey === "|0") return;
    void engineEpoch;
    let live = true;
    let unwatch = () => {};
    void ensureEngine(true)
      .then((info) => {
        if (!live) return;
        setEngineInputs(info.inputChannels);
        setEngineOutputs(info.outputChannels);
        setInNames(info.inputNames ?? []);
        setOutNames(info.outputNames ?? []);
        unwatch = watchEngine();
      })
      .catch((e) => live && setNotice(`${s.nativeFailed}: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
      unwatch();
    };
  }, [engineInputKey, s.nativeFailed, engineEpoch]);
  // De uitgangen van de kaart (cue-mixen, docs/cue.md): ook zonder scherp spoor, dus zonder de ingang open te zetten.
  useEffect(() => {
    if (!native) return;
    void engineEpoch;
    let live = true;
    void ensureEngine(false)
      .then((info) => {
        if (!live) return;
        setEngineOutputs(info.outputChannels);
        setOutNames(info.outputNames ?? []);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [native, engineEpoch]);

  const gainKey = tracks.filter((tr) => (tr.kind ?? "audio") === "audio").map((tr) => `${tr.channel}:${tr.gainDb ?? 0}`).join(",");
  const setGain = rec.setGain;
  useEffect(() => {
    for (const pair of gainKey.split(",")) {
      const [channel, db] = pair.split(":");
      setGain(Number(channel), Number(db));
      if (native && engineInputs) void engine.setInputGain(Number(channel), Number(db)).catch(() => {});
    }
  }, [gainKey, setGain, native, engineInputs, engineEpoch]);

  const monitorKey = tracks.filter((tr) => (tr.kind ?? "audio") === "audio" && !instrumentOf(tr, data)).map((tr) => `${tr.channel}:${monitoring.has(tr.id) ? 1 : 0}`).join(",");
  const setMonitor = rec.setMonitor;
  const inputOpen = rec.open;
  useEffect(() => {
    if (native) return;
    for (const pair of monitorKey.split(",")) {
      const [channel, on] = pair.split(":");
      setMonitor(Number(channel), on === "1");
    }
  }, [monitorKey, inputOpen, setMonitor, native]);
  // Eigen motor: meeluisteren naar elk spoor dat aan staat, met zijn fader, pan en
  // demp, en de master erover. Oudere apps (voor 0.9.0) kennen alleen het eerste spoor.
  const monFold = withFolders(tracks, mute, solo);
  const monAnySolo = Object.values(monFold.solo).some(Boolean);
  const engineMonitorKey = native
    ? JSON.stringify([
        data.mix?.masterDb ?? 0,
        tracks
          // Auto input (docs/punch.md): een scherp audiospoor zonder I luistert mee volgens het punch-venster.
          .filter((tr) => (monitoring.has(tr.id) || (autoInput && tr.armed && !tr.recSafe)) && !instrumentOf(tr, data))
          .map((tr) => {
            const grp = tracks.find((g) => g.id === tr.group && g.kind === "group");
            // Door de fader van zijn groep, en stil als die groep gedempt is.
            const volumeDb = (tr.volumeDb ?? 0) + (grp?.volumeDb ?? 0);
            return {
              channel: tr.channel,
              right: tr.stereo ? tr.channel + 1 : null,
              volumeDb,
              // Cue-mixen (docs/cue.md): ook naar de uitgangsparen van zijn sends, of alleen naar zijn eigen paar.
              ...monitorCues(tr, !!grp, volumeDb),
              pan: tr.pan ?? 0,
              audible:
                (monAnySolo ? !!monFold.solo[tr.id] || (!!data.soloSafe?.includes(tr.id) && !monFold.mute[tr.id]) : !monFold.mute[tr.id]) &&
                !(tr.group && tracks.some((g) => g.id === tr.group && g.kind === "group") && !monAnySolo && mute[tr.group]),
              invert: !!tr.phase,
              ...(monitoring.has(tr.id) ? {} : { auto: true }),
            };
          }),
      ])
    : "";
  useEffect(() => {
    if (!native || !engineInputs || !engineMonitorKey) return;
    const [masterDb, list] = JSON.parse(engineMonitorKey) as [number, MonitorSpec[]];
    void engine.setMonitors(list, masterDb).catch(() => {
      const first = list[0];
      void engine.setMonitorPair(first ? first.channel : null, first?.right ?? null, 1).catch(() => {});
    });
  }, [engineMonitorKey, native, engineInputs, engineEpoch]);

  // MIDI-invoer (stap 4 van docs/midi.md): een spoor met een instrument dat scherp staat of meeluistert
  // krijgt de noten van het keyboard live, ook bij stilstand. De motor moet dan het arrangement kennen.
  const midiTargetKey = native
    ? JSON.stringify(
        tracks
          .filter((tr) => instrumentOf(tr, data) && (tr.armed || monitoring.has(tr.id) || (typingOn && tr.id === selected)))
          // Live door de MIDI-effecten van het spoor (engine/src/midifx.rs), met de toonsoort en het tempo op de cursor.
          .map((tr) => ({ track: tr.id, port: tr.midiIn ?? null, fx: liveFxSpec(tr.midiFx, keyAtBar(data, cursor), tmap.bpmAt(cursor)) })),
      )
    : "[]";
  const midiInstKey = midiTargetKey === "[]" ? "" : JSON.stringify(tracks.map((tr) => [tr.id, instrumentOf(tr, data), tr.volumeDb ?? 0, tr.pan ?? 0, !!mute[tr.id], !!solo[tr.id]]));
  const [midiPorts, setMidiPortsRaw] = useState<MidiPort[]>([]);
  // Alleen een nieuwe lijst als er echt iets veranderde: elke 3 s een nieuwe array
  // liet het hele venster opnieuw tekenen (1,1 s per keer bij 150 sporen).
  const setMidiPorts = useCallback((next: MidiPort[]) => {
    setMidiPortsRaw((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);
  useEffect(() => {
    if (!native) return;
    const list = JSON.parse(midiTargetKey) as { track: string; port: string | null }[];
    if (!list.length) {
      void engine.midiTargets([]).catch(() => {});
      return;
    }
    let live = true;
    void ensureEngine(true)
      .then(async (info) => {
        if (!nativeRun.current && !recordingRef.current) await setEngineArrangement(await nativeSpecRef.current(info.sampleRate));
        if (!live) return;
        await engine.midiTargets(list);
        setMidiPorts(await engine.midiPorts());
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [midiTargetKey, midiInstKey, native, engineEpoch, setMidiPorts]);
  // De lijst ingangen bijhouden zolang er een instrumentspoor is (een keyboard kan er later bij komen).
  const hasInstrument = native && tracks.some((tr) => instrumentOf(tr, data));
  useEffect(() => {
    if (!hasInstrument) return;
    const get = () => void engine.midiPorts().then(setMidiPorts).catch(() => {});
    get();
    const t = setInterval(get, 3000);
    return () => clearInterval(t);
  }, [hasInstrument, engineEpoch, setMidiPorts]);

  function toggleMonitor(id: string) {
    setMonitoring((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // ---------------------------------------------------------------- afspelen
  const anySolo = Object.values(solo).some(Boolean);
  // Solo safe: blijft klinken als een ander solo staat (tenzij het zelf gedempt is).
  // Groepen: een lid klinkt mee als zijn groep solo staat, en een groep klinkt als
  // een van zijn leden solo staat (anders hoor je dat lid niet). Een gedempte groep
  // dempt zijn leden via zijn eigen fader.
  const groupIdOf = (id: string) => {
    const g = tracks.find((t) => t.id === id)?.group;
    return g && tracks.some((t) => t.id === g && t.kind === "group") ? g : null;
  };
  // Demp, solo en solo safe; solo laat ook klinken waar een spoor in speelt (groep, sends). Zie sends.ts.
  const audible = audibleOf(data, mute, solo, click);

  /** Waar een spoor heen gaat: zijn groep, of de master. */
  const outputName = (tr: TrackSpec) => {
    const g = groupIdOf(tr.id);
    const cue = trackCue(tr, !!g);
    return g ? (tracks.find((t) => t.id === g)?.name ?? s.master) : cue !== null ? outLabel(cue, outNames) : s.master;
  };
  /** Cue-mixen (docs/cue.md): de uitgangsparen naast de master, alleen met de motor. */
  const cuePairs = native ? outputPairs(engineOutputs) : [];
  /** Waar een spoor in speelt: de master of een uitgangspaar (niet voor een lid van een groep). */
  const outputItems = (id: string): MenuItem[] => {
    const tr = tracks.find((t) => t.id === id);
    if (!tr || groupIdOf(id)) return [];
    const cur = trackCue(tr, false);
    const pairs = cur !== null && !cuePairs.includes(cur) ? [...cuePairs, cur] : cuePairs;
    if (!pairs.length) return [];
    const set = (ch: number | null) =>
      updateTrack(id, (x) => {
        if (ch === null) delete x.output;
        else x.output = ch;
      });
    return [
      { kind: "title", label: CUE.output },
      { label: s.master, checked: cur === null, onClick: () => set(null) },
      ...pairs.map((ch) => ({ label: outLabel(ch, outNames), checked: cur === ch, onClick: () => set(ch) })),
    ];
  };
  /** De sporen zoals het scherm ze toont: een groep met zijn leden eronder (ingeklapt: verborgen). */
  const ordered = orderOf(tracks);
  /** Verborgen: het spoor zelf, of de groep waar het in zit. */
  const isHiddenTrack = (tr: TrackSpec) => !!tr.hidden || (!!tr.group && !!tracks.find((g) => g.id === tr.group && isBox(g))?.hidden);
  /** De sporen die het Edit-venster tekent. */
  const pinnedRows = pinFirst(ordered.filter((o) => !o.hidden && (revealHidden || !isHiddenTrack(o.tr))), pinned);
  const editRows = pinnedRows.rows;
  /** Vastzetten aan of uit (de selectie als het spoor erin zit). */
  const pinIds = (id: string) => (chosen.has(id) ? [...chosen] : [id]);
  const togglePin = (ids: string[]) => setPinned((p) => togglePins(p, ids));
  const pinItem = (id: string): MenuItem => {
    const ids = pinIds(id);
    return { label: ids.length > 1 ? ED.pinMany(ids.length) : ED.pin, checked: ids.every((x) => pinned.includes(x)), onClick: () => togglePin(ids) };
  };
  usePinOffsets(editRef, ".lane.trk.pinned", "y", { selector: ".rulers", prop: "--rulers-h" });
  usePinOffsets(editRef, ".vcol-h.pinned|.vlane.pinned", "x");
  const [undoOpen, setUndoOpen] = useState(false);
  // Versies van het project (docs/versions.md): alleen een projectmap.
  const [versionsOpen, setVersionsOpen] = useState(false);
  const versionsLoad = useCallback(() => store.versions?.() ?? Promise.resolve([]), [store]);
  const versionsRead = useCallback((name: string) => store.readVersion?.(name) ?? Promise.reject(new Error("no versions")), [store]);
  /** Een oude versie terug: eerst wat er nu staat als versie, dan alles behalve het venster in één undo-stap. */
  async function restoreVersion(old: SongData, label: string) {
    try {
      await store.backupNow?.();
    } catch {
      // Geen versie van nu: terugzetten kan nog steeds met undo terug.
    }
    update((d) => {
      const next = restoreData(d, structuredClone(old));
      for (const k of Object.keys(d) as (keyof SongData)[]) delete d[k];
      Object.assign(d, next);
    }, `Restore ${label}`);
    setVersionsOpen(false);
    setNotice(VER.restored(label));
  }
  const [markerListOpen, setMarkerListOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Sporen samen hernoemen, één stap voor ongedaan maken. */
  function renameTracks(ids: string[], names: string[]) {
    update((d) => {
      for (const t of tracksOf(d)) {
        const k = ids.indexOf(t.id);
        if (k >= 0 && names[k]?.trim()) t.name = names[k].trim();
      }
    }, ids.length > 1 ? "Rename tracks" : "Rename track");
  }
  const clipNameOf = (id: string) => data.clipNames?.[id] ?? allTakes.find((t) => t.id === id)?.name;
  /** Clips hernoemen (Clips-lijst): een eigen naam in `clipNames`, terug naar de bestandsnaam als hij gelijk is. */
  function renameClips(ids: string[], names: string[]) {
    update((d) => {
      const next = { ...(d.clipNames ?? {}) };
      ids.forEach((id, k) => {
        const name = (names[k] ?? "").trim();
        // Een clip uit Capture heeft zijn naam bij zich.
        const cap = d.captured?.find((c) => c.id === id);
        if (cap) {
          if (name) d.captured = d.captured!.map((c) => (c.id === id ? { ...c, name: name.slice(0, 120) } : c));
          return;
        }
        const orig = allTakes.find((t) => t.id === id)?.name;
        if (!name || name === orig) delete next[id];
        else next[id] = name.slice(0, 120);
      });
      d.clipNames = next;
    }, ids.length > 1 ? "Rename clips" : "Rename clip");
  }
  /** Samen hernoemen: sporen of clips (RenameMany.tsx). */
  const [renameMany, setRenameMany] = useState<{ what: "tracks" | "clips"; ids: string[] } | null>(null);
  const renameItem = (id: string): MenuItem[] => {
    const ids = pinIds(id);
    return ids.length > 1 ? [{ label: ED.renameMany(ids.length, "tracks"), onClick: () => setRenameMany({ what: "tracks", ids }) }] : [];
  };
  /** Sporen verbergen of tonen (de selectie, of één spoor). */
  function setTracksHidden(ids: string[], hide: boolean) {
    update((d) => {
      for (const t of tracksOf(d)) if (ids.includes(t.id)) { if (hide) t.hidden = true; else delete t.hidden; }
    });
  }

  // ---------------------------------------------------------------- Tracks-lijst
  // Zoeken (naam, of een groep met een lid dat zo heet) en verslepen in volgorde.
  // Tijdens het slepen toont de lijst al de nieuwe volgorde (de andere rijen glijden
  // opzij); bij loslaten verhuizen de sporen in het Edit-venster mee.
  const [trackQuery, setTrackQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const [rowDrag, setRowDrag] = useState<{ id: string; k: number; dy: number; on: boolean } | null>(null);
  const rowDragged = useRef(false);
  /** De kleur van een spoor zoals hij nu is, ook als de volgorde tijdelijk anders getekend wordt. */
  const colorOfTrack = (id: string) => {
    const k = Math.max(0, tracks.findIndex((t) => t.id === id));
    return trackColor(tracks[k]?.color, k, pal);
  };
  /** Het overzicht in het exportvenster (alleen als het open is; één keer per stand van het project). */
  const exportOverview = useMemo(
    () => (showExport ? buildExportOverview({ data, takes, tracks: editRows.map((o) => o.tr), firstTrackId, rtime, tmap, end: songEnd(), colorOf: colorOfTrack }) : null),
    [showExport, data, takes, rtime, tmap], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const trackQ = trackQuery.trim().toLowerCase();
  const listRows = orderOf(rowDrag?.on ? moveTo(tracks, rowDrag.id, rowDrag.k) : tracks).filter((o) =>
    trackQ
      ? o.tr.name.toLowerCase().includes(trackQ) || (isBox(o.tr) && tracks.some((m) => m.group === o.tr.id && m.name.toLowerCase().includes(trackQ)))
      : !o.hidden,
  );
  function startRowDrag(id: string, e: React.PointerEvent<HTMLElement>) {
    rowDragged.current = false;
    if (e.button !== 0 || trackQ || recording || (e.target as Element).closest("input, button, .pick")) return;
    const list = listRef.current;
    const first = list?.querySelector<HTMLElement>("[data-row]");
    if (!list || !first) return;
    const row = e.currentTarget;
    const rowH = row.getBoundingClientRect().height;
    const top0 = first.getBoundingClientRect().top;
    const scroll0 = list.scrollTop;
    const grab = e.clientY - row.getBoundingClientRect().top;
    const y0 = e.clientY;
    const isGroup = isBox(tracks.find((t) => t.id === id));
    const n = ordered.filter((o) => !o.hidden && o.tr.id !== id && !(isGroup && o.tr.group === id)).length;
    let on = false;
    const calc = (cy: number) => {
      const top = top0 - (list.scrollTop - scroll0);
      const k = Math.max(0, Math.min(n, Math.round((cy - grab - top) / rowH)));
      const idx = orderOf(moveTo(tracks, id, k)).filter((o) => !o.hidden).findIndex((o) => o.tr.id === id);
      return { k, dy: cy - grab - (top + idx * rowH) };
    };
    const move = (ev: PointerEvent) => {
      if (!on && Math.abs(ev.clientY - y0) < 4) return;
      on = true;
      rowDragged.current = true;
      document.body.classList.add("row-dragging");
      setRowDrag({ id, on: true, ...calc(ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("row-dragging");
      if (on) {
        const { k } = calc(ev.clientY);
        update((d) => {
          // Kleuren vastleggen: de standaardkleur hangt aan de plek, en die verandert nu.
          const cur = tracksOf(d).map((t, i) => (t.color ? t : { ...t, color: TRACK_COLORS[i % TRACK_COLORS.length] }));
          d.tracks = moveTo(cur, id, k);
        });
        setTimeout(() => void (rowDragged.current = false), 0);
      }
      setRowDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  // Middelste muisknop (scrollwiel) in het Edit-venster, op twee manieren zoals op Windows:
  // - ingedrukt houden en slepen: het beeld volgt de muis;
  // - één keer klikken: een ankerpunt verschijnt en het beeld schuift die kant op, sneller
  //   naarmate de muis verder van het anker is; elke klik of Esc stopt het.
  // Eén luisteraar voor het hele venster, buiten React om zodat het vloeiend blijft.
  useEffect(() => {
    let auto: { el: HTMLElement; x: number; y: number; mx: number; my: number; raf: number; mark: HTMLElement } | null = null;
    const stopAuto = () => {
      if (!auto) return;
      cancelAnimationFrame(auto.raf);
      auto.mark.remove();
      document.body.classList.remove("autoscrolling");
      auto = null;
    };
    const startAuto = (el: HTMLElement, x: number, y: number) => {
      const mark = document.createElement("div");
      mark.className = "autoscroll-mark";
      mark.style.left = `${x}px`;
      mark.style.top = `${y}px`;
      document.body.appendChild(mark);
      document.body.classList.add("autoscrolling");
      const a = { el, x, y, mx: x, my: y, raf: 0, mark };
      const tick = () => {
        // Een dode zone van 12 px rond het anker, daarbuiten steeds sneller.
        const speed = (d: number) => (Math.abs(d) < 12 ? 0 : Math.sign(d) * Math.min(40, ((Math.abs(d) - 12) / 14) ** 1.35));
        a.el.scrollLeft += speed(a.mx - a.x);
        a.el.scrollTop += speed(a.my - a.y);
        a.raf = requestAnimationFrame(tick);
      };
      a.raf = requestAnimationFrame(tick);
      auto = a;
    };
    const down = (e: PointerEvent) => {
      if (auto) {
        // Elke klik stopt het automatisch schuiven (en doet verder niets).
        e.preventDefault();
        e.stopPropagation();
        stopAuto();
        return;
      }
      if (e.button !== 1) return;
      const el = (e.target as Element | null)?.closest?.(".studio .edit") as HTMLElement | null;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX, y0 = e.clientY, l0 = el.scrollLeft, t0 = el.scrollTop, t = performance.now();
      let moved = false;
      document.body.classList.add("panning");
      const move = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        moved = true;
        el.scrollLeft = l0 - (ev.clientX - x0);
        el.scrollTop = t0 - (ev.clientY - y0);
      };
      const up = () => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        document.body.classList.remove("panning");
        // Kort geklikt zonder te bewegen: automatisch schuiven, zoals op Windows.
        if (!moved && performance.now() - t < 350) startAuto(el, x0, y0);
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
    };
    const track = (e: PointerEvent) => {
      if (!auto) return;
      auto.mx = e.clientX;
      auto.my = e.clientY;
    };
    const key = (e: KeyboardEvent) => {
      if (auto && e.key === "Escape") {
        e.preventDefault();
        stopAuto();
      }
    };
    // Geen automatisch scrollen van de browser zelf (het rondje met pijltjes): dat doen we hierboven.
    const aux = (e: MouseEvent) => {
      if (e.button === 1 && (e.target as Element | null)?.closest?.(".studio .edit")) e.preventDefault();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", track, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousedown", aux, true);
    window.addEventListener("auxclick", aux, true);
    return () => {
      stopAuto();
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("mousedown", aux, true);
      window.removeEventListener("auxclick", aux, true);
    };
  }, []);
  // ---------------------------------------------------------------- sporen slepen in de tijdlijn
  // Pak een spoorkop (niet een knop of veld) en sleep omhoog of omlaag: het spoor (met zijn
  // geselecteerde buren) zweeft mee, een lijn toont waar het landt, loslaten zet het daar.
  const [laneDrag, setLaneDrag] = useState<{ id: string; dy: number; line: number; side?: { left: number; top: number; width: number; height: number } } | null>(null);
  function startLaneDrag(id: string, e: React.PointerEvent<HTMLElement>) {
    if (e.button !== 0 || recording || (e.target as Element).closest("button, input, .mfader, .knob, .osel, .resize, .th-takes, .slot, .th-in, .gpresets")) return;
    const root = editRef.current;
    if (!root) return;
    const y0 = e.clientY;
    const x0 = e.clientX;
    // Ver naar de andere kant van het venster slepen zet alle spoorkoppen daar (zoals de gereedschapsbalk).
    const hdRight = layoutNow().headers === "right";
    const hdW = (e.currentTarget.closest(".hd") as HTMLElement | null)?.getBoundingClientRect().width ?? 220;
    let flip = false;
    const sideAt = (cx: number) => {
      const r = root.getBoundingClientRect();
      const far = hdRight ? cx < r.left + r.width * 0.35 : cx > r.right - r.width * 0.35;
      return far && Math.abs(cx - x0) > 120 ? r : null;
    };
    // Een spoor met de rijen die eronder aan hem hangen (automation, takes): die schuiven mee.
    const followers = (el: HTMLElement) => {
      const out: HTMLElement[] = [];
      for (let n = el.nextElementSibling as HTMLElement | null; n?.matches(".lane.trk:not([data-track]):not(.special):not(.masterlane)"); n = n.nextElementSibling as HTMLElement | null) out.push(n);
      return out;
    };
    const items = [...root.querySelectorAll<HTMLElement>(".lane.trk[data-track]")].map((el) => {
      const els = [el, ...followers(el)];
      const a = el.getBoundingClientRect();
      const b = els[els.length - 1].getBoundingClientRect();
      return { id: el.dataset.track!, r: new DOMRect(a.left, a.top, a.width, b.bottom - a.top), el, els };
    });
    const isGroup = isBox(tracks.find((t) => t.id === id));
    // Wat meegaat met de sleep: het spoor en, bij een groep of map, zijn leden.
    const carried = new Set([id, ...(isGroup ? tracks.filter((t) => t.group === id).map((t) => t.id) : [])]);
    const block = items.filter((it) => carried.has(it.id));
    const blockH = block.reduce((h, it) => h + it.r.height, 0);
    const firstIx = items.findIndex((it) => carried.has(it.id));
    /** Laat zien hoe het wordt: de andere sporen schuiven opzij naar hun plek na het loslaten (geen lijn). */
    const preview = (target: string | null) => {
      const others = items.filter((it) => !carried.has(it.id));
      const k = target ? others.findIndex((it) => it.id === target) : others.length;
      others.forEach((it, j) => {
        const oldIx = items.indexOf(it);
        const shift = j >= k && oldIx < firstIx ? blockH : j < k && oldIx > firstIx ? -blockH : 0;
        for (const el of it.els) {
          el.style.transition = "transform .14s ease";
          el.style.transform = shift ? `translateY(${shift}px)` : "";
        }
      });
    };
    /** De rijen onder het gesleepte spoor (en zijn leden) gaan met de muis mee; het spoor zelf tekent laneDrag. */
    const carryRows = (dy: number) => block.forEach((it) => it.els.slice(1).forEach((el) => {
      el.style.transition = "none";
      el.style.transform = dy ? `translateY(${dy}px)` : "";
      el.style.position = dy ? "relative" : "";
      el.style.zIndex = dy ? "5" : "";
    }));
    const clearPreview = () => items.forEach((it) => it.els.forEach((el, k) => {
      if (carried.has(it.id) && k === 0) return;
      el.style.transition = "none";
      el.style.transform = "";
      el.style.position = "";
      el.style.zIndex = "";
    }));
    const rest = ordered.filter((o) => !o.hidden && o.tr.id !== id && !(isGroup && o.tr.group === id)).map((o) => o.tr.id);
    // Vastgezette sporen staan altijd vooraan (pinFirst): een vastgezet spoor schuift tussen de vastgezette, een ander
    // tussen de andere. Anders zou het in de data verhuizen zonder dat je op het scherm iets ziet veranderen.
    const pinnedEl = (it: { el: HTMLElement }) => it.el.classList.contains("pinned");
    const ownPinned = block.length ? pinnedEl(block[0]) : false;
    const pool = items.filter((it) => !carried.has(it.id) && pinnedEl(it) === ownPinned);
    let on = false;
    let before: string | null = null;
    /** Waar het voorbeeld het spoor neerzet: vóór dit spoor (null: helemaal achteraan). */
    let shownBefore: string | null = null;
    const calc = (cy: number) => {
      before = null;
      const last = pool[pool.length - 1];
      let y = last ? last.r.bottom : items.length ? items[items.length - 1].r.bottom : 0;
      for (const it of pool) {
        if (cy < it.r.top + it.r.height / 2) {
          before = it.id;
          y = it.r.top;
          break;
        }
      }
      // Achter de laatste van de eigen soort: in beeld vóór het eerstvolgende andere spoor (bij vastgezet: het eerste losse).
      const lastIx = last ? items.indexOf(last) : -1;
      shownBefore = before ?? (lastIx >= 0 ? items.slice(lastIx + 1).find((it) => !carried.has(it.id))?.id ?? null : null);
      return y - root.getBoundingClientRect().top + root.scrollTop;
    };
    /** Plek in `rest` (de volgorde in de data). */
    const restIndex = () => {
      if (before) return rest.indexOf(before);
      const last = pool[pool.length - 1];
      return last ? rest.indexOf(last.id) + 1 : ownPinned ? 0 : rest.length;
    };
    const move = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      on = true;
      document.body.classList.add("lane-dragging");
      const r = sideAt(ev.clientX);
      flip = !!r;
      calc(ev.clientY);
      preview(r ? null : shownBefore);
      if (r) clearPreview();
      else carryRows(ev.clientY - y0);
      const side = r ? { left: hdRight ? r.left : r.right - hdW, top: r.top, width: hdW, height: r.height } : undefined;
      setLaneDrag({ id, dy: r ? 0 : ev.clientY - y0, line: calc(ev.clientY), side });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc, true);
      document.body.classList.remove("lane-dragging");
      clearPreview();
      // Na een sleep (ook met Esc) aan de kleurstreep komt er nog een klik op diezelfde streep: die opent geen kleuren.
      if (on) {
        const eat = (c: MouseEvent) => { if ((c.target as Element).closest?.(".cb.pick")) c.stopPropagation(); };
        window.addEventListener("click", eat, true);
        window.addEventListener("pointerdown", () => window.removeEventListener("click", eat, true), { capture: true, once: true });
      }
    };
    // Esc (of een afgebroken aanraking) breekt de sleep af: niets verplaatst, de koppen blijven aan hun kant.
    const cancel = () => {
      stop();
      setLaneDrag(null);
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    const up = (ev: PointerEvent) => {
      stop();
      if (on && flip) {
        setLayout({ ...layoutNow(), headers: hdRight ? "left" : "right" });
      } else if (on && pool.length) {
        calc(ev.clientY);
        const k = restIndex();
        update((d) => {
          const cur = tracksOf(d).map((t, i) => (t.color ? t : { ...t, color: TRACK_COLORS[i % TRACK_COLORS.length] }));
          d.tracks = moveTo(cur, id, k < 0 ? rest.length : k);
        });
      }
      setLaneDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc, true);
  }
  /** Een spoor verslepen vanuit de mixer: vóór een ander spoor, of achteraan. */
  function reorderTrack(id: string, before: string | null) {
    const isGroup = isBox(tracks.find((t) => t.id === id));
    const rest = ordered.filter((o) => !o.hidden && o.tr.id !== id && !(isGroup && o.tr.group === id)).map((o) => o.tr.id);
    const k = before ? rest.indexOf(before) : rest.length;
    update((d) => {
      const cur = tracksOf(d).map((t, i) => (t.color ? t : { ...t, color: TRACK_COLORS[i % TRACK_COLORS.length] }));
      d.tracks = moveTo(cur, id, k < 0 ? rest.length : k);
    });
  }
  /** Het spoor in het Edit-venster in beeld schuiven. */
  const revealTrack = (id: string) =>
    editRef.current?.querySelector(`[data-track="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  useFlip(listRef, "data-row", listRows.map((o) => o.tr.id).join(","), rowDrag?.on ? rowDrag.id : null);
  useFlip(editRef, "data-track", editRows.map((o) => o.tr.id).join(","));

  function selectTrack(id: string, e: React.MouseEvent) {
    // Een spoor aangeklikt in zijn kop of in de lijst: Delete en Backspace gelden dan
    // voor het spoor. Een klik in de tijdlijn telt niet (die zet een cursor of selectie).
    setTrackFocus(!!(e.target as Element | null)?.closest?.(".hd, .side, .mixer .strip"));
    if (e.shiftKey && selected) {
      const vis = ordered.filter((o) => !o.hidden).map((o) => o.tr.id);
      const a = vis.indexOf(selected);
      const b = vis.indexOf(id);
      if (a >= 0 && b >= 0) setSelTracks(new Set(vis.slice(Math.min(a, b), Math.max(a, b) + 1)));
      // Het anker blijft staan, zodat een volgende Shift-klik vanaf daar rekent.
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(chosen);
      if (next.has(id) && next.size > 1) next.delete(id);
      else next.add(id);
      setSelTracks(next);
      setSelected(next.has(id) ? id : [...next][0]);
      return;
    }
    setSelTracks(new Set([id]));
    setSelected(id);
  }
  /** Ctrl/Cmd+G: de geselecteerde sporen in een nieuwe groep (groepen zelf niet). */
  function groupSelected() {
    const members = tracks.filter((t) => chosen.has(t.id) && !isBox(t)).map((t) => t.id);
    if (members.length) addTrack(false, "group", members);
  }
  /** De geselecteerde sporen in een nieuwe map (docs/folders.md): inklappen zonder bus. */
  /** Een VCA voor de gekozen sporen (geen groep, map of VCA zelf). */
  function vcaSelected() {
    // Een VCA mag in een nieuwe VCA (een VCA in een VCA, docs/vca.md).
    addTrack(false, "vca", tracks.filter((t) => chosen.has(t.id) && (!isBox(t) || isVca(t))).map((t) => t.id));
  }
  /** Het VCA-blok in het menu van een spoorkop: geen, een bestaande (zonder kring), of een nieuwe met dit spoor. */
  function vcaItems(tr: TrackSpec): MenuItem[] {
    const ids = chosen.has(tr.id) ? [...chosen] : [tr.id];
    const fits = (id: string) => { const t = tracks.find((x) => x.id === id); return !!t && (!isBox(t) || isVca(t)); };
    return [
      { kind: "sep" },
      { kind: "title", label: VCA.word },
      { label: VCA.none, checked: !tracks.some((v) => v.id === tr.vca && isVca(v)), onClick: () => setVca(ids, null) },
      ...tracks.filter((v) => isVca(v) && canVcaInto(tracks, tr.id, v.id)).map((v) => ({ label: v.name, checked: tr.vca === v.id, onClick: () => setVca(ids.filter(fits), v.id) })),
      { label: VCA.newWith, onClick: () => addTrack(false, "vca", ids.filter(fits)) },
    ];
  }
  function setVca(trackIds: string[], vca: string | null) {
    update((d) => {
      const list = tracksOf(d);
      for (const t of list) {
        if (!trackIds.includes(t.id)) continue;
        if (!vca) delete t.vca;
        else if (canVcaInto(list, t.id, vca)) t.vca = vca;
      }
    }, "VCA");
  }
  function folderSelected() {
    const members = tracks.filter((t) => chosen.has(t.id) && !isBox(t)).map((t) => t.id);
    addTrack(false, "folder", members);
  }
  /** In de mixer staat een groep na zijn leden, zoals een aux in Pro Tools. */
  const mixOrder0 = ordered
    .filter((o) => o.depth === 0)
    .flatMap((o) => (isBox(o.tr) ? [...ordered.filter((m) => m.depth === 1 && m.tr.group === o.tr.id), ...(isFolder(o.tr) ? [] : [o])] : [o]));
  // Vastgezette stroken (en een vastgezette groep met zijn leden) vooraan; ze blijven links staan.
  const pinnedMix = (o: { tr: TrackSpec }) => pinned.includes(o.tr.id) || (!!o.tr.group && pinned.includes(o.tr.group));
  const mixOrder = [...mixOrder0.filter(pinnedMix), ...mixOrder0.filter((o) => !pinnedMix(o))];

  function stopComps() {
    comps.current.forEach((c) => c.stop());
    comps.current = [];
    // Automation: stilstaan op de waarde bij de cursor.
    mixerNow()?.hold(cursorRef.current);
  }

  function stop() {
    const at = lastPos.current;
    sessionStop(at);
    lastPos.current = null;
    transport.current?.stop();
    transport.current = null;
    if (nativeRun.current) {
      nativeRun.current.unwatch();
      nativeRun.current = null;
      nativeStopped.current = engine.stop();
      forgetNativeRun();
    }
    const q = quickRec.current;
    if (q) {
      quickRec.current = null;
      setRecording(false);
      const stopAt = quickAt(q, at ?? cursorRef.current);
      const pending = nativeStopped.current;
      nativeStopped.current = null;
      void finishQuickPunch(q, stopAt, pending);
    }
    stopComps();
    setPlaying(false);
    // Doorgaan waar je stopte, of terug naar waar je de cursor had gezet. Heb je
    // tijdens het spelen een nieuwe plek aangeklikt, dan geldt die.
    const moved = cursorMoved.current;
    cursorMoved.current = false;
    if (!moved && playFrom === "continue" && at !== null && !sel) setCursor(Math.max(0, Math.min(total - 0.001, at)));
    else showPos(cursor);
  }

  /**
   * Afspelen vanaf de cursor, of over de selectie (in een lus als Loop aan
   * staat). Bij opnemen loopt hetzelfde: je hoort de klik, de akkoorden en de
   * andere sporen, alleen niet de sporen waarop je nu speelt.
   */
  async function run(forRecording: boolean, at?: number, over?: { from: number; to: number; loop: boolean; free?: boolean }) {
    // Zonder selectie begin je precies op de cursor, ook midden in een maat. Met
    // `at` (een klik tijdens het spelen) vanaf daar, zonder selectie.
    // Met Loop aan en een lus in de liniaal speelt (en neemt) hij die lus.
    const sel = over ?? (at === undefined ? (loop && loopRange ? loopRange : selNow) : null);
    // Precies vanaf de playhead of de selectie, ook bij opnemen via de motor. Alleen de
    // oude browseropname gaat nog op hele maten.
    const exact = native || !forRecording;
    const selFrom = sel ? (exact ? sel.from : Math.floor(sel.from)) : 0;
    const begin = at !== undefined ? Math.max(0, Math.min(total - 0.001, at)) : sel ? selFrom : Math.max(0, Math.min(total - 0.001, cursor));
    const from = Math.floor(begin);
    const offset = begin - from;
    // `free` (opnemen in een vak van de Session View): ook voorbij het eind van het stuk.
    const exactTo = sel ? (over?.free ? sel.to : Math.min(total, exact ? sel.to : Math.ceil(sel.to - 1e-9))) : total;
    const to = Math.ceil(exactTo - 1e-9);
    const length = to - from;
    if (length <= 0) return false;
    const looping = over ? over.loop : loop && !!sel;
    if (native) {
      const counting = countIn && (!countInRecOnly || forRecording) ? countInBars : 0;
      // Pre-roll: het stuk speelt al eerder mee; wat je daar speelt staat verborgen in de take.
      // Punch (docs/punch.md): auto-punch over het vaste bereik, of een selectie met post-roll. De motor speelt pre- en
      // post-roll mee en neemt alles op; de take wordt daarna monster-exact op het bereik geknipt.
      const pr = forRecording && at === undefined && !over?.free ? (autoPunch && punch ? punch : !looping && sel && postRollSec > 0 ? sel : null) : null;
      if (pr) {
        const p = punchRun(pr, beeps ? Math.max(preRollSec, BEEPS) : preRollSec, postRollSec, tmap, total);
        monitorGate(p.from, p.to);
        return runNative(p.begin, p.from, p.stopAt, false, true, counting, p.to);
      }
      const pre = forRecording && !looping ? Math.min(begin, preRollBars(begin, beeps ? Math.max(preRollSec, BEEPS) : preRollSec)) : 0;
      if (forRecording) monitorGate(null, null);
      return runNative(begin - pre, looping ? selFrom : begin, exactTo, looping, forRecording, counting);
    }
    loopingRef.current = looping;
    rangeRef.current = { from, count: length };
    const skip = new Set(forRecording ? armedRef.current.map((a) => a.id) : []);
    setPlaying(true);
    const mixer = await getMixer();

    const t = await playBars(
      bars.slice(from, to),
      {
        bpm,
        map: tmap,
        firstBar: from,
        metronome: click && (!clickRecOnly || forRecording),
        countIn: countIn && (!countInRecOnly || forRecording),
        countInBars,
        accent: clickAccent,
        loop: looping ? { times: null } : null,
        chords: chordGuide,
        // Dempen en faders doet het mengpaneel, dus dat werkt ook midden in het stuk.
        outs: { click: mixer.input("__click"), chords: mixer.input("__chords") },
        offset: looping ? 0 : offset,
      },
      {
        onBar(i) {
          if (i !== null) return;
          // Het eind van het bereik. Liep er een opname, dan is die nu af.
          transport.current = null;
          stopComps();
          setPlaying(false);
          lastPos.current = null;
          drumFollow.current?.(null);
          midiFollow.current?.(null);
          if (recordingRef.current) void stopRecording();
          else showPos(cursor);
        },
        onTick(p) {
          if (p < 0) return;
          const at = from + (looping ? p % length : Math.min(p, length));
          lastPos.current = at;
          showPos(at);
          drumFollow.current?.(at);
          midiFollow.current?.(at);
          if (followRef.current) keepInView(at);
          if (recordingRef.current) drawLive(at, from);
        },
        onLap(lap) {
          // De volgende ronde alvast inplannen, zodat hij op tijd klinkt.
          if (looping && transport.current) startComps(from, to, transport.current.startsAt + (lap + 1) * transport.current.lapLen);
          if (forRecording) void onLap(lap);
        },
      },
    );
    transport.current = t;
    startComps(from, to, t.startsAt);
    return true;

    function startComps(a: number, b: number, at: number) {
      const map = tmap;
      // Automation volgt dit stuk van de tijdbalk (een volgende ronde komt erbij).
      mixer.play({ startAt: at, originBar: a, map, from: a, to: b }, at === t.startsAt);
      for (const tr of tracks) {
        if (skip.has(tr.id)) continue;
        if (playsKit(tr, data) && tr.drums) {
          const kit = tr.drums;
          const clips = data.drumClips?.[tr.id] ?? [];
          const notes = data.midiClips?.[tr.id];
          void Promise.all([audioContext(), loadKitSamples(kit, decodedTake)]).then(([ctx]) => {
            const srcs = scheduleDrums(ctx, kit, clips, { startAt: at, originBar: a, from: a, to: b, map, now: ctx.currentTime, notes }, mixer.input(tr.id));
            comps.current.push({ stop: () => srcs.forEach((x) => { try { x.stop(); } catch { /* al klaar */ } }) });
          });
        }
        const list = heardRegions(data, takes, tr.id, firstTrackId);
        if (!list.length) continue;
        void playRegions(list, { startAt: at, originBar: a, map, from: a, to: b, out: mixer.input(tr.id), rateOf: rateOf(data, takes) }).then(
          (c) => c && comps.current.push(c),
        );
      }
    }
  }

  /**
   * Wat de motor moet spelen, uit de huidige stand van het project. Drums (en
   * bij een app van voor 0.24.0 ook sporen met effecten) worden eerst
   * uitgerekend (stems); het geluid van takes gaat mee als de motor het nog niet heeft.
   */
  async function nativeSpec(sr: number, skip: ReadonlySet<string> = new Set(), cut?: { ids: string[]; from: number; to: number }): Promise<ArrangementSpec> {
    const fx = engineFx();
    // Session View: de starts als tijdlijn (sessionView.ts), zodat de motor gewoon een tijdlijn speelt.
    let song = withSession(linked(data));
    // Punch: de scherpe sporen zwijgen binnen het bereik (docs/punch.md).
    if (cut?.ids.length) {
      const regions = { ...(song.regions ?? {}) };
      for (const id of cut.ids) regions[id] = clearRegionsIn(regionsOf(song, takes, id, firstTrackId), cut.from, cut.to, rtime, () => crypto.randomUUID());
      song = { ...song, regions };
    }
    const stems = await stemsFor(song, takes, sr, skip, audible, fx);
    const spec = buildSpec({ song: withLanes(song, passRef.current), takes, audible, skip, stems, fx });
    const stemIds = new Set(Object.values(stems).flatMap((x) => (x ? [x.sampleId] : [])));
    await syncTakes(specTakes(spec).filter((id) => !stemIds.has(id)), sr);
    return spec;
  }

  /**
   * De playhead, meters en het eind van het bereik volgen de status van de motor.
   * Ook na een herlaad van het scherm (een update van de site) terwijl de motor
   * doorspeelt: dan neemt het nieuwe scherm het lopende afspelen over.
   */
  function watchNativeRun(run: NonNullable<typeof nativeRun.current>) {
    // Pas als de motor gezien heeft dat hij speelt, telt "speelt niet meer" als het eind.
    let seen = false;
    // Haalde de schijf het niet bij (stukjes stilte)? Dan één keer zeggen.
    let misses: number | null = null;
    run.unwatch = watchEngine((st) => {
      if (nativeRun.current !== run) return;
      if (st.playing) seen = true;
      if (st.diskMisses !== undefined) {
        if (misses !== null && st.diskMisses > misses) setNotice(s.diskSlow);
        misses = st.diskMisses;
      }
      if (!seen) return;
      if (!st.playing) {
        // Het eind van het bereik. Liep er een opname, dan is die nu af.
        run.unwatch();
        nativeRun.current = null;
        forgetNativeRun();
        setPlaying(false);
        sessionStop(lastPos.current);
        // Quick punch tot het eind van het stuk: het laatste stuk sluit daar.
        const q = quickRec.current;
        if (q) {
          quickRec.current = null;
          setRecording(false);
          void finishQuickPunch(q, quickAt(q, lastPos.current ?? cursorRef.current), null);
        }
        lastPos.current = null;
        drumFollow.current?.(null);
          midiFollow.current?.(null);
        if (recordingRef.current) void stopRecording();
        else showPos(cursorRef.current);
        return;
      }
      // Wat de motor nu rekent klinkt pas na de vertraging van de uitgang.
      const heard = run.map.bar(Math.max(0, st.frame / run.sr - (st.outputLatencyMs ?? 0) / 1000));
      const at = run.looping ? Math.max(run.from, heard) : heard;
      lastPos.current = at;
      showPos(at);
      drumFollow.current?.(at);
          midiFollow.current?.(at);
      if (followRef.current) keepInView(at);
      if (recordingRef.current) drawLive(at, run.from);
    });
  }
  // Na een herlaad: speelt de motor nog dit project, dan loopt het scherm weer mee.
  const adoptRef = useRef<() => void>(() => {});
  adoptRef.current = () => {
    const saved = recallNativeRun();
    if (!saved || saved.song !== song.id || nativeRun.current || recordingRef.current) return;
    void (async () => {
      const st = await engine.status().catch(() => null);
      if (!st?.playing || st.recording || nativeRun.current) return forgetNativeRun();
      const sr = await runningSampleRate().catch(() => 0);
      if (!sr || nativeRun.current) return;
      const run = { sr, map: tmap, from: saved.from, looping: saved.looping, unwatch: () => {} };
      nativeRun.current = run;
      loopingRef.current = saved.looping;
      setPlaying(true);
      watchNativeRun(run);
    })();
  };
  useEffect(() => {
    if (native) adoptRef.current();
  }, [native]);

  /**
   * Afspelen via de motor: alles in monsters op de tijdbalk, de playhead uit
   * zijn status. Bij opnemen spelen de sporen waarop je speelt niet mee, en
   * telt de motor zelf af.
   */
  async function runNative(begin: number, from: number, to: number, looping: boolean, forRecording = false, countBars = 0, punchTo?: number) {
    setPlaying(true);
    loopingRef.current = looping;
    rangeRef.current = { from, count: to - from };
    // Bij een punch klinken de scherpe sporen buiten het bereik gewoon mee (je hoort waar je in valt); erin niet.
    const punching = forRecording && punchTo !== undefined;
    const skip = new Set(forRecording && !punching ? armedRef.current.map((a) => a.id) : []);
    const cut = punching ? { ids: armedRef.current.map((a) => a.id), from, to: punchTo } : undefined;
    let sr = 0;
    const map = tmap;
    try {
      sr = (await ensureEngine(forRecording)).sampleRate;
      const spec = await nativeSpec(sr, skip, cut);
      if (forRecording && beeps) await addBeeps(spec, sr, map.sec(from));
      recCue.current = forRecording ? map.sec(from) : null;
      pushCues();
      await engine.setTempo(map.toEngine());
      await engine.setClick(click && (!clickRecOnly || forRecording));
      await setEngineArrangement(spec);
      if (forRecording && nativeRec.current) Object.assign(nativeRec.current, { from, to, looping, sr, map, punch: punchTo !== undefined ? { from, to: punchTo } : undefined });
      const f = (bar: number) => Math.round(map.sec(bar) * sr);
      nativeRun.current = { sr, map, from, looping, loopFrames: looping ? { start: f(from), len: f(to) - f(from) } : null, unwatch: () => {} };
      // Aftellen in het tempo en de maatsoort van waar je begint.
      const count = Math.round(countBars * map.barSeconds(begin) * sr);
      await engine.playRange(f(begin), looping ? null : f(to), looping ? [f(from), f(to)] : null, count);
    } catch (e) {
      nativeRun.current = null;
      setPlaying(false);
      setNotice(`${s.nativeFailed}: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    rememberNativeRun({ song: song.id, from, looping });
    watchNativeRun(nativeRun.current);
    return true;
  }

  /**
   * Drie piepjes voor het opnamepunt `at` (seconden), als een los spoor in de motor:
   * zo klinken ze op de uitgang van je geluidskaart, op het monster gelijk met de rest.
   */
  async function addBeeps(spec: ArrangementSpec, sr: number, at: number) {
    const id = `__beeps@${sr}`;
    await engine.loadSample(id, 1, new Uint8Array(beepPcm(sr).buffer));
    const start = at - BEEPS;
    const cut = Math.max(0, -start);
    if (cut >= BEEPS) return;
    spec.tracks.push({ id: "__beeps", volumeDb: 0, pan: 0, audible: true, regions: [{ takeId: id, start: Math.max(0, start), offset: cut, length: BEEPS - cut, fadeIn: 0, fadeOut: 0, gainDb: 0, raw: true }] });
  }

  function play() {
    if (follower) return follower.call("play");
    if (recordingRef.current) return void stopRecording();
    if (transport.current || nativeRun.current) return stop();
    if (quickPunch && native) return void startQuickPunch();
    void run(false);
  }

  // ---------------------------------------------------------------- opnemen
  const recordingRef = useRef(false);
  // Click aan of uit terwijl het speelt: meteen horen, niet pas bij de volgende start.
  useEffect(() => {
    transport.current?.setMetronome(click && (!clickRecOnly || recording));
    if (nativeRun.current) engine.setClick(click && !clickRecOnly).catch(engineCatch);
  }, [click, clickRecOnly, recording]);
  const armedRef = useRef<Armed[]>([]);
  /** De ronde die nu loopt. Min één: we tellen nog af, of de eerste knip moet nog komen. */
  const lapRef = useRef(-1);
  const rangeRef = useRef({ from: 0, count: 0 });
  const loopingRef = useRef(false);
  const takeNoRef = useRef(0);
  /** Per spoor het blok dat meegroeit en het doek waarop de golfvorm meeloopt. */
  const liveRegion = useRef(new Map<string, HTMLDivElement | null>());
  const liveCanvas = useRef(new Map<string, HTMLCanvasElement | null>());
  const liveBuf = useRef<Float32Array<ArrayBuffer> | null>(null);

  function clearLive() {
    for (const el of liveRegion.current.values()) if (el) el.style.display = "none";
    for (const c of liveCanvas.current.values()) {
      if (!c) continue;
      c.width = Math.max(1, Math.round(c.clientWidth));
      c.height = Math.max(1, Math.round(c.clientHeight));
    }
  }

  /** Het blok laten meegroeien en op de plek van de playhead een streepje golfvorm zetten. */
  function drawLive(at: number, from: number) {
    const lapFrom = loopingRef.current ? from : rangeRef.current.from;
    for (const a of armedRef.current) {
      const region = liveRegion.current.get(a.id);
      if (region) {
        region.style.display = "block";
        region.style.left = `${lapFrom * barW}px`;
        region.style.width = `${Math.max(0, at - lapFrom) * barW}px`;
      }
      const canvas = liveCanvas.current.get(a.id);
      const node = native ? enginePeakSource(a.channel, a.stereo ? a.channel + 1 : undefined) : rec.analyserFor(a.channel);
      const g = canvas?.getContext("2d");
      if (!canvas || !node || !g) continue;
      if (!liveBuf.current || liveBuf.current.length !== node.fftSize) liveBuf.current = new Float32Array(node.fftSize);
      node.getFloatTimeDomainData(liveBuf.current);
      let peak = 0;
      for (const v of liveBuf.current) peak = Math.max(peak, Math.abs(v));
      const h = canvas.height - 12;
      const half = (Math.min(1, peak) * h) / 2;
      g.fillStyle = "rgba(0,0,0,.62)";
      // Altijd een haartje, anders is een stil stuk helemaal onzichtbaar.
      g.fillRect(Math.round(at * barW), 12 + h / 2 - half, 2, Math.max(1, half * 2));
    }
  }

  async function uploadTakes(results: Map<string, Recording>, round: number) {
    const inLoop = loopingRef.current;
    takeNoRef.current += 1;
    const number = takeNoRef.current;
    // Hoeveel maten je echt gespeeld hebt, niet hoe lang het bereik was.
    const from0 = rangeRef.current.from;
    const played = Math.max(1, Math.min(rangeRef.current.count, Math.round(tmap.barAfter(from0, [...results.values()][0].ms / 1000) - from0) || 1));
    const latency = rec.roundTripMs();
    const fresh: Take[] = [];
    await Promise.all(
      [...results.entries()].map(async ([trackId, result]) => {
        // Alleen de gegevens gaan eventueel naar de server; het geluid blijft op deze computer.
        const row = await store.addTake({
          songId: song.id,
          trackId,
          name: inLoop ? s.takeLapName(number, round) : s.takeName(number),
          durationMs: result.ms,
          startBar: rangeRef.current.from,
          barCount: played,
          bpm,
          lap: inLoop ? round : 0,
          mime: result.blob.type || "audio/webm",
          // Je spel staat de hele rondgang te laat in het bestand; dat gaat er bij het afspelen af.
          offsetMs: latency,
        });
        if (!row) return;
        await store.putAudio(row, result.blob);
        fresh.push(row);
      }),
    );
    if (!fresh.length) return;
    placeFresh(fresh);
    await refreshTakes();
  }

  /** Wat je net opnam klinkt meteen mee, op zijn eigen spoor: een region per verse take, bovenop wat er al lag. */
  /** Verse takes als regions neerleggen; `at` is het precieze begin (in maten) als dat niet op een maatgrens ligt. */
  function placeFresh(fresh: Take[], at?: number, exact?: { offset: number; length: number }) {
    const all = [...takesRef.current, ...fresh];
    update((d) => {
      const first = tracksOf(d)[0].id;
      const regs = { ...(d.regions ?? {}) };
      // Wat er voor deze opname klonk, per spoor: alleen dat kan "overschreven" worden.
      const before = new Map<string, Set<string>>();
      for (const row of fresh) {
        const tid = trackOfTake(row, first);
        if (!before.has(tid)) before.set(tid, new Set((regs[tid] ?? regionsOf(d, all, tid, first)).map((r) => r.takeId)));
      }
      for (const row of fresh) {
        const tid = trackOfTake(row, first);
        const list = regs[tid] ?? regionsOf(d, all, tid, first);
        // Een punch geeft offset en lengte precies mee (offsetMs in de take is afgerond op een ms).
        const offset = exact ? exact.offset : row.offsetMs / 1000;
        const rt = regionTime(d, all);
        const start = at ?? row.startBar;
        // Hoogstens de maten van de opname: de kaart zegt hoeveel seconden dat zijn.
        const length = exact ? exact.length : Math.min(rt.map.secBetween(row.startBar, row.startBar + row.barCount), Math.max(MIN_LENGTH, row.durationMs / 1000 - offset));
        regs[tid] = place(list, { id: crypto.randomUUID(), takeId: row.id, start, offset, length, fadeIn: 0, fadeOut: 0 }, rt);
      }
      d.regions = regs;
      // Vervangen: wat nergens meer klinkt (niet in de regions en niet in een andere
      // comp) gaat uit beeld. Verborgen, niet weggegooid: "Show hidden" haalt het terug.
      if (recModeRef.current === "replace") {
        for (const tid of new Set(fresh.map((row) => trackOfTake(row, first)))) {
          const used = new Set([
            ...(regs[tid] ?? []).map((r) => r.takeId),
            ...(d.comps?.[tid]?.sets ?? []).flatMap((c) => c.regions.map((r) => r.takeId)),
          ]);
          // Wat klonk en nu nergens meer, plus eerdere rondes van deze lus die eronder verdwenen.
          const was = before.get(tid) ?? new Set<string>();
          const gone = all
            .filter((t) => trackOfTake(t, first) === tid && !used.has(t.id) && (was.has(t.id) || fresh.some((f) => f.id === t.id)))
            .map((t) => t.id);
          const tr = tracksOf(d).find((t) => t.id === tid);
          if (tr && gone.length) tr.hiddenTakes = [...new Set([...(tr.hiddenTakes ?? []), ...gone])];
        }
      }
    }, "Record");
  }

  /** Elke ronde knipt de opname door. De eerste knip gooit het aftellen weg. */
  async function onLap(lap: number) {
    if (!recordingRef.current || nativeRec.current) return;
    const previous = await rec.cut(armedRef.current);
    const finishing = lapRef.current;
    lapRef.current = lap;
    if (lap > 0) clearLive();
    if (finishing < 0 || !previous.size) return;
    await uploadTakes(previous, finishing + 1);
  }

  async function startRecording(over?: { from: number; to: number; loop: boolean; free?: boolean }) {
    if (quickRec.current && nativeRun.current) return toggleQuickPunch();
    if (recordingRef.current) return;
    setNotice(null);
    if (transport.current) stop();
    // Staat er niets scherp, dan gaat het geselecteerde spoor mee. Een
    // opnameknop die niets doet legt niets uit.
    let going = tracks.filter((tr) => tr.armed && !playsKit(tr, data));
    if (!going.length && !autoArm) {
      setNotice(s.nothingArmed);
      return;
    }
    if (!going.length) {
      const pick = tracks.find((tr) => tr.id === selected) ?? tracks[0];
      going = [pick];
      updateTrack(pick.id, (tr) => void (tr.armed = true));
    }
    // De browser vragen deze opnames niet weg te gooien bij een volle schijf.
    void keepStorage();
    if (native) return startNativeRecording(going, over);
    going = going.filter((tr) => !instrumentOf(tr, data));
    if (!going.length) {
      setNotice(s.nothingArmed);
      return;
    }
    if (!(await rec.connect())) {
      setNotice(s.noInput);
      return;
    }
    armedRef.current = going.map((tr) => ({ id: tr.id, channel: tr.channel, stereo: !!tr.stereo }));
    if (!rec.start(armedRef.current)) {
      setNotice(s.noInput);
      return;
    }
    lapRef.current = -1;
    takeNoRef.current = takes.length;
    recordingRef.current = true;
    setRecording(true);
    requestAnimationFrame(clearLive);
    if (!(await run(true))) await stopRecording();
  }

  /**
   * Opnemen via de motor: alle ingangen van de scherpe audiosporen in één bestand, en de noten van
   * het keyboard voor de scherpe sporen met een instrument (stap 4 van docs/midi.md).
   */
  async function startNativeRecording(all: TrackSpec[], over?: { from: number; to: number; loop: boolean; free?: boolean }) {
    let inputs = 0;
    try {
      inputs = (await ensureEngine(true)).inputChannels;
    } catch (e) {
      setNotice(`${s.nativeFailed}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const going = all.filter((tr) => !instrumentOf(tr, data));
    const midi = all.filter((tr) => instrumentOf(tr, data)).map((tr) => tr.id);
    const union = [...new Set(going.flatMap((tr) => (tr.stereo ? [tr.channel, tr.channel + 1] : [tr.channel])))]
      .filter((c) => c < inputs)
      .sort((a, b) => a - b);
    if (!union.length && !midi.length) {
      setNotice(s.noInput);
      return;
    }
    armedRef.current = going.map((tr) => ({ id: tr.id, channel: tr.channel, stereo: !!tr.stereo }));
    let path = "";
    try {
      if (union.length) path = await engine.recordStart(union);
      if (midi.length) await engine.midiRecord(true);
    } catch (e) {
      setNotice(`${s.nativeFailed}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    nativeRec.current = { path, union, midi, from: 0, to: 0, looping: false, sr: 0, map: tmap };
    lapRef.current = -1;
    takeNoRef.current = takes.length;
    recordingRef.current = true;
    setRecording(true);
    requestAnimationFrame(clearLive);
    if (!(await run(true, undefined, over))) await stopRecording();
  }

  /**
   * Na het opnemen: de noten van het keyboard als MIDI-blok op elk scherp instrumentspoor (dat naar die
   * ingang luistert). Zonder lus van het opnamebegin tot na de laatste noot; in een lus de lus, met alle
   * rondes samen in één blok (zie `recordedClip`). Wat eronder lag wordt bijgesneden, zoals bij audio.
   */
  /**
   * Waar de piano roll een groove van kan overnemen (stap 4): andere MIDI-blokken en audio-regions (hun aanslagen,
   * alleen met de motor). De aanslagen in tellen van het stuk; hooguit 30 van elk.
   */
  function grooveSources(skip: string): { id: string; label: string; get(): Promise<{ q: number; v?: number }[] | null> }[] {
    const out: { id: string; label: string; get(): Promise<{ q: number; v?: number }[] | null> }[] = [];
    const nameOf = (id: string) => tracks.find((t) => t.id === id)?.name ?? "";
    const at = (bar: number) => tmap.bbt(bar).bar;
    for (const [tid, list] of Object.entries(data.midiClips ?? {})) {
      if (!tracks.some((t) => t.id === tid)) continue;
      for (const c of list) {
        if (c.id === skip || !c.notes.length || out.length >= 30) continue;
        out.push({ id: c.id, label: `${nameOf(tid)} ${at(c.start)}`, get: async () => audibleNotes(c, tmap).map((n) => ({ q: tmap.qAt(c.start) + n.start, v: n.vel })) });
      }
    }
    // Patroonblokken van de drumsequencer: hun slagen met de swing en de accenten van het patroon.
    let drums = 0;
    for (const [tid, list] of Object.entries(data.drumClips ?? {})) {
      const kit = tracks.find((t) => t.id === tid)?.drums;
      if (!kit) continue;
      for (const c of list) {
        if (c.id === skip || drums >= 30) continue;
        const p = kit.patterns.find((x) => x.id === c.patternId);
        if (!p || !Object.values(p.hits).some((row) => row.some((v) => v > 0))) continue;
        drums++;
        out.push({ id: c.id, label: `${nameOf(tid)} ${at(c.start)} · ${p.name}`, get: async () => drumGrooveHits(kit, c, tmap) });
      }
    }
    if (!native) return out;
    let audio = 0;
    for (const tr of tracks) {
      if (isBox(tr)) continue;
      for (const r of regionsOf(data, takes, tr.id, firstTrackId)) {
        if (r.mute || audio >= 30) continue;
        audio++;
        out.push({
          id: r.id,
          label: `${tr.name} ${at(r.start)} · audio`,
          get: async () => {
            const tv = await transientsOf(r.takeId);
            if (!tv) return null;
            const hits: { q: number; v?: number }[] = [];
            for (let i = 0; i < tv.t.length; i++) {
              const f = tv.t[i];
              if (f < r.offset || f > r.offset + r.length || tv.s[i] < 0.1) continue;
              hits.push({ q: tmap.qAt(barAfterFile(rtime, r, r.start, f - r.offset)), v: Math.round(30 + tv.s[i] * 97) });
            }
            return hits;
          },
        });
      }
    }
    return out;
  }
  function saveMidiTakes(info: NonNullable<typeof nativeRec.current>, take: MidiTake) {
    const { sr, map } = info;
    if (!sr || !info.midi.length) return;
    // Monsters naar maten: het begin via de kaart, een lengte vanaf dat begin.
    const at = (f: number) => map.bar(f / sr);
    const made: [string, MidiClip][] = [];
    for (const id of info.midi) {
      const tr = tracks.find((t) => t.id === id);
      if (!tr) continue;
      const played = take.notes
        .filter((n) => !tr.midiIn || take.ports[n.port] === tr.midiIn)
        .map((n) => ({ start: at(n.start), length: at(n.start + n.length) - at(n.start), pitch: n.pitch, vel: n.vel, lap: n.lap, ch: n.ch }));
      // Controllers, pitch bend en aftertouch van dezelfde ingang komen als banen in het blok.
      const heard = (take.ccs ?? []).filter((c) => !tr.midiIn || take.ports[c.port] === tr.midiIn).map((c) => ({ at: at(c.pos), kind: c.kind, num: c.num, v: c.v, lap: c.lap, ch: c.ch }));
      // Een MPE-keyboard (een kanaal per noot): bend, druk en CC 74 worden de lijnen van die noot.
      const { notes, ccs } = mpeExpr(played, heard);
      // Takes in een lus (stap 5b): elke ronde bewaard in het blok, de laatste klinkt.
      const clip = midiRecMode === "takes" && info.looping ? lapClip(notes, info.from, info.to, ccs) : recordedWithCc(notes, ccs, info.from, info.looping ? info.to : null);
      // Kwantiseren tijdens opnemen (piano roll stap 4): op het raster en met de instellingen van de piano roll.
      const q = rollView.q;
      if (clip && q?.input) {
        const st = gridStep(rollView.grid ?? 0.25, rollView.tuplet);
        clip.notes = quantizeNotes(clip.notes, st, q, undefined, Math.round(map.qAt(clip.start) / st) * st);
      }
      if (clip) made.push([id, clip]);
    }
    if (!made.length) return setNotice(MIDI_IN.noNotes);
    update((d) => {
      for (const [id, clip] of made) {
        // Samenvoegen: de noten in het MIDI-blok dat er al lag; anders een nieuw blok dat eronder vervangt.
        const into = midiRecMode === "merge" ? mergeTarget(clipsIn(d, id), clip, (c) => !isDrumClip(c)) : undefined;
        if (into) putClips(d, id, placeClip(clipsIn(d, id).filter((c) => c.id !== into.id), mergeRecorded(into as MidiClip, clip, timeMap(d)), timeMap(d)));
        else putClips(d, id, placeClip(clipsIn(d, id), clip, timeMap(d)));
      }
    });
  }

  /**
   * Capture MIDI (stap 5b van docs/pianoroll.md): wat je in de laatste afspeelronde speelde, ook zonder op opnemen te
   * drukken, als MIDI-blok op het gekozen spoor met een instrument. In een lus de lus (alle rondes samen, of met de
   * stand Takes elke ronde apart), anders van de maat van de eerste noot. Merge en Replace zoals bij opnemen.
   */
  async function captureMidi() {
    if (recordingRef.current) return;
    if (!native) return setNotice(MIDI_IN.captureApp);
    const tr = tracks.find((t) => t.id === selected);
    if (!tr || !instrumentOf(tr, data)) return setNotice(MIDI_IN.captureTrack);
    const take = await engine.midiCapture().catch(() => null);
    if (!take) return setNotice(MIDI_IN.captureApp);
    const sr = await runningSampleRate().catch(() => 0);
    if (!sr) return setNotice(MIDI_IN.captureApp);
    const at = (f: number) => tmap.bar(f / sr);
    const played = take.notes
      .filter((n) => !tr.midiIn || take.ports[n.port] === tr.midiIn)
      .map((n) => ({ start: at(n.start), length: at(n.start + n.length) - at(n.start), pitch: n.pitch, vel: n.vel, lap: n.lap, ch: n.ch }));
    const heard = (take.ccs ?? []).filter((c) => !tr.midiIn || take.ports[c.port] === tr.midiIn).map((c) => ({ at: at(c.pos), kind: c.kind, num: c.num, v: c.v, lap: c.lap, ch: c.ch }));
    const { notes, ccs } = mpeExpr(played, heard);
    const range = captureRange(notes, loop && loopRange ? loopRange : null);
    const clip = !range ? null : midiRecMode === "takes" && range.to !== null ? lapClip(notes, range.from, range.to, ccs) : recordedWithCc(notes, ccs, range.from, range.to);
    if (!clip) return setNotice(MIDI_IN.captureNone);
    const q = rollView.q;
    if (q?.input) {
      const st = gridStep(rollView.grid ?? 0.25, rollView.tuplet);
      clip.notes = quantizeNotes(clip.notes, st, q, undefined, Math.round(tmap.qAt(clip.start) / st) * st);
    }
    update((d) => {
      const into = midiRecMode === "merge" ? mergeTarget(clipsIn(d, tr.id), clip, (c) => !isDrumClip(c)) : undefined;
      if (into) putClips(d, tr.id, placeClip(clipsIn(d, tr.id).filter((c) => c.id !== into.id), mergeRecorded(into as MidiClip, clip, timeMap(d)), timeMap(d)));
      else putClips(d, tr.id, placeClip(clipsIn(d, tr.id), clip, timeMap(d)));
    }, "Capture MIDI");
    setSelClip({ trackId: tr.id, id: clip.id });
  }

  /** Punch-stukken uit één opname als takes, met de region precies op het bereik (docs/punch.md). */
  async function savePunchSegments(path: string, union: number[], armed: Armed[], segs: { seg: NonNullable<ReturnType<typeof punchSegment>>; at: number }[], sr: number, map: TimeMap) {
    const number = ++takeNoRef.current;
    for (const [i, { seg, at }] of segs.entries()) {
      const fresh: Take[] = [];
      for (const a of armed) {
        const chans = (a.stereo ? [a.channel, a.channel + 1] : [a.channel]).map((c) => union.indexOf(c)).filter((k) => k >= 0);
        if (!chans.length) continue;
        const row = await store.addTake({
          songId: song.id,
          trackId: a.id,
          name: segs.length > 1 ? s.takeLapName(number, i + 1) : s.takeName(number),
          durationMs: ((seg.fileTo - seg.fileFrom) / sr) * 1000,
          startBar: Math.floor(at),
          barCount: Math.max(1, Math.ceil(map.barAfter(at, seg.lengthSec) - Math.floor(at) - 1e-6)),
          bpm,
          lap: 0,
          mime: "audio/wav",
          offsetMs: Math.round(seg.offsetMs),
        });
        if (!row) continue;
        if (!(store.nativeTake && (await store.nativeTake(row, { path, channels: chans, from: seg.fileFrom, to: seg.fileTo })))) {
          const wav = await engine.takeFromRecording(path, chans, seg.fileFrom, seg.fileTo, row.id);
          await store.putAudio(row, new Blob([wav], { type: "audio/wav" }));
        }
        fresh.push(row);
      }
      if (fresh.length) placeFresh(fresh, at, { offset: seg.offsetMs / 1000, length: seg.lengthSec });
    }
    await refreshTakes();
  }

  /**
   * Quick punch (docs/punch.md): met de stand aan neemt de motor bij Play al op voor de scherpe sporen; opnemen aan en uit
   * tijdens het spelen zet alleen de punten. Zonder scherpe audiosporen gewoon afspelen.
   */
  /** Auto input (docs/punch.md): het punch-venster in maten naar de motor (null: geen grens). */
  function monitorGate(fromBar: number | null, toBar: number | null, closed = false) {
    void runningSampleRate().then((sr) => {
      const f = (b: number | null) => (b === null ? null : Math.round(tmap.sec(b) * sr));
      return engine.monitorGate(f(fromBar), f(toBar), closed);
    }).catch(() => {});
  }
  async function startQuickPunch() {
    const going = tracks.filter((tr) => tr.armed && !playsKit(tr, data) && !instrumentOf(tr, data));
    if (!going.length) return void run(false);
    let info: Awaited<ReturnType<typeof ensureEngine>>;
    try {
      info = await ensureEngine(true);
    } catch (e) {
      setNotice(`${s.nativeFailed}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const union = [...new Set(going.flatMap((tr) => (tr.stereo ? [tr.channel, tr.channel + 1] : [tr.channel])))].filter((c) => c < info.inputChannels).sort((a, b) => a - b);
    if (!union.length) return void run(false);
    const armed = going.map((tr) => ({ id: tr.id, channel: tr.channel, stereo: !!tr.stereo }));
    try {
      const path = await engine.recordStart(union);
      // Auto input: dicht tot het eerste punch-in.
      monitorGate(null, null, true);
      quickRec.current = { path, union, armed, sr: info.sampleRate, map: tmap, toggles: [] };
    } catch (e) {
      setNotice(`${s.nativeFailed}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (!(await run(false))) {
      quickRec.current = null;
      await engine.recordStop().catch(() => null);
      return;
    }
    // In een lus: de rondes tellen mee (docs/punch.md, quick punch in een lus).
    if (quickRec.current) quickRec.current.loop = nativeRun.current?.loopFrames ?? null;
  }
  /** Opnemen aan of uit tijdens quick punch, op het monster dat je nu hoort. */
  function toggleQuickPunch() {
    const q = quickRec.current;
    if (!q) return;
    q.toggles.push(quickAt(q, lastPos.current ?? cursorRef.current));
    const inside = q.toggles.length % 2 === 1;
    // Auto input: open vanaf nu (ook over de lusgrens heen), dicht na het punch-out.
    if (inside) void engine.monitorGate(0, null).catch(() => {});
    else void engine.monitorGate(null, null, true).catch(() => {});
    setRecording(inside);
  }
  /** De plek `bar` als uitgerold monster: in een lus plus de rondes die de motor al speelde (zie `unwrapNear`). */
  function quickAt(q: NonNullable<typeof quickRec.current>, bar: number): number {
    const f = Math.round(q.map.sec(bar) * q.sr);
    if (!q.loop) return f;
    const st = engineStatus();
    return unwrapNear(f, st ? st.frame + st.laps * q.loop.len : f, q.loop);
  }
  async function finishQuickPunch(q: NonNullable<typeof quickRec.current>, stopAt: number, pending: Promise<EngineRecording | null> | null) {
    const r = (pending ? await pending.catch(() => null) : null) ?? (await engine.recordStop().catch(() => null));
    const pieces = quickPieces(q.toggles, stopAt, q.loop ?? null);
    if (!r || !pieces.length) return;
    const segs = pieces.flatMap(({ a, b, at }) => {
      const seg = punchSegment(a, b, r.startFrame, r.frames, q.sr, QUICK_HANDLE_SEC);
      return seg ? [{ seg, at: q.map.bar(at / q.sr) }] : [];
    });
    if (!segs.length) return setNotice(PUNCH.nothing);
    await savePunchSegments(r.path, q.union, q.armed, segs, q.sr, q.map);
  }

  /**
   * Na het opnemen via de motor: de opname in takes knippen, precies op de
   * maatgrenzen. De motor heeft je spel al uitgelijnd (startFrame is het
   * monster van de tijdbalk waar de eerste opgenomen sample hoort). In een lus
   * is elke ronde een take; het aftellen valt er vanzelf buiten.
   */
  async function saveNativeTakes(info: NonNullable<typeof nativeRec.current>, r: EngineRecording) {
    const { sr, map } = info;
    if (!sr) return;
    if (info.punch) {
      const A = Math.round(map.sec(info.punch.from) * sr);
      const B = Math.round(map.sec(info.punch.to) * sr);
      const seg = punchSegment(A, B, r.startFrame, r.frames, sr);
      if (!seg) return setNotice(PUNCH.nothing);
      await savePunchSegments(r.path, info.union, armedRef.current, [{ seg, at: info.punch.from }], sr, map);
      return;
    }
    const S = r.startFrame;
    const segs = takeSegments({ sampleRate: sr, map, from: info.from, to: info.to, looping: info.looping, startFrame: S, frames: r.frames });
    const number = ++takeNoRef.current;
    const fresh: Take[] = [];
    for (const seg of segs) {
      for (const a of armedRef.current) {
        const chans = (a.stereo ? [a.channel, a.channel + 1] : [a.channel]).map((c) => info.union.indexOf(c)).filter((i) => i >= 0);
        if (!chans.length) continue;
        const row = await store.addTake({
          songId: song.id,
          trackId: a.id,
          name: info.looping ? s.takeLapName(number, seg.lap) : s.takeName(number),
          durationMs: ((seg.fileTo - seg.fileFrom) / sr) * 1000,
          startBar: Math.floor(info.from),
          barCount: seg.barCount,
          bpm,
          lap: seg.lap,
          mime: "audio/wav",
          offsetMs: Math.round(seg.offsetMs),
        });
        if (!row) continue;
        // In een projectmap schrijft de motor de take zelf in Audio Files.
        if (!(store.nativeTake && (await store.nativeTake(row, { path: r.path, channels: chans, from: seg.fileFrom, to: seg.fileTo })))) {
          const wav = await engine.takeFromRecording(r.path, chans, seg.fileFrom, seg.fileTo, row.id);
          await store.putAudio(row, new Blob([wav], { type: "audio/wav" }));
        }
        fresh.push(row);
      }
    }
    // Het ruwe bestand blijft 14 dagen staan (de app ruimt het daarna op), zodat
    // je spel niet weg is als er bij het knippen iets misging.
    if (fresh.length) placeFresh(fresh, info.looping ? undefined : info.from);
    // Zeggen als de ingang niet alles aanleverde of de tijdstempels niet klopten.
    const got = r.frames / sr;
    const want = r.framesExpected / sr;
    if (r.framesLost > 0 || got < want * 0.95) setNotice(s.recShort(got, want, r.framesLost / sr));
    else if (r.alignedBy === "position") setNotice(s.recByPosition(r.startClock === null ? null : Math.round(((r.startClock - r.startPosition) / sr) * 1000)));
    await refreshTakes();
  }

  // ---------------------------------------------------------------- altijd meeopnemen
  /** De ingangen die de audiosporen gebruiken: die lopen mee in de capture-strook. */
  const captureChannels = [...new Set(tracks.filter((tr) => (tr.kind ?? "audio") === "audio").flatMap((tr) => (tr.stereo ? [tr.channel, tr.channel + 1] : [tr.channel])))].sort((a, b) => a - b);
  /** Welk audiospoor en welke maat onder dit punt liggen (voor slepen uit de strook). */
  function captureDropAt(x: number, y: number, alt: boolean): CaptureDrop | null {
    const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-track]");
    const tr = tracks.find((t) => t.id === lane?.dataset.track);
    const tl = lane?.querySelector<HTMLElement>(":scope > .tl");
    if (!tr || !tl || (tr.kind ?? "audio") !== "audio") return null;
    const r = tl.getBoundingClientRect();
    const at = snap(Math.max(0, (x - r.left) / barW), alt ? 0 : gridSnap, tmap);
    const { bar, beat } = tmap.bbt(at);
    const color = trackColor(tr.color, tracks.indexOf(tr), pal);
    return { trackId: tr.id, at, label: s.captureDropOn(tr.name, beat > 1 ? `${bar}.${beat}` : String(bar)), tl, left: at * barW, color };
  }
  /**
   * Een stuk uit de strook als gewone take: de motor schrijft het als opname, daarna
   * gaat het zoals elke opname de projectmap in. Twee seconden ervoor gaan verborgen
   * mee in de take, zodat je de region naar links kunt uitrekken.
   */
  async function placeCapture(from: number, to: number, oldest: number, drop: CaptureDrop | null) {
    const tr = tracks.find((t) => t.id === (drop?.trackId ?? selected));
    if (!tr || (tr.kind ?? "audio") !== "audio" || to <= from) {
      setNotice(s.captureDropHint);
      return;
    }
    try {
      const info = await ensureEngine(true);
      const sr = info.sampleRate;
      const chans = tr.stereo ? [tr.channel, tr.channel + 1] : [tr.channel];
      const pre = Math.min(2 * sr, Math.max(0, from - oldest));
      const ex = await engine.captureTake(from - pre, to, chans);
      const at = drop?.at ?? cursor;
      const lead = from - ex.from;
      const row = await store.addTake({
        songId: song.id,
        trackId: tr.id,
        name: s.captureTakeName(++takeNoRef.current),
        durationMs: (ex.frames / sr) * 1000,
        startBar: Math.floor(at),
        barCount: Math.max(1, Math.ceil(tmap.barAfter(Math.floor(at), (to - from) / sr) - Math.floor(at) - 1e-6)),
        bpm,
        lap: 0,
        mime: "audio/wav",
        offsetMs: Math.round((lead / sr) * 1000),
      });
      if (!row) return;
      const all = chans.map((_, i) => i);
      if (!(store.nativeTake && (await store.nativeTake(row, { path: ex.path, channels: all, from: 0, to: ex.frames })))) {
        const wav = await engine.takeFromRecording(ex.path, all, 0, ex.frames, row.id);
        await store.putAudio(row, new Blob([wav], { type: "audio/wav" }));
      }
      placeFresh([row], at);
      setSelected(tr.id);
      await refreshTakes();
    } catch (e) {
      setNotice(`${s.captureFailed}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function stopRecording() {
    if (!recordingRef.current) return;
    if (nativeRec.current) {
      const info = nativeRec.current;
      nativeRec.current = null;
      recordingRef.current = false;
      setRecording(false);
      stop();
      const pending = nativeStopped.current;
      nativeStopped.current = null;
      const r = (pending ? await pending : null) ?? (await engine.recordStop().catch(() => null));
      clearLive();
      if (info.midi.length) {
        const take = await engine.midiTake().catch(() => null);
        void engine.midiRecord(false).catch(() => {});
        if (take) saveMidiTakes(info, take);
      }
      if (r) await saveNativeTakes(info, r);
      return;
    }
    recordingRef.current = false;
    setRecording(false);
    stop();
    const results = await rec.stop();
    const finishing = lapRef.current;
    lapRef.current = -1;
    clearLive();
    // Alleen afgeteld en toen gestopt: daar zit geen spel in.
    if (!results.size || finishing < 0) return;
    await uploadTakes(results, finishing + 1);
  }

  function toggleRecord() {
    if (follower) return follower.call("record");
    if (recordingRef.current) void stopRecording();
    else void startRecording();
  }

  // ---------------------------------------------------------------- akkoorden
  // Typen in de Chords-ruler: dubbelklik op een maat of tik een letter A tot G.
  // Uit het Theory-paneel klikken zet een akkoord op de selectie of de cursor.
  const [editing, setEditing] = useState<{ bar: number; text: string; typed?: boolean } | null>(null);
  const chordClip = useRef<string[]>([]);

  /** De maten waar een akkoordkeuze op slaat: de selectie, anders de cursormaat. */
  function chordTarget() {
    const at = Math.min(total - 1, Math.floor(cursor));
    return sel ? { from: Math.floor(sel.from), to: Math.min(total, Math.ceil(sel.to - 1e-9)) } : { from: at, to: at + 1 };
  }

  function putChord(symbol: string) {
    const { from, to } = chordTarget();
    setChords(from, Array.from({ length: to - from }, () => symbol));
  }

  function openChordEditor(bar: number, text?: string) {
    if (recordingRef.current) return;
    const b = Math.max(0, Math.min(total - 1, bar));
    setSel(null);
    setCursor(b);
    setEditing({ bar: b, text: text ?? bars[b]?.chord.trim() ?? "", typed: text !== undefined });
  }

  /** Wat het invoerveld teruggeeft: null is annuleren. */
  function chordEdited(bar: number, value: string | null, move: "close" | "next" | "prev") {
    if (value !== null && value !== (bars[bar]?.chord.trim() ?? "")) setChords(bar, [value]);
    const nextBar = move === "prev" ? bar - 1 : bar + 1;
    if (move !== "close" && nextBar >= 0 && nextBar < total) {
      setCursor(nextBar);
      setEditing({ bar: nextBar, text: bars[nextBar]?.chord.trim() ?? "" });
      return;
    }
    setEditing(null);
    if (value !== null && move === "close") setCursor(Math.min(total - 1, bar + 1));
  }

  /** De toetsen voor akkoorden en ongedaan maken. Waar als de toets gebruikt is. */
  /** A tot en met G zonder modifier: een akkoord typen op de cursor. */
  function chordKey(e: KeyboardEvent): boolean {
    if (view !== "edit" || recordingRef.current) return false;
    if (!e.metaKey && !e.ctrlKey && !e.altKey && /^[a-g]$/i.test(e.key)) {
      openChordEditor(Math.floor(cursor), e.key.toUpperCase());
      return true;
    }
    return false;
  }

  /**
   * Rechtermuisknop op een akkoord (in de Chords-ruler of op het
   * begeleidingsspoor): bewerken, wissen, kopiëren, plakken, of meteen een
   * akkoord uit de toonsoort. Dubbel rechts klikken of Alt-klik wist meteen.
   * Ligt de maat in de selectie, dan geldt het voor de hele selectie.
   */
  function chordRange(bar: number) {
    const b = Math.max(0, Math.min(total - 1, bar));
    return sel && b + 1 > sel.from && b < sel.to ? { from: Math.floor(sel.from), to: Math.min(total, Math.ceil(sel.to - 1e-9)) } : { from: b, to: b + 1 };
  }
  function clearChords(bar: number) {
    const r = chordRange(bar);
    setChords(r.from, Array.from({ length: r.to - r.from }, () => ""));
  }
  function chordMenu(e: React.MouseEvent<HTMLElement>, bar: number) {
    if (recordingRef.current || bar < 0 || bar >= total) return;
    const r = chordRange(bar);
    if (r.to - r.from === 1) {
      setSel(null);
      setCursor(r.from);
    }
    const name = bars[r.from]?.chord.trim();
    const many = r.to - r.from > 1;
    const k = bars[r.from].key;
    const has = bars.slice(r.from, r.to).some((b) => b.chord.trim());
    ctx.open(
      e,
      [
        { kind: "title", label: many ? s.putOn(r.to - r.from) : `${s.bar(r.from + 1)}${name ? `: ${name}` : ""}` },
        { label: s.chordEdit, hint: "Enter", onClick: () => openChordEditor(r.from) },
        { label: s.chordDelete, hint: s.doubleRightClick, disabled: !has, onClick: () => clearChords(bar) },
        { kind: "sep" },
        { label: s.copy, hint: "Mod+C", disabled: !has, onClick: () => void (chordClip.current = bars.slice(r.from, r.to).map((b) => b.chord.trim())) },
        {
          label: s.paste, hint: "Mod+V", disabled: !chordClip.current.length,
          onClick: () => setChords(r.from, chordClip.current.slice(0, total - r.from)),
        },
        { kind: "sep" },
        { kind: "title", label: s.chordsInKey(keyName(k, s)) },
        ...diatonicSymbols(k).map((d) => ({
          label: `${d.symbol}  ${d.numeral}`, checked: !many && d.symbol === name,
          onClick: () => setChords(r.from, Array.from({ length: r.to - r.from }, () => d.symbol)),
        })),
        { kind: "sep" },
        ...rulerItems(),
      ],
      has ? () => clearChords(bar) : undefined,
    );
  }

  const barFromEvent = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.floor((e.clientX - r.left) / barW);
  };

  // ---------------------------------------------------------------- takes kiezen
  // Elk spoor klapt open in een baan per take, zoals de playlists in Pro Tools.
  // Klik of sleep over de maten van een take: die maten klinken dan uit die take.
  const [openTakes, setOpenTakes] = useState<Record<string, boolean>>(saved0.openTakes ?? {});
  /** Per spoor (of `__master`) de automationlijn die open staat. */
  const [autoLanesOwn, setAutoLanesOwn] = useState<Record<string, string>>(saved0.autoLanes ?? {});
  /** De automation-stand (autoFocus.ts): op elk spoor de lijn van de laatst aangeraakte knop. */
  const [autoFocusSt, setAutoFocusSt] = useState<{ focus: FocusParam } | null>(saved0.autoFocus ?? null);
  /** Wat er open staat: in de stand afgeleid van de parameter, anders de eigen keuze per spoor. */
  const autoLanes = autoFocusSt
    ? focusLanes(
        autoFocusSt.focus,
        Object.fromEntries(
          ["__master", ...tracksOf(data).filter((t) => !t.hidden).map((t) => t.id)].map((o) => {
            const t = tracksOf(data).find((x) => x.id === o);
            return [o, o === "__master" ? { inserts: data.mix?.masterInserts ?? [], sends: [], pan: false } : { inserts: t?.inserts ?? [], sends: t?.sends ?? [], pan: true }];
          }),
        ),
      )
    : autoLanesOwn;
  /** Een baan zelf kiezen of sluiten beëindigt de stand; wat hij toonde wordt het begin. */
  let focusEnded = false;
  const setAutoLanes = (v: React.SetStateAction<Record<string, string>>) => {
    if (autoFocusSt && !focusEnded) {
      focusEnded = true;
      const base = autoLanes;
      setAutoFocusSt(null);
      setAutoLanesOwn(() => base);
    }
    setAutoLanesOwn(v);
  };
  /** Staat er ergens een automationbaan open (de knop boven de spoorkoppen licht dan op)? */
  const autoShown = Object.keys(autoLanes).length > 0;
  /** De laatst aangeraakte knop, ook als de stand uit staat (aanzetten begint daarmee). */
  const lastFocus = useRef<FocusParam | null>(saved0.autoFocus?.focus ?? null);
  /** Tijdens een automation-pas: de voorlopige lijnen per spoor (null: er wordt niet geschreven). */
  const [autoPass, setAutoPass] = useState<Record<string, Automation | undefined> | null>(null);
  const passRef = useRef<Record<string, Automation | undefined> | null>(null);
  /** De lijnen van een spoor (of `__master`) met wat de pas schrijft erin. */
  const lanesNow = (owner: string): Automation | undefined =>
    autoPass && owner in autoPass ? autoPass[owner] : owner === "__master" ? data.mix?.masterAutomation : tracks.find((t) => t.id === owner)?.automation;
  /** Per spoor: ook de verborgen takes tonen (alleen nu, niet bewaard). */
  const [showHidden, setShowHidden] = useState<Record<string, boolean>>({});
  const [renamingComp, setRenamingComp] = useState<string | null>(null);
  /** De comping-stijl van de indeling (compStyle.ts): weergave en bediening van de takebanen. */
  const cstyle = compStyle(layout.comping);
  const compName = (n: number) => compNameFor(cstyle, n, s.compName);
  /** Iets doen met de comps van een spoor; de huidige regions gaan mee. */
  function editComps(trackId: string, fn: (d: SongData, current: Region[]) => SongData) {
    update((d) => {
      const current = regionsOf(d, takes, trackId, tracksOf(d)[0].id);
      Object.assign(d, fn(d, current));
    });
  }
  const [picking, setPicking] = useState<(CompPick & { x?: number; y?: number }) | null>(null);
  /** Stijlen die eerst kiezen en dan promoten (Pro Tools, Ableton): het gekozen stuk op een takebaan, in maten. */
  const [takeSel, setTakeSel] = useState<{ trackId: string; takeId: string; from: number; to: number } | null>(null);
  const [auditioning, setAuditioning] = useState<string | null>(null);
  const audition = useRef<CompTransport | null>(null);

  /** Maten uit een take kiezen: die maten worden een region op het spoor. */
  /**
   * Comping per stuk (docs/comping.md): het geveegde stuk van de take in de comp, met een crossfade op elke naad
   * (`compSwipe`). Een klik zonder vegen kiest het stuk van de comp onder de muis (of de maat).
   */
  function pick(p: CompPick) {
    const take = takesRef.current.find((t) => t.id === p.takeId);
    if (!take) return;
    let a = Math.min(p.from, p.to);
    let end = Math.max(p.from, p.to);
    if (end - a < 1e-6) {
      const d0 = dataRef.current;
      [a, end] = clickSpan(regionsOf(d0, takesRef.current, p.trackId, tracksOf(d0)[0].id), p.at ?? a, rtimeOf(d0));
      a = Math.max(a, take.startBar);
    }
    editRegions(p.trackId, (list, d) => {
      const songBpm = d.bpm ?? 92;
      const map = timeMap(d);
      // Zonder wisselingen: de maat van de opname (zijn eigen tempo); met wisselingen volgt de kaart.
      const offset = take.offsetMs / 1000 + (map.constant ? (a - take.startBar) * (240 / (take.bpm || songBpm)) : map.secBetween(take.startBar, a));
      // Met tape-stand is een maat op de tijdlijn een maat van de opname.
      const span = d.tape ? (end - a) * (240 / (take.bpm || songBpm)) : map.secBetween(a, end);
      const length = Math.min(span, takeSeconds(take) - offset);
      if (length <= MIN_LENGTH || offset < 0) return list;
      return compSwipe(list, { id: crypto.randomUUID(), takeId: take.id, start: a, offset, length, fadeIn: 0, fadeOut: 0 }, rtimeOf(d), sourceSeconds, COMP_XFADE, xfadeKind);
    }, [], "Comp");
  }

  /**
   * Promoten (Pro Tools, Ableton, Studio One; compStyle.ts): het gekozen stuk van een takebaan naar de comp, of zonder
   * keuze de hele take. Zonder spoor: het stuk dat gekozen is (`takeSel`).
   */
  function promoteTake(trackId?: string, takeId?: string) {
    const selNow = takeSel;
    const tid = takeId ?? selNow?.takeId;
    const take = takesRef.current.find((t) => t.id === tid);
    const trk = trackId ?? selNow?.trackId;
    if (!take || !trk) return false;
    const [a, b] = promoteSpan(selNow && selNow.takeId === take.id ? selNow : null, takeRange(take));
    pick({ trackId: trk, takeId: take.id, from: a, to: b });
    setTakeSel(null);
    return true;
  }

  /** Het stuk van de comp onder de cursor (of de gekozen region) uit de vorige of volgende take (Ableton: Ctrl/Cmd+pijl). */
  function cycleCompTake(dir: 1 | -1) {
    const d = dataRef.current;
    const first = tracksOf(d)[0].id;
    const trackId = selRegion?.trackId ?? selected ?? null;
    if (!trackId) return false;
    const own = takesRef.current.filter((tk) => trackOfTake(tk, first) === trackId && !tracksOf(d).find((t) => t.id === trackId)?.hiddenTakes?.includes(tk.id));
    const order = laneOrder(own, cstyle.newestFirst).map((tk) => ({ id: tk.id, ...takeRange(tk) }));
    const comp = regionsOf(d, takesRef.current, trackId, first);
    // Het midden van de gekozen region: zijn begin ligt door de crossfade nog in het stuk ervoor.
    const picked = selRegion && selRegion.trackId === trackId ? comp.find((x) => x.id === selRegion.id) : undefined;
    const rt = rtimeOf(d);
    const at = picked ? (picked.start + regionEnd(picked, rt)) / 2 : cursor;
    const hit = cycleTake(comp, at, order, dir, rt);
    if (!hit) return false;
    pick({ trackId, takeId: hit.takeId, from: hit.from, to: hit.to });
    return true;
  }

  async function listen(id: string) {
    audition.current?.stop();
    audition.current = null;
    if (auditioning === id) return setAuditioning(null);
    if (transport.current) stop();
    setAuditioning(id);
    audition.current = await playTake(id, () => {
      audition.current = null;
      setAuditioning((cur) => (cur === id ? null : cur));
    });
    if (!audition.current) setAuditioning(null);
  }

  /** Een take weggooien: weg uit beeld en uit de comp, het geluid blijft (Ctrl+Z zet hem terug). */
  function removeTake(take: Take) {
    if (auditioning === take.id) {
      audition.current?.stop();
      setAuditioning(null);
    }
    update((d) => {
      Object.assign(d, compWithoutTake(d, takesRef.current, take.id));
      if (d.regions) for (const k of Object.keys(d.regions)) d.regions[k] = d.regions[k].filter((r) => r.takeId !== take.id);
      d.removedTakes = [...new Set([...(d.removedTakes ?? []), take.id])];
    });
    setUndoNote(s.deletedTake(take.name));
  }

  // ---------------------------------------------------------------- audio importeren
  // Wat je importeert wordt gekopieerd naar de opslag van het project, net als
  // Pro Tools het naar de Audio Files van de sessie kopieert. Gooi je het
  // origineel elders op je computer weg, dan blijft je project heel.
  const fileInput = useRef<HTMLInputElement>(null);
  const importAt = useRef<{ trackId: string; at: number } | null>(null);
  const [dropLane, setDropLane] = useState<string | null>(null);
  /** Waar iets uit de browser zou landen (maat), voor de lijn tijdens het slepen. */
  const [dropBar, setDropBar] = useState<number | null>(null);
  function askImport(trackId = selected, at = cursor) {
    setAddMenu(false);
    importAt.current = { trackId, at };
    fileInput.current?.click();
  }
  /**
   * Een MIDI-bestand (.mid) als MIDI-blokken vanaf maat `at` (stap 5 van docs/midi.md): het eerste spoor
   * met noten op dit spoor (als dat MIDI-blokken kan hebben), elk volgend op een nieuw spoor eronder.
   * De tellen blijven, het tempo van het project geldt.
   */
  async function importMidiFile(file: File, trackId: string, at: number) {
    let smf;
    try {
      smf = readSmf(new Uint8Array(await file.arrayBuffer()));
    } catch {
      setNotice(MIDI_IN.importFailed);
      return;
    }
    const parts = smf.tracks.filter((t) => t.notes.length);
    if (!parts.length) return setNotice(MIDI_IN.importFailed);
    const base = file.name.replace(/\.[^.]+$/, "");
    update((d) => {
      let target = tracksOf(d).find((t) => t.id === trackId);
      parts.forEach((part, k) => {
        if (k > 0 || !hasRegions(target)) {
          const list = tracksOf(d);
          const at2 = target ? list.indexOf(target) + 1 : list.length;
          const fresh: TrackSpec = { id: crypto.randomUUID(), name: part.name ?? `${base} ${k + 1}`, channel: 0, armed: false, instrument: { ...DEFAULT_INSTRUMENT } };
          d.tracks = [...list.slice(0, at2), fresh, ...list.slice(at2)];
          target = fresh;
        }
        const notes = part.notes.map((n) => ({ id: noteId(), pitch: n.pitch, start: n.start, length: n.length, vel: n.vel, ...(n.rel ? { rel: n.rel } : {}), ...(n.expr ? { expr: n.expr } : {}) }));
        const clip: MidiClip = { id: midiClipId(), start: at, bars: barsFor(notes), notes, ...(part.cc ? { cc: part.cc } : {}) };
        putClips(d, target!.id, placeClip(clipsIn(d, target!.id), clip, timeMap(d)));
      });
    });
    setNotice(MIDI_IN.imported(parts.length));
  }

  /**
   * Een MusicXML-bestand (.musicxml, .xml, .mxl; stap 4 van docs/notatie.md): elke part een MIDI-blok vanaf maat `at`,
   * de eerste op dit spoor (als dat MIDI-blokken kan hebben), de rest op nieuwe sporen eronder, met balk, tab en
   * spelling uit het bestand. Een leeg project neemt tempo, maatsoort en toonsoort over.
   */
  async function importMusicXmlFile(file: File, trackId: string, at: number) {
    const [{ readMusicXml, readMxl }, { adoptXmlTiming, isEmptySong, partNotes }] = await Promise.all([import("@/lib/notation/musicxml"), import("@/lib/notation/songXml")]);
    let sc;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      // Guitar Pro (GP3 tot GP8) via alphaTab, lui geladen; anders MusicXML.
      sc = /\.(gpx?|gp[345])$/i.test(file.name)
        ? (await import("@/lib/notation/gp")).readGuitarPro(buf)
        : readMusicXml(/\.mxl$/i.test(file.name) ? readMxl(buf) : new TextDecoder().decode(buf));
    } catch {
      setNotice(SC.importFailed);
      return;
    }
    const parts = sc.parts.filter((p) => p.notes.length);
    if (!parts.length) return setNotice(SC.importFailed);
    update((d) => {
      if (at === 0 && isEmptySong(d)) adoptXmlTiming(d, sc);
      let target = tracksOf(d).find((t) => t.id === trackId);
      parts.forEach((part, k) => {
        const score = Object.keys(part.score).length ? part.score : undefined;
        // Een drumpartij (percussiebalk) speelt op de drumkit; een spoor met een ander instrument krijgt hem niet.
        const kit = part.score.staff === "drums";
        if (k > 0 || !hasRegions(target) || (kit && !playsKit(target!, d))) {
          const list = tracksOf(d);
          const at2 = target ? list.indexOf(target) + 1 : list.length;
          const fresh: TrackSpec = {
            id: crypto.randomUUID(),
            name: part.name,
            channel: 0,
            armed: false,
            ...(kit ? { instrument: { type: "drums" }, drums: defaultKit("Pattern 1") } : { instrument: { ...DEFAULT_INSTRUMENT } }),
            ...(score ? { score } : {}),
          };
          d.tracks = [...list.slice(0, at2), fresh, ...list.slice(at2)];
          target = fresh;
        } else if (score && !target!.score) {
          const id = target!.id;
          d.tracks = tracksOf(d).map((t) => (t.id === id ? { ...t, score } : t));
          target = tracksOf(d).find((t) => t.id === id);
        }
        const notes = partNotes(part, noteId);
        const clip: MidiClip = { id: midiClipId(), start: at, bars: barsFor(notes), notes };
        putClips(d, target!.id, placeClip(clipsIn(d, target!.id), clip, timeMap(d)));
      });
    }, "Import MusicXML");
    setNotice(SC.imported(parts.length));
  }

  async function exportMusicXml() {
    const [{ writeMusicXml }, { songToXml }] = await Promise.all([import("@/lib/notation/musicxml"), import("@/lib/notation/songXml")]);
    const inp = songToXml(dataRef.current, title);
    if (!inp) return setNotice(SC.noNotes);
    saveFile(new Blob([writeMusicXml(inp)], { type: "application/vnd.recordare.musicxml+xml" }), `${title || "Score"}.musicxml`);
  }

  async function exportGuitarPro() {
    const [{ writeMusicXml }, { songToXml }, { writeGuitarPro }] = await Promise.all([import("@/lib/notation/musicxml"), import("@/lib/notation/songXml"), import("@/lib/notation/gp")]);
    const inp = songToXml(dataRef.current, title);
    if (!inp) return setNotice(SC.noNotes);
    saveFile(new Blob([writeGuitarPro(writeMusicXml(inp)) as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }), `${title || "Score"}.gp`);
  }

  async function importFiles(files: File[], trackId: string, at: number) {
    void keepStorage();
    // Een video wordt het videospoor (en zijn geluid een eigen spoor), niet een take op dit spoor.
    const vids = files.filter(isVideoFile);
    if (vids.length) {
      await importVideo(vids[0]);
      files = files.filter((f) => !isVideoFile(f));
      if (!files.length) return;
    }
    let pos = snap(at, gridSnap, tmap);
    const songBpm = tmap.bpmAt(pos);
    for (const file of files) {
      if (/\.midi?$/i.test(file.name)) {
        await importMidiFile(file, trackId, Math.floor(pos));
        continue;
      }
      if (/\.(musicxml|mxl|xml|gpx?|gp[345])$/i.test(file.name)) {
        await importMusicXmlFile(file, trackId, Math.floor(pos));
        continue;
      }
      setNotice(s.importing(file.name));
      let seconds = 0;
      try {
        const ctx = await audioContext();
        const buf = await ctx.decodeAudioData(await file.arrayBuffer());
        seconds = buf.duration;
      } catch {
        setNotice(s.importFailed(file.name));
        continue;
      }
      const row = await store.addTake({
        songId: song.id,
        trackId,
        name: file.name.replace(/\.[^.]+$/, ""),
        durationMs: seconds * 1000,
        startBar: Math.floor(pos),
        barCount: Math.max(1, Math.ceil(tmap.barAfter(Math.floor(pos), seconds) - Math.floor(pos) - 1e-9)),
        bpm: songBpm,
        lap: 0,
        mime: file.type || "audio/wav",
        offsetMs: 0,
      });
      if (!row) {
        setNotice(s.importFailed(file.name));
        continue;
      }
      await store.putAudio(row, file);
      const start = pos;
      editRegions(
        trackId,
        (list, d) => place(list, { id: crypto.randomUUID(), takeId: row.id, start, offset: 0, length: seconds, fadeIn: 0, fadeOut: 0 }, regionTime(d, [...takesRef.current, row])),
        [row],
        "Import audio",
      );
      // Meerdere bestanden komen achter elkaar.
      pos = tmap.barAfter(pos, seconds);
      setNotice(null);
    }
    await refreshTakes();
  }

  // ---------------------------------------------------------------- videospoor (docs/video.md)
  const videoInput = useRef<HTMLInputElement>(null);
  const video = data.video ?? null;
  const vidKey = video ? `${video.id}|${video.file ?? ""}` : "";
  const [vidLoaded, setVidLoaded] = useState<{ key: string; url: string | null }>({ key: "", url: null });
  const vidUrl = vidKey && vidLoaded.key === vidKey ? vidLoaded.url : null;
  useEffect(() => {
    if (!video) return;
    let alive = true;
    void videoUrl(store, video).then((url) => alive && setVidLoaded({ key: vidKey, url }));
    return () => void (alive = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vidKey]);
  /**
   * Een video importeren: het bestand in het project, framerate, maat en timecode uit
   * het bestand, en het geluid als take op een nieuw spoor (los te dempen). Vervangt
   * een eerdere video; die zijn geluidsspoor blijft staan.
   */
  async function importVideo(file: File) {
    if (recordingRef.current) return;
    setNotice(VIDEO.importing(file.name));
    try {
      const info = await readMp4Info(file).catch(() => null);
      const probeUrl = URL.createObjectURL(file);
      const probe = await probeVideo(probeUrl);
      URL.revokeObjectURL(probeUrl);
      if (!probe && !info?.duration) throw new Error("geen video");
      const name = file.name.replace(/\.[^.]+$/, "");
      const start = data.video?.start ?? 0;
      let v: VideoRef = {
        id: crypto.randomUUID(),
        name,
        mime: file.type || (/\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4"),
        duration: probe?.duration && Number.isFinite(probe.duration) ? probe.duration : info?.duration ?? 0,
        fps: exactFps(info?.fps ?? 25),
        width: probe?.width || info?.width || 0,
        height: probe?.height || info?.height || 0,
        start,
        ...(info?.tcFrames != null && info.tcFps ? { tcFrames: info.tcFrames, tcFps: info.tcFps, ...(info.tcDrop ? { tcDrop: true } : {}) } : {}),
      };
      v = await storeVideo(store, v, file);
      // Het geluid van de video: een gewone take (wav) op een eigen spoor.
      let sound: { row: Take; track: TrackSpec; seconds: number } | null = null;
      try {
        const ctx = await audioContext();
        const buf = await ctx.decodeAudioData(await file.arrayBuffer());
        if (buf.length) {
          const wav = new File([encodeWav(buf, 24) as Uint8Array<ArrayBuffer>], `${name}.wav`, { type: "audio/wav" });
          const startBar = tmap.bar(start);
          const trackId = crypto.randomUUID();
          const row = await store.addTake({
            songId: song.id, trackId, name, durationMs: buf.duration * 1000, startBar: Math.floor(startBar),
            barCount: Math.max(1, Math.ceil(tmap.barAfter(Math.floor(startBar), buf.duration) - Math.floor(startBar) - 1e-9)),
            bpm: tmap.bpmAt(startBar), lap: 0, mime: "audio/wav", offsetMs: 0,
          });
          if (row) {
            const track: TrackSpec = { id: trackId, name: VIDEO.audioName(name), channel: 0, stereo: buf.numberOfChannels > 1, armed: false, recSafe: true };
            await store.putAudio({ ...row, trackId }, wav);
            sound = { row, track, seconds: buf.duration };
          }
        }
      } catch {
        setNotice(VIDEO.noAudio);
      }
      update((d) => {
        if (sound) {
          const { row, track, seconds } = sound;
          d.tracks = [...tracksOf(d), track];
          d.regions = { ...(d.regions ?? {}), [track.id]: [{ id: crypto.randomUUID(), takeId: row.id, start: tmap.bar(start), offset: 0, length: seconds, fadeIn: 0, fadeOut: 0 }] };
        }
        d.video = sound ? { ...v, audioTrack: sound.track.id, audioTake: sound.row.id } : v;
        // De eerste video met een eigen timecode zet de timecode van het project: zijn framerate, en de tijdlijn begint
        // op zijn eerste beeld (zoals Pro Tools bij een nieuwe sessie vraagt). Een project met eigen instellingen blijft.
        if (!d.timecode && v.tcFrames != null && v.tcFps && Math.abs(v.tcFps - Math.round(v.fps)) < 0.5) {
          d.timecode = { fps: v.fps, ...(v.tcDrop ? { drop: true } : {}), start: Math.max(0, v.tcFrames - Math.round(v.start * v.fps)) };
        }
      });
      if (videoWin === "off") setVideoWin("float");
      if (videoWin === "dock") setTab("video");
      if (sound) await refreshTakes();
      setNotice(null);
    } catch {
      setNotice(VIDEO.failed(file.name));
    }
  }
  /** De video verschuiven; zijn geluid schuift mee (op de tijdlijn in seconden, dus ook bij tempowisselingen). */
  function moveVideo(to: number) {
    update((d) => {
      const v = d.video;
      if (!v) return;
      const delta = to - v.start;
      v.start = to;
      const list = v.audioTrack ? d.regions?.[v.audioTrack] : undefined;
      if (list) d.regions![v.audioTrack!] = list.map((r) => (r.takeId === v.audioTake ? { ...r, start: Math.max(0, tmap.bar(tmap.sec(r.start) + delta)) } : r));
    });
  }
  /** Het zijpaneel met de tab Video, of het zwevende venster. */
  function showVideo(place: "float" | "dock") {
    setVideoWin(place);
    if (place === "dock") {
      setView("edit");
      setTab("video");
      if (!shownPanel("panel")) setLayout(togglePanel(layoutNow(), "panel"));
    }
  }
  const dockShown = view === "edit" && shownPanel("panel") && tab === "video";
  function videoMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!video) return;
    ctx.open(e, [
      { kind: "title", label: video.name },
      { label: VIDEO.window, hint: hot.label("videoWindow") || undefined, checked: videoWin !== "off", onClick: () => setVideoWin((w) => (w === "off" ? "float" : "off")) },
      { label: VIDEO.float, checked: videoWin === "float", onClick: () => showVideo("float") },
      { label: VIDEO.dock, checked: videoWin === "dock", onClick: () => showVideo("dock") },
      { kind: "sep" },
      { label: VIDEO.settingsMenu, hint: hot.label("videoSettings") || undefined, onClick: () => setVsOpen(true) },
      { label: VIDEO.startAtCursor, onClick: () => moveVideo(snapFrame(tmap.sec(cursorRef.current), ptc.fps)) },
      { label: VIDEO.startAtZero, onClick: () => moveVideo(0) },
      ...(video.tcFrames != null ? [{ label: VIDEO.toSourceTc, disabled: (spotToSource(ptc, video) ?? -1) < 0, onClick: () => moveVideo(snapFrame(spotToSource(ptc, video) ?? 0, ptc.fps)) }] : []),
      { kind: "sep" },
      { label: VX.menu, disabled: !video.file || !store.exportVideo || !!exportBusy, onClick: () => void exportVideo() },
      { kind: "sep" },
      { label: s.hideTrackMenu, onClick: () => toggleLane("__video") },
      { label: VIDEO.remove, onClick: () => update((d) => void (d.video = null)) },
    ]);
  }

  /** Het menu van het beeld zelf (rechtsklik of ⋯): wat erover staat, de maat en Video settings. */
  function videoViewMenu(e: React.MouseEvent) {
    if (!video) return;
    const look = (p: Partial<VideoLook>) => setVideoLook((l) => cleanVideoLook({ ...l, ...p }));
    const sizes = [0.5, 1, 2];
    ctx.open(e, [
      { kind: "choice", label: VIDEO.tcOverlay, value: videoLook.tc ?? "session", onPick: (v: number | string) => look({ tc: v === "session" ? undefined : (v as VideoLook["tc"]) }),
        options: [{ value: "session", label: VIDEO.tcSession }, { value: "source", label: VIDEO.tcSource }, { value: "off", label: VIDEO.off }] },
      { label: VIDEO.safe, checked: !!videoLook.safe, onClick: () => look({ safe: !videoLook.safe || undefined }) },
      { kind: "choice", label: VIDEO.mask, value: videoLook.mask ?? 0, onPick: (v: number | string) => look({ mask: Number(v) || undefined }),
        options: [{ value: 0, label: VIDEO.off }, ...MASKS.map((m) => ({ value: m, label: `${m}:1` }))] },
      { kind: "sep" },
      { kind: "choice", label: VIDEO.streamer, value: videoLook.streamer ?? 0, onPick: (v: number | string) => look({ streamer: Number(v) || undefined }),
        options: [{ value: 0, label: VIDEO.off }, ...STREAMERS.map((n) => ({ value: n, label: `${n} s` }))] },
      { label: VIDEO.markerCues, checked: !!videoLook.markerCues, disabled: !videoLook.streamer, onClick: () => look({ markerCues: !videoLook.markerCues || undefined }) },
      ...(videoWin === "float" && video.width ? [
        { kind: "sep" as const },
        { kind: "choice" as const, label: VIDEO.size, value: null, onPick: (v: number | string) => setVideoWidth(video.width * Number(v)),
          options: sizes.map((k) => ({ value: k, label: `${k * 100}%` })) },
      ] : []),
      { kind: "sep" },
      { label: VIDEO.settingsMenu, hint: hot.label("videoSettings") || undefined, onClick: () => setVsOpen(true) },
    ]);
  }
  /** De cues van de streamers: het opnamepunt, en de markers als je dat wilt. */
  function pushCues() {
    const list = recCue.current != null ? [recCue.current] : [];
    if (videoLook.markerCues) for (const m of data.markers ?? []) list.push(tmap.sec(m.at));
    setVideoCues(list);
  }
  useEffect(pushCues);
  /** De cursor een beeld van het project terug of verder (op een heel beeld). */
  function frameStep(dir: 1 | -1) {
    const f = frameOfSec(ptc, tmap.sec(cursorRef.current) + 1e-6) + dir;
    setCursor(Math.max(0, Math.min(total, tmap.bar(Math.max(0, f / ptc.fps)))));
  }
  /** Naar een getypte timecode (in de timecode van het project). */
  async function goToTimecode() {
    const t = await askText(VIDEO.goTo, { title: VIDEO.goTo, value: tcAt(ptc, tmap.sec(cursorRef.current)) });
    if (t == null) return;
    const sec = secOfTc(ptc, t);
    if (sec == null || sec < 0) return setNotice(VIDEO.badTc);
    setCursor(Math.min(total, tmap.bar(sec)));
  }

  // ---------------------------------------------------------------- Clips-lijst
  /** Een hele take op een spoor leggen (uit de Clips-lijst), zonder kopie: dezelfde opname. */
  function placeTakeAt(take: Take, trackId: string, at: number) {
    if (recording) return;
    // Ook een clip uit Capture (capture.ts): dan het stuk van zijn take.
    const part = clipPart(take.id, takesRef.current, dataRef.current.captured);
    const offset = part ? part.offset : Math.max(0, take.offsetMs / 1000);
    const length = part ? part.length : Math.max(0.05, takeSeconds(take) - offset);
    const takeId = part ? part.take.id : take.id;
    const start = Math.max(0, snap(at, gridSnap, tmap));
    editRegions(trackId, (list, d) => place(list, { id: crypto.randomUUID(), takeId, start, offset, length, fadeIn: 0, fadeOut: 0 }, regionTime(d, takesRef.current)), [], "Place clip");
    setSelected(trackId);
  }
  /** Radial menu: is er een tijdselectie, en welke region ligt onder de muis (anders de gekozen region)? */
  const radialWhere: RadialWhere = (x, y) => {
    const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>(".lane.trk[data-track]");
    const tl = lane?.querySelector<HTMLElement>(":scope > .tl");
    const tid = lane?.dataset.track;
    if (tl && tid && !lane!.classList.contains("special")) {
      const bar = (x - tl.getBoundingClientRect().left) / barW;
      const r = regionsOf(dataRef.current, takesRef.current, tid, firstTrackId).find((q) => q.start <= bar && regionEnd(q, rtime) > bar);
      if (r) return { selection: !!sel, region: { trackId: tid, id: r.id } };
    }
    return { selection: !!sel, region: selRegion };
  };
  /** Een take of een clip uit Capture bij een id uit de Clips (slepen): de clip als take met zijn eigen id. */
  const clipTakeOf = (id: string): Take | undefined => takesRef.current.find((t) => t.id === id) ?? capTakes.find((t) => t.id === id);
  /**
   * Capture (zoals Pro Tools, Cmd+R): de tijdselectie op de gekozen audiosporen (of een region) wordt een clip
   * in de Clips, met een naam die je kiest. De tijdlijn verandert niet; slepen uit de Clips legt hem neer.
   */
  async function captureSelection(region?: { trackId: string; r: Region }) {
    if (recording) return;
    const d = dataRef.current;
    const rt = regionTime(d, takesRef.current);
    const parts: { takeId: string; offset: number; length: number }[] = [];
    if (region && !(sel && rangeTracks.some((t) => t.id === region.trackId) && overlaps(region.r.start, regionEnd(region.r, rt), sel.from, sel.to))) parts.push(captureRegion(region.r));
    else if (sel) {
      const ids = rangeTracks.length ? rangeTracks.map((t) => t.id) : selected ? [selected] : [];
      for (const id of ids) parts.push(...captureParts(regionsOf(d, takesRef.current, id, firstTrackId), sel.from, sel.to, rt));
    } else if (selRegion) {
      const r = regionsOf(d, takesRef.current, selRegion.trackId, firstTrackId).find((x) => x.id === selRegion.id);
      if (r) parts.push(captureRegion(r));
    }
    if (!parts.length) return setNotice(sel || selRegion ? CAP.nothing : CAP.needSel);
    const taken = [...takesRef.current.map((t) => d.clipNames?.[t.id] ?? t.name), ...(d.captured ?? []).map((c) => c.name)];
    const first = takesRef.current.find((t) => t.id === parts[0].takeId);
    const name = await askText(parts.length > 1 ? CAP.askMany(parts.length) : CAP.ask, { title: CAP.title, value: suggestName(d.clipNames?.[parts[0].takeId] ?? first?.name ?? "Clip", taken) });
    if (!name?.trim()) return;
    const made = makeClips(parts, captureNames(name, parts.length, taken), () => crypto.randomUUID(), new Date());
    update((x) => void (x.captured = [...(x.captured ?? []), ...made]), "Capture");
    setNotice(CAP.done(made.length));
  }

  // ---------------------------------------------------------------- ontbrekende audio
  // Een take waarvan het geluid niet op deze computer staat: duidelijk tonen en
  // het bestand eenvoudig laten aanwijzen. Het project bewaart dan een kopie.
  const [missing, setMissing] = useState<string[]>([]);
  const [audioRev, setAudioRev] = useState(0);
  const [showMissing, setShowMissing] = useState(false);
  const [missingMsg, setMissingMsg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void Promise.all(takes.map(async (t) => ((await takeIsHere(t)) ? null : t.id))).then((ids) => {
      if (alive) setMissing(ids.filter((x): x is string => !!x));
    });
    return () => {
      alive = false;
    };
  }, [takes, audioRev]);
  /** De rijen van de Clips-lijst: welke take, op welk spoor, of hij ergens ligt en of hij hier is. */
  /** Clips uit Capture als take met hun eigen id, naam en lengte (voor de lijst en slepen); de take moet er nog zijn. */
  const capTakes = useMemo((): Take[] => (data.captured ?? []).flatMap((c) => {
    const t = takes.find((x) => x.id === c.takeId);
    return t ? [{ ...t, id: c.id, name: c.name, durationMs: Math.round(c.length * 1000), offsetMs: 0, createdAt: new Date(c.createdAt) }] : [];
  }), [data.captured, takes]);
  const clipRows = useMemo((): ClipRow[] => {
    const used = new Set<string>();
    const onTl: Region[] = [];
    for (const t of tracks) for (const r of regionsOf(data, takes, t.id, firstTrackId)) {
      used.add(r.takeId);
      onTl.push(r);
    }
    const miss = new Set(missing);
    const rowTrack = (trackId: string) => {
      const i = tracks.findIndex((t) => t.id === trackId);
      const tr = i >= 0 ? tracks[i] : null;
      return tr ? { name: tr.name, color: trackColor(tr.color, i, pal) } : null;
    };
    // Freeze-takes horen niet in de lijst: die zijn van het spoor, niet van jou.
    const rows: ClipRow[] = takes.filter((take) => take.trackId !== FREEZE_TRACK && take.trackId !== REGION_FX_TRACK).map((take) => ({ take, track: rowTrack(take.trackId), used: used.has(take.id), missing: miss.has(take.id) }));
    for (const take of capTakes) {
      const c = data.captured!.find((x) => x.id === take.id)!;
      rows.push({ take, track: rowTrack(take.trackId), used: clipUsed(c, onTl), missing: miss.has(c.takeId), capture: { takeId: c.takeId, offset: c.offset, length: c.length } });
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takes, data, missing, capTakes]);
  /** De stukken op de tijdlijn voor de Clips-lijst (stand "stukken"). */
  const regionRows = useMemo((): RegionRow[] => {
    const byId = new Map(takes.map((t) => [t.id, t]));
    const out: RegionRow[] = [];
    tracks.forEach((tr, i) => {
      if (isBox(tr)) return;
      for (const r of regionsOf(data, takes, tr.id, firstTrackId)) {
        out.push({ id: r.id, trackId: tr.id, name: byId.get(r.takeId)?.name ?? "", track: { name: tr.name, color: trackColor(tr.color, i, pal) }, start: r.start, seconds: r.length });
      }
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takes, data]);
  const locateFor = useRef<string | null>(null);
  const relinkInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  async function relink(take: Take, file: File, ask = true): Promise<boolean> {
    let seconds = 0;
    try {
      const ctx = await audioContext();
      seconds = (await ctx.decodeAudioData(await file.arrayBuffer())).duration;
    } catch {
      setMissingMsg(s.importFailed(file.name));
      return false;
    }
    const want = takeSeconds(take);
    if (ask && want > 0 && Math.abs(seconds - want) > 0.5) {
      if (!(await askConfirm(s.durationDiffers(`${seconds.toFixed(1)} s`, `${want.toFixed(1)} s`), { ok: s.askUseAnyway, cancel: s.askCancel }))) return false;
    }
    await store.putAudio(take, file);
    forgetTake(take.id);
    return true;
  }
  async function searchFolder(files: File[]) {
    let found = 0;
    for (const id of missing) {
      const take = takes.find((t) => t.id === id);
      if (!take) continue;
      const base = take.name.toLowerCase();
      const hit = files.find((f) => f.name.toLowerCase() === base || f.name.toLowerCase().replace(/\.[^.]+$/, "") === base);
      if (hit && (await relink(take, hit, false))) found++;
    }
    setMissingMsg(s.foundInFolder(found));
    setAudioRev((v) => v + 1);
  }

  // ---------------------------------------------------------------- exporteren
  /** Waar het stuk eindigt: de laatste maat, of later als er een region doorloopt. */
  function songEnd(): number {
    let end = total;
    for (const tr of tracks) for (const r of regionsOf(data, takes, tr.id, firstTrackId)) end = Math.max(end, regionEnd(r, rtime));
    for (const list of [...Object.values(data.drumClips ?? {}), ...Object.values(data.midiClips ?? {})]) for (const c of list) end = Math.max(end, c.start + c.bars);
    return Math.ceil(end - 1e-6);
  }
  function openExport() {
    if (transport.current) stop();
    setExportResult(null);
    setExportErr(null);
    // Met een selectie exporteer je de selectie (zoals Pro Tools); zonder valt "Selection" terug.
    setExportSet((x) => (sel ? { ...x, range: "sel" } : x.range === "sel" ? { ...x, range: "song" } : x));
    setShowExport(true);
  }
  const exportRange = () => resolveRange(exportSet, data, songEnd(), sel, loopRange);
  async function runExport() {
    const ac = new AbortController();
    exportAbort.current = ac;
    setExportResult(null);
    setExportErr(null);
    setExportBusy({ done: 0, total: 1, label: "" });
    const settings = { ...exportSet, version: exportSet.version + 1 };
    setExportSet(settings);
    try {
      const dest: ExportDest =
        settings.folder === "folder" && settings.folderPath && hasEngine()
          ? { kind: "folder", dir: settings.folderPath }
          : settings.folder === "bounces" && store.saveBounce
            ? { kind: "bounces", save: (f, n, r) => store.saveBounce!(f, n, r) }
            : { kind: "download" };
      const res = await runExportJob({
        song: data, takes, title, settings, range: exportRange(), audible, accent: clickAccent,
        // In de app rekent de motor (sneller, en alleen hij kan plug-ins, instrumenten en stretch).
        viaEngine: native && engineBounce(),
        projectRate: data.sampleRate ?? 48000,
        dest,
        names: { mix: s.exportMix, click: s.clickTrack, targets: EXPORT.targets },
        onProgress: (p) => setExportBusy(p),
        signal: ac.signal,
      });
      setExportResult(res);
    } catch (e) {
      if ((e as Error)?.name === "AbortError") setExportErr(EXPORT.cancelled);
      else {
        console.error("export", e);
        setExportErr(/not found|unknown command/i.test(String(e)) ? EXPORT.needsApp : EXPORT.failed);
      }
    } finally {
      exportAbort.current = null;
      setExportBusy(null);
    }
  }
  /**
   * Video-export (docs/videoexport.md): de mix over de lengte van de video (met de instellingen van Mix, als wav op 48
   * kHz) en dan het beeld ongewijzigd erbij in `Bounces/<naam>.mov` (`project_video_export`).
   */
  async function exportVideo() {
    const d = dataRef.current;
    const v = d.video;
    if (!v?.file || !store.exportVideo) return setNotice(VX.needsFolder);
    const mix = exportSet.per.mix;
    const settings: ExportSettings = {
      ...exportSet, target: "mix", tail: 0, pre: Math.max(0, -v.start), post: 0, stamp: false,
      per: { ...exportSet.per, mix: { ...mix, format: "wav", bits: mix.bits === 16 ? 16 : mix.bits === 32 ? 32 : 24, rate: 48000, mono: false } },
    };
    const from = tmap.bar(Math.max(0, v.start));
    const to = tmap.bar(v.start + v.duration);
    let wav: Uint8Array | null = null;
    const ac = new AbortController();
    setExportBusy({ done: 0, total: 1, label: VX.busy });
    setNotice(VX.busy);
    try {
      await runExportJob({
        song: d, takes, title, settings, range: { from, to }, audible, accent: clickAccent,
        viaEngine: native && engineBounce(),
        projectRate: d.sampleRate ?? 48000,
        dest: { kind: "bounces", save: async (f, n) => { wav = new Uint8Array(await f.arrayBuffer()); return n; } },
        names: { mix: s.exportMix, click: s.clickTrack, targets: EXPORT.targets },
        onProgress: (p) => setExportBusy(p),
        signal: ac.signal,
      });
      if (!wav) throw new Error("no mix");
      const rel = await store.exportVideo(v.file, `${title} - ${v.name.replace(/\.[^.]+$/, "")}`, wav);
      setNotice(VX.done(rel.replace(/^Bounces\//, "")));
    } catch (e) {
      console.error("video export", e);
      setNotice(/not found|unknown command/i.test(String(e)) ? EXPORT.needsApp : VX.failed);
    } finally {
      setExportBusy(null);
    }
  }
  async function pickExportFolder() {
    try {
      const dir = await projectFiles.exportPickFolder(EXPORT.pickTitle, exportSet.folderPath);
      if (dir) setExportSet((x) => ({ ...x, folder: "folder", folderPath: dir }));
    } catch {
      setExportErr(EXPORT.needsApp);
    }
  }
  function revealExport() {
    const r = exportResult;
    if (!r) return;
    const path = r.where.startsWith("Bounces/") && store.reveal ? null : r.where;
    if (path) void projectFiles.reveal(path).catch(() => {});
    else void store.reveal?.();
  }
  /** Wat het venster laat zien: het bereik, de stems die er komen, wat kan. */
  function exportInfo(): ExportInfo {
    const r = exportRange();
    const p = exportSet.per.stems;
    const song = p.dry ? drySong(data) : data;
    const stems = stemParts({ song, takes, from: r.from, to: r.to, audible }, p.stemsBy).map((x) => ({ ...x, color: colorOfTrack(x.id) }));
    const end = songEnd();
    return {
      range: r,
      song: { from: 0, to: end },
      sel: sel && sel.to > sel.from ? sel : null,
      loop: loopRange && loopRange.to > loopRange.from ? loopRange : null,
      sections: data.sections.map((x, i) => x.name || `${i + 1}`),
      sectionSpans: sectionSpans(data),
      overview: exportOverview ?? buildExportOverview({ data, takes, tracks: [], firstTrackId, rtime, tmap, end, colorOf: colorOfTrack }),
      grid,
      stems,
      projectRate: data.sampleRate ?? 48000,
      bounces: !!store.saveBounce,
      projectFolder: store.dir ? (store.dir.split(/[\\/]/).filter(Boolean).pop() ?? null) : null,
      canPick: hasEngine(),
      missing: missing.length > 0,
      project: title,
      names: { mix: s.exportMix, click: s.clickTrack },
    };
  }
  /** In het exportvenster: het gebied afspelen (spatie of de knop), of stoppen als er iets speelt. */
  function exportPlay(r: { from: number; to: number }, looping: boolean) {
    if (transport.current || nativeRun.current) return stop();
    const tail = exportSet.tail === 0 ? 0 : exportSet.tail < 0 ? 2 : exportSet.tail;
    const to = looping ? r.to : Math.min(total, tmap.bar(tmap.sec(r.to) + tail));
    void run(false, undefined, { from: r.from, to: Math.max(to, r.to), loop: looping });
  }
  /** De map waar de export heen gaat openen (Bounces, de gekozen map). */
  function openExportFolder() {
    if (exportSet.folder === "folder" && exportSet.folderPath) return void projectFiles.reveal(exportSet.folderPath).catch(() => {});
    if (store.dir) void projectFiles.reveal(`${store.dir}/Bounces`).catch(() => void store.reveal?.());
    else void store.reveal?.();
  }

  /** Hoe lang een bestand is, voor bijsnijden en crossfades. */
  const sourceSeconds = (takeId: string) => {
    const t = takesRef.current.find((x) => x.id === takeId);
    return t ? takeSeconds(t) : 0;
  };
  // ---------------------------------------------------------------- bewerkstanden (regions stap 5)
  /** Shuffle: de sporen waar ripple werkt (dit spoor, of alle sporen met regions of blokken). */
  function rippleIds(d: SongData, tid: string): string[] {
    return editMode.all ? tracksOf(d).filter((t) => hasRegions(t)).map((t) => t.id) : [tid];
  }
  /** Shuffle: alles op `ids` dat op of na `from` begint schuift `delta` maten op (behalve `skip`); automation mee, en op alle sporen ook tempo en markers. */
  function rippleShift(d: SongData, ids: string[], from: number, delta: number, skip?: string) {
    for (const tid of ids) {
      if (d.regions?.[tid]?.length) d.regions = { ...d.regions, [tid]: shiftAfter(d.regions[tid], from, delta, skip) };
      if (clipsIn(d, tid).length) putClips(d, tid, shiftAfter(clipsIn(d, tid), from, delta, skip));
    }
    rippleMarksShift(d, from, delta, !!editMode.all, ids);
  }
  /** Shuffle: weggehaalde stukken tijd op `ids` dichtschuiven. */
  function rippleClose(d: SongData, ids: string[], gaps: { from: number; to: number }[]) {
    if (!gaps.length) return;
    for (const tid of ids) {
      if (d.regions?.[tid]?.length) d.regions = { ...d.regions, [tid]: closeGaps(d.regions[tid], gaps) };
      if (clipsIn(d, tid).length) putClips(d, tid, closeGaps(clipsIn(d, tid), gaps));
    }
    rippleMarksClose(d, gaps, !!editMode.all, ids);
  }
  /** Shuffle: een region verplaatst of bijgesneden; wat erachter ligt schuift mee. Bijsnijden aan het begin houdt het begin vast. */
  function shuffleRegion(tid: string, r: Region, next: Region, mode: string) {
    const keep = mode === "trimStart" || mode === "stretchStart";
    const fixed = keep ? { ...next, start: r.start } : next;
    update((d) => {
      const rtD = rtimeOf(d);
      const oldEnd = regionEnd(r, rtD);
      const delta = mode === "move" ? next.start - r.start : regionEnd(fixed, rtD) - oldEnd;
      rippleShift(d, rippleIds(d, tid), oldEnd, delta, r.id);
      const list = regionsOf(d, takesRef.current, tid, firstTrackId).filter((x) => x.id !== fixed.id);
      d.regions = { ...(d.regions ?? {}), [tid]: place(list, fixed, rtD) };
    }, mode === "move" ? "Shuffle region" : "Shuffle trim");
    setSelRegion({ trackId: tid, id: fixed.id });
  }
  /** Shuffle voor een MIDI- of patroonblok, zoals `shuffleRegion`. */
  function shuffleClip(tid: string, c: AnyClip, next: AnyClip) {
    const moved = next.bars === c.bars && next.start !== c.start;
    const fixed = !moved && next.start !== c.start ? { ...next, start: c.start } : next;
    const delta = moved ? next.start - c.start : fixed.start + fixed.bars - (c.start + c.bars);
    update((d) => {
      rippleShift(d, rippleIds(d, tid), c.start + c.bars, delta, c.id);
      putClips(d, tid, placeClip(clipsIn(d, tid).filter((x) => x.id !== fixed.id), fixed, timeMap(d)));
    }, moved ? "Shuffle clip" : "Shuffle trim");
    setSelClip({ trackId: tid, id: fixed.id });
  }
  /** Shuffle: stukken weg (sleutels `r:spoor:id`, `c:spoor:id`) en de gaten dicht. */
  function shuffleDelete(keys: string[]) {
    update((d) => {
      const rtD = rtimeOf(d);
      const gaps: Record<string, { from: number; to: number }[]> = {};
      for (const k of keys) {
        const [kind, tid, id] = k.split(":");
        if (kind === "r") {
          const list = regionsOf(d, takesRef.current, tid, firstTrackId);
          const x = list.find((y) => y.id === id);
          if (!x || x.locked) continue;
          (gaps[tid] ??= []).push({ from: x.start, to: regionEnd(x, rtD) });
          d.regions = { ...(d.regions ?? {}), [tid]: list.filter((y) => y.id !== id) };
        } else {
          const x = clipsIn(d, tid).find((y) => y.id === id);
          if (!x) continue;
          (gaps[tid] ??= []).push({ from: x.start, to: x.start + x.bars });
          putClips(d, tid, clipsIn(d, tid).filter((y) => y.id !== id));
        }
      }
      if (editMode.all) rippleClose(d, rippleIds(d, ""), Object.values(gaps).flat());
      else for (const [tid, g] of Object.entries(gaps)) rippleClose(d, [tid], g);
    }, "Shuffle delete");
  }
  /** Het menu van de bewerkstand (knop in de balk, ook in het rastermenu het relatieve raster). */
  function editModeItems() {
    const sh = s.appMenu.short;
    return [
      { label: sh.editSlip, checked: !editMode.shuffle, onClick: () => setEditMode((m) => ({ ...m, shuffle: undefined })) },
      { label: sh.editShuffle, checked: !!editMode.shuffle && !editMode.all, onClick: () => setEditMode((m) => ({ ...m, shuffle: true, all: undefined })) },
      { label: sh.editRippleAll, checked: !!editMode.shuffle && !!editMode.all, onClick: () => setEditMode((m) => ({ ...m, shuffle: true, all: true })) },
      { kind: "sep" as const },
      { label: sh.gridRelative, checked: !!editMode.gridRel, onClick: () => setEditMode((m) => ({ ...m, gridRel: m.gridRel ? undefined : true })) },
    ];
  }

  // ---------------------------------------------------------------- nudge en Spot (regions stap 4)
  const nudgeFps = ptc.fps || DEFAULT_FPS;
  /** Waar nudge en Spot op werken: de multi-selectie, of anders het ene gekozen stuk. */
  const pickedKeys = () => (multi.size > 1 ? [...multi] : selRegion ? [keyR(selRegion.trackId, selRegion.id)] : selClip ? [keyC(selClip.trackId, selClip.id)] : []);
  /** Een nudge-stap: het stuk, de inhoud (slip) of een rand; zonder gekozen stuk de selectie of de cursor. */
  function nudgeBy(what: "move" | "content" | "start" | "end", dir: 1 | -1) {
    if (view !== "edit" || recordingRef.current) return;
    const keys = pickedKeys();
    if (!keys.length) {
      if (what !== "move") return;
      if (sel) {
        const from = Math.max(0, nudgeAt(tmap, sel.from, nudge, dir, nudgeFps));
        setSel({ from, to: from + (sel.to - sel.from) });
      } else setCursor(Math.max(0, nudgeAt(tmap, cursor, nudge, dir, nudgeFps)));
      return;
    }
    update((dd) => {
      const rt = rtimeOf(dd);
      const first = tracksOf(dd)[0].id;
      for (const k of keys) {
        const [kind, trackId, id] = k.split(":");
        if (kind === "r") {
          const list = regionsOf(dd, takesRef.current, trackId, first);
          const r = list.find((x) => x.id === id);
          if (!r) continue;
          const src = sourceSeconds(r.takeId);
          const next =
            what === "move" ? nudgeRegion(r, nudge, dir, rt, nudgeFps)
            : what === "content" ? nudgeContent(r, nudge, dir, rt, src, nudgeFps)
            : nudgeEdge(r, what, nudge, dir, rt, src, nudgeFps);
          if (next === r) continue;
          // Eén stuk: wat eronder komt wordt bijgesneden, zoals bij slepen. Meer stukken schuiven samen.
          dd.regions = { ...(dd.regions ?? {}), [trackId]: keys.length === 1 && what !== "content" ? place(list.filter((x) => x.id !== id), next, rt) : list.map((x) => (x.id === id ? next : x)) };
        } else {
          const list = clipsIn(dd, trackId);
          if (!list.length) continue;
          putClips(dd, trackId, list.map((c) => (c.id !== id ? c
            : what === "move" ? nudgeClip(c, nudge, dir, rt.map, nudgeFps)
            : what === "content" ? nudgeClipContent(c, nudge, dir, rt.map, nudgeFps)
            : nudgeClipEdge(c, what, nudge, dir, rt.map, nudgeFps))));
        }
      }
    }, "Nudge");
  }
  /** Spot bovenin de inspector: plek, eind en lengte van wat gekozen is, om te typen. */
  function spotRows(): { head?: string; rows: SpotRow[] } {
    const keys = pickedKeys();
    if (!keys.length) return { rows: [] };
    // Een hele timecode (uu:mm:ss:ff) is een plek in de timecode van het project, vanaf de starttimecode.
    const pos = (t: string, cur: number) => {
      const tc = /^\s*\d+[:;.]\d+[:;.]\d+[:;.]\d+\s*$/.test(t) ? secOfTc(ptc, t) : null;
      return tc != null ? (tc < 0 ? null : tmap.bar(tc)) : parsePos(t, cur, tmap, nudgeFps);
    };
    if (keys.length > 1) {
      // Meer stukken: het begin van het eerste; alles schuift even ver mee.
      const starts = keys.flatMap((k) => {
        const [kind, trackId, id] = k.split(":");
        const x = kind === "r" ? regionsOf(data, takes, trackId, firstTrackId).find((q) => q.id === id) : clipsIn(data, trackId).find((q) => q.id === id);
        return x ? [x.start] : [];
      });
      if (!starts.length) return { rows: [] };
      const from = Math.min(...starts);
      return {
        head: SPOT.many(keys.length),
        rows: [{ key: "start", label: SPOT.start, value: formatAt(spotView, tmap, from, nudgeFps, ptc), set: (t) => {
          const at = pos(t, from);
          if (at === null) return false;
          moveMulti(Math.max(at, 0) - from);
          return true;
        } }],
      };
    }
    const [kind, trackId, id] = keys[0].split(":");
    if (kind === "r") {
      const r = regionsOf(data, takes, trackId, firstTrackId).find((x) => x.id === id);
      if (!r) return { rows: [] };
      const end = regionEnd(r, rtime);
      const src = sourceSeconds(r.takeId);
      // Elk veld zijn eigen naam in Undo History (dezelfde naam kort na elkaar wordt één stap).
      const edit = (fn: (x: Region, rt: RegionTime) => Region, label: string) =>
        editRegions(trackId, (l, d) => {
          const x = l.find((q) => q.id === id);
          if (!x) return l;
          const next = fn(x, rtimeOf(d));
          return next === x ? l : place(l.filter((q) => q.id !== id), next, rtimeOf(d));
        }, [], label);
      const can = !r.locked;
      return {
        head: takes.find((t) => t.id === r.takeId)?.name ?? "",
        rows: [
          { key: "start", label: SPOT.start, value: formatAt(spotView, tmap, r.start, nudgeFps, ptc), set: can ? (t) => {
            const at = pos(t, r.start);
            if (at === null) return false;
            edit((x) => spotRegion(x, at), "Spot start");
            return true;
          } : undefined },
          { key: "end", label: SPOT.end, value: formatAt(spotView, tmap, end, nudgeFps, ptc), set: can ? (t) => {
            const at = pos(t, end);
            if (at === null || at <= r.start) return false;
            edit((x, rt) => spotRegionEnd(x, at, rt, src), "Spot end");
            return true;
          } : undefined },
          { key: "length", label: SPOT.length, value: spotView === "bars" ? formatSec(tmap.secBetween(r.start, end)) : formatSpan(spotView, tmap, r.start, end, nudgeFps, ptc), set: can ? (t) => {
            const e = parseLengthEnd(t, r.start, end, tmap, nudgeFps);
            if (e === null || e <= r.start) return false;
            edit((x, rt) => spotRegionEnd(x, e, rt, src), "Spot length");
            return true;
          } : undefined },
          { key: "offset", label: SPOT.offset, value: formatSec(r.offset), set: can ? (t) => {
            const tt = t.trim();
            const rel = tt[0] === "+" ? 1 : tt[0] === "-" ? -1 : 0;
            const d = parseDur(rel ? tt.slice(1) : tt, tmap, r.start, nudgeFps);
            if (!d || !("sec" in d)) return false;
            edit((x) => spotOffset(x, rel ? x.offset + rel * d.sec : d.sec, src), "Spot offset");
            return true;
          } : undefined },
          { key: "gain", label: SPOT.gain, value: `${formatDb(r.gainDb ?? 0)} dB`, set: can ? (t) => {
            const v = Number(t.replace(/db/i, "").replace(",", ".").replace("\u2212", "-").trim());
            if (!Number.isFinite(v)) return false;
            edit((x) => regionGain(x, v), "Spot gain");
            return true;
          } : undefined },
          { key: "pitch", label: SPOT.pitch, value: pitchLabel(r.pitch ?? 0), set: can ? (t) => {
            const v = parseSemitones(t);
            if (v === null || !Number.isFinite(v)) return false;
            edit((x) => setPitch(x, v), "Spot transpose");
            return true;
          } : undefined },
        ],
      };
    }
    const c = clipsIn(data, trackId).find((x) => x.id === id);
    if (!c) return { rows: [] };
    const cend = c.start + c.bars;
    const editC = (fn: (x: AnyClip) => AnyClip, label: string) => editAnyClips(trackId, (l) => l.map((x) => (x.id === id ? fn(x) : x)), label);
    return {
      head: tracks.find((t) => t.id === trackId)?.name ?? "",
      rows: [
        { key: "start", label: SPOT.start, value: formatAt(spotView, tmap, c.start, nudgeFps, ptc), set: (t) => {
          const at = pos(t, c.start);
          if (at === null) return false;
          editC((x) => ({ ...x, start: Math.max(0, at) }), "Spot start");
          return true;
        } },
        { key: "end", label: SPOT.end, value: formatAt(spotView, tmap, cend, nudgeFps, ptc), set: (t) => {
          const at = pos(t, cend);
          if (at === null || at <= c.start) return false;
          editC((x) => clipEndTo(x, at), "Spot end");
          return true;
        } },
        { key: "length", label: SPOT.length, value: formatSpan(spotView, tmap, c.start, cend, nudgeFps, ptc), set: (t) => {
          const e = parseLengthEnd(t, c.start, cend, tmap, nudgeFps);
          if (e === null || e <= c.start) return false;
          editC((x) => clipEndTo(x, e), "Spot length");
          return true;
        } },
      ],
    };
  }
  const nudgeMenu = (e: React.MouseEvent) =>
    ctx.open(e, NUDGE_CHOICES.map((c) => ({ label: nudgeLabel(c), checked: sameNudge(c, nudge), onClick: () => setNudge(c) })));
  /** Standaardlengte van een crossfade, zoals een korte crossfade in een DAW. */
  const XFADE = 0.1;
  function crossfadeSelected(seconds = XFADE) {
    if (!selRegion) return;
    editRegions(selRegion.trackId, (l, d) => crossfade(l, selRegion.id, seconds, rtimeOf(d), sourceSeconds, xfadeKind), [], "Crossfade");
  }

  /** Het rechtermuisknop-menu van een region. */
  function regionMenu(trackId: string, r: Region): MenuItem[] {
    const list = regionsOf(data, takes, trackId, firstTrackId);
    const left = leftNeighbour(list, r, rtime);
    const inside = cursor > r.start + 1e-6 && cursor < regionEnd(r, rtime) - 1e-6;
    const hasX = !!left && regionEnd(left, rtime) > r.start + 1e-6;
    return [
      { kind: "title", label: s.regionMenu },
      { label: s.cmds.split, disabled: !inside, hint: hot.label("split"), onClick: () => splitAtCursor() },
      { label: s.appMenu.short.joinRegions, hint: hot.label("joinRegions"), onClick: () => void joinSelected() },
      { label: s.appMenu.short.trimToSelection, disabled: !sel, hint: hot.label("trimToSelection"), onClick: () => trimToSelection() },
      { label: s.appMenu.short.capture, hint: hot.label("capture"), onClick: () => void captureSelection({ trackId, r }) },
      { label: s.appMenu.short.insertTime, hint: hot.label("insertTime"), onClick: () => void timeEdit("insert") },
      { label: s.appMenu.short.removeTime, disabled: !sel, hint: hot.label("removeTime"), onClick: () => void timeEdit("remove") },
      {
        label: s.cmds.crossfade,
        disabled: !left,
        hint: hot.label("crossfade"),
        onClick: () => editRegions(trackId, (l, d) => crossfade(l, r.id, XFADE, rtimeOf(d), sourceSeconds, xfadeKind), [], "Crossfade"),
      },
      ...(hasX ? [{ label: s.removeCrossfade, onClick: () => editRegions(trackId, (l, d) => crossfade(l, r.id, 0, rtimeOf(d), sourceSeconds)) }] : []),
      { label: s.removeFades, disabled: !r.fadeIn && !r.fadeOut, onClick: () => editRegions(trackId, (l) => l.map((x) => (x.id === r.id ? setFades(x, 0, 0) : x))) },
      ...regionFxItems(trackId, r),
      ...padCopyItems(keyR(trackId, r.id)),
      { label: SV.send, onClick: () => sendToSession(trackId, { region: r }) },
      ...araItems(trackId, r),
      {
        kind: "choice" as const,
        label: TOMIDI.row,
        options: [{ label: TOMIDI.melody, value: "melody" }, { label: TOMIDI.drums, value: "drums" }, { label: TOMIDI.chords, value: "chords" }],
        value: null,
        onPick: (v: number | string) => void convertToMidi(trackId, r, v as "melody" | "drums" | "chords"),
      },
      { label: s.resetGain, disabled: !r.gainDb, onClick: () => editRegions(trackId, (l) => l.map((x) => (x.id === r.id ? regionGain(x, 0) : x))) },
      ...fadeItems({ list, ids: new Set([...multi].filter((k) => k.startsWith(`r:${trackId}:`)).map((k) => k.slice(`r:${trackId}:`.length)).concat(r.id)), left: hasX ? left! : null, right: r, edit: (fn, label) => editRegions(trackId, fn, [], label), auto: autoXfade, setAuto: setAutoXfade, setKind: setXfadeKind, gainEdit: { on: gainEdit, toggle: () => setGainEdit((v) => !v), hint: hot.label("clipGain") } }),
      ...regionLookItems({ list, ids: new Set([...multi].filter((k) => k.startsWith(`r:${trackId}:`)).map((k) => k.slice(`r:${trackId}:`.length)).concat(r.id)), edit: (fn, label) => editRegions(trackId, fn, [], label), close: ctx.close }),
      {
        label: s.duplicateItem,
        hint: hot.label("duplicate"),
        onClick: () => {
          const nid = crypto.randomUUID();
          editRegions(trackId, (l, d) => duplicateRegions(l, [r.id], regionEnd(r, rtimeOf(d)) - r.start, rtimeOf(d), () => nid).list);
          setSelRegion({ trackId, id: nid });
          setMulti(new Set());
        },
      },
      { kind: "sep" },
      ...elasticItems(trackId, r),
      { kind: "sep" },
      ...processItems(trackId, r),
      { kind: "sep" },
      ...chordItems(trackId, new Set([...multi].filter((k) => k.startsWith(`r:${trackId}:`)).map((k) => k.slice(`r:${trackId}:`.length)).concat(r.id))),
      {
        label: s.deleteRegion,
        hint: hot.label("clear"),
        disabled: !!r.locked,
        onClick: () => {
          editRegions(trackId, (l) => l.filter((x) => x.id !== r.id));
          setSelRegion(null);
        },
      },
    ];
  }

  /** Knippen op de cursor: de geselecteerde region, of wat er op het spoor onder de cursor ligt. */
  /**
   * Knippen (Mod+E), zoals Separate in Pro Tools. Met een tijdselectie: op het begin
   * en eind ervan, op elk spoor waar daar iets ligt, zodat het stuk ertussen een eigen
   * region wordt. Zonder selectie: de geselecteerde region op de cursor, of anders
   * elke region onder de cursor.
   */
  // ---------------------------------------------------------------- samenvoegen en bijsnijden (regions stap 7)

  /** De gekozen stukken per spoor: alles in `multi`, anders de gekozen region of het gekozen blok. */
  function pickedPieces(): { regions: Map<string, string[]>; clips: Map<string, string[]> } {
    const regions = new Map<string, string[]>();
    const clips = new Map<string, string[]>();
    const add = (m: Map<string, string[]>, t: string, id: string) => m.set(t, [...(m.get(t) ?? []), id]);
    if (multi.size > 1) {
      for (const k of multi) {
        const [kind, tid, ...rest] = k.split(":");
        if (kind === "r") add(regions, tid, rest.join(":"));
        else add(clips, tid, rest.join(":"));
      }
    } else if (selRegion) add(regions, selRegion.trackId, selRegion.id);
    else if (selClip) add(clips, selClip.trackId, selClip.id);
    return { regions, clips };
  }

  /**
   * Samenvoegen (Mod+J): per spoor de gekozen regions als één region als ze naadloos uit hetzelfde bestand komen
   * (heal), anders als een nieuw bestand uit de motor (consolideren, droog, met fades en volume erin); gekozen
   * MIDI-blokken als één blok.
   */
  async function joinSelected() {
    const { regions, clips } = pickedPieces();
    const d0 = dataRef.current;
    const rt0 = regionTime(d0, takesRef.current);
    const first = tracksOf(d0)[0]?.id ?? firstTrackId;
    const healed: [string, string[], Region][] = [];
    const joined: [string, string[], MidiClip][] = [];
    const glue: { trackId: string; ids: Set<string>; from: number; to: number }[] = [];
    for (const [tid, ids] of regions) {
      const picked = regionsOf(d0, takesRef.current, tid, first).filter((x) => ids.includes(x.id) && !x.locked);
      if (picked.length < 2) continue;
      const h = healRegions(picked, rt0);
      if (h) healed.push([tid, picked.map((x) => x.id), h]);
      else glue.push({ trackId: tid, ids: new Set(picked.map((x) => x.id)), ...spanOf(picked, rt0) });
    }
    for (const [tid, ids] of clips) {
      const picked = clipsIn(d0, tid).filter((c) => ids.includes(c.id) && !isDrumClip(c)) as MidiClip[];
      const j = joinMidiClips(picked, timeMap(d0));
      if (j) joined.push([tid, picked.map((c) => c.id), j]);
    }
    if (!healed.length && !joined.length && !glue.length) return setNotice(s.joinNeedTwo);
    if (healed.length || joined.length) {
      update((d) => {
        for (const [tid, ids, h] of healed) {
          const list = regionsOf(d, takesRef.current, tid, tracksOf(d)[0]?.id ?? first);
          d.regions = { ...(d.regions ?? {}), [tid]: [...list.filter((x) => !ids.includes(x.id)), h].sort((a, b) => a.start - b.start) };
        }
        for (const [tid, ids, j] of joined) putClips(d, tid, [...clipsIn(d, tid).filter((c) => !ids.includes(c.id)), j].sort((a, b) => a.start - b.start));
      }, healed.length ? "Heal" : "Join");
      setMulti(new Set());
      if (healed[0]) setSelRegion({ trackId: healed[0][0], id: healed[0][2].id });
      else if (joined[0]) setSelClip({ trackId: joined[0][0], id: joined[0][2].id });
    }
    for (const g of glue) {
      const tr = tracksOf(dataRef.current).find((t) => t.id === g.trackId);
      const name = `${tr?.name ?? ""} ${s.consolidatedName}`.trim();
      const got = await offlineRun(s.consolidating, () => consolidateRegions(offlineCtx(), g.trackId, g.from, g.to, g.ids, name));
      if (!got) return;
      const nid = crypto.randomUUID();
      update((d) => {
        const list = regionsOf(d, takesRef.current, g.trackId, tracksOf(d)[0]?.id ?? first);
        d.regions = { ...(d.regions ?? {}), [g.trackId]: [...list.filter((x) => !g.ids.has(x.id)), { id: nid, takeId: got.take.id, start: g.from, offset: 0, length: got.seconds, fadeIn: 0, fadeOut: 0 }].sort((a, b) => a.start - b.start) };
      }, "Consolidate");
      setMulti(new Set());
      setSelRegion({ trackId: g.trackId, id: nid });
      await refreshTakes();
    }
  }

  // Razor-gebieden (stap 9b van docs/regions-ux.md, razor.ts): Alt+Shift slepen; Delete, Mod+E, Mod+C/V en Mod+D gaan erover.
  const [razor, setRazor] = useState<RazorArea[]>([]);
  const razorClip = useRef<RazorClip | null>(null);
  /** De lijn die een automation-baan nu toont (razor op automation). */
  const razorKey = (row: string) => {
    const t = autoTrack(row);
    return t ? autoKeyOf(t) : undefined;
  };
  function razorAct(kind: "clear" | "split" | "copy" | "paste" | "dup" | "move", move?: { dBars: number; dRows: number; copy: boolean }): boolean {
    if (view !== "edit" || recordingRef.current) return false;
    if (kind === "paste" ? !razorClip.current : !razor.length) return false;
    const order = razorOrder();
    if (kind === "copy") {
      razorClip.current = razorCopy(dataRef.current, razor, order, rtimeOf(dataRef.current), tmap);
      return true;
    }
    // `update` rekent pas later (in setData): de gebieden van daarna dus hier al uitrekenen.
    const span = razor.length ? Math.max(...razor.map((a) => a.to)) - Math.min(...razor.map((a) => a.from)) : 0;
    const top = Math.max(0, order.indexOf(selected ?? razor[0]?.track ?? order[0]));
    const at = sel ? sel.from : cursor;
    const clip = razorClip.current;
    update((d) => {
      const first = tracksOf(d)[0]?.id ?? firstTrackId;
      for (const t of order) if (!autoTrack(t) && !d.regions?.[t]) {
        const l = regionsOf(d, takesRef.current, t, first);
        if (l.length) d.regions = { ...(d.regions ?? {}), [t]: l };
      }
      const rt = regionTime(d, takesRef.current);
      const map = timeMap(d);
      const id = () => crypto.randomUUID();
      if (kind === "clear") razorClear(d, razor, rt, map, id);
      else if (kind === "split") razorSplit(d, razor, rt, map, id);
      else if (kind === "dup") razorDuplicate(d, razor, order, rt, map, id, razorKey);
      else if (kind === "move" && move) razorMove(d, razor, move.dBars, move.dRows, move.copy, order, rt, map, id, razorKey);
      else if (clip) razorPaste(d, clip, at, order, top, rt, map, id, razorKey);
    }, { clear: "Razor delete", split: "Razor split", dup: "Razor duplicate", paste: "Razor paste", move: move?.copy ? "Razor copy" : "Razor move" }[kind]);
    if (kind === "move" && move) {
      // De nieuwe gebieden zonder de bewerking af te wachten: dezelfde rekensom op een kopie.
      const after = razorMove(structuredClone(dataRef.current), razor, move.dBars, move.dRows, true, order, rtimeOf(dataRef.current), tmap, () => "", razorKey);
      setRazor(after);
    } else if (kind === "clear") setRazor([]);
    else if (kind === "dup") setRazor(razor.map((a) => ({ ...a, from: a.from + span, to: a.to + span })));
    else if (kind === "paste" && clip) setRazor(clip.rows.flatMap((r) => {
      const t = order[top + r.row];
      if (!t || !!autoTrack(t) !== !!r.points) return [];
      const key = razorKey(t);
      return [{ track: t, from: at, to: at + clip.length, ...(key ? { key } : {}) }];
    }));
    return true;
  }

  // Effecten per region (stap 9e van docs/regions-ux.md, regionFx.ts): de keten staat in Region.fx, de motor rekent de take
  // er één keer doorheen (renderRegionFx) en `heardRegions` laat dan die take klinken. Tot dan klinkt de region droog.
  const [openRegionFx, setOpenRegionFx] = useState<{ trackId: string; id: string; fx: string } | null>(null);
  const rfxTimer = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const rfxBusy = useRef(new Set<string>());
  // Sleutels die niet te rekenen waren: niet steeds opnieuw proberen (een nieuwe wijziging geeft een nieuwe sleutel).
  const rfxFailed = useRef(new Set<string>());
  function editRegionFx(trackId: string, id: string, fn: (chain: Effect[]) => Effect[], label = "Region FX") {
    editRegions(trackId, (l) => l.map((x) => {
      if (x.id !== id) return x;
      const chain = fn([...(x.fx?.chain ?? [])]);
      const y = { ...x, fx: { ...x.fx, chain } };
      if (!chain.length) delete (y as { fx?: unknown }).fx;
      return y;
    }), [], label);
    scheduleRegionFx(trackId, id);
  }
  function scheduleRegionFx(trackId: string, id: string, ms = 500) {
    clearTimeout(rfxTimer.current[id]);
    rfxTimer.current[id] = setTimeout(() => {
      delete rfxTimer.current[id];
      void renderRegionFxFor(trackId, id);
    }, ms);
  }
  async function renderRegionFxFor(trackId: string, id: string) {
    if (!native || follower || rfxBusy.current.has(id)) return;
    const r = regionsOf(dataRef.current, takesRef.current, trackId, firstTrackId).find((x) => x.id === id);
    if (!r?.fx || !needsRender(r)) return;
    const key = regionFxKey(r.takeId, r.fx.chain);
    rfxBusy.current.add(id);
    try {
      const name = takesRef.current.find((t) => t.id === r.takeId)?.name ?? "";
      const take = await renderRegionFx(offlineCtx(), r.takeId, liveChain(r.fx.chain), `${name} (fx)`);
      await refreshTakes();
      // Geen undo-stap: alleen de gerekende take bij de keten zetten, als de keten intussen niet veranderde.
      dirty.current = true;
      setPending(true);
      setData((prev) => {
        const next = structuredClone(prev) as SongData;
        const x = next.regions?.[trackId]?.find((y) => y.id === id);
        if (x?.fx && regionFxKey(x.takeId, x.fx.chain) === key) Object.assign(x.fx, { take: take.id, key });
        return next;
      });
    } catch (e) {
      rfxFailed.current.add(key);
      setNotice(`${RFX.failed}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      rfxBusy.current.delete(id);
    }
  }
  // Wat nog gerekend moet worden (na undo, na openen, van een andere computer): rekenen zodra de motor er is.
  useEffect(() => {
    if (!native || follower) return;
    for (const [tid, list] of Object.entries(data.regions ?? {})) {
      for (const r of list) {
        if (!r.fx || !needsRender(r) || rfxBusy.current.has(r.id) || rfxTimer.current[r.id] || rfxFailed.current.has(regionFxKey(r.takeId, r.fx.chain))) continue;
        scheduleRegionFx(tid, r.id, 900);
      }
    }
  });
  function regionFxItems(trackId: string, r: Region): MenuItem[] {
    const chain = r.fx?.chain ?? [];
    return [
      { kind: "title", label: RFX.title },
      ...chain.map((e) => ({ label: effectName(e, s.fxNames), checked: !e.bypass, onClick: () => setOpenRegionFx({ trackId, id: r.id, fx: e.id }) })),
      {
        kind: "choice",
        label: RFX.add,
        options: REGION_FX_TYPES.map((t) => ({ label: s.fxNames[t] ?? t, value: t })),
        value: null,
        onPick: (v) => {
          const e = newEffect(v as EffectType);
          editRegionFx(trackId, r.id, (c) => [...c, e], "Add region FX");
          setOpenRegionFx({ trackId, id: r.id, fx: e.id });
          if (!native) setNotice(RFX.appOnly);
        },
      },
      ...(chain.length ? [{ label: RFX.clear, onClick: () => editRegionFx(trackId, r.id, () => [], "Remove region FX") }] : []),
    ];
  }

  // Scrubben (stap 9d van docs/regions-ux.md, scrub.ts). Vanaf app 0.131.0 een leeskop in de motor die de muis volgt
  // (snelheid en achteruit, engine/src/scrub.rs): eerst een stuk mix rond de muis klaarzetten (`scrubWindow`), dan alleen
  // nog het doel sturen. Oudere apps: korte stukjes vooruit via engine_play_range. Alleen in stilstand.
  const scrubRun = useRef<{ sr: number; map: TimeMap; head: boolean; from: number; to: number; busy: boolean; spec: ArrangementSpec } | null>(null);
  async function scrubWindow(run: NonNullable<typeof scrubRun.current>, sec: number) {
    const [from, to] = scrubSpan(sec, run.sr);
    run.busy = true;
    try {
      await engine.scrubPrepare(run.spec, from, to - from);
      run.from = from;
      run.to = to;
    } finally {
      run.busy = false;
    }
  }
  async function scrubStart(bar: number): Promise<boolean> {
    if (!native) {
      setNotice(MOUSE.scrubApp);
      return false;
    }
    if (playing || recordingRef.current || nativeRun.current) return false;
    try {
      const sr = (await ensureEngine(false)).sampleRate;
      await engine.setTempo(tmap.toEngine());
      await engine.setClick(false);
      const spec = await nativeSpec(sr);
      await setEngineArrangement(spec);
      const run = { sr, map: tmap, head: false, from: 0, to: 0, busy: false, spec };
      scrubRun.current = run;
      // Een app zonder leeskop kent het commando niet: dan stukjes.
      run.head = await scrubWindow(run, tmap.sec(bar)).then(() => true, () => false);
      return scrubRun.current === run;
    } catch {
      return false;
    }
  }
  function scrubAt(bar: number, seconds: number) {
    const r = scrubRun.current;
    if (!r) return;
    const sec = r.map.sec(bar);
    if (r.head) {
      void engine.scrub(sec * r.sr, true).catch(() => {});
      // Bijna aan de rand van het klaargezette stuk: een nieuw stuk rond de muis.
      if (!r.busy && scrubNeedsMore(sec * r.sr, r.from, r.to, r.sr)) void scrubWindow(r, sec).catch(() => {});
    } else {
      const [a, b] = snippetFrames(sec, seconds, r.sr);
      void engine.playRange(a, b, null, 0).catch(() => {});
    }
    showPos(bar);
  }
  function scrubEnd() {
    const r = scrubRun.current;
    scrubRun.current = null;
    if (r?.head) void engine.scrub(0, false).catch(() => {});
    else void engine.stop().catch(() => {});
    showPos(cursorRef.current);
  }

  // Arranger-spoor (docs/arranger.md, arranger.ts): een deel met alles erin verplaatsen, kopiëren of weghalen.
  function withRegionLists(d: SongData) {
    const first = tracksOf(d)[0]?.id ?? firstTrackId;
    for (const t of tracksOf(d)) {
      if (d.regions?.[t.id]) continue;
      const l = regionsOf(d, takesRef.current, t.id, first);
      if (l.length) d.regions = { ...(d.regions ?? {}), [t.id]: l };
    }
  }
  function arrangerMove(from: number, to: number, copy: boolean) {
    if (recordingRef.current) return;
    update((d) => {
      withRegionLists(d);
      moveSection(d, from, to, copy, (x) => regionTime(x, takesRef.current), () => crypto.randomUUID(), () => crypto.randomUUID());
    }, copy ? "Copy section" : "Move section");
  }
  function arrangerDelete(i: number) {
    if (recordingRef.current || data.sections.length < 2) return;
    update((d) => {
      withRegionLists(d);
      deleteSection(d, i, { rt: regionTime(d, takesRef.current), newId: () => crypto.randomUUID() });
    }, "Delete section");
  }
  async function arrangerRename(i: number) {
    const v = await askText(ARR.renameAsk, { title: ARR.rename.replace("…", ""), value: data.sections[i]?.name ?? "" });
    if (v) update((d) => void (d.sections[i] && (d.sections[i].name = v.slice(0, 40))), "Rename section");
  }

  // Session View (docs/sessionview.md, sessionView.ts): een weergave naast Edit en Mix. Starts op de kwantisatie, als
  // tijdlijn naar de motor; ● legt ze vast bij Stop.
  const [launches, setLaunches] = useState<Launch[]>([]);
  const launchesRef = useRef<Launch[]>([]);
  const [sessRec, setSessRec] = useState(false);
  const sessRecRef = useRef(false);
  sessRecRef.current = sessRec;
  const sessApi = useRef<SessionApi | null>(null);
  /** Hoe ver de sessie vooruit als tijdlijn klaarstaat (maten na het eind van het stuk). */
  const SESSION_AHEAD = 256;
  function withSession(d: SongData): SongData {
    const l = launchesRef.current;
    if (!l.length) return d;
    let i = 0;
    const until = Math.max(totalBars(d), Math.max(...l.map((x) => x.at)) + SESSION_AHEAD);
    return bakeLaunches(d, l, until, regionTime(d, takesRef.current), timeMap(d), () => `sess${i++}`);
  }
  function setLaunchList(next: Launch[]) {
    launchesRef.current = next;
    setLaunches(next);
  }
  /** Waar de playhead is als de motor speelt (null: stil). */
  const sessPos = () => (nativeRun.current ? (lastPos.current ?? null) : null);
  async function launch(items: { track: string; scene: string | null; every?: number }[], q = quantOf(dataRef.current.session), minAt = 0) {
    if (!native) return setNotice(SV.appOnly);
    if (recordingRef.current) return;
    const run = nativeRun.current;
    const at = Math.max(minAt, nextQuant(run ? (lastPos.current ?? cursor) : cursor, !!run, q));
    setLaunchList([...launchesRef.current, ...items.map((x) => ({ ...x, at }))]);
    if (run) {
      const sr = run.sr;
      void nativeSpecRef.current(sr).then((spec) => (nativeRun.current === run ? setEngineArrangement(spec) : undefined)).catch(() => {});
    } else {
      // Stil: vanaf de stap van de cursor spelen, en door tot ver na het eind van het stuk (de sessie loopt door).
      void runNative(at, at, Math.max(total, at + SESSION_AHEAD), false);
    }
  }
  /** Een vak aangeklikt: start volgens zijn launch mode (Toggle stopt wat speelt, Repeat start elke stap opnieuw). */
  function launchSlot(track: string, scene: string | null) {
    const sess = dataRef.current.session;
    const c = scene ? sess?.slots[track]?.[scene] : undefined;
    if (!c || !scene) return void launch([{ track, scene: null }]);
    const q = quantOf(sess, c);
    const mode = c.mode ?? "trigger";
    if (mode === "toggle") {
      const pos = sessPos();
      const now = pos === null ? undefined : nowPlaying(sess, launchesRef.current, pos)[track];
      const waiting = [...launchesRef.current].reverse().find((l) => l.track === track && pos !== null && l.at > pos + 1e-6);
      const sounding = waiting ? waiting.scene === scene : now?.scene === scene;
      if (sounding) return void launch([{ track, scene: null }], q);
    }
    void launch([{ track, scene, ...(mode === "repeat" ? { every: q } : {}) }], q);
  }
  /** Loslaten bij Gate en Repeat: stoppen op de volgende stap, maar nooit voor de clip begon. */
  function releaseSlot(track: string, scene: string) {
    const sess = dataRef.current.session;
    const c = sess?.slots[track]?.[scene];
    if (!c) return;
    const q = quantOf(sess, c);
    const started = [...launchesRef.current].reverse().find((l) => l.track === track);
    if (started?.scene !== scene) return;
    void launch([{ track, scene: null }], q, started.at + q);
  }
  function sessionStop(at: number | null) {
    const l = launchesRef.current;
    if (!l.length) return;
    setLaunchList([]);
    if (!sessRecRef.current || at === null) return;
    const until = Math.ceil(at - 1e-9);
    // Arrangement record: wat klonk komt op de tijdlijn (dezelfde rekensom als tijdens het spelen), één undo-stap.
    update((d) => {
      withRegionLists(d);
      const b = bakeLaunches(d, l.filter((x) => x.at < until), until, regionTime(d, takesRef.current), timeMap(d), () => crypto.randomUUID());
      d.regions = b.regions;
      d.midiClips = b.midiClips;
      d.drumClips = b.drumClips;
    }, "Session record");
  }
  function sessionEdit(fn: (s: Session) => void, label: string) {
    update((d) => {
      const s = structuredClone(d.session ?? emptySession());
      fn(s);
      d.session = s;
    }, label);
  }
  /** Een region of MIDI-blok in het eerste lege vak van zijn spoor. */
  function sendToSession(trackId: string, piece: { region?: Region; clip?: MidiClip }) {
    const name = piece.region ? (takes.find((t) => t.id === piece.region!.takeId)?.name ?? "Audio") : "MIDI";
    sessionEdit((s) => {
      const sc = firstFree(s, trackId, () => ({ id: crypto.randomUUID(), name: String(s.scenes.length + 1) }));
      const c = piece.region ? clipFromRegion(crypto.randomUUID(), name, piece.region, rtime) : clipFromMidi(crypto.randomUUID(), name, piece.clip!);
      s.slots[trackId] = { ...(s.slots[trackId] ?? {}), [sc]: c };
    }, "Send to session");
    setNotice(SV.sent(tracks.find((t) => t.id === trackId)?.name ?? ""));
  }
  /** Een clip uit de sessie op de tijdlijn, op de maat van de cursor. */
  function sessionToArrangement(track: string, scene: string) {
    const c = dataRef.current.session?.slots[track]?.[scene];
    if (!c) return;
    const at = Math.max(0, Math.floor(cursorRef.current + 1e-9));
    if (c.kind === "audio") editRegions(track, (list, d) => place(list, { ...c.region, id: crypto.randomUUID(), start: at }, regionTime(d, takesRef.current)), [], "Clip to arrangement");
    else update((d) => void (d.midiClips = { ...(d.midiClips ?? {}), [track]: placeClip(d.midiClips?.[track] ?? [], { ...structuredClone(c.clip), id: crypto.randomUUID(), start: at }, timeMap(d)) }), "Clip to arrangement");
  }
  /** Een take uit de Clips-lijst (of de browser) in een vak. */
  function dropOnSlot(track: string, scene: string, dt: DataTransfer) {
    const take = takesRef.current.find((t) => t.id === dt.getData(TAKE_DRAG));
    if (!take) return;
    const part = clipPart(take.id, takesRef.current, dataRef.current.captured);
    const offset = part ? part.offset : Math.max(0, take.offsetMs / 1000);
    const length = part ? part.length : Math.max(0.05, takeSeconds(take) - offset);
    const r: Region = { id: crypto.randomUUID(), takeId: part ? part.take.id : take.id, start: 0, offset, length, fadeIn: 0, fadeOut: 0 };
    sessionEdit((s) => {
      if (!s.scenes.some((x) => x.id === scene)) return;
      s.slots[track] = { ...(s.slots[track] ?? {}), [scene]: clipFromRegion(crypto.randomUUID(), take.name ?? "Audio", r, rtime) };
    }, "Clip into slot");
  }
  // Opnemen in een vak (zoals de opnameknop in een leeg vak van een scherp spoor): de scherpe sporen nemen op vanaf de
  // volgende maat, hun tijdlijn zwijgt; bij Stop gaat wat er nieuw op hun tijdlijn kwam als clip in dat vak (met ● ook op
  // de tijdlijn). Wat op andere sporen speelde begint op die maat opnieuw.
  const slotRec = useRef<{ scene: string; from: number; tracks: string[]; before: Set<string> } | null>(null);
  function recordIntoSlot(track: string, scene: string) {
    if (!native) return setNotice(SV.appOnly);
    if (recordingRef.current) return;
    const d = dataRef.current;
    const armed = tracks.filter((t) => t.armed && !isBox(t)).map((t) => t.id);
    if (!armed.includes(track)) armed.push(track);
    const pos = sessPos();
    const at = nextBar(pos ?? cursorRef.current, pos !== null);
    const keep = pos === null ? {} : nowPlaying(d.session, launchesRef.current, at);
    stop();
    const before = new Set<string>();
    for (const t of armed) {
      for (const r of d.regions?.[t] ?? []) before.add(r.id);
      for (const c of d.midiClips?.[t] ?? []) before.add(c.id);
    }
    slotRec.current = { scene, from: at, tracks: armed, before };
    setLaunchList([
      ...Object.entries(keep).filter(([t, v]) => v.scene !== null && !armed.includes(t)).map(([t, v]) => ({ track: t, scene: v.scene, at })),
      ...armed.map((t) => ({ track: t, scene: null, at })),
    ]);
    setNotice(SV.recording);
    void startRecording({ from: at, to: at + SESSION_AHEAD, loop: false, free: true });
  }
  useEffect(() => {
    const r = slotRec.current;
    if (!r || recording) return;
    const fresh = r.tracks.flatMap((t) => [
      ...(data.regions?.[t] ?? []).filter((x) => !r.before.has(x.id) && x.start >= r.from - 1e-6).map((x) => ({ t, region: x })),
      ...(data.midiClips?.[t] ?? []).filter((x) => !r.before.has(x.id) && x.start >= r.from - 1e-6).map((x) => ({ t, clip: x as MidiClip })),
    ]);
    if (!fresh.length) return;
    slotRec.current = null;
    update((d) => {
      const s = structuredClone(d.session ?? emptySession());
      if (!s.scenes.some((x) => x.id === r.scene)) s.scenes.push({ id: r.scene, name: String(s.scenes.length + 1) });
      const rt = regionTime(d, takesRef.current);
      for (const f of fresh) {
        if (s.slots[f.t]?.[r.scene]) continue;
        const c = "region" in f && f.region
          ? clipFromRegion(crypto.randomUUID(), takesRef.current.find((x) => x.id === f.region.takeId)?.name ?? "Audio", { ...f.region, start: f.region.start }, rt)
          : clipFromMidi(crypto.randomUUID(), "MIDI", (f as { clip: MidiClip }).clip);
        s.slots[f.t] = { ...(s.slots[f.t] ?? {}), [r.scene]: c };
        if (!sessRecRef.current) {
          if ("region" in f && f.region) d.regions = { ...(d.regions ?? {}), [f.t]: (d.regions?.[f.t] ?? []).filter((x) => x.id !== f.region.id) };
          else d.midiClips = { ...(d.midiClips ?? {}), [f.t]: (d.midiClips?.[f.t] ?? []).filter((x) => x.id !== (f as { clip: MidiClip }).clip.id) };
        }
      }
      d.session = s;
    }, "Record clip");
  }, [data, recording]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sampler (docs/sampler.md, sampler.ts): een sample op een spoorkop maakt het spoor een sampler.
  const [samplerOpen, setSamplerOpen] = useState<string | null>(null);
  const [headDrop, setHeadDrop] = useState<string | null>(null);
  const samplerDrag = (dt: DataTransfer) => !recording && (dt.types.includes(SAMPLE_DRAG) || dt.types.includes(TAKE_DRAG) || dt.types.includes("Files"));
  /** Een take uit wat er gesleept werd: een take uit de Clips, een sample uit de browser of een bestand (wordt een take). */
  async function takeFromDrop(trackId: string, dt: DataTransfer): Promise<Take | null> {
    const takeId = dt.getData(TAKE_DRAG);
    let take = takeId ? clipPart(takeId, takesRef.current, dataRef.current.captured)?.take : undefined;
    if (!take) {
      const sample = dt.getData(SAMPLE_DRAG);
      const file = sample ? await fileAt(sample) : [...dt.files].find((f) => f.type.startsWith("audio/") || /\.(wav|aiff?|mp3|flac|ogg|m4a|aac)$/i.test(f.name));
      if (!file) return null;
      setNotice(s.importing(file.name));
      let seconds = 0;
      try {
        seconds = (await (await audioContext()).decodeAudioData(await file.arrayBuffer())).duration;
      } catch {
        setNotice(s.importFailed(file.name));
        return null;
      }
      const row = await store.addTake({ songId: song.id, trackId, name: file.name.replace(/\.[^.]+$/, ""), durationMs: seconds * 1000, startBar: 0, barCount: 1, bpm: tmap.bpmAt(0), lap: 0, mime: file.type || "audio/wav", offsetMs: 0 });
      if (!row) {
        setNotice(s.importFailed(file.name));
        return null;
      }
      await store.putAudio(row, file);
      await refreshTakes();
      setNotice(null);
      take = row;
    }
    return take;
  }
  async function makeSampler(trackId: string, dt: DataTransfer) {
    const t = await takeFromDrop(trackId, dt);
    if (!t) return;
    updateTrack(trackId, (x) => void (x.instrument = newSampler(t.id, t.name)), "Sampler");
    setSelected(trackId);
    setSamplerOpen(trackId);
  }
  /** Samples als zones erbij (docs/sampler.md, zones): elk bestand wordt een take, de root uit de naam. Eén undo-stap. */
  async function addSamplerZones(trackId: string, dt: DataTransfer) {
    // Meer bestanden tegelijk: elk apart door takeFromDrop (die neemt er één).
    const parts: DataTransfer[] = [];
    const files = [...dt.files];
    if (dt.getData(TAKE_DRAG) || dt.getData(SAMPLE_DRAG) || files.length <= 1) parts.push(dt);
    else
      for (const f of files) {
        const one = new DataTransfer();
        one.items.add(f);
        parts.push(one);
      }
    const got: Take[] = [];
    for (const p of parts) {
      const t = await takeFromDrop(trackId, p);
      if (t) got.push(t);
    }
    if (!got.length) return;
    updateTrack(trackId, (x) => {
      if (x.instrument?.type !== "sampler") return;
      let inst = x.instrument;
      for (const t of got) inst = addZone(inst, t.id, t.name);
      x.instrument = inst;
    }, "Sampler zone");
  }
  async function detectSlices(trackId: string) {
    const tr = tracks.find((t) => t.id === trackId);
    const inst = tr?.instrument;
    if (inst?.type !== "sampler") return;
    if (!native) return setNotice(SMP.needsApp);
    const tr0 = await transientsOf(inst.take);
    const take = takes.find((t) => t.id === inst.take);
    const end = inst.end ?? (take ? takeSeconds(take) : 0);
    const slices = tr0 ? slicesFrom(tr0.t, tr0.s, inst.start ?? 0, end) : [];
    if (slices.length < 2) return setNotice(SMP.noSlices);
    updateTrack(trackId, (x) => void (x.instrument?.type === "sampler" && (x.instrument = { ...x.instrument, slices })), "Detect slices");
  }

  // Scripts (docs/scripting.md, scripting.ts): een kopie van het project in een worker, de uitkomst als één undo-stap.
  async function runUserScript(sc: UserScript) {
    // Rechten (v2): wat het script bovenaan vraagt; de eerste keer vraagt de studio het de gebruiker.
    const req = requestedPerms(sc.code);
    if (req.unknown.length) return setNotice(SCR.unknownPerm(sc.name, req.unknown[0]));
    let granted = userScripts().find((x) => x.id === sc.id)?.granted ?? [];
    const missing = req.perms.filter((p) => !granted.includes(p));
    if (missing.length) {
      const ok = await askConfirm(SCR.askPerms(sc.name, missing.map((p) => SCR.perms[p])), { title: SCR.permTitle, ok: SCR.allow, cancel: SCR.deny });
      if (!ok) return setNotice(SCR.denied(sc.name));
      granted = [...granted, ...missing];
      setUserScripts(userScripts().map((x) => (x.id === sc.id ? { ...x, granted } : x)));
    }
    const perms = req.perms.filter((p) => granted.includes(p));
    const pos = lastPos.current ?? cursor;
    const keys = (kind: string) => {
      const out: Record<string, string[]> = {};
      for (const k of multi) {
        const [t, tr, id] = k.split(":");
        if (t === kind && tr && id) (out[tr] ??= []).push(id);
      }
      return out;
    };
    const ctx: ScriptContext = {
      selection: { tracks: [...chosen], from: sel?.from ?? null, to: sel?.to ?? null, cursor },
      perms,
      ...(perms.includes("transport") ? { transport: { playing, position: pos, seconds: tmap.sec(pos), bpm: tmap.bpmAt(pos), loop: loopRange ? { on: loop, ...loopRange } : null } } : {}),
      ...(perms.includes("selection") ? { selected: { regions: keys("r"), clips: keys("c") } } : {}),
    };
    const res = await runScript(sc.code, dataRef.current, ctx);
    if (!res.ok) return setNotice(SCR.failed(sc.name, res.error));
    const next = res.song as unknown as Record<string, unknown>;
    update((d) => {
      const o = d as unknown as Record<string, unknown>;
      for (const k of Object.keys(o)) if (!(k in next)) delete o[k];
      Object.assign(o, next);
    }, `Script: ${sc.name}`);
    setNotice(res.logs.length ? `${sc.name}: ${res.logs.slice(-3).join(" / ")}` : SCR.done(sc.name));
    // Handelingen na afloop, in volgorde; afspelen pas als de lus en de plek gezet zijn (de nieuwste play).
    let startPlay: boolean | null = null;
    for (const a of res.actions) {
      if (a.type === "play") startPlay = true;
      else if (a.type === "stop") startPlay = false;
      else if (a.type === "locate") remoteLocate(a.bar);
      else if (a.type === "loop") {
        setLoopRange({ from: a.from, to: a.to });
        setLoop(true);
      } else if (a.type === "loopOff") setLoop(false);
      else if (a.type === "select") {
        if (a.tracks?.length) {
          const ids = a.tracks.filter((t) => tracks.some((x) => x.id === t));
          if (ids.length) {
            setSelTracks(new Set(ids));
            setSelected(ids[0]);
          }
        }
        if (a.from !== undefined || a.to !== undefined) setSel(a.from != null && a.to != null && a.to > a.from ? { from: a.from, to: a.to } : null);
        if (a.regions) setMulti(new Set(Object.entries(a.regions).flatMap(([tr, ids]) => ids.map((id) => `r:${tr}:${id}`))));
      }
    }
    if (startPlay === true) setTimeout(() => (playingRef.current ? undefined : playRef.current()), 60);
    if (startPlay === false && playing) stop();
  }
  const playRef = useRef(play);
  playRef.current = play;
  const playingRef = useRef(playing);
  playingRef.current = playing;

  // Modulatoren (docs/modulators.md, modulators.ts): het venster; de modulatie zelf zit in buildSpec en de export.
  const [modOpen, setModOpen] = useState(false);
  // Analyzer (docs/analyzer.md): spectrum, stereobeeld en correlatie van de master of een spoor, uit de motor.
  const [anOpen, setAnOpen] = useState(false);

  // Spraak naar tekst (docs/stt.md, stt.ts): whisper.cpp in de app; het model bij eerste gebruik, met voortgang en
  // Annuleren; de zinnen als alinea's met een plek in de notitie Transcript (één undo-stap).
  const [sttP, setSttP] = useState<SttProgressT | null>(null);
  async function sttWatch<T>(job: () => Promise<T>): Promise<T> {
    setSttP({ phase: "idle", done: 0, total: 0, percent: 0, error: "" });
    const timer = setInterval(() => void stt.progress().then((p) => setSttP((x) => (x ? p : x))).catch(() => {}), 200);
    try {
      return await job();
    } finally {
      clearInterval(timer);
      setSttP(null);
    }
  }
  async function transcribe(items: { trackId: string; r: Region }[]) {
    if (!items.length) return;
    if (!native) return setNotice(STT.appOnly);
    const st = await stt.status().catch(() => null);
    if (!st) return setNotice(STT.appOnly);
    if (!st.ready) {
      if (!(await askConfirm(STT.askModel(Math.round(st.bytes / 1e6)), { title: STT.askTitle, ok: STT.download, cancel: s.askCancel }))) return;
      const err = await sttWatch(async () => {
        await stt.download();
        for (;;) {
          await new Promise((res) => setTimeout(res, 250));
          const p = await stt.progress();
          if (p.phase === "done") return null;
          if (p.phase === "error") return p.error;
        }
      }).catch((e) => String(e));
      if (err) return setNotice(err === "cancelled" ? STT.cancel : `${STT.failed}: ${err}`);
    }
    try {
      const sr = (await ensureEngine(false)).sampleRate;
      await syncTakes([...new Set(items.map((x) => x.r.takeId))], sr);
      const blocks: PMNode[] = [];
      for (const { trackId, r } of items) {
        const from = Math.round(r.offset * sr);
        const to = from + Math.max(1, Math.round(r.length * sr));
        const segs = await sttWatch(() => stt.transcribe(r.takeId, from, to));
        const name = `${tracks.find((t) => t.id === trackId)?.name ?? ""} · ${takesRef.current.find((t) => t.id === r.takeId)?.name ?? ""}`;
        blocks.push(...transcriptBlocks(name, segs, (sec) => barAfterFile(rtime, r, r.start, sec)));
      }
      if (!blocks.length) return setNotice(STT.nothing);
      update((d) => void (d.notes = transcriptInto(notesOf(d), blocks)), "Transcribe");
      setNotesTab(TRANSCRIPT_ID);
      if (!shownPanel("notes")) setLayout(togglePanel(layoutNow(), "notes"));
      setNotice(STT.done(blocks.filter((b) => b.type === "paragraph").length));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setNotice(m === "cancelled" ? STT.cancel : `${STT.failed}: ${m}`);
    }
  }

  // Audio naar MIDI (stap 3 van docs/sampler.md, audioToMidi.ts): een nieuw spoor onder het origineel met één MIDI-blok
  // over de region. Melodie uit de toonhoogtemeting van Edit pitch, drums uit de aanslagen van de motor, akkoorden uit
  // Detect chords. Eén undo-stap.
  async function convertToMidi(trackId: string, r: Region, kind: "melody" | "drums" | "chords") {
    if (kind !== "chords" && !native) return setNotice(TOMIDI.needsApp);
    const d0 = dataRef.current;
    const tr = tracksOf(d0).find((t) => t.id === trackId);
    if (!tr) return;
    const rt = rtimeOf(d0);
    const map = timeMap(d0);
    const start = r.start;
    const end = regionEnd(r, rt);
    const q0 = map.qAt(start);
    const quarters = map.qAt(end) - q0;
    // Seconden in de take naar tellen in het nieuwe blok.
    const toQ = (sec: number) => map.qAt(barAfterFile(rt, r, start, sec - r.offset)) - q0;
    setNotice(TOMIDI.working(TOMIDI.names[kind]));
    try {
      let raw: RawNote[] = [];
      if (kind === "melody") {
        const sr = (await ensureEngine(false)).sampleRate;
        await syncTakes([r.takeId], sr);
        const from = Math.round(r.offset * sr);
        const t = readPitch(await engine.takePitch(r.takeId, from, from + Math.max(1, Math.round(r.length * sr))));
        raw = melodyNotes(t, from / sr, toQ);
      } else if (kind === "drums") {
        const hits = await transientsOf(r.takeId);
        const buf = await decodedTake(r.takeId);
        if (hits && buf) {
          // De take op CLASSIFY_SR, mono: de drumtoets rekent op die samplerate.
          const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * CLASSIFY_SR)), CLASSIFY_SR);
          const src = off.createBufferSource();
          src.buffer = buf;
          src.connect(off.destination);
          src.start();
          const mono = (await off.startRendering()).getChannelData(0);
          raw = drumNotes(mono, CLASSIFY_SR, hits.t, hits.s, r.offset, r.offset + r.length, toQ);
        }
      } else {
        const song2: SongData = structuredClone(d0);
        song2.regions = { ...(song2.regions ?? {}), [trackId]: [r] };
        const sr = CLASSIFY_SR;
        const buf = await renderStem(song2, takesRef.current, trackId, sr, 0, [], true);
        const t0 = map.sec(start);
        const a = Math.max(0, Math.floor(t0 * sr));
        const b = Math.min(buf.length, Math.ceil(map.sec(end) * sr));
        const mono = new Float32Array(Math.max(0, b - a));
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const ch = buf.getChannelData(c);
          for (let i = 0; i < mono.length; i++) mono[i] += ch[a + i] / buf.numberOfChannels;
        }
        const segs: { from: number; to: number; key: ReturnType<typeof keyAtBar>; q: number }[] = [];
        for (let k = 0; k < quarters - 1e-9; k++) {
          const q = q0 + k;
          segs.push({ from: map.secOfQ(q) - t0, to: map.secOfQ(Math.min(q + 1, q0 + quarters)) - t0, key: keyAtBar(d0, Math.floor(map.barOfQ(q) + 1e-9)), q: k });
        }
        const names = await detectChordsInWorker(mono, sr, segs.map(({ from, to, key }) => ({ from, to, key })), { stay: 0.8 });
        raw = chordNotes(segs.map((g, i) => ({ from: g.q, to: Math.min(g.q + 1, quarters), name: names[i] ?? "" })));
      }
      const notes = toNotes(raw, quarters, () => crypto.randomUUID());
      if (!notes.length) return setNotice(TOMIDI.none);
      const id = crypto.randomUUID();
      const instrument: Instrument = kind === "drums" ? { type: "drums" } : { type: "synth", preset: kind === "chords" ? "pad" : "keys" };
      update((d) => {
        const list = d.tracks ?? [];
        const at = list.findIndex((t) => t.id === trackId);
        const nt: TrackSpec = { id, name: `${tr.name} ${TOMIDI.names[kind]}`, channel: 0, armed: false, instrument, ...(kind === "drums" ? { drums: defaultKit("Pattern 1") } : {}) };
        list.splice(at < 0 ? list.length : at + 1, 0, nt);
        d.tracks = list;
        d.midiClips = { ...(d.midiClips ?? {}), [id]: [{ id: crypto.randomUUID(), start, bars: end - start, notes }] };
      }, "Convert to MIDI");
      setSelected(id);
      setNotice(TOMIDI.done(notes.length));
    } catch (e) {
      console.error("to midi", e);
      setNotice(TOMIDI.failed);
    }
  }

  // Toonhoogte per noot (stap 2 van docs/pitchcorrect.md, pitchEdit.ts): meten in de motor, bijsturen in PitchEditor,
  // Apply rekent de region opnieuw uit als nieuwe take (zoals PROCESS), één undo-stap.
  const [pitchWin, setPitchWin] = useState<{ trackId: string; region: Region; track: PitchTrack | null; error?: string | null; busy?: boolean } | null>(null);
  async function openPitch(trackId: string, r: Region) {
    if (!native) return setNotice(PE.appOnly);
    setPitchWin({ trackId, region: r, track: null });
    try {
      const sr = (await ensureEngine(false)).sampleRate;
      await syncTakes([r.takeId], sr);
      const from = Math.round(r.offset * sr);
      const to = from + Math.max(1, Math.round(r.length * sr));
      const t = readPitch(await engine.takePitch(r.takeId, from, to));
      setPitchWin((w) => (w && w.region.id === r.id ? { ...w, track: t } : w));
    } catch (e) {
      setPitchWin((w) => (w && w.region.id === r.id ? { ...w, error: `${PE.failed}: ${e instanceof Error ? e.message : String(e)}` } : w));
    }
  }
  async function applyPitch(hop: number, ratios: number[]) {
    const w = pitchWin;
    if (!w) return;
    // Weggegooid of buiten het uitgerekende stuk bijgesneden: niets doen (geen losse take, geen lege undo-stap).
    const gone = () => !fitsEdited(w.region, regionsOf(dataRef.current, takesRef.current, w.trackId, firstTrackId).find((x) => x.id === w.region.id));
    if (gone()) {
      setPitchWin(null);
      return setNotice(PE.changed);
    }
    setPitchWin({ ...w, busy: true });
    const name = OFFLINE.editedName(takesRef.current.find((t) => t.id === w.region.takeId)?.name ?? "", PE.name);
    const take = await offlineRun(OFFLINE.processing(PE.title), () => editRegionAudio(offlineCtx(), w.region, [{ type: "pitchCurve", hop, ratios }], name));
    if (!take) return setPitchWin((x) => (x ? { ...x, busy: false } : x));
    if (gone()) {
      setPitchWin(null);
      return setNotice(PE.changed);
    }
    // Bijgesneden terwijl het venster open stond: de region houdt zijn stuk, nu in de nieuwe take.
    editRegions(w.trackId, (l) => l.map((x) => (x.id === w.region.id && fitsEdited(w.region, x) ? onEditedTake(w.region, x, take.id) : x)), [take], "Edit pitch");
    await refreshTakes();
    setPitchWin(null);
  }

  // Spectraal bewerken (docs/spectral.md, spectral.ts): het spectrogram uit de motor, kiezen in SpectralEditor, Apply
  // rekent de region opnieuw uit als nieuwe take (zoals PROCESS), één undo-stap.
  const [specWin, setSpecWin] = useState<{ trackId: string; region: Region; busy?: boolean } | null>(null);
  function openSpectrum(trackId: string, r: Region) {
    if (!native) return setNotice(SPEC.appOnly);
    setSpecWin({ trackId, region: r });
  }
  const specRegion = specWin?.region;
  const fetchSpectrum = useCallback(async (t0: number, t1: number, cols: number) => {
    const r = specRegion;
    if (!r) throw new Error("region");
    const sr = (await ensureEngine(false)).sampleRate;
    await syncTakes([r.takeId], sr);
    const from = Math.round((r.offset + t0) * sr);
    const to = Math.max(from + 1, Math.round((r.offset + t1) * sr));
    return engine.takeSpectrum(r.takeId, from, to, cols);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specRegion]);
  async function applySpectrum(areas: SpecArea[], mode: SpecMode, db: number) {
    const w = specWin;
    if (!w) return;
    // Weggegooid of buiten het uitgerekende stuk bijgesneden: niets doen (geen losse take, geen lege undo-stap).
    const gone = () => !fitsEdited(w.region, regionsOf(dataRef.current, takesRef.current, w.trackId, firstTrackId).find((x) => x.id === w.region.id));
    if (gone()) {
      setSpecWin(null);
      return setNotice(SPEC.changed);
    }
    setSpecWin({ ...w, busy: true });
    const name = OFFLINE.editedName(takesRef.current.find((t) => t.id === w.region.takeId)?.name ?? "", SPEC.name);
    const take = await offlineRun(OFFLINE.processing(SPEC.title), () => editRegionAudio(offlineCtx(), w.region, [{ type: "spectral", areas, mode, db }], name));
    if (!take) return setSpecWin((x) => (x ? { ...x, busy: false } : x));
    if (gone()) {
      setSpecWin(null);
      return setNotice(SPEC.changed);
    }
    // Bijgesneden terwijl het venster open stond: de region houdt zijn stuk, nu in de nieuwe take.
    editRegions(w.trackId, (l) => l.map((x) => (x.id === w.region.id && fitsEdited(w.region, x) ? onEditedTake(w.region, x, take.id) : x)), [take], "Edit spectrum");
    await refreshTakes();
    setSpecWin(null);
  }

  // Scratch Pads (docs/scratchpads.md, scratchPads.ts): wisselen ruilt wat de tijdlijn toont, een undo-stap.
  function padSwitch(id: string) {
    if (recordingRef.current) return;
    if (playing) stop();
    const name = padList(dataRef.current).find((p) => p.id === id)?.name ?? id;
    update((d) => {
      withRegionLists(d);
      switchPad(d, id, tracksOf(d).map((t) => t.id));
    }, `Switch to ${name}`);
    setMulti(new Set());
    setSelRegion(null);
    setSelClip(null);
    setRazor([]);
  }
  function padNew() {
    if (recordingRef.current) return;
    if (playing) stop();
    const pid = crypto.randomUUID();
    update((d) => {
      withRegionLists(d);
      createPad(d, pid, nextPadName(d));
      switchPad(d, pid, tracksOf(d).map((t) => t.id));
    }, PADS.newPad);
    setMulti(new Set());
    setSelRegion(null);
    setSelClip(null);
    setRazor([]);
  }
  function padMenu(e: React.MouseEvent, id: string) {
    const p = padList(data).find((x) => x.id === id);
    if (!p) return;
    ctx.open(e, [
      { kind: "title", label: p.name },
      { label: PADS.rename, disabled: id === SONG, onClick: async () => {
        const v = await askText(PADS.renameAsk, { title: PADS.rename.replace("…", ""), value: p.name });
        if (v) update((d) => renamePad(d, id, v.slice(0, 40)), "Rename pad");
      } },
      { label: PADS.duplicate, onClick: () => update((d) => {
        withRegionLists(d);
        duplicatePad(d, id, crypto.randomUUID(), `${p.name} 2`, () => crypto.randomUUID());
      }, "Duplicate pad") },
      { label: PADS.remove, disabled: id === SONG || id === activePad(data), onClick: async () => {
        if (await askConfirm(PADS.removeAsk(p.name), { danger: true, ok: s.askDelete, cancel: s.askCancel })) update((d) => void deletePad(d, id), "Delete pad");
      } },
    ]);
  }
  /** Regels "Copy to ..." voor het region- en blokmenu: de gekozen stukken (of dit stuk) naar de andere plekken. */
  function padCopyItems(key: string): MenuItem[] {
    const others = padList(data).filter((p) => p.id !== activePad(data));
    if (!others.length || others.length === padList(data).length) return [];
    const keys = pickedKeys().includes(key) ? pickedKeys() : [key];
    return [
      { kind: "sep" },
      ...others.map((p) => ({ label: PADS.copyTo(p.name), onClick: () => {
        let n = 0;
        update((d) => {
          const rt = rtimeOf(d);
          n = copyToPad(d, keys, p.id, () => crypto.randomUUID(), (x) => ("length" in x && "takeId" in x ? regionEnd(x as Region, rt) : (x as { start: number; bars: number }).start + (x as { bars: number }).bars));
        }, "Copy to pad");
        setNotice(PADS.copied(keys.length || n, p.name));
      } })),
    ];
  }

  /** De gekozen regions (hun `pitch`) en MIDI-blokken (de noten) `st` halve tonen op of neer; een drumkit niet. */
  function transposeBy(st: number) {
    const { regions, clips } = pickedPieces();
    if (!regions.size && !clips.size) return;
    update((d) => {
      const first = tracksOf(d)[0]?.id ?? firstTrackId;
      for (const [tid, ids] of regions) {
        const list = regionsOf(d, takesRef.current, tid, first);
        d.regions = { ...(d.regions ?? {}), [tid]: list.map((x) => (ids.includes(x.id) && !x.locked ? setPitch(x, (x.pitch ?? 0) + st) : x)) };
      }
      for (const [tid, ids] of clips) {
        const tr = tracksOf(d).find((t) => t.id === tid);
        if (!d.midiClips?.[tid] || (tr && instrumentOf(tr, d)?.type === "drums")) continue;
        d.midiClips = { ...d.midiClips, [tid]: d.midiClips[tid].map((c) => (ids.includes(c.id) ? transposeClip(c, st) : c)) };
      }
    }, "Transpose");
  }

  /** Tijd invoegen of weghalen over het hele stuk (stap 8 van docs/regions-ux.md, timeEdit.ts): hele maten, één undo-stap. */
  async function timeEdit(kind: "insert" | "remove") {
    if (recordingRef.current) return;
    let range = sel ? wholeBars(sel.from, sel.to) : null;
    if (kind === "remove" && !range) return setNotice(s.timeNeedSel);
    if (!range) {
      const v = await askText(s.insertBarsAsk, { title: s.appMenu.short.insertTime.replace("…", ""), value: "1" });
      const k = Math.round(Number(v));
      if (!v || !(k >= 1 && k <= 9999)) return;
      const at = Math.max(0, Math.round(cursor));
      range = { from: at, to: at + k };
    }
    const { from, to } = range;
    update((d) => {
      // Sporen die hun regions nog uit de oude keuze per maat halen krijgen ze eerst als lijst.
      const first = tracksOf(d)[0]?.id ?? firstTrackId;
      for (const t of tracksOf(d)) {
        if (d.regions?.[t.id]) continue;
        const l = regionsOf(d, takesRef.current, t.id, first);
        if (l.length) d.regions = { ...(d.regions ?? {}), [t.id]: l };
      }
      const ctx = { rt: regionTime(d, takesRef.current), newId: () => crypto.randomUUID() };
      if (kind === "insert") insertTime(d, from, to - from, ctx);
      else removeTime(d, from, to, ctx);
    }, kind === "insert" ? "Insert time" : "Remove time");
    setLoopRange((r) => (kind === "insert" ? rangeAfterInsert(r, from, to - from) : rangeAfterRemove(r, from, to)));
    if (kind === "insert") setSel({ from, to });
    else {
      setSel(null);
      setCursor(from);
    }
  }

  /** Bijsnijden tot de tijdselectie: regions en blokken op de sporen van de selectie die erover hangen. */
  function trimToSelection() {
    if (!sel) return setNotice(s.trimNeedSel);
    const ids = rangeTracks.length ? rangeTracks.map((t) => t.id) : selected ? [selected] : [];
    const { from, to } = sel;
    update((d) => {
      const rt = regionTime(d, takesRef.current);
      const map = timeMap(d);
      const first = tracksOf(d)[0]?.id ?? firstTrackId;
      for (const tid of ids) {
        const list = regionsOf(d, takesRef.current, tid, first);
        if (list.length) d.regions = { ...(d.regions ?? {}), [tid]: list.map((x) => (x.locked ? x : (trimRegionTo(x, from, to, rt, sourceSeconds(x.takeId)) ?? x))) };
        const cl = clipsIn(d, tid);
        if (cl.length) putClips(d, tid, cl.map((c) => trimClipTo(c, from, to, map) ?? c));
      }
    }, "Trim to selection");
  }

  /** Begin of eind van de gekozen stukken (of het stuk onder de cursor op het gekozen spoor) tot de cursor. */
  function trimToCursor(edge: "start" | "end") {
    let { regions, clips } = pickedPieces();
    const at = cursor;
    if (!regions.size && !clips.size && selected) {
      regions = new Map([[selected, regionsOf(data, takes, selected, firstTrackId).filter((x) => x.start < at && regionEnd(x, rtime) > at).map((x) => x.id)]]);
      clips = new Map([[selected, clipsIn(data, selected).filter((c) => c.start < at && c.start + c.bars > at).map((c) => c.id)]]);
    }
    update((d) => {
      const rt = regionTime(d, takesRef.current);
      const map = timeMap(d);
      const first = tracksOf(d)[0]?.id ?? firstTrackId;
      for (const [tid, ids] of regions) {
        const list = regionsOf(d, takesRef.current, tid, first);
        d.regions = {
          ...(d.regions ?? {}),
          [tid]: list.map((x) => {
            if (!ids.includes(x.id) || x.locked || !(x.start < at - 1e-6 && regionEnd(x, rt) > at + 1e-6)) return x;
            return edge === "start" ? trimRegionStart(x, at, rt) : trimRegionEnd(x, at, rt, sourceSeconds(x.takeId));
          }),
        };
      }
      for (const [tid, ids] of clips) {
        putClips(d, tid, clipsIn(d, tid).map((c) => {
          if (!ids.includes(c.id) || !(c.start < at - 1e-6 && c.start + c.bars > at + 1e-6)) return c;
          return edge === "start" ? clipStartTo(c, at, map) : clipEndTo(c, at);
        }));
      }
    }, edge === "start" ? "Trim start" : "Trim end");
  }

  /** Tab to transient: de cursor naar de volgende (of vorige) aanslag op het gekozen spoor; MIDI-noten tellen ook. */
  async function tabTransient(dir: 1 | -1) {
    const tid = selRegion?.trackId ?? selClip?.trackId ?? selected;
    if (!tid) return;
    const times: number[] = [];
    for (const c of clipsIn(data, tid)) if (!isDrumClip(c)) for (const n of audibleNotes(c, tmap)) times.push(tmap.barOfQ(tmap.qAt(c.start) + n.start));
    if (native) {
      for (const x of regionsOf(data, takes, tid, firstTrackId)) {
        if (x.mute) continue;
        const tv = await transientsOf(x.takeId);
        if (!tv) continue;
        for (let i = 0; i < tv.t.length; i++) {
          const f = tv.t[i];
          if (f < x.offset || f > x.offset + x.length || tv.s[i] < 0.1) continue;
          times.push(barAfterFile(rtime, x, x.start, f - x.offset));
        }
      }
    }
    const to = nextHit(times, cursor, dir);
    if (to !== null) setCursor(to);
  }

  function splitAtCursor() {
    const cuts = sel ? [sel.from, sel.to] : [cursor];
    const audio = tracks.filter((t) => (t.kind ?? "audio") === "audio");
    // Meer stukken gekozen (een bewerkgroep of Shift-klik): die allemaal op de cursor.
    const only = !sel && multi.size > 1 ? multi : null;
    const has = (kind: string, tid: string) => !!only && [...only].some((k) => k.startsWith(`${kind}:${tid}:`));
    const targets = only ? audio.filter((t) => has("r", t.id)) : !sel && selRegion ? audio.filter((t) => t.id === selRegion.trackId) : !sel && selClip ? [] : audio;
    let middle: { trackId: string; id: string } | null = null;
    for (const tr of targets) {
      let list = regionsOf(data, takes, tr.id, firstTrackId);
      let changed = false;
      for (const at of cuts) {
        const hit = list.find((r) =>
          (only ? only.has(keyR(tr.id, r.id)) : !sel && selRegion ? r.id === selRegion.id : true) && at > r.start + 1e-9 && at < regionEnd(r, rtime) - 1e-9,
        );
        if (!hit) continue;
        const newId = crypto.randomUUID();
        list = splitRegion(list, hit.id, at, rtime, newId);
        changed = true;
        // Het stuk na de eerste knip is wat je eruit knipt (of rechts van de cursor).
        if (at === cuts[0] && (!middle || tr.id === selected)) middle = { trackId: tr.id, id: newId };
      }
      if (changed) {
        const next = list;
        editRegions(tr.id, () => next, [], "Split");
      }
    }
    // Drumblokken knippen op dezelfde plekken; het rechterdeel speelt het patroon verder.
    let midClip: { trackId: string; id: string } | null = null;
    const drumTargets = tracks.filter((t) => isClipTrack(t) && (only ? has("c", t.id) : sel || (selClip ? selClip.trackId === t.id : !selRegion)));
    for (const tr of drumTargets) {
      let list = [...clipsIn(data, tr.id)];
      let changed = false;
      for (const at of cuts) {
        const hit = list.find((c) => (only ? only.has(keyC(tr.id, c.id)) : !sel && selClip ? c.id === selClip.id : true) && at > c.start + 1e-9 && at < c.start + c.bars - 1e-9);
        const parts = hit && splitClip(hit, at, crypto.randomUUID(), tmap);
        if (!parts) continue;
        list = [...list.filter((c) => c.id !== hit.id), ...parts].sort((p, q) => p.start - q.start);
        changed = true;
        if (at === cuts[0] && (!midClip || tr.id === selected)) midClip = { trackId: tr.id, id: parts[1].id };
      }
      if (changed) {
        const next = list;
        editAnyClips(tr.id, () => next, "Split");
      }
    }
    if (middle) setSelRegion(middle);
    else if (midClip) setSelClip(midClip);
  }

  // Spatie: afspelen of stoppen (ook van een opname). Enter: naar het begin.
  // F12 of Cmd/Ctrl+Spatie: opnemen, zoals in Pro Tools.
  // ---------------------------------------------------------------- tap tempo
  // Klik TAP en je zit in de tapmodus: tap met zijn toets (T in de OhMyDAW-set)
  // en het tempo loopt live mee in het venster. Klik nog eens op TAP (of Esc) en
  // het tempo wordt gezet, als één stap om terug te draaien. De toets zelf zet
  // de tapmodus ook aan, zodat je meteen kunt beginnen.
  const taps = useRef<number[]>([]);
  const [tapMode, setTapMode] = useState(false);
  const [tapped, setTapped] = useState<number | null>(null);
  /** `now` is de tijdstempel van de toets (Event.timeStamp, in ms). */
  const tapIdle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const endTapRef = useRef<() => void>(() => {});
  function tap(now: number) {
    if (recordingRef.current) return;
    if (!tapMode) setTapMode(true);
    const last = taps.current[taps.current.length - 1];
    if (last !== undefined && now - last > TAP_RESET_MS) taps.current = [];
    taps.current = [...taps.current.slice(-8), now];
    setTapped(tapBpm(taps.current) ?? -1);
    // Even niet meer getikt: het tempo staat (de TAP-knop is zelf het tikvlak).
    clearTimeout(tapIdle.current);
    tapIdle.current = setTimeout(() => endTapRef.current(), TAP_RESET_MS);
  }
  function endTap() {
    clearTimeout(tapIdle.current);
    const final = tapBpm(taps.current);
    taps.current = [];
    setTapped(null);
    setTapMode(false);
    if (final && final !== cursorBpm) setTempoAtCursor(final);
  }
  endTapRef.current = endTap;
  useEffect(() => {
    if (!tapMode) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && endTap();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Alle sneltoetsen lopen via de set die je gekozen hebt (Hotkeys.tsx). Hier
  // staat alleen wat elk commando doet. A tot G typen een akkoord, behalve als
  // je set zo'n letter aan een commando gegeven heeft.
  const hot = useHotkeys();
  /** De browser (Ableton): een eigen paneel, in Edit en in Mix. */
  const browserPanel = shownPanel("browser") && (
    <div data-panel="browser" className={`bpanel lpanel ${panelAt("browser")} ${panelDrag.dragging === "browser" ? "lifted" : ""}`} style={{ order: panelOrder("browser"), width: layout.widths?.browser }}>
      <PanelResizer p="browser" side={panelAt("browser") === "at-left" ? "left" : "right"} s={s} />
      {czMode && <PanelOverlay p="browser" s={s} start={panelDrag.start} />}
      <Browser
        s={s}
        head={{
          title: BROWSER.title,
          dragTitle: s.dragPanelHint,
          onPointerDown: panelDrag.start("browser"),
          close: <button className="b dark hidep" title={BROWSER.hide} {...hot.hk("toggleBrowser")} onClick={() => setLayout(togglePanel(layout, "browser"))}>×</button>,
        }}
        clipsList={{
          rows: clipRows,
          regions: regionRows,
          onPlace: (t) => placeTakeAt(t, selected, cursor),
          onRemove: (id) => update((d) => void (d.captured = (d.captured ?? []).filter((c) => c.id !== id)), "Remove clip"),
          openMenu: (e, items) => ctx.open(e, items),
          onGo: (r) => {
            if (playing) stop();
            setView("edit");
            setSelected(r.trackId);
            setSelRegion({ trackId: r.trackId, id: r.id });
            setSel(null);
            setCursor(r.start);
            keepInView(r.start);
          },
          onRename: (id, name) => renameClips([id], [name]),
          onRenameMany: (ids) => setRenameMany({ what: "clips", ids }),
        }}
        openMenu={(e, items) => ctx.open(e, items)}
        onNote={setActNote}
        plugins={native && enginePlugins()}
        onAddFile={(f) => !recording && void importFiles([f], selected, cursor)}
        onPlaceClip={(t) => placeTakeAt(t, selected, cursor)}
        onDevice={(d) => applyDevice(selected, d)}
      />
    </div>
  );
  /** Notities (lyrics, script): een eigen paneel, in Edit en in Mix (docs/notes.md). */
  const notesPanel = shownPanel("notes") && (
    <div data-panel="notes" className={`npanel lpanel ${panelAt("notes")} ${panelDrag.dragging === "notes" ? "lifted" : ""}`} style={{ order: panelOrder("notes"), width: layout.widths?.notes }}>
      <PanelResizer p="notes" side={panelAt("notes") === "at-left" ? "left" : "right"} s={s} />
      {czMode && <PanelOverlay p="notes" s={s} start={panelDrag.start} />}
      <div className="ph" onPointerDown={panelDrag.start("notes")} title={s.dragPanelHint}>
        <span className="pt">{NOTES.title.toUpperCase()}</span>
        <button className="b dark hidep" title={NOTES.hide} {...hot.hk("toggleNotes")} onClick={() => setLayout(togglePanel(layout, "notes"))}>×</button>
      </div>
      <NotesPanel
        notes={notesOf(data)}
        active={notesTab}
        onActive={setNotesTab}
        onChange={(fn, label) => update((d) => void (d.notes = fn(d.notes ?? [])), label)}
        fmt={(b) => {
          if (!rulers.bars) {
            const t = Math.max(0, tmap.sec(b));
            return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
          }
          const x = tmap.bbt(b);
          return x.beat > 1 ? `${x.bar}.${x.beat}` : String(x.bar);
        }}
        onJump={(b) => remoteLocate(b)}
      />
    </div>
  );
  const cmdRun = useRef<Partial<Record<CommandId, (e: Event) => void>>>({});
  const chordLetter = useRef<(e: KeyboardEvent) => boolean>(() => false);
  const keys = useRef({ stop: () => {} });
  useEffect(() => {
    const selTrack = () => tracks.find((t) => t.id === selected);
    const toStart = () => {
      // Session View: Enter start het gekozen vak of de gekozen scène.
      if (view === "session" && sessApi.current?.pick) return sessApi.current.launchPick();
      if (recordingRef.current) void stopRecording();
      else stop();
      setSel(null);
      setCursor(0);
    };
    keys.current = { stop: toStart };
    chordLetter.current = chordKey;
    cmdRun.current = {
      play,
      stop: () => (recordingRef.current ? void stopRecording() : stop()),
      toStart,
      record: toggleRecord,
      loop: () => setLoop((v) => !v),
      loopSelection: () => loopSelection(),
      autoPunch: () => toggleAutoPunch(),
      quickPunch: () => setQuickPunch((v) => !v),
      punchFromSel: () => punchFromSelection(),
      addMarker: () => addMarkerHere(),
      nextMarker: () => stepMarker(1),
      prevMarker: () => stepMarker(-1),
      markerList: () => setMarkerListOpen((v) => !v),
      commandPalette: () => setPaletteOpen((v) => !v),
      goToMarker1: () => goToMarker(1),
      goToMarker2: () => goToMarker(2),
      goToMarker3: () => goToMarker(3),
      goToMarker4: () => goToMarker(4),
      goToMarker5: () => goToMarker(5),
      goToMarker6: () => goToMarker(6),
      goToMarker7: () => goToMarker(7),
      goToMarker8: () => goToMarker(8),
      goToMarker9: () => goToMarker(9),
      freezeTrack: () => {
        const ids = (chosen.size ? [...chosen] : [selected]).filter((id) => tracks.some((t) => t.id === id && !isBox(t)));
        const first = tracks.find((t) => t.id === ids[0]);
        if (!first) return;
        if (first.freeze) unfreezeTracks(ids);
        else void freezeTracks(ids);
      },
      detectChords: () => {
        // Gekozen stukken (op één spoor), anders het geselecteerde spoor; per maat.
        const keys = [...multi].filter((k) => k.startsWith("r:"));
        const pick = selRegion ?? (keys[0] ? { trackId: keys[0].split(":")[1], id: keys[0].split(":").slice(2).join(":") } : null);
        if (pick) {
          const ids = new Set([pick.id, ...keys.filter((k) => k.startsWith(`r:${pick.trackId}:`)).map((k) => k.slice(`r:${pick.trackId}:`.length))]);
          return void detectChordsFor(pick.trackId, ids, "bar");
        }
        const id = (chosen.size ? [...chosen] : [selected]).find((x) => tracks.some((t) => t.id === x && !isBox(t)));
        if (id) void detectChordsFor(id, null, "bar");
      },
      bounceInPlace: () => {
        if (selRegion) {
          const r = regionsOf(data, takes, selRegion.trackId, firstTrackId).find((x) => x.id === selRegion.id);
          const item = r && processItems(selRegion.trackId, r).at(-1);
          if (item && "onClick" in item) void item.onClick?.();
          return;
        }
        const ids = chosen.size ? [...chosen] : [selected];
        void (async () => {
          for (const id of ids) await bounceTrackInPlace(id);
        })();
      },
      duplicate: () => void (view === "session" ? sessApi.current?.duplicate() : razorAct("dup") || duplicateSelection()),
      click: () => setClick((v) => !v),
      countIn: () => toggleCountIn(),
      preRoll: () => { if (native) togglePreRoll(); },
      tapTempo: (e) => tap(e.timeStamp),
      toggleEditMix: () => (mixWinsRef.current.length ? showMixWin() : mixOwnWindow() && view === "edit" ? newWindow("mix") : setView((v) => (v === "edit" ? "mix" : "edit"))),
      showEdit: () => setView("edit"),
      showMix: () => (mixWinsRef.current.length ? showMixWin() : mixOwnWindow() ? newWindow("mix") : setView("mix")),
      inspector: () => setLayout(togglePanel(layoutNow(), "inspector")),
      lowLatency: () => nativeAvailable && setLowLatency(!lowLatency),
      groupTracks: () => groupSelected(),
      folderTracks: () => folderSelected(),
      vcaTracks: () => vcaSelected(),
      toggleTracks: () => setLayout(togglePanel(layoutNow(), "tracks")),
      togglePanel: () => setLayout(togglePanel(layoutNow(), "panel")),
      toggleBrowser: () => setLayout(togglePanel(layoutNow(), "browser")),
      toggleNotes: () => setLayout(togglePanel(layoutNow(), "notes")),
      customizeLayout: () => openCustomize(undefined, true),
      showHidden: () => setRevealHidden((v) => !v),
      showAutomation: () => toggleAllAuto(),
      autoFocus: () => toggleAutoFocus(),
      clipGain: () => setGainEdit((v) => !v),
      hideTrack: () => {
        const ids = [...chosen].filter(Boolean);
        if (!ids.length) return;
        const all = tracks.filter((t) => ids.includes(t.id));
        setTracksHidden(ids, !all.every((t) => t.hidden));
      },
      newMono: () => !recording && addTrack(false),
      newStereo: () => !recording && addTrack(true),
      renameTrack: () => selTrack() && view === "edit" && setRenaming({ id: selected, at: "head" }),
      armTrack: () => {
        const t = selTrack();
        if (t && !recording) updateTrack(t.id, (x) => void (x.armed = !x.armed));
      },
      muteTrack: () => setMute((m) => ({ ...m, [selected]: !m[selected] })),
      soloTrack: () => setSolo((m) => ({ ...m, [selected]: !m[selected] })),
      taller: () => stepHeight(1),
      shorter: () => stepHeight(-1),
      undo: () => travel(true),
      undoHistory: () => setUndoOpen((v) => !v),
      pinTrack: () => togglePin([...chosen].filter(Boolean)),
      renameTracks: () => {
        const ids = [...chosen].filter((id) => tracks.some((t) => t.id === id));
        if (ids.length) setRenameMany({ what: "tracks", ids });
      },
      redo: () => travel(false),
      copy: () => {
        if (view !== "edit" || recordingRef.current) return;
        if (razorAct("copy")) return;
        razorClip.current = null;
        const { from, to } = chordTarget();
        chordClip.current = bars.slice(from, to).map((b) => b.chord.trim());
      },
      paste: () => {
        if (razorAct("paste")) return;
        if (view !== "edit" || recordingRef.current || !chordClip.current.length) return;
        const start = sel ? Math.floor(sel.from) : Math.min(total - 1, Math.floor(cursor));
        setChords(start, chordClip.current.slice(0, total - start));
      },
      split: () => view === "edit" && !recordingRef.current && !razorAct("split") && splitAtCursor(),
      nudgeLeft: () => nudgeBy("move", -1),
      nudgeRight: () => nudgeBy("move", 1),
      nudgeContentLeft: () => nudgeBy("content", -1),
      nudgeContentRight: () => nudgeBy("content", 1),
      nudgeStartLeft: () => nudgeBy("start", -1),
      nudgeStartRight: () => nudgeBy("start", 1),
      nudgeEndLeft: () => nudgeBy("end", -1),
      nudgeEndRight: () => nudgeBy("end", 1),
      editSlip: () => setEditMode((m) => ({ ...m, shuffle: undefined })),
      editShuffle: () => setEditMode((m) => ({ ...m, shuffle: m.shuffle ? undefined : true })),
      editRippleAll: () => setEditMode((m) => (m.shuffle && m.all ? { ...m, all: undefined } : { ...m, shuffle: true, all: true })),
      gridRelative: () => setEditMode((m) => ({ ...m, gridRel: m.gridRel ? undefined : true })),
      musicalTyping: () => setTypingOn((v) => !v),
      captureMidi: () => void captureMidi(),
      capture: () => void captureSelection(),
      compPromote: () => promoteTake(),
      compPrevTake: () => cycleCompTake(-1),
      compNextTake: () => cycleCompTake(1),
      radialMenu: () => openRadial(),
      joinRegions: () => void joinSelected(),
      trimToSelection: () => trimToSelection(),
      insertTime: () => void (view === "session" ? sessApi.current?.insert() : timeEdit("insert")),
      newScratchPad: () => view === "edit" && padNew(),
      modulators: () => setModOpen((v) => !v),
      analyzer: () => setAnOpen((v) => !v),
      rack: () => (rackSt.open ? setRackSt((r) => ({ ...r, open: false })) : openRack(selected)),
      patterns: () => openPatterns(),
      sessionView: () => (follower ? undefined : setView((v) => (v === "session" ? viewBack.current : "session"))),
      transposeUp: () => transposeBy(1),
      transposeDown: () => transposeBy(-1),
      transposeOctUp: () => transposeBy(12),
      transposeOctDown: () => transposeBy(-12),
      removeTime: () => void timeEdit("remove"),
      trimStartToCursor: () => trimToCursor("start"),
      trimEndToCursor: () => trimToCursor("end"),
      nextTransient: () => void tabTransient(1),
      prevTransient: () => void tabTransient(-1),
      spot: () => {
        if (view !== "edit") return;
        if (!inspector) setLayout(togglePanel(layoutNow(), "inspector"));
        // Na het tekenen: het eerste veld dat je kunt typen.
        requestAnimationFrame(() => requestAnimationFrame(() => (document.querySelector(".spotp input:not([readonly])") as HTMLInputElement | null)?.focus()));
      },
      crossfade: () => view === "edit" && !recordingRef.current && crossfadeSelected(),
      quantizeAudio: () => !recordingRef.current && void openQuantize(selRegion?.trackId ?? "", null),
      bounce: () => !recordingRef.current && openExport(),
      gridCycle: () => setGrid((g) => GRIDS[(GRIDS.indexOf(g) + 1) % GRIDS.length]),
      importAudio: () => !recordingRef.current && askImport(),
      importVideo: () => !recordingRef.current && videoInput.current?.click(),
      videoSettings: () => setVsOpen((o) => !o),
      goToTimecode: () => void goToTimecode(),
      framePrev: () => frameStep(-1),
      frameNext: () => frameStep(1),
      videoWindow: () => video && setVideoWin((w) => (w === "off" ? "float" : "off")),
      missingAudio: () => setShowMissing(true),
      clear: () => {
        if (view === "session") return void sessApi.current?.remove();
        if (recordingRef.current || razorAct("clear")) return;
        // In de mixer: een geselecteerde strook (spoor) weg, terug te zetten met Ctrl+Z.
        if (view === "mix") {
          if (trackFocus) deleteTracks([...chosen]);
          return;
        }
        // Een tijdselectie over regions of drumblokken: dat stuk tijd weg (anders de akkoorden).
        if (sel && rangeHasContent()) {
          clearRange();
          return;
        }
        // Shuffle: weg en wat erachter ligt schuift terug.
        if (editMode.shuffle && (multi.size > 1 || selClip || selRegion)) {
          shuffleDelete(multi.size > 1 ? [...multi] : selClip ? [keyC(selClip.trackId, selClip.id)] : [keyR(selRegion!.trackId, selRegion!.id)]);
          setMulti(new Set());
          setSelRegion(null);
          setSelClip(null);
          return;
        }
        // Meer stukken geselecteerd: allemaal weg, in één stap.
        if (multi.size > 1) {
          update((dd) => {
            for (const k of multi) {
              const [kind, trackId, id] = k.split(":");
              if (kind === "r" && dd.regions?.[trackId]) dd.regions[trackId] = dd.regions[trackId].filter((x) => x.id !== id || x.locked);
              if (kind === "c" && clipsIn(dd, trackId).length) putClips(dd, trackId, clipsIn(dd, trackId).filter((x) => x.id !== id));
            }
          });
          setMulti(new Set());
          setSelRegion(null);
          setSelClip(null);
          return;
        }
        // Een geselecteerd blok of region gaat eerst; anders de akkoorden.
        if (selClip) {
          editAnyClips(selClip.trackId, (l) => l.filter((x) => x.id !== selClip.id));
          setSelClip(null);
          return;
        }
        if (selRegion) {
          editRegions(selRegion.trackId, (l) => l.filter((r) => r.id !== selRegion.id || r.locked));
          setSelRegion(null);
          return;
        }
        // Laatst een spoor aangeklikt (kop of Tracks-lijst): dat spoor weg, terug te zetten met Ctrl+Z.
        if (trackFocus && !sel) {
          deleteTracks([...chosen]);
          return;
        }
        const { from, to } = chordTarget();
        setChords(from, Array.from({ length: to - from }, () => ""));
      },
      zoomIn: () => zoomBy(1.25),
      zoomOut: () => zoomBy(1 / 1.25),
      newEditWindow: () => newWindow("edit"),
      newMixWindow: () => newWindow("mix"),
    };
    // Een extra venster: wat de motor, de opslag of de undo raakt, doet het hoofdvenster.
    if (follower) for (const k of FORWARDED) cmdRun.current[k] = () => follower.call(k);
  });
  const hotRef = useRef(hot);
  useEffect(() => {
    hotRef.current = hot;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable) return;
      // Een zwevend venster (Tools, Setup) heeft zijn eigen toetsen.
      if (document.querySelector(".studio .win-overlay")) return;
      const combo = comboOf(e, hotRef.current.mac);
      const cmd = combo ? hotRef.current.commandFor(combo) : null;
      const fn = cmd ? cmdRun.current[cmd] : undefined;
      // Een ingedrukt gehouden toets herhaalt alleen waar dat zin heeft.
      if (fn && e.repeat && !["taller", "shorter", "zoomIn", "zoomOut", "undo", "redo"].includes(cmd!)) {
        e.preventDefault();
        return;
      }
      if (fn) {
        e.preventDefault();
        fn(e);
      } else if (chordLetter.current(e)) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(
    () => () => {
      transport.current?.stop();
      comps.current.forEach((c) => c.stop());
      audition.current?.stop();
    },
    [],
  );

  /** De keuzes voor de ingang: elk kanaal los, en elk paar voor stereo. */
  // Altijd minstens 1-2, ook als de kaart nog niet verbonden is: dan kun je
  // vooraf een stereospoor neerzetten. Verbind je een kaart met meer ingangen,
  // dan komen die erbij.
  const inputCount = Math.max(2, native ? engineInputs : rec.channels, ...tracks.map((tr) => tr.channel + (tr.stereo ? 2 : 1)));
  // Eén lijst voor alle spoorkoppen: bij 150 sporen en 200 ingangen kostte
  // een eigen lijst per kop ruim een seconde per keer dat de banen tekenden.
  // Met de namen van de kaart (docs/channelnames.md): het nummer klein ervoor, groepen per stam (Mic/Line, ADAT).
  const inputOptions = useMemo(() => inputChoices(inputCount, inNames, s.input), [inputCount, inNames, s]);

  /** Wat er nu geselecteerd is, voor het vak bovenin: region, drumblok of selectie. */

  // Projects onthoudt welk project je open had, zodat je er met één klik terug bent.
  useEffect(() => {
    rememberProject({
      id: song.id,
      href: window.location.pathname + window.location.search,
      title: title.trim() || s.untitled,
      info: { key: keyName(data.key, s), bpm, rate: data.sampleRate, bars: total, tracks: tracks.filter((t) => !isBox(t)).length },
    });
  }, [song.id, title, s, data.key, bpm, data.sampleRate, total, tracks]);

  // ---------------------------------------------------------------- selecteren
  // In maten, op het raster (of vrij als het raster uit staat of met Alt).
  const drag = useRef<{ start: number; moved: boolean; track?: string } | null>(null);
  /** Een sleep over meer banen koos zelf de sporen; de klik daarna op de baan laat die staan. */
  const spanned = useRef(false);
  const barAt = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(total, (e.clientX - r.left) / barW));
  };
  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    // Alleen de linkerknop zet de cursor of begint een selectie. Rechts is voor menu's:
    // de pointer hier vastpakken stuurde het contextmenu naar de tijdlijn in plaats van de region.
    if (e.button !== 0) return;
    if (recordingRef.current) return;
    const raw = barAt(e);
    // Shift-klik: alles tussen de cursor (of de vorige selectie) en hier selecteren,
    // zoals in elke DAW. De sporen ertussen kiest de klik op de baan (selectTrack).
    if (e.shiftKey && !playing) {
      const at = Math.min(total, snap(raw, mouseHolds(e, "free") ? 0 : gridSnap, tmap));
      const anchor = sel ? (Math.abs(at - sel.from) < Math.abs(at - sel.to) ? sel.to : sel.from) : cursor;
      if (Math.abs(at - anchor) > 1e-6) setSel({ from: Math.min(anchor, at), to: Math.max(anchor, at) });
      return;
    }
    // Klikken terwijl het speelt stopt het geluid niet: springen, of alleen de cursor zetten.
    if (playing) {
      const at = Math.min(total, snap(raw, mouseHolds(e, "free") ? 0 : gridSnap, tmap));
      setSel(null);
      setSelRegion(null);
      setSelClip(null);
      setCursor(at);
      cursorMoved.current = true;
      if (clickWhilePlaying === "jump") {
        const r = nativeRun.current;
        if (r) {
          // De motor springt zelf, zonder stop: geen gat in het geluid.
          const f = (bar: number) => Math.round(r.map.sec(bar) * r.sr);
          r.from = Math.floor(at);
          r.looping = false;
          engine.playRange(f(at), f(total), null, 0).catch(engineCatch);
        } else {
          stop();
          void run(false, at);
        }
      }
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    // In een baan geldt de selectie voor dat spoor (en wat je er al bij had met Ctrl/Cmd).
    const lane = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-track]")?.dataset.track;
    if (lane && !e.metaKey && !e.ctrlKey) {
      setSelected(lane);
      setSelTracks(new Set([lane]));
    }
    spanned.current = false;
    drag.current = { start: Math.min(total, snap(raw, mouseHolds(e, "free") ? 0 : gridSnap, tmap)), moved: false, track: lane };
    // De cursor op het raster (of vrij met Alt), zodat je ook midden in een maat kunt knippen.
    setCursor(Math.min(total, snap(raw, mouseHolds(e, "free") ? 0 : gridSnap, tmap)));
    setSel(null);
    setSelRegion(null);
    setSelClip(null);
  };
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    const b = Math.min(total, snap(barAt(e), mouseHolds(e, "free") ? 0 : gridSnap, tmap));
    const a = drag.current.start;
    // Omhoog of omlaag over andere banen: die sporen horen er dan ook bij.
    const from = drag.current.track;
    if (from) {
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".lane[data-track]")?.dataset.track;
      const ids = editRows.map((o) => o.tr.id);
      const i = ids.indexOf(from);
      const j = over ? ids.indexOf(over) : -1;
      if (i >= 0 && j >= 0) {
        const span = ids.slice(Math.min(i, j), Math.max(i, j) + 1);
        if (span.length > 1) spanned.current = true;
        if (span.length !== chosen.size || span.some((x) => !chosen.has(x))) setSelTracks(new Set(span));
      }
    }
    if (Math.abs(b - a) < 1e-6) {
      if (drag.current.moved) setSel(null);
      return;
    }
    drag.current.moved = true;
    setSel({ from: Math.min(a, b), to: Math.max(a, b) });
    setCursor(Math.min(a, b));
  };
  const onUp = () => {
    drag.current = null;
  };
  const tlProps = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      setTrackFocus(false);
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey) setMulti(new Set());
      onDown(e);
    },
    onPointerMove: onMove,
    onPointerUp: onUp,
  };

  // De Bars|Beats-liniaal: slepen zet de lus (en zet Loop aan), een klik zet de cursor.
  // De lus volgt het raster (Alt is vrij), net als een selectie.
  const loopSnap = (v: number, free: boolean) => Math.max(0, Math.min(total, snap(v, free ? 0 : gridSnap, tmap)));
  const loopProps = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (recordingRef.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const b = loopSnap(barAt(e), mouseHolds(e, "free"));
      setLoopDrag({ start: b, to: b, moved: false });
      onDown(e);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (!loopDrag) return;
      const b = loopSnap(barAt(e), mouseHolds(e, "free"));
      if (b !== loopDrag.to || loopDrag.moved) setLoopDrag({ ...loopDrag, to: b, moved: loopDrag.moved || Math.abs(b - loopDrag.start) > 1e-6 });
    },
    onPointerUp: () => {
      if (loopDrag?.moved) {
        setLoopRange({ from: Math.min(loopDrag.start, loopDrag.to), to: Math.max(loopDrag.start, loopDrag.to) });
        setLoop(true);
        setSel(null);
      }
      setLoopDrag(null);
      onUp();
    },
  };
  /** Mod+L (Ableton): de selectie, of anders de geselecteerde stukken, wordt de lus. */
  function loopSelection() {
    let r: { from: number; to: number } | null = sel;
    if (!r) {
      const keys = multi.size > 1 ? [...multi] : selRegion ? [keyR(selRegion.trackId, selRegion.id)] : selClip ? [keyC(selClip.trackId, selClip.id)] : [];
      const spans = keys.flatMap((k) => {
        const [kind, trackId, id] = k.split(":");
        if (kind === "c") {
          const c = clipsIn(data, trackId).find((x) => x.id === id);
          return c ? [[c.start, c.start + c.bars]] : [];
        }
        const x = regionsOf(data, takes, trackId, firstTrackId).find((q) => q.id === id);
        return x ? [[x.start, regionEnd(x, rtime)]] : [];
      });
      if (spans.length) r = { from: Math.min(...spans.map((q) => q[0])), to: Math.max(...spans.map((q) => q[1])) };
    }
    if (!r || r.to - r.from < 1e-6) return setLoop((v) => !v);
    setLoopRange({ from: r.from, to: r.to });
    setLoop(true);
  }
  // De lusbalk zelf, zoals in Ableton: het midden slepen verschuift hem, een rand slepen
  // maakt hem langer of korter, een klik zet de lus aan of uit. Op het raster, Alt is vrij.
  const [loopEdit, setLoopEdit] = useState<{ mode: "move" | "start" | "end"; x0: number; r0: { from: number; to: number }; moved: boolean } | null>(null);
  useEffect(() => {
    if (!loopEdit) return;
    // Esc breekt het slepen af: de lus staat weer waar hij stond.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setLoopRange(loopEdit.r0);
      setLoopEdit(null);
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [loopEdit]);
  const loopEdgeAt = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const edge = Math.min(8, r.width / 4);
    return e.clientX - r.left < edge ? "start" : r.right - e.clientX < edge ? "end" : "move";
  };
  /** Rechtermuisknop op de naam van een liniaal: welke linialen te zien zijn. */
  // De lusbalk zit op de bovenste tijdliniaal die aan staat (niet op Chords, die heeft eigen klikken).
  /** De tijdliniaal onderaan (zoals Ableton): dan telt hij bovenin niet mee. */
  const timeBottom = layout.timeBottom !== false;
  const loopRuler = rulers.bars ? "bars" : rulers.minsec && !timeBottom ? "minsec" : rulers.tc ? "tc" : rulers.key ? "key" : rulers.markers ? "markers" : null;
  /** De bovenste liniaal die aan staat: daar komt de master in de kop. */
  const topRulers = { ...rulers, minsec: rulers.minsec && !timeBottom };
  const firstRuler = (["bars", "minsec", "tc", "tempo", "meter", "key", "chords", "markers"] as const).find((k) => topRulers[k]) ?? "bars";
  const loopBand = () => (loopDrag?.moved || loopRange) && (() => {
    const r = loopDrag?.moved ? { from: Math.min(loopDrag.start, loopDrag.to), to: Math.max(loopDrag.start, loopDrag.to) } : loopRange!;
    return (
      <div
        className={`loopbar ${loop ? "on" : ""} ${loopEdit?.moved ? `drag-${loopEdit.mode}` : ""}`}
        style={{ left: r.from * barW, width: Math.max(2, (r.to - r.from) * barW) }}
        title={s.loopBarHint}
        onPointerMove={(e) => {
          if (!loopEdit) {
            e.currentTarget.dataset.edge = loopEdgeAt(e);
            return;
          }
          const d = (e.clientX - loopEdit.x0) / barW;
          if (!loopEdit.moved && Math.abs(e.clientX - loopEdit.x0) < 3) return;
          const { from, to } = loopEdit.r0;
          const min = grid > 0 && !mouseHolds(e, "free") ? grid : 1 / 16;
          let next = { from, to };
          if (loopEdit.mode === "move") {
            const f = Math.max(0, Math.min(total - (to - from), snap(from + d, mouseHolds(e, "free") ? 0 : gridSnap, tmap)));
            next = { from: f, to: f + (to - from) };
          } else if (loopEdit.mode === "start") next = { from: Math.min(to - min, loopSnap(from + d, mouseHolds(e, "free"))), to };
          else next = { from, to: Math.max(from + min, loopSnap(to + d, mouseHolds(e, "free"))) };
          if (!loopEdit.moved) setLoopEdit({ ...loopEdit, moved: true });
          if (next.from !== loopRange?.from || next.to !== loopRange?.to) setLoopRange(next);
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button !== 0 || !loopRange || recordingRef.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setLoopEdit({ mode: loopEdgeAt(e), x0: e.clientX, r0: loopRange, moved: false });
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          if (loopEdit && !loopEdit.moved) setLoop((v) => !v);
          setLoopEdit(null);
        }}
        onContextMenu={(e) =>
          ctx.open(e, [
            { label: s.loop, checked: loop, onClick: () => setLoop((v) => !v) },
            ...(sel ? [{ label: s.loopSel, hint: hot.label("loopSelection"), onClick: () => { setLoopRange({ ...sel }); setLoop(true); } }] : []),
            { label: s.loopClear, onClick: () => { setLoopRange(null); setLoop(false); } },
          ])
        }
      />
    );
  })();
  const punchBand = () =>
    punch && native && (
      <PunchBar
        range={punch}
        on={autoPunch}
        barW={barW}
        total={total}
        snapTo={(v, free) => loopSnap(v, free)}
        isFree={(e) => mouseHolds(e, "free")}
        title={PUNCH.barHint}
        locked={recording}
        onChange={(r) => setPunch(r)}
        onToggle={() => setAutoPunch((v) => !v)}
        onMenu={(e) => ctx.open(e, [{ kind: "title", label: PUNCH.title }, ...punchItems()])}
      />
    );
  const rulerBands = () => (
    <>
      {loopBand()}
      {punchBand()}
    </>
  );
  const rulerItems = (): MenuItem[] => [
      { kind: "title", label: s.rulersTitle },
      // Elke liniaal mag uit, zolang er één over blijft.
      ...(["bars", "minsec", "tc", "tempo", "meter", "key", "chords", "markers", "arranger"] as const).map((k) => ({
        label: { bars: s.barsBeats, minsec: s.minSec, tc: VIDEO.tcRuler, tempo: TEMPO.tempoRuler, meter: TEMPO.meterRuler, key: s.keyRuler, chords: s.chords, markers: s.markers, arranger: ARR.ruler }[k],
        checked: rulers[k],
        disabled: rulers[k] && Object.values(rulers).filter(Boolean).length === 1,
        onClick: () => setRulers((r) => ({ ...r, [k]: !r[k] })),
      })),
      { kind: "sep" },
      { label: s.timeRulerBottom, checked: timeBottom, onClick: () => setLayout({ ...layoutNow(), timeBottom: !timeBottom }) },
      { label: PADS.newPad, hint: hot.label("newScratchPad"), onClick: () => padNew() },
    ];
  const rulerMenu = (e: React.MouseEvent) => ctx.open(e, rulerItems());
  /** Wat de tempo- en maatsoortliniaal nodig hebben (TempoRulers.tsx). */
  const tempoRulerProps = () => ({
    map: tmap, data, barW, width, shown, grid: gridSnap, update, rulerItems,
    openMenu: (e: React.MouseEvent, items: MenuItem[]) => ctx.open(e, items),
    tl: tlProps as unknown as Record<string, unknown>,
  });
  /** Het tempo op de cursor zetten: dat van het tempopunt dat daar geldt (of het begintempo). */
  const setTempoAtCursor = (n: number) =>
    update((d) => {
      const list = d.tempos ?? [];
      let k = -1;
      list.forEach((p, i) => {
        if (p.bar <= cursorRef.current + 1e-9) k = i;
      });
      if (k < 0) d.bpm = n;
      else d.tempos = list.map((p, i) => (i === k ? { ...p, bpm: n } : p));
    });
  // ---------------------------------------------------------------- gereedschapsbalk naar je hand
  // Rechtsklik op een lege plek: wat erin staat (aan/uit, het menu blijft open) en waar hij staat.
  // Slepen aan een lege plek: naar boven, onder, links of rechts (de plek licht op waar hij landt).
  const tbPlace: ToolbarPlace = layout.toolbar?.place ?? "top";
  const tbVertical = tbPlace === "left" || tbPlace === "right";
  // De Customize-stand (src/lib/customize.ts): de echte balk is dan aan te passen. Alles staat erin, wat uit staat gedimd
  // (`data-off`); een klik zet een onderdeel aan of uit, slepen verplaatst een blok (`czDown`). Zo zie je de echte waarden.
  const tbHide = layout.toolbar?.hide ?? TOOL_HIDDEN;
  const tb = (k: ToolItem) => czMode || !tbHide.includes(k);
  const czOff = (k: ToolItem) => (czMode && tbHide.includes(k) ? true : undefined);
  const openWin = useOpenWindow();
  const tbZones = layout.toolbar?.zones ?? DEFAULT_ZONES;
  const setToolbar = (fn: (t: { place: ToolbarPlace; hide: ToolItem[] }) => { place: ToolbarPlace; hide: ToolItem[] }) => {
    const l = layoutNow();
    setLayout({ ...l, toolbar: fn(l.toolbar ?? { place: "top", hide: [...TOOL_HIDDEN] }) });
  };
  const czToggle = (k: ToolItem) => setToolbar((t) => ({ ...t, hide: t.hide.includes(k) ? t.hide.filter((x) => x !== k) : [...t.hide, k] }));
  /** Waar een blok landt dat in de Customize-stand gesleept wordt: voor `before`, of achteraan de zone. */
  const [czDrop, setCzDrop] = useState<{ block: ToolBlock; zone: "left" | "mid" | "right"; before: ToolBlock | null } | null>(null);
  /** Indrukken in de balk in de Customize-stand: loslaten zonder te bewegen zet aan of uit, slepen verplaatst het blok. */
  function czDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    const blkEl = t.closest<HTMLElement>("[data-czb]");
    const subEl = t.closest<HTMLElement>("[data-tbi]");
    // Een lege plek: de hele balk slepen (startToolbarDrag) blijft werken.
    if (!blkEl && !subEl) return;
    e.preventDefault();
    e.stopPropagation();
    const block = blkEl?.dataset.czb as ToolBlock | undefined;
    const bar = (e.currentTarget as HTMLElement).closest(".tools");
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: { block: ToolBlock; zone: "left" | "mid" | "right"; before: ToolBlock | null } | null = null;
    const vert = tbVertical;
    const move = (ev: PointerEvent) => {
      if (!block || !bar || (!last && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5)) return;
      let zone: "left" | "mid" | "right" = "left";
      let best = Infinity;
      for (const z of ["left", "mid", "right"] as const) {
        const r = bar.querySelector(`.tgroup.${z}`)?.getBoundingClientRect();
        if (!r) continue;
        const d = vert ? (ev.clientY < r.top ? r.top - ev.clientY : ev.clientY > r.bottom ? ev.clientY - r.bottom : 0) : ev.clientX < r.left ? r.left - ev.clientX : ev.clientX > r.right ? ev.clientX - r.right : 0;
        if (d < best) { best = d; zone = z; }
      }
      const kids = [...bar.querySelectorAll<HTMLElement>(`.tgroup.${zone} > [data-czb]`)].filter((k) => k.dataset.czb !== block);
      const after = kids.find((k) => {
        const r = k.getBoundingClientRect();
        return vert ? r.top + r.height / 2 > ev.clientY : r.left + r.width / 2 > ev.clientX;
      });
      last = { block, zone, before: (after?.dataset.czb as ToolBlock | undefined) ?? null };
      document.documentElement.classList.add("cz-dragging");
      setCzDrop(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
      setCzDrop(null);
      document.documentElement.classList.remove("cz-dragging");
      const d = last;
      if (!d) {
        // Een klik: het onderdeel onder de muis, of het blok zelf (transport heeft geen eigen aan/uit).
        const item = (subEl?.dataset.tbi ?? block) as ToolItem | undefined;
        if (item && (TOOL_ITEMS as readonly string[]).includes(item)) czToggle(item);
        return;
      }
      const z = cleanZones(layoutNow().toolbar?.zones);
      for (const k of ["left", "mid", "right"] as const) z[k] = z[k].filter((b) => b !== d.block);
      const i = d.before ? z[d.zone].indexOf(d.before) : -1;
      if (i >= 0) z[d.zone].splice(i, 0, d.block);
      else z[d.zone].push(d.block);
      const l = layoutNow();
      setLayout({ ...l, toolbar: { ...(l.toolbar ?? { place: "top", hide: [...TOOL_HIDDEN] }), zones: z } });
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      last = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
      setCzDrop(null);
      document.documentElement.classList.remove("cz-dragging");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", esc, true);
  }
  // In de Customize-stand: een klik op een onderdeel van een echte spoorkop (`czPart`) of op een vak van een mixerstrook
  // zet het aan of uit; verder doet die klik niets (niet soloën, geen menu). Het vak met de fader blijft altijd.
  useEffect(() => {
    if (!czMode) return;
    const hit = (e: Event): { part: TrackPart } | { sec: MixSection } | { place: CustomizeSection } | null => {
      const t = e.target as Element | null;
      // Wat gewoon blijft werken: de balk en de kaartjes van Customize, menu's, de gereedschapsbalk (czDown), panelen
      // slepen en hoogtes trekken.
      if (!t?.closest || t.closest(".czwin, .czbar, .appbar, .ctxmenu, .selmenu, .askover, .layov, .prail, .pres, .tools, .hdtools, .resize")) return null;
      const part = t.closest<HTMLElement>("[data-thp]")?.dataset.thp as TrackPart | undefined;
      if (part) return { part };
      const sec = t.closest<HTMLElement>(".mixer .strip > .sec, .mixer .labels > .sec");
      const k = sec ? MIX_SECTIONS.find((c) => sec.classList.contains(c)) : undefined;
      if (k) return { sec: k };
      // Een ding zelf: zijn keuzes staan in een kaartje ernaast (CustomizeWindow.tsx).
      if (t.closest(".mixer")) return { place: "mixer" };
      if (t.closest(".proll")) return { place: "roll" };
      if (!t.closest(".edit")) return null;
      if (t.closest(".lane.take, [data-cz-demo]")) return { place: "takes" };
      if (t.closest(".lane.trk > .hd")) return { place: "header" };
      if (t.closest(".lane.trk .clip")) return { place: "regions" };
      return t.closest(".tl, .rulers, .lane") ? { place: "timeline" } : null;
    };
    const swallow = (e: Event) => {
      if (!hit(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const down = (e: PointerEvent) => {
      const h = hit(e);
      // De middelste muisknop blijft het beeld schuiven.
      if (!h || e.button === 1) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.button !== 0) return;
      const target = e.target as Element;
      const card = (place: CustomizeSection) => {
        const own = (place === "header" || place === "mixer") ? target.closest(".lane > .hd, .mixer .strip")?.getBoundingClientRect() : undefined;
        openCustomize(place, false, { x: e.clientX, y: e.clientY, left: own?.left, right: own?.right });
      };
      if ("place" in h) return card(h.place);
      const look = cleanLook(layoutNow().look);
      const cancel = () => applyLook(cleanLook(layoutNow().look));
      if ("part" in h) {
        const toggle = () => {
          const l = layoutNow();
          setLayout({ ...l, parts: { ...l.parts, [h.part]: !l.parts[h.part] } });
        };
        // De knoppen (● I S M Ø) sleep je in volgorde, binnen hun rij; de rest van de kop alleen aan of uit.
        const row = target.closest(".th-btns");
        const items = [...(row?.querySelectorAll<HTMLElement>(".czp[data-thp]") ?? [])].flatMap((x) => {
          const key = look.btnOrder.find((b) => b === x.dataset.thp);
          return key && x.firstElementChild instanceof HTMLElement ? [{ key, el: x.firstElementChild }] : [];
        });
        const key = items.find((x) => x.key === h.part)?.key;
        if (!key) return toggle();
        const full = (o: TrackButton[]) => mergeOrder(look.btnOrder, o);
        return startOrderDrag(e, key, items, { onClick: toggle, cancel, show: (o) => applyLook({ ...look, btnOrder: full(o) }), drop: (o) => setLookKey("btnOrder", full(o)) });
      }
      // De vakken van een strook: slepen in volgorde, een klik verbergt; de fader blijft altijd en opent het kaartje.
      const strip = target.closest(".mixer .strip, .mixer .labels");
      const items = look.mixOrder.flatMap((key) => {
        const el = strip?.querySelector<HTMLElement>(`:scope > .sec.${key}`);
        return el && el.offsetHeight > 0 ? [{ key, el }] : [];
      });
      startOrderDrag(e, h.sec, items, {
        onClick: () => (h.sec === "fd" ? card("mixer") : setLookKey("mixHide", look.mixHide.includes(h.sec) ? look.mixHide.filter((x) => x !== h.sec) : MIX_SECTIONS.filter((x) => x === h.sec || look.mixHide.includes(x)))),
        cancel,
        show: (o) => applyLook({ ...look, mixOrder: mergeOrder(look.mixOrder, o) }),
        drop: (o) => setLookKey("mixOrder", mergeOrder(look.mixOrder, o)),
      });
    };
    const kinds = ["mousedown", "mouseup", "click", "dblclick", "contextmenu"] as const;
    window.addEventListener("pointerdown", down, true);
    for (const k of kinds) window.addEventListener(k, swallow, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      for (const k of kinds) window.removeEventListener(k, swallow, true);
    };
  }, [czMode]);
  /** In de Customize-stand doet een klik in de balk niets anders dan aanpassen (geen afspelen, geen menu). */
  const czSwallow = (e: React.SyntheticEvent) => {
    const t = e.target as HTMLElement;
    if (!t.closest("[data-czb],[data-tbi]")) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const emptyToolbarSpot = (el: EventTarget) => el instanceof Element && (el.classList.contains("tools") || el.classList.contains("czgrip") || el.classList.contains("tgroup") || el.classList.contains("col"));
  const toolsMenu = (e: React.MouseEvent) => {
    if (!emptyToolbarSpot(e.target)) return;
    ctx.open(e, [{ label: `${CZ.title}…`, onClick: () => openCustomize() }]);
  };
  const [tbDrag, setTbDrag] = useState<{ x: number; y: number; edge: ToolbarPlace; rect: DOMRect } | null>(null);
  function startToolbarDrag(e: React.PointerEvent) {
    if (e.button !== 0 || !emptyToolbarSpot(e.target)) return;
    const work = (e.currentTarget as HTMLElement).closest(".work");
    if (!work) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    let last: { x: number; y: number; edge: ToolbarPlace; rect: DOMRect } | null = null;
    const edgeAt = (x: number, y: number, r: DOMRect): ToolbarPlace => {
      const d = { top: y - r.top, bottom: r.bottom - y, left: x - r.left, right: r.right - x };
      return (Object.keys(d) as ToolbarPlace[]).reduce((a, b) => (d[b] < d[a] ? b : a));
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      moved = true;
      const rect = work.getBoundingClientRect();
      last = { x: ev.clientX, y: ev.clientY, edge: edgeAt(ev.clientX, ev.clientY, rect), rect };
      setTbDrag(last);
    };
    const stop = (ev: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("keydown", esc, true);
      setTbDrag(null);
      if (ev.type === "pointerup" && last) {
        const place = last.edge;
        setToolbar((t) => ({ ...t, place }));
      }
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      last = null;
      stop(ev);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("keydown", esc, true);
  }
  const toolbarDrag = tbDrag && (() => {
    const r = tbDrag.rect;
    const T = 44;
    const zone =
      tbDrag.edge === "top" ? { left: r.left, top: r.top, width: r.width, height: T }
      : tbDrag.edge === "bottom" ? { left: r.left, top: r.bottom - T, width: r.width, height: T }
      : tbDrag.edge === "left" ? { left: r.left, top: r.top, width: 76, height: r.height }
      : { left: r.right - 76, top: r.top, width: 76, height: r.height };
    return (
      <>
        <div className="tbdrop" style={zone} />
        <div className="tbghost" style={{ left: tbDrag.x, top: tbDrag.y }}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M2 5h12M2 8h12M2 11h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </div>
      </>
    );
  })();
  // Menu's die openblijven en meelopen met wat je kiest (ContextMenu `live`): opnemen en Count In.
  const recordMenu = (): MenuItem[] => [
                { kind: "title", label: s.recordSettings },
                { label: s.autoArm, checked: autoArm, onClick: () => setAutoArm((v) => !v) },
                { label: s.armFollows, checked: armFollows, onClick: () => setArmFollows((v) => !v) },
                { kind: "sep" },
                { label: s.recModeTakes, checked: recMode === "takes", onClick: () => setRecMode("takes") },
                { label: s.recModeReplace, checked: recMode === "replace", onClick: () => setRecMode("replace") },
                { kind: "choice", label: MIDI_IN.recMidi, value: midiRecMode ?? "replace", onPick: (v: number | string) => setMidiRecMode(v === "merge" || v === "takes" ? v : undefined), options: [{ value: "merge", label: MIDI_IN.merge }, { value: "replace", label: MIDI_IN.replace }, { value: "takes", label: MIDI_IN.takes }] },
                { kind: "sep" },
                ...(native ? [preRollChoice, postRollChoice, { label: VIDEO.beeps, checked: beeps, onClick: () => setBeeps((v) => !v) }] : []),
                ...(native ? [{ kind: "sep" as const }, ...punchItems()] : []),
                countInChoice,
                { kind: "sep" as const },
                { label: s.click, checked: click, onClick: () => setClick((v) => !v) },
                { label: `${s.click}: ${s.onlyRecording.toLowerCase()}`, checked: clickRecOnly, onClick: () => setClickRecOnly((v) => !v) },
                ...(nativeAvailable ? [{ kind: "sep" as const }, ...lowLatencyItems()] : []),
              ];
  /** Low Latency Mode als menuregel, met de rondgang van nu eronder. */
  const lowLatencyItems = (): MenuItem[] => [
    { label: s.lowLatency, checked: lowLatency, hint: hot.label("lowLatency") || undefined, onClick: () => setLowLatency(!lowLatency) },
    ...((note) => (note ? [{ kind: "custom" as const, render: () => <p className="menunote num">{note}</p> }] : []))(
      lowLatency && llInfo?.lowLatencyRefused ? s.lowLatencyRefused : lowLatency ? lowLatencyNow(s, llInfo) : null,
    ),
  ];
  // Net als Count In: de naam zet aan of uit (met de vorige lengte), een lengte kiezen zet hem aan.
  // Count In en Pre-roll mogen samen aan (5-12-2026): eerst aftellen, dan speelt de pre-roll.
  const togglePreRoll = () => setPreRollSec((v) => (v > 0 ? 0 : lastPreRoll.current));
  const preRollChoice: MenuItem = {
    kind: "choice", label: s.preRoll, title: s.preRollHint, checked: preRollSec > 0, value: preRollSec || null,
    onToggle: togglePreRoll,
    onPick: (v: number | string) => { lastPreRoll.current = Number(v); setPreRollSec(Number(v)); },
    options: [1, 2, 3, 5].map((n) => ({ value: n, label: `${n} s` })),
  };
  // Post-roll (docs/punch.md): na het punch-out-punt (of het eind van de selectie) speelt hij nog zoveel door.
  const postRollChoice: MenuItem = {
    kind: "choice", label: PUNCH.postRoll, title: PUNCH.postRollHint, checked: postRollSec > 0, value: postRollSec || null,
    onToggle: () => setPostRollSec((v) => (v > 0 ? 0 : 2)),
    onPick: (v: number | string) => setPostRollSec(Number(v)),
    options: [1, 2, 3, 5].map((n) => ({ value: n, label: `${n} s` })),
  };
  /** De punch-regels van het opnamemenu en van de punch-balk. */
  const punchItems = (): MenuItem[] => [
    { label: PUNCH.autoPunch, checked: autoPunch, hint: hot.label("autoPunch") || undefined, onClick: () => toggleAutoPunch() },
    { label: PUNCH.quickPunch, checked: quickPunch, hint: hot.label("quickPunch") || undefined, onClick: () => setQuickPunch((v) => !v) },
    { label: PUNCH.autoInput, checked: autoInput, hint: PUNCH.autoInputHint, onClick: () => setAutoInput((v) => !v) },
    { label: PUNCH.fromSel, disabled: !selNow, hint: hot.label("punchFromSel") || undefined, onClick: () => punchFromSelection() },
    ...(punch ? [{ label: PUNCH.clear, onClick: () => { setPunch(null); setAutoPunch(false); } }] : []),
  ];
  // ---------------------------------------------------------------- markers (markers.ts, docs/markers.md)
  const markers = data.markers ?? [];
  /** Waar je nu bent: de playhead tijdens afspelen, anders de cursor. */
  const hereBar = () => (playing ? autoBar() : cursor);
  function addMarkerAt(at: number) {
    const id = crypto.randomUUID();
    update((d) => void (d.markers = addMarkerTo(d.markers ?? [], at, id).list), MK.add);
  }
  function addMarkerHere() {
    addMarkerAt(hereBar());
  }
  function goMarker(m: Marker) {
    remoteLocate(m.at);
  }
  function goToMarker(num: number) {
    const m = markerByNum(markers, num);
    if (m) goMarker(m);
  }
  function stepMarker(dir: 1 | -1) {
    const m = dir > 0 ? markerAfter(markers, hereBar()) : markerBefore(markers, hereBar());
    if (m) goMarker(m);
  }
  const editMarkers = (fn: (l: Marker[]) => Marker[], label: string) => update((d) => void (d.markers = sortMarkers(fn(d.markers ?? []))), label);
  async function renameMarker(m: Marker) {
    const name = await askText(MK.renameAsk, { value: m.name });
    if (name === null || !name.trim()) return;
    editMarkers((l) => l.map((x) => (x.id === m.id ? { ...x, name: name.trim().slice(0, 60) } : x)), MK.rename);
  }
  async function numberMarker(m: Marker) {
    const v = await askText(MK.numberAsk, { value: String(m.num) });
    const n = v === null ? NaN : Number(v.trim());
    if (Number.isInteger(n) && n >= 1) editMarkers((l) => renumber(l, m.id, n), MK.number);
  }
  const markerItems = (m: Marker): MenuItem[] => [
    { kind: "title", label: `${m.num}  ${m.name}` },
    { label: MK.go, onClick: () => goMarker(m) },
    { label: MK.rename, onClick: () => void renameMarker(m) },
    { label: MK.number, onClick: () => void numberMarker(m) },
    {
      kind: "custom",
      render: () => (
        <div className="rgcolors" role="group" aria-label={MK.color}>
          <button className={`none ${m.color ? "" : "on"}`} title={MK.color} onClick={() => { editMarkers((l) => l.map((x) => (x.id === m.id ? (({ color: _c, ...rest }) => rest)(x) : x)), MK.color); ctx.close(); }} />
          {MARKER_PALETTE.map((c) => (
            <button key={c} className={m.color === c ? "on" : ""} style={{ background: c }} title={c} onClick={() => { editMarkers((l) => l.map((x) => (x.id === m.id ? { ...x, color: c } : x)), MK.color); ctx.close(); }} />
          ))}
        </div>
      ),
    },
    { kind: "sep" },
    { label: MK.renumber, onClick: () => editMarkers((l) => numberByPosition(l), MK.renumber) },
    { label: MK.remove, onClick: () => editMarkers((l) => l.filter((x) => x.id !== m.id), MK.remove) },
  ];
  /** De marker waar je nu op of na staat (voor de lijst). */
  const markerNow = sortMarkers(markers).filter((m) => m.at <= cursor + 1e-6).at(-1)?.id ?? null;

  /** Auto-punch aan of uit; zonder bereik maakt de selectie (of de lus) er een. */
  function toggleAutoPunch() {
    if (autoPunch) return setAutoPunch(false);
    if (!punch) {
      const r = selNow ?? loopRange;
      if (!r || r.to - r.from < 1e-6) return setNotice(PUNCH.needRange);
      setPunch({ from: r.from, to: r.to });
    }
    setAutoPunch(true);
  }
  function punchFromSelection() {
    if (!selNow || selNow.to - selNow.from < 1e-6) return setNotice(PUNCH.needRange);
    setPunch({ from: selNow.from, to: selNow.to });
    setAutoPunch(true);
  }
  // Rechtsklik op Count In en op Pre-roll: elk zijn eigen keuze (ze mogen samen aan).
  const countInMenu = (): MenuItem[] => [
                  { kind: "title", label: s.countInSettings },
                  countInChoice,
                  { kind: "sep" as const },
                  { label: s.onlyRecording, checked: countInRecOnly, onClick: () => setCountInRecOnly((v) => !v) },
                ];
  const preRollMenu = (): MenuItem[] => [{ kind: "title", label: s.preRoll.toUpperCase() }, preRollChoice];
  const liveMenus: Record<string, () => MenuItem[]> = { record: recordMenu, countIn: countInMenu, preRoll: preRollMenu, lowLatency: () => lowLatencyItems() };
  /** Count In als één menuregel: de naam zet hem aan of uit, de maten staan ernaast (kiezen zet hem ook aan). */
  const countInChoice: MenuItem = {
    kind: "choice", label: s.countIn, checked: countIn, onToggle: () => toggleCountIn(), value: countIn ? countInBars : null,
    onPick: (v) => { setCountInBars(Number(v)); setCountIn(true); },
    options: [1, 2, 4].map((n) => ({ value: n, label: s.countInBarsN(n) })),
  };
  /** Knoppen boven de spoorkoppen, in de kop van de linialen: spoor erbij, verborgen sporen tonen. */
  const hiddenCount = tracks.filter((x) => x.hidden).length + hiddenLanes.length + (captureCfg.visible ? 0 : native ? 1 : 0);
  const nTop = (Object.values(topRulers) as boolean[]).filter(Boolean).length;
  // De balk is minstens HDTOOLS_H hoog; zijn de linialen samen lager, dan komt er een lege strook boven.
  const rulersH = Math.max(1, nTop) * 19 - 1;
  const hdPad = Math.max(0, HDTOOLS_H - rulersH);
  // Een eigen balkje (3-12-2026): welke knoppen erin staan kies je in Customize toolbar (rechtsklik hier).
  const hdTools = (
    <div
      className={`hdtools ${czMode ? "cz-live" : ""}`}
      style={{ top: -hdPad, height: rulersH + hdPad }}
      onPointerDownCapture={czMode ? czDown : undefined}
      onClickCapture={czMode ? czSwallow : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.open(e, [{ label: `${CZ.title}…`, onClick: () => openCustomize() }]);
      }}
    >
      {tb("addTrack") && (
        <button className="b dark ico" title={s.addTrack} disabled={recording && !czMode} data-tbi="addTrack" data-off={czOff("addTrack")} onClick={openAddMenu}>
          <PlusIcon />
        </button>
      )}
      {tb("showHidden") && (
        <button className={`b dark ico hidtog ${revealHidden ? "on" : ""}`} {...hot.hk("showHidden")} data-tbi="showHidden" data-off={czOff("showHidden")}
          title={revealHidden ? s.hideHiddenHint : s.showHiddenHint} onClick={() => setRevealHidden((v) => !v)}>
          <EyeIcon />
          {hiddenCount > 0 && <span className="cnt">{hiddenCount}</span>}
        </button>
      )}
      {tb("automation") && (
        <button className={`b dark ico autotog ${autoShown ? "on" : ""}${autoFocusSt ? " focus" : ""}`} {...hot.hk("showAutomation")} data-tbi="automation" data-off={czOff("automation")} title={s.automationLanes} onClick={() => toggleAllAuto()}>
          <AutoIcon />
        </button>
      )}
    </div>
  );
  /** De tijdliniaal (min:sec): bovenin tussen de andere, of onderaan (standaard). */
  const minsecLaneEl = () => (
<div className={`lane ruler ${firstRuler === "minsec" ? "first" : ""}`}>
              <div className="hd" onContextMenu={rulerMenu}>{firstRuler === "minsec" && hdTools}</div>
              <div className="tl num" style={{ width }} title={s.minSec} onContextMenu={rulerMenu} {...(loopRuler === "minsec" ? loopProps : tlProps)}>
                {loopRuler === "minsec" && rulerBands()}
                {secondsLabel.map((sec) => (
                  <span key={sec} className="t" style={{ left: tmap.bar(sec) * barW }}>
                    {Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}
                  </span>
                ))}
              </div>
            </div>
  );

  // ---------------------------------------------------------------- inhoud
  // Het raster loopt door tot de rechterrand van het venster (en een maat verder),
  // ook voorbij het eind van het stuk; dat stuk is iets donkerder.
  const shown = Math.max(total, Math.ceil(viewW / barW) + 1);
  const width = shown * barW;
  const sections = useMemo(
    () =>
      data.sections.map((sec, i) => ({
        name: sec.name,
        from: data.sections.slice(0, i).reduce((n, x) => n + x.bars.length, 0),
        len: sec.bars.length,
        key: sectionKey(data, sec),
        color: MARKER_COLORS[i % MARKER_COLORS.length],
      })),
    [data],
  );
  const curBar = Math.min(total - 1, Math.floor(cursor));
  const curSection = sections.find((x) => curBar >= x.from && curBar < x.from + x.len);
  const secondsLabel = Array.from({ length: Math.floor(tmap.sec(shown) / 5) + 1 }, (_, i) => i * 5);
  // Maatstrepen, en daartussen de lijnen van het raster (zachter), zolang die niet te dicht op elkaar staan.
  // Met maatsoortwisselingen een laag per maatsoort (TempoRulers.tsx); anders een vast stapje.
  const meterSub = meterGrid(tmap, barW, grid, shown);
  const subW = grid > 0 && grid < 1 && meterSub === null ? grid * barW : 0;
  const gridBg = [
    // Raster uit: alleen zachte maatstrepen. Raster aan: duidelijke lijnen op het raster.
    // Elke lijn op de eerste pixel van zijn maat, net als de streepjes in de linialen.
    `repeating-linear-gradient(90deg, ${grid ? "var(--grid-bar)" : "var(--grid-off)"} 0 1px, transparent 1px ${barW}px)`,
    ...(grid > 1 ? [`repeating-linear-gradient(90deg, var(--grid-group) 0 1px, transparent 1px ${grid * barW}px)`] : []),
    ...(subW >= 5 ? [`repeating-linear-gradient(90deg, var(--grid-beat) 0 1px, transparent 1px ${subW}px)`] : []),
    ...(meterSub ? [meterSub] : []),
    // Raster op beelden: een lijn per beeld zodra die 5 px uit elkaar staan (alleen met een vast tempo gelijk verdeeld).
    ...(grid === FRAME_GRID && tmap.constant && barW / (tmap.sec(1) * ptc.fps) >= 5 ? [`repeating-linear-gradient(90deg, var(--grid-beat) 0 1px, transparent 1px ${barW / (tmap.sec(1) * ptc.fps)}px)`] : []),
    // Om de maat een vlak (Layout.look.grid "tiles", Ableton en FL Studio); zonder die keuze doorzichtig (themes.css).
    `repeating-linear-gradient(90deg, transparent 0 ${barW}px, var(--grid-tile) ${barW}px ${2 * barW}px)`,
  ].join(", ");
  const lat = settings.latencyMs;

  // ---------------------------------------------------------------- studiostand bewaren
  // Wat je in de studio instelt hoort bij het project, net als in een DAW. Een
  // korte pauze na de laatste wijziging gaat het mee met het gewone opslaan,
  // zonder een stap voor ongedaan maken te worden.
  const studioState = JSON.stringify({
    zoom: barW, cursor, sel, click, countIn, loop, loopRange, rulers, pseudoHeights, hiddenLanes, view, tab, selected, grid, clickAccent, clickRecOnly, countInBars, countInRecOnly, playFrom, clickWhilePlaying, follow, autoArm, armFollows, preRollSec, recMode, punch, autoPunch: autoPunch || undefined, quickPunch: quickPunch || undefined, autoInput: autoInput || undefined, postRollSec: postRollSec || undefined, drumFloat, midiFloat, rack: rackSt.open || rackSt.float || rackSt.vertical || rackSt.h ? rackSt : undefined, export: exportSet, beeps, videoWin, videoLook: Object.keys(videoLook).length ? videoLook : undefined, transients: showTransients || undefined,
    mute: Object.fromEntries(Object.entries(mute).filter(([, v]) => v)),
    solo: Object.fromEntries(Object.entries(solo).filter(([, v]) => v)),
    openTakes: Object.fromEntries(Object.entries(openTakes).filter(([, v]) => v)),
    autoLanes: autoLanesOwn,
    ...(autoFocusSt ? { autoFocus: autoFocusSt } : {}),
    ...(midiKeySnap ? { midiKeySnap: true } : {}),
    ...(notesTab ? { notesTab } : {}),
    ...(autoXfade ? { autoXfade: true } : {}),
    ...(xfadeKind !== "power" ? { xfadeKind } : {}),
    ...(gainEdit ? { gainEdit } : {}),
    ...(!sameNudge(nudge, DEFAULT_NUDGE) ? { nudge } : {}),
    ...(spotView !== "bars" ? { spotView } : {}),
    ...(Object.keys(cleanEditMode(editMode)).length ? { editMode: cleanEditMode(editMode) } : {}),
    ...(midiRecMode ? { midiRecMode } : {}),
    ...(Object.keys(rollView).length ? { rollView } : {}),
    // Vastgezette sporen (Track Pin): stond niet in de stand, dus na herladen waren ze los (gevonden 5-12-2026, edits.mjs).
    ...(pinned.length ? { pinned } : {}),
  });
  const firstStudio = useRef(studioState);
  useEffect(() => {
    // Alleen openen is geen wijziging: dan niet opslaan. Een extra venster bewaart zijn weergave niet.
    studioPending.current = null;
    if (follower || (!dataRef.current.studio && studioState === firstStudio.current)) return;
    if (JSON.stringify(dataRef.current.studio ?? null) === studioState) return;
    const next = JSON.parse(studioState) as StudioState;
    const apply = (prev: SongData): SongData => ({
      ...prev,
      studio: next,
      // De lus ook in de oude vorm, maat tot en met maat.
      loop: next.loop && next.sel ? { from: Math.floor(next.sel.from), to: Math.ceil(next.sel.to - 1e-9) - 1 } : null,
    });
    studioPending.current = apply;
    const timer = setTimeout(() => {
      studioPending.current = null;
      if (JSON.stringify(dataRef.current.studio ?? null) === studioState) return;
      dirty.current = true;
      setPending(true);
      setData(apply);
    }, 400);
    return () => clearTimeout(timer);
  }, [studioState]);

  // ---------------------------------------------------------------- mengpaneel
  // Wat het mengpaneel moet doen, als tekst; verandert er iets, dan wordt het
  // doorgezet. Gedempt is een fader op niets, zodat het meteen stil is.
  const mixPlan = JSON.stringify({
    ch: [
      ...tracks.map((tr) => [tr.id, tr.volumeDb ?? 0, tr.pan ?? 0, !!tr.phase]),
      ["__click", data.mix?.click?.volumeDb ?? 0, data.mix?.click?.pan ?? 0, false],
      ["__chords", data.mix?.chords?.volumeDb ?? 0, data.mix?.chords?.pan ?? 0, false],
    ].map(([id, db, pan, inv]) => [id, db, pan, inv, audible(id as string)]),
    // De sends die klinken (zonder kringen, uitgezette en verdwenen doelen).
    sends: Object.fromEntries([...liveSends(tracks)]),
    master: data.mix?.masterDb ?? 0,
    // Een sidechain die een kring zou maken gaat eraf (routedInserts).
    inserts: Object.fromEntries([...routedInserts(tracks)]),
    // Een lid van een groep gaat naar de ingang van die groep, de rest naar de master.
    routes: Object.fromEntries(tracks.map((tr) => [tr.id, groupIdOf(tr.id)])),
    masterInserts: data.mix?.masterInserts ?? [],
    auto: Object.fromEntries([...tracks.map((tr) => [tr.id, lanesNow(tr.id) ?? null]), ["__master", lanesNow("__master") ?? null]]),
  });
  // Speelt de motor, dan krijgt hij elke wijziging in de mix of de regions meteen mee.
  const nativeSpecRef = useRef(nativeSpec);
  useEffect(() => {
    nativeSpecRef.current = nativeSpec;
  });
  // Een ander tempo terwijl de motor speelt (het tempoveld, TAP, tempopunten of Ableton Link): de motor houdt de plek
  // in kwartnoten vast (set_tempo_live), dus klik en regions lopen meteen in het nieuwe tempo verder.
  useEffect(() => {
    const run = nativeRun.current;
    if (!run || run.map === tmap || recordingRef.current) return;
    run.map = tmap;
    const sr = run.sr;
    const f = (bar: number) => Math.round(tmap.sec(bar) * sr);
    const to = rangeRef.current.from + rangeRef.current.count;
    if (run.loopFrames) run.loopFrames = { start: f(run.from), len: f(to) - f(run.from) };
    void setTempoLive(tmap.toEngine(), run.looping ? null : f(to), run.looping ? [f(run.from), f(to)] : null)
      .then(() => nativeSpecRef.current(sr))
      .then((spec) => (nativeRun.current === run ? setEngineArrangement(spec) : undefined))
      .catch(() => {});
  }, [tmap]);
  // Een tempo dat je hier zet gaat naar de sessie (alleen bij een wijziging, niet bij openen).
  const projTempo = JSON.stringify([data.bpm ?? null, data.tempos ?? null]);
  const lastProjTempo = useRef(projTempo);
  useEffect(() => {
    if (lastProjTempo.current === projTempo) return;
    lastProjTempo.current = projTempo;
    if (link.on) linkTempo(timeMap(data).bpmAt(cursorRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projTempo]);
  // Start/stop delen: start of stop van een ander speelt of stopt hier ook (niet tijdens opnemen).
  const linkPlayed = useRef(link.playing);
  useEffect(() => {
    const was = linkPlayed.current;
    linkPlayed.current = link.playing;
    if (!link.on || !link.startStop || was === link.playing || recordingRef.current) return;
    if (link.playing && !playing) cmdRun.current.play?.(new KeyboardEvent("keydown"));
    else if (!link.playing && playing) cmdRun.current.stop?.(new KeyboardEvent("keydown"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link.playing]);
  /** Link aan of uit. Alleen in de sessie: dan neemt Link het tempo van het project over. */
  async function toggleLink(startStop?: boolean) {
    const on = startStop === undefined ? !link.on : link.on;
    const st = await setLink(on, startStop ?? link.startStop).catch(() => null);
    if (st && on && !link.on && st.peers === 0) linkTempo(timeMap(data).bpmAt(cursorRef.current));
  }
  const linkItems = (): MenuItem[] => [
    { kind: "title", label: LINK.title.toUpperCase() },
    { label: LINK.on, checked: link.on, onClick: () => void toggleLink() },
    { label: LINK.startStop, checked: link.startStop, onClick: () => void toggleLink(!link.startStop) },
  ];
  // Na een tijdje niets doen duurde de eerste Play even: de motor en het geluid
  // worden dan pas klaargezet. Komt er na 15 s stilte weer beweging (muis, toets,
  // venster terug), dan zet de app dat al vast klaar, zodat Play meteen begint.
  useEffect(() => {
    if (!native) return;
    let last = Date.now();
    let busy = false;
    const wake = () => {
      const now = Date.now();
      const idle = now - last > 15_000;
      last = now;
      if (!idle || busy || nativeRun.current || recordingRef.current) return;
      busy = true;
      void ensureEngine(false)
        .then((info) => nativeSpecRef.current(info.sampleRate))
        .then((spec) => setEngineArrangement(spec))
        .catch(() => {})
        .finally(() => (busy = false));
    };
    window.addEventListener("pointermove", wake, { passive: true });
    window.addEventListener("keydown", wake);
    window.addEventListener("focus", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
      window.removeEventListener("focus", wake);
    };
  }, [native]);
  // Een plug-in erbij of eraf terwijl er niet gespeeld wordt: de motor laadt hem
  // meteen (en zo kan zijn venster open), in plaats van pas bij Play.
  // ARA (docs/ara.md): ook de regions van een ARA-spoor, zodat de plug-in een verschoven region meteen ziet.
  // Ontbrekende plug-ins (docs/rack.md, missingPlugins.ts): opzoeken op deze computer op formaat en id. Wat er niet
  // is staat grijs in de keten, de motor slaat hem over, en na een scan werkt hij vanzelf weer.
  setKnownPlugins(native && enginePlugins() ? (plugins.lib?.plugins ?? pluginLibrary()?.plugins ?? null) : null);
  const missingFx = new Map<string, string>();
  for (const [, e] of pluginInserts(data)) if (e.plugin && isMissing(e.plugin)) missingFx.set(e.id, missingLabel(e.plugin));
  const missingKey = [...missingFx.keys()].join();
  const missingTold = useRef("");
  const missingScan = useRef(false);
  useEffect(() => {
    if (!missingKey || missingTold.current === missingKey || follower) return;
    missingTold.current = missingKey;
    setNotice(MISSING.notice([...new Set(missingFx.values())]));
    // Misschien net geïnstalleerd: kijken of er iets bij kwam.
    if (!missingScan.current) {
      missingScan.current = true;
      void checkPlugins().catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey]);
  const pluginPlan = JSON.stringify(pluginInserts(data).map(([strip, e]) => [strip, e.id, e.plugin ? localPath(e.plugin) : null, e.plugin?.id, ...(isAraEffect(e) ? [data.regions?.[strip] ?? null] : [])]));
  useEffect(() => {
    if (!native || !enginePlugins() || nativeRun.current || recordingRef.current || pluginPlan === "[]") return;
    void ensureEngine(false)
      .then((info) => nativeSpecRef.current(info.sampleRate))
      .then((spec) => (nativeRun.current ? undefined : setEngineArrangement(spec)))
      .catch(() => {});
  }, [native, pluginPlan]);
  // Een plug-in met een open venster speelt ook bij stilstand (voorluisteren in Splice Sounds): hij hoort dan het tempo
  // van het project, en de fader, pan, demp en solo van zijn spoor werken meteen.
  useEffect(() => {
    if (!native || !enginePlugins() || pluginPlan === "[]" || nativeRun.current || recordingRef.current) return;
    void ensureEngine(false)
      .then(() => (nativeRun.current ? undefined : engine.setTempo(tmap.toEngine())))
      .catch(() => {});
  }, [native, pluginPlan, tmap, engineEpoch]);
  const pluginMix = native && tracks.some((tr) => instrumentOf(tr, data)?.type === "plugin")
    ? JSON.stringify([data.mix?.masterDb ?? 0, tracks.map((tr) => [tr.id, tr.volumeDb ?? 0, tr.pan ?? 0, !!mute[tr.id], !!solo[tr.id]])])
    : "";
  const lastPluginMix = useRef(pluginMix);
  useEffect(() => {
    if (lastPluginMix.current === pluginMix) return;
    lastPluginMix.current = pluginMix;
    if (!pluginMix || !enginePlugins() || nativeRun.current || recordingRef.current) return;
    const t = setTimeout(() => {
      void ensureEngine(false)
        .then((info) => nativeSpecRef.current(info.sampleRate))
        .then((spec) => (nativeRun.current ? undefined : setEngineArrangement(spec)))
        .catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [pluginMix]);
  const regionPlan = JSON.stringify(data.regions ?? null);
  const drumPlan = JSON.stringify([data.drumClips ?? null, tracks.map((t) => t.drums ?? null), bars.map((b) => b.chord)]);
  useEffect(() => {
    const run = nativeRun.current;
    if (!run) return;
    const skip = new Set(recordingRef.current ? armedRef.current.map((a) => a.id) : []);
    void nativeSpecRef.current(run.sr, skip).then((spec) => {
      if (nativeRun.current === run) setEngineArrangement(spec).catch(engineCatch);
    });
  }, [mixPlan, regionPlan, drumPlan]);
  useEffect(() => {
    const plan = JSON.parse(mixPlan) as { ch: [string, number, number, boolean, boolean][]; sends: Record<string, Send[]>; master: number; inserts: Record<string, Effect[]>; masterInserts: Effect[]; routes: Record<string, string | null>; auto: Record<string, Automation | null> };
    if (follower) return;
    void getMixer().then((m) => {
      for (const [id, to] of Object.entries(plan.routes)) m.route(id, to);
      for (const [id, db, pan, inv, on] of plan.ch) m.set(id, db, pan, inv, on);
      for (const [id, list] of Object.entries(plan.inserts)) m.setInserts(id, list);
      for (const [id, list] of Object.entries(plan.sends)) m.setSends(id, list);
      m.setMasterInserts(plan.masterInserts);
      m.setMaster(plan.master);
      for (const [id, lanes] of Object.entries(plan.auto)) m.setAutomation(id, lanes ?? undefined);
    });
  }, [mixPlan]);

  // Stilstand: elke automationlijn op zijn waarde bij de cursor (in de browsermixer).
  useEffect(() => {
    if (!playing) mixerNow()?.hold(cursor);
  }, [playing, cursor]);

  // ---------------------------------------------------------------- inserts
  const [openFx, setOpenFx] = useState<{ strip: string; id: string } | null>(null);
  const insertsOf = (strip: string): Effect[] =>
    strip === "__master" ? (data.mix?.masterInserts ?? []) : (tracks.find((t) => t.id === strip)?.inserts ?? []);
  function editInserts(strip: string, fn: (list: Effect[]) => Effect[]) {
    if (strip === "__master") {
      update((d) => void (d.mix = { ...(d.mix ?? {}), masterInserts: fn([...(d.mix?.masterInserts ?? [])]) }));
    } else {
      updateTrack(strip, (x) => void (x.inserts = fn([...(x.inserts ?? [])])));
    }
  }
  /**
   * Een ruisprofiel leren voor een ruisonderdrukking: het spoor zoals het bij die insert
   * aankomt (met de inserts ervoor, zonder fader), uit de selectie of anders het stilste stuk.
   */
  async function learnNoise(strip: string, id: string): Promise<boolean> {
    const list = insertsOf(strip);
    const at = list.findIndex((x) => x.id === id);
    if (at < 0 || strip === "__master") return false;
    const song2: SongData = structuredClone(data);
    const t2 = tracksOf(song2).find((t) => t.id === strip);
    if (!t2) return false;
    t2.inserts = list.slice(0, at);
    const sr = 48000;
    const buf = await renderStem(song2, takes, strip, sr, 0, [], false);
    const ch = [buf.getChannelData(0), buf.getChannelData(1)];
    const map = timeMap(data);
    const part = sel && sel.to > sel.from ? ([Math.floor(map.sec(sel.from) * sr), Math.min(buf.length, Math.ceil(map.sec(sel.to) * sr))] as [number, number]) : quietestPart(ch, sr);
    const profile = part ? learnProfile(ch.map((c) => c.subarray(part[0], part[1]))) : null;
    if (!profile) {
      setNotice(VOICE.learnNone);
      return false;
    }
    editInserts(strip, (l) => l.map((x) => (x.id === id ? { ...x, profile } : x)));
    return true;
  }
  // Plug-ins van anderen: alleen in een app die ze kan laden en als de motor speelt.
  const pluginMenu = (strip: string): MenuItem[] => {
    if (!native || !enginePlugins()) return [];
    if (!plugins.lib && !plugins.scanning) void checkPlugins().catch(() => {});
    const n = (plugins.lib?.plugins ?? []).filter(isEffectPlugin).length;
    return [
      { kind: "sep" },
      // Eén regel: de kiezer (zoeken, per maker) in plaats van honderden regels in dit menu.
      { label: `${s.fxPlugins}…`, hint: plugins.scanning ? s.fxScanning : n ? String(n) : undefined, onClick: () => setPluginPick({ mode: "effect", strip }) },
    ];
  };
  // ---------------------------------------------------------------- uit de browser (docs/layers.md)
  /** De naam van wat er uit de browser komt, zoals het label en het menu hem noemen. */
  function deviceName(dev: BrowserDevice): string {
    if (dev.kind === "synth") return PRESET_NAMES[dev.preset];
    if (dev.kind === "kit") return instrumentName(DRUM_KIT);
    if (dev.kind === "fx") return s.fxNames[dev.fx];
    if (dev.kind === "voiceChain") return "Voice chain";
    if (dev.kind === "plugin") return dev.plugin.name;
    return chainList().find((p) => p.id === dev.id)?.name ?? CHAIN.menu;
  }
  /** Wat een spoor is als doel voor slepen uit de browser (null: een nieuw spoor). */
  function dropTargetOf(trackId: string | null): DropTarget | null {
    if (trackId === null) return { fresh: true };
    if (trackId === "__master") return { master: true };
    // Click en andere systeemsporen nemen niets.
    const tr = tracks.find((t) => t.id === trackId);
    if (!tr) return null;
    if (tr.kind === "group" || tr.kind === "folder" || tr.kind === "vca") return { box: tr.kind };
    return { instrument: tr.instrument ?? null, layers: Math.max(1, layersOf(tr).length) };
  }
  /** Shift legt een laag, Alt vervangt (instelbaar onder Customize > Mouse). */
  const dropHow = (e: { altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): DropHow =>
    mouseHolds(e, "layerDrop") ? "layer" : mouseHolds(e, "replaceDrop") ? "replace" : "auto";
  const comboLabel = (c: string) => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? c.replace("Mod", "Cmd").replace("Alt", "Option") : c.replace("Mod", "Ctrl"));
  /**
   * Een doel ziet iets uit de browser hangen: het label bij de muis zegt wat loslaten doet, en of het hier kan.
   * Geeft false als het geen apparaat uit de browser is (geluid, clips: dan doet het doel zijn eigen ding).
   */
  function deviceOver(e: React.DragEvent, trackId: string | null): boolean {
    if (!e.dataTransfer.types.includes(DEVICE_DRAG)) return false;
    // Dit doel heeft hem: de vangplek van het hele venster (`emptyDrop`) laat hem dan met rust.
    claimDrop(e);
    if (recording) return true;
    const dev = dragDevice();
    const target = dropTargetOf(trackId);
    const plan = !target ? null : dev ? planDrop(dev, target, dropHow(e)) : "insert";
    if (!plan) {
      e.dataTransfer.dropEffect = "none";
      showDropHint(e, DROP.notHere, "", true);
      return true;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!dev || !target) return true;
    const what = deviceName(dev);
    const tname = trackId === "__master" ? s.master : (tracks.find((t) => t.id === trackId)?.name ?? "");
    const cur = target.instrument ? instrumentName(target.instrument) : "";
    const text =
      plan === "newTrack" ? DROP.newTrack(what)
      : plan === "insert" ? DROP.addTo(what, tname)
      : plan === "instrument" ? DROP.instOn(what, tname)
      : plan === "replace" ? DROP.replace(what, cur)
      : plan === "layer" ? DROP.layer(what, tname)
      : DROP.choose(what, tname);
    const m = mouseMods();
    const sub = plan === "ask" || plan === "layer" || plan === "replace" ? DROP.keys(canLayerOn(dev, target) ? comboLabel(m.layerDrop) : "", comboLabel(m.replaceDrop)) : "";
    showDropHint(e, text, sub);
    return true;
  }
  /**
   * Iets uit de browser loslaten op een spoor (null: een nieuw spoor). Een effect komt in de inserts (op `at`, anders
   * achteraan), een instrument wordt het instrument; heeft het spoor er al een, dan een klein menu: vervangen, als laag,
   * of een nieuw spoor eronder. `e`: de muis (toetsen en plek van het menu); zonder (Enter in de browser) vervangen.
   */
  function applyDevice(trackId: string | null, dev: BrowserDevice, e?: React.MouseEvent, at?: number) {
    if (recording) return;
    const target = dropTargetOf(trackId);
    const plan = target && planDrop(dev, target, e ? dropHow(e) : "replace");
    if (!plan || !target) return;
    if (plan === "newTrack") return void newTrackWith(dev);
    const id = trackId!;
    if (plan === "insert") return addEffectFrom(id, dev, at);
    if (plan === "instrument" || plan === "replace") return placeInstrument(id, dev, "replace");
    if (plan === "layer") return placeInstrument(id, dev, "layer");
    // Er staat al een instrument: kiezen.
    const what = deviceName(dev);
    ctx.open(e!, [
      { kind: "title", label: what.toUpperCase() },
      { label: DROP.replaceItem(target.instrument ? instrumentName(target.instrument) : ""), hint: comboLabel(mouseMods().replaceDrop) || undefined, onClick: () => placeInstrument(id, dev, "replace") },
      ...(canLayerOn(dev, target) ? [{ label: DROP.layerItem, hint: comboLabel(mouseMods().layerDrop) || undefined, onClick: () => placeInstrument(id, dev, "layer") }] : []),
      { label: DROP.newBelow, onClick: () => newTrackWith(dev, id) },
    ]);
  }
  /** Een effect uit de browser in de inserts van een spoor of de master, op plek `at` (anders achteraan). */
  function addEffectFrom(trackId: string, dev: BrowserDevice, at?: number) {
    const put = (fx: Effect) => editInserts(trackId, (l) => (at === undefined ? [...l, fx] : [...l.slice(0, at), fx, ...l.slice(at)]).slice(0, MAX_INSERTS));
    if (dev.kind === "fx") put(newEffect(dev.fx));
    else if (dev.kind === "voiceChain") editInserts(trackId, (l) => withVoiceChain(l).slice(0, MAX_INSERTS));
    else if (dev.kind === "plugin" && native && enginePlugins()) pickPlugin(dev.plugin, { mode: "effect", strip: trackId, at });
    else if (dev.kind === "chain") {
      const c = chainList().find((p) => p.id === dev.id);
      if (c) loadChain(chainHost, trackId, c.chain, "append");
    }
    if (trackId !== "__master") setSelected(trackId);
  }
  /** Het instrument uit de browser als instrument (`replace`: in plaats van de eerste laag) of als nieuwe laag. */
  function placeInstrument(trackId: string, dev: BrowserDevice, how: "replace" | "layer") {
    if (dev.kind === "kit") return takeKit(trackId);
    if (dev.kind === "plugin") {
      if (native && enginePlugins()) pickPlugin(dev.plugin, { mode: "instrument", strip: trackId, layer: how === "layer" ? "add" : undefined });
    } else if (dev.kind === "synth") {
      const inst: LayerInstrument = { type: "synth", preset: dev.preset };
      if (how === "layer") addInstrumentLayer(trackId, inst);
      else setInstrument(trackId, inst);
    }
    setSelected(trackId);
  }
  /** Een laag erbij (docs/layers.md); geeft het id, of null als het spoor vol is. */
  function addInstrumentLayer(trackId: string, inst: LayerInstrument): string | null {
    const tr = tracksOf(dataRef.current).find((t) => t.id === trackId);
    if (tr && layerable(tr.instrument) && layersOf(tr).length >= MAX_LAYERS) {
      setNotice(LAYERS.full);
      return null;
    }
    const id = crypto.randomUUID().slice(0, 8);
    updateTrack(trackId, (x) => void Object.assign(x, addLayer(x, inst, id)), "Add layer");
    return id;
  }
  /**
   * Een nieuw spoor met dit instrument of effect (de lege plek onder de sporen, "New track below"): onder `after`, anders
   * achteraan. Een instrument geeft het spoor zijn naam.
   */
  function newTrackWith(dev: BrowserDevice, after?: string) {
    if (recording) return;
    const inst = isInstrumentDevice(dev);
    const id = addTrack(false);
    // Direct onder het spoor, in dezelfde groep of map.
    if (after)
      update((d) => {
        const list = tracksOf(d);
        const me = list.find((t) => t.id === id);
        const near = list.find((t) => t.id === after);
        if (!me || !near) return;
        const rest = list.filter((t) => t.id !== id);
        rest.splice(rest.indexOf(near) + 1, 0, near.group ? { ...me, group: near.group } : me);
        d.tracks = rest;
      });
    if (inst && dev.kind !== "kit") updateTrack(id, (x) => void (x.name = deviceName(dev)));
    // De kit en een chain lezen het spoor uit `tracks`: pas na de volgende tekening.
    if (dev.kind === "kit" || dev.kind === "chain") return void requestAnimationFrame(() => requestAnimationFrame(() => applyDeviceRef.current(id, dev)));
    if (inst) placeInstrument(id, dev, "replace");
    else addEffectFrom(id, dev);
  }
  /**
   * De vangplek van het hele Edit-venster: wat uit de browser op een plek valt die zelf niets aanneemt (de rij "+ New
   * track", een liniaal, Click, Always recording, de lege tijdlijn) geeft een nieuw spoor, met het label erbij.
   * Doelen die het wel aannemen (sporen, de lege plek, de master) gaan voor: `claimDrop` in `deviceOver`.
   */
  const emptyDrop = {
    onDragOver: (e: React.DragEvent) => {
      // Een doel dat hem nam (of zelf iets anders doet, zoals een sampler op de kop) gaat voor.
      if (dropClaimed(e) || e.defaultPrevented) return;
      if (patternOver(e, null)) return;
      if (deviceOver(e, null)) return;
      audioOver(e, null);
    },
    onDrop: (e: React.DragEvent) => {
      if (!e.defaultPrevented && e.dataTransfer.types.includes(PATTERN_DRAG)) {
        e.preventDefault();
        setDropLane(null);
        return dropPattern(e.dataTransfer, null, dropBarAt(e));
      }
      if (e.defaultPrevented || !droppable(e.dataTransfer)) return;
      e.preventDefault();
      setDropLane(null);
      dropOnNewTrack(e.dataTransfer, dropBarAt(e));
    },
  };
  /**
   * Een patroon uit de sequencer (PATTERN_DRAG, docs: CLAUDE.md "Patterns") boven een drumspoor of een lege plek: het label
   * zegt waar het heen gaat. Op een spoor zonder kit komt er een nieuw drumspoor.
   */
  function patternOver(e: React.DragEvent, trackId: string | null): boolean {
    if (!e.dataTransfer.types.includes(PATTERN_DRAG) || recording) return false;
    claimDrop(e);
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const name = draggingPattern()?.name ?? s.patternWord;
    const tr = trackId ? tracks.find((t) => t.id === trackId) : undefined;
    showDropHint(e, tr?.drums ? DROP.addTo(name, tr.name) : DROP.newTrack(name));
    return true;
  }
  /** Een patroon neerleggen: op een drumspoor als blok (in een andere kit eerst als kopie), anders op een nieuw drumspoor. */
  function dropPattern(dt: DataTransfer, trackId: string | null, at: number) {
    let src: { track: string; pattern: string } | null = null;
    try {
      src = JSON.parse(dt.getData(PATTERN_DRAG));
    } catch {
      return;
    }
    const from = tracks.find((t) => t.id === src?.track);
    const pat = from?.drums?.patterns.find((p) => p.id === src?.pattern);
    if (!from?.drums || !pat) return;
    const start = Math.max(0, at);
    const bars = Math.max(1, patternBars(pat));
    const target = trackId ? tracks.find((t) => t.id === trackId && t.drums) : undefined;
    if (target) {
      const pid = target.id === from.id ? pat.id : crypto.randomUUID();
      const cid = crypto.randomUUID();
      update((d) => {
        if (pid !== pat.id) d.tracks = tracksOf(d).map((t) => (t.id === target.id && t.drums ? { ...t, drums: { ...t.drums, patterns: [...t.drums.patterns, patternFor(pat, from.drums!, t.drums, pid)] } } : t));
        putClips(d, target.id, placeClip(clipsIn(d, target.id), { id: cid, patternId: pid, start, bars } as DrumClip, timeMap(d)));
      }, "Place pattern");
      setSelected(target.id);
      setSelClip({ trackId: target.id, id: cid });
      return;
    }
    const id = crypto.randomUUID();
    const cid = crypto.randomUUID();
    update((d) => {
      d.tracks = [...tracksOf(d), { id, name: s.drumTrackName, channel: 0, armed: false, instrument: { ...DRUM_KIT }, drums: { pads: structuredClone(from.drums!.pads), patterns: [structuredClone(pat)] } }];
      d.drumClips = { ...(d.drumClips ?? {}), [id]: [{ id: cid, patternId: pat.id, start, bars }] };
    }, "Place pattern");
    setSelected(id);
    setSelTracks(new Set([id]));
  }
  /**
   * Geluid (een sample, clip of bestand) boven een spoor of een lege plek: het label zegt waar het heen gaat. Geeft false
   * als het geen geluid is. Zelfde soort label als bij instrumenten en effecten (`deviceOver`).
   */
  function audioOver(e: React.DragEvent, trackId: string | null): boolean {
    const dt = e.dataTransfer;
    if (dt.types.includes(DEVICE_DRAG) || !droppable(dt)) return false;
    claimDrop(e);
    e.preventDefault();
    dt.dropEffect = "copy";
    const name = dragName();
    const tname = trackId ? (tracks.find((t) => t.id === trackId)?.name ?? "") : "";
    showDropHint(e, trackId ? DROP.addTo(name || DROP.audio, tname) : name ? DROP.newTrack(name) : DROP.newTrackPlain);
    return true;
  }
  /** De maat onder de muis op de tijdlijn (op het raster, Alt vrij); boven de spoorkoppen de cursor. */
  function dropBarAt(e: React.DragEvent): number {
    const tl = editRef.current?.querySelector<HTMLElement>(".lane.lanefill > .tl, .lane > .tl");
    if (!tl) return Math.max(0, cursor);
    const box = tl.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right) return Math.max(0, cursor);
    const raw = Math.max(0, (e.clientX - box.left) / barW);
    return mouseHolds(e, "free") ? raw : snap(raw, gridSnap, tmap);
  }
  const applyDeviceRef = useRef((id: string, dev: BrowserDevice) => (dev.kind === "kit" ? takeKit(id) : addEffectFrom(id, dev)));
  applyDeviceRef.current = (id: string, dev: BrowserDevice) => (dev.kind === "kit" ? takeKit(id) : addEffectFrom(id, dev));
  /**
   * Iets uit de browser (of de Finder) op de lege plek onder de sporen: een nieuw spoor met
   * dat geluid of instrument erop, zoals in Ableton. Het nieuwe spoor bestaat pas na de
   * volgende tekening, vandaar de ref.
   */
  const dropRef = useRef<(trackId: string, e: { takeId?: string; sample?: string; files?: File[] }, at: number) => void>(() => {});
  function dropOnNewTrack(dt: DataTransfer, at = Math.max(0, cursor)) {
    if (recording) return;
    const device = readDevice(dt);
    if (device) return newTrackWith(device);
    const takeId = dt.getData(TAKE_DRAG) || undefined;
    const sample = dt.getData(SAMPLE_DRAG) || undefined;
    const files = [...dt.files].filter((f) => f.type.startsWith("audio/") || /\.(wav|aiff?|mp3|flac|ogg|m4a|aac|midi?|musicxml|mxl|xml|gpx?|gp[345])$/i.test(f.name));
    if (!takeId && !sample && !files.length) return;
    const take = takeId ? clipTakeOf(takeId) : undefined;
    const id = addTrack(!!take && !!tracks.find((t) => t.id === take.trackId)?.stereo);
    requestAnimationFrame(() => requestAnimationFrame(() => dropRef.current(id, { takeId, sample, files }, at)));
  }
  dropRef.current = (trackId, e, at) => {
    const take = e.takeId ? clipTakeOf(e.takeId) : undefined;
    if (take) return placeTakeAt(take, trackId, at);
    if (e.sample) return void fileAt(e.sample).then((f) => f && importFiles([f], trackId, at));
    if (e.files?.length) void importFiles(e.files, trackId, at);
  };
  /** Kan dit op een spoor of strook vallen (geluid, een clip, een instrument of effect)? */
  const droppable = (dt: DataTransfer) =>
    !recording && (dt.types.includes("Files") || dt.types.includes(SAMPLE_DRAG) || dt.types.includes(TAKE_DRAG) || dt.types.includes(DEVICE_DRAG));
  /** Iets op een strook van het Mix-venster of de inspector (null: naast de stroken, een nieuw spoor). */
  function dropOnStrip(id: string | null, e: React.DragEvent) {
    const dt = e.dataTransfer;
    const device = readDevice(dt);
    // Op een insertvak: daar het effect.
    const slot = (e.target as Element).closest<HTMLElement>("[data-ins]");
    if (device) return applyDevice(id, device, e, slot ? Number(slot.dataset.ins) : undefined);
    if (id === null) return dropOnNewTrack(dt);
    if (id === "__master" || !tracks.some((t) => t.id === id)) return;
    const takeId = dt.getData(TAKE_DRAG);
    const take = takeId ? clipTakeOf(takeId) : undefined;
    if (take) return placeTakeAt(take, id, cursor);
    const sample = dt.getData(SAMPLE_DRAG);
    if (sample) return void fileAt(sample).then((f) => f && importFiles([f], id, cursor));
    const files = [...dt.files].filter((f) => f.type.startsWith("audio/") || /\.(wav|aiff?|mp3|flac|ogg|m4a|aac|midi?|musicxml|mxl|xml|gpx?|gp[345])$/i.test(f.name));
    if (files.length) void importFiles(files, id, cursor);
  }
  /**
   * Een plug-in uit de kiezer neerzetten: een effect in een insert (op `at`, anders achteraan), of het instrument van
   * een spoor. `layer`: "add" voor een nieuwe laag, of het id van de laag die hij vervangt (docs/layers.md).
   */
  function pickPlugin(p: PluginInfo, at: { mode: "effect" | "instrument"; strip: string; at?: number; layer?: string }) {
    if (at.mode === "instrument") {
      const inst: LayerInstrument = { type: "plugin", plugin: { format: p.format as "clap" | "vst3" | "au", path: p.path, id: p.id, name: p.name, vendor: p.vendor } };
      if (at.layer === "add") {
        const lid = addInstrumentLayer(at.strip, inst);
        if (lid) pendingEditor.current = { strip: at.strip, id: layerInstId(at.strip, lid), at: Date.now() };
      } else if (at.layer && at.layer !== MAIN) {
        updateTrack(at.strip, (x) => void Object.assign(x, setLayerInst(x, at.layer!, inst)), "Replace layer");
        pendingEditor.current = { strip: at.strip, id: layerInstId(at.strip, at.layer), at: Date.now() };
      } else setInstrument(at.strip, inst);
      return;
    }
    const ara = araFeature(p.features);
    const fx = newPluginEffect({ format: p.format, path: p.path, id: p.id, name: p.name, vendor: p.vendor, version: p.version, ...(ara ? { ara } : {}) });
    // ARA (docs/ara.md): als eerste insert, dan ziet hij de regions van het spoor.
    editInserts(at.strip, (l) => (ara ? [fx, ...l] : at.at === undefined ? [...l, fx] : [...l.slice(0, at.at), fx, ...l.slice(at.at)]).slice(0, MAX_INSERTS));
    // Zijn venster zodra de motor hem geladen heeft (bij het volgende arrangement).
    pendingEditor.current = { strip: at.strip, id: fx.id, at: Date.now() };
  }
  // Een plug-in van anderen opent zijn eigen venster (in het hostproces); lukt dat
  // niet (geen venster, nog niet geladen), dan ons eigen effectvenster.
  /** `auto`: vanzelf na het toevoegen; mislukt het dan, dan geen eigen venster (een klik later opent het echte). */
  /** De workspace zegt: de Mix in een eigen venster (docs/rack.md). Niet in een extra venster. */
  const mixOwnWindow = () => !follower && cleanOpens(layout.opens).mixer === "window";
  /** Het rack openen op dit spoor (de master blijft vast staan; een spoor wordt gekozen, het rack volgt). */
  function openRack(strip: string | null, focus?: string) {
    if (!strip) return;
    if (strip !== "__master" && !rackSt.strip) setSelected(strip);
    setRackSt((r) => ({ ...r, open: true, strip: strip === "__master" || r.strip ? strip : null }));
    setRackFocus(focus ?? null);
  }
  /** `own`: het eigen venster, ook als de workspace inserts in het rack opent (de knop Window in het rack). */
  function openInsert(strip: string, id: string, auto = false, own = false) {
    if (!auto && !own && !follower && cleanOpens(layout.opens).insert === "rack") return openRack(strip, id);
    // Plug-ins van anderen opent het hoofdvenster (de motor); onze eigen effecten opent dit venster zelf.
    if (follower && (id.startsWith("inst:") || insertsOf(strip).find((x) => x.id === id)?.type === "plugin")) return follower.call("openInsert", strip, id);
    if (id.startsWith("inst:")) {
      const tr = tracks.find((t) => t.id === strip);
      // Ook een instrumentlaag (docs/layers.md): "inst:<spoor>:<laag>".
      const l = tr ? layersOf(tr).find((x) => x.instId === id) : undefined;
      if (tr && l?.inst.type === "plugin" && native && enginePlugins()) {
        const title = `${tr.name}: ${l.inst.plugin.name}`;
        const tryOpen = (left: number) => void engine.pluginEditor(id, true, title).catch(() => left > 0 && setTimeout(() => tryOpen(left - 1), 800));
        tryOpen(auto ? 12 : 2);
      }
      return;
    }
    const fx = insertsOf(strip).find((x) => x.id === id);
    if (fx?.type !== "plugin" || !native || !enginePlugins() || missingFx.has(id)) return setOpenFx({ strip, id });
    const where = strip === "__master" ? s.master : (tracks.find((t) => t.id === strip)?.name ?? "");
    // Net toegevoegd of de host start nog: een paar keer opnieuw proberen, dan pas ons eigen venster.
    const tryOpen = (left: number) =>
      void engine.pluginEditor(id, true, `${where}: ${effectName(fx, s.fxNames)}`).catch(() => {
        if (left > 0) setTimeout(() => tryOpen(left - 1), 800);
        else if (!auto) setOpenFx({ strip, id });
      });
    tryOpen(auto ? 12 : 4);
  }
  /** Het menu van een leeg insertvak (ook voor het losse Mix-venster). */
  const addInsertItems = (strip: string): MenuItem[] => [
        // Een instrument vooraan in de keten maakt van een gewoon spoor een instrumentspoor.
        ...(() => {
          const tr = tracks.find((t) => t.id === strip);
          if (!tr || !hasRegions(tr)) return [];
          const cur = instrumentOf(tr, data);
          return [
            { kind: "title" as const, label: s.instrumentWord.toUpperCase() },
            ...SYNTH_PRESETS.map((p) => ({
              label: PRESET_NAMES[p],
              checked: cur?.type === "synth" && cur.preset === p,
              onClick: () => setInstrument(tr.id, { type: "synth", preset: p }),
            })),
            { label: instrumentName(DRUM_KIT), checked: cur?.type === "drums", onClick: () => takeKit(tr.id) },
            ...(native && enginePlugins()
              ? [
                  ...(cur?.type === "plugin" ? [{ label: cur.plugin.name, hint: cur.plugin.format.toUpperCase(), checked: true, onClick: () => openInsert(tr.id, `inst:${tr.id}`) }] : []),
                  { label: `${s.instrumentPlugins}…`, onClick: () => setPluginPick({ mode: "instrument" as const, strip: tr.id }) },
                ]
              : []),
            { kind: "sep" as const },
          ];
        })(),
        { kind: "title", label: s.fxAdd.toUpperCase() },
        ...(["eq", "comp", "multiband", "reverb", "delay", "limiter", "chorus", "flanger", "phaser", "tremolo", "autofilter", "saturate", "amp"] as EffectType[]).map((t) => ({
          label: s.fxNames[t],
          onClick: () => {
            const fx = newEffect(t);
            editInserts(strip, (l) => [...l, fx].slice(0, MAX_INSERTS));
            setOpenFx({ strip, id: fx.id });
          },
        })),
        { kind: "sep" },
        { kind: "title", label: VOICE.voiceTitle },
        ...(["deesser", "gate", "denoise", "tune"] as EffectType[]).map((t) => ({
          label: s.fxNames[t],
          onClick: () => {
            const fx = newEffect(t);
            editInserts(strip, (l) => [...l, fx].slice(0, MAX_INSERTS));
            setOpenFx({ strip, id: fx.id });
          },
        })),
        // Eén klik: gate, EQ, de-esser, compressor en limiter achter wat er al zit.
        { label: VOICE.chain, onClick: () => editInserts(strip, (l) => withVoiceChain(l).slice(0, MAX_INSERTS)) },
        ...pluginMenu(strip),
        // Hardware-insert (docs/hwinsert.md): een apparaat buiten de computer, alleen in de app.
        ...(native
          ? [{
              label: s.fxNames.hwinsert,
              onClick: () => {
                const fx = newEffect("hwinsert");
                editInserts(strip, (l) => [...l, fx].slice(0, MAX_INSERTS));
                setOpenFx({ strip, id: fx.id });
              },
            }]
          : []),
        // Chains (docs/rack.md): een hele keten laden of de keten bewaren.
        { kind: "sep" },
        ...chainItems(chainHost, strip),
  ];
  // Chains (docs/rack.md, chainActions.ts): de keten van een spoor bewaren, laden, als bestand.
  const chainHost: ChainHost = {
    track: (strip) =>
      strip === "__master" ? ({ id: "__master", name: s.master, channel: 0, armed: false, inserts: dataRef.current.mix?.masterInserts ?? [] } as TrackSpec) : (tracksOf(dataRef.current).find((t) => t.id === strip) ?? null),
    tracks: () => tracksOf(dataRef.current),
    isInstrument: (strip) => {
      const tr = tracksOf(dataRef.current).find((t) => t.id === strip);
      return !!tr && !!instrumentOf(tr, dataRef.current);
    },
    freshStates: async (strip) => {
      const out: Record<string, string> = {};
      if (!native || !enginePlugins()) return out;
      for (const e of insertsOf(strip)) {
        if (e.type !== "plugin") continue;
        const st = await engine.pluginState(e.id).catch(() => null);
        if (st) out[e.id] = st;
      }
      return out;
    },
    put: (strip, next, label) =>
      strip === "__master"
        ? update((d) => void (d.mix = { ...(d.mix ?? {}), masterInserts: next.inserts ?? [] }), label)
        : update((d) => void (d.tracks = tracksOf(d).map((t) => (t.id === strip ? next : t))), label),
    notice: setNotice,
    maxInserts: MAX_INSERTS,
  };
  /**
   * A/B van een insert (abCompare.ts). Bij een plug-in eerst zijn toestand van nu uit de motor,
   * daarna zet de undo-synchronisatie hieronder de andere stand in de plug-in.
   */
  async function abInsert(strip: string, id: string, op: AbOp) {
    const fx = insertsOf(strip).find((x) => x.id === id);
    if (!fx) return;
    const fresh = fx.type === "plugin" && native && enginePlugins() ? await engine.pluginState(id).catch(() => null) : null;
    if (fresh) pluginSynced.current.set(id, fresh);
    editInserts(strip, (l) =>
      l.map((x) => {
        if (x.id !== id) return x;
        const cur = fresh ? { ...x, state: fresh } : x;
        return abApply(cur, op);
      }),
    );
  }
  /** A/B van een instrument-plug-in (alleen zijn toestand), zoals `abInsert`. */
  async function abInstrumentOf(trackId: string, op: AbOp) {
    const id = `inst:${trackId}`;
    const fresh = native && enginePlugins() ? await engine.pluginState(id).catch(() => null) : null;
    if (fresh) pluginSynced.current.set(id, fresh);
    updateTrack(trackId, (x) => {
      if (x.instrument?.type !== "plugin") return;
      x.instrument = abInstrument(fresh ? { ...x.instrument, state: fresh } : x.instrument, op);
    }, op === "copy" ? "Copy A/B" : "A/B instrument");
  }
  /** Het menu van een effect in een insertvak. */
  const insertItems = (strip: string, id: string): MenuItem[] => {
    const fx = insertsOf(strip).find((x) => x.id === id);
    return [
      { kind: "title", label: s.fxMenu },
      { label: s.fxOpen, onClick: () => openInsert(strip, id, false, true) },
      { label: s.appMenu.short.rack, hint: hot.label("rack") || undefined, onClick: () => openRack(strip, id) },
      { label: s.fxBypassAction, checked: !!fx?.bypass, onClick: () => editInserts(strip, (l) => l.map((x) => (x.id === id ? { ...x, bypass: !x.bypass } : x))) },
      { kind: "sep" },
      ...(fx
        ? ([
            { label: AB.switchTo(abSide(fx) === "a" ? "B" : "A"), hint: abSide(fx).toUpperCase(), onClick: () => void abInsert(strip, id, "switch") },
            { label: abSide(fx) === "a" ? AB.copyAB : AB.copyBA, onClick: () => void abInsert(strip, id, "copy") },
            { kind: "sep" },
          ] as MenuItem[])
        : []),
      ...(fx?.plugin && missingFx.has(id) ? replaceItems(strip, id, fx) : []),
      { label: s.fxRemove, onClick: () => editInserts(strip, (l) => l.filter((x) => x.id !== id)) },
    ];
  };
  /** Een ontbrekende plug-in vervangen (docs/rack.md): dezelfde in een ander formaat, een van dezelfde soort, of ons eigen effect. */
  function replaceItems(strip: string, id: string, fx: Effect): MenuItem[] {
    const ref = fx.plugin!;
    const rep = replacements(ref, plugins.lib?.plugins ?? pluginLibrary()?.plugins ?? []);
    const put = (make: () => Effect) => editInserts(strip, (l) => l.map((x) => (x.id === id ? make() : x)));
    const plug = (p: PluginInfo): MenuItem => ({
      label: p.name,
      hint: p.format.toUpperCase(),
      onClick: () => put(() => newPluginEffect({ format: p.format, path: p.path, id: p.id, name: p.name, vendor: p.vendor, version: p.version })),
    });
    const rows: MenuItem[] = [...rep.otherFormat.map(plug), ...rep.similar.map(plug)];
    const own = rep.own;
    if (own && own !== "plugin" && own !== "hwinsert") rows.push({ label: MISSING.ownName(s.fxNames[own]), onClick: () => put(() => newEffect(own)) });
    return rows.length ? [{ kind: "title", label: MISSING.replaceTitle }, ...rows, { kind: "sep" }] : [];
  }
  const insertProps = (strip: string) => {
    // Bevroren: de inserts staan vast (zoals in Logic); een klik biedt Unfreeze aan.
    const ftr = tracks.find((t) => t.id === strip);
    const frozen = !!ftr && freezeState(ftr) === "frozen";
    const frozenMenu = (e: React.MouseEvent) => ctx.open(e, [{ kind: "title", label: OFFLINE.frozen.toUpperCase() }, ...freezeItems(ftr!)]);
    return {
      inserts: insertsOf(strip),
      missingFx,
      onAddInsert: (e: React.MouseEvent) => (frozen ? frozenMenu(e) : ctx.open(e, addInsertItems(strip))),
      onOpenInsert: (id: string, e?: React.MouseEvent) => (frozen ? e && frozenMenu(e) : openInsert(strip, id)),
      onInsertMenu: (id: string, e: React.MouseEvent) => (frozen ? frozenMenu(e) : ctx.open(e, insertItems(strip, id))),
    };
  };

  // Het rack (docs/rack.md): welk spoor het toont, en de vensters van zijn plug-ins naast elkaar in de host.
  const rackId = follower ? null : rackStrip(rackSt, selected, (id) => id === "__master" || tracks.some((t) => t.id === id && !isBox(t)));
  const rackName = rackId === "__master" ? s.master : (tracks.find((t) => t.id === rackId)?.name ?? "");
  const rackPlugins = (() => {
    if (!rackId || !native || !enginePlugins() || !pluginStatus) return [];
    const ok = (id: string) => pluginStatus.plugins.some((p) => p.id === id && p.name && !p.error);
    const tr = tracks.find((t) => t.id === rackId);
    const inst = tr?.instrument?.type === "plugin" && ok(`inst:${tr.id}`) ? [{ id: `inst:${tr.id}`, title: `${rackName}: ${tr.instrument.plugin.name}` }] : [];
    return [...inst, ...insertsOf(rackId).filter((e) => e.type === "plugin" && !e.bypass && ok(e.id)).map((e) => ({ id: e.id, title: `${rackName}: ${effectName(e, s.fxNames)}` }))];
  })();
  usePluginRack(!!rackId, rackPlugins, !!rackSt.vertical, (id) => void fetchPluginState(id));

  function setMix(part: "click" | "chords", fn: (x: { volumeDb?: number; pan?: number }) => void) {
    update((d) => {
      d.mix = { ...(d.mix ?? {}) };
      const x = { ...(d.mix[part] ?? {}) };
      fn(x);
      d.mix[part] = x;
    });
  }

  /** De meter van een spoor: de ingang als hij scherpstaat of je meeluistert, anders wat hij afspeelt. */
  /**
   * De meter van een spoor: wat er binnenkomt als hij scherp staat of je
   * meeluistert, anders wat hij afspeelt. Een stereospoor heeft twee balken (L, R).
   */
  /** De meter van de master: motor, mengpaneel, of (extra venster in de browser) het hoofdvenster. */
  const masterSources = (): (AnalyserNode | null)[] =>
    follower ? (hasEngine() ? engineMasterSources() : remoteSources("__master", 2)) : native ? engineMasterSources() : (mixerNow()?.masterMeters ?? [null, null]);
  /** Geen meter (een VCA heeft geen geluid). */
  const noMeter = (): (AnalyserNode | null)[] => [];
  const trackMeter = (tr: TrackSpec) => (): (AnalyserNode | null)[] => {
    const ch = tr.channel;
    const st = !!tr.stereo;
    // Ingang zien: bij meeluisteren, of scherp en niet aan het afspelen (of juist aan het
    // opnemen). Speelt een scherp spoor gewoon af, dan zie je wat er klinkt, zoals in Pro Tools.
    const showInput = monitoring.has(tr.id) || (tr.armed && (!playing || recording));
    if (follower) {
      // Een extra venster: in de app leest het zelf de status van de motor, in de browser komen de meters van het hoofdvenster.
      const two = st || playsKit(tr, data) || tr.kind === "group";
      if (!hasEngine()) return remoteSources(tr.id, two ? 2 : 1);
      if ((tr.kind ?? "audio") === "audio" && showInput && !instrumentOf(tr, data)) return st ? [enginePeakSource(ch), enginePeakSource(ch + 1)] : [enginePeakSource(ch)];
      return engineTrackSources(tr.id, two);
    }
    if ((tr.kind ?? "audio") === "audio" && showInput && !instrumentOf(tr, data)) {
      if (native && engineInputs) return st ? [enginePeakSource(ch), enginePeakSource(ch + 1)] : [enginePeakSource(ch)];
      if (rec.open) return st ? [rec.analyserFor(ch), rec.analyserFor(ch + 1)] : [rec.analyserFor(ch)];
    }
    if (native) return engineTrackSources(tr.id, st || playsKit(tr, data) || tr.kind === "group");
    return [mixerNow()?.meter(tr.id) ?? null];
  };

  /** Met een instrument: van welke MIDI-ingang het spoor speelt (rechtsklik op ● of I). */
  const midiInItems = (tr: TrackSpec): MenuItem[] =>
    native && instrumentOf(tr, data)
      ? [
          { kind: "sep" },
          { kind: "title", label: MIDI_IN.input },
          { label: MIDI_IN.all, checked: !tr.midiIn, onClick: () => updateTrack(tr.id, (x) => void delete x.midiIn) },
          ...midiPorts.map((p) => ({ label: p.name, checked: tr.midiIn === p.name, onClick: () => updateTrack(tr.id, (x) => void (x.midiIn = p.name)) })),
          ...(tr.midiIn && !midiPorts.some((p) => p.name === tr.midiIn) ? [{ label: tr.midiIn, checked: true, disabled: true, onClick: () => {} }] : []),
        ]
      : [];
  const recButtons = (tr: TrackSpec, p: Partial<Record<TrackPart, boolean>> = ALL_PARTS) => (
    <>
      {p.rec && <button
        className={`b rec ${tr.armed ? (recording ? "on" : "on blink") : ""} ${tr.recSafe ? "safe" : ""}`}
        {...(tr.id === selected ? hot.hk("armTrack") : {})}
        title={tr.recSafe ? s.recSafeOn : `${s.recArm}. ${s.rightClickHint}`}
        disabled={recording || tr.recSafe}
        onClick={(e) => { e.stopPropagation(); updateTrack(tr.id, (x) => void (x.armed = !x.armed)); }}
        onContextMenu={(e) => { e.stopPropagation(); ctx.open(e, [
          { label: s.recArm, checked: tr.armed, disabled: recording || tr.recSafe, onClick: () => updateTrack(tr.id, (x) => void (x.armed = !x.armed)) },
          { label: s.recSafe, checked: !!tr.recSafe, onClick: () => updateTrack(tr.id, (x) => { if (x.recSafe) delete x.recSafe; else { x.recSafe = true; x.armed = false; } }) },
          { kind: "sep" },
          { label: s.armAll, disabled: recording, onClick: () => update((d) => { for (const t of tracksOf(d)) if (!t.recSafe && !playsKit(t, d)) t.armed = true; }) },
          { label: s.disarmAll, disabled: recording, onClick: () => update((d) => { for (const t of tracksOf(d)) t.armed = false; }) },
          ...midiInItems(tr),
        ]); }}
      >●</button>}
      {p.monitor && <button
        className={`b inp ${monitoring.has(tr.id) ? "on" : ""}`}
        title={lat !== null ? `${s.inputMonitor}. ${s.monitorLag(Math.round(lat))}` : s.inputMonitor}
        onClick={(e) => { e.stopPropagation(); toggleMonitor(tr.id); }}
        onContextMenu={(e) => { e.stopPropagation(); ctx.open(e, [
          { label: s.inputMonitor, checked: monitoring.has(tr.id), onClick: () => toggleMonitor(tr.id) },
          { label: s.monitorOnly, onClick: () => setMonitoring(new Set([tr.id])) },
          { label: s.monitorNone, disabled: !monitoring.size, onClick: () => setMonitoring(new Set()) },
          ...midiInItems(tr),
        ]); }}
      >I</button>}
    </>
  );
  /** Ø: de fase van het spoor omdraaien (twee microfoons op één bron, een bas DI plus versterker). */
  const phaseButton = (tr: TrackSpec) => (
    <button
      className={`b phase ${tr.phase ? "on" : ""}`}
      title={s.phaseHint}
      onClick={(e) => { e.stopPropagation(); updateTrack(tr.id, (x) => void (x.phase ? delete x.phase : (x.phase = true))); }}
    >Ø</button>
  );
  const anySoloNow = Object.values(solo).some(Boolean);
  const soloMute = (id: string, p: Partial<Record<TrackPart, boolean>> = ALL_PARTS) => (
    <>
      {p.solo && <button
        className={`b solo ${solo[id] ? "on" : ""} ${data.soloSafe?.includes(id) ? "safe" : ""}`}
        {...(id === selected ? hot.hk("soloTrack") : {})}
        title={data.soloSafe?.includes(id) ? s.soloSafeOn : `Solo. ${s.rightClickHint}`}
        onClick={() => setSolo((m) => ({ ...m, [id]: !m[id] }))}
        onContextMenu={(e) => { e.stopPropagation(); ctx.open(e, [
          { label: "Solo", checked: !!solo[id], onClick: () => setSolo((m) => ({ ...m, [id]: !m[id] })) },
          { label: s.soloExclusive, onClick: () => setSolo({ [id]: true }) },
          { label: s.soloClear, disabled: !anySoloNow, onClick: () => setSolo({}) },
          { kind: "sep" },
          { label: s.soloSafe, checked: !!data.soloSafe?.includes(id), hint: s.soloSafeHint, onClick: () => update((d) => {
            const list = new Set(d.soloSafe ?? []);
            if (list.has(id)) list.delete(id); else list.add(id);
            d.soloSafe = [...list];
          }) },
        ]); }}
      >S</button>}
      {!p.mute ? null : id === "__click" ? (
        <button className={`b mute ${click ? "" : "on"}`} onClick={() => setClick((c) => !c)}>M</button>
      ) : (
        <button
          className={`b mute ${mute[id] ? "on" : ""}`}
          {...(id === selected ? hot.hk("muteTrack") : {})}
          onClick={() => setMute((m) => ({ ...m, [id]: !m[id] }))}
          onContextMenu={(e) => { e.stopPropagation(); ctx.open(e, [
            { label: s.mute, checked: !!mute[id], onClick: () => setMute((m) => ({ ...m, [id]: !m[id] })) },
            { label: s.muteOthers, onClick: () => setMute(Object.fromEntries([...tracks.map((t) => t.id)].filter((x) => x !== id).map((x) => [x, true]))) },
            { label: s.unmuteAll, onClick: () => setMute({}) },
          ]); }}
        >M</button>
      )}
    </>
  );
  const inputSelect = (tr: TrackSpec, cls = "slot inp num") => (
    <Select
      className={cls}
      title={s.inputPick}
      searchable={inputCount > SEARCH_FROM}
      disabled={recording}
      value={`${tr.channel}${tr.stereo ? "s" : ""}`}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const v = e.target.value;
        updateTrack(tr.id, (x) => {
          x.channel = parseInt(v, 10);
          x.stereo = v.endsWith("s");
        });
      }}
    >
      {inputOptions}
    </Select>
  );

  // ---------------------------------------------------------------- sends
  const sendViews = (tr: TrackSpec): SendView[] =>
    (tr.sends ?? [])
      .filter((x) => tracks.some((t) => t.id === x.to) || cueChannel(x.to) !== null)
      .map((x) => {
        const ch = cueChannel(x.to);
        const name = ch !== null ? outLabel(ch, outNames) : tracks.find((t) => t.id === x.to)!.name;
        return { id: x.id, to: x.to, name, color: ch !== null ? CUE_COLOR : colorOfTrack(x.to), db: x.db ?? 0, pan: x.pan ?? 0, pre: x.pre, off: x.off };
      });
  /** Waar een spoor naartoe mag sturen: alles behalve zichzelf en wat een kring maakt, en de uitgangsparen (cue). */
  const sendTargets = (id: string) => {
    const ok = sendTargetSet(data, id);
    return [...tracks.filter((t) => ok.has(t.id)).map((t) => ({ id: t.id, name: t.name })), ...cuePairs.map((ch) => ({ id: cueTo(ch), name: outLabel(ch, outNames) }))];
  };
  const sendOk = (id: string, to: string) => cueChannel(to) !== null || canSend(data, id, to);
  /** Een handeling op de sends van een spoor (ook vanuit het losse Mix-venster). */
  function runSendOp(id: string, op: SendOp) {
    if ("add" in op) {
      if (!sendOk(id, op.add)) return;
      // Een cue-send begint pre fader op 0 dB: de koptelefoonmix los van de fader.
      const cue = cueChannel(op.add) !== null;
      updateTrack(id, (x) => void (x.sends = [...(x.sends ?? []), { id: crypto.randomUUID(), to: op.add, ...(x.pan ? { pan: x.pan } : {}), ...(cue ? { pre: true } : {}) }].slice(0, MAX_SENDS)));
    } else if ("aux" in op) {
      // Met meer sporen gekozen sturen ze allemaal naar dezelfde nieuwe aux.
      const from = chosen.has(id) ? tracks.filter((t) => chosen.has(t.id)).map((t) => t.id) : [id];
      const base = SENDS.auxName[op.aux];
      let name = base;
      for (let n = 2; tracks.some((t) => t.name === name); n++) name = `${base} ${n}`;
      const aux = crypto.randomUUID();
      update((d) => void (d.tracks = withNewAux(tracksOf(d), from, op.aux, { aux, effect: crypto.randomUUID(), send: () => crypto.randomUUID() }, name)));
    } else if ("set" in op) {
      if (op.patch.to && !sendOk(id, op.patch.to)) return;
      updateTrack(id, (x) => void (x.sends = (x.sends ?? []).map((v) => {
        if (v.id !== op.set) return v;
        const n: Send = { ...v, ...op.patch };
        if (!n.pre) delete n.pre;
        if (!n.off) delete n.off;
        return n;
      })));
    } else if ("remove" in op) {
      updateTrack(id, (x) => {
        x.sends = (x.sends ?? []).filter((v) => v.id !== op.remove);
        if (!x.sends.length) delete x.sends;
        if (x.automation?.[sendKey(op.remove)]) {
          const a = { ...x.automation };
          delete a[sendKey(op.remove)];
          x.automation = Object.keys(a).length ? a : undefined;
        }
      });
    } else if ("auto" in op) {
      setAutoLanes((m) => ({ ...m, [id]: sendKey(op.auto) }));
    }
  }
  /** Het menu van een strook (rechtsklik op het naambordje): freeze en bounce in place. */
  const stripMenuItems = (id: string): MenuItem[] => {
    const tr = tracks.find((t) => t.id === id);
    const outs = outputItems(id);
    return tr ? [{ kind: "title", label: tr.name.toUpperCase() }, pinItem(tr.id), ...renameItem(tr.id), ...(tr.kind === "group" ? [] : [{ kind: "sep" } as MenuItem, ...freezeItems(tr), ...chordItems(tr.id)]), ...(outs.length ? [{ kind: "sep" } as MenuItem, ...outs] : []), { kind: "sep" }, ...stripPresetItems(tr.id)] : [];
  };
  /** Strook-presets (stripPreset.ts, docs/strippresets.md): bewaren, op dit spoor (of alle gekozen) zetten, weggooien. */
  function stripPresetItems(id: string): MenuItem[] {
    const list = stripPresets();
    const ids = chosen.has(id) ? [...chosen] : [id];
    return [
      { kind: "title", label: SP.title },
      { label: SP.save, onClick: () => void saveStripOf(id) },
      ...list.map((p) => ({ label: p.name, onClick: () => applyStripTo(ids, p.strip, p.name) })),
      ...(list.length ? [{ label: SP.remove, onClick: () => removeStripPreset() }] : []),
    ];
  }
  async function saveStripOf(id: string) {
    const tr = tracksOf(dataRef.current).find((t) => t.id === id);
    if (!tr) return;
    const name = await askText(SP.saveAsk, { value: tr.name });
    if (!name?.trim()) return;
    const p = saveStripPreset(name, stripFrom(tr, tracksOf(dataRef.current)));
    setNotice(p ? SP.saved(p.name) : SP.tooBig);
  }
  function applyStripTo(ids: string[], strip: import("@/lib/stripPreset").StripData, name: string) {
    update((d) => {
      const all = tracksOf(d);
      d.tracks = all.map((t) => (ids.includes(t.id) ? applyStrip(t, strip, all, () => crypto.randomUUID()) : t));
    }, `${SP.apply}: ${name}`);
  }
  /** Waar de muis het laatst drukte: daar opent het tweede menu (weggooien) na een klik in het eerste. */
  const lastPress = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const down = (e: PointerEvent) => void (lastPress.current = { x: e.clientX, y: e.clientY });
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, []);
  function removeStripPreset() {
    const at = { ...lastPress.current, type: "click", timeStamp: performance.now(), currentTarget: null, preventDefault() {}, stopPropagation() {} };
    const items: MenuItem[] = [{ kind: "title", label: SP.title }, ...stripPresets().map((p) => ({
      label: p.name,
      onClick: () => void askConfirm(SP.removeAsk(p.name), { ok: SP.removeOk, danger: true }).then((yes) => yes && deleteStripPreset(p.id)),
    }))];
    setTimeout(() => ctx.open(at as unknown as React.MouseEvent, items), 0);
  }
  const instrumentClickRef = useRef((tr: TrackSpec) => instrumentClick(tr));
  useEffect(() => {
    instrumentClickRef.current = (tr) => instrumentClick(tr);
  });
  const sendProps = (tr: TrackSpec): Partial<StripSpec> => ({
    frozen: freezeState(tr) ?? undefined,
    onMenu: (e: React.MouseEvent) => ctx.open(e, stripMenuItems(tr.id)),
    sends: sendViews(tr),
    aux: isAux(data, tr),
    onAddSend: (e) => ctx.open(e, addSendMenu(sendTargets(tr.id), (op) => runSendOp(tr.id, op))),
    onSendMenu: (sid, e) => {
      const x = sendViews(tr).find((v) => v.id === sid);
      if (x) ctx.open(e, sendMenu(x, sendTargets(tr.id), (op) => runSendOp(tr.id, op), true));
    },
    onSendDb: (sid, db) => runSendOp(tr.id, { set: sid, patch: { db } }),
    onSendPan: (sid, pan) => runSendOp(tr.id, { set: sid, patch: { pan } }),
  });

  // Automation-modus per spoor en de master (Read, Touch, Latch, Write).
  const autoModeOf = (owner: string): AutoMode => (owner === "__master" ? data.mix?.masterAutoMode : tracks.find((t) => t.id === owner)?.autoMode) ?? "read";
  function setAutoMode(owner: string, mode: AutoMode) {
    if (owner === "__master") {
      update((d) => {
        const mix: NonNullable<SongData["mix"]> = { ...(d.mix ?? {}), masterAutoMode: mode };
        if (mode === "read") delete mix.masterAutoMode;
        d.mix = mix;
      });
    } else updateTrack(owner, (x) => void (mode === "read" ? delete x.autoMode : (x.autoMode = mode)));
  }
  const autoModeMenu = (owner: string): MenuItem => autoModeItem(autoModeOf(owner), (m) => setAutoMode(owner, m));
  const autoModeProps = (owner: string): Partial<StripSpec> => ({ auto: owner, autoMode: autoModeOf(owner), onAutoMode: (e) => ctx.open(e, [autoModeMenu(owner)]) });

  /** Verborgen sporen staan ook niet in de mixer. */
  const hiddenIds = new Set(tracks.filter((t) => isHiddenTrack(t)).map((t) => t.id));
  // De stroken van de mixer worden pas gebouwd als iemand ze vraagt, en dan één keer per render (stripsNow):
  // bij 150 sporen kostte het bouwen in elke render van Edit ruim de helft van de tijd (5-12-2026).
  // Eén strook per spoor, bewaard zolang de stand van de banen (`laneGen`) en de keuze van dat spoor gelijk blijven: een
  // ander spoor kiezen bouwt zo twee stroken opnieuw in plaats van 150 (5-12-2026). Wat een strook doet met de keuze
  // van nu gaat via `laneFwd` (altijd de nieuwste functies).
  const stripCache = useRef(new Map<string, { g: unknown; c: boolean; s: boolean; i: number; v: StripSpec }>());
  const laneKey = useRef<unknown>(null);
  function stripCached(id: string, i: number, build: () => StripSpec): StripSpec {
    const c = chosen.has(id), sl = selected === id, g = laneKey.current;
    const hit = stripCache.current.get(id);
    if (hit && hit.g === g && hit.c === c && hit.s === sl && hit.i === i) return hit.v;
    const v = build();
    stripCache.current.set(id, { g, c, s: sl, i, v });
    return v;
  }
  const buildStrips = (): StripSpec[] => [
    {
      id: "__click", name: s.clickTrack, color: data.mix?.click?.color ?? "#8c8c8c", output: s.master,
      db: data.mix?.click?.volumeDb ?? 0, pan: data.mix?.click?.pan ?? 0,
      onDb: (db) => setMix("click", (x) => void (x.volumeDb = db)),
      onPan: (pan) => setMix("click", (x) => void (x.pan = pan)),
      meter: () => [mixerNow()?.meter("__click") ?? null],
      buttons: <div className="row">{soloMute("__click")}</div>,
    },
    ...mixOrder.filter(({ tr }) => !hiddenIds.has(tr.id)).map(({ tr, i }): StripSpec => stripCached(tr.id, i, () => isVca(tr) ? ({
      // Een VCA (docs/vca.md): naam, fader, S en M. Geen geluid, dus geen meter, pan, inserts, sends of uitgang.
      id: tr.id, name: tr.name, color: tr.color ?? VCA_BLUE, output: tracks.find((v) => v.id === vcaChain(tracks, tr)[0])?.name ?? VCA.word,
      db: tr.volumeDb ?? 0, pan: null,
      onDb: (db) => updateTrack(tr.id, (x) => void (x.volumeDb = db)),
      meter: noMeter,
      ...autoModeProps(tr.id),
      onRename: (name) => updateTrack(tr.id, (x) => void (x.name = name)),
      selected: chosen.has(tr.id),
      pinned: pinnedMix({ tr }),
      onSelect: (e) => laneFwd.selectTrack(tr.id, e),
      movable: true,
      buttons: <div className="row">{soloMute(tr.id)}</div>,
    }) : ({
      id: tr.id, name: tr.name, color: trackColor(tr.color, i, pal), output: outputName(tr),
      ...(outputItems(tr.id).length ? { onOutput: (e: React.MouseEvent) => ctx.open(e, outputItems(tr.id)) } : {}),
      db: tr.volumeDb ?? 0, pan: tr.pan ?? 0,
      onDb: (db) => updateTrack(tr.id, (x) => void (x.volumeDb = db)),
      onPan: (pan) => updateTrack(tr.id, (x) => void (x.pan = pan)),
      meter: trackMeter(tr),
      ...insertProps(tr.id),
      ...sendProps(tr),
      ...autoModeProps(tr.id),
      onRename: (name) => updateTrack(tr.id, (x) => void (x.name = name)),
      selected: chosen.has(tr.id),
      pinned: pinnedMix({ tr }),
      onSelect: (e) => laneFwd.selectTrack(tr.id, e),
      movable: true,
      // Een instrumentspoor: het instrument bovenaan de strook (het eerste in de signaalweg), de ingang is MIDI.
      input: isAux(data, tr) ? <span className="slot">{SENDS.aux}</span> : (tr.kind ?? "audio") === "audio" ? (instrumentOf(tr, data) ? <span className="slot">MIDI</span> : inputSelect(tr)) : undefined,
      ...(instrumentOf(tr, data) && (tr.kind ?? "audio") === "audio" ? {
        instrument: { name: instrumentName(instrumentOf(tr, data) ?? undefined), auto: !tr.instrument, ...(layered(tr) ? { layers: layersOf(tr).length } : {}) },
        onInstrument: (e: React.MouseEvent) => instrumentClick(tr, e),
        onInstrumentMenu: (e: React.MouseEvent) => { e.preventDefault(); openInstrumentMenu(e, tr); },
      } : {}),
      buttons: (
        <>
          {(tr.kind ?? "audio") === "audio" && !isAux(data, tr) && !playsKit(tr, data) && <div className="row">{recButtons(tr)}</div>}
          <div className="row">{soloMute(tr.id)}{phaseButton(tr)}</div>
        </>
      ),
    }))),
    {
      id: "__master", name: s.master, color: "#e4e4e4", output: s.out, master: true,
      db: data.mix?.masterDb ?? 0, pan: null,
      onDb: (db) => update((d) => void (d.mix = { ...(d.mix ?? {}), masterDb: db })),
      meter: masterSources,
      ...insertProps("__master"),
      ...autoModeProps("__master"),
    },
  ];

  /**
   * De master in de ruimte boven de spoorkoppen (zo hoog als de linialen samen),
   * onderaan vastgezet boven het eerste spoor. Laag: één rij met de balk voor volume
   * en meter; hoger: een staande fader met de meter erin, en de inserts als die aan staan.
   */
  // ---------------------------------------------------------------- automation
  // Per spoor een baan eronder met de lijn van één parameter; bij de master de
  // lijn in zijn eigen baan. Welke baan open staat hoort bij de studiostand, de
  // punten bij het project (en dus bij Ctrl+Z).
  const AUTO_H = 64;
  const autoOwner = (owner: string) => {
    if (owner === "__master") return { inserts: data.mix?.masterInserts ?? [], lanes: lanesNow("__master"), pan: false, db: data.mix?.masterDb ?? 0, panV: 0, sends: [] as Send[], inst: null as string | null };
    const tr = tracks.find((t) => t.id === owner);
    // Een instrument-plug-in: zijn parameters zijn lijnen `fx:inst:<id>` (app 0.191.0), in de motor heet hij "inst:<spoor>".
    const inst = tr?.instrument?.type === "plugin" ? `inst:${owner}` : null;
    return { inst, inserts: tr?.inserts ?? [], lanes: lanesNow(owner), pan: !isVca(tr), db: tr?.volumeDb ?? 0, panV: tr?.pan ?? 0, sends: (tr?.sends ?? []).filter((x) => tracks.some((t) => t.id === x.to) || cueChannel(x.to) !== null) };
  };
  const autoLabel = (owner: string, key: string): string => {
    if (key === "volume") return s.autoVolume;
    if (key === "pan") return s.autoPan;
    if (key.startsWith("send:")) {
      const x = autoOwner(owner).sends.find((v) => sendKey(v.id) === key);
      const ch = x ? cueChannel(x.to) : null;
      return SENDS.autoLabel(ch !== null ? outLabel(ch, outNames) : (tracks.find((t) => t.id === x?.to)?.name ?? ""));
    }
    const fx = parseFx(key);
    const own = autoOwner(owner);
    if (fx && fx.id === INST_FX && own.inst) {
      const tr = tracks.find((t) => t.id === owner);
      const name = pluginParamsOf(own.inst)?.find((p) => String(p.id) === fx.param)?.name ?? `Param ${fx.param}`;
      return `${tr?.instrument?.type === "plugin" ? tr.instrument.plugin.name : "Instrument"}: ${name}`;
    }
    const list = own.inserts;
    const e = fx && list.find((x) => x.id === fx.id);
    if (!fx || !e) return key;
    if (e.type === "plugin" && isPluginParam(fx.param)) {
      const name = pluginParamsOf(e.id)?.find((p) => String(p.id) === fx.param)?.name ?? `Param ${fx.param}`;
      return `${e.plugin?.name ?? effectName(e, s.fxNames)}: ${name}`;
    }
    const same = list.filter((x) => x.type === e.type);
    return `${effectName(e, s.fxNames)}${same.length > 1 ? ` ${same.indexOf(e) + 1}` : ""}: ${s.fxParams[fx.param] ?? fx.param}`;
  };
  const autoFormat = (key: string, unit: string, step: number, v: number) => {
    if (key === "volume" || key.startsWith("send:")) return `${formatDb(v)} dB`;
    if (key === "pan") return formatPan(v);
    if (unit === "%") return `${Math.round(v * 100)}%`;
    const dec = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
    return `${v.toFixed(dec)}${["dB", "Hz", "ms", "s"].includes(unit) ? " " : ""}${unit}`;
  };
  /** De lijn van een parameter wijzigen; zonder punten gaat hij weg (dan geldt de knop weer). */
  function editAutomation(owner: string, key: string, points: AutoPoint[]) {
    const put = (lanes: Automation | undefined): Automation | undefined => {
      const n = { ...(lanes ?? {}) };
      if (points.length) n[key] = points;
      else delete n[key];
      return Object.keys(n).length ? n : undefined;
    };
    update((d) => {
      if (owner === "__master") {
        const mix = { ...(d.mix ?? {}), masterAutomation: put(d.mix?.masterAutomation) };
        if (!mix.masterAutomation) delete mix.masterAutomation;
        d.mix = mix;
        return;
      }
      d.tracks = tracksOf(d).map((t) => {
        if (t.id !== owner) return t;
        const c = { ...t, automation: put(t.automation) };
        if (!c.automation) delete c.automation;
        return c;
      });
    });
  }
  /** Welke lijn een baan toont: de gekozen, als die (nog) bestaat, anders volume. */
  const autoKeyOf = (owner: string) => {
    const want = autoLanes[owner];
    const o = autoOwner(owner);
    return paramsOf(o.inserts, o.pan, o.sends, o.lanes, o.inst).some((p) => p.key === want) ? want : "volume";
  };
  function toggleAuto(owner: string, show?: boolean) {
    setAutoLanes((m) => {
      const n = { ...m };
      const on = show ?? !n[owner];
      if (!on) delete n[owner];
      else if (!n[owner]) {
        // De eerste lijn met punten, anders volume.
        const lanes = autoOwner(owner).lanes ?? {};
        n[owner] = Object.keys(lanes).find((k) => isActive(lanes[k])) ?? "volume";
      }
      return n;
    });
  }
  /** Alle automationbanen dicht, of (niets open) bij elk zichtbaar spoor open. */
  function toggleAllAuto() {
    if (autoShown) return setAutoLanes({});
    for (const tr of tracks) if (!isHiddenTrack(tr)) toggleAuto(tr.id, true);
  }
  /** Aan: op elk spoor de lijn van de laatst aangeraakte knop. Uit: de banen van daarvoor terug. */
  function toggleAutoFocus() {
    setAutoFocusSt(autoFocusSt ? null : { focus: lastFocus.current ?? { kind: "volume" } });
  }
  const autoOwnerRef = useRef(autoOwner);
  autoOwnerRef.current = autoOwner;
  useEffect(
    () =>
      onTouched((id) => {
        const [owner, key] = splitId(id);
        const f = focusOf(key, autoOwnerRef.current(owner));
        if (!f) return;
        lastFocus.current = f;
        setAutoFocusSt((st) => (st && !sameFocus(st.focus, f) ? { ...st, focus: f } : st));
      }),
    [],
  );
  const autoChoices = (owner: string): MenuItem[] => {
    const o = autoOwner(owner);
    const cur = autoLanes[owner] ? autoKeyOf(owner) : null;
    return paramsOf(o.inserts, o.pan, o.sends, o.lanes, o.inst).map((p) => ({
      label: `${autoLabel(owner, p.key)}${isActive(o.lanes?.[p.key]) ? " •" : ""}`,
      checked: cur === p.key,
      onClick: () => setAutoLanes((m) => ({ ...m, [owner]: p.key })),
    }));
  };
  /** De onderdelen van de DAW-koppen (HeadParts.tsx): icoon, uitgang, weergave, automation, freeze, FX, en volume en pan als waarde. */
  const headExtras = (tr: TrackSpec): Partial<HeadSlots> => {
    const box = isBox(tr), quiet = isFolder(tr) || isVca(tr);
    const inst = instrumentOf(tr, data);
    const icon = <TrackIcon kind={box ? "group" : playsKit(tr, data) ? "drums" : inst ? "keys" : isAux(data, tr) ? "aux" : "audio"} />;
    const vol = (
      <HeadValue kind="vol" value={tr.volumeDb ?? 0} title={s.volHint} auto={autoId(tr.id, "volume")} onChange={(v) => updateTrack(tr.id, (x) => void (x.volumeDb = v))} />
    );
    if (quiet) return { icon: czPart("icon", parts.icon && icon), vol: czPart("volume", !isFolder(tr) && parts.volume && vol) };
    const group = groupIdOf(tr.id);
    const pairs = outputItems(tr.id).filter((m) => m.kind !== "title").slice(1);
    const outMenu = (e: React.MouseEvent) => ctx.open(e, [
      { kind: "title", label: CUE.output },
      { label: s.master, checked: !group && trackCue(tr, false) === null, onClick: () => updateTrack(tr.id, (x) => { delete x.group; delete x.output; }) },
      ...(box ? [] : tracks.filter((g) => g.kind === "group" && g.id !== tr.id).map((g) => ({ label: g.name, checked: group === g.id, onClick: () => setGroup(tr.id, g.id) }))),
      ...pairs,
    ]);
    const shown = !!autoLanes[tr.id];
    const wave = inst ? "notes" : "wave";
    const viewMenu = (e: React.MouseEvent) => ctx.open(e, [
      { label: wave, checked: !shown, onClick: () => { if (shown) toggleAuto(tr.id); } },
      { kind: "sep" },
      ...autoChoices(tr.id),
    ]);
    const mode = autoModeOf(tr.id);
    const fx = insertsOf(tr.id);
    const ins = insertProps(tr.id);
    const fxMenu = (e: React.MouseEvent) => {
      if (!fx.length) return ins.onAddInsert(e);
      const at = { ...e, clientX: e.clientX, clientY: e.clientY } as React.MouseEvent;
      ctx.open(e, [
        ...fx.map((x) => ({ label: effectName(x, s.fxNames), checked: !x.bypass, onClick: () => ins.onOpenInsert(x.id, at) })),
        { kind: "sep" },
        { label: "Add effect…", onClick: () => void setTimeout(() => ins.onAddInsert(at)) },
      ]);
    };
    return {
      icon: czPart("icon", parts.icon && icon),
      out: czPart("output", parts.output && <OutButton name={outputName(tr)} title={s.partNames.output} onMenu={outMenu} />),
      view: czPart("auto", parts.auto && <ViewButton name={shown ? autoLabel(tr.id, autoKeyOf(tr.id)).toLowerCase() : wave} title={s.autoShow} onMenu={viewMenu} />),
      auto: czPart("auto", parts.auto && <AutoButton mode={mode} rw={cleanLook(layout.look).head === "console"} title={s.partNames.auto} onSet={(m) => setAutoMode(tr.id, m)} onMenu={(e) => ctx.open(e, [autoModeMenu(tr.id)])} />),
      freeze: czPart("freeze", !box && parts.freeze && <FreezeButton state={freezeState(tr)} title={s.partNames.freeze} onMenu={(e) => ctx.open(e, freezeItems(tr))} />),
      fx: czPart("fx", parts.fx && <FxButton count={fx.length} title={s.partNames.inserts} onMenu={fxMenu} />),
      vol: czPart("volume", parts.volume && vol),
      panv: czPart("pan", parts.pan && <HeadValue kind="pan" value={tr.pan ?? 0} title={s.panHint2} auto={autoId(tr.id, "pan")} onChange={(v) => updateTrack(tr.id, (x) => void (x.pan = v))} />),
    };
  };
  function autoLaneEl(owner: string, color: string, height: number) {
    const o = autoOwner(owner);
    const key = autoKeyOf(owner);
    const param = paramsOf(o.inserts, o.pan, o.sends, o.lanes, o.inst).find((p) => p.key === key)!;
    const fallback = key === "volume" ? o.db : key === "pan" ? o.panV : key.startsWith("send:") ? (o.sends.find((v) => sendKey(v.id) === key)?.db ?? 0) : param.def;
    const fmt = (v: number) => autoFormat(key, param.unit, param.step, v);
    return (
      <>
        <span className="autoname">
          {autoLabel(owner, key)}
          {owner === "__master" && (
            <button className={`am am-${autoModeOf(owner)}`} onClick={(e) => { e.stopPropagation(); ctx.open(e, [autoModeMenu(owner)]); }}>{AUTO_MODE_LABEL[autoModeOf(owner)]}</button>
          )}
        </span>
        <AutomationLane
          points={o.lanes?.[key] ?? []}
          param={param}
          fallback={fallback}
          width={width}
          height={height}
          barW={barW}
          grid={gridSnap}
          color={color}
          format={fmt}
          hint={s.autoHint}
          onCommit={(pts) => editAutomation(owner, key, pts)}
          onMenu={(e, point) => {
            const pts = [...(o.lanes?.[key] ?? [])].sort((a, b) => a.at - b.at);
            ctx.open(e, [
              { kind: "title", label: `${s.autoTitle}: ${autoLabel(owner, key).toUpperCase()}` },
              ...(point !== null ? [{ label: `${s.autoDeletePoint} (${fmt(pts[point]?.v ?? 0)})`, onClick: () => editAutomation(owner, key, pts.filter((_, k) => k !== point)) }] : []),
              { label: s.autoClear, disabled: !pts.length, onClick: () => editAutomation(owner, key, []) },
              { kind: "sep" },
              ...autoChoices(owner),
              { kind: "sep" },
              { label: s.autoClose, onClick: () => toggleAuto(owner, false) },
            ]);
          }}
        />
      </>
    );
  }

  // ---------------------------------------------------------------- automation opnemen
  // De schrijver (autoWrite.ts) krijgt het project via `autoEnv`; de knoppen (autoLive.ts)
  // krijgen de lijnen, de modus en de plek. Een pas gaat bij Stop in één `update`.
  const autoOwners = ["__master", ...tracks.map((t) => t.id)];
  const committedLanes = (owner: string) => (owner === "__master" ? data.mix?.masterAutomation : tracks.find((t) => t.id === owner)?.automation);
  const autoParamOf = (id: string) => {
    const [owner, key] = splitId(id);
    const o = autoOwner(owner);
    return paramsOf(o.inserts, o.pan, o.sends, o.lanes, o.inst).find((p) => p.key === key) ?? null;
  };
  const passTimer = useRef(0);
  useEffect(() => {
    autoWriter.setOwners(autoOwners);
    autoEnv.current = {
      modeOf: (o) => (autoOwners.includes(o) ? autoModeOf(o) : undefined),
      lanesOf: committedLanes,
      staticOf: (id) => {
        const [owner, key] = splitId(id);
        const o = autoOwner(owner);
        if (key === "volume") return o.db;
        if (key === "pan") return o.panV;
        if (key.startsWith("send:")) return o.sends.find((v) => sendKey(v.id) === key)?.db ?? 0;
        return autoParamOf(id)?.def ?? 0;
      },
      paramOf: autoParamOf,
      writeKeys: (owner) => {
        const o = autoOwner(owner);
        const valid = new Set(paramsOf(o.inserts, o.pan, o.sends, o.lanes, o.inst).map((p) => p.key));
        const lanes = committedLanes(owner) ?? {};
        return [...new Set(["volume", ...(o.pan ? ["pan"] : []), ...Object.keys(lanes).filter((k) => isActive(lanes[k]))])].filter((k) => valid.has(k));
      },
      barDur: () => tmap.barSeconds(cursorRef.current),
      preview: (lanes) => {
        passRef.current = lanes;
        feedAutoLive();
        // Het scherm, de mixer en de motor hooguit twintig keer per seconde.
        if (!lanes) {
          clearTimeout(passTimer.current);
          passTimer.current = 0;
          setAutoPass(null);
        } else if (!passTimer.current) {
          passTimer.current = window.setTimeout(() => {
            passTimer.current = 0;
            setAutoPass(passRef.current);
          }, 50);
        }
      },
      commit: (lanes, toLatch) =>
        update((d) => {
          for (const [owner, a] of Object.entries(lanes)) {
            const clean = a && Object.keys(a).length ? a : undefined;
            if (owner === "__master") {
              const mix = { ...(d.mix ?? {}), masterAutomation: clean };
              if (!clean) delete mix.masterAutomation;
              d.mix = mix;
            } else {
              d.tracks = tracksOf(d).map((t) => {
                if (t.id !== owner) return t;
                const c = { ...t, automation: clean };
                if (!clean) delete c.automation;
                return c;
              });
            }
          }
          // Na een Write-pas: Latch, zodat de volgende pas niet alles overschrijft.
          for (const owner of toLatch) {
            if (owner === "__master") d.mix = { ...(d.mix ?? {}), masterAutoMode: "latch" };
            else d.tracks = tracksOf(d).map((t) => (t.id === owner ? { ...t, autoMode: "latch" } : t));
          }
        }),
    };
  });
  // Modulatoren: de lijnen met de modulatie erin, alleen voor de knoppen die gemoduleerd worden (alleen bij een wijziging).
  const modDisplay = useMemo(() => {
    const m = withModulators(data);
    if (m === data) return {};
    const out: Record<string, Automation | undefined> = {};
    for (const t of tracksOf(m)) {
      const keys = new Set((tracksOf(data).find((x) => x.id === t.id)?.mods ?? []).filter((x) => !x.bypass).map((x) => x.target));
      if (keys.size) out[t.id] = Object.fromEntries([...keys].map((k) => [k, t.automation?.[k] ?? []]));
    }
    const mk = new Set((data.mix?.masterMods ?? []).filter((x) => !x.bypass).map((x) => x.target));
    if (mk.size) out.__master = Object.fromEntries([...mk].map((k) => [k, m.mix?.masterAutomation?.[k] ?? []]));
    return out;
  }, [data]);
  // VCA's (vca.ts): de fader van een lid (ook een VCA in een VCA) toont zijn eigen stand plus die van de VCA's erboven.
  const vcaDisplay = useMemo(() => {
    const list = tracksOf(data);
    const shown: Record<string, Automation | undefined> = {};
    const offsets: Record<string, readonly AutoPoint[] | number> = {};
    for (const t of list) {
      if (!vcaChain(list, t).length) continue;
      offsets[t.id] = vcaOffset(list, t);
      // Een modulator op het volume: die lijn (met de VCA erin) staat al in modDisplay.
      if (!modDisplay[t.id]?.volume) shown[t.id] = { ...(modDisplay[t.id] ?? {}), volume: vcaShown(list, t) ?? [] };
    }
    // Eén object zolang er niets verandert: setModLanes tekent alles opnieuw bij een ander object.
    return { lanes: Object.keys(shown).length ? { ...modDisplay, ...shown } : modDisplay, offsets };
  }, [data, modDisplay]);
  /** De knoppen in dit venster: lijnen (met de pas erin) en de modus per spoor. */
  function feedAutoLive() {
    setVcaOffsets(vcaDisplay.offsets);
    setModLanes(vcaDisplay.lanes);
    const d = dataRef.current;
    const pass = passRef.current;
    const list = tracksOf(d);
    const lanes = (owner: string, own: Automation | undefined) => (pass && owner in pass ? pass[owner] : own);
    // Off: de knoppen volgen de lijnen niet (ze klinken ook niet, zie autoOff in modulators.ts).
    const heard = (owner: string, own: Automation | undefined, mode: string | undefined) => (mode === "off" ? undefined : lanes(owner, own));
    setLiveLanes(
      Object.fromEntries([...list.map((t) => [t.id, heard(t.id, t.automation, t.autoMode)]), ["__master", heard("__master", d.mix?.masterAutomation, d.mix?.masterAutoMode)]]),
      Object.fromEntries([...list.map((t) => [t.id, t.autoMode ?? "read"]), ["__master", d.mix?.masterAutoMode ?? "read"]]),
    );
  }
  useEffect(() => {
    feedAutoLive();
  });
  useEffect(() => {
    setTouchSink({ start: (id, v) => autoWriter.start(id, v), move: (id, v) => autoWriter.move(id, v), end: (id, v) => autoWriter.end(id, v) });
    return () => setTouchSink(null);
  }, [autoWriter]);
  // Play en Stop: een pas begint bij de eerste plek van de playhead en eindigt bij Stop.
  const rolling = playing || recording;
  useEffect(() => {
    setAutoPlaying(rolling);
    if (rolling) autoBegin.current = true;
    else {
      autoBegin.current = false;
      autoWriter.finish(autoBar());
    }
  }, [rolling, autoWriter]);

  // De master staat onderaan het Edit-venster vast, zoals in Ableton; hoogte slepen aan
  // zijn bovenrand (dubbelklik terug), bewaard in de studiostand.
  const masterH = dragH?.id === "__master" ? dragH.h : (pseudoHeights.__master ?? PSEUDO_LOW);
  const masterLane = (
    <div
      className={`lane trk masterlane ${laneHidden("__master") ? "ghost" : ""}`}
      // Een effect uit de browser op de master; een instrument geeft (via de vangplek van het venster) een nieuw spoor.
      onDragOver={(e) => {
        const dev = dragDevice();
        if (!dev || !isInstrumentDevice(dev)) deviceOver(e, "__master");
      }}
      onDrop={(e) => {
        const device = readDevice(e.dataTransfer);
        if (!device || isInstrumentDevice(device)) return;
        e.preventDefault();
        applyDevice("__master", device, e);
      }}
    >
      <div
        className={`hd th s-${headSize(masterH)}`}
        style={{ height: masterH }}
        onContextMenu={(e) => {
          if ((e.target as Element).closest("button, input, select, .mslider")) return e.stopPropagation();
          ctx.open(e, [
            { kind: "title", label: s.master.toUpperCase() },
            { label: s.autoShow, checked: !!autoLanes.__master, onClick: () => toggleAuto("__master") },
            autoModeMenu("__master"),
            ...(autoLanes.__master ? ([{ kind: "sep" }, { kind: "title", label: s.autoTitle }, ...autoChoices("__master")] as MenuItem[]) : []),
          ]);
        }}
      >
        <div
          className="resize top"
          title={s.resizeHint}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setPseudoHeights((m) => { const n = { ...m }; delete n.__master; return n; });
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setResizing({ id: "__master", y: e.clientY, h: masterH });
          }}
          onPointerMove={(e) => {
            if (!resizing || resizing.id !== "__master") return;
            setDragH({ id: "__master", h: Math.max(HEIGHTS[0], Math.min(320, resizing.h - (e.clientY - resizing.y))) });
          }}
          onPointerUp={() => {
            if (dragH?.id === "__master") setPseudoHeights((m) => ({ ...m, __master: Math.round(dragH.h) }));
            setResizing(null);
            setDragH(null);
          }}
        />
        <span className="cb" style={{ background: "#e4e4e4" }} />
        <TrackHeadBody
          size={headSize(masterH)}
          height={masterH}
          name={<div className="name">{revealHidden && <Eye on={!laneHidden("__master")} title={laneHidden("__master") ? s.eyeShow : s.eyeHide} onToggle={() => toggleLane("__master")} />}<span className="nm">{s.master}</span></div>}
          slots={{
            fader: (
              <MeterFader
                inHeader
                db={data.mix?.masterDb ?? 0}
                sources={masterSources}
                title={s.volHint}
                auto={autoId("__master", "volume")}
                onChange={(v) => update((d) => void (d.mix = { ...(d.mix ?? {}), masterDb: v }))}
              />
            ),
            inserts: parts.inserts && <TrackInserts {...insertProps("__master")} s={s} />,
            meter: <HeadMeter sources={masterSources} color="var(--ink2)" />,
          }}
        />
      </div>
      <div className="tl" style={{ width, height: masterH }}>
        {autoLanes.__master && autoLaneEl("__master", "#e4e4e4", masterH)}
      </div>
    </div>
  );

  // ---------------------------------------------------------------- los Mix-venster
  // Het losse venster (tweede scherm) krijgt de stand van de stroken en de meters,
  // en stuurt terug wat je daar doet. Het project blijft hier.
  const buildRemoteStrips = (): RemoteStrip[] => [
    { id: "__click", name: s.clickTrack, color: "#8c8c8c", db: data.mix?.click?.volumeDb ?? 0, pan: data.mix?.click?.pan ?? 0, kind: "click", output: s.master, muted: !click, soloed: !!solo.__click },
    ...mixOrder.map(({ tr, i }): RemoteStrip => ({
      id: tr.id, name: tr.name, color: trackColor(tr.color, i, pal), db: tr.volumeDb ?? 0, pan: tr.pan ?? 0,
      kind: tr.kind === "group" ? "group" : "track", output: outputName(tr),
      ...(outputItems(tr.id).length ? { outputs: true } : {}),
      input: (tr.kind ?? "audio") === "audio" ? (instrumentOf(tr, data) ? "MIDI" : channelText(inNames, tr.channel, !!tr.stereo, s.input(tr.channel + 1, !!tr.stereo))) : undefined,
      ...(instrumentOf(tr, data) && (tr.kind ?? "audio") === "audio" ? { instrument: { name: instrumentName(instrumentOf(tr, data) ?? undefined), auto: !tr.instrument, opens: instrumentOpens(tr) } } : {}),
      inserts: insertsOf(tr.id),
      armed: !!tr.armed, monitoring: monitoring.has(tr.id), muted: !!mute[tr.id], soloed: !!solo[tr.id], phase: !!tr.phase,
      sends: sendViews(tr), targets: sendTargets(tr.id), aux: isAux(data, tr),
      ...(freezeState(tr) ? { frozen: freezeState(tr)! } : {}),
      autoMode: autoModeOf(tr.id), lanes: lanesNow(tr.id) ?? null,
      ...(vcaDisplay.lanes[tr.id] ? { shown: vcaDisplay.lanes[tr.id] } : {}),
      ...(vcaDisplay.offsets[tr.id] !== undefined ? { vca: vcaDisplay.offsets[tr.id] } : {}),
    })),
    {
      id: "__master", name: s.master, color: "#e4e4e4", db: data.mix?.masterDb ?? 0, pan: null, kind: "master", output: s.out, muted: false, soloed: false,
      inserts: insertsOf("__master"),
      autoMode: autoModeOf("__master"), lanes: lanesNow("__master") ?? null,
      ...(vcaDisplay.lanes.__master ? { shown: vcaDisplay.lanes.__master } : {}),
    },
  ];
  const remoteAct = useRef<(a: MixAction) => void>(() => {});
  const runSendOpRef = useRef(runSendOp);
  useEffect(() => {
    runSendOpRef.current = runSendOp;
  });
  // `stripKey` wordt gezet bij `laneGen` (verderop): alle stand behalve de vensters die alleen zichzelf tekenen.
  const stripKey = useRef<unknown>(null);
  const stripsNow = useLazyPerRender(buildStrips, stripKey);
  const remoteStripsNow = useLazyPerRender(buildRemoteStrips, stripKey);
  useEffect(() => {
    remoteAct.current = (a) => {
      const st = stripsNow().find((x) => "id" in a && x.id === a.id);
      if (a.kind === "db") st?.onDb(a.value);
      else if (a.kind === "pan") st?.onPan?.(a.value);
      else if (a.kind === "rename") st?.onRename?.(a.value);
      else if (a.kind === "solo") setSolo((m) => ({ ...m, [a.id]: !m[a.id] }));
      else if (a.kind === "mute") {
        if (a.id === "__click") setClick((c) => !c);
        else setMute((m) => ({ ...m, [a.id]: !m[a.id] }));
      } else if (a.kind === "arm") {
        if (!recordingRef.current) updateTrack(a.id, (x) => void (x.armed = !x.armed));
      } else if (a.kind === "monitor") toggleMonitor(a.id);
      else if (a.kind === "phase") updateTrack(a.id, (x) => void (x.phase ? delete x.phase : (x.phase = true)));
      else if (a.kind === "openInsert") setOpenFx({ strip: a.id, id: a.value });
      else if (a.kind === "instrument") {
        const t = tracksOf(dataRef.current).find((x) => x.id === a.id);
        if (t) instrumentClickRef.current(t);
      }
      else if (a.kind === "send") runSendOpRef.current(a.id, a.op);
      else if (a.kind === "touch") {
        // Een knop in het losse venster: hier schrijven, net als een knop in dit venster.
        if (a.phase === "start") touchStart(a.id, a.value);
        else if (a.phase === "move") touchMove(a.id, a.value);
        else touchEnd(a.id);
      } else if (a.kind === "autoMode") setAutoMode(a.id, a.mode);
      else if (a.kind === "cmd") cmdRun.current[a.cmd as CommandId]?.(new KeyboardEvent("keydown"));
      else if (a.kind === "fxSet") {
        if (a.effect) { const next = a.effect; editInserts(a.id, (l) => l.map((x) => (x.id === a.fx ? next : x))); }
        else editInserts(a.id, (l) => l.filter((x) => x.id !== a.fx));
      }
    };
  });
  // MIDI-bediening (MidiControl.tsx): MIDI learn, Mackie Control en HUI vinden de studio hier.
  /** Telefoon en tablet (docs/remote.md): naar een maat, en tijdens afspelen daarvandaan verder. */
  function remoteLocate(bar: number) {
    if (recordingRef.current) return;
    const at = Math.max(0, Math.min(total, bar));
    setSel(null);
    setCursor(at);
    cursorMoved.current = true;
    if (!playing) return;
    const r = nativeRun.current;
    if (r) {
      const f = (b: number) => Math.round(r.map.sec(b) * r.sr);
      r.from = Math.floor(at);
      r.looping = false;
      engine.playRange(f(at), f(total), null, 0).catch(engineCatch);
    } else {
      stop();
      void run(false, at);
    }
  }
  const hostNow = useRef({ playing, recording, loop, click, cursorBpm, tmap, setTempoAtCursor, countIn, cursor, title, remoteLocate });
  hostNow.current = { playing, recording, loop, click, cursorBpm, tmap, setTempoAtCursor, countIn, cursor, title, remoteLocate };
  useEffect(() => {
    const ev = { shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {}, stopPropagation() {} } as unknown as React.MouseEvent;
    setControlHost({
      strips: () =>
        remoteStripsNow()
          .filter((x) => x.kind === "track" || x.kind === "group")
          .map((x) => ({ ...x, selected: !!stripsNow().find((y) => y.id === x.id)?.selected })),
      master: () => remoteStripsNow().find((x) => x.kind === "master") ?? null,
      act: (a) => remoteAct.current(a),
      select: (id) => stripsNow().find((y) => y.id === id)?.onSelect?.(ev),
      sendDb: (strip, send, db) => stripsNow().find((y) => y.id === strip)?.onSendDb?.(send, db),
      tempo: () => hostNow.current.cursorBpm,
      setTempo: (n) => n !== hostNow.current.cursorBpm && hostNow.current.setTempoAtCursor(n),
      transport: () => ({ playing: hostNow.current.playing, recording: hostNow.current.recording, loop: hostNow.current.loop, click: hostNow.current.click }),
      bbt: () => hostNow.current.tmap.bbt(autoBar()),
      play: () => !hostNow.current.playing && cmdRun.current.play?.(new KeyboardEvent("keydown")),
      stop: () => hostNow.current.playing && cmdRun.current.stop?.(new KeyboardEvent("keydown")),
      remote: () => {
        const h = hostNow.current;
        const d = dataRef.current;
        let bar = 0;
        const markers = d.markers?.length ? sortMarkers(d.markers).map((m) => ({ name: m.name, bar: m.at })) : d.sections.map((x) => {
          const m = { name: x.name, bar };
          bar += x.bars.length;
          return m;
        });
        const at = h.playing ? autoBar() : h.cursor;
        const sig = h.tmap.meterAt(at);
        return { song: song.id, title: h.title, markers, sig: [sig.num, sig.den], countIn: h.countIn, at, sec: h.tmap.sec(at) };
      },
      meters: () => {
        const m: Record<string, number[]> = {};
        for (const st of stripsNow()) {
          m[st.id] = st.meter().map((node) => {
            if (!node) return 0;
            const buf = new Float32Array(node.fftSize);
            node.getFloatTimeDomainData(buf);
            let p = 0;
            for (const v of buf) p = Math.max(p, Math.abs(v));
            return p;
          });
        }
        return m;
      },
      locate: (bar) => hostNow.current.remoteLocate(bar),
    });
    return () => setControlHost(null);
  }, []);
  // De menubalk van macOS (AppMenu.tsx): wat deze studio kan, met de vinkjes van nu.
  useEffect(() => {
    const run = (cmd: CommandId) => () => cmdRun.current[cmd]?.(new KeyboardEvent("keydown"));
    const handlers: Record<string, (id: string) => void> = {};
    for (const k of Object.keys(cmdRun.current) as CommandId[]) handlers[`cmd:${k}`] = run(k);
    handlers["ws:"] = (id) => {
      const w = allWorkspaces().find((x) => x.id === id.slice(3));
      if (w) applyWorkspace(w, applyWsStudio);
    };
    handlers["ws:shareThis"] = () => openSharedWorkspaces("share");
    handlers["ws:browseShared"] = () => openSharedWorkspaces("browse");
    handlers["ws:save"] = () =>
      void askText(s.wsSaveAsk, { title: s.wsSaveTitle, ok: s.wsSave, cancel: s.askCancel }).then((name) => name && saveWorkspace(name, wsStudioNow(), captureNow()));
    handlers["file:template"] = () => void askSaveTemplate(dataRef.current, title, setNotice);
    handlers["file:dawproject"] = () => void exportDawprojectNow(title, dataRef.current, takesRef.current, setNotice);
    handlers["file:printScore"] = () => void import("./ScorePrint").then((m) => m.printScore(dataRef.current, title, s));
    if (store.reveal) handlers["file:reveal"] = () => void store.reveal?.();
    if (native) handlers["view:capture"] = () => setCapture({ visible: !captureCfg.visible });
    handlers["rec:armFollows"] = () => setArmFollows((v) => !v);
    // Radial menu (RadialMenu.tsx): handelingen op de region waar het voor openging, anders de gekozen region.
    const rgn = () => {
      const t = radialTarget() ?? selRegion;
      const r = t ? regionsOf(data, takes, t.trackId, firstTrackId).find((x) => x.id === t.id) : undefined;
      return t && r ? { trackId: t.trackId, r } : null;
    };
    const fadeTo = (kind: "in" | "out") => () => {
      const x = rgn();
      if (!x) return;
      const end = regionEnd(x.r, rtime);
      // Tot de cursor als die in de region staat (zoals Pro Tools), anders een halve seconde.
      const inside = cursor > x.r.start + 1e-6 && cursor < end - 1e-6;
      const len = !inside ? Math.min(0.5, x.r.length / 2) : kind === "in" ? fileSec(rtime, x.r, x.r.start, cursor) : fileSec(rtime, x.r, cursor, end);
      editRegions(x.trackId, (l) => l.map((y) => (y.id !== x.r.id ? y : kind === "in" ? setFades(y, len, y.fadeOut) : setFades(y, y.fadeIn, len))), [], kind === "in" ? "Fade in" : "Fade out");
    };
    const proc = (label: string) => () => {
      const x = rgn();
      const it = x && processItems(x.trackId, x.r).find((i) => "label" in i && i.label === label);
      if (!it || !("onClick" in it)) return;
      if (it.disabled) return setNotice(it.hint ?? OFFLINE.needsApp);
      void it.onClick();
    };
    const menuAt = (items: (x: { trackId: string; r: Region }) => MenuItem[]) => () => {
      const x = rgn();
      if (!x) return;
      const p = radialPoint();
      ctx.open({ preventDefault() {}, stopPropagation() {}, currentTarget: null, type: "click", clientX: p.x, clientY: p.y, timeStamp: performance.now() } as unknown as React.MouseEvent, items(x));
    };
    handlers["region:fadeIn"] = fadeTo("in");
    handlers["region:fadeOut"] = fadeTo("out");
    handlers["region:normalize"] = proc(OFFLINE.normalize);
    handlers["region:gain"] = proc(OFFLINE.gain);
    handlers["region:reverse"] = proc(OFFLINE.reverse);
    handlers["region:stripSilence"] = proc(OFFLINE.stripSilence);
    for (const [id, kind] of [["region:toMidi", "melody"], ["region:toMidiDrums", "drums"], ["region:toMidiChords", "chords"]] as const) handlers[id] = () => {
      const x = rgn();
      if (x) void convertToMidi(x.trackId, x.r, kind);
    };
    handlers["region:fx"] = menuAt((x) => regionFxItems(x.trackId, x.r));
    handlers["region:menu"] = menuAt((x) => regionMenu(x.trackId, x.r));
    setMenuOwner("studio", handlers, {
      "cmd:loop": loop,
      "cmd:click": click,
      "cmd:countIn": countIn,
      "cmd:preRoll": preRollSec > 0,
      "cmd:lowLatency": lowLatency,
      "cmd:showAutomation": autoShown,
      "cmd:autoFocus": !!autoFocusSt,
      "cmd:clipGain": gainEdit,
      "cmd:editSlip": !editMode.shuffle,
      "cmd:editShuffle": !!editMode.shuffle && !editMode.all,
      "cmd:editRippleAll": !!editMode.shuffle && !!editMode.all,
      "cmd:gridRelative": !!editMode.gridRel,
      "cmd:musicalTyping": typingOn,
      "rec:armFollows": armFollows,
      "view:capture": captureCfg.visible,
    });
  });
  useEffect(() => () => dropMenuOwner("studio"), []);

  // ---------------------------------------------------------------- meer vensters (docs/vensters.md)
  /** De studiostand die alle vensters van dit project delen; zoom, scroll, panelen en weergave zijn per venster. */
  const shared: SharedStudio = { cursor, sel, click, countIn, loop, loopRange, mute, solo, clickAccent, clickRecOnly, countInBars, countInRecOnly, playFrom, clickWhilePlaying, autoArm, armFollows, preRollSec, recMode, beeps, punch, autoPunch, quickPunch, autoInput, postRollSec };
  function applyShared(x: SharedStudio) {
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (x.cursor !== undefined && x.cursor !== cursorRef.current) setCursor(x.cursor);
    if (x.sel !== undefined && !same(x.sel, selNow)) setSel(x.sel);
    if (x.loopRange !== undefined && !same(x.loopRange, loopRange)) setLoopRange(x.loopRange);
    if (x.mute && !same(x.mute, mute)) setMute(x.mute);
    if (x.solo && !same(x.solo, solo)) setSolo(x.solo);
    if (x.click !== undefined) setClick(x.click);
    if (x.countIn !== undefined) setCountIn(x.countIn);
    if (x.loop !== undefined) setLoop(x.loop);
    if (x.clickAccent !== undefined) setClickAccent(x.clickAccent);
    if (x.clickRecOnly !== undefined) setClickRecOnly(x.clickRecOnly);
    if (x.countInBars !== undefined) setCountInBars(x.countInBars);
    if (x.countInRecOnly !== undefined) setCountInRecOnly(x.countInRecOnly);
    if (x.playFrom) setPlayFrom(x.playFrom);
    if (x.clickWhilePlaying) setClickWhilePlaying(x.clickWhilePlaying);
    if (x.autoArm !== undefined) setAutoArm(x.autoArm);
    if (x.armFollows !== undefined) setArmFollows(x.armFollows);
    if (x.preRollSec !== undefined) setPreRollSec(x.preRollSec);
    if (x.recMode) setRecMode(x.recMode);
    if (x.beeps !== undefined) setBeeps(x.beeps);
    if (x.punch !== undefined && !same(x.punch, punch)) setPunch(cleanPunch(x.punch));
    if (x.autoPunch !== undefined) setAutoPunch(!!x.autoPunch);
    if (x.quickPunch !== undefined) setQuickPunch(!!x.quickPunch);
    if (x.autoInput !== undefined) setAutoInput(!!x.autoInput);
    if (x.postRollSec !== undefined) setPostRollSec(x.postRollSec);
    sharedAt.current = Date.now();
  }
  const sharedAt = useRef(0);
  const run0 = nativeRun.current;
  const tx: WinTx = { playing, recording, ...(run0 ? { sr: run0.sr, from: run0.from, looping: run0.looping, order: trackOrderNow() } : {}) };
  /** Extra venster: wat het transport van het hoofdvenster doet. */
  const [ftx, setFtx] = useState<WinTx | null>(followInit?.tx ?? null);
  function applyTx(t: WinTx) {
    // De hartslag stuurt elke seconde hetzelfde: dan niets opnieuw tekenen.
    setFtx((prev) => (JSON.stringify(prev) === JSON.stringify(t) ? prev : t));
    setPlaying(t.playing);
    setRecording(t.recording);
    if (t.order) setTrackOrder(t.order);
    if (!t.playing) showPos(cursorRef.current);
  }
  useState(() => followInit && (applyShared(followInit.shared), followInit.tx.order && setTrackOrder(followInit.tx.order)));
  useWindowSync({
    song,
    follow: follower,
    data,
    takes: allTakes,
    title,
    shared,
    tx,
    extra: () => {
      const q = new URLSearchParams(location.search);
      return { challenge, account, local: !!store.local, folder: location.pathname.startsWith("/studio/file") ? q.get("path") : null };
    },
    onEdit: (ops, label) => {
      remember(history.current, dataRef.current, label);
      dirty.current = true;
      setPending(true);
      setData((prev) => {
        try {
          return applyShallow(prev, ops);
        } catch {
          return prev;
        }
      });
    },
    onCall: (fn, args) => {
      const go = () => {
        if (fn === "openInsert") return openInsert(String(args[0]), String(args[1]));
        if (fn === "travelTo") return travelTo(Number(args[0]));
        cmdRun.current[fn as CommandId]?.(new KeyboardEvent("keydown"));
      };
      // Net de cursor of selectie verzet in dat venster: eerst die laten landen.
      if (Date.now() - sharedAt.current < 150) setTimeout(go, 60);
      else go();
    },
    position: () => (playing ? autoBar() : null),
    meters: () => peaksOf(stripsNow()),
    onTakes: (list) =>
      follower
        ? setTakes(list)
        : setTakes((prev) => {
            const have = new Set(prev.map((t) => t.id));
            const extra = list.filter((t) => !have.has(t.id));
            return extra.length ? [...prev, ...extra] : prev;
          }),
    onTitle: setTitle,
    onShared: applyShared,
    onData: (next) => {
      predicted.current = null;
      setData(next);
    },
    onFull: (f) => {
      predicted.current = null;
      setData({ ...f.song.data, studio: dataRef.current.studio });
      setTakes(f.takes);
      setTitle(f.title);
      applyShared(f.shared);
      applyTx(f.tx);
    },
    onTx: applyTx,
    onPos: (at) => {
      lastPos.current = at;
      showPos(at);
      if (followRef.current) keepInView(at);
    },
    onMenu: (id) => void runMenu(id),
    onWindows: (labels) => {
      setAway(awayPanels(labels));
      const m = labels.filter((l) => l.startsWith("mix-"));
      setMixWins((x) => (x.join() === m.join() ? x : m));
    },
  });
  // Extra venster in de app: playhead en meters uit de status van de motor, door dit venster zelf gelezen.
  const anyArmed = tracks.some((t) => t.armed) || monitoring.size > 0;
  useEffect(() => {
    if (!follower || !hasEngine() || !(ftx?.playing || anyArmed)) return;
    const t = ftx;
    return watchEngine((st) => {
      if (!t?.playing || !t.sr || !st.playing) return;
      const heard = tmap.bar(Math.max(0, st.frame / t.sr - (st.outputLatencyMs ?? 0) / 1000));
      const at = t.looping ? Math.max(t.from ?? 0, heard) : heard;
      lastPos.current = at;
      showPos(at);
      if (followRef.current) keepInView(at);
    });
  }, [follower, ftx, anyArmed, tmap, showPos]);
  /** Rechtsklik op de kop van een paneel: in een eigen venster, of (in dat venster) terug. */
  function panelHeadMenu(e: React.MouseEvent) {
    const p = panelOfHeader(e.target);
    if (!p || e.defaultPrevented) return;
    e.preventDefault();
    ctx.open(e, [
      soloPanel
        ? { label: WIN.panelBack, onClick: () => void closeThisWindow() }
        : { label: WIN.panelOwn, onClick: () => void openProjectWindow(song.id, "edit", title, { label: panelLabel(p), w: 400, h: 760 }).catch(() => setNotice(s.mixDetachOld)) },
    ]);
  }
  /**
   * Een nieuw venster van dit project. Het eerste Mix-venster haalt de Mix uit dit venster: dat wordt Edit
   * (5-12-2026, Jasper: "Mix in own window" en "New Mix window" waren twee namen voor hetzelfde).
   */
  function newWindow(kind: "edit" | "mix") {
    if (kind === "mix" && !follower && view === "mix") setView("edit");
    void openProjectWindow(song.id, kind, `${kind === "mix" ? s.mix : s.edit}: ${title}`).catch(() => setNotice(s.mixDetachOld));
  }
  /** Het (eerste) losse Mix-venster naar voren. */
  function showMixWin() {
    const label = mixWinsRef.current[0];
    if (label) void openProjectWindow(song.id, "mix", `${s.mix}: ${title}`, { label }).catch(() => {});
  }

  // De blokken van de gereedschapsbalk; welke in welke zone en in welke volgorde staat in Layout.toolbar.zones.
  /** De Mix staat in een eigen venster (een volgvenster `mix-n`). */
  const mixAway = !follower && mixWins.length > 0;
  const toolBlocks: Record<ToolBlock, React.ReactNode> = {
    views: (
tb("views") && (
        <span
          className="views seg intools"
          onContextMenu={(e) => {
            e.preventDefault();
            ctx.open(e, [
              { label: s.edit, checked: view === "edit" && !mixAway, onClick: () => setView("edit") },
              { label: s.mix, checked: view === "mix" || mixAway, onClick: () => (mixAway ? showMixWin() : setView("mix")) },
              ...(!follower ? [{ label: s.toolItems.session, checked: view === "session", onClick: () => setView("session") }] : []),
              { kind: "sep" as const },
              { label: WIN.newEdit, hint: hot.label("newEditWindow") || undefined, onClick: () => newWindow("edit") },
              { label: WIN.newMix, hint: hot.label("newMixWindow") || undefined, onClick: () => newWindow("mix") },
            ]);
          }}
          title={s.viewsHint}
        >
          <button className={`b dark ${view === "edit" ? "on" : ""}`} {...hot.hk("showEdit")} data-tbi="views" data-off={czOff("views")} onClick={() => setView("edit")}>{s.edit}</button>
          <button
            className={`b dark ${view === "mix" || mixAway ? "on" : ""} ${mixAway ? "away" : ""}`}
            {...hot.hk("showMix")}
            data-tbi="views"
            data-off={czOff("views")}
            title={mixAway ? s.mixFocus : undefined}
            onClick={() => (mixAway ? showMixWin() : setView("mix"))}
          >
            {s.mix}
            {mixAway && (
              <svg className="away-ico" viewBox="0 0 12 12" width="10" height="10" aria-hidden><rect x="1" y="3.5" width="7.5" height="7.5" rx="1" fill="none" stroke="currentColor" /><path d="M5 1h6v6M11 1 6 6" fill="none" stroke="currentColor" /></svg>
            )}
          </button>
          {/* Session (Ableton): de derde weergave. Starten loopt via de motor van het hoofdvenster, dus niet in een extra venster. */}
          {tb("session") && !follower && (
            <button className={`b dark sessbtn ${view === "session" ? "on" : ""}`} {...hot.hk("sessionView")} data-tbi="session" data-off={czOff("session")} aria-pressed={view === "session"} onClick={() => setView((v) => (v === "session" ? viewBack.current : "session"))}>
              {s.toolItems.session}
            </button>
          )}
        </span>
)
    ),
    grid: (
// Raster en bewerkstand gaan elk apart aan en uit (Jasper, 10-12-2026: "gridlines en edit mode alleen alle 2 aan of
// uitzetten dat lijkt me onlogisch").
(tb("grid") || tb("editMode")) && (
          <>
{tb("grid") && (
          <button
            className="b dark gridbtn"
            data-tbi="grid"
            data-off={czOff("grid")}
            {...hot.hk("gridCycle")}
            title={s.cmds.gridCycle}
            onClick={(e) =>
              ctx.open(e, [
                { kind: "title", label: s.grid.toUpperCase() },
                ...GRIDS.filter((g) => g).map((g) => ({ label: s.gridNames[String(g)], checked: grid === g, onClick: () => setGrid(g) })),
                { kind: "sep" as const },
                { label: VIDEO.frames, checked: grid === FRAME_GRID, onClick: () => setGrid(FRAME_GRID) },
                { label: s.gridNames["0"], checked: grid === 0, onClick: () => { if (grid) lastGrid.current = grid; setGrid(0); } },
                { kind: "sep" as const },
                { label: s.appMenu.short.gridRelative, checked: !!editMode.gridRel, onClick: () => setEditMode((m) => ({ ...m, gridRel: m.gridRel ? undefined : true })) },
              ])
            }
            onContextMenu={(e) => {
              // Rechtsklik: raster uit, nog een keer terug naar wat het was.
              e.preventDefault();
              setGrid((g) => {
                if (g) {
                  lastGrid.current = g;
                  return 0;
                }
                return lastGrid.current || 1;
              });
            }}
          >
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M1 1h10v10H1zM5 1v10M8 1v10M1 5h10M1 8h10" fill="none" stroke="currentColor" strokeWidth="1" opacity=".8" /></svg>
            <span className="num" style={{ color: grid ? "var(--ink)" : "var(--ink3)" }}>{s.gridNames[String(grid)]}</span>
            <svg className="schev" viewBox="0 0 10 10" width="8" height="8" aria-hidden><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
          </button>
)}
{tb("editMode") && (
          <button
            className={`b dark editmode${editMode.shuffle ? " on" : ""}`}
            data-tbi="editMode"
            data-off={czOff("editMode")}
            data-mode={editMode.shuffle ? (editMode.all ? "all" : "shuffle") : "slip"}
            {...hot.hk("editShuffle")}
            title={editMode.shuffle ? (editMode.all ? s.cmds.editRippleAll : s.cmds.editShuffle) : s.cmds.editSlip}
            onClick={(e) => ctx.open(e, editModeItems())}
            onContextMenu={(e) => {
              // Rechtsklik: Slip en Shuffle wisselen.
              e.preventDefault();
              setEditMode((m) => ({ ...m, shuffle: m.shuffle ? undefined : true }));
            }}
          >
            {editMode.shuffle ? (
              <svg viewBox="0 0 16 12" width="15" height="11" aria-hidden><rect x="1" y={editMode.all ? 1.5 : 3} width="5" height={editMode.all ? 4 : 6} rx="1" fill="currentColor" /><rect x="10" y={editMode.all ? 1.5 : 3} width="5" height={editMode.all ? 4 : 6} rx="1" fill="currentColor" opacity=".7" />{editMode.all && <><rect x="1" y="6.5" width="5" height="4" rx="1" fill="currentColor" /><rect x="10" y="6.5" width="5" height="4" rx="1" fill="currentColor" opacity=".7" /></>}<path d="M6.5 6h2.5M7.8 4.6 9.2 6 7.8 7.4" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
            ) : (
              <svg viewBox="0 0 16 12" width="15" height="11" aria-hidden><rect x="4.5" y="3" width="7" height="6" rx="1" fill="none" stroke="currentColor" /><path d="M1 6h2.5M2.2 4.8 1 6l1.2 1.2M15 6h-2.5M13.8 4.8 15 6l-1.2 1.2" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>
            )}
          </button>
)}
          </>
)
    ),
    tempo: (
(tb("tempo") || tb("tap")) && (
          <div className={`tempobox num ${tapMode ? "tapping" : ""}`}>
{tb("tempo") && (tapMode ? (
            <button className="v click tapping" title={s.tapMode} onClick={() => endTap()}>
              {tapped && tapped > 0 ? tapped.toFixed(2) : "- - -"}
            </button>
          ) : (
            <span
              className="tempowrap"
              data-tbi="tempo"
              data-off={czOff("tempo")}
              onContextMenu={(e) =>
                ctx.open(e, [
                  { kind: "title", label: s.tempoSettings },
                  { label: s.tapeMode, checked: !!data.tape, disabled: recording, onClick: () => update((d) => void (d.tape = !d.tape || undefined)) },
                  { kind: "custom", render: () => <p className="menunote">{s.tapeExplain}</p> },
                  { kind: "sep" },
                  { label: TEMPO.showTempo, checked: rulers.tempo, onClick: () => setRulers((r) => ({ ...r, tempo: !r.tempo })) },
                  { label: TEMPO.showMeter, checked: rulers.meter, onClick: () => setRulers((r) => ({ ...r, meter: !r.meter })) },
                ])
              }
            >
              <TempoField
                bpm={cursorBpm}
                disabled={recording}
                editing={meta === "tempo"}
                title={tmap.changes ? `${s.tempoHint} (${TEMPO.atCursor})` : s.tempoHint}
                onEdit={(on) => setMeta(on ? "tempo" : null)}
                onSet={(n) => n !== cursorBpm && setTempoAtCursor(n)}
              />
              <span className="unit">BPM</span>
            </span>
          ))}
{tb("tap") && (
            <button
              className={`tapin ${tapMode ? "on" : ""}`}
              {...hot.hk("tapTempo")}
              data-tbi="tap"
              data-off={czOff("tap")}
              title={tapMode ? s.tapMode : s.tapHint}
              disabled={recording}
              // Elke klik is een tik (bij het indrukken, voor de timing); stoppen zet het tempo.
              onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); tap(e.timeStamp); } }}
              onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); tap(e.timeStamp); } }}
            >{s.tap}</button>
)}
          </div>
)
    ),
    transport: (
<>
        <div className="transport">
          {/* Naar het begin: alleen nog via zijn toets (Enter), niet als knop (Jasper, 2-12-2026). */}
          {/* Eén knop: afspelen, en tijdens afspelen of opnemen stoppen. */}
          <button
            className={`b play ${playing || recording ? "on" : ""}`} {...hot.hk("play")} title={`${playing || recording ? s.stop : s.play}. ${s.rightClickHint}`} onClick={play}
            onContextMenu={(e) =>
              ctx.open(e, [
                { kind: "title", label: s.playSettings },
                { label: s.playFromCursor, checked: playFrom === "cursor", onClick: () => setPlayFrom("cursor") },
                { label: s.playContinue, checked: playFrom === "continue", onClick: () => setPlayFrom("continue") },
                { kind: "sep" },
                { kind: "title", label: s.clickWhilePlaying },
                { label: s.clickJump, checked: clickWhilePlaying === "jump", onClick: () => setClickWhilePlaying("jump") },
                { label: s.clickSetCursor, checked: clickWhilePlaying === "cursor", onClick: () => setClickWhilePlaying("cursor") },
                { kind: "sep" },
                { label: s.followPlayhead, checked: follow, onClick: () => setFollow((v) => !v) },
                ...(nativeAvailable
                  ? [
                      { kind: "sep" as const },
                      { label: s.nativeEngine, checked: native, hint: s.nativeEngineHint, onClick: () => { stop(); setNative(!native); } },
                    ]
                  : nativeState === "update"
                    ? [
                        { kind: "sep" as const },
                        { label: s.nativeNeedsUpdate, disabled: true, onClick: () => {} },
                      ]
                    : []),
              ])
            }
          >
            {playing || recording ? (
              <svg className="ico" viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" fill="currentColor" /></svg>
            ) : (
              <svg className="ico" viewBox="0 0 12 12"><path d="M3 1.5v9l7-4.5z" fill="currentColor" /></svg>
            )}
          </button>
{tb("record") && (
          <button
            className={`b rec ${recording ? "on" : ""}`} {...hot.hk("record")} data-tbi="record" data-off={czOff("record")} title={`${s.record}. ${s.rightClickHint}`} onClick={toggleRecord}
            onContextMenu={(e) =>
              ctx.open(e, recordMenu(), undefined, "record")
            }
          >
            <svg className="ico" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4" fill="currentColor" /></svg>
          </button>
)}
{tb("loop") && (
          <button
            className={`b loop ${loop ? "on" : ""}`} {...hot.hk("loop")} data-tbi="loop" data-off={czOff("loop")} title={`${s.loop}. ${s.rightClickHint}`} onClick={() => setLoop((v) => !v)}
            onContextMenu={(e) =>
              ctx.open(e, [
                { kind: "title", label: s.loopSettings },
                { label: s.loop, checked: loop, onClick: () => setLoop((v) => !v) },
                { label: s.loopSel, hint: hot.label("loopSelection"), disabled: !sel && !selRegion && !selClip, onClick: () => loopSelection() },
                { kind: "sep" },
                ...sections.map((x) => ({
                  label: s.loopSection(x.name),
                  checked: loop && loopRange?.from === x.from && loopRange?.to === x.from + x.len,
                  onClick: () => {
                    if (playing) stop();
                    setLoopRange({ from: x.from, to: x.from + x.len });
                    setCursor(x.from);
                    setLoop(true);
                  },
                })),
                {
                  label: s.loopWholeSong,
                  checked: loop && loopRange?.from === 0 && loopRange?.to === total,
                  onClick: () => {
                    if (playing) stop();
                    setLoopRange({ from: 0, to: total });
                    setCursor(0);
                    setLoop(true);
                  },
                },
              ])
            }
          >
            <svg className="ico" viewBox="0 0 14 12"><path d="M2 8V5a2 2 0 0 1 2-2h7l-2-2M12 4v3a2 2 0 0 1-2 2H3l2 2" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
          </button>
)}
        </div>
        <LowLatencyTag s={s} show={nativeAvailable && !tb("lowLatency")} />
        </>
    ),
    // Count In en Pre-roll los (5-12-2026, Jasper: "je moet count in en pre roll ook beide tegelijk kunnen doen").
    // Elk een eigen blok en een eigen kleur als hij aan staat (zoals Play en Record); klik zet aan of uit,
    // rechtsklik kiest de waarde. Count In: 1234 met zoveel cijfers in kleur als er maten aftellen.
    countIn: tb("countIn") && (
      <div className="col">
        <div className="row">
          <button
            className={`b cibtn cntin ${countIn ? "on" : ""}`}
            {...hot.hk("countIn")}
            title={`${s.countIn}: ${s.countInBarsN(countInBars)}${countInRecOnly ? `, ${s.onlyRecording.toLowerCase()}` : ""}. ${s.rightClickHint}`}
            data-bars={countInBars}
            onClick={() => toggleCountIn()}
            onContextMenu={(e) => { e.preventDefault(); ctx.open(e, countInMenu(), undefined, "countIn"); }}
          >
            <span className="tblbl num digits" aria-hidden>
              {[1, 2, 3, 4].map((n) => <i key={n} className={n <= countInBars ? "lit" : ""}>{n}</i>)}
            </span>
            {countIn && countInRecOnly && <i className="recdot" />}
          </button>
        </div>
      </div>
    ),
    // Pre-roll (alleen met de motor): een streep met een pijl terug en de seconden.
    preRoll: tb("preRoll") && native && (
      <div className="col">
        <div className="row">
          <button
            className={`b cibtn preroll ${preRollSec > 0 ? "on" : ""}`}
            {...hot.hk("preRoll")}
            title={`${s.preRoll}: ${preRollSec || lastPreRoll.current} s. ${s.rightClickHint}`}
            onClick={togglePreRoll}
            onContextMenu={(e) => { e.preventDefault(); ctx.open(e, preRollMenu(), undefined, "preRoll"); }}
          >
            <svg className="ico" viewBox="0 0 14 12" width="13" height="11" aria-hidden><path d="M11.5 1.5v9M10 6H2.5m0 0L5.5 3m-3 3 3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span className="tblbl num">{preRollSec || lastPreRoll.current}s</span>
          </button>
        </div>
      </div>
    ),
    // Low Latency Mode: een bliksem, licht op zolang hij aan staat (omlijnd als de kaart hem weigerde).
    lowLatency: tb("lowLatency") && nativeAvailable && (
      <div className="col">
        <div className="row">
          <button
            className={`b cibtn llbtn ${lowLatency ? "on" : ""} ${lowLatency && llInfo?.lowLatencyRefused ? "refused" : ""}`}
            {...hot.hk("lowLatency")}
            title={lowLatency && llInfo?.lowLatencyRefused ? `${s.lowLatencyOn} ${s.lowLatencyRefused}` : s.lowLatency}
            onClick={() => setLowLatency(!lowLatency)}
            onContextMenu={(e) => ctx.open(e, [{ kind: "title", label: s.lowLatency.toUpperCase() }, ...lowLatencyItems()], undefined, "lowLatency")}
          >
            <LowLatencyIcon />
          </button>
        </div>
      </div>
    ),
    // Ableton Link: LINK, licht op zolang hij aan staat, met het aantal andere apps erbij.
    link: tb("link") && link.available && (
      <div className="col">
        <div className="row">
          <button
            className={`b cibtn linkbtn ${link.on ? "on" : ""}`}
            title={link.on ? `${LINK.title}: ${LINK.peers(link.peers)}` : LINK.title}
            onClick={() => void toggleLink()}
            onContextMenu={(e) => ctx.open(e, linkItems(), undefined, "link")}
          >
            <span className="tblbl">LINK</span>
            {link.on && <span className="lkpeers">{link.peers}</span>}
          </button>
        </div>
      </div>
    ),
    // Patterns: de drumsequencer openen (of een drumspoor maken), zoals de channel rack van FL Studio.
    patterns: tb("patterns") && (
      <div className="col">
        <div className="row">
          <button
            {...hot.hk("patterns")}
            className={`b cibtn patbtn ${drumEditor ? "on" : ""}`}
            title={s.cmds.patterns}
            aria-pressed={!!drumEditor}
            onClick={() => openPatterns()}
          >
            <PatternsIcon />
          </button>
        </div>
      </div>
    ),
    tuner: tb("tuner") && (
      <div className="col">
        <div className="row">
          {/* Altijd aan in de balk (5-12-2026, zoals de FM9): stemmen zonder iets te openen. */}
          <InlineTuner hk={hot.hk("tuner")} active={openWin === "tuner"} open={() => toggleStudioWindow("tuner")} onMenu={(e) => ctx.open(e, tunerMenu(() => toggleStudioWindow("tuner")))} />
        </div>
      </div>
    ),
    // Remote (telefoon en tablet): alleen in de app, en alleen in het hoofdvenster (de server hoort bij de app).
    remote: tb("remote") && hasEngine() && !follower && (
      <div className="col">
        <div className="row">
          <RemoteButton onMenu={(e, items) => ctx.open(e, items)} />
        </div>
      </div>
    ),

  };

  // Banen memoïseren (docs/lanes-memo.md): `laneGen` is nieuw bij elke wijziging behalve de selectie (niet de objecten die
  // `usePanelDrag`, `useContextMenu`, `usePluginLibrary` en `useRecorder` elke render nieuw maken: de banen gebruiken daar
  // alleen `ctx.open` van, en die zet alleen de menustand); `laneFwd` stuurt
  // door naar de nieuwste functies; `chosenLive` laat altijd de gekozen sporen van nu zien.
  const laneLatest = useRef({ renderLane, addTrack, applyDevice, deviceOver, askImport, autoKeyOf, autoLabel, autoLaneEl, autoModeMenu, autoModeOf, autoOwner, compName, deleteTracks, droppable, duplicateTracks, editAnyClips, editClips, editComps, editPartners, editRegions, fadeMulti, followOf, freezeItems, freezeState, groupIdOf, headExtras, heightOf, importFiles, inMulti, inRange, inputSelect, instrumentButton, isHiddenTrack, keyC, keyR, listen, makeSampler, moveMulti, openColorPick, openInstrumentMenu, phaseButton, pick, pickItem, pinItem, promoteTake, placeTakeAt, recButtons, regionMenu, removeTake, resizer, rtimeOf, samplerDrag, selectTrack, sendToSession, setAutoLanes, setGroup, setTracksHidden, shuffleClip, shuffleRegion, soloMute, sourceSeconds, splitClipByPitch, startLaneDrag, stop, toggleAuto, toggleMidiEditor, togglePin, trackMeter, transcribe, trimMulti, ungroup, update, updateTrack });
  laneLatest.current = { renderLane, addTrack, applyDevice, deviceOver, askImport, autoKeyOf, autoLabel, autoLaneEl, autoModeMenu, autoModeOf, autoOwner, compName, deleteTracks, droppable, duplicateTracks, editAnyClips, editClips, editComps, editPartners, editRegions, fadeMulti, followOf, freezeItems, freezeState, groupIdOf, headExtras, heightOf, importFiles, inMulti, inRange, inputSelect, instrumentButton, isHiddenTrack, keyC, keyR, listen, makeSampler, moveMulti, openColorPick, openInstrumentMenu, phaseButton, pick, pickItem, pinItem, promoteTake, placeTakeAt, recButtons, regionMenu, removeTake, resizer, rtimeOf, samplerDrag, selectTrack, sendToSession, setAutoLanes, setGroup, setTracksHidden, shuffleClip, shuffleRegion, soloMute, sourceSeconds, splitClipByPitch, startLaneDrag, stop, toggleAuto, toggleMidiEditor, togglePin, trackMeter, transcribe, trimMulti, ungroup, update, updateTrack };
  const [laneFwd] = useState(() => forwarders(laneLatest));
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;
  const [chosenLive] = useState(() => liveSet(() => chosenRef.current));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const laneGen = useMemo(() => ({}), [data, allTakes, title, pending, saveFailed, retry, barW, cursor, sel, pluginPick, revealHidden, hiddenLanes, pinned, missingDismissed, away, czMode, colorPick, click, countIn, clickAccent, clickRecOnly, countInBars, countInRecOnly, playFrom, clickWhilePlaying, follow, autoArm, armFollows, showTransients, preRollSec, punch, autoPunch, quickPunch, autoInput, postRollSec, beeps, videoWin, recMode, autoXfade, xfadeKind, gainEdit, nudge, spotView, editMode, midiRecMode, typingOn, typing, rollView, exportSet, wsSeen, exportBusy, exportResult, exportErr, loop, loopRange, loopDrag, rulers, grid, selRegion, mute, solo, playing, view, viewW, notesTab, tab, renaming, addMenu, drumEditor, drumFloat, midiEdit, midiFloat, midiKeySnap, patternOf, selClip, meta, transposeToo, dragH, resizing, pseudoHeights, offlineBusy, chordBusy, qz, cleanOpen, cleanHidden, cleanRaw, cleaning, multi, groupDrag, undoNote, engineInputs, inNames, outNames, recording, notice, pluginStatus, monitoring, midiPorts, renameMany, trackQuery, rowDrag, laneDrag, editing, openTakes, autoLanesOwn, autoFocusSt, autoPass, showHidden, renamingComp, picking, takeSel, auditioning, dropLane, dropBar, vidLoaded, missing, audioRev, showMissing, missingMsg, razor, launches, sessRec, headDrop, sttP, tapMode, tapped, loopEdit, tbDrag, ftx, takes, link, tmap, rtime, bars, layoutSaved, wsActive, results, captureCfg, engineEpoch, clipRows, regionRows, hot, openWin, sections, modDisplay, nativeHere, nativeAvailable, nativeState, lowLatency, llInfo, song, initialTakes, lang, challenge, account, local, backend, follower, followInit]);
  // De spoorkop hangt niet af van de zoom (`barW`, `viewW`): zoomen tekent alleen de tijdlijn opnieuw (`LanePart`).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const headGen = useMemo(() => ({}), [data, allTakes, title, pending, saveFailed, retry, cursor, sel, pluginPick, revealHidden, hiddenLanes, pinned, missingDismissed, away, czMode, colorPick, click, countIn, clickAccent, clickRecOnly, countInBars, countInRecOnly, playFrom, clickWhilePlaying, follow, autoArm, armFollows, showTransients, preRollSec, punch, autoPunch, quickPunch, autoInput, postRollSec, beeps, videoWin, recMode, autoXfade, xfadeKind, gainEdit, nudge, spotView, editMode, midiRecMode, typingOn, typing, rollView, exportSet, wsSeen, exportBusy, exportResult, exportErr, loop, loopRange, loopDrag, rulers, grid, selRegion, mute, solo, playing, view, notesTab, tab, renaming, addMenu, drumEditor, drumFloat, midiEdit, midiFloat, midiKeySnap, patternOf, selClip, meta, transposeToo, dragH, resizing, pseudoHeights, offlineBusy, chordBusy, qz, cleanOpen, cleanHidden, cleanRaw, cleaning, multi, groupDrag, undoNote, engineInputs, inNames, outNames, recording, notice, pluginStatus, monitoring, midiPorts, renameMany, trackQuery, rowDrag, laneDrag, editing, openTakes, autoLanesOwn, autoFocusSt, autoPass, showHidden, renamingComp, picking, takeSel, auditioning, dropLane, dropBar, vidLoaded, missing, audioRev, showMissing, missingMsg, razor, launches, sessRec, headDrop, sttP, tapMode, tapped, loopEdit, tbDrag, ftx, takes, link, tmap, rtime, bars, layoutSaved, wsActive, results, captureCfg, engineEpoch, clipRows, regionRows, hot, openWin, sections, modDisplay, nativeHere, nativeAvailable, nativeState, lowLatency, llInfo, song, initialTakes, lang, challenge, account, local, backend, follower, followInit]);
  // De stroken van de Mix en de inspector hangen ook af van de selectie. Vensters die alleen zichzelf tekenen (EQ,
  // sampler, analyzer, modulatoren, pitch, MIDI-effecten, expression map, undo, session, region-FX, export) staan in
  // geen van beide: openen of sluiten bouwt banen en stroken niet opnieuw.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stripGen = useMemo(() => ({}), [laneGen, selected, selTracks, trackFocus, chosen]);
  stripKey.current = stripGen;
  laneKey.current = laneGen;
  // Eén baan (docs/lanes-memo.md): getekend door TrackLane, gememoïseerd. De functies komen via `laneFwd` (altijd de
  // nieuwste), `chosen` is een levende set: zo lezen handlers van een baan die niet opnieuw rendert toch de stand van nu.
  function renderLane({ tr, i, depth }: (typeof editRows)[number], rowIx: number): React.ReactNode {
    const { addTrack, applyDevice, deviceOver, askImport, autoKeyOf, autoLabel, autoLaneEl, autoModeMenu, autoModeOf, autoOwner, compName, deleteTracks, droppable, duplicateTracks, editAnyClips, editClips, editComps, editPartners, editRegions, fadeMulti, followOf, freezeItems, freezeState, heightOf, importFiles, inMulti, inRange, inputSelect, instrumentButton, isHiddenTrack, keyC, keyR, listen, makeSampler, moveMulti, openColorPick, openInstrumentMenu, phaseButton, pick, pickItem, pinItem, promoteTake, placeTakeAt, recButtons, regionMenu, removeTake, resizer, rtimeOf, samplerDrag, selectTrack, sendToSession, setAutoLanes, setGroup, setTracksHidden, shuffleClip, shuffleRegion, soloMute, sourceSeconds, splitClipByPitch, startLaneDrag, stop, toggleAuto, toggleMidiEditor, togglePin, trackMeter, transcribe, trimMulti, ungroup, update, updateTrack } = laneFwd;
    const chosen = chosenLive;
              // De laatste van een groep: daar sluit de groepsbalk af.
              const lastMember = depth === 1 && editRows[rowIx + 1]?.depth !== 1;
              const color = trackColor(tr.color, i, pal);
              const isGroup = isBox(tr);
              const folder = isFolder(tr);
              // Een VCA (docs/vca.md): alleen naam, S, M en de fader; geen geluid, dus geen fase, pan of inserts.
              const vca = isVca(tr);
              const groupColor = depth ? (() => { const g = tracks.find((t) => t.id === tr.group); return g ? trackColor(g.color, tracks.indexOf(g), pal) : color; })() : null;
              const own = takes.filter((tk) => trackOfTake(tk, firstTrackId) === tr.id);
              const regs = regionsOf(data, takes, tr.id, firstTrackId);
              // De comps van dit spoor en hoeveel takes er verborgen zijn.
              const cs = compsOf(data, tr.id, regs, compName);
              const hiddenN = own.filter((tk) => tr.hiddenTakes?.includes(tk.id)).length;
              // Comping-stijl (compStyle.ts): in Logic-stijl heeft elke take een eigen kleur, ook op de comp.
              const colorIx = colorSlot(tr.color, i) % pal.length;
              const takeCol = new Map(own.map((tk, k) => [tk.id, cstyle.takeColors ? takeColor(pal, colorIx, k) : color]));
              return (
                <Fragment key={tr.id}>
                <div data-track={tr.id} className={`lane trk ${rowIx < pinnedRows.count ? "pinned" : ""} ${laneDrag && (laneDrag.id === tr.id || laneDrag.id === tr.group) ? "lifted" : ""} ${isHiddenTrack(tr) ? "ghost" : ""} ${chosen.has(tr.id) ? "sel" : ""} ${isGroup ? `isgroup ${tr.collapsed ? "" : "open"}` : ""} ${depth ? "member" : ""} ${lastMember ? "glast" : ""}`} style={{
                  ...({ "--tc": color, "--tci": inkOn(color) } as React.CSSProperties),
                  ...(groupColor ? ({ "--gc": groupColor } as React.CSSProperties) : isGroup ? ({ "--gc": color } as React.CSSProperties) : {}),
                  ...(laneDrag && (laneDrag.id === tr.id || laneDrag.id === tr.group) ? { transform: `translateY(${laneDrag.dy}px)` } : {}),
                }} onClick={(e) => {
                  // Na een sleep over meer banen blijven die sporen gekozen.
                  if (spanned.current) return void (spanned.current = false);
                  selectTrack(tr.id, e);
                }}>
                  <LanePart k={[headGen, chosen.has(tr.id), selected === tr.id, rowIx, depth, tr, i, lastMember]} render={() => (
                  <div
                    className={`hd th s-${headSize(heightOf(tr))} ${headDrop === tr.id ? "smpdrop" : ""} ${dropLane === tr.id && dropBar === null ? "devdrop" : ""}`}
                    style={{ height: heightOf(tr) }}
                    data-drop={SMP.drop}
                    title={headDrop === tr.id ? SMP.dropHint : undefined}
                    onPointerDown={(e) => startLaneDrag(tr.id, e)}
                    // Sampler: een sample of take op de kop (op de baan blijft het een region).
                    onDragOver={(e) => {
                      // Een instrument of effect uit de browser op de kop (docs/layers.md): zoals op de baan.
                      if (deviceOver(e, tr.id)) {
                        setDropBar(null);
                        setDropLane(e.defaultPrevented ? tr.id : null);
                        return;
                      }
                      if (isGroup || !samplerDrag(e.dataTransfer)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "copy";
                      setHeadDrop(tr.id);
                    }}
                    onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && (setHeadDrop(null), setDropLane(null))}
                    onDrop={(e) => {
                      const device = readDevice(e.dataTransfer);
                      if (device) {
                        e.preventDefault();
                        setDropLane(null);
                        const slot = (e.target as Element).closest<HTMLElement>("[data-ins]");
                        return applyDevice(tr.id, device, e, slot ? Number(slot.dataset.ins) : undefined);
                      }
                      if (isGroup || !samplerDrag(e.dataTransfer)) return;
                      e.preventDefault();
                      setHeadDrop(null);
                      void makeSampler(tr.id, e.dataTransfer);
                    }}
                    onDoubleClick={(e) => {
                      // Dubbelklik op een lege plek: een groep klapt in of uit, een spoor opent of sluit de inspector.
                      if ((e.target as Element).closest("button, input, select, .mslider, .name, .nm, .knob, .mfader")) return;
                      if (isGroup) return updateTrack(tr.id, (x) => void (x.collapsed ? delete x.collapsed : (x.collapsed = true)));
                      setLayout(togglePanel(layoutNow(), "inspector"));
                    }}
                    onContextMenu={(e) => {
                      // Knoppen en velden hebben hun eigen menu; dit is voor de rest van de kop.
                      if ((e.target as Element).closest("button:not(.th-in, .th-takes), input, select, .mslider")) return;
                      ctx.open(e, [
                        { kind: "title", label: `${s.trackMenuTitle.toUpperCase()}: ${tr.name}` },
                        pinItem(tr.id),
                        ...renameItem(tr.id),
                        // Een map (docs/folders.md) heeft geen geluid: geen automation, fase, solo safe of presets.
                        ...(folder ? [] : [
                        { label: s.autoShow, checked: !!autoLanes[tr.id], onClick: () => toggleAuto(tr.id) },
                        autoModeMenu(tr.id),
                        { label: s.partNames.phase, checked: !!tr.phase, onClick: () => updateTrack(tr.id, (x) => void (x.phase ? delete x.phase : (x.phase = true))) },
                        ...((tr.kind ?? "audio") === "audio" ? [{ label: s.recSafe, checked: !!tr.recSafe, onClick: () => updateTrack(tr.id, (x) => { if (x.recSafe) delete x.recSafe; else { x.recSafe = true; x.armed = false; } }) }] : []),
                        { label: s.soloSafe, checked: !!data.soloSafe?.includes(tr.id), onClick: () => update((d) => {
                          const list = new Set(d.soloSafe ?? []);
                          if (list.has(tr.id)) list.delete(tr.id); else list.add(tr.id);
                          d.soloSafe = [...list];
                        }) },
                        ] as MenuItem[]),
                        // Het instrument kiezen (de drumkit, de synth of een plug-in) maakt er een instrumentspoor van. Na dit menu, want dat sluit na de klik.
                        ...(isGroup || vca ? [] : [{ label: `${s.instrumentWord}…`, hint: instrumentOf(tr, data) ? instrumentName(instrumentOf(tr, data)!) : undefined, onClick: () => void setTimeout(() => openInstrumentMenu(e, tr)) }]),
                        ...(isGroup
                          ? ([
                              { kind: "sep" },
                              ...(folder ? [] : [{ label: s.editTogether, checked: !!tr.editTogether, hint: s.editTogetherHint, onClick: () => updateTrack(tr.id, (x) => void (x.editTogether ? delete x.editTogether : (x.editTogether = true))) }] as MenuItem[]),
                              { label: folder ? FOLDERS.unfolder : s.ungroup, hint: folder ? undefined : s.ungroupHint, onClick: () => ungroup(tr.id) },
                            ] as MenuItem[])
                          : vca ? vcaItems(tr) : ([
                              ...vcaItems(tr),
                              { kind: "sep" },
                              { kind: "title", label: s.groupTitle.toUpperCase() },
                              { label: s.noGroup, checked: !tracks.some((g) => g.id === tr.group && isBox(g)), onClick: () => setGroup(tr.id, null) },
                              ...tracks.filter((g) => isBox(g)).map((g) => ({ label: g.name, hint: isFolder(g) ? FOLDERS.word : undefined, checked: tr.group === g.id, onClick: () => setGroup(tr.id, g.id) })),
                              { label: s.newGroupWith, onClick: () => addTrack(false, "group", [tr.id]) },
                              { label: FOLDERS.newWith, onClick: () => addTrack(false, "folder", chosen.has(tr.id) ? [...chosen].filter((id) => !isBox(tracks.find((t) => t.id === id))) : [tr.id]) },
                            ] as MenuItem[])),
                        { kind: "sep" },
                        ...freezeItems(tr),
                        ...chordItems(tr.id),
                        ...(regionsOf(data, takes, tr.id, firstTrackId).length ? [{ label: STT.trackMenu, onClick: () => void transcribe(regionsOf(data, takes, tr.id, firstTrackId).filter((x) => !x.mute).map((r) => ({ trackId: tr.id, r }))) }] : []),
                        { kind: "sep" },
                        (() => {
                          const ids = chosen.has(tr.id) ? [...chosen] : [tr.id];
                          return { label: ids.length > 1 ? s.duplicateTracks(ids.length) : s.duplicateTrack, hint: s.duplicateHint, onClick: () => duplicateTracks(ids, false) };
                        })(),
                        ...(isGroup ? [] : [(() => {
                          const ids = chosen.has(tr.id) ? [...chosen] : [tr.id];
                          return { label: s.duplicateWithRegions, onClick: () => duplicateTracks(ids, true) };
                        })()]),
                        ...(folder ? [] : [{ kind: "sep" } as MenuItem, ...stripPresetItems(tr.id)]),
                        { kind: "sep" },
                        (() => {
                          const ids = chosen.has(tr.id) ? [...chosen] : [tr.id];
                          return isHiddenTrack(tr)
                            ? { label: s.showTrackMenu, onClick: () => setTracksHidden(ids, false) }
                            : { label: ids.length > 1 ? s.hideTracksMenu(ids.length) : s.hideTrackMenu, onClick: () => setTracksHidden(ids, true) };
                        })(),
                        ...(isGroup
                          ? ([
                              { label: folder ? FOLDERS.deleteKeep : s.deleteGroupKeep, onClick: () => deleteTracks([tr.id]) },
                              { label: folder ? FOLDERS.deleteAll : s.deleteGroupAll, danger: true, onClick: () => deleteTracks([tr.id], true) },
                            ] as MenuItem[])
                          : ([
                              (() => {
                                const ids = chosen.has(tr.id) ? [...chosen] : [tr.id];
                                return { label: ids.length > 1 ? s.deleteTracksMenu(ids.length) : s.deleteTrackMenu, danger: true, onClick: () => deleteTracks(ids) };
                              })(),
                            ] as MenuItem[])),
                        { kind: "sep" },
                        { label: `${CZ.title}…`, onClick: () => openCustomize("header") },
                      ]);
                    }}
                  >
                    {resizer(tr)}
                    <span
                      className="cb pick"
                      style={{ background: color }}
                      title={s.trackColor}
                      onClick={(e) => {
                        e.stopPropagation();
                        openColorPick(tr.id, e);
                      }}
                    />
                    <TrackHeadBody
                      size={headSize(heightOf(tr))}
                      height={heightOf(tr)}
                      name={<>
                      {renaming?.id === tr.id && renaming.at === "head" ? (
                        <input
                          className="name edit"
                          defaultValue={tr.name}
                          autoFocus
                          maxLength={40}
                          onClick={(e) => e.stopPropagation()}
                          onFocus={(e) => e.target.select()}
                          onBlur={(e) => {
                            setRenaming(null);
                            const v = e.target.value.trim();
                            if (v && v !== tr.name) updateTrack(tr.id, (x) => void (x.name = v));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                            if (e.key === "Escape") setRenaming(null);
                          }}
                        />
                      ) : null}
                      {renaming?.id === tr.id && renaming.at === "head" && isGroup && (
                        <div className="gpresets" onClick={(e) => e.stopPropagation()}>
                          <span>{s.groupNameHint}</span>
                          <div>
                            {s.groupPresets.map((name) => (
                              <button
                                key={name}
                                className="b dark"
                                // Meteen bij het indrukken: de studio haalt bij elke klik de focus uit
                                // tekstvelden, en dan is het naamveld (en deze knop) al weg voor de klik.
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  updateTrack(tr.id, (x) => void (x.name = name));
                                  setRenaming(null);
                                }}
                              >{name}</button>
                            ))}
                          </div>
                        </div>
                      )}
                      {renaming?.id === tr.id && renaming.at === "head" ? null : (
                        <div className="name" title={s.renameHint} {...(selected === tr.id ? hot.hk("renameTrack") : {})} onDoubleClick={(e) => { e.stopPropagation(); setRenaming({ id: tr.id, at: "head" }); }}>
                          {revealHidden && <Eye on={!tr.hidden} title={tr.hidden ? s.eyeShow : s.eyeHide} onToggle={() => setTracksHidden(chosen.has(tr.id) ? [...chosen] : [tr.id], !tr.hidden)} />}
                          {folder && <svg className="foldico" viewBox="0 0 12 10" aria-hidden><path d="M0.5 1.5h4l1 1.2h6v6.8h-11z" fill="none" stroke="currentColor" /></svg>}
                          {vca && <span className="vcatag">{VCA.word}</span>}
                          <span className="nm">{tr.name}</span>
                          {pinned.includes(tr.id) && <PinMark onClick={() => togglePin([tr.id])} />}
                          {freezeState(tr) && <FrozenMark state={freezeState(tr)!} onClick={(e) => ctx.open(e, freezeItems(tr))} />}
                          {tr.stereo && <span className="st" title={s.stereoTrack}>st</span>}
                        </div>
                      )}
                      </>}
                      slots={{
                        ...headExtras(tr),
                        ...((tr.kind ?? "audio") === "audio" && !isAux(data, tr) && !playsKit(tr, data)
                          ? { rec: czPart("rec", parts.rec && recButtons(tr, { rec: true })), monitor: czPart("monitor", parts.monitor && recButtons(tr, { monitor: true })) }
                          : {}),
                        solo: czPart("solo", parts.solo && soloMute(tr.id, { solo: true })),
                        mute: czPart("mute", parts.mute && soloMute(tr.id, { mute: true })),
                        phase: czPart("phase", !folder && !vca && parts.phase && phaseButton(tr)),
                        extra: isGroup ? (
                          <button
                            className={`b lanes ${tr.collapsed ? "" : "on"}`}
                            title={tr.collapsed ? s.groupExpand : s.groupCollapse}
                            onClick={(e) => { e.stopPropagation(); updateTrack(tr.id, (x) => void (x.collapsed ? delete x.collapsed : (x.collapsed = true))); }}
                          >
                            <svg className="ico" viewBox="0 0 10 10"><path d={tr.collapsed ? "M3 1v8l5-4z" : "M1 3h8L5 8z"} fill="currentColor" /></svg>
                          </button>
                        ) : tr.drums && instrumentOf(tr, data) ? (
                          <button
                            className={`b grid ${drumEditor === tr.id ? "on" : ""}`}
                            title={s.editPattern}
                            onClick={(e) => { e.stopPropagation(); setDrumEditor(drumEditor === tr.id ? null : tr.id); }}
                          >
                            <svg className="ico" viewBox="0 0 12 12">{[0, 4, 8].flatMap((y) => [0, 4, 8].map((x) => <rect key={`${x}${y}`} x={x} y={y} width="3" height="3" fill="currentColor" />))}</svg>
                          </button>
                        ) : instrumentOf(tr, data) ? (
                          <button
                            className={`b grid ${midiEdit?.trackId === tr.id ? "on" : ""}`}
                            title={s.editNotes}
                            onClick={(e) => { e.stopPropagation(); toggleMidiEditor(tr.id); }}
                          >
                            <svg className="ico" viewBox="0 0 12 12"><rect x="0.5" y="1" width="11" height="10" rx="1" fill="none" stroke="currentColor" /><path d="M3.5 1v6M6 1v6M8.5 1v6" stroke="currentColor" strokeWidth="1.6" /></svg>
                          </button>
                        ) : czPart("lanes", parts.lanes && (
                          <button
                            className={`b lanes ${openTakes[tr.id] ? "on" : ""}`}
                            title={s.showTakes}
                            disabled={!own.length}
                            onClick={(e) => { e.stopPropagation(); setOpenTakes((m) => ({ ...m, [tr.id]: !m[tr.id] })); }}
                          >
                            <svg className="ico" viewBox="0 0 10 10"><path d={openTakes[tr.id] ? "M1 3h8L5 8z" : "M3 1v8l5-4z"} fill="currentColor" /></svg>
                          </button>
                        )),
                        input: czPart("input", (tr.kind ?? "audio") === "audio" && parts.input && (isAux(data, tr) ? <span className="th-aux">{SENDS.aux}</span> : instrumentOf(tr, data) ? instrumentButton(tr) : inputSelect(tr, "th-in num"))),
                        takes: czPart("takeCount", (tr.kind ?? "audio") === "audio" && parts.takeCount && !isAux(data, tr) && (
                          <TakesChip
                            count={own.length}
                            label={s.takes(own.length)}
                            hidden={(tr.hiddenTakes?.length ?? 0) > 0 ? s.hiddenCount(tr.hiddenTakes!.length) : undefined}
                            open={!!openTakes[tr.id]}
                            disabled={!own.length}
                            title={s.showTakes}
                            onClick={(e) => { e.stopPropagation(); setOpenTakes((m) => ({ ...m, [tr.id]: !m[tr.id] })); }}
                          />
                        )),
                        pan: czPart("pan", !folder && !vca && parts.pan && (
                          <div className="th-pan" title={s.panHint2}>
                            <Knob value={tr.pan ?? 0} title={s.panHint2} auto={autoId(tr.id, "pan")} onChange={(v) => updateTrack(tr.id, (x) => void (x.pan = v))} />
                            <AutoNum className="pv" value={tr.pan ?? 0} format={formatPan} auto={autoId(tr.id, "pan")} />
                          </div>
                        )),
                        fader: czPart("volume", !folder && parts.volume && (
                          <MeterFader
                            db={tr.volumeDb ?? 0}
                            inHeader
                            sources={vca ? noMeter : trackMeter(tr)}
                            title={s.volHint}
                            auto={autoId(tr.id, "volume")}
                            onChange={(v) => updateTrack(tr.id, (x) => void (x.volumeDb = v))}
                          />
                        )),
                        inserts: czPart("inserts", !folder && !vca && parts.inserts && <TrackInserts {...insertProps(tr.id)} s={s} />),
                        meter: !folder && !vca && <HeadMeter sources={trackMeter(tr)} color={color} />,
                      }}
                    />
                  </div>
                  )} />
                  <div
                    className={`tl ${dropLane === tr.id ? "drop" : ""}`}
                    style={{ width, height: heightOf(tr) }}
                    {...tlProps}
                    onDoubleClick={(e) => {
                      // Dubbelklik op een lege plek van een gewoon spoor: een MIDI-blok (het spoor krijgt zo een instrument).
                      // Op een region gaat hij door (de audio-editor); op een MIDI- of drumblok heeft dat blok zijn eigen dubbelklik.
                      const onClip = (e.target as HTMLElement).closest(".clip");
                      if (!hasRegions(tr) || recording || (onClip && !onClip.classList.contains("rg"))) return;
                      const box = e.currentTarget.getBoundingClientRect();
                      const raw = Math.max(0, (e.clientX - box.left) / barW);
                      // Ligt er al iets, dan geen nieuw blok eroverheen: het blok wordt tussen de twee klikken
                      // soms opnieuw getekend en dan komt de dubbelklik hier binnen in plaats van bij het blok
                      // (een nieuw leeg blok sneed zo het oude bij en de piano roll opende leeg).
                      const hit = clipsIn(data, tr.id).find((c) => raw >= c.start && raw < c.start + c.bars);
                      if (hit) {
                        setSelected(tr.id);
                        setSelClip({ trackId: tr.id, id: hit.id });
                        if (isDrumClip(hit)) {
                          setPatternOf((m) => ({ ...m, [tr.id]: hit.patternId }));
                          setDrumEditor(tr.id);
                        } else setMidiEdit({ trackId: tr.id, clipId: hit.id });
                        return;
                      }
                      // Dubbelklik op een region: de audio-editor (docs/audioeditor.md), zoals in Logic en Ableton.
                      const onRegion = regionsOf(data, takes, tr.id, firstTrackId).filter((r) => raw >= r.start && raw < regionEnd(r, rtime)).pop();
                      if (onRegion) {
                        setSelected(tr.id);
                        setSelRegion({ trackId: tr.id, id: onRegion.id });
                        openAudioEditor(tr.id, onRegion);
                        return;
                      }
                      const at = Math.floor(raw);
                      const id = crypto.randomUUID();
                      editAnyClips(tr.id, (l) => placeClip(l, { id, start: at, bars: 1, notes: [] } as MidiClip, tmap));
                      setSelected(tr.id);
                      setSelClip({ trackId: tr.id, id });
                      setMidiEdit({ trackId: tr.id, clipId: id });
                    }}
                    onContextMenu={(e) => {
                      // Rechtsklik op een lege plek van de baan (een region of blok opent zijn eigen menu en stopt hier).
                      if (!hasRegions(tr) || recording) return;
                      const box = e.currentTarget.getBoundingClientRect();
                      const raw = Math.max(0, (e.clientX - box.left) / barW);
                      const at = mouseHolds(e, "free") ? raw : snap(raw, gridSnap, tmap);
                      ctx.open(e, [
                        { kind: "title", label: tr.name.toUpperCase() },
                        { label: s.importAudioMenu, onClick: () => askImport(tr.id, at) },
                        { label: s.newMidiClip, onClick: () => {
                          const id = crypto.randomUUID();
                          editAnyClips(tr.id, (l) => placeClip(l, { id, start: Math.floor(raw), bars: 1, notes: [] } as MidiClip, tmap));
                          setSelected(tr.id);
                          setSelClip({ trackId: tr.id, id });
                          setMidiEdit({ trackId: tr.id, clipId: id });
                        } },
                      ]);
                    }}
                    onDragOver={(e) => {
                      // Een patroon uit de sequencer: een lijn waar het blok begint (een spoor zonder kit: een nieuw drumspoor).
                      if (patternOver(e, tr.id)) {
                        if (!tr.drums) {
                          if (dropLane !== null) setDropLane(null);
                          return;
                        }
                        setDropLane(tr.id);
                        const box = e.currentTarget.getBoundingClientRect();
                        const raw = Math.max(0, (e.clientX - box.left) / barW);
                        setDropBar(mouseHolds(e, "free") ? raw : snap(raw, gridSnap, tmap));
                        return;
                      }
                      // Een instrument of effect geldt het hele spoor: geen lijn, het label zegt wat er gebeurt.
                      if (deviceOver(e, tr.id)) {
                        if (dropBar !== null) setDropBar(null);
                        const on = e.defaultPrevented ? tr.id : null;
                        if (dropLane !== on) setDropLane(on);
                        return;
                      }
                      if (!audioOver(e, tr.id)) return;
                      setDropLane(tr.id);
                      // De lijn staat waar het geluid komt (op het raster, Alt vrij).
                      const box = e.currentTarget.getBoundingClientRect();
                      const raw = Math.max(0, (e.clientX - box.left) / barW);
                      setDropBar(mouseHolds(e, "free") ? raw : snap(raw, gridSnap, tmap));
                    }}
                    onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && (setDropLane(null), setDropBar(null))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDropLane(null);
                      setDropBar(null);
                      if (e.dataTransfer.types.includes(PATTERN_DRAG)) {
                        const box = e.currentTarget.getBoundingClientRect();
                        const raw = Math.max(0, (e.clientX - box.left) / barW);
                        return dropPattern(e.dataTransfer, tr.id, mouseHolds(e, "free") ? raw : snap(raw, gridSnap, tmap));
                      }
                      const device = readDevice(e.dataTransfer);
                      if (device) return applyDevice(tr.id, device, e);
                      const takeId = e.dataTransfer.getData(TAKE_DRAG);
                      if (takeId) {
                        const take = clipTakeOf(takeId);
                        const box = e.currentTarget.getBoundingClientRect();
                        if (take) placeTakeAt(take, tr.id, Math.max(0, (e.clientX - box.left) / barW));
                        return;
                      }
                      const sample = e.dataTransfer.getData(SAMPLE_DRAG);
                      if (sample) {
                        const box = e.currentTarget.getBoundingClientRect();
                        const at = Math.max(0, (e.clientX - box.left) / barW);
                        setSelected(tr.id);
                        void fileAt(sample).then((f) => f && importFiles([f], tr.id, at));
                        return;
                      }
                      const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("audio/") || isVideoFile(f) || /\.(wav|aiff?|mp3|flac|ogg|m4a|aac|midi?|musicxml|mxl|xml|gpx?|gp[345])$/i.test(f.name));
                      if (!files.length) return;
                      const box = e.currentTarget.getBoundingClientRect();
                      setSelected(tr.id);
                      void importFiles(files, tr.id, Math.max(0, (e.clientX - box.left) / barW));
                    }}
                  >
                    <div className="grid" style={{ background: gridBg }} />
                    {dropLane === tr.id && dropBar !== null && <div className="dropline" style={{ left: dropBar * barW }} />}
                    {tr.drums && instrumentOf(tr, data) && (
                      <div
                        className="drumhit"
                        onDoubleClick={(e) => {
                          const box = e.currentTarget.getBoundingClientRect();
                          const kit = tr.drums!;
                          const pid = patternOf[tr.id] ?? kit.patterns[0].id;
                          const pat = kit.patterns.find((p) => p.id === pid) ?? kit.patterns[0];
                          const at = Math.floor((e.clientX - box.left) / barW);
                          const id = crypto.randomUUID();
                          editClips(tr.id, (l) => placeClip(l, { id, patternId: pat.id, start: at, bars: Math.max(1, patternBars(pat)) }, tmap));
                          setSelClip({ trackId: tr.id, id });
                        }}
                      />
                    )}
                    {hasRegions(tr) && (
                      <>
                        {(data.midiClips?.[tr.id] ?? []).map((c) => (
                          <MidiClipView
                            key={c.id}
                            clip={c}
                            map={tmap}
                            linkCount={aliasCount(data, c.link)}
                            name={instrumentName(instrumentOf(tr, data) ?? undefined)}
                            color={color}
                            barW={barW}
                            grid={gridSnap}
                            gridRel={!!editMode.gridRel}
                            selected={selClip?.id === c.id || inMulti(keyC(tr.id, c.id)) || inRange(tr.id, c.start, c.start + c.bars)}
                            follow={followOf(keyC(tr.id, c.id))}
                            onDrag={(d) => inMulti(keyC(tr.id, c.id)) && setGroupDrag(d === null ? null : { key: keyC(tr.id, c.id), d })}
                            hint={s.midiClipHint}
                            onSelect={() => {
                              pickItem(keyC(tr.id, c.id));
                              setSelected(tr.id);
                              setSelRegion(null);
                              setSelClip({ trackId: tr.id, id: c.id });
                              if (midiEdit?.trackId === tr.id) setMidiEdit({ trackId: tr.id, clipId: c.id });
                            }}
                            onCommit={(next) => {
                              if (inMulti(keyC(tr.id, c.id)) && next.bars === c.bars && next.start !== c.start) {
                                moveMulti(next.start - c.start);
                                setGroupDrag(null);
                                return;
                              }
                              if (inMulti(keyC(tr.id, c.id)) && (next.start !== c.start || next.bars !== c.bars)) return trimMulti(keyC(tr.id, c.id), next.start !== c.start ? "start" : "end", next.start !== c.start ? next.start : next.start + next.bars, null, next);
                              if (editMode.shuffle && (next.start !== c.start || next.bars !== c.bars)) return shuffleClip(tr.id, c, next);
                              setSelClip({ trackId: tr.id, id: next.id });
                              editAnyClips(tr.id, (l) => placeClip(l.filter((x) => x.id !== next.id), next, tmap));
                            }}
                            onOpen={() => {
                              setSelected(tr.id);
                              setMidiEdit({ trackId: tr.id, clipId: c.id });
                            }}
                            onMenu={(e) => {
                              setSelClip({ trackId: tr.id, id: c.id });
                              ctx.open(e, [
                                { label: s.editNotes, onClick: () => setMidiEdit({ trackId: tr.id, clipId: c.id }) },
                                { kind: "sep" as const },
                                {
                                  label: s.cmds.split,
                                  disabled: !(cursor > c.start + 1e-6 && cursor < c.start + c.bars - 1e-6),
                                  hint: hot.label("split"),
                                  onClick: () => {
                                    const parts = splitClip(c, cursor, crypto.randomUUID(), tmap);
                                    if (!parts) return;
                                    editAnyClips(tr.id, (l) => [...l.filter((x) => x.id !== c.id), ...parts].sort((p, q) => p.start - q.start));
                                    setSelClip({ trackId: tr.id, id: parts[1].id });
                                  },
                                },
                                {
                                  label: s.duplicateBlock,
                                  hint: hot.label("duplicate"),
                                  onClick: () => {
                                    const nid = crypto.randomUUID();
                                    editAnyClips(tr.id, (l) => placeClip(l, { ...c, id: nid, start: c.start + c.bars, notes: c.notes.map((n) => ({ ...n })) }, tmap));
                                    setSelClip({ trackId: tr.id, id: nid });
                                    setMulti(new Set());
                                  },
                                },
                                { label: s.deleteBlock, hint: hot.label("clear"), onClick: () => editAnyClips(tr.id, (l) => l.filter((x) => x.id !== c.id)) },
                                // Takes per lusronde (stap 5b): kiezen welke ronde klinkt, of alle samen.
                                ...("notes" in c && c.laps && c.laps.length > 1
                                  ? [
                                      { kind: "sep" as const },
                                      {
                                        kind: "choice" as const,
                                        label: MIDI_IN.laps,
                                        value: c.lap ?? c.laps.length - 1,
                                        onPick: (v: number | string) => editAnyClips(tr.id, (l) => l.map((x) => (x.id === c.id && "notes" in x ? pickLap(x, Number(v)) : x)), "Choose lap"),
                                        options: [...c.laps.map((_, k) => ({ value: k, label: String(k + 1) })), { value: -1, label: MIDI_IN.allLaps }],
                                      },
                                    ]
                                  : []),
                                { kind: "sep" as const },
                                ...("notes" in c
                                  ? [
                                      {
                                        label: PR.duplicateAlias,
                                        onClick: () =>
                                          editAnyClips(tr.id, (l) => {
                                            const { original, alias } = makeAlias(c, crypto.randomUUID());
                                            return [...l.map((x) => (x.id === c.id ? original : x)), alias];
                                          }, "Duplicate as alias"),
                                      },
                                      ...(c.link ? [{ label: PR.makeUnique(aliasCount(data, c.link)), onClick: () => editAnyClips(tr.id, (l) => l.map((x) => (x.id === c.id && "notes" in x ? makeUnique(x) : x)), "Make unique") }] : []),
                                    ]
                                  : []),
                                ...("notes" in c && new Set(c.notes.map((n) => n.pitch)).size > 1 ? [{ label: PR.splitPitch, onClick: () => splitClipByPitch(tr.id, c.id) }] : []),
                                { label: MIDI_IN.exportMid, onClick: () => saveFile(new Blob([writeSmf(c, tmap.bpmAt(c.start), tr.name) as Uint8Array<ArrayBuffer>], { type: "audio/midi" }), `${tr.name || "MIDI"}.mid`) },
                                ...padCopyItems(keyC(tr.id, c.id)),
                                ...("notes" in c ? [{ label: SV.send, onClick: () => sendToSession(tr.id, { clip: c as MidiClip }) }] : []),
                              ]);
                            }}
                          />
                        ))}
                      </>
                    )}
                    {(() => {
                      // Wat de baan tekent (LaneCanvas): het overzicht van een groep, drumblokken en regions.
                      const items: LaneItem[] = [];
                      if (isGroup) {
                        const members = ordered.filter((o) => o.tr.group === tr.id);
                        const rowH = heightOf(tr) / Math.max(1, members.length);
                        members.forEach(({ tr: m, i: mi }, k) => {
                          const mc = trackColor(m.color, mi, pal);
                          const blocks = isClipTrack(m)
                            ? clipsIn(data, m.id).map((c) => ({ id: c.id, at: c.start, len: c.bars }))
                            : isBox(m) ? [] : regionsOf(data, takes, m.id, firstTrackId).map((r) => ({ id: r.id, at: r.start, len: regionEnd(r, rtime) - r.start }));
                          for (const bl of blocks) items.push({ kind: "block", id: `${m.id}-${bl.id}`, at: bl.at, len: bl.len, top: k * rowH + 2, height: Math.max(2, rowH - 3), color: mc });
                        });
                      }
                      if (tr.drums) {
                        for (const c of data.drumClips?.[tr.id] ?? []) {
                          items.push({
                            kind: "drum", id: c.id, clip: c, ...(tmap.meters.length ? { map: tmap } : {}), pattern: tr.drums.patterns.find((p) => p.id === c.patternId), pads: tr.drums.pads,
                            selected: selClip?.id === c.id || inMulti(keyC(tr.id, c.id)) || inRange(tr.id, c.start, c.start + c.bars),
                            follow: followOf(keyC(tr.id, c.id)),
                          });
                        }
                      }
                      const takeById = new Map(takes.map((t) => [t.id, t]));
                      for (const r of regs) {
                        items.push({
                          kind: "region", id: r.id, region: r, rt: rtime, take: takeById.get(r.takeId),
                          ...(cstyle.takeColors && own.length > 1 && takeCol.has(r.takeId) ? { tint: takeCol.get(r.takeId) } : {}),
                          selected: selRegion?.id === r.id || inMulti(keyR(tr.id, r.id)) || inRange(tr.id, r.start, regionEnd(r, rtime)),
                          follow: followOf(keyR(tr.id, r.id)),
                        });
                      }
                      if (!items.length) return null;
                      return (
                        <LaneCanvas
                          gainEdit={gainEdit}
                          items={items}
                          color={color}
                          barW={barW}
                          height={heightOf(tr)}
                          viewW={viewW}
                          scale={layout.waveform ?? "db"}
                          rev={audioRev}
                          keep={(it) => it.kind !== "block" && it.selected}
                          renderHit={(it) => {
                            if (it.kind === "drum") {
                              const c = it.clip;
                              return (
                      <DrumClipView
                        canvas
                        key={c.id}
                        clip={c}
                        map={tmap}
                        pattern={tr.drums!.patterns.find((p) => p.id === c.patternId)}
                        pads={tr.drums!.pads}
                        color={color}
                        barW={barW}
                        grid={gridSnap}
                        gridRel={!!editMode.gridRel}
                        selected={it.selected}
                        follow={it.follow}
                        onDrag={(d) => inMulti(keyC(tr.id, c.id)) && setGroupDrag(d === null ? null : { key: keyC(tr.id, c.id), d })}
                        hint={s.drumLaneHint}
                        onSelect={() => {
                          pickItem(keyC(tr.id, c.id));
                          setSelected(tr.id);
                          setSelRegion(null);
                          setSelClip({ trackId: tr.id, id: c.id });
                        }}
                        onCommit={(next) => {
                          if (inMulti(keyC(tr.id, c.id)) && next.bars === c.bars && next.start !== c.start) {
                            moveMulti(next.start - c.start);
                            setGroupDrag(null);
                            return;
                          }
                          if (inMulti(keyC(tr.id, c.id)) && (next.start !== c.start || next.bars !== c.bars)) return trimMulti(keyC(tr.id, c.id), next.start !== c.start ? "start" : "end", next.start !== c.start ? next.start : next.start + next.bars, null, next);
                          if (editMode.shuffle && (next.start !== c.start || next.bars !== c.bars)) return shuffleClip(tr.id, c, next);
                          setSelClip({ trackId: tr.id, id: next.id });
                          editClips(tr.id, (l) => placeClip(l.filter((x) => x.id !== next.id), next, tmap));
                        }}
                        onOpen={() => {
                          setSelected(tr.id);
                          setPatternOf((m) => ({ ...m, [tr.id]: c.patternId }));
                          setDrumEditor(tr.id);
                        }}
                        onMenu={(e) => {
                          setSelClip({ trackId: tr.id, id: c.id });
                          ctx.open(e, [
                            { kind: "title", label: s.patternWord.toUpperCase() },
                            ...tr.drums!.patterns.map((p) => ({
                              label: s.usePattern(p.name),
                              checked: p.id === c.patternId,
                              onClick: () => editClips(tr.id, (l) => l.map((x) => (x.id === c.id ? { ...x, patternId: p.id } : x))),
                            })),
                            { kind: "sep" as const },
                            {
                              label: s.cmds.split,
                              disabled: !(cursor > c.start + 1e-6 && cursor < c.start + c.bars - 1e-6),
                              hint: hot.label("split"),
                              onClick: () => {
                                const parts = splitClip(c, cursor, crypto.randomUUID(), tmap);
                                if (!parts) return;
                                editClips(tr.id, (l) => [...l.filter((x) => x.id !== c.id), ...parts].sort((p, q) => p.start - q.start));
                                setSelClip({ trackId: tr.id, id: parts[1].id });
                              },
                            },
                            { label: s.editPattern, onClick: () => { setPatternOf((m) => ({ ...m, [tr.id]: c.patternId })); setDrumEditor(tr.id); } },
                            {
                              label: s.duplicateBlock,
                              hint: hot.label("duplicate"),
                              onClick: () => {
                                const nid = crypto.randomUUID();
                                editClips(tr.id, (l) => placeClip(l, { ...c, id: nid, start: c.start + c.bars }, tmap));
                                setSelClip({ trackId: tr.id, id: nid });
                                setMulti(new Set());
                              },
                            },
                            { label: s.deleteBlock, hint: hot.label("clear"), onClick: () => editClips(tr.id, (l) => l.filter((x) => x.id !== c.id)) },
                          ]);
                        }}
                      />
                              );
                            }
                            if (it.kind !== "region") return null;
                            const r = it.region;
                            return (
                      <RegionClip
                        canvas
                        gainEdit={gainEdit}
                        key={r.id}
                        region={r}
                        take={it.take}
                        color={color}
                        barW={barW}
                        rt={rtime}
                        h={heightOf(tr)}
                        grid={gridSnap}
                        gridRel={!!editMode.gridRel}
                        rev={audioRev}
                        selected={it.selected}
                        follow={it.follow}
                        onDrag={(d) => inMulti(keyR(tr.id, r.id)) && setGroupDrag(d === null ? null : { key: keyR(tr.id, r.id), d })}
                        hint={s.regionHint}
                        missingLabel={s.notOnThisComputer}
                        locateLabel={s.locate}
                        onSelect={(at) => {
                          if (playing) stop();
                          pickItem(keyR(tr.id, r.id));
                          setSelected(tr.id);
                          setSelRegion({ trackId: tr.id, id: r.id });
                          setSel(null);
                          setCursor(snap(at, gridSnap, tmap));
                        }}
                        onCommit={(next, mode) => {
                          // Deel van een selectie: alles schuift even ver mee.
                          if (mode === "move" && inMulti(keyR(tr.id, r.id))) {
                            moveMulti(next.start - r.start);
                            setGroupDrag(null);
                            return;
                          }
                          if ((mode === "trimStart" || mode === "trimEnd") && inMulti(keyR(tr.id, r.id))) {
                            trimMulti(keyR(tr.id, r.id), mode === "trimStart" ? "start" : "end", mode === "trimStart" ? next.start : regionEnd(next, rtime), next, null);
                            return;
                          }
                          if (editMode.shuffle && (mode === "move" || mode === "trimStart" || mode === "trimEnd" || mode === "stretchStart" || mode === "stretchEnd")) {
                            shuffleRegion(tr.id, r, next, mode);
                            return;
                          }
                          setSelRegion({ trackId: tr.id, id: next.id });
                          // Verplaatsen en bijsnijden schuiven wat eronder ligt opzij; fades en
                          // volume veranderen alleen deze region, zodat een crossfade blijft staan.
                          if (mode === "move" || mode === "trimStart" || mode === "trimEnd" || mode === "stretchStart" || mode === "stretchEnd") {
                            editRegions(tr.id, (l, d) =>
                              autoXfade
                                ? placeWithXfade(l, next, rtimeOf(d), XFADE, sourceSeconds, xfadeKind)
                                : place(l.filter((x) => x.id !== next.id), next, rtimeOf(d)),
                            );
                          } else if ((mode === "fadeIn" || mode === "fadeOut") && (inMulti(keyR(tr.id, r.id)) || editPartners(keyR(tr.id, r.id)).length)) {
                            fadeMulti(next, mode, keyR(tr.id, r.id));
                          } else {
                            editRegions(tr.id, (l) => l.map((x) => (x.id === next.id ? next : x)));
                          }
                        }}
                        onMenu={(e) => {
                          setSelected(tr.id);
                          setSelRegion({ trackId: tr.id, id: r.id });
                          ctx.open(e, regionMenu(tr.id, r));
                        }}
                        onLocate={() => {
                          locateFor.current = r.takeId;
                          setShowMissing(true);
                        }}
                      />
                            );
                          }}
                        />
                      );
                    })()}
                    {dropLane === tr.id && dropBar !== null && <div className="droph">{s.dropHere}</div>}
                    <div className="clip live" ref={(el) => void liveRegion.current.set(tr.id, el)} style={{ display: "none" }}>
                      <span className="cn">{s.recording}</span>
                    </div>
                    <canvas className="livewave" ref={(el) => void liveCanvas.current.set(tr.id, el)} style={{ width }} />
                  </div>
                </div>
                {autoLanes[tr.id] && (() => {
                  const o = autoOwner(tr.id);
                  const key = autoKeyOf(tr.id);
                  return (
                    <div className="lane trk autolane" data-auto={tr.id}>
                      <div className="hd">
                        <span className="cb" style={{ background: color, opacity: 0.45 }} />
                        <Select className="autosel" value={key} title={s.autoTitle} onChange={(e) => setAutoLanes((m) => ({ ...m, [tr.id]: e.target.value }))}>
                          {paramsOf(o.inserts, o.pan, o.sends, o.lanes, o.inst).map((p) => (
                            <option key={p.key} value={p.key}>{`${autoLabel(tr.id, p.key)}${isActive(o.lanes?.[p.key]) ? " •" : ""}`}</option>
                          ))}
                        </Select>
                        <button className={`b am am-${autoModeOf(tr.id)}`} onClick={(e) => { e.stopPropagation(); ctx.open(e, [autoModeMenu(tr.id)]); }}>{AUTO_MODE_LABEL[autoModeOf(tr.id)]}</button>
                        <button className="b" title={s.autoClose} onClick={() => toggleAuto(tr.id, false)}>×</button>
                      </div>
                      <div className="tl" style={{ width, height: AUTO_H }}>
                        <div className="grid" style={{ background: gridBg }} />
                        {autoLaneEl(tr.id, color, AUTO_H)}
                      </div>
                    </div>
                  );
                })()}
                {openTakes[tr.id] && (
                    <div className={`lane trk take compbar cs-${layout.comping ?? "ohmydaw"}`}>
                      <div className="hd" onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        ctx.open(e, [{ kind: "choice", label: s.compingStyle, options: COMP_STYLES.map((id) => ({ label: COMP_STYLE[id].name, value: id })), value: layout.comping ?? "ohmydaw", onPick: (v) => setLayout({ ...layoutNow(), comping: v as CompStyleId }) }]);
                      }}>
                        <span className="cb" style={{ background: color, opacity: 0.45 }} />
                        {cstyle.letters && <span className="cletter" title={cs.sets[cs.active].name}>{compLetter(cs.active)}</span>}
                        {renamingComp === tr.id ? (
                          <input
                            className="rn"
                            autoFocus
                            defaultValue={cs.sets[cs.active].name}
                            maxLength={40}
                            onFocus={(e) => e.target.select()}
                            onBlur={(e) => {
                              setRenamingComp(null);
                              editComps(tr.id, (d, cur) => renameComp(d, tr.id, cur, cs.active, e.target.value));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                              if (e.key === "Escape") setRenamingComp(null);
                            }}
                          />
                        ) : (
                          <Select
                            className="compsel"
                            value={cs.active}
                            title={s.compHint}
                            disabled={recording}
                            onDoubleClick={() => setRenamingComp(tr.id)}
                            onChange={(e) => editComps(tr.id, (d, cur) => switchComp(d, tr.id, cur, Number(e.target.value)))}
                          >
                            {cs.sets.map((x, i) => (
                              <option key={i} value={i}>{x.name}</option>
                            ))}
                          </Select>
                        )}
                        <button className="b" title={s.newComp} disabled={recording} onClick={() => editComps(tr.id, (d, cur) => newComp(d, tr.id, cur, compName))}>+</button>
                        <button className="b" title={s.renameComp} onClick={() => setRenamingComp(tr.id)}>
                          <svg className="ico" viewBox="0 0 12 12"><path d="M2 10l1-3 5-5 2 2-5 5zM7 3l2 2" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
                        </button>
                        <button
                          className="b"
                          title={s.deleteComp}
                          disabled={recording || cs.sets.length < 2}
                          onClick={async () => (await askConfirm(s.deleteCompAsk(cs.sets[cs.active].name), { danger: true, ok: s.askDelete, cancel: s.askCancel })) && editComps(tr.id, (d, cur) => deleteComp(d, tr.id, cur, cs.active))}
                        >×</button>
                      </div>
                      <div className="tl" style={{ width }}>
                        {hiddenN > 0 && (
                          <button className={`b dark showhidden ${showHidden[tr.id] ? "on" : ""}`} onClick={() => setShowHidden((m) => ({ ...m, [tr.id]: !m[tr.id] }))}>
                            {showHidden[tr.id] ? s.hideHidden : s.showHidden(hiddenN)}
                          </button>
                        )}
                      </div>
                    </div>
                )}
                {openTakes[tr.id] && laneOrder(own, cstyle.newestFirst).filter((tk) => showHidden[tr.id] || !tr.hiddenTakes?.includes(tk.id)).map((tk) => {
                  const r = takeRange(tk);
                  const k = own.indexOf(tk);
                  const tcolor = takeCol.get(tk.id) ?? color;
                  const pv = picking && picking.takeId === tk.id ? picking : null;
                  const swipe = cstyle.apply === "swipe";
                  // Wat uit deze take klinkt licht op; tijdens vegen het geveegde stuk. Promote-stijlen: het gekozen stuk.
                  const sel = takeSel && takeSel.takeId === tk.id ? takeSel : null;
                  const lit: [number, number][] | undefined = cstyle.unused === "none"
                    ? undefined
                    : pv && swipe && Math.abs(pv.to - pv.from) > 1e-6 ? [[Math.min(pv.from, pv.to), Math.max(pv.from, pv.to)]] : litSpans(regs, tk.id, rtime);
                  const chosen: [number, number] | null = pv && !swipe && Math.abs(pv.to - pv.from) > 1e-6 ? [Math.min(pv.from, pv.to), Math.max(pv.from, pv.to)] : sel ? [Math.min(sel.from, sel.to), Math.max(sel.from, sel.to)] : null;
                  const rawOf = (e: React.PointerEvent<HTMLElement>) => {
                    const box = e.currentTarget.getBoundingClientRect();
                    return Math.max(r.from, Math.min(r.to + 1, r.from + (e.clientX - box.left) / barW));
                  };
                  const barOf = (e: React.PointerEvent<HTMLElement>) => Math.max(r.from, Math.min(r.to + 1, snap(rawOf(e), mouseHolds(e, "free") ? 0 : gridSnap, tmap)));
                  const name = laneName(cstyle, k, tk.name, tr.name);
                  return (
                    <div key={tk.id} data-take={tk.id} className={`lane trk take cs-${layout.comping ?? "ohmydaw"} ${tr.hiddenTakes?.includes(tk.id) ? "hidden" : ""}`}>
                      <div className="hd">
                        <span className="cb" style={{ background: tcolor, opacity: cstyle.takeColors ? 1 : 0.45 }} />
                        {cstyle.arrow && (
                          <button className="b promote" title={s.compPromote} disabled={recording} {...hot.hk("compPromote")} onClick={() => promoteTake(tr.id, tk.id)}>
                            <svg className="ico" viewBox="0 0 12 12"><path d="M6 1.5l4.5 5H7.5v4h-3v-4H1.5z" fill="currentColor" /></svg>
                          </button>
                        )}
                        <div className={`tname ${cstyle.label === "tag" ? "tag" : ""}`} style={cstyle.label === "tag" ? ({ background: tcolor, color: inkOn(tcolor) } as React.CSSProperties) : undefined} title={tk.name}>{name}</div>
                        <button
                          className="b"
                          title={tr.hiddenTakes?.includes(tk.id) ? s.unhideTake : s.hideTake}
                          onClick={() => updateTrack(tr.id, (x) => void (x.hiddenTakes = toggleHidden(x.hiddenTakes, tk.id)))}
                        >
                          <svg className="ico" viewBox="0 0 12 12">
                            <path d="M1 6s2-3.5 5-3.5S11 6 11 6 9 9.5 6 9.5 1 6 1 6z" fill="none" stroke="currentColor" strokeWidth="1.1" />
                            {tr.hiddenTakes?.includes(tk.id) ? <path d="M2 10L10 2" stroke="currentColor" strokeWidth="1.2" /> : <circle cx="6" cy="6" r="1.6" fill="currentColor" />}
                          </svg>
                        </button>
                        <button className={`b ${auditioning === tk.id ? "on" : ""}`} title={s.listenTake} onClick={() => void listen(tk.id)}>
                          <svg className="ico" viewBox="0 0 12 12">{auditioning === tk.id ? <rect x="3" y="3" width="6" height="6" fill="currentColor" /> : <path d="M3 1.5v9l7-4.5z" fill="currentColor" />}</svg>
                        </button>
                        <button className="b" title={s.deleteTake} disabled={recording} onClick={() => void removeTake(tk)}>×</button>
                      </div>
                      <div className="tl" style={{ width }}>
                        <div className="grid" style={{ background: gridBg }} />
                        <Clip
                          take={tk} from={r.from} to={r.to} color={tcolor} barW={barW} bpm={bpm} away={s.notOnThisComputer}
                          lit={lit}
                          grey={cstyle.unused === "grey"}
                          chosen={chosen}
                          title={swipe ? s.pickHint : s.promoteHint}
                          handlers={{
                            onPointerDown: (e) => {
                              if (recording || e.button !== 0) return;
                              e.currentTarget.setPointerCapture(e.pointerId);
                              const bar = barOf(e);
                              setTakeSel(null);
                              setPicking({ trackId: tr.id, takeId: tk.id, from: bar, to: bar, at: rawOf(e), x: e.clientX, y: e.clientY });
                            },
                            onPointerMove: (e) => {
                              if (!picking || picking.takeId !== tk.id) return;
                              const bar = barOf(e);
                              if (bar !== picking.to || (cstyle.tip && (e.clientX !== picking.x || e.clientY !== picking.y))) setPicking({ ...picking, to: bar, x: e.clientX, y: e.clientY });
                            },
                            onPointerUp: () => {
                              if (picking && picking.takeId === tk.id) {
                                if (swipe) pick(picking);
                                else {
                                  // Eerst kiezen, dan promoten: een klik kiest het stuk van de comp eronder (of de maat).
                                  let [a, b] = [Math.min(picking.from, picking.to), Math.max(picking.from, picking.to)];
                                  if (b - a < 1e-6) [a, b] = clickSpan(regs, picking.at ?? a, rtime);
                                  setTakeSel({ trackId: tr.id, takeId: tk.id, from: Math.max(a, r.from), to: Math.min(b, r.to + 1) });
                                }
                              }
                              setPicking(null);
                            },
                          }}
                        />
                        {pv && cstyle.tip && pv.x !== undefined && Math.abs(pv.to - pv.from) > 1e-6 && (
                          <div className="comptip" style={{ left: pv.x + 14, top: (pv.y ?? 0) - 44 }}>
                            <span>{s.compPos}</span><b>{logicPos(tmap, Math.min(pv.from, pv.to))}</b>
                            <span>{s.compLen}</span><b>{logicLen(tmap, pv.from, pv.to)}</b>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </Fragment>
              );
  }

  return (
    <div className={`studio ${hot.mapping ? "mapping" : ""} ${soloPanel ? "solo-panel" : ""}`} onContextMenu={panelHeadMenu}>
      {(soloPanel || away.length > 0) && <style>{panelCss(soloPanel, away)}</style>}
      <div className="appbar" data-tauri-drag-region>
        <Brand />
        <StudioMenus lang={lang} account={account} setupItems={<button data-close onClick={() => setCleanOpen(true)}>{s.cleanup}…</button>}>
          <button className="m" {...hot.hk("bounce")} onClick={() => openExport()}>{s.exportMenu}</button>
          <EditMenu title={s.edit} names={{ undo: s.cmds.undo, redo: s.cmds.redo, undoHistory: s.appMenu.short.undoHistory ?? s.cmds.undoHistory }} run={(c) => cmdRun.current[c]?.(new Event("menu"))} hk={(c) => ({ label: hot.label(c), props: hot.hk(c) })} />
          <ViewMenu s={s} onCustomize={() => openCustomize()} windows={{ edit: () => newWindow("edit"), mix: () => newWindow("mix") }} capture={native ? { on: captureCfg.visible, toggle: () => setCapture({ visible: !captureCfg.visible }) } : undefined} workspace={{ apply: applyWsStudio, now: wsStudioNow }} hk={(cmd) => ({ label: hot.label(cmd), props: hot.hk(cmd) })} />
        </StudioMenus>
        {meta === "title" ? (
          <input
            className="ttl edit"
            defaultValue={title}
            autoFocus
            maxLength={120}
            onBlur={(e) => rename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") rename(e.currentTarget.value);
              if (e.key === "Escape") setMeta(null);
            }}
          />
        ) : (
          <span
            className="ttl"
            title={s.projectNameHint}
            onDoubleClick={() => setMeta("title")}
            onClick={(e) =>
              ctx.open(e, [
                { kind: "title", label: s.projectWord.toUpperCase() },
                { label: `${s.renameProject}…`, onClick: () => setMeta("title") },
                ...(store.reveal ? [{ label: s.revealProject, onClick: () => void store.reveal?.() }] : []),
                ...(store.versions && !follower ? [{ label: VER.menu, onClick: () => setVersionsOpen(true) }] : []),
                { kind: "sep" },
                { label: TPL.saveAs, onClick: () => void askSaveTemplate(dataRef.current, title, setNotice) },
                { label: DAWP.exportAs, onClick: () => void exportDawprojectNow(title, dataRef.current, takesRef.current, setNotice) },
                { label: SC.exportXml, onClick: () => void exportMusicXml() },
                { label: SC.exportGp, onClick: () => void exportGuitarPro() },
                { label: SC.printScore, onClick: () => void import("./ScorePrint").then((m) => m.printScore(dataRef.current, title, s)) },
              ])
            }
          >
            {title}
          </span>
        )}
        <WindowChrome />
      </div>

      <div className={`work tb-${tbPlace}`}>
      {/* gereedschapsbalk: rechtsklik op een lege plek kiest wat erin staat en waar; slepen aan een lege plek verplaatst hem */}
      <div
        className={`tools ${tbVertical ? "vert" : ""} ${czMode ? "cz-live" : ""}`}
        onContextMenu={toolsMenu}
        onPointerDown={startToolbarDrag}
        onPointerDownCapture={czMode ? czDown : undefined}
        onClickCapture={czMode ? czSwallow : undefined}
        onContextMenuCapture={czMode ? czSwallow : undefined}
        onKeyDownCapture={czMode ? czSwallow : undefined}
      >
        {czMode && <span className="czgrip" title={CZ.dragToolbar}>⠿</span>}
        {(["left", "mid", "right"] as const).map((z) => (
          <div key={z} className={`tgroup ${z}`}>
            {tbZones[z].map((k) =>
              czMode ? (
                toolBlocks[k] ? (
                  <Fragment key={k}>
                    {czDrop?.zone === z && czDrop.before === k && <span className="czdrop" />}
                    <div className={`czb ${czDrop?.block === k ? "lifted" : ""}`} data-czb={k} data-off={CZ_SUBS.has(k) ? undefined : czOff(k as ToolItem)}>
                      {toolBlocks[k]}
                    </div>
                  </Fragment>
                ) : null
              ) : (
                <Fragment key={k}>{toolBlocks[k]}</Fragment>
              ),
            )}
            {czMode && czDrop?.zone === z && czDrop.before === null && <span className="czdrop" />}
            {z === "right" && (lat !== null && (
          <div className="lcdbox mini num" style={{ marginLeft: "auto" }}>
            <span className="k">Round trip</span>
            <span className="v">{lat.toFixed(1)} ms</span>
          </div>
        ))}
          </div>
        ))}
      </div>

      <div className="workmain">
      {view === "session" ? (
        <div className="main mixmain sessmain">
          <PanelRail side="left" s={s} start={panelDrag.start} only={["browser", "notes"]} />
          {browserPanel}
          {notesPanel}
          <SessionView
            s={s}
            cols={tracks.filter((t) => !isBox(t) && !t.hidden).map((t) => ({ id: t.id, name: t.name, color: trackColor(t.color, tracks.indexOf(t), pal), armed: !!t.armed, midi: !!instrumentOf(t, data) }))}
            strips={stripsNow()}
            session={data.session ?? emptySession()}
            launches={launches}
            pos={sessPos}
            rec={sessRec}
            recording={recording}
            colors={pal}
            apiRef={sessApi}
            onLaunch={launchSlot}
            onRelease={releaseSlot}
            onScene={(scene) => {
              const sess = data.session ?? emptySession();
              const cols = tracks.filter((t) => !isBox(t) && !t.hidden);
              void launch(cols.map((c) => ({ track: c.id, scene: sess.slots[c.id]?.[scene] ? scene : null })));
            }}
            onStopAll={() => void launch(tracks.filter((t) => !isBox(t)).map((c) => ({ track: c.id, scene: null })))}
            onBack={() => void launch(tracks.filter((t) => !isBox(t)).map((c) => ({ track: c.id, scene: ARRANGEMENT })))}
            onRec={() => setSessRec((v) => !v)}
            onSlotRec={recordIntoSlot}
            edit={sessionEdit}
            openMenu={(e, items) => ctx.open(e, items)}
            onToArrangement={sessionToArrangement}
            canDrop={(dt) => !recording && (dt.types.includes(TAKE_DRAG) || dt.types.includes(DEVICE_DRAG))}
            onDrop={(t, sc, dt, _copy, e) => {
              // Een instrument of effect uit de browser geldt de kolom (het spoor), docs/layers.md.
              const device = readDevice(dt);
              if (device) return applyDevice(t, device, e);
              dropOnSlot(t, sc, dt);
            }}
            onDeviceOver={(t, e) => deviceOver(e, t)}
            onSelectTrack={(id, e) => laneFwd.selectTrack(id, e)}
          />
          <PanelRail side="right" s={s} start={panelDrag.start} only={["browser", "notes"]} />
        </div>
      ) : view === "mix" ? (
        <div className="main mixmain">
          <PanelRail side="left" s={s} start={panelDrag.start} only={["browser", "notes"]} />
          {browserPanel}
          {notesPanel}
          <MixWindow strips={stripsNow()} s={s} onAdd={recording ? undefined : openAddMenu} onReorder={reorderTrack} canDrop={droppable} onDropOn={dropOnStrip} onDropOver={(id, e) => deviceOver(e, id)} />
          <PanelRail side="right" s={s} start={panelDrag.start} only={["browser", "notes"]} />
        </div>
      ) : (
      <>
      <div className="main">
        {panelDrag.ghost}
        <PanelRail side="left" s={s} start={panelDrag.start} />
        <PanelRail side="right" s={s} start={panelDrag.start} />
        {browserPanel}
        {notesPanel}
        {inspector && (
          <div data-panel="inspector" className={`lpanel inspw ${panelAt("inspector")} ${panelDrag.dragging === "inspector" ? "lifted" : ""}`} style={{ order: panelOrder("inspector") }}>
            {czMode && <PanelOverlay p="inspector" s={s} start={panelDrag.start} />}
            <div className="ph insph" onPointerDown={panelDrag.start("inspector")} title={s.dragPanelHint}>
              {s.layInspectorShort.toUpperCase()}
              <button className="b dark hidep" title={s.hidePanel(s.layInspector)} onClick={() => setLayout(togglePanel(layout, "inspector"))}>×</button>
            </div>
            {(() => {
              const sp = spotRows();
              return <SpotPanel head={sp.head} rows={sp.rows} view={spotView} onView={setSpotView} nudge={nudgeLabel(nudge)} nudgeTitle={[hot.label("nudgeLeft"), hot.label("nudgeRight")].filter(Boolean).join("  ")} onNudge={nudgeMenu} />;
            })()}
            <Inspector strips={stripsNow()} selected={selected} s={s} canDrop={droppable} onDropOn={dropOnStrip} onDropOver={(id, e) => deviceOver(e, id)} />
          </div>
        )}
        {/* lijst met sporen */}
        {shownPanel("tracks") && (
        <div data-panel="tracks" className={`side lpanel ${panelAt("tracks")} ${panelDrag.dragging === "tracks" ? "lifted" : ""}`} style={{ order: panelOrder("tracks"), width: layout.widths?.tracks }}>
          <PanelResizer p="tracks" side={panelAt("tracks") === "at-right" ? "right" : "left"} s={s} />
          {czMode && <PanelOverlay p="tracks" s={s} start={panelDrag.start} />}
          <div className="ph" onPointerDown={panelDrag.start("tracks")} title={s.dragPanelHint}>
            <span className="pt">{s.tracks}</span>
            <span className="addw">
              <button className={`b dark addtr ${addMenu ? "on" : ""}`} title={s.addTrack} disabled={recording} onClick={() => setAddMenu((v) => !v)}>
                <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.6" /></svg>
                {s.addShort}
              </button>
              {(tracks.some((t) => t.hidden) || hiddenLanes.length > 0) && (
                <button className={`b dark showhid ${revealHidden ? "on" : ""}`} {...hot.hk("showHidden")} title={s.showHiddenHint} onClick={() => setRevealHidden((v) => !v)}>
                  {s.hiddenTracksCount(tracks.filter((t) => t.hidden).length + hiddenLanes.length)}
                </button>
              )}
              <button className="b dark hidep" title={s.hidePanel(s.layTracks)} onClick={() => setLayout(togglePanel(layout, "tracks"))}>×</button>
              {addMenu && (
                <span className="drop">
                  <button {...hot.hk("newMono")} onClick={() => addTrack(false)}>{s.monoTrack}<kbd>{hot.label("newMono")}</kbd></button>
                  <button {...hot.hk("newStereo")} onClick={() => addTrack(true)}>{s.stereoTrack}<kbd>{hot.label("newStereo")}</kbd></button>
                  <button onClick={() => addTrack(false, "group")}>{s.groupTrack}</button>
                  <button {...hot.hk("folderTracks")} onClick={() => addTrack(false, "folder")}>{FOLDERS.track}<kbd>{hot.label("folderTracks")}</kbd></button>
                  <button {...hot.hk("vcaTracks")} onClick={() => addTrack(false, "vca")}>{VCA.track}<kbd>{hot.label("vcaTracks")}</kbd></button>
                  <button {...hot.hk("importAudio")} onClick={() => askImport()}>{s.importAudioMenu}<kbd>{hot.label("importAudio")}</kbd></button>
                  <button {...hot.hk("importVideo")} onClick={() => (setAddMenu(false), videoInput.current?.click())}>{VIDEO.importMenu}<kbd>{hot.label("importVideo")}</kbd></button>
                </span>
              )}
            </span>
          </div>
          <label className="tsearch">
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M7.7 7.7 11 11" stroke="currentColor" strokeWidth="1.4" /></svg>
            <input
              value={trackQuery}
              placeholder={s.searchTracks}
              spellCheck={false}
              onChange={(e) => setTrackQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") { setTrackQuery(""); e.currentTarget.blur(); }
                if (e.key === "Enter" && listRows[0]) { selectTrack(listRows[0].tr.id, e as unknown as React.MouseEvent); revealTrack(listRows[0].tr.id); }
                e.stopPropagation();
              }}
            />
            {trackQuery && <button className="clr" title={s.clearSearch} onClick={() => setTrackQuery("")}>×</button>}
          </label>
          <div className={`list ${rowDrag?.on ? "reordering" : ""}`} style={{ flex: 1 }} ref={listRef}>
            <div className={laneHidden("__click") ? "hid" : ""} style={{ display: trackQuery ? "none" : undefined }}>
              <i
                className="pick"
                style={{ background: data.mix?.click?.color ?? "#8c8c8c" }}
                title={s.trackColor}
                onClick={(e) => { e.stopPropagation(); openColorPick("__click", e); }}
              />
              <span className="tn">{s.clickTrack}</span>
              <Eye on={!laneHidden("__click")} title={laneHidden("__click") ? s.eyeShow : s.eyeHide} onToggle={() => toggleLane("__click")} />
            </div>
            {listRows.map(({ tr, depth }) => (
              <div
                key={tr.id}
                data-row={tr.id}
                className={`${chosen.has(tr.id) ? "s" : ""} ${depth ? "member" : ""} ${isBox(tr) ? `isgroup${isFolder(tr) ? " isfolder" : ""}` : ""} ${isHiddenTrack(tr) ? "hid" : ""} ${rowDrag?.on && rowDrag.id === tr.id ? "dragging" : ""}`}
                style={{
                  ...(rowDrag?.on && rowDrag.id === tr.id ? { transform: `translateY(${rowDrag.dy}px)` } : {}),
                  ...(depth && tr.group ? ({ "--lgc": colorOfTrack(tr.group) } as React.CSSProperties) : {}),
                }}
                onClick={(e) => { if (rowDragged.current) return; selectTrack(tr.id, e); revealTrack(tr.id); }}
                onPointerDown={(e) => startRowDrag(tr.id, e)}
                onContextMenu={(e) => {
                  if (!chosen.has(tr.id)) selectTrack(tr.id, e);
                  const ids = pinIds(tr.id);
                  ctx.open(e, [
                    { kind: "title", label: ids.length > 1 ? `${ids.length} TRACKS` : tr.name.toUpperCase() },
                    pinItem(tr.id),
                    ids.length > 1
                      ? { label: ED.renameMany(ids.length, "tracks"), onClick: () => setRenameMany({ what: "tracks", ids }) }
                      : { label: `${ED.rename}…`, onClick: () => setRenaming({ id: tr.id, at: "side" }) },
                    { kind: "sep" },
                    isHiddenTrack(tr)
                      ? { label: s.showTrackMenu, onClick: () => setTracksHidden(ids, false) }
                      : { label: ids.length > 1 ? s.hideTracksMenu(ids.length) : s.hideTrackMenu, onClick: () => setTracksHidden(ids, true) },
                    ...(tracks.length > ids.length && !recording ? [{ label: ids.length > 1 ? s.deleteTracksMenu(ids.length) : s.deleteTrackMenu, danger: true, onClick: () => deleteTracks(ids) } as MenuItem] : []),
                  ]);
                }}
                title={s.renameHint}
              >
                <i
                  className="pick"
                  style={{ background: colorOfTrack(tr.id) }}
                  title={s.trackColor}
                  onClick={(e) => {
                    e.stopPropagation();
                    openColorPick(tr.id, e);
                  }}
                />
                {renaming?.id === tr.id && renaming.at === "side" ? (
                  <input
                    className="rn"
                    defaultValue={tr.name}
                    autoFocus
                    maxLength={40}
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => {
                      setRenaming(null);
                      const v = e.target.value.trim();
                      if (v && v !== tr.name) updateTrack(tr.id, (x) => void (x.name = v));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") setRenaming(null);
                    }}
                  />
                ) : (
                  <span className="tn" onDoubleClick={() => setRenaming({ id: tr.id, at: "side" })}>{isFolder(tr) && <svg className="foldico" viewBox="0 0 12 10" aria-hidden><path d="M0.5 1.5h4l1 1.2h6v6.8h-11z" fill="none" stroke="currentColor" /></svg>}{isVca(tr) && <span className="vcatag">{VCA.word}</span>}{tr.name}</span>
                )}
                {pinned.includes(tr.id) && <PinMark onClick={() => togglePin([tr.id])} />}
                {tracks.length > 1 && !recording && (
                  <button className="del" title={s.deleteTrack} onClick={(e) => { e.stopPropagation(); deleteTrack(tr.id); }}>×</button>
                )}
                <Eye on={!tr.hidden} title={tr.hidden ? s.eyeShow : s.eyeHide} onToggle={() => setTracksHidden(chosen.has(tr.id) ? [...chosen] : [tr.id], !tr.hidden)} />
              </div>
            ))}
            <div className={laneHidden("__master") ? "hid" : ""} style={{ display: trackQuery ? "none" : undefined }}>
              <i className="pick" style={{ background: "#e4e4e4" }} />
              <span className="tn">{s.master}</span>
              <Eye on={!laneHidden("__master")} title={laneHidden("__master") ? s.eyeShow : s.eyeHide} onToggle={() => toggleLane("__master")} />
            </div>
            {native && (
              <div className={captureCfg.visible ? "" : "hid"} style={{ display: trackQuery ? "none" : undefined }}>
                <i className="pick" style={{ background: "#d9534f" }} />
                <span className="tn">{s.captureLane}</span>
                <Eye on={captureCfg.visible} title={captureCfg.visible ? s.eyeHide : s.eyeShow} onToggle={() => setCapture({ visible: !captureCfg.visible })} />
              </div>
            )}
          </div>
        </div>

        )}

        {/* tijdlijn */}
        <div className={`edit ${timeBottom && rulers.minsec ? "tbottom" : ""} ${layout.headers === "right" ? "hdr-right" : ""} ${parts.inserts ? "with-ins" : ""} ${layout.vertical ? "vertical" : ""}`} ref={editRef} style={{ order: 50 }} {...emptyDrop}>
          {layout.vertical ? (
            <VerticalEdit
              columns={editRows.map(({ tr, i, depth }, rowIx) => ({
                tr,
                depth,
                pinned: rowIx < pinnedRows.count,
                color: trackColor(tr.color, i, pal),
                regions: isBox(tr) ? [] : regionsOf(data, takes, tr.id, firstTrackId),
                drums: tr.drums ? (data.drumClips?.[tr.id] ?? []) : [],
              }))}
              takes={takes}
              barH={barW}
              shown={Math.max(total + 4, shown)}
              total={total}
              rt={rtime}
              grid={gridSnap}
              cursor={cursor}
              sel={sel}
              selRegion={selRegion}
              sections={data.sections.map((sec, k) => ({ name: sec.name, start: data.sections.slice(0, k).reduce((n, x) => n + x.bars.length, 0) }))}
              headRef={vheadRef}
              playing={playing}
              renderHead={(c) => (
                <>
                  <div className="name" onContextMenu={(e) => ctx.open(e, [{ kind: "title", label: c.tr.name.toUpperCase() }, pinItem(c.tr.id), ...renameItem(c.tr.id)])}>
                    <span className="nm">{c.tr.name}</span>
                    {pinned.includes(c.tr.id) && <PinMark onClick={() => togglePin([c.tr.id])} />}
                  </div>
                  <div className="btns">
                    {(c.tr.kind ?? "audio") === "audio" && recButtons(c.tr)}
                    {soloMute(c.tr.id)}
                  </div>
                  <div className="mixer vmix">
                    <MeterFader vertical db={c.tr.volumeDb ?? 0} sources={trackMeter(c.tr)} title={s.faderHint} auto={autoId(c.tr.id, "volume")} onChange={(v) => updateTrack(c.tr.id, (x) => void (x.volumeDb = v))} />
                  </div>
                </>
              )}
              onCursor={(at) => {
                if (playing) stop();
                setSelRegion(null);
                setCursor(at);
              }}
              onSel={setSel}
              onSelectRegion={(tid, r) => {
                setSelected(tid);
                setSelRegion({ trackId: tid, id: r.id });
                setSel(null);
              }}
              onMoveRegion={(tid, next) => {
                setSelRegion({ trackId: tid, id: next.id });
                editRegions(tid, (l, d) => place(l.filter((x) => x.id !== next.id), next, rtimeOf(d)));
              }}
              onChangeRegion={(tid, next) => {
                setSelRegion({ trackId: tid, id: next.id });
                editRegions(tid, (l) => l.map((x) => (x.id === next.id ? next : x)));
              }}
              onRegionMenu={(e, tid, r) => {
                setSelected(tid);
                setSelRegion({ trackId: tid, id: r.id });
                ctx.open(e, regionMenu(tid, r));
              }}
            />
          ) : (
          <div style={{ position: "relative", minWidth: "max-content", minHeight: "100%", display: "flex", flexDirection: "column" }}>
            {/* De linialen blijven bovenaan staan als je door de sporen scrolt, zoals in elke DAW. */}
            <div className="rulers">
            {(data.pads?.length ?? 0) > 0 && <PadTabs pads={padList(data)} active={activePad(data)} onSwitch={padSwitch} onNew={padNew} onMenu={padMenu} />}
            {hdPad > 0 && <div className="lane ruler hdpad"><div className="hd" /><div className="tl" style={{ width, height: hdPad - 1 }} {...tlProps} /></div>}
            {rulers.bars && <div className={`lane ruler ${firstRuler === "bars" ? "first" : ""}`}>
              <div className="hd" onContextMenu={rulerMenu} title={s.rulerHint}>{firstRuler === "bars" && hdTools}</div>
              <div className="tl num" style={{ width }} title={`${s.barsBeats}. ${s.loopHint}`} onContextMenu={rulerMenu} {...loopProps}>
                {Array.from({ length: shown }, (_, i) => (
                  <span key={i} className={`t ${i >= total ? "past" : ""}`} style={{ left: i * barW }}>{(barW >= 36 || i % 2 === 0) ? i + 1 : ""}</span>
                ))}
                {loopRuler === "bars" && rulerBands()}
              </div>
            </div>}
            {rulers.minsec && !timeBottom && minsecLaneEl()}
            {rulers.tc && (
              <div className={`lane ruler tcl ${firstRuler === "tc" ? "first" : ""}`}>
                <div className="hd" onContextMenu={rulerMenu}>{firstRuler === "tc" && hdTools}</div>
                <div className="tl num" style={{ width }} title={VIDEO.tcRuler} onContextMenu={rulerMenu} {...(loopRuler === "tc" ? loopProps : tlProps)}>
                  {loopRuler === "tc" && rulerBands()}
                  <TcRuler map={tmap} barW={barW} viewW={viewW} tc={ptc} />
                </div>
              </div>
            )}
            {rulers.tempo && <TempoRuler {...tempoRulerProps()} hd={firstRuler === "tempo" && hdTools} first={firstRuler === "tempo"} />}
            {rulers.meter && <MeterRuler {...tempoRulerProps()} hd={firstRuler === "meter" && hdTools} first={firstRuler === "meter"} />}
            {rulers.key && <div className={`lane ruler ${firstRuler === "key" ? "first" : ""}`}>
              <div className="hd" onContextMenu={rulerMenu}>{firstRuler === "key" && hdTools}</div>
              <div className="tl" style={{ width }} title={s.keyRuler} onContextMenu={rulerMenu} {...(loopRuler === "key" ? loopProps : tlProps)}>
                {loopRuler === "key" && rulerBands()}
                {sections
                  .filter((x, i) => i === 0 || x.key.tonic !== sections[i - 1].key.tonic || x.key.mode !== sections[i - 1].key.mode)
                  .map((x) => {
                    const sig = keySignature(x.key);
                    const sigText = sig.type === "none" ? "" : ` · ${sig.count} ${sig.type === "sharps" ? "#" : "b"} (${sig.notes.join(" ")})`;
                    return (
                      <span key={x.from} className="kb" style={{ left: x.from * barW, right: 0 }}>
                        {keyName(x.key, s)}{sigText}
                      </span>
                    );
                  })}
              </div>
            </div>}
            {rulers.chords && <div className={`lane ruler ${firstRuler === "chords" ? "first" : ""}`}>
              <div className="hd" onContextMenu={rulerMenu}>{firstRuler === "chords" && hdTools}</div>
              <div
                className="tl" style={{ width }} {...tlProps} title={s.chordEditHint}
                onDoubleClick={(e) => openChordEditor(barFromEvent(e))}
                onContextMenu={(e) => chordMenu(e, barFromEvent(e))}
                onPointerDownCapture={(e) => {
                  // Alt-klik wist het akkoord meteen, zoals Option-klik in Pro Tools.
                  if (!e.altKey || e.button !== 0) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const b = Math.floor((e.clientX - r.left) / barW);
                  if (b >= 0 && b < total && bars[b]?.chord.trim()) {
                    e.stopPropagation();
                    clearChords(b);
                  }
                }}
              >
                {editing && bars[editing.bar] && (
                  <ChordInput
                    key={editing.bar}
                    left={editing.bar * barW}
                    initial={editing.text}
                    typed={!!editing.typed}
                    current={bars[editing.bar].chord.trim()}
                    keyOf={bars[editing.bar].key}
                    s={s}
                    onDone={(value, move) => chordEdited(editing.bar, value, move)}
                  />
                )}
                {bars.map((b, i) => {
                  const ch = b.chord.trim() ? parseChord(b.chord) : null;
                  const deg = ch ? analyzeChord(ch, b.key) : null;
                  // Wisselingen binnen de maat (herkend per tel): elk akkoord vanaf zijn kwartnoot.
                  const qpb = b.beats?.length ? timeMap(data).quartersIn(i) : 4;
                  const cut = b.beats?.length ? (b.beats[0].at / qpb) * barW : barW;
                  return (
                    <Fragment key={i}>
                      <span className={`t ch ${i === curBar ? "cur" : ""}`} style={{ left: i * barW, width: cut, overflow: "hidden" }}>
                        {b.chord.trim()}
                        {deg && cut >= 48 && <small>{deg.numeral}</small>}
                      </span>
                      {b.beats?.map((x, k) => {
                        const end = k + 1 < b.beats!.length ? b.beats![k + 1].at : qpb;
                        return (
                          <span key={k} className="t ch sub" style={{ left: i * barW + (x.at / qpb) * barW, width: ((end - x.at) / qpb) * barW, overflow: "hidden" }}>
                            {x.chord}
                          </span>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </div>
            </div>}
            {rulers.markers && <div className={`lane ruler ${firstRuler === "markers" ? "first" : ""}`}>
              <div className="hd" onContextMenu={rulerMenu}>{firstRuler === "markers" && hdTools}</div>
              <div className="tl mkrlane" style={{ width }} title={MK.hint}
                onDoubleClick={(e) => { if (e.target === e.currentTarget) addMarkerAt(loopSnap(barAt(e), mouseHolds(e, "free"))); }}
                onContextMenu={(e) => { const at = loopSnap(barAt(e), true); ctx.open(e, [{ label: MK.addHere, onClick: () => addMarkerAt(loopSnap(at, false)) }, { kind: "sep" }, ...rulerItems()]); }}
                {...(loopRuler === "markers" ? loopProps : tlProps)}>
                {loopRuler === "markers" && rulerBands()}
                <MarkerRuler markers={markers} barW={barW} snapTo={(v, free) => loopSnap(v, free)} isFree={(e) => mouseHolds(e, "free")}
                  onGo={goMarker} onMove={(id, at) => editMarkers((l) => l.map((x) => (x.id === id ? { ...x, at } : x)), "Move marker")}
                  onRename={(m) => void renameMarker(m)} onMenu={(e, m) => ctx.open(e, markerItems(m))} />
              </div>
            </div>}
            {rulers.arranger && <div className="lane ruler arrlane">
              <div className="hd" onContextMenu={rulerMenu} />
              <div className="tl" style={{ width }} title={ARR.hint} onContextMenu={rulerMenu}>
                <ArrangerRuler blocks={sections} barW={barW} onMove={arrangerMove} onDelete={arrangerDelete} onRename={(i) => void arrangerRename(i)} onSplit={(bar) => update((d) => void splitSection(d, bar, () => crypto.randomUUID()), "Split section")} openMenu={(e, items) => ctx.open(e, items)} />
              </div>
            </div>}
            </div>

            {/* klik en akkoordbegeleiding: echte sporen die je kunt dempen */}
            {(revealHidden || !laneHidden("__click")) && <PseudoTrack ghost={laneHidden("__click")} special="click" onMenu={openClickMenu}
              eye={revealHidden && <Eye on={!laneHidden("__click")} title={laneHidden("__click") ? s.eyeShow : s.eyeHide} onToggle={() => toggleLane("__click")} />}
              icon={<svg className="sp-ico" viewBox="0 0 14 14" aria-hidden><path d="M5 1.5h4l2.6 11H2.4z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /><path d="M7 9.5 10.5 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>}
              name={s.clickTrack} color={data.mix?.click?.color ?? "#8c8c8c"}
              onColor={(e) => openColorPick("__click", e)} info={s.click} width={width} grid={gridBg} tl={tlProps}
              height={pseudoH("__click")} resizer={pseudoResizer("__click")}
              db={data.mix?.click?.volumeDb ?? 0} onDb={(v) => setMix("click", (x) => void (x.volumeDb = v))} dbHint={s.volHint}
              muted={!click} soloed={!!solo.__click}
              onMute={() => setClick((c) => !c)}
              onSolo={() => setSolo((m) => ({ ...m, __click: !m.__click }))}
              meter={() => [mixerNow()?.meter("__click") ?? null]} />}
            {/* Always recording: een vast spoor met wat er op je ingangen binnenkwam (alleen in de app). */}
            {native && (
              <CaptureStrip s={s} channels={captureChannels} dropAt={captureDropAt} onPlace={placeCapture} openMenu={(e, items) => ctx.open(e, items)}
                pxPerSec={() => barW / tmap.barSeconds(cursorRef.current)} width={width} height={pseudoH("__capture")} resizer={pseudoResizer("__capture")}
                show={captureCfg.visible || revealHidden} ghost={!captureCfg.visible}
                eye={revealHidden && <Eye on={captureCfg.visible} title={captureCfg.visible ? s.eyeHide : s.eyeShow} onToggle={() => setCapture({ visible: !captureCfg.visible })} />} />
            )}
            {/* Het videospoor: miniaturen op de tijdlijn, slepen verschuift (docs/video.md). */}
            {video && (revealHidden || !laneHidden("__video")) && (
              <VideoLane video={video} url={vidUrl} map={tmap} barW={barW} viewW={viewW} width={width} tl={tlProps} fps={ptc.fps}
                height={pseudoH("__video")} resizer={pseudoResizer("__video")} ghost={laneHidden("__video")}
                eye={revealHidden && <Eye on={!laneHidden("__video")} title={laneHidden("__video") ? s.eyeShow : s.eyeHide} onToggle={() => toggleLane("__video")} />}
                muted={!!(video.audioTrack && mute[video.audioTrack])}
                onMute={() => video.audioTrack && setMute((m) => ({ ...m, [video.audioTrack!]: !m[video.audioTrack!] }))}
                onMove={moveVideo} onMenu={videoMenu} onOpen={() => (videoWin === "off" ? setVideoWin("float") : videoWin === "dock" ? showVideo("dock") : undefined)} />
            )}


            {editRows.map((row, rowIx) => (
              <TrackLane key={row.tr.id} draw={laneFwd.renderLane} row={row} rowIx={rowIx} next={editRows[rowIx + 1]?.depth} gen={laneGen} sel={selected === row.tr.id} ch={chosen.has(row.tr.id)} />
            ))}

            {czMode && !tracks.some((t) => openTakes[t.id] && takes.filter((tk) => trackOfTake(tk, firstTrackId) === t.id).length > 1) && (
              <DemoTakes s={s} barW={barW} width={width} grid={gridBg} palette={pal} />
            )}
            <div className="lane addrow" onDoubleClick={openAddMenu} onContextMenu={openAddMenu}>
              <div className="hd">
                <button className="addtrk" disabled={recording} onClick={openAddMenu} title={s.addTrackHint}>
                  <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden><path d="M5 1v8M1 5h8" stroke="currentColor" strokeWidth="1.6" /></svg>
                  {s.addTrack}
                </button>
              </div>
              <div className="tl" style={{ width }}><div className="grid" style={{ background: gridBg }} /></div>
            </div>
            <div
              className={`lane lanefill ${dropLane === "__new" ? "drop" : ""}`}
              onDoubleClick={openAddMenu}
              onContextMenu={openAddMenu}
              title={s.addTrackHint}
              onDragOver={(e) => {
                // Een instrument of effect: een nieuw spoor ermee (het label zegt het).
                if (patternOver(e, null) || deviceOver(e, null) || audioOver(e, null)) return void (dropLane !== "__new" && setDropLane("__new"));
              }}
              onDragLeave={() => setDropLane(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDropLane(null);
                if (e.dataTransfer.types.includes(PATTERN_DRAG)) return dropPattern(e.dataTransfer, null, dropBarAt(e));
                dropOnNewTrack(e.dataTransfer, dropBarAt(e));
              }}
            >
              {/* Zoals elke DAW: de kolom met spoorkoppen en het raster lopen door tot onderaan, ook zonder sporen. */}
              <div className="hd" />
              <div className="tl" style={{ width }}><div className="grid" style={{ background: gridBg }} /></div>
            </div>
            {laneDrag?.side && <div className="tbdrop" style={laneDrag.side} />}
            {(revealHidden || !laneHidden("__master")) && masterLane}
            {rulers.minsec && timeBottom && <div className="rulers bottom">{minsecLaneEl()}</div>}
            {shown > total && <div className="songend" style={{ left: `calc(var(--hdl) + ${total * barW}px)` }} />}
            {sel && <div className="selr" style={{ left: `calc(var(--hdl) + ${sel.from * barW}px)`, width: (sel.to - sel.from) * barW }} />}
            <div className={`cursor ${playing ? "blink" : ""}`} style={{ left: `calc(var(--hdl) + ${cursor * barW}px)` }} />
            <div className="playhead" ref={headRef} style={{ left: "var(--hdl)", opacity: playing ? 1 : 0 }} />
          </div>
          )}
        </div>

        {/* theorie */}
        {shownPanel("panel") && (
        <div data-panel="panel" className={`dock lpanel ${panelAt("panel")} ${panelDrag.dragging === "panel" ? "lifted" : ""}`} style={{ order: panelOrder("panel"), width: layout.widths?.panel }}>
          <PanelResizer p="panel" side={panelAt("panel") === "at-left" ? "left" : "right"} s={s} />
          {czMode && <PanelOverlay p="panel" s={s} start={panelDrag.start} />}
          <div className="dtab" onPointerDown={panelDrag.start("panel")} title={s.dragPanelHint}>
            {challenge && <button className={tab === "challenge" ? "on" : ""} onClick={() => setTab("challenge")}>{s.challengeTab}</button>}
            <button className={tab === "theory" ? "on" : ""} onClick={() => setTab("theory")}>{s.theory}</button>
            <button className={tab === "key" ? "on" : ""} onClick={() => setTab("key")}>{s.keyTab}</button>
            <button className={tab === "song" ? "on" : ""} onClick={() => setTab("song")}>{s.songTab}</button>
            {video && <button className={tab === "video" ? "on" : ""} onClick={() => showVideo("dock")}>{VIDEO.tab}</button>}
            <button className="hidep" title={s.hidePanel(s.layPanel)} onClick={() => setLayout(togglePanel(layout, "panel"))}>
              <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden><path d={panelAt("panel") === "at-right" ? "M3.5 1.5 7 5 3.5 8.5" : "M6.5 1.5 3 5l3.5 3.5"} fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
            </button>
          </div>
          {tab === "theory" && (
            <Theory bar={bars[curBar]} barIndex={curBar} section={curSection?.name} s={s}
              onPick={putChord} targetBars={sel ? Math.min(total, Math.ceil(sel.to - 1e-9)) - Math.floor(sel.from) : 1} />
          )}
          {tab === "key" && (
            <>
              {/* De toonsoort van het stuk (stond vroeger in de gereedschapsbalk). */}
              <div className="keypick">
                <span className="k">{s.key}</span>
                <Select value={keyId(data.key)} disabled={recording} onChange={(e) => changeKey(e.target.value)}>
                  {ALL_KEYS.map((k) => (
                    <option key={keyId(k)} value={keyId(k)}>{keyName(k, s)}</option>
                  ))}
                </Select>
                <label>
                  <input type="checkbox" checked={transposeToo} onChange={(e) => setTransposeToo(e.target.checked)} />
                  {s.transpose}
                </label>
              </div>
              <KeyPanel keyAt={bars[curBar]?.key ?? data.key} s={s} />
            </>
          )}
          {tab === "song" && (
            <SongPanel data={data} update={update} s={s}
              onBarsChanged={() => { setSel(null); setCursor((c) => Math.min(c, Math.max(0, totalBars(data) - 2))); }} />
          )}
          {tab === "video" && video && videoWin === "dock" && (
            <div className="viddock">
              <div className="vidhd">
                <span>{video.name}</span>
                <button className="b dark" title={VIDEO.float} onClick={() => setVideoWin("float")}>
                  <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden><rect x="1" y="3" width="8" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M5 1h6v6" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
                </button>
              </div>
              <VideoView video={video} url={vidUrl} tc={ptc} look={videoLook} onMenu={videoViewMenu} />
            </div>
          )}
          {tab === "video" && video && videoWin !== "dock" && (
            <div className="viddock"><button className="b" onClick={() => showVideo("dock")}>{VIDEO.dock}</button></div>
          )}
          {tab === "challenge" && challenge && <ChallengePanel title={challenge.title} brief={challenge.brief} results={results} s={s} />}
        </div>
        )}
      </div>
      </>
      )}
      </div>
      </div>
      {toolbarDrag}
      {/* Vensters uit het View-menu en de balk: buiten Edit en Mix, zodat ze in beide verschijnen. */}
      {typingOn && (
        <MusicalTyping
          state={typing}
          onState={setTyping}
          closeTitle={s.cmds.musicalTyping}
          onClose={() => setTypingOn(false)}
          onNote={(p, v) => {
            if (native) void engine.midiInject(v ? [0x90, p, v] : [0x80, p, 0], MIDI_IN.typingPort).catch(() => {});
            if (v) noteIn(p, v, "keys");
          }}
        />
      )}
      <ScrubLayer barW={barW} enabled={view === "edit"} onStart={scrubStart} onAt={scrubAt} onEnd={scrubEnd} />
      <RazorLayer areas={razor} barW={barW} snap={(b) => (gridSnap ? tmap.snap(b, gridSnap) : b)} onChange={setRazor} onMove={(dBars, dRows, copy) => void razorAct("move", { dBars, dRows, copy })} keyOf={razorKey} enabled={view === "edit"} />
      {markerListOpen && <MarkerList markers={markers} current={markerNow} where={(at) => ({ bbt: formatBbt(at, tmap), time: formatMinSec(at, tmap) })}
        onGo={goMarker} onAdd={addMarkerHere} onRename={(m) => void renameMarker(m)} onMenu={(e, m) => ctx.open(e, markerItems(m))} onClose={() => setMarkerListOpen(false)} />}
      <RadialMenu s={s} hot={hot} where={radialWhere} onRegion={(t) => { setSelected(t.trackId); setSelRegion(t); }} onNotice={setNotice} />
      {paletteOpen && (
        <CommandPalette
          placeholder={PALETTE.search}
          items={COMMANDS.filter((c) => c.id !== "commandPalette" && cmdRun.current[c.id]).map((c) => ({ id: c.id, name: s.cmds[c.id] ?? c.id, group: s.cmdGroups[c.group] ?? c.group, keys: formatCombo(hot.keys(c.id)[0], hot.mac) }))}
          onRun={(id) => cmdRun.current[id as CommandId]?.(new KeyboardEvent("keydown"))}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {undoOpen && <UndoHistory rows={historyRows(history.current, data)} onJump={travelTo} onClose={() => setUndoOpen(false)} />}
      {versionsOpen && store.versions && store.readVersion && (
        <VersionsWindow load={versionsLoad} read={versionsRead} onRestore={restoreVersion} onClose={() => setVersionsOpen(false)} />
      )}
      {renameMany && (() => {
        const clips = renameMany.what === "clips";
        const ids = renameMany.ids.filter((id) => (clips ? allTakes.some((t) => t.id === id) : tracks.some((t) => t.id === id)));
        const nameOf = (id: string) => (clips ? (clipNameOf(id) ?? "") : (tracks.find((t) => t.id === id)?.name ?? ""));
        return ids.length ? (
          <RenameMany key={ids.join()} what={renameMany.what} names={ids.map(nameOf)} max={clips ? 120 : 40}
            onApply={(names) => (clips ? renameClips(ids, names) : renameTracks(ids, names))} onClose={() => setRenameMany(null)} />
        ) : null;
      })()}
      {artWin && (() => {
        const tr = tracks.find((t) => t.id === artWin);
        if (!tr) return null;
        return (
          <ExpressionMapWindow trackName={tr.name} map={tr.artMap}
            onChange={(m) => updateTrack(tr.id, (x) => { if (m) x.artMap = m; else delete x.artMap; }, ART.title)}
            onClose={() => setArtWin(null)} />
        );
      })()}
      {layersWin && (() => {
        const tr = tracks.find((t) => t.id === layersWin);
        if (!tr || !layerable(tr.instrument)) return null;
        return (
          <InstrumentLayers
            trackName={tr.name}
            layers={layersOf(tr)}
            nameOf={(l) => instrumentName(l.inst)}
            onMix={(id, m) => updateTrack(tr.id, (x) => void Object.assign(x, setLayerMix(x, id, m)), "Layer")}
            onOpen={(id, e) => openLayer(tr, id, e)}
            onRowMenu={(id, e) => layerRowMenu(tr, id, e)}
            onAdd={(e) => ctx.open(e, layerInstrumentItems(tr, "add"))}
            onClose={() => setLayersWin(null)}
          />
        );
      })()}
      {midiFxWin && (() => {
        const tr = tracks.find((t) => t.id === midiFxWin);
        if (!tr) return null;
        return (
          <MidiFxWindow trackName={tr.name} chain={tr.midiFx ?? []} canBake={hasMidiFx(tr.midiFx) && !!data.midiClips?.[tr.id]?.length}
            onChange={(c) => updateTrack(tr.id, (x) => { if (c.length) x.midiFx = c; else delete x.midiFx; }, MFX.title)}
            onBake={() => bakeFx(tr.id)} onClose={() => setMidiFxWin(null)} />
        );
      })()}
      {qz && (
        <QuantizeWindow
          regions={qz.targets.reduce((n, t) => n + t.regions.length, 0)}
          tracks={qz.targets.length}
          initial={lastQuantize()}
          count={(sens) => qz.targets.reduce((n, t) => n + t.regions.reduce((m, x) => m + transientsIn(qz.tr.get(x.takeId)!, x.offset, x.offset + x.length, sens).length, 0), 0)}
          onPreview={previewQuantize}
          onApply={commitQuantize}
          onClose={cancelQuantize}
        />
      )}
      <PluginFoldersHost />
      {pluginPick && (
        <PluginPicker
          s={s}
          mode={pluginPick.mode}
          title={`${pluginPick.strip === "__master" ? s.master : (tracks.find((t) => t.id === pluginPick.strip)?.name ?? "")}: ${pluginPick.mode === "instrument" ? s.instrumentWord : s.fxPlugins}`}
          onPick={(pl) => pickPlugin(pl, pluginPick)}
          onClose={() => setPluginPick(null)}
        />
      )}
      {video && (videoWin === "float" || (videoWin === "dock" && !dockShown)) && (
        <VideoFloat video={video} url={vidUrl} tc={ptc} look={videoLook} onMenu={videoViewMenu} onClose={() => setVideoWin("off")} onDock={() => showVideo("dock")} />
      )}
      {vsOpen && (
        <VideoSettingsWindow tc={ptc} settings={data.timecode ?? undefined} video={video} cursorSec={tmap.sec(cursor)}
          onSet={(next) => update((d) => void (d.timecode = next), VIDEO.settings)}
          onVideo={(p) => (p.start != null && video ? moveVideo(p.start) : update((d) => void (d.video && Object.assign(d.video, p)), VIDEO.settings))}
          onClose={() => setVsOpen(false)} />
      )}
      <input
        ref={videoInput}
        type="file"
        accept="video/mp4,video/quicktime,.mp4,.m4v,.mov"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void importVideo(f);
        }}
      />

      <input
        ref={fileInput}
        type="file"
        accept="audio/*,.wav,.aif,.aiff,.mp3,.flac,.ogg,.m4a,.mid,.midi,.musicxml,.mxl,.xml,.gp,.gpx,.gp3,.gp4,.gp5"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          const t = importAt.current ?? { trackId: selected, at: cursor };
          if (files.length) void importFiles(files, t.trackId, t.at);
        }}
      />
      <input
        ref={relinkInput}
        type="file"
        accept="audio/*,.wav,.aif,.aiff,.mp3,.flac,.ogg,.m4a,.mid,.midi,.musicxml,.mxl,.xml,.gp,.gpx,.gp3,.gp4,.gp5"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          const take = takes.find((t) => t.id === locateFor.current);
          if (file && take && (await relink(take, file))) setAudioRev((v) => v + 1);
        }}
      />
      <input
        ref={folderInput}
        type="file"
        hidden
        multiple
        {...({ webkitdirectory: "" } as Record<string, string>)}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void searchFolder(files);
        }}
      />
      {showMissing && (
        <div className="win-overlay" onPointerDown={(e) => e.target === e.currentTarget && setShowMissing(false)}>
          <div className="win" role="dialog" aria-label={s.missingTitle} style={{ width: "min(620px, 100%)" }}>
            <div className="wt">
              <span>{s.missingTitle}</span>
              <button className="b dark" onClick={() => setShowMissing(false)} aria-label={s.close}>×</button>
            </div>
            <div className="wb missingwin">
              <p className="hint">{missing.length ? s.missingHint : s.missingNone}</p>
              {missing.map((id) => {
                const t = takes.find((x) => x.id === id);
                if (!t) return null;
                return (
                  <div key={id} className="mrow">
                    <span className="nm">{t.name}</span>
                    <span className="num dim">{(t.durationMs / 1000).toFixed(1)} s</span>
                    <button className="b" onClick={() => { locateFor.current = id; relinkInput.current?.click(); }}>{s.locateFile}</button>
                  </div>
                );
              })}
              {missing.length > 0 && (
                <div className="mfoot">
                  <button className="b" onClick={() => folderInput.current?.click()}>{s.searchFolder}</button>
                  {missingMsg && <span className="hint">{missingMsg}</span>}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {(view === "edit" || drumFloat) && drumEditor && tracks.find((t) => t.id === drumEditor)?.drums && (
        <DrumEditor
          clips={data.drumClips?.[drumEditor] ?? []}
          followRef={drumFollow}
          float={drumFloat}
          onFloat={setDrumFloat}
          track={tracks.find((t) => t.id === drumEditor)!}
          patternId={patternOf[drumEditor] ?? tracks.find((t) => t.id === drumEditor)!.drums!.patterns[0].id}
          bpm={bpm}
          s={s}
          onKit={(fn) => editKit(drumEditor, fn)}
          onPadDrop={(padId, dt) => {
            const id = drumEditor;
            void takeFromDrop(id, dt).then((t) => t && editKit(id, (k) => ({ ...k, pads: k.pads.map((p) => (p.id === padId ? { ...p, sample: { take: t.id, name: t.name } } : p)) })));
          }}
          openMenu={(e, items) => ctx.open(e, items)}
          onPattern={(id) => setPatternOf((m) => ({ ...m, [drumEditor]: id }))}
          onClose={() => setDrumEditor(null)}
          onTempo={(n) => setTempoAtCursor(n)}
          instrument={instrumentButton(tracks.find((t) => t.id === drumEditor)!)}
          external={!playsKit(tracks.find((t) => t.id === drumEditor)!, data)}
        />
      )}
      {(view === "edit" || midiFloat) && midiEdit && (() => {
        const tr = tracks.find((t) => t.id === midiEdit.trackId);
        const clip = data.midiClips?.[midiEdit.trackId]?.find((c) => c.id === midiEdit.clipId);
        if (!tr || !hasRegions(tr) || !clip) return null;
        // Notatie in plaats van de piano roll (docs/notatie.md): dezelfde plek, wisselen met de knop in de kop.
        if (rollView.mode === "score")
          return (
            <ScoreEditor
              track={tr.color ? { ...tr, color: trackColor(tr.color, 0, pal) } : tr}
              clip={clip}
              s={s}
              float={midiFloat}
              followRef={midiFollow}
              onFloat={setMidiFloat}
              instrument={instrumentButton(tr)}
              keys={keySegments(data, clip, timeMap(data))}
              map={timeMap(data)}
              view={rollView}
              onView={setRollView}
              onNotes={(notes: Note[]) => editMidiClip(tr.id, clip.id, (c) => ({ ...c, notes, bars: Math.max(c.bars, barsFor(notes, c.offset ?? 0)) }))}
              docs={data.notes}
              onScore={(next) => updateTrack(tr.id, (t) => { t.score = next; }, SC.score)}
              onClose={() => setMidiEdit(null)}
            />
          );
        return (
          <PianoRoll
            track={tr.color ? { ...tr, color: trackColor(tr.color, 0, pal) } : tr}
            clip={clip}
            s={s}
            float={midiFloat}
            followRef={midiFollow}
            onFloat={setMidiFloat}
            instrument={instrumentButton(tr)}
            keys={keySegments(data, clip, timeMap(data))}
            keySnap={midiKeySnap}
            onKeySnap={setMidiKeySnap}
            view={rollView}
            onView={setRollView}
            others={Object.entries(data.midiClips ?? {}).filter(([tid]) => tracks.some((t) => t.id === tid && !t.hidden)).flatMap(([tid, list]) => list.map((c) => ({ clip: c, trackId: tid, color: colorOfTrack(tid) })))}
            rowNames={instrumentOf(tr, data)?.type === "drums" ? drumRowNames(tr.drums?.pads ?? defaultKit("").pads, s.drumNames) : undefined}
            clipQ={tmap.qAt(clip.start) - (clip.offset ?? 0) * 4}
            grooves={grooveSources(clip.id)}
            onNotes={(notes: Note[]) =>
              editMidiClip(tr.id, clip.id, (c) => ({ ...c, notes, bars: Math.max(c.bars, barsFor(notes, c.offset ?? 0)) }))
            }
            onCc={(k, pts) => editMidiClip(tr.id, clip.id, (c) => ({ ...c, cc: withLane(c.cc, k, pts) }))}
            onClose={() => setMidiEdit(null)}
          />
        );
      })()}
      {(view === "edit" || midiFloat) && audioEdit && !midiEdit && (() => {
        const rows = audioRows();
        if (!rows.length) return null;
        return (
          <AudioEditor
            rows={rows}
            rt={rtime}
            takeOf={(id) => takes.find((t) => t.id === id)}
            s={s}
            float={midiFloat}
            onFloat={setMidiFloat}
            followRef={midiFollow}
            scale={layout.waveform ?? "db"}
            sensitivity={lastQuantize().sensitivity}
            onCommit={(res, label) => editAudioRows(res, label)}
            onApply={(fn, label) => editAudioRows(fn, label)}
            onQuantize={() => void openQuantize(rows[0].trackId, rows[0].region)}
            onPitch={() => void openPitch(rows[0].trackId, rows[0].region)}
              onSpectrum={() => openSpectrum(rows[0].trackId, rows[0].region)}
            onClose={() => setAudioEdit(null)}
          />
        );
      })()}
      {rackId && (
        <RackPanel
          title={rackName}
          inserts={insertsOf(rackId)}
          s={s}
          vertical={!!rackSt.vertical}
          float={rackSt.float ?? null}
          height={rackSt.h ?? 300}
          pinned={!!rackSt.strip}
          missing={missingFx}
          chain={<button className="b dark rkchain" onClick={(e) => ctx.open(e, chainItems(chainHost, rackId))}>{CHAIN.menu}<svg viewBox="0 0 8 8" width="7" height="7" aria-hidden><path d="M1 2.5 4 5.5 7 2.5" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg></button>}
          status={(id) => pluginStatus?.plugins.find((p) => p.id === id) ?? null}
          auto={rackId}
          keys={rackId === "__master" ? undefined : tracks.filter((t) => t.id !== rackId).map((t) => ({ id: t.id, name: t.name, ok: canKey(data, rackId, t.id) }))}
          focus={rackFocus}
          onChange={(fx) => editInserts(rackId, (l) => l.map((x) => (x.id === fx.id ? fx : x)))}
          onAb={(id, op) => void abInsert(rackId, id, op)}
          onRemove={(id) => editInserts(rackId, (l) => l.filter((x) => x.id !== id))}
          onMove={(from, to) => editInserts(rackId, (l) => moveInsert(l, from, to))}
          onAdd={(e) => insertProps(rackId).onAddInsert(e)}
          onMenu={(id, e) => insertProps(rackId).onInsertMenu(id, e)}
          onOpen={(id) => openInsert(rackId, id, false, true)}
          onDropOver={(e) => deviceOver(e, rackId)}
          onDropAt={(e, at) => {
            const device = readDevice(e.dataTransfer);
            if (device) applyDevice(rackId, device, e, at);
            return !!device;
          }}
          onVertical={(v) => setRackSt((r) => ({ ...r, vertical: v }))}
          onFloat={(f) => setRackSt((r) => ({ ...r, float: f }))}
          onHeight={(h) => setRackSt((r) => ({ ...r, h }))}
          onPin={() => setRackSt((r) => ({ ...r, strip: r.strip ? null : rackId }))}
          onClose={() => setRackSt((r) => ({ ...r, open: false }))}
        />
      )}
      {!follower && <ScriptHost run={(sc) => void runUserScript(sc)} />}
      {samplerOpen && (() => {
        const tr = tracks.find((t) => t.id === samplerOpen);
        const inst = tr?.instrument;
        if (!tr || inst?.type !== "sampler") return null;
        return (
          <SamplerWindow
            inst={inst}
            takeOf={(id) => takes.find((t) => t.id === id) ?? null}
            secondsOf={(t) => (t ? takeSeconds(t) : 1)}
            onChange={(next) => updateTrack(tr.id, (x) => void (x.instrument = next), "Sampler")}
            onDetect={() => void detectSlices(tr.id)}
            onAddZones={(dt) => void addSamplerZones(tr.id, dt)}
            onClose={() => setSamplerOpen(null)}
          />
        );
      })()}
      {modOpen && (
        <ModulatorWindow
          owners={[...tracks.map((t) => ({ id: t.id, name: t.name, mods: t.mods ?? [], inserts: t.inserts })), { id: "__master", name: s.master, mods: data.mix?.masterMods ?? [], inserts: data.mix?.masterInserts }]}
          label={autoLabel}
          onChange={(owner, mods) => update((d) => {
            if (owner === "__master") d.mix = { ...(d.mix ?? {}), masterMods: mods.length ? mods : undefined };
            else d.tracks = tracksOf(d).map((t) => (t.id === owner ? { ...t, mods: mods.length ? mods : undefined } : t));
          }, "Modulator")}
          onClose={() => setModOpen(false)}
        />
      )}
      {anOpen && <AnalyzerWindow tracks={tracks.map((t) => ({ id: t.id, name: t.name }))} selected={selected} onClose={() => setAnOpen(false)} />}
      {sttP && <SttProgress p={sttP} onCancel={() => void stt.cancel()} />}
      {pitchWin && (
        <PitchEditor
          title={`${tracks.find((t) => t.id === pitchWin.trackId)?.name ?? ""}`}
          track={pitchWin.track}
          error={pitchWin.error}
          busy={pitchWin.busy}
          onApply={(hop, ratios) => void applyPitch(hop, ratios)}
          onClose={() => setPitchWin(null)}
        />
      )}
      {specWin && (
        <SpectralEditor
          key={specWin.region.id}
          title={`${tracks.find((t) => t.id === specWin.trackId)?.name ?? ""}`}
          duration={specWin.region.length}
          busy={specWin.busy}
          onFetch={fetchSpectrum}
          onApply={(areas, mode, db) => void applySpectrum(areas, mode, db)}
          onPreview={(t0, t1, done) => playTake(specWin.region.takeId, done, { offset: specWin.region.offset + t0, length: Math.max(0.01, t1 - t0) })}
          onClose={() => setSpecWin(null)}
        />
      )}
      {openRegionFx && (() => {
        const r = regionsOf(data, takes, openRegionFx.trackId, firstTrackId).find((x) => x.id === openRegionFx.id);
        const e = r?.fx?.chain.find((x) => x.id === openRegionFx.fx);
        if (!r || !e) return null;
        const { trackId } = openRegionFx;
        return (
          <FxWindow
            effect={e}
            strip={`${tracks.find((t) => t.id === trackId)?.name ?? ""} ${RFX.region}`}
            s={s}
            onChange={(fx) => editRegionFx(trackId, r.id, (c) => c.map((x) => (x.id === fx.id ? fx : x)))}
            onRemove={() => {
              editRegionFx(trackId, r.id, (c) => c.filter((x) => x.id !== e.id), "Remove region FX");
              setOpenRegionFx(null);
            }}
            onClose={() => setOpenRegionFx(null)}
          />
        );
      })()}
      {openFx && insertsOf(openFx.strip).some((x) => x.id === openFx.id) && (
        <FxWindow
          effect={insertsOf(openFx.strip).find((x) => x.id === openFx.id)!}
          strip={openFx.strip === "__master" ? s.master : (tracks.find((t) => t.id === openFx.strip)?.name ?? "")}
          s={s}
          auto={openFx.strip}
          onLearn={openFx.strip === "__master" ? undefined : () => learnNoise(openFx.strip, openFx.id)}
          learnFromSel={!!sel && sel.to > sel.from}
          keys={openFx.strip === "__master" ? undefined : tracks.filter((t) => t.id !== openFx.strip).map((t) => ({ id: t.id, name: t.name, ok: canKey(data, openFx.strip, t.id) }))}
          onChange={(fx) => editInserts(openFx.strip, (l) => l.map((x) => (x.id === fx.id ? fx : x)))}
          onAb={(op) => void abInsert(openFx.strip, openFx.id, op)}
          onRemove={() => {
            editInserts(openFx.strip, (l) => l.filter((x) => x.id !== openFx.id));
            setOpenFx(null);
          }}
          onClose={() => {
            if (insertsOf(openFx.strip).find((x) => x.id === openFx.id)?.type === "plugin") void fetchPluginState(openFx.id);
            setOpenFx(null);
          }}
          plugin={missingFx.has(openFx.id) ? { name: null, latency: 0, error: "not found" } : (pluginStatus?.plugins.find((p) => p.id === openFx.id) ?? null)}
        />
      )}
      <ContextMenu menu={ctx.menu} onClose={ctx.close} live={liveMenus} />
      {colorPick && (
        <ColorPicker
          x={colorPick.x}
          y={colorPick.y}
          value={colorPick.id === "__click" ? data.mix?.click?.color : tracks.find((t) => t.id === colorPick.id)?.color}
          labels={{ custom: s.colorCustom, reset: s.colorReset }}
          onPick={(c) =>
            colorPick.id === "__click"
              ? setMix("click", (x) => void (c ? ((x as { color?: string }).color = c) : delete (x as { color?: string }).color))
              : updateTrack(colorPick.id, (x) => {
                  if (c) x.color = c;
                  else delete x.color;
                })
          }
          onClose={() => {
            colorClosed.current = { id: colorPick.id, t: performance.now() };
            setColorPick(null);
          }}
        />
      )}
      {showExport && (
        <ExportWindow
          settings={exportSet}
          set={(fn) => {
            setExportResult(null);
            setExportErr(null);
            setExportSet(fn);
          }}
          info={exportInfo()}
          busy={exportBusy}
          result={exportResult}
          error={exportErr}
          onRun={() => void runExport()}
          onCancel={() => exportAbort.current?.abort()}
          onClose={() => setShowExport(false)}
          onPickFolder={() => void pickExportFolder()}
          onReveal={revealExport}
          playing={playing}
          onPlay={exportPlay}
          onOpenFolder={openExportFolder}
          onSel={(r) => setSel(r)}
        />
      )}
      {cleanOpen && (
        <div className="askover" onPointerDown={(e) => e.target === e.currentTarget && !cleaning && setCleanOpen(false)}>
          <div className="ask cleanup" role="dialog" aria-modal="true">
            <b className="askt">{s.cleanup}</b>
            <p>{s.cleanupIntro}</p>
            {unusedTakes.length + hiddenUnused.length === 0 && !native ? (
              <p className="muted">{s.cleanupNothing}</p>
            ) : (
              <div className="opts">
                <label className={unusedTakes.length ? "" : "off"}><input type="checkbox" checked={unusedTakes.length > 0} disabled readOnly /> {s.cleanupRemoved(unusedTakes.length, durOf(unusedTakes))}</label>
                {hiddenUnused.length > 0 && <label><input type="checkbox" checked={cleanHidden} onChange={(e) => setCleanHidden(e.target.checked)} /> {s.cleanupHidden(hiddenUnused.length, durOf(hiddenUnused))}</label>}
                {native && <label><input type="checkbox" checked={cleanRaw} onChange={(e) => setCleanRaw(e.target.checked)} /> {s.cleanupRecordings}</label>}
              </div>
            )}
            <div className="askb">
              <button className="b dark" disabled={cleaning} onClick={() => setCleanOpen(false)}>{s.askCancel}</button>
              <button className="b danger" disabled={cleaning || (!unusedTakes.length && !(cleanHidden && hiddenUnused.length) && !cleanRaw)} onClick={() => void runCleanup()}>
                {cleaning ? s.cleanupBusy : s.cleanupGo}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Meldingen rechtsboven in plaats van een statusbalk: alleen wat je moet weten,
          weg te klikken. Ontbrekende audio blijft weg tot je het project opnieuw opent. */}
      <div className="toasts" aria-live="polite">
        {saveFailed && <div className="toast err"><span>{s.saveFailed}</span></div>}
        {undoNote && (
          <div className="toast">
            <span>{undoNote}</span>
            <button className="b dark" onClick={() => { travel(true); setUndoNote(null); }}>{s.undoBtn}</button>
            <button className="x" title={s.close} onClick={() => setUndoNote(null)}>×</button>
          </div>
        )}
        {actNote && (
          <div className="toast">
            <span>{actNote.text}</span>
            <button className="b dark" onClick={actNote.undo}>{s.undoBtn}</button>
            <button className="x" title={s.close} onClick={() => setActNote(null)}>×</button>
          </div>
        )}
        {(rec.error || notice) && (
          <div className={`toast ${rec.error ? "err" : ""}`}>
            <span>{rec.error ? (hasEngine() ? s.micDeniedApp : s.micDenied) : notice}</span>
            {!rec.error && <button className="x" title={s.close} onClick={() => setNotice(null)}>×</button>}
          </div>
        )}
        {missing.length > 0 && !missingDismissed && (
          <div className="toast warn">
            <span>{s.missingCount(missing.length)}</span>
            <button className="b dark" {...hot.hk("missingAudio")} onClick={() => setShowMissing(true)}>{s.locate}</button>
            <button className="x" title={s.close} onClick={() => setMissingDismissed(true)}>×</button>
          </div>
        )}
      </div>
    </div>
  );
}

function PseudoTrack({
  ghost, eye, onMenu, special, icon, onColor, db, onDb, dbHint, name, color, width, grid, tl, muted, soloed, onMute, onSolo, meter, children, height, resizer,
}: {
  name: string; color: string; info: string; width: number; grid: string;
  tl: Record<string, unknown>; muted: boolean; soloed: boolean;
  onMute: () => void; onSolo: () => void; meter: () => (AnalyserNode | null)[]; children?: React.ReactNode;
  height: number; resizer: React.ReactNode;
  db: number; onDb(db: number): void; dbHint: string;
  onColor?: (e: React.MouseEvent) => void;
  ghost?: boolean;
  /** Het oogje (alleen als verborgen sporen getoond worden). */
  eye?: React.ReactNode;
  /** Rechtsklik op de kop (bij Click: de instellingen van de klik). */
  onMenu?: (e: React.MouseEvent) => void;
  /** Een vast systeemspoor met een eigen uiterlijk (`special-<naam>`). */
  special?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className={`lane trk ${ghost ? "ghost" : ""} ${special ? `special special-${special}` : ""}`}>
      <div className={`hd th s-${headSize(height)}`} style={{ height }} onContextMenu={onMenu}>
        {resizer}
        <span className={`cb ${onColor ? "pick" : ""}`} style={{ background: color }} onClick={(e) => { if (!onColor) return; e.stopPropagation(); onColor(e); }} />
        <TrackHeadBody
          size={headSize(height)}
          height={height}
          name={<div className="name">{eye}{icon}<span className="nm">{name}</span></div>}
          slots={{
            solo: <button className={`b solo ${soloed ? "on" : ""}`} onClick={onSolo}>S</button>,
            mute: <button className={`b mute ${muted ? "on" : ""}`} onClick={onMute}>M</button>,
            fader: <MeterFader db={db} onChange={onDb} sources={meter} title={dbHint} inHeader />,
            meter: <HeadMeter sources={meter} color={color} />,
          }}
        />
      </div>
      <div className="tl" style={{ width, height }} {...tl}>
        <div className="grid" style={{ background: grid }} />
        {children}
      </div>
    </div>
  );
}

/** Het Theory-paneel: het akkoord onder de cursor, uit de theoriecode. */
function Theory({ bar, barIndex, section, s, onPick, targetBars }: {
  bar?: { chord: string; key: Key }; barIndex: number; section?: string; s: StudioDict;
  onPick: (symbol: string) => void; targetBars: number;
}) {
  if (!bar) return null;
  const key = bar.key;
  const kname = `${key.tonic} ${key.mode === "major" ? s.major : s.minor}`;
  const chord = bar.chord.trim() ? parseChord(bar.chord) : null;
  const picker = (
    <>
      <Diatonic list={diatonicSymbols(key)} current={bar.chord.trim()} title={s.chordsInKey(kname)} onPick={onPick} pickTitle={s.putOn(targetBars)} />
      <Diatonic list={diatonicSymbols(key, true)} current={bar.chord.trim()} title={s.seventhChords} onPick={onPick} pickTitle={s.putOn(targetBars)} />
    </>
  );

  const head = (
    <div className="h">
      {s.bar(barIndex + 1)}{section ? ` · ${section}` : ""}
    </div>
  );

  if (!chord) {
    return (
      <div className="dbody">
        <div className="grp">{head}<div className="muted">{bar.chord.trim() ? `"${bar.chord}"` : s.noChord}</div></div>
        {picker}
      </div>
    );
  }

  const deg = analyzeChord(chord, key);
  const spelled = chordSpelling(chord);
  const roleName = (d: number) =>
    d === 1 ? s.root : d === 3 ? s.third : d === 5 ? s.fifth : d === 7 ? s.seventh :
    d === 2 ? (chord.seventh ? s.ninth : s.second) : d === 4 ? s.fourth : s.sixth;
  const roles = chord.intervals.map((iv, i) => ({ name: spelled[i], d: degreeOf(iv, chord) }));
  const v: Voicing | undefined = voicingsFor(chord, key)[0];

  // Functie: alleen waar die eenduidig is. In majeur alle zeven trappen; in
  // mineur de tonica, de subdominanten en de dominant (ook V met verhoogde terts).
  const MAJ = ["T", "P", "T", "P", "D", "T", "D"] as const;
  let fn: "T" | "P" | "D" | null = null;
  if (deg.index !== null) {
    if (key.mode === "major" && deg.diatonic) fn = MAJ[deg.index];
    if (key.mode === "minor") fn = deg.index === 0 ? "T" : deg.index === 1 || deg.index === 3 ? "P" : deg.index === 4 ? "D" : null;
  }
  const fnText = fn === "T" ? s.fnTonic : fn === "P" ? s.fnPre : fn === "D" ? s.fnDom : null;

  return (
    <div className="dbody">
      <div className="grp">
        {head}
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <span className="chordbig">{bar.chord.trim()}</span>
          <span className="num" style={{ color: "var(--ink2)" }}>{deg.numeral} {s.inKey(kname)}</span>
        </div>
        <div className="roles" style={{ marginTop: 8, gridTemplateColumns: `repeat(${Math.min(roles.length, 4)}, 1fr)` }}>
          {roles.map((r, i) => (
            <div key={i} style={{ borderTopColor: ROLE_COLOR[r.d] ?? "#8fb4ff" }}>
              <b>{r.name}</b>
              <small>{r.d} {roleName(r.d)}</small>
            </div>
          ))}
        </div>
        {fnText && <div className="muted" style={{ marginTop: 8 }}>{s.fn}: {fnText}</div>}
        {!deg.diatonic && <div className="muted" style={{ marginTop: 8 }}>{s.borrowed}</div>}
      </div>
      {v && (
        <div className="grp">
          <div className="h">{s.shape}</div>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <DarkDiagram v={v} />
            <div className="kv num">
              <span>{s.shape}</span><span>{v.frets.map((f) => (f === null ? "x" : f)).join(f2(v))}</span>
              <span>{s.notes}</span><span>{v.frets.map((f, i) => (f === null ? null : noteName(([40, 45, 50, 55, 59, 64][i] + f) % 12, key))).filter(Boolean).join(" ")}</span>
              <span>{s.form}</span><span>{s.shapeNames[v.shape] ?? v.shape}{v.partial ? ` · ${s.triadOnly}` : ""}</span>
            </div>
          </div>
        </div>
      )}
      {picker}
    </div>
  );
}

/** Scheidingsteken in een greep: bij frets boven de 9 een streepje, anders niets. */
function f2(v: Voicing) {
  return v.frets.some((f) => f !== null && f > 9) ? "-" : "";
}

/** De akkoorden van de toonsoort als knoppen; een klik zet ze op de selectie of de cursormaat. */
function Diatonic({ list, current, title, onPick, pickTitle }: {
  list: { numeral: string; symbol: string }[]; current: string; title: string;
  onPick: (symbol: string) => void; pickTitle: string;
}) {
  return (
    <div className="grp">
      <div className="h">{title}</div>
      <div className="dchips">
        {list.map((d) => (
          <button key={d.numeral} type="button" className={d.symbol === current ? "on" : ""} title={pickTitle} onClick={() => onPick(d.symbol)}>
            {d.symbol}<small>{d.numeral}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Het invoerveld voor een akkoord in de Chords-ruler. Alleen wat de akkoordparser
 * kent mag erin (of niets, dan is de maat leeg); daaronder de akkoorden van de
 * toonsoort die beginnen met wat je typt.
 */
function ChordInput({ left, initial, typed, current, keyOf, s, onDone }: {
  left: number; initial: string; typed: boolean; current: string; keyOf: Key; s: StudioDict;
  onDone: (value: string | null, move: "close" | "next" | "prev") => void;
}) {
  const [text, setText] = useState(initial);
  const [hi, setHi] = useState(-1);
  const done = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // Begonnen met een letter: verder typen. Anders staat het oude akkoord
  // geselecteerd, zodat je het in een keer vervangt.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    if (typed) el.setSelectionRange(el.value.length, el.value.length);
    else el.select();
  }, [typed]);
  const t = text.trim();
  const valid = t === "" || parseChord(t) !== null;
  const all = [...diatonicSymbols(keyOf), ...diatonicSymbols(keyOf, true)];
  const list = all.filter((d) => t !== "" && d.symbol.toLowerCase().startsWith(t.toLowerCase()) && d.symbol !== t).slice(0, 8);

  /** Wat er gezet wordt: een gekozen suggestie, anders je tekst, of bij onbekende tekst de eerste suggestie. */
  function value(): string | null {
    if (hi >= 0 && list[hi]) return list[hi].symbol;
    if (valid) return t;
    return list[0]?.symbol ?? null;
  }
  function finish(move: "close" | "next" | "prev", cancel = false) {
    if (done.current) return;
    const v = cancel ? null : value();
    if (!cancel && v === null) return; // onbekend akkoord: blijven staan
    done.current = true;
    onDone(v, move);
  }

  return (
    <div className="chedit" style={{ left }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <input
        ref={input}
        spellCheck={false}
        className={valid ? "" : "bad"}
        value={text}
        aria-label={s.chordEditHint}
        onChange={(e) => {
          setText(e.target.value);
          setHi(-1);
        }}
        onBlur={() => {
          if (done.current) return;
          if (value() === null || t === current) finish("close", true);
          else finish("close");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            finish("close");
          } else if (e.key === "Tab") {
            e.preventDefault();
            finish(e.shiftKey ? "prev" : "next");
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish("close", true);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setHi((h) => Math.min(list.length - 1, h + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(-1, h - 1));
          }
        }}
      />
      {!valid && !list.length && <div className="chmsg">{s.unknownChord}</div>}
      {list.length > 0 && (
        <div className="chlist">
          {list.map((d, i) => (
            <div
              key={d.symbol}
              className={i === hi ? "on" : ""}
              onPointerDown={(e) => {
                e.preventDefault();
                done.current = true;
                onDone(d.symbol, "close");
              }}
            >
              {d.symbol}<small>{d.numeral}</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Akkoordgreep op donker, hoge E rechts zoals in elk akkoorddiagram. */
function DarkDiagram({ v }: { v: Voicing }) {
  const played = v.frets.filter((f): f is number => f !== null && f > 0);
  const max = played.length ? Math.max(...played) : 4;
  const min = played.length ? Math.min(...played) : 1;
  const start = max <= 4 ? 1 : min;
  const x0 = 14, dx = 16, y0 = 18, dy = 20;
  return (
    <svg width={110} height={118} viewBox="0 0 110 118">
      {start > 1 && <text x={x0 + 5 * dx + 6} y={y0 + dy * 0.6} fontSize="10" fill="#b4b4b4">{start}</text>}
      {Array.from({ length: 5 }, (_, f) => (
        <line key={f} x1={x0} x2={x0 + 5 * dx} y1={y0 + f * dy} y2={y0 + f * dy} stroke="#8a8a8a" strokeWidth={f === 0 && start === 1 ? 3.5 : 1} />
      ))}
      {Array.from({ length: 6 }, (_, i) => (
        <line key={i} x1={x0 + i * dx} x2={x0 + i * dx} y1={y0} y2={y0 + 4 * dy} stroke="#8a8a8a" strokeWidth={1} />
      ))}
      {v.barre && (
        <rect x={x0 + v.barre.from * dx - 6} y={y0 + (v.barre.fret - start + 0.5) * dy - 6} width={(v.barre.to - v.barre.from) * dx + 12} height={12} rx={6} fill="#cfcfcf" opacity={0.85} />
      )}
      {v.frets.map((f, i) => {
        const x = x0 + i * dx;
        if (f === null) return <text key={i} x={x} y={11} fontSize="11" textAnchor="middle" fill="#e4e4e4">×</text>;
        if (f === 0) return <circle key={i} cx={x} cy={8} r={4.5} fill="none" stroke="#e4e4e4" strokeWidth={1.4} />;
        return <circle key={i} cx={x} cy={y0 + (f - start + 0.5) * dy} r={6.5} fill="#e4e4e4" />;
      })}
    </svg>
  );
}

/**
 * Het tempo in het venster rechts van het transport. Klik om te typen (het
 * getal staat meteen geselecteerd, Enter zet, Escape laat), sleep omhoog of
 * omlaag om te verzetten (Shift voor fijn, in honderdsten), of pijltjes
 * (Shift voor tien). Tijdens slepen loopt het getal mee; zetten gebeurt bij
 * loslaten, zodat het een stap is voor ongedaan maken.
 */
function TempoField({ bpm, disabled, editing, title, onEdit, onSet }: {
  bpm: number;
  disabled: boolean;
  editing: boolean;
  title: string;
  onEdit(on: boolean): void;
  onSet(n: number): void;
}) {
  const [drag, setDrag] = useState<{ y: number; from: number; now: number; moved: boolean } | null>(null);
  const clamp = (n: number) => Math.round(Math.max(30, Math.min(300, n)) * 100) / 100;
  if (editing) {
    return (
      <input
        className="v edit tempo"
        type="text"
        inputMode="decimal"
        defaultValue={Number.isInteger(bpm) ? String(bpm) : bpm.toFixed(2)}
        autoFocus
        spellCheck={false}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          onEdit(false);
          const n = Number(e.target.value.replace(",", "."));
          if (Number.isFinite(n) && n >= 30 && n <= 300) onSet(clamp(n));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") onEdit(false);
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = Number(e.currentTarget.value.replace(",", ".")) || bpm;
            const step = (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
            e.currentTarget.value = String(clamp(n + step));
            e.currentTarget.select();
          }
        }}
      />
    );
  }
  const shown = drag ? drag.now : bpm;
  return (
    <button
      className={`v click tempo ${drag?.moved ? "dragging" : ""}`}
      disabled={disabled}
      title={title}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ y: e.clientY, from: bpm, now: bpm, moved: false });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const dy = drag.y - e.clientY;
        if (!drag.moved && Math.abs(dy) < 3) return;
        // Een tel per 3 pixels, met Shift een honderdste per pixel.
        const now = clamp(e.shiftKey ? drag.from + dy * 0.01 : Math.round(drag.from + dy / 3));
        setDrag({ ...drag, now, moved: true });
      }}
      onPointerUp={() => {
        if (!drag) return;
        setDrag(null);
        if (drag.moved) onSet(drag.now);
        else onEdit(true);
      }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        e.stopPropagation();
        onSet(clamp(bpm + (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1)));
      }}
    >
      {shown.toFixed(2)}
    </button>
  );
}

/**
 * De inserts in een spoorkop, zoals in Pro Tools: de effecten van het spoor als
 * vakjes (klik opent, rechts klikken voor het menu), en een + voor het volgende.
 */
function TrackInserts({ inserts = [], missingFx, onAddInsert, onOpenInsert, onInsertMenu, s }: {
  inserts?: Effect[]; missingFx?: ReadonlyMap<string, string>; onAddInsert(e: React.MouseEvent): void; onOpenInsert(id: string, e?: React.MouseEvent): void; onInsertMenu(id: string, e: React.MouseEvent): void; s: StudioDict;
}) {
  return (
    <div className="tins" onClick={(e) => e.stopPropagation()}>
      {inserts.map((fx, i) => (
        <button
          key={fx.id}
          data-ins={i}
          className={`slot fx on ${fx.bypass ? "bypass" : ""}${missingFx?.has(fx.id) ? " missing" : ""}`}
          title={missingFx?.has(fx.id) ? MISSING.slot(missingFx.get(fx.id)!) : `${effectName(fx, s.fxNames)}${fx.bypass ? ` (${s.fxBypass})` : ""}`}
          onClick={(e) => onOpenInsert(fx.id, e)}
          onContextMenu={(e) => onInsertMenu(fx.id, e)}
        >
          {effectName(fx, s.fxNames)}
        </button>
      ))}
      {inserts.length < MAX_INSERTS && (
        <button className="slot fx add" data-ins={inserts.length} title={s.fxAdd} onClick={(e) => onAddInsert(e)} onContextMenu={(e) => onAddInsert(e)}>+</button>
      )}
    </div>
  );
}

/** Het volume van de klik in zijn menu: het getal loopt mee met de schuif. */
function ClickVolume({ label, db, onChange }: { label: string; db: number; onChange(db: number): void }) {
  const [cur, setCur] = useState(db);
  return (
    <label className="ctxslider">
      <span>{label}</span>
      <input
        type="range" min={0} max={1} step={0.005}
        value={dbToFader(cur)}
        onChange={(ev) => {
          const v = faderToDb(Number(ev.target.value));
          const next = Number.isFinite(v) ? Math.round(v * 10) / 10 : -100;
          setCur(next);
          onChange(next);
        }}
      />
      <span className="num">{formatDb(cur)}</span>
    </label>
  );
}

/** Het oogje in de Tracks-lijst: open is zichtbaar, doorgestreept is verborgen. */
function Eye({ on, title, onToggle }: { on: boolean; title: string; onToggle(): void }) {
  return (
    <button className={`eye ${on ? "" : "off"}`} title={title} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onToggle(); }}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="8" cy="8" r="2" fill="currentColor" />
        {!on && <path d="M2.5 13.5 13.5 2.5" stroke="currentColor" strokeWidth="1.4" />}
      </svg>
    </button>
  );
}

/**
 * Een lijst die alleen gebouwd wordt als iemand hem vraagt, en hoogstens één keer per render: de functie
 * van de laatste render, onthouden tot er een nieuwe render is (dan is er een nieuwe functie).
 */
function useLazyPerRender<T>(build: () => T, key: { current: unknown }): () => T {
  const latest = useRef(build);
  // De functie van deze render, ook voor wie hem tijdens deze render al aanroept (Mix, inspector).
  // eslint-disable-next-line react-hooks/refs
  latest.current = build;
  const memo = useRef<{ k: unknown; v: T } | null>(null);
  // Opnieuw bouwen alleen als `key` (de stand waar de stroken van afhangen) veranderde: een venster openen of sluiten
  // (EQ, sampler, analyzer) bouwt de 150 stroken dan niet opnieuw.
  const [get] = useState(() => () => {
    const k = key.current;
    if (!memo.current || memo.current.k !== k) memo.current = { k, v: latest.current() };
    return memo.current.v;
  });
  return get;
}
