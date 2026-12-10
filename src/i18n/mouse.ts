// Muis per handeling (stap 9c van docs/regions-ux.md). Alleen Engels, zoals de rest van de app.
export const MOUSE = {
  title: "Mouse",
  hint: "Keys you hold while dragging in the timeline",
  template: "From",
  never: "Never",
  tryKeys: "Hold keys to see what a drag does",
  clash: "Same keys as another drag",
  scrubApp: "Scrubbing works in the desktop app",
  actions: {
    free: "Drag off the grid",
    slip: "Slip contents in a region",
    stretch: "Stretch at a region edge",
    razor: "Razor area",
    razorAdd: "Add another razor area",
    scrub: "Scrub (hear under the mouse)",
    layerDrop: "Drop an instrument as a layer",
    replaceDrop: "Drop an instrument to replace",
  } as Record<import("@/lib/mouseMods").MouseAction, string>,
};
