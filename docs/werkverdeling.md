# Werkverdeling: wie werkt waaraan

Meerdere chats en agents werken tegelijk in **dezelfde map** (`~/Projects/ohmydaw`, branch `dev`).
Dit bord voorkomt dubbel werk en botsingen. Lees het voor je begint, zet je claim erin, en commit
en push die claim meteen (alleen dit bestand). Haal je regel weg als je klaar bent.

## Bezet

| Wie (chat) | Wat | Bestanden die vooral van jou zijn | Desktop-versie | Sinds |
|---|---|---|---|---|
| Chat MacBook | telefoon en tablet (`docs/remote.md`) | `remote/`, `src/app/(remote)`, `RemoteHost.tsx`, `src-tauri/src/remote.rs` | vul in | 4-12 |
| Chat MacBook | audio kwantiseren en transiënten (`docs/quantize.md`) | `transients.*`, LaneCanvas (markers), regions.ts | vul in | 3-12 |
| Chat MacBook | ARA 2 | | | |
| Chat Mini | regions (`docs/regions-ux.md`) stap 1 tot 3 klaar (0.87.0, 0.90.0, 0.91.0, 0.92.0, 0.94.0); regions stap 4 en 5 klaar (0.96.0, 0.98.0); regions stap 6 klaar (0.100.0); piano roll stap 2 tot 4 en 5a klaar (0.93.0, 0.95.0, 0.97.0, 0.99.0); piano roll stap 5b klaar (0.103.0); regions stap 7 klaar (0.104.0); piano roll stap 6a, 6b en 7 (MPE) klaar (0.105.0, 0.106.0, 0.111.0), generators en transforms (0.113.0), clip aliases (0.115.0), live MIDI door de effectketen (0.119.0), echostaart (0.120.0), mouseHolds in MidiClip.tsx (0.121.0), CC's live naar instrumenten (0.122.0), CC's meeopnemen (0.124.0), MPE-invoer (0.125.0), groove uit een drumblok (0.126.0), extern door effecten (0.129.0), A/B op een instrument (0.132.0), expression maps (0.136.0); MIDI-lijst 2 klaar; notatie-editor (0.156.0), tab (0.157.0), MusicXML (0.158.0), Guitar Pro (0.160.0); notatielijst 2: ritme onder tab (0.161.0), twee stemmen (0.164.0), dynamiek en articulaties (0.165.0), liedtekst (0.166.0), afdrukken en PDF (0.167.0), drums (0.169.0), waarschuwingsvoortekens en strepen (0.170.0); notatielijst 2 klaar; notatielijst 3: partituur en paginanummers (0.171.0), coupletten (0.172.0), drumspeelwijzen (0.173.0), voorteken per noot (0.174.0), boog houdt spelling (0.175.0); notatielijst 3 klaar | PianoRoll.tsx, CcLane.tsx, midiCc.ts, noteEdit.ts, midi.ts, mpe.ts, noteGen.ts, NoteGenWindow.tsx, clipAlias.ts, MidiClip.tsx, engine/src/midifx.rs, midiin.rs, midictl.rs, midiRecord.ts, drums.ts, abCompare.ts, articulation.ts, ExpressionMapWindow.tsx, `src/lib/notation/`, ScoreEditor.tsx, ScorePrint.tsx | 0.175.0 | 4-12 |
| Chat Mini (effecten) | effectenlijst klaar (0.176.0 tot 0.181.0); nu de lijst van de regions-sessie uit `docs/gaten.md`: punch, markers, strook-presets, automation Trim/Off en plug-ins, cue-mixen, folders en command palette; Count In en Pre-roll los, één Mix-venster en controle op namen klaar (0.206.0), mixerstroken lui en het oude losse Mix-venster weg (0.207.0), vensters, stroken en koppen apart gememoïseerd (0.211.0), Esc-fix en 150 sporen met de nieuwe vensters klaar (0.205.0), modulatoren in het losse Mix-venster klaar (0.203.0), maatsoorten bij tempo uit audio klaar (0.202.0), unisono bij MusicXML-import klaar (0.201.0), sampler overvloeien en round robin klaar (0.200.0), VCA in VCA en meebewegende faders klaar (0.199.0), hardware-insert klaar (0.198.0), sampler-zones klaar (0.197.0), video-export klaar (0.196.0), versies van het project klaar (0.195.0), comping per stuk klaar (0.194.0), tempo uit audio klaar (0.193.0), VCA-faders klaar (0.192.0), automation van instrument-plug-ins klaar (0.191.0), auto input en quick punch in een lus klaar (0.190.0), track folders klaar (0.189.0), command palette klaar (0.188.0), cue-mixen klaar (0.187.0), automation van plug-ins klaar (0.186.0), automation Trim/Off klaar (0.185.0), strook-presets klaar (0.184.0), markers klaar (0.183.0), punch klaar (0.182.0) | punch.ts, PunchBar.tsx, EditWindow.tsx (opnemen), markers.ts, MarkerRuler.tsx, MarkerList.tsx, presets.ts, stripPreset.ts, automation.ts, autoWrite.ts, pluginParams.ts, plugins/src, cue.ts, engine/src/monitor.rs, palette.ts, hotkeys.ts, folders.ts, trackOrder.ts, sends.ts, punch.ts, monitor.rs, automation.ts, nativeSpec.ts, arrange.rs, vca.ts, modulators.ts, tempoDetect.ts, compSwipe.ts, versions.ts, project/src/lib.rs, project/src/mux.rs, sampler.ts, sampler.rs, hwinsert.rs, HwPanel.tsx, vca.ts, autoLive.ts, MeterFader.tsx, midiin.rs, SamplerWindow.tsx, musicxml.ts, tempoDetect.ts, RemoteMix.tsx, mixLink.ts, useEscClose.ts, Select.tsx, tests/e2e, layout.ts, ToolbarCustomizer.tsx, AppMenu.tsx, LayoutUI.tsx, verify-labels.ts, mixLink.ts, OldMixer.tsx, studio/mixer, MixWindow.tsx, TrackLane.tsx, EqEditor.tsx | 0.211.0 | 4-12 |
| Chat Mini (regions 8+) | arranger-spoor (`docs/arranger.md`), dan Scratch Pads en toonhoogtecorrectie; werkt in worktree `~/Projects/ohmydaw-tijd` | arranger.ts, ArrangerRuler.tsx, timeEdit.ts; straks scratchpads, pitch-correctie | vul in | 4-12 |

| Chat Mini (kwaliteit) | testronde 0.227.0 van de coördinator: Low Latency blauw, Audio-venster versleepbaar, Preferences > Audio… klaar (0.230.0); Session-knop in de balk klaar (0.231.0) | StudioMenus.tsx (SetupWindow), LowLatency.tsx, CustomizeWindow.tsx (Preferences), tests/e2e/setupwin.mjs, layout.ts (blok session), tests/e2e/sessionbar.mjs | 0.231.0 | 5-12 |

Klopt een regel niet meer, pas hem dan aan. Weet je het niet zeker, vraag het Jasper.

## Regels

1. **Begin**: `git pull --ff-only`, lees dit bord, zet je claim erin. Raakt je werk bestanden die
   iemand anders claimt, wacht of overleg via Jasper.
2. **Commit alleen je eigen wijzigingen, met een eigen index**. Nooit `git add` op een bestand waar
   een ander ook in werkt, nooit `git stash`, `git checkout -- <bestand>`, `git reset --hard` of
   `git clean`: daarmee gooi je het werk van een ander weg.
   ```
   export GIT_INDEX_FILE=$(mktemp) && git read-tree HEAD
   # per bestand: git show HEAD:<pad> plus alleen jouw wijziging -> git hash-object -w --stdin
   #              -> git update-index --cacheinfo 100644,<hash>,<pad>
   git commit -m "..." && unset GIT_INDEX_FILE
   ```
3. **Controleer de boom die je commit, niet de map**: `git checkout-index -a --prefix=<tmp>/`,
   node_modules linken, `npx tsc --noEmit`, lint, en de `verify:*` die bij je werk horen. De map
   bevat het halve werk van anderen; daarin slagen of falen zegt niets over jouw commit.
4. **Klein en vaak**: commit en push na elk stuk dat werkt (hooguit een paar uur werk). Dan is er
   nooit een grote samenvoeging en zie je bugs per stap. Push = `git pull --rebase` met je eigen
   index en dan `git push`.
5. **Gedeelde bestanden** (`EditWindow.tsx`, `studio.css`, `src/i18n/studio.ts`, `hotkeys.ts`,
   `AppMenu.tsx`, `CLAUDE.md`, `src/content/devlog.ts`): kleine, precieze wijzigingen, nooit blokken
   verplaatsen of herformatteren. Nieuwe code in een eigen nieuw bestand, en in het gedeelde bestand
   alleen de aanroep.
6. **Nummers die maar één keer mogen**: desktop-versie (`desktop-X.Y.Z`), `TEMPLATE_REV` in
   hotkeys.ts, `VERSION` in `plugins/src/shm.rs`, migraties in `drizzle/`. Kijk vlak voor je ophoogt
   naar `git tag` en HEAD, en zet je nummer hier in je regel.
7. **Ideeën gaan nooit verloren**: elk plan in `docs/<onderwerp>.md`; iets wat je tegenkomt maar niet
   doet, zet je onder "Ideeën" hieronder met een regel uitleg.
8. **Klaar**: CLAUDE.md en de devlog bijwerken, deployen, en je regel hierboven weghalen.

## Ideeën (nog niemand)

- Banen in het Edit-venster memoïseren (`docs/lanes-memo.md`): selecteren bij 150 sporen van 117 ms naar onder 30 ms. Alleen als niemand anders in EditWindow werkt.
- **Stems uit een mix** (4-12-2026, Jasper: nog niet bouwen tot de licentie duidelijk is). Gevonden: de code van Demucs
  (facebookresearch/demucs, sinds 1-1-2025 gearchiveerd) en demucs.cpp (C++ met ggml) zijn MIT, maar de maker schreef in
  issues uit 2022 en 2023 dat de htdemucs-gewichten niet onder MIT vallen en "for research purpose" zijn (getraind op
  MUSDB18 plus eigen materiaal); de modelkaart op Hugging Face (adefossez/HTDemucs) zegt wel MIT en daar staat een open
  vraag over (discussions/1). Open-Unmix: code MIT, de umxl-gewichten CC BY-NC-SA 4.0 (niet commercieel), umxhq op
  MUSDB18-HQ (onderzoek). Spleeter (Deezer): code én gewichten MIT, 2, 4 of 5 stems, vrij maar duidelijk zwakker. Een
  vrije weg zou Spleeter zijn, of een eigen model op vrije data.
- Clip-weergave zoals Session View in Ableton (clips en scènes starten op de maat).
- Stems uit een mix halen (Demucs, lokaal).
- Toonhoogtecorrectie.
- Spraak naar tekst voor voice-over (whisper.cpp).
- Script-API voor gebruikers (zoals ReaScript).
- Samen in één project werken.
- Modulatoren (LFO's en envelopes op elke knop, zoals Bitwig).
- Arranger-spoor en Scratch Pads (Studio One).
