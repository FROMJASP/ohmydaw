"use client";

// Het venster Keys (23-12-2026, Jasper: "mega overweldigend ... categoriseerd, zoek mogelijkheid"): links de categorieën,
// bovenaan zoeken en de set, rechts één rustige lijst. Een klik op een toets vervangt hem; + en × verschijnen bij
// aanwijzen. Zoeken gaat over alle categorieën, ook op de toets zelf. MIDI, het radial menu en scripts zijn eigen
// pagina's. De categorie van een commando staat in keyCategories.ts, de korte namen in i18n/keys.ts.

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatCombo, TEMPLATES, type CommandId, type TemplateId } from "@/lib/hotkeys";
import { commandsIn, KEY_CATS, keyMatches, type KeyCat } from "@/lib/keyCategories";
import { KEYS } from "@/i18n/keys";
import type { StudioDict } from "@/i18n/studio";
import { MidiMappings, useHotkeys } from "./Hotkeys";
import { RadialSection } from "./RadialSettings";
import { ScriptsSection } from "./ScriptsSection";
import { ContextMenu, useContextMenu } from "./ContextMenu";
import { askConfirm, askText } from "./Dialog";
import { Select } from "./Select";
import "./keys.css";

type Page = KeyCat | keyof typeof KEYS.more;
const MORE = Object.keys(KEYS.more) as (keyof typeof KEYS.more)[];
const isMarker = (c: CommandId) => /^goToMarker\d$/.test(c);

/** Een combinatie als losse toetsjes: "Ctrl+Shift+L" is drie, op de Mac één teken per toets. */
function Caps({ combo, mac }: { combo: string; mac: boolean }) {
  const text = formatCombo(combo, mac);
  const parts = mac ? (text.match(/[⌃⌥⇧⌘]|[^⌃⌥⇧⌘]+/g) ?? [text]) : text.split(/\+(?=.)/);
  return <>{parts.map((x, i) => <kbd key={i}>{x}</kbd>)}</>;
}

export function KeysPanel({ s }: { s: StudioDict }) {
  const api = useHotkeys();
  const ctx = useContextMenu();
  const [page, setPage] = useState<Page>("playback");
  const [q, setQ] = useState("");
  const [markers, setMarkers] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const short = s.appMenu.short as Partial<Record<CommandId, string>>;
  const nameOf = (c: CommandId) => KEYS.names[c] ?? short[c]?.replace(/…$/, "") ?? s.cmds[c];
  const query = q.trim();
  const go = (p: Page) => {
    setQ("");
    setPage(p);
    list.current?.scrollTo(0, 0);
  };

  const manage = (e: React.MouseEvent) => {
    const set = api.active;
    ctx.open(e, [
      ...(Object.keys(TEMPLATES) as TemplateId[]).map((t) => ({ label: KEYS.newLike(TEMPLATES[t].name), onClick: () => api.createSet(TEMPLATES[t].name, t) })),
      { kind: "sep" },
      { label: KEYS.rename, onClick: () => void askText(KEYS.renameAsk, { title: KEYS.rename.replace("…", ""), ok: KEYS.renameOk, cancel: s.askCancel, value: set.name }).then((n) => n?.trim() && api.renameSet(set.id, n.trim())) },
      { label: KEYS.reset(TEMPLATES[set.template].name), onClick: () => void askConfirm(s.hkResetAsk, { ok: s.hkReset, cancel: s.askCancel }).then((y) => y && api.resetSet(set.id)) },
      { label: KEYS.del, disabled: api.sets.length < 2, onClick: () => void askConfirm(s.hkDeleteAsk(set.name), { danger: true, ok: s.askDelete, cancel: s.askCancel }).then((y) => y && api.deleteSet(set.id)) },
    ]);
  };

  const row = (c: CommandId) => {
    const live = api.listening === c;
    const keys = api.keys(c);
    const name = nameOf(c);
    return (
      <div key={c} className={`row ${live ? "listening" : ""} ${keys.length ? "" : "nokey"}`} data-key-row={c}>
        <span className="nm" title={s.cmds[c] !== name ? s.cmds[c] : undefined}>{name}</span>
        <span className="chips">
          {(!live || api.addMode) && keys.map((k) => (
            <span key={k} className="chip">
              <button className="key" data-hk-ui title={s.hkChangeKey} onClick={() => api.listen(c, "replace", keys.length > 1 ? k : undefined)}><Caps combo={k} mac={api.mac} /></button>
              <button className="x" data-hk-ui title={s.hkRemove} aria-label={s.hkRemove} onClick={() => api.removeBinding(c, k)}>×</button>
            </span>
          ))}
          {live ? (
            <button className="key live" data-hk-ui onClick={() => api.listen(null)}>{s.hkPressShort}</button>
          ) : (
            <button className="key add" data-hk-ui title={KEYS.add} aria-label={KEYS.add} onClick={() => api.listen(c, "add")}>+</button>
          )}
        </span>
      </div>
    );
  };
  const rows = (cat: KeyCat) => {
    const all = commandsIn(cat);
    if (query) return all.filter((c) => keyMatches(query, [nameOf(c), s.cmds[c], KEYS.cats[cat], ...api.keys(c).flatMap((k) => [formatCombo(k, api.mac), k.replace("Mod", api.mac ? "Cmd" : "Ctrl")])])).map(row);
    const nine = all.filter(isMarker);
    return [
      ...all.filter((c) => !isMarker(c)).map(row),
      ...(nine.length ? [
        <button key="nine" className="fold" aria-expanded={markers} onClick={() => setMarkers((v) => !v)}><i>{markers ? "▾" : "▸"}</i>{KEYS.markers}</button>,
        ...(markers ? nine.map(row) : []),
      ] : []),
    ];
  };
  const found = query ? KEY_CATS.map((cat) => [cat, rows(cat)] as const).filter(([, r]) => r.length) : [];

  return (
    <div className="hkpanel keys2">
      <div className="k-top">
        <label className="k-search">
          <svg viewBox="0 0 14 14" aria-hidden><circle cx="6" cy="6" r="3.8" /><path d="m9 9 3.2 3.2" /></svg>
          <input
            value={q}
            placeholder={KEYS.search}
            aria-label={KEYS.search}
            spellCheck={false}
            data-noemoji
            onChange={(e) => { setQ(e.target.value); list.current?.scrollTo(0, 0); }}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || !q) return;
              e.stopPropagation();
              setQ("");
            }}
          />
          {q && <button className="x" title={KEYS.clear} aria-label={KEYS.clear} onClick={() => setQ("")}>×</button>}
        </label>
        <Select value={api.active.id} title={KEYS.set} className="k-set" onChange={(e) => api.setActive(e.target.value)}>
          {api.sets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
        <button className="b dark k-more" title={KEYS.menu} aria-label={KEYS.menu} onClick={manage}>⋯</button>
      </div>
      <div className="k-body">
        <nav className="k-nav">
          {KEY_CATS.map((c) => (
            <button key={c} data-cat={c} className={!query && page === c ? "on" : ""} aria-current={!query && page === c} onClick={() => go(c)}>{KEYS.cats[c]}</button>
          ))}
          <hr />
          {MORE.map((c) => (
            <button key={c} data-cat={c} className={!query && page === c ? "on" : ""} aria-current={!query && page === c} onClick={() => go(c)}>{KEYS.more[c]}</button>
          ))}
        </nav>
        <div className="k-list" ref={list}>
          {query ? (
            found.length ? found.map(([cat, r]) => <section key={cat}><h3>{KEYS.cats[cat]}</h3>{r}</section>) : <p className="hint">{KEYS.none}</p>
          ) : page === "midimap" ? <MidiMappings s={s} />
            : page === "radial" ? <RadialSection s={s} api={api} />
            : page === "scripts" ? <ScriptsSection mac={api.mac} commandFor={api.commandFor} cmdName={(c) => s.cmds[c]} />
            : (
              <section>
                <h3>{KEYS.cats[page]}</h3>
                {rows(page)}
                {page === "midi" && <div className="row"><span className="nm">{s.hkTypeChord}</span><span className="chips"><span className="key fixed"><kbd>A</kbd>…<kbd>G</kbd></span></span></div>}
                {page === "app" && <div className="row"><span className="nm">{s.hkCancelKey}</span><span className="chips"><span className="key fixed"><kbd>Esc</kbd></span></span></div>}
              </section>
            )}
        </div>
      </div>
      {ctx.menu && createPortal(<ContextMenu menu={ctx.menu} onClose={ctx.close} />, document.querySelector(".studio") ?? document.body)}
    </div>
  );
}
