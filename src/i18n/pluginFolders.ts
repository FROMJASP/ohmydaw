// Teksten van het zoeken naar plug-ins en het venster met de mappen (alleen Engels).
export const PF = {
  title: "Plug-in folders",
  open: "Folders…",
  rescan: "Rescan",
  stop: "Stop",
  add: "Add folder",
  remove: "Remove folder",
  none: "No plug-ins found",
  error: "Scan failed",
  scanning: (done: number, total: number) => (total ? `Scanning ${Math.min(done, total)}/${total}` : "Scanning…"),
  count: (n: number) => `${n} plug-in${n === 1 ? "" : "s"}`,
  missing: "Not on this computer",
  au: "Audio Units",
  auFrom: "from macOS",
  skipped: "Skipped",
};
