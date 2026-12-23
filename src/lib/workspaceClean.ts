// Workspaces: de vorm en het nagaan ervan, zonder React of localStorage, zodat de
// server (/api/prefs) dezelfde regels gebruikt als het scherm (src/lib/workspace.ts).

import { cleanLayout, type Layout } from "./layout";
import type { CaptureSettings } from "./captureSettings";

/** Zoveel eigen workspaces hoogstens (op de server een paar KB per stuk). */
export const MAX_OWN = 50;

export type RulerId = "bars" | "minsec" | "tc" | "key" | "chords" | "markers" | "tempo" | "meter";
export type Rulers = Record<RulerId, boolean>;

export interface WorkspaceStudio {
  rulers: Rulers;
  /** Raster in maten; 0 is uit. */
  grid: number;
  /** Click aan. */
  click: boolean;
  /** Het Click-spoor verborgen. */
  hideClick: boolean;
  /** De baan van de master in Edit verborgen (in de mixer blijft hij staan). */
  hideMaster?: boolean;
  /** Scherp volgt de selectie: het aangeklikte spoor staat klaar om op te nemen. */
  armFollows?: boolean;
  /** Waar het videovenster staat: zwevend of in het zijpaneel (videospoor). */
  video?: "float" | "dock";
}

export interface Workspace {
  /** Wanneer een eigen workspace voor het laatst bijgewerkt is (ms); bij samenvoegen wint de nieuwste. */
  updatedAt?: number;
  /** Zoals in een andere DAW: panelen, sporen, mixer en thema (dawWorkspaces in workspace.ts). */
  like?: boolean;
  id: string;
  name: string;
  builtIn?: boolean;
  layout: Omit<Layout, "accent" | "updatedAt">;
  studio: WorkspaceStudio;
  capture: CaptureSettings;
  /** Sporen waarmee een nieuw project begint; leeg is het gewone eerste spoor. */
  starter?: { name: string }[];
  /** Het luidheidsdoel van de export in een nieuw project (LUFS en plafond in dBTP). */
  loudness?: { lufs: number; ceiling: number };
}

export const ALL_OFF: Rulers = { bars: false, minsec: false, tc: false, key: false, chords: false, markers: false, tempo: false, meter: false };

/** Een indeling zonder accentkleur (die is van jou, niet van de workspace). */
export function strip(l: Layout): Omit<Layout, "accent" | "updatedAt"> {
  const c: Partial<Layout> = { ...l };
  delete c.accent;
  delete c.updatedAt;
  return c as Omit<Layout, "accent" | "updatedAt">;
}

/** Alleen wat klopt, hoogstens `MAX_OWN` (ook de server gebruikt dit, /api/prefs). */
export function cleanWorkspaces(x: unknown): Workspace[] {
  if (!Array.isArray(x)) return [];
  return x
    .slice(0, MAX_OWN)
    .filter((w): w is Workspace => !!w && typeof w === "object" && typeof (w as Workspace).id === "string" && typeof (w as Workspace).name === "string")
    .map((w) => {
      const layout = strip(cleanLayout(w.layout));
      return {
        id: w.id.slice(0, 40),
        name: w.name.slice(0, 60),
        ...(typeof w.updatedAt === "number" && Number.isFinite(w.updatedAt) ? { updatedAt: Math.min(w.updatedAt, Date.now() + 86_400_000) } : {}),
        ...(typeof w.loudness?.lufs === "number" && typeof w.loudness.ceiling === "number" ? { loudness: { lufs: w.loudness.lufs, ceiling: w.loudness.ceiling } } : {}),
        layout,
        studio: {
          rulers: { ...ALL_OFF, ...(w.studio?.rulers ?? {}) },
          grid: typeof w.studio?.grid === "number" ? w.studio.grid : 1,
          click: w.studio?.click !== false,
          hideClick: w.studio?.hideClick === true,
          hideMaster: w.studio?.hideMaster === true,
          armFollows: w.studio?.armFollows === true,
          ...(w.studio?.video === "float" || w.studio?.video === "dock" ? { video: w.studio.video } : {}),
        },
        capture: { seconds: typeof w.capture?.seconds === "number" ? w.capture.seconds : 600, visible: w.capture?.visible !== false },
        starter: Array.isArray(w.starter) ? w.starter.filter((t) => t && typeof t.name === "string").slice(0, 64) : undefined,
      };
    });
}


/** Eigen workspaces op het account: de lijst en wat ergens is weggegooid. */
export interface WorkspaceSync {
  own: Workspace[];
  /** Id's die op een computer zijn weggegooid; die komen nergens meer terug. */
  deleted: string[];
}

/** Zoveel weggegooide id's onthouden. */
const MAX_DELETED = 200;

export function cleanSync(x: unknown): WorkspaceSync {
  const o = (x && typeof x === "object" ? x : {}) as { own?: unknown; deleted?: unknown };
  const deleted = Array.isArray(o.deleted) ? o.deleted.filter((d): d is string => typeof d === "string").map((d) => d.slice(0, 40)).slice(-MAX_DELETED) : [];
  return { own: cleanWorkspaces(o.own), deleted };
}

/**
 * Twee lijsten samenvoegen zonder iets kwijt te raken: alles van beide, behalve wat
 * een van beide weggooide. Bij hetzelfde id wint de laatst bijgewerkte (`updatedAt`), en anders `b` (die net binnenkwam).
 */
export function mergeWorkspaces(a: WorkspaceSync, b: WorkspaceSync): WorkspaceSync {
  const deleted = [...new Set([...a.deleted, ...b.deleted])].slice(-MAX_DELETED);
  const gone = new Set(deleted);
  const byId = new Map<string, Workspace>();
  for (const w of [...a.own, ...b.own]) if (!gone.has(w.id) && (w.updatedAt ?? 0) >= (byId.get(w.id)?.updatedAt ?? 0)) byId.set(w.id, w);
  return { own: [...byId.values()].slice(0, MAX_OWN), deleted };
}
