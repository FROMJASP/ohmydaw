"use client";

// "the audio engine is off" (src-tauri/src/lib.rs, `with`): een motorcommando terwijl de motor niet draait,
// bijvoorbeeld omdat de geluidskaart niet wilde starten. Dat is een gewone toestand, geen fout in onze code:
// hij gaat niet naar /api/client-error (client_errors 20, 0.227.0 op Windows). Deed de gebruiker net iets
// (klik of toets), dan krijgt hij een eigen melding in de studio (event `studio:engine-off`).

const OFF = /^the audio engine is off$/;

/** Is dit de weigering van een motorcommando omdat de motor uit staat? */
export function isEngineOff(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return OFF.test(msg.trim());
}

/** Hoelang na een klik of toets een weigering bij die handeling hoort. */
const ACTION_MS = 2000;
/** Hooguit een melding per zoveel tijd. */
const QUIET_MS = 8000;
let lastAction = -Infinity;
let lastNote = -Infinity;
let watching = false;

/** Onthoudt wanneer de gebruiker iets deed (aangeroepen door installErrorWatch). */
export function watchUserActions(): () => void {
  if (watching || typeof window === "undefined") return () => {};
  watching = true;
  const mark = (ev: Event) => {
    if (ev.isTrusted) lastAction = performance.now();
  };
  window.addEventListener("pointerdown", mark, true);
  window.addEventListener("keydown", mark, true);
  return () => {
    window.removeEventListener("pointerdown", mark, true);
    window.removeEventListener("keydown", mark, true);
    watching = false;
  };
}

/**
 * De motor stond uit. Hoorde dat bij iets dat de gebruiker net deed, dan een melding in de studio;
 * anders (een lus, een poll, het openen van een project) niets.
 */
export function engineWasOff(): void {
  if (typeof window === "undefined") return;
  const now = performance.now();
  if (now - lastAction > ACTION_MS || now - lastNote < QUIET_MS) return;
  lastNote = now;
  window.dispatchEvent(new Event("studio:engine-off"));
}

/** Voor `.catch(...)` op een motorcommando waar niemand op wacht: motor uit telt als gewoon, de rest blijft een fout. */
export function engineCatch(e: unknown): void {
  if (isEngineOff(e)) return engineWasOff();
  throw e;
}
