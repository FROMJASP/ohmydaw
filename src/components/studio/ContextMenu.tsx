"use client";

// Het rechtermuisknop-menu van de studio. Het menu van de browser (afbeelding
// opslaan, inspecteren) hoort niet in een DAW; waar het zin heeft staat ons
// eigen menu, zoals bij Click, Count In en een region.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type MenuItem =
  | { kind?: "item"; label: string; onClick(): void; checked?: boolean; disabled?: boolean; hint?: string }
  | { kind: "sep" }
  | { kind: "title"; label: string }
  | { kind: "custom"; render: () => React.ReactNode }
  /**
   * Eén regel met de keuzes ernaast (zoals pre-roll: Off 1 2 3 5 s) in plaats van
   * een regel per waarde. Met `onToggle` is de naam zelf een aan/uit-schakelaar.
   */
  | { kind: "choice"; label: string; title?: string; options: { label: string; value: number | string }[]; value: number | string | null; onPick(v: number | string): void; checked?: boolean; onToggle?(): void };

export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
  /** Een tweede rechtermuisklik vlak na de eerste: de snelle handeling (zoals wissen). */
  onDouble?: () => void;
  at: number;
  /**
   * Een menu dat openblijft en meeloopt: de items worden bij elke tekening opnieuw
   * gebouwd met `live[id]` van de ouder (dus met de staat van nu), en klikken sluit het niet.
   */
  live?: string;
  /** De knop die het menu opende. */
  anchor?: Element | null;
}

/**
 * Het menu ging net dicht door een klik op de knop die het opende: dan opent die
 * klik het niet opnieuw. Zo sluit een tweede klik op een menuknop (raster, Play,
 * Record) het menu, zoals overal (Jasper, 3-12-2026).
 */
let closedBy: { el: Element; t: number } | null = null;
/** Het laatst met rechts geopende menu met een dubbelklik-actie (zie `open`). */
let lastOpen: { anchor: Element; at: number; onDouble: () => void } | null = null;
/** Wanneer het laatste menu openging: een blur van het venster vlak daarna (WKWebView bij een rechtsklik) sluit het niet. */
let openedAt = 0;

/**
 * Waar het menu komt: op de klikplek, binnen het venster. Opende een knop het (klik, niet rechts), dan bedekt het
 * die knop nooit: moest het omhoog schuiven over de knop (onderaan het scherm, zoals de baanknop van de piano
 * roll), dan komt het boven of onder de knop. Anders landt de tweede klik in het menu en sluit hij het niet.
 */
export function placeMenu(menu: Pick<MenuState, "x" | "y" | "anchor">, w: number, h: number, vw = window.innerWidth, vh = window.innerHeight) {
  const x = Math.min(menu.x, vw - w - 6);
  let y = Math.max(6, Math.min(menu.y, vh - h - 6));
  const a = menu.anchor?.getBoundingClientRect();
  // Alleen een knop: een grote plek (een baan, een liniaal) mag onder het menu liggen.
  if (a && a.height < 120 && a.width < 320 && a.width > 0) {
    const covers = x < a.right && x + w > a.left && y < a.bottom && y + h > a.top;
    if (covers) {
      if (a.top - h - 4 >= 6) y = a.top - h - 4;
      else if (a.bottom + 4 + h <= vh - 6) y = a.bottom + 4;
    }
  }
  return { x, y };
}

export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  return {
    menu,
    open: (e: React.MouseEvent, items: MenuItem[], onDouble?: () => void, live?: string) => {
      e.preventDefault();
      e.stopPropagation();
      const anchor = e.currentTarget instanceof Element ? e.currentTarget : null;
      // Ook met rechts (Play, Record, Loop): de tweede rechtsklik op dezelfde knop sluit het menu.
      // (334e2ee; ging bij het samenvoegen van 4fba341 verloren, sweep.mjs en menutoggle.mjs vangen het nu.)
      const again = !!anchor && closedBy?.el === anchor && performance.now() - closedBy.t < 800;
      if (e.type === "click" && again) {
        closedBy = null;
        return;
      }
      closedBy = null;
      // Dubbel rechts klikken terwijl het menu opzij schoof (rand van het scherm): de tweede klik
      // komt dan op hetzelfde ding in plaats van op het menu.
      const last = lastOpen;
      lastOpen = e.type === "contextmenu" && onDouble && anchor ? { anchor, at: e.timeStamp, onDouble } : null;
      if (e.type === "contextmenu" && last && last.anchor === anchor && e.timeStamp - last.at < 450) {
        lastOpen = null;
        last.onDouble();
        setMenu(null);
        return;
      }
      if (e.type === "contextmenu" && again) return;
      // Een editor of tekstveld met de focus eerst loslaten (Notes, 0.85.0 in de Mac-app: met de cursor in
      // de editor ging het menu meteen weer dicht). Zo is het gelijk aan eerst ergens anders klikken.
      const act = document.activeElement as HTMLElement | null;
      if (act && act !== document.body && (act.isContentEditable || /^(INPUT|TEXTAREA)$/.test(act.tagName)) && !(anchor && act.contains(anchor))) act.blur();
      openedAt = performance.now();
      setMenu({ x: e.clientX, y: e.clientY, items, onDouble, at: e.timeStamp, live, anchor });
    },
    close: () => setMenu(null),
  };
}

export function ContextMenu({ menu, onClose, live }: { menu: MenuState | null; onClose(): void; live?: Record<string, () => MenuItem[]> }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Binnen het venster houden, ook rechts en onderaan.
  useEffect(() => {
    if (!menu) return;
    const el = box.current;
    const w = el?.offsetWidth ?? 200;
    const h = el?.offsetHeight ?? 200;
    const id = requestAnimationFrame(() => {
      // Hier staat hij goed: een eerdere verschuiving van keepInView (gemeten op de oude plek) eraf.
      if (el) el.style.translate = "";
      setPos(placeMenu(menu, w, h));
    });
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "pointerdown" && box.current?.contains(e.target as Node)) return;
      // Dicht door een klik op de eigen knop: de klik die volgt opent het niet weer.
      if (e.type === "pointerdown" && menu.anchor?.contains(e.target as Node)) closedBy = { el: menu.anchor, t: performance.now() };
      onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    const blur = () => {
      if (performance.now() - openedAt > 400) onClose();
    };
    window.addEventListener("blur", blur);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("blur", blur);
    };
  }, [menu, onClose]);

  // De eigen plek staat (binnen het venster): een verschuiving die keepInView nog op de klikplek mat
  // (een rAF die net na de onze liep) eraf. Anders stond een hoog menu laag op het scherm half
  // boven de rand (het notenmenu van de piano roll op y -350, bugjacht 4-12-2026).
  useLayoutEffect(() => {
    if (pos && box.current) box.current.style.translate = "";
  }, [pos]);

  if (!menu) return null;
  const at = pos ?? { x: menu.x, y: menu.y };
  const build = menu.live ? live?.[menu.live] : undefined;
  const items = build ? build() : menu.items;
  // Een levend menu blijft open; je ziet je keuze meteen.
  const done = build ? () => {} : onClose;
  return (
    <div ref={box} className="ctxmenu" role="menu" style={{ left: at.x, top: at.y }} onContextMenu={(e) => {
        e.preventDefault();
        // Dubbel rechts klikken: het menu valt onder de muis, dus de tweede klik komt hier.
        if (menu.onDouble && e.timeStamp - menu.at < 450) {
          lastOpen = null;
          menu.onDouble();
          onClose();
        }
      }}>
      {items.map((it, i) => {
        if (it.kind === "sep") return <hr key={i} />;
        if (it.kind === "title") return <div key={i} className="ttl">{it.label}</div>;
        if (it.kind === "custom") return <div key={i} className="custom">{it.render()}</div>;
        if (it.kind === "choice") {
          const toggle = it.onToggle;
          return (
            <div key={i} className="choice" title={it.title}>
              {toggle ? (
                <button role="menuitemcheckbox" aria-checked={!!it.checked} className={it.checked ? "checked" : ""} onClick={() => { toggle(); done(); }}>
                  <span className="mark">{it.checked ? "✓" : ""}</span>
                  <span>{it.label}</span>
                </button>
              ) : (
                <span className="lbl"><span className="mark" /><span>{it.label}</span></span>
              )}
              <span className="seg">
                {it.options.map((o) => (
                  <button key={o.value} role="menuitemradio" aria-checked={o.value === it.value} className={o.value === it.value ? "on" : ""} onClick={() => { it.onPick(o.value); done(); }}>
                    {o.label}
                  </button>
                ))}
              </span>
            </div>
          );
        }
        return (
          <button
            key={i}
            role="menuitem"
            disabled={it.disabled}
            className={it.checked ? "checked" : ""}
            onClick={() => {
              it.onClick();
              done();
            }}
          >
            <span className="mark">{it.checked ? "✓" : ""}</span>
            <span>{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        );
      })}
    </div>
  );
}
