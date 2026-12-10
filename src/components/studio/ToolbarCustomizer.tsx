"use client";

// Customize > Toolbar (sinds 0.209.0 een onderdeel van het ene Customize-venster): de balk op ware grootte. Klik op een
// onderdeel zet het aan of uit (grijs is uit); sleep een blok naar een andere plek
// of zone (links, midden, rechts; staand boven, midden, onder). Eronder de plek van
// de balk als vier kleine schermpjes. Zo min mogelijk tekst (Jasper, 2-12-2026).

import { Fragment, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { StudioDict } from "@/i18n/studio";
import { AutoIcon, EyeIcon, LowLatencyIcon, PatternsIcon, PhoneIcon, PlusIcon, TunerIcon } from "./ToolIcons";
import { cleanZones, DEFAULT_ZONES, HEAD_ITEMS, layoutNow, setLayout, TOOL_HIDDEN, TOOLBAR_PLACES, type ToolBlock, type ToolbarPlace, type ToolItem, type ToolZone, type ToolZones } from "@/lib/layout";
import { useLayout } from "./LayoutUI";

const ZONES: ToolZone[] = ["left", "mid", "right"];

type Drag = { block: ToolBlock; x: number; y: number; zone: ToolZone; index: number };

export function ToolbarCustomizerBody({ s }: { s: StudioDict }) {
  const layout = useLayout();
  const hide = layout.toolbar?.hide ?? TOOL_HIDDEN;
  const place = layout.toolbar?.place ?? "top";
  const zones = layout.toolbar?.zones ?? DEFAULT_ZONES;
  const set = (next: { place?: ToolbarPlace; hide?: ToolItem[]; zones?: ToolZones }) => {
    const l = layoutNow();
    const cur = l.toolbar ?? { place: "top" as ToolbarPlace, hide: [...TOOL_HIDDEN] };
    setLayout({ ...l, toolbar: { ...cur, ...next } });
  };
  const toggle = (k: ToolItem) => set({ hide: hide.includes(k) ? hide.filter((x) => x !== k) : [...hide, k] });
  // Het voorbeeld is de balk op ware grootte, met dezelfde indeling als de echte:
  // liggend over de hele breedte, staand een kolom.
  const vertical = place === "left" || place === "right";
  // ------------------------------------------------------------ blokken slepen
  const zoneEls = useRef<Partial<Record<ToolZone, HTMLDivElement | null>>>({});
  const [drag, setDrag] = useState<Drag | null>(null);
  /** Na een sleep geen klik (anders zou loslaten een onderdeel uitzetten). */
  const dragged = useRef(false);

  /** In welke zone en op welke plek het blok onder de muis zou landen. */
  const targetAt = (x: number, y: number, block: ToolBlock): { zone: ToolZone; index: number } => {
    let best: { zone: ToolZone; d: number } = { zone: "left", d: Infinity };
    for (const z of ZONES) {
      const r = zoneEls.current[z]?.getBoundingClientRect();
      if (!r) continue;
      const d = vertical ? (y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0) : x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (d < best.d) best = { zone: z, d };
    }
    const el = zoneEls.current[best.zone];
    const kids = el ? [...el.querySelectorAll<HTMLElement>(":scope > .tbc-blk")].filter((k) => k.dataset.blk !== block) : [];
    const index = kids.filter((k) => {
      const r = k.getBoundingClientRect();
      return vertical ? r.top + r.height / 2 < y : r.left + r.width / 2 < x;
    }).length;
    return { zone: best.zone, index };
  };

  const startDrag = (block: ToolBlock) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: Drag | null = null;
    dragged.current = false;
    const move = (ev: PointerEvent) => {
      if (!last && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      dragged.current = true;
      last = { block, x: ev.clientX, y: ev.clientY, ...targetAt(ev.clientX, ev.clientY, block) };
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
      setDrag(null);
      const d = last;
      if (!d) return;
      const z = cleanZones(layoutNow().toolbar?.zones);
      for (const k of ZONES) z[k] = z[k].filter((b) => b !== d.block);
      z[d.zone].splice(d.index, 0, d.block);
      set({ zones: z });
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      last = null;
      up();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", esc, true);
  };

  /** Een onderdeel in het voorbeeld: klikbaar, grijs als het uit staat. */
  const item = (k: ToolItem, node: React.ReactNode) => (
    <span
      className={`thc-p ${hide.includes(k) ? "off" : ""}`}
      title={s.toolItems[k]}
      onClickCapture={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (dragged.current) return;
        toggle(k);
      }}
    >
      {node}
    </span>
  );
  const chev = <svg className="schev" viewBox="0 0 10 10" width="8" height="8" aria-hidden><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;

  const blocks: Record<ToolBlock, React.ReactNode> = {
    views: (
      <span className="views seg intools">
        {item("views", (
          <>
            <button className="b dark on">{s.edit}</button>
            <button className="b dark">{s.mix}</button>
          </>
        ))}
        {item("session", <button className="b dark sessbtn">{s.toolItems.session}</button>)}
      </span>
    ),
    grid: (
      <>
        {item("grid", (
          <button className="b dark gridbtn">
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden><path d="M1 1h10v10H1zM5 1v10M8 1v10M1 5h10M1 8h10" fill="none" stroke="currentColor" strokeWidth="1" opacity=".8" /></svg>
            <span className="num">{s.gridNames["1"]}</span>
            {chev}
          </button>
        ))}
        {item("editMode", (
          <button className="b dark editmode">
            <svg viewBox="0 0 16 12" width="15" height="11" aria-hidden><rect x="4.5" y="3" width="7" height="6" rx="1" fill="none" stroke="currentColor" /><path d="M1 6h2.5M2.2 4.8 1 6l1.2 1.2M15 6h-2.5M13.8 4.8 15 6l-1.2 1.2" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>
          </button>
        ))}
      </>
    ),
    tempo: (
      <div className="tempobox num">
        {item("tempo", (
          <span className="tempowrap">
            <button className="v click tempo">92.00</button>
            <span className="unit">BPM</span>
          </span>
        ))}
        {item("tap", <button className="tapin">{s.tap}</button>)}
      </div>
    ),
    transport: (
      <div className="transport">
        <button className="b play fixed" title={s.play}><svg className="ico" viewBox="0 0 12 12"><path d="M3 1.5v9l7-4.5z" fill="currentColor" /></svg></button>
        {item("record", <button className="b rec"><svg className="ico" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4" fill="currentColor" /></svg></button>)}
        {item("loop", <button className="b loop"><svg className="ico" viewBox="0 0 14 12"><path d="M2 8V5a2 2 0 0 1 2-2h7l-2-2M12 4v3a2 2 0 0 1-2 2H3l2 2" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></button>)}
      </div>
    ),
    countIn: (
      <div className="row">
        {item("countIn", (
          <button className="b cibtn cntin"><span className="tblbl num digits">{[1, 2, 3, 4].map((n) => <i key={n} className={n <= 2 ? "lit" : ""}>{n}</i>)}</span></button>
        ))}
      </div>
    ),
    preRoll: (
      <div className="row">
        {item("preRoll", (
          <button className="b cibtn preroll">
            <svg className="ico" viewBox="0 0 14 12" width="13" height="11" aria-hidden><path d="M11.5 1.5v9M10 6H2.5m0 0L5.5 3m-3 3 3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span className="tblbl num">2s</span>
          </button>
        ))}
      </div>
    ),
    lowLatency: (
      <div className="row">
        {item("lowLatency", <button className="b cibtn llbtn"><LowLatencyIcon /></button>)}
      </div>
    ),
    link: (
      <div className="row">
        {item("link", <button className="b cibtn linkbtn"><span className="tblbl">LINK</span></button>)}
      </div>
    ),
    tuner: (
      <div className="row">
        {item("tuner", <button className="b cibtn tunerbtn"><TunerIcon /></button>)}
      </div>
    ),
    patterns: (
      <div className="row">
        {item("patterns", <button className="b cibtn patbtn"><PatternsIcon /></button>)}
      </div>
    ),
    remote: (
      <div className="row">
        {item("remote", <button className="b cibtn rmbtn"><PhoneIcon /></button>)}
      </div>
    ),
  };

  /** De blokken van een zone, met tijdens het slepen een streep waar het blok landt. */
  const zoneKids = (z: ToolZone) => {
    const out: React.ReactNode[] = [];
    let i = 0;
    const ins = <span key="ins" className="tbc-ins" />;
    for (const b of zones[z]) {
      const moving = drag?.block === b;
      if (drag && !moving && drag.zone === z && drag.index === i) out.push(ins);
      out.push(
        <div key={b} data-blk={b} className={`tbc-blk ${moving ? "lifted" : ""}`} onPointerDown={startDrag(b)}>
          {blocks[b]}
        </div>,
      );
      if (!moving) i++;
    }
    if (drag && drag.zone === z && drag.index >= i) out.push(ins);
    return out;
  };

  return (
    <div className="cz-tb">
      <div className={`tbc-box ${vertical ? "vert" : ""}`}>
        <div className={`tools tbc-demo ${vertical ? "vert" : ""} ${drag ? "dragging" : ""}`}>
          {ZONES.map((z) => (
            <div key={z} className={`tgroup ${z}`} ref={(el) => void (zoneEls.current[z] = el)}>
              {zoneKids(z)}
            </div>
          ))}
        </div>
      </div>
      {/* De knoppen boven de spoorkoppen: een eigen balkje, ook aan en uit te zetten. */}
      <div className="tbc-hd">
        <span className="tbc-hdl">{s.hdToolsTitle}</span>
        <div className="hdtools tbc-hdbar">
          {HEAD_ITEMS.map((k) => (
            <Fragment key={k}>
              {item(k, (
                <button className={`b dark ico ${k === "showHidden" ? "hidtog" : ""}`}>
                  {k === "addTrack" ? <PlusIcon /> : k === "showHidden" ? <EyeIcon /> : <AutoIcon />}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="tbc-places">
        {TOOLBAR_PLACES.map((p) => (
          <button key={p} className={`tbc-place ${p === place ? "on" : ""}`} title={s.toolbarPlaces[p]} onClick={() => set({ place: p })}>
            <span className={`scr at-${p}`}><i /></span>
            <span>{s.toolbarPlaces[p]}</span>
          </button>
        ))}
      </div>
      {/* De kopie die de muis volgt: in de studio zelf, zodat hij niet met het venster meeschuift. */}
      {drag && typeof document !== "undefined" && createPortal(
        <div className={`tools tbc-ghost ${vertical ? "vert" : ""}`} style={{ left: drag.x, top: drag.y }}>
          {blocks[drag.block]}
        </div>,
        document.querySelector(".studio") ?? document.body,
      )}
    </div>
  );
}
