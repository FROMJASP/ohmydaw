import Link from "next/link";
import { Brand } from "@/components/Brand";
import { OmdMeter } from "@/components/site/OmdMeter";
import { CONTRIBUTING_URL, DISCORD_URL, SOURCE_URL } from "@/lib/links";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { getDict } from "@/i18n/server";
import { SITE } from "@/i18n/site";
import { latestRelease, Platform, Release, RELEASES_PAGE } from "@/lib/releases";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "OhMyDAW: the DAW the way you want it",
  description:
    "A DAW you set up completely your way, that follows you to any computer. Free, open source, no license. For Windows, Mac and Linux.",
};

type Os = "windows" | "mac" | "linux" | null;

function detectOs(ua: string): Os {
  if (/Android|iPhone|iPad/i.test(ua)) return null;
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "mac";
  if (/Linux|X11/i.test(ua)) return "linux";
  return null;
}

const mb = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;

export default async function Landing({ searchParams }: { searchParams: Promise<{ download?: string }> }) {
  const { lang } = await getDict();
  const s = SITE[lang];
  const os = detectOs((await headers()).get("user-agent") ?? "");
  const release = await latestRelease();
  const soon = (await searchParams).download === "soon";

  const has = (p: Platform) => release?.assets.find((a) => a.platform === p);
  // De hoofdknop: het eigen systeem als we dat weten en er een bestand voor is.
  const primary: { href: string; label: string } | null =
    os === "windows" && has("windows")
      ? { href: "/download/windows", label: s.downloadFor(s.windows) }
      : os === "mac" && (has("mac-arm") || has("mac-intel"))
        ? { href: "#download", label: s.downloadFor(s.mac) }
        : os === "linux" && has("linux-appimage")
          ? { href: "#download", label: s.downloadFor(s.linux) }
          : null;

  // De systemen met hun bestanden; je eigen systeem staat groot, de rest klein eronder.
  const groups = {
    windows: { title: s.windows, items: [{ p: "windows" as Platform, label: s.winInstaller, req: s.windowsReq }], note: undefined as string | undefined },
    mac: {
      title: s.mac,
      items: [
        { p: "mac-arm" as Platform, label: s.macArm, req: s.macArmReq },
        { p: "mac-intel" as Platform, label: s.macIntel, req: s.macIntelReq },
      ],
      note: s.macWhich as string | undefined,
    },
    linux: {
      title: s.linux,
      items: [
        { p: "linux-appimage" as Platform, label: s.appImage, req: s.linuxReq },
        { p: "linux-deb" as Platform, label: s.deb },
        { p: "linux-rpm" as Platform, label: s.rpm },
      ],
      note: undefined as string | undefined,
    },
  };
  const own = os;

  return (
    <div className="site">
      <header className="top">
        <Link href="/" className="brand"><Brand className="brand-in" /></Link>
        <nav>
          <a href="#features" className="hide-sm">{s.navFeatures}</a>
          <Link href="/devlog" className="hide-sm">Devlog</Link>
          <a href={DISCORD_URL} className="hide-sm">Discord</a>
          <a href={primary?.href ?? "#download"} className="btn">{s.downloadAll}</a>
        </nav>
      </header>

      <section className="hero">
        <div className="meter">
          <OmdMeter className="omd" />
        </div>
        <h1>{s.title}</h1>
        <p className="lead">{s.lead}</p>
        <div className="ctas">
          <a href={primary?.href ?? "#download"} className="btn primary">{primary?.label ?? s.downloadAll}</a>
        </div>
        <p className="small">{s.free}</p>
      </section>

      <div className="shot">
        {/* Hoe je de studio naar je hand zet; maken met scripts/devlog-media.mjs layout. */}
        <video src="/devlog/layout.mp4" poster="/devlog/layout.jpg" aria-label={s.yoursTitle} autoPlay muted loop playsInline preload="metadata" />
      </div>

      <section id="features" className="wrap">
        <h2>{s.yoursTitle}</h2>
        <p className="intro">{s.yoursIntro}</p>
        <ul className="rows">
          {s.yours.map((f) => (
            <li key={f.t}>
              <h3>{f.t}</h3>
              <p>{f.d}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="wrap truth">
        <div>
          <h2>{s.freeTitle}</h2>
          <p>{s.freeBody}</p>
        </div>
        <ul>
          {s.freeChecks.map((c) => (
            <li key={c}>
              <svg width="16" height="16" viewBox="0 0 14 14" aria-hidden>
                <path d="M2.5 7.5l3 3 6-7" fill="none" stroke="#4fd36a" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {c}
            </li>
          ))}
        </ul>
      </section>

      <p className="wrap devnote">
        {s.devNote} <Link href="/devlog">devlog</Link>.
      </p>

      <section id="download" className="band dlcenter">
        <div className="wrap">
          <h2>{s.downloadTitle}</h2>
          <p className="intro">{s.downloadIntro}</p>
          {soon && release && <p className="note">{s.downloadSoon}</p>}
          {release && <p className="dlver num">v{release.version}{release.prerelease ? " beta" : ""}</p>}
          {/* Drie kaarten, je eigen systeem eerst en uitgelicht; per kaart alleen de knoppen. */}
          <div className="dl">
            {(own ? [own, ...(Object.keys(groups) as (keyof typeof groups)[]).filter((k) => k !== own)] : (Object.keys(groups) as (keyof typeof groups)[])).map((k) => (
              <DownloadCard key={k} os={k} title={groups[k].title} highlight={k === own} mine={s.yourSystem} items={groups[k].items} note={groups[k].note} release={release} notYet={s.notYet} />
            ))}
          </div>
          {/* De Mac-app is ondertekend en door Apple gecontroleerd (0.255.0); alleen Windows en Linux vragen nog iets bij de eerste keer. */}
          {(own === "windows" || own === "linux") && (
            <details className="firsthelp">
              <summary>{s.unsignedTitle}</summary>
              <p>{own === "windows" ? s.winFirstOpen : s.linuxFirstOpen}</p>
            </details>
          )}
        </div>
      </section>

      <footer className="wrap foot">
        <span>{s.footer}</span>
        <span>
          <Link href="/devlog">Devlog</Link> · <a href={DISCORD_URL}>Discord</a> · <a href={CONTRIBUTING_URL}>{s.contribute}</a> · <Link href="/privacy">Privacy</Link> · <a href={SOURCE_URL}>{s.source}</a>
        </span>
      </footer>
    </div>
  );
}

const OS_ICON: Record<"mac" | "windows" | "linux", React.ReactNode> = {
  mac: <path d="M11.2 8.5c0-1.6 1.3-2.3 1.4-2.4-.8-1.1-2-1.3-2.4-1.3-1-.1-2 .6-2.5.6s-1.3-.6-2.2-.6C4.4 4.8 3.3 5.5 2.7 6.6c-1.2 2.1-.3 5.3.9 7 .6.8 1.2 1.8 2.1 1.7.9 0 1.2-.5 2.2-.5s1.3.5 2.2.5c.9 0 1.5-.9 2-1.7.6-.9.9-1.8.9-1.9 0 0-1.8-.7-1.8-3.2ZM9.6 3.6c.5-.6.8-1.4.7-2.2-.7 0-1.5.5-2 1.1-.4.5-.8 1.3-.7 2.1.8.1 1.5-.4 2-1Z" fill="currentColor" />,
  windows: <path d="M1.5 3.2 7 2.4v5.2H1.5Zm6.4-.9 6.6-.9v6.2H7.9ZM1.5 8.4H7v5.3l-5.5-.8Zm6.4 0h6.6v6.2l-6.6-.9Z" fill="currentColor" />,
  linux: <path d="M8 1.5c-1.7 0-2.6 1.4-2.6 3.2 0 1.2.3 1.8-.4 2.9-.8 1.2-2 2.6-2 4.4 0 .5.2.9.5 1.2l-.6.9c-.2.4.1.9.6.9h9c.5 0 .8-.5.6-.9l-.6-.9c.3-.3.5-.7.5-1.2 0-1.8-1.2-3.2-2-4.4-.7-1.1-.4-1.7-.4-2.9 0-1.8-.9-3.2-2.6-3.2Zm-1 3a.6.6 0 1 1 0 1.2.6.6 0 0 1 0-1.2Zm2 0a.6.6 0 1 1 0 1.2.6.6 0 0 1 0-1.2Z" fill="currentColor" />,
};

function DownloadCard({
  os,
  title,
  items,
  note,
  release,
  highlight,
  mine,
  notYet,
}: {
  os: "mac" | "windows" | "linux";
  title: string;
  items: { p: Platform; label: string; req?: string }[];
  note?: string;
  release: Release | null;
  highlight: boolean;
  mine: string;
  notYet: string;
}) {
  return (
    <div className={`card dlcard ${highlight ? "hl" : ""}`}>
      <div className="dlh">
        <svg viewBox="0 0 16 16" width="22" height="22" aria-hidden>{OS_ICON[os]}</svg>
        <h3>{title}</h3>
        {highlight && <span className="mine">{mine}</span>}
      </div>
      {items.map((it, i) => {
        const asset = release?.assets.find((a) => a.platform === it.p);
        const cls = `file ${highlight && i === 0 ? "main" : ""}`;
        // Konden we GitHub even niet vragen, dan gaat de link naar de releasepagina daar.
        if (!release || asset) {
          return (
            <a key={it.p} href={release ? `/download/${it.p}` : RELEASES_PAGE} className={cls} title={it.req}>
              <b>{it.label}</b>
              <span className="num">{asset ? mb(asset.size) : "GitHub"}</span>
            </a>
          );
        }
        return (
          <div key={it.p} className="file off">
            <b>{it.label}</b>
            <span>{notYet}</span>
          </div>
        );
      })}
      {note && <p className="small">{note}</p>}
    </div>
  );
}
