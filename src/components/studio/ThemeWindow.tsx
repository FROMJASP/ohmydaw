"use client";

// Thema's en uiterlijk (docs/themes.md): kiezen, een eigen thema maken met live voorbeeld,
// exporteren en importeren, en het uiterlijk (clips, aanslag, dichtheid, knoppen).
// `ThemeSection` is het onderdeel zelf (voor het Customize-venster); `ThemeWindow` zet het in
// een los, te slepen venster zolang dat venster er nog niet is.

import { useEffect, useMemo, useRef, useState } from "react";
import { TH } from "@/i18n/themes";
import { BASE, ROLES, TOKENS, cleanColor, readabilityFixes, resolved, slotColor, type Theme, type TokenName } from "@/lib/themeClean";
import { BUILT_IN_THEMES, DEFAULT_THEME, type BuiltInTheme } from "@/lib/themes";
import { activeThemeId, deleteTheme, newThemeId, previewTheme, saveTheme, setActiveTheme, themeFile, themeFromFile, useThemes } from "@/lib/theme";
import { ACCENTS, layoutNow, setLayout } from "@/lib/layout";
import { ACCENT_SWATCH, useLayout } from "./LayoutUI";
import { dawOf, presetForTheme, sameTracks, withPreset } from "@/lib/trackPresets";
import { openCustomize } from "@/lib/customize";
import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { paletteOf } from "./LookPreview";
import { askConfirm, askText } from "./Dialog";
import { TracksPreview } from "./RealPreview";
import { Field } from "./LookControls";
import { Group } from "./TracksCustomizer";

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
/** Wat een rol zonder eigen waarde laat zien (de kleur die hij nu van zijn familie krijgt). */
function roleShown(t: Theme, k: TokenName): string {
  const tk = resolved(t);
  const v = tk[k as keyof typeof tk];
  if (v) return v;
  const from: Partial<Record<TokenName, string>> = { rec: "red57", solo: "yellow61", mute: "orange65", input: "green57", meterLo: "green57", meterMid: "yellow61", meterHi: "red62", playhead: "bg100", cursor: "blue80", selRange: "blue74", header: "bg22", button: "bg30", lanes: "bg15", cap: "bg89", gridBar: "bg30", gridBeat: "bg20" };
  return from[k] ? slotColor(from[k]!, tk) : tk.ink3;
}

/** Theme terug naar de standaard: OhMyDAW Dark en geen eigen accent. Hoe sporen eruitzien staat onder Tracks. */
export function resetThemeSection() {
  setLayout({ ...layoutNow(), theme: undefined, accent: "neutral" });
}
export function themeSectionIsDefault(): boolean {
  const l = layoutNow();
  return (!l.theme || l.theme === DEFAULT_THEME.id) && l.accent === "neutral";
}

export function ThemeSection({ s }: { s: StudioDict }) {
  const { own } = useThemes();
  const layout = useLayout();
  const active = layout.theme ?? activeThemeId();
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
  // Aanwijzen laat het thema al zien (studio en voorbeeld), weggaan zet het terug.
  const hover = (t: Theme | null) => previewTheme(t ?? editing);
  const flush = () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (editing) saveTheme(editing);
    previewTheme(null);
  };

  const pick = (t: Theme) => {
    flush();
    // Een ingebouwd DAW-thema neemt zijn uiterlijk mee (Jasper, 5-12-2026: Classic Pro Dark leek "helemaal niet op pro
    // tools"): kleuren alleen zijn niet genoeg. Daarna blijft elke keuze onder Look gewoon vrij.
    // Sinds 0.235.0 zet een ingebouwd thema de Tracks-preset van zijn DAW (Edit en Mixer), met de vormen van dit thema zelf
    // (Classic Pro licht heeft een sterkere selectie dan Classic Pro Dark).
    const pr = "look" in t ? presetForTheme(t) : undefined;
    if (pr) setLayout(withPreset({ ...layoutNow(), theme: t.id }, pr, "both", (t as BuiltInTheme).look));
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

  const all: (BuiltInTheme | Theme)[] = [...BUILT_IN_THEMES, ...own];
  const current = all.find((t) => t.id === active);
  const curPreset = current && "look" in current ? presetForTheme(current) : undefined;
  const curLook = curPreset && current ? (current as BuiltInTheme).look : undefined;
  const tracksMatch = !!curPreset && sameTracks(layout, withPreset(layout, curPreset, "both", curLook));

  // Per DAW één groep, Dark en Light naast elkaar.
  const groups: { daw: string; list: (BuiltInTheme | Theme)[] }[] = [];
  for (const t of BUILT_IN_THEMES) {
    const d = dawOf(t);
    const g = groups.find((x) => x.daw === d);
    if (g) g.list.push(t);
    else groups.push({ daw: d, list: [t] });
  }

  // Een thema: zijn naam en een paar vlakjes in zijn eigen kleuren (baan, kop, sporen, highlight). Geen natekening:
  // aanwijzen zet het thema op de studio en het voorbeeld ernaast.
  const chip = (t: BuiltInTheme | Theme, mine: boolean) => {
    const pal = paletteOf(t);
    return (
      <div key={t.id} className={`thm-row thm-chip ${t.id === active ? "on" : ""}`} data-theme={t.id} role="button" tabIndex={0} aria-pressed={t.id === active}
        onClick={() => pick(t)} onKeyDown={(e) => e.key === "Enter" && pick(t)} onMouseEnter={() => hover(t)} onMouseLeave={() => hover(null)}>
        <span className="thm-sw" aria-hidden>
          {[pal.lanes, pal.head, pal.tracks[0], pal.tracks[1], pal.hl].map((c, i) => <i key={i} style={{ background: c }} />)}
        </span>
        <span className="thm-n">{t.name}</span>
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
  };

  return (
    <div className="thm thm3 trk-body" data-setting="theme">
      <div className="trk-ctl">
        <Group id="themes" title={CZ.themes}>
          {groups.map((g) => (
            <Field key={g.daw} name={g.daw}>
              <span className="thm-pair">{g.list.map((t) => chip(t, false))}</span>
            </Field>
          ))}
          {own.length > 0 && (
            <Field name={TH.yours}>
              <span className="thm-pair">{own.map((t) => chip(t, true))}</span>
            </Field>
          )}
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
        </Group>
        {editing && <ThemeEditor t={editing} onChange={change} />}

        <Group id="accent" title={TH.accent}>
          <div className="thm-acc" data-setting="accent">
            {ACCENTS.map((a) => (
              <button key={a} className={`thm-accb ${layout.accent === a ? "on" : ""}`} aria-pressed={layout.accent === a} title={TH.accentNames[a]} onClick={() => setLayout({ ...layoutNow(), accent: a })}>
                <i style={{ background: a === "neutral" ? paletteOf(current ?? DEFAULT_THEME).hl : ACCENT_SWATCH[a] }} />
                <span>{TH.accentNames[a]}</span>
              </button>
            ))}
          </div>
          {curPreset && (
            <div className="thm-lookh" data-setting="theme.tracks">
              {tracksMatch
                ? <span className="thm-lookfrom" data-look-from={current!.id}>{TH.lookFrom(curPreset.name)}</span>
                : <button className="b dark thm-uselook" data-use-look onClick={() => setLayout(withPreset(layoutNow(), curPreset, "both", curLook))}>{TH.takeLook(curPreset.name)}</button>}
              <button className="thm-totracks" onClick={() => openCustomize("headers")}>{TH.toTracks}</button>
            </div>
          )}
        </Group>
      </div>
      <div className="trk-live">
        <TracksPreview s={s} />
      </div>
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
