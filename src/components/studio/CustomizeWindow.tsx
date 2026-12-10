"use client";

// Eén Customize-venster (Jasper, 5-12-2026): links de onderdelen, rechts hun instellingen. Wat vroeger losse
// vensters waren (Customize toolbar, Customize track headers, Customize layout, het sneltoetsenvenster met de
// muis, Preferences, workspace bewaren) staat hier. "Workspace" is het geheel van al je aanpassingen.
// Openen: openCustomize(onderdeel) uit src/lib/customize.ts; rechtsklik > Customize… opent op het juiste
// onderdeel. Niet modaal en te verslepen, zodat je de studio ernaast ziet veranderen.

import { useEffect, useMemo, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { CUSTOMIZE_SECTIONS, customizeHost, openAudioSetup, rememberSection, type CustomizeSection } from "@/lib/customize";
import { activeWorkspace, applyWorkspace, BUILT_IN, deleteWorkspace, saveWorkspace, useWorkspaces } from "@/lib/workspace";
import { captureNow } from "@/lib/captureSettings";
import { openSharedWorkspaces } from "@/lib/sharedOpen";
import { WS } from "@/i18n/workspaceShare";
import { DEFAULT_ZONES, LAYOUT_TEMPLATES, layoutNow, movePanel, PANELS, setLayout, sideOf, TOOL_HIDDEN } from "@/lib/layout";
import { SCROLLS } from "@/lib/look";
import { TH } from "@/i18n/themes";
import { SOURCE_URL, DISCORD_URL } from "@/lib/links";
import { CURSOR_PICKER } from "@/lib/cursor";
import { UpdateSettings } from "@/components/UpdateCheck";
import { CursorPicker } from "./CursorPicker";
import { askConfirm, askText } from "./Dialog";
import { headersAreDefault, resetHeaders } from "./HeaderCustomizer";
import { HotkeysPanel, useHotkeys } from "./Hotkeys";
import { LayoutControls, panelName, useLayout } from "./LayoutUI";
import { CompingRow } from "./CompingRow";
import { MouseMappings } from "./MouseMappings";
import { ThemeSection, resetThemeSection, themeSectionIsDefault } from "./ThemeWindow";
import { TracksSection, showTracksTab } from "./TracksCustomizer";
import { Field, LookRow, Seg } from "./LookControls";
import { Select } from "./Select";
import { Group } from "./TracksCustomizer";
import { ToolbarCustomizerBody } from "./ToolbarCustomizer";
import { RadialPrefsRow } from "./RadialSettings";
import { useEscClose } from "./useEscClose";
import { ExplainToggle } from "./Explain";
import "./customize.css";

const ICONS: Record<CustomizeSection, React.ReactNode> = {
  layout: <svg viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.2" /><path d="M4.5 2.5v9M9.5 2.5v9" /></svg>,
  toolbar: <svg viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.2" /><path d="M1.5 5.2h11" /><path d="M3.5 3.9h1M6 3.9h1" /></svg>,
  headers: <svg viewBox="0 0 14 14"><rect x="1.5" y="3" width="11" height="3" rx=".8" /><rect x="1.5" y="8" width="11" height="3" rx=".8" /></svg>,
  mouse: <svg viewBox="0 0 14 14"><rect x="4" y="1.5" width="6" height="11" rx="3" /><path d="M7 1.5v3.5" /></svg>,
  keys: <svg viewBox="0 0 14 14"><rect x="1.5" y="3.5" width="11" height="7" rx="1.2" /><path d="M3.5 6h1M6.5 6h1M9.5 6h1M4.5 8.5h5" /></svg>,
  theme: <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" /><path d="M7 1.8v10.4A5.2 5.2 0 0 0 7 1.8z" className="f" /></svg>,
  prefs: <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="2" /><path d="M7 1.5v2M7 10.5v2M1.5 7h2M10.5 7h2M3.1 3.1l1.4 1.4M9.5 9.5l1.4 1.4M3.1 10.9l1.4-1.4M9.5 4.5l1.4-1.4" /></svg>,
};

/** Eén instelling: waar ze staat en hoe je haar vindt. Elke `id` staat als data-setting in precies één onderdeel. */
export interface SettingEntry { id: string; section: CustomizeSection | "workspace"; label: string; words?: string; tab?: "edit" | "mixer" }

export function settingsIndex(s: StudioDict): SettingEntry[] {
  const look = (k: keyof typeof TH.lookNames, section: CustomizeSection): SettingEntry => ({ id: `look.${k}`, section, label: TH.lookNames[k], words: TH.lookTips[k] });
  return [
    // De workspace staat bovenin, boven de onderdelen (Jasper, 10-12-2026): alles hieronder hoort erbij.
    { id: "workspace", section: "workspace", label: CZ.workspace, words: "save share browse voice-over" },
    { id: "layout.template", section: "layout", label: s.layTemplate, words: "template pro tools logic ableton" },
    ...PANELS.map((p): SettingEntry => ({ id: `panel.${p}`, section: "layout", label: panelName(p, s), words: "panel left right hidden" })),
    { id: "layout.files", section: "layout", label: s.layExport, words: "import export json" },
    { id: "layout.comping", section: "layout", label: s.compingStyle, words: "comping takes playlists lanes layers take folder" },
    { id: "toolbar", section: "toolbar", label: CZ.sections.toolbar, words: "buttons top bottom left right tuner transport" },
    { id: "tracks.editPreset", section: "headers", tab: "edit", label: CZ.editTracks, words: "preset like pro tools logic ableton cubase studio one reaper fl bitwig" },
    { id: "headers.side", section: "headers", tab: "edit", label: CZ.side, words: "left right track headers" },
    { id: "tracks.btnOrder", section: "headers", tab: "edit", label: CZ.btnOrder, words: "record input solo mute phase order" },
    { id: "headers.parts", section: "headers", tab: "edit", label: CZ.parts, words: Object.values(s.partNames).join(" ") },
    ...(["density", "buttons", "names", "strip", "clips", "title", "wave", "corners", "inset", "grid", "selection", "playhead", "velocity"] as const).map((k) => ({ ...look(k, "headers"), tab: "edit" as const })),
    { id: "tracks.mixPreset", section: "headers", tab: "mixer", label: CZ.mixerTracks, words: "mixer strip preset like pro tools logic ableton cubase studio one reaper fl bitwig" },
    { ...look("mixWidth", "headers"), tab: "mixer" },
    { id: "tracks.mixOrder", section: "headers", tab: "mixer", label: CZ.mixSections, words: "mixer inserts sends io pan fader order hide" },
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

/** Terugzetten per onderdeel: alleen wat in dat onderdeel staat. */
const RESETS: Partial<Record<CustomizeSection, { reset(): void; isDefault(): boolean }>> = {
  layout: {
    reset: () => setLayout({ ...layoutNow(), left: [...LAYOUT_TEMPLATES.default.parts.left], right: [...LAYOUT_TEMPLATES.default.parts.right] }),
    isDefault: () => {
      const l = layoutNow();
      return JSON.stringify([l.left, l.right]) === JSON.stringify([LAYOUT_TEMPLATES.default.parts.left, LAYOUT_TEMPLATES.default.parts.right]);
    },
  },
  toolbar: {
    reset: () => setLayout({ ...layoutNow(), toolbar: { place: "top", hide: [...TOOL_HIDDEN], zones: DEFAULT_ZONES } }),
    isDefault: () => {
      const t = layoutNow().toolbar;
      return !t || (t.place === "top" && JSON.stringify(t.hide) === JSON.stringify(TOOL_HIDDEN) && (!t.zones || JSON.stringify(t.zones) === JSON.stringify(DEFAULT_ZONES)));
    },
  },
  headers: { reset: resetHeaders, isDefault: headersAreDefault },
  theme: { reset: resetThemeSection, isDefault: themeSectionIsDefault },
};

const RESET_ICON = <svg viewBox="0 0 14 14" aria-hidden><path d="M3 7a4 4 0 1 0 1.2-2.9" /><path d="M3 2.2v2.6h2.6" /></svg>;
const SEARCH_ICON = <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="3.8" /><path d="m9 9 3.2 3.2" /></svg>;

export function CustomizeWindow({ s, section, onSection, onClose, account }: {
  s: StudioDict;
  section: CustomizeSection;
  onSection(s: CustomizeSection): void;
  onClose(): void;
  account: boolean;
}) {
  // Geen zwevend venster meer maar een paneel vast aan de rechterkant (de Customize-stand, 9-12-2026): de studio schuift
  // opzij en blijft werken, dus je ziet elke keuze meteen in het echte scherm.
  useEscClose(onClose);
  useEffect(() => rememberSection(section), [section]);
  useLayout(); // Reset kijkt naar de indeling
  const index = useMemo(() => settingsIndex(s), [s]);
  const [q, setQ] = useState("");
  const hits = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return index.filter((e) => {
      const hay = `${e.label} ${sectionName(e.section)} ${e.words ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    }).slice(0, 12);
  }, [q, index]);
  useEffect(() => {
    (window as unknown as { __czIndex?: SettingEntry[] }).__czIndex = index;
  }, [index]);
  const go = (e: SettingEntry) => {
    if (e.section !== "workspace") onSection(e.section);
    if (e.tab) showTracksTab(e.tab);
    setQ("");
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`.czwin [data-setting="${e.id}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("cz-flash");
      setTimeout(() => el.classList.remove("cz-flash"), 1400);
    }, 60);
  };
  const reset = RESETS[section];
  const isDefault = reset ? reset.isDefault() : true;

  return (
    <div className="thc tbwin czwin docked" role="dialog" aria-label={CZ.title} data-section={section}>
      <div className="thc-h tbwin-h">
        <b>{CZ.title}</b>
        <button className="b cz-done" data-cz-done onClick={onClose}>{CZ.done}</button>
      </div>
      <WorkspaceBar s={s} />
      <div className="cz-body">
        <nav className="cz-nav">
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
                if (e.key === "Escape" && q) {
                  e.stopPropagation();
                  setQ("");
                }
              }}
            />
          </label>
          {hits.length > 0 && (
            <div className="cz-hits">
              {hits.map((h) => (
                <button key={h.id} data-hit={h.id} onClick={() => go(h)}>
                  <span>{h.label}</span>
                  <small>{sectionName(h.section)}</small>
                </button>
              ))}
            </div>
          )}
          {CUSTOMIZE_SECTIONS.map((id) => (
            <button key={id} className={section === id ? "on" : ""} data-cz={id} onClick={() => onSection(id)}>
              {ICONS[id]}
              <span>{CZ.sections[id]}</span>
            </button>
          ))}
        </nav>
        <div className="cz-main">
          <div className="cz-head">
            <h2>{CZ.sections[section]}</h2>
            {reset && (
              <button className="cz-reset" data-reset={section} disabled={isDefault} title={CZ.resetTip(CZ.sections[section])} onClick={reset.reset}>
                {RESET_ICON}
                <span>{CZ.reset}</span>
              </button>
            )}
          </div>
          {section === "layout" && <LayoutSection s={s} account={account} onClose={onClose} />}
          {section === "toolbar" && <div data-setting="toolbar"><p className="cz-note cz-livehint">{CZ.liveToolbar}</p><ToolbarCustomizerBody s={s} /></div>}
          {section === "headers" && <TracksSection s={s} />}
          {section === "mouse" && <div data-setting="mouse"><MouseSection /></div>}
          {section === "keys" && <div data-setting="keys"><HotkeysPanel s={s} noMouse /></div>}
          {section === "theme" && <ThemeSection s={s} />}
          {section === "prefs" && <PrefsSection s={s} />}
        </div>
      </div>
    </div>
  );
}

const sectionName = (x: CustomizeSection | "workspace") => (x === "workspace" ? CZ.workspace : CZ.sections[x]);

const ICON_SAVE = <svg viewBox="0 0 14 14" aria-hidden><path d="M2.5 2.5h7l2 2v7h-9z" /><path d="M4.5 2.5v3h4v-3M4.5 11.5v-3h5v3" /></svg>;
const ICON_SHARE = <svg viewBox="0 0 14 14" aria-hidden><path d="M7 9V2M4.5 4.5 7 2l2.5 2.5" /><path d="M3 7.5v4h8v-4" /></svg>;
const ICON_BROWSE = <svg viewBox="0 0 14 14" aria-hidden><rect x="2" y="2" width="4" height="4" rx=".6" /><rect x="8" y="2" width="4" height="4" rx=".6" /><rect x="2" y="8" width="4" height="4" rx=".6" /><rect x="8" y="8" width="4" height="4" rx=".6" /></svg>;

/**
 * De workspace bovenin Customize, boven de onderdelen (Jasper, 10-12-2026: "behoort die indeling niet gewoon tot
 * Workspace"): alles wat je hieronder instelt hoort bij de workspace die hier staat. Kiezen, bewaren onder een naam,
 * delen, gedeelde bekijken en een eigen workspace weggooien.
 */
function WorkspaceBar({ s }: { s: StudioDict }) {
  const ws = useWorkspaces();
  const host = customizeHost();
  const all = [...BUILT_IN, ...ws.own];
  const active = all.find((w) => w.id === ws.active);
  const saveAs = async () => {
    const name = await askText(s.wsSaveAsk, { title: s.wsSaveTitle, ok: s.wsSave, cancel: s.askCancel });
    if (name) saveWorkspace(name, host?.studioNow() ?? activeWorkspace().studio, captureNow());
  };
  return (
    <div className="cz-wsbar" data-setting="workspace" title={CZ.wsIntro}>
      <span className="cz-wsl">{CZ.workspace}</span>
      <Select value={ws.active} className="cz-wssel" onChange={(e) => {
        const w = all.find((x) => x.id === e.target.value);
        if (w) applyWorkspace(w, host?.applyStudio);
      }}>
        {all.map((w) => <option key={w.id} value={w.id}>{w.builtIn ? s.wsNames[w.id] ?? w.name : w.name}</option>)}
      </Select>
      <span className="cz-wsbtns">
        <button className="b" data-ws-save title={`${s.wsSaveAs}…`} aria-label={`${s.wsSaveAs}…`} onClick={() => void saveAs()}>{ICON_SAVE}</button>
        <button className="b" data-ws-share title={WS.shareThis} aria-label={WS.shareThis} onClick={() => openSharedWorkspaces("share")}>{ICON_SHARE}</button>
        <button className="b" data-ws-browse title={WS.browseShared} aria-label={WS.browseShared} onClick={() => openSharedWorkspaces("browse")}>{ICON_BROWSE}</button>
        {active && !active.builtIn && (
          <button className="b" data-ws-delete title={s.wsDelete} aria-label={s.wsDelete}
            onClick={async () => (await askConfirm(CZ.wsDeleteAsk(active.name), { ok: s.askDelete, cancel: s.askCancel, danger: true })) && deleteWorkspace(active.id)}>×</button>
        )}
      </span>
    </div>
  );
}

function LayoutSection({ s, account, onClose }: { s: StudioDict; account: boolean; onClose(): void }) {
  const l = useLayout();
  const host = customizeHost();
  return (
    <div className="cz-lay cz-col">
      <Group id="start" title={CZ.general}>
        <div className="laybar cz-laybar">
          <LayoutControls s={s} l={l} />
        </div>
        <small className="cz-note">{account ? s.laySynced : s.layLocal}</small>
      </Group>
      <Group id="panels" title={CZ.panels}>
        {PANELS.map((p) => {
          const at = l.left.includes(p) ? "left" : l.right.includes(p) ? "right" : "hidden";
          const put = (side: "left" | "right" | "hidden") => setLayout(movePanel(layoutNow(), p, side === "hidden" ? null : side));
          return (
            <div key={p} className="cz-pr" data-panel-row={p}>
              <Field name={panelName(p, s)} setting={`panel.${p}`} title={sideOf(l, p) === "left" ? s.layLeft : s.layRight}>
                <Seg values={["left", "right", "hidden"] as const} value={at} label={(v) => (v === "left" ? s.layLeft : v === "right" ? s.layRight : CZ.hidden)} onPick={put} />
              </Field>
            </div>
          );
        })}
        {host && (
          <button
            className="b cz-arrange"
            onClick={() => {
              onClose();
              host.arrangePanels();
            }}
          >{CZ.arrange}</button>
        )}
      </Group>
      <Group id="takes" title={CZ.takes}>
        <CompingRow label={s.compingStyle} />
      </Group>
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

/** Welk onderdeel open is en of het venster open is: state voor StudioMenus. */
export function useCustomizeState(initial: () => CustomizeSection) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<CustomizeSection>(initial);
  return { open, setOpen, section, setSection };
}
