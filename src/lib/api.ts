// Praten met de server. Op de site en in apps tot en met 0.31 komt het scherm
// van de server zelf: dan is het een gewone fetch met de cookie. Vanaf 0.32.0
// zit het scherm in de app (statische build, NEXT_PUBLIC_STUDIO_STATIC=1) en
// gaat elk verzoek naar ohmydaw.com met het token van de app als
// Authorization-header (src/proxy.ts zet CORS daarvoor).

import { hasEngine } from "@/lib/engine";

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!hasEngine()) throw new Error("geen app");
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

/** Is dit de statische studio in de app? Vast bij het bouwen. */
export const STATIC_STUDIO = process.env.NEXT_PUBLIC_STUDIO_STATIC === "1";

const BUILT_BASE = process.env.NEXT_PUBLIC_API_BASE || "https://ohmydaw.com";
/** Servers waar een test de statische studio op mag richten (localStorage `ohmydaw-api-base`). */
const KNOWN_BASES = ["https://ohmydaw.com", "https://dev.ohmydaw.com", "https://mini.ohmydaw.com", "http://localhost:4027"];

/** Waar de server staat: leeg (zelfde adres) of, in de app, ohmydaw.com. */
export function apiBase(): string {
  if (!STATIC_STUDIO) return "";
  try {
    const o = localStorage.getItem("ohmydaw-api-base");
    if (o && KNOWN_BASES.includes(o)) return o;
  } catch {}
  return BUILT_BASE;
}

/** Een pagina van de site (devlog, download, privacy): in de app het volle adres. */
export function siteUrl(path: string): string {
  return STATIC_STUDIO ? `${apiBase()}${path}` : path;
}

// Het token van de app, één keer uit de opslag van de app gelezen.
let token: Promise<string | null> | null = null;

/** Het token van de app, of null (niet ingelogd, of geen statische studio). */
export function appToken(): Promise<string | null> {
  if (!STATIC_STUDIO) return Promise.resolve(null);
  token ??= invoke<string | null>("auth_token_get").catch(() => {
    // Zonder app (headless test van de statische build) in localStorage.
    try {
      return localStorage.getItem("ohmydaw-test-token");
    } catch {
      return null;
    }
  });
  return token;
}

/** Ingelogd of uitgelogd in de app: het token bewaren of weggooien. */
export async function setAppToken(t: string | null): Promise<void> {
  token = Promise.resolve(t);
  await invoke("auth_token_set", { token: t }).catch(() => {
    try {
      if (t) localStorage.setItem("ohmydaw-test-token", t);
      else localStorage.removeItem("ohmydaw-test-token");
    } catch {}
  });
}

/** fetch naar /api/... op de goede server, met het token als de app er een heeft. */
export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  if (!STATIC_STUDIO) return fetch(path, init);
  // Antwoordt de app niet, dan zonder token verder (een foutmelding moet dan juist aankomen).
  const t = await Promise.race([appToken(), new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
  const headers = new Headers(init.headers);
  if (t) headers.set("authorization", `Bearer ${t}`);
  return fetch(`${apiBase()}${path}`, { ...init, headers, credentials: "omit" });
}

/** JSON van de server, of null als het niet lukt (offline, uitgelogd). */
export async function apiJson<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const r = await api(path, init);
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

/** JSON versturen. */
export function apiSend(path: string, method: string, body: unknown): Promise<Response> {
  return api(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
