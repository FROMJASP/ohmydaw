# Exporteren (app 0.66.0)

Jasper, 3-12-2026: "export scherm moet trouwens echt flink beter ontworpen worden ... selectie
kunnen exporten, multitracks voor de mixing fase, export voor master, de final master".
Ontwerpbord `export-1` in de hub (`.qa-out/designs/export/board.html`).

## Het venster

Tweede ronde (0.222.0, Jasper 5-12-2026: "ipv de range in getallen/bars te tonen waarom niet visueel tonen welk
gedeelte je gaat bouncen ... Show in explorer is een aan en uit knop maar totaal niet duidelijk ... niet duidelijk dat
bounces een map is ... export settings op kunnen slaan"). Ontwerp: `.qa-out/designs/export2/board.html` (schermafdruk
`export2.png`).

`src/components/studio/ExportWindow.tsx`, het overzicht in `ExportOverview.tsx` (data uit `exportOverviewData.ts`,
in EditWindow met useMemo zolang het venster open is), stijl `export.css` (alleen `var(--...)`), teksten
`src/i18n/export.ts`. Opent via het menu Export of Mod+Alt+B, in Edit en Mix. Van boven naar onder:

1. **Doelen** (Mix, Stems, Premaster, Master) met een samenvatting; rechtsboven **Presets**.
2. **Overzicht**: het stuk klein, delen en maatnummers erboven (een deel aanklikken kiest het, Shift erbij), markers,
   per zichtbaar spoor de regions met golfvorm (dB-schaal, hoogstens 400 stukken, daarboven blokken) en MIDI- en
   drumblokken. Het gebied dat je exporteert is omlijnd, de rest gedimd, de naklank gearceerd erachter (Auto vervaagt,
   3 s getekend). Slepen in de sporen maakt een nieuw gebied, de randen rekken, de balk bovenin (maatnummers) verschuift
   het; op het raster van de studio, Alt vrij (`dragEdge` in exportPlan.ts). Tijdens het slepen tekent alleen het
   overzicht en staat er een label met begin, eind en lengte; de studio krijgt het gebied bij loslaten (anders rendert
   EditWindow bij 150 sporen elke beweging). De playhead loopt mee (`autoBar`, buiten React).
3. **Afspelen**: ▶ of spatie speelt het gebied plus de naklank, nog een keer stopt; de lusknop speelt het gebied in een
   lus (per computer, `ohmydaw-export-loop`). `exportPlay` in EditWindow roept `run(false, undefined, over)` aan: hetzelfde
   afspelen als altijd, alleen over dit bereik.
4. **Snelknoppen** Song, Selection, Loop en de eerste acht delen; de knop die precies het gebied is licht op
   (`rangeButton`). Rechts het bereik als maat (`5 - 9`) en lengte.
5. **Selectie meenemen** (`syncSel`, standaard aan, de schakelaar met de schakel): slepen zet ook de tijdselectie van het
   project (bereik `sel`). Waarom standaard aan: wat je in het venster kiest is dan ook in de studio te zien en te horen,
   en blijft staan als je het venster sluit en terugkomt (het venster opent met een selectie altijd op Selection, zoals
   Pro Tools). Uit: het gebied is van het venster zelf (bereik `custom`, `ExportSettings.custom`), de selectie blijft.
6. **Sound**: formaat, bits, samplerate (knoppen, geen keuzelijst), kanalen, dither, en wat bij het doel hoort.
7. **File**: het naamsjabloon met knoppen die een variabele op de cursor zetten, eronder **Saves as** met de echte
   namen (`previewFiles`: dezelfde volgorde en nummers als `runExport`; bij stems de eerste drie plus "+ n more · n
   files"). **Folder**: Bounces, een gekozen map (of "Other folder…") of Downloads, daaronder het pad als kruimel
   (`Night Drive ▸ Bounces ▸ Night Drive - Master.wav`; stems in een gekozen map met hun submap). Bounces is
   gemarkeerd met de uitleg dat het een map in de projectmap is (`ProjectBackend.dir`). **Open** opent de map
   (`openExportFolder`: Bounces in de projectmap, of de gekozen map); het vinkje **Open folder when done** (was "Show in
   Finder", een aan/uit-knop die niemand begreep).
8. **Voet**: wat er komt (doel, lengte, formaat, luidheid), voortgang of het gemeten resultaat, en Export met ⏎.

**Toetsen**: Enter exporteert (ook in het naamveld; een getalveld zet met Enter zijn getal, een knop is die knop),
Esc sluit, spatie speelt; ze worden vóór de studio gevangen (capture op window), niet als er een menu of vraag open is.

| Doel | Wat eruit komt | Eigen keuzes |
|---|---|---|
| **Mix** | één bestand, zoals je hoort | normaliseren (uit, piek, LUFS met plafond), klik mee |
| **Stems** | per spoor of per groep, allemaal vanaf hetzelfde nulpunt en even lang | droog/nat, de mix erbij, klik erbij, zip |
| **Premaster** | de mix met headroom voor de mastering | piek op -6 dBFS (instelbaar), limiters op de master overslaan; standaard 32 bit float |
| **Master** | de final master | Podcast -16, Streaming -14, Broadcast -23 of eigen LUFS, true-peak-plafond; standaard 16 bit 44,1 kHz met dither |

**Bereik**: Song (tot de laatste region), Selection, Loop, Markers (van deel tot en met deel uit `sections`) of een
gesleept gebied (`custom`). Naklank: uit, 2 s, 5 s of Auto (tot het onder -90 dBFS is plus 50 ms, hooguit 10 s).
Stilte ervoor en erna in seconden.

**Formaat**: WAV 16, 24 of 32 float; AIFF en FLAC 16 of 24; MP3 320, 256 of 192 (alleen 32, 44,1 en
48 kHz). Samplerate: die van het project of 44,1, 48, 88,2, 96 kHz. Stereo of mono ((L+R)/2).
Dither (TPDF) bij 16 bit, uit te zetten.

**Naam**: `{project}`, `{track}`, `{n}`, `{date}`, `{time}`, `{version}` (telt per export op, per project) en
`{target}`. Time stamp zet datum en tijd achter de naam. Stems in een gekozen map of Bounces: losse bestanden (in een
gekozen map in de submap "<project> stems"); bij Downloads of met Zip één zip. Bestaande bestanden worden nooit
overschreven (" 2" erachter).

**Onthouden**: elk doel onthoudt zijn laatste instellingen, het hele venster staat in het project
(`SongData.studio.export`, `ExportSettings`). Een workspace met een luidheidsdoel (Voice-over) zet het doel op Master met
dat doel (Podcast -16). Projecten van voor 0.66 worden omgezet (`cleanExport`); `syncSel` en `custom` krijgen bij oude
projecten aan en leeg.

## Presets

`src/lib/exportPresets.ts` (zonder React, ook op de server). Een preset is één doel met al zijn instellingen
(`TargetSettings`: formaat, bits, samplerate, kanalen, dither, normaliseren, luidheid, stems, naam) plus de map
(`folder`, `folderPath`) en de tijdstempel. Terugzetten (`applyExportPreset`) kiest het doel en zet die instellingen;
het bereik en de naklank blijven (die horen bij het stuk). De knop toont de preset die precies klopt
(`matchExportPreset`, afgeleid). Ingebouwd (`BUILT_IN_EXPORT_PRESETS`): Streaming (-14 LUFS, 24 bit 44,1), Podcast
(-16 LUFS mono, 16 bit 44,1), Mastering premaster (32 float, -6 dBFS, limiters overslaan), Stems for mixer (droog, met
de mix, 24 bit) en Demo MP3 (320 op -14 LUFS). Eigen presets: "Save as preset…", hernoemen en weggooien (rode
bevestiging) in hetzelfde menu, opgeslagen naast de effect- en strook-presets: `PresetSync.exports`, per computer
`ohmydaw-export-presets` (zelfde lijst weggegooide id's), met een account `users.prefs.presets` via `/api/prefs`
(`mergePresets`, hoogstens 100). Onderweg gerepareerd: `deletePreset` (effecten) gooide lokaal ook de strook-presets weg.

## Hoe het rekent

`src/lib/exportJob.ts` (`runExport`):

1. Welk project klinkt: Stems droog = `drySong` (geen inserts, fader, pan, fase, sends, groepen,
   automation, freeze; instrumenten blijven), Stems nat = `noMaster` (de masterbus kaal: stems zijn
   voor een mixer), Premaster = `bypassLimiters` (de eigen limiter en plug-ins met "limit",
   "maximizer" of L1/L2/L3 in de naam op bypass).
2. Uitrekenen: in de app altijd via de motor (`renderViaEngine` in engineBounce.ts, `BounceJob`:
   plug-ins in hun offline-stand, met PDC), anders via de browser (`renderChannels` in bounce.ts). De
   motor rekent op zijn eigen samplerate, de browser op die van de geluidscontext.
3. Omzetten naar de doelsamplerate met `resampleTo` (audioOut.ts): gevensterde sinc (Kaiser,
   beta 9, 48 doorgangen, afsnijden op 94% van de laagste Nyquist; doorlaat tot ~19,4 kHz bij
   44,1 kHz binnen 0,1 dB, terugvouwen onder -85 dB, nagerekend).
4. Even lang maken (`fitLength`), mono, de nabewerking van het doel (alleen op de mix: piek,
   `applyLoudness` met limiter), stilte ervoor en erna, coderen, wegschrijven.

Stems worden niet genormaliseerd: samen zijn ze de mix (headless getest onder -80 dB verschil).

**Coderen** (`src/lib/audioOut.ts`, zonder browser): WAV (PCM of IEEE float), AIFF (big-endian,
80-bit samplerate), FLAC zelf geschreven (blokken van 4096, constant/vast orde 0-4/letterlijk per
subframe, Rice met verdeling, mid/side als dat kleiner is, CRC-8 en CRC-16; MD5 leeg, dat mag), MP3
met LAME via `@breezystack/lamejs` (LGPL-3.0, alleen geladen bij MP3). LAME zet een vaste bitrate onder
256 kbps zachter (192: 0,26 dB, tot 160: 0,45 dB); na een luidheidsdoel (Master, of Mix op LUFS) heft
`mp3KeepLevel` dat vooraf op, zodat het doel ook in de mp3 klopt, behalve als de pieken dan zouden clippen. Snelheid op de Mini voor
3 min stereo: FLAC 24 bit ~6 s, omzetten 48 naar 44,1 kHz ~3,5 s, WAV 0,3 s.

**Waarom geen AAC**: de patenten op AAC (Via LA) lopen nog en er is geen vrije encoder die we mee
kunnen leveren zonder licentie (FDK-AAC is niet GPL-verenigbaar). WebCodecs heeft AAC in Chromium,
maar niet in het venster van de Mac-app (WKWebView) en Windows WebView2 per versie verschillend.
MP3 kan wel: de laatste MP3-patenten zijn in 2017 verlopen en LAME is LGPL.

**Annuleren** kijkt tussen de stappen (elk deel, elk bestand): een lopende weergave van één deel
maakt hij af. Wat al geschreven is blijft staan.

**Realtime bounce**: niet nodig; de motor laat plug-ins offline rekenen (`BounceJob`), ook plug-ins
die dat zelf niet beter kunnen worden zo aangeroepen als bij afspelen. Een plug-in die alleen in
realtime goed klinkt (zeldzaam, hardware-DSP) zou een echte realtime-export nodig hebben: nog niet.

## App-commando's

`export_pick_folder(title, from)` (systeemvenster, de map mag daarna) en `export_write` (ruwe bytes,
headers `x-dir`, `x-sub`, `x-name`, `x-ext`; `ohmydaw_project::export_write`, atomisch, nooit
overschrijven, submap is één veilige naam). `saveBounce(file, name, reveal)` voor Bounces.

## Testen

- `tsx scripts/verify-export.ts` (in `verify:theory`): bereik (ook gesleept), randen slepen, snelknoppen, het
  namenvoorbeeld, presets (terugzetten, herkennen, schoonmaken, samenvoegen), namen, oude instellingen, formaten,
  omzetten (lengte, niveau, toon, terugvouwen, heen en terug), en elk formaat door ffmpeg: WAV, AIFF en
  FLAC monster voor monster gelijk, 32 float exact, MP3 lengte en niveau, MP3 met luidheidsdoel binnen
  0,1 LU (ffmpeg ebur128), dither.
- `cargo test -p ohmydaw-project export_`.
- `tests/e2e/export.mjs` (Chromium en WebKit, in run.mjs): overzicht, slepen wordt de selectie, spatie speelt en
  stopt, Enter in een getalveld exporteert niet, preset kiest het doel, Esc sluit.
- Devlog-beeld: `node .qa-out/site/export-shot.mjs <adres> <png>`.
- Headless: `node .qa-out/site/export.mjs [adres]`: eerst het venster (slepen, rand, verschuiven, spatie, meenemen,
  Song, presets bewaren en rood weggooien, Esc), dan elk doel exporteren en het bestand meten
  (lengte = bereik + naklank + stilte, samplerate, bits, kanalen, piek, LUFS, true peak), stems even
  lang en samen de mix, Annuleren, onthouden na herladen, Voice-over op Master -16.

## Nog niet

- Aux-stems via de motor zijn stil (de motor kent `stemAudible` zonder sends); in de browser wel.
- Exporteren op de achtergrond terwijl je doorwerkt; nu wacht het venster.
- Realtime export; AAC (zie boven); BWF-metadata (tijdcode) in WAV.
