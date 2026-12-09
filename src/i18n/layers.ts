// Instrumentlagen en slepen uit de browser (docs/layers.md). Alleen Engels, zoals de rest van de app.
export const LAYERS = {
  title: "Layers",
  layer: (n: number) => `Layer ${n}`,
  count: (n: number) => `${n} layers`,
  add: "Add layer",
  addMenu: "ADD LAYER",
  replaceMenu: "REPLACE",
  mute: "Mute this layer",
  volume: "Volume of this layer",
  pan: "Pan of this layer",
  keys: "Keys",
  vel: "Velocity",
  keysHint: "Lowest and highest key, like C2 or 36",
  velHint: "Lowest and highest velocity, 1 to 127",
  open: "Open",
  replace: "Replace…",
  remove: "Remove layer",
  bounce: "Bounce layer to audio",
  bounced: (name: string) => `${name} is now audio on a new track`,
  full: "This track has the most layers it can have",
  noLayerKit: "The drum kit cannot be a layer",
  close: "Close",
  layersItem: "Layers…",
  bounceTrack: "Bounce track to audio",
};

/** Wat er gebeurt als je iets uit de browser loslaat, zoals het label naast de muis het zegt. */
export const DROP = {
  addTo: (what: string, track: string) => `Add ${what} to ${track}`,
  instOn: (what: string, track: string) => `${what} on ${track}`,
  replace: (what: string, cur: string) => `Replace ${cur} with ${what}`,
  layer: (what: string, track: string) => `Layer ${what} on ${track}`,
  choose: (what: string, track: string) => `${what} on ${track}…`,
  newTrack: (what: string) => `New track with ${what}`,
  /** Geluid uit de Finder: de naam is tijdens het slepen niet bekend. */
  newTrackPlain: "New track",
  audio: "audio",
  notHere: "Instruments go on a track",
  /** De toetsen voor een laag en vervangen, onder het label. */
  keys: (layer: string, replace: string) => [layer && `${layer}: layer`, replace && `${replace}: replace`].filter(Boolean).join(" · "),
  // Het keuzemenu als het spoor al een instrument heeft.
  replaceItem: (cur: string) => `Replace ${cur}`,
  layerItem: "Add as layer",
  newBelow: "New track below",
};
