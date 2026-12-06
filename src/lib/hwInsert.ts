// Hardware-insert (docs/hwinsert.md): welke kanalen er te kiezen zijn en wat een Ping-meting betekent.
// Het geluid zelf loopt alleen in de motor (engine/src/hwinsert.rs); hier staat geen geluid.

import { channelText, type ChannelNames } from "./channelNames";

/** Een keuze voor uit- of ingang: `value` is het eerste kanaal (vanaf 0), `label` zoals de kaart het telt (vanaf 1). */
export interface HwChannel {
  value: number;
  label: string;
}

/**
 * De kanalen van een kaart met `count` kanalen: mono elk kanaal, stereo de paren 1-2, 3-4 (een los laatste kanaal
 * telt dan niet). `current` staat er altijd tussen, ook als de kaart nu minder kanalen heeft (niet aangesloten).
 */
export function hwChannels(count: number, stereo: boolean, current: number, names?: ChannelNames): HwChannel[] {
  const n = Math.max(0, Math.floor(count));
  const out: HwChannel[] = [];
  // Met de namen van de kaart: "3-4 ADAT 1/2" (docs/channelnames.md).
  const label = (v: number) => channelText(names, v, stereo, stereo ? `${v + 1}-${v + 2}` : `${v + 1}`);
  for (let v = 0; stereo ? v + 1 < n : v < n; v += stereo ? 2 : 1) out.push({ value: v, label: label(v) });
  if (!out.some((c) => c.value === current)) out.push({ value: current, label: label(current) });
  return out.sort((a, b) => a.value - b.value);
}

/** Bij wisselen naar stereo: het eerste kanaal van het paar waar dit kanaal in valt (vanaf 0: 2 en 3 geven 2). */
export const pairOf = (ch: number) => ch - (ch % 2);

/** Wat de meting zegt: geen signaal terug, zwak (te weinig om zeker te zijn), of goed. */
export type PingVerdict = "none" | "weak" | "ok";

/** De tik gaat op halve sterkte (0,5) de kaart uit; terug onder -54 dBFS is niets, onder -34 dBFS zwak. */
export const PING_NONE = 0.002;
export const PING_WEAK = 0.02;

export function pingVerdict(level: number): PingVerdict {
  return !(level >= PING_NONE) ? "none" : level < PING_WEAK ? "weak" : "ok";
}

/** De rondgang in milliseconden, op twee decimalen (de stap van de parameter `latency`). */
export const pingMs = (frames: number, sampleRate: number) => (sampleRate > 0 ? Math.round((frames / sampleRate) * 100000) / 100 : 0);

/** Het terugkomende niveau in dBFS, voor naast de uitkomst. */
export const pingDb = (level: number) => (level > 0 ? Math.round(20 * Math.log10(level) * 10) / 10 : -Infinity);
