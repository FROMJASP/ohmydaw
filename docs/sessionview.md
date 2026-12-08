# Session View

Stand: 8-12-2026 (ronde 3, zie onderaan). Daarvoor 6-12-2026 (app 0.235.0). Eerste versie 4-12-2026 (app 0.149.0) als zwevend venster. Jasper, 6-12-2026: "Session
scherm lijkt en werkt echt totaal niet zoals in ableton kan je daar onderzoek naar doen? Moet session niet precies naast
editmix staan samen in 1 ding?"

## Onderzoek: Ableton Live 12

Bronnen: de handleiding van Live 12 (hoofdstukken "Session View" en "Launching Clips", ableton.com/en/live-manual/12) en
persbeelden van Live 12 (`.qa-out/designs/daw-ref/ableton/other-dark-session.png` en `mix-1.png`, bron in
`sources.json`). Beelden naast elkaar: hub, tab Before / after, `?set=session-6`.

| Ableton Live 12 | Wij tot 0.234.0 | Wat we bouwen (0.235.0) |
|---|---|---|
| **Eigen weergave**, Tab wisselt Arrangement en Session; geen apart mixervenster | zwevend venster bovenop Edit, eigen knop naast Edit \| Mix | Session is de derde knop in hetzelfde vak: **Edit \| Mix \| Session**, de weergave neemt de plek van Edit en Mix in. Commando `sessionView` wisselt naar Session en terug naar de vorige weergave; in de Ableton-set op **Tab** |
| Sporen als kolommen, titelbalk in de kleur van het spoor | smalle kop met een gekleurde streep | titelbalk vol in de spoorkleur, naam in `inkOn` |
| Scènes als rijen, **Main** rechts met per scène een launch-driehoek, naam en nummer | ▶ met de naam links | Main-kolom rechts (blijft staan bij horizontaal scrollen), driehoek, naam, nummer; een scène waarvan alle clips spelen licht groen op |
| Clip: vak in de clipkleur, links een launch-driehoek | knop met ▶ en naam | vak in de clip- of spoorkleur, donker vakje met driehoek links, naam; klik op het vak kiest, de driehoek start |
| Speelt: groene driehoek; wacht: knippert; voortgang: taartje in het statusveld onder de kolom | rand eromheen, knipperen | groene driehoek, een balkje onderin het vak dat door de lus loopt, groen taartje naast de stopknop; wachten knippert |
| Leeg vak: stopknop (vierkantje); bij een scherp spoor een opnameknop | leeg | leeg vak met vierkantje (stopt het spoor), bij een scherp spoor een rondje: **opnemen in het vak** |
| Clip Stop onder elke kolom, **Stop All Clips** in Main | ■ onder de kolom, Stop all in de balk | stoprij onder de scènes, Stop all clips rechts in Main |
| Scène starten: elke clip in de rij; een leeg vak met stopknop stopt dat spoor | zelfde | zelfde |
| **Mixer** onder dezelfde kolommen: I/O, sends, pan, volume met meter, activator, solo, arm | geen | onder elke kolom de strook uit de Mix: ingang, sends, pan, fader met meter, ●, I, S, M, Ø; master onder Main |
| **Global Quantization** (None, 8 tot 1 bar, 1/2 tot 1/32) | altijd de volgende maat | keuze in de balk van de Session (8, 4, 2, 1 maat, 1/2 tot 1/16); per clip eigen of Global |
| **Launch modes**: Trigger, Gate, Toggle, Repeat | alleen trigger | alle vier (Gate en Repeat op indrukken en loslaten van de driehoek) |
| **Legato**: de nieuwe clip neemt de plek van de vorige over | geen | Legato per clip |
| **Follow Actions**: A en B met kans, tijd (Linked of eigen), No Action, Stop, Play Again, Previous, Next, First, Last, Any, Other, Jump | geen | alle tien, A/B met kans, na de cliplengte of een eigen aantal maten, Jump naar een scène; gestreepte driehoek; schakelaar Follow actions in de balk (zoals "Enable Follow Actions Globally"). Toeval is vast (uit spoor en plek), dus motor en export horen hetzelfde |
| **Back to Arrangement** | knop | knop in de balk van de Session |
| **Arrangement Record** | ● in het venster | ● Rec in de balk: bij Stop staat wat klonk op de tijdlijn (één undo) |
| **Session Record** en opnemen in een vak (record-knop in een leeg vak) | niet | opnameknop in een leeg vak van een scherp spoor: vanaf de volgende maat nemen de scherpe sporen op, hun tijdlijn zwijgt; bij Stop wordt het opgenomen stuk een clip in dat vak (met ● Rec blijft het ook op de tijdlijn) |
| **Clip View** onderin, met het **Launch**-vak | geen | paneel onderin bij een gekozen clip: naam, kleur, lengte, Copy to arrangement, Launch (mode, kwantisatie, legato), Follow actions |
| Scène kiezen opent Scene View (naam, kleur, tempo, maatsoort, follow action) | geen | paneel bij een gekozen scène: naam, kleur, Duplicate, Capture and insert scene |
| **Insert Scene**, **Capture and Insert Scene**, scènes dupliceren, hernoemen, kleuren, weghalen | + Scene | menu op de scène, + onder de scènes, Mod+I (insertTime) voegt in, Mod+D dupliceert, dubbelklik hernoemt, Delete haalt weg |
| Clips slepen tussen vakken (Cmd/Ctrl of Alt kopieert) | niet | slepen verplaatst, met Alt of Cmd/Ctrl een kopie; een take uit Clips of de browser in een vak slepen maakt een clip |
| Clips naar het Arrangement slepen | niet | "Copy to arrangement at cursor" (menu en paneel) |
| Pijltjes kiezen een vak, Enter start | niet | pijltjes kiezen vak of scène, Enter (toStart) start wat gekozen is, Mod+D, Delete |

## Ronde 3 (8-12-2026): wat een Ableton-gebruiker meteen merkt

Naast het persbeeld van Live 12 gelegd (voor en na in donker en licht: `.qa-out/session-ab/`, privé). Gemeten op dat beeld
(2x): een vak is ~18 px hoog en ~95 px breed, de stopvierkantjes ~7 px, Main rechts tegen de rand.

| Ableton Live 12 | Wij tot 0.245.0 | Nu |
|---|---|---|
| Een nieuwe Live Set heeft **8 scènes** | één scène | `emptySession()` geeft 8 scènes (`s1` tot `s8`, vaste ids omdat een project zonder opgeslagen sessie elke render een verse krijgt). Een project met een sessie houdt de zijne |
| Elk leeg vak, ook onder de laatste scène, toont het **stopvierkantje** | de doorlopende rijen waren lege grijze vakken | het vierkantje staat als achtergrondlaag in de rij `.svadd`, op exact de plek van het echte (6 px, x 7, midden van de rij) |
| Dubbelklik op een leeg vak van een **MIDI-spoor** maakt een lege clip | niets | spoor met een instrument (`SessionCol.midi` = `instrumentOf`): lege MIDI-clip van 1 maat met de naam van het spoor, gekozen (Clip-paneel onderin). Op een audiospoor niets, zoals Live |
| Scène zonder naam: alleen het nummer rechts | "1 ... 1" | naam die gelijk is aan het nummer wordt niet getoond |
| Dichte rijen, smalle kolommen | 22 x 112 px | 20 x 100 px (`--svh`, `--svw`), Main 120 px |
| Gekozen leeg vak en gekozen scène lichten op | rand | vlak in `--sel` gemengd met het vak (scène met eigen kleur houdt de rand) |
| Clip Stop: kaal vierkantje onder de kolom; Stop All Clips als icoon in Main | knop met rand, "Stop all clips" als tekst | kale vierkantjes als in de vakken, Stop all als icoon (titel en aria-label houden de tekst) |
| Pijltjes zonder keuze beginnen in het eerste vak | begon in Main | eerste vak van het eerste spoor |

Slepen tussen vakken, Enter, Mod+D en Delete werkten al (test `.qa-out/site/sessionview.mjs` dekt nu ook dubbelklik,
Delete en pijltjes).

## Hoe: één rekensom, dus motor en export gelijk

Alles in `src/lib/sessionView.ts`, zonder React, nagerekend in `scripts/verify-sessionview.ts` (met de hand uitgerekend:
kwantisatie, repeat, legato, elke follow action, uitrollen, voortgang, scènes, slepen, capture).

- `expandLaunches(session, starts, until)` rolt de follow actions uit tot gewone starts (`auto`), deterministisch
  (`chance01` uit spoor en plek). Een nieuwe start van het spoor breekt de keten af.
- `bakeLaunches(song, starts, until)` maakt er tijdlijn-inhoud van: vanaf elke start wordt de tijdlijn van dat spoor
  leeggemaakt tot de volgende start, de clip erin herhaald (Repeat: elke `every` maten opnieuw, hooguit de clip lang;
  Legato: begonnen met de fase van de vorige lus; een MIDI-blok dat midden in begint krijgt `offset` via `contentShift`).
- Tijdens het spelen gaat dat naar `buildSpec`: de motor speelt gewoon een tijdlijn, er kwam niets bij in de motor. De
  nieuwe tijdlijn gaat meteen naar de motor (`setEngineArrangement`), ruim voor de volgende stap.
- `nowPlaying` geeft per spoor wat klinkt en hoe ver in de lus; de Session View tekent dat elk beeld buiten React.
- Arrangement record legt precies dezelfde rekensom vast. `verify:parity` variant `session`: lus met follow action naar
  een legato-clip, stoppen, terug naar de tijdlijn en een Repeat-start, door de export en door de motor (-69 dB).
- Opnemen in een vak gebruikt de gewone opname (`startRecording` met een `free` bereik dat voorbij het eind van het stuk
  mag) en zet daarna de nieuwe regions of MIDI-blokken van de scherpe sporen in het vak (`slotRec` in EditWindow).

Alleen in de app (de motor); in de browser een melding.

## Bestanden

`src/components/studio/SessionView.tsx` (weergave, `MiniStrip`, `CLIP_DRAG`), `sessionview.css` (alleen tokens),
`src/i18n/sessionView.ts`, in EditWindow het blok "Session View" (`launch`, `launchSlot`, `releaseSlot`,
`recordIntoSlot`, `sessionToArrangement`, `dropOnSlot`) en de render onder `view === "session"`. Het item `session` in
`TOOL_ITEMS` zet de knop in Edit \| Mix \| Session aan of uit (Voice-over verbergt hem); het losse blok van 0.231.0 tot
0.234.0 valt in `cleanZones` weg. Testen: `.qa-out/site/sessionview.mjs` (nagebootste motor), `tests/e2e/sessionbar.mjs`
(Chromium en WebKit), `themesweep.mjs` (leesbaar in elk thema), beeld `.qa-out/site/sessiondemo.mjs`.

## Nog niet

- Clip View met noten of golfvorm: een sessieclip bewerken (piano roll, warp, start/eind) gaat nog via de tijdlijn
  ("Copy to arrangement", bewerken, "Send to session").
- Scène-tempo en -maatsoort, follow actions op een scène, "Select Next Scene on Launch".
- Opnemen in een vak terwijl het speelt zonder hapering: de motor stopt en start op de volgende maat opnieuw (wat op
  andere sporen speelde begint daar opnieuw, niet legato), en de opname loopt tot Stop (niet tot een tweede klik).
- Launch quantization "None" (de motor heeft een stap nodig om de nieuwe tijdlijn te krijgen); de kleinste is 1/16.
- Velocity per clip, Nudge, clips slepen naar de tijdlijn (nu via het menu), groepssporen met hun eigen vakken.
- Drumpatroonblokken als sessieclip (alleen regions en MIDI-blokken).
