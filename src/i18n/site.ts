// Teksten van de landingspagina.

import type { Lang } from "./dict";

const nl = {
  navFeatures: "Maak hem van jou",
  navDownload: "Download",
  openApp: "Open de studio",
  kicker: "Opnemen · bewerken · mixen · gratis",
  title: "De DAW zoals jij hem wil.",
  lead:
    "Geen licentiecode. Geen iLok. Geen abonnement. Geen account. Niemand die bepaalt hoe jij werkt. Verplaats wat je wil, verberg wat je wil, gebruik je eigen sneltoetsen. Het is jouw DAW, niet de onze.",
  downloadFor: (os: string) => `Download voor ${os}`,
  downloadAll: "Download",
  tryBrowser: "Open in je browser",
  free: "Gratis en open source · Windows, Mac en Linux",


  yoursTitle: "Helemaal van jou",
  yoursIntro: "Andere DAW's bepalen hoe jij werkt. Hier bepaal jij het. En het wordt elke week beter.",
  yours: [
    { t: "Zet alles waar jij het wil", d: "Sleep panelen naar links of rechts, verberg wat je niet gebruikt, zet de spoorkoppen rechts zoals in Ableton of bewerk staand. Elk paneel zo breed als jij wil." },
    { t: "Jij kiest wat een spoor laat zien", d: "Opnemen, meeluisteren, ingang, takes, pan, inserts, meter: zet aan wat je nodig hebt. Je ziet meteen hoe een spoor eruitziet als het klein, middel of groot is." },
    { t: "Je eigen sneltoetsen", d: "Begin met de toetsen van Pro Tools, Logic, Ableton, Cubase of REAPER en verander wat je wil. Klik op een knop en druk zijn nieuwe toets." },
    { t: "Je indeling gaat met je mee", d: "Log in op een andere computer en je studio staat er precies zo. Of bewaar je indeling als bestand en deel hem." },
  ] as { t: string; d: string }[],

  freeTitle: "Van jou, zonder licentie",
  freeBody:
    "Geen licentiecode, geen dongle, geen abonnement, geen account. De code is open (AGPL), dus niemand kan hem je afpakken of er ineens geld voor vragen. Je projecten zijn gewone mappen, je opnames gewone WAV-bestanden. Van jou.",
  freeChecks: ["geen licentie of abonnement", "open source (AGPL-3.0)", "projecten en opnames op je eigen schijf", "Windows, Mac en Linux"],
  devNote: "OhMyDAW is volop in ontwikkeling. Wat er nieuw is staat in de",

  downloadTitle: "Download",
  downloadIntro: "Geen account, geen licentiecode, geen abonnement. Downloaden, openen, muziek maken.",
  otherSystems: "Andere systemen",
  winInstaller: "Installatieprogramma",
  winFirstOpen: "Windows waarschuwt de eerste keer, omdat de app nog niet ondertekend is: klik op Meer informatie en dan Toch uitvoeren.",
  linuxFirstOpen: "AppImage: maak het bestand uitvoerbaar (rechtsklik, Eigenschappen) en dubbelklik.",
  downloadSoon: "De eerste versie staat er bijna. Kom snel terug.",
  notYet: "Nog niet beschikbaar",
  yourSystem: "Jouw systeem",
  version: (v: string, pre: boolean) => `Versie ${v}${pre ? " (proefversie)" : ""}`,
  windows: "Windows",
  windowsReq: "Windows 10 of nieuwer",
  mac: "Mac",
  macArm: "Apple-chip",
  macArmReq: "M1 of nieuwer, macOS 11 of nieuwer",
  macIntel: "Intel",
  macIntelReq: "macOS 10.15 of nieuwer",
  macWhich: "Twijfel? Appelmenu > Over deze Mac.",
  linux: "Linux",
  linuxReq: "Ubuntu 22.04, Debian 12 of vergelijkbaar",
  appImage: "AppImage",
  deb: ".deb",
  rpm: ".rpm",
  unsignedTitle: "Eerste keer openen",
  unsignedBody:
    "De app is nog niet ondertekend, dus je systeem waarschuwt. Op Windows: Meer informatie, dan Toch uitvoeren. Op de Mac: zie de stappen hieronder.",
  footer: "Gratis en open source",
  source: "Broncode (AGPLv3)",
  contribute: "Meebouwen",
  lyricsCredit: "Songteksten via",
};

export type SiteDict = typeof nl;

const en: SiteDict = {
  navFeatures: "Make it yours",
  navDownload: "Download",
  openApp: "Open the studio",
  kicker: "Record · edit · mix · free",
  title: "The DAW the way you want it.",
  lead:
    "No license key. No iLok. No subscription. No account. Nobody telling you how to work. Move anything, hide anything, use your own shortcuts. It's your DAW, not ours.",
  downloadFor: (os: string) => `Download for ${os}`,
  downloadAll: "Download",
  tryBrowser: "Open in your browser",
  free: "Free and open source · Windows, Mac and Linux",


  yoursTitle: "Completely yours",
  yoursIntro: "Other DAWs decide how you work. Here you do. And it gets better every week.",
  yours: [
    { t: "Put everything where you want it", d: "Drag panels left or right, hide what you don't use, put the track headers on the right like Ableton or edit vertically. Make any panel as wide as you like." },
    { t: "You choose what a track shows", d: "Record, monitor, input, takes, pan, inserts, meter: turn on what you need. You see right away how a track looks when it's small, medium or large." },
    { t: "Your own shortcuts", d: "Start from the keys of Pro Tools, Logic, Ableton, Cubase or REAPER and change anything. Click a button and press its new key." },
    { t: "Your setup travels with you", d: "Log in on another computer and your studio looks exactly the same. Or save your layout as a file and share it." },
  ] as { t: string; d: string }[],

  freeTitle: "Yours, without a license",
  freeBody:
    "No license key, no dongle, no subscription, no account. The code is open (AGPL), so nobody can take it away from you or start charging for it. Your projects are plain folders, your recordings plain WAV files. Yours.",
  freeChecks: ["no license or subscription", "open source (AGPL-3.0)", "projects and recordings on your own drive", "Windows, Mac and Linux"],
  devNote: "OhMyDAW is in active development. See what's new in the",

  downloadTitle: "Download",
  downloadIntro: "No account, no license key, no subscription. Download it, open it, make music.",
  otherSystems: "Other systems",
  winInstaller: "Installer",
  winFirstOpen: "Windows warns you the first time because the app isn't signed yet: click More info, then Run anyway.",
  linuxFirstOpen: "AppImage: make the file executable (right-click, Properties) and double-click it.",
  downloadSoon: "The first version is almost here. Check back soon.",
  notYet: "Not available yet",
  yourSystem: "Your system",
  version: (v: string, pre: boolean) => `Version ${v}${pre ? " (preview)" : ""}`,
  windows: "Windows",
  windowsReq: "Windows 10 or newer",
  mac: "Mac",
  macArm: "Apple chip",
  macArmReq: "M1 or newer, macOS 11 or newer",
  macIntel: "Intel",
  macIntelReq: "macOS 10.15 or newer",
  macWhich: "Not sure? Apple menu > About This Mac.",
  linux: "Linux",
  linuxReq: "Ubuntu 22.04, Debian 12 or similar",
  appImage: "AppImage",
  deb: ".deb",
  rpm: ".rpm",
  unsignedTitle: "Opening it the first time",
  unsignedBody:
    "The app isn't signed yet, so your system will warn you. On Windows: More info, then Run anyway. On a Mac, see the steps below.",
  footer: "Free and open source",
  source: "Source code (AGPLv3)",
  contribute: "Contribute",
  lyricsCredit: "Lyrics via",
};

export const SITE: Record<Lang, SiteDict> = { nl, en };
