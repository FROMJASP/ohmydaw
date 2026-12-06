"use client";

// De indeling van de studio aanpassen: het View-menu (panelen aan en uit,
// spoorkoppen rechts), de aanpas-stand (panelen slepen of verzetten, templates,
// accentkleur, exporteren en importeren) en hetzelfde in Preferences.

import { cleanOpens } from "@/lib/rack";
import { RACK } from "@/i18n/rack";
import { WIN } from "@/i18n/windows";
import { NOTES } from "@/i18n/notes";
import { Select } from "./Select";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { StudioDict } from "@/i18n/studio";
import {
  cleanLayout, defaultLayout, exportLayout, hidden, importLayout, layoutNow, LAYOUT_TEMPLATES, movePanel,
  setLayout, subscribeLayout, togglePanel, type Accent, type Layout, type LayoutTemplate, type PanelId,
  PANEL_WIDTHS, type SizedPanel, sideOf,
} from "@/lib/layout";

import { announceMenu, onOtherMenu } from "@/lib/menus";
import { applyWorkspace, BUILT_IN, deleteWorkspace, useWorkspaces, type WorkspaceStudio } from "@/lib/workspace";
import { setStudioHost } from "@/lib/sharedOpen";

const SERVER = defaultLayout();
export function useLayout(): Layout {
  return useSyncExternalStore(subscribeLayout, layoutNow, () => SERVER);
}

export const ACCENT_SWATCH: Record<Accent, string> = { neutral: "#d6d6da", blue: "#3d6fd1", green: "#4fcf7f", orange: "#f08a3c", purple: "#9273e6" };

export function panelName(p: PanelId, s: StudioDict) {
  return p === "tracks" ? s.layTracks : p === "inspector" ? s.layInspector : p === "browser" ? s.viewBrowser : p === "notes" ? NOTES.title : s.layPanel;
}

/** Het View-menu in de kopbalk. */
export function ViewMenu({ s, onCustomize, windows, capture, workspace, hk }: { s: StudioDict; onCustomize(): void; windows?: { edit(): void; mix(): void }; capture?: { on: boolean; toggle(): void }; workspace?: { apply(w: WorkspaceStudio): void; now(): WorkspaceStudio }; hk: (cmd: "inspector" | "toggleTracks" | "togglePanel" | "toggleBrowser" | "toggleNotes" | "customizeLayout") => { label: string; props: Record<string, unknown> } }) {
  const l = useLayout();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => onOtherMenu("view", () => setOpen(false)), []);
  useEffect(() => {
    if (!open) return;
    announceMenu("view");
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, [open]);
  const shown = (p: PanelId) => l.left.includes(p) || l.right.includes(p);
  const item = (p: PanelId, cmd: "inspector" | "toggleTracks" | "togglePanel" | "toggleBrowser" | "toggleNotes", label: string) => {
    const h = hk(cmd);
    return (
      <button {...h.props} onClick={() => setLayout(togglePanel(l, p))}>
        <span className="chk">{shown(p) ? "✓" : ""}</span>
        {label}
        <kbd>{h.label}</kbd>
      </button>
    );
  };
  const cz = hk("customizeLayout");
  const ws = useWorkspaces();
  // Gedeelde workspaces zetten ook linialen, raster en Click van het project (sharedTry.ts).
  const wsRef = useRef(workspace);
  useEffect(() => {
    wsRef.current = workspace;
  });
  useEffect(() => {
    if (!wsRef.current) return;
    setStudioHost({ apply: (st) => wsRef.current?.apply(st), now: () => wsRef.current!.now() });
    return () => setStudioHost(null);
  }, [!!workspace]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="mw" ref={ref}>
      <button className={`m ${open ? "on" : ""}`} onClick={() => setOpen((v) => !v)}>{s.viewMenu}</button>
      {open && (
        <span className="drop viewdrop" onClick={() => setOpen(false)}>
          {workspace && (
            <>
              <span className="dtitle">{s.wsTitle}</span>
              {[...BUILT_IN, ...ws.own].map((w) => (
                <button key={w.id} className="wsrow" onClick={() => applyWorkspace(w, workspace.apply)}>
                  <span className="chk">{ws.active === w.id ? "✓" : ""}</span>
                  {w.builtIn ? (s.wsNames as Record<string, string>)[w.id] ?? w.name : w.name}
                  {!w.builtIn && (
                    <span
                      className="wsdel"
                      title={s.wsDelete}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteWorkspace(w.id);
                      }}
                    >
                      ×
                    </span>
                  )}
                </button>
              ))}
              <hr />
            </>
          )}
          <span className="dtitle">{s.viewShow}</span>
          {item("tracks", "toggleTracks", s.layTracks)}
          {item("inspector", "inspector", s.viewInspector)}
          {item("browser", "toggleBrowser", s.viewBrowser)}
          {item("notes", "toggleNotes", NOTES.title)}
          {item("panel", "togglePanel", s.viewPanel)}
          {capture && (
            <button onClick={capture.toggle}>
              <span className="chk">{capture.on ? "✓" : ""}</span>
              {s.captureShow}
            </button>
          )}
          {windows && (
            <>
              <button onClick={windows.edit}>
                <span className="chk" />
                {WIN.newEdit}
              </button>
              <button onClick={windows.mix}>
                <span className="chk" />
                {WIN.newMix}
              </button>
            </>
          )}
          <hr />
          <span className="dtitle">{s.viewDisplay}</span>
          <button onClick={() => setLayout({ ...l, vertical: !l.vertical })}>
            <span className="chk">{l.vertical ? "✓" : ""}</span>
            {s.viewVertical}
          </button>
          <button onClick={() => setLayout({ ...l, waveform: (l.waveform ?? "db") === "db" ? "linear" : "db" })}>
            <span className="chk">{(l.waveform ?? "db") === "db" ? "✓" : ""}</span>
            {s.viewWaveDb}
          </button>
          {/* Hoe inserts en de mixer opengaan (docs/rack.md), per workspace. */}
          <button onClick={() => setLayout({ ...l, opens: { ...cleanOpens(l.opens), insert: cleanOpens(l.opens).insert === "rack" ? "window" : "rack" } })}>
            <span className="chk">{cleanOpens(l.opens).insert === "rack" ? "✓" : ""}</span>
            {RACK.insertRack}
          </button>
          <button onClick={() => setLayout({ ...l, opens: { ...cleanOpens(l.opens), mixer: cleanOpens(l.opens).mixer === "window" ? "view" : "window" } })}>
            <span className="chk">{cleanOpens(l.opens).mixer === "window" ? "✓" : ""}</span>
            {RACK.mixerWindow}
          </button>
          <hr />
          <button {...cz.props} onClick={onCustomize}>
            <span className="chk" />
            {s.cmds.customizeLayout}…
            <kbd>{cz.label}</kbd>
          </button>
        </span>
      )}
    </span>
  );
}

/** Templates, spoorkoppen, accentkleur, bestand: in de aanpas-balk (View > Customize layout). */
export function LayoutControls({ s, l }: { s: StudioDict; l: Layout }) {
  const file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <label className="lc" data-setting="layout.template">
        <span>{s.layTemplate}</span>
        <Select
          value=""
          onChange={(e) => {
            const t = e.target.value as LayoutTemplate;
            if (t) setLayout({ ...l, ...LAYOUT_TEMPLATES[t].parts });
          }}
        >
          <option value="">{s.layPick}</option>
          {(Object.keys(LAYOUT_TEMPLATES) as LayoutTemplate[]).map((t) => (
            <option key={t} value={t}>{LAYOUT_TEMPLATES[t].name}</option>
          ))}
        </Select>
      </label>
      <span className="lc files" data-setting="layout.files">
        <button
          className="b dark"
          onClick={() => {
            const url = URL.createObjectURL(exportLayout(l));
            const a = document.createElement("a");
            a.href = url;
            a.download = "ohmydaw-layout.json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >{s.layExport}</button>
        <button className="b dark" onClick={() => file.current?.click()}>{s.layImport}</button>
        <button className="b dark" onClick={() => setLayout({ ...cleanLayout(null), accent: l.accent })}>{s.layReset}</button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            importLayout(f).then((x) => { setErr(null); setLayout(x); }).catch(() => setErr(s.layImportBad));
          }}
        />
        {err && <small className="err">{err}</small>}
      </span>
    </>
  );
}

/** De balk bovenin in de aanpas-stand. */
export function LayoutBar({ s, onDone, account }: { s: StudioDict; onDone(): void; account: boolean }) {
  const l = useLayout();
  const off = hidden(l);
  return (
    <div className="laybar">
      <b>{s.layCustomize}</b>
      <LayoutControls s={s} l={l} />
      {off.length > 0 && (
        <span className="lc">
          <span>{s.layHidden}</span>
          {off.map((p) => (
            <button key={p} className="b dark" onClick={() => setLayout(togglePanel(l, p))}>+ {panelName(p, s)}</button>
          ))}
        </span>
      )}
      <small className="sync">{account ? s.laySynced : s.layLocal}</small>
      <button className="b on done" onClick={onDone}>{s.layDone}</button>
    </div>
  );
}

/**
 * Over een paneel in de aanpas-stand: zijn naam, verzetten en verbergen, en
 * slepen (laat los aan de linker- of rechterkant van de studio).
 */
export function PanelOverlay({ p, s }: { p: PanelId; s: StudioDict }) {
  const l = useLayout();
  const side = l.left.includes(p) ? "left" : "right";
  const list = side === "left" ? l.left : l.right;
  const i = list.indexOf(p);
  return (
    <div
      className="layov"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/ohmydaw-panel", p);
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <span className="grip">⠿</span>
      <b>{panelName(p, s)}</b>
      <span className="row">
        <button className="b dark" title={s.layMoveLeft} onClick={() => setLayout(side === "left" ? movePanel(l, p, "left", Math.max(0, i - 1)) : i === 0 ? movePanel(l, p, "left") : movePanel(l, p, "right", i - 1))}>←</button>
        <button className="b dark" title={s.layMoveRight} onClick={() => setLayout(side === "right" ? movePanel(l, p, "right", i + 1) : i === list.length - 1 ? movePanel(l, p, "right", 0) : movePanel(l, p, "left", i + 1))}>→</button>
        <button className="b dark" title={s.layHide} onClick={() => setLayout(movePanel(l, p, null))}>×</button>
      </span>
    </div>
  );
}

/** Een plek om een gesleept paneel los te laten: buiten aan een kant, of binnen naast de tijdlijn. */
export function DropZone({ side, inner = false, s }: { side: "left" | "right"; inner?: boolean; s: StudioDict }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`layzone ${side} ${inner ? "inner" : ""} ${over ? "over" : ""}`}
      style={{ order: side === "left" ? (inner ? 49 : -1) : inner ? 51 : 999 }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("text/ohmydaw-panel")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const p = e.dataTransfer.getData("text/ohmydaw-panel") as PanelId;
        if (!p) return;
        e.preventDefault();
        const l = layoutNow();
        // Buiten links is plek 0, binnen links het eind; binnen rechts plek 0, buiten rechts het eind.
        const outer = !inner;
        setLayout(movePanel(l, p, side, side === "left" ? (outer ? 0 : undefined) : outer ? undefined : 0));
      }}
    >
      <span>{side === "left" ? s.layDropLeft : s.layDropRight}</span>
    </div>
  );
}

/** Preferences > Layout. */
/**
 * Een smalle rand waar een verborgen paneel zit: klik en het is terug. Zo raak je
 * een paneel nooit kwijt, ook als je het View-menu niet kent.
 */
let railDragged = 0;

export function PanelRail({ side, s, start, only }: {
  side: "left" | "right";
  s: StudioDict;
  /** Alleen deze panelen (het Mix-venster kent alleen de browser). */
  only?: PanelId[];
  /** Slepen aan een verborgen paneel zet het waar je het loslaat. */
  start?: (p: PanelId, fromRail: boolean) => (e: React.PointerEvent<HTMLElement>) => void;
}) {
  const l = useLayout();
  // De rand van een verborgen paneel staat aan de kant waar het laatst stond.
  const off = hidden(l).filter((p) => sideOf(l, p) === side && (!only || only.includes(p)));
  if (!off.length) return null;
  return (
    <div className={`prail ${side}`} style={{ order: side === "left" ? -1 : 999 }}>
      {off.map((p) => (
        <button
          key={p}
          title={s.showPanel(panelName(p, s))}
          onPointerDown={start?.(p, true)}
          onClick={() => performance.now() - railDragged > 300 && setLayout(togglePanel(l, p))}
        >
          <span>{p === "tracks" ? s.tracks : p === "inspector" ? s.layInspectorShort : p === "browser" ? s.layBrowserShort : p === "notes" ? NOTES.title : s.layPanelShort}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Een paneel aan zijn kop verslepen, zoals een tabblad in een browser: een spook
 * volgt de muis, de andere panelen schuiven al opzij naar waar het komt, en bij
 * loslaten blijft het daar. Geeft de voorlopige indeling (of null) en een functie
 * voor op de kop.
 */
export function usePanelDrag(s: StudioDict) {
  const [drag, setDrag] = useState<{ p: PanelId; x: number; y: number; preview: Layout } | null>(null);
  const start = (p: PanelId, fromRail = false) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (!fromRail && (e.target as Element).closest("button, input, select"))) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let on = false;
    const main = (e.currentTarget as HTMLElement).closest(".main") as HTMLElement | null;
    // Waar alles stond toen je begon: de panelen schuiven tijdens het slepen, dus
    // meten aan wat er nu staat laat de plek heen en weer springen.
    const at = new Map<string, DOMRect>();
    main?.querySelectorAll<HTMLElement>("[data-panel]").forEach((el) => at.set(el.dataset.panel!, el.getBoundingClientRect()));
    const editBox = main?.querySelector<HTMLElement>(".edit")?.getBoundingClientRect();
    const mid = editBox ? editBox.left + editBox.width / 2 : window.innerWidth / 2;
    const target = (x: number): Layout => {
      const l = layoutNow();
      const edge = 90;
      // Tegen de rand van het venster: altijd helemaal buiten.
      if (x > window.innerWidth - edge) return movePanel(l, p, "right");
      if (x < edge) return movePanel(l, p, "left", 0);
      const side = x < mid ? "left" : "right";
      const others = (side === "left" ? l.left : l.right).filter((q) => q !== p);
      let index = others.length;
      for (let i = 0; i < others.length; i++) {
        const r = at.get(others[i]);
        if (r && x < r.left + r.width / 2) {
          index = i;
          break;
        }
      }
      return movePanel(l, p, side, index);
    };
    const move = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      on = true;
      document.body.classList.add("panel-dragging");
      setDrag({ p, x: ev.clientX, y: ev.clientY, preview: target(ev.clientX) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("panel-dragging");
      if (on) {
        setLayout(target(ev.clientX));
        // De klik die na het loslaten komt opent het paneel niet nog eens.
        railDragged = performance.now();
      }
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const ghost = drag ? (
    <div className="pghost" style={{ left: drag.x + 14, top: drag.y + 10 }}>
      <span className="grip">⠿</span>
      {panelName(drag.p, s)}
    </div>
  ) : null;
  return { preview: drag?.preview ?? null, dragging: drag?.p ?? null, start, ghost };
}

/**
 * Panelen glijden naar hun nieuwe plek (FLIP): onthoud waar ze stonden, en laat
 * ze vanaf daar naar de nieuwe plek schuiven als de volgorde verandert.
 */
export function useSlidePanels(key: string) {
  const last = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const els = document.querySelectorAll<HTMLElement>("[data-panel]");
    const next = new Map<string, number>();
    els.forEach((el) => {
      const id = el.dataset.panel!;
      const x = el.getBoundingClientRect().left;
      next.set(id, x);
      const was = last.current.get(id);
      if (was !== undefined && Math.abs(was - x) > 1) {
        el.animate([{ transform: `translateX(${was - x}px)` }, { transform: "translateX(0)" }], { duration: 180, easing: "cubic-bezier(.2,.7,.2,1)" });
      }
    });
    last.current = next;
  }, [key]);
}

/**
 * De rand van een paneel aan de kant van de tijdlijn: slepen maakt het breder of
 * smaller, dubbelklik zet de standaard terug. Tijdens het slepen verandert alleen
 * de breedte op het scherm; bij loslaten komt hij in de indeling (en het account).
 */
export function PanelResizer({ p, side, s }: { p: SizedPanel; side: "left" | "right"; s: StudioDict }) {
  return (
    <div
      className={`pres ${side === "left" ? "r" : "l"}`}
      title={s.resizePanel}
      onDoubleClick={() => {
        const l = layoutNow();
        const w = { ...(l.widths ?? {}) };
        delete w[p];
        setLayout({ ...l, widths: w });
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const panel = e.currentTarget.parentElement;
        if (!panel) return;
        const x0 = e.clientX;
        const w0 = panel.getBoundingClientRect().width;
        const { min, max } = PANEL_WIDTHS[p];
        let w = w0;
        document.body.classList.add("panel-resizing");
        const move = (ev: PointerEvent) => {
          w = Math.round(Math.max(min, Math.min(max, w0 + (ev.clientX - x0) * (side === "left" ? 1 : -1))));
          panel.style.width = `${w}px`;
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          document.body.classList.remove("panel-resizing");
          const l = layoutNow();
          setLayout({ ...l, widths: { ...(l.widths ?? {}), [p]: w } });
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    />
  );
}
