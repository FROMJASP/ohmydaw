"use client";

// Een keuzelijst in de stijl van de studio, nooit de lijst van de browser. Van
// buiten gedraagt hij zich als <select>: `value` of `defaultValue`, `onChange`
// met `e.target.value`, `<option>`- en `<optgroup>`-kinderen, en `name` voor een
// formulier (een verborgen veld). De lijst opent onder de knop en blijft binnen
// beeld; pijltjes kiezen, Enter zet, Esc sluit, een letter springt erheen.

import { Children, Fragment, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface Opt {
  value: string;
  label: React.ReactNode;
  text: string;
  disabled?: boolean;
  group?: string;
  /** Hoort in een submenu (`<optgroup data-sub>`): de groepsnaam is een regel, de opties klappen ernaast open. */
  sub?: boolean;
}

/** De tekst van een label, ook uit elementen erin (voor springen met een letter en zoeken). */
function textOf(node: React.ReactNode): string {
  return Children.toArray(node)
    .map((x) => (typeof x === "string" || typeof x === "number" ? String(x) : isValidElement(x) ? textOf((x.props as { children?: React.ReactNode }).children) : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** De opties uit de kinderen halen, ook in fragmenten en groepen. */
function optionsOf(children: React.ReactNode, group?: string, sub?: boolean): Opt[] {
  const out: Opt[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as React.ReactElement<{ value?: unknown; children?: React.ReactNode; disabled?: boolean; label?: string; "data-sub"?: boolean }>;
    if (el.type === Fragment) {
      out.push(...optionsOf(el.props.children, group, sub));
    } else if (el.type === "optgroup") {
      out.push(...optionsOf(el.props.children, el.props.label, Boolean(el.props["data-sub"])));
    } else if (el.type === "option") {
      const label = el.props.children;
      const text = textOf(label);
      out.push({ value: String(el.props.value ?? text), label, text, disabled: el.props.disabled, group, sub });
    }
  });
  return out;
}

export type SelectChange = { target: { value: string; name?: string }; currentTarget: { value: string }; stopPropagation(): void };

export function Select({
  value, defaultValue, onChange, name, disabled, title, className = "", autoFocus, onClick, onDoubleClick, searchable, children,
}: {
  /** Een zoekveld bovenin de lijst (bij lange lijsten, zoals 64 ingangen); zoekt in de tekst en de groepsnaam. */
  searchable?: boolean;
  onDoubleClick?: (e: React.MouseEvent) => void;
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (e: SelectChange) => void;
  name?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
  autoFocus?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  children?: React.ReactNode;
}) {
  // Gedeelde kinderen (dezelfde lijst voor 150 spoorkoppen) lezen we één keer.
  const all = useMemo(() => optionsOf(children), [children]);
  const [q, setQ] = useState("");
  const opts = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return all;
    return all.filter((o) => t.split(/\s+/).every((w) => `${o.group ?? ""} ${o.text}`.toLowerCase().includes(w)));
  }, [all, q]);
  // De toetsen lezen de lijst via een ref: die verandert tijdens het zoeken.
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  }, [opts]);
  const [own, setOwn] = useState(String(defaultValue ?? all[0]?.value ?? ""));
  const cur = value !== undefined ? String(value) : own;
  const chosen = all.find((o) => o.value === cur);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean; font: string } | null>(null);

  // Het submenu staat open zolang de gemarkeerde optie erin zit (muis of pijltjes), naast zijn regel.
  const flyGroup = open && opts[hi]?.sub ? opts[hi].group ?? "" : null;
  const [fly, setFly] = useState<{ left?: number; right?: number; top?: number; bottom?: number } | null>(null);
  useLayoutEffect(() => {
    const row = flyGroup == null ? null : menu.current?.querySelector<HTMLElement>(".selsub.hi");
    if (!row || !pos) return setFly(null);
    const r = row.getBoundingClientRect();
    const m = row.parentElement!.getBoundingClientRect();
    setFly({
      ...(m.right + 180 < window.innerWidth ? { left: m.right + 2 } : { right: window.innerWidth - m.left + 2 }),
      ...(r.top > window.innerHeight / 2 ? { bottom: window.innerHeight - r.bottom - 5 } : { top: r.top - 5 }),
    });
  }, [flyGroup, pos]);

  const pick = (v: string) => {
    setOpen(false);
    if (v === cur) return;
    if (value === undefined) setOwn(v);
    onChange?.({ target: { value: v, name }, currentTarget: { value: v }, stopPropagation() {} });
  };

  // Onder de knop, of erboven als er onder geen ruimte is (dan aan de onderkant vast, zodat hij de knop nooit bedekt).
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = Math.min(320, all.length * 26 + 12 + (searchable ? 34 : 0));
    const up = r.bottom + h > window.innerHeight - 8 && r.top > h;
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 160) - 8)), top: up ? r.top : r.bottom + 2, width: Math.max(r.width, 140), up, font: `500 12.5px/1.3 ${getComputedStyle(btn.current).fontFamily}` });
  }, [open, all.length, searchable]);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      const opts = optsRef.current;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === "Escape") {
        stop();
        setOpen(false);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        stop();
        setHi((h) => {
          let n = h;
          for (let k = 0; k < opts.length; k++) {
            n = (n + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length;
            if (!opts[n].disabled) break;
          }
          return n;
        });
      } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
        stop();
        setHi((h) => {
          if (opts[h] && !opts[h].disabled) pick(opts[h].value);
          return h;
        });
      } else if (!searchable && e.key.length === 1 && /\S/.test(e.key)) {
        // Een letter: naar de volgende optie die zo begint.
        stop();
        setHi((h) => {
          for (let k = 1; k <= opts.length; k++) {
            const n = (h + k) % opts.length;
            if (opts[n].text.toLowerCase().startsWith(e.key.toLowerCase())) return n;
          }
          return h;
        });
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
    // Alleen bij openen; de handlers lezen de opties van dat moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // De gemarkeerde optie in beeld houden.
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi, open]);

  const row = (o: Opt, i: number) => (
    <button
      key={o.value}
      type="button"
      data-i={i}
      role="option"
      aria-selected={o.value === cur}
      disabled={o.disabled}
      className={`${i === hi ? "hi" : ""} ${o.value === cur ? "on" : ""}`}
      onPointerEnter={() => setHi(i)}
      onClick={() => pick(o.value)}
    >
      <span className="mark">{o.value === cur ? "✓" : ""}</span>
      <span className="sl">{o.label}</span>
    </button>
  );

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`osel ${className} ${open ? "open" : ""}`}
        disabled={disabled}
        title={title}
        autoFocus={autoFocus}
        onDoubleClick={onDoubleClick}
        onClick={(e) => {
          onClick?.(e);
          e.stopPropagation();
          // Openen met de gekozen optie gemarkeerd.
          if (!open) {
            setQ("");
            setHi(Math.max(0, all.findIndex((o) => o.value === cur)));
          }
          setOpen((v) => !v);
        }}
      >
        <span className="sv">{chosen?.label ?? ""}</span>
        <svg className="schev" viewBox="0 0 10 10" aria-hidden><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
      {name && <input type="hidden" name={name} value={cur} />}
      {open && pos && typeof document !== "undefined" &&
        createPortal(
          <div ref={menu} style={{ display: "contents" }}>
            <div className="selmenu" style={{ left: pos.left, ...(pos.up ? { bottom: window.innerHeight - pos.top + 2, maxHeight: Math.min(520, pos.top - 8) } : { top: pos.top }), minWidth: pos.width, font: pos.font }} role="listbox">
              {searchable && (
                <input
                  className="selsearch"
                  autoFocus
                  value={q}
                  placeholder="Search"
                  data-noemoji
                  onChange={(e) => {
                    setQ(e.target.value);
                    setHi(0);
                  }}
                />
              )}
              {opts.map((o, i) => {
                const first = i === 0 || opts[i - 1].group !== o.group;
                if (o.sub) {
                  return first && (
                    <button
                      key={`sub-${o.group}`}
                      type="button"
                      className={`selsub ${flyGroup === o.group ? "hi" : ""} ${chosen?.sub && chosen.group === o.group ? "on" : ""}`}
                      aria-haspopup="listbox"
                      aria-expanded={flyGroup === o.group}
                      onPointerEnter={() => flyGroup !== o.group && setHi(i)}
                      onClick={() => setHi(i)}
                    >
                      <span className="mark">{chosen?.sub && chosen.group === o.group ? "✓" : ""}</span>
                      <span className="sl">{o.group}</span>
                      <svg className="selarr" viewBox="0 0 10 10" aria-hidden><path d="M3.5 2 6.5 5 3.5 8" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
                    </button>
                  );
                }
                return (
                  <Fragment key={`${o.group ?? ""}-${o.value}-${i}`}>
                    {o.group && first && <div className="selgrp">{o.group}</div>}
                    {row(o, i)}
                  </Fragment>
                );
              })}
            </div>
            {flyGroup != null && fly && (
              <div className="selmenu selfly" style={{ ...fly, minWidth: 150, font: pos.font }} role="listbox" aria-label={flyGroup}>
                {opts.map((o, i) => o.sub && o.group === flyGroup && row(o, i))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
