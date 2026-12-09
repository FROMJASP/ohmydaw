import type { Metadata, Viewport } from "next";
import { EmbedRecorder } from "@/components/embed/EmbedRecorder";
import { embedSettings, partnerOf } from "@/lib/embedPartners";
import { EMBED_TEXT } from "@/i18n/embed";

// De opnemer in een iframe bij een partner (public/embed.js). Welke pagina hem mag insluiten zegt
// src/proxy.ts met frame-ancestors; hier alleen de instellingen.
export const metadata: Metadata = { title: "OhMyDAW Recorder", robots: { index: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

type Q = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function EmbedRecordPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = partnerOf(one(q.partner));
  if (!p) return <p className="omde-msg">{EMBED_TEXT[one(q.lang) === "nl" ? "nl" : "en"].badPartner}</p>;
  const s = embedSettings(p, { format: one(q.format), bitrate: one(q.bitrate), maxSeconds: one(q.maxSeconds), loudness: one(q.loudness), lang: one(q.lang) });
  const theme = one(q.theme) === "dark" ? "dark" : "light";
  return (
    <div data-theme={theme}>
      <EmbedRecorder partner={p.key} settings={s} origin={one(q.origin)} id={one(q.id)} />
    </div>
  );
}
