"use client";

// Na een deploy draait een open venster nog de oude versie tot je herlaadt; de
// desktop-app laat het scherm van de site zien en heeft geen herlaadknop. Dit
// kijkt elke minuut en elke keer dat het venster weer in beeld komt of er een
// nieuwe versie is, en biedt dan herladen aan. Herladen wacht tot de laatste
// wijziging opgeslagen is (de studio zet window.__makemusicSaving zolang er
// iets onderweg is), zodat er nooit werk verloren gaat.

import { useEffect, useState } from "react";
import { useT } from "@/i18n/client";

const TEXT = {
  nl: {
    ready: "Er staat een nieuwe versie van OhMyDAW klaar.",
    reload: "Bijwerken",
    saving: "Je project wordt opgeslagen, daarna werkt hij bij…",
    updating: "Bijwerken…",
    stuck: "Opslaan lukt nu niet. Toch bijwerken? Je laatste wijzigingen kunnen dan weg zijn.",
    anyway: "Toch bijwerken",
    later: "Later",
  },
  en: {
    ready: "A new version of OhMyDAW is ready.",
    reload: "Update",
    saving: "Saving your project, then updating…",
    updating: "Updating…",
    stuck: "Saving doesn't work right now. Update anyway? Your latest changes may be lost.",
    anyway: "Update anyway",
    later: "Later",
  },
};

declare global {
  interface Window {
    __makemusicSaving?: boolean;
    __ohmydawAppUpdate?: boolean;
  }
}

async function current(): Promise<string | null> {
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    if (!res.ok) return null;
    return ((await res.json()) as { version: string }).version;
  } catch {
    return null;
  }
}

export function NewVersion() {
  const { lang } = useT();
  const t = TEXT[lang];
  const [ready, setReady] = useState(false);
  /** Bezig met bijwerken: "saving" zolang de studio nog opslaat, daarna "updating". */
  const [waiting, setWaiting] = useState<false | "saving" | "updating">(false);
  const [stuck, setStuck] = useState(false);
  /** Later: weg tot de volgende versie. */
  const [later, setLater] = useState(false);
  /** Staat de melding van de app-update er al, dan is die genoeg (herstarten laadt de nieuwe versie). */
  const [appUpdate, setAppUpdate] = useState(false);
  useEffect(() => {
    const on = () => setAppUpdate(!!window.__ohmydawAppUpdate);
    on();
    window.addEventListener("ohmydaw-app-update", on);
    return () => window.removeEventListener("ohmydaw-app-update", on);
  }, []);

  useEffect(() => {
    // De insluitbare opnemer (docs/embed.md) staat op de pagina van een ander: daar nooit "Reload".
    if (location.pathname.startsWith("/embed")) return;
    let start: string | null = null;
    let alive = true;
    const check = async () => {
      const v = await current();
      if (!alive || !v) return;
      if (start === null) start = v;
      else if (v !== start) setReady(true);
    };
    void check();
    const timer = window.setInterval(check, 60_000);
    const onShow = () => document.visibilityState === "visible" && void check();
    window.addEventListener("focus", onShow);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onShow);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);

  if (!ready || later || appUpdate) return null;

  /**
   * Pas herladen als de nieuwe versie er helemaal is: de pagina, en ook haar
   * stylesheets en scripts. Tijdens een deploy geeft de oude server die nog niet,
   * en dan zag je een kale pagina. Drie keer achter elkaar goed, dan pas herladen.
   */
  async function reloadWhenUp() {
    let good = 0;
    for (let i = 0; i < 60 && good < 3; i++) {
      try {
        const r = await fetch(window.location.pathname, { cache: "no-store" });
        const html = r.ok ? await r.text() : "";
        const files = [...html.matchAll(/(?:href|src)="(\/_next\/static\/[^"]+\.(?:css|js))"/g)].map((m) => m[1]).slice(0, 12);
        const ok = r.ok && files.length > 0 && (await Promise.all(files.map((f) => fetch(f, { method: "HEAD", cache: "no-store" }).then((x) => x.ok, () => false)))).every(Boolean);
        good = ok ? good + 1 : 0;
      } catch {
        good = 0;
      }
      if (good < 3) await new Promise((res) => setTimeout(res, good ? 400 : 1500));
    }
    window.location.reload();
  }

  function reload() {
    setWaiting(window.__makemusicSaving ? "saving" : "updating");
    // Wachten tot je project opgeslagen is. Lukt dat na twintig seconden nog
    // niet, dan niet stilletjes herladen (dan was je werk weg), maar vragen.
    const until = Date.now() + 20_000;
    const go = () => {
      if (window.__makemusicSaving && Date.now() < until) return void window.setTimeout(go, 150);
      if (window.__makemusicSaving) return setStuck(true);
      setWaiting("updating");
      void reloadWhenUp();
    };
    go();
  }

  // Rechtsonder, net als de melding van de app-update: één plek voor nieuwe versies.
  const btn = (primary: boolean): React.CSSProperties => ({
    padding: "5px 12px", borderRadius: 4, cursor: "var(--cur-pointer)", font: "600 12.5px/1.2 system-ui, sans-serif",
    border: "1px solid #000", color: primary ? "var(--acc-ink)" : "#e8e8e8",
    background: primary ? "linear-gradient(180deg,var(--acc-hi),var(--acc-lo))" : "linear-gradient(180deg,#5a5a5d,#444447)",
  });
  return (
    <div
      role="status"
      style={{
        position: "fixed", right: 16, bottom: 16, zIndex: 1000, maxWidth: 360, padding: "12px 14px",
        background: "#1f1f21", color: "#e8e8e8", border: "1px solid #000", borderRadius: 6,
        boxShadow: "0 8px 24px rgba(0,0,0,.45)", font: "500 13px/1.4 system-ui, sans-serif",
      }}
    >
      <div>{stuck ? t.stuck : waiting ? t[waiting] : t.ready}</div>
      {(!waiting || stuck) && (
        <div style={{ display: "flex", gap: 8, marginTop: 10, justifyContent: "flex-end" }}>
          {!stuck && <button onClick={() => setLater(true)} style={btn(false)}>{t.later}</button>}
          <button onClick={stuck ? () => void reloadWhenUp() : reload} style={btn(true)}>{stuck ? t.anyway : t.reload}</button>
        </div>
      )}
    </div>
  );
}
