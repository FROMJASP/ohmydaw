"use client";

// Een zwevend venster aan zijn titelbalk verslepen, overal naartoe, maar nooit
// helemaal buiten beeld. De plek blijft per soort venster bewaard op deze
// computer, zodat hij de volgende keer daar weer opengaat.

import { useRef, useState } from "react";

const KEY = "ohmydaw-window-pos";

function load(kind: string): { x: number; y: number } | null {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, { x: number; y: number }>)[kind] ?? null;
  } catch {
    return null;
  }
}
function save(kind: string, p: { x: number; y: number }) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, { x: number; y: number }>;
    all[kind] = p;
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {}
}

/** Houdt minstens een stuk titelbalk binnen het venster, zodat je hem altijd terug kunt slepen. */
function clamp(p: { x: number; y: number }, w: number) {
  return {
    x: Math.max(-w + 80, Math.min(window.innerWidth - 80, p.x)),
    y: Math.max(0, Math.min(window.innerHeight - 40, p.y)),
  };
}

/** Zonder `kind` wordt de plek niet onthouden (een kaartje naast waar je klikte). */
export function useDragWindow(kind: string | null, width: number, first?: () => { x: number; y: number }) {
  // De eerste keer: waar hij de vorige keer stond, of `first`, of rechtsboven in beeld.
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() =>
    typeof window === "undefined" ? null : clamp((kind ? load(kind) : null) ?? first?.() ?? { x: window.innerWidth - width - 130, y: 120 }, width),
  );
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const handle = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as Element).closest("button, input, select") || !pos) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      setPos(clamp({ x: e.clientX - d.dx, y: e.clientY - d.dy }, width));
    },
    onPointerUp: () => {
      if (drag.current && pos && kind) save(kind, pos);
      drag.current = null;
    },
  };
  const style: React.CSSProperties = pos ? { left: pos.x, top: pos.y, right: "auto" } : { visibility: "hidden" };
  return { style, handle };
}
