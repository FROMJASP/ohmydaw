// Ontbrekende plug-ins (docs/rack.md, stap 4). Een insert onthoudt formaat, id, naam, maker en het pad op de computer
// waar hij gekozen is. Hier zoeken we hem op deze computer op: hetzelfde formaat en id uit het scannen (een ander pad is
// prima). Staat hij er niet, dan ontbreekt hij: de motor slaat hem over (het geluid gaat erlangs), de toestand blijft in
// het project, en na een scan werkt hij vanzelf weer. Zonder React; zonder lijst (browser, tests, nog niet gescand)
// geldt het bewaarde pad, zodat motor en export precies doen wat ze altijd deden.

import type { EffectType } from "./effects";

/** Wat het scannen over een plug-in weet (zoals `PluginInfo` in engine.ts). */
export interface KnownPlugin {
  format: string;
  path: string;
  id: string;
  name: string;
  vendor: string;
  features?: string[];
}

let known: readonly KnownPlugin[] | null = null;
/** De lijst van deze computer (uit pluginLibrary), of null als die er niet is. */
export function setKnownPlugins(list: readonly KnownPlugin[] | null) {
  known = list;
}

type Ref = { format: string; id: string; path: string };

/** Het pad van deze plug-in hier; null als hij hier niet is. Zonder lijst het bewaarde pad. */
export function localPath(ref: Ref, list: readonly KnownPlugin[] | null = known): string | null {
  if (!list) return ref.path;
  return list.find((p) => p.format === ref.format && p.id === ref.id)?.path ?? null;
}

export const isMissing = (ref: Ref, list: readonly KnownPlugin[] | null = known) => !!list && localPath(ref, list) === null;

/** Zoals de melding en het grijze vak hem noemen: "Pro-Q 3 (VST3)". */
export const missingLabel = (ref: { name: string; format: string }) => `${ref.name} (${ref.format.toUpperCase()})`;

// Wat voor effect het is, uit de naam: genoeg om een vervanger van dezelfde soort aan te bieden.
const KINDS: [RegExp, EffectType][] = [
  [/de-?ess/i, "deesser"],
  [/\bgate\b|expander/i, "gate"],
  [/denois|noise ?reduc|de-?noise|\brx\b/i, "denoise"],
  [/limit|maximi[sz]er|\bl[123]\b/i, "limiter"],
  [/\bamp\b|amp ?sim|guitar ?rig|amplitube|\bbias\b|neural ?dsp|archetype|helix|kemper|cab ?sim/i, "amp"],
  [/multi-?band|\bott\b|pro-?mb|\bc[46]\b/i, "multiband"],
  [/comp|1176|la-?2a|\bssl\b.*bus|glue|vca/i, "comp"],
  [/\beq\b|equali[sz]|pro-?q|\bq\d|pultec|channel ?eq/i, "eq"],
  [/verb|room|hall|plate|chamber|spring|space/i, "reverb"],
  [/delay|echo|tape ?echo/i, "delay"],
  [/chorus|dimension|ensemble/i, "chorus"],
  [/flang/i, "flanger"],
  [/phas/i, "phaser"],
  [/tremolo|autopan|auto-?pan/i, "tremolo"],
  [/filter|wah/i, "autofilter"],
  [/satur|tape|tube|drive|distort|crush|decapitator|saturn/i, "saturate"],
  [/tune|pitch ?correct|melodyne/i, "tune"],
];

/** De soort van een plug-in uit zijn naam (en wat het scannen erover zegt), of null. */
export function guessKind(name: string, features: readonly string[] = []): EffectType | null {
  for (const [re, kind] of KINDS) if (re.test(name)) return kind;
  const f = features.join(" ");
  if (/\beq\b|equalizer/i.test(f)) return "eq";
  if (/compressor/i.test(f)) return "comp";
  if (/limiter/i.test(f)) return "limiter";
  if (/reverb/i.test(f)) return "reverb";
  if (/delay/i.test(f)) return "delay";
  if (/distortion/i.test(f)) return "saturate";
  return null;
}

/**
 * Vervangers voor een ontbrekende plug-in: dezelfde plug-in in een ander formaat (de toestand gaat dan niet mee), andere
 * plug-ins van dezelfde soort (hooguit zes), en ons eigen effect van die soort.
 */
export function replacements<T extends KnownPlugin>(ref: { name: string; vendor: string; format: string }, list: readonly T[]) {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const otherFormat = list.filter((p) => same(p.name, ref.name) && same(p.vendor, ref.vendor) && p.format !== ref.format);
  const kind = guessKind(ref.name);
  const effectsOnly = list.filter((p) => !(p.features ?? []).some((f) => f === "instrument"));
  const similar = kind ? effectsOnly.filter((p) => !same(p.name, ref.name) && guessKind(p.name, p.features) === kind) : [];
  // Per plug-in één regel (het eerste formaat).
  const seen = new Set<string>();
  const uniq = similar.filter((p) => {
    const k = `${p.vendor.toLowerCase()}/${p.name.toLowerCase()}`;
    return !seen.has(k) && !!seen.add(k);
  });
  return { otherFormat, similar: uniq.slice(0, 6), own: kind };
}
