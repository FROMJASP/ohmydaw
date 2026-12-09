// CORS voor de desktop-app. Vanaf 0.32.0 komt het scherm van de app uit de app
// zelf (tauri://localhost, op Windows http://tauri.localhost) en praat het met
// /api/... op ohmydaw.com, met het token als Authorization-header. Geen cookies
// over de grens (geen Allow-Credentials), dus een andere site kan hier niets mee
// wat ze zonder dit ook niet kon. localhost is er voor de headless tests van de
// statische build (scripts/serve-studio.mjs). Met inloggen doet de proxy niets.

import { NextResponse, type NextRequest } from "next/server";
import { frameAncestors, partnerOf } from "@/lib/embedPartners";

const APP_ORIGINS = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function allowed(origin: string | null): origin is string {
  return !!origin && (APP_ORIGINS.has(origin) || LOCAL.test(origin));
}

function cors(h: Headers, origin: string) {
  h.set("Access-Control-Allow-Origin", origin);
  h.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  h.set("Access-Control-Allow-Headers", "authorization, content-type");
  h.set("Access-Control-Max-Age", "600");
  h.append("Vary", "Origin");
}

export function proxy(req: NextRequest) {
  // De insluitbare opnemer (docs/embed.md): alleen in een iframe bij een bekende partner.
  if (req.nextUrl.pathname.startsWith("/embed")) {
    const res = NextResponse.next();
    const p = partnerOf(req.nextUrl.searchParams.get("partner"));
    res.headers.set("Content-Security-Policy", `frame-ancestors ${frameAncestors(p)}`);
    res.headers.set("Referrer-Policy", "strict-origin");
    return res;
  }
  const origin = req.headers.get("origin");
  if (!allowed(origin)) return NextResponse.next();
  if (req.method === "OPTIONS") {
    const res = new NextResponse(null, { status: 204 });
    cors(res.headers, origin);
    return res;
  }
  const res = NextResponse.next();
  cors(res.headers, origin);
  return res;
}

export const config = { matcher: ["/api/:path*", "/embed/:path*"] };
