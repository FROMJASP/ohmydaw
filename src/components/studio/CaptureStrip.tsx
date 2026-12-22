"use client";

// Always recording: een vast spoor in het Edit-venster (zoals Click) met de
// golfvorm van wat er de laatste minuten op je ingangen binnenkwam, ook zonder op
// opnemen te drukken. De baan loopt in echte tijd, niet in maten: hij blijft staan
// als je de tijdlijn scrolt (sticky) en "nu" is altijd de rechterrand van wat je ziet. Sleep over de golfvorm om een stuk te kiezen, sleep dat stuk naar een
// spoor (of Enter: het gekozen spoor op de cursor) en het wordt een gewone take.
//
// De motor schrijft het naar schijf en houdt pieken per 10 ms; deze strook vraagt
// tien keer per seconde alleen de nieuwe pieken op en tekent op een canvas, buiten
// React om. Het wiel schuift door de bewaarde minuten (Shift fijner), Ctrl/Cmd zoomt.
// Een keuze luister je terug met spatie of het knopje op de keuze: de motor speelt
// dat stuk uit de capture, los van het project, en een playhead loopt erdoorheen.

import { useCallback, useEffect, useRef, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import { engine, type CapturePeaks } from "@/lib/engine";
import { ensureEngine } from "@/lib/nativePlayback";
import { CAPTURE_CHOICES, setCapture, useCaptureSettings } from "@/lib/captureSettings";
import type { MenuItem } from "./ContextMenu";
import { waveHeight, type WaveScale } from "@/lib/waveform";
import { layoutNow } from "@/lib/layout";
import { headSize, TrackHeadBody } from "./TrackHead";
import { onThemeChange } from "@/lib/theme";

interface Data {
  /** Verandert bij een nieuwe reeks (herstart van de motor): dan een nieuwe tape. */
  first0: number;
  sr: number;
  hop: number;
  total: number;
  oldest: number;
  first: number;
  peaks: number[];
}

export interface CaptureDrop {
  trackId: string;
  at: number;
  label: string;
  /** De tijdlijn van dat spoor en waar (px vanaf zijn linkerrand) het stuk begint. */
  tl?: HTMLElement;
  left?: number;
  /** Kleur van het spoor, voor het spook. */
  color?: string;
}

const POLL_MS = 100;

/**
 * De kleuren van het OMD-logo (brand/make.py), als een ledmeter: groen tot -12 dB,
 * geel tot -6, oranje tot -3, daarboven rood. Grenzen in lineaire amplitude.
 */
const LED: [number, string][] = [
  [0.25, "#5fe08a"],
  [0.5, "#f5c542"],
  [0.708, "#ff7a3c"],
  [Infinity, "#ff4b3e"],
];

/**
 * Eén kolom golfvorm, gespiegeld om het midden, in de ledkleuren van zijn niveau.
 * Hoogte en kleurgrenzen volgen dezelfde schaal als de regions (lineair of dB),
 * dus groen, geel en rood blijven op dezelfde niveaus.
 */
function ledColumn(ctx: CanvasRenderingContext2D, x: number, mid: number, v: number, half: number, min = 1, scale: WaveScale = "db") {
  const h = Math.max(min, waveHeight(v, scale) * half);
  let lo = 0;
  for (const [amp, color] of LED) {
    const edge = amp === Infinity ? 1 : waveHeight(amp, scale);
    const hi = Math.min(h, edge * half);
    if (hi > lo) {
      ctx.fillStyle = color;
      ctx.fillRect(x, mid - hi, 1, hi - lo);
      ctx.fillRect(x, mid + lo, 1, hi - lo);
    }
    if (h <= edge * half) break;
    lo = hi;
  }
}
const MIN_SPAN = 5;


export function CaptureStrip({ s, channels, dropAt, onPlace, openMenu, pxPerSec, width, height, resizer, show, ghost, eye }: {
  s: StudioDict;
  /** De ingangen die de audiosporen gebruiken; die lopen mee. */
  channels: number[];
  /** Welk spoor en welke maat onder dit punt van het scherm ligt (null: geen audiospoor). */
  dropAt(x: number, y: number, alt: boolean): CaptureDrop | null;
  /** Een stuk (monsters van de capture-teller) als take op een spoor; zonder spoor het gekozen spoor op de cursor. */
  onPlace(from: number, to: number, oldest: number, drop: CaptureDrop | null): Promise<void>;
  openMenu(e: React.MouseEvent, items: MenuItem[]): void;
  /** Hoeveel pixels een seconde op de tijdlijn van het Edit-venster is (zoom). */
  pxPerSec(): number;
  /** Breedte van de tijdlijn (de baan loopt mee zoals elk spoor) en hoogte van het spoor. */
  width: number;
  height: number;
  resizer: React.ReactNode;
  /** In beeld; anders loopt het meeopnemen door zonder spoor. */
  show: boolean;
  /** Verborgen maar even getoond (H): gedimd. */
  ghost?: boolean;
  /** Het oogje (alleen als verborgen sporen getoond worden). */
  eye?: React.ReactNode;
}) {
  const cfg = useCaptureSettings();
  const data = useRef<Data | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [unsupported, setUnsupported] = useState(false);
  /** Het gekozen stuk, in monsters van de capture-teller. */
  const [sel, setSel] = useState<{ from: number; to: number } | null>(null);
  /** Rechterrand van het beeld in monsters; null is "nu" (loopt mee). */
  const [viewEnd, setViewEnd] = useState<number | null>(null);
  const [span, setSpan] = useState(60);
  const [busy, setBusy] = useState(false);
  /** Kan deze app terugluisteren (vanaf 0.20.0)? Speelt er nu iets? */
  const [canHear, setCanHear] = useState(false);
  const [hearing, setHearing] = useState(false);
  /** Waar het terugluisteren was bij het laatste pakketje, en wanneer. */
  const aud = useRef({ pos: null as number | null, at: 0, until: 0 });
  const playBtn = useRef<HTMLButtonElement>(null);
  const view = useRef({ end: null as number | null, span: 60, sel: null as { from: number; to: number } | null });
  useEffect(() => {
    view.current = { end: viewEnd, span, sel };
  });

  const want = cfg.seconds > 0 && channels.length > 0;
  const chanKey = channels.join(",");

  // ------------------------------------------------------------------ klok
  // Pakketjes met pieken komen elke 100 ms; het beeld schuift elk frame. Waar "nu"
  // is schatten we met de samplerate en performance.now(), en elk pakketje stuurt
  // die schatting zacht bij. Het beeld loopt LAG achter, zodat er altijd al pieken
  // klaarliggen voor wat er in beeld schuift.
  const clockRef = useRef({ frames: 0, at: 0, set: false });
  const LAG = 0.25;
  const nowFrames = () => {
    const d = data.current;
    const k = clockRef.current;
    if (!d || !k.set) return d?.total ?? 0;
    return k.frames + ((performance.now() - k.at) / 1000) * d.sr;
  };
  /** De rechterrand van het beeld in monsters, nu. */
  const liveEnd = () => {
    const d = data.current;
    if (!d) return 0;
    return Math.max(0, Math.min(d.total, nowFrames() - LAG * d.sr));
  };
  const packet = (total: number, sr: number) => {
    const k = clockRef.current;
    const t = performance.now();
    const predicted = k.frames + ((t - k.at) / 1000) * sr;
    const err = total - predicted;
    if (!k.set || Math.abs(err) > sr * 0.5) {
      clockRef.current = { frames: total, at: t, set: true };
    } else {
      // Zacht bijsturen: het beeld versnelt of vertraagt onmerkbaar in plaats van te springen.
      k.frames += err * 0.08;
    }
  };

  // ------------------------------------------------------------------ tekenen
  // De golfvorm staat op een tape: een onzichtbaar canvas met een kolom per
  // schermpixel, op vaste plekken in de tijd (kolom c = monsters c*fpx tot (c+1)*fpx).
  // Nieuwe pieken tekenen alleen nieuwe kolommen bij; elk frame zet één drawImage
  // de tape op een fractionele x op het scherm. Zoom, breedte of een sprong in de
  // tijd tekent de tape één keer opnieuw.
  const tape = useRef<{ cv: HTMLCanvasElement; start: number; done: number; fpx: number; W: number; H: number; first: number; scale: WaveScale } | null>(null);
  const dirty = useRef(true);
  const colors = useRef<{ gone: string; sel: string } | null>(null);
  // Een ander thema: de kleuren opnieuw lezen (anders bleef de baan in de kleur van het vorige thema, ronde 5).
  useEffect(() => onThemeChange(() => { colors.current = null; }), []);

  const draw = useCallback(() => {
    const c = canvas.current;
    const d = data.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(c.clientWidth * dpr));
    const H = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    if (!d || !d.sr) return;
    if (!colors.current) {
      const css = getComputedStyle(c);
      colors.current = {
        gone: css.getPropertyValue("--cap-gone").trim() || "#19191b",
        sel: css.getPropertyValue("--cap-sel").trim() || "rgba(140,175,230,.28)",
      };
    }
    const col = colors.current;
    const { end: vEnd, span: sp, sel: sl } = view.current;
    const end = vEnd ?? liveEnd();
    const spanF = sp * d.sr;
    const fpx = spanF / W;
    const start = end - spanF;
    const toX = (f: number) => (f - start) / fpx;

    // De tape: opnieuw bij een andere maat, of als het beeld buiten de tape valt.
    const TW = W * 2;
    let t = tape.current;
    const firstCol = Math.floor(start / fpx);
    const scale = layoutNow().waveform ?? "db";
    if (!t || t.scale !== scale || t.W !== W || t.H !== H || Math.abs(t.fpx - fpx) > 1e-6 || t.first !== d.first0 || firstCol < t.start || firstCol + W > t.start + TW + W) {
      const cv = t?.cv ?? document.createElement("canvas");
      cv.width = TW;
      cv.height = H;
      const s0 = Math.max(0, firstCol - Math.floor(W / 4));
      t = tape.current = { cv, start: s0, done: s0, fpx, W, H, first: d.first0, scale };
    }
    // Ver genoeg naar rechts: de tape een schermbreedte opschuiven (zelden).
    const ready = Math.floor(d.total / fpx);
    const tctx = t.cv.getContext("2d")!;
    if (Math.min(ready, Math.ceil(end / fpx) + 1) > t.start + TW) {
      const by = W;
      tctx.globalCompositeOperation = "copy";
      tctx.drawImage(t.cv, by, 0, TW - by, H, 0, 0, TW - by, H);
      tctx.globalCompositeOperation = "source-over";
      tctx.clearRect(TW - by, 0, by, H);
      t.start += by;
      t.done = Math.max(t.done, t.start);
    }
    // Nieuwe kolommen bijtekenen: alleen die helemaal binnen zijn.
    const upto = Math.min(ready, t.start + TW);
    if (upto > t.done) {
      const mid = H / 2;
      for (let cc = t.done; cc < upto; cc++) {
        const f0 = cc * fpx;
        const i0 = Math.max(d.first, Math.floor(f0 / d.hop));
        const i1 = Math.min(d.first + d.peaks.length, Math.ceil((f0 + fpx) / d.hop));
        let p = 0;
        for (let i = i0; i < i1; i++) p = Math.max(p, d.peaks[i - d.first]);
        if (!p) continue;
        ledColumn(tctx, cc - t.start, mid, (p / 255) ** 2, H / 2 - 2, 1, t.scale);
      }
      t.done = upto;
    }

    // Wat niet meer bewaard is, de keuze, dan de tape erover (fractionele x: vloeiend).
    if (d.oldest > start) {
      ctx.fillStyle = col.gone;
      ctx.fillRect(0, 0, Math.min(W, toX(d.oldest)), H);
    }
    if (sl) {
      ctx.fillStyle = col.sel;
      ctx.fillRect(toX(sl.from), 0, Math.max(1, toX(sl.to) - toX(sl.from)), H);
    }
    ctx.drawImage(t.cv, t.start - start / fpx, 0);
    // De keuze springt eruit: wat erbuiten valt wordt gedimd, de randen krijgen een lijn.
    if (sl) {
      const x0 = toX(sl.from);
      const x1 = toX(sl.to);
      ctx.fillStyle = "rgba(10,10,12,.55)";
      if (x0 > 0) ctx.fillRect(0, 0, Math.min(W, x0), H);
      if (x1 < W) ctx.fillRect(Math.max(0, x1), 0, W - Math.max(0, x1), H);
      ctx.fillStyle = "rgba(255,255,255,.7)";
      ctx.fillRect(Math.round(x0), 0, dpr, H);
      ctx.fillRect(Math.round(x1) - dpr, 0, dpr, H);
    }

    // De playhead: tijdens terugluisteren waar het is (tussen pakketjes geschat),
    // anders op het begin van de keuze.
    const a = aud.current;
    const head = a.pos !== null ? Math.min(a.until, a.pos + ((performance.now() - a.at) / 1000) * d.sr) : sl ? sl.from : null;
    if (head !== null) {
      const hx = toX(head);
      ctx.fillStyle = a.pos !== null ? "#fff" : "rgba(255,255,255,.55)";
      ctx.fillRect(Math.round(hx) - dpr / 2, 0, Math.max(1, dpr), H);
    }
    const b = playBtn.current;
    if (b) {
      const bx = sl ? toX(sl.from) / dpr : -1;
      if (sl && bx > -18 && bx < W / dpr) {
        b.style.display = "";
        b.style.transform = `translateX(${Math.max(2, bx + 3)}px)`;
      } else {
        b.style.display = "none";
      }
    }

    dirty.current = false;
    // liveEnd leest alleen refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.captureNow]);

  // Elk frame tekenen zolang hij meeloopt; stilstaand alleen na een verandering.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || !data.current) return;
      if (view.current.end !== null && !dirty.current && aud.current.pos === null) return;
      // Meten kan vanuit een test: window.__capPerf = [] verzamelt de tekentijd per frame.
      const perf = (window as { __capPerf?: number[] }).__capPerf;
      const t0 = perf ? performance.now() : 0;
      draw();
      if (perf) perf.push(performance.now() - t0);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [draw]);

  // ------------------------------------------------------------------ ophalen
  useEffect(() => {
    if (unsupported) return;
    let live = true;
    let timer = 0;
    let lastSet = "";
    let wake = 0;
    const tick = async () => {
      if (!live) return;
      const d = data.current;
      try {
        const since = d ? d.first + d.peaks.length : 0;
        let r: CapturePeaks = await engine.capturePeaks(since);
        // Een nieuwe motor (andere samplerate, Setup > Audio) of opnieuw aangezet: van voren af aan.
        if (d && (r.total < d.total || r.sampleRate !== d.sr)) {
          data.current = null;
          r = await engine.capturePeaks(0);
        }
        const key = `${want ? chanKey : ""}|${want ? cfg.seconds : 0}`;
        const has = `${r.channels.join(",")}|${r.keepSeconds}`;
        if (key !== has && key !== lastSet) {
          lastSet = key;
          await engine.captureSet(want ? chanKey.split(",").map(Number) : [], want ? cfg.seconds : 0);
        } else if (key === has) {
          lastSet = key;
        }
        const cur = data.current;
        if (!cur) {
          data.current = { first0: performance.now(), sr: r.sampleRate, hop: r.hop, total: r.total, oldest: r.oldest, first: r.first, peaks: [...r.peaks] };
          clockRef.current = { frames: r.total, at: performance.now(), set: true };
        } else {
          for (const v of r.peaks) cur.peaks.push(v);
          cur.total = r.total;
          cur.oldest = r.oldest;
          // Wat de motor weggooide hier ook weg.
          const keepFrom = Math.floor(r.oldest / r.hop);
          if (keepFrom > cur.first) {
            cur.peaks.splice(0, Math.min(cur.peaks.length, keepFrom - cur.first));
            cur.first = keepFrom;
          }
        }
        packet(r.total, r.sampleRate);
        if (r.peaks.length) dirty.current = true;
        // Terugluisteren: apps van voor 0.20.0 sturen dit veld niet mee.
        if ("audition" in r) {
          setCanHear(true);
          const a = aud.current;
          if (r.audition != null) {
            a.pos = r.audition;
            a.at = performance.now();
          } else if (a.pos !== null) {
            a.pos = null;
            dirty.current = true;
            setHearing(false);
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Een app van voor 0.17.0 kent dit niet: dan geen strook.
        if (/not found|unknown|niet gevonden/i.test(msg)) {
          setUnsupported(true);
          return;
        }
        // De motor staat uit: aanzetten (met ingang), hoogstens elke vijf seconden.
        if (want && Date.now() > wake) {
          wake = Date.now() + 5000;
          void ensureEngine(true).catch(() => {});
        }
      }
      if (live) timer = window.setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [unsupported, want, chanKey, cfg.seconds]);

  useEffect(() => {
    dirty.current = true;
  }, [sel, viewEnd, span]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    // Het canvas is zo breed als het zichtbare deel van de tijdlijn (sticky), niet als het stuk.
    const edit = c.closest<HTMLElement>(".edit");
    const hd = c.closest(".lane")?.querySelector<HTMLElement>(":scope > .hd");
    const fit = () => {
      const box = c.parentElement;
      if (edit && hd && box) box.style.width = `${Math.max(40, edit.clientWidth - hd.offsetWidth)}px`;
      dirty.current = true;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    if (edit) ro.observe(edit);
    // Wiel: terug in de tijd scrollen, met Ctrl/Cmd zoomen. Niet passief, anders scrolt de pagina mee.
    const wheel = (e: WheelEvent) => {
      const d = data.current;
      if (!d) return;
      e.preventDefault();
      // De tijdlijn eromheen mag dit wiel niet ook nog gebruiken.
      e.stopPropagation();
      const { end, span: sp } = view.current;
      if (e.ctrlKey || e.metaKey) {
        const keep = Math.max(MIN_SPAN, (d.total - d.oldest) / d.sr);
        setSpan(Math.max(MIN_SPAN, Math.min(Math.max(60, keep), sp * Math.exp(e.deltaY * 0.002))));
        return;
      }
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? c.clientWidth : 1;
      const dx = (e.deltaX || e.deltaY) * unit * (e.shiftKey ? 0.2 : 1) * (sp / c.clientWidth) * d.sr;
      const next = (end ?? liveEnd()) + dx;
      setViewEnd(next >= d.total ? null : Math.max(d.oldest + sp * d.sr * 0.25, next));
    };
    c.addEventListener("wheel", wheel, { passive: false });
    // Boven de keuze een handje: die kun je naar een spoor slepen.
    const hover = (e: PointerEvent) => {
      const d = data.current;
      const sl = view.current.sel;
      if (!d || e.buttons) return;
      const r = c.getBoundingClientRect();
      const { end, span: sp } = view.current;
      const f = (end ?? liveEnd()) - sp * d.sr * (1 - (e.clientX - r.left) / r.width);
      const over = !!sl && f >= sl.from && f <= sl.to;
      if ((c.dataset.over === "sel") !== over) c.dataset.over = over ? "sel" : "";
    };
    c.addEventListener("pointermove", hover);
    return () => {
      ro.disconnect();
      c.removeEventListener("wheel", wheel);
      c.removeEventListener("pointermove", hover);
    };
    // liveEnd leest alleen refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draw, show]);

  // ------------------------------------------------------------------ kiezen en slepen
  const frameAt = (clientX: number) => {
    const c = canvas.current!;
    const d = data.current!;
    const r = c.getBoundingClientRect();
    const end = view.current.end ?? liveEnd();
    const f = end - view.current.span * d.sr * (1 - (clientX - r.left) / r.width);
    return Math.max(d.oldest, Math.min(d.total, Math.round(f)));
  };

  /** Terugluisteren stoppen (ook als je een nieuwe keuze maakt of hem weghaalt). */
  const stopHearing = () => {
    if (aud.current.pos === null && !hearing) return;
    aud.current.pos = null;
    dirty.current = true;
    setHearing(false);
    void engine.captureAuditionStop().catch(() => {});
  };
  /** De keuze laten klinken vanaf zijn begin, of stoppen als hij al klinkt. */
  const hear = async () => {
    if (!sel || !canHear) return;
    if (hearing) return stopHearing();
    try {
      const r = await engine.captureAudition(sel.from, sel.to, chanKey.split(",").map(Number));
      aud.current = { pos: r.from, at: performance.now(), until: r.from + r.frames };
      dirty.current = true;
      setHearing(true);
    } catch {
      setHearing(false);
    }
  };
  // Weg uit beeld of weg: niet doorspelen.
  useEffect(() => () => void (aud.current.pos !== null && engine.captureAuditionStop().catch(() => {})), []);

  const place = async (drop: CaptureDrop | null) => {
    const d = data.current;
    if (!sel || !d || busy) return;
    setBusy(true);
    try {
      await onPlace(sel.from, sel.to, d.oldest, drop);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Het gekozen stuk naar een spoor slepen. Een spook met de golfvorm van het stuk
   * volgt de muis; boven een audiospoor klikt het op zijn landingsplek in de tijdlijn
   * (raster, Alt vrij), op de lengte die het daar krijgt, en het spoor licht op.
   * Loslaten zet het daar, Esc breekt af. Alles via de DOM, niet via React per beweging.
   */
  function dragPiece(e: React.PointerEvent, grabFrame: number) {
    const d = data.current;
    if (!d || !sel) return;
    const from = sel.from;
    const to = sel.to;
    const secs = (to - from) / d.sr;
    const grabSec = (grabFrame - from) / d.sr;
    const scale = pxPerSec();
    const w = Math.max(6, secs * scale);
    // Het spook: de golfvorm van het stuk, op de schaal van de tijdlijn.
    const ghost = document.createElement("div");
    ghost.className = "capdrag";
    const cv = document.createElement("canvas");
    const label = document.createElement("span");
    label.className = "capdrag-l";
    ghost.append(cv, label);
    document.body.append(ghost);
    const paint = (h: number) => {
      const dpr = window.devicePixelRatio || 1;
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      const fpx = (to - from) / cv.width;
      const mid = cv.height / 2;
      for (let x = 0; x < cv.width; x++) {
        const f0 = from + x * fpx;
        const i0 = Math.max(d.first, Math.floor(f0 / d.hop));
        const i1 = Math.min(d.first + d.peaks.length, Math.ceil((f0 + fpx) / d.hop));
        let p = 0;
        for (let i = i0; i < i1; i++) p = Math.max(p, d.peaks[i - d.first]);
        ledColumn(ctx, x, mid, (p / 255) ** 2, cv.height / 2 - 2, 0.5, layoutNow().waveform ?? "db");
      }
    };
    let painted = "";
    let lit: HTMLElement | null = null;
    const light = (el: HTMLElement | null) => {
      if (lit === el) return;
      lit?.classList.remove("capdrop");
      el?.classList.add("capdrop");
      lit = el;
    };
    let last: CaptureDrop | null = null;
    let raf = 0;
    let px = e.clientX;
    let py = e.clientY;
    let alt = e.altKey;
    const update = () => {
      raf = 0;
      // Waar het begin van het stuk landt: de muis min waar je het stuk vastpakte.
      const drop = dropAt(px - grabSec * scale, py, alt) ?? null;
      const onTrack = drop && drop.tl && drop.left !== undefined ? drop : null;
      last = onTrack;
      if (onTrack) {
        const r = onTrack.tl!.getBoundingClientRect();
        if (painted !== `on${r.height}`) {
          painted = `on${r.height}`;
          paint(r.height - 2);
        }
        ghost.style.transform = `translate(${r.left + onTrack.left!}px, ${r.top + 1}px)`;
        ghost.style.setProperty("--tc", onTrack.color ?? "#7f8a97");
        ghost.classList.add("on");
        label.textContent = onTrack.label;
        light(onTrack.tl!.closest<HTMLElement>("[data-track]"));
      } else {
        if (painted !== "float") {
          painted = "float";
          paint(48);
        }
        ghost.style.transform = `translate(${px - grabSec * scale}px, ${py - 24}px)`;
        ghost.classList.remove("on");
        label.textContent = s.captureDropHint;
        light(null);
      }
    };
    update();
    const move = (ev: PointerEvent) => {
      px = ev.clientX;
      py = ev.clientY;
      alt = ev.altKey;
      if (!raf) raf = requestAnimationFrame(update);
    };
    const done = (ok: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key, true);
      cancelAnimationFrame(raf);
      document.body.classList.remove("capdragging");
      light(null);
      ghost.remove();
      if (ok && last) void place(last);
    };
    const up = () => done(true);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        done(false);
      } else if (ev.key === "Alt" && alt !== ev.altKey) {
        alt = ev.altKey;
        update();
      }
    };
    document.body.classList.add("capdragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    const d = data.current;
    if (e.button !== 0 || !d) return;
    const at = frameAt(e.clientX);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const inside = sel && at >= sel.from && at <= sel.to;
    // Het beeld staat stil zolang je kiest, precies waar het stond; anders schuift
    // je keuze onder je muis weg.
    if (viewEnd === null) {
      const e0 = liveEnd();
      view.current.end = e0;
      setViewEnd(e0);
    }
    if (!inside) {
      e.currentTarget.setPointerCapture(e.pointerId);
      stopHearing();
    }
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      if (inside) {
        // Pakken en slepen: vanaf hier doet dragPiece het.
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        dragPiece(e, at);
        return;
      }
      moved = true;
      const b = frameAt(ev.clientX);
      setSel({ from: Math.min(at, b), to: Math.max(at, b) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved) {
        setSel(null);
        setViewEnd(null);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  if (unsupported || !show) return null;

  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    openMenu(e, [
      { kind: "title", label: s.captureKeep.toUpperCase() },
      ...CAPTURE_CHOICES.map((sec): MenuItem => ({
        label: sec ? s.captureMinutes(sec / 60) : s.captureOff,
        checked: cfg.seconds === sec,
        onClick: () => setCapture({ seconds: sec }),
      })),
      { kind: "sep" },
      { label: s.captureHide, onClick: () => setCapture({ visible: false }) },
    ]);
  };

  const size = headSize(height);
  return (
    <div className={`lane trk special special-capture caplane ${ghost ? "ghost" : ""}`}>
      <div className={`hd th s-${size}`} style={{ height }} onContextMenu={menu} title={s.captureOnHint}>
        {resizer}
        <span className="cb" style={{ background: "#ff4b3e" }} />
        <TrackHeadBody
          size={size}
          height={height}
          name={<div className="name">{eye}<span className={`capdot ${want && !unsupported ? "on" : ""}`} aria-hidden /><span className="nm">{s.capture}</span></div>}
          slots={{ kind: <span className="th-kind">{want ? s.captureMinutes(cfg.seconds / 60) : cfg.seconds ? s.captureNoTracks : s.captureOff}</span> }}
        />
      </div>
      <div
        className="tl capture"
        style={{ width, height }}
        tabIndex={0}
        onContextMenu={menu}
        onKeyDown={(e) => {
          if (e.key === " " && (sel || hearing) && !e.repeat) {
            // Spatie luistert de keuze terug in plaats van het stuk af te spelen.
            e.preventDefault();
            e.stopPropagation();
            if (hearing || !sel) stopHearing();
            else void hear();
          } else if (e.key === "Enter" && sel) {
            e.preventDefault();
            e.stopPropagation();
            void place(null);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            stopHearing();
            setSel(null);
            setViewEnd(null);
          }
        }}
      >
        <div className="capview">
          <canvas ref={canvas} className="capwave" onPointerDown={down} />
          {canHear && sel && (
            <button
              ref={playBtn}
              style={{ display: "none" }}
              className={`capplay ${hearing ? "on" : ""}`}
              title={hearing ? s.captureStopHear : s.captureHear}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void hear();
              }}
            >
              <svg viewBox="0 0 10 10" aria-hidden>{hearing ? <rect x="2" y="2" width="6" height="6" rx="1" fill="currentColor" /> : <path d="M3 1.8v6.4L8.4 5z" fill="currentColor" />}</svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
