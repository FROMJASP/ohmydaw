"use client";

// Video settings (docs/video.md "Timecode en framerate"): zoals Session Setup in Pro Tools. Framerate en starttimecode van
// het project, de framerate van het bestand (interpreteren), waar de video begint (in timecode, of op zijn eigen timecode)
// en de sync-offset van het beeld. Zwevend, te verslepen, Esc sluit.

import { useState } from "react";
import { exactFps, FPS_CHOICES, fpsLabel, type VideoRef } from "@/lib/video";
import { framesOf, rateId, snapFrame, spotToSource, TC_RATES, tcAt, tcLabel, type ProjectTc, type TcSettings } from "@/lib/timecode";
import { VIDEO } from "@/i18n/video";
import { Select } from "./Select";
import { useDragWindow } from "./useDragWindow";
import { useEscClose } from "./useEscClose";

/** Een veld voor een timecode: typen, Enter of weg zet hem; fout is rood. Met `key={value}` begint het opnieuw als de waarde verandert. */
function TcField({ value, onSet, label }: { value: string; onSet(text: string): boolean; label: string }) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  const commit = () => {
    if (text === value) return;
    const ok = onSet(text);
    setBad(!ok);
  };
  return (
    <input className={`vs-tc num ${bad ? "bad" : ""}`} aria-label={label} value={text} spellCheck={false} data-noemoji
      onChange={(e) => (setText(e.target.value), setBad(false))}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          setText(value);
          setBad(false);
          (e.target as HTMLInputElement).blur();
        }
      }} />
  );
}

/** De offset in ms: typen, Enter of weg zet hem. */
function MsField({ ms, onSet }: { ms: number; onSet(ms: number): void }) {
  const [text, setText] = useState(String(Math.round(ms * 10) / 10));
  return (
    <input className="vs-off num" aria-label={VIDEO.syncOffset} value={text} inputMode="decimal" data-noemoji
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const n = Number(text.replace(",", "."));
        if (Number.isFinite(n)) onSet(n);
        else setText(String(ms));
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }} />
  );
}

export function VideoSettingsWindow({ tc, settings, video, cursorSec, onSet, onVideo, onClose }: {
  tc: ProjectTc;
  settings: TcSettings | undefined;
  video: VideoRef | null;
  /** Waar de cursor staat (seconden), voor "Start at cursor". */
  cursorSec: number;
  onSet(next: TcSettings): void;
  onVideo(patch: Partial<VideoRef>): void;
  onClose(): void;
}) {
  useEscClose(onClose);
  const win = useDragWindow("video-settings", 380);
  const cur: TcSettings = { fps: tc.fps, ...(tc.drop ? { drop: true } : {}), ...(tc.start ? { start: tc.start } : {}), ...(tc.offsetMs ? { offsetMs: tc.offsetMs } : {}), ...settings };
  const set = (p: Partial<TcSettings>) => onSet({ ...cur, ...p });
  const rate = rateId(tc.fps, tc.drop);
  const frameMs = 1000 / tc.fps;
  const srcStart = video ? spotToSource(tc, video) : null;
  const setOffset = (ms: number) => set({ offsetMs: Math.max(-2000, Math.min(2000, Math.round(ms * 10) / 10)) || undefined });

  return (
    <div className="fxwin vswin" role="dialog" aria-label={VIDEO.settings} style={{ ...win.style, width: 380 }}>
      <div className="wt" {...win.handle}>
        <span>{VIDEO.settings}</span>
        <button className="b dark" onClick={onClose} aria-label={VIDEO.close}>×</button>
      </div>
      <div className="vsbody">
        <div className="vs-h">{VIDEO.project}</div>
        <label className="vs-row">
          <span>{VIDEO.tcRate}</span>
          <Select value={rate} className="vs-rate" onChange={(e) => {
            const r = TC_RATES.find((x) => x.id === e.target.value);
            if (!r) return;
            // De starttimecode blijft dezelfde timecode: in beelden op de nieuwe framerate.
            const label = tcLabel(tc, tc.start);
            const start = framesOf(label.replace(/^-/, ""), Math.round(r.fps), r.drop) ?? 0;
            set({ fps: r.fps, drop: r.drop || undefined, start: start || undefined });
          }}>
            {TC_RATES.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
          </Select>
        </label>
        <div className="vs-row">
          <span>{VIDEO.sessionStart}</span>
          <TcField key={tcLabel(tc, tc.start)} label={VIDEO.sessionStart} value={tcLabel(tc, tc.start)} onSet={(t) => {
            const f = framesOf(t, tc.nominal, tc.drop);
            if (f == null) return false;
            set({ start: f || undefined });
            return true;
          }} />
          <span className="vs-quick">
            {["00:00:00:00", "01:00:00:00"].map((q) => (
              <button key={q} className={`b ${tcLabel(tc, tc.start).replace(";", ":") === q ? "on" : ""}`} onClick={() => set({ start: framesOf(q, tc.nominal, tc.drop) || undefined })}>{q.slice(0, 2)}h</button>
            ))}
          </span>
        </div>
        <div className="vs-row">
          <span>{VIDEO.syncOffset}</span>
          <MsField key={tc.offsetMs} ms={tc.offsetMs} onSet={setOffset} />
          <span className="vs-unit">ms</span>
          <span className="vs-quick">
            <button className="b" title={VIDEO.frameEarlier} onClick={() => setOffset(tc.offsetMs - frameMs)}>−1f</button>
            <button className="b" title={VIDEO.frameLater} onClick={() => setOffset(tc.offsetMs + frameMs)}>+1f</button>
          </span>
        </div>
        <div className="vs-note">{VIDEO.offsetFrames(Math.round((tc.offsetMs / frameMs) * 100) / 100)}</div>

        {video && (
          <>
            <div className="vs-h">{video.name}</div>
            <label className="vs-row">
              <span>{VIDEO.fileRate}</span>
              <Select value={String(FPS_CHOICES.find((f) => Math.abs(exactFps(f) - video.fps) < 0.001) ?? fpsLabel(video.fps))} className="vs-filerate"
                onChange={(e) => onVideo({ fps: exactFps(Number(e.target.value)) })}>
                {FPS_CHOICES.map((f) => <option key={f} value={String(f)}>{fpsLabel(f)}</option>)}
              </Select>
            </label>
            <div className="vs-row">
              <span>{VIDEO.videoStart}</span>
              <TcField key={tcAt(tc, video.start)} label={VIDEO.videoStart} value={tcAt(tc, video.start)} onSet={(t) => {
                const f = framesOf(t, tc.nominal, tc.drop);
                if (f == null || f < tc.start) return false;
                onVideo({ start: (f - tc.start) / tc.fps });
                return true;
              }} />
            </div>
            <div className="vs-row vs-btns">
              <span />
              <button className="b" disabled={srcStart == null || srcStart < 0} title={video.tcFrames == null ? VIDEO.noSourceTc : undefined}
                onClick={() => srcStart != null && srcStart >= 0 && onVideo({ start: snapFrame(srcStart, tc.fps) })}>{VIDEO.toSourceTc}</button>
              <button className="b" onClick={() => onVideo({ start: snapFrame(cursorSec, tc.fps) })}>{VIDEO.startAtCursor}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
