"use client";

// Het beeld van het videospoor (docs/video.md). Een gewoon <video>-element (stil: het
// geluid is een take op een eigen spoor en speelt via de motor) dat elk beeld de klok
// van de playhead leest (`videoClockNow`, gezet in showPos) en zich bijstuurt: tijdens
// afspelen met een iets andere snelheid (kleine verschillen) of een sprong (groter dan
// 0,2 s: zoeken, lus), bij stilstand precies het beeld op de cursor.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cueNear, timecodeAt, videoClockNow, type VideoLook, type VideoRef } from "@/lib/video";
import { offsetSec, tcAt, type ProjectTc } from "@/lib/timecode";
import { hasEngine } from "@/lib/engine";
import { VIDEO } from "@/i18n/video";
import { useDragWindow } from "./useDragWindow";

/** Sprong in plaats van bijsturen boven dit verschil (seconden; minstens drie beelden). */
const JUMP = 0.12;

/** Beeld over het hele venster (in de app ook het venster op volledig scherm); Esc of dubbelklik gaat terug. */
async function appFullscreen(on: boolean) {
  if (!hasEngine()) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setFullscreen(on);
  } catch {}
}

export function VideoView({ video, url, tc: ptc, look = {}, onMenu }: { video: VideoRef; url: string | null; tc: ProjectTc; look?: VideoLook; onMenu?(e: React.MouseEvent): void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const tc = useRef<HTMLDivElement>(null);
  const streamer = useRef<HTMLDivElement>(null);
  const punch = useRef<HTMLDivElement>(null);
  const v = useRef(video);
  const cfg = useRef({ ptc, look });
  const [full, setFull] = useState(false);
  useLayoutEffect(() => {
    v.current = video;
    cfg.current = { ptc, look };
  });
  useEffect(() => {
    if (!full) return;
    void appFullscreen(true);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      setFull(false);
    };
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("keydown", esc, true);
      void appFullscreen(false);
    };
  }, [full]);

  useEffect(() => {
    let raf = 0;
    let shownTc = "";
    let out: boolean | null = null;
    // Hoe lang zoeken duurt (gemeten): een sprong mikt zoveel vooruit, zodat het beeld
    // na het zoeken gelijk loopt in plaats van achter.
    let lag = 0.06;
    let seekAt = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = ref.current;
      const vid = v.current;
      const { sec, playing } = videoClockNow();
      const { ptc, look } = cfg.current;
      const label = look.tc === "off" ? "" : look.tc === "source" ? timecodeAt(vid, sec) : tcAt(ptc, sec);
      if (label !== shownTc && tc.current) tc.current.textContent = shownTc = label;
      // Streamer: een lijn die in `look.streamer` seconden van links naar rechts loopt en op de cue de rand haalt; dan
      // een punch (een witte flits van twee beelden). Alleen tijdens afspelen of opnemen.
      const L = look.streamer ?? 0;
      const cue = L && playing ? cueNear(sec, L, 2 / (ptc.fps || 25)) : null;
      const st = streamer.current;
      if (st) {
        const on = !!cue && cue.left > 0;
        st.style.display = on ? "block" : "none";
        if (on) st.style.left = `${(1 - cue!.left / L) * 100}%`;
      }
      if (punch.current) punch.current.style.display = cue && cue.left <= 0 ? "block" : "none";
      if (!el || el.readyState < 1) return;
      // Sync-offset: met een positieve offset komt het beeld later (een scherm of tv dat achterloopt).
      const t = sec - vid.start - offsetSec(ptc);
      const outside = t < 0 || t >= vid.duration;
      if (outside !== out) {
        out = outside;
        wrap.current?.classList.toggle("out", outside);
      }
      if (outside) {
        if (!el.paused) el.pause();
        return;
      }
      if (playing) {
        el.dataset.drift = (t - el.currentTime).toFixed(4);
        if (el.paused) {
          el.playbackRate = 1;
          if (Math.abs(t - el.currentTime) > 0.5 / (vid.fps || 25)) seek(el, t + lag);
          void el.play().catch(() => {});
          return;
        }
        if (el.seeking) return;
        const d = t - el.currentTime;
        if (Math.abs(d) > Math.max(JUMP, 3 / (vid.fps || 25))) {
          el.playbackRate = 1;
          seek(el, t + lag);
        } else el.playbackRate = Math.max(0.75, Math.min(1.25, 1 + d * 4));
      } else {
        if (!el.paused) el.pause();
        el.playbackRate = 1;
        // Het midden van het beeld op de cursor: zo toont elke browser dat beeld.
        const fps = vid.fps || 25;
        const want = Math.min(vid.duration - 0.001, (Math.floor(t * fps + 1e-6) + 0.5) / fps);
        if (!el.seeking && Math.abs(el.currentTime - want) > 0.4 / fps) el.currentTime = want;
      }
    };
    function seek(el: HTMLVideoElement, to: number) {
      seekAt = performance.now();
      el.currentTime = Math.max(0, to);
    }
    const seeked = () => {
      if (!seekAt) return;
      // Zachte schatting, begrensd: een trage schijf maakt het niet ineens een seconde.
      lag = Math.max(0.02, Math.min(0.4, lag * 0.5 + ((performance.now() - seekAt) / 1000) * 0.5));
      seekAt = 0;
    };
    const el0 = ref.current;
    el0?.addEventListener("seeked", seeked);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el0?.removeEventListener("seeked", seeked);
    };
  }, []);

  const aspect = video.width && video.height ? video.width / video.height : 16 / 9;
  // Masker: balken boven en onder (breder dan het beeld) of opzij (smaller).
  const mask = look.mask ?? 0;
  const bars = mask ? (mask > aspect ? { top: `${((1 - aspect / mask) / 2) * 100}%` } : { side: `${((1 - mask / aspect) / 2) * 100}%` }) : null;
  return (
    <div ref={wrap} className={`vidview ${full ? "full" : ""}`} style={{ aspectRatio: `${video.width && video.height ? `${video.width} / ${video.height}` : "16 / 9"}` }}
      onContextMenu={onMenu ? (e) => (e.preventDefault(), e.stopPropagation(), onMenu(e)) : undefined}
      onDoubleClick={() => setFull((f) => !f)}>
      <div className="vidframe" style={full ? ({ aspectRatio: `${aspect}`, "--ar": aspect } as React.CSSProperties) : undefined}>
        {url ? <video ref={ref} src={url} muted playsInline preload="auto" /> : <div className="vidmiss">{VIDEO.missing}</div>}
        {bars?.top && <><i className="vidmask t" style={{ height: bars.top }} /><i className="vidmask b" style={{ height: bars.top }} /></>}
        {bars?.side && <><i className="vidmask l" style={{ width: bars.side }} /><i className="vidmask r" style={{ width: bars.side }} /></>}
        {look.safe && <><i className="vidsafe a" /><i className="vidsafe t" /></>}
        <div ref={streamer} className="vidstreamer" />
        <div ref={punch} className="vidpunch" />
        <div ref={tc} className="vidtc" />
      </div>
      <div className="vidbtns">
        {onMenu && (
          <button className="b dark" title={VIDEO.viewMenu} aria-label={VIDEO.viewMenu} onClick={(e) => (e.stopPropagation(), onMenu(e))} onDoubleClick={(e) => e.stopPropagation()}>
            <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden><circle cx="3" cy="7" r="1.3" fill="currentColor" /><circle cx="7" cy="7" r="1.3" fill="currentColor" /><circle cx="11" cy="7" r="1.3" fill="currentColor" /></svg>
          </button>
        )}
        <button className={`b dark ${full ? "on" : ""}`} title={full ? VIDEO.exitFull : VIDEO.full} aria-label={full ? VIDEO.exitFull : VIDEO.full} data-vidfull onClick={(e) => (e.stopPropagation(), setFull((f) => !f))} onDoubleClick={(e) => e.stopPropagation()}>
          <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden><path d={full ? "M5 1v4H1M9 1v4h4M5 13V9H1M9 13V9h4" : "M1 5V1h4M13 5V1H9M1 9v4h4M13 9v4H9"} fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
        </button>
      </div>
    </div>
  );
}

const SIZE_KEY = "ohmydaw-video-width";

/** Zwevend videovenster: aan de titelbalk te verslepen, rechtsonder groter of kleiner. */
/** Het zwevende venster op een maat zetten (50%, 100%, 200% van het beeld): VideoFloat luistert. */
export function setVideoWidth(w: number) {
  window.dispatchEvent(new CustomEvent("studio:video-size", { detail: Math.max(200, Math.min(window.innerWidth - 40, Math.round(w))) }));
}

export function VideoFloat({ video, url, tc, look, onMenu, onClose, onDock }: { video: VideoRef; url: string | null; tc: ProjectTc; look?: VideoLook; onMenu?(e: React.MouseEvent): void; onClose(): void; onDock(): void }) {
  const [w, setW] = useState(() => {
    const n = typeof window === "undefined" ? 0 : Number(localStorage.getItem(SIZE_KEY));
    return n >= 200 && n <= 4000 ? n : 480;
  });
  useEffect(() => {
    const on = (e: Event) => {
      const n = (e as CustomEvent<number>).detail;
      setW(n);
      try {
        localStorage.setItem(SIZE_KEY, String(n));
      } catch {}
    };
    window.addEventListener("studio:video-size", on);
    return () => window.removeEventListener("studio:video-size", on);
  }, []);
  // De eerste keer midden boven de tijdlijn, niet over de spoorkoppen.
  const win = useDragWindow("video", w, () => ({ x: Math.max(20, (window.innerWidth - w) / 2), y: 150 }));
  const grow = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = w;
    const move = (ev: PointerEvent) => setW(Math.max(200, Math.min(2000, w0 + ev.clientX - x0)));
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      try {
        localStorage.setItem(SIZE_KEY, String(Math.max(200, Math.min(2000, w0 + ev.clientX - x0))));
      } catch {}
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className="fxwin vidwin" role="dialog" aria-label={VIDEO.window} style={{ ...win.style, width: w }}>
      <div className="wt" {...win.handle}>
        <span className="vidname">{video.name}</span>
        <span className="wtb">
          <button className="b dark" title={VIDEO.dock} aria-label={VIDEO.dock} onClick={onDock}>
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden><rect x="1" y="1.5" width="10" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M7.5 1.5v9" stroke="currentColor" strokeWidth="1.2" /></svg>
          </button>
          <button className="b dark" onClick={onClose} aria-label={VIDEO.close}>×</button>
        </span>
      </div>
      <VideoView video={video} url={url} tc={tc} look={look} onMenu={onMenu} />
      <div className="vidgrow" onPointerDown={grow} />
    </div>
  );
}
