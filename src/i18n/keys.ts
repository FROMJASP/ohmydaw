// Teksten van het venster Keys (alleen Engels). Namen waar de lange naam van een commando te lang is voor een rij;
// anders geldt de korte naam uit het menu (appMenu.short), zodat een handeling overal hetzelfde heet.
import type { CommandId } from "@/lib/hotkeys";
import type { KeyCat } from "@/lib/keyCategories";

export const KEYS = {
  cats: {
    playback: "Play and record", navigate: "Navigate", edit: "Edit", move: "Move and grid", midi: "MIDI and notes",
    tracks: "Tracks", windows: "Windows", app: "App",
  } satisfies Record<KeyCat, string>,
  more: { midimap: "MIDI controllers", radial: "Radial menu", scripts: "Scripts" },
  search: "Search a command or key, like split or ctrl+l",
  clear: "Clear search",
  none: "No command matches.",
  add: "Add a key",
  set: "Set of keys",
  menu: "Manage sets",
  rename: "Rename set…",
  newLike: (daw: string) => `New set like ${daw}`,
  reset: (daw: string) => `Reset to ${daw}`,
  del: "Delete set…",
  renameAsk: "Name for this set of keys.",
  renameOk: "Rename",
  markers: "Go to marker 1 to 9",
  names: {
    inspector: "Channel strip", toggleTracks: "Track list", togglePanel: "Side panel", toggleBrowser: "Browser", toggleNotes: "Notes",
    videoWindow: "Video window", videoSettings: "Video settings", clear: "Delete", toStart: "Go to start", clipGain: "Clip gain line",
    showAutomation: "Automation", autoFocus: "Automation follows touch", bounce: "Export", nudgeContentLeft: "Slip contents left",
    nudgeContentRight: "Slip contents right", transposeOctUp: "Transpose up an octave", transposeOctDown: "Transpose down an octave",
    goToTimecode: "Go to timecode", framePrev: "Previous video frame", frameNext: "Next video frame", gridCycle: "Change grid",
    mapping: "Assign keys by clicking buttons", hotkeys: "Keys", editSlip: "Slip mode", editShuffle: "Shuffle mode",
    armTrack: "Record enable", muteTrack: "Mute", soloTrack: "Solo", renameTrack: "Rename",
  } as Partial<Record<CommandId, string>>,
};
