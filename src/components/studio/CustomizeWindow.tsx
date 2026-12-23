"use client";

// Customize zonder venster (22-12-2026, Jasper: "eigenlijk zie ik het zo ontworpen dat het customize scherm rechts niet
// eens nodig is"). Twee dingen: een smalle balk onderin zolang de stand aan is (workspace, zoeken, Theme, Mouse, Keys,
// Preferences, Done), en één kaartje met de keuzes van wat je aanklikte. De stand zelf (panelen en de balk slepen, knoppen
// aan en uit, aanklikken) zit in EditWindow (`hit`, `czDown`); openen via openCustomize in src/lib/customize.ts.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { CZ_TOOLS, customizeHost, openAudioSetup, openCustomize, type CustomizeAt, type CustomizeSection } from "@/lib/customize";
import { activeWorkspace, applyWorkspace, BUILT_IN, deleteWorkspace, renameWorkspace, saveWorkspace, useWorkspaces, type Workspace } from "@/lib/workspace";
import { captureNow } from "@/lib/captureSettings";
import { openSharedWorkspaces } from "@/lib/sharedOpen";
import { WS } from "@/i18n/workspaceShare";
import { exportLayout, importLayout, layoutNow, setLayout } from "@/lib/layout";
import { CARD_KEYS, cardIsDefault, resetCard, type CardWithLook } from "@/lib/trackPresets";
import { SCROLLS } from "@/lib/look";
import { TH } from "@/i18n/themes";
import { SOURCE_URL, DISCORD_URL } from "@/lib/links";
import { CURSOR_PICKER } from "@/lib/cursor";
import { UpdateSettings } from "@/components/UpdateCheck";
import { CursorPicker } from "./CursorPicker";
import { askConfirm, askText } from "./Dialog";
import { useHotkeys } from "./Hotkeys";
import { useLayout } from "./LayoutUI";
import { ContextMenu, useContextMenu } from "./ContextMenu";
import { KeysPanel } from "./KeysPanel";
import { CompingRow } from "./CompingRow";
import { MouseMappings } from "./MouseMappings";
import { ThemeSection, resetThemeSection, themeSectionIsDefault } from "./ThemeWindow";
import { Group, HeaderCard, MixerCard, RegionsCard, RollCard, TimelineCard } from "./TracksCustomizer";
import { Field, LookRow } from "./LookControls";
import { Select } from "./Select";
import { RadialPrefsRow } from "./RadialSettings";
import { useEscClose } from "./useEscClose";
import { useDragWindow } from "./useDragWindow";
import { ExplainToggle } from "./Explain";
import "./customize.css";

const ICONS: Record<"takes" | (typeof CZ_TOOLS)[number], React.ReactNode> = {
  takes: <svg viewBox="0 0 14 14"><rect x="1.5" y="2" width="11" height="2.6" rx=".8" /><rect x="1.5" y="5.7" width="7" height="2.6" rx=".8" /><rect x="4.5" y="9.4" width="8" height="2.6" rx=".8" /></svg>,
  mouse: <svg viewBox="0 0 14 14"><rect x="4" y="1.5" width="6" height="11" rx="3" /><path d="M7 1.5v3.5" /></svg>,
  keys: <svg viewBox="0 0 14 14"><rect x="1.5" y="3.5" width="11" height="7" rx="1.2" /><path d="M3.5 6h1M6.5 6h1M9.5 6h1M4.5 8.5h5" /></svg>,
  theme: <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" /><path d="M7 1.8v10.4A5.2 5.2 0 0 0 7 1.8z" className="f" /></svg>,
  prefs: <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="2" /><path d="M7 1.5v2M7 10.5v2M1.5 7h2M10.5 7h2M3.1 3.1l1.4 1.4M9.5 9.5l1.4 1.4M3.1 10.9l1.4-1.4M9.5 4.5l1.4-1.4" /></svg>,
};

/** Eén instelling: waar ze staat en hoe je haar vindt. Elke `id` staat als data-setting in precies één kaartje. */
export interface SettingEntry { id: string; section: CustomizeSection | "workspace"; label: string; words?: string }

export function settingsIndex(s: StudioDict): SettingEntry[] {
  const look = (k: keyof typeof TH.lookNames, section: CustomizeSection): SettingEntry => ({ id: `look.${k}`, section, label: TH.lookNames[k], words: TH.lookTips[k] });
  return [
    { id: "workspace", section: "workspace", label: CZ.workspace, words: "layout template start from save share browse import export json voice-over pro tools logic ableton cubase studio one reaper fl bitwig" },
    { id: "layout.comping", section: "takes", label: s.compingStyle, words: "comping takes playlists lanes layers take folder" },
    { id: "tracks.editPreset", section: "header", label: CZ.presets, words: "tracks preset like pro tools logic ableton cubase studio one reaper fl bitwig" },
    { id: "headers.side", section: "header", label: CZ.side, words: "left right track headers" },
    { id: "headers.parts", section: "header", label: CZ.parts, words: Object.values(s.partNames).join(" ") },
    ...(["density", "buttons", "names", "strip"] as const).map((k) => look(k, "header")),
    ...(["clips", "title", "wave", "corners", "inset"] as const).map((k) => look(k, "regions")),
    ...(["grid", "selection", "playhead"] as const).map((k) => look(k, "timeline")),
    look("velocity", "roll"),
    { id: "tracks.mixPreset", section: "mixer", label: CZ.presets, words: "mixer strip preset like pro tools logic ableton cubase studio one reaper fl bitwig" },
    look("mixWidth", "mixer"),
    { id: "tracks.mixHide", section: "mixer", label: CZ.parts, words: "mixer inserts sends io pan buttons sections hide" },
    { id: "mouse", section: "mouse", label: CZ.sections.mouse, words: "drag modifier slip razor scrub" },
    { id: "keys", section: "keys", label: CZ.sections.keys, words: "shortcuts hotkeys midi scripts" },
    { id: "theme", section: "theme", label: CZ.sections.theme, words: "colors dark light pro tools logic ableton cubase reaper studio one fl bitwig" },
    { id: "theme.tracks", section: "theme", label: TH.toTracks, words: "look tracks preset" },
    { id: "accent", section: "theme", label: TH.accent, words: "highlight color" },
    { id: "prefs.explain", section: "prefs", label: CZ.explain, words: "help info" },
    { id: "prefs.audio", section: "prefs", label: s.audioSetup, words: "interface buffer sample rate" },
    { id: "prefs.updates", section: "prefs", label: CZ.updates, words: "version update" },
    { id: "prefs.radial", section: "prefs", label: CZ.radial, words: "pie menu" },
    look("scroll", "prefs"),
  ];
}

/** Terugzetten: alleen wat in dat kaartje staat. */
function resetOf(x: CustomizeSection): { reset(): void; isDefault(): boolean } | null {
  if (x in CARD_KEYS) return { reset: () => resetCard(x as CardWithLook), isDefault: () => cardIsDefault(x as CardWithLook) };
  if (x === "takes") return { reset: () => setLayout({ ...layoutNow(), comping: "ohmydaw" }), isDefault: () => (layoutNow().comping ?? "ohmydaw") === "ohmydaw" };
  if (x === "theme") return { reset: resetThemeSection, isDefault: themeSectionIsDefault };
  return null;
}

const RESET_ICON = <svg viewBox="0 0 14 14" aria-hidden><path d="M3 7a4 4 0 1 0 1.2-2.9" /><path d="M3 2.2v2.6h2.6" /></svg>;
const SEARCH_ICON = <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="3.8" /><path d="m9 9 3.2 3.2" /></svg>;

/** Breedte per kaartje; de rest is 440. */
const CARD_W: Partial<Record<CustomizeSection, number>> = { keys: 760, theme: 580, prefs: 540, mouse: 480, roll: 380, timeline: 380 };

/** Eén kaartje met de keuzes van een ding, naast waar je klikte (`at`) of op zijn eigen plek; te verslepen aan de kop. */
export function CustomizeCard({ s, section, at, onClose }: { s: StudioDict; section: CustomizeSection; at?: CustomizeAt; onClose(): void }) {
  useEscClose(onClose);
  useLayout(); // Reset kijkt naar de indeling
  const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
  const w = Math.min(CARD_W[section] ?? 440, vw - 24);
  const drag = useDragWindow(at ? null : `cz-${section}`, w, () => {
    if (!at) return { x: vw - w - 24, y: 104 };
    const right = (at.right ?? at.x + 16) + 12;
    return { x: Math.max(12, right + w > vw - 12 ? (at.left ?? at.x - 16) - w - 12 : right), y: at.y + (section === "takes" ? 120 : section === "regions" ? 44 : -24) }; // onder wat je ziet veranderen
  });
  // Nooit onder de balk of de onderrand: pas te meten als het kaartje er staat.
  const el = useRef<HTMLDivElement>(null);
  const [lift, setLift] = useState(0);
  useLayoutEffect(() => {
    const r = el.current?.getBoundingClientRect();
    if (r) setLift(Math.max(0, Math.min(r.top - 12, r.bottom - (window.innerHeight - 68))));
  }, []);
  const reset = resetOf(section);
  return (
    <div ref={el} className="thc tbwin czwin" role="dialog" aria-label={CZ.sections[section]} data-section={section} style={{ ...drag.style, width: w, marginTop: -lift }}>
      <div className="thc-h tbwin-h" {...drag.handle}>
        <b>{CZ.sections[section]}</b>
        {reset && (
          <button className="cz-reset" data-reset={section} disabled={reset.isDefault()} title={CZ.resetTip(CZ.sections[section])} onClick={reset.reset}>
            {RESET_ICON}
            <span>{CZ.reset}</span>
          </button>
        )}
        <button className="x" data-cz-close aria-label={CZ.close} onClick={onClose}>×</button>
      </div>
      <div className="cz-main">
        {section === "header" && <HeaderCard s={s} />}
        {section === "regions" && <RegionsCard />}
        {section === "timeline" && <TimelineCard />}
        {section === "takes" && <CompingRow label={s.compingStyle} />}
        {section === "roll" && <RollCard />}
        {section === "mixer" && <MixerCard />}
        {section === "mouse" && <div data-setting="mouse"><MouseSection /></div>}
        {section === "keys" && <div data-setting="keys"><KeysPanel s={s} /></div>}
        {section === "theme" && <ThemeSection s={s} />}
        {section === "prefs" && <PrefsSection s={s} />}
      </div>
    </div>
  );
}

/** De balk van de stand. Te verslepen, zodat hij nooit over iets staat dat je wilt aanpassen. */
export function CustomizeBar({ s, card, onClose }: { s: StudioDict; card: CustomizeSection | null; onClose(): void }) {
  useEscClose(onClose);
  const index = useMemo(() => settingsIndex(s), [s]);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const grab = useRef<{ x: number; y: number } | null>(null);
  const hits = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return index.filter((e) => {
      const hay = `${e.label} ${sectionName(e.section)} ${e.words ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }).slice(0, 8);
  }, [q, index]);
  useEffect(() => {
    (window as unknown as { __czIndex?: SettingEntry[] }).__czIndex = index;
  }, [index]);
  const go = (e: SettingEntry) => {
    if (e.section !== "workspace") openCustomize(e.section);
    setQ("");
    (document.activeElement as HTMLElement | null)?.blur(); // Esc sluit daarna gewoon het kaartje
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`:is(.czwin, .czbar) [data-setting="${e.id}"], .czbar[data-setting="${e.id}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center" });
      el.classList.add("cz-flash");
      setTimeout(() => el.classList.remove("cz-flash"), 1400);
    }, 60);
  };
  return (
    <div className="czbar" role="toolbar" aria-label={CZ.title} style={{ transform: `translate(calc(-50% + ${pos.x}px), ${pos.y}px)` }}
      // Slepen vanaf elke lege plek (Jasper, 23-12-2026: de zes puntjes waren "niet intuitief"); knoppen en velden niet.
      onPointerDown={(e) => {
        const t = e.target as Element;
        if (e.button !== 0 || !e.currentTarget.contains(t) || t.closest("button, input, label, .cz-hits")) return;
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
        e.currentTarget.setPointerCapture(e.pointerId);
        grab.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
      }}
      onPointerMove={(e) => {
        const g = grab.current;
        if (!g) return;
        const x = Math.max(-window.innerWidth / 2 + 60, Math.min(window.innerWidth / 2 - 60, e.clientX - g.x));
        setPos({ x, y: Math.max(90 - window.innerHeight, Math.min(0, e.clientY - g.y)) });
      }}
      onPointerUp={() => (grab.current = null)}
      onPointerCancel={() => (grab.current = null)}
    >
      {customizeHost() && <p className="cz-hint">{CZ.hint}</p>}
      <div className="cz-barrow">
        <WorkspaceBar s={s} />
        <i className="cz-div" />
        {(["takes", ...CZ_TOOLS] as const).map((id) => (
          <button key={id} className={`cz-tool ${card === id ? "on" : ""}`} data-cz={id} aria-pressed={card === id} onClick={() => openCustomize(id, true)}>
            {ICONS[id]}
            <span>{CZ.sections[id]}</span>
          </button>
        ))}
        <i className="cz-div" />
        <span className="cz-find">
          <label className="cz-search">
            {SEARCH_ICON}
            <input
              value={q}
              placeholder={CZ.search}
              aria-label={CZ.search}
              spellCheck={false}
              data-noemoji
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hits[0]) go(hits[0]);
                if (e.key === "Escape") {
                  e.stopPropagation();
                  if (q) setQ("");
                  else e.currentTarget.blur();
                }
              }}
            />
          </label>
          {hits.length > 0 && (
            <span className="cz-hits">
              {hits.map((h) => (
                <button key={h.id} data-hit={h.id} onClick={() => go(h)}>
                  <span>{h.label}</span>
                  <small>{sectionName(h.section)}</small>
                </button>
              ))}
            </span>
          )}
        </span>
        <button className="b cz-done" data-cz-done onClick={onClose}>{CZ.done}</button>
      </div>
    </div>
  );
}

const sectionName = (x: CustomizeSection | "workspace") => (x === "workspace" ? CZ.workspace : CZ.sections[x]);

const ICON_RENAME = <svg viewBox="0 0 14 14" aria-hidden><path d="M2.5 11.5 3 9l6.2-6.2 2 2L5 11z" /><path d="m7.9 4.1 2 2" /></svg>;
const ICON_SAVE = <svg viewBox="0 0 14 14" aria-hidden><path d="M2.5 2.5h7l2 2v7h-9z" /><path d="M4.5 2.5v3h4v-3M4.5 11.5v-3h5v3" /></svg>;

/**
 * De workspace vooraan in de balk (Jasper, 10-12-2026: "behoort die indeling niet gewoon tot Workspace"): alles wat je
 * in Customize verandert hoort bij de workspace die hier staat. Kiezen, bewaren, delen, bekijken en weggooien.
 */
function WorkspaceBar({ s }: { s: StudioDict }) {
  const ws = useWorkspaces();
  const host = customizeHost();
  const ctx = useContextMenu();
  const file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState(false);
  const [naming, setNaming] = useState(false);
  const all = [...BUILT_IN, ...ws.own];
  const active = all.find((w) => w.id === ws.active);
  const nameOf = (w: Workspace) => (w.builtIn ? s.wsNames[w.id] ?? w.name : w.name);
  const saveAs = async () => {
    const name = await askText(s.wsSaveAsk, { title: s.wsSaveTitle, ok: s.wsSave, cancel: s.askCancel });
    if (name) saveWorkspace(name, host?.studioNow() ?? activeWorkspace().studio, captureNow());
  };
  const toFile = () => {
    const url = URL.createObjectURL(exportLayout(layoutNow()));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${active ? nameOf(active) : "ohmydaw"}-workspace.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const remove = async () => {
    if (active && (await askConfirm(CZ.wsDeleteAsk(active.name), { ok: s.askDelete, cancel: s.askCancel, danger: true }))) deleteWorkspace(active.id);
  };
  const more = (e: React.MouseEvent) => ctx.open(e, [
    ...(active ? [{ label: CZ.wsReset(nameOf(active)), onClick: () => applyWorkspace(active, host?.applyStudio) }, { kind: "sep" as const }] : []),
    { label: WS.browseShared, onClick: () => openSharedWorkspaces("browse") },
    { label: WS.shareThis, onClick: () => openSharedWorkspaces("share") },
    { kind: "sep" },
    { label: s.layExport, onClick: toFile },
    { label: s.layImport, onClick: () => file.current?.click() },
    ...(active && !active.builtIn ? [{ kind: "sep" as const }, { label: CZ.wsRename, onClick: () => setNaming(true) }, { label: `${s.wsDelete}…`, onClick: () => void remove() }] : []),
  ]);
  const group = (label: string, list: Workspace[], sub?: boolean) => list.length > 0 && (
    <optgroup label={label} data-sub={sub || undefined}>{list.map((w) => <option key={w.id} value={w.id}>{nameOf(w)}{w.builtIn && <small className="ws-tag">{CZ.wsBuiltIn}</small>}</option>)}</optgroup>
  );
  return (
    <div className="cz-wsbar" data-setting="workspace" title={CZ.wsIntro}>
      {naming && active && !active.builtIn ? (
        <input
          className="cz-wsname"
          autoFocus
          defaultValue={active.name}
          maxLength={60}
          aria-label={CZ.wsRename}
          spellCheck={false}
          data-noemoji
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => { renameWorkspace(active.id, e.currentTarget.value); setNaming(false); }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") e.currentTarget.value = active.name;
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
      ) : <Select value={ws.active} className="cz-wssel" onChange={(e) => {
        const w = all.find((x) => x.id === e.target.value);
        if (w) applyWorkspace(w, host?.applyStudio);
      }}>
        {group(CZ.wsYours, ws.own)}
        {group(CZ.wsBuiltIn, BUILT_IN.filter((w) => !w.like))}
        {group(CZ.wsLike, BUILT_IN.filter((w) => w.like), true)}
      </Select>}
      <span className="cz-wsbtns">
        {active && !active.builtIn && <button className="b" data-ws-rename title={CZ.wsRename} aria-label={CZ.wsRename} onClick={() => setNaming(true)}>{ICON_RENAME}</button>}
        <button className="b" data-ws-save title={`${s.wsSaveAs}…`} aria-label={`${s.wsSaveAs}…`} onClick={() => void saveAs()}>{ICON_SAVE}</button>
        <button className="b" data-ws-more title={CZ.wsMore} aria-label={CZ.wsMore} onClick={more}>⋯</button>
      </span>
      {err && <small className="cz-err">{s.layImportBad}</small>}
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) importLayout(f).then((x) => { setErr(false); setLayout(x); }).catch(() => setErr(true));
        }}
      />
      {ctx.menu && createPortal(<ContextMenu menu={ctx.menu} onClose={ctx.close} />, document.querySelector(".studio") ?? document.body)}
    </div>
  );
}

function MouseSection() {
  const { mac } = useHotkeys();
  return <MouseMappings mac={mac} />;
}

function PrefsSection({ s }: { s: StudioDict }) {
  const hot = useHotkeys();
  return (
    <div className="prefs legacy cz-prefs cz-col">
      <Group id="general" title={CZ.general}>
        <div data-setting="prefs.explain"><ExplainToggle /></div>
        <Field name={s.audioSetup.replace("…", "")} setting="prefs.audio">
          <button type="button" className="b" data-audio-setup onClick={openAudioSetup}>{s.audioSetup}</button>
        </Field>
      </Group>
      <Group id="playback" title={CZ.playback}>
        <LookRow k="scroll" values={SCROLLS} />
      </Group>
      <div data-setting="prefs.radial"><RadialPrefsRow keyLabel={hot.label("radialMenu")} /></div>
      <div data-setting="prefs.updates" className="cz-updates"><UpdateSettings /></div>
      {CURSOR_PICKER && <CursorPicker s={s} />}
      <p className="src">
        OhMyDAW · <a href={SOURCE_URL}>{s.sourceCode}</a> · <a href={DISCORD_URL}>Discord</a> · AGPL-3.0
      </p>
    </div>
  );
}
