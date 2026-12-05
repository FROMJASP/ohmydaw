"use client";

// Meldt de app dat het scherm staat (nood-updater, docs/nood-updater.md). Pas na een paar seconden
// en alleen als er geen foutscherm staat: gooit het foutscherm zelf weer, dan valt deze laag weg
// en blijft het signaal uit, zodat de app zelf een update aanbiedt.

import { useEffect } from "react";
import { reportAlive } from "@/lib/appHealth";

export function AppAlive() {
  // Proefstand OHMYDAW_RESCUE_TEST=crash: de app zet deze vlag, het scherm gooit dan een fout.
  if (typeof window !== "undefined" && (window as unknown as { __ohmydawCrashTest?: boolean }).__ohmydawCrashTest) {
    throw new Error("Rescue test: the screen crashed on purpose (OHMYDAW_RESCUE_TEST=crash)");
  }
  useEffect(() => {
    const t = setTimeout(() => {
      if (!document.querySelector("[data-error-screen]")) reportAlive();
    }, 2500);
    return () => clearTimeout(t);
  }, []);
  return null;
}
