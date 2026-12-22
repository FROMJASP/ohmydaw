// De spoorkleuren van sporen zonder eigen kleur (ronde 6, docs/themes.md): elke stijl van de spoorkop heeft zijn eigen palet,
// gemeten in echte schermafdrukken van die DAW. In een project staat altijd een kleur uit het basispalet (of geen): die is een
// plek in het palet en volgt de stijl. Een kleur die je zelf koos blijft wat hij is. Zonder React.

import { cleanLook, type HeadStyle } from "./look";

/** Het basispalet: wat er in een project bewaard wordt, en de kleuren van OhMyDAW. */
export const TRACK_COLORS = ["#3aa0c9", "#3fbf9f", "#7b7bf0", "#e0629a", "#a8c94f", "#b58ae8", "#5b9e8f", "#6f8796", "#c9b45a"];

export const HEAD_COLORS: Record<HeadStyle, readonly string[]> = {
  signal: TRACK_COLORS,
  // Pro Tools: de kleur is de golfvorm; de clip zelf is er licht van gemaakt (clipColors.ts, pastel).
  pro: ["#33679e", "#712063", "#3b7d3c", "#75531e", "#22455d"],
  aluminium: ["#376fab", "#1aa331", "#553fae", "#c9a410", "#26c882", "#c824c7", "#2e97cc", "#7741d1", "#a22286", "#416ad3"],
  session: ["#92a7ff", "#5cffe8", "#ffa374", "#d86ce4", "#edffae", "#8bc5ff", "#ff94a6", "#f8f47c"],
  console: ["#ff5960", "#ffd54b", "#58fd7d", "#ffa100", "#ffff00", "#005d00", "#a05e00", "#0000fe"],
  slate: ["#1b598a", "#ff2c2b", "#5ebf17", "#f3ff37"],
  workshop: ["#f6810b", "#68bce1", "#8d13d7", "#85e731", "#c71084", "#71ff99", "#6665fe", "#9aaef7"],
  pattern: ["#464569", "#734c6e", "#697c8a", "#658c6f", "#7d3672", "#557c79", "#8b7067", "#606582", "#6e5086", "#638a87", "#7c566d", "#6f6156"],
  modular: ["#2b91ba", "#fffe24", "#4f9731", "#dc7201", "#34c6fe", "#64c63c", "#fc1903", "#828383"],
};

/** Het palet dat nu geldt. */
export const paletteOf = (look: unknown): readonly string[] => HEAD_COLORS[cleanLook(look).head];

/** De plek van een spoor in het palet: zijn bewaarde basiskleur, anders zijn plek in de lijst. */
export function colorSlot(color: string | undefined, i: number): number {
  const k = color ? TRACK_COLORS.indexOf(color) : -1;
  return k >= 0 ? k : Math.max(0, i);
}
/** De kleur van een spoor zoals hij getekend wordt. */
export function trackColor(color: string | undefined, i: number, palette: readonly string[]): string {
  if (color && !TRACK_COLORS.includes(color)) return color;
  return palette[colorSlot(color, i) % palette.length];
}
