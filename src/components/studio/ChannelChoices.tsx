"use client";

// De ingangskeuze met de namen van de kaart (docs/channelnames.md): "1 Mic/Line 1", het nummer klein ervoor, en
// bij veel kanalen groepen per stam (Mic/Line, ADAT, S/PDIF). Zonder namen precies de oude lijst ("In 1", "In 1-2").

import { useCallback, useState } from "react";
import { channelName, channelNumber, groupChannels, type ChannelNames } from "@/lib/channelNames";

/** Een label met het nummer klein ervoor, of de oude tekst zonder naam. */
export function channelLabel(names: ChannelNames | undefined, ch: number, stereo: boolean, fallback: string): React.ReactNode {
  const name = channelName(names, ch, stereo);
  if (!name) return fallback;
  return [<span key="n" className="chn">{channelNumber(ch, stereo)}</span>, ` ${name}`];
}

/** De opties voor een `Select` met waarden "3" (mono) en "2s" (paar), zoals de spoorkop ze opslaat. */
export function inputChoices(count: number, names: ChannelNames, input: (n: number, stereo: boolean) => string): React.ReactNode[] {
  const opt = (c: number, stereo: boolean) => (
    <option key={stereo ? `${c}s` : c} value={stereo ? `${c}s` : `${c}`}>
      {channelLabel(names, c, stereo, input(c + 1, stereo))}
    </option>
  );
  return groupChannels(names, count).map((g) => {
    const items = [...g.mono.map((c) => opt(c, false)), ...g.pairs.map((c) => opt(c, true))];
    return g.name ? <optgroup key={g.name} label={g.name}>{items}</optgroup> : items;
  }).flat();
}

/** Een lijst namen als state die alleen verandert als de inhoud verandert (een render van EditWindow is duur). */
export function useSameList(): [string[], (next: string[]) => void] {
  const [list, setList] = useState<string[]>([]);
  const set = useCallback((next: string[]) => setList((cur) => (cur.length === next.length && cur.every((x, i) => x === next[i]) ? cur : next)), []);
  return [list, set];
}
