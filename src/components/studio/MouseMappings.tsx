"use client";

// Muis per handeling (stap 9c van docs/regions-ux.md): in het sneltoetsenvenster per handeling de toetsen die je vasthoudt
// bij het slepen, en een template per DAW. Per computer (mouseMods.ts).

import { useEffect, useState, useSyncExternalStore } from "react";
import { clashes, MOD_CHOICES, modsOf, MOUSE_ACTIONS, MOUSE_TEMPLATES, mouseMods, normalizeMods, onMouseMods, setMouseMods } from "@/lib/mouseMods";
import { formatCombo, TEMPLATES, type TemplateId } from "@/lib/hotkeys";
import { MOUSE } from "@/i18n/mouse";
import { Select } from "./Select";
import "./mouse.css";

export function MouseMappings({ mac }: { mac: boolean }) {
  const m = useSyncExternalStore(onMouseMods, mouseMods, mouseMods);
  // Wat je nu vasthoudt: de handeling met precies die toetsen licht op, zodat je ziet wat een sleep zou doen
  // (Jasper, 10-12-2026: "bij mouse kan je allerlei dingen instellen maar er veranderd niks ?").
  const [held, setHeld] = useState("");
  useEffect(() => {
    const on = (e: KeyboardEvent) => setHeld(normalizeMods(modsOf(e, mac)));
    const off = () => setHeld("");
    window.addEventListener("keydown", on, true);
    window.addEventListener("keyup", on, true);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", on, true);
      window.removeEventListener("keyup", on, true);
      window.removeEventListener("blur", off);
    };
  }, [mac]);
  const bad = new Set(clashes(m).map(([a]) => a));
  // Een combinatie tonen zoals een toets, zonder toets erachter (⌥⌘ of Alt+Ctrl).
  const show = (c: string) => (c ? formatCombo(`${c}+X`, mac).replace(/\+?X$/, "") : MOUSE.never);
  const same = (Object.keys(MOUSE_TEMPLATES) as TemplateId[]).find((t) => MOUSE_ACTIONS.every((a) => MOUSE_TEMPLATES[t][a] === m[a]));
  return (
    <section className="mousemods">
      <h3 title={MOUSE.hint}>{MOUSE.title}</h3>
      <div className="row">
        <span>{MOUSE.template}</span>
        <Select value={same ?? ""} onChange={(e) => e.target.value && setMouseMods({ ...MOUSE_TEMPLATES[e.target.value as TemplateId] })}>
          {!same && <option value="">-</option>}
          {(Object.keys(MOUSE_TEMPLATES) as TemplateId[]).map((t) => (
            <option key={t} value={t}>{TEMPLATES[t].name}</option>
          ))}
        </Select>
      </div>
      <div className={`mm-try ${held ? "on" : ""}`}>{held ? show(held) : MOUSE.tryKeys}</div>
      {MOUSE_ACTIONS.map((a) => (
        <div key={a} className={`row ${bad.has(a) ? "clash" : ""} ${held && normalizeMods(m[a]) === held ? "held" : ""}`} title={bad.has(a) ? MOUSE.clash : undefined}>
          <span>{MOUSE.actions[a]}</span>
          <Select value={m[a]} className={`mm-${a}`} onChange={(e) => setMouseMods({ ...m, [a]: e.target.value })}>
            {MOD_CHOICES.filter((c) => mac || !c.includes("Ctrl")).map((c) => (
              <option key={c} value={c}>{show(c)}</option>
            ))}
          </Select>
        </div>
      ))}
    </section>
  );
}
