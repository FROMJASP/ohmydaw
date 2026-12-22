"use client";

// Het videospoor in het Edit-venster: een vaste baan bovenaan (zoals Click) met
// miniatuurbeelden op de plekken die je ziet. Eén canvas zo breed als het beeld
// (sticky, zoals LaneCanvas), alleen getekend wat zichtbaar is. Slepen verschuift
// de video (en zijn geluid) per beeld; dubbelklik opent het videovenster.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TimeMap } from "@/lib/tempoMap";
import { thumbsFor, timecodeAt, type VideoRef } from "@/lib/video";
import { VIDEO } from "@/i18n/video";
import { headSize, TrackHeadBody } from "./TrackHead";

const COLOR = "#7aa2ff";

export function VideoLane({
  video, url, map, barW, viewW, width, height, resizer, ghost, eye, muted, onMute, onMove, onMenu, onOpen, tl, fps: projectFps,
}: {
  /** Framerate van het project: verschuiven gaat op hele beelden daarvan (docs/video.md). */
  fps?: number;
  video: VideoRef;
  url: string | null;
  map: TimeMap;
  barW: number;
  viewW: number;
  width: number;
  height: number;
  resizer: React.ReactNode;
  ghost: boolean;
  eye: React.ReactNode;
  muted: boolean;
  onMute(): void;
  /** Nieuw begin in seconden (op een heel beeld). */
  onMove(start: number): void;
  onMenu(e: React.MouseEvent): void;
  onOpen(): void;
  tl: Record<string, unknown>;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const start = drag ?? video.start;
  const props = useRef({ video, url, map, barW, height, start });

  const draw = useCallback(() => {
    const c = canvas.current;
    const w0 = wrap.current;
    const lane = w0?.parentElement;
    if (!c || !w0 || !lane) return;
    const { video: v, url, map, barW, height: h, start } = props.current;
    const dpr = window.devicePixelRatio || 1;
    const w = w0.clientWidth;
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const x0 = w0.getBoundingClientRect().left - lane.getBoundingClientRect().left;
    const X0 = map.bar(start) * barW;
    const X1 = map.bar(start + v.duration) * barW;
    const a = Math.max(X0, x0);
    const b = Math.min(X1, x0 + w);
    if (b <= a) return;
    g.fillStyle = "#101014";
    g.fillRect(a - x0, 1, b - a, h - 2);
    if (!url) return;
    const th = thumbsFor(v, url);
    const pad = 2;
    const ih = h - pad * 2;
    const tw = Math.max(8, ih * (v.width && v.height ? v.width / v.height : 16 / 9));
    // Vaste tegels vanaf het begin van de video, zodat ze bij scrollen niet verspringen.
    let x = X0 + Math.floor((a - X0) / tw) * tw;
    g.save();
    g.beginPath();
    g.rect(a - x0, 0, b - a, h);
    g.clip();
    for (; x < b; x += tw) {
      const sec = map.sec((x + tw / 2) / barW) - start;
      const img = th.near(Math.max(0, Math.min(v.duration, sec)));
      if (img) g.drawImage(img, x - x0, pad, tw - 1, ih);
    }
    g.restore();
  }, []);

  useLayoutEffect(() => {
    props.current = { video, url, map, barW, height, start };
    draw();
  });
  useEffect(() => {
    const w0 = wrap.current;
    const scroller = w0?.closest<HTMLElement>(".edit");
    if (!w0 || !scroller) return;
    let raf = 0;
    const tick = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        draw();
      });
    };
    scroller.addEventListener("scroll", tick, { passive: true });
    const ro = new ResizeObserver(tick);
    ro.observe(w0);
    const off = url ? thumbsFor(video, url).on(tick) : () => {};
    return () => {
      cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", tick);
      ro.disconnect();
      off();
    };
  }, [draw, url, video]);

  const X0 = map.bar(start) * barW;
  const X1 = map.bar(start + video.duration) * barW;
  const size = headSize(height);

  /** Slepen verschuift de video op hele beelden; loslaten legt het vast (één stap terug met Ctrl+Z). */
  function down(e: React.PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const s0 = video.start;
    const fps = projectFps || video.fps || 25;
    let moved = false;
    let at = s0;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      const sec = map.sec(Math.max(0, map.bar(s0) + (ev.clientX - x0) / barW));
      at = Math.max(0, Math.round(sec * fps) / fps);
      setDrag(at);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setDrag(null);
      if (moved && at !== s0) onMove(at);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  return (
    <div className={`lane trk special special-video ${ghost ? "ghost" : ""}`} data-lane="__video">
      <div className={`hd th s-${size}`} style={{ height }} onContextMenu={onMenu} onDoubleClick={onOpen}>
        {resizer}
        <span className="cb" style={{ background: COLOR }} />
        <TrackHeadBody
          size={size}
          height={height}
          name={
            <div className="name">
              {eye}
              <svg className="sp-ico" viewBox="0 0 14 14" aria-hidden><rect x="1.2" y="3" width="8.6" height="8" rx="1.3" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="m9.8 6 3-1.8v5.6l-3-1.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
              <span className="nm">{VIDEO.track}</span>
            </div>
          }
          slots={{
            mute: video.audioTrack ? <button className={`b mute ${muted ? "on" : ""}`} title={VIDEO.muteAudio} onClick={onMute}>M</button> : undefined,
            kind: <span className="th-kind">{video.name}</span>,
          }}
        />
      </div>
      <div className="tl vidl" style={{ width, height }} {...tl} onContextMenu={onMenu}>
        <div ref={wrap} className="lanecv" style={{ width: viewW }}>
          <canvas ref={canvas} />
        </div>
        {/* Bovenste helft: cursor en selectie zoals op elke baan; onderste helft verschuift (Smart Tool). */}
        <div className={`vidclip ${drag !== null ? "drag" : ""}`} style={{ left: X0, width: Math.max(2, X1 - X0) }}>
          <span className="vidtag">{timecodeAt(video, start)}</span>
          <div className="vidgrip" onPointerDown={down} onDoubleClick={(e) => (e.stopPropagation(), onOpen())} />
        </div>
      </div>
    </div>
  );
}
