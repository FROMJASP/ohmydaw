// Teksten van het Customize-venster (alleen Engels). Kort: de onderdelen spreken voor zich.
import type { CustomizeSection } from "@/lib/customize";

export const CZ = {
  title: "Customize",
  sections: {
    workspace: "Workspace",
    layout: "Layout",
    toolbar: "Toolbar",
    headers: "Track headers",
    mouse: "Mouse",
    keys: "Keys",
    theme: "Theme",
    prefs: "Preferences",
  } satisfies Record<CustomizeSection, string>,
  wsIntro: "Your workspace is everything you set here. Save it under a name and switch back anytime.",
  wsDeleteAsk: (name: string) => `Delete the workspace "${name}"? Your current setup stays as it is.`,
  panels: "Panels",
  hidden: "Hidden",
  arrange: "Drag panels…",
  search: "Search settings",
  reset: "Reset",
  resetTip: (what: string) => `Put ${what} back to the default`,
  side: "Side",
  look: "Look",
  updates: "Updates",
  radial: "Radial menu",
  explain: "Explanations",
  explainHint: "Point at a button to see what it does, in a small box at the bottom left.",
  explainOff: "Hide explanations (turn back on in Customize > Preferences)",
};
