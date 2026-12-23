// Een volgorde slepen op de plek zelf (Customize): de knoppen van een spoorkop en de vakken van een mixerstrook. Wat je
// vasthoudt volgt de muis, de rest schuift opzij, en alle sporen volgen mee (de volgorde is een CSS-variabele op html).
// Loslaten zonder te bewegen is een klik, Esc zet alles terug.

export interface OrderItem<T extends string> { key: T; el: HTMLElement }

/** De nieuwe volgorde als het ding met plek `i` met zijn begin op `lead` hangt. `spots`: begin en maat van elk ding, in de
 *  volgorde van nu. De anderen worden aansluitend gedacht zonder het gesleepte ding, zodat ongelijke maten niet flikkeren. */
export function dropIndex(spots: { at: number; size: number }[], i: number, lead: number): number {
  const step = i + 1 < spots.length ? spots[i + 1].at - spots[i].at : i > 0 ? spots[i].at + spots[i].size - (spots[i - 1].at + spots[i - 1].size) : 0;
  let n = 0;
  spots.forEach((s, k) => {
    if (k === i) return;
    const at = k > i ? s.at - step : s.at;
    if (lead > at + s.size / 2) n++;
  });
  return n;
}

/** Een deel van een volgorde herschikt: `part` op de plekken die zijn leden in `all` al hadden, de rest blijft staan. */
export function mergeOrder<T>(all: readonly T[], part: readonly T[]): T[] {
  let k = 0;
  return all.map((x) => (part.includes(x) ? part[k++] : x));
}

export function startOrderDrag<T extends string>(e: PointerEvent, key: T, list: OrderItem<T>[], act: {
  onClick(): void;
  /** Tijdens het slepen: de volgorde alleen tonen. */
  show(order: T[]): void;
  drop(order: T[]): void;
  /** Esc: terug naar wat bewaard is. */
  cancel(): void;
}): void {
  const rects = new Map(list.map((x) => [x.key, x.el.getBoundingClientRect()]));
  const mine = rects.get(key);
  const el = list.find((x) => x.key === key)?.el;
  const first = [...rects.values()][0];
  // Naast elkaar of onder elkaar: zoals ze nu staan.
  const across = !first || [...rects.values()].every((r) => Math.abs(r.top - first.top) < Math.max(first.height, r.height) / 2);
  const at = (r: DOMRect) => (across ? r.left : r.top);
  const size = (r: DOMRect) => (across ? r.width : r.height);
  const start = [...list].sort((a, b) => at(rects.get(a.key)!) - at(rects.get(b.key)!)).map((x) => x.key);
  const spots = start.map((k) => ({ at: at(rects.get(k)!), size: size(rects.get(k)!) }));
  const from = start.indexOf(key);
  const p0 = across ? e.clientX : e.clientY;
  let order = start;
  let dragging = false;

  const hold = (delta: number) => {
    if (!el || !mine) return;
    el.style.transform = "";
    const base = at(el.getBoundingClientRect());
    const lo = spots[0].at, hi = spots[spots.length - 1].at + spots[spots.length - 1].size - size(mine);
    const d = Math.min(hi, Math.max(lo, at(mine) + delta)) - base;
    el.style.transform = across ? `translateX(${d}px)` : `translateY(${d}px)`;
  };
  const move = (ev: PointerEvent) => {
    const delta = (across ? ev.clientX : ev.clientY) - p0;
    if (!dragging) {
      if (Math.abs(delta) < 4 || !el || !mine || start.length < 2) return;
      dragging = true;
      el.classList.add("cz-held");
      document.documentElement.classList.add("cz-dragging");
    }
    const rest = start.filter((k) => k !== key);
    rest.splice(dropIndex(spots, from, at(mine!) + delta), 0, key);
    if (rest.join() !== order.join()) {
      const others = list.filter((x) => x.key !== key);
      const before = others.map((x) => at(x.el.getBoundingClientRect()));
      order = rest;
      act.show(order);
      others.forEach((x, i) => {
        for (const a of x.el.getAnimations()) if (a.id === "cz-order") a.cancel();
        const d = before[i] - at(x.el.getBoundingClientRect());
        if (d) x.el.animate([{ transform: across ? `translateX(${d}px)` : `translateY(${d}px)` }, { transform: "none" }], { duration: 140, easing: "ease-out", id: "cz-order" });
      });
    }
    hold(delta);
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("keydown", esc, true);
    document.documentElement.classList.remove("cz-dragging");
    if (!el || !dragging) return;
    const was = at(el.getBoundingClientRect());
    el.style.transform = "";
    const d = was - at(el.getBoundingClientRect());
    el.classList.remove("cz-held");
    if (d) el.animate([{ transform: across ? `translateX(${d}px)` : `translateY(${d}px)` }, { transform: "none" }], { duration: 120, easing: "ease-out" });
  };
  const up = () => {
    if (dragging && order.join() !== start.join()) act.drop(order);
    end();
    if (!dragging) act.onClick();
  };
  const stop = () => {
    if (dragging) act.cancel();
    end();
  };
  const esc = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    stop();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("keydown", esc, true);
}
