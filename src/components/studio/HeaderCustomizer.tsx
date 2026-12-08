"use client";

// Customize > Tracks terugzetten. Tot 8-12-2026 stond hier ook het spoor op vier hoogtes om onderdelen aan en uit te zetten;
// dat zijn nu knoppen onder Tracks > Parts, met het echte voorbeeld ernaast (RealPreview.tsx).

import { layoutNow } from "@/lib/layout";
import { TRACK_PRESETS, applyPreset, presetMatches } from "@/lib/trackPresets";

/** Customize > Tracks terug naar OhMyDAW: beide tabs (spoorkop, regions, tijdlijn, mixer), Scrolling blijft. */
export function resetHeaders() {
  applyPreset(TRACK_PRESETS[0], "both");
}
export function headersAreDefault(): boolean {
  const l = layoutNow();
  return presetMatches(l, TRACK_PRESETS[0], "edit") && presetMatches(l, TRACK_PRESETS[0], "mixer");
}
