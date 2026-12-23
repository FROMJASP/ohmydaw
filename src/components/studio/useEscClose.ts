// Esc sluit een zwevend venster (bugjacht 5-12-2026: het effectvenster, de analyzer en de sampler bleven open). Eén
// luisteraar voor alle vensters: Esc sluit het laatst geopende. Een open menu of vraag gaat voor (die sluit zelf), en in
// een tekstveld is Esc van het veld.
import { useEffect, useRef } from "react";

const stack: { close: () => void }[] = [];
let installed = false;

/** Een tekstveld waar Esc iets eigens doet (typen afbreken); schuiven en knoppen niet. */
function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el?.closest) return false;
  if (el.closest("textarea, [contenteditable='true'], [contenteditable='']")) return true;
  const input = el.closest("input") as HTMLInputElement | null;
  return !!input && !["range", "checkbox", "radio", "button", "color"].includes(input.type);
}

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || !stack.length || typing(e.target)) return;
  if (document.querySelector(".ctxmenu, .askover, .selmenu")) return;
  // Midden in een sleep in Customize breekt Esc de sleep af (dragOrder.ts, czDown), niet het venster.
  if (document.documentElement.classList.contains("cz-dragging")) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  stack[stack.length - 1].close();
}

export function useEscClose(onClose: () => void): void {
  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    const entry = { close: () => latest.current() };
    stack.push(entry);
    if (!installed) {
      window.addEventListener("keydown", onKey, true);
      installed = true;
    }
    return () => {
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
    };
  }, []);
}

/** Esc alleen zolang dit getekend wordt: voor een paneel dat soms los zweeft (piano roll, drum- en audio-editor). */
export function EscClose({ onClose }: { onClose(): void }): null {
  useEscClose(onClose);
  return null;
}
