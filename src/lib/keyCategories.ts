// De categorieën van het venster Keys (KeysPanel.tsx, 23-12-2026, Jasper: "het keys scherm is ook mega overweldigend").
// Record op CommandId: een nieuw commando weigert de compiler tot het hier een plek heeft. Zonder React.

import type { CommandId } from "./hotkeys";

export const KEY_CATS = ["playback", "navigate", "edit", "move", "midi", "tracks", "windows", "app"] as const;
export type KeyCat = (typeof KEY_CATS)[number];

export const CAT_OF: Record<CommandId, KeyCat> = {
  play: "playback", stop: "playback", toStart: "playback", record: "playback", loop: "playback", loopSelection: "playback",
  autoPunch: "playback", quickPunch: "playback", punchFromSel: "playback", click: "playback", countIn: "playback", preRoll: "playback",
  tapTempo: "playback", lowLatency: "playback",

  zoomIn: "navigate", zoomOut: "navigate", nextTransient: "navigate", prevTransient: "navigate", goToTimecode: "navigate",
  framePrev: "navigate", frameNext: "navigate", addMarker: "navigate", nextMarker: "navigate", prevMarker: "navigate", markerList: "navigate",
  goToMarker1: "navigate", goToMarker2: "navigate", goToMarker3: "navigate", goToMarker4: "navigate", goToMarker5: "navigate",
  goToMarker6: "navigate", goToMarker7: "navigate", goToMarker8: "navigate", goToMarker9: "navigate",

  undo: "edit", redo: "edit", undoHistory: "edit", copy: "edit", paste: "edit", clear: "edit", duplicate: "edit", split: "edit",
  joinRegions: "edit", crossfade: "edit", trimToSelection: "edit", trimStartToCursor: "edit", trimEndToCursor: "edit", clipGain: "edit",
  quantizeAudio: "edit", insertTime: "edit", removeTime: "edit", capture: "edit", newScratchPad: "edit", emoji: "edit",
  compPromote: "edit", compPrevTake: "edit", compNextTake: "edit",

  gridCycle: "move", gridRelative: "move", editSlip: "move", editShuffle: "move", editRippleAll: "move", spot: "move",
  nudgeLeft: "move", nudgeRight: "move", nudgeContentLeft: "move", nudgeContentRight: "move", nudgeStartLeft: "move",
  nudgeStartRight: "move", nudgeEndLeft: "move", nudgeEndRight: "move",

  musicalTyping: "midi", captureMidi: "midi", detectChords: "midi", patterns: "midi",
  transposeUp: "midi", transposeDown: "midi", transposeOctUp: "midi", transposeOctDown: "midi",

  newMono: "tracks", newStereo: "tracks", renameTrack: "tracks", renameTracks: "tracks", armTrack: "tracks", soloTrack: "tracks",
  muteTrack: "tracks", hideTrack: "tracks", showHidden: "tracks", pinTrack: "tracks", taller: "tracks", shorter: "tracks",
  groupTracks: "tracks", folderTracks: "tracks", vcaTracks: "tracks", freezeTrack: "tracks", bounceInPlace: "tracks",
  showAutomation: "tracks", autoFocus: "tracks", importAudio: "tracks", importVideo: "tracks", missingAudio: "tracks",

  toggleEditMix: "windows", showEdit: "windows", showMix: "windows", sessionView: "windows", newEditWindow: "windows", newMixWindow: "windows",
  inspector: "windows", toggleTracks: "windows", togglePanel: "windows", toggleBrowser: "windows", toggleNotes: "windows", rack: "windows",
  modulators: "windows", analyzer: "windows", tuner: "windows", triads: "windows", videoWindow: "windows", videoSettings: "windows",

  bounce: "app", commandPalette: "app", radialMenu: "app", customizeLayout: "app", preferences: "app", hotkeys: "app", mapping: "app",
};

const ORDER = Object.keys(CAT_OF) as CommandId[];
/** De commando's van een categorie, in de volgorde van hierboven. */
export const commandsIn = (cat: KeyCat): CommandId[] => ORDER.filter((c) => CAT_OF[c] === cat);

/** Past een commando bij de zoekvraag: elk woord in de naam, de uitleg, de categorie of een toets ("ctrl+l"). */
export function keyMatches(q: string, hay: string[]): boolean {
  const text = hay.join(" ").toLowerCase();
  return q.toLowerCase().trim().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

