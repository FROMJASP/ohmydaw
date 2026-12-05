// Het uiterlijk naast de kleuren (docs/themes.md, "Uiterlijk"): hoe regions en clips getekend
// worden, hoe de piano roll de aanslag toont, hoe ruim de spoorkoppen zijn en welke vorm de
// knoppen hebben. Hoort bij de indeling (Layout.look), dus bij een workspace. Zonder React.

export const CLIP_LOOKS = ["fill", "solid", "bright", "pastel", "bar", "outline"] as const;
export const VELOCITY_LOOKS = ["shade", "bar"] as const;
export const DENSITIES = ["compact", "normal", "roomy"] as const;
export const BUTTON_SHAPES = ["square", "round", "pill"] as const;
export const PLAYHEADS = ["line", "thick", "head"] as const;
export const SCROLLS = ["page", "center"] as const;
export const SELECTIONS = ["tint", "strong"] as const;
export const NAMES = ["plain", "color", "plates", "header"] as const;

export interface Look {
  /**
   * fill: de clip in de spoorkleur gemengd met de tijdlijn, golfvorm zwart (OhMyDAW); solid: de volle spoorkleur, golfvorm
   * een donkere tint ervan (Ableton, Cubase, Studio One, Bitwig); bright: de volle kleur met een lichte golfvorm en de naam
   * zonder balk (Logic, REAPER); pastel: een lichte vulling, golfvorm in de donkere spoorkleur, naam in een donker label
   * (Pro Tools); bar: een donker vlak met een gekleurde naambalk (FL Studio); outline: donker met een gekleurde rand.
   */
  clips: (typeof CLIP_LOOKS)[number];
  /** De aanslag van een noot: als lichtheid van de noot (OhMyDAW, Ableton), of als balkje in de noot (Cubase). Kleur naar aanslag is een keuze van de piano roll zelf (oogje). */
  velocity: (typeof VELOCITY_LOOKS)[number];
  /** Hoe ruim spoorkoppen en knoppen zijn. */
  density: (typeof DENSITIES)[number];
  /** Vierkante, ronde (lampjes) of pilvormige knoppen. */
  buttons: (typeof BUTTON_SHAPES)[number];
  /** De playhead: een dunne lijn, een dikke lijn, of een lijn met een driehoek op de liniaal (Logic, Studio One). */
  playhead: (typeof PLAYHEADS)[number];
  /** Tijdens afspelen: het beeld springt een pagina verder als de playhead de rand haalt (Pro Tools), of de playhead blijft in het midden en de tijdlijn schuift (Logic en Ableton in Scroll in Play). Of het beeld überhaupt meegaat is de keuze Follow in het Play-menu. */
  scroll: (typeof SCROLLS)[number];
  /** Een tijdselectie als zachte tint, of als duidelijk licht vlak (Ableton). */
  selection: (typeof SELECTIONS)[number];
  /** De spoornaam: een gewoon veld; color: naamveld in de kop en naambordje in de mixer in de spoorkleur (Ableton, Studio One, Bitwig); plates: alleen de naambordjes in de mixer (Logic); header: de hele spoorkop getint met de spoorkleur plus gekleurde naambordjes (Cubase, REAPER, FL Studio). */
  names: (typeof NAMES)[number];
}

export const DEFAULT_LOOK: Look = { clips: "fill", velocity: "shade", density: "normal", buttons: "square", playhead: "line", scroll: "page", selection: "tint", names: "plain" };

const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly string[]).includes(v as string) ? (v as T) : d);

export function cleanLook(x: unknown): Look {
  const o = (x && typeof x === "object" ? x : {}) as Partial<Record<keyof Look, unknown>>;
  return {
    clips: pick(CLIP_LOOKS, o.clips, DEFAULT_LOOK.clips),
    velocity: pick(VELOCITY_LOOKS, o.velocity, DEFAULT_LOOK.velocity),
    density: pick(DENSITIES, o.density, DEFAULT_LOOK.density),
    buttons: pick(BUTTON_SHAPES, o.buttons, DEFAULT_LOOK.buttons),
    playhead: pick(PLAYHEADS, o.playhead, DEFAULT_LOOK.playhead),
    scroll: pick(SCROLLS, o.scroll, DEFAULT_LOOK.scroll),
    selection: pick(SELECTIONS, o.selection, DEFAULT_LOOK.selection),
    names: pick(NAMES, o.names, DEFAULT_LOOK.names),
  };
}

/** Het uiterlijk op <html> zetten, zodat de CSS het kan volgen (data-clips, data-vel, data-density, data-buttons, data-playhead, data-scroll, data-selection, data-names). */
export function applyLook(l: Look): void {
  if (typeof document === "undefined") return;
  const d = document.documentElement.dataset;
  d.clips = l.clips;
  d.vel = l.velocity;
  d.density = l.density;
  d.buttons = l.buttons;
  d.playhead = l.playhead;
  d.scroll = l.scroll;
  d.selection = l.selection;
  d.names = l.names;
}
