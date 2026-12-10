# Videospoor

3-12-2026, app 0.58.0. Opnemen bij beeld: voice-over, nasynchronisatie (ADR) en
filmmuziek, zoals in Pro Tools en Logic. Voor de cursisten van Stemacteren.

## Wat het is

- **Eén video per project** (`SongData.video`, type `VideoRef` in `src/lib/video.ts`),
  zoals Pro Tools één videospoor heeft. Een nieuwe video vervangt de oude; het
  geluidsspoor van de oude blijft staan.
- **Importeren**: + New track > Import video…, het commando `importVideo` (File-menu
  op de Mac, een eigen toets in Keys), of een mp4/mov op een spoor slepen
  (`isVideoFile` in `importFiles`).
- **Het bestand zit in het project**: projectmap `Video/` (`project_audio_write` met
  map `Video`, de crate `ohmydaw-project` staat die map toe; apps van voor 0.58.0
  weigeren hem, dan gaat het naar `Audio Files`), anders de browseropslag onder
  `video:<id>`. Het project verwijst ernaar (`file` of het id).
- **Uit het bestand** (`src/lib/mp4info.ts`, zonder decoderen): framerate uit `stts`
  van het beeldspoor (29.97 als 30000/1001), maat uit `tkhd`, lengte, en de timecode
  van het eerste beeld uit een tmcd-spoor (ook drop-frame). Werkt voor mp4 en mov,
  ook als `moov` achteraan staat. Klopt de framerate niet: rechtsklik op het spoor.
- **Geluid**: de browser decodeert het geluid van de video (`decodeAudioData`), dat
  wordt een 24-bit wav-take op een nieuw spoor "<naam> (audio)", record safe, op de
  plek van de video. Los te dempen (M op dat spoor of op het videospoor). Het speelt
  via de motor zoals elke take.

## Beeld volgt de klok

- `showPos` in EditWindow zet bij elke stand van de playhead `setVideoClock(seconden,
  speelt)`. Tijdens afspelen komt die van de motor (`watchEngine`, elk beeld, met de
  vertraging van de uitgang eraf), in de browser van `playBars`.
- `VideoView` (`VideoWindow.tsx`) is een stil `<video>`-element dat elk beeld de klok
  leest (`videoClockNow`, loopt tussen twee meldingen hooguit 250 ms door):
  - stilstand: precies het beeld op de cursor (midden van dat beeld);
  - afspelen: kleine verschillen met de snelheid (0,75 tot 1,25), vanaf drie beelden
    (minstens 0,12 s) een sprong. Een sprong mikt vooruit met hoe lang zoeken duurt
    (gemeten bij elk `seeked`), zodat het beeld daarna niet achterloopt;
  - voor het begin of na het eind van de video: zwart.
- Geen eigen decoder in Rust: de WebView (WKWebView op de Mac, WebView2, WebKitGTK)
  speelt H.264 zelf.
- **Venster**: zwevend (`VideoFloat`, te verslepen via `useDragWindow("video")`, rechtsonder
  breder of smaller, breedte in `ohmydaw-video-width`) of in het zijpaneel (tab VIDEO).
  `StudioState.videoWin`: `float`, `dock` of `off`. Staat hij in het zijpaneel maar is
  dat niet te zien (Mix, paneel dicht, andere tab), dan zweeft hij. Het venster staat
  buiten de Edit/Mix-tak. Timecode onderin het beeld.
- **Workspace**: `WorkspaceStudio.video` (`float` of `dock`). Voice-over zet hem in het
  zijpaneel en maakt dat 440 px breed.

## Videospoor op de tijdlijn

- `VideoLane.tsx`: vaste baan onder Always recording (`__video` in `hiddenLanes` en
  `pseudoHeights`). Eén canvas zo breed als het beeld (sticky), miniaturen als tegels
  vanaf het begin van de video, alleen wat te zien is.
- Miniaturen (`Thumbs` in video.ts): een verborgen `<video>` zoekt en tekent op kleine
  canvassen, om de 0,5 s (langere video's: hoogstens 600), eerst grof dan fijn.
- `VideoRef.start` is in **seconden**, niet in maten: beeld volgt de klok, ook bij
  tempowisselingen. Slepen in de onderste helft verschuift op hele beelden; de region
  met het geluid schuift mee (`moveVideo`). Bovenste helft: cursor en selectie.
- Rechtsklik: venster aan/uit, zwevend of zijpaneel, framerate, start op de cursor of op 0,
  verbergen, video weghalen. Dubbelklik opent het venster.

## Opnemen op beeld

- **Timecode** uu:mm:ss:ff (drop-frame met `;`) in het beeld en op het videoblok:
  die van het bestand (tmcd) plus het beeld op de playhead (`timecodeAt`).
- **Piepjes** (Record-menu, "Beeps before record", `StudioState.beeps`): drie tonen van
  1 kHz, 80 ms, één per seconde; de vierde tel is het opnamepunt. Een los spoor
  `__beeps` in de spec van de motor (`addBeeps`, sample `beepPcm`), dus op de uitgang
  van je geluidskaart en op het monster gelijk. De pre-roll is dan minstens 3 s. Alleen
  via de motor (de browserstudio krijgt geen nieuwe geluidsfuncties).

## Timecode en framerate

10-12-2026 (Jasper: "video moet flink verbeterd worden je moet bijv fps kunnen instellen enzo zoals je bij pro video
software kan"). Zoals Session Setup in Pro Tools en Project Setup in Nuendo.

- **Timecode van het project**: `SongData.timecode` (`TcSettings` in `src/lib/timecode.ts`): `fps` (23.976 tot 60, als
  breuk via `exactFps`), `drop` (alleen 29.97 en 59.94), `start` (de timecode van het begin van de tijdlijn, in beelden)
  en `offsetMs` (sync-offset van het beeld). `projectTc(settings, video)` geeft wat er geldt; zonder instellingen de
  framerate van de video (of 25). Het hoort bij het project, niet bij de workspace, en gaat dus mee met opslaan en undo.
- **Eerste video met tmcd** zet de timecode van het project als die nog niet bestaat: zijn framerate en drop frame, en de
  tijdlijn begint op zijn eerste beeld (`importVideo`). Daarna verandert een nieuwe video niets meer aan het project.
- **Video settings** (`VideoSettings.tsx`, commando `videoSettings`, rechtsklik op het videospoor of het beeld): framerate,
  starttimecode (typen, of 00h/01h), sync-offset in ms met -1f/+1f, de framerate van het bestand (interpreteren), waar de
  video begint (in timecode van het project), "Use file timecode" (`spotToSource`) en "Start at cursor". Framerate
  wisselen houdt de starttimecode als label gelijk.
- **Typen**: `framesOf` leest uu:mm:ss:ff (ook ; en .), korter (`10:00` is tien seconden) en acht cijfers achter elkaar.
  Drop frame: een label dat niet bestaat (00:01:00;00) wordt het eerste dat wel bestaat. Een hele timecode in Spot is ook
  een plek vanaf de starttimecode (`pos` in `spotRows`); Spot toont timecode met `tcAt`.
- **Liniaal Timecode** (`TcRuler.tsx`, `rulers.tc`, rechtsklik op een liniaal): één canvas zo breed als het beeld, labels op
  ronde timecodes, streepjes per beeld als ze 6 px uit elkaar staan (`tcSteps`).
- **Raster Frames** (rastermenu): `grid = FRAME_GRID` (-1), snappen krijgt `gridSnap = -fps` en `TimeMap.snap` legt dan op
  hele beelden (ook relatief: `moveSnap`). Lijnen per beeld vanaf 5 px, alleen met een vast tempo. Een nieuwe plek die op
  het raster legt: `gridSnap` gebruiken, niet `grid`.
- **Per beeld**: `framePrev`/`frameNext` (OhMyDAW Shift+pijl), `goToTimecode` (OhMyDAW Mod+Shift+J, `askText`).
  TEMPLATE_REV 36. Nudge in frames en het videoblok slepen gebruiken de framerate van het project.
- **Op het beeld** (`StudioState.videoLook`, `VideoLook` in video.ts, menu via rechtsklik of ⋯ op het beeld): timecode van
  het project (standaard), van het bestand of uit; safe areas (action 93%, title 90%); masker 1.85 of 2.39; streamers van
  1 tot 3 s (een lijn van links naar de rechterrand op de cue, dan een punch van twee beelden) naar het opnamepunt
  (`recCue` in `runNative`) en desgewenst de markers (`setVideoCues`, `cueNear`); grootte 50/100/200% (zwevend,
  `setVideoWidth`). Volledig scherm: knop of dubbelklik, over het hele venster (`.vidview.full`), in de app ook het venster
  zelf (`setFullscreen`, capability `core:window:allow-set-fullscreen`); Esc gaat terug.
- **Sync-offset**: `VideoView` toont het beeld van `klok - start - offset`: met +40 ms komt het beeld een beeld later.

Nog niet: pull up/down (0,1%), feet+frames, de timecode als bron voor de playhead (LTC/MTC in), video op een tweede scherm
in een eigen venster, meer dan één video.

## Export

De gewone export is alleen geluid: hij ziet het geluidsspoor van de video als elk ander
spoor. Beeld plus mix als één bestand: rechtsklik op het videospoor > Export video with mix…
(app 0.196.0, alles in `docs/videoexport.md`): een .mov met het beeld ongewijzigd en de mix als
PCM. Nog niet: meer dan één video, een video uit een projectmap streamen in plaats van het
hele bestand te laden (nu leest het scherm het hele bestand via `project_audio_read`;
groot werkt, maar kost geheugen), het geluid van lange video's zonder alles te decoderen.

## Testen

- `pnpm verify:theory` draait `scripts/verify-video.ts`: timecode (ook DF), beeld op een
  plek, een met de hand gebouwde moov (fps, maat, tmcd), de piepjes, en de timecode van het project (typen, DF terug,
  raster op beelden in de tempokaart, stappen van de liniaal, spotten op de bron).
- `tests/e2e/videotc.mjs` (in `pnpm test:e2e`, Chromium en WebKit) met `tests/e2e/fixtures/tc25.mp4` (VP9 en Opus, tmcd
  01:00:10:00, 57 KB): liniaal, Video settings, raster Frames, per beeld, naar een timecode, wat er op het beeld staat,
  streamer naar een marker, volledig scherm, herladen.
- `cargo test` in `project/`: de map `Video` (schrijven, lezen, nooit opruimen).
- Headless: `node .qa-out/site/video.mjs` (Chrome vanwege H.264; maakt testvideo's met
  ffmpeg): import, miniaturen, geluidsspoor, beeld op de cursor bij stilstand, afspelen
  en springen binnen een beeld (per getoond beeld gemeten met `requestVideoFrameCallback`),
  Mix, zijpaneel, verschuiven met geluid, herladen, timecode uit een mov.
