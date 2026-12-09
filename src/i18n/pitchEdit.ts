// Toonhoogte per noot (stap 2 van docs/pitchcorrect.md). Alleen Engels, zoals de rest van de app.
export const PE = {
  title: "Edit pitch",
  menu: "Edit pitch…",
  close: "Close",
  snap: "Snap",
  snapHint: "Move the center of each note to the nearest note (the selected notes, or all)",
  straighten: "Straighten",
  straightenHint: "Pull drift and vibrato toward the center of the note",
  reset: "Reset",
  apply: "Apply",
  applying: "Applying…",
  measuring: "Listening…",
  notes: (n: number, s: number) => (s ? `${s} of ${n} notes` : `${n} notes`),
  appOnly: "Edit pitch works in the desktop app",
  changed: "The region changed while this window was open. Open it again to edit it.",
  failed: "The pitch could not be measured",
  name: "pitch",
};
