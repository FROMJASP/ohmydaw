// Het uiterlijk naast de kleuren (docs/themes.md, "Uiterlijk"): hoe regions en clips getekend
// worden, hoe de piano roll de aanslag toont, hoe ruim de spoorkoppen zijn en welke vorm de
// knoppen hebben. Hoort bij de indeling (Layout.look), dus bij een workspace. Zonder React.

export const CLIP_LOOKS = ["line", "fill", "solid", "ink", "bright", "pastel", "bar", "outline"] as const;
export const VELOCITY_LOOKS = ["shade", "bar"] as const;
export const DENSITIES = ["compact", "normal", "roomy"] as const;
export const BUTTON_SHAPES = ["square", "round", "pill"] as const;
export const PLAYHEADS = ["line", "thick", "head"] as const;
export const SCROLLS = ["page", "center"] as const;
export const SELECTIONS = ["tint", "strong"] as const;
export const NAMES = ["plain", "color", "plates", "header"] as const;
export const CORNERS = ["soft", "square", "round"] as const;
export const TITLES = ["auto", "bar", "label", "text", "plate"] as const;
export const WAVES = ["fill", "outline"] as const;
export const INSETS = ["gap", "flush"] as const;
export const STRIPS = ["thin", "wide", "number"] as const;
export const GRIDS = ["lines", "tiles"] as const;
/** Hoe een spoorkop is opgebouwd (TrackHead.tsx, heads.css; ronde 6 in docs/themes.md): onze eigen, of zoals in een DAW (de
 *  namen van onze thema's: pro is Pro Tools, aluminium Logic, session Ableton, modular Bitwig, console Cubase, workshop REAPER,
 *  slate Studio One, pattern FL Studio). Bepaalt ook de spoorkleuren van sporen zonder eigen kleur (trackColors.ts). */
export const HEADS = ["signal", "pro", "aluminium", "session", "console", "slate", "workshop", "pattern", "modular"] as const;
export type HeadStyle = (typeof HEADS)[number];
/** De knoppen van een spoor, in de volgorde van links naar rechts (spoorkop en mixerstrook). */
export const TRACK_BUTTONS = ["rec", "monitor", "solo", "mute", "phase"] as const;
export type TrackButton = (typeof TRACK_BUTTONS)[number];
/** De vakken van een mixerstrook van boven naar onder (het instrument staat altijd bovenaan, het naambordje onderaan). */
export const MIX_SECTIONS = ["ins", "snd", "io", "pn", "bt", "fd"] as const;
export type MixSection = (typeof MIX_SECTIONS)[number];
export const MIX_WIDTHS = ["narrow", "normal", "wide"] as const;

export interface Look {
  /** De opbouw van de spoorkop. Zit in de presets (trackPresets.ts), geen losse rij in Customize. */
  head: HeadStyle;
  /**
   * line: een zachte vulling (24%) met een lijn in de spoorkleur bovenin, golfvorm in de volle spoorkleur (OhMyDAW, ronde 6);
   * ink: de volle spoorkleur met een bijna zwarte golfvorm (Ableton);
   * fill: de clip in de spoorkleur gemengd met de tijdlijn, golfvorm zwart; solid: de volle spoorkleur, golfvorm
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
  /** Hoeken van regions en clips: zacht (3 px, OhMyDAW, Cubase, Bitwig), recht (Pro Tools, Ableton, REAPER, FL Studio) of rond (6 px, Logic, Studio One). Ronde 4 in docs/themes.md. */
  corners: (typeof CORNERS)[number];
  /** De naam van een region: auto volgt de clips (zoals tot 0.232.0); bar een balk bovenin (Ableton, Cubase, REAPER, Bitwig, FL Studio); label een donker label linksboven (Pro Tools); text alleen de naam op de kleur (Logic, Studio One). */
  title: (typeof TITLES)[number];
  /** De golfvorm: gevuld, of een zachte vulling met de omtrek als lijn (Studio One, FL Studio). */
  wave: (typeof WAVES)[number];
  /** Regions met een kleine marge in de baan (Pro Tools, Logic, Studio One), of tegen de randen van de baan (Ableton, Cubase, REAPER, FL Studio, Bitwig). */
  inset: (typeof INSETS)[number];
  /** De kleur van een spoor in zijn kop: een smalle streep, een brede strook (Pro Tools, Cubase), of een kolom met het spoornummer (Logic, Studio One, REAPER). */
  strip: (typeof STRIPS)[number];
  /** Het raster in de tijdlijn: alleen lijnen, of ook om de maat een iets donkerder vlak (Ableton, FL Studio). */
  grid: (typeof GRIDS)[number];
  /** Volgorde van ● I S M Ø (Pro Tools R I S M, Logic M S R I, Ableton M S R). Sinds 0.235.0, Customize > Tracks. */
  btnOrder: TrackButton[];
  /** Mixerstrook: smal (Logic, Ableton, FL, Bitwig), gewoon of breed. */
  mixWidth: (typeof MIX_WIDTHS)[number];
  /** Mixerstrook: de vakken van boven naar onder; de fader mag overal staan (Studio One zet I/O eronder). */
  mixOrder: MixSection[];
  /** Mixerstrook: verborgen vakken (Ableton en Bitwig tonen geen inserts in de strook). De fader nooit. */
  mixHide: MixSection[];
}

export const DEFAULT_LOOK: Look = { head: "signal", clips: "line", velocity: "shade", density: "normal", buttons: "square", playhead: "line", scroll: "page", selection: "tint", names: "plain", corners: "soft", title: "auto", wave: "fill", inset: "gap", strip: "thin", grid: "lines", btnOrder: ["mute", "solo", "rec", "monitor", "phase"], mixWidth: "normal", mixOrder: [...MIX_SECTIONS], mixHide: [] };

const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly string[]).includes(v as string) ? (v as T) : d);

/** Een volgorde: alleen bekende namen, elk één keer, ontbrekende achteraan in hun standaardvolgorde. */
function cleanOrder<T extends string>(list: readonly T[], v: unknown): T[] {
  const seen = new Set<T>();
  for (const k of Array.isArray(v) ? v : []) if ((list as readonly unknown[]).includes(k)) seen.add(k as T);
  for (const k of list) seen.add(k);
  return [...seen];
}

/** Van voor ronde 6 (22-12-2026) had een indeling geen `head`. Aan de vorm zie je van welke DAW hij was: die krijgt zijn
 *  nieuwe kop en zijn gemeten regions; de oude standaard wordt onze eigen nieuwe. Wat je zelf anders had blijft staan. */
const BEFORE: [string, Partial<Look>][] = [
  ["fill/auto/fill/soft/thin/plain", { head: "signal", clips: "line" }],
  ["pastel/label/fill/square/wide/plain", { head: "pro" }],
  ["bright/text/fill/round/number/plates", { head: "aluminium" }],
  ["solid/bar/fill/square/thin/color", { head: "session", clips: "ink" }],
  ["solid/bar/fill/soft/wide/header", { head: "console", title: "text", corners: "square" }],
  ["solid/text/outline/round/number/color", { head: "slate", wave: "fill", corners: "soft", names: "plates" }],
  ["bright/bar/fill/square/number/header", { head: "workshop", clips: "solid", title: "plate" }],
  ["bar/bar/outline/square/thin/header", { head: "pattern", wave: "fill" }],
  ["solid/bar/fill/soft/thin/color", { head: "modular", title: "text", names: "plates" }],
];
function upgradeLook(o: Partial<Record<keyof Look, unknown>>): Partial<Record<keyof Look, unknown>> {
  if (o.head !== undefined || !Object.keys(o).length) return o;
  const key = [o.clips ?? "fill", o.title ?? "auto", o.wave ?? "fill", o.corners ?? "soft", o.strip ?? "thin", o.names ?? "plain"].join("/");
  const hit = BEFORE.find(([k]) => k === key)?.[1];
  const order = Array.isArray(o.btnOrder) && o.btnOrder.join() !== TRACK_BUTTONS.join() ? o.btnOrder : undefined;
  return { ...o, head: "signal", clips: o.clips ?? "fill", ...hit, btnOrder: !hit || hit.head === "signal" ? order : o.btnOrder };
}

export function cleanLook(x: unknown): Look {
  const o = upgradeLook((x && typeof x === "object" ? x : {}) as Partial<Record<keyof Look, unknown>>);
  return {
    head: pick(HEADS, o.head, DEFAULT_LOOK.head),
    clips: pick(CLIP_LOOKS, o.clips, DEFAULT_LOOK.clips),
    velocity: pick(VELOCITY_LOOKS, o.velocity, DEFAULT_LOOK.velocity),
    density: pick(DENSITIES, o.density, DEFAULT_LOOK.density),
    buttons: pick(BUTTON_SHAPES, o.buttons, DEFAULT_LOOK.buttons),
    playhead: pick(PLAYHEADS, o.playhead, DEFAULT_LOOK.playhead),
    scroll: pick(SCROLLS, o.scroll, DEFAULT_LOOK.scroll),
    selection: pick(SELECTIONS, o.selection, DEFAULT_LOOK.selection),
    names: pick(NAMES, o.names, DEFAULT_LOOK.names),
    corners: pick(CORNERS, o.corners, DEFAULT_LOOK.corners),
    title: pick(TITLES, o.title, DEFAULT_LOOK.title),
    wave: pick(WAVES, o.wave, DEFAULT_LOOK.wave),
    inset: pick(INSETS, o.inset, DEFAULT_LOOK.inset),
    strip: pick(STRIPS, o.strip, DEFAULT_LOOK.strip),
    grid: pick(GRIDS, o.grid, DEFAULT_LOOK.grid),
    btnOrder: cleanOrder(DEFAULT_LOOK.btnOrder, o.btnOrder),
    mixWidth: pick(MIX_WIDTHS, o.mixWidth, DEFAULT_LOOK.mixWidth),
    mixOrder: cleanOrder(MIX_SECTIONS, o.mixOrder),
    mixHide: MIX_SECTIONS.filter((k) => k !== "fd" && Array.isArray(o.mixHide) && o.mixHide.includes(k)),
  };
}

/** Het uiterlijk op <html> zetten, zodat de CSS het kan volgen (data-clips, data-vel, data-density, data-buttons, data-playhead, data-scroll, data-selection, data-names, data-corners, data-title, data-wave, data-inset, data-strip, data-grid). */
export function applyLook(l: Look): void {
  if (typeof document === "undefined") return;
  const d = document.documentElement.dataset;
  d.head = l.head;
  d.clips = l.clips;
  d.vel = l.velocity;
  d.density = l.density;
  d.buttons = l.buttons;
  d.playhead = l.playhead;
  d.scroll = l.scroll;
  d.selection = l.selection;
  d.names = l.names;
  d.corners = l.corners;
  d.title = l.title;
  d.wave = l.wave;
  d.inset = l.inset;
  d.strip = l.strip;
  d.grid = l.grid;
  d.mixw = l.mixWidth;
  d.mixhide = l.mixHide.join(" ");
  const st = document.documentElement.style;
  l.btnOrder.forEach((k, i) => st.setProperty(`--o-${k}`, String(i)));
  l.mixOrder.forEach((k, i) => st.setProperty(`--mo-${k}`, String(i + 1)));
}
