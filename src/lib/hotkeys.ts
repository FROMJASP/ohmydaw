// Sneltoetsen van de studio. Elke handeling is een commando met hoogstens één
// toets. Toetsen staan in sets, zodat mensen op dezelfde computer elk hun eigen
// indeling hebben, en een set begint bij een template: makemusic zelf, of de
// gangbare toetsen van een bekende DAW. Geen browser en geen React hier, zodat
// het rekenwerk na te rekenen is (scripts/verify-theory.ts).
//
// Een toets schrijven we als "Mod+Shift+Z". Mod is Cmd op de Mac en Ctrl op
// Windows en Linux, zoals elke DAW het ook doet. De toets zelf komt uit de
// fysieke plek op het toetsenbord (KeyboardEvent.code), zodat een toets ook met
// Option op de Mac of op een ander toetsenbord dezelfde blijft.

export const COMMANDS = [
  // transport
  { id: "play", group: "transport" },
  { id: "stop", group: "transport" },
  { id: "toStart", group: "transport" },
  { id: "record", group: "transport" },
  { id: "loop", group: "transport" },
  { id: "loopSelection", group: "transport" },
  { id: "autoPunch", group: "transport" },
  { id: "quickPunch", group: "transport" },
  { id: "punchFromSel", group: "transport" },
  { id: "addMarker", group: "transport" },
  { id: "nextMarker", group: "transport" },
  { id: "goToTimecode", group: "transport" },
  { id: "framePrev", group: "transport" },
  { id: "frameNext", group: "transport" },
  { id: "prevMarker", group: "transport" },
  { id: "goToMarker1", group: "transport" },
  { id: "goToMarker2", group: "transport" },
  { id: "goToMarker3", group: "transport" },
  { id: "goToMarker4", group: "transport" },
  { id: "goToMarker5", group: "transport" },
  { id: "goToMarker6", group: "transport" },
  { id: "goToMarker7", group: "transport" },
  { id: "goToMarker8", group: "transport" },
  { id: "goToMarker9", group: "transport" },
  { id: "click", group: "transport" },
  { id: "countIn", group: "transport" },
  { id: "preRoll", group: "transport" },
  { id: "tapTempo", group: "transport" },
  { id: "lowLatency", group: "transport" },
  // vensters
  { id: "toggleEditMix", group: "windows" },
  { id: "showEdit", group: "windows" },
  { id: "showMix", group: "windows" },
  { id: "newEditWindow", group: "windows" },
  { id: "newMixWindow", group: "windows" },
  { id: "inspector", group: "windows" },
  { id: "toggleTracks", group: "windows" },
  { id: "togglePanel", group: "windows" },
  { id: "toggleBrowser", group: "windows" },
  { id: "toggleNotes", group: "windows" },
  { id: "modulators", group: "windows" },
  { id: "sessionView", group: "windows" },
  { id: "analyzer", group: "windows" },
  { id: "rack", group: "windows" },
  { id: "patterns", group: "windows" },
  { id: "commandPalette", group: "windows" },
  { id: "radialMenu", group: "windows" },
  { id: "markerList", group: "windows" },
  { id: "customizeLayout", group: "windows" },
  { id: "showHidden", group: "windows" },
  { id: "showAutomation", group: "windows" },
  { id: "autoFocus", group: "windows" },
  { id: "clipGain", group: "windows" },
  { id: "tuner", group: "windows" },
  { id: "triads", group: "windows" },
  { id: "preferences", group: "windows" },
  { id: "hotkeys", group: "windows" },
  { id: "bounce", group: "windows" },
  { id: "videoWindow", group: "windows" },
  { id: "videoSettings", group: "windows" },
  { id: "mapping", group: "windows" },
  // sporen
  { id: "newMono", group: "tracks" },
  { id: "newStereo", group: "tracks" },
  { id: "renameTrack", group: "tracks" },
  { id: "renameTracks", group: "tracks" },
  { id: "pinTrack", group: "tracks" },
  { id: "armTrack", group: "tracks" },
  { id: "muteTrack", group: "tracks" },
  { id: "hideTrack", group: "tracks" },
  { id: "soloTrack", group: "tracks" },
  { id: "taller", group: "tracks" },
  { id: "shorter", group: "tracks" },
  // bewerken
  { id: "undo", group: "edit" },
  { id: "redo", group: "edit" },
  { id: "undoHistory", group: "edit" },
  { id: "emoji", group: "edit" },
  { id: "copy", group: "edit" },
  { id: "paste", group: "edit" },
  { id: "clear", group: "edit" },
  { id: "split", group: "edit" },
  { id: "duplicate", group: "edit" },
  { id: "crossfade", group: "edit" },
  { id: "quantizeAudio", group: "edit" },
  { id: "nudgeLeft", group: "edit" },
  { id: "nudgeRight", group: "edit" },
  { id: "nudgeContentLeft", group: "edit" },
  { id: "nudgeContentRight", group: "edit" },
  { id: "nudgeStartLeft", group: "edit" },
  { id: "nudgeStartRight", group: "edit" },
  { id: "nudgeEndLeft", group: "edit" },
  { id: "nudgeEndRight", group: "edit" },
  { id: "spot", group: "edit" },
  { id: "editSlip", group: "edit" },
  { id: "editShuffle", group: "edit" },
  { id: "editRippleAll", group: "edit" },
  { id: "gridRelative", group: "edit" },
  { id: "musicalTyping", group: "edit" },
  { id: "captureMidi", group: "edit" },
  { id: "capture", group: "edit" },
  { id: "compPromote", group: "edit" },
  { id: "compPrevTake", group: "edit" },
  { id: "compNextTake", group: "edit" },
  { id: "joinRegions", group: "edit" },
  { id: "trimToSelection", group: "edit" },
  { id: "insertTime", group: "edit" },
  { id: "removeTime", group: "edit" },
  { id: "newScratchPad", group: "edit" },
  { id: "transposeUp", group: "edit" },
  { id: "transposeDown", group: "edit" },
  { id: "transposeOctUp", group: "edit" },
  { id: "transposeOctDown", group: "edit" },
  { id: "trimStartToCursor", group: "edit" },
  { id: "trimEndToCursor", group: "edit" },
  { id: "nextTransient", group: "edit" },
  { id: "prevTransient", group: "edit" },
  { id: "gridCycle", group: "edit" },
  { id: "groupTracks", group: "tracks" },
  { id: "folderTracks", group: "tracks" },
  { id: "vcaTracks", group: "tracks" },
  { id: "importAudio", group: "tracks" },
  { id: "importVideo", group: "tracks" },
  { id: "missingAudio", group: "tracks" },
  { id: "freezeTrack", group: "tracks" },
  { id: "bounceInPlace", group: "tracks" },
  { id: "detectChords", group: "tracks" },
  { id: "zoomIn", group: "edit" },
  { id: "zoomOut", group: "edit" },
] as const;

export type CommandId = (typeof COMMANDS)[number]["id"];
export type CommandGroup = (typeof COMMANDS)[number]["group"];
/** Per commando zijn toetsen; meer dan één mag (Delete en Backspace allebei wissen). */
export type Bindings = Partial<Record<CommandId, string[]>>;

/** Oude sets bewaarden één toets per commando als tekst; die worden een lijst. */
export function normalize(raw: Record<string, string | string[] | undefined>): Bindings {
  const out: Bindings = {};
  for (const c of COMMANDS) {
    const v = raw[c.id];
    const list = Array.isArray(v) ? v : v ? [v] : [];
    if (list.length) out[c.id] = [...new Set(list)];
  }
  return out;
}

/** Wat de fysieke toetsen heten, voor zover ze een sneltoets kunnen zijn. */
const CODE_NAMES: Record<string, string> = {
  Space: "Space", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Insert: "Insert",
  Equal: "=", Minus: "-", BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".",
  Slash: "/", Semicolon: ";", Quote: "'", Backquote: "`", Backslash: "\\", IntlBackslash: "§",
  NumpadMultiply: "Num*", NumpadDivide: "Num/", NumpadAdd: "Num+", NumpadSubtract: "Num-",
  NumpadDecimal: "Num.", NumpadEnter: "NumEnter", NumpadComma: "Num,",
};

/** Is dit de naam van een toets die een sneltoets kan zijn (zoals keyName hem geeft)? Voor gedeelde workspaces. */
export function isKeyName(k: string): boolean {
  return /^[A-Z0-9]$/.test(k) || /^Num[0-9]$/.test(k) || /^F([1-9]|1[0-9])$/.test(k) || Object.values(CODE_NAMES).includes(k);
}

/** De naam van een fysieke toets, of null voor een toets die geen sneltoets kan zijn. */
export function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return "Num" + code.slice(6);
  if (/^F([1-9]|1[0-9])$/.test(code)) return code;
  return CODE_NAMES[code] ?? null;
}

export interface KeyInput {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Een toetsaanslag als tekst. Null bij alleen een modifier, Escape (dat is
 * altijd annuleren) of een toets die we niet kennen.
 */
export function comboOf(e: KeyInput, mac: boolean): string | null {
  if (e.code === "Escape") return null;
  const key = keyName(e.code);
  if (!key) return null;
  const parts: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (mac && e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

const MAC_SYMBOL: Record<string, string> = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧" };
const ARROWS: Record<string, string> = { Up: "↑", Down: "↓", Left: "←", Right: "→" };

/** Een toets om te tonen: ⇧⌘Z op de Mac, Ctrl+Shift+Z elders. */
export function formatCombo(combo: string | undefined | null, mac: boolean): string {
  if (!combo) return "";
  const parts = combo.split("+");
  // "Num+" eindigt op een plus: die hoort bij de toets, niet tussen de delen.
  if (combo.endsWith("+") && parts[parts.length - 1] === "") {
    parts.splice(parts.length - 2, 2, parts[parts.length - 2] + "+");
  }
  const key = parts.pop() ?? "";
  const shownKey = ARROWS[key] ?? key;
  if (mac) {
    const order = ["Ctrl", "Alt", "Shift", "Mod"];
    const mods = order.filter((m) => parts.includes(m)).map((m) => MAC_SYMBOL[m]);
    return mods.join("") + shownKey;
  }
  const mods = parts.map((m) => (m === "Mod" ? "Ctrl" : m));
  return [...mods, shownKey].join("+");
}

/**
 * A tot en met G zonder modifier typen een akkoord. Geef je zo'n letter aan een
 * commando (Logic en Cubase doen dat met C), dan gaat het commando voor en
 * typt die letter geen akkoord meer; de andere letters wel. Dit is dus een
 * waarschuwing, geen verbod.
 */
export function reservedFor(combo: string): "typeChord" | null {
  return /^[A-G]$/.test(combo) ? "typeChord" : null;
}

/** Welk ander commando deze toets al heeft, of null als hij vrij is. */
export function conflictOf(bindings: Bindings, combo: string, except?: CommandId): CommandId | null {
  for (const c of COMMANDS) {
    if (c.id !== except && bindings[c.id]?.includes(combo)) return c.id;
  }
  return null;
}

/**
 * Een toets geven aan een commando. "replace" maakt hem de enige toets van dat
 * commando, "add" zet hem erbij. Wie hem al had raakt hem kwijt. Null haalt
 * alle toetsen van het commando weg.
 */
export function assign(bindings: Bindings, cmd: CommandId, combo: string | null, mode: "replace" | "add" = "replace"): Bindings {
  const next: Bindings = { ...bindings };
  if (!combo) {
    delete next[cmd];
    return next;
  }
  const other = conflictOf(next, combo, cmd);
  if (other) {
    const rest = (next[other] ?? []).filter((k) => k !== combo);
    if (rest.length) next[other] = rest;
    else delete next[other];
  }
  const mine = mode === "add" ? [...(next[cmd] ?? []).filter((k) => k !== combo), combo] : [combo];
  next[cmd] = mine;
  return next;
}

/** Eén toets van een commando weghalen. */
export function removeKey(bindings: Bindings, cmd: CommandId, combo: string): Bindings {
  const next: Bindings = { ...bindings };
  const rest = (next[cmd] ?? []).filter((k) => k !== combo);
  if (rest.length) next[cmd] = rest;
  else delete next[cmd];
  return next;
}

/** Het commando bij een toets in deze set. */
export function commandFor(bindings: Bindings, combo: string): CommandId | null {
  return conflictOf(bindings, combo);
}

/**
 * Toetsen die de browser zelf al gebruikt en niet altijd afstaat (een nieuw
 * tabblad, de adresbalk, herladen). In de desktop-app werken ze wel.
 */
const BROWSER_KEYS = new Set(["Mod+T", "Mod+W", "Mod+N", "Mod+Shift+N", "Mod+Shift+T", "Mod+L", "Mod+R", "Mod+Q", "Mod+Tab", "F5", "Mod+Shift+W"]);
export function browserReserved(combo: string): boolean {
  return BROWSER_KEYS.has(combo);
}

// ---------------------------------------------------------------- templates

export type TemplateId = "makemusic" | "protools" | "logic" | "ableton" | "cubase" | "reaper";

/**
 * Het begin van een set. De DAW-templates volgen de standaardtoetsen van dat
 * programma voor zover het die handeling kent; wat het programma niet standaard
 * op een toets heeft, staat hier ook leeg. Waar een DAW het anders noemt (Mixer
 * in plaats van Mix, Cycle in plaats van Loop) is het dichtstbijzijnde gekozen.
 */
type Raw = Partial<Record<CommandId, string | string[]>>;
/** Wat elke template gemeen heeft: Voorkeuren onder Mod+, en wissen met Delete en Backspace, zoals op elk systeem. */
const COMMON: Raw = { preferences: "Mod+,", clear: ["Delete", "Backspace"], undo: "Mod+Z", redo: "Mod+Shift+Z", undoHistory: "Mod+Alt+Z", copy: "Mod+C", paste: "Mod+V", mapping: "Mod+K", emoji: "Mod+Alt+E",
  // Radial menu (RadialMenu.tsx): W vasthouden (Jasper vroeg erom, 8-12-2026: "geen radial menu als ik w ingedrukt hou"),
  // plus de toets links van de 1. Op een Mac met een ISO-toetsenbord is dat § (IntlBackslash).
  radialMenu: ["W", "`", "§"] };

const RAW: Record<TemplateId, { name: string; bindings: Raw }> = {
  makemusic: {
    name: "OhMyDAW",
    bindings: {
      ...COMMON,
      play: "Space", toStart: "Enter", record: "R", loop: "L", click: "K", countIn: "Shift+K", tapTempo: "T",
      toggleEditMix: ["Tab", "Mod+="], newMono: "Mod+Shift+N", renameTrack: "Mod+Shift+R",
      armTrack: "Shift+R", muteTrack: "Shift+M", soloTrack: "Shift+S", taller: "Mod+Up", shorter: "Mod+Down",
      zoomIn: ["Mod+]", "Mod+Shift+="], zoomOut: ["Mod+[", "Mod+-"], hotkeys: "Mod+/",
      split: "Mod+E", gridCycle: "Mod+Alt+G", groupTracks: "Mod+G", folderTracks: "Mod+Shift+G", vcaTracks: "Mod+Alt+V", importAudio: "Mod+Shift+I", crossfade: "Mod+F", bounce: "Mod+Alt+B",
      toggleTracks: "Mod+Alt+T", inspector: ["I", "Mod+Alt+I"], togglePanel: "Mod+Alt+P", showHidden: "H", hideTrack: "Shift+H", toggleBrowser: "Mod+B",
      lowLatency: "Mod+Alt+L", duplicate: "Mod+D", loopSelection: "Mod+L", autoFocus: "Alt+A", toggleNotes: "Mod+Alt+N", modulators: "Mod+Alt+M", sessionView: "Mod+Alt+J", analyzer: "Mod+Alt+Y", rack: "Mod+Alt+C", patterns: "Mod+Alt+D", commandPalette: "Mod+Shift+P", clipGain: "Ctrl+Shift+-",
      // Nudge (stap 4 van docs/regions-ux.md): Alt+pijl verschuift, met Mod de inhoud, met Shift het begin, Mod+Shift het eind.
      nudgeLeft: "Alt+Left", nudgeRight: "Alt+Right", nudgeContentLeft: "Mod+Alt+Left", nudgeContentRight: "Mod+Alt+Right",
      nudgeStartLeft: "Alt+Shift+Left", nudgeStartRight: "Alt+Shift+Right", nudgeEndLeft: "Mod+Alt+Shift+Left", nudgeEndRight: "Mod+Alt+Shift+Right",
      spot: "Mod+Alt+S",
      // Bewerkstanden: R van ripple.
      editShuffle: "Mod+Alt+R", editRippleAll: "Mod+Alt+Shift+R",
      // Het computertoetsenbord als keyboard.
      musicalTyping: "Mod+Shift+K",
      // Capture MIDI: wat je net speelde zonder op opnemen te drukken (zoals Ableton).
      captureMidi: "Mod+Shift+C",
      // Capture: de tijdselectie als clip in de Clips (zoals Pro Tools).
      capture: "Mod+R",
      // Comping (compStyle.ts): promoten en per stuk een andere take.
      compPromote: "Mod+Alt+Up", compPrevTake: "Mod+Alt+Shift+Up", compNextTake: "Mod+Alt+Shift+Down",
      // Samenvoegen (heal of consolideren), bijsnijden tot selectie en cursor, naar de volgende of vorige aanslag.
      joinRegions: "Mod+J", trimToSelection: "Alt+T", trimStartToCursor: "Alt+[", trimEndToCursor: "Alt+]", nextTransient: ".", prevTransient: ",",
      // Tijd invoegen en weghalen over het hele stuk (zoals Ableton).
      insertTime: "Mod+I", removeTime: "Mod+Shift+Backspace",
      // Transponeren van de gekozen regions en blokken (zoals Logic); met Shift een octaaf.
      transposeUp: "Alt+Up", transposeDown: "Alt+Down", transposeOctUp: "Alt+Shift+Up", transposeOctDown: "Alt+Shift+Down",
      // Punch (docs/punch.md): auto-punch aan/uit, quick punch, bereik uit de selectie.
      autoPunch: "Mod+Alt+U", quickPunch: "Mod+Shift+Space", punchFromSel: "Mod+Alt+Shift+U",
      // Markers (docs/markers.md): M zet er een op de cursor, Alt+cijfer springt naar marker 1 tot 9, Alt+, en Alt+. ernaast.
      addMarker: "M", nextMarker: "Alt+.", prevMarker: "Alt+,", markerList: "Mod+Alt+K",
      // Video (docs/video.md): een beeld terug of verder, en naar een getypte timecode.
      framePrev: "Shift+Left", frameNext: "Shift+Right", goToTimecode: "Mod+Shift+J",
      goToMarker1: "Alt+1", goToMarker2: "Alt+2", goToMarker3: "Alt+3", goToMarker4: "Alt+4", goToMarker5: "Alt+5", goToMarker6: "Alt+6", goToMarker7: "Alt+7", goToMarker8: "Alt+8", goToMarker9: "Alt+9",
    },
  },
  protools: {
    name: "Pro Tools",
    bindings: {
      ...COMMON,
      play: "Space", toStart: "Enter", record: ["F12", "Mod+Space"], loop: "Mod+Shift+L", click: "Num7", countIn: "Num8",
      toggleEditMix: "Mod+=", newMono: "Mod+Shift+N",
      armTrack: "Shift+R", muteTrack: "Shift+M", soloTrack: "Shift+S", taller: "Ctrl+Up", shorter: "Ctrl+Down",
      // Met Commands Keyboard Focus aan (zoals de meeste Pro Tools-gebruikers werken): T en R zoomen,
      // B is Separate, F is Fades. B en F typen in deze set dus geen akkoord.
      zoomIn: ["Mod+]", "T"], zoomOut: ["Mod+[", "R"], split: ["Mod+E", "B"], importAudio: "Mod+Shift+I", crossfade: ["Mod+F", "F"], bounce: "Mod+Alt+B",
      toggleTracks: "Mod+Alt+T", inspector: "Mod+Alt+I", togglePanel: "Mod+Alt+P", groupTracks: "Mod+G", duplicate: "Mod+D", toggleBrowser: "Alt+;",
      // Show/Hide Clip Gain Line.
      clipGain: "Ctrl+Shift+-",
      // Nudge met + en - op het numerieke toetsenbord (en , . met Commands Keyboard Focus); Ctrl de inhoud,
      // Alt het begin, Cmd het eind.
      nudgeLeft: ["Num-", ","], nudgeRight: ["Num+", "."], nudgeContentLeft: "Ctrl+Num-", nudgeContentRight: "Ctrl+Num+",
      nudgeStartLeft: ["Alt+Num-", "Alt+,"], nudgeStartRight: ["Alt+Num+", "Alt+."], nudgeEndLeft: "Mod+Num-", nudgeEndRight: "Mod+Num+",
      // Shuffle F1, Slip F2, zoals de Edit Modes van Pro Tools.
      editShuffle: "F1", editSlip: "F2",
      // Heal Separation, Trim to Selection, Trim Start/End to Insertion (A, S met Commands Keyboard Focus), Tab to Transient.
      joinRegions: "Mod+H", trimToSelection: "Mod+T", trimStartToCursor: "A", trimEndToCursor: "S", nextTransient: "Tab", prevTransient: "Alt+Tab",
      // Insert Silence; Cut Time (Time Operations) heeft geen standaardtoets, hier die van Delete Time in Cubase.
      insertTime: "Mod+Shift+E", removeTime: "Mod+Shift+Backspace",
      // QuickPunch.
      quickPunch: "Mod+Shift+Space",
      // Capture (de selectie als clip in de Clips-lijst).
      capture: "Mod+R",
      // Copy Selection to Main Playlist en de versies van een clip doorlopen.
      compPromote: "Alt+Shift+Up", compPrevTake: "Mod+Alt+Shift+Up", compNextTake: "Mod+Alt+Shift+Down",
      // Memory locations: Enter op het numerieke toetsenbord zet er een, Cmd+5 (numeriek) opent het venster; terugroepen
      // gaat in Pro Tools met punt-cijfer-punt, hier Alt+cijfer.
      addMarker: "NumEnter", markerList: "Mod+Num5",
      goToMarker1: "Alt+1", goToMarker2: "Alt+2", goToMarker3: "Alt+3", goToMarker4: "Alt+4", goToMarker5: "Alt+5", goToMarker6: "Alt+6", goToMarker7: "Alt+7", goToMarker8: "Alt+8", goToMarker9: "Alt+9",
    },
  },
  logic: {
    name: "Logic Pro",
    bindings: {
      ...COMMON,
      play: "Space", toStart: "Enter", record: "R", loop: "C", click: "K", countIn: "Shift+K",
      toggleEditMix: "X", newMono: "Mod+Alt+N", inspector: "I", togglePanel: "Y", toggleTracks: "Mod+Alt+T", toggleBrowser: "F",
      muteTrack: "M", soloTrack: "S", taller: "Mod+Down", shorter: "Mod+Up",
      zoomIn: "Mod+Right", zoomOut: "Mod+Left", split: "Mod+T", importAudio: "Mod+Shift+I", bounce: "Mod+B",
      duplicate: "Mod+R", loopSelection: "Mod+U", undoHistory: "Alt+Z", toggleNotes: "Mod+Alt+P",
      nudgeLeft: "Alt+Left", nudgeRight: "Alt+Right",
      // Cmd+K is Musical Typing in Logic; het toetsen-toewijzen gaat dan naar Alt+K (Key Commands in Logic).
      musicalTyping: "Mod+K", mapping: "Alt+K",
      // Capture as Recording.
      captureMidi: "Shift+R",
      // Join, Trim Region Start/End to Playhead.
      joinRegions: "Mod+J", trimStartToCursor: "Alt+[", trimEndToCursor: "Alt+]",
      // Insert Silence Between Locators en Cut Section Between Locators.
      insertTime: "Mod+Ctrl+Z", removeTime: "Mod+Ctrl+X",
      // Transpose Region/Event +1/-1 Semitone en +12/-12.
      transposeUp: "Alt+Up", transposeDown: "Alt+Down", transposeOctUp: "Alt+Shift+Up", transposeOctDown: "Alt+Shift+Down",
      // Create Marker (Alt+'), Go to Next/Previous Marker (Alt+. en Alt+,), Open Marker List (Mod+Alt+K).
      addMarker: "Alt+'", nextMarker: "Alt+.", prevMarker: "Alt+,", markerList: "Mod+Alt+K",
      goToMarker1: "Alt+1", goToMarker2: "Alt+2", goToMarker3: "Alt+3", goToMarker4: "Alt+4", goToMarker5: "Alt+5", goToMarker6: "Alt+6", goToMarker7: "Alt+7", goToMarker8: "Alt+8", goToMarker9: "Alt+9",
    },
  },
  ableton: {
    name: "Ableton Live",
    bindings: {
      ...COMMON,
      play: "Space", toStart: "Home", record: "F9", loopSelection: "Mod+L", duplicate: "Mod+D",
      // Tab wisselt Arrangement en Session, zoals in Live (de mixer zit daar in de Session View; Mix zonder toets).
      sessionView: "Tab", newMono: "Mod+T", renameTrack: "Mod+R",
      taller: "Alt+=", shorter: "Alt+-", zoomIn: "=", zoomOut: "-", split: "Mod+E", bounce: "Mod+Shift+R",
      toggleBrowser: "Mod+Alt+B", inspector: "Mod+Alt+I", toggleTracks: "Mod+Alt+T",
      // M zet de Computer MIDI Keyboard aan, zoals in Live.
      musicalTyping: "M",
      captureMidi: "Mod+Shift+C", joinRegions: "Mod+J",
      // Take lanes: Enter zet de selectie in de hoofdbaan, Cmd/Ctrl+pijl wisselt de take van een stuk.
      compPromote: "Enter", compPrevTake: "Mod+Up", compNextTake: "Mod+Down",
      // Insert Silence en Delete Time.
      insertTime: "Mod+I", removeTime: "Mod+Shift+Backspace",
      // Locators hebben in Live geen standaardtoets; hier die van OhMyDAW.
      addMarker: "Mod+Alt+M", nextMarker: "Alt+.", prevMarker: "Alt+,", markerList: "Mod+Alt+K",
      goToMarker1: "Alt+1", goToMarker2: "Alt+2", goToMarker3: "Alt+3", goToMarker4: "Alt+4", goToMarker5: "Alt+5", goToMarker6: "Alt+6", goToMarker7: "Alt+7", goToMarker8: "Alt+8", goToMarker9: "Alt+9",
    },
  },
  cubase: {
    name: "Cubase",
    bindings: {
      ...COMMON,
      play: "Space", toStart: "Num.", record: "Num*", loop: "Num/", click: "C",
      toggleEditMix: "F3", armTrack: "R", muteTrack: "M", soloTrack: "S", taller: "Mod+Down", shorter: "Mod+Up",
      zoomIn: "H", zoomOut: "G", duplicate: "Mod+D", loopSelection: "P",
      // Punch In (I).
      autoPunch: "I",
      nudgeLeft: "Mod+Left", nudgeRight: "Mod+Right", nudgeStartLeft: "Alt+Left", nudgeStartRight: "Alt+Right", nudgeEndLeft: "Alt+Shift+Left", nudgeEndRight: "Alt+Shift+Right",
      // Range > Insert Silence en Delete Time.
      insertTime: "Mod+Shift+E", removeTime: "Mod+Shift+Backspace",
      // Insert Marker, naar marker 1 tot 9 met het numerieke toetsenbord, volgende en vorige marker, het Markers-venster.
      addMarker: "Insert", nextMarker: "Shift+N", prevMarker: "Shift+B", markerList: "Mod+M",
      goToMarker1: "Num1", goToMarker2: "Num2", goToMarker3: "Num3", goToMarker4: "Num4", goToMarker5: "Num5", goToMarker6: "Num6", goToMarker7: "Num7", goToMarker8: "Num8", goToMarker9: "Num9",
    },
  },
  reaper: {
    name: "REAPER",
    bindings: {
      ...COMMON,
      play: "Space", toStart: "Home", record: "Mod+R", loop: "R",
      toggleEditMix: "Mod+M", newMono: "Mod+T", split: "S", zoomIn: "=", zoomOut: "-", bounce: "Mod+Alt+R", duplicate: "Mod+D", toggleBrowser: "Mod+Alt+X",
      nudgeLeft: "Num4", nudgeRight: "Num6", editShuffle: "Alt+P", editRippleAll: "Alt+Shift+P",
      // Move cursor to next/previous transient.
      nextTransient: "Tab", prevTransient: "Shift+Tab",
      // Remove contents of time selection (moving later items); Insert empty space heeft geen standaardtoets.
      insertTime: "Mod+Alt+Shift+I", removeTime: "Mod+Delete",
      // Item properties: Pitch item up/down one semitone (Num9/Num3) en een octaaf (Mod+Num9/Num3).
      transposeUp: "Num9", transposeDown: "Num3", transposeOctUp: "Mod+Num9", transposeOctDown: "Mod+Num3",
      // Insert marker (M), Go to marker 1 tot 9 (cijfers), volgende en vorige marker (] en [), Region/Marker Manager.
      addMarker: "M", nextMarker: "]", prevMarker: "[", markerList: "Mod+Alt+Shift+R",
      // Show action list (?).
      commandPalette: "Shift+/",
      goToMarker1: "1", goToMarker2: "2", goToMarker3: "3", goToMarker4: "4", goToMarker5: "5", goToMarker6: "6", goToMarker7: "7", goToMarker8: "8", goToMarker9: "9",
    },
  },
};

/**
 * Het begin van een set. De DAW-templates volgen de standaardtoetsen van dat
 * programma voor zover het die handeling kent; wat het programma niet standaard
 * op een toets heeft, staat hier ook leeg. Waar een DAW het anders noemt (Mixer
 * in plaats van Mix, Cycle in plaats van Loop) is het dichtstbijzijnde gekozen.
 */
export const TEMPLATES: Record<TemplateId, { name: string; bindings: Bindings }> = Object.fromEntries(
  Object.entries(RAW).map(([id, t]) => [id, { name: t.name, bindings: normalize(t.bindings as Record<string, string | string[]>) }]),
) as Record<TemplateId, { name: string; bindings: Bindings }>;

/**
 * Hoe vaak de templates toetsen hebben gekregen. Een set die van voor zo'n
 * ronde is, krijgt eenmalig de nieuwe toetsen van zijn template erbij.
 */
export const TEMPLATE_REV = 36;

/**
 * Toetsen die er in een template bij kwamen, in een bestaande set zetten: alleen
 * een toets die de set nog nergens gebruikt, zodat eigen keuzes blijven staan.
 */
export function withNewTemplateKeys(set: Bindings, template: Bindings): Bindings {
  const out: Bindings = { ...set };
  for (const [cmd, combos] of Object.entries(template) as [CommandId, string[]][]) {
    for (const combo of combos) {
      if (conflictOf(out, combo) === null) out[cmd] = [...(out[cmd] ?? []), combo];
    }
  }
  return out;
}

// ---------------------------------------------------------------- tap tempo

/** Na zo lang stilte begint tappen opnieuw. */
export const TAP_RESET_MS = 2000;

/**
 * Het tempo uit getapte momenten (in milliseconden). De laatste acht tikken
 * tellen; zat er ergens een gat van meer dan twee seconden, dan telt alleen wat
 * erna kwam. Minder dan twee tikken geeft nog geen tempo. Afgerond op hele bpm,
 * zoals het tempo van een stuk ook bewaard wordt.
 */
export function tapBpm(times: number[]): number | null {
  let start = 0;
  for (let i = 1; i < times.length; i++) if (times[i] - times[i - 1] > TAP_RESET_MS) start = i;
  const used = times.slice(Math.max(start, times.length - 8));
  if (used.length < 2) return null;
  const span = used[used.length - 1] - used[0];
  if (span <= 0) return null;
  const bpm = Math.round((60000 * (used.length - 1)) / span);
  return Math.max(30, Math.min(300, bpm));
}

/**
 * De toetsen van een template voor dit systeem. Buiten de Mac is Ctrl zelf al
 * Mod, dus een Mac-toets met Ctrl wordt daar Mod (Ctrl+Up wordt Ctrl+Up).
 */
export function templateBindings(id: TemplateId, mac: boolean): Bindings {
  const out: Bindings = {};
  const all = Object.entries(TEMPLATES[id].bindings) as [CommandId, string[]][];
  // Een Mac-toets met Cmd én Ctrl wordt buiten de Mac gewoon Mod: valt hij dan op een toets van een ander commando
  // (Ctrl+Cmd+Z van Logic op Undo), dan vervalt hij daar.
  const own = new Set(all.flatMap(([, combos]) => combos.filter((c) => !c.includes("Ctrl"))));
  for (const [cmd, combos] of all) {
    const list = mac ? combos : combos.flatMap((combo) => {
      if (!combo.includes("Ctrl")) return [combo];
      const m = combo.replace(/(^|\+)Ctrl\+/, "$1Mod+").replace(/^Mod\+Mod\+/, "Mod+");
      return combo.startsWith("Mod+") && own.has(m) ? [] : [m];
    });
    if (list.length) out[cmd] = list;
  }
  return out;
}
