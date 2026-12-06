// Kanaalnamen van de geluidskaart (docs/channelnames.md): "Mic/Line 1", "ADAT 3", "Monitor L".
// De motor geeft ze mee in RunningInfo (`inputNames`, `outputNames`, vanaf app 0.239.0; engine/src/chnames.rs).
// Een lege naam, of een oude app zonder namen, betekent: het nummer, zoals vroeger. Opgeslagen wordt altijd het
// kanaalnummer, nooit de naam, want een project verhuist naar een computer met een andere kaart.
// Zonder React, zodat scripts/verify-channelnames.ts het narekent.

/** De namen per kanaal, of leeg: geen namen (browser, oude app, kaart zonder namen). */
export type ChannelNames = readonly string[];

/** Zoveel kanalen of meer: zoeken in de keuze. */
export const SEARCH_FROM = 16;

// Een nummer aan het eind ("ADAT3", "Mic/Line 1"), of een kant na een spatie ("Monitor L"; "Channel" blijft heel).
const TAIL = /^(.*?)(?:[\s._-]*(\d+)|[\s._-]+([LR]|left|right))$/i;

/** De naam van kanaal `ch` (vanaf 0), of "" als de kaart er geen heeft. */
export const nameOf = (names: ChannelNames | undefined, ch: number) => (names?.[ch] ?? "").trim();

/** "Mic/Line 1" geeft ["Mic/Line", "1"], "Monitor L" ["Monitor", "L"]; zonder nummer of kant de hele naam en "". */
export function splitName(name: string): [string, string] {
  const m = TAIL.exec(name.trim());
  if (!m || !m[1].trim()) return [name.trim(), ""];
  return [m[1].trim(), m[2] ?? m[3]];
}

/** De stam voor het groeperen: "Mic/Line", "ADAT", "S/PDIF". */
export const stemOf = (name: string) => splitName(name)[0];

/**
 * De naam van een paar: "Monitor L/R" als beide dezelfde stam hebben, "Mic/Line 1/2" met nummers, anders beide
 * namen met een plus. Een kant zonder naam: de andere. Geen van beide: "".
 */
export function pairName(a: string, b: string): string {
  a = a.trim();
  b = b.trim();
  if (!a || !b) return a || b;
  if (a === b) return a;
  const [sa, ta] = splitName(a);
  const [sb, tb] = splitName(b);
  if (ta && tb && sa === sb) return `${sa} ${ta}/${tb}`;
  return `${a} + ${b}`;
}

/** Het nummer zoals de kaart telt (vanaf 1): "3" of "3-4". */
export const channelNumber = (ch: number, stereo: boolean) => (stereo ? `${ch + 1}-${ch + 2}` : `${ch + 1}`);

/** De naam van een kanaal of paar (vanaf 0), of "" als er geen is. */
export const channelName = (names: ChannelNames | undefined, ch: number, stereo: boolean) =>
  stereo ? pairName(nameOf(names, ch), nameOf(names, ch + 1)) : nameOf(names, ch);

/** Als tekst, voor menu's en de telefoon: "1 Mic/Line 1", "3-4 Monitor L/R"; zonder naam `fallback`. */
export function channelText(names: ChannelNames | undefined, ch: number, stereo: boolean, fallback: string): string {
  const n = channelName(names, ch, stereo);
  return n ? `${channelNumber(ch, stereo)} ${n}` : fallback;
}

/** Of er namen zijn om te tonen. */
export const hasNames = (names: ChannelNames | undefined) => !!names?.some((n) => n.trim());

export interface ChannelGroup {
  /** De stam, of "" (geen groepen: alles in één lijst). */
  name: string;
  /** Eerste kanalen (vanaf 0) van de losse kanalen in deze groep. */
  mono: number[];
  /** Eerste kanalen van de paren die in deze groep beginnen. */
  pairs: number[];
}

/**
 * De ingangen in groepen per stam (Mic/Line, ADAT, S/PDIF, Virtual), in de volgorde van de kaart. Alleen als
 * er minstens twee stammen met elk twee of meer kanalen zijn; anders één groep zonder naam (zoals vroeger:
 * eerst alle losse kanalen, dan alle paren). Een paar hoort bij de groep van zijn eerste kanaal.
 */
export function groupChannels(names: ChannelNames | undefined, count: number): ChannelGroup[] {
  const mono = Array.from({ length: Math.max(0, count) }, (_, c) => c);
  const pairs = mono.filter((c) => c % 2 === 0 && c + 1 < count);
  const flat = [{ name: "", mono, pairs }];
  if (!hasNames(names)) return flat;
  const stems = mono.map((c) => (nameOf(names, c) ? stemOf(nameOf(names, c)) : ""));
  const counts = new Map<string, number>();
  for (const st of stems) if (st) counts.set(st, (counts.get(st) ?? 0) + 1);
  if ([...counts.values()].filter((n) => n >= 2).length < 2) return flat;
  const out: ChannelGroup[] = [];
  for (const c of mono) {
    const st = stems[c] || "Other";
    let g = out.find((x) => x.name === st);
    if (!g) out.push((g = { name: st, mono: [], pairs: [] }));
    g.mono.push(c);
    if (pairs.includes(c)) g.pairs.push(c);
  }
  return out;
}
