"use client";
// De emoji-kiezer, voor de hele studio (docs/notes.md). Eén kiezer tegelijk, aangestuurd via
// `emojiPicker.open(...)`. De focus blijft altijd in het tekstveld of de editor: een hernoemveld
// dat bij blur vastlegt sluit anders. Typen in de volle kiezer zoekt, pijltjes kiezen, Enter zet,
// Esc sluit. In de stand "suggest" (`:naam` zoals Slack) typt de tekst zelf de zoekvraag.
//
// `EmojiInputs` zet emoji in elk gewoon tekstveld: een knopje rechts in het veld zolang het focus
// heeft, `:naam` aanvullen, en het commando `emoji` (sneltoets) opent de kiezer bij de cursor.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { EMOJI_GROUP_IDS, GROUP_ICON, colonQuery, emojiNow, loadEmoji, recentEmoji, rememberEmoji, searchEmoji, type Emoji, type EmojiGroup } from "@/lib/emoji";
import { comboOf } from "@/lib/hotkeys";
import { NOTES } from "@/i18n/notes";
import "./notes.css";

export interface Anchor {
  x: number;
  y: number;
  /** Hoogte van wat de kiezer aanwijst (regel of veld): de kiezer komt eronder, of erboven als dat niet past. */
  h: number;
}
interface Req {
  anchor: Anchor;
  mode: "full" | "suggest";
  query: string;
  onPick(e: string): void;
  onClose?(): void;
  owner: unknown;
}

let req: Req | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export const emojiPicker = {
  open(r: Req) {
    if (req && req.owner !== r.owner) req.onClose?.();
    req = r;
    void loadEmoji().then(emit);
    emit();
  },
  /** Zoekvraag of plek bijwerken zonder opnieuw te openen (stand suggest). */
  update(owner: unknown, query: string, anchor?: Anchor) {
    if (!req || req.owner !== owner) return;
    req = { ...req, query, anchor: anchor ?? req.anchor };
    emit();
  },
  /** De kiezer sluiten zonder onClose: er is net gekozen. */
  take(): Req | null {
    const r = req;
    req = null;
    emit();
    return r;
  },
  close(owner?: unknown) {
    if (!req || (owner !== undefined && req.owner !== owner)) return;
    const r = req;
    req = null;
    r.onClose?.();
    emit();
  },
  isOpen: (owner?: unknown) => !!req && (owner === undefined || req.owner === owner),
};
const useReq = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => req, () => null);

const COLS = 9;

/** De kiezer: altijd gemount (in HotkeysProvider), tekent alleen als er een verzoek is. */
export function EmojiPicker() {
  const r = useReq();
  const [list, setList] = useState<Emoji[] | null>(emojiNow());
  const [hover, setHover] = useState<Emoji | null>(null);
  const [group, setGroup] = useState<EmojiGroup | "recent">("recent");
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (r && !list) void loadEmoji().then(setList);
  }, [r, list]);
  const query = r?.query ?? "";
  const recent = useMemo(() => (r ? recentEmoji() : []), [r]);
  const byChar = useMemo(() => new Map((list ?? []).map((x) => [x.e, x])), [list]);
  const shown = useMemo(() => {
    if (!list || !r) return [];
    if (r.mode === "suggest") return searchEmoji(list, query, 8);
    if (query) return searchEmoji(list, query, 400);
    return list;
  }, [list, r, query]);
  const recentList = useMemo(() => recent.map((e) => byChar.get(e) ?? { e, name: "", words: [], group: "smileys" as const }), [recent, byChar]);
  // In de volle kiezer zonder zoekvraag: eerst recent, dan alles (de pijltjes lopen door beide).
  const flat = useMemo(() => (r?.mode === "full" && !query ? [...recentList, ...shown] : shown), [r, query, recentList, shown]);
  // Een nieuwe zoekvraag of een ander veld begint weer bovenaan.
  const resetKey = `${query}|${r?.mode}`;
  const [act, setAct] = useState({ k: "", i: 0 });
  const active = act.k === resetKey ? act.i : 0;
  const setActive = (f: number | ((i: number) => number)) =>
    setAct((a) => {
      const k = live.current.resetKey;
      const cur = a.k === k ? a.i : 0;
      return { k, i: typeof f === "function" ? f(cur) : f };
    });

  const pick = (x: Emoji | undefined) => {
    if (!x) return;
    const cur = emojiPicker.take();
    if (!cur) return;
    rememberEmoji(x.e);
    cur.onPick(x.e);
  };
  const live = useRef({ flat, active, pick, resetKey });
  useLayoutEffect(() => {
    live.current = { flat, active, pick, resetKey };
  });

  // Toetsen terwijl de kiezer open is: voor de editor en het tekstveld (capture).
  useEffect(() => {
    if (!r) return;
    const key = (e: KeyboardEvent) => {
      const { flat: f, active: a, pick: p } = live.current;
      const cur = req;
      if (!cur) return;
      const take = () => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      };
      const step = cur.mode === "suggest" ? 1 : COLS;
      if (e.key === "Escape") return take(), emojiPicker.close();
      if (e.key === "Enter" || (e.key === "Tab" && cur.mode === "suggest")) {
        if (!f.length) return cur.mode === "full" ? (take(), emojiPicker.close()) : undefined;
        return take(), p(f[a]);
      }
      if (e.key === "ArrowDown") return take(), setActive((i) => Math.min(f.length - 1, i + step));
      if (e.key === "ArrowUp") return take(), setActive((i) => Math.max(0, i - step));
      if (cur.mode === "full" && e.key === "ArrowRight") return take(), setActive((i) => Math.min(f.length - 1, i + 1));
      if (cur.mode === "full" && e.key === "ArrowLeft") return take(), setActive((i) => Math.max(0, i - 1));
      if (cur.mode !== "full" || e.metaKey || e.ctrlKey) return;
      // Typen zoekt (de focus blijft in het veld, dus hier vangen).
      if (e.key === "Backspace") return take(), emojiPicker.update(cur.owner, cur.query.slice(0, -1));
      if (e.key.length === 1) return take(), emojiPicker.update(cur.owner, cur.query + e.key);
    };
    const away = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.(".emojipick, .emojibtn")) emojiPicker.close();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", away, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", away, true);
    };
  }, [r]);

  // Het gekozen vakje in beeld houden.
  useEffect(() => {
    gridRef.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!r || typeof document === "undefined") return null;
  const suggest = r.mode === "suggest";
  const W = suggest ? 240 : 332;
  const H = suggest ? Math.min(8, Math.max(1, flat.length)) * 26 + 8 : 340;
  const below = r.anchor.y + r.anchor.h + 4;
  const top = below + H > window.innerHeight - 8 ? Math.max(8, r.anchor.y - H - 4) : below;
  const left = Math.max(8, Math.min(r.anchor.x, window.innerWidth - W - 8));
  const keep = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();
  const cell = (x: Emoji, i: number) => (
    <span key={`${i}:${x.e}`} data-emoji={x.e} className={`ecell ${i === active ? "on" : ""}`} title={x.name ? `:${x.name}:` : undefined} onPointerEnter={() => setHover(x)} onClick={() => pick(x)}>
      {x.e}
    </span>
  );

  if (suggest) {
    if (!list) return null;
    if (!flat.length) return null;
    return createPortal(
      <div className="emojipick suggest" style={{ left, top, width: W }} onPointerDown={keep} onMouseDown={keep}>
        {flat.map((x, i) => (
          <div key={x.e} data-emoji={x.e} className={`erow ${i === active ? "on" : ""}`} onPointerEnter={() => setActive(i)} onClick={() => pick(x)}>
            <span className="eglyph">{x.e}</span>
            <span className="ename">:{x.name}:</span>
          </div>
        ))}
      </div>,
      document.body,
    );
  }

  // Volle kiezer: zoekregel, groepen, raster, onderin wat je aanwijst.
  const jump = (g: EmojiGroup | "recent") => {
    setGroup(g);
    if (query) emojiPicker.update(r.owner, "");
    requestAnimationFrame(() => gridRef.current?.querySelector(`[data-g="${g}"]`)?.scrollIntoView({ block: "start" }));
  };
  const foot = hover ?? flat[active];
  let n = 0;
  return createPortal(
    <div className="emojipick full" style={{ left, top, width: W, height: H }} onPointerDown={keep} onMouseDown={keep}>
      <div className="esearch">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
          <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        {query ? <span className="q">{query}</span> : <span className="ph">{NOTES.searchEmoji}</span>}
        <span className="caret" />
      </div>
      <div className="egroups">
        {(["recent", ...EMOJI_GROUP_IDS] as const).map((g) => (
          <span key={g} className={`eg ${group === g && !query ? "on" : ""}`} title={NOTES.groups[g]} onClick={() => jump(g)}>
            {g === "recent" ? "🕘" : GROUP_ICON[g]}
          </span>
        ))}
      </div>
      <div className="egrid" ref={gridRef}>
        {!list && <div className="eempty">…</div>}
        {list && query && !flat.length && <div className="eempty">{NOTES.noEmoji}</div>}
        {list && query && <div className="ecells">{flat.map((x, i) => cell(x, i))}</div>}
        {list && !query && (
          <>
            {recentList.length > 0 && (
              <>
                <div className="ehead" data-g="recent">{NOTES.groups.recent}</div>
                <div className="ecells">{recentList.map((x) => cell(x, n++))}</div>
              </>
            )}
            {EMOJI_GROUP_IDS.map((g) => (
              <div key={g}>
                <div className="ehead" data-g={g}>{NOTES.groups[g]}</div>
                <div className="ecells">{shown.filter((x) => x.group === g).map((x) => cell(x, n++))}</div>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="efoot">
        {foot && (
          <>
            <span className="big">{foot.e}</span>
            <span className="ename">{foot.name ? `:${foot.name}:` : ""}</span>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---- elk tekstveld

/** Velden die emoji krijgen: gewone tekst, niet getallen, wachtwoorden of de editor (die doet het zelf). */
export function emojiField(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled && !el.closest("[data-noemoji]");
  if (!(el instanceof HTMLInputElement)) return false;
  const type = (el.getAttribute("type") ?? "text").toLowerCase();
  if (type !== "text" && type !== "search") return false;
  if (el.readOnly || el.disabled) return false;
  if (el.inputMode === "numeric" || el.inputMode === "decimal") return false;
  return !el.closest("[data-noemoji]");
}

/** Tekst in een veld zetten zoals typen dat doet (React ziet het als een gewone wijziging). */
export function insertInField(el: HTMLInputElement | HTMLTextAreaElement, text: string, from: number, to: number) {
  el.focus();
  el.setRangeText(text, from, to, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const rectOf = (el: Element): Anchor => {
  const b = el.getBoundingClientRect();
  return { x: b.left, y: b.top, h: b.height };
};

/** Open de volle kiezer voor een veld, op de cursor. */
export function pickForField(el: HTMLInputElement | HTMLTextAreaElement) {
  const from = el.selectionStart ?? el.value.length;
  const to = el.selectionEnd ?? from;
  emojiPicker.open({ owner: el, mode: "full", query: "", anchor: rectOf(el), onPick: (e) => insertInField(el, e, from, to) });
}

/** In HotkeysProvider: knopje, `:naam` en de sneltoets voor elk tekstveld. `keys` geeft de toetsen van het commando `emoji`. */
export function EmojiInputs({ keys, mac }: { keys: () => string[]; mac: boolean }) {
  const [field, setField] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [box, setBox] = useState<DOMRect | null>(null);
  const live = useRef({ keys, mac });
  useLayoutEffect(() => {
    live.current = { keys, mac };
  });

  useEffect(() => {
    const focus = (e: FocusEvent) => {
      const t = e.target as Element;
      if (emojiField(t)) {
        setField(t);
        setBox(t.getBoundingClientRect());
      }
    };
    const blur = (e: FocusEvent) => {
      if (emojiField(e.target as Element)) {
        setField((f) => (f === e.target ? null : f));
        emojiPicker.close(e.target);
      }
    };
    const input = (e: Event) => {
      const el = e.target as Element;
      if (!emojiField(el)) return;
      if (req?.owner === el && req.mode === "full") return;
      const at = el.selectionStart ?? 0;
      const q = colonQuery(el.value.slice(0, at));
      if (q == null) {
        if (emojiPicker.isOpen(el)) emojiPicker.close(el);
        return;
      }
      const anchor = rectOf(el);
      // Al open voor dit veld (suggest): alleen de vraag bijwerken.
      if (emojiPicker.isOpen(el)) return emojiPicker.update(el, q, anchor);
      emojiPicker.open({
        owner: el,
        mode: "suggest",
        query: q,
        anchor,
        onPick: (emo) => {
          const now = el.selectionStart ?? 0;
          const qq = colonQuery(el.value.slice(0, now)) ?? q;
          insertInField(el, emo, now - qq.length - 1, now);
        },
      });
    };
    const key = (e: KeyboardEvent) => {
      const combo = comboOf(e, live.current.mac);
      if (!combo || !live.current.keys().includes(combo)) return;
      const el = document.activeElement;
      if (emojiField(el)) {
        e.preventDefault();
        e.stopPropagation();
        pickForField(el);
      } else if ((el as HTMLElement | null)?.isContentEditable) {
        e.preventDefault();
        e.stopPropagation();
        el!.dispatchEvent(new CustomEvent("ohmydaw:emoji", { bubbles: true }));
      }
    };
    const move = () => setBox((b) => (b ? (document.activeElement && emojiField(document.activeElement) ? document.activeElement.getBoundingClientRect() : null) : b));
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", blur);
    document.addEventListener("input", input, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", move, true);
    window.addEventListener("resize", move);
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", blur);
      document.removeEventListener("input", input, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", move, true);
      window.removeEventListener("resize", move);
    };
  }, []);

  // Verdwijnt het veld zelf (een vraag die sluit), dan komt er geen focusout: het knopje bleef dan zweven (23-12-2026).
  useEffect(() => {
    if (!field) return;
    const id = setInterval(() => {
      if (!field.isConnected) setField(null);
    }, 200);
    return () => clearInterval(id);
  }, [field]);

  if (!field || !box || box.width < 90 || typeof document === "undefined") return null;
  const size = Math.min(18, Math.max(14, box.height - 6));
  return createPortal(
    <span
      className="emojibtn"
      title={NOTES.emoji}
      style={{ left: box.right - size - 3, top: box.top + (box.height - size) / 2, width: size, height: size, fontSize: size - 5 }}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => (emojiPicker.isOpen(field) ? emojiPicker.close(field) : pickForField(field))}
    >
      ☺
    </span>,
    document.body,
  );
}
