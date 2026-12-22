import { Inter } from "next/font/google";
import "./studio.css";
import "./midi.css";
// Hier en niet in RegionClip: verify:theory laadt RegionClip (zoneAt) zonder CSS.
import "@/components/studio/regions.css";
import "@/components/studio/collections.css";
import "@/components/studio/themes.css";
import "@/components/studio/heads.css";
import { DEFAULT_THEME_CSS } from "@/lib/themes";
import { ThemeHost } from "@/components/studio/ThemeHost";
import { getLang } from "@/i18n/server";
import { HotkeysProvider } from "@/components/studio/Hotkeys";
import { AppAlive } from "@/components/studio/AppAlive";
import { AppOnly } from "@/components/studio/AppOnly";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

/** De studio: het hele venster is de DAW, met sneltoetsen die je zelf instelt. */
export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  return (
    <div className={inter.variable}>
      <style dangerouslySetInnerHTML={{ __html: DEFAULT_THEME_CSS }} />
      <ThemeHost />
      <AppOnly lang={lang}>
        <HotkeysProvider lang={lang}><AppAlive />{children}</HotkeysProvider>
      </AppOnly>
    </div>
  );
}
