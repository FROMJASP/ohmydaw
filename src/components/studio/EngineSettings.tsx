"use client";

// Setup > Audio in de desktop-app: welke kaart, driver, samplerate en buffer
// de motor gebruikt, zoals de Playback Engine van Pro Tools. Een wijziging
// geldt meteen (de motor start opnieuw) en wordt per computer onthouden.

import { hasNames } from "@/lib/channelNames";
import { Select } from "./Select";
import { useEffect, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import { engine, type DeviceInfo, type RunningInfo } from "@/lib/engine";
import { MidiDevices } from "./MidiDevices";
import { engineChoice, engineConfigOf, ensureEngine, restartEngine, saveEngineChoice, useLowLatency, watchEngine, type EngineChoice } from "@/lib/nativePlayback";
import { LowLatencySwitch } from "./LowLatency";

const BUFFERS = [32, 64, 128, 256, 512, 1024, 2048];
const HOST_NAMES: Record<string, string> = { Asio: "ASIO", Wasapi: "Windows Audio (WASAPI)", CoreAudio: "Core Audio", Alsa: "ALSA", Jack: "JACK", PipeWire: "PipeWire", PulseAudio: "PulseAudio" };
const hostName = (h: string) => HOST_NAMES[h] ?? h;

export function EngineSettings({ s }: { s: StudioDict }) {
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [choice, setChoice] = useState<EngineChoice>(engineChoice);
  const [ownInfo, setInfo] = useState<RunningInfo | null>(null);
  // Low Latency Mode start de motor opnieuw; dan geldt wat hij nu draait.
  const [, , live] = useLowLatency();
  const info = live ?? ownInfo;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latEl = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    void engine.devices().then(setDevices).catch((e) => setError(String(e)));
    // Wat de motor nu doet, als hij al draait.
    void ensureEngine(false)
      .then(setInfo)
      .catch(() => {});
  }, []);

  // De vertraging zoals de driver hem opgeeft, buiten React om. De driver
  // wiebelt per buffer een paar tiende milliseconde; we tonen de mediaan van de
  // laatste seconde, twee keer per seconde, in hele milliseconden.
  useEffect(() => {
    if (!info) return;
    const outs: number[] = [];
    const ins: number[] = [];
    let shown = 0;
    const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
    return watchEngine((st) => {
      if (st.outputLatencyMs !== null) outs.push(st.outputLatencyMs);
      if (st.inputLatencyMs !== null) ins.push(st.inputLatencyMs);
      if (outs.length > 60) outs.shift();
      if (ins.length > 60) ins.shift();
      const now = performance.now();
      const el = latEl.current;
      if (!el || !outs.length || now - shown < 500) return;
      shown = now;
      const out = Math.round(median(outs));
      const inp = ins.length ? Math.round(median(ins)) : null;
      el.textContent = inp === null ? s.engineLatencyOut(out) : s.engineLatencyTotal(out + inp, out, inp);
    });
  }, [info, s]);

  const list = devices ?? [];
  const hosts = [...new Set(list.map((d) => d.host))];
  // De driver waar de motor nu echt op draait, als we dat weten.
  const runningHost = info ? list.find((d) => d.name === info.outputName && d.outputChannels > 0)?.host : undefined;
  // Getoond: wat je koos, anders waar hij op draait, anders ASIO (de kleinste vertraging op Windows).
  const host = choice.host && hosts.includes(choice.host) ? choice.host : (runningHost ?? (hosts.includes("Asio") ? "Asio" : (hosts[0] ?? null)));
  const ofHost = list.filter((d) => d.host === host);
  const single = host === "Asio"; // één driver tegelijk: in en uit zijn hetzelfde apparaat
  const inputs = ofHost.filter((d) => d.inputChannels > 0);
  const outputs = ofHost.filter((d) => d.outputChannels > 0);
  // Bij "System default" geldt het apparaat waar de motor echt op draait (of de
  // standaard van het systeem), zodat samplerates en buffers kloppen met wat je hebt.
  const running = (name: string | null | undefined, kind: "in" | "out") =>
    ofHost.find((d) => d.name === name && (kind === "in" ? d.inputChannels : d.outputChannels) > 0) ??
    ofHost.find((d) => (kind === "in" ? d.defaultInput && d.inputChannels > 0 : d.defaultOutput && d.outputChannels > 0));
  const inDev = list.find((d) => d.id === choice.inputDevice) ?? (single ? undefined : running(info?.inputName, "in"));
  const outDev = list.find((d) => d.id === choice.outputDevice) ?? (single ? inDev : running(info?.outputName, "out"));
  const rates = (outDev?.sampleRates ?? []).filter((r) => !inDev || inDev.sampleRates.includes(r));
  const lo = Math.max(outDev?.bufferMin ?? 0, inDev?.bufferMin ?? 0);
  const hi = Math.min(outDev?.bufferMax ?? Infinity, inDev?.bufferMax ?? Infinity);
  const buffers = BUFFERS.filter((b) => b >= lo && b <= hi);

  async function apply(pick: EngineChoice) {
    // Low Latency Mode heeft zijn eigen schakelaar; die geldt zoals hij nu staat.
    const next = { ...pick, lowLatency: !!engineChoice().lowLatency };
    setChoice(next);
    saveEngineChoice(next);
    setBusy(true);
    setError(null);
    try {
      setInfo(await restartEngine(next));
    } catch (e) {
      // Zonder ingang dan in elk geval afspelen (restartEngine probeerde dat al).
      try {
        setInfo(await engine.ensure({ ...engineConfigOf(next), useInput: false }));
        setError(`${s.engineNoInput}: ${String(e)}`);
      } catch (e2) {
        setInfo(null);
        setError(String(e2));
      }
    }
    setBusy(false);
  }

  const pickHost = (h: string) => {
    // ASIO met maar één interface: die meteen kiezen.
    const only = h === "Asio" ? list.filter((d) => d.host === "Asio") : [];
    const dev = only.length === 1 ? only[0].id : null;
    void apply({ ...choice, host: h, inputDevice: dev, outputDevice: dev, sampleRate: null });
  };
  const ms = (frames: number, rate: number) => ((frames / rate) * 1000).toFixed(1);

  return (
    <div className="engset">
      {devices === null && !error && <p className="muted">{s.engineLooking}</p>}
      {devices !== null && (
        <div className="rows">
          <label>
            <span>{s.engineDriver}</span>
            <Select value={host ?? ""} disabled={busy} onChange={(e) => pickHost(e.target.value)}>
              {hosts.map((h) => (
                <option key={h} value={h}>{hostName(h)}</option>
              ))}
            </Select>
          </label>
          {single ? (
            <label>
              <span>{s.engineInterface}</span>
              <Select
                value={choice.inputDevice ?? ""}
                disabled={busy}
                onChange={(e) => void apply({ ...choice, host, inputDevice: e.target.value || null, outputDevice: e.target.value || null, sampleRate: null })}
              >
                <option value="">{s.engineChoose}</option>
                {ofHost.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </Select>
            </label>
          ) : (
            <>
              <label>
                <span>{s.engineInput}</span>
                <Select value={choice.inputDevice ?? ""} disabled={busy} onChange={(e) => void apply({ ...choice, host, inputDevice: e.target.value || null, sampleRate: null })}>
                  <option value="">{s.engineSystemDefault}</option>
                  {/* Bewaard maar niet aangesloten: de motor gebruikt dan de standaard; aansluiten en hij doet het weer. */}
                  {choice.inputDevice && !inputs.some((d) => d.id === choice.inputDevice) && <option value={choice.inputDevice}>{s.engineNotConnected}</option>}
                  {inputs.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.inputChannels} in)</option>
                  ))}
                </Select>
              </label>
              <label>
                <span>{s.engineOutput}</span>
                <Select value={choice.outputDevice ?? ""} disabled={busy} onChange={(e) => void apply({ ...choice, host, outputDevice: e.target.value || null, sampleRate: null })}>
                  <option value="">{s.engineSystemDefault}</option>
                  {choice.outputDevice && !outputs.some((d) => d.id === choice.outputDevice) && <option value={choice.outputDevice}>{s.engineNotConnected}</option>}
                  {outputs.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.outputChannels} out)</option>
                  ))}
                </Select>
              </label>
            </>
          )}
          <label>
            <span>{s.engineRate}</span>
            <Select value={choice.sampleRate ?? ""} disabled={busy} onChange={(e) => void apply({ ...choice, host, sampleRate: Number(e.target.value) || null })}>
              <option value="">{s.engineDeviceDefault}</option>
              {rates.map((r) => (
                <option key={r} value={r}>{(r / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} kHz</option>
              ))}
            </Select>
          </label>
          <label>
            <span>{s.engineBuffer}</span>
            <Select value={choice.bufferFrames ?? ""} disabled={busy} onChange={(e) => void apply({ ...choice, host, bufferFrames: Number(e.target.value) || null })}>
              <option value="">{s.engineDeviceDefault}</option>
              {buffers.map((b) => (
                <option key={b} value={b}>
                  {b} {s.engineSamples}{info ? ` · ${s.engineBufferMs(ms(b, info.sampleRate))}` : ""}
                </option>
              ))}
            </Select>
          </label>
        </div>
      )}
      {devices !== null && <LowLatencySwitch s={s} roundTrip={false} />}
      {devices !== null && info && <MidiDevices />}
      {hosts.length > 0 && !hosts.includes("Asio") && hosts.includes("Wasapi") && <p className="hint">{s.engineNoAsio}</p>}
      {host === "Asio" && !choice.inputDevice && <p className="hint">{s.engineAsioPick}</p>}
      {host !== "Asio" && hosts.includes("Asio") && <p className="hint">{s.engineUseAsio}</p>}
      {busy && <p className="muted">{s.engineStarting}</p>}
      {error && <p className="err">{error}</p>}
      {info && !busy && (
        <div className="now num">
          <b>{info.outputName}{runningHost ? ` · ${hostName(runningHost)}` : ""}</b>
          <span ref={latEl} className="lat" />
          <span>
            {(info.sampleRate / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} kHz
            {info.bufferFrames ? ` · ${info.bufferFrames} ${s.engineSamples}, ${s.engineBufferMs(ms(info.bufferFrames, info.sampleRate))}` : ""}
            {` · ${info.inputChannels} in / ${info.outputChannels} out`}
          </span>
        </div>
      )}
      {info && !busy && (hasNames(info.inputNames) || hasNames(info.outputNames)) && (
        <details className="chnames">
          <summary>Channels</summary>
          <div className="chcols">
            {([["In", info.inputNames ?? []], ["Out", info.outputNames ?? []]] as const).map(([head, names]) => (
              <ul key={head}>
                <li className="chhead">{head}</li>
                {names.map((n, i) => (
                  <li key={i}>
                    <span className="chn">{i + 1}</span> {n.trim() || "·"}
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
