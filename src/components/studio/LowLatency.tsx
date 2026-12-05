"use client";

// Low Latency Mode, zoals in Logic: één schakelaar voor strak meeluisteren
// tijdens opnemen. De motor draait dan met de kleinste buffer die de kaart
// aanneemt en meeluisteren loopt hooguit een buffer achter. Meeluisteren gaat
// in de motor nooit door effecten, dus reverb, delay of een limiter met
// lookahead voegen daar geen vertraging toe, en de take blijft schoon.
// Per computer bewaard in `ohmydaw-engine-config`, niet in het project.

import { useEffect, useRef } from "react";
import type { StudioDict } from "@/i18n/studio";
import { engineStatus, roundTripMs, useLowLatency, watchEngine } from "@/lib/nativePlayback";

/** Het blauwe "LL" naast de opnameknop zolang de stand aan staat; klik zet hem uit. */
export function LowLatencyTag({ s, show }: { s: StudioDict; show: boolean }) {
  const [on, set, info] = useLowLatency();
  if (!show || !on) return null;
  const refused = !!info?.lowLatencyRefused;
  return (
    <button
      type="button"
      className={`lltag ${refused ? "refused" : ""}`}
      title={refused ? `${s.lowLatencyOn} ${s.lowLatencyRefused}` : s.lowLatencyOn}
      onClick={() => set(false)}
    >
      LL
    </button>
  );
}

/** Wat er nu bekend is over de rondgang, als tekst voor een menu (geen live meting). */
export function lowLatencyNow(s: StudioDict, info: ReturnType<typeof useLowLatency>[2]): string | null {
  const st = engineStatus();
  const ms = roundTripMs(st, info);
  if (ms === null) return null;
  return s.lowLatencyRoundTrip(ms, st?.bufferFrames || info?.bufferFrames || null);
}

/** De schakelaar onder Setup > Audio, met de echte rondgang twee keer per seconde. */
export function LowLatencySwitch({ s, roundTrip = true }: { s: StudioDict; roundTrip?: boolean }) {
  const [on, set, info] = useLowLatency();
  const rt = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!info || !roundTrip) return;
    let shown = 0;
    return watchEngine((st) => {
      const now = performance.now();
      if (!rt.current || now - shown < 500) return;
      shown = now;
      const ms = roundTripMs(st, info);
      rt.current.textContent = ms === null ? "" : s.lowLatencyRoundTrip(ms, st.bufferFrames || info.bufferFrames || null);
    });
  }, [info, s, roundTrip]);
  return (
    <div className={`llswitch ${on ? "on" : ""}`}>
      <button type="button" role="switch" aria-checked={on} onClick={() => set(!on)}>
        <span className="knob" />
        <b>{s.lowLatency}</b>
        {on && <span className="lltag">LL</span>}
      </button>
      {roundTrip && <span ref={rt} className="num muted" />}
      <p className="hint">{s.lowLatencyHint}</p>
      {on && info?.lowLatencyRefused && <p className="err">{s.lowLatencyRefused}</p>}
    </div>
  );
}
