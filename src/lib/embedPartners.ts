// De partners van de insluitbare opnemer (docs/embed.md): wie hem in een iframe mag zetten en met
// welke standaarden. Een register in code, geen tabel: een partner erbij is een regel hier en een
// deploy. Zonder React en zonder browser, want src/proxy.ts leest het ook (frame-ancestors).

export type EmbedFormat = "mp3" | "wav";
export type EmbedLang = "en" | "nl";

export interface EmbedSettings {
  format: EmbedFormat;
  /** kbps voor mp3. */
  bitrate: number;
  /** Langste opname in seconden. */
  maxSeconds: number;
  /** Luidheidsdoel (LUFS en plafond in dBTP); null laat het niveau zoals het is. */
  loudness: { lufs: number; ceiling: number } | null;
  /** Accentkleur (hex); nooit oranje. */
  accent: string;
  lang: EmbedLang;
}

export interface EmbedPartner {
  key: string;
  name: string;
  /** Oorsprongen die de opnemer mogen insluiten: "https://x.nl", of met poort-joker "http://localhost:*". */
  origins: string[];
  /**
   * Oorsprongen die hoger in de keten mogen staan (de pagina van de partner zit zelf in een iframe),
   * alleen voor frame-ancestors: die toetst elke voorouder. Berichten gaan nooit naar deze oorsprongen.
   */
  ancestors?: string[];
  defaults: EmbedSettings;
}

const LOCAL = ["http://localhost:*"];

const BASE: EmbedSettings = {
  format: "mp3",
  bitrate: 128,
  maxSeconds: 600,
  loudness: { lufs: -16, ceiling: -1 },
  accent: "#3fbf6a",
  lang: "en",
};

export const EMBED_PARTNERS: EmbedPartner[] = [
  {
    key: "stemacteren",
    name: "Stemacteren",
    origins: [
      "https://stemacteren.nl",
      "https://www.stemacteren.nl",
      "https://app.stemacteren.nl",
      "https://x.stemacteren.nl",
      "https://x.dev.stemacteren.nl",
      "https://mini.stemacteren.nl",
      "https://dev.stemacteren.nl",
      "https://predev.stemacteren.nl",
      "http://127.0.0.1:*",
      ...LOCAL,
    ],
    // De app van Stemacteren draait ook in de 1plek-hub (iframe naar x.stemacteren.nl).
    ancestors: ["https://iam.1plek.com", "https://iam.mini.1plek.com", "https://dev.iam.1plek.com", "https://iam.predev.1plek.com"],
    // Mp3 zodat hun servers niet vollopen (Jasper, 9-12-2026); stem op -16 LUFS zoals een podcast.
    defaults: { ...BASE, accent: "#0ea5e9", lang: "nl" },
  },
  {
    // De voorbeeldpagina op onze eigen site (public/embed-demo.html).
    key: "demo",
    name: "OhMyDAW",
    origins: ["https://ohmydaw.com", "https://dev.ohmydaw.com", "https://mini.ohmydaw.com", ...LOCAL],
    defaults: BASE,
  },
];

export function partnerOf(key: string | null | undefined): EmbedPartner | null {
  return EMBED_PARTNERS.find((p) => p.key === key) ?? null;
}

/** Mag `origin` (zoals de browser hem geeft: schema, host, poort) deze partner insluiten? */
export function originAllowed(p: EmbedPartner, origin: string | null | undefined): boolean {
  if (!origin) return false;
  return p.origins.some((o) => {
    if (o.endsWith(":*")) {
      const base = o.slice(0, -2);
      return origin === base || (origin.startsWith(base + ":") && /^\d+$/.test(origin.slice(base.length + 1)));
    }
    return origin === o;
  });
}

/** De waarde voor `Content-Security-Policy: frame-ancestors` (onbekende partner: niemand). */
export function frameAncestors(p: EmbedPartner | null): string {
  return p ? [...p.origins, ...(p.ancestors ?? [])].join(" ") : "'none'";
}

const BITRATES = [64, 96, 128, 160, 192, 256, 320];

/** Wat de pagina vraagt, binnen de grenzen; ontbrekend of ongeldig valt terug op de partner. */
export function embedSettings(p: EmbedPartner, q: Record<string, string | null | undefined>): EmbedSettings {
  const d = p.defaults;
  const num = (v: string | null | undefined) => (v == null || v === "" ? NaN : Number(v));
  const format: EmbedFormat = q.format === "wav" || q.format === "mp3" ? q.format : d.format;
  const br = num(q.bitrate);
  const bitrate = BITRATES.includes(br) ? br : d.bitrate;
  const ms = num(q.maxSeconds);
  const maxSeconds = Number.isFinite(ms) ? Math.round(Math.min(3600, Math.max(5, ms))) : d.maxSeconds;
  let loudness = d.loudness;
  if (q.loudness === "off") loudness = null;
  else {
    const l = num(q.loudness);
    if (Number.isFinite(l)) loudness = { lufs: Math.min(-6, Math.max(-36, l)), ceiling: d.loudness?.ceiling ?? -1 };
  }
  const lang: EmbedLang = q.lang === "nl" || q.lang === "en" ? q.lang : d.lang;
  return { format, bitrate, maxSeconds, loudness, accent: d.accent, lang };
}
