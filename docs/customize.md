# Eén Customize-venster

5-12-2026, app 0.224.0. Jasper: "We hebben nu verschillende soorten customise schermen maar ik stel voor dat we dit in 1
scherm maken." "Workspace" is het geheel van al je aanpassingen; zo heet het overkoepelend.

## Wat het is

Een zwevend venster (`CustomizeWindow.tsx`, stijl `customize.css`, teksten `src/i18n/customize.ts`), niet modaal en te
verslepen (`useDragWindow("customize")`), zodat je de studio ernaast ziet veranderen. Esc sluit (`useEscClose`). StudioMenus
tekent het, dus het werkt in Edit, Mix, Projects en elk los venster. Links de onderdelen, rechts hun instellingen:

| Onderdeel | Inhoud | Was |
|---|---|---|
| Workspace | workspaces kiezen, bewaren, weggooien (rode vraag), delen en gedeelde bekijken (`openSharedWorkspaces`) | View > Workspace (alleen nog snel wisselen; bewaren en delen staan sinds 0.227.0 alleen hier, in het macOS-menu blijven `ws:*`) |
| Layout | template ("Start from"), export/import, panelen links/rechts/verborgen, "Drag panels…" (sinds 0.234.0 zonder kant, accent en onderdelen van de kop) | View > Customize layout (de sleepstand bestaat nog, via de knop) |
| Toolbar | de balk op ware grootte (`ToolbarCustomizerBody`) | Customize toolbar, een los venster |
| Track headers | het spoor op vier hoogtes (`HeaderCustomizerBody`) | Customize track headers, een los venster |
| Mouse | `MouseMappings` | onderaan het sneltoetsenvenster |
| Keys | `HotkeysPanel noMouse` (sets, alle commando's, MIDI, scripts) | het sneltoetsenvenster |
| Theme | `ThemeSection` in `ThemeWindow.tsx`: thema-kaarten per DAW, accent, Clips, Timeline, Piano roll | nieuw |
| Preferences | uitlegvak aan/uit, updates, cursor, broncode (AGPL) | Setup > Preferences |

## Ronde 2: één plek per instelling, zien wat je verandert (6-12-2026, app 0.234.0)

Jasper: "De look bij theme is totaal niet goed ontworpen je kan helemaal niet zien wat je precies veranderd. In customize
staat hij layout dingen als track header aanpassen maar daar hebben we track headers voor toch?" Regel: één handeling, één
naam, één plek. Elke instelling draagt `data-setting="<id>"` in precies één onderdeel; `settingsIndex` in
CustomizeWindow.tsx is de lijst (zoeken gebruikt hem, de test controleert hem).

| Instelling | Was | Nu |
|---|---|---|
| Spoorkoppen links/rechts | Layout | Track headers > Side |
| Onderdelen van de spoorkop (●, I, S, M ...) | Layout (knoppenrij) en Track headers | alleen Track headers (de vier hoogtes) |
| Density, Buttons | Theme > Look | Track headers > Look |
| Track names, Track color (kleurstrook) | Theme > Look | Track headers > Look |
| Accentkleur | Layout | Theme > Accent |
| Scrolling (per pagina of gecentreerd) | Theme > Look | Preferences |
| Clips, Clip names, Waveform, Corners | Theme > Look | Theme > Clips |
| Clip edges, Grid, Selection, Playhead | Theme > Look | Theme > Timeline |
| Velocity | Theme > Look | Theme > Piano roll |
| Reset van de toolbar en de spoorkop | knop onderaan het onderdeel | Reset naast de titel van het onderdeel |

Layout houdt "Start from" (een template zet panelen, kant en look samen: dat is een startpunt, geen tweede plek),
de panelen en Export/Import. De sleepstand ("Drag panels…", `LayoutBar`) toont dezelfde regels. Het View-menu wisselt
alleen dingen (golfvorm, panelen tonen) en verwijst naar Customize; het is geen tweede plek met andere namen.

**Zien wat je verandert**: elke keuze is een rij tegels (`LookRow` in `LookControls.tsx`); een tegel is een getekend stukje
studio (`MiniStudio` in `LookPreview.tsx`, SVG) in de kleuren van het actieve thema (`useActivePalette`, ook de accentkleur)
met precies die ene waarde anders, ingezoomd op waar het om gaat (`Focus`: clip, lanes, head). Aanwijzen of focus zet het
attribuut op html, de studio erachter toont het meteen; weggaan of het venster sluiten zet het terug (`previewAttr`).
Thema's zijn kaarten met de hele mini-studio in hun eigen kleuren en look, per DAW een groep met Dark en Light naast elkaar
(`dawOf`). Boven Look staat of de look van het thema in gebruik is ("Classic Pro Dark look") of een knop "Use the ... look".

**Zoeken** bovenin de lijst links: over naam, onderdeel en trefwoorden van elke instelling, Enter of klik springt erheen en
laat de rij even oplichten (`cz-flash`). **Reset** naast de titel voor Layout (panelen), Toolbar, Track headers (onderdelen,
kant, Density, Buttons, namen, kleurstrook) en Theme (OhMyDAW Dark, geen accent, Clips/Timeline/Piano roll); grijs als
alles al standaard is (`RESETS`).

Bord: hub `ba ?set=customize-5` (0.233 en nu).

## Openen

`openCustomize(onderdeel?, toggle?)` (`src/lib/customize.ts`, event `studio:customize`). Zonder onderdeel: waar je het
laatst was (`ohmydaw-customize`). Commando's: `customizeLayout` heet nu "Customize" (zelfde id, dus bestaande toetsen
blijven; nog eens drukken sluit), `preferences` opent Preferences, `hotkeys` opent Keys. Rechtsklik > "Customize…" opent op
het juiste onderdeel: lege plek in de balk (Toolbar), spoorkop (Track headers). View-menu en het macOS-menu hebben één
regel "Customize…". `studio:open` met `hotkeys` of `prefs` (oude aanroepen) gaat ook naar dit venster.

Wat alleen het Edit-venster kan (een workspace op het project zetten, de sleepstand van de panelen) meldt EditWindow via
`setCustomizeHost`; op Projects geldt alleen de indeling.

## Testen

`tests/e2e/customize.mjs` (in `pnpm test:e2e`): ook dat elke `data-setting` in één onderdeel staat en alles uit
`settingsIndex` daar ook echt staat, zoeken, Reset, dat elke tegel anders is en het thema volgt, en aanwijzen.

## Edit-menu in de kopbalk

Sinds 0.227.0 (`EditMenu.tsx`): Undo, Redo en Undo History, in Edit en Mix gelijk, roept `cmdRun` aan.
