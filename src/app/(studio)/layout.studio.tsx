// De studio in de statische build (zie layout.studio.tsx in de root). Geen
// AppOnly: deze bestanden zitten alleen in de app.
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
import { HotkeysProvider } from "@/components/studio/Hotkeys";
import { AppAlive } from "@/components/studio/AppAlive";
import { StaticShell } from "@/components/studio/StaticStudio";
import { CarryOver } from "@/components/studio/CarryOver";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export default function StaticStudioLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={inter.variable}>
      <style dangerouslySetInnerHTML={{ __html: DEFAULT_THEME_CSS }} />
      <ThemeHost />
      <StaticShell>
        <CarryOver>
          <HotkeysProvider lang="en"><AppAlive />{children}</HotkeysProvider>
        </CarryOver>
      </StaticShell>
    </div>
  );
}
