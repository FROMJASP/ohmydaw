"use client";

// Eén Customize-venster (Jasper, 5-12-2026): links de onderdelen, rechts hun instellingen. Wat vroeger losse
// vensters waren (Customize toolbar, Customize track headers, Customize layout, het sneltoetsenvenster met de
// muis, Preferences, workspace bewaren) staat hier. "Workspace" is het geheel van al je aanpassingen.
// Openen: openCustomize(onderdeel) uit src/lib/customize.ts; rechtsklik > Customize… opent op het juiste
// onderdeel. Niet modaal en te verslepen, zodat je de studio ernaast ziet veranderen.

import { useEffect, useState } from "react";
import type { StudioDict } from "@/i18n/studio";
import { CZ } from "@/i18n/customize";
import { CUSTOMIZE_SECTIONS, customizeHost, openAudioSetup, rememberSection, type CustomizeSection } from "@/lib/customize";
import { activeWorkspace, applyWorkspace, BUILT_IN, deleteWorkspace, saveWorkspace, useWorkspaces } from "@/lib/workspace";
import { captureNow } from "@/lib/captureSettings";
import { openSharedWorkspaces } from "@/lib/sharedOpen";
import { WS } from "@/i18n/workspaceShare";
import { layoutNow, movePanel, PANELS, setLayout, sideOf } from "@/lib/layout";
import { SOURCE_URL, DISCORD_URL } from "@/lib/links";
import { CURSOR_PICKER } from "@/lib/cursor";
import { UpdateSettings } from "@/components/UpdateCheck";
import { CursorPicker } from "./CursorPicker";
import { askConfirm, askText } from "./Dialog";
import { HeaderCustomizerBody } from "./HeaderCustomizer";
import { HotkeysPanel, useHotkeys } from "./Hotkeys";
import { LayoutControls, panelName, useLayout } from "./LayoutUI";
import { MouseMappings } from "./MouseMappings";
import { ThemeSection } from "./ThemeWindow";
import { ToolbarCustomizerBody } from "./ToolbarCustomizer";
import { RadialPrefsRow } from "./RadialSettings";
import { useDragWindow } from "./useDragWindow";
import { useEscClose } from "./useEscClose";
import { ExplainToggle } from "./Explain";
import "./customize.css";

const ICONS: Record<CustomizeSection, React.ReactNode> = {
  workspace: <svg viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.2" /><path d="M1.5 5h11M5 5v6.5" /></svg>,
  layout: <svg viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.2" /><path d="M4.5 2.5v9M9.5 2.5v9" /></svg>,
  toolbar: <svg viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.2" /><path d="M1.5 5.2h11" /><path d="M3.5 3.9h1M6 3.9h1" /></svg>,
  headers: <svg viewBox="0 0 14 14"><rect x="1.5" y="3" width="11" height="3" rx=".8" /><rect x="1.5" y="8" width="11" height="3" rx=".8" /></svg>,
  mouse: <svg viewBox="0 0 14 14"><rect x="4" y="1.5" width="6" height="11" rx="3" /><path d="M7 1.5v3.5" /></svg>,
  keys: <svg viewBox="0 0 14 14"><rect x="1.5" y="3.5" width="11" height="7" rx="1.2" /><path d="M3.5 6h1M6.5 6h1M9.5 6h1M4.5 8.5h5" /></svg>,
  theme: <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.2" /><path d="M7 1.8v10.4A5.2 5.2 0 0 0 7 1.8z" className="f" /></svg>,
  prefs: <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="2" /><path d="M7 1.5v2M7 10.5v2M1.5 7h2M10.5 7h2M3.1 3.1l1.4 1.4M9.5 9.5l1.4 1.4M3.1 10.9l1.4-1.4M9.5 4.5l1.4-1.4" /></svg>,
};

export function CustomizeWindow({ s, section, onSection, onClose, account }: {
  s: StudioDict;
  section: CustomizeSection;
  onSection(s: CustomizeSection): void;
  onClose(): void;
  account: boolean;
}) {
  const width = typeof window === "undefined" ? 1300 : Math.min(1300, window.innerWidth - 40);
  const win = useDragWindow("customize", width, () => ({ x: Math.round((window.innerWidth - width) / 2), y: 70 }));
  useEscClose(onClose);
  useEffect(() => rememberSection(section), [section]);

  return (
    <div className="thc tbwin czwin" role="dialog" aria-label={CZ.title} style={{ ...win.style, width }} data-section={section}>
      <div className="thc-h tbwin-h" {...win.handle}>
        <b>{CZ.title}</b>
        <button className="x" title={s.close} aria-label={s.close} onClick={onClose}>×</button>
      </div>
      <div className="cz-body">
        <nav className="cz-nav">
          {CUSTOMIZE_SECTIONS.map((id) => (
            <button key={id} className={section === id ? "on" : ""} data-cz={id} onClick={() => onSection(id)}>
              {ICONS[id]}
              <span>{CZ.sections[id]}</span>
            </button>
          ))}
        </nav>
        <div className="cz-main">
          <h2>{CZ.sections[section]}</h2>
          {section === "workspace" && <WorkspaceSection s={s} />}
          {section === "layout" && <LayoutSection s={s} account={account} onClose={onClose} />}
          {section === "toolbar" && <ToolbarCustomizerBody s={s} />}
          {section === "headers" && <HeaderCustomizerBody s={s} />}
          {section === "mouse" && <MouseSection />}
          {section === "keys" && <HotkeysPanel s={s} noMouse />}
          {section === "theme" && <ThemeSection />}
          {section === "prefs" && <PrefsSection s={s} />}
        </div>
      </div>
    </div>
  );
}

function WorkspaceSection({ s }: { s: StudioDict }) {
  const ws = useWorkspaces();
  const host = customizeHost();
  const saveAs = async () => {
    const name = await askText(s.wsSaveAsk, { title: s.wsSaveTitle, ok: s.wsSave, cancel: s.askCancel });
    if (name) saveWorkspace(name, host?.studioNow() ?? activeWorkspace().studio, captureNow());
  };
  return (
    <div className="cz-ws">
      <p className="cz-note">{CZ.wsIntro}</p>
      <div className="cz-list">
        {[...BUILT_IN, ...ws.own].map((w) => (
          <div key={w.id} className={`cz-row ${ws.active === w.id ? "on" : ""}`} data-ws={w.id}>
            <button className="cz-pick" onClick={() => applyWorkspace(w, host?.applyStudio)}>
              <span className="chk">{ws.active === w.id ? "✓" : ""}</span>
              {w.builtIn ? s.wsNames[w.id] ?? w.name : w.name}
            </button>
            {!w.builtIn && (
              <button
                className="b dark mini"
                title={s.wsDelete}
                onClick={async () => (await askConfirm(CZ.wsDeleteAsk(w.name), { ok: s.askDelete, cancel: s.askCancel, danger: true })) && deleteWorkspace(w.id)}
              >×</button>
            )}
          </div>
        ))}
      </div>
      <div className="cz-btns">
        <button className="b" onClick={() => void saveAs()}>{s.wsSaveAs}…</button>
        <button className="b" data-ws-share onClick={() => openSharedWorkspaces("share")}>{WS.shareThis}</button>
        <button className="b" data-ws-browse onClick={() => openSharedWorkspaces("browse")}>{WS.browseShared}</button>
      </div>
    </div>
  );
}

function LayoutSection({ s, account, onClose }: { s: StudioDict; account: boolean; onClose(): void }) {
  const l = useLayout();
  const host = customizeHost();
  return (
    <div className="cz-lay">
      <div className="laybar cz-laybar">
        <LayoutControls s={s} l={l} />
      </div>
      <h3>{CZ.panels}</h3>
      <div className="cz-list">
        {PANELS.map((p) => {
          const at = l.left.includes(p) ? "left" : l.right.includes(p) ? "right" : null;
          const put = (side: "left" | "right" | null) => setLayout(movePanel(layoutNow(), p, side));
          return (
            <div key={p} className="cz-row" data-panel-row={p}>
              <span className="cz-name">{panelName(p, s)}</span>
              <span className="seg">
                <button className={`b ${at === "left" ? "on" : ""}`} onClick={() => put("left")}>{s.layLeft}</button>
                <button className={`b ${at === "right" ? "on" : ""}`} onClick={() => put("right")}>{s.layRight}</button>
                <button className={`b ${at === null ? "on" : ""}`} onClick={() => put(null)} title={sideOf(l, p) === "left" ? s.layLeft : s.layRight}>{CZ.hidden}</button>
              </span>
            </div>
          );
        })}
      </div>
      {host && (
        <button
          className="b"
          onClick={() => {
            onClose();
            host.arrangePanels();
          }}
        >{CZ.arrange}</button>
      )}
      <small className="cz-note">{account ? s.laySynced : s.layLocal}</small>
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
    <div className="prefs legacy cz-prefs">
      <ExplainToggle />
      <section className="cz-audio">
        <button type="button" className="b" data-audio-setup onClick={openAudioSetup}>{s.audioSetup}</button>
      </section>
      <UpdateSettings />
      <RadialPrefsRow keyLabel={hot.label("radialMenu")} />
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
