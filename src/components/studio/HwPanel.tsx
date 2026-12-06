"use client";

// Hardware-insert (docs/hwinsert.md): uit- en ingang van de kaart, stereo, en de rondgang meten met een tik (Ping).
// Sturen en terug zijn gewone schuiven in FxWindow.

import { useEffect, useRef, useState } from "react";
import type { Effect } from "@/lib/effects";
import { engine, hasEngine } from "@/lib/engine";
import { useRunningInfo } from "@/lib/nativePlayback";
import { channelLabel } from "./ChannelChoices";
import { hwChannels, pairOf, pingDb, pingMs, pingVerdict, type PingVerdict } from "@/lib/hwInsert";
import { HW } from "@/i18n/hwInsert";
import { Select } from "./Select";

export function HwPanel({ effect, disabled, onChange }: { effect: Effect; disabled: boolean; onChange(e: Effect): void }) {
  const info = useRunningInfo();
  const p = effect.params;
  const stereo = (p.stereo ?? 1) >= 0.5;
  const out = Math.round(p.out ?? 2);
  const inp = Math.round(p.in ?? 0);
  const latency = p.latency ?? 0;
  const [busy, setBusy] = useState(false);
  const [heard, setHeard] = useState<{ verdict: PingVerdict; db: number } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  // De nieuwste stand: een meting duurt even, en wat je intussen verzet moet blijven staan.
  const latest = useRef(effect);
  useEffect(() => {
    latest.current = effect;
  });
  const set = (patch: Record<string, number>) => onChange({ ...latest.current, params: { ...latest.current.params, ...patch } });

  async function ping() {
    if (!hasEngine() || busy) return;
    setBusy(true);
    setHeard(null);
    try {
      await engine.hwPing(out, inp);
      // De motor luistert hooguit een halve seconde; daarna staat de uitkomst klaar.
      for (let i = 0; i < 30 && alive.current; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const r = await engine.hwPingResult();
        if (!r) continue;
        const verdict = pingVerdict(r.level);
        if (!alive.current) return;
        setHeard({ verdict, db: pingDb(r.level) });
        if (verdict !== "none") set({ latency: pingMs(r.frames, r.sampleRate) });
        return;
      }
      if (alive.current) setHeard({ verdict: "none", db: -Infinity });
    } catch {
      if (alive.current) setHeard({ verdict: "none", db: -Infinity });
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
    <div className="fxhw" title={HW.offline}>
      <label>
        <span>{HW.out}</span>
        <Select value={String(out)} disabled={disabled} onChange={(e) => set({ out: Number(e.target.value) })}>
          {hwChannels(info?.outputChannels ?? 2, stereo, out).map((c) => (
            <option key={c.value} value={c.value}>{channelLabel(info?.outputNames, c.value, stereo, c.label)}</option>
          ))}
        </Select>
      </label>
      <label>
        <span>{HW.in}</span>
        <Select value={String(inp)} disabled={disabled} onChange={(e) => set({ in: Number(e.target.value) })}>
          {hwChannels(info?.inputChannels ?? 2, stereo, inp).map((c) => (
            <option key={c.value} value={c.value}>{channelLabel(info?.inputNames, c.value, stereo, c.label)}</option>
          ))}
        </Select>
      </label>
      <button
        className={`b dark${stereo ? " on" : ""}`}
        aria-pressed={stereo}
        disabled={disabled}
        onClick={() => set(stereo ? { stereo: 0 } : { stereo: 1, out: pairOf(out), in: pairOf(inp) })}
      >
        {HW.stereo}
      </button>
      <div className="fxhwping">
        <button className="b dark" disabled={disabled || busy || !hasEngine()} title={HW.pingTip} onClick={() => void ping()}>
          {busy ? HW.pinging : HW.ping}
        </button>
        <span className="num" data-latency>{HW.latency} {latency.toFixed(2)} ms</span>
        {heard && heard.verdict !== "ok" && <span className="err" data-verdict={heard.verdict}>{heard.verdict === "none" ? HW.none : HW.weak}</span>}
        {heard && heard.verdict === "ok" && <span className="ok" data-verdict="ok">{heard.db} dB</span>}
      </div>
    </div>
  );
}
