// Iets uit de browser loslaten op een spoor (docs/layers.md): wat er dan gebeurt, en het label naast de muis dat het
// zegt. Het rekenwerk (`planDrop`) heeft geen DOM en wordt nagerekend in verify-layers.ts; het label is één element
// buiten React om, zodat slepen vloeiend blijft.
//
// Tijdens het slepen geeft de browser de inhoud niet (alleen de soorten), dus de browser zet hier wat er gesleept wordt.

import type { BrowserDevice } from "./browserItems";
import { isInstrumentDevice } from "./browserItems";
import { layerable, MAX_LAYERS } from "./instLayers";
import type { Instrument } from "./midi";

let dragging: BrowserDevice | null = null;
let named = "";
/** De naam van een sample of clip die nu gesleept wordt (voor het label; leeg bij bestanden uit de Finder). */
export const dragName = () => named;
export function setDragName(n: string) {
  named = n;
}
/** Wat de browser nu sleept (null als er niets uit de browser gesleept wordt). */
export const dragDevice = () => dragging;
export function setDragDevice(d: BrowserDevice | null) {
  dragging = d;
  if (!d) hideDropHint();
}

/** Hoe een loslaten bedoeld is: vanzelf, of met de toetsen van een laag of vervangen (mouseMods.ts). */
export type DropHow = "auto" | "layer" | "replace";

/** Waar iets op valt. */
export interface DropTarget {
  /** De master: alleen effecten. */
  master?: boolean;
  /** Een groep (neemt effecten), map of VCA (niets). */
  box?: "group" | "folder" | "vca";
  /** Het gekozen instrument van het spoor (niet het vanzelf gekozen eigen instrument). */
  instrument?: Instrument | null;
  /** Hoeveel lagen het spoor al heeft (de eerste meegeteld). */
  layers?: number;
  /** De lege plek onder de sporen of naast de stroken: een nieuw spoor. */
  fresh?: boolean;
}

export type DropPlan =
  /** Een effect in de inserts. */
  | "insert"
  /** Het instrument van een spoor zonder instrument. */
  | "instrument"
  | "replace"
  | "layer"
  /** Er is al een instrument: bij loslaten kiezen (vervangen, laag, nieuw spoor). */
  | "ask"
  /** Een nieuw spoor met dit instrument of effect. */
  | "newTrack";

/** Wat loslaten doet, of null als het hier niet kan. */
export function planDrop(dev: BrowserDevice, t: DropTarget, how: DropHow = "auto"): DropPlan | null {
  const inst = isInstrumentDevice(dev);
  if (t.fresh) return "newTrack";
  if (t.master) return inst ? null : "insert";
  if (t.box) return !inst && t.box === "group" ? "insert" : null;
  if (!inst) return "insert";
  const cur = t.instrument ?? null;
  if (!cur) return "instrument";
  // Een laag kan alleen als beide geen drumkit zijn en er nog plek is.
  const canLayer = dev.kind !== "kit" && layerable(cur) && (t.layers ?? 1) < MAX_LAYERS;
  if (how === "replace") return "replace";
  if (how === "layer" && canLayer) return "layer";
  return "ask";
}

/** Of een laag hier kan (voor het keuzemenu). */
export const canLayerOn = (dev: BrowserDevice, t: DropTarget) => dev.kind !== "kit" && layerable(t.instrument ?? null) && (t.layers ?? 1) < MAX_LAYERS;

/**
 * Een doel dat een sleep uit de browser behandelt zet dat op het event; een vangplek eromheen (de lege plekken van het
 * Edit-venster) laat zo'n event dan met rust, ook als het doel zegt dat het hier niet kan.
 */
const claims = new WeakSet<Event>();
export const claimDrop = (e: { nativeEvent: Event }) => void claims.add(e.nativeEvent);
export const dropClaimed = (e: { nativeEvent: Event }) => claims.has(e.nativeEvent);

// ---------------------------------------------------------------- het label naast de muis

let el: HTMLDivElement | null = null;
let claimed: Event | null = null;
let installed = false;

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // Na de doelen (die zitten in React, onder window): een dragover die geen doel claimde verbergt het label.
  window.addEventListener("dragover", (e) => {
    if (claimed !== e) hideDropHint();
    claimed = null;
  });
  const end = () => {
    hideDropHint();
    dragging = null;
    named = "";
  };
  window.addEventListener("drop", end);
  window.addEventListener("dragend", end);
}

/** Het label bij de muis (elke dragover van een doel; de plek gaat met transform, er wordt niets opnieuw getekend). */
export function showDropHint(e: { clientX: number; clientY: number; nativeEvent?: Event }, text: string, sub = "", bad = false) {
  if (typeof document === "undefined") return;
  install();
  claimed = e.nativeEvent ?? null;
  if (!el) {
    el = document.createElement("div");
    el.className = "drophint";
    el.innerHTML = "<b></b><small></small>";
    el.setAttribute("role", "status");
    (document.querySelector(".studio") ?? document.body).appendChild(el);
  }
  if (!el.isConnected) (document.querySelector(".studio") ?? document.body).appendChild(el);
  const b = el.firstElementChild as HTMLElement;
  const small = el.lastElementChild as HTMLElement;
  if (b.textContent !== text) b.textContent = text;
  if (small.textContent !== sub) small.textContent = sub;
  el.classList.toggle("bad", bad);
  el.classList.add("on");
  // Rechtsonder van de muis, binnen het venster.
  const w = el.offsetWidth || 160;
  const x = Math.min(e.clientX + 16, window.innerWidth - w - 6);
  const y = Math.min(e.clientY + 18, window.innerHeight - 44);
  el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

export function hideDropHint() {
  el?.classList.remove("on");
}
