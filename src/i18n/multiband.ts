// Teksten van het multiband-venster (docs/multiband.md, alleen Engels, zie CLAUDE.md).
export const MB = {
  band: (n: number) => `Band ${n}`,
  bands: "Bands",
  solo: "Solo",
  bypass: "Bypass",
  thr: "Threshold",
  ratio: "Ratio",
  att: "Attack",
  rel: "Release",
  gain: "Gain",
  output: "Output",
  mix: "Mix",
  gr: "Gain reduction",
  crossover: (n: number) => `Crossover ${n}`,
  graphTip: "Drag a crossover sideways. Drag a band up or down for its gain.",
};
