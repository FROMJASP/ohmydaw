// Een region opnieuw uitgerekend als nieuwe take (Edit spectrum, Edit pitch): het venster rekende met de region zoals hij
// was bij openen (`base`); intussen kan hij bijgesneden, verplaatst of weggegooid zijn. Geen React:
// scripts/verify-spectral.ts.

import { lineFrom } from "./clipGain";
import type { Region } from "./regions";

const EPS = 1e-6;

/** Of de region van nu nog binnen het uitgerekende stuk valt (zelfde take, niet voorbij begin of eind). */
export function fitsEdited(base: Region, now: Region | undefined): now is Region {
  return !!now && now.takeId === base.takeId && now.offset >= base.offset - EPS && now.offset + now.length <= base.offset + base.length + EPS;
}

/** De region van nu op de nieuwe take, die begint waar `base` in het oude bestand begon. */
export function onEditedTake(base: Region, now: Region, takeId: string): Region {
  return {
    ...now,
    takeId,
    offset: Math.max(0, Math.round((now.offset - base.offset) * 1e9) / 1e9),
    gainLine: lineFrom(now.gainLine, base.offset, base.length),
  };
}
