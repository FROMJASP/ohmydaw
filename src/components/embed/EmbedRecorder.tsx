"use client";
// De insluitbare opnemer (docs/embed.md): opnemen, kort bewerken en een bestand aan de pagina van de
// partner geven. Het geluid blijft in de browser: de pagina krijgt het via postMessage en stuurt het
// zelf naar zijn eigen server. Nooit browser-UI; vragen staan in de kaart zelf.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EMBED_TEXT } from "@/i18n/embed";
import { originAllowed, partnerOf, type EmbedSettings } from "@/lib/embedPartners";
import { browserKind, canRecord, micProblem, newContext, startCapture, type Capture, type MicProblem } from "@/lib/embedCapture";
import { clearSession, loadSession, markRecorded, putChunk, saveTrim, saveWhole, startSession } from "@/lib/embedStore";
import { cutRange, FADES, peaksOf, trimFade, type FadeKind, type FinishResult } from "@/lib/embedEdit";
import { inkOn } from "@/lib/ink";
import { SITE_URL } from "@/lib/links";

interface Props {
  partner: string;
  settings: EmbedSettings;
  /** De oorsprong van de pagina die ons insluit (embed.js geeft hem mee). */
  origin: string | null;
  /** Een eigen id van de pagina (bijvoorbeeld de opdracht), zodat elke opdracht zijn eigen opname terugkrijgt. */
  id: string | null;
}

type Phase = "idle" | "starting" | "recording" | "edit" | "working" | "done" | "mic" | "unsupported" | "bad";

interface Edit {
  audio: Float32Array;
  start: number;
  end: number;
}

/** Stukken van ~1 s naar IndexedDB. */
const FLUSH_SECONDS = 1;
const MORE_KEY = "ohmydaw-embed-more";

const fmt = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export function EmbedRecorder({ partner, settings, origin, id }: Props) {
  const t = EMBED_TEXT[settings.lang];
  const p = partnerOf(partner);
  const scope = `${partner}|${origin ?? "self"}|${id ?? ""}`;
  const framed = typeof window !== "undefined" && window.parent !== window;
  // Ingesloten mag alleen bij een oorsprong van deze partner; de browser zelf houdt andere tegen met
  // frame-ancestors, en postMessage gaat alleen naar die oorsprong.
  const target = useMemo(() => {
    if (!framed || !p || !origin || !originAllowed(p, origin)) return null;
    const anc = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
    if (anc && anc.length && anc[0] !== origin) return null;
    return origin;
  }, [framed, p, origin]);

  const [phase, setPhase] = useState<Phase>(() => (!p || (framed && !target) ? "bad" : "idle"));
  const [problem, setProblem] = useState<MicProblem>("denied");
  const [note, setNote] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [sr, setSr] = useState(48000);
  const [history, setHistory] = useState<Edit[]>([]);
  const [future, setFuture] = useState<Edit[]>([]);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [fade, setFade] = useState<FadeKind>("short");
  const [playing, setPlaying] = useState(false);
  const [asking, setAsking] = useState(false);
  const [more, setMore] = useState(true);
  // Het laatste bestand van Klaar: terugluisteren in de kaart, en buiten een iframe downloaden.
  const [result, setResult] = useState<{ url: string; name: string } | null>(null);
  const [hearing, setHearing] = useState(false);

  const ctxRef = useRef<AudioContext | null>(null);
  const capRef = useRef<Capture | null>(null);
  const blocks = useRef<Float32Array[]>([]);
  const pending = useRef<Float32Array[]>([]);
  const pendingN = useRef(0);
  const chunkIx = useRef(0);
  const frames = useRef(0);
  const livePeaks = useRef<number[]>([]);
  const liveCv = useRef<HTMLCanvasElement | null>(null);
  const waveCv = useRef<HTMLCanvasElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const playRef = useRef<{ src: AudioBufferSourceNode; t0: number; from: number } | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  const posRef = useRef(0);
  const srRef = useRef(48000);
  const doneAudio = useRef<HTMLAudioElement | null>(null);
  /** Kreeg de pagina een bestand (done) dat nog geldt? */
  const delivered = useRef(false);

  const post = useCallback(
    (msg: Record<string, unknown>, transfer: Transferable[] = []) => {
      if (target) window.parent.postMessage({ source: "ohmydaw-recorder", ...msg }, target, transfer);
    },
    [target],
  );

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage bestaat pas in de browser
      if (localStorage.getItem(MORE_KEY) === "hidden") setMore(false);
    } catch {}
    if (!canRecord()) setPhase((ph) => (ph === "bad" ? ph : "unsupported"));
  }, []);

  // Hoogte aan de pagina, zodat het iframe meegroeit.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || !target) return;
    const ro = new ResizeObserver(() => post({ type: "height", height: Math.ceil(el.getBoundingClientRect().bottom + window.scrollY) + 1 }));
    ro.observe(el);
    post({ type: "ready" });
    return () => ro.disconnect();
  }, [target, post]);

  // Een opname die er nog lag (herladen, crash, telefoon die de tab weggooide) terugzetten.
  useEffect(() => {
    if (phase !== "idle") return;
    let alive = true;
    void loadSession(scope)
      .then((r) => {
        if (!alive || !r || r.audio.length < r.session.sr * 0.1) return;
        srRef.current = r.session.sr;
        setSr(r.session.sr);
        const d = r.audio.length / r.session.sr;
        const [a, b] = r.session.trim ?? [0, d];
        // Een bewaard stuk alleen als het nog in de opname past; anders de hele opname.
        const fits = a >= 0 && b <= d + 0.001 && b - a >= 0.1;
        setEdit({ audio: r.audio, start: fits ? a : 0, end: fits ? Math.min(b, d) : d });
        setPhase("edit");
        setNote(t.restored);
        if (r.session.state === "recording") void markRecorded(scope);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // Alleen bij het openen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------ opnemen

  const flush = (final: boolean) => {
    const sec = srRef.current * FLUSH_SECONDS;
    if (!pendingN.current || (!final && pendingN.current < sec)) return;
    const out = new Float32Array(pendingN.current);
    let at = 0;
    for (const b of pending.current) {
      out.set(b, at);
      at += b.length;
    }
    pending.current = [];
    pendingN.current = 0;
    void putChunk(scope, chunkIx.current++, out).catch(() => {});
  };

  const onBlock = (b: Float32Array) => {
    blocks.current.push(b);
    pending.current.push(b);
    pendingN.current += b.length;
    frames.current += b.length;
    let pk = 0;
    for (let i = 0; i < b.length; i++) pk = Math.max(pk, Math.abs(b[i]));
    livePeaks.current.push(pk);
    if (livePeaks.current.length > 2000) livePeaks.current.splice(0, livePeaks.current.length - 2000);
    flush(false);
  };

  const record = async () => {
    if (phase === "starting") return;
    setNote(null);
    stopPlay();
    // De context in de tik zelf (iOS), op de samplerate van het apparaat.
    const ctx = ctxRef.current ?? newContext();
    ctxRef.current = ctx;
    setPhase("starting");
    blocks.current = [];
    pending.current = [];
    pendingN.current = 0;
    chunkIx.current = 0;
    frames.current = 0;
    livePeaks.current = [];
    try {
      srRef.current = ctx.sampleRate;
      setSr(ctx.sampleRate);
      await startSession(scope, ctx.sampleRate).catch(() => {});
      const cap = await startCapture(ctx, onBlock);
      capRef.current = cap;
      srRef.current = cap.sampleRate;
      setSr(cap.sampleRate);
      setElapsed(0);
      setPhase("recording");
      post({ type: "recording" });
    } catch (e) {
      setProblem(micProblem(e));
      setPhase("mic");
      void clearSession(scope).catch(() => {});
    }
  };

  const stopRecording = useCallback(async () => {
    const cap = capRef.current;
    if (!cap) return;
    capRef.current = null;
    await cap.stop();
    flush(true);
    const n = frames.current;
    const audio = new Float32Array(n);
    let at = 0;
    for (const b of blocks.current) {
      audio.set(b, at);
      at += b.length;
    }
    blocks.current = [];
    void markRecorded(scope).catch(() => {});
    if (n < srRef.current * 0.1) {
      setNote(t.tooShort);
      setPhase("idle");
      void clearSession(scope).catch(() => {});
      return;
    }
    setEdit({ audio, start: 0, end: n / srRef.current });
    setHistory([]);
    setFuture([]);
    setSel(null);
    posRef.current = 0;
    setPhase("edit");
    // flush gebruikt de laatste stand van de refs; het is geen afhankelijkheid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, t]);

  // Tijd en live golfvorm tijdens het opnemen, buiten React per beeld.
  useEffect(() => {
    if (phase !== "recording") return;
    let raf = 0;
    let shown = -1;
    const draw = () => {
      const secs = frames.current / srRef.current;
      if (Math.floor(secs) !== shown) {
        shown = Math.floor(secs);
        setElapsed(secs);
      }
      if (secs >= settings.maxSeconds) {
        setNote(t.maxReached);
        void stopRecording();
        return;
      }
      const cv = liveCv.current;
      if (cv) {
        const g = cv.getContext("2d");
        const w = cv.clientWidth * devicePixelRatio;
        const h = cv.clientHeight * devicePixelRatio;
        if (cv.width !== w) cv.width = w;
        if (cv.height !== h) cv.height = h;
        if (g) {
          g.clearRect(0, 0, w, h);
          g.fillStyle = getComputedStyle(cv).color;
          const bar = 3 * devicePixelRatio;
          const gap = 2 * devicePixelRatio;
          const cols = Math.floor(w / (bar + gap));
          const pk = livePeaks.current;
          // Elke kolom is ~4 blokken (~170 ms bij 48 kHz), van rechts (nu) naar links.
          const per = 4;
          for (let c = 0; c < cols; c++) {
            const end = pk.length - c * per;
            if (end <= 0) break;
            let v = 0;
            for (let i = Math.max(0, end - per); i < end; i++) v = Math.max(v, pk[i]);
            const db = v > 0 ? 20 * Math.log10(v) : -90;
            const hh = Math.max(bar, ((db + 60) / 60) * h);
            g.fillRect(w - (c + 1) * (bar + gap), (h - hh) / 2, bar, hh);
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [phase, settings.maxSeconds, stopRecording, t]);

  // ------------------------------------------------------------ bewerken

  const dur = edit ? edit.audio.length / sr : 0;

  const drawWave = useCallback(() => {
    const cv = waveCv.current;
    if (!cv || !edit) return;
    const w = cv.clientWidth * devicePixelRatio;
    const h = cv.clientHeight * devicePixelRatio;
    if (cv.width !== w) cv.width = w;
    if (cv.height !== h) cv.height = h;
    const g = cv.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, w, h);
    const cols = Math.max(1, Math.floor(w / devicePixelRatio));
    const pk = peaksOf(edit.audio, 0, edit.audio.length, cols);
    let mx = 0.0001;
    for (let i = 0; i < pk.length; i++) mx = Math.max(mx, Math.abs(pk[i]));
    // Zachte opnames ook zichtbaar: schalen naar de luidste piek (alleen weergave).
    const k = Math.min(1 / mx, 8) * 0.95;
    const css = getComputedStyle(cv);
    const on = css.color;
    const off = css.getPropertyValue("--wave-off").trim() || "#bbb";
    const cw = w / cols;
    for (let c = 0; c < cols; c++) {
      const s = (c / cols) * dur;
      g.fillStyle = s >= edit.start && s < edit.end ? on : off;
      const lo = pk[c * 2] * k;
      const hi = pk[c * 2 + 1] * k;
      const y1 = h / 2 - hi * (h / 2);
      const y2 = h / 2 - lo * (h / 2);
      g.fillRect(c * cw, y1, Math.max(1, cw - 0.5), Math.max(devicePixelRatio, y2 - y1));
    }
  }, [edit, dur]);

  useEffect(() => {
    if (phase !== "edit") return;
    drawWave();
    const cv = waveCv.current;
    if (!cv) return;
    const ro = new ResizeObserver(() => drawWave());
    ro.observe(cv);
    return () => ro.disconnect();
  }, [phase, drawWave]);

  const showHead = (s: number) => {
    posRef.current = s;
    if (headRef.current && dur) headRef.current.style.left = `${(s / dur) * 100}%`;
  };

  // De kop na elke wijziging weer op zijn plek (de lengte kan veranderd zijn).
  useEffect(() => {
    if (phase === "edit") showHead(Math.min(posRef.current, dur));
  });

  // Bijsnijden bewaren (na een korte rust, niet bij elke beweging van de greep), zodat herladen het teruggeeft.
  const trimStart = edit?.start;
  const trimEnd = edit?.end;
  useEffect(() => {
    if (phase !== "edit" || trimStart == null || trimEnd == null) return;
    const id = setTimeout(() => void saveTrim(scope, [trimStart, trimEnd]).catch(() => {}), 400);
    return () => clearTimeout(id);
  }, [phase, scope, trimStart, trimEnd]);

  function stopPlay() {
    const pl = playRef.current;
    if (!pl) return;
    playRef.current = null;
    try {
      pl.src.onended = null;
      pl.src.stop();
    } catch {}
    setPlaying(false);
  }

  const play = () => {
    if (!edit) return;
    if (playRef.current) {
      stopPlay();
      return;
    }
    const ctx = ctxRef.current ?? newContext();
    ctxRef.current = ctx;
    let from = posRef.current;
    if (from < edit.start || from >= edit.end - 0.05) from = edit.start;
    const data = trimFade(edit.audio, sr, edit.start, edit.end, FADES[fade]);
    const buf = ctx.createBuffer(1, Math.max(1, data.length), sr);
    buf.getChannelData(0).set(data);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0, from - edit.start);
    playRef.current = { src, t0: ctx.currentTime, from };
    src.onended = () => {
      if (playRef.current?.src === src) {
        playRef.current = null;
        setPlaying(false);
        showHead(edit.start);
      }
    };
    setPlaying(true);
  };

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const pl = playRef.current;
      const ctx = ctxRef.current;
      if (pl && ctx) showHead(pl.from + (ctx.currentTime - pl.t0));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });

  const commit = (next: Edit, persist: boolean) => {
    if (!edit) return;
    setHistory((h) => [...h.slice(-30), edit]);
    setFuture([]);
    setEdit(next);
    if (persist) void saveWhole(scope, sr, next.audio, [next.start, next.end]).catch(() => {});
  };

  const undo = () => {
    if (!edit || !history.length) return;
    stopPlay();
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [edit, ...f]);
    setEdit(prev);
    setSel(null);
    if (prev.audio !== edit.audio) void saveWhole(scope, sr, prev.audio, [prev.start, prev.end]).catch(() => {});
  };
  const redo = () => {
    if (!edit || !future.length) return;
    stopPlay();
    const nx = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, edit]);
    setEdit(nx);
    setSel(null);
    if (nx.audio !== edit.audio) void saveWhole(scope, sr, nx.audio, [nx.start, nx.end]).catch(() => {});
  };

  const cut = () => {
    if (!edit || !sel) return;
    stopPlay();
    const [a, b] = sel;
    // Wat overblijft moet een stuk zijn: knippen dat het hele bijgesneden stuk weghaalt doet niets.
    if (!canCut(edit, sel)) return;
    const len = b - a;
    const audio = cutRange(edit.audio, sr, a, b);
    const shift = (s: number) => (s >= b ? s - len : s > a ? a : s);
    const nd = audio.length / sr;
    commit({ audio, start: Math.min(shift(edit.start), nd), end: Math.min(shift(edit.end), nd) }, true);
    setSel(null);
    showHead(a);
  };

  // Slepen in de golfvorm: de randen (grepen) snijden bij, ergens anders slepen kiest een stuk, tikken zet de kop.
  const drag = useRef<{ kind: "start" | "end" | "sel"; x0: number; s0: number; moved: boolean; before: Edit } | null>(null);
  const secAt = (clientX: number) => {
    const r = waveCv.current?.parentElement?.getBoundingClientRect();
    if (!r || !dur) return 0;
    return Math.max(0, Math.min(dur, ((clientX - r.left) / r.width) * dur));
  };
  const onDown = (e: React.PointerEvent, kind: "start" | "end" | "sel") => {
    if (!edit) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { kind, x0: e.clientX, s0: secAt(e.clientX), moved: false, before: edit };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !edit) return;
    if (Math.abs(e.clientX - d.x0) > 4) d.moved = true;
    if (!d.moved) return;
    const s = secAt(e.clientX);
    if (d.kind === "start") setEdit({ ...edit, start: Math.min(s, edit.end - 0.1) });
    else if (d.kind === "end") setEdit({ ...edit, end: Math.max(s, edit.start + 0.1) });
    else setSel([Math.min(d.s0, s), Math.max(d.s0, s)]);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !edit) return;
    if (d.kind === "sel" && !d.moved) {
      setSel(null);
      const was = !!playRef.current;
      stopPlay();
      showHead(d.s0);
      if (was) play();
      return;
    }
    if ((d.kind === "start" || d.kind === "end") && d.moved) {
      setHistory((h) => [...h.slice(-30), d.before]);
      setFuture([]);
    }
    if (d.kind === "sel" && sel && sel[1] - sel[0] < 0.02) setSel(null);
  };

  // ------------------------------------------------------------ klaar

  const finish = async () => {
    if (!edit) return;
    stopPlay();
    setPhase("working");
    let w: Worker | null = null;
    try {
      w = new Worker(new URL("../../lib/embedEncode.worker.ts", import.meta.url));
      const wk = w;
      const audio = edit.audio.slice();
      const r = await new Promise<FinishResult>((res, rej) => {
        wk.onmessage = (e) => (e.data.ok ? res(e.data.r) : rej(new Error(e.data.error)));
        wk.onerror = (e) => rej(new Error(e.message));
        wk.postMessage({ audio, sr, start: edit.start, end: edit.end, fade: FADES[fade], settings }, [audio.buffer]);
      });
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
      const name = `${settings.lang === "nl" ? "opname" : "recording"}-${stamp}.${r.ext}`;
      const info = {
        name,
        type: r.mime,
        duration: Math.round(r.duration * 1000) / 1000,
        lufs: r.lufs == null ? null : Math.round(r.lufs * 10) / 10,
        peak: Math.round(r.peak * 10) / 10,
        sampleRate: r.sampleRate,
        format: settings.format,
        bitrate: settings.format === "mp3" ? settings.bitrate : null,
        channels: 1,
      };
      const buf = r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength) as ArrayBuffer;
      // Eerst een eigen kopie (Blob kopieert), dan gaat de buffer naar de pagina.
      stopDone();
      if (result) URL.revokeObjectURL(result.url);
      setResult({ url: URL.createObjectURL(new Blob([buf], { type: r.mime })), name });
      if (target) {
        post({ type: "done", data: buf, info }, [buf]);
        delivered.current = true;
      }
      // De sessie blijft: terug naar Bewerken of herladen geeft de opname terug. Nieuwe opname wist hem.
      setPhase("done");
    } catch {
      setNote(t.failed);
      setPhase("edit");
    } finally {
      w?.terminate();
    }
  };

  function stopDone() {
    const a = doneAudio.current;
    if (a) {
      a.pause();
      a.onended = null;
    }
    doneAudio.current = null;
    setHearing(false);
  }

  /** Het bestand van Klaar terugluisteren: precies wat de pagina kreeg. */
  const hearDone = () => {
    if (doneAudio.current) return stopDone();
    if (!result) return;
    const a = new Audio(result.url);
    doneAudio.current = a;
    a.onended = () => stopDone();
    setHearing(true);
    a.play().catch(() => stopDone());
  };

  const backToEdit = () => {
    stopDone();
    setPhase("edit");
  };

  /** Alles leeg voor een nieuwe opname. `fromPage`: de pagina vroeg het zelf, dan geen bericht terug. */
  const reset = async (fromPage = false) => {
    stopPlay();
    stopDone();
    // De pagina laat zijn bestand los (onReset); ook als er nog niets af was, zodat hij weet dat er
    // opnieuw begonnen wordt.
    if (!fromPage) post({ type: "reset", delivered: delivered.current });
    delivered.current = false;
    if (capRef.current) {
      const c = capRef.current;
      capRef.current = null;
      await c.stop().catch(() => {});
    }
    await clearSession(scope).catch(() => {});
    setEdit(null);
    setHistory([]);
    setFuture([]);
    setSel(null);
    setNote(null);
    setAsking(false);
    if (result) URL.revokeObjectURL(result.url);
    setResult(null);
    setPhase("idle");
  };

  // Berichten van de pagina: alleen van de ouder en van zijn oorsprong.
  useEffect(() => {
    if (!target) return;
    const on = (e: MessageEvent) => {
      if (e.source !== window.parent || e.origin !== target) return;
      const d = e.data as { source?: string; type?: string };
      if (d?.source !== "ohmydaw-host") return;
      if (d.type === "reset") void reset(true);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  });

  const again = async () => {
    setAsking(false);
    await reset();
    void record();
  };

  // Spatie speelt af in de bewerkstand; Esc sluit de vraag.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (asking) {
        // De vraag ligt over de kaart: alleen Esc, niets erachter.
        if (e.key === "Escape") setAsking(false);
      } else if (phase === "edit" && e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        play();
      } else if (phase === "edit" && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  const hideMore = () => {
    setMore(false);
    try {
      localStorage.setItem(MORE_KEY, "hidden");
    } catch {}
  };

  const style = { "--acc": settings.accent, "--acc-ink": inkOn(settings.accent) } as React.CSSProperties;
  const kind = typeof navigator === "undefined" ? "other" : browserKind(navigator.userAgent);

  return (
    <div className="omde" ref={rootRef} style={style} data-phase={phase}>
      {phase === "bad" && <p className="omde-msg">{t.badPartner}</p>}

      {phase === "unsupported" && (
        <div className="omde-problem">
          <h2>{t.unsupportedTitle}</h2>
          <p>{t.unsupportedText}</p>
        </div>
      )}

      {phase === "mic" && (
        <div className="omde-problem" data-problem={problem}>
          <MicIcon />
          <h2>{problem === "nomic" ? t.noMicTitle : problem === "unsupported" ? t.unsupportedTitle : problem === "failed" ? t.failed : t.micTitle}</h2>
          {problem === "denied" && (
            <>
              <p>{t.micText}</p>
              <ol>
                {t.micSteps[kind].map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </>
          )}
          {problem === "nomic" && <p>{t.noMicText}</p>}
          <button className="omde-btn primary" onClick={() => void record()}>
            {t.micRetry}
          </button>
        </div>
      )}

      {(phase === "idle" || phase === "starting" || phase === "recording") && (
        <div className="omde-rec">
          <div className="omde-time" aria-live="polite">
            {fmt(phase === "recording" ? elapsed : 0)}
            {phase === "recording" && <span className="omde-max"> / {fmt(settings.maxSeconds)}</span>}
          </div>
          <canvas ref={liveCv} className="omde-live" aria-hidden />
          <button
            className={`omde-big ${phase === "recording" ? "on" : ""}`}
            onClick={() => (phase === "recording" ? void stopRecording() : void record())}
            aria-label={phase === "recording" ? t.stop : t.record}
            disabled={phase === "starting"}
          >
            <span className="omde-big-dot" />
          </button>
          <div className="omde-hint">{phase === "recording" ? t.recording : t.tapToRecord}</div>
        </div>
      )}

      {(phase === "edit" || phase === "working") && edit && (
        <div className="omde-edit">
          <div className="omde-time">
            {fmt(Math.max(0, edit.end - edit.start))}
            {sel && <span className="omde-max"> · {(sel[1] - sel[0]).toFixed(1).replace(".", settings.lang === "nl" ? "," : ".")} s</span>}
          </div>
          <div className="omde-wave" onPointerDown={(e) => onDown(e, "sel")} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <canvas ref={waveCv} />
            {sel && <div className="omde-sel" style={{ left: `${(sel[0] / dur) * 100}%`, width: `${((sel[1] - sel[0]) / dur) * 100}%` }} />}
            <div className="omde-head" ref={headRef} />
            <div className="omde-grip start" style={{ left: `${(edit.start / dur) * 100}%` }} onPointerDown={(e) => onDown(e, "start")} onPointerMove={onMove} onPointerUp={onUp} aria-label="start" />
            <div className="omde-grip end" style={{ left: `${(edit.end / dur) * 100}%` }} onPointerDown={(e) => onDown(e, "end")} onPointerMove={onMove} onPointerUp={onUp} aria-label="end" />
          </div>
          <div className="omde-tools">
            <button className="omde-icon" onClick={play} aria-label={playing ? t.pause : t.play} title={playing ? t.pause : t.play}>
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <button className="omde-btn" onClick={cut} disabled={!sel || !canCut(edit, sel)} title={t.cut}>
              <ScissorsIcon /> {t.cut}
            </button>
            <button className="omde-icon" onClick={undo} disabled={!history.length} aria-label={t.undo} title={t.undo}>
              <UndoIcon />
            </button>
            <div className="omde-seg" role="group" aria-label={t.fade}>
              <span className="omde-seg-l">{t.fade}</span>
              {(["off", "short", "long"] as FadeKind[]).map((k) => (
                <button key={k} className={fade === k ? "on" : ""} onClick={() => setFade(k)} aria-pressed={fade === k}>
                  {k === "off" ? t.fadeOff : k === "short" ? t.fadeShort : t.fadeLong}
                </button>
              ))}
            </div>
          </div>
          <div className="omde-actions">
            <button className="omde-btn" onClick={() => setAsking(true)} disabled={phase === "working"}>
              <MicIcon small /> {t.again}
            </button>
            <button className="omde-btn primary" onClick={() => void finish()} disabled={phase === "working"}>
              {phase === "working" ? t.working : t.done}
            </button>
          </div>
        </div>
      )}

      {phase === "done" && (
        <div className="omde-sent">
          <CheckIcon />
          <div className="omde-hint">{t.finished}</div>
          <div className="omde-actions">
            {result && (
              <button className="omde-icon" onClick={hearDone} aria-label={hearing ? t.pause : t.play} title={hearing ? t.pause : t.play}>
                {hearing ? <PauseIcon /> : <PlayIcon />}
              </button>
            )}
            <button className="omde-btn" onClick={backToEdit}>
              {t.editAgain}
            </button>
            <button className="omde-btn" onClick={() => void reset()}>
              <MicIcon small /> {t.newOne}
            </button>
          </div>
          {result && !target && (
            <a className="omde-btn" href={result.url} download={result.name}>
              {result.name}
            </a>
          )}
        </div>
      )}

      {note && <p className="omde-note">{note}</p>}

      {asking && (
        <div className="omde-ask" role="dialog" aria-modal="true">
          <div className="omde-ask-box">
            <h3>{t.againTitle}</h3>
            <p>{t.againText}</p>
            <div className="omde-actions">
              <button className="omde-btn" onClick={() => setAsking(false)} autoFocus>
                {t.cancel}
              </button>
              <button className="omde-btn danger" onClick={() => void again()}>
                {t.againYes}
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="omde-foot">
        {more && (
          <span className="omde-more">
            {t.more}{" "}
            <a href={`${SITE_URL}/#download`} target="_blank" rel="noopener">
              {t.moreLink}
            </a>
            <button onClick={hideMore} aria-label={t.hide} title={t.hide}>
              ×
            </button>
          </span>
        )}
        <a className="omde-made" href={SITE_URL} target="_blank" rel="noopener">
          {t.madeWith}
        </a>
      </footer>
    </div>
  );
}

/** Een knip mag alleen als er van het bijgesneden stuk minstens 0,1 s overblijft. */
function canCut(edit: Edit, sel: [number, number]): boolean {
  const kept = edit.end - edit.start - Math.max(0, Math.min(sel[1], edit.end) - Math.max(sel[0], edit.start));
  return kept >= 0.1;
}

function MicIcon({ small }: { small?: boolean }) {
  const s = small ? 16 : 40;
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
function PlayIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <path d="M7 4.5v15l13-7.5z" fill="currentColor" />
    </svg>
  );
}
function PauseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
      <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
    </svg>
  );
}
function UndoIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </svg>
  );
}
function ScissorsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M8.1 8.1 20 20M8.1 15.9 20 4" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5 10 17 19 7" />
    </svg>
  );
}
