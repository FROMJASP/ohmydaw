"use client";

// Spectraal bewerken (docs/spectral.md), zoals SpectraLayers en RX in het klein: het spectrogram van een region (uit de
// motor, engine_take_spectrum), kiezen met een rechthoek of het penseel, en dan dempen, weghalen of opvullen (Apply laat
// de motor de region opnieuw uitrekenen, EditWindow, één undo-stap). Wiel schuift, Cmd/Ctrl+wiel zoomt in tijd,
// Alt+wiel in frequentie, dubbelklik toont alles. Tekenen gaat buiten React om (refs en `redraw`); het rekenwerk staat
// in src/lib/spectral.ts.

import { useCallback, useEffect, useRef, useState } from "react";
import { SPEC } from "@/i18n/spectral";
import { onThemeChange, themeColor } from "@/lib/theme";
import {
  brushDab, brushStroke, cleanAreas, hzOfY, lutFrom, paint, readSpectrum, rectArea, scrollTime, secOfX, spanOf, SPEC_TOKENS,
  xOfSec, yOfHz, zoomFreq, zoomTime, type Rgb, type SpecArea, type SpecMode, type Spectrum, type SpecView,
} from "@/lib/spectral";
import { useDragWindow } from "./useDragWindow";
import { useEscClose } from "./useEscClose";
import "./spectral.css";

const W = 860;
const H = 320;
const AXIS = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

/** Een kleur van het thema als RGB (een canvas leest elke CSS-kleur). */
function rgbOf(css: string): Rgb {
  const c = document.createElement("canvas").getContext("2d");
  if (!c) return [0, 0, 0];
  c.fillStyle = css;
  c.fillRect(0, 0, 1, 1);
  const d = c.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}

export function SpectralEditor({ title, duration, busy, onFetch, onApply, onPreview, onClose }: {
  title: string;
  /** Lengte van de region in seconden. */
  duration: number;
  busy?: boolean;
  /** Het spectrogram van t0 tot t1 (seconden in de region) in `cols` kolommen. */
  onFetch(t0: number, t1: number, cols: number): Promise<ArrayBuffer>;
  onApply(areas: SpecArea[], mode: SpecMode, db: number): void;
  /** Het stuk t0 tot t1 voorluisteren; `done` als het klaar is. Geeft iets om te stoppen, of null. */
  onPreview(t0: number, t1: number, done: () => void): Promise<{ stop(): void } | null>;
  onClose(): void;
}) {
  const win = useDragWindow("spectral", W + 24);
  useEscClose(onClose);
  const root = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<SpecView>({ t0: 0, t1: Math.max(0.05, duration), f0: 20, f1: 24000 });
  const [spec, setSpec] = useState<Spectrum | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [areas, setAreas] = useState<SpecArea[]>([]);
  const [tool, setTool] = useState<"rect" | "brush">("rect");
  const [mode, setMode] = useState<SpecMode>("attenuate");
  const [db, setDb] = useState(-12);
  const [size, setSize] = useState(10);
  const [playing, setPlaying] = useState(false);
  const player = useRef<{ stop(): void } | null>(null);
  // Voor het tekenen buiten React.
  const img = useRef<HTMLCanvasElement | null>(null);
  const live = useRef<{ view: SpecView; areas: SpecArea[]; draft: SpecArea[]; specView: SpecView | null }>({ view, areas, draft: [], specView: null });
  const nyq = spec?.fmax ?? 24000;

  useEffect(() => {
    root.current?.focus({ preventScroll: true });
    return () => player.current?.stop();
  }, []);

  const redraw = useCallback(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== W * dpr) {
      c.width = W * dpr;
      c.height = H * dpr;
    }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { view: v, areas: list, draft, specView } = live.current;
    g.fillStyle = themeColor("--bg4");
    g.fillRect(0, 0, W, H);
    // Het beeld hoort bij de tijd waarvoor het gevraagd is; tijdens een nieuwe vraag schuift het mee.
    if (img.current && specView) {
      const x0 = xOfSec(specView.t0, v, W);
      const x1 = xOfSec(specView.t1, v, W);
      g.imageSmoothingEnabled = false;
      g.drawImage(img.current, x0, 0, x1 - x0, H);
    }
    // Frequentielijnen.
    g.font = "9px system-ui";
    for (const hz of AXIS) {
      if (hz < v.f0 || hz > v.f1) continue;
      const y = Math.round(yOfHz(hz, v, H)) + 0.5;
      g.fillStyle = themeColor("--ln5");
      g.globalAlpha = 0.6;
      g.fillRect(0, y, W, 1);
      g.globalAlpha = 1;
      g.fillStyle = themeColor("--tx67");
      g.fillText(hz >= 1000 ? `${hz / 1000}k` : `${hz}`, 4, y - 2);
    }
    // De keuze: eerst als masker (overlappende tikken niet donkerder), dan zacht erover.
    const all = [...list, ...draft];
    if (all.length) {
      const m = document.createElement("canvas");
      m.width = W;
      m.height = H;
      const mg = m.getContext("2d")!;
      mg.fillStyle = themeColor("--hl");
      for (const a of all) {
        const x0 = xOfSec(a[0], v, W);
        const x1 = xOfSec(a[1], v, W);
        const y0 = yOfHz(a[3], v, H);
        const y1 = yOfHz(a[2], v, H);
        mg.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
      }
      g.globalAlpha = 0.32;
      g.drawImage(m, 0, 0, W, H);
      g.globalAlpha = 1;
    }
  }, []);

  // Het spectrogram vragen voor de tijd die in beeld is (even wachten tijdens zoomen).
  useEffect(() => {
    let gone = false;
    const id = setTimeout(async () => {
      try {
        const s = readSpectrum(await onFetch(view.t0, view.t1, W));
        if (gone) return;
        setError(null);
        setSpec(s);
        live.current.specView = { ...view };
        // De bovenkant volgt het spectrum (de helft van de samplerate).
        if (view.f1 > s.fmax) setView((v) => ({ ...v, f1: s.fmax, f0: Math.min(v.f0, s.fmax / 2) }));
      } catch (e) {
        if (!gone) setError(`${SPEC.failed}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }, 60);
    return () => {
      gone = true;
      clearTimeout(id);
    };
    // Alleen de tijd telt; frequentie tekent uit hetzelfde antwoord.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.t0, view.t1, onFetch]);

  // Het beeld opnieuw maken bij een nieuw spectrum, andere frequenties of een ander thema.
  const [themeGen, setThemeGen] = useState(0);
  useEffect(() => onThemeChange(() => setThemeGen((n) => n + 1)), []);
  useEffect(() => {
    live.current.view = view;
    live.current.areas = areas;
    if (spec) {
      const lut = lutFrom(SPEC_TOKENS.map((t) => rgbOf(themeColor(t))));
      const c = document.createElement("canvas");
      c.width = spec.cols;
      c.height = H;
      const g = c.getContext("2d")!;
      const id = g.createImageData(spec.cols, H);
      paint(spec, view, H, lut, id.data);
      g.putImageData(id, 0, 0);
      img.current = c;
    }
    redraw();
  }, [spec, view, areas, themeGen, redraw]);

  // Wiel: schuiven, Cmd/Ctrl zoomt in tijd, Alt in frequentie.
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const b = c.getBoundingClientRect();
      const v = live.current.view;
      const k = (e.deltaY || e.deltaX) > 0 ? 1.2 : 1 / 1.2;
      if (e.ctrlKey || e.metaKey) setView(zoomTime(v, k, secOfX(e.clientX - b.left, v, W), duration));
      else if (e.altKey) setView(zoomFreq(v, k, hzOfY(e.clientY - b.top, v, H), 20, nyq));
      else setView(scrollTime(v, ((e.deltaX || e.deltaY) / W) * (v.t1 - v.t0), duration));
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  }, [duration, nyq]);

  const drag = useRef<{ x: number; y: number; add: boolean; last: [number, number] } | null>(null);
  const at = (e: React.PointerEvent) => {
    const b = e.currentTarget.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top] as [number, number];
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = at(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x, y, add: e.shiftKey, last: [x, y] };
    if (!e.shiftKey) live.current.areas = [];
    live.current.draft = tool === "brush" ? [brushDab(x, y, size, view, W, H)] : [];
    redraw();
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    const v = live.current.view;
    if (tool === "brush") {
      live.current.draft.push(...brushStroke(d.last, p, size, v, W, H));
      d.last = p;
    } else {
      live.current.draft = [rectArea([secOfX(d.x, v, W), hzOfY(d.y, v, H)], [secOfX(p[0], v, W), hzOfY(p[1], v, H)])];
    }
    redraw();
  };
  const up = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const keep = d.add ? areas : [];
    const fresh = live.current.draft.filter((a) => tool === "brush" || Math.abs(xOfSec(a[1], view, W) - xOfSec(a[0], view, W)) > 2);
    live.current.draft = [];
    setAreas(cleanAreas([...keep, ...fresh], duration, nyq));
  };

  const span = spanOf(areas);
  const preview = async () => {
    if (player.current) {
      player.current.stop();
      return;
    }
    const s = span ?? [view.t0, view.t1];
    const p = await onPreview(s[0], s[1], () => {
      player.current = null;
      setPlaying(false);
    });
    if (p) {
      player.current = p;
      setPlaying(true);
    }
  };
  const apply = () => {
    if (!areas.length || busy) return;
    player.current?.stop();
    onApply(areas, mode, db);
  };
  const key = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" && (t as HTMLInputElement).type === "number") return;
    if (e.key === "Delete" || e.key === "Backspace") setAreas([]);
    else if (e.key === "Enter") apply();
    else if (e.key === " ") void preview();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={root} className="specwin" role="dialog" aria-label={SPEC.title} style={win.style} onKeyDown={key} tabIndex={-1}>
      <div className="wt" {...win.handle}>
        <span>{SPEC.title}: {title}</span>
        <button className="b dark" onClick={onClose} aria-label={SPEC.close}>×</button>
      </div>
      <div className="spbar">
        <div className="seg">
          <button className={`b dark${tool === "rect" ? " on" : ""}`} data-tool="rect" title={SPEC.rectHint} onClick={() => setTool("rect")}>{SPEC.rect}</button>
          <button className={`b dark${tool === "brush" ? " on" : ""}`} data-tool="brush" title={SPEC.brushHint} onClick={() => setTool("brush")}>{SPEC.brush}</button>
        </div>
        {tool === "brush" && (
          <label>
            <span>{SPEC.size}</span>
            <input type="range" min={3} max={40} value={size} onChange={(e) => setSize(Number(e.target.value))} />
          </label>
        )}
        <div className="seg">
          {(["attenuate", "remove", "heal"] as const).map((m) => (
            <button key={m} className={`b dark${mode === m ? " on" : ""}`} data-mode={m} title={m === "heal" ? SPEC.healHint : undefined} onClick={() => setMode(m)}>{SPEC[m]}</button>
          ))}
        </div>
        {mode === "attenuate" && (
          <label className="spdb">
            <input type="number" min={-60} max={0} step={1} value={db} onChange={(e) => setDb(Math.max(-60, Math.min(0, Number(e.target.value) || 0)))} />
            <span>{SPEC.gain}</span>
          </label>
        )}
        <span className="spgrow">{!spec && !error ? SPEC.loading : ""}</span>
        <button className={`b dark${playing ? " on" : ""}`} data-act="play" onClick={() => void preview()} title={SPEC.play} aria-label={playing ? SPEC.stopPlay : SPEC.play}>{playing ? "■" : "▶"}</button>
        <button className="b dark" data-act="clear" disabled={!areas.length} onClick={() => setAreas([])}>{SPEC.clear}</button>
        <button className="b" data-act="apply" disabled={!areas.length || busy} onClick={apply}>{busy ? SPEC.applying : SPEC.apply}</button>
      </div>
      {error && <p className="sperr">{error}</p>}
      <canvas
        ref={cv}
        className={tool}
        style={{ width: W, height: H }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={() => setView({ t0: 0, t1: Math.max(0.05, duration), f0: 20, f1: nyq })}
      />
    </div>
  );
}
