// Effecten op één region (stap 9e van docs/regions-ux.md), zoals Event FX in Studio One en Clip Effects in Pro Tools:
// een keten van de eigen effecten vóór de inserts van het spoor. De motor rekent de take één keer door die keten (zoals
// freeze, offline.ts `renderRegionFx`) en waar geluid klinkt (`heardRegions`: motor, export, afspelen) speelt de region
// dan die bewerkte take, zolang de sleutel klopt. Zo klinken motor en export altijd gelijk. Klopt de sleutel niet
// (net gewijzigd, nog niet gerekend, of in de browser zonder motor), dan klinkt de region droog.
// Geen React: na te rekenen in scripts/verify-regionfx.ts.

import type { Effect, EffectType } from "./effects";

export interface RegionFx {
  chain: Effect[];
  /** De take met de keten erin (hele bestand, zelfde lengte), en voor welke keten hij gerekend is. */
  take?: string;
  key?: string;
}

/** De effectsoorten die op een region kunnen (geen plug-ins van anderen, geen ruisonderdrukking: die leert van een spoor). */
export const REGION_FX_TYPES: EffectType[] = ["eq", "comp", "multiband", "reverb", "delay", "limiter", "chorus", "flanger", "phaser", "tremolo", "autofilter", "saturate", "amp", "deesser", "gate", "tune"];

/** De effecten die klinken. */
export const liveChain = (chain: readonly Effect[] | undefined) => (chain ?? []).filter((e) => !e.bypass && e.type !== "plugin" && e.type !== "hwinsert");

/** Korte vaste hash (FNV-1a, 32 bit) als tekst. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** Waarvoor een gerekende take geldt: het bestand en wat de keten doet (niet de id's of de A/B-stand die niet klinkt). */
export function regionFxKey(takeId: string, chain: readonly Effect[] | undefined): string {
  const live = liveChain(chain).map((e) => ({ t: e.type, p: Object.keys(e.params).sort().map((k) => [k, e.params[k]]) }));
  return hash(JSON.stringify({ takeId, live }));
}

/** Of de region een keten heeft die iets doet. */
export const hasRegionFx = (r: { fx?: RegionFx }) => liveChain(r.fx?.chain).length > 0;

/** Of er gerekend moet worden: wel een keten, geen geldige take. */
export function needsRender(r: { takeId: string; fx?: RegionFx }): boolean {
  return hasRegionFx(r) && !(r.fx?.take && r.fx.key === regionFxKey(r.takeId, r.fx.chain));
}

/** Wat klinkt: met een geldige gerekende take die take, anders de region zelf (droog). */
export function heardTake<R extends { takeId: string; fx?: RegionFx }>(r: R): R {
  if (!hasRegionFx(r) || needsRender(r)) return r;
  return { ...r, takeId: r.fx!.take! };
}
