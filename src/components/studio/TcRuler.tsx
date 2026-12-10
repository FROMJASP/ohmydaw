"use client";

// De timecodeliniaal (docs/video.md "Timecode en framerate"): uu:mm:ss:ff op de framerate van het project, vanaf de
// starttimecode. Ingezoomd een streepje per beeld. Eén canvas zo breed als het beeld (sticky, zoals VideoLane), alleen
// wat te zien is, dus ook bij een uur film en ver ingezoomd licht.

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { TimeMap } from "@/lib/tempoMap";
import { tcLabel, tcSteps, type ProjectTc } from "@/lib/timecode";
import { onThemeChange, themeColor } from "@/lib/theme";

export function TcRuler({ map, barW, viewW, tc }: { map: TimeMap; barW: number; viewW: number; tc: ProjectTc }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const props = useRef({ map, barW, tc });

  const draw = useCallback(() => {
    const c = canvas.current;
    const w0 = wrap.current;
    const lane = w0?.parentElement;
    if (!c || !w0 || !lane) return;
    const { map, barW, tc } = props.current;
    const dpr = window.devicePixelRatio || 1;
    const w = w0.clientWidth;
    const h = w0.clientHeight || 18;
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
    const s0 = Math.max(0, map.sec(Math.max(0, x0 / barW)));
    const s1 = map.sec((x0 + w) / barW);
    const pxPerSec = w / Math.max(1e-6, s1 - map.sec(x0 / barW));
    const { label, tick } = tcSteps(pxPerSec, tc);
    // Beelden in timecode (vanaf 00:00:00:00): labels op ronde timecodes, niet op ronde afstanden vanaf het begin.
    const f0 = tc.start + Math.floor(s0 * tc.fps);
    const f1 = tc.start + Math.ceil(s1 * tc.fps);
    const xOf = (f: number) => map.bar((f - tc.start) / tc.fps) * barW - x0;
    g.font = "10px system-ui, -apple-system, 'Segoe UI', sans-serif";
    g.textBaseline = "top";
    const ink = themeColor("--ink2");
    const line = themeColor("--ln29");
    g.fillStyle = line;
    for (let f = Math.floor(f0 / tick) * tick; f <= f1; f += tick) {
      if (f % label === 0) continue;
      const x = Math.round(xOf(f)) + 0.5;
      g.fillRect(x - 0.5, h - 5, 1, 5);
    }
    for (let f = Math.floor(f0 / label) * label; f <= f1; f += label) {
      const x = Math.round(xOf(f));
      if (x < -120) continue;
      g.fillStyle = line;
      g.fillRect(x, 0, 1, h);
      g.fillStyle = ink;
      g.fillText(tcLabel(tc, f), x + 3, 4);
    }
  }, []);

  useLayoutEffect(() => {
    props.current = { map, barW, tc };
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
    const off = onThemeChange(tick);
    return () => {
      cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", tick);
      ro.disconnect();
      off();
    };
  }, [draw]);

  return (
    <div ref={wrap} className="lanecv tccv" style={{ width: viewW }} data-tc={`${tc.nominal}${tc.drop ? "df" : ""}`}>
      <canvas ref={canvas} />
    </div>
  );
}
