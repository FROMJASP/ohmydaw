"use client";

// Thema's en uiterlijk (docs/themes.md): kiezen, een eigen thema maken met live voorbeeld,
// exporteren en importeren, en het uiterlijk (clips, aanslag, dichtheid, knoppen).
// `ThemeSection` is het onderdeel zelf (voor het Customize-venster); `ThemeWindow` zet het in
// een los, te slepen venster zolang dat venster er nog niet is.

import { useEffect, useMemo, useRef, useState } from "react";
import { TH } from "@/i18n/themes";
import { BASE, ROLES, TOKENS, cleanColor, readabilityFixes, resolved, slotColor, type Theme, type TokenName } from "@/lib/themeClean";
import { BUILT_IN_THEMES, type BuiltInTheme } from "@/lib/themes";
import { activeThemeId, deleteTheme, newThemeId, previewTheme, saveTheme, setActiveTheme, themeFile, themeFromFile, useThemes } from "@/lib/theme";
import { BUTTON_SHAPES, CLIP_LOOKS, CORNERS, DEFAULT_LOOK, DENSITIES, GRIDS, INSETS, NAMES, PLAYHEADS, SCROLLS, SELECTIONS, STRIPS, TITLES, VELOCITY_LOOKS, WAVES, cleanLook, type Look } from "@/lib/look";
import { layoutNow, setLayout } from "@/lib/layout";
import { useLayout } from "./LayoutUI";
import { askConfirm, askText } from "./Dialog";

const GROUPS: { id: keyof typeof TH.groups; tokens: TokenName[] }[] = [
  { id: "surfaces", tokens: ["timeline", "panel", "window", "raised", "well", "deep", "shade", "bright", "white"] },
  { id: "text", tokens: ["ink", "ink2", "ink3", "inkDim", "inkOn", "inkHi", "inkDeep"] },
  { id: "lines", tokens: ["line", "line2", "lineHi", "lineDeep", "lineBright"] },
  { id: "accent", tokens: ["hl", "hlInk", "accHi", "accLo", "accInk", "sel", "selbg", "seltrk", "accText"] },
  { id: "controls", tokens: ["rec", "solo", "mute", "input", "button"] },
  { id: "meters", tokens: ["meterLo", "meterMid", "meterHi", "cap"] },
  { id: "timeline", tokens: ["lanes", "playhead", "cursor", "selRange", "gridBar", "gridBeat", "header"] },
  { id: "colors", tokens: ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink", "overlay", "shadow"] },
];
const ROLE_SET = new Set<string>(ROLES);
/** Het uiterlijk (clips, aanslag, dichtheid, knoppen), stap 3 van docs/themes.md. */
const LOOK_READY = true;

/** Wat een rol zonder eigen waarde laat zien (de kleur die hij nu van zijn familie krijgt). */
function roleShown(t: Theme, k: TokenName): string {
  const tk = resolved(t);
  const v = tk[k as keyof typeof tk];
  if (v) return v;
  const from: Partial<Record<TokenName, string>> = { rec: "red57", solo: "yellow61", mute: "orange65", input: "green57", meterLo: "green57", meterMid: "yellow61", meterHi: "red62", playhead: "bg100", cursor: "blue80", selRange: "blue74", header: "bg22", button: "bg30", lanes: "bg15", cap: "bg89", gridBar: "bg30", gridBeat: "bg20" };
  return from[k] ? slotColor(from[k]!, tk) : tk.ink3;
}

/** Vijf vakjes die het thema samenvatten: tijdlijn, paneel, tekst, accent, opnemen. */
function Swatch({ t }: { t: Theme }) {
  const k = resolved(t);
  return (
    <span className="thm-sw" aria-hidden>
      {[k.timeline, k.panel, k.window, k.ink, k.hl, roleShown(t, "rec"), roleShown(t, "solo")].map((c, i) => (
        <i key={i} style={{ background: c }} />
      ))}
    </span>
  );
}

export function ThemeSection() {
  const { own } = useThemes();
  const layout = useLayout();
  const active = layout.theme ?? activeThemeId();
  const look = cleanLook(layout.look);
  const [editing, setEditing] = useState<Theme | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Wat je bewerkt is meteen te zien; bewaard wordt het na een korte pauze (en dan ook op het account).
  useEffect(() => () => previewTheme(null), []);
  const change = (next: Theme) => {
    setEditing(next);
    previewTheme(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveTheme(next), 300);
  };
  const flush = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (editing) saveTheme(editing);
    previewTheme(null);
  };

  const pick = (t: Theme) => {
    flush();
    // Een ingebouwd DAW-thema neemt zijn uiterlijk mee (Jasper, 5-12-2026: Classic Pro Dark leek "helemaal niet op pro
    // tools"): kleuren alleen zijn niet genoeg. Daarna blijft elke keuze onder Look gewoon vrij.
    const look = "look" in t ? (t as BuiltInTheme).look : undefined;
    if (look) setLayout({ ...layoutNow(), theme: t.id, look });
    else setActiveTheme(t.id);
    setEditing(own.some((o) => o.id === t.id) ? t : null);
  };
  const copy = (t: Theme) => {
    flush();
    const c: Theme = { v: 1, id: newThemeId(t.name), name: TH.copyName(t.name).slice(0, 60), mode: t.mode, tokens: { ...t.tokens } };
    const saved = saveTheme(c);
    if (!saved) return;
    setActiveTheme(saved.id);
    setEditing(saved);
  };
  const applyLookOf = (t: BuiltInTheme) => t.look && setLayout({ ...layoutNow(), look: t.look });
  const setLook = <K extends keyof Look>(k: K, v: Look[K]) => setLayout({ ...layoutNow(), look: { ...look, [k]: v } });

  const all: (BuiltInTheme | Theme)[] = [...BUILT_IN_THEMES, ...own];
  const current = all.find((t) => t.id === active);

  const row = (t: BuiltInTheme | Theme, mine: boolean) => (
    <div key={t.id} className={`thm-row ${t.id === active ? "on" : ""}`} role="button" tabIndex={0} onClick={() => pick(t)} onKeyDown={(e) => e.key === "Enter" && pick(t)}>
      <Swatch t={t} />
      <span className="thm-n">
        <b>{t.name}</b>
        <small>{"like" in t && t.like ? TH.like(t.like) : t.mode === "light" ? TH.light : TH.dark}</small>
      </span>
      {mine ? (
        <button className="thm-x" title={TH.remove} onClick={async (e) => {
          e.stopPropagation();
          if (await askConfirm(TH.removeAsk(t.name), { danger: true, ok: TH.remove })) {
            if (editing?.id === t.id) setEditing(null);
            deleteTheme(t.id);
          }
        }}>×</button>
      ) : null}
    </div>
  );

  return (
    <div className="thm">
      <div className="thm-list">
        <div className="thm-h">{TH.builtIn}</div>
        {BUILT_IN_THEMES.map((t) => row(t, false))}
        {own.length > 0 && <div className="thm-h">{TH.yours}</div>}
        {own.map((t) => row(t, true))}
        <div className="thm-foot">
          <button className="b dark" onClick={() => current && copy(current)}>{TH.edit}</button>
          <button className="b dark" onClick={() => file.current?.click()}>{TH.importFile}</button>
          {err && <span className="thm-err">{err}</span>}
          <input ref={file} type="file" accept=".omdtheme,.json,application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const t = themeFromFile(await f.text());
            const saved = t && saveTheme(t);
            setErr(saved ? null : TH.importFailed);
            if (saved) {
              setActiveTheme(saved.id);
              setEditing(saved);
            }
          }} />
        </div>
      </div>
      <div className="thm-side">
        {LOOK_READY && <LookPicker look={look} set={setLook} />}
        {LOOK_READY && current && "look" in current && current.look && JSON.stringify(current.look) !== JSON.stringify(look) && (
          <button className="b dark thm-uselook" onClick={() => applyLookOf(current as BuiltInTheme)}>{TH.useLook}</button>
        )}
        {editing && <ThemeEditor t={editing} onChange={change} />}
      </div>
    </div>
  );
}

function LookPicker({ look, set }: { look: Look; set: <K extends keyof Look>(k: K, v: Look[K]) => void }) {
  const line = <K extends keyof Look>(k: K, values: readonly Look[K][]) => (
    <div className="thm-look" title={TH.lookTips[k]}>
      <span>{TH.lookNames[k]}</span>
      <span className="seg">
        {values.map((v) => (
          <button key={v} className={`b ${look[k] === v ? "on" : "dark"}`} onClick={() => set(k, v)}>{k === "velocity" && v === "bar" ? TH.velBar : (TH.lookValuesBy[k]?.[v] ?? TH.lookValues[v])}</button>
        ))}
      </span>
    </div>
  );
  return (
    <div className="thm-looks">
      <div className="thm-h">{TH.look}</div>
      {line("clips", CLIP_LOOKS)}
      {line("velocity", VELOCITY_LOOKS)}
      {line("density", DENSITIES)}
      {line("buttons", BUTTON_SHAPES)}
      {line("playhead", PLAYHEADS)}
      {line("scroll", SCROLLS)}
      {line("selection", SELECTIONS)}
      {line("names", NAMES)}
      {line("corners", CORNERS)}
      {line("title", TITLES)}
      {line("wave", WAVES)}
      {line("inset", INSETS)}
      {line("strip", STRIPS)}
      {line("grid", GRIDS)}
      {JSON.stringify(look) !== JSON.stringify(DEFAULT_LOOK) && (
        <button className="b dark thm-reset" onClick={() => setLayout({ ...layoutNow(), look: DEFAULT_LOOK })}>{TH.reset}</button>
      )}
    </div>
  );
}

function ThemeEditor({ t, onChange }: { t: Theme; onChange(t: Theme): void }) {
  const tk = useMemo(() => resolved(t), [t]);
  // Kleuren die te weinig contrast gaven: het thema zet ze zelf leesbaar, de editor zegt welke.
  const fixes = useMemo(() => readabilityFixes(t), [t]);
  const setTok = (k: TokenName, v: string | null) => {
    const tokens = { ...t.tokens };
    if (v === null) delete tokens[k];
    else tokens[k] = v;
    onChange({ ...t, tokens });
  };
  return (
    <div className="thm-ed">
      <div className="thm-edh">
        <button className="thm-name" title={TH.rename} onClick={async () => {
          const n = await askText(TH.rename, { value: t.name });
          if (n?.trim()) onChange({ ...t, name: n.trim().slice(0, 60) });
        }}>{t.name}</button>
        <span className="seg">
          {(["dark", "light"] as const).map((m) => (
            <button key={m} className={`b ${t.mode === m ? "on" : "dark"}`} onClick={() => onChange({ ...t, mode: m })}>{m === "dark" ? TH.dark : TH.light}</button>
          ))}
        </span>
        <button className="b dark" onClick={() => download(t)}>{TH.exportFile}</button>
      </div>
      {fixes.length > 0 && <p className="thm-read" title={TH.readTip}>{TH.readFixed(fixes.map((k) => TH.tokens[k]).join(", "))}</p>}
      <div className="thm-groups">
        {GROUPS.map((g) => (
          <div key={g.id} className="thm-g">
            <div className="thm-h">{TH.groups[g.id]}</div>
            {g.tokens.map((k) => {
              const own = t.tokens[k];
              const shown = own ?? (ROLE_SET.has(k) ? roleShown(t, k) : (tk as Record<string, string>)[k]) ?? BASE[t.mode][k as keyof (typeof BASE)["dark"]];
              return <ColorRow key={k} label={TH.tokens[k]} value={shown} auto={!own} onChange={(v) => setTok(k, v)} />;
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function download(t: Theme) {
  const url = URL.createObjectURL(new Blob([themeFile(t)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${t.name.replace(/[\\/:*?"<>|]+/g, "_") || "theme"}.omdtheme`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------------------------------------------------------------- kleur kiezen

function toHsv(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h * 60) + 360) % 360, mx ? d / mx : 0, mx];
}
function fromHsv(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return "#" + [f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Eén kleur: een vakje, de hex, en bij klikken een eigen kiezer (vlak en tint). Auto betekent: volgt het thema. */
function ColorRow({ label, value, auto, onChange }: { label: string; value: string; auto: boolean; onChange(v: string | null): void }) {
  const [open, setOpen] = useState(false);
  // Tijdens het typen wat je typt, anders de kleur zelf.
  const [text, setText] = useState<string | null>(null);
  const [h, sat, v] = toHsv(value);
  const area = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      const y = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      onChange(fromHsv(h, x, 1 - y));
    };
    move(e.nativeEvent);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className={`thm-c ${auto ? "auto" : ""}`}>
      <button className="thm-cs" style={{ background: value }} title={auto ? TH.autoTip : value} onClick={() => setOpen(!open)} />
      <span className="thm-cl">{label}</span>
      <input className="thm-hex num" value={text ?? value} spellCheck={false} data-noemoji onBlur={() => setText(null)}
        onChange={(e) => {
          setText(e.target.value);
          const c = cleanColor(e.target.value);
          if (c) onChange(c);
        }} />
      {!auto && <button className="thm-auto" title={TH.autoTip} onClick={() => onChange(null)}>{TH.auto}</button>}
      {open && (
        <div className="thm-pick">
          <div className="thm-sv" style={{ background: `linear-gradient(to top, var(--shd), transparent), linear-gradient(to right, var(--bg100), ${fromHsv(h, 1, 1)})` }} onPointerDown={area}>
            <i style={{ left: `${sat * 100}%`, top: `${(1 - v) * 100}%` }} />
          </div>
          <input type="range" className="thm-hue" min={0} max={359} value={Math.round(h)} onChange={(e) => onChange(fromHsv(+e.target.value, Math.max(sat, 0.01), Math.max(v, 0.01)))} />
        </div>
      )}
    </div>
  );
}

// Alle tokens moeten een label hebben (de compiler kijkt mee via TH.tokens), en elk token staat in een groep.
void TOKENS;
