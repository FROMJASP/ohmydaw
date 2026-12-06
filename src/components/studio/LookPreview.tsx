"use client";

// Kleine getekende stukjes studio voor Customize (Jasper, 6-12-2026: "je kan helemaal niet zien wat je precies
// veranderd"). Eén tekening (`MiniStudio`): spoorkoppen links, twee banen met regions, raster, selectie en playhead,
// in de kleuren van een thema en met een Look. Een thema-kaart toont hem heel; een keuze onder Look toont het stuk
// waar die keuze over gaat (viewBox), met precies die ene waarde anders. Geen vaste kleuren: alles komt uit het thema.

import { resolved, slotColor, mix, type Theme, type TokenName } from "@/lib/themeClean";
import { cleanLook, type Look, type MixSection, type TrackButton } from "@/lib/look";

export interface Palette {
  win: string; panel: string; head: string; lanes: string; line: string; ink: string; ink2: string; ink3: string;
  hl: string; sel: string; play: string; bar: string; beat: string; btn: string; dark: string; light: string;
  tracks: [string, string, string];
}

const ROLE_FROM: Partial<Record<TokenName, string>> = { playhead: "bg100", selRange: "blue74", header: "bg22", button: "bg30", lanes: "bg15", gridBar: "bg30", gridBeat: "bg20" };

/** De kleuren die de tekening nodig heeft, uit een thema (rollen zonder eigen waarde volgen hun familie). */
export function paletteOf(t: Theme, accent?: string): Palette {
  const tk = resolved(t);
  const role = (k: TokenName) => (tk as Record<string, string | undefined>)[k] ?? slotColor(ROLE_FROM[k]!, tk);
  return {
    win: tk.window, panel: tk.panel, head: role("header"), lanes: role("lanes"), line: tk.line, ink: tk.ink, ink2: tk.ink2, ink3: tk.ink3,
    hl: accent ?? tk.hl, sel: role("selRange"), play: role("playhead"), bar: role("gridBar"), beat: role("gridBeat"), btn: role("button"),
    dark: tk.shadow, light: tk.white, tracks: [tk.blue, tk.green, tk.purple],
  };
}

/** Welk stuk van de tekening een keuze laat zien. */
export type Focus = "all" | "head" | "lanes" | "clip";
const BOX: Record<Focus, string> = { all: "0 0 160 90", head: "0 11 74 42", lanes: "40 10 120 68", clip: "45 11 56 32" };

/** Een golfvorm als punten (vast, zodat elke tekening hetzelfde laat zien). */
function wave(x: number, y: number, w: number, h: number): string {
  const top: string[] = [], bot: string[] = [];
  const n = Math.max(6, Math.round(w / 2));
  for (let i = 0; i <= n; i++) {
    const a = (Math.abs(Math.sin(i * 1.7) * 0.6 + Math.sin(i * 0.37) * 0.4) * 0.85 + 0.1) * (h / 2);
    const px = x + (i / n) * w;
    top.push(`${px.toFixed(1)},${(y + h / 2 - a).toFixed(1)}`);
    bot.unshift(`${px.toFixed(1)},${(y + h / 2 + a).toFixed(1)}`);
  }
  return [...top, ...bot].join(" ");
}

function Region({ x, y, w, h, c, p, look, name }: { x: number; y: number; w: number; h: number; c: string; p: Palette; look: Look; name: string }) {
  const r = look.corners === "square" ? 0 : look.corners === "round" ? 3.2 : 1.4;
  const kind = look.clips;
  const body = kind === "fill" ? mix(c, p.lanes, 0.45) : kind === "solid" || kind === "bright" ? c : kind === "pastel" ? mix(c, p.light, 0.55) : kind === "bar" ? mix(p.lanes, p.dark, 0.35) : mix(p.lanes, c, 0.12);
  const waveC = kind === "fill" ? mix(p.dark, c, 0.15) : kind === "solid" ? mix(c, p.dark, 0.55) : kind === "bright" ? mix(c, p.light, 0.7) : kind === "pastel" ? mix(c, p.dark, 0.45) : c;
  const title = look.title !== "auto" ? look.title : kind === "pastel" ? "label" : kind === "outline" || kind === "bright" ? "text" : "bar";
  const tb = title === "bar" ? 6 : 0;
  const wy = y + tb + 1.5, wh = h - tb - 3;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={r} fill={body} stroke={kind === "outline" ? c : "none"} strokeWidth={kind === "outline" ? 1 : 0} />
      {title === "bar" && <path d={`M${x} ${y + tb}V${y + r}a${r} ${r} 0 0 1 ${r} ${-r}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}V${y + tb}z`} fill={kind === "bar" || kind === "fill" || kind === "outline" ? c : mix(c, p.dark, 0.25)} />}
      {look.wave === "outline"
        ? <polygon points={wave(x + 2, wy, w - 4, wh)} fill={waveC} fillOpacity={0.3} stroke={waveC} strokeWidth={0.6} />
        : <polygon points={wave(x + 2, wy, w - 4, wh)} fill={waveC} />}
      {title === "label" && <rect x={x + 1.5} y={y + 1.5} width={Math.min(w - 3, name.length * 2.6 + 3)} height={5} rx={0.6} fill={mix(p.dark, c, 0.2)} />}
      <text x={x + 2.5} y={y + 5.2} fontSize={4.4} fontWeight={600} fill={title === "bar" ? (kind === "bar" || kind === "fill" || kind === "outline" ? p.dark : p.light) : title === "label" ? p.light : kind === "outline" ? c : p.dark}>{name}</text>
    </g>
  );
}

/** Een klein stukje studio. `look` mag deels zijn: de rest is de standaard. */
const BTN_LETTER: Record<TrackButton, string> = { rec: "R", monitor: "I", solo: "S", mute: "M", phase: "Ø" };
const SHOWN_DEFAULT: Partial<Record<TrackButton, boolean>> = { rec: true, monitor: true, solo: true, mute: true };

export function MiniStudio({ p, look: l, focus = "all", className, title, parts = SHOWN_DEFAULT }: { p: Palette; look: Partial<Look>; focus?: Focus; className?: string; title?: string; parts?: Partial<Record<string, boolean>> }) {
  const look = cleanLook(l);
  const rowH = look.density === "compact" ? 28 : look.density === "roomy" ? 38 : 33;
  const rows = [12, 12 + rowH + 2, 12 + 2 * (rowH + 2)];
  const hw = 40;
  const btnR = look.buttons === "pill" ? 3 : look.buttons === "round" ? 2.6 : 0.8;
  const inset = look.inset === "gap" ? 2.5 : 0;
  return (
    <svg className={className} viewBox={BOX[focus]} preserveAspectRatio="xMidYMid slice" aria-hidden={title ? undefined : true} role={title ? "img" : undefined}>
      {title && <title>{title}</title>}
      <rect x={0} y={0} width={160} height={90} fill={p.panel} />
      <rect x={0} y={0} width={160} height={10} fill={p.win} />
      <rect x={60} y={3} width={8} height={4} rx={1} fill={p.btn} />
      <rect x={70} y={3} width={8} height={4} rx={1} fill={p.hl} />
      <rect x={hw} y={10} width={120} height={80} fill={p.lanes} />
      {look.grid === "tiles" && [0, 2, 4].map((i) => <rect key={i} x={hw + 8 + i * 28} y={10} width={28} height={80} fill={mix(p.lanes, p.dark, 0.14)} />)}
      {[0, 1, 2, 3, 4].map((i) => <line key={i} x1={hw + 8 + i * 28} x2={hw + 8 + i * 28} y1={10} y2={90} stroke={p.bar} strokeWidth={0.6} />)}
      {[0, 1, 2, 3].map((i) => <line key={`b${i}`} x1={hw + 22 + i * 28} x2={hw + 22 + i * 28} y1={10} y2={90} stroke={p.beat} strokeWidth={0.4} />)}
      <rect x={hw + 64} y={10} width={30} height={80} fill={look.selection === "strong" ? mix(p.sel, p.light, 0.3) : p.sel} fillOpacity={look.selection === "strong" ? 0.38 : 0.16} />
      {rows.map((y, i) => {
        const c = p.tracks[i];
        const headBg = look.names === "header" ? mix(p.head, c, 0.32) : p.head;
        const sw = look.strip === "wide" ? 5 : look.strip === "number" ? 8 : 2;
        const nx = sw + 3;
        return (
          <g key={i}>
            <rect x={0} y={y} width={hw} height={rowH} fill={headBg} />
            <rect x={0} y={y} width={sw} height={rowH} fill={c} />
            {look.strip === "number" && <text x={4} y={y + 6} fontSize={4.6} fontWeight={700} textAnchor="middle" fill={p.dark}>{i + 1}</text>}
            <rect x={nx} y={y + 2.5} width={hw - nx - 2} height={6} rx={0.8} fill={look.names === "color" ? c : mix(headBg, p.dark, 0.25)} />
            <text x={nx + 1.5} y={y + 7} fontSize={4.4} fontWeight={600} fill={look.names === "color" ? p.dark : p.ink}>{["Gtr", "Bass", "Vox"][i]}</text>
            {look.btnOrder.filter((b) => parts[b]).map((b, j) => (
              <g key={b} data-btn={b}>
                <rect x={nx + j * 6.4} y={y + 11} width={look.buttons === "round" ? 5 : 5.6} height={5} rx={btnR} fill={b === "rec" ? mix(p.btn, p.tracks[0], 0) : p.btn} />
                <text x={nx + j * 6.4 + (look.buttons === "round" ? 2.5 : 2.8)} y={y + 14.8} fontSize={3.4} fontWeight={700} textAnchor="middle" fill={p.ink}>{BTN_LETTER[b]}</text>
              </g>
            ))}
            <rect x={nx} y={y + rowH - 5} width={hw - nx - 3} height={1.6} rx={0.8} fill={mix(p.btn, p.dark, 0.3)} />
            <rect x={nx + (hw - nx - 3) * 0.6} y={y + rowH - 6.2} width={3} height={4} rx={0.6} fill={p.ink2} />
            <line x1={0} x2={160} y1={y + rowH + 1} y2={y + rowH + 1} stroke={p.line} strokeWidth={0.6} />
            {i < 2 && <Region x={hw + 8 + (i ? 14 : 0)} y={y + inset} w={i ? 62 : 46} h={rowH - 2 * inset} c={c} p={p} look={look} name={i ? "Bass 2" : "Gtr 1"} />}
            {i === 0 && <Region x={hw + 58} y={y + inset} w={44} h={rowH - 2 * inset} c={c} p={p} look={look} name="Gtr 2" />}
          </g>
        );
      })}
      <line x1={hw} x2={hw} y1={10} y2={90} stroke={p.line} strokeWidth={0.8} />
      <line x1={hw + 100} x2={hw + 100} y1={10} y2={90} stroke={p.play} strokeWidth={look.playhead === "thick" ? 2 : 0.8} />
      {look.playhead === "head" && <path d={`M${hw + 96} 10h8l-4 5z`} fill={p.play} />}
    </svg>
  );
}

/** De aanslag in de piano roll: lichtheid of een balkje in de noot. */
export function MiniVelocity({ p, mode }: { p: Palette; mode: Look["velocity"] }) {
  const notes = [[6, 14, 0.9], [26, 22, 0.45], [44, 10, 0.7], [62, 26, 0.25], [84, 18, 0.95]] as const;
  const c = p.tracks[0];
  return (
    <svg viewBox="0 0 110 40" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width={110} height={40} fill={p.lanes} />
      {[8, 16, 24, 32].map((y) => <line key={y} x1={0} x2={110} y1={y} y2={y} stroke={p.beat} strokeWidth={0.4} />)}
      {notes.map(([x, y, v], i) => (
        <g key={i}>
          <rect x={x} y={y} width={18} height={6} rx={1} fill={mode === "shade" ? mix(p.lanes, c, 0.25 + v * 0.75) : mix(p.lanes, c, 0.55)} />
          {mode === "bar" && <rect x={x + 1} y={y + 2} width={16 * v} height={2} fill={p.light} />}
        </g>
      ))}
    </svg>
  );
}

/** Meeschuiven: per pagina (de playhead loopt naar de rand, dan springt het beeld) of gecentreerd. */
export function MiniScroll({ p, mode }: { p: Palette; mode: Look["scroll"] }) {
  return (
    <svg viewBox="0 0 110 40" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width={110} height={40} fill={p.lanes} />
      {[0, 1, 2, 3, 4].map((i) => <line key={i} x1={6 + i * 24 + (mode === "center" ? 8 : 0)} x2={6 + i * 24 + (mode === "center" ? 8 : 0)} y1={0} y2={40} stroke={p.bar} strokeWidth={0.6} />)}
      <rect x={12} y={12} width={40} height={16} rx={1.5} fill={mix(p.tracks[1], p.lanes, 0.4)} />
      <rect x={60} y={12} width={34} height={16} rx={1.5} fill={mix(p.tracks[0], p.lanes, 0.4)} />
      {mode === "page"
        ? <><line x1={100} x2={100} y1={0} y2={40} stroke={p.play} strokeWidth={1} /><path d="M78 36h18M92 33l4 3-4 3" stroke={p.ink2} strokeWidth={1} fill="none" /></>
        : <><line x1={55} x2={55} y1={0} y2={40} stroke={p.play} strokeWidth={1} /><path d="M44 36H26M30 33l-4 3 4 3" stroke={p.ink2} strokeWidth={1} fill="none" /></>}
    </svg>
  );
}

/** Een mixer van vier stroken en de master: breedte, volgorde van de vakken en verborgen vakken zoals gekozen. */
export function MiniMixer({ p, look: l, className }: { p: Palette; look: Partial<Look>; className?: string }) {
  const look = cleanLook(l);
  const w = look.mixWidth === "narrow" ? 22 : look.mixWidth === "wide" ? 36 : 28;
  const H: Record<MixSection, number> = { ins: 16, snd: 10, io: 7, pn: 8, bt: 8, fd: 0 };
  const shown = look.mixOrder.filter((k) => !look.mixHide.includes(k));
  const fixed = shown.reduce((a, k) => a + H[k], 0);
  const fdH = Math.max(16, 90 - 4 - 7 - fixed);
  const btnR = look.buttons === "pill" ? 2 : look.buttons === "round" ? 1.8 : 0.6;
  const strip = (x: number, c: string, name: string, master = false) => {
    let y = 2;
    const sw = master ? w + 4 : w;
    const out: React.ReactNode[] = [];
    for (const k of shown) {
      const h = k === "fd" ? fdH : H[k];
      const g = (
        <g key={k} data-sec={k}>
          {k === "ins" && [0, 1, 2].map((i) => <rect key={i} x={x + 2} y={y + 1 + i * 5} width={sw - 4} height={4} rx={0.6} fill={i < 2 ? mix(p.btn, p.tracks[1], 0.25) : mix(p.btn, p.dark, 0.3)} />)}
          {k === "snd" && [0, 1].map((i) => <rect key={i} x={x + 2} y={y + 1 + i * 4.5} width={sw - 4} height={3.6} rx={0.6} fill={mix(p.btn, p.tracks[2], i ? 0 : 0.3)} />)}
          {k === "io" && <rect x={x + 2} y={y + 1} width={sw - 4} height={5} rx={0.6} fill={mix(p.panel, p.dark, 0.3)} />}
          {k === "pn" && <circle cx={x + sw / 2} cy={y + h / 2} r={3} fill={p.btn} stroke={p.ink2} strokeWidth={0.5} />}
          {k === "bt" && look.btnOrder.filter((b) => b === "solo" || b === "mute" || (!master && b === "rec")).map((b, i, a) => {
            const bw = Math.min(6, (sw - 4) / a.length - 1);
            return <rect key={b} x={x + 2 + i * (bw + 1)} y={y + 1.5} width={bw} height={5} rx={btnR} fill={b === "rec" ? mix(p.btn, p.dark, 0.1) : p.btn} />;
          })}
          {k === "fd" && <>
            <rect x={x + sw / 2 - 0.8} y={y + 2} width={1.6} height={h - 4} fill={mix(p.panel, p.dark, 0.5)} />
            <rect x={x + sw / 2 + 2.5} y={y + 2 + (h - 4) * 0.35} width={1.6} height={(h - 4) * 0.65} fill={p.tracks[1]} />
            <rect x={x + sw / 2 - 3.5} y={y + (h - 4) * 0.3} width={7} height={4} rx={0.6} fill={p.ink2} />
          </>}
          <line x1={x} x2={x + sw} y1={y + h} y2={y + h} stroke={p.line} strokeWidth={0.4} />
        </g>
      );
      out.push(g);
      y += h;
    }
    const plate = look.names === "plain" ? mix(p.panel, p.dark, 0.3) : c;
    return (
      <g key={name}>
        <rect x={x} y={0} width={sw} height={90} fill={master ? p.win : p.head} stroke={p.line} strokeWidth={0.4} />
        {out}
        <rect x={x + 1} y={83} width={sw - 2} height={6} rx={0.6} fill={plate} />
        {look.names === "plain" && <rect x={x + 1} y={83} width={sw - 2} height={1} fill={c} />}
        <text x={x + sw / 2} y={87.6} fontSize={3.6} fontWeight={600} textAnchor="middle" fill={look.names === "plain" ? p.ink : p.dark}>{name}</text>
      </g>
    );
  };
  const names = ["Gtr", "Bass", "Vox", "Keys"];
  const x0 = 4;
  return (
    <svg className={className} viewBox="0 0 160 90" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <rect width={160} height={90} fill={p.panel} />
      {names.map((n, i) => strip(x0 + i * (w + 1), p.tracks[i % 3], n))}
      {strip(160 - w - 8, p.ink2, "Master", true)}
    </svg>
  );
}
