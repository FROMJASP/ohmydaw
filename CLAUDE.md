@AGENTS.md

# OhMyDAW (voorheen makemusic)

De app heet **OhMyDAW** (ohmydaw.com, 29-11-2026), een grap op "oh my god"
en DAW. Logo: de letters OMD als ledmeter, gerekend in `brand/make.py`
(`icon.svg`, `omd.svg`; app-iconen met `pnpm tauri icon brand/icon-1024.png`).
Repo `FROMJASP/ohmydaw`, desktop-id `com.ohmydaw.app`, crates `ohmydaw-engine`
en `ohmydaw-desktop`. Opslagsleutels in de browser (`makemusic-*`, IndexedDB
`makemusic`) blijven zo heten, anders raakt iemand zijn opnames kwijt. De map
op de Mini heet sinds 1-12-2026 `~/Projects/ohmydaw` (`~/Projects/makemusic` is
een symlink ernaar); de launchd-naam heet nog `makemusic-dev`, want de
geheugenwacht in iam-platform kent hem zo.

**Een volledige DAW**, in de stijl van Pro Tools, in de browser en als
desktop-app. **Alleen Engels** (Jasper, 29-11-2026: "nederlands hoef je niet
te supporten voor nu"): `getLang()` geeft altijd `en`, er is geen taalkeuze;
de Nederlandse teksten blijven in `src/i18n/` staan maar worden niet getoond.
Nieuwe teksten alleen in het Engels. Niet meer gebracht als
leerapp (Jasper, 29-11-2026: "OHMYDAW wordt gewoon een volledige daw"): de
akkoord- en toonsoorthulp, challenges en theorie zijn functies, geen verhaal.
Teksten op de site, README, Discord en GitHub praten over opnemen, bewerken,
mixen en exporteren. Geen figuurtjes of perkament (28-11-2026).

## Meteen weten

- **Lokaal**: `~/Projects/ohmydaw`, branch `dev`, dev-server permanent op
  `:4027` via launchd `com.iamstudios.makemusic-dev`. Live op
  <https://mini.ohmydaw.com> (Caddy, DNS en certificaat via Jaspers eigen
  Cloudflare; het token staat in `~/.secrets/cloudflare-jasper.env` en, kaal,
  `cf-jasper.token`). Niet `pnpm build` draaien in deze map
  tenzij je daarna de dev-server herstart; dat verstoort de Turbopack-cache.
- **Deploy**: `dev.ohmydaw.com` (branch `dev`) en `ohmydaw.com` (branch
  `main`), allebei Coolify op iam-main. De oude makemusic-adressen en www
  sturen door (`next.config.ts`). DNS staat in Jaspers eigen Cloudflare
  (zone ohmydaw.com), niet in die van IAM Studios.
  Coolify deployt niet vanzelf bij een push. UUID's staan in de `coolify`-skill.
- **Pushen, deployen en desktop-versies uitbrengen mag altijd direct**, zonder
  te vragen (Jasper, 30-11-2026: "we zijn toch vollop in development"). Wel eerst
  testen, en databasemigraties eerst op prod en dev draaien.
- **Databasewijzigingen gaan niet vanzelf mee met een deploy.** Zet een nieuwe
  tabel of kolom als SQL in `drizzle/` (veilig om opnieuw te draaien) en draai
  die op prod (container `jk4oosc4sw8k8kswgscs4wc8`) en dev
  (`rg48sk4ww888k40wgc08ggoc`) op iam-main. `0001_takes.sql` is op 28-11-2026
  op beide gedraaid; daarvoor bestond de takes-tabel daar niet.
- **Schaal** (1-12-2026, Jasper: "ga er maar vanuit dat mensen duizenden projecten met
  honderdduizenden takes mogelijk hebben"). Projects laadt 50 tegelijk via
  `src/lib/projectList.ts` (alleen de velden van de lijst, niet `data`; "Load more" en
  zoeken via `GET /api/projects`). Indexen `takes_song_id_idx` en `songs_user_updated_idx`
  (`drizzle/0006_indexes.sql`, op prod, dev en mini gedraaid). Opslaan stuurt alleen de
  wijziging (zie "Opslaan gaat via PATCH"). Nog niet: doorlopende backups naar S3.
- **Backups** (9-12-2026): zoals alle IAM-databases via `/root/backups/backup-all-postgres.sh` op iam-main
  (root-cron 02:00, vindt elke Postgres-container zelf): prod en dev elke nacht als dump naar de Hetzner
  Storage Box (`u547200`, poort 23), `backups/ohmydaw-prod/database/ohmydaw-prod_<datum>.sql.gz` en
  `backups/ohmydaw-dev/database/`. Prod en dev heten allebei `makemusic`; tot 9-12-2026 overschreef dev
  daardoor prod op de box, het script kent ze nu op container-id (`OMD_PROD`/`OMD_DEV`). Het ochtendrapport
  (`iam-platform/monitoring/backup-report.sh`, 06:00, Slack) controleert beide. Daarnaast nog de Coolify-dump
  op iam-main zelf (03:00, `gsg808w4cocgcgkggssgw0o0`, 14 bewaard). Een nieuwe database of container:
  het script pakt hem vanzelf, maar geef hem een eigen naam/map als hij `makemusic` heet. Geluid staat nooit
  op de server; een project is een paar KB.
- **Nooit em-dashes** in welke output dan ook, ook niet in code-commentaar.

## Open source: bijdragen van anderen

- Bijdragers lezen `CONTRIBUTING.md` (Engels): pull requests naar `dev` (de
  standaardbranch op GitHub), elke PR draait `.github/workflows/ci.yml` (tsc,
  lint, `verify:theory`, motortests) en vraagt via `CODEOWNERS` een review van
  Jasper. Sjablonen voor bugs, ideeën en PR's in `.github/`. Houd de regels in
  CONTRIBUTING gelijk met deze file als hier iets verandert.
- Lint moet op 0 fouten blijven, anders faalt elke PR van een ander.
- Discord-server OhMyDAW (`1576414503053164675`), ingericht met
  `node scripts/discord-setup.mjs` (herhaalbaar; bot-token in
  `~/.secrets/discord-ohmydaw.env` en Coolify). 🔧｜github krijgt issues, PR's
  en releases via een GitHub-webhook. Uitnodiging en links: `src/lib/links.ts`.

## Ontwerpborden

Borden volgens de `boards`-skill (`boards.config.json`, borden in
`.qa-out/designs/`). De hub van makemusic staat op één vaste link:
<https://claude.ai/artifact/DBJDoiRvaoebVudMm54tUA> (sinds 9-12-2026; de oude link bestond niet meer). Publiceer altijd daarheen,
nooit een tweede.

## Accounts

- **Een account is niet nodig** (Jasper, 30-11-2026). Zonder account staat een
  project in de browser van deze computer (`src/lib/projectStore.ts`, vakken
  `projects` en `takemeta` in IndexedDB `makemusic` versie 2, naast `takes` met
  het geluid) en opent het op `/studio/local/[id]` (`LocalStudio.tsx`). Het
  Edit-venster praat alleen met `ProjectBackend` (server of lokaal). Wie inlogt
  ziet op het Dashboard "Add to my account": `adoptLocalProject` zet project en
  takes met dezelfde id's op de server, het geluid blijft hier. Opslag op de
  server is klein (een project is een paar KB, nooit geluid).
- Inloggen met e-mail en wachtwoord (`src/lib/auth.ts`, `/login`): scrypt-hash,
  sessie als willekeurig token in de httpOnly-cookie `mm_session`, alleen de
  sha256 in de tabel `sessions`. Elke pagina, actie en API-route die bij een
  project komt controleert de eigenaar (`requireUser`, `ownsSong`); geen proxy.
- Projecten van voor de accounts gaan naar het eerste account dat gemaakt wordt
  (`claimOrphans`). Migratie `drizzle/0002_accounts.sql` moet op prod en dev
  staan vóór deze code draait.
- **Google en Discord** (`src/lib/oauth.ts`, routes `/api/auth/[provider]` en
  `/api/auth/[provider]/callback`): OAuth zonder bibliotheek, state en PKCE in
  de cookie `mm_oauth`. Een knop verschijnt alleen als `GOOGLE_CLIENT_ID/SECRET`
  of `DISCORD_CLIENT_ID/SECRET` in de omgeving staan. Gekoppelde inlogs staan in
  `identities`; een geverifieerd e-mailadres koppelt aan het bestaande account,
  anders een nieuw account zonder wachtwoord. Koppelen kan onder Setup.
  Callback-adres: `<site>/api/auth/<provider>/callback` (ohmydaw.com, dev en
  mini staan bij beide). Google: project `ohmydaw` onder Jaspers privé-Gmail,
  client "OhMyDAW web", in productie. Discord: app "OhMyDAW"
  (`1576410398570192956`) onder Jaspers account. Geheimen staan in Coolify en
  `.env.local`, nergens anders; Jasper plakt ze zelf (read -rs in de terminal).
  Privacypagina `/privacy` (EN/NL): pas aan als er iets bijkomt dat we bewaren.
  **Zelf verwijderen** (1-12-2026): Setup > Delete my account (`deleteAccount` in
  `login/actions.ts`): rode bevestiging, dan users-rij weg (de rest via ON DELETE CASCADE)
  plus oude server-takes van schijf. Projectmappen op de computer raakt het nooit.
  contact@ohmydaw.com stuurt door via Cloudflare Email Routing. Testen zonder echte
  provider: `OAUTH_FAKE_URL` (alleen buiten productie). Migratie
  `drizzle/0003_identities.sql` moet op prod en dev staan vóór deze code draait.
- Op de Mini is er een testaccount; e-mail en wachtwoord staan in `.env.local`
  (`DEV_ACCOUNT_EMAIL`, `DEV_ACCOUNT_PASSWORD`). Headless tests loggen daarmee in.

## De studio is de app

- `/studio` is **Projects** (`src/components/studio/Dashboard.tsx`, heette Dashboard; 2-12-2026 één
  kolom: kop met Open... en New project (formulier klapt open, open zonder projecten), het laatst geopende
  project als grote kaart, de rest als kaarten in een raster, Discord/broncode/devlog als voetregel): nieuw
  project en je projecten; bovenaan "Back to" het laatst open project
  (`src/lib/lastProject.ts`). Challenges staan er voorlopig niet in (30-11-2026). Projecten maken en weggooien in
  `src/app/(studio)/studio/actions.ts`. Een project zonder challenge heeft
  `challengeId` `free` (`FREE_PROJECT`).
- `/studio/[id]` is het Edit-venster (`src/components/studio/EditWindow.tsx`,
  stijl in `src/app/(studio)/studio.css`, teksten `src/i18n/studio.ts`).
  Titel (dubbelklik), tempo en toonsoort (klik in het venster rechts van het
  transport; meeverplaatsen alleen bij dezelfde modus) zijn daar te wijzigen,
  sporen met + in de sporenlijst. Rechts de panelen Challenge, Theory, Key en
  Song (`Panels.tsx`).
- **Tools** (stemapparaat, triad-trainer) en **Setup** (Playback Engine,
  Preferences met taal en geluid) zijn zwevende vensters (`StudioMenus.tsx`).
  De onderdelen daarin zijn de oude, met de kleuren van de studio via
  `.legacy` in `studio.css`. Let op: studio-klassen als `.grid` botsen met
  Tailwind; scope ze (`.tl > .grid`).
- **Sporen**: + in de sporenlijst vraagt Mono of Stereo; een stereospoor krijgt
  een vrij paar (In 1-2, 3-4). De ingangskeuze toont altijd minstens 1-2, ook
  zonder verbonden kaart. Hoogte per spoor (`TrackSpec.height`, 46 tot 320):
  slepen aan de onderrand, dubbelklik terug, Ctrl/Cmd + pijl voor het
  geselecteerde spoor. Een stereo-take tekent twee banen.
- **Sneltoetsen** (`src/lib/hotkeys.ts`, `studio/Hotkeys.tsx`): elke handeling is
  een commando met hoogstens één toets, in sets die op deze computer staan
  (localStorage), zodat meerdere mensen elk hun eigen set kiezen. Templates:
  makemusic, Pro Tools, Logic, Ableton, Cubase, REAPER. Knop "Keys" (of Mod+K)
  zet de mapping-stand aan: bij elke knop zijn toets, klik en druk een toets,
  een conflict vraagt Vervangen of Annuleren. Een knop krijgt `{...hot.hk(cmd)}`;
  wat een commando doet staat in `cmdRun` in `EditWindow.tsx` (vensters in
  `StudioMenus.tsx`). A tot G typen een akkoord, behalve als de set zo'n letter
  aan een commando gaf. Edit en Mix: wisselen, of elk een eigen toets.
- **Selectie** volgt het raster; raster uit of Alt is vrij (ook midden in een tel).
  Akkoorden, opnemen en de oude `loop` ronden af op hele maten. Het vak naast de
  tellers toont wat geselecteerd is (selectie, region, drumblok) met begin, eind
  en lengte; zonder selectie streepjes, de plek staat al links.
- **Scrollen**: boven de clips (`.tl`) scrolt het wiel horizontaal, boven de
  sporenkoppen verticaal; Shift en zijwaarts vegen blijven gewoon, Ctrl/Cmd zoomt.
- **Click is de M van het clickspoor**: één schakelaar (`click`), geen `mute.__click` meer.
- **Meer vensters** (4-12-2026, app 0.78.0, alles in `docs/vensters.md`; Jasper: "edit in nieuw scherm", ook meerdere):
  Window > New Edit window / New Mix window (commando's `newEditWindow`, `newMixWindow`, rechtsklik op Edit|Mix,
  View-menu; sinds 0.206.0 geen knop `.newwin` meer in de balk, Jasper: "niet nodig"). Het eerste Mix-venster haalt de Mix
  uit het hoofdvenster (dat wordt Edit, `newWindow`); zolang er een `mix-n` open is (`mixWins` uit `onWindows`) brengt
  de knop Mix, `showMix` en Tab dat venster naar voren (`showMixWin`, knop `.away`). Test: `.qa-out/site/mixwin.mjs`. Een extra venster is `/studio/window?song=&win=edit-2` (`RemoteEdit.tsx`): het
  volledige `EditWindow` met prop `follower` (`FollowerConn`), het project krijgt het van het hoofdvenster (`full`).
  Het hoofdvenster (`main`) blijft de baas: motor, opslaan en undo. `update()` in een extra venster stuurt alleen het
  verschil (`sendEdit`, songPatch zonder `studio`), het hoofdvenster legt het vast met undo en stuurt zijn verschil eens
  per beeld aan alle vensters (`useWindowSync` in `windowSync.ts`, `applyShallow`). Undo, transport, export, import,
  freeze en bounce gaan als `call` naar het hoofdvenster (`FORWARDED` in EditWindow); plug-invensters ook. Gedeeld:
  `SharedStudio` (cursor, selectie, lus, demp, solo, Click, Count In, opname-instellingen); per venster: zoom, scroll,
  panelen (`keepLayoutHere` in layout.ts), weergave. Playhead en meters: in de app leest elk venster zelf
  `engine_status_bin` (pieken per venster: `src-tauri/src/peakreaders.rs`), het hoofdvenster stuurt alleen `tx`
  (samplerate, lus, spoorvolgorde, `setTrackOrder`); in de browser stuurt het hoofdvenster `pos` (30/s). Plek per label
  in `ohmydaw-window-places`; hoofdvenster dicht sluit alles (`close`), hartslag elke seconde. Menubalk van macOS:
  een item gaat naar het extra venster dat vooraan staat (`focusedExtra`). Kosten (gemeten, `scripts/winbench.swift`):
  ~85 MB en 3% stil per venster bij 20 sporen, ~210 MB en 6% bij 150. Test: `.qa-out/site/windows.mjs`.
  **Panelen los** (app 0.82.0, `src/lib/panelWindows.ts`): rechtsklik op de kop (`.ph`/`.dtab` in `[data-panel]`) >
  Open in its own window: venster `panel-<id>`, het Edit-venster met alleen dat paneel (`panelLayout`, CSS `panelCss`,
  klasse `solo-panel`); het hoofdvenster verbergt het zolang dat venster leeft (`onWindows`, `awayPanels`), de indeling
  blijft. Een nieuw paneel krijgt het vanzelf (id in `PANELS`, `data-panel`, kop `.ph`). Test: `.qa-out/site/panelwin.mjs`.
  **Elk nieuw venster in de capabilities** (`src-tauri/capabilities/default.json`), anders blijft het leeg; `scripts/verify-windows.ts`
  (in `verify:native`) controleert het. Cursor en playhead volgen een andere indeling in stilstand (`placedFor` in EditWindow).
- **Rack (Chain)** (5-12-2026, app 0.219.0, alles in `docs/rack.md`; Jasper: "meerdere plugins op een track ... in een
  horizontaal of verticaal scherm ... echt geopend"): `RackPanel.tsx` (`rack.css`, teksten `src/i18n/rack.ts`) onderin het
  Edit-venster of los, toont de inserts van het gekozen spoor (volgt de selectie, speldje zet vast), elke insert een kolom
  met `FxBody` (uit FxWindow.tsx, ook het losse venster), A/B, bypass, ×, volgorde slepen aan de greep (`moveInsert`), + aan
  het eind. Stand in `StudioState.rack` (`cleanRack`, `src/lib/rack.ts`, `verify-rack.ts`). Plug-ins van anderen: hun
  vensters openen tegelijk als **gekoppeld rack** in de host (`usePluginRack.ts`, `engine_plugin_rack`, `Command::Rack`,
  `plugins/src/rack.rs`: naast of onder elkaar, nieuwe rij als het scherm vol is, één venster slepen neemt de rest mee,
  na een crash terug), ander spoor of dicht sluit ze. Commando `rack` (OhMyDAW Mod+Alt+C, TEMPLATE_REV 31), regel Chain in het
  insertmenu. **Per workspace** `Layout.opens` (`cleanOpens`): `insert` window|rack (een klik op een insert opent het rack;
  "Open" in het insertmenu blijft het eigen venster, `openInsert(..., own)`), `mixer` view|window (`mixOwnWindow`:
  showMix en Tab openen New Mix window). View-menu en macOS-menu (`view:insertRack`, `view:mixerWindow`). Meting en proef:
  `cargo run -p ohmydaw-plugins --example rack` (WINLIST voor plekken). Test: `tests/e2e/rack.mjs`.
- **Chains als bestand** (5-12-2026, alles in `docs/rack.md` onder "Gebouwd (stap 3)"): `.omdchain` (JSON, `CHAIN_FORMAT`,
  versie 1). Alles wat binnenkomt door `cleanChain` (`src/lib/chainClean.ts`, zonder React, ook voor de server): nooit een
  pad (plug-in op formaat en id, `resolvePlugin` in `chainActions.ts`), geen code of tags, base64-toestand, 8 MB per
  bestand, 2 MB in je lijst. Opslag `PresetSync.chains` (`ohmydaw-chains`, `users.prefs.presets`). Menu `chainItems`: knop
  Chain in het rack en onder een leeg insertvak; Browser-plek Chains. Een nieuw veld op `Effect` dat mee moet: in `insert()`
  en `chainFrom`/`applyChain`. Test: `verify-chains.ts`, `tests/e2e/chains.mjs`.
- **Ontbrekende plug-ins** (5-12-2026, docs/rack.md stap 4): `src/lib/missingPlugins.ts`. Een plug-in wordt op deze
  computer opgezocht op formaat en id (`localPath`, het pad mag anders zijn); staat hij niet in de lijst van het scannen,
  dan slaat `insertSpecs` hem over (geluid erlangs), blijft hij grijs in de keten (`missingFx` in EditWindow, Mix,
  spoorkop, rack), één melding, en REPLACE WITH in het insertmenu (`replaceItems`). Zonder lijst (browser, tests) verandert
  er niets. Een nieuwe plek die een plug-in aan de motor geeft: `localPath`/`isMissing` gebruiken. Test: `verify-missing.ts`,
  `tests/e2e/missingplug.mjs`.
- **Slepen uit de browser en instrumentlagen** (6-12-2026, app 0.240.0, alles in `docs/layers.md`; Jasper: plug-in of
  instrument op een spoor slepen, "meerdere instrumenten op 1 track", lege ruimte maakt een spoor). Elk doel (spoorkop,
  baan, Mix-strook, inspector, rack, Session-kolom, lege plek) roept `deviceOver(e, spoor)` (label naast de muis via
  `showDropHint`, wat er gebeurt uit `planDrop` in `src/lib/deviceDrop.ts`) en `applyDevice(spoor, device, e, at?)`; een
  nieuw doel doet dat ook. Instrument op een spoor met instrument: menu Replace / Add as layer / New track below, Shift
  laag en Alt vervangen via `mouseMods` (`layerDrop`, `replaceDrop`). Lagen: `TrackSpec.layers` plus `layerMain`
  (`src/lib/instLayers.ts`), in de motor elk een sub-spoor `<spoor>:<laag>` met `layer` dat in de ingang van het spoor
  speelt (vóór de inserts); plug-in van een laag heet `inst:<spoor>:<laag>`, de eerste blijft `inst:<spoor>`. Een nieuwe
  plek die het instrument van een spoor leest: denk aan de lagen (`layersOf`). Venster `InstrumentLayers.tsx`. **Nooit
  `closest("[data-strip]")`**: `<html>` draagt `data-strip` (uiterlijk); gebruik `.strip[data-strip]`. Testen:
  `verify-layers.ts`, parity `layers`, motortests `instrumentlagen_...` en `laag_speelt_...`, `tests/e2e/layers.mjs`.
  **Elke lege plek in Edit** (9-12-2026, app 0.259.0, Jasper: plug-in in het Edit-scherm slepen deed niets): `emptyDrop` op
  `.edit` maakt een nieuw spoor van alles wat geen doel claimde (`claimDrop` in `deviceOver`): rij "+ New track",
  linialen, Click, Always recording; effect op de master-baan gaat in de master. **Tauri's bestandssleep staat uit**
  (`dragDropEnabled: false` op elk venster, `verify-windows.ts` eist het): met hem aan kreeg WebKit op de Mac en
  WebView2 op Windows geen HTML-drop. Bestanden uit de Finder komen via `dataTransfer.files`.
- **Inspector** (`Inspector` in `MixWindow.tsx`): de strook van het gekozen spoor en
  de master, zoals in Logic; een paneel van de indeling. Commando `inspector` (Logic: I).
  Insertvakken houden hun hoogte (`flex: none`), het vak `.sec.ins` scrolt en toont minstens drie (12-12-2026, Jasper:
  "beter verticaal scrollen door inserts ipv zulke smalle inserts"). Test: `tests/e2e/livetempo.mjs`.
- **Instrument bovenaan de strook** (3-12-2026, Jasper: "het eerste in je signal pad"): `StripSpec.instrument`
  (`name`, `auto` gestreept) met `onInstrument`/`onInstrumentMenu`; rij `.sec.inst` boven de inserts, alleen als een
  strook een instrument heeft (dan bij allemaal, zodat de vakken gelijk lopen). Klik: plug-in-venster of drumsequencer
  (`instrumentClick`), anders het menu (`instrumentItems`); rechtsklik kiest een ander. De ingang toont dan MIDI.
  Los Mix-venster: `RemoteStrip.instrument` (`opens`), actie `instrument`, menu `which: "inst"`. Test: `toolbar3.mjs`.
- **Los Mix-venster** (tot 0.206.0; sinds 0.207.0 weg: `RemoteMix.tsx` en het sturen van `state` en `meters` in EditWindow
  bestaan niet meer, New Mix window is het enige Mix-venster. `/studio/mixer` toont `OldMixer.tsx`: in de app sluit het
  venster zich, in de browser gaat het naar `/studio/window?song=&win=mix-2`. Van `mixLink.ts` blijven `openLink`,
  `setLinkTransport`, `RemoteStrip` en `MixAction` voor tablet, Remote en MIDI. Tests `remotefx.mjs`, `sends.mjs`,
  `modremote.mjs` openen New Mix window. Hieronder hoe het was): knop naast Edit|Mix opende
  `/studio/mixer?song=` (`RemoteMix.tsx`) als Tauri-venster `mix` (in de browser een
  popup). `src/lib/mixLink.ts`: Tauri-events of BroadcastChannel. Het hoofdvenster
  is de baas: stuurt `state` (stroken) en `meters` (25/s), krijgt `action` terug
  (fader, pan, mute, solo, arm, I, hernoemen, insert openen, sneltoetsen).
  Insertmenu's (effect erbij, bypass, weg) werken ook in het losse venster (3-12-2026): het vraagt
  `menu` en het hoofdvenster stuurt de regels (`addInsertItems`/`insertItems`, `RemoteItem`), een keuze gaat
  terug als `pick`. Eigen effecten openen hun venster in het losse venster zelf (de stand bevat de hele `Effect`,
  wijzigen gaat terug als `fxSet`, een daar toegevoegd effect opent daar via `fromRemote`); plug-ins van anderen
  openen hun eigen venster via het hoofdvenster. Test: `.qa-out/site/remotefx.mjs`. Het losse venster
  stuurt elke seconde `ping`; drie seconden niets is dicht. Dezelfde knop haalt de
  Mix terug (`close`), Mix en de wisseltoets halen het losse venster naar voren.
  Edit los: het hoofdvenster is dan Edit, dus dat sleep je zelf naar een scherm.
- **Remote: telefoon en tablet** (4-12-2026, app 0.75.0, alles in `docs/remote.md`; Jasper: bedienen vanaf de bank of in de
  opnameruimte, geen app uit een winkel). Setup > Remote (ook macOS-menu `setup:remote`) zet een server aan in de app: crate
  `remote/` (`ohmydaw-remote`, gewone threads, eigen WebSocket), `src-tauri/src/remote.rs` (aan/uit in `remote.json`, poort
  4848 of een vrije, bestanden uit de app via `asset_resolver`, events `remote://msg`/`remote://devices`, commando's `remote_*`).
  Uit = geen open poort. Koppelen: QR met `#c=<code>`, 6 cijfers, open zolang het venster open is (10 min, 5 fouten); token per
  apparaat, alleen de sha256 in `remote-devices.json` (map van de app), intrekken sluit meteen (4401). Studio-kant:
  `RemoteHost.tsx` (in `HotkeysProvider`, alleen venster `main`) leest `controlHost()` (`remote()`, `meters()`, `locate()`,
  in EditWindow) en stuurt `state`/`tx`/`cmds` plus een binair meterframe (`remoteProto.ts`); handelingen zijn `MixAction`.
  Telefoon: `/remote/` (`src/app/(remote)`, `Phone.tsx`, `phone.css`): Transport, Mixer, Markers, Keys, Record; manifest voor
  het beginscherm. De tablet-sessie bouwt hierop. Test: `.qa-out/site/remote.mjs` (`SAME=1`: pagina uit de server zelf),
  `cargo test -p ohmydaw-remote`.
  **Knop in de balk** (0.218.0): blok `remote` (telefoontje, `RemoteButton.tsx`, `remote-button.css`, teksten
  `src/i18n/remoteButton.ts`), standaard aan, alleen in de app en het hoofdvenster. Klik: staat Remote uit, dan gaat hij
  aan; een klein paneel onder de knop (niet modaal, Esc of een klik ernaast sluit) met QR, de zes cijfers, "Scan with your
  phone camera" en "Same Wi-Fi"; sluiten zet koppelen dicht. Verbonden: groen met het aantal. Rechtsklik: Pair a device,
  per apparaat Revoke (rode vraag), Turn on/off. Stand in `src/lib/remoteStatus.ts` (`watchRemote`, één lus voor alle
  kijkers). Setup > Remote en `setup:remote` openen hetzelfde paneel (`openRemotePanel`); zonder knop in de balk het oude
  venster. Test: `.qa-out/site/remotebar.mjs` (nagebootste app, `SHOT=<map>`).
- **Aanraken en tablet** (4-12-2026, app 0.80.0, alles in `docs/tablet.md`). Aanraken in Edit: `useTouch.ts` (alleen
  `pointerType` touch; een vinger is de muis, twee vingers knijpen en scrollen, lang drukken 500 ms opent het menu en zet
  op een stuk de cursor op de vinger), `touch.css` (`.edit { touch-action: none }`, grotere vlakken bij `pointer: coarse`;
  een nieuw onderdeel dat met de vinger te klein is: een regel daar). De tablet-pagina `/studio/tablet/` (`Tablet.tsx`) is
  een extra venster `tab-<apparaat>` (RemoteEdit, windowSync) over de WebSocket van Remote: `remoteLink.ts`
  (`setLinkTransport` in mixLink, `hostBridge` in RemoteHost, `{ t: "link", e, m }`), `pos` ook in de app als er een
  `tab-` volger is, geluid staat in de app (`audioElsewhere.ts`; golfvormen via `e: "peaks"`). Koppelen met het token van
  de telefoon (`/remote/?next=tablet`, knop Edit op een breed scherm). Test: `.qa-out/site/touch.mjs`, `tablet.mjs`.
- **Highlight en menuknoppen** (3-12-2026, Jasper: oranje/geel "lelijk", labels "zitten in elkaar", "zorg dat dit
  altijd goed gaat"). `--hl`/`--hl-ink` op html (globals.css): standaard het groen van het OMD-logo, anders de
  accentkleur; `--amber` in studio.css wijst ernaar, `--warn` is alleen voor waarschuwingen. Nooit meer een vaste
  oranje kleur. Standaard spoorkleuren (`TRACK_COLORS`) en sectiekleuren beginnen niet meer met geel/oranje.
  **Sneltoetslabels** in de mapping-stand: `KeyBadges` in Hotkeys.tsx, een eigen laag bovenop alles (geen ::after
  meer), `placeBadges` zoekt per label een vrije plek (onder, opzij, boven, naast); knoppen onder een venster krijgen
  geen label. **Tweede klik sluit**: `ctx.open` opent niet opnieuw als het menu net dichtging door een klik op
  dezelfde knop (`closedBy` in ContextMenu.tsx); kleurvakjes via `openColorPick` (opent onder het vakje). Nieuwe
  menuknoppen: gebruik `ctx.open` of doe hetzelfde. Test: `.qa-out/site/menutoggle.mjs`, `keysview.mjs`.
- **Thema's en uiterlijk** (5-12-2026, app 0.220.0, alles in `docs/themes.md`; Jasper: thema's "zoals ze gewend zijn",
  zelf te maken, "gewoon tekst"). **Geen vaste kleur in de studio-CSS**: elke kleur is een token uit `src/lib/themeSlots.ts`
  (`--bg<L>` vlak, `--ln<L>` lijn, `--tx<L>` tekst, `--red<L>` ... families, `--ovl`/`--shd` laagjes; L = lichtheid in
  OhMyDAW Dark), plus rollen (`--rec-hi/lo/ink`, `--solo-*`, `--mute-*`, `--input-*`, `--meter-1..6`, `--playhead`,
  `--edit-cursor`, `--sel-range`, `--trk-hd`, `--grid-bar/beat/group/off`). `scripts/verify-themes.ts` (verify:theory)
  weigert een vaste kleur in de CSS en meer vaste kleuren per TS-bestand dan `scripts/theme-baseline.json`. Een thema
  (`themeClean.ts`, ook op de server: `cleanTheme`, `mergeThemes`, `themeCss`) zet ankers op de lichtheidsschaal,
  basiskleuren per familie, accent en rollen; OhMyDAW Dark geeft precies de oude kleuren. Ingebouwd (`themes.ts`):
  OhMyDAW Dark/Light en per DAW een thema met eigen naam (Classic Pro, Session, Aluminium, Console, Workshop, Slate,
  Pattern, Modular; per DAW gegroepeerd als kaarten met een mini-studio sinds 0.234.0). Actief thema en uiterlijk in `Layout.theme`/`Layout.look`, dus
  per workspace; eigen thema's in `ohmydaw-themes` en `users.prefs.themes`. Toepassen: `<style id="omd-theme">`
  (`applyTheme` in theme.ts, CSS ook in `ohmydaw-theme-css` voor `THEME_SCRIPT`); canvas via `themeColor()` en
  `onThemeChange`. Onderdeel Theme in Customize (`ThemeSection` in `ThemeWindow.tsx`, sinds 0.224.0 geen eigen venster; sinds 0.235.0 alleen
  thema's en accent: alles van `Look` over sporen en regions staat onder Customize > Tracks, `scroll` onder Preferences; `view:theme`,
  event `studio:theme`). Uiterlijk (`look.ts`, `themes.css`, `data-clips`/`data-vel`/`data-density`/`data-buttons` op
  html): clips Filled/Title bar/Outline (`clipLook` in LaneCanvas, DOM-clips met `--tc`), aanslag Shade/Bar, dichtheid,
  knopvorm, playhead (lijn, dik, met kop: sticky onder de linialen via `--rulers-h`), meeschuiven (`data-scroll`: per pagina
  of gecentreerd, in `keepInView`; Follow in het Play-menu blijft aan/uit), selectie (tint of sterk); de indelingen Pro
  Tools/Logic/Ableton nemen hun look mee. **Nieuwe kleur in CSS: een bestaand token**,
  iets met een eigen betekenis wordt een rol. Test: `tests/e2e/themes.mjs`.
  **Herkenbaar per DAW** (0.228.0, Jasper: Classic Pro Dark leek "helemaal niet op pro tools"): een ingebouwd thema
  kiezen neemt zijn uiterlijk mee (`pick` in ThemeWindow); rol `button` (knoppen in spoorkop en strook die uit staan,
  `themeCss` zet de regel erbij), look `names` (spoornaam in de spoorkleur, `--tc`/`--tci` op baan en naambordje), palet-veld
  `deep`; LaneCanvas let op `data-clips` met een MutationObserver. Waarden en bronnen in docs/themes.md onder
  "Herkenbaarheid", beelden met `.qa-out/site/themeshots.mjs`.
  **Gemeten** (0.232.0, Jasper: "moet nog meer lijken"): kleuren komen uit echte schermafdrukken (`.qa-out/designs/daw-ref/`,
  bron per bestand in `sources.json`, meten met `sample.mjs`), tabel in docs/themes.md "Ronde 3". Clips `solid`/`bright`/
  `pastel`, namen `plates`/`header`, rollen `lanes` (banen los van de schaal) en `cap` (fader-kap).
  **Sporen en regions** (0.233.0, ronde 4 in docs/themes.md, Jasper: "Hoe de tracks en regions er qua ui/ux uitzien kunnen
  we dat ook overnemen?"): `Look` heeft ook `corners` (soft/square/round), `title` (auto/bar/label/text), `wave`
  (fill/outline), `inset` (gap/flush), `strip` (thin/wide/number: spoornummer via een CSS-teller) en `grid` (lines/tiles,
  laag `--grid-tile` in `gridBg`). Canvas: `R`, `PAD`, `titleOf`, `waveLook` in LaneCanvas (gelezen van html zoals
  `data-clips`; een nieuwe maat in een region: `PAD`/`R` gebruiken, geen vaste 2 of 3); DOM: blok "ronde 4" in themes.css.
  Elk DAW-thema zet zijn eigen combinatie (verify-themes eist geldig en per DAW anders). Test: `tests/e2e/tracklook.mjs`.
  **Leesbaarheid** (0.226.0): `readable` in `themeVars` stelt elke tekst-token (lichtheid 50+) bij tot 3:1 op elk vlak
  (65+: 4,5:1), LCD-cijfers via `--lcd-1..3`, rode labeltekst via `--rec-text`; ook eigen thema's, de editor meldt het.
  Tekst als familiekleur (rood, groen) op een vlak: maak er een rol van in `readable`, niet de familie zelf. CI:
  `tests/e2e/themesweep.mjs` (alle thema's, fout onder 3:1).
  **Ronde 5, leesbaarheid** (6-12-2026, docs/themes.md "Ronde 5"; Jasper: "vaak 2 kleuren op elkaar die niet passen"):
  `tests/e2e/contrast.mjs` meet tekst, iconen, randen (1,5:1 of OKLab 0,075), aan/uit, gekozen en vloekende paren; drempels
  in `LIMITS`. Regions: `src/lib/clipColors.ts` is het rekenwerk van LaneCanvas (vulling, golfvorm, naam, gekozen),
  `verify-themes.ts` rekent elk thema x stijl x kleur na. Rollen: `--hl-text` (highlight als tekst of icoon; nooit
  `color: var(--hl)`), `--count-text`/`--pre-text`/`--ll-text`, `--edge` (rand van keuzelijst, invoerveld, tag),
  `--rec-off`; playhead, cursor, selectie en maatstreep leesbaar op `--lanes` (`marks`). Een vlak-token is nooit een
  rand of inkt (`--deep` is in een licht thema het lichtste vlak): rand = `--ln..`/`--edge`, inkt = `--tx..`. Een DOM-clip
  zet `--tci` (inkOn) naast `--tc`. Een canvas dat themakleuren onthoudt: opnieuw lezen bij `onThemeChange`.
  Alle schermen met beelden: `.qa-out/site/themeaudit.mjs`, bord `.qa-out/site/themeboard.mjs`.
- **Kleur per spoor**: klik op het kleurvakje in de sporenlijst of de spoorkop
  (`ColorPicker.tsx`, `TrackSpec.color`).
- **Fader en pan**: dubbelklik of Alt-klik zet terug op 0 dB of het midden.
- **Rasterlijnen** volgen Grid: maatstrepen plus zachtere lijnen per tel of 1/8.
- **Workspaces** (3-12-2026, Jasper: "hoe OhMyDAW eruit ziet los van templates", voor de cursisten van
  Stemacteren): `src/lib/workspace.ts`. Een workspace is indeling (Layout), linialen, raster, Click (aan,
  verborgen), Always recording (`captureSettings`) en de sporen waarmee een nieuw project begint (`starter`,
  via een verborgen veld `starter` in het formulier, `projectFromForm`). Ingebouwd: Default en Voice-over
  (balk zonder grid/tempo/tap/countIn/loop/Link/Low Latency, alleen tijd bovenaan, raster uit, Click uit en verborgen, masterbaan
  verborgen (`WorkspaceStudio.hideMaster`, `__master` in `hiddenLanes`; de mixer houdt hem), geen oogje en Automation
  boven de koppen, Always recording uit, spoor "VO"). Eigen workspaces per computer (`ohmydaw-workspace`, `ohmydaw-workspaces`) en met een
  account in `users.prefs.workspaces` (3-12-2026): `pullWorkspaces` bij openen van Projects en de studio, elke
  wijziging gaat erheen; samenvoegen zonder verlies (`mergeWorkspaces` in `workspaceClean.ts`, ook op de server),
  weggooien telt overal (`ohmydaw-workspaces-deleted`, `deleted`). Welke actief is blijft per computer. Test:
  `.qa-out/site/wsaccount.mjs`. View > Workspace kiest (`applyWorkspace`, het project via `applyWsStudio`) en bewaart
  (`askText` in Dialog.tsx). Een nieuw project (geen `studio` in de data) krijgt de studio-instellingen van de
  actieve workspace. Een template (sporen, routing, plug-ins) is iets anders: zie **Projecttemplates**.
  **De standaard** (wat een nieuwe gebruiker ziet, Jasper wil dit altijd precies weten): alle panelen dicht
  (rand: inspector links, Tracks en Panel rechts, `PANEL_HOME`), spoorkoppen rechts, balk bovenaan compleet
  (links Edit|Mix, raster, tempo; midden transport en LL; rechts Count In en Pre-roll (twee knoppen), stemapparaat; Pre-roll en LL
  alleen in de app), boven de koppen +, oogje en Automation, Bars|Beats bovenaan en de tijd onderaan (Key, Chords en Markers uit), raster 1 maat, Click aan, Click en
  Master 34 px (`PSEUDO_LOW`, één rij met liggende fader), Always recording 10 min zichtbaar, eerste spoor
  "Guitar". Dubbelklik op een lege plek in een spoorkop opent of sluit de inspector (groep: in- en uitklappen).
  Test: `.qa-out/site/workspaces.mjs`.
  **Scherp volgt de selectie** (`armFollows`, StudioState en workspace; Record-menu en macOS-menu Transport als
  "Record on the selected track", sinds 3-12-2026; menu-id `rec:armFollows`): de gekozen sporen staan
  scherp, de rest niet, zonder undo-stap; record safe en groepen niet. Voice-over zet hem aan. **View-menu** in
  groepen Workspace, Show, Display, Customize (3-12-2026, Jasper: "onduidelijk verdeeld"): spoorkoppen links of
  rechts staat alleen in Customize layout, inserts in de kop in Customize track headers. Test: `.qa-out/site/armfollow.mjs`.
- **Workspaces delen** (5-12-2026, app 0.213.0, alles in `docs/workspace-share.md`; Jasper: "al je dingen customised samen
  noemen we je workspace", delen, stemmen, reageren, veilig en zonder prestatieverlies). View > "Share this workspace…" en
  "Browse shared workspaces…" (`openSharedWorkspaces(mode)` in `src/lib/sharedTry.ts`, ook voor het Customize-venster),
  venster `SharedWorkspaces.tsx` (`SharedWorkspacesHost` in HotkeysProvider, portal in `.studio`), tekening
  `WorkspacePreview.tsx` uit `preview` (geen schermafdruk), stijl `sharedws.css`, teksten `src/i18n/workspaceShare.ts`.
  Inhoud: indeling, studio (linialen, raster, Click), capture, startsporen, luidheid, en naar keuze sneltoetsen (set) en
  muis; nooit geluid of e-mail. **Alles door `cleanSharedPayload`** (`src/lib/workspaceShare.ts`, ook op de server en bij
  toepassen): vaste velden, `plainText` (geen tags, markdown-links, adressen, richtingstekens), toetsen via `comboValid`
  (`isKeyName` in hotkeys.ts), hoogstens 32 KB; verzoeken alleen JSON tot 256 KB (`readJson`). Een nieuw deel van de
  workspace: in `cleanSharedPayload`, `currentPayload`, `apply` in sharedTry.ts en de docs (velden van `Layout` gaan via
  `cleanLayout` vanzelf mee). Thema (0.217.0): `layout.theme`/`look` via de indeling, een eigen thema als `theme`
  (`cleanTheme`); `adoptTheme` geeft het bij een botsing een nieuw id, Revert haalt het weer weg.
  Server: `/api/shared-workspaces` (galerij per 30 met keyset-cursor, zonder `data`), `[id]` (GET, PATCH maker/beheer,
  DELETE), `[id]/vote`, `[id]/comments`, `[id]/comments/[cid]`, `[id]/report`, `mine`, `reports` (beheer); hulp in
  `sharedWorkspacesServer.ts` (`who` met rol, limieten `LIMITS`, `HIDE_AT_REPORTS` 3). Tabellen in drizzle/0010 (op prod,
  dev en mini gedraaid) plus `users.role` ("admin" mag alles weghalen; zet Jasper zelf met SQL). Try onthoudt je stand in
  `ohmydaw-ws-try` (ook na herladen), balk Keep/Revert; Save as my workspace = toepassen en `addOwnWorkspace`.
  Testen: `verify-workspaceshare.ts` (verify:theory), `tests/e2e/workspaceshare-api.mjs` en `tests/e2e/workspaceshare.mjs`
  tegen een server met database (`next dev --webpack` in een worktree: Turbopack weigert een gelinkte node_modules).
- **Projecttemplates** (3-12-2026, app 0.48.0, Jasper: een template is wat er in een project zit, een workspace hoe het
  eruitziet). Regels zonder React in `src/lib/templateClean.ts` (ook op de server): `templateFromSong` bewaart sporen met
  al hun instellingen (ingangen, kleuren, groepen, sends, inserts met plug-in-toestand, instrumenten), master (`mix`),
  tempo, toonsoort, samplerate, solo safe en de delen (naam en lengte, geen akkoorden); nooit takes, regions, comps of
  `studio`. MIDI- en drumblokken alleen met het vinkje (`askTextCheck` in Dialog.tsx, verschijnt alleen als er blokken
  zijn). `songFromTemplate` geeft elk spoor een nieuw id en zet groep, sends, blokken en solo safe mee om. Maatsoort
  staat in `meters` en gaat mee, net als `tempos`. Bewaren: titelmenu > "Save as template..." (`saveTemplate.ts`, werkt in
  Edit en Mix). Kiezen: `TemplateSelect` (`TemplatePicker.tsx`) in New project: Empty (dan de `starter`-sporen van de
  workspace), Band, Podcast (`BUILT_IN_TEMPLATES` in `src/lib/templates.ts`, bij elk gebruik vers) en je eigen;
  ⋯ ernaast beheert (hernoemen met `askText`, exporteren als `.omdtemplate`, importeren, weggooien met rode `askConfirm`).
  Een template gaat als veld `templateData` (json) mee in het formulier, dus server, browser en projectmappen maken
  hetzelfde (`projectFromForm`); de samplerate van het formulier wint (kiezen zet hem op die van het template).
  Opslag: `ohmydaw-templates`/`ohmydaw-templates-deleted` en met een account `users.prefs.templates` (zelfde samenvoegen
  als workspaces: `mergeTemplates`, weggooien telt overal; hoogstens 50, elk tot 2 MB). Rekenwerk in `verify:theory`
  (`scripts/verify-templates.ts`). Test: `.qa-out/site/templates.mjs`.
- **Indeling** (`src/lib/layout.ts`, `LayoutUI.tsx`, 30-11-2026): panelen `browser` (zie **Browser**), `inspector`,
  `tracks`, `panel` links of rechts of verborgen (CSS `order`, geen JSX verplaatsen),
  spoorkoppen links of rechts (`.edit.hdr-right`, `--hdl` is waar de tijdlijn begint:
  gebruik die, niet `--hd`, voor posities), accentkleur (`data-accent` op html, de
  `--acc-*`/`--sel*`-variabelen; nooit meer een vaste blauwe kleur). Menu View en
  View > Customize layout (slepen of pijltjes), templates OhMyDAW/Pro Tools/Logic/
  Ableton. Alleen onder View > Customize layout, niet in Preferences (Jasper, 1-12-2026:
  "Layout settings horen hier helemaal niet in te staan"). Per computer in `ohmydaw-layout`, met een account in `users.prefs`
  (`/api/prefs`, migratie `drizzle/0005_prefs.sql`, op prod en dev gedraaid),
  exporteren en importeren als json. Hoort bij de persoon, niet bij het project.
- **Menubalk van macOS** (3-12-2026, 0.55.0, Jasper: "omdat we een native hebben: moeten we niet de toolbar van het OS
  gebruiken?"): `AppMenu.tsx` (in `HotkeysProvider`, alleen app + Mac + venster `main`) bouwt OhMyDAW, File, Edit, Track,
  View, Transport, Tools, Window, Help met de Tauri-menu-API; `html.native-menu` verbergt dan de menu's in het venster.
  Windows en Linux houden hun eigen balk. Eén bron: items zijn ids (`cmd:<CommandId>`, `view:*`, `ws:*`, `file:*`), wie
  ze kan meldt zich met `setMenuOwner` (EditWindow, Dashboard, StudioMenus; `src/lib/appMenu.ts`); zonder handler grijs.
  Sneltoetsen uit jouw set (`accelOf`, alleen met Cmd/Ctrl/Alt, anders pakt de Mac ze ook in tekstvelden af); een toets
  die de pagina al afhandelde doet het menu niet nog eens (`runMenu`). Nieuw commando: ook in `AppMenu.tsx` zetten.
  Test zonder app: `.qa-out/site/appmenu.mjs` (nagebootste Tauri, klikt items aan).
- **Menu's**: één tegelijk open (`data-menu` en `src/lib/menus.ts`); ruime regels
  (vinkje in een vaste kolom, sneltoets rechts). Spoorkoppen kunnen de inserts tonen
  (`Layout.trackInserts`, `TrackInserts` in EditWindow, `.edit.with-ins`).
- **Tekst op een kleur** via `inkOn` (`src/lib/ink.ts`): nooit vast wit of zwart op een
  spoorkleur. Geselecteerd: donkere naambalk met de spoorkleur als tekst.
- **Fase (Ø)** per spoor (`TrackSpec.phase`): de fader maal min een in de mixer
  (`Mixer.set`), de export (`channel` in bounce.ts), de motor (`invert` in arrange.rs,
  vanaf 0.11.0) en het meeluisteren (`MonitorSpec.invert`). Het proefproject van
  `verify:parity` heeft een omgedraaid spoor.
- **Spoorkop naar keuze** (`Layout.parts`, `TRACK_PARTS`): opnemen, I, S, M, Ø, takebanen,
  ingang, takes, volume en pan (`MiniSlider.tsx`, slepen, dubbelklik terug), inserts,
  meter (Ø en takebanen standaard uit; het takes-vak klapt open). In de mixer en
  inspector staan altijd alle knoppen. Rechtsklik op een knop: solo safe
  (`SongData.soloSafe`), exclusief solo, record safe (`TrackSpec.recSafe`), enz.;
  rechtsklik op een lege plek in de kop: wat de koppen tonen.
- **Groepsspoor in Edit** toont per lid een smalle baan met diens regions en drumblokken
  (`.gsum`, alleen kijken), ook als de groep dicht is. **Master-hoogte**: onderrand slepen
  (`pseudoHeights.__master`). De master is een eigen baan vast onderaan het Edit-venster
  (`masterLane`, `.masterlane` sticky bottom, zoals Ableton), hoogte aan zijn bovenrand.
- **Groepen** (30-11-2026, 0.12.0): `TrackSpec.kind: "group"` is een bus; leden hebben
  `group: <id>`. Mixer: `Mixer.route` naar de ingang van de groep; export: het kanaal
  van een lid gaat naar dat van zijn groep (`bounce.ts`); motor: `is_bus`/`bus` in
  arrange.rs (busbuffers in `Mixdown`, groep na de leden). Een groep mét inserts is
  één stem van al zijn leden (`isStemGroup`, `stemMembers`, `renderStem(..., members)`).
  Solo: een lid klinkt bij solo op zijn groep, een groep bij solo op een lid. Een groep
  zit nooit in een groep. Schermvolgorde via `ordered`, mixer via `mixOrder` (groep na
  de leden). `verify:native` en het proefproject van `verify:parity` hebben een groep.
- **Tracks-lijst** (1-12-2026): kop met "+ Add" en ×, zoekveld (`trackQuery`, ook groepen met
  een passend lid), rijen slepen in volgorde (`startRowDrag`, `moveTo`/`orderOf` in
  `src/lib/trackOrder.ts`, in `verify:theory`): tussen leden of onder een open groepskop wordt
  lid, een groep landt alleen tussen bovenste rijen. Bij loslaten krijgen sporen zonder kleur
  hun kleur vast (standaardkleur hangt aan de plek). `useFlip` laat lijst en banen glijden.
  **Paneelbreedte**: `PanelResizer` aan de kant van de tijdlijn, `Layout.widths` (tracks, panel).
- **Panelen slepen aan hun kop** (`panelDragProps`): tijdens het slepen vier plekken
  (buiten en binnen, links en rechts, `DropZone inner`). **Altijd binnen beeld**:
  `installKeepInView` (in `HotkeysProvider`) schuift `.drop`, `.ctxmenu`, `.colorpick`,
  `.win`, `.fxwin` terug binnen het venster zodra ze verschijnen.
- **Staand bewerken** (`Layout.vertical`, `VerticalEdit.tsx`): sporen als kolommen
  bovenaan (naam, knoppen, `Fader`, meter), tijd naar beneden (`barW` is dan de hoogte
  per maat), playhead via `vheadRef` (translateY in `showPos`), meeschuiven via
  scrollTop. Regions aanklikken, verplaatsen, rechtsklikmenu; bijsnijden aan boven- en onderrand en fades
  aan de hoekjes rechts (`vzoneAt` in VerticalEdit.tsx, 3-12-2026; test `.qa-out/site/vtrim.mjs`).
- **Spoorkop** (`TrackHead.tsx`, 1-12-2026): `TrackHeadBody` krijgt de onderdelen als slots en
  legt ze neer per hoogte (`headSize`: xs < 36 één smalle rij, s < 50 één rij, m < 90 twee
  rijen, l drie met de inserts als eigen rij; `PART_SIZES` zegt wat waar past). Klassen
  `hd th s-<maat>`, CSS-blok "spoorkop" onderaan studio.css (overschrijft het oude raster).
  Drie vormen voor drie soorten: ingang is een verzonken keuzelijst met busje (`th-in`), takes
  een bolle pil met stapel (`TakesChip`), uitleg kale tekst (`th-kind`). Ook het klikspoor
  (`PseudoTrack`) gebruikt hem. **Customize track headers** (`HeaderCustomizer.tsx`, rechtsklik
  in de kop of View): los venster (te slepen, `useDragWindow("headers")`), het spoor op vier hoogtes
  onder elkaar, uit = grijs, klik zet aan of uit, naam in de tooltip; geen uitleglijst meer (2-12-2026).
  Het rechtsklikmenu van een spoor heeft geen "Customize layout" (dat gaat niet over het spoor). Het rechtsklikmenu heeft geen losse lijst onderdelen meer.
- **Panelen slepen** (`usePanelDrag`, `useSlidePanels`): spook volgt de muis, de
  voorlopige indeling wordt meteen getekend en panelen glijden (FLIP).
- **Akkoorden klinken niet meer** (Jasper, 30-11-2026: "de chord guide moet geen track
  zijn met geluid, het moet een gewone ruler zijn"): geen Chord guide-spoor, geen
  begeleiding bij afspelen (`chordGuide = false`), niet in de motor (`stemsNeeded`,
  `buildSpec`) en niet in de export. De Chords-liniaal blijft. Liniaalnamen zijn weg;
  rechtsklik op een liniaal kiest welke je ziet; elke liniaal mag uit (ook Bars|Beats),
  minstens één blijft. De lusbalk zit op de bovenste tijdliniaal (`loopRuler`).  Click heeft een eigen kleur
  (`mix.click.color`).
- **Spoorkop**: panknop (`Knob`) en een staande `MeterFader` die meegroeit; laag spoor
  (< 50 px) een liggende balk zonder pan.
- **Nooit browser-UI** (Jasper, 30-11-2026: "dat mag nooit gebeuren onthoud dit"): geen
  `window.confirm/alert/prompt`. Vragen via `askConfirm` (`studio/Dialog.tsx`,
  `DialogHost` in `HotkeysProvider`), weggooien met een rode knop, Enter en Esc.
  Geen `<select>`: altijd `Select` (`studio/Select.tsx`, zelfde props, `<option>`-kinderen,
  `name` voor formulieren).
- **Inloggen in de app via de browser** (1-12-2026, 0.14.0, na "Make sure Bluetooth is
  on" van Google in het appvenster: dat venster kan geen passkeys met een telefoon).
  In de app opent Google/Discord de systeembrowser (`tauri-plugin-opener`,
  `opener:allow-default-urls`) op `/login/app?code=…&p=…`; daar log je in en bevestig
  je de code die de app toont (tegen phishing met andermans link). De app vraagt
  `POST /api/auth/app {id}` tot het bevestigd is en krijgt dan een eigen sessie
  (`src/lib/appLogin.ts`, koppelingen tien minuten in het geheugen van de server).
  Apps van voor 0.14.0 vallen terug op inloggen in het venster zelf. `/login` mag in
  een gewone browser (`AppOnly`), ook voor de link uit de wachtwoordmail.
- **Nieuw project** vraagt alleen naam en samplerate (Jasper, 1-12-2026: key, tempo en
  layout "voor nu gewoon simpelhouden"). `SongData.sampleRate` (`PROJECT_RATES`);
  `setProjectRate` in EditWindow laat `ensureEngine` de motor op die samplerate
  herstarten als de kaart het kan (anders Setup > Audio, `refusedRate`). Takes en stems
  laden daarna vanzelf opnieuw. De export kiest standaard 44,1 of 48 kHz erbij.
- **Eigen foutscherm** (1-12-2026): `app/global-error.tsx` en `(studio)/error.tsx` tonen
  `ErrorScreen` (gewone uitleg, Reload, Back to Projects; de melding pas achter
  "Show details", Jasper: "gebruikers moeten niet zomaar dit soort errors zien") en sturen de fout naar
  `/api/client-error`, dat hem logt als `[client-error] {...}` met gebruiker, url,
  appversie en stack. Zoeken: `docker logs <container> 2>&1 | grep client-error`.
  Les van de eerste melding: in het venster van de Mac-app (WKWebView) bestaat
  `navigator.mediaDevices` niet. Browser-API's altijd met `?.` aanroepen; test met
  WebKit van Playwright en een init-script dat zo'n API weghaalt.
- **Updates zonder foutpagina** (1-12-2026, na een "Gateway Timeout" in de app):
  Coolify-healthcheck aan op beide apps (`/api/version`, host 127.0.0.1, want
  localhost antwoordt niet in de container), de app-schil heeft een `server-guard`
  (init-script in lib.rs, vanaf 0.13.0) die een proxyfout vervangt door een eigen
  scherm en opnieuw laadt, en "Herladen" wacht tot de server de pagina geeft.
- **Linialen staan vast bovenaan** (`.rulers`, sticky), met de master erin.
- **Mod+E** knipt een tijdselectie eruit op elk audiospoor (begin en eind), zonder
  selectie op de cursor. Rechtsklik op Grid: raster uit en terug.
- **Fader is één onderdeel** (1-12-2026): geen losse Volume en Meter meer in de spoorkop; de meter
  in de spoorkoppen staat aan of uit via rechtsklik op een fader (`Layout.meter.headers`, prop
  `inHeader`). Liggend dezelfde verchroomde kap, het getal alleen bij aanwijzen. Mixer: pan naast
  zijn waarde, hogere faders (`--cap` 34px).
- **Fader-ontwerp** (1-12-2026, naar Logic): dunne gleuf (`.groove`), verchroomde kap met ribbels
  en middenstreep, meter als smalle kolom ernaast. `--cap` (maat van de kap) en `--mw` (meterkolom)
  per plek in CSS; de kap loopt van rand tot rand (positie via `--p`, slepen rekent `--cap` mee),
  de schaal in de mixer gebruikt dezelfde `--cap`.
- **Fader = volume en meter in één** (Jasper: "volume bar en fader noem ik vanaf nu
  gewoon fader"): `MeterFader` overal (spoorkop, mixer, staand bewerken).
  Rechtsklik: Peak, RMS, Peak + RMS, VU (0 VU = -18 dBFS), piekhouder
  (`Layout.meter`). Scrollwiel erboven verzet hem (Shift fijner; native
  wheel-listener, anders scrolt de tijdlijn mee). De oude `Fader`/`Meter` alleen nog waar geen volume is.
- **Klassenaam `sel` is van een geselecteerd spoor**; de keuzelijst heet `osel`
  (een botsing liet sporen bij selecteren verspringen).
  Zo ook `isgroup` voor een groepsspoor: `grp` is het kader in de panelen (gaf de
  groep 18 px extra). Een verborgen paneel sleep je aan zijn rand (`PanelRail`) naar een kant.
- **Meer sporen selecteren** (`selTracks`, `chosen`): Shift-klik reeks, Ctrl/Cmd-klik
  erbij; `groupTracks` (Mod+G; het raster ging naar Mod+Alt+G, TEMPLATE_REV 5) maakt
  een groep en opent meteen het naamveld met snelle namen (`groupPresets`).
- **Golfvormen in dB** (1-12-2026, standaard; Jasper vond zijn opnames "heel zacht"): `waveHeight` in
  `src/lib/waveform.ts`, hoogte = dB boven -48 dBFS; `Layout.waveform` ("linear" | "db"), View-menu.
  De motor neemt 1-op-1 op (input_gain 1.0, browser-AGC uit): zacht ogen is weergave, niet opname.
- **Delete/Backspace op een spoor** (2-12-2026): na een klik in een spoorkop of de Tracks-lijst
  (`trackFocus`) verwijdert Delete de geselecteerde sporen; een klik in de tijdlijn zet dat uit.
  **Spoor toevoegen**: `openAddMenu` vanuit de rij "+ New track" onder de sporen (`.addrow`), de lege
  plek eronder (`.lanefill`, dubbelklik of rechtsklik) en de strook `.addstrip` in de mixer. De knop
  "+ New track" verschijnt pas bij aanwijzen.
- **Verborgen paneel onthoudt zijn plek** (`Layout.lastPlace`, `sideOf`): de rand staat aan de kant
  waar het laatst stond en tonen zet het daar terug.
  **Groepen** (rustig, Jasper: "teveel effect met kleur"): dunne lijn in de groepskleur op de kop,
  leden ingesprongen met een smalle lijn in `--gc`, `.glast` sluit af.
- **Tijdliniaal onderaan** (2-12-2026, zoals Ableton, standaard): `Layout.timeBottom`, `minsecLaneEl()`
  in `.rulers.bottom` onder de master; rechtsklik op een liniaal zet hem terug bovenin.
- **Mix-venster**: tien inserts (A tot J), fader met vaste hoogte (`clamp(220px, 36vh, 340px)`),
  de rest naar de inserts (later sends). De kopjes links hebben onzichtbare plaatsvervangers
  onderaan zodat ze gelijk lopen.
- **Gereedschapsbalk** (2-12-2026, naar Ableton): één rij van 44 px in drie groepen (`.tgroup left/mid/
  right`): zoom, raster, tempo/maat/toonsoort; transport plus de plek (zonder Main/Sub-labels);
  Click, Count In, TAP. Het selectievak is weg. **Shift-klik** in de tijdlijn selecteert van de
  cursor (of de vorige selectie) tot hier. **Scrollbars** alleen via `::-webkit-scrollbar` (zonder
  pijltjes; `scrollbar-width`/`scrollbar-color` nergens zetten, ook niet op html: dat erft en dan negeert
  Chromium de webkit-regels). De oude perkament-scrollbalken in globals.css zijn weg. Geen naar-begin-knop
  meer in de balk (Enter blijft).
- **Titel** is alleen de projectnaam (geen "Edit:"/"Mix:"); klik opent een menu (Rename, en bij een
  projectmap "Show in Finder/Explorer" via `ProjectBackend.reveal`), dubbelklik hernoemt.
  **Pre-roll in seconden** (`StudioState.preRollSec`: 0, 1, 2, 3, 5; oude `preRoll` in maten wordt
  omgerekend); Count In blijft in maten.
- **Gereedschapsbalk, ronde 2** (2-12-2026): links Edit|Mix (`.views.seg.intools`, niet meer in de appbalk),
  rastermenu (`.gridbtn`, klik opent menu, rechtsklik uit/aan), tempo en TAP in één vak (`.tempobox`,
  `.tapin`). Geen toonsoort, maatsoort of Click-knop meer; de toonsoort staat bovenin het Key-paneel
  (`.keypick`), de klikinstellingen onder rechtsklik op het Click-spoor (`openClickMenu`).
  **Systeemsporen**: `lane trk special special-click` / `special-capture` (eigen uiterlijk, icoon).
  **Groep = groene aux** (`GROUP_GREEN`, ook voor oude groepen zonder kleur). **Sporen slepen in de
  tijdlijn** aan hun naam (`startLaneDrag`, `.lanedrop`, `moveTo`). **Fader**: de kap rijdt over de
  meterbalk (geen `.groove` meer; zonder meter één lege balk). **Zoomen glijdt** (`zoomBy`, doel plus
  rAF, anker onder de muis of de cursor). **Middelste muisknop**: vasthouden en slepen, of één klik
  voor automatisch schuiven zoals Windows (anker `.autoscroll-mark`, klik of Esc stopt).
- **Mixer**: strook aanklikken selecteert (`StripSpec.selected/onSelect`, Shift/Ctrl zoals de lijst,
  Ctrl+G groepeert, Delete verwijdert), slepen aan het naambordje (`movable`, lijn `.stripdrop`,
  `reorderTrack` met `moveTo`, `useFlip` op de x-as). De + strook staat voor de master, alleen
  zichtbaar bij aanwijzen. Verborgen sporen staan niet in de mixer.
- **Spoor dupliceren** (rechtsklik in de kop, `duplicateTracks`): kopie direct onder het origineel met
  dezelfde instellingen (effecten met nieuwe id's), leeg of met regions en drumblokken (nieuwe id's,
  dezelfde takes). Werkt op alle geselecteerde sporen.
- **Meer stukken tegelijk** (2-12-2026): Shift/Ctrl/Cmd-klik op regions en drumblokken (`multi`, sleutels
  `r:spoor:id`/`c:spoor:id`, `pickItem`); slepen meldt de verschuiving (`onDrag`), de rest schuift live
  mee (`follow`), loslaten verschuift alles in één `update` (`moveMulti`); Delete gooit ze samen weg.
- **Dupliceren, tijdselectie en lus** (3-12-2026, Jasper: "gewoon een basis functie"): `src/lib/rangeEdit.ts`
  (in `verify:theory`). Een tijdselectie geldt voor de gekozen sporen (`rangeTracks`); slepen in een baan kiest
  dat spoor, omhoog/omlaag over andere banen neemt die mee (`spanned` laat de klik daarna de keuze staan). Wat
  erin ligt licht op (`inRange`, afgeleid, geen state). Commando `duplicate` (Mod+D, Logic Mod+R): met selectie
  `duplicateRegionsIn`/`duplicateClipsIn` (bijsnijden, achter de selectie, selectie schuift mee), anders de
  geselecteerde stukken over hun eigen spanne. Delete met een selectie over stukken: `clearRange` (anders de
  akkoorden). Commando `loopSelection` (Mod+L, Logic Mod+U, Cubase P): selectie of stukken worden `loopRange`.
  Lusbalk (`loopEdit`): midden slepen verschuift, randen (8 px) maken langer/korter, klik aan/uit, Esc breekt af,
  op het raster (Alt vrij); de lus mag nu op een deel van een maat. TEMPLATE_REV 8. Test: `.qa-out/site/rangedup.mjs <wav>`.
- **Het stuk groeit mee** (2-12-2026): `growToFit` (regions.ts, in `verify:theory`) in `update()` en bij
  openen: komt een region of drumblok van een bestaand spoor voorbij het eind, dan krijgt het laatste
  deel lege maten erbij. Afspelen, motor en export volgen vanzelf. Krimpen nooit vanzelf.
- **Verwijderen zonder verlies** (1-12-2026, 0.18.0): spoor, groep of take verwijderen vraagt niets
  en gooit geen geluid weg. Sporen gaan alleen uit `tracks` (regions, drumblokken, comps blijven
  in de data), takes in `SongData.removedTakes` (`takes` filtert ze, `allTakes` heeft alles).
  Ctrl+Z of Undo in de melding (`undoNote`) zet alles terug. **Opruimen** (Setup > Clean up unused
  audio, `runCleanup`): na een rode vraag echt weg via `ProjectBackend.purgeAudio` (projectmap:
  `project_audio_delete`, alleen in Audio Files), ruwe opnames via `recordings_clear`; ruimt ook
  data van weggegooide sporen op en wist de undo-geschiedenis.
- **Knoppen boven de spoorkoppen** (2-12-2026, `hdTools` in de kop van de bovenste liniaal): "+ Track",
  "n hidden" (oogje, licht op in de toon-stand) en sinds 3-12-2026 Automation (`toggleAllAuto`, commando
  `showAutomation`: alle banen dicht, of bij elk zichtbaar spoor open). Een eigen balkje: `HEAD_ITEMS` (addTrack,
  showHidden, automation) staan in dezelfde `Layout.toolbar.hide`, dus per workspace (Voice-over zonder oogje en
  Automation); rechtsklik erop of Customize toolbar (rij "Above the track headers", `.tbc-hd`). In de toon-stand (H) heeft elke spoorkop een oogje
  (`Eye` in de naam, ook Click, Master en Always recording); geen melding meer rechtsboven. Verborgen
  sporen: tijdlijn gedimd, kop gestreept, oogje helder.
- **Menu's zonder rijen getallen** (Jasper, 2-12-2026): een waarde kiezen is één regel met de keuzes
  ernaast (`kind: "choice"` in `ContextMenu.tsx`, met `onToggle` is de naam aan/uit). Pre-roll en Count In
  gebruiken het. Nieuwe menu's met een reeks waarden ook zo.
- **Transport zonder eigen vak en geen plekweergave** (Jasper, 2-12-2026: "je kan gewoon zien waar je bent
  door naar de rulers te kijken"): de tellers (`mainRef`/`subRef`) staan niet meer in de balk.
- **Verbergen** (1-12-2026): `TrackSpec.hidden`, vaste sporen in `StudioState.hiddenLanes`
  (`__click`, `__master`), Capture via `captureSettings.visible`. Oogje per rij in de Tracks-lijst
  (`Eye`), rechtsklik in de kop, Shift+H; H (`showHidden`) toont ze even gedimd (`.ghost`,
  `revealHidden`, niet bewaard). `editRows` is wat het Edit-venster tekent. Hoogte slepen of
  Mod+pijl geldt voor alle geselecteerde sporen. Middelste muisknop slepen schuift het beeld.
- **Pre-alpha** staat alleen bij het versienummer onder Setup (`UpdateSettings`), niet overal
  (Jasper, 1-12-2026). Weg bij de eerste echte versie.
- **Geen statusbalk** (Jasper, 1-12-2026: "overbodige info en alleen maar afleidend"). Meldingen
  rechtsboven (`.toasts`): opslaan mislukt (blijft tot het weer lukt), `notice` (weg na 12 s of ×),
  ontbrekende audio met Locate en × (`missingDismissed`, weg tot je het project opnieuw opent).
  Projects toont het huidige project met zijn instellingen (`LastProject.info`) en een
  Discord-blok met de link naar de broncode (AGPL: die link moet zichtbaar blijven).
- **Eén afspeelknop** (Play wordt Stop). **Effectvensters** te verslepen
  (`useDragWindow`, plek per soort in `ohmydaw-window-pos`). **Motor voorverwarmen**
  na 15 s stilte (pointermove/keydown/focus).
- **Devlog** op `/devlog` (`src/content/devlog.ts`): zet elke nieuwe feature erbij,
  in het Engels, voor muzikanten geschreven.
  **Met beeld** (Jasper, 1-12-2026: zonder plaatjes "meer AI slop"): `media` per regel, plaatjes
  en korte stille video's (mp4, lus) in `public/devlog/`, gemaakt met
  `node scripts/devlog-media.mjs <naam>` (headless tegen :4027, het dev-knopje verborgen).
  Voeg bij een nieuwe feature een opname toe aan `SHOTS` in dat script.
- **Tempo bewerken** (`TempoField` in `EditWindow.tsx`): klik om te typen,
  slepen omhoog of omlaag (Shift fijn), pijltjes (Shift tien). Decimalen mogen.
- **Transportmenu's** (rechtermuisknop): Play kiest of stoppen teruggaat naar de
  cursor of blijft staan (`playFrom`) en of het beeld meeschuift (`follow`);
  Record heeft `autoArm`, aftellen en klik; Loop zet een deel of het hele stuk
  in een lus. Afspelen kan midden in een maat beginnen (`offset` in `playBars`).
- **Raster tot de rechterrand**: de tijdlijn tekent maten tot het eind van het
  venster (`shown`), na het eind van het stuk donkerder (`.songend`).
- **Akkoorden wissen**: rechtermuisknop op de Chords-ruler of het
  begeleidingsspoor (bewerken, wissen, kopiëren, plakken, akkoorden uit de
  toonsoort); dubbel rechts klikken (`onDouble` in `ContextMenu.tsx`) of Alt-klik
  wist meteen.
- **Tap tempo**: de TAP-knop is zelf het tikvlak (elke klik bij het indrukken is een tik), ook
  zijn toets; het tempo loopt live mee en wordt gezet na `TAP_RESET_MS` (2 s) zonder tik
  (`tapBpm`, in `verify:theory`).
- **Gereedschapsbalk naar je hand** (2-12-2026): `Layout.toolbar` (`place` top/bottom/left/right,
  `hide` uit `TOOL_ITEMS`). Rechtsklik op een lege plek (`emptyToolbarSpot`) of View: "Customize toolbar"
  (`ToolbarCustomizer.tsx`: los venster, te slepen aan de kop via `useDragWindow("toolbar")`, de balk op ware grootte als voorbeeld, klik zet aan/uit, vier schermpjes voor de plek; buiten de Edit/Mix-tak getekend); slepen aan een lege plek (`startToolbarDrag`, `.tbdrop` licht de
  rand op, Esc breekt af). Balk en werkgebied staan in `.work.tb-<plek>` (flex), links/rechts `.tools.vert`
  (76 px, drie groepen boven/midden/onder zoals liggend links/midden/rechts: transport in het midden). Het rasterblok heeft twee onderdelen die elk apart aan en uit gaan: `grid` en `editMode` (10-12-2026, `CZ_SUBS`). Blokken (`TOOL_BLOCKS`: views, grid, tempo, transport, lowLatency, countIn, preRoll, tuner, loudness) staan in drie zones
  (`Layout.toolbar.zones`, `cleanZones`); in EditWindow `toolBlocks` per blok, in het venster te slepen
  (streep waar hij landt, kopie volgt de muis). Een nieuw onderdeel: `TOOL_ITEMS`, `toolItems`, `tb("...")`,
  en een blok in `TOOL_BLOCKS`/`DEFAULT_ZONES` plus `toolBlocks` en `blocks` in ToolbarCustomizer.
  **Ronde 3** (3-12-2026). **Count In en Pre-roll** (sinds 0.206.0, Jasper: "je moet count in en pre roll ook beide
  tegelijk kunnen doen ... en ze ook individueel in je toolbar kunnen kiezen"): twee blokken `countIn` en `preRoll`
  (van 4-12 tot 0.206.0 één blok; `cleanZones` zet `preRoll` dan direct achter `countIn`, een verborgen `countIn` verbergt
  ook `preRoll`), twee commando's (`preRoll` zonder standaardtoets, macOS-menu Transport). Ze mogen samen aan: de motor
  telt eerst af en speelt dan vanaf de pre-roll (`runNative(begin - pre, ..., counting)`). Klik zet aan of uit,
  rechtsklik kiest de waarde (`countInMenu`, `preRollMenu`). Aan heeft een eigen kleur zoals Play en Record (`--c-count`
  lila, `--c-pre` turquoise, `--c-ll` blauw op `.tools`; nooit oranje): 1234 met zoveel cijfers in kleur als er maten
  aftellen (`.digits i.lit`), Pre-roll een streep met pijl terug en de seconden (uit: de laatst gekozen waarde, grijs).
  Low Latency aan is blauw, door de kaart geweigerd blauw met een gestippelde rand. Low Latency is een bliksem (`LowLatencyIcon`, `lowLatencyItems`; het oranje `LowLatencyTag`
  alleen nog als hij niet in de balk staat) en het stemapparaat (stemvork, `toggleStudioWindow("tuner")`, licht op via
  `useOpenWindow` uit StudioMenus; event `studio:toggle`). PRE en LL alleen met de motor. Voice-over zonder 1234 en
  stemapparaat. "Save current setup as workspace…" met één regel uitleg in het naamvenster (`wsSaveAsk`).
  Test: `.qa-out/site/toolbar3.mjs` (nagebootste app; het losse Mix-venster in een gewone browsercontext).
- **Gereedschapsbalk, één stijl** (2-12-2026): elk vak 28 px, zelfde donkere vulling, rand en
  ronding (`--tb-*` op `.tools`); delen in een vak gescheiden door een streepje (Edit|Mix,
  tempo|TAP, transport). Aan = lichter vlak (`--tb-on`), transport kleurt het icoon. Nieuwe
  knoppen in de balk volgen dit. **Zo min mogelijk uitlegtekst** (Jasper): iconen waar het kan.
- **Spoornamen**: dubbelklik in de sporenlijst, in de spoorkop of op het
  naambordje in de mixer.
- **Regions** (`src/lib/regions.ts`, `studio/RegionClip.tsx`): een stuk uit een
  take op een plek (`start` in maten, `offset` en `length` in seconden, fades,
  eigen gain), per spoor in `SongData.regions`. Oudere stukken zonder regions
  krijgen ze uit de keuze per maat (`regionsOf`). Smart Tool (`zoneAt`, in
  `verify:theory`): bovenhoeken fade, midden boven volume, bovenste helft tijd
  selecteren (de klik gaat door naar de tijdlijn), onderste helft verplaatsen,
  randen bijsnijden; de muis volgt de zone (`public/cursors/tools`). Alt is los
  van het raster. Drumblokken: `clipZoneAt` (naambalk en onder verplaatsen, boven
  selecteren, linkerrand begin, rechterrand lengte); takebanen: de comp-stift. Mod+E knipt op de cursor, Delete gooit de geselecteerde
  region weg. Wat eronder ligt wordt bijgesneden (`place`). Afspelen via
  `playRegions` in `comp.ts`. Het rekenwerk staat in `verify:theory`.
- **Regions rustig tekenen** (4-12-2026, app 0.87.0, stap 1 van `docs/regions-ux.md`, deel 1): in `RegionClip.tsx` met
  `regions.css`. Fadegrepen (`.fh`) alleen bij aanwijzen, op het eind van de fade, zelf te slepen. Tijdens bijsnijden het
  hele bestand gedimd achter de region (`.rgghost`, hooguit `GHOST_PX` per kant, golfvorm via `rangePeaks`). Tijdens slepen
  een snaplijn over de hele tijdlijn (`.rgsnap`) en een label (`.rgtag`: maat.tel, lengte in s, fade in ms), beide via een
  portal in `.studio` (`guideFor`). `regions.css` komt via de twee studio-layouts, niet via RegionClip (verify:theory
  laadt RegionClip). Test: `.qa-out/site/regions1.mjs` (`DEVLOG=1` maakt het devlog-beeld).
  **Deel 2** (app 0.90.0): `Region.color`, `mute`, `locked`; regels in het regionmenu uit `regionLook.tsx` (kleurvakjes,
  Mute/Lock, op alle gekozen regions van dat spoor). **Elk geluidspad gebruikt `heardRegions`** (zonder gedempte): motor
  (`nativeSpec`), export en stems (`bounce.ts`), afspelen in de browser; een nieuw pad ook. Tekenen in `drawRegion`
  (eigen kleur, `globalAlpha` .38, slotje `drawLock`). Vergrendeld: slepen doet niets (klik kiest wel), Delete en
  meeschuiven (`moveMulti`) slaan hem over. Vanaf 0.91.0 ook knippen (`split`), erbovenop leggen (`place`: dan liggen ze over elkaar), `clearRegionsIn`, `keepParts` en `editTargets` (PROCESS, kwantiseren, bounce). DAWproject: kleur als `color`, dempen als `enable="false"`, heen en terug; vergrendelen niet (notitie). Het proefproject van `verify:parity` heeft een gedempte region (`r2m`),
  `verify:theory` draait `scripts/verify-regionlook.ts`. Nog niet: sneltoetsen, MIDI- en drumblokken. Test: `.qa-out/site/regions2.mjs`.
  **Stap 2, fadevormen en crossfades** (app 0.92.0): `Region.fadeInShape`/`fadeOutShape` (`FadeShape` in `src/lib/fadeShape.ts`:
  `curve` met buiging -1 tot 1, `s`, `eqp` gelijk vermogen; zonder is recht). Een gebogen fade klinkt als `FADE_STEPS` (32)
  rechte stukjes door dezelfde punten in `scheduleRegion` (`fadeKnots`, `fadeEnv`) en de motor (`envelope_curved` in
  arrange.rs, test tegen de puntenlijst), dus export en app gelijk; recht blijft precies als vroeger en stuurt niets mee.
  Menu: rijen Fade in/Fade out (Lin Exp Log S), Crossfade (Equal power / Equal gain) en "Auto crossfade on overlap"
  (`fadeMenu.tsx`, teksten `src/i18n/fades.ts`), op alle gekozen regions van het spoor. Buigen: fadegreep omhoog/omlaag
  slepen of het wiel boven de bovenste helft van een fade (eigen wheel-listener in RegionClip). `crossfade(..., kind)`;
  Mod+F en de automatische gebruiken `StudioState.xfadeKind` (standaard gelijk vermogen, de laatst gekozen soort);
  `StudioState.autoXfade` laat verplaatsen/bijsnijden via `placeWithXfade` lopen (alleen naden die door die neerlegging
  ontstaan, niet over vergrendeld of gedempt). Fade slepen met meer regions gekozen: `fadeMulti`. Tekenen: `fadeLine`
  (canvas en SVG). Proefproject van `verify:parity` heeft een S-, gelijk-vermogen- en logaritmische fade. Testen:
  `cargo test -p ohmydaw-engine arrange::`, `verify:theory` (`scripts/verify-fades.ts`), `.qa-out/site/fades.mjs`.
  **Stap 3, clip gain** (app 0.94.0): `Region.gainLine` (`GainPoint` in `src/lib/clipGain.ts`: `at` in seconden van het bestand,
  `db` bovenop `gainDb`, recht in dB ertussen, vlak erbuiten), dus bijsnijden, verplaatsen en knippen laten hem op het geluid.
  Vóór de inserts: `scheduleRegion` (afspelen, export, stems) en de motor krijgen dezelfde knikpunten (`gainKnots`: een stuk
  met verschil in dB wordt LINE_STEPS rechte stukjes in versterking), `RegionSpec.gain_line`, `RegionPlan::with_line` en
  `envelope_knots` in arrange.rs (test `clip_gain_volgt_de_punten_van_de_browser`); zonder lijn stuurt nativeSpec niets mee.
  Bewerkstand `StudioState.gainEdit`, commando `clipGain` (OhMyDAW en Pro Tools Ctrl+Shift+-, TEMPLATE_REV 13, View in het
  macOS-menu, regionmenu "Clip gain line" en "Clear clip gain" in `fadeMenu.tsx`): klik op de lijn zet een punt, slepen
  verzet (Shift alleen hoogte), Alt-klik haalt weg. Tekenen: `gainLine.ts` (RegionClip svg `.gline`, punten `.gpt`;
  LaneCanvas). PROCESS neemt de lijn mee naar het nieuwe bestand (`lineFrom`, Reverse spiegelt). Proefproject van
  `verify:parity` heeft een region met lijn. Nog niet: golfvorm volgt de lijn, DAWproject, meer punten tegelijk.
  Testen: `verify:theory` (`scripts/verify-clipgain.ts`), `.qa-out/site/clipgain.mjs` (`DEVLOG=1`).
  **Stap 4, slip, nudge en Spot** (app 0.96.0): rekenwerk in `src/lib/nudge.ts` (in `verify:theory`, `scripts/verify-nudge.ts`).
  Slip: Alt+Mod slepen in een region (zone `slip`, `withStretch`) verandert alleen `offset` (`slipRegion`, binnen het bestand),
  het hele bestand gedimd erachter schuift mee, label in ms. Nudge: stap `StudioState.nudge` (ms, frame met de fps van de video
  of 30, of een deel van een maat; standaard 10 ms), commando's `nudgeLeft/Right` (stuk; niets gekozen: selectie of cursor),
  `nudgeContentLeft/Right` (slip), `nudgeStartLeft/Right`, `nudgeEndLeft/Right` (rand), ook voor drum- en MIDI-blokken
  (`nudgeClip*`, `contentShift`). Eén stuk gaat via `place`, meer stukken schuiven samen. Toetsen (TEMPLATE_REV 14): OhMyDAW
  Alt+pijl, Mod+Alt inhoud, Alt+Shift begin, Mod+Alt+Shift eind; Pro Tools Num-/Num+ en , . (Ctrl inhoud, Alt begin, Cmd
  eind); Logic Alt+pijl; Cubase Mod+pijl, Alt begin, Alt+Shift eind; REAPER Num4/Num6. Spot: `SpotPanel.tsx` (`spot.css`,
  teksten `src/i18n/spot.ts`) bovenin de inspector, rijen uit `spotRows` in EditWindow: Start, End, Length (s), Offset, Gain
  (region) of Start, End, Length in maten (blok); met meer stukken alleen Start (`moveMulti`). Typen: maat.tel.tick, 1:23.5,
  12.5 s, 250 ms, 12 f, timecode, en +/- vanaf wat er staat (`parsePos`, `parseLengthEnd`, `parseDur`); fout is rood. Elk
  veld een eigen undo-naam ("Spot start" ...), anders voegt Undo History ze samen. Commando `spot` (Mod+Alt+S) opent de
  inspector met de focus in Start; Edit-menu van macOS: Nudge left/right, Spot. Test: `.qa-out/site/spot.mjs` (`DEVLOG=1`).
  **Stap 5, bewerkstanden** (app 0.98.0): rekenwerk in `src/lib/editMode.ts` (`shiftAfter`, `closeGaps`, `mergeGaps`,
  `moveSnap`; in `verify:theory`, `scripts/verify-editmode.ts`), stand in `StudioState.editMode` (`shuffle`, `all`, `gridRel`).
  Shuffle (ripple): verplaatsen en bijsnijden van een region of blok schuift alles wat op of na zijn oude eind begint even ver
  mee (`shuffleRegion`, `shuffleClip`; bijsnijden aan het begin houdt het begin vast, zoals Pro Tools), weghalen en Delete met
  een tijdselectie schuiven de gaten dicht (`shuffleDelete`, `clearRange`; op alle sporen telt een gat op dezelfde plek één
  keer). Op dit spoor of op alle sporen met regions of blokken (`rippleIds`). Sinds 0.137.0 roepen `rippleShift` en
  `rippleClose` ook `rippleMarksShift`/`rippleMarksClose` (timeEdit.ts) aan: automation van de sporen, met alle sporen ook
  master-automation, tempo, notities, video en lus, delen en maatsoort alleen bij hele maten (test
  `.qa-out/site/shufflemarks.mjs`). Vergrendelde regions schuiven gewoon mee. Relatief raster: verplaatsen in hele rasterstappen vanaf
  waar het stuk lag (`gridRel` op RegionClip, MidiClipView, DrumClipView). Knop `.editmode` in het rasterblok van de balk
  (klik: menu Slip, Shuffle, Shuffle all tracks, Relative grid; rechtsklik wisselt Slip en Shuffle; licht op in Shuffle);
  het relatieve raster ook onderin het rastermenu. Commando's `editSlip`, `editShuffle`, `editRippleAll`, `gridRelative`
  (TEMPLATE_REV 15): OhMyDAW Mod+Alt+R en Mod+Alt+Shift+R, Pro Tools F1 Shuffle en F2 Slip, REAPER Alt+P en Alt+Shift+P;
  macOS-menu Edit met vinkjes. Undo-namen "Shuffle region/trim/clip/delete/clear". Test: `.qa-out/site/editmode.mjs`
  (`DEVLOG=1`) en `editmode-audio.mjs`. Slip slepen op drumblokken sinds 0.134.0: `slipPattern` in `src/lib/clipSlip.ts`
  (offset rond binnen de patroonlengte; `verify-clipslip.ts`), modus `slip` in DrumClip.tsx via `mouseHolds(e, "slip")`.
  Test: `.qa-out/site/drumslip.mjs`. Spot-weergave sinds 0.135.0: `src/lib/spotView.ts` (`formatAt`, `formatSpan`,
  `formatTime`, `formatTc`; `verify-spotview.ts` leest wat er staat terug met `parsePos`), knoppen `.spview` in
  SpotPanel, `StudioState.spotView`. Test: `.qa-out/site/spotview.mjs` (`DEVLOG=1`).
  **Stap 6, bewerkgroepen** (app 0.100.0): `TrackSpec.editTogether` op een groep (rechtsklik op de groepskop, "Edit
  together"). Rekenwerk in `src/lib/editGroups.ts` (`partnersOf`: stukken op de andere leden die in de tijd overlappen,
  `edgeFor`; in `verify:theory`, `scripts/verify-editgroups.ts`). Een klik op een region of blok van een lid kiest die
  partners mee in `multi` (`pickItem`, `editPartners`), dus verplaatsen, Delete en Mod+E (`splitAtCursor` knipt alles in
  `multi`) gaan op alle leden; bijsnijden van een stuk in `multi` zet dezelfde rand op de partners (`trimMulti`, undo
  "Trim"). Quantize nam groepsleden al mee (`quantizeTargets`). Fades sinds 0.128.0: `fadeMulti(src, mode, srcKey)`
  neemt `editPartners` mee, ook zonder klik, fasevast in seconden via `fadeFor` (editGroups.ts); test
  `.qa-out/site/groupfades.mjs`. Test:
  `.qa-out/site/editgroups.mjs` (`DEVLOG=1`).
  **Stap 7, samenvoegen en bijsnijden** (app 0.104.0): rekenwerk in `src/lib/joinTrim.ts` (in `verify:theory`,
  `scripts/verify-jointrim.ts`). Commando `joinRegions` (OhMyDAW, Logic, Ableton Mod+J; Pro Tools Mod+H): per spoor de
  gekozen regions als één region als ze naadloos aansluiten (`healRegions`: zelfde take, aansluitend in tijd en bestand,
  geen fade ertussen, zelfde volume, toon en elastic; undo "Heal"), anders consolideren via de motor
  (`consolidateRegions` in offline.ts: droog, zonder inserts, fades en volume erin, nieuwe take "(consolidated)"); gekozen
  MIDI-blokken als één blok (`joinMidiClips`, alleen wat in elk venster klonk). `trimToSelection` (OhMyDAW Alt+T, Pro Tools
  Mod+T): regions en blokken op de sporen van de selectie tot de selectie (`trimRegionTo`, `trimClipTo`).
  `trimStartToCursor`/`trimEndToCursor` (Alt+[ en Alt+], Logic ook, Pro Tools A en S): de gekozen stukken, of zonder keuze
  het stuk onder de cursor op het gekozen spoor. `nextTransient`/`prevTransient` (OhMyDAW . en , ; Pro Tools Tab en
  Alt+Tab; REAPER Tab en Shift+Tab): de cursor naar de volgende aanslag op het gekozen spoor (transiënten uit de motor,
  plus het begin van MIDI-noten). TEMPLATE_REV 18, macOS-menu Edit, Join en Trim to selection ook in het regionmenu.
  Keuze: geen snappen op nuldoorgang, want elke region heeft al randen van 4 ms (een knip klikt niet). Stilte strippen
  zat al in PROCESS. Test: `.qa-out/site/regions7.mjs` (`DEVLOG=1`; consolideren zonder motor geeft de melding).
  **Stap 8, tijd invoegen en weghalen** (app 0.108.0): rekenwerk in `src/lib/timeEdit.ts` (`insertTime`/`removeTime` op een
  draft, in `verify:theory` met `scripts/verify-timeedit.ts`, ook 300 willekeurige tempokaarten en automation-lijnen). Altijd
  hele maten (`wholeBars`: delen, akkoorden en maatsoorten liggen in hele maten). Mee schuiven: regions (ook in de andere
  comps en op weggehaalde sporen; wat over de plek hangt wordt geknipt, vergrendeld en het geluid van de video niet), MIDI-
  en drumblokken, automation (de waarde op de plek blijft in de nieuwe maten; weghalen zet zo nodig een sprong), tempo
  (een ramp over de plek blijft dezelfde; weghalen met een sprong laat een ramp `RAMP_GAP` eerder ophouden; vanaf maat 0
  wordt `bpm` het tempo van na het gat), maatsoort, delen (nieuwe maten achteraan het deel ervoor, lege delen verdwijnen),
  notities met `attrs.at`, video (`start` in seconden via de kaart), de oude `loop`; in EditWindow (`timeEdit`) ook lus,
  selectie en cursor. Regel: inhoud op de plek schuift mee, een marker op maat 0 niet. Eén undo ("Insert time" / "Remove
  time"). Commando's `insertTime` (met selectie: die maten; zonder: `askText` met het aantal op de cursor) en `removeTime`
  (alleen met selectie): OhMyDAW en Ableton Mod+I en Mod+Shift+Backspace, Pro Tools en Cubase Mod+Shift+E en
  Mod+Shift+Backspace, Logic Ctrl+Cmd+Z en Ctrl+Cmd+X, REAPER Mod+Alt+Shift+I en Mod+Delete (TEMPLATE_REV 19).
  `templateBindings` laat buiten de Mac een Cmd+Ctrl-toets vallen als hij als Mod op een toets van een ander commando
  komt (Logic op Undo). macOS-menu Edit en het regionmenu. Test: `.qa-out/site/timeedit.mjs` (`DEVLOG=1`).
  **Stap 9** in deze volgorde (uitleg in `docs/regions-ux.md`): transpose, razor, muis per handeling, scrubben, effecten
  per region. **9a, transpose per stuk** (app 0.110.0): `src/lib/transpose.ts` (`transposeNotes`, `transposeClip`; in
  `verify:theory` met `scripts/verify-transpose.ts`). Rij Pitch in Spot (`parseSemitones`, undo "Spot transpose").
  `transposeBy` in EditWindow: gekozen regions krijgen `setPitch`, gekozen MIDI-blokken (niet op een drumkit) schuiven
  hun noten en lusrondes. Commando's `transposeUp`/`transposeDown`/`transposeOctUp`/`transposeOctDown`: OhMyDAW en Logic
  Alt+Up/Down (Shift een octaaf), REAPER Num9/Num3 (Mod een octaaf), TEMPLATE_REV 20; macOS-menu Edit.
  Test: `.qa-out/site/transpose.mjs` (`DEVLOG=1`).
  **9b, razor-gebieden** (app 0.112.0): `src/lib/razor.ts` (`RazorArea` {track, from, to} in maten; `razorClear`,
  `razorSplit`, `razorCopy`/`razorPaste` met rijen vanaf het bovenste spoor, `razorDuplicate`; in `verify:theory` met
  `scripts/verify-razor.ts`). `RazorLayer.tsx` vangt Alt+Shift slepen in `.lane.trk > .tl` op (capture op window, Mod erbij
  voegt toe, snapt op het raster) en tekent `.razor`-vlakken in de banen zelf (`razor.css`); een klik in een `.tl` of Esc
  wist ze. In EditWindow `razor` (niet bewaard) en `razorAct`: `clear`, `split`, `copy`, `paste`, `duplicate` gaan eerst
  naar de gebieden (copy van akkoorden wist het razor-klembord). `update` rekent pas in setData: nieuwe gebieden vooraf
  uitrekenen. Sinds 0.127.0: verslepen (`razorMove`, `onMove` in RazorLayer; een gewone sleep binnen een gebied, met
  razorAdd-toetsen een kopie; voorbeeld schuift alleen de vlakken) en automation-banen als rij `auto:<spoor>` met `key`
  (`razorKey` = `autoKeyOf`, `.lane.autolane[data-auto]`; `clearPoints`, `cropPoints`, `pastePoints`). Test:
  `.qa-out/site/razor.mjs` (`DEVLOG=1`).
  **9c, muis per handeling** (app 0.116.0): `src/lib/mouseMods.ts` (`MOUSE_ACTIONS` free, slip, stretch, razor,
  razorAdd; combinaties als "Alt+Mod" met Mod = Cmd op de Mac, Ctrl elders; `holds` = minstens die toetsen;
  `MOUSE_TEMPLATES` per DAW; per computer in `ohmydaw-mouse`; `mouseHolds(e, actie)` overal waar een sleep naar
  toetsen kijkt: `withStretch` in RegionClip, raster in RegionClip, DrumClip en de tijdlijn/lus/drop in EditWindow,
  RazorLayer). Een nieuwe sleep met een modifier: een actie in `MOUSE_ACTIONS` en `mouseHolds`, geen kale `e.altKey`.
  Sectie Mouse onderaan het sneltoetsenvenster (`MouseMappings.tsx`). In `verify:theory` met
  `scripts/verify-mousemods.ts`. Test: `.qa-out/site/mousemods.mjs` (`DEVLOG=1`).
  **9d, scrubben** (app 0.118.0): `src/lib/scrub.ts` (`snippetSeconds`, `shouldPlay`, `snippetFrames`; in `verify:theory`
  met `scripts/verify-scrub.ts`), `ScrubLayer.tsx` (capture op window, actie `scrub` in mouseMods, standaard
  Mod+Shift sinds 0.127.0, eerder Alt+Mod+Shift en dat was razor plus "erbij"; `pickAction`: bij meer passende acties
  wint die met de meeste toetsen, bij gelijk de eerste; `clashes` kent ook razor plus razorAdd tegen scrub). In
  EditWindow `scrubStart` (motor, tempo, klik uit, arrangement), `scrubAt` (`engine.playRange` met eind, playhead op de
  muis), `scrubEnd` (stop). Alleen in de app en in stilstand. Leeskop sinds 0.131.0: `engine/src/scrub.rs` (`ScrubBuf`,
  `ScrubHead::render` met veer `CATCH_UP`, `MAX_RATE` 4, stil bij stilstand; tests `scrub::`), in `Shared` `scrub`
  (ArcSwap), `scrub_target` (f64-bits), `scrub_active`, `scrub_run`; de leeskop leeft in de uitgangs-callback.
  Commando's `engine_scrub_prepare` (BounceJob van `scrubSpan`, 6 s voor en na) en `engine_scrub(frame, active)`;
  `scrubWindow`/`scrubNeedsMore` in EditWindow en scrub.ts. Zonder die commando's (oude app) de stukjes. Test met
  nagebootste motor: `.qa-out/site/scrub.mjs` (`OLD=1` voor de oude weg).
  **9e, effecten per region** (app 0.123.0): `Region.fx` = `{ chain, take?, key? }` (`src/lib/regionFx.ts`: `regionFxKey`
  is een hash van bestand plus de klinkende keten zonder id's, `needsRender`, `heardTake`; in `verify:theory` met
  `scripts/verify-regionfx.ts`). `heardRegions` (regions.ts) zet bij een geldige sleutel `takeId` op de gerekende take, dus
  motor, export, afspelen en freeze krijgen hem vanzelf; waveform en Clips tonen het origineel. `renderRegionFx` in
  offline.ts: hele bestand door de keten via `renderTrack` (los spoor `__rfx`, tempo 120, tap na de inserts), take op
  spoor `REGION_FX_TRACK` (`__regionfx`, niet in Clips, opruimen laat gebruikte staan). In EditWindow `editRegionFx`
  (undo-stap) plant na 500 ms `renderRegionFxFor`, dat de take zet zonder undo-stap (alleen als de keten intussen gelijk
  bleef); een effect zonder deps plant wat nog gerekend moet (na undo of openen), mislukte sleutels niet opnieuw.
  Regionmenu REGION FX (`regionFxItems`), venster `openRegionFx` (FxWindow). Naam op de region krijgt "FX". Test met
  nagebootste motor: `.qa-out/site/regionfx.mjs` (`DEVLOG=1`).
- **Punch in/out** (4-12-2026, app 0.182.0, alles in `docs/punch.md`; lijst uit `docs/gaten.md` stap 1): alleen met de motor.
  Punch-balk onderin de bovenste liniaal (`PunchBar.tsx`, `.punchbar`; slepen, klik auto punch aan/uit, rechtsklik menu).
  Rekenwerk `src/lib/punch.ts`: `punchRun` (begin met pre-roll, stop na post-roll `StudioState.postRollSec`), `punchSegment`
  (monster-exact: region op het bereik binnen de hele opname, offset en lengte exact via `placeFresh(..., exact)`, niet via
  de afgeronde `offsetMs`), `quickPairs`. Auto punch: scherpe sporen spelen in het bereik niet mee (`clearRegionsIn` in de
  spec). Quick punch: opname loopt vanaf Play, opnemen aan/uit zet punten, 2 s handles. Commando's `autoPunch`,
  `quickPunch`, `punchFromSel` (TEMPLATE_REV 24), opnamemenu en Edit-menu van macOS. Test: `scripts/verify-punch.ts`,
  `.qa-out/site/punch.mjs` (`DEVLOG=1`).
- **Markers** (4-12-2026, app 0.183.0, alles in `docs/markers.md`; lijst uit `docs/gaten.md` stap 2): `SongData.markers`
  (`id`, vast `num`, `at` in maten, `name`, `color`), los van de delen. Rekenwerk `src/lib/markers.ts` (`addMarker` met het
  eerste vrije nummer, `markerByNum`, `nextMarker`/`prevMarker`, `renumber` ruilt, `cleanMarkers`); `timeEdit.ts` en Shuffle
  schuiven ze mee, de arranger neemt ze mee in een deel (`TimeSlice.markers`). Liniaal Markers toont nu markers, niet meer de
  delen (`MarkerRuler.tsx`, `markers.css`, `.tl.mkrlane`): klik gaat erheen, slepen, dubbelklik hernoemt of maakt er een.
  Lijst `MarkerList.tsx`. Commando's `addMarker`, `nextMarker`, `prevMarker`, `markerList`, `goToMarker1..9` in alle sets
  (TEMPLATE_REV 25). Remote toont de markers (zonder: de delen). DAWproject: `comment="marker n"`; markers van een ander
  programma worden markers, geen delen meer. Test: `scripts/verify-markers.ts`, `.qa-out/site/markers.mjs` (`DEVLOG=1`).
- **Arranger-spoor** (4-12-2026, app 0.139.0, alles in `docs/arranger.md`; zoals Studio One en Logic): liniaal Arranger
  (`StudioState.rulers.arranger`, rechtsklik op een liniaal), `ArrangerRuler.tsx` (klasse van de baan `arrlane`, niet
  `arranger`: die is van het vlak erin). Een deel slepen verhuist het met alles erin, Cmd/Ctrl kopieert, menu: Split here,
  Rename, Duplicate, Delete section (Delete-toets op een gekozen blok ook), dubbelklik hernoemt. Rekenwerk
  `src/lib/arranger.ts` (`sliceOf`, `pasteSlice`, `moveSection`, `deleteSection`, `splitSection`; `insertTime` met
  `{ bars: false }` maakt lege tijd zonder maten in een deel), in `verify:theory` met `scripts/verify-arranger.ts`.
  In EditWindow `arrangerMove`/`arrangerDelete`/`arrangerRename`, eerst `withRegionLists`. Test: `.qa-out/site/arranger.mjs`.
- **Scratch Pads** (4-12-2026, app 0.141.0, alles in `docs/scratchpads.md`; zoals Studio One): een pad is eigen inhoud
  (regions, MIDI- en drumblokken, delen) op dezelfde sporen. Wat getoond wordt staat in de gewone velden; de rest in
  `SongData.pads` (de song als `song` zolang een pad open is), `padActive`, `padName`, `padOrder`. `switchPad` ruilt die
  vier velden om (undo-stap), dus motor, export en opslaan werken ongewijzigd; elk spoor krijgt een lijst regions (anders
  valt een oud project terug op zijn comp). `src/lib/scratchPads.ts` (`createPad`, `copyToPad`, `duplicatePad`,
  `deletePad`, `renamePad`, `padList`; `verify-scratchpads.ts`). `PadTabs.tsx` bovenin `.rulers`, alleen met pads;
  "Copy to ..." in region- en MIDI-blokmenu (`padCopyItems`), commando `newScratchPad`. Test: `.qa-out/site/scratchpads.mjs`.
- **Crossfades en volume per region**: Mod+F (of het regionmenu) legt een
  crossfade met de region ervoor (`crossfade` in `regions.ts`: de linker loopt
  door, de rechter begint eerder, met fades over het gedeelde stuk). De witte
  lijn in een region is zijn volume; slepen, Shift voor fijn. Fades en volume
  vastleggen vervangt de region, verplaatsen en bijsnijden gebruikt `place`.
- **DAWproject** (3-12-2026, alles in `docs/dawproject.md`): `.dawproject` (Bitwig, MIT, schema 1.0; Cubase en Studio
  One) heen en terug. Rekenwerk zonder React in `src/lib/dawproject.ts` (eigen XML-lezer, `writeDawproject`,
  `readDawproject`, vstpreset van en naar OMV3), bestanden in `dawprojectIO.ts`, knop/slepen/menu/samenvatting in
  `DawprojectImport.tsx`. Export: titelmenu > Export as DAWproject… of macOS File (`file:dawproject`), map kiezen.
  Import: Projects > Import…, slepen, of File > Import DAWproject… (`file:importDaw`, Rust `dawproject_open`): nieuw
  project in een projectmap, geluid naar `Audio Files` (flac/mp3/aiff wordt wav). Eigen effecten gaan als generiek
  apparaat of `Device` met notitie, plus de hele insert als json in `State` (bij ons exact terug). Een nieuw veld in
  SongData dat meekan: in beide richtingen en in de rondgang. Testen: `verify:theory` (`scripts/verify-dawproject.ts`,
  rondgang en een handgemaakt bestand zoals Bitwigs voorbeelden), `.qa-out/site/dawproject.mjs`.
- **Exporteren** (3-12-2026, app 0.66.0, alles in `docs/export.md`; Jasper: "export scherm moet echt flink beter",
  selectie, multitracks voor de mixer, voor mastering, final master). Menu Export of Mod+Alt+B, in Edit en Mix.
  **Venster ronde 2** (5-12-2026, app 0.222.0, Jasper: bereik als beeld, afspelen, naam met voorbeeld, map duidelijk,
  presets): bovenin een overzicht van het stuk (`ExportOverview.tsx`, data `exportOverviewData.ts` via useMemo, stijl
  `export.css`): slepen in de sporen maakt een gebied, randen rekken, de balk bovenin verschuift (`dragEdge`, raster, Alt
  vrij; de studio krijgt het pas bij loslaten), naklank gearceerd, delen klikbaar. Spatie/▶ speelt het gebied
  (`exportPlay`, `run(false, undefined, over)`), lus per computer. `ExportSettings.syncSel` (standaard aan): slepen zet de
  tijdselectie van het project, anders bereik `custom`. "Saves as" met de echte namen (`previewFiles`, zelfde volgorde als
  runExport), map als kruimel met Open (`ProjectBackend.dir`), "Open folder when done". Presets (`exportPresets.ts`:
  ingebouwd en eigen, `PresetSync.exports`, `ohmydaw-export-presets`, `users.prefs.presets`). Enter exporteert (niet in een
  getalveld), Esc sluit. Test `tests/e2e/export.mjs`. Daarvoor:
  `ExportWindow.tsx` (stijl `.x*`, teksten `src/i18n/export.ts`): vier doelen bovenaan (Mix, Stems, Premaster, Master),
  daaronder Range (Song, Selection, Loop, Markers = delen), Tail (uit, 2, 5, Auto tot stil), stilte ervoor/erna, Format
  (WAV 16/24/32f, AIFF, FLAC, MP3; samplerate; mono; dither), per doel zijn eigen rij, naam-sjabloon met `{project}`
  `{track}` `{n}` `{date}` `{time}` `{version}`, map (Bounces, gekozen map via `export_pick_folder`/`export_write`,
  Downloads). Regels zonder React in `src/lib/exportPlan.ts` (`cleanExport` zet de vorm van voor 0.66 om, `resolveRange`,
  `fileName`, `effective`); elk doel onthoudt zijn instellingen in `SongData.studio.export`; een workspace met luidheid
  (Voice-over) kiest Master op dat doel. Uitvoeren: `src/lib/exportJob.ts` (in de app altijd via de motor:
  `renderViaEngine`, anders `renderChannels` in bounce.ts; stems droog = `drySong`, nat = `noMaster`, premaster =
  `bypassLimiters`), dan `audioOut.ts`: eigen sinc-resampler `resampleTo`, `fitLength`, mono, normaliseren of
  `applyLoudness`, stilte, coderen (WAV, AIFF, eigen FLAC, MP3 via lamejs LGPL; geen AAC, uitleg in de docs). Voortgang
  en Annuleren tussen de stappen. Testen: `verify:theory` draait `scripts/verify-export.ts` (elk formaat door ffmpeg,
  FLAC/AIFF/WAV monster voor monster gelijk), `cargo test -p ohmydaw-project export_`, `.qa-out/site/export.mjs`.
- **Freeze, bounce in place, audio bewerken** (3-12-2026, app 0.56.0, alles in `docs/offline.md`). Alles via de motor:
  `engine/src/edit.rs` (bewerkingen, stilte zoeken, tap, float-wav) en `BounceJob::run_tap` (de `Mixdown` vangt een spoor
  op in `route()`: na inserts en instrument, vóór fader, pan en sends). Commando's `engine_render_take`, `engine_edit_take`,
  `engine_take_sound_parts`; antwoord: 8 bytes (monsters, kanalen) plus wav, of met `dir` het pad in `Audio Files`
  (`ProjectBackend.engineTake`). Scherm: `src/lib/offline.ts`, teksten `src/i18n/offline.ts`. **Freeze**: `TrackSpec.freeze`
  (`takeId`, `key`, `seconds`); `buildSpec` speelt dan één ruwe region vanaf 0 zonder keten, fader/pan/sends/lijnen live;
  geldig zolang `freezeKey` klopt (zonder plug-in-toestand), anders live en een gestreepte sneeuwvlok (`FrozenMark`).
  Inserts van een bevroren spoor openen het menu met Unfreeze (`insertProps`, ook in het losse Mix-venster). Freeze-takes:
  `trackId` `__freeze`, niet in Clips, opruimen laat ze staan zolang een spoor ernaar wijst; Unfreeze zet ze in
  `removedTakes`. **Bounce in place**: nieuw spoor eronder (fader, pan, sends, groep mee), heel spoor dempt het origineel,
  gekozen regions gaan eraf. **PROCESS** in het regionmenu: Normalize, Gain, Reverse, Fade in/out (in het bestand), Strip
  silence (`keepParts` in regions.ts), op de gekozen regions en met een tijdselectie alleen het stuk erin (`editTargets`,
  knip en uitkomst één undo). Commando's `freezeTrack`, `bounceInPlace`. Testen: `cargo test -p ohmydaw-engine edit::`,
  `verify:parity` draait bij elke variant `--example freeze` (bevroren tegen live, bit voor bit gelijk), `verify:native`,
  `verify:theory`, `.qa-out/site/offline.mjs`.
- **Videospoor** (3-12-2026, app 0.58.0, alles in `docs/video.md`; voor VO, ADR en filmmuziek): één video per project
  (`SongData.video`, `VideoRef` in `src/lib/video.ts`), importeren via + New track, commando `importVideo` of slepen.
  Bestand in de projectmap `Video/` (crate `ohmydaw-project` staat die map toe) of de browseropslag (`video:<id>`).
  Framerate, maat en tmcd-timecode uit het bestand (`src/lib/mp4info.ts`); geluid als wav-take op een eigen spoor
  "<naam> (audio)" (los te dempen, M ook op het videospoor). `VideoRef.start` in seconden; slepen in de onderste helft
  verschuift per beeld, het geluid mee (`moveVideo`). Baan `VideoLane.tsx` (`__video`, miniaturen via `Thumbs`, sticky
  canvas). Beeld: `VideoView` in `VideoWindow.tsx`, een stil `<video>` dat elk beeld `videoClockNow` leest (gezet in
  `showPos`): stilstand het beeld op de cursor, afspelen bijsturen met de snelheid, sprong vanaf drie beelden met de
  gemeten zoektijd vooruit. Zwevend (`VideoFloat`) of zijpaneel (tab VIDEO), `StudioState.videoWin`; `WorkspaceStudio.video`
  (Voice-over: zijpaneel, 440 px). Timecode uu:mm:ss:ff (DF met `;`). Piepjes voor opnemen (`StudioState.beeps`,
  Record-menu): spoor `__beeps` in de spec van de motor (`addBeeps`), pre-roll minstens 3 s. Export: alleen geluid, of beeld plus mix als .mov (Video-export).
  Testen: `verify:theory` (`scripts/verify-video.ts`), `.qa-out/site/video.mjs` (Chrome vanwege H.264).
  **Timecode en framerate** (10-12-2026, docs/video.md; Jasper: "fps kunnen instellen enzo zoals je bij pro video software
  kan"): `SongData.timecode` (`src/lib/timecode.ts`: framerate, drop frame, starttimecode, `offsetMs`), venster Video settings
  (`VideoSettings.tsx`, commando `videoSettings`), liniaal Timecode (`TcRuler.tsx`, `rulers.tc`), raster Frames
  (`FRAME_GRID`; **snappen altijd met `gridSnap`, niet `grid`**: negatief is op beelden in `TimeMap.snap`), `framePrev`/
  `frameNext`/`goToTimecode` (TEMPLATE_REV 36), op het beeld `StudioState.videoLook` (timecode, safe areas, masker,
  streamers naar opnamepunt en markers, volledig scherm). Test `tests/e2e/videotc.mjs` met `tests/e2e/fixtures/tc25.mp4`.
- **MIDI en instrumenten** (3-12-2026, app 0.39.0; plan in `docs/midi.md`). **Eén soort spoor, zoals REAPER** (Jasper:
  "wat voor soort track het is wordt bepaald door wat jij als gebruiker ermee doet"): geen MIDI-spoorsoort. Een gewoon
  spoor kan regions én MIDI-blokken hebben (`SongData.midiClips[spoor]`, `start`/`bars`/`offset` in maten zoals
  drumblokken, noten in tellen, `src/lib/midi.ts`, in `verify:theory`) en een `TrackSpec.instrument` vooraan in de keten.
  `instrumentOf(tr, d)`: het gekozen instrument, of het eigen instrument als er MIDI-blokken zijn, anders null (dan een
  audiospoor). `kind: "midi"` uit 0.39.0 wordt bij openen een gewoon spoor (`adoptMidiKind`). Dubbelklik op een lege
  plek van een gewoon spoor maakt een MIDI-blok; een instrument kiezen kan in de kop (`instrumentButton`, gestreept zolang
  het vanzelf het eigen instrument is) en bovenaan het insert-menu. Met instrument toont de kop instrument en piano-rollknop
  in plaats van ingang en opnameknoppen. Knippen, dupliceren, wissen en verplaatsen delen de code van drumblokken
  (`ClipBase`, `clipsIn`/`putClips`/`isClipTrack`/`hasRegions` in EditWindow). Blok: `MidiClip.tsx` (DOM, nog niet in
  LaneCanvas). Piano roll: `PianoRoll.tsx` (onderin of los, `StudioState.midiFloat`), klik zet, slepen, rechterrand,
  rechtsklik wist, Ctrl-slepen selecteert, velocitybaan, raster 1/4 tot 1/32, Q. **Geluid alleen in de motor**:
  `engine/src/synth.rs` (FM, stateloos: een noot is een zuivere functie van de tijd), presets keys/bass/pluck/pad/lead;
  `notes` en `instrument` in de spec van een gewoon spoor, naast zijn regions. Export met MIDI via de motor (`usesMidi`).
  `verify:parity` variant "midi" vergelijkt met een losse rekensom in `scripts/parity.mjs` (verander je een preset, dan
  ook daar). Test: `.qa-out/site/midi.mjs`.
  **Instrument-plug-ins** (stap 3, 3-12-2026): `instrument: { type: "plugin" }` wordt in de motor het eerste vak van de keten
  (id `inst:<spoor>`, `Arrangement::build_fx`), dus bundels, PDC, export en vensters gaan zoals bij effecten. Noten als
  events: `engine/src/instrument.rs` (`InstPlan`, per buffer vlak voor de keten, alles uit plus wat klinkt bij `from == entry`)
  via het gedeelde geheugen (`shm.rs` VERSION 4, `NoteEvent`, `event_count`/`event`/`event_base`, `Bridge::set_events`);
  hosts: CLAP NoteOn/NoteOff in `ev_in`, VST3 eigen `IEventList` (event-bus aan), AU `MusicDeviceMIDIEvent` en `aumu` in de scan.
  "Alles uit" wordt per host een note-off per klinkende toets (`Held`). Scherm: `pluginInserts` neemt het instrument mee
  (toestand in `instrument.state`), klik op de instrumentknop opent het venster. Proef: `cargo run --release -p
  ohmydaw-engine --example instrument [-- <naam>]` (Surge XT als CLAP/VST3; AU met `-- dls`, Surge-AU staat niet in de
  registry van de Mini), headless `.qa-out/site/instplug.mjs`.
- **MIDI-invoer en opnemen** (3-12-2026, app 0.47.0, stap 4 en 5 van `docs/midi.md`): `engine/src/midiin.rs`. midir opent
  elke MIDI-ingang; een instrumentspoor dat scherp staat of meeluistert (● en I staan nu ook op instrumentsporen) speelt
  live, ook bij stilstand (`engine_midi_targets`, ingang per spoor `TrackSpec.midiIn` via rechtsklik op ● of I; Setup >
  Audio toont de ingangen). Eigen instrument: in de uitgang zelf, één buffer vertraging, zonder inserts. Plug-in: via de
  rekenthread (`Mixdown::live` tijdens afspelen, `Player::render_live` bij stilstand). Sustain wordt langere noten.
  Alle CC's, pitch bend, aftertouch per kanaal en programmawissel gaan live naar een instrument-plug-in (`MsgKind::Ctl`,
  `shm::NoteEvent::Ctl`) en via de doorvoer naar een extern instrument (`thru_bytes`),
  tenzij ze aan een knop hangen (app 0.122.0). **Opnemen** (app 0.124.0): ze gaan ook de opname in (`RecMsg.ctl`,
  `assemble_ccs`, `MidiTake.ccs`) en worden banen in het blok (`recordedWithCc`, `recordedCcs` in midiRecord.ts; sustain
  niet, dat zijn al langere noten). Merge: de opgenomen baan vervangt die van het blok over de lengte van de opname
  (`mergeLanes`). Takes per ronde: `MidiClip.lapCc` naast `laps`, `pickLap` wisselt ze mee, alle samen voegt ze samen.
  Ook Capture MIDI. Test: `verify-midirecord.ts`, `.qa-out/site/midiin.mjs`.
  Opnemen (`engine_midi_record`/`engine_midi_take`) zet noten op de plek die je hoorde; `recordedClip` maakt één blok
  (lus: alle rondes samen). `.mid` slepen of importeren (`readSmf`) en "Export as .mid" op een blok (`writeSmf`,
  `src/lib/smf.ts`). Teksten in `src/i18n/midiIn.ts`. Testen: `--example midi_live [-- plugin]` (virtuele poort),
  `.qa-out/site/midiin.mjs`, `.qa-out/site/smf.mjs`.
- **MIDI learn, bedieningspanelen, MIDI naar buiten** (3-12-2026, app 0.70.0, alles in `docs/midi.md` onder
  "Bediening"; Jasper: "net als dat je elke knop aan een key kan mappen dit ook voor midi learn"). Motor
  `engine/src/midictl.rs`: elk bericht gaat door `Ctl::feed` (callback van midir, nooit de audiothread) naar een rij
  voor het scherm (`engine_midi_poll`), inslikken wat aan een knop hangt (`engine_midi_control`), klok/MTC/MMC als
  ingang, uitgangen met hot-plug (`engine_midi_outputs`/`engine_midi_send`), thread `ohmydaw-midi-out` voor klok, MTC
  en een **extern instrument** (`{ type: "external", port, channel }`) op wat je hoort (`Shared.wall`). Scherm:
  `midiLearn.ts` (CC, CC14, NRPN, pitch bend, noten; relatief raden; pickup), `midiParams.ts`, `midiMap.ts` (sets in
  `ohmydaw-midimap`, per ingangsnaam, templates), `surface.ts` (MCU en HUI), `controlHost.ts` (EditWindow meldt zich:
  `setControlHost`, handelingen via `remoteAct`), `MidiControl.tsx` (runtime in `HotkeysProvider`), `MidiDevices.tsx`
  (Setup > Audio, lampjes, rol per ingang, klok/MTC per uitgang). Leren: Keys, dan MIDI in de balk; een knop met een
  waarde draagt `data-midi={autoId}` (label) en wordt gekozen via `setTouchProbe` in autoLive. Doelen zonder spoor-id
  (`scope` pos/sel/master/song). Een parameter zetten gaat via touchStart/Move/End: automation schrijft mee. Nieuwe knop
  met een waarde: `useAutoValue` plus `data-midi`; dan kan hij ook MIDI. Testen: `cargo test -p ohmydaw-engine midictl`,
  `--example midi_control` (virtuele poorten), `verify:theory` (`scripts/verify-midilearn.ts`), `.qa-out/site/midilearn.mjs`.
- **Sends en aux-sporen** (3-12-2026, app 0.42.0, plan en keuzes in `docs/sends.md`): `TrackSpec.sends` (`id`, `to`,
  `db`, `pan`, `pre`, `off`), regels in `src/lib/sends.ts` (in `verify:theory`): `routedSends`/`liveSends` (kringen en
  verdwenen doelen tellen niet, uitgezet telt wel voor kringen), `canSend`, `routeOrder` (lagen), `audibleOf` (solo
  stroomafwaarts: een gesoloed spoor laat zijn groep en send-doelen klinken; vervangt de oude `audible` in EditWindow),
  `isAux` (geen soort: een audiospoor zonder eigen geluid dat sends ontvangt; kop en strook tonen AUX, geen opnameknoppen),
  `withNewAux` ("New aux with Reverb/Delay", effect op 100% nat met de nieuwe `dry`-schuif 0). Signaalweg: inserts, Ø,
  [pre], fader en volumelijn, [post], pan. Mixer: `ch.pre` (fase en `on`) en `setSends`; export: `strip()` in bounce.ts
  (eerst alle kanalen, dan verbinden; stem van een aux is wat erin gestuurd wordt); motor: `SendSpec`, `Routing`, elk spoor
  dat iets ontvangt is een bus (`bus_slot`), bussen per laag na de bronnen (`bus_order`), `route()` doet sends en uitgang,
  PDC over sends met vertraaglijnen (`Ring`, 32 x 16384 monsters). Automation `send:<id>` (dB, faderschaal). UI: `SendSlot`
  in MixWindow, menu's in `sendMenu.ts` (gedeeld met RemoteMix, actie `send`), teksten `src/i18n/sends.ts`. Testen:
  `verify:parity` variant `sends` (-101 dB), motortests `sends_naar_een_aux`, `de_graaf_...`, `.qa-out/site/sends.mjs`.
  Nog niet: send op de ingang bij meeluisteren.
- **Cue-mixen** (4-12-2026, app 0.187.0, alles in `docs/cue.md`; koptelefoonmix op een eigen uitgangspaar): `TrackSpec.output`
  (eerste kanaal vanaf nul, 2 = Out 3-4; vak `.slot.outsel` in de strook, rechtsklik kop OUTPUT; niet voor groepsleden)
  en sends met `to: "out:<kanaal>"` (sendmenu, nieuw pre fader). `src/lib/cue.ts` (`outputPairs`, `trackCue`,
  `cueSends`, `monitorCues`), hooguit 4 paren (`MAX_CUES`). Motor: `TrackSpec.out`, `Arrangement.cues`, buffers per cue
  in `Mixdown` (geen masterketen), `Frame.cue`, `pull_cues`; meeluisteren via `MonitorSpec.cues`/`main` (`STRIDE`). Niet
  in de export. Test: `verify-cue.ts`, motortests `cue_mix_naar_een_uitgangspaar`, `meeluisteren_in_een_cue_mix`,
  `.qa-out/site/cue.mjs`.
- **Command palette** (4-12-2026, app 0.188.0, alles in `docs/palette.md`; zoals de Actions-lijst van REAPER): commando
  `commandPalette` (OhMyDAW Mod+Shift+P, REAPER Shift+/, TEMPLATE_REV 26, View in het macOS-menu), `CommandPalette.tsx`
  (`.cpal*` in studio.css). Toont elk commando met een handler in `cmdRun`, zoeken en ordenen in `src/lib/palette.ts`
  (`rankItems`, laatst gebruikte in `ohmydaw-palette-recent`). Test: `verify-palette.ts`, `.qa-out/site/palette.mjs`.
- **Track folders** (4-12-2026, app 0.189.0, alles in `docs/folders.md`; geen bus, zoals Cubase en Logic): `TrackSpec.kind`
  "folder", leden met `group` zoals bij een groep. `src/lib/folders.ts` (`isBox` = groep of map voor lijst, slepen,
  inklappen, verbergen; `folderOf`, `withFolders`). Alles over geluid kijkt naar `kind === "group"`, dus leden spelen in
  de master; demp en solo van de map via `audibleOf`. Kop: mapje, S, M, inklappen (geen fader, pan, inserts). Geen strook
  in de mixer, geen send of sleutel. Commando `folderTracks` (OhMyDAW Mod+Shift+G, TEMPLATE_REV 27). **Een nieuwe plek
  die groepen als doos behandelt: `isBox`; een plek over geluid of routing: `kind === "group"`.** Test:
  `verify-folders.ts`, `.qa-out/site/folders.mjs`.
- **Auto input en quick punch in een lus** (4-12-2026, app 0.190.0, in `docs/punch.md`): Record-menu "Auto input monitoring"
  (`StudioState.autoInput`): scherpe audiosporen zonder I krijgen `MonitorSpec.auto`; de motor opent ze per ingangsbuffer
  met `gate_open` (stilstand, of opnemen binnen `[from, to)`, commando `engine_monitor_gate`), glijdend over één buffer.
  Quick punch in een lus: punten als uitgerold monster (`unwrapNear` met `engineStatus().laps`), `quickPieces` knipt op de
  lusgrenzen. Test: `verify-punch.ts`, `auto_input_volgt_het_punch_venster`, `.qa-out/site/punch.mjs`.
- **Automation van instrument-plug-ins** (4-12-2026, app 0.191.0, in `docs/automation-modes.md`): lijnen `fx:inst:<parameter-id>`
  op het spoor (`INST_FX`); de plug-in heet in motor en `pluginParams.ts` `inst:<spoor>`. `paramsOf(..., instId)` (autoOwner
  geeft `inst`), `instAuto` in nativeSpec.ts naar `InstrumentSpec::Plugin.auto`, de motor zet ze op de kop van de keten.
  Aanrakingen met id `inst:<spoor>` gaan naar die lijn. Test: `verify-pluginauto.ts`, `instrument_plugin_krijgt_lijnen`,
  `.qa-out/site/instauto.mjs`.
- **VCA-faders** (4-12-2026, app 0.192.0, alles in `docs/vca.md`; VCA in een VCA en meebewegende faders vanaf 0.199.0:
  `vcaChain`, `canVcaInto`, `vcaOffset` en `vcaShown` in vca.ts, `setVcaOffsets`/`ownValue` in autoLive.ts, MeterFader zet de
  eigen stand; test `.qa-out/site/vcanest.mjs`): `TrackSpec.kind` "vca", leden met `TrackSpec.vca` (los
  van `group`). `src/lib/vca.ts`: `withVcas` (in `withModulators`, dus motor en export) telt het volume van de VCA in dB
  bij dat van elk lid op, met lijnen via `sumLanes` (punt op elke plek van beide, plus kruisingen van -100/+12). Demp en
  solo via `withFolders`/`audibleOf`, geen send of sleutel (`isSilentBox`). Kop en strook: naam, fader, S, M. Commando
  `vcaTracks` (OhMyDAW Mod+Alt+V, TEMPLATE_REV 28), menu VCA in de spoorkop. Test: `verify-vca.ts`, parity variant `vca`,
  `.qa-out/site/vca.mjs`.
- **Tempo uit audio** (4-12-2026, app 0.193.0, alles in `docs/tempodetect.md`; Smart Tempo, Beat Detective): regionmenu
  ELASTIC, rij Detect tempo. `src/lib/tempoDetect.ts`: `detectBeats` (omhullende uit de transiënten van de motor,
  autocorrelatie met voorkeur rond 120, tellen met dynamisch programmeren, snappen op aanslagen, tel 1 de hardste fase),
  `adaptTempos` (Set tempo: een tempopunt per maat tot de volgende maatstreep, daarna het oude tempo; de region wordt
  gewoon en schuift met tel 1 op een hele maat) en `followMarkers` (Follow: elastisch met een warp-marker per tel, tel 1
  op de dichtstbijzijnde maat). `detectTempo` in EditWindow, één undo. Test: `verify-tempodetect.ts`,
  `.qa-out/site/tempodetect.mjs`. Maatsoorten (app 0.202.0): wisselt de kaart binnen de region, dan volgen de maatstrepen
  die (`downbeatsFor`); anders raadt `guessMeter` 2 tot 7 tellen uit de accenten (15% duidelijker dan het project) en
  zet Set tempo die als n/4 voor de maten van de region (`meterSpan`). Test `.qa-out/site/tempometer.mjs`. Les: haal in
  een test nooit een React-knoop weg (`.toasts`), verberg hem; anders crasht de pagina bij de volgende melding.
- **Comping per stuk** (4-12-2026, app 0.194.0, alles in `docs/comping.md`; Quick Swipe Comping van Logic): vegen over een
  takebaan op het raster (Alt vrij, `mouseHolds(e, "free")`), een klik kiest het hele stuk van de comp eronder
  (`clickSpan`). `compSwipe` (`src/lib/compSwipe.ts`): crossfades met hun naad in het stuk eerst terug, dan `place`,
  naadloos aansluitend stuk van dezelfde take smelt samen, op naden met een andere take `crossfade` van `COMP_XFADE`
  (10 ms) in `xfadeKind`. Oplichten per stuk (`litSpans`, `Clip` prop `lit`). Test: `verify-compswipe.ts`,
  `.qa-out/site/comping.mjs`.
- **Comping per DAW** (6-12-2026, app 0.236.0, alles in `docs/comping.md` onder "Per DAW"; Jasper: "Comping is ook anders
  in iedere daw moeten we deze verschillende opties niet ook hebben?"): `Layout.comping` (per workspace; Customize > Layout
  rij `layout.comping` in `CompingRow.tsx`, of rechtsklik op de comp-balk), stijlen in `src/lib/compStyle.ts` (`COMP_STYLE`:
  volgorde, kleur per take, vegen of promoten, label, letters, pijltje, ongebruikt dim/grey/none, Position/Length, baannaam).
  Het model blijft één (regions per comp, `compSwipe`); een stijl is alleen weergave en bediening. Logic: `takeColor` uit
  `TRACK_COLORS`, op de comp via `LaneItem.tint` (alleen tekenen, nooit bewaard), `.comptip` met `logicPos`/`logicLen`.
  Promoten: `takeSel` (gekozen stuk op een takebaan), `promoteTake`; per stuk een andere take: `cycleCompTake` (midden van de
  gekozen region, want een crossfade laat stukken overlappen). Commando's `compPromote`, `compPrevTake`, `compNextTake`
  (TEMPLATE_REV 32). De indelingen Pro Tools, Logic, Ableton zetten hun stijl. Testen: `verify-compstyle.ts`,
  `tests/e2e/compstyles.mjs`; beelden `.qa-out/site/compstyles-shots.mjs`, bord ba `?set=comping-7`.
- **Versies van het project** (4-12-2026, app 0.195.0, alles in `docs/versions.md`): titelmenu > Versions… (alleen een
  projectmap, hoofdvenster). `VersionsWindow.tsx` toont `Session File Backups` (`project_versions`, nieuwste eerst),
  Restore doet eerst `project_backup_now` en zet dan alles behalve `studio` terug in één undo-stap (`restoreData` in
  `src/lib/versions.ts`). `read_version` leest alleen een kale naam in die map. Test: `versies_lijst_lezen_en_nu_bewaren`,
  `verify-versions.ts`, `.qa-out/site/versions.mjs`.
- **Video-export** (4-12-2026, app 0.196.0, alles in `docs/videoexport.md`): rechtsklik op het videospoor > Export video with
  mix… (projectmap, app). `exportVideo` in EditWindow rekent de mix over de lengte van de video (Mix-instellingen, wav
  48 kHz) en `project_video_export` schrijft `Bounces/<project> - <video>.mov`: `project/src/mux.rs` kopieert de chunks
  van beeld en timecode byte voor byte (nieuwe `co64`), laat de geluidssporen van de bron weg en zet de mix erbij als
  `lpcm` (SoundDescription v2). Geen AAC en geen ffmpeg in de app (keuze in de docs). Test: `cargo test -p
  ohmydaw-project mux` (ook met ffmpeg), `.qa-out/site/videoexport.mjs`.
- **Stem: luidheid, stemeffecten, stemketen** (3-12-2026, app 0.57.0, alles in `docs/voice.md`; voor de cursisten van
  Stemacteren). **Meter** (EBU R128): `engine/src/loudness.rs` (K-weging, momentary/short-term, integrated met
  histogram van 0,05 LU, true peak 4x met 16 tikken per fase, geen allocatie na `new`); master in `Player.loud`, tot 4
  sporen na fader en pan in `Mixdown.watch`/`loud` (`feed_watch`, stilte als het spoor niets gaf); reset bij elke start of
  sprong. Commando `engine_loudness(tracks, reset)` (`Shared.loud*`, rekenthread schrijft na elk blok). Scherm:
  `LoudnessMeter.tsx` (sinds 3-12-2026 niet meer in de balk, Jasper: "Laat hem weg"; het blok `loudness` is uit
  `TOOL_ITEMS`/`TOOL_BLOCKS`, oude indelingen laten het vallen; de meting en het exportdoel blijven), klik
  Master wisselt naar het gekozen spoor, klik I reset, I kleurt naar het exportdoel, TP rood boven het plafond.
  **Export met doel**: `src/lib/loudness.ts` (`measureLoudness` exact met alle blokken, `normalizeGain`), `applyLoudness`
  in `bounce`/`bounceViaEngine` (alleen de mix, stems niet; nooit boven het plafond, dan `limited`). `export.loudness` in
  de studiostand; een workspace kiezen zet het doel (`Workspace.loudness`, Voice-over -16/-1). **Effecten** `deesser`,
  `gate`, `denoise`: `engine/src/fx/voice.rs` en dezelfde rekensom als AudioWorklet in `src/lib/voiceFx.ts` (geladen met de
  sidechain-worklet in `loadKeyComp`), f64 monster voor monster, altijd stereo (`widens`), nooit idle (gelijke toestand
  als de browser). Ruisonderdrukking: FFT 1024, stap 256, wortel-Hann, aftrek x2 met vloer `reduce`, latentie 1024
  (niet gecompenseerd, net als de export); profiel `Effect.profile` (513 getallen, `learnProfile`), `FxSpec.profile`,
  ander profiel = nieuw effect (`Sig`). "Learn noise" in FxWindow (`learnNoise` in EditWindow: `renderStem` met de
  inserts ervoor, uit de selectie of `quietestPart`). **Stemketen**: `voiceChain()` (gate, EQ laag weg, de-esser,
  compressor, limiter -1), insertmenu kop VOICE. Apps van voor 0.57.0 slaan de stemeffecten over. Testen: motortests
  `loudness::` (Tech 3341) en `voice::`, `verify:theory` draait `scripts/verify-loudness.ts` (K-weging uit de norm,
  Tech 3341), `verify:parity` variant `stem` (-134 dB), `.qa-out/site/voice.mjs` (exportbestand meet -16,0 LUFS).
- **Stem: luidheid, stemeffecten, stemketen** (3-12-2026, app 0.57.0, alles in `docs/voice.md`; voor de cursisten van
  Stemacteren). **Meter** (EBU R128): `engine/src/loudness.rs` (K-weging, momentary/short-term, integrated met
  histogram van 0,05 LU, true peak 4x met 16 tikken per fase, geen allocatie na `new`); master in `Player.loud`, tot 4
  sporen na fader en pan in `Mixdown.watch`/`loud` (`feed_watch`, stilte als het spoor niets gaf); reset bij elke start of
  sprong. Commando `engine_loudness(tracks, reset)` (`Shared.loud*`, rekenthread schrijft na elk blok). Scherm:
  `LoudnessMeter.tsx` (sinds 3-12-2026 niet meer in de balk, Jasper: "Laat hem weg"; het blok `loudness` is uit
  `TOOL_ITEMS`/`TOOL_BLOCKS`, oude indelingen laten het vallen; de meting en het exportdoel blijven), klik
  Master wisselt naar het gekozen spoor, klik I reset, I kleurt naar het exportdoel, TP rood boven het plafond.
  **Export met doel**: `src/lib/loudness.ts` (`measureLoudness` exact met alle blokken, `normalizeGain`), `applyLoudness`
  in `bounce`/`bounceViaEngine` (alleen de mix, stems niet; nooit boven het plafond, dan `limited`). `export.loudness` in
  de studiostand; een workspace kiezen zet het doel (`Workspace.loudness`, Voice-over -16/-1). **Effecten** `deesser`,
  `gate`, `denoise`: `engine/src/fx/voice.rs` en dezelfde rekensom als AudioWorklet in `src/lib/voiceFx.ts` (geladen met de
  sidechain-worklet in `loadKeyComp`), f64 monster voor monster, altijd stereo (`widens`), nooit idle (gelijke toestand
  als de browser). Ruisonderdrukking: FFT 1024, stap 256, wortel-Hann, aftrek x2 met vloer `reduce`, latentie 1024
  (niet gecompenseerd, net als de export); profiel `Effect.profile` (513 getallen, `learnProfile`), `FxSpec.profile`,
  ander profiel = nieuw effect (`Sig`). "Learn noise" in FxWindow (`learnNoise` in EditWindow: `renderStem` met de
  inserts ervoor, uit de selectie of `quietestPart`). **Stemketen**: `voiceChain()` (gate, EQ laag weg, de-esser,
  compressor, limiter -1), insertmenu kop VOICE. Apps van voor 0.57.0 slaan de stemeffecten over. Testen: motortests
  `loudness::` (Tech 3341) en `voice::`, `verify:theory` draait `scripts/verify-loudness.ts` (K-weging uit de norm,
  Tech 3341), `verify:parity` variant `stem` (-134 dB), `.qa-out/site/voice.mjs` (exportbestand meet -16,0 LUFS).
- **Toonhoogtecorrectie** (4-12-2026, app 0.143.0, alles in `docs/pitchcorrect.md`; zoals Auto-Tune en Logic Pitch
  Correction): effect `tune` (Key, Scale chromatisch/majeur/mineur, Speed ms, Amount %), in de inserts, de browser en
  REGION FX. YIN elke 256 monsters (venster 512, 70 tot 1000 Hz, drempel 0,15, alleen + en x in de beslissingen),
  doel de dichtstbijzijnde toon van de toonladder, verschuiven met twee leeskoppen in een vertraaglijn met Hann-venster,
  pitch-synchroon (venster twee perioden, alleen veranderd als een kop stil is). Motor `engine/src/fx/tune.rs`
  (`Voice::Tune`, tests `fx::tune`), browser `src/lib/tuneFx.ts` (`TUNE_CORE` als tekst, gedeeld door de worklet en
  `tuneCore()` voor controles; afronden en rest zoals Rust). Een wijziging in de rekensom: in beide bestanden en
  `verify:parity` (variant `tune`, haalt -112 dB) en `scripts/verify-tune.ts`.
  **Per noot** (app 0.144.0, stap 2): regionmenu > Edit pitch… (`openPitch` in EditWindow): de motor meet
  (`engine/src/pitchedit.rs` `pitch_track`, op ~16 kHz, stap 8 ms; commando `engine_take_pitch`), `PitchEditor.tsx`
  toont noten (`src/lib/pitchEdit.ts` `notesOf`, `ratiosFor`; `verify-pitchedit.ts`), slepen, Snap, Straighten; Apply is
  `EditOp::PitchCurve` via `editRegionAudio` (nieuwe take zoals PROCESS, één undo). Test: `.qa-out/site/pitchedit.mjs`.
- **Spectraal bewerken** (8-12-2026, app 0.249.0, alles in `docs/spectral.md`; gaten.md, zoals SpectraLayers en RX):
  regionmenu > Edit spectrum… (`openSpectrum` in EditWindow, alleen de app), venster `SpectralEditor.tsx` (`spectral.css`,
  teksten `src/i18n/spectral.ts`; tekenen buiten React, kleurschaal uit `SPEC_TOKENS` via `themeColor`). Motor
  `engine/src/spectral.rs`: spectrogram (STFT Hann 2048/512, 256 log-rijen, u8 dB) per take bewaard als `<wav>.spec` of in
  `<app cache>/spectra`, commando `engine_take_spectrum(take, from, to, cols)`; `EditOp::Spectral { areas, mode, db }`
  (vlakken [t0, t1, f0, f1] in seconden vanaf de region en Hz; attenuate, remove, heal) rekent alleen het verschil terug
  via overlap-add, dus wat niet gekozen is blijft bit voor bit gelijk. Apply via `editRegionAudio`, undo "Edit spectrum".
  Testen: `cargo test -p ohmydaw-engine spectral`, `verify-spectral.ts`, `tests/e2e/spectral.mjs` (`DEVLOG=1`).
- **Sidechain** (3-12-2026, app 0.49.0, alles in `docs/sidechain.md`): `Effect.sidechain` (`from`, `pre`) op een
  compressor of plug-in van anderen (`takesKey`). De sleutel is spoor `from` post fader (of pre), zonder pan, zoals
  een send van 0 dB (gedempt geeft niets; stil sleutelen via een aux met de fader dicht en pre). Een rand in de graaf
  van `sends.ts` (`routing`: groepen, dan sleutels, dan sends; `routedKeys`, `canKey`, `routedInserts` haalt
  niet-geldende eraf), `Routing.keys_ok` in de motor. Motor: het spoor met de compressor wordt een bus, het
  sleutelspoor schrijft in `route` naar een sleutelvak (`KeyPlan`, `MAX_KEYS`) met PDC zoals een send,
  `run_chain_keyed`, `Compressor::process_keyed`. Mixer en export: AudioWorklet `src/lib/keyComp.ts` (de compressor
  regel voor regel, `loadKeyComp` in `getMixer` en in elke export), zonder sidechain de DynamicsCompressorNode.
  Plug-ins: tweede ingangsbus (CLAP poort 1, VST3 bus 1, AU element 1), `shm.rs` VERSION 5 (banen 4 en 5,
  `key_channels`), `Bridge::process_keyed`, `PluginLoad.sidechain`. Kiezen: rij Sidechain in `FxWindow` (prop `keys`).
  Testen: `verify:parity` variant `sidechain` (-85 dB), `--example sidechain` (motor en plugins), `.qa-out/site/sidechain.mjs`.
- **Drumblokken knippen** (1-12-2026): Mod+E knipt ook drumblokken (`splitClip` in
  drums.ts, in `verify:theory`). `DrumClip.offset` is waar in het patroon het blok begint;
  `hitsInRange` en de tekening (`clipPhase`) volgen die, ook bij links bijsnijden en `placeClip`.
- **Oude projecten in de app** (stap 5, 1-12-2026): met mappen gaan ze niet meer open,
  alleen verplaatsen (`OldProjectGate`, Projects zonder link). Tabellen blijven voorlopig.
- **Drums zijn een instrument** (3-12-2026, app 0.55.0, Jasper: geen aparte spoorsoorten, alles in
  `docs/midi.md`): `Instrument` `{ type: "drums" }` (de kit) naast synth en plug-in, op een gewoon spoor.
  Geen "Drum track" meer in + New track; kiezen via de instrumentknop, rechtsklik in de kop (Instrument...),
  het insertmenu (ook Mix) of de sequencer (`takeKit`). Patroonblokken (`drumClips`) en MIDI-blokken liggen
  op dezelfde baan (`clipsIn`/`putClips`, discriminator `patternId`). De kit speelt ook MIDI-blokken via de
  GM-map (`noteHits`); een synth of plug-in krijgt de patronen als GM-noten (`drumNotes`, `trackNotes`,
  `Pad.note`, `GM_NOTE`). Oud `kind: "drums"`: `adoptDrumKind` bij openen, `instrumentOf` kent het ook
  zonder omzetten; spec en stemafdruk blijven gelijk (`verify:native`, parity `drumoud`, vingerafdruk
  `drumspoor:` in de uitvoer van `verify:parity`). Kit-sporen hebben geen ● en I. Test: `.qa-out/site/drums.mjs`.
- **Patterns en genres** (9-12-2026, Jasper: "het werken met patterns ... zoals in fl studio", beeld van de Loop Starter):
  balkblok en commando `patterns` (OhMyDAW Mod+Alt+D, TEMPLATE_REV 35, View-menu, `PatternsIcon`, Voice-over zonder):
  `openPatterns` in EditWindow opent de sequencer van het gekozen kit-spoor, anders het eerste, anders een nieuw spoor
  "Drums" met kit en een blok over het stuk; nog eens sluit. In de sequencer "Genre" (`GENRES`, daarna `CLASSIC_GROOVES`
  onder More grooves): `grooveSteps` (16 of 32), `GROOVES[g].bpm`; "Set tempo" (`ohmydaw-groove-tempo`, standaard aan)
  zet het tempo via `setTempoAtCursor`. Nooit open en gesloten hi-hat op dezelfde stap (verify-theory). Accent en ghost
  in `--hl` (was oranje). Test: `tests/e2e/patterns.mjs`.
  **Rack, ronde 2** (10-12-2026, Jasper: "ons pattern scherm moet echt 10 duizend keer beter ... fl studio bestuderen en
  namaken verbeterd"): DrumEditor heeft klasse `drumed rack` (CSS alleen onder `.rack`: de audio-editor deelt `.drumed`).
  Kop in drie groepen (wat: spoor, instrument, patroon met + en ⋯-menu; hoe: 16|32, swing als knop, 1/16|1/8, Genre,
  metronoom = Set tempo; rechts aanslagbaan, ▶, los, ×). Per klank: lampje (dempen, rechtsklik solo = de rest dempen),
  pan- en volumeknop (`RackKnob`: slepen, Shift fijn, wiel, dubbelklik terug), naam met kleurstreep, stemming. Eigen kleur
  per klank (`PAD_COLORS`, themakleuren); een stap toont zijn sterkte als vulling, wiel boven een stap zet hoe hard. Tellen
  boven de stappen. Aanslagbaan alleen met de knop (`ohmydaw-rack-vel`). Docked zo hoog als de inhoud, los ook.
  Nooit de klasse `vsel` in de studio (`.studio .vsel` is absoluut, van staand bewerken): de gekozen rij heet `rk-sel`.
  **Patronen slepen** (10-12-2026): de greep `.rk-grab` voor de patroonkeuze sleept `PATTERN_DRAG` (json {track,
  pattern}; tijdens het slepen `draggingPattern()` voor het label). Op een drumspoor een blok op de maat onder de muis (een
  ander drumspoor krijgt eerst een kopie via `patternFor`: per klank, niet per volgorde), op een spoor zonder kit of een
  lege plek (`emptyDrop`, `.lanefill`) een nieuw drumspoor met de pads en dat patroon (`patternOver`, `dropPattern` in
  EditWindow). Dubbelklik op een drumspoor legt het gekozen patroon neer (bestond al).
  **Klanken erbij** (10-12-2026): "+ Sound" onder de rijen (`.rk-addsnd`; klik kiest een eigen klank, een sample erop maakt
  een pad met dat geluid via `onPadDrop`), rechtsklik op een naam > Remove sound (`removePad`, haalt ook zijn rijen uit
  elk patroon). Een nieuwe pad heeft een uuid als id (de eerste acht heten naar hun klank).
- **Drumsequencer**: een sequencer zoals de
  channel rack van FL Studio (`DrumEditor.tsx`), patroonblokken op de tijdlijn
  (`DrumClip.tsx`, `SongData.drumClips`), de kit en patronen in
  `TrackSpec.drums`. Klanken worden uitgerekend in `drumSynth.ts` (geen samples,
  geen licenties), timing en swing in `drums.ts` (`hitsInRange`, `stepTime`,
  nagerekend in `verify:theory`), klinken via `drumPlay.ts` (gedeeld door
  afspelen en exporteren; gesloten hi-hat kapt open hi-hat af). `KIT_LEVEL`
  houdt een volle groove onder nul. De sequencer kan los zweven (`drumFloat` in
  de studiostand, te verslepen en groter te trekken), heeft een velocitybaan per
  klank en pan per klank, en de playhead van het stuk loopt erin mee
  (`drumFollow`).
- **Effecten in de inserts** (`src/lib/effects.ts`, `FxWindow.tsx`): EQ,
  compressor, reverb, delay en limiter, per spoor (`TrackSpec.inserts`) en op de
  master (`mix.masterInserts`). De mixer bouwt de keten tussen ingang en fader
  (`setInserts`); een schuif verzetten werkt de knopen bij zonder herbouw. De
  export bouwt dezelfde keten (`connectChain`). De reverb rekent zijn eigen
  galm uit, zonder impulsbestanden van anderen.
  **In de motor** (2-12-2026, app 0.24.0, stap 1 van `docs/plugins.md`): dezelfde vijf
  effecten als Rust in `engine/src/fx/`, live per buffer, per spoor, groep en master, met
  hun automation. Regel voor regel naar Chromium (biquad, compressor met 6 ms vooruitkijken
  en stukken van 32, delay met de terugkoppeling een blok van 128 later, galm genormaliseerd
  als een ConvolverNode), zodat export en motor gelijk klinken (`verify:parity` variant
  "effecten", -86 dB). Effecten zitten in vaste vakken (`FxBuilder`/`FxPass`, `Player::install`,
  ringbuffer, oude terug via `fx_back`); een id houdt zijn vak, alleen een andere galm (grootte,
  toon) is een nieuw effect. Na de naklank rekent een effect in stilte niet. Zwaarte meten:
  `cargo run --release -p ohmydaw-engine --example fxbench`. Licenties in `THIRD-PARTY-LICENSES.md`.
  Een nieuwe effectsoort: `fxInEngine` in nativeSpec.ts weigert de compiler tot hij er staat.
- **EQ met acht banden en spectrum** (4-12-2026, app 0.176.0, alles in `docs/eq.md`; effectenlijst stap 1, zoals Pro-Q):
  `src/lib/eq.ts` (per band `b<n>on/type/freq/gain/q/slope`, plus `out`; klok, planken, cuts 12 tot 48 dB als
  Butterworth-reeks, notch), browser `buildEffect` (een biquad per trap, vorm in `chainShape` via `eqShape`), motor
  `engine/src/fx/eq.rs` (zelfde trappen, vaste vakken). Oude EQ (`low`, `mid`, `midFreq`, `high`, `lowCut`) wordt bij openen
  omgezet met precies dezelfde klank (`upgradeEqSong` in eqUpgrade.ts, naast `adoptDrumKind`; lijnen en modulatoren
  hernoemd, afdruk van een bevroren spoor bijgewerkt). Spectrum: `engine/src/scope.rs` (vier statische ringen, spoor na
  fader en pan of de master, alleen live), commando `engine_scope`, `src/lib/scope.ts` (`watchScope`, één lus voor alle
  kijkers), `src/lib/spectrum.ts` (FFT, log-kromme, correlatie). Venster `EqEditor.tsx` (`eq.css`, `src/i18n/eq.ts`):
  canvas buiten React, punten slepen, wiel Q, dubbelklik band aan/uit, getallen slepen of typen, automation volgt en
  schrijft mee. Testen: `verify-eq.ts`, `verify:parity` variant `eq` (en `effecten`/`automation` bit voor bit gelijk na
  het omzetten), `cargo test -p ohmydaw-engine fx:: scope::`, `.qa-out/site/eq.mjs` (`DEVLOG=1`).
- **Analyzer** (4-12-2026, app 0.177.0, alles in `docs/analyzer.md`; effectenlijst stap 2): venster `AnalyzerWindow.tsx`
  (`analyzer.css`, `src/i18n/analyzer.ts`), commando `analyzer` (OhMyDAW Mod+Alt+Y, View, macOS-menu; TEMPLATE_REV 23).
  Bron: Master, "Selected track" (volgt de keuze) of een spoor, per computer in `ohmydaw-analyzer`. Spectrum (1/12 octaaf,
  0 tot -90 dBFS) met piekhouder, goniometer (mono recht omhoog), correlatie en breedte. Monsters uit de motor via
  `watchScope` (dezelfde aftakking als de EQ); één beeldlus buiten React, getallen via `textContent`. Rekenwerk in
  `src/lib/analyzer.ts` (`gonioPoint`, `fallTo`, `holdPeaks`, `smooth`) en `spectrum.ts` (`correlation`, `stereoWidth`),
  met de hand nagerekend in `verify-eq.ts`. Test: `.qa-out/site/analyzer.mjs` (`DEVLOG=1`).
- **Chorus, flanger, phaser** (4-12-2026, app 0.178.0, alles in `docs/modfx.md`; effectenlijst stap 3): effectsoorten `chorus`,
  `flanger`, `phaser` in de inserts, het insertmenu, de browser en REGION FX. Rekensom in `src/lib/modFx.ts` (`MOD_CORE` als
  tekst, worklets via `VOICE_SOURCE`, `modCore()` voor controles) en regel voor regel in `engine/src/fx/modfx.rs`
  (`ModDelay`, `ModPhaser`; `Voice::Delay`/`Voice::Phaser` in fx/mod.rs, altijd doorrekenend). LFO rechts een kwart voor
  (altijd stereo). Een wijziging in de rekensom: in beide bestanden, `verify-modfx.ts` en `verify:parity` (variant
  `modfx`, -108 dB). Test: `.qa-out/site/modfx.mjs` (`DEVLOG=1`).
- **Saturatie** (4-12-2026, app 0.179.0, alles in `docs/saturate.md`; effectenlijst stap 4): effectsoort `saturate` (Tape,
  Tube, Hard clip; drive, tone, output, mix), 4x oversampling met een Kaiser-FIR van 193 tikken (polyfase, elke tak op som
  1), 48 monsters vertraging en het droge signaal even ver vertraagd. `src/lib/satFx.ts` (`SAT_CORE`, `satCore()`,
  `SAT_MODES` voor unit `satmode` in FxWindow) en regel voor regel `engine/src/fx/satfx.rs` (`Voice::Sat`). Controles
  `verify-satfx.ts`, `verify:parity` variant `sat` (-136,7 dB), `.qa-out/site/saturate.mjs` (`DEVLOG=1`).
- **Multiband-compressor** (7-12-2026, app 0.244.0, alles in `docs/multiband.md`; gaten.md "Meer eigen effecten"): effectsoort
  `multiband` (3 of 4 banden, LR4-wissels `x1..x3`, per band `b<n>thr/ratio/att/rel/gain/solo/byp`, `output`, `mix`), in de inserts,
  de browser en REGION FX. Rekensom `MB_CORE` in `src/lib/mbFx.ts` (worklet via `VOICE_SOURCE`, `mbCore()` voor controles,
  `mbParamSpecs` is `EFFECTS.multiband`) en regel voor regel `engine/src/fx/mbfx.rs` (`Voice::Mb`, `PARAM_LIST` op dezelfde
  volgorde). Som van de banden vlak (allpasses op de lagere banden). Venster `MultibandEditor.tsx` (grafiek met wissels slepen,
  `NumField` uit EqEditor). Een wijziging in de rekensom: in beide bestanden, `verify-multiband.ts` en `verify:parity` (variant
  `multiband`, -133 dB). Test `tests/e2e/multiband.mjs`. **Gain reduction live** (app 0.252.0): `engine/src/fxmeter.rs` (acht vakken atomics, hash van de insert-id, alleen live), commando `engine_fx_meter`, `watchFxMeter` in `src/lib/fxMeter.ts`, balkje `.mbgr` en vlak in de grafiek; een ander effect met een meter: `FxPlan.meter` en `fxmeter::feed`. Test `tests/e2e/mbmeter.mjs`.
- **Gitaarversterker** (8-12-2026, alles in `docs/amp.md`; gaten.md "Meer eigen effecten"): effectsoort `amp` (`model` Clean/
  Crunch/High Gain, `gain`, `bass`, `mid`, `treble`, `presence` als knoppen 0 tot 10 met 5 vlak, `master` dB, `cab` Off/1x12
  Open/2x12/4x12 Closed, `mix`), in de inserts, de browser en REGION FX. 4x oversampling met de Kaiser-FIR van de saturatie
  (`kernel()` in satfx.rs), kasten als zes uitgerekende biquads (geen samples). Rekensom `AMP_CORE` in `src/lib/ampFx.ts`
  (worklet via `VOICE_SOURCE`, `ampCore()`) en regel voor regel `engine/src/fx/ampfx.rs` (`Voice::Amp`, `PARAM_LIST`). Venster
  `AmpEditor.tsx` (draaiknoppen, `amp.css`). Een wijziging in de rekensom: in beide bestanden, `verify-amp.ts` en
  `verify:parity` (variant `amp`). Test `tests/e2e/amp.mjs`.
- **Tremolo en auto filter** (4-12-2026, app 0.180.0, in `docs/modfx.md`; effectenlijst stap 5): `tremolo` (rate, depth, shape
  Sine/Triangle/Square, spread; spread 180 is autopan) en `autofilter` (type Low-pass/High-pass/Band-pass, freq, depth in
  octaven, rate, q, spread, mix; TPT state-variable filter). In `modFx.ts` (`ModTrem`, `ModFilter`, `lfoWave`) en regel
  voor regel `engine/src/fx/modfx.rs` (`Voice::Trem`, `Voice::Filter`); units `lfoshape`, `filtertype`, `°`, `oct`, `Q`.
  Controles `verify-modfx.ts`, `verify:parity` variant `trem` (-118 dB), `.qa-out/site/tremolo.mjs` (`DEVLOG=1`).
- **Presets voor effecten** (4-12-2026, app 0.181.0, alles in `docs/presets.md`; effectenlijst stap 6): knop in de kop van
  FxWindow (`PresetButton`): ingebouwd (`BUILT_IN_PRESETS` in `src/lib/presets.ts`), eigen, Save preset…, Rename en
  Delete (rood). Alleen `params`, nooit plug-in-toestand; de toonsoort van Tune blijft (`KEEP`). De knop toont welke
  preset precies klopt (`matchPreset`, afgeleid). Regels zonder React in `src/lib/presetClean.ts` (ook de server);
  eigen presets in `ohmydaw-presets`/`ohmydaw-presets-deleted` en met een account in `users.prefs.presets`
  (`/api/prefs`, `mergePresets` zoals templates). Een nieuwe effectsoort: drie presets in `BUILT` erbij (verify-presets
  eist het). Test: `scripts/verify-presets.ts`, `.qa-out/site/presets.mjs` (`DEVLOG=1`).
- **Strook-presets** (4-12-2026, app 0.184.0, alles in `docs/strippresets.md`; lijst uit `docs/gaten.md` stap 3): een hele strook
  (inserts met plug-in-toestand, sends, fader, pan, fase) bewaren en terugzetten. `src/lib/stripPreset.ts` (`stripFrom`
  bewaart ook de naam van send- en sidechaindoelen, `applyStrip` zoekt op id en dan op naam, nieuwe id's, lijnen van oude
  inserts weg, `cleanStrips`). Opslag naast de effectpresets: `PresetSync.strips`, lokaal `ohmydaw-strip-presets`, met een
  account `users.prefs.presets` (zelfde `mergePresets` en weggegooide lijst; hoogstens 100, elk tot 2 MB). Blok STRIP PRESET
  in het menu van de spoorkop en het naambordje in de Mix (`stripPresetItems` in EditWindow). Test:
  `scripts/verify-strippresets.ts`, `.qa-out/site/strippresets.mjs` (`DEVLOG=1`).
- **A/B per insert** (3-12-2026, app 0.72.0, zoals Ableton 12.3): `src/lib/abCompare.ts` (`abSwitch`, `abSelect`,
  `abCopy`), `Effect.ab` = `{ on, other: { params, state } }`; wat klinkt blijft in `params`/`state`, dus motor, export en
  automation merken niets (freeze: `noState` slaat `ab` over). Kleine A|B plus kopieerknop in de kop van `FxWindow`
  (`AbSwitch`); zonder `onAb` doet het venster het zelf via `onChange` (zo werkt het losse Mix-venster via `fxSet`).
  Plug-ins: `abInsert` in EditWindow haalt eerst de toestand op, de undo-synchronisatie zet de andere stand terug; in
  het insertmenu "Switch to B" en "Copy A to B" (ook Edit, Mix en los venster). Teksten `src/i18n/ab.ts`. Op een
  instrument-plug-in (app 0.132.0): `Instrument.ab` (alleen de toestand, `abInstrument`), regels Switch/Copy onder de
  plug-in in het instrumentmenu (`abInstrumentOf` in EditWindow haalt eerst `inst:<spoor>` op; ook in Mix en het losse
  venster, die het menu van het hoofdvenster krijgen). Test ook `.qa-out/site/instplug.mjs`. Rekenwerk in `verify:theory` (`scripts/verify-abfocus.ts`). Test: `.qa-out/site/abfocus.mjs`.
- **Modulatoren** (4-12-2026, app 0.147.0, alles in `docs/modulators.md`; zoals Bitwig): venster `ModulatorWindow.tsx`
  (Mod+Alt+M, View), "+ LFO"/"+ Envelope" en dan een knop aanraken (touch-probe, `touchProbe()` in autoLive.ts geeft de
  vorige terug, zodat MIDI learn blijft werken). `TrackSpec.mods`, `mix.masterMods`. `withModulators(song)`
  (`src/lib/modulators.ts`) maakt er automation-punten van; aangeroepen in `buildSpec`, `render` en `renderStem`, dus
  motor en export gelijk (`verify:parity` variant `mod`, -94 dB). Stem- en freeze-afdrukken nemen `tr.mods` mee (alleen
  als er modulatoren zijn). Een nieuwe plek die automation leest: daar ook `withModulators`. Test:
  `scripts/verify-modulators.ts`, `.qa-out/site/modulators.mjs`. TEMPLATE_REV 21. Knoppen bewegen mee sinds 0.148.0:
  `setModLanes` (autoLive.ts, alleen tonen; `consumes` negeert ze), gevoed met `modDisplay` (useMemo op data) in `feedAutoLive`.
  Het losse Mix-venster sinds 0.203.0: `RemoteStrip.shown` (lijnen met modulatoren en VCA's) en `vca` (offset), RemoteMix
  zet ze met `setModLanes`/`setVcaOffsets`. Test `.qa-out/site/modremote.mjs`.
- **Session View** (4-12-2026, app 0.149.0; sinds 0.237.0 een weergave, alles in `docs/sessionview.md` met de tabel Ableton /
  wij / gebouwd; Jasper 6-12-2026: "lijkt en werkt echt totaal niet zoals in ableton", "naast editmix samen in 1 ding"):
  `view` is `"edit" | "mix" | "session"` (ook `StudioState.view`); de knop `.sessbtn` staat in het vak `.views.intools`
  (Edit | Mix | Session; item `session` in `TOOL_ITEMS` zet hem aan of uit, Voice-over verbergt hem; het losse blok van
  0.231.0 tot 0.234.0 valt in `cleanZones` weg), niet in een extra venster. Commando `sessionView` wisselt naar Session en
  terug (`viewBack`), Ableton-set Tab (TEMPLATE_REV 33). `SessionView.tsx` (`sessionview.css`, teksten
  `src/i18n/sessionView.ts`): kolommen in de spoorkleur, Main rechts (sticky), stoprij met taartje, de mixer uit
  `stripsNow()` onder de kolommen (`MiniStrip`, `SendSlot` uit MixWindow), onderin het paneel van de gekozen clip of
  scène. Wat speelt/wacht tekent een beeldlus buiten React (`nowPlaying`, klassen `on`/`queued`, `--p`). Enter (toStart),
  Mod+D (duplicate), Delete (clear) en Mod+I (insertTime) gaan in Session naar `sessApi`. `SongData.session` (scènes met
  kleur, vakken: region of MIDI-blok met `bars`, `color`, `mode` trigger/gate/toggle/repeat, `quant`, `legato`, `follow`;
  `Session.quant` en `follow`). Starts (`Launch`: spoor, scène of null of `ARRANGEMENT`, maat, `every` voor Repeat)
  staan niet in het project; `expandLaunches` rolt follow actions uit (vast toeval uit spoor en plek), `bakeLaunches`
  maakt er tijdlijn van (legato-fase, repeat) en `withSession` in `nativeSpec` geeft die aan de motor. Starten op
  `nextQuant` (spelend de volgende stap, stil de stap van de cursor). Opnemen in een vak: `recordIntoSlot` (gewone opname
  met `free` bereik, `slotRec` zet het nieuwe stuk daarna in het vak). ● Rec legt bij Stop vast (één undo "Session
  record"). Alleen met de motor. Ronde 3 (8-12-2026, docs/sessionview.md): nieuw 8 scènes (`emptySession(n = 8)`, vaste
  ids), stopvierkantjes ook in de doorlopende rijen (achtergrond van `.svadd`), dubbelklik op een leeg vak van een spoor met
  instrument maakt een lege MIDI-clip (`SessionCol.midi`), vakken 20 x 100 px. Testen: `verify-sessionview.ts`, parity `session` (follow, legato, repeat),
  `.qa-out/site/sessionview.mjs`, `tests/e2e/sessionbar.mjs`, `themesweep.mjs`; beeld `.qa-out/site/sessiondemo.mjs`
  (`THEME="Session Light"`), bord ba `?set=session-6`.
- **Scripts** (4-12-2026, app 0.150.0, alles in `docs/scripting.md`; zoals ReaScript, in JavaScript): sectie Scripts in het
  sneltoetsenvenster (`ScriptsSection.tsx`): ▶, een toets per script (een toets van een commando wordt geweigerd), code
  bewerken, + New script; per computer in `ohmydaw-scripts`, vier voorbeelden (`EXAMPLES`). `src/lib/scripting.ts`:
  `runScript` draait in een blob-worker waaruit `BLOCKED` (fetch, XHR, WebSocket, importScripts, Worker, navigator ...) ook
  van de prototypes is weggehaald, code met `import` geweigerd, na 5 s gestopt; het script krijgt een kopie (`project`) en
  `ohmydaw` (API_SRC, als tekst zodat Node dezelfde code draait). `checkResult` controleert de uitkomst, dan één
  `update(..., "Script: <naam>")` (`runUserScript` in EditWindow, `ScriptHost.tsx` meldt zich via `setScriptHost` en luistert
  naar de toetsen). Een nieuwe API-functie: in API_SRC en de docs. Test: `scripts/verify-scripting.ts`, `.qa-out/site/scripting.mjs`.
  **Scripts v2** (app 0.155.0): rechten met `// @allow transport, selection` (`requestedPerms`), eerste keer `askConfirm`, onthouden
  in `UserScript.granted`, intrekken in het sneltoetsenvenster. Zonder recht geen functie in de API. Lezen is een momentopname
  (`ScriptContext.transport`, `.selected`), handelingen (`ScriptAction`: play, stop, locate, loop, select) voert `runUserScript`
  na afloop uit, gecontroleerd door `cleanActions`. Een nieuw recht: in `PERMS`, API_SRC, `cleanActions`, `SCR.perms` en de docs.
- **ARA 2** (4-12-2026, app 0.151.0, alles in `docs/ara.md`; Melodyne, RX, VocAlign): een ARA-plug-in is het eerste
  insert van een spoor en ziet alle regions van dat spoor (playback regions), één document per spoor. `plugins/src/ara/`
  (`api.rs` de C-API van de Celemony SDK 2.3 in Rust, maten nagemeten; `doc.rs` het document: bronnen via memmap, model
  bijwerken, archief). Regions wisselen mag alleen als de plug-in niet rendert: `AraUpdate` zet hem even uit. Plug-ins
  krijgen het transport (shm VERSION 8, `Player::tell_transport`; CLAP-transport, VST3 ProcessContext, AU host-callbacks).
  Motor vult bronpaden in (`engine/src/ara.rs`). Scherm: `src/lib/ara.ts`, `PluginRef.ara`, `Effect.ara.archive`,
  regionmenu "Edit in", ARA-label in de kiezer. Test-plug-in bouwen: `sh plugins/ci/ara-testplugin.sh` (zonder Xcode).
  Testen: `verify-ara.ts`, `cargo run -p ohmydaw-engine --example ara`, `-p ohmydaw-plugins --example ara` en `ara_bridge`,
  `.qa-out/site/ara.mjs`. VST3 en AU sinds app 0.153.0 (`ara::Bound` voor alle drie; VST3 IMainFactory en
  IPlugInEntryPoint2, AU properties AraF/AraE; `ara_bridge -- <.clap|.vst3|.component>`, AU via `OHMYDAW_AU_REGISTER`).
  Wat Jasper met Melodyne moet testen staat in docs/ara.md. Nog niet: één document per project.
- **Sampler** (4-12-2026, app 0.159.0, alles in `docs/sampler.md`; zoals Simpler en Quick Sampler): vierde instrumentsoort
  `{ type: "sampler", take, mode: oneshot|classic|slice, root, start, end, loop, adsr (ms), filter, gain, slices }`
  (`src/lib/sampler.ts`: `cleanSampler`, `samplerSpec`, `slicesFrom`). Motor `engine/src/sampler.rs`: `SamplerSound` in een
  `Arc` (cache `sound_for`, schijftake één keer gelezen), Hermite, lus, ADSR, RBJ-laagdoorlaat met toestand per noot
  (`UnsafeCell`, één thread per spoor), `InstrumentSpec::Sampler`; live via `LiveTargets::sounds`. `specTakes` laat de motor
  ook de take van een sampler laden. Maken: sample of take op een **spoorkop** slepen (`makeSampler`, kop licht op); venster
  `SamplerWindow.tsx` via de instrumentknop. Slice-noten vanaf 36 (C2 bij C4 = 60). Een verandering aan het rekenen: ook in
  `samplerMix` van `scripts/parity.mjs`. Testen: `sampler::`, `verify-sampler.ts`, parity variant `sampler`, `.qa-out/site/sampler.mjs`.
  **Sample-pads** (app 0.162.0): `Pad.sample` (take), `Pad.decay` (ms), `Pad.choke` (groep); in `drumPlay.ts` (`loadKitSamples`
  vóór `scheduleDrums`, `padBuffer`, `applyDecay`, choke-groepen met een eigen gain per slag). Export en kit-stem delen die code,
  dus de motor volgt vanzelf (parity variant `drumsamples`). Slepen op de padnaam (`onPadDrop`, `takeFromDrop`), rechtsklik
  Decay/Choke/Remove sample (`src/i18n/drumPads.ts`). Test: `.qa-out/site/drumsamples.mjs`.
  **Audio naar MIDI** (app 0.163.0): regionmenu-rij "To MIDI" (Melody, Drums, Chords), `convertToMidi` in EditWindow, rekenwerk
  in `src/lib/audioToMidi.ts` (`melodyNotes` uit `engine_take_pitch`, `drumNotes`/`classifyHit` op `CLASSIFY_SR` uit de
  transiënten, `chordNotes` uit Detect chords per tel, `toNotes`). Nieuw spoor eronder met één blok, één undo-stap. Test:
  `verify-audiotomidi.ts`, `.qa-out/site/tomidi.mjs`.
  **Zones** (app 0.197.0, multisample en aanslaglagen, zoals EXS24 en Kontakt): het hoofdgeluid is zone 0 (bereik in `lo`,
  `hi`, `vlo`, `vhi`), `zones` (`SamplerZone`: take, root, bereik, stuk, lus, gain) zijn er meer; een noot speelt elke
  zone waar hij in valt, opgeteld; ADSR, filter en gain voor de som. `zonesOf`/`withZones`, `spreadKeys` (Map keys),
  `layerVelocity`, `rootFromName` (ook voor een nieuwe sampler) in sampler.ts. Motor: `ZoneSpec`, `Zone`, `duration`
  kent de aanslag. Venster: kaart, tab per zone, + of slepen voegt zones toe (`addSamplerZones`). `specTakes` neemt de
  takes van de zones mee. Een verandering: ook in `samplerMix` van parity.mjs. Testen: `sampler::`, `verify-sampler.ts`,
  parity `sampler` (spoor sm4), `.qa-out/site/samplerzones.mjs`. Overvloeien en round robin (app 0.200.0): `velFade` (0 tot 64,
  helling gecentreerd op de halve grens, buitenkant hard) en `roundRobin` (zones met gelijk bereik wisselen per aanslag op
  die toets, `round_robin_counts`; live `Live.rr_count`), knoppen RR en X-fade; parity spoor sm5, `.qa-out/site/samplerrr.mjs`.
  **Polyfone aftertouch** (app 0.252.0, in docs/sampler.md): druk per toets is `Note.expr.press` (de druklijn van MPE).
  Controller soort 4 `CTL_POLY` (nummer de toets, shm VERSION 10, `rank` zet hem na de aanslag): opnemen (`parse` 0xA0,
  `polyExpr` vooraan in `mpeExpr`), .mid heen en terug (`pressSteps`), afspelen zonder MPE als alleen druk (`usesMpe` kijkt
  alleen naar bend en timbre; `usesPress`/`polyOut` in mpe.ts): CLAP en AU 0xA0, VST3 `kPolyPressureEvent`, extern 0xA0.
  Sampler: `press` { to filter|volume, amount } (rij Pressure in het venster; Filter op een open filter zet `PRESS_CUTOFF`),
  motor `SamplerPlan::with_ccs` en `Live.press`. Test: `verify-mpe.ts`, `verify-midirecord.ts`, `verify-midicc.ts`,
  `verify-sampler.ts`, motortests met `aftertouch`/`druk` in de naam, `tests/e2e/polyat.mjs`.
- **Hardware-insert** (4-12-2026, app 0.198.0, alles in `docs/hwinsert.md`; zoals I/O in Logic): effectsoort `hwinsert`
  (out, in vanaf 0, stereo, send, ret in dB, latency in ms), alleen in de app (insertmenu, `HwPanel.tsx`, regels in
  `src/lib/hwInsert.ts`, teksten `src/i18n/hwInsert.ts`). Motor `engine/src/hwinsert.rs`: volgnummer per monster van de
  rekenthread (`Renderer.seq`, `Feed.seqs`), de uitgang stuurt (`BANK.output`), de ingang zet het antwoord onder het
  volgnummer van `o - rt` (`BANK.input`), de insert leest `delay_for` later en meldt dat als latentie (PDC). Ping:
  `engine_hw_ping`/`engine_hw_ping_result`. Offline (export, freeze) ongemoeid en even ver vertraagd; geen REGION FX,
  geen presets, in de browser erlangs; een spoor met een hardware-insert is niet `parallel`. Testen: `hwinsert::`,
  `fx::tests::hardware_insert_live_en_offline`, `verify-hwinsert.ts`, `.qa-out/site/hwinsert.mjs`.
- **Automation-stand** (3-12-2026, zoals Bitwig 6): commando `autoFocus` (OhMyDAW-set Alt+A, View > "Automation follows
  touch", ook in het macOS-menu). `src/lib/autoFocus.ts`: `focusOf` maakt van een lijn een parameter los van het spoor
  (volume, pan, send naar hetzelfde doel, de n-de compressor enz.), `focusLanes` geeft per spoor de lijn. In EditWindow
  is `autoLanes` dan afgeleid (de eigen keuze blijft in `autoLanesOwn`), `onTouched` in autoLive meldt elke aanraking
  (Edit, Mix, los venster, MIDI). Zelf een baan kiezen of sluiten beëindigt de stand. `StudioState.autoFocus`. Rand om
  de Automation-knop (`.autotog.focus`). Staand bewerken heeft geen automationbanen, dus daar nog niet.
- **Plug-ins van anderen** (2-12-2026, app 0.25.0, beta; stappen in `docs/plugins.md`, Jasper: "moet
  gewoon met elke plugin werken"): crate `plugins/` (`ohmydaw-plugins`). Ze draaien in een eigen proces:
  de app start zichzelf met `--plughost <shm> <sein>` (`host_from_args` vooraan in elke `main` die de
  motor gebruikt), scannen in nog een proces (`--plugscan`, een crash wijst het bestand aan en het zoeken
  gaat door). Per buffer: geluid in gedeeld geheugen (`shm.rs`), één verzoek-atomic, POSIX-semafoor of
  Windows-event (`signal.rs`), de motor wacht hooguit 60% van de buffertijd en laat het geluid anders
  ongemoeid. Crash: de bewaker in `bridge.rs` start de host opnieuw en laadt alles met de laatst bekende
  toestand. Insert `type: "plugin"` met `plugin` (pad, id, naam) en `state` (base64) in het project;
  `Kind::Plugin` in `engine/src/fx`. Scherm: `pluginLibrary.ts` (lijst per computer, `ohmydaw-plugins`),
  insert-menu onder Plugins (alleen effecten), `engine_plugin_status` elke seconde: gemelde wijzigingen
  halen de toestand op (undo), undo zet hem terug (`pluginSetState`). Testen zonder app:
  `cargo run -p ohmydaw-plugins --example proefrit` (laden, toestand, crash), `cargo run --release -p
  ohmydaw-engine --example plugin_chain`, headless `.qa-out/site/plugins.mjs` (localStorage
  `ohmydaw-dev-engine=new` doet op localhost/mini alsof de app nieuw is). Testplug-ins op de Mini: Surge XT
  (CLAP, VST3, AU in `~/Library/Audio/Plug-Ins`). **Vensters** (0.26.0): de hoofdthread van de host is een winit-eventloop (macOS
  Accessory, Linux X11); `OpenEditor` bedt de CLAP-gui in een eigen venster (altijd boven, plek per plug-in-id
  zolang de host leeft) of laat een zwevende plug-in zelf tekenen; timers (`HostTimer`) en `request_resize`
  draaien in `tick`. Klik op een plug-in-insert opent zijn venster (`openInsert`), sluiten haalt de toestand
  op. Een nieuwe plug-in laadt meteen (`pluginPlan`), niet pas bij Play. `screencapture` vanuit een script
  ziet de vensters niet (geen schermopname-toestemming); controleren met CGWindowList. **VST3** (0.27.0, `plugins/src/vst3host.rs`):
  module laden (bundleEntry/InitDll/ModuleEntry; de bibliotheek blijft geladen), component en controller
  apart of samen, `IConnectionPoint` heen en terug, knoppen uit het venster via `performEdit` naar
  `inputParameterChanges` bij de volgende `process`, toestand als "OMV3" + component + controller, venster
  via `IPlugView` in een winit-venster (`native_parent`), `IPlugFrame::resizeView`. Id = 32 hex van de
  class-id. Linux-vensters voor VST3 (IRunLoop) nog niet. **AU** (0.27.0, `plugins/src/auhost.rs`, alleen macOS):
  AudioComponent-API (soorten `aufx`, `aumf`, id "soort:sub:maker"), render-callback voor de ingang,
  ClassInfo als binaire plist, venster via CocoaUI of `AUGenericView` (objc2; AudioUnit als `AuRef` met
  de juiste type-encoding, anders weigert objc2). Gescand via het systeem, niet via bestanden (`scanning:
  "au"`). Testplug-ins: Apple's eigen AU's. **PDC** (0.28.0): `chain_latency` telt alleen plug-ins van
  anderen (de eigen compressor kijkt 6 ms vooruit, maar de export van de browser compenseert dat ook niet);
  een spoor leest zijn regions zoveel eerder als zijn keten, die van zijn groep en de master samen (`ahead`
  in `mix_fx`), de klik met de master-latentie mee; geen vertraaglijnen. Proef: `cargo run --release -p
  ohmydaw-engine --example pdc` (tikken op dezelfde plek, export gelijk aan afspelen). **Export met
  plug-ins** (0.28.0): `BounceJob` (eigen speler, eigen host in offline-stand, buiten het motorslot),
  `engine_bounce`, `engineBounce.ts`; alleen als een project plug-ins heeft (`usesPlugins`), anders de
  gewone export. Sidechain via de tweede ingangsbus: zie **Sidechain**.
  **Linux, AUv3 en opruimen** (3-12-2026, 0.50.0): VST3 op Linux vraagt het kader om `Linux::IRunLoop` (`RunLoop` in
  vst3host.rs: fd's en timers, `tick` in de lus van de host, `clear` bij sluiten); CLAP op Linux krijgt posix-fd
  (`HostPosixFd`, `poll_fds` in `tick`). Met een venster open tikt de host elke 8 ms. AUv3: geen CocoaUI, dan
  `kAudioUnitProperty_RequestViewController` met een block (`attach_v3`, ook als het antwoord later komt; de host past
  het venster aan via `resize`); een AU met `RequiresAsyncInstantiation` laadt via `AudioComponentInstantiate`.
  Plek en maat per plug-in-id in `plugin-windows.json` (`places.rs`, in de instellingenmap van het systeem;
  `OHMYDAW_PLUGWIN_FILE`), bewaard bij bewegen en sluiten, alleen gebruikt als hij nog op een scherm ligt (op de Mac
  `inner_position`, anders schoof het venster per herstart een titelbalk omhoog). Na een crash zet de bridge de open
  vensters terug (`editors`, `open_editors`); een host waarvan de hoofdthread 30 s niet tikt zonder lopend verzoek
  wordt gestopt en herstart (`OHMYDAW_PLUGHOST_HANG_MS`); een host zonder motor stopt na 3 s ook als zijn hoofdthread
  hangt. Testen: `proefrit` (crash en bevriezen met het venster open, `WINLIST=<script>`), CI-job `plugins`
  (`plugins/ci/linux-proef.sh`: Surge XT CLAP en VST3 onder Xvfb, schermafdrukken als artifact; Surge VST3 meldt
  twee fd's bij IRunLoop, Surge CLAP gebruikt geen posix-fd, die weg is dus nog niet door een echte plug-in
  aangeroepen) en `plugins-windows`.
  AUv3 op de Mini niet echt te testen: de AudioComponentRegistrar draait daar als root zonder GUI-sessie en ziet
  extensies van iam niet. Een test-AUv3 bouwen: `plugins/ci/auv3/build.sh` (in een gewone Mac-sessie).
  Nog niet: AUv3 op een Mac met GUI-sessie nagelopen, Wayland zonder XWayland.
- **Noten bewerken in de piano roll** (4-12-2026, app 0.83.0, stap 1 van `docs/pianoroll.md`): zuivere functies in
  `src/lib/noteEdit.ts` (in `verify:theory`, `scripts/verify-noteedit.ts`), teksten `src/i18n/pianoroll.ts`, stijl
  `pianoroll.css`. Kopiëren/knippen/plakken op de muis (klembord gedeeld tussen blokken), Mod+D dupliceren op het raster,
  Ctrl/Cmd-slepen kopieert, linkerrand (5 px) verzet het begin, toets op het klavier kiest die toonhoogte, M dempt
  (`Note.mute`, `audibleNotes` slaat ze over: motor en .mid), Mod+E knipt op de muis, Mod+J voegt samen, menu op een noot
  (Chop, Legato, Length, Remove overlaps, Stretch, Reverse, Invert), aanslag typen in de kop, nieuwe noot neemt de
  laatste aanslag. Toetsen in de piano roll houden de studio-sneltoetsen tegen (`stopPropagation`). Dubbel rechts klikken
  werkt ook als het menu opzij schoof (`lastOpen` in ContextMenu.tsx). Nog niet: noot horen bij klikken. Test:
  `.qa-out/site/pianoroll1.mjs` (`DEVLOG=1` maakt het devlog-beeld).
  **Stap 2, zien** (app 0.93.0): zuivere functies in `src/lib/rollView.ts` (`scripts/verify-rollview.ts`), bewaard als
  `StudioState.rollView` (zoom `ppb`/`row`, raster met `tuplet` t/d, `color` track/vel/pitch, `fold` notes/scale, `ghosts`
  track/all). Alt+wiel zoomt verticaal, Mod+wiel horizontaal, Z (of het oogmenu) zoomt op de selectie (`fitZoom`). Raster
  1/4 tot 1/64 met knoppen T (triool) en · (gepunteerd), `gridStep`. Oogje `.preye`: kleur, vouwen (`rowsFor`: alleen rijen
  met noten of de toonladder; pijltjes en slepen stappen dan per rij), spoken (`ghostNotes`, `.prghost`: andere blokken van
  dit spoor of van alle sporen, prop `others`). Drumkit: pads als rijnamen (`drumRowNames`, prop `rowNames`). Akkoordnaam
  van de selectie in de balk (`chordOfPitches`, slash bij een andere bas). De playhead volgt per pagina. Nog niet: meerdere
  blokken tegelijk bewerken, adaptief raster, lus en markers van het blok. Test: `.qa-out/site/pianoroll2.mjs` (`DEVLOG=1`).
  **Stap 3, aanslag en controllers** (app 0.95.0): `MidiClip.cc` (banen `cc<n>` 0 tot 119, `bend` 0 tot 16383, `pressure`,
  `program`; punten `{ at, v, ramp }` in tellen van de inhoud, `ramp` glijdt vanaf het vorige punt) en `Note.rel` (release
  velocity). Rekenwerk in `src/lib/midiCc.ts` (`scripts/verify-midicc.ts`): `clipCcBeats` (alleen het venster, de waarde
  aan het begin meegenomen, glijden wordt stapjes), `ccInSeconds` voor de motor, `drawCc`/`thinCc`/`withLane`, `velTool`
  (schalen, erbij, ramp, comprimeren, willekeur met zaad). Scherm: de baan onderin kiest met zijn naam (`.pvl`, bewaard als
  `rollView.lane`): Velocity, Release velocity of een controller (`CcLane.tsx`: klik zet, slepen, Alt-klik wist,
  Shift-slepen vrije hand, Cmd/Ctrl-slepen een lijn, rechtsklik glijden/uitdunnen/wissen). Rechtsklik in de aanslagbaan:
  het gereedschap. Motor: `TrackSpec.ccs` (seconde, soort, nummer, waarde) en `NoteSpec.rel`; `shm.rs` VERSION 6 met
  `NoteEvent::Ctl` en `Off.vel`; `InstPlan` zet controllers vóór de noten en geeft bij start of sprong elke controller zijn
  waarde van daar (`default_of`, program niet). CLAP als MIDI-event, VST3 via `IMidiMapping` (tabel bij laden, als parameter
  aan het begin van de buffer), AU met `MusicDeviceMIDIEvent`; extern instrument via `OutTrack.ccs` (`Out::Short` voor twee
  bytes). Het eigen instrument kent alleen sustain: langere noten (`sustainNotes` in nativeSpec). `.mid` neemt CC's en
  release velocity mee, heen en terug. Nog niet: CC's van een keyboard live naar plug-ins (alleen sustain), opgenomen CC's
  als data, meer banen tegelijk open, CC's in het blok op de tijdlijn. Testen: `cargo test -p ohmydaw-engine instrument::
  midictl`, `--example instrument` (ook met het pedaal: CLAP, VST3, AU met `-- dls`), `.qa-out/site/pianoroll3.mjs`.
  **Stap 4, timing** (app 0.97.0): rekenwerk in `src/lib/midiTiming.ts` (in `verify:theory`, `scripts/verify-miditiming.ts`).
  `quantizeNotes` met `RollView.q` (`QuantizeSet`: sterkte, swing 0 tot 100 waar 100 een triool is, `ends` "start" of
  allebei, drempel `safe` in procent van een stap, `input`); zonder instellingen precies het oude Q. Swing en groove volgen
  de tellen van het stuk via `clipQ` (EditWindow: `qAt(clip.start) - offset * 4`), het raster blijft dat van het blok
  (`qBase`). Pijltje naast Q (`.prq`, `qMenu`): Quantize, alleen begin (ook Alt+Q, zoals FL), sterkte, swing, Move,
  Keep close, Quantize while recording, Humanize (licht, middel, sterk: tijd, aanslag en lengte, `HUMANIZE`), Groove from
  (`grooveSources` in EditWindow: andere MIDI-blokken en, met de motor, de aanslagen van audio-regions via `transientsOf`;
  `grooveFrom` gemiddelde afwijking per rasterstap in een maat, `applyGroove` met de sterkte en half de aanslag). Tijdens
  opnemen: `saveMidiTakes` kwantiseert het opgenomen blok met het raster en de instellingen van de piano roll. Test:
  `.qa-out/site/pianoroll4.mjs` (`DEVLOG=1`). Groove van een drumpatroonblok (app 0.126.0): `drumGrooveHits` in drums.ts (de
  slagen via `drumNotes`, dus met swing, accenten en padvolume, gedempte pads niet; hooguit 8 maten) staat in
  `grooveSources` als "<spoor> <maat> · <patroon>". Test: `verify-miditiming.ts`, `.qa-out/site/drumgroove.mjs`.
  Nog niet: eigen groove-sjablonen bewaren.
  **Stap 5a, invoeren** (app 0.99.0): rekenwerk in `src/lib/midiRecord.ts` (in `verify:theory`,
  `scripts/verify-midirecord.ts`). Musical typing: commando `musicalTyping` (OhMyDAW Mod+Shift+K, Logic Mod+K en dan het
  toetsen-toewijzen op Alt+K, Ableton M; TEMPLATE_REV 16), venster `MusicalTyping.tsx` onderin (stijl in pianoroll.css):
  `KeyboardEvent.code` A tot ' wit, W E T Y U O P zwart (`TYPING_KEYS`), Z/X octaaf, C/V aanslag (stappen van 20), alleen
  zonder Cmd/Ctrl/Alt/Shift en niet in een tekstveld (vangende keydown op window, voor de sneltoetsen); klikken op de
  toetsen speelt ook. Octaaf en aanslag per computer in `ohmydaw-typing`. Geluid via `engine.midiInject` op poort
  "Computer keyboard"; zolang het venster open is krijgt het gekozen spoor met een instrument de noten live
  (`midiTargetKey`), ook zonder scherp of I. Stapinvoer: knop `.prstep` in de piano roll (lijn `.prstepline`), elke aanslag
  (keyboard via `noteInput.ts`, dat MidiControl voedt, of musical typing) zet een noot van een rasterstap en schuift op;
  binnen `CHORD_MS` (60) is een akkoord op dezelfde stap; pijl rechts een rust, links terug, Backspace haalt de laatste stap
  weg, Esc stopt. Opnemen: Record-menu regel MIDI (Merge of Replace, `StudioState.midiRecMode`): Merge zet de noten in het
  MIDI-blok dat de opname raakt (`mergeTarget`, `mergeRecorded`: blok groeit, offset eerst opgemaakt, CC's mee). Test:
  `.qa-out/site/pianoroll5.mjs` (`DEVLOG=1`).
  **Stap 5b, Capture MIDI en takes per ronde** (app 0.103.0): de motor bewaart wat je speelt zolang het transport loopt,
  ook zonder opnemen (`midi_capture` aan, `RecMsg.rec`/`run` = `starts`; een nieuwe start of sprong gooit wat alleen voor
  capture was weg); `engine_midi_capture` geeft de laatste ronde als `MidiTake`. Commando `captureMidi` (OhMyDAW en
  Ableton Mod+Shift+C, Logic Shift+R; TEMPLATE_REV 17, macOS-menu Edit): blok op het gekozen spoor met een instrument,
  in een lus de lus, anders vanaf de maat van de eerste noot (`captureRange`); Merge/Replace en kwantiseren bij opnemen
  gelden ook; undo "Capture MIDI". Record-menu MIDI kent nu Takes (`midiRecMode: "takes"`): in een lus houdt het blok elke
  ronde in `MidiClip.laps` (`lapClip`), `lap` is wat klinkt (-1 alle samen); blokmenu regel Lap (1, 2, ..., All,
  `pickLap`: de klinkende ronde houdt je wijzigingen, "All" is afgeleid), badge `.mclap` op het blok. Rekenwerk in
  `midiRecord.ts` (`verify-midirecord.ts`), motortest `zonder_opnemen_alleen_voor_capture`. Test:
  `.qa-out/site/pianoroll5b.mjs` (nagebootste motor, `DEVLOG=1`). Keuze: rondes kiezen in het blokmenu, geen aparte
  banen onder het spoor.
  **Stap 6a, gereedschap op noten** (app 0.105.0): zuivere functies in `src/lib/noteTools.ts` (in `verify:theory`,
  `scripts/verify-notetools.ts`). In het notenmenu van de piano roll: Strum ↑/↓ (`strumNotes`, een kwart rasterstap per
  toon, het eind blijft), Arpeggio ↑/↓/↕ (`arpeggiate`, elk akkoord wordt een loopje op het raster tot de langste noot;
  een losse noot blijft), Flam (`flamNotes`, voorslag een kwart stap ervoor, 60% aanslag), Chord Triad/7th/5
  (`stampChords`, de noot als grondtoon, terts, kwint en septiem uit de toonsoort op die plek via `stepInKey`; 5 is kwint
  en octaaf). Strum en Arpeggio staan er alleen bij meer dan één gekozen noot. In het blokmenu "Split by pitch to tracks"
  (`splitByPitch`, `splitClipByPitch` in EditWindow): per toon een nieuw spoor onder het origineel met diens instellingen
  (effecten en sends met nieuwe id's, zonder automation en freeze), bij een kit genoemd naar de klank; het blok gaat van
  het origineel af, één undo-stap. Test: `.qa-out/site/pianoroll6a.mjs` (`DEVLOG=1`). Nog niet: logische editor.
  **Stap 6b, MIDI-effecten** (app 0.106.0): `TrackSpec.midiFx` (keten van `MidiFx`: `id`, `type`, `off`, `p` met
  getallen), rekenwerk in `src/lib/midiFx.ts` (in `verify:theory`, `scripts/verify-midifx.ts`): Arpeggiator (rate,
  ↑↓↕ of willekeurig, octaven, gate; tikken vanaf tel 0 van het blok, terug naar het begin na een stilte), Chord (uit de
  toonsoort of vaste vormen), Scale (naar de toonsoort op de plek), Velocity (schalen, verschuiven, toeval), Note echo
  (tijd, herhalingen, verval, toonhoogte) en Randomizer (kans, bereik, op de toonsoort). Deterministisch: toeval komt uit
  `chance01` van de noot zelf. **Alles wat klinkt gaat door `playedClips(song, tr, map)`**: `trackNotes` (motor, export,
  freeze, bounce), de kit in bounce.ts (`scheduleDrums`) en de afdrukken (`stemKey` van de kit, `freezeKey`, alleen met
  een keten erbij, dus oude afdrukken blijven gelijk). Een nieuwe plek die MIDI-blokken laat klinken: ook via
  `playedClips`. Per blok rekent de keten op de klinkende noten (venster en demp verwerkt); wat na het eind van een blok
  valt klinkt niet. Scherm: `MidiFxWindow.tsx` (`midifx.css`, teksten `src/i18n/midiFx.ts`), te openen via de regel
  "MIDI effects…" in het instrumentmenu (Edit, Mix, los Mix-venster); FX-merkje op de instrumentknop. "Freeze to notes"
  (`bakeMidiFx`, `bakeFx` in EditWindow) schrijft het resultaat in de blokken en maakt de keten leeg, één undo-stap.
  Keuze: de keten rekent in TypeScript op de notenlijst, niet in de motor, zodat afspelen, export en vastzetten zeker
  gelijk zijn. Test: `.qa-out/site/pianoroll6b.mjs` (`DEVLOG=1`).
  **Live door de keten** (app 0.119.0): wat je op een keyboard of met musical typing speelt gaat ook door de MIDI-effecten.
  Motor `engine/src/midifx.rs`: dezelfde zes effecten als een realtime keten op noten aan/los (arpeggiator vrij lopend
  vanaf de eerste toets, echo's en arp-noten gepland in vaste rijen, geen allocatie in de uitgang, toeval uit een eigen
  teller), per doel een `Chain` in `Live` (midiin.rs); verandert de keten of verdwijnt het doel, dan gaat alles wat hij
  liet klinken los. Het scherm stuurt de keten mee in `engine_midi_targets` (`MidiTarget.fx`, `liveFxSpec` in
  midiFx.ts: vier getallen per effect al omgerekend, toonsoort als twaalf bits en het tempo op de cursor). Een plug-in
  krijgt de noten per buffer (frame 0). Een extern instrument met een keten (app 0.129.0): het doel staat dan ook in de lijst
  (`LiveTarget.ext`, `Dest::External`), de noten gaan als `ExtEv` (met de tijd waarop ze weg moeten) naar de uitgaande
  MIDI-thread (`LiveExt` in midictl.rs: op tijd sturen, onthoudt wat klinkt en laat los als het doel verdwijnt), en
  `Thru.notes` is dan uit: controllers blijven rechtstreekse doorvoer. Zonder keten blijft de doorvoer zoals hij was
  (geen extra vertraging). Testen: `cargo test -p
  ohmydaw-engine midifx` en `live_door_de_midi_effecten`, `verify-midifx.ts`, `.qa-out/site/midifxlive.mjs`.
  **Echostaart** (app 0.120.0): wat de keten na het eind van een blok laat klinken (note echo, de laatste arp-noot) klinkt
  uit. `playedClips` zet dan `MidiClip.tail` (tellen na het eind, alleen op dat resultaat, nooit bewaard) en
  `audibleNotes` laat het venster zo lang doorlopen, dus motor, export, kit en freeze volgen vanzelf. "Freeze to notes"
  maakt het blok tot de maat waarin de staart ophoudt (`bakeMidiFx`). Test: `verify-midifx.ts`, `.qa-out/site/echotail.mjs`.
  **Muis per handeling op MIDI-blokken** (app 0.121.0): `MidiClip.tsx` leest `mouseHolds` zoals regions en drumblokken:
  `free` (los van het raster), `slip` in het midden (inhoud schuiven via `offset`, het blok blijft staan) en `stretch` op
  een rand (de noten rekken mee, `stretchClip` in midi.ts: noten, expressie, controllers en lusrondes vanaf het begin van
  het venster). Test: `verify-clipalias.ts`, `.qa-out/site/midimouse.mjs`.
  **Stap 7, MPE en note expression** (app 0.111.0): `Note.expr` (`bend` in halve tonen, `press` en `timbre` 0 tot 127, punten
  `{ at, v }` in tellen vanaf het begin van de noot, recht ertussen). Rekenwerk in `src/lib/mpe.ts` (in `verify:theory`,
  `scripts/verify-mpe.ts`): `mpeOut` geeft elke noot een eigen ledenkanaal (2 tot 16, het kanaal dat het langst vrij is),
  zet op het begin de beginwaarden (bend, kanaal-aftertouch, CC 74) en schrijft de lijnen uit per 1/32 tel, alleen waar
  de waarde verandert; vooraf `mpeConfig` (RPN 6 = 15 op kanaal 1, RPN 0 = 48 op de leden). `trackNotes` in nativeSpec.ts
  gebruikt het voor plug-ins en externe instrumenten zodra een klinkende noot expressie heeft (`usesMpe`); de eigen synth
  negeert het. Motor: `NoteSpec::ch`, een controller draagt zijn kanaal in de soort (`soort | kanaal << 4`); shm VERSION 7
  stuurt het kanaal als voorvoegsel-event (`pack_chan`, geldt voor het volgende event), oude apps negeren het. CLAP en AU
  krijgen gewone MPE op het kanaal, VST3 note expression (`noteId` = kanaal; bend als `kTuningTypeID`, druk
  `kExpressionTypeID`, CC 74 `kBrightnessTypeID`), externe MIDI telt het kanaal van de noot bij dat van het spoor op.
  Scherm: in de baankeuze onderin de piano roll "Note expression" met Pitch, Pressure, Timbre (per note): de lijn van de
  eerst gekozen noot als controllerbaan (`EXPR_LANES` in PianoRoll.tsx, bend getoond in 14 bits), zijn stuk licht op
  (`.prxspan`); de bocht staat ook over de noot in het raster (`.prbends`, een rij per halve toon). Test:
  `.qa-out/site/pianoroll7.mjs` (`DEVLOG=1`).
  **MPE opnemen** (app 0.125.0): de motor bewaart het kanaal van elke noot en controller (`LiveMsg.ch`, `RecNote.ch`,
  `RecCc.ch`); `mpeExpr` in midiRecord.ts maakt van een opname op twee of meer kanalen lijnen per noot: pitch bend
  (bereik `MPE_BEND`), kanaal-aftertouch en CC 74 op het kanaal van een klinkende noot (tot 1/256 maat voor de aanslag)
  worden `Note.expr`, in tellen vanaf de noot; zonder klinkende noot vallen ze weg, de rest (modwiel, sustain) blijft een
  baan. Eén kanaal: niets verandert. `recordedClip` neemt `expr` mee (een noot die net voor het blok begon houdt zijn
  laatste waarde op het begin). Ook Capture MIDI. Test: `verify-midirecord.ts`, `mpe_kanalen_opnemen`, `.qa-out/site/mperec.mjs`.
  **Generators en transforms** (app 0.113.0, zoals Ableton 12): `src/lib/noteGen.ts` (in `verify:theory`,
  `scripts/verify-notegen.ts`). Generators over het hele blok (venster van het blok): Rhythm (euclidisch, `euclid`, op
  één toon, accent op de eerste slag), Seed (willekeur met vaste seed, `rng` mulberry32, op de toonsoort), Stacks
  (akkoordreeks uit de toonsoort, `PROGRESSIONS`, drieklank of septiem, stemvoering met de kleinste beweging). Venster
  `NoteGenWindow.tsx` (sterknop `.prgen` in de balk van de piano roll, stijl uit `midifx.css`, knoppen per computer in
  `ohmydaw-notegen`): Generate vervangt wat in het blok begint (Rhythm alleen zijn eigen toon, zodat je drums per klank
  opbouwt, `applyGenerated`), Add komt erbij; elke keer één undo-stap, de nieuwe noten gekozen. Transforms in het
  notenmenu (twee of meer gekozen): Connect (gaten vullen met laddertonen richting de volgende noot, `connectNotes`) en
  Recombine (toonhoogtes draaien, omkeren of schudden, ritme blijft, `recombineNotes`). Test: `.qa-out/site/notegen.mjs`
  (`DEVLOG=1`).
  **Clip aliases** (app 0.115.0, zoals Bitwig): `MidiClip.link`; blokken met dezelfde koppeling delen noten, controllers en
  lusrondes, plek, lengte en offset blijven per blok, ook over sporen heen. `src/lib/clipAlias.ts` (in `verify:theory`,
  `scripts/verify-clipalias.ts`): `syncAliases(prev, next)` draait in `update()` van EditWindow (ook in een extra
  venster) en zet de inhoud van het gekoppelde blok dat veranderde in al zijn aliassen, dus elke bewerking werkt
  vanzelf. Een nieuw blok met een koppeling maar zonder `fresh` (gewone kopie, knippen, plakken) wordt los; een
  koppeling met één blok verdwijnt. Blokmenu: "Duplicate as alias" (`makeAlias`, direct erachter) en "Make unique"
  (`makeUnique`). Schakeltje `.mclink` in de naam (MidiClip.tsx, `linkCount`). Test: `.qa-out/site/clipalias.mjs`.
  **Expression maps** (app 0.136.0, zoals Cubase, stap 8 van `docs/pianoroll.md`): articulaties per noot. `TrackSpec.artMap`
  (`src/lib/articulation.ts`: per articulatie keyswitch-noot met aanslag, CC met waarde, programma, kanaal; sjablonen
  `ART_TEMPLATES`), `Note.art` (id; zonder de eerste van de map). `articulate` zet bij elke wissel (en aan het begin van
  elk blok) op hetzelfde moment de keyswitch als korte noot en CC/programma als controllers; `nativeSpec` doet dat voor
  een plug-in of extern instrument (`notesInSeconds(..., true)` geeft `art` door, `audibleNotes` ook), niet bij MPE;
  `freezeKey` kent de map. Venster `ExpressionMapWindow.tsx` (`artmap.css`, teksten `src/i18n/articulation.ts`) via
  "Expression map…" in het instrumentmenu; in de piano roll rij Articulation in het notenmenu, label `.prart` op de
  noot. Stilstaand rekent de studio het arrangement pas bij Play. Testen: `verify-articulation.ts`, `.qa-out/site/artmap.mjs`.
- **Notatie** (4-12-2026, app 0.156.0, stap 2 van `docs/notatie.md`; plan en keuzes daar): een MIDI-blok als partituur op
  de plek van de piano roll, wisselen met Piano roll|Score in de kop (`RollView.mode`, per project). De noten blijven
  `MidiClip.notes`; notatie is weergave. Rekenwerk zonder React in `src/lib/notation/`: `spell.ts` (laddertonen uit
  `scaleSpelling`; anders verhoogde 6 en 7 in mineur als kruis, stijgend kruis, dalend mol, zonder richting #1 b3 #4 b6
  b7 in majeur en b2 #3 #4 in mineur; geen dubbel voorteken als het anders kan; Cb/Fb/E#/B# als losse toon pas vanaf
  vijf voortekens; voortekens per maat en octaaf), `rhythm.ts` (weergave-kwantiseren zoals Display Quantize: raster,
  triolen per tel, clean, geen overlap; splitsen op midden, tel, raster; rusten zonder punt over tellen; waardestrepen
  per tel), `layout.ts` (sleutels, plek op de balk, voortekening, maten uit de tempokaart via `clipBars`), `score.ts`
  (`buildScore`, `moveDiatonic`, `TrackScore`). `Note.spell` is een zelf gekozen letter (0 C tot 6 B), weg bij een
  andere toonhoogte. `TrackSpec.score`: balk (Auto, Treble, Bass, Piano met splitsing op C4, Guitar en Bass guitar met
  8vb), raster 1/4 tot 1/32, triolen, clean. Tekenen: `ScoreEditor.tsx` (SVG, lineair zoals de tijdlijn, glyphs uit
  Bravura `public/fonts/bravura.woff2`, OFL), `score.css`, teksten `src/i18n/score.ts`. Klik zet een noot (lengte van de
  laatste), slepen over de toonladder (Alt vrij in de tijd), pijlen een stap (Alt halve toon, Mod octaaf), cijfers 7 tot
  2 hele tot 32ste (zoals Dorico), punt, menu "Spell as", Delete. Testen: `verify:theory` (`scripts/verify-notation.ts`,
  alles met de hand uitgeschreven), `.qa-out/site/score.mjs` (`DEVLOG=1`).
  **Tab** (app 0.157.0, stap 3): knop Tab in de kop (Off, With notation, Tab only; Capo; stemming uit `TUNINGS`), in
  `TrackScore.tab`/`tuning`/`capo`. `src/lib/notation/tab.ts`: snaar 1 is de hoogste, fret vanaf de capo
  (`stringPitches`, `positions`); `assignTab` is een kortste pad over grepen (elke toon een andere snaar, span hooguit 4
  frets zonder open snaren, kosten: verschuiven van de hand plus 0,1 per fret plus 0,3 per span). `Note.tab` {s, f} is
  een eigen keuze en telt alleen zolang hij de toonhoogte geeft; een andere toonhoogte in de notatie haalt hem weg
  (`unspell`). Editor: klik op een getal en typ de fret (twee cijfers binnen 800 ms), Alt+Shift+pijl een andere snaar
  met hetzelfde geluid (`otherString`), klik op een lege snaar een open noot. Met tab en balk Auto de sleutel van het
  instrument (gitaar/bas 8vb). Testen: `scripts/verify-tab.ts` (in `verify:theory`), `.qa-out/site/tab.mjs` (`DEVLOG=1`).
  Ritme onder "Tab only" (app 0.161.0, notatielijst 2 stap 1): `src/lib/notation/tabRhythm.ts` (`tabRhythm` per maat: steeltje
  geen/kort/heel, vlaggetjes, punt, rusten, triolen; `beamSegments`, ook gebruikt door de notenbalk), getekend onder de
  onderste snaar zoals Guitar Pro (`data-dur`, rusten `data-rest`). Een boog houdt zijn steeltje, zonder getal.
  Twee stemmen (app 0.164.0, stap 2): `Note.voice` (1 of 2, eigen keuze) en `TrackScore.voices` (knop `.scvoices`: vanzelf
  scheiden met `splitVoices` in score.ts: begint een noot terwijl een eerder begonnen noot nog klinkt, dan gaat de lagere
  naar stem 2). `buildScore(..., { voices })` rekent per stem en zet in een maat met stem 2 `StaffEvent.voice` en vaste
  steeltjes (1 omhoog, 2 omlaag); een maat zonder stem 2 blijft gewoon. Editor: V zet de gekozen noten in de andere stem,
  menu op een noot Voice Auto/1/2, rusten hoger en lager, stem 1 een kop opzij bij een secunde. Koppen hebben een eigen
  klikvlak (`.hhit`): het tekstvak van een glyph ving klikken op andere koppen. MusicXML: per balk voice 1+4n en 2+4n
  met een backup; lezen: de eerste stem van een balk is 1, elke andere 2. Guitar Pro: de tweede stem van alphaTab is
  stem 2. Tab only toont het ritme van stem 1. Testen: `verify-notation.ts`, `verify-musicxml.ts`, `verify-gp.ts`,
  `.qa-out/site/voices.mjs` (`DEVLOG=1`).
  Dynamiek en articulaties (app 0.165.0, stap 3): `src/lib/notation/dynamics.ts`. De aanslag is de waarheid: banden pp < 41,
  p < 57, mp < 72, mf < 88, f < 104, ff (`dynOf`; `DYN_VEL` pp 33 tot ff 112). `dynamicsOf`: teken bij de eerste noot en
  waar het niveau wisselt en twee aanslagen blijft (of op de laatste); een rij van 3+ aanslagen met stappen van 3+ en
  samen 12+ wordt een crescendo/decrescendo; alles even hard geeft niets. Editor: tekens `.dyn` (`data-dyn`) en
  haarspelden `.schair` (`data-pin`) onder de bovenste balk, menu Dynamic op een noot zet de aanslag van de gekozen
  noten, knop `.scdynbtn` (mf) zet ze uit (`TrackScore.dynamics: false`). Articulaties uit `TrackSpec.artMap` via de
  naam (`artMark`: staccato, staccatissimo, accent, marcato, tenuto, tremolo; pizz. en arco als tekst, `artTexts`).
  MusicXML: `direction` tussen de noten van stem 1 vlak voor zijn noot (met een offset vooraan de maat zette alphaTab
  alles op het laatste teken), articulaties in `notations`; lezen zet de aanslag uit het laatste teken als een noot geen
  `dynamics`-attribuut heeft. Guitar Pro: dynamiek per slag gaat mee naar de TAB-balk. Testen: `verify-dynamics.ts`,
  `verify-musicxml.ts`, `verify-gp.ts`, `.qa-out/site/dynamics.mjs` (`DEVLOG=1`).
  Liedtekst (app 0.166.0, stap 3b): `Note.lyric` is één lettergreep, met "-" aan het eind als het woord doorloopt; op de
  bovenste noot van elk begin in stem 1 van de bovenste balk (`lyricOn` in ScoreEditor), onder de dynamiek (`.sclyr`,
  `data-lyr`, streepjes `.sclyr.hy`). L op een noot opent het veld `.sclyrin` (spatie/Tab volgende, "-" volgende in het
  woord, Shift+Tab terug, Backspace leeg wist en gaat terug, Enter klaar; `data-noemoji`), dubbelklik bewerkt. Notenmenu:
  Lyric…, "Lyrics from" (een notitie uit het Notes-paneel: prop `docs={data.notes}` van EditWindow; `syllables` splitst
  op spaties en "-", "_" slaat een noot over, kopjes en [haken] tellen niet), Clear lyrics. Rekenwerk in
  `src/lib/notation/lyrics.ts`. MusicXML `lyric number="1"` met `syllabic`; Guitar Pro via alphaTab kent alleen tekst per
  slag, dus het streepje gaat in de tekst. Testen: `verify-lyrics.ts`, `verify-musicxml.ts`, `verify-gp.ts`,
  `.qa-out/site/lyrics.mjs` (`DEVLOG=1`). Nog niet: meer coupletten, verlengstrepen.
  Afdrukken en PDF (app 0.167.0, stap 4): titelmenu "Print score…" (`printScore` in `ScorePrint.tsx`, lui geladen): elke
  partij (`songToXml`) als één blok tot de laatste maat met muziek, A4, schaal 0,7 (`PRINT_SCALE`, regel `PRINT_WIDTH`
  eenheden), titel boven de eerste partij, elke partij een nieuwe pagina. Maten per regel: `breakSystems` en `printPpq` in
  `src/lib/notation/pages.ts` (`barFixed` deelt ScoreEditor voor zijn maatbreedtes). ScoreEditor prop `print` ({ from, to,
  ppq, scale }) tekent alleen die maten als `svg.scsys` (sleutel en voortekening aan het begin van elk systeem). De
  printfunctie verdeelt de pagina's: `@media print` in score.css toont alleen `.scoreprint` (de selectors daar zijn
  `:is(.studio .proll.score, .scoreprint)`). In de app commando `print_window` (`src-tauri/src/print.rs`,
  `WebviewWindow::print`: printvenster van het systeem met "Bewaar als PDF"), anders `window.print`. Testen:
  `verify-pages.ts`, `.qa-out/site/print.mjs` (`DEVLOG=1`; telt de pagina's van `page.pdf`).
  Partituur, paginanummers en menu (app 0.171.0, notatielijst 3 stap 1): `printLayout` geeft de partijen en de systemen van
  de partituur (`FullSystem`, eerste systeem met ruimte `NAME_W` voor de hele namen, daarna `SHORT_W` en `shortName`).
  Pagina's zelf verdeeld: `paginate` in pages.ts (blokken met `h`, `newPage`, `keepNext`); ScorePages tekent eerst
  verborgen, leest `height`, `data-st` en `data-sb` van elke `svg.scsys`, en zet dan vakken `.scpage` (`PAGE_H` 1000)
  met `.scpageno` per deel geteld. Accolade en namen in `.scfull` (svg `.scbrace`). `print.align` laat een drumbalk de
  ruimte van de voortekening houden (los niet, en `breakSystems` rekent dan zonder). macOS-menu File > Print score…
  (`file:printScore`, handler in EditWindow).
  Coupletten en verlengstrepen (app 0.172.0, notatielijst 3 stap 2): `Note.verses` (midi.ts, couplet 2 en verder; couplet 1
  blijft `lyric`), `verseOf`/`setVerse`/`verseCount`/`versesFrom`/`extenders` in lyrics.ts. Een lettergreep op "_" houdt
  aan tot het laatste begin zonder tekst erna. Editor: `lyr.v` is het couplet, pijl omlaag/omhoog wisselt, "_" slaat de
  volgende noot over; regels `LYR_LINE` onder elkaar met "1." "2.". MusicXML `lyric number` per couplet plus `<extend/>`,
  Guitar Pro `beat.lyrics`. Elke plek die noten kopieert neemt `verses` mee (songXml, partNotes, ScorePrint). Testen:
  `verify-lyrics.ts`, `verify-musicxml.ts`, `verify-gp.ts`, `.qa-out/site/verses.mjs` (`DEVLOG=1`).
  Ghost notes, flams en roffels op drums (app 0.173.0, stap 3): `drumGestures` in `src/lib/notation/drums.ts` maakt ze uit de
  noten (aanslag tot `GHOST_VEL` 40; zachtere slag tot `FLAM_Q` ervoor; drie of meer gelijke slagen tot 1/8 uit elkaar),
  de noten blijven gewoon `MidiClip.notes`. Menu Ghost note, Flam (`flamHit`), Roll (`rollHits`). Drumpatroonblokken in
  notatie via `patternScoreNotes` (echte stappen, geen vaste zestiende). MusicXML en Guitar Pro heen (alleen MusicXML)
  en terug. Testen: `verify-drumscore.ts`, `verify-musicxml.ts`, `verify-gp.ts`, `.qa-out/site/drumgest.mjs` (`DEVLOG=1`).
  Voorteken per noot (app 0.174.0, stap 4): `Note.accShow` ("show", "paren", "hide"; `forcedAcc` in score.ts na de regels,
  verbergen laat de stand van de maat staan), menu Accidental op een noot (niet op drums). MusicXML schrijft wat getekend
  wordt; de lezer vergelijkt het getoonde teken met onze regels (`settleAccidentals`, met de echte maatgrenzen) en maakt
  van een verschil een eigen keuze. Elke plek die noten kopieert neemt `accShow` mee. Testen: `verify-cautionary.ts`,
  `verify-musicxml.ts`, `.qa-out/site/accshow.mjs` (`DEVLOG=1`).
  Het vervolg van een boog houdt de spelling van zijn begin (app 0.175.0, stap 5, `prevHeads` in `voiceEvents`), ook in een
  nieuwe toonsoort; daarvoor werd Ab achter de maatstreep G#. Gevonden met een rondgang van willekeurige stukken door
  MusicXML (schrijven, lezen, weer schrijven moet hetzelfde bestand geven). Test in `verify-cautionary.ts` en `verify-musicxml.ts`.
  Unisono bij inlezen (app 0.201.0): de MusicXML-lezer houdt per balk, stem en toon een rij open bogen (`open` in musicxml.ts),
  een vervolgnoot pakt die op dezelfde snaar, anders de eerste; twee gelijke noten in een akkoord houden zo elk hun boog.
  Test `verify-musicxml.ts`, `.qa-out/site/unisontie.mjs`.
  Drums (app 0.169.0, stap 5, uitleg in docs/notatie.md onder Drums): sleutel `perc` en balk `drums` (layout.ts; geen
  voortekening). `src/lib/notation/drums.ts`: `DRUM_PLACES` (GM-noot naar plek, kop x/circleX/diamond, open hihat,
  stem 2 voor de voeten), `drumAtStep` (plek naar klank, gelijk: de hogere), `drumStepMove`. `buildScore` zet op een
  percussiebalk plek en kop (`Head.drum`), stemmen uit de map (een eigen `Note.voice` wint), geen voortekens; een maat
  met alleen handen houdt de steeltjes omhoog. ScoreEditor: een spoor met de kit krijgt de balk vanzelf, knop Drums,
  koppen `DRUM_HEAD`, rondje `[data-open]`, klikken en pijltjes per klank. MusicXML: `<unpitched>`, `<instrument>` per
  klank, `midi-unpitched` op kanaal 10, `<notehead>`, `<open/>`; lezen via het instrument of de plek. Guitar Pro:
  percussiesporen via `realValue` van alphaTab. `songToXml` neemt kit-sporen mee met hun patroonblokken (`drumNotes`,
  zestienden), dus ook export en afdrukken; een geïmporteerde drumpartij komt op een spoor met de kit
  (`defaultKit`). Testen: `verify-drumscore.ts`, `verify-musicxml.ts`, `verify-gp.ts`, `.qa-out/site/drumscore.mjs`
  (`DEVLOG=1`).
  Waarschuwingsvoortekens en schuine strepen (app 0.170.0, stap 6; notatielijst 2 is daarmee af): `cautionaryInBar` in
  spell.ts (voorteken op dezelfde letter en octaaf in de maat ervoor: de eerste noot daarvan krijgt zijn voorteken
  tussen haakjes; vervolg van een boog telt als de eerste), `Head.caut`, getekend met U+E26A/U+E26B, MusicXML
  `cautionary="yes" parentheses="yes"`. `Note.slash` (midi.ts): een stuk waarvan alle noten `slash` zijn staat als
  streep op de middelste lijn, steeltje omhoog, telt niet mee voor voortekens; `/` of "Rhythm slashes" in het menu
  (`toggleSlash`, het hele akkoord). Koppen `SLASH` met gemeten breedtes, rechts tegen het steeltje. MusicXML
  `<notehead>slash</notehead>` met de echte toonhoogte; Guitar Pro via `beat.slashed` (writeGuitarPro zet het uit de
  notestijl van alphaTab). Testen: `verify-cautionary.ts`, `verify-musicxml.ts`, `verify-gp.ts`,
  `.qa-out/site/cautionary.mjs` (`DEVLOG=1`).
  **MusicXML** (app 0.158.0, stap 4): `src/lib/notation/musicxml.ts` (`writeMusicXml`, `readMusicXml`, `readMxl`; divisions
  48; schrijft wat `buildScore` tekent, tab als `technical` met stemming en capo in `staff-details`, fret vanaf de capo)
  en `songXml.ts` (`songToXml`: sporen met MIDI-blokken zonder drumkit, maten en tempo uit de kaart, geen ramps;
  `partNotes`; `adoptXmlTiming` alleen in een leeg project op maat 0). Export in het titelmenu (`exportMusicXml` in
  EditWindow), import door een .musicxml/.xml/.mxl op een spoor te slepen of via + New track (`importMusicXmlFile`,
  zoals `.mid`: eerste part op dit spoor, de rest op nieuwe sporen; spelling als `Note.spell`). Beide lui geladen.
  Testen: `scripts/verify-musicxml.ts` (in `verify:theory`, ook een rondgang en .mxl), `.qa-out/site/musicxml.mjs`.
  Sinds 0.160.0 schrijft hij tab als een eigen TAB-balk (TAB-sleutel, `staff-lines`, dezelfde noten met snaar en fret) en
  het MIDI-instrument; de lezer zet snaar en fret van een TAB-balk op de noot van de notenbalk.
  **Guitar Pro** (app 0.160.0): `src/lib/notation/gp.ts` met alphaTab 1.9.0 (`@coderline/alphatab`, MPL-2.0, ongewijzigd, alleen
  lezer en schrijver, lui geladen; in THIRD-PARTY-LICENSES.md). `readGuitarPro` (GP3 tot GP8 naar dezelfde `XmlOut` als
  MusicXML; alphaTab telt snaar 1 als de laagste; tab alleen bij `showTablature`; drums niet) en `writeGuitarPro` (ons
  MusicXML via alphaTab naar GP7, notenbalk plus TAB-balk wordt één balk). Importeren: .gp/.gpx/.gp3-5 slepen (zelfde
  `importMusicXmlFile`); exporteren: titelmenu "Export as Guitar Pro…". Testen: `scripts/verify-gp.ts` (in
  `verify:theory`), `.qa-out/site/guitarpro.mjs` (`DEVLOG=1`).
- **Piano roll op de toonsoort en Detect chords** (4-12-2026, app 0.77.0, alles in `docs/chords.md`; Bitwig 6 en
  Chord ID in Logic 12). Toonsoort: knop `.prkeybtn` in de balk van de piano roll (`StudioState.midiKeySnap`), toonsoort
  per stuk van het blok uit de delen (`keySegments`, `src/lib/keySnap.ts`): rijen gemarkeerd (`.prscale`), noten erbuiten
  `.oos`, klikken/slepen/pijltjes per laddertoon (slepen houdt een akkoord diatonisch: `scaleSteps`, `stepInKey`), Q ook
  op toonhoogte (`fitToKey`), Alt vrij. Akkoorden: regel "Detect chords" (Per bar / Per beat, `kind: "choice"`) in
  spoorkop, regionmenu en strook (Mix), commando `detectChords` (Track-menu, FORWARDED). `detectChordsFor` in EditWindow:
  `renderStem` droog, `chromaParts` (zelfstandige functie, als tekst in een blob-worker: `chordWorker.ts`; nooit
  `new Worker(new URL(...))`, die kwam in de statische build als los `.ts`-bestand mee), Viterbi `decode` in
  `src/lib/chordDetect.ts`; naam moet door `parseChord` terug. Per tel: `Bar.beats` (`at` in kwartnoten; `setChords`
  wist ze). Overschrijven met `askConfirm`, één undo. Gemeten: 98,6% / controlereeks 96,9% (`scripts/verify-chords.ts`
  in `verify:theory`, ook `verify-keysnap.ts`). Tests: `.qa-out/site/keysnap.mjs`, `chordid.mjs`.
- **Geen browsermenu in de studio** (`Hotkeys.tsx`); eigen menu's via
  `ContextMenu.tsx`: Click (accent, alleen bij opnemen, volume), Count In (1, 2
  of 4 maten, alleen bij opnemen) en regions.
- **Meerdere toetsen per commando** (`Bindings` is een lijst). Mod+, opent
  Voorkeuren, Delete en Backspace wissen, Tab wisselt Edit en Mix, Ctrl/Cmd +
  scrollwiel zoomt rond de muis. TAP zet de tapmodus aan en uit.
- **Browser** (3-12-2026, app 0.69.0, Jasper: "files browser als apart ding ... zoals in ableton"; alles in `docs/browser.md`):
  een eigen paneel `browser` (vierde `PanelId`, `PANEL_HOME` links, standaard dicht, breedte `PANEL_WIDTHS.browser`), in
  Edit en in Mix (`browserPanel` in EditWindow; in Mix `.main.mixmain` met een `PanelRail only={["browser"]}`). Tonen:
  View, AppMenu `view:browser`, commando `toggleBrowser` (OhMyDAW Mod+B, Ableton Mod+Alt+B, Logic F, Pro Tools Alt+;,
  REAPER Mod+Alt+X; TEMPLATE_REV +1), de rand. `Browser.tsx`: links plekken (Clips van het project, Instruments,
  Audio Effects, Plug-ins alleen met `enginePlugins()`, dan de samplemappen, + voegt een map toe), rechts de boom met
  zoeken bovenaan (zoeken gaat over alles, in kopjes per bron). Onderin voorluisteren: golfvorm, ▶, Auto (koptelefoon),
  volume; een instrument of effect toont zijn formaten (CLAP/VST3/AU). Toetsenbord: pijltjes, rechts/links klappen of
  wisselen tussen plekken en lijst, Enter zet erin, spatie luistert, een letter zoekt, Esc. Slepen: `SAMPLE_DRAG`,
  `TAKE_DRAG`, `DEVICE_DRAG` (json `BrowserDevice`, `src/lib/browserItems.ts`, eigen sleepbeeld `dragImage`). Neerzetten:
  op een spoor (lijn waar het landt, `dropBar`), op de lege plek onder de sporen (`dropOnNewTrack`: nieuw spoor) of op een
  strook in Mix (`MixWindow` `canDrop`/`onDropOn`, `dropOnStrip`); `applyDevice` zet een instrument of effect. **Mappen**:
  `src/lib/sampleLibrary.ts`; in de app (vanaf 0.69.0) kiest de app de map zelf en leest hij van schijf
  (`src-tauri/src/samples.rs`, `samples_*`, `sample-roots.json`, alleen binnen gekozen mappen); Chrome/Edge onthouden de
  map (File System Access, vak `folders`), elders een gewoon mapvenster voor deze sessie. Files staat niet meer in het
  zijpaneel (een bewaard tabblad `files` opent Clips). Test: `.qa-out/site/browser.mjs` (`BASE=` voor een andere server).
- **Browser, ronde 3 en de paneelkop** (9-12-2026, alles in `docs/browser.md`; Jasper: label-plek zonder uitleg, speler
  "soms wel en soms niet", paneelkop met × "echt heel lelijk"): plekken onder kopjes Collections (alle zeven), Categories,
  Places met "Add folder"; zoekveld in de paneelkop (`head` van `Browser`, `.bph`); de speler staat er altijd. Een rij van
  een clip heet `bclip`: **nooit de klasse `clip` buiten de tijdlijn** (`.studio .clip` is een region, `position: absolute`).
  Elke paneelkop (`[data-panel] > .ph`, `.dtab`) is vlak met een kaal × dat bij aanwijzen verschijnt (blok "Paneelkop"
  onderaan studio.css). Bord `ba ?set=browser-2`.
- **Customize is een stand** (9-12-2026, docs/customize.md ronde 5; Jasper: "het moet gewoon een soort mode zijn ... in
  realtime customisen"): het paneel zit vast rechts, de studio schuift opzij en werkt door (`setCustomizeMode`,
  `html.cz-mode`), de echte balk is aan te passen (klik aan/uit, slepen verplaatst; `czDown` in EditWindow, `data-tbi`,
  `data-off`). Ook de echte spoorkoppen (`czPart`, `data-thp`) en de vakken van de mixerstroken zijn dan aan- en uit te
  klikken. Geen nagebootste voorbeelden meer in het paneel. Test `tests/e2e/czmode.mjs`.
- **Eén Customize-venster** (5-12-2026, app 0.224.0, alles in `docs/customize.md`; Jasper: "dit in 1 scherm"): `CustomizeWindow.tsx`
  (getekend door StudioMenus, niet modaal, Esc sluit), onderdelen Layout, Toolbar (`ToolbarCustomizerBody`), Tracks
  (`TracksCustomizer.tsx`), Mouse, Keys (`HotkeysPanel noMouse`), Theme (`ThemeSection.tsx`, voor de thema-sessie),
  Preferences. De oude losse vensters en het Preferences-venster bestaan niet meer. Openen: `openCustomize(onderdeel?, toggle?)`
  (`src/lib/customize.ts`); commando `customizeLayout` heet "Customize", `preferences` en `hotkeys` openen hun onderdeel;
  rechtsklik > "Customize…" op de balk (Toolbar) en een spoorkop (Track headers). EditWindow meldt zich met
  `setCustomizeHost` (workspace op het project, "Drag panels…" zet de oude sleepstand aan). Workspace bewaren, delen en
  gedeelde bekijken staan alleen in Customize (het View-menu wisselt alleen); sinds 10-12-2026 als vaste balk bovenin
  (`WorkspaceBar`: keuzelijst plus bewaren, delen, gedeelde bekijken, weggooien), geen eigen onderdeel meer (Jasper: "behoort
  die indeling niet gewoon tot Workspace"): alles eronder hoort bij die workspace. Edit-menu in de
  kopbalk (`EditMenu.tsx`, Undo, Redo, Undo History) in Edit en Mix gelijk. Test: `tests/e2e/customize.mjs`.
  **Ronde 2** (6-12-2026, app 0.234.0, Jasper: "je kan helemaal niet zien wat je precies veranderd", track header-dingen
  stonden onder Theme): **één plek per instelling**, tabel in docs/customize.md. Spoorkop (kant, Density, Buttons, Track names,
  Track color) onder Track headers, accent onder Theme, Scrolling onder Preferences; Layout houdt Start from, panelen en
  export/import. Elke instelling heeft `data-setting` in precies één onderdeel en een regel in `settingsIndex`
  (CustomizeWindow.tsx): een nieuwe instelling krijgt beide, anders faalt customize.mjs. Keuzes waren tegels met een
  natekening (`MiniStudio`); sinds ronde 4 (hieronder) knoppen plus het echte voorbeeld.
  Zoekveld bovenin, Reset naast de titel (`RESETS`). Bord `ba ?set=customize-5`.
  **Tracks** (0.235.0, Jasper: "TRACKS maken in customize met EDIT TRACKS en MIXER TRACKS"): onderdeel `headers` heet Tracks
  (`TracksCustomizer.tsx`), tabs Edit tracks (spoorkop, knopvolgorde `Look.btnOrder`, onderdelen, regions, tijdlijn, piano roll)
  en Mixer tracks (`Look.mixWidth`, `mixOrder`, `mixHide`); per tab presets per DAW (`src/lib/trackPresets.ts`), een DAW-thema
  zet de preset van zijn DAW. Theme houdt alleen kleuren en accent. Een nieuw vak in de mixerstrook: in `MIX_SECTIONS` en de
  `order`-regels in themes.css.
  **Ronde 4, rustig en eerlijk** (8-12-2026, Jasper: "dit is nu echt 1 grote chaos en de voorbeelden lijken volgens mij nog niet
  eens op hoe het er echt uit ziet"; alles in docs/customize.md): één kolom per onderdeel, groepen met een kopje (`Group`),
  rijen naam links en keuze rechts (`Field`, `Seg` in LookControls.tsx: compacte knoppen, aanwijzen zet de waarde even op
  `<html>`), presets per DAW als één rij knoppen. **Beeld alleen echt**: `RealPreview.tsx` zet nepsporen neer met de echte
  onderdelen (`TrackHeadBody`, knoppen, `MeterFader`, regions via `DemoLane` in LaneCanvas.tsx met dezelfde `drawRegion`, take-id
  `DEMO_TAKE`) en het echte `MixWindow`; dezelfde CSS, dus het toont precies wat de studio toont. Theme: thema's als knoppen
  met vijf vlakjes (`paletteOf`), aanwijzen zet het thema (`previewTheme`). Nooit meer een natekening van de studio in
  Customize; een nieuwe look-keuze die nieuwe klassen of tekenwerk krijgt, ook in het voorbeeld. Beelden
  `.qa-out/designs/customize-6/` (`.qa-out/site/czshots.mjs`).
- **Uitlegvak** (5-12-2026, app 0.224.0, Jasper: "uitleg die standaard aanstaat maar die gebruiker ook kan hiden"): zoals de Info
  View van Ableton, `Explain.tsx` (in StudioMenus). Wijs een knop aan: linksonder wat hij doet. Teksten op één plek:
  `src/i18n/explain.ts` (`EXPLAIN_CMDS` per commando, `EXPLAIN_BLOCKS` per balkblok, `BLOCK_SELECTOR`); een knop met
  `hot.hk(cmd)` (`data-cmd`) krijgt hem vanzelf. **Nieuw commando of balkblok: ook een uitleg** (de compiler eist de sleutel,
  `scripts/verify-explain.ts` in verify:theory kort Engels en de klasse van het blok). × zet uit (`ohmydaw-explain`), aan in
  Customize > Preferences. Dit is de enige uitlegtekst in de UI. Test: `tests/e2e/explain.mjs`.
- **Browser, ronde 2** (5-12-2026, app 0.210.0, in `docs/browser.md`): Clips is de hele `ClipsList` (met het zoekveld van
  de Browser, `query`/`onType`). Samplemappen zonder kruisje: rechtsklik Show in Finder/Explorer (`samples_reveal`),
  Rescan, Remove from Browser (eerst verborgen, melding met Undo `actNote` in EditWindow, na 12 s of bij de volgende start
  echt weg: `hideRoot`/`finishRemovals`). **Favorieten** zoals Collections van Ableton: zeven labels (`collectionClean.ts`,
  ook op de server; `collections.ts`), rechtsklik of 1 tot 7 (0 alles weg), een plek per gebruikt label (rechtsklik
  hernoemt); per computer `ohmydaw-collections`, met een account `users.prefs.collections` (nieuwste per ding en label
  wint, weghalen blijft als merkteken). Test: `verify-collections.ts`, `tests/e2e/browser.mjs`.
- **Notes, teleprompter en emoji overal** (4-12-2026, app 0.85.0, alles in `docs/notes.md`; Jasper: lyrics en scripts in een
  scherm "zoals inspector of als aparte scherm(en)", "notion achtige tekst editor", "je moet emojis overal kunnen gebruiken").
  Vijfde paneel `notes` (rechts, `toggleNotes` Mod+Alt+N, Logic Mod+Alt+P, TEMPLATE_REV 12, View en `view:notes`), in Edit en
  Mix, los in een venster via de route van `panelWindows.ts`. `NotesPanel.tsx` (alles via props), editor `NotesEditor.tsx`
  (Tiptap 3/ProseMirror, MIT, lui geladen): Markdown-sneltoetsen, /-menu, `:naam`, plakken opgeschoond (`cleanPastedHtml`,
  `cleanPastedText`, `textToDoc`). `SongData.notes` (`Note`: id, name, ProseMirror-JSON), `StudioState.notesTab`; wijzigen via
  `onChange(fn)` op de nieuwste stand (één undo-stap per pauze). Een bovenste blok met `attrs.at` (maten) hangt aan een plek:
  label in de kantlijn, klik springt (`remoteLocate`), het stuk van nu licht op (`sectionAt`, playhead uit `autoBar()`).
  `Prompter.tsx`: leesstand op het hele scherm (`ohmydaw-prompter`). **Emoji**: `src/lib/emoji.ts` plus `emojiData.ts` (gemaakt
  door `scripts/emoji-data.mjs`, lui geladen), `EmojiPicker.tsx` (één kiezer, `emojiPicker.open`; de focus blijft in het veld,
  typen zoekt) en `EmojiInputs` in `HotkeysProvider`: elk tekstveld krijgt ☺, `:naam` en commando `emoji` (Mod+Alt+E); niet in
  getallenvelden of onder `data-noemoji`. Sneltoetsen van de studio slaan contenteditable over. Bestandsnamen korten per zichtbaar
  teken in (`sliceGraphemes` in `safeName`). DAWproject: notities als tekst in `Comment` en terug. Testen: `verify:theory`
  (`scripts/verify-notes.ts`), `.qa-out/site/notes.mjs`.
- **Spraak naar tekst** (4-12-2026, app 0.146.0, alles in `docs/stt.md`; voor de cursisten van Stemacteren): regionmenu
  Transcribe, spoorkop Transcribe track. Crate `stt/` (`ohmydaw-stt`: whisper.cpp via `whisper-rs`, `to_16k`, `download`
  met `ureq`), commando's in `src-tauri/src/stt.rs` (`stt_status`, `stt_download`, `stt_progress`, `stt_cancel`,
  `stt_transcribe`; voortgang en stoppen via statics). Model `ggml-base.bin` (meertalig, 148 MB) bij eerste gebruik naar
  `<app cache>/models`, nooit in git. Zinnen naar de notitie `transcript` met `attrs.at` (`src/lib/stt.ts`,
  `verify-stt.ts`), `SttProgress.tsx` met Annuleren. Proef met een echt model: `--example try -- <wav>`.
- **Clips** (3-12-2026, Jasper: "een scherm met alle opnames gemaakt in de sessie zoals Pro Tools"): sinds 0.210.0
  alleen in de Browser, plek Clips (de tab CLIPS in het zijpaneel is weg; een bewaarde tab `clips` opent de Browser op
  Clips, `browserGoTo`). De lijst (`ClipsList.tsx`, rijen `clipRows` in EditWindow): alle takes (niet `removedTakes`), nieuwste
  bovenaan, spoor en lengte, gedimd als hij nergens op de tijdlijn ligt (teller ernaast filtert die), rood als het
  geluid hier ontbreekt. Pijltje of spatie luistert voor (`playTake`), slepen naar een spoor (`TAKE_DRAG`, drop op
  `.tl`) of dubbelklik/Enter (geselecteerd spoor, cursor) legt de hele take neer via `placeTakeAt` (zelfde take,
  geen kopie, offset = `offsetMs`). Hernoemen (dubbelklik op de naam, F2, rechtsklik) zet een naam in
  `SongData.clipNames`; de `takes` in EditWindow nemen die over, dus overal dezelfde naam, met undo. Nog niet:
  meer kolommen. Stand "stukken" (knopjes naast zoeken): elke region met spoor en maat (`regionRows`), klik kiest
  hem en brengt hem in beeld (`onGo`).
  Test: `.qa-out/site/clips.mjs`.
  **Capture** (5-12-2026, zoals Pro Tools Cmd+R): commando `capture` (OhMyDAW en Pro Tools Mod+R, andere sets leeg;
  TEMPLATE_REV 29), regionmenu "Capture…", Edit in het macOS-menu. `captureSelection` in EditWindow: de tijdselectie
  op de gekozen audiosporen (`captureRange`: per geraakte region het stuk erin), zonder selectie de gekozen region;
  naam via `askText` (voorstel `suggestName`, "Take-01"). Wordt `SongData.captured` (`CapturedClip`: take, offset,
  lengte, naam), de tijdlijn blijft. In de lijst een kopie van de take met de id van de clip (`capTakes`, rondje
  `.cldot.cap`); slepen en Enter gaan via `clipTakeOf`/`placeTakeAt`, dat met `clipPart` het stuk neemt. Rechtsklik
  "Remove from Clips". Rekenwerk `src/lib/capture.ts` (`verify-capture.ts`), test `tests/e2e/capture.mjs`.
- **Radial menu** (5-12-2026, Jasper: niet alle handelingen en sneltoetsen hoeven te onthouden; alles in `docs/radial.md`):
  pie menu zoals Blender. Commando `radialMenu`, standaard W (sinds TEMPLATE_REV 34, Jasper vroeg om W; bestaande sets krijgen W als die vrij is, `.mtyping` open laat W aan het klavier), `` ` `` en `§` (`IntlBackslash`) in elke set (TEMPLATE_REV 30):
  vasthouden, naar een vak, loslaten voert uit; kort tikken laat het open (pijltjes, Enter, klik); "More" is een tweede
  ring; elk vak toont zijn sneltoets; vast vak onderaan "Turn off radial menu", weer aan in Preferences (ook de zijknop
  van de muis als keuze; de middelste knop blijft schuiven). Inhoud per plek (`placeOf`: piano roll, selectie, region,
  playhead), per sneltoetsenset in te delen in het sneltoetsenvenster (`RadialSettings.tsx`, `ohmydaw-radial`). Vakken
  zijn ids uit het menuregister: `cmd:*`, `region:*` (EditWindow, bij de menuhandlers, doel `radialTarget()`), `roll:*`
  (PianoRoll.tsx). Rekenwerk `src/lib/radial.ts` (`verify-radial.ts`), component `RadialMenu.tsx` (`radial.css`), in
  EditWindow alleen `<RadialMenu>`, `radialWhere` en de `region:*`-handlers. Test `tests/e2e/radial.mjs`.
- **Undo History, sporen vastzetten, samen hernoemen** (3-12-2026, alles in `docs/undo.md`). **Undo History**: Edit >
  Undo History (macOS-menu en Edit-menu in het venster), Mod+Alt+Z (Logic: Alt+Z), `UndoHistory.tsx`; klik een stap en
  je springt erheen (`jump` in `src/lib/undoHistory.ts`, waar ook `History`, `remember`, `step` staan). `update(fn, label?)`
  (ook `updateTrack`, `editRegions`, `editAnyClips`): zonder label leidt `describeChange` een naam af uit het verschil
  ("Fader Guitar", "Move region"); geef een nieuwe handeling een label als die naam niet klopt. **Vastzetten** (Track Pin,
  Pro Tools 2026.4): `StudioState.pinned`, rechtsklik "Pin to top" (kop, Tracks-lijst, mixer, staand), speldje (`PinMark`)
  zet los; vooraan in `editRows`/`mixOrder` (`pinFirst` in `trackPin.ts`), sticky met `--pin-at`/`--rulers-h` via
  `usePinOffsets`. **Samen hernoemen**: "Rename n tracks…"/"Rename n clips…" (Clips: Shift/Cmd-klik, F2), `RenameMany.tsx`,
  `batchRename.ts` (Number of Replace, voorbeeld, één undo-stap). Teksten `src/i18n/edits.ts`, stijl `edits.css`.
  Testen: `verify:theory` (`scripts/verify-edits.ts`), `.qa-out/site/edits.mjs`.
- **Golfvormen in een worker** (`peaksFor` in `comp.ts`), zodat lange opnames
  het beeld niet ophouden.
- **Audio importeren** (+ in de sporenlijst, Mod+Shift+I, of slepen op een
  spoor): het bestand wordt gekopieerd naar de projectopslag (IndexedDB op deze
  computer), nooit alleen verwezen. **Ontbrekende audio** staat in de
  statusbalk en op het blok; "Locate" of "Search a folder" zet het terug.
- **Alles wat je in de studio instelt hoort bij het project** (`SongData.studio`:
  zoom, cursor, selectie, raster, Click, Count In, Loop, demp, solo, venster,
  paneel). Nieuwe features ook: bewaren en testen met herladen.
- **Challenges** zijn projecten met eisen; de eisen komen uit
  `questKeys` in het stuk. Challenges met een tweede partij in triads staan er
  niet tussen (`inStudio`), die kun je in de studio nog niet invoeren.
  `majorOnly` voor challenges met majeur-trappen.
- Alle oude adressen (`/quests`, `/stukken`, `/oefenen/...`, `/motor`,
  `/instellingen`, `/challenge/...`, `/song/[id]`) sturen door in
  `next.config.ts`. De desktop-app tot en met 0.2.0 opent op `/quests`.
- **Comp per spoor** (`compByTrack`): elk spoor zijn eigen keuze per maat. Oude
  stukken met één `comp` worden per spoor gelezen via `compForTrack` in
  `src/lib/timeline.ts`.
- De tellers en de playhead gaan buiten React om, net als de meters. **Tijd naar pixel via `viewNow`** (EditWindow,
  6-12-2026, app 0.238.0, Jasper: playhead liep na inzoomen tijdens afspelen verkeerd): de callbacks van het afspelen
  (onTick, watchEngine) worden bij Play gemaakt, dus `showPos` en `keepInView` lezen zoom, tempokaart en beeldbreedte uit
  `viewNow.current`, nooit `barW`/`tmap` uit een closure; een layout-effect op `barW`/`tmap` zet de playhead meteen op de
  plek die klinkt. Test: `tests/e2e/playhead.mjs` (bevroren app met stilstaande tijd: hooguit 1 px, ook tijdens het glijden,
  scrollen, paneel open, koppen links, staand; plus de browserweg).
- **Opnemen in de studio**: ● per spoor stelt scherp (de ingang gaat open, de
  meter loopt), I is meeluisteren, de opnameknop of F12 neemt op over de
  selectie (met Loop aan per ronde een take). Wat je opneemt komt in
  `compByTrack` van zijn spoor (en de oude `comp` schuift mee). De andere
  sporen spelen mee tijdens het opnemen.
- **Takes kiezen**: het pijltje in de spoorkop klapt een baan per take open.
  Klik of sleep over maten in een take om ze in de comp te zetten; de hoofdbaan
  toont alleen wat er klinkt. Het rekenwerk (`compWithPicks`, `compWithoutTake`
  in `timeline.ts`) heeft controles in `verify:theory`.
- **Mix-venster** (`MixWindow.tsx`, wisselen met Cmd/Ctrl + =): per kanaal een
  strook met fader, pan en meter, plus de master. Alles wat de studio afspeelt
  loopt door het mengpaneel (`src/lib/mixer.ts`, één per geluidscontext), dus
  faders, pan, dempen en solo werken meteen, ook tijdens het afspelen. Klik en
  akkoordbegeleiding staan in `SongData.mix`. De fadercurve staat in
  `verify:theory`. Inserts zijn nog lege plekken voor de plug-ins.
- **Akkoorden bewerken in de studio**: dubbelklik in de Chords-ruler (of op het
  akkoordbegeleidingsspoor) of tik een letter A tot G. Enter zet, Tab gaat naar
  de volgende maat, alleen wat `parseChord` kent mag erin. De knoppen in het
  Theory-paneel (`diatonicSymbols`, drieklanken en septiemen) zetten op de
  selectie of de cursormaat. Delete wist, Cmd/Ctrl+C/V kopieert akkoorden,
  Cmd/Ctrl+Z en Shift+Cmd/Ctrl+Z gaan terug en vooruit (alle wijzigingen,
  samengevoegd binnen 600 ms).
  Testen kan zonder geluid met headless Chromium en
  `--use-fake-device-for-media-stream`.

## Insluitbare opnemer

- **`/embed/record` en `public/embed.js`** (9-12-2026, alles in `docs/embed.md`; Jasper: bedrijven als Stemacteren
  zetten opnemen en kort bewerken op hun eigen site, voor thuisopdrachten van cursisten). De enige uitzondering op "de
  browserstudio krijgt geen nieuwe geluidsfuncties": alleen deze opnemer, niet de studio. Eigen route-groep `(embed)`,
  buiten `AppOnly`, werkt in elke browser (ook iOS en Android). `OhMyDAW.recorder({ el, partner, ... onDone(file, info) })`
  of `<ohmydaw-recorder>`; het bestand gaat met `postMessage` naar de pagina, **nooit via onze server**. Partners in
  `src/lib/embedPartners.ts` (oorsprongen, standaarden; Stemacteren mp3 128 kbps, -16 LUFS, nl), `frame-ancestors` per
  partner in `src/proxy.ts`. Opnemen `embedCapture.ts` (getUserMedia zonder verwerking plus AudioWorklet, geen
  MediaRecorder), stukken in IndexedDB `ohmydaw-embed` (`embedStore.ts`, herladen geeft de opname terug), rekenwerk
  `embedEdit.ts` (knippen, fades, `finishRecording` in `embedEncode.worker.ts`). Luidheid met `loudnessTo` en
  `limitPeaks`, die nu in `loudness.ts` staan (bounce.ts exporteert ze door). `mp3File(..., keepLevel)` heft het
  zachter zetten van LAME op (0,45 dB tot 160 kbps, `lameScale`). Teksten `src/i18n/embed.ts` (nl en en, alleen hier).
  "Gemaakt met OhMyDAW" blijft staan (AGPL). Testen: `verify-embed.ts`, `tests/e2e/embed.mjs` tegen een Next-server.
  Een partner erbij: een regel in `EMBED_PARTNERS` en deployen. Na Klaar (9-12-2026, opvolging): de kaart zegt "Klaar"
  (niet "Verstuurd": inleveren doet de partner), terugluisteren, Bewerken (bericht `edit`, `onEdit`), Nieuwe opname; `onDone` kan vaker komen,
  Nieuwe opname en Opnieuw opnemen sturen bericht `reset` (`onReset`, event `reset`; `onCancel`/`cancel` blijven als
  oude naam). Partnerpagina zelf in een iframe (1plek-hub): `ancestors` per partner (alleen frame-ancestors), en elk
  iframe op de weg moet `allow="microphone"` hebben.

## Site en app

- **Voorpagina** (30-11-2026, Jasper vond de oude "AI slop"): korrel en vignet zoals sf-browser
  (`--korrel` in `site.css`), het OMD-logo groot in het midden als levende
  meter (`src/components/site/OmdMeter.tsx`: canvas, elke kolom een band van
  drie kanalen als faders: O drums, M bas en keys, D zang, met een opbouw per
  acht maten; de piek als rij over de letter; stil bij reduced motion).
  Geen kaartjes: rijen met lijnen die uitvloeien. De site verandert nog veel.
- **Boodschap van de voorpagina** (Jasper, 1-12-2026): "The DAW the way you want it": de DAW
  helemaal naar je hand zetten (indeling, spoorkoppen, sneltoetsen, je indeling op je account)
  en hij is van jou zonder licentie. Geen lijst van alles wat erin zit en geen "van idee tot
  mix" zolang we volop bouwen. Bovenaan een video (`public/devlog/layout.mp4`, maken met
  `node scripts/devlog-media.mjs layout`); de rijen staan in `yours` in `src/i18n/site.ts`.
  Werk die bij zodra het aanpassen beter wordt (een van de usp's).
- `/` is de landingspagina (`src/app/(site)`, stijl `site.css`), met downloads
  en schermafdrukken van de studio (`public/studio-edit.jpg`, `studio-mix.jpg`,
  gemaakt met headless Chromium op het demostuk). De app begint op `/studio`.
- Downloads lopen via `/download/<systeem>`, die doorstuurt naar het bestand
  in de nieuwste GitHub-release met een tag `desktop-*`. De repo is openbaar,
  dus daar is geen token voor nodig.
- **Open source onder AGPL-3.0-or-later.** De app moet een link naar de
  broncode tonen (staat op de landingspagina en onder Instellingen); haal die
  niet weg.
- Een nieuwe desktop-versie uitbrengen: `git tag desktop-0.2.0 && git push
  origin desktop-0.2.0`. Een streepje in de versie (`-dev.1`) maakt er een
  proefversie van.
- **Bijwerken gaat vanzelf.** Apps tot en met 0.32 laden het scherm van de server (altijd
  nieuw na een deploy van main); vanaf 0.33.0 zit het scherm in de app en komt het nieuwe
  scherm met een nieuwe desktopversie. De app eromheen (venster en motor) werkt zich
  bij via de updater: hij leest `latest.json` uit de nieuwste gewone release
  (proefversies tellen niet mee) en meldt rechtsonder dat er een nieuwe versie
  is: bij het openen, elk half uur en bij terugkomen in het venster (hooguit eens per 10 min;
  vanaf 0.52.0, daarvoor alleen bij het openen). Later verbergt alleen die versie; onder Instellingen staat de versie en "Zoek naar updates"
  (`src/components/UpdateCheck.tsx`). De versie van de app komt uit de tag.
- **Mac-app ondertekend en genotariseerd** (9-12-2026, vanaf 0.255.0; dmg ook vanaf 0.256.0): Developer ID
  Application van IAM Studios B.V. (team 6D98L8QTF8), hetzelfde certificaat als 1plek-desktop; sleutel alleen op de
  Mini in `~/.secrets/apple/`. Geheimen `APPLE_*` in de repo, gezet met
  `REPO=FROMJASP/ohmydaw ... bash ~/Projects/1plek-desktop/scripts/apple-signing-setup.sh <cer>` (app-specifiek
  wachtwoord "OhMyDAW" typt Jasper zelf). Tauri ondertekent en notariseert de .app (hardened runtime,
  `src-tauri/Entitlements.plist`: library validation uit en JIT, want de plug-in-host laadt plug-ins van andere
  makers; audio-input); de stap "Mac-dmg ondertekenen en notariseren" in desktop.yml doet de .dmg erbij (eigen
  keychain, notarytool, stapler). De log toont codesign/spctl/stapler. Het xattr-blok op de site is weg.
- **Een nieuwe versie van het scherm** (na een deploy) meldt zich in een open
  venster: `src/components/NewVersion.tsx` vraagt elke minuut en bij focus
  `/api/version` (de BUILD_ID) op en biedt "Herladen" aan, dat wacht tot de
  studio klaar is met opslaan (`window.__makemusicSaving`).
- **Nood-updater** (5-12-2026, app 0.229.0, alles in `docs/nood-updater.md`; na 0.130.0 die op het foutscherm vastliep):
  `src-tauri/src/rescue.rs` zoekt zelf (Rust, eigen thread) naar een update als het scherm zich niet binnen 15 s gezond
  meldt (`app_alive` uit `AppAlive.tsx` in de studio-layouts) of het foutscherm `app_broken` meldt, en vraagt dan met een
  venster van het systeem Install/Later. Gezond scherm: alleen de melding in het scherm. Nabootsen met
  `OHMYDAW_RESCUE_TEST=crash|blank` en `OHMYDAW_UPDATE_URL` (nep-`latest.json`). Een nieuwe pagina buiten de studio-layouts
  in de app: ook `<AppAlive />`, anders vraagt de app na 15 s om bij te werken.
- **Updates zijn ondertekend.** De sleutel staat alleen op de Mini in
  `~/.tauri/makemusic-updater.key` (wachtwoord in `.password` ernaast) en in de
  GitHub-geheimen `TAURI_SIGNING_PRIVATE_KEY` en
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Kwijt is kwijt: met een nieuwe sleutel
  nemen bestaande installaties geen update meer aan en moet iedereen opnieuw
  downloaden. Op Linux werkt bijwerken alleen voor de AppImage, niet voor
  .deb of .rpm. Er wordt geen .msi meer gemaakt (WiX wil geen proefversies).

## Desktop-app

- **De studio zit in de app** (3-12-2026, 0.33.0, stap 2 van `docs/zware-sessies.md`; details daar).
  `pnpm build:studio` maakt `.studio-out/` (Next-export, alleen `*.studio.tsx` telt, eigen distDir, raakt
  `.next` niet), `frontendDist` in tauri.conf.json. Data via `api()` (`src/lib/api.ts`) met
  `Authorization: Bearer` naar ohmydaw.com; token in een bestand van de app (`auth_token_get/set`,
  `src-tauri/src/auth.rs`); CORS in `src/proxy.ts`. Geen server actions meer: alles API-routes
  (`/api/auth/*`, `/api/account`, `/api/projects`). Projectadressen via `projectHref`/`localHref`
  (`/studio/project?id=` in de app). Opslag van het oude adres verhuist één keer via het verborgen
  venster `carry` (`src/lib/carry.ts`, pagina `/carry`). De server blijft de studio serveren voor apps
  tot en met 0.32, dev, mini en `pnpm desktop` (devUrl). Nieuwe client-code: nooit kale
  `fetch("/api/...")`, altijd `api()`; links naar de site met `siteUrl()`. Testen:
  `scripts/serve-studio.mjs` (4097) plus `.qa-out/site/static-studio.mjs`, `carry.mjs`, `server-studio.mjs`.

- **Starten**: `pnpm desktop` (Tauri, laadt de dev-server op :4027 in een
  venster). Rust staat in `~/.cargo`, niet in het shellprofiel: eerst
  `. ~/.cargo/env`.
- **De motor** (`engine/`) is een losse Rust-crate zonder Tauri. Rekenwerk
  (tempo, maatsoort, klik, uitlijning) heeft tests: `pnpm test:engine`.
  `cargo run -p makemusic-engine --example probe` start hem stil (klik uit) en
  meldt wat je kaart als vertraging opgeeft.
- **Afspelen via de motor** (30-11-2026, stap 1 van de overstap naar Rust; Jasper:
  "begin maar met stap 1"). Het geluid gaat in de app stap voor stap van Web
  Audio naar de motor; het scherm blijft webtechniek. `engine/src/arrange.rs`
  rekent regions (fades, gain, 4 ms randen), fader en pan (wet van een
  StereoPannerNode) precies als `scheduleRegion` en de mixer van de webkant;
  `playback.rs` doet per buffer lus, eind van het bereik, klik en in/uitfade.
  Beide met tests, ook "in stukjes is hetzelfde als in een keer". Het scherm
  pakt takes uit op de samplerate van de motor en geeft ze als ruwe bytes door
  (`src/lib/nativePlayback.ts`, `engine_load_sample`). Aan/uit: rechtermuisknop
  op Play, "Native audio engine (beta)", alleen in de app. Nog niet in de
  motor: drums, akkoordbegeleiding, inserts, export, meters per spoor.
  Proefrit zonder geluid: `cargo run -p ohmydaw-engine --example playback`.
- **Vooruit rekenen** (3-12-2026, 0.34.0, stap 7 van `docs/zware-sessies.md`): de `Player` draait niet meer in
  de kaart-callback maar op de thread `ohmydaw-render` (`engine/src/engine/anticipate.rs`, realtime-voorrang via
  `plugins/src/rt.rs`, ook voor de audiothread van elke plug-in-host): blokken van ~8 ms (`block_for`), 3 blokken
  plus een buffer vooruit in een ring. Elk monster draagt zijn plek (`playback::Meta`), zodat klok, aftellen,
  lusrondes, `frame` en het opnamebegin van wat je hoort komen. Start/sprong: `starts`/`served` (de callback gooit
  weg wat klaarstond); stoppen doet de callback zelf (fade 4 ms, meteen). Meeluisteren bleef het live pad op de
  kleine buffer. Plug-ins mogen wachten tot de ring bijna leeg is (`Mixdown::budget`). `renderLate` in de status
  is een echt gat. `OHMYDAW_NO_ANTICIPATE=1` rekent weer in de callback. Nieuwe bediening die het afspelen
  herstart: `starts` ophogen. Meetlat: `engine::Simulated` (`SIM=ahead|sync`, `BUF=32` bij `plugin_load` en
  `orchestra`); `render` en dus `verify:parity` gaan door de rekenthread (`DIRECT=<n>` voor de oude weg).
- **Plug-ins in zware sessies** (3-12-2026, 0.30.2, 0.31.0 en 0.32.0, stap 6a, 6b en 6c): meer hostprocessen
  (`FxBuilder::bridges`, een nieuwe na `per_host()` = 32 plug-ins, tot één per kern; een keten houdt zijn plug-ins in
- **Alle kernen** (3-12-2026, 0.36.0, stap 5): de rekenthread heeft werkthreads (`engine/src/pool.rs`,
  `OHMYDAW_WORKERS`); sporen met `TrackPlan::parallel` (geen groep, geen plug-in van anderen, geen gedeeld
  effectvak) rekenen daar tot na fader en pan in een eigen buffer (`fader_pan` met `assign`, effecten via
  `run_local`), daarna telt de rekenthread ze in spoorvolgorde op: bit voor bit gelijk aan één thread. Iets
  nieuws per spoor dat toestand heeft: zorg dat het per spoor eigen geheugen heeft (of zet `parallel` uit).
  macOS-workgroup (`rt::Group`) staat aan sinds 0.54.0 (`OHMYDAW_WORKGROUP=0` zet uit); geef een interval nooit een
  ruimere deadline dan een half blok (`Pool::begin`), anders zet macOS de threads op een lage klok (6% werd 27% van een
  blok, cijfers in `docs/zware-sessies.md`). Windows: MMCSS "Pro Audio" plus `AVRT_PRIORITY_HIGH`, getest in CI. Een plug-in-host
  rekent de ketens van een bundel met helperthreads (`Helpers` in host.rs, `OHMYDAW_HOST_THREADS`).
  één host via `chain_host`). `run_chain` stuurt plug-ins die achter elkaar staan in dezelfde host in één verzoek
  (`Bridge::process_chain`, `Shm::next`); de host rekent ze achter elkaar. `OHMYDAW_NO_CHAIN=1` zet dat uit.
  **Alle hosts tegelijk** (6c): `mix_fx` zet per buffer eerst elk spoor met plug-ins klaar (`begin_chain`,
  `Bridge::queue`, bundellijst `Shm::batch`, verzoek met `BATCH`, shm VERSION 3), wekt elke host één keer
  (`Hosts::kick`) en haalt in de gewone volgorde op (`finish_chain`, `Bridge::collect`); groepen daarna in een eigen
  bundel. Eén wachtgrens per buffer (`Mixdown::deadline`, 60%, ook voor de master), geen 60% per verzoek meer. Een
  los verzoek naar een host met een lopende bundel wacht eerst (`settle`), anders overschrijft het de bundel.
  `OHMYDAW_NO_BATCH=1` zet 6c uit, `OHMYDAW_PER_HOST=<n>` voor meten. Meten:
  `cargo run --release -p ohmydaw-engine --example plugin_load -- <sporen> <per spoor> [naam]` op een rustige Mini
  (meldt ook hoe vaak een host te laat was); `OFFLINE=1` geeft een controlegetal dat met en zonder bundels en
  ketens gelijk moet zijn. Cijfers in `docs/zware-sessies.md`.
- **Status binair** (3-12-2026, 0.40.0, stap 9): `engine_status_bin` (`src-tauri/src/statusbin.rs`, tabel bovenin)
  geeft de status als vaste bytes, `readStatus` in `src/lib/statusBin.ts` leest hem in de poll van `watchEngine`
  en valt bij een oude app (commando onbekend) terug op `engine_status`. Een veld erbij: in beide bestanden, de
  Rust-test en `scripts/verify-statusbin.ts` (draait in `verify:native`). Test: `.qa-out/site/statusbin.mjs`.
- **Banen gememoïseerd** (4-12-2026, app 0.168.0, `docs/lanes-memo.md`): elke baan is `TrackLane` (memo) om `renderLane`
  in EditWindow; hij rendert opnieuw bij `laneGen` (verandert bij alle state behalve `selected`, `selTracks`, `trackFocus`)
  of als zijn spoor gekozen wordt. **Nieuwe state die een baan leest: in de lijst van `laneGen` zetten**, en een nieuwe
  functie die een baan aanroept in `laneLatest` (via `laneFwd`, `src/lib/latest.ts`). `LaneCanvas` tekent niet opnieuw
  bij gelijke stukken (`sameLook`). Meten: `.qa-out/site/heavyregions.mjs` (selecteren 95% 16,7 ms bij 150 sporen).
  **Elke render van EditWindow kost bij 150 sporen honderden ms** (0.205.0): zet nooit periodiek state die niet veranderde
  (`setMidiPorts` vergelijkt eerst; elke 3 s een nieuwe lijst gaf taken van 1,1 s), en bouw lijsten die elke kop deelt
  één keer (`inputOptions`, `Select` leest zijn kinderen via useMemo). Meten met vensters (palette, analyzer, Mix, EQ,
  sampler, versies): `.qa-out/site/heavywindows.mjs` (`PROF=1` geeft een profiel van 7 s rust, `WHY=1` de lange taken).
  **Mixerstroken lui** (0.207.0): de stroken (`buildStrips`, `buildRemoteStrips`) worden pas gebouwd als iemand ze vraagt
  (`stripsNow()`, `remoteStripsNow()` via `useLazyPerRender`: hooguit één keer per render), dus niet in Edit zonder Mix of
  inspector. Bij 150 sporen: zoomen 550 naar 100 ms (95%), spoor kiezen 433 naar 133 ms, analyzer openen 758 naar 397 ms.
  Iets nieuws dat stroken leest: `stripsNow()`, nooit een ref die elke render gevuld wordt.
  **Vensters, stroken en koppen apart** (0.211.0): `laneGen` kent de vensters niet die alleen zichzelf tekenen (`openFx`,
  `samplerOpen`, analyzer, modulatoren, pitch, MIDI-effecten, expression map, undo, session, region-FX, export); een nieuw
  zulk venster: niet in `laneGen` zetten. Stroken per spoor in `stripCached` (sleutel `laneGen` plus de keuze van dat
  spoor; `onSelect` via `laneFwd`), `Strip` in MixWindow is `memo` (vaste `plateDown`). De spoorkop is een `LanePart`
  (TrackLane.tsx) met `headGen` (= `laneGen` zonder `barW` en `viewW`): zoomen tekent alleen de tijdlijn. Een nieuwe
  stand die de kop leest: in beide lijsten. Gemeten bij 150 sporen: EQ openen 1124 naar 150 ms, sampler 601 naar 110 ms;
  op de statische build spoor kiezen 95% 16,7 ms, zoomen 95% 50 naar 33 ms. `heavyregions.mjs` klikt nu op plekken
  (een klik op een locator wachtte zelf beelden af en telde mee), `METRICS=1` splitst script, stijl en opmaak;
  `heavywindows.mjs` `PROFOPEN=eq|sampler` profileert alleen het openen. Vastgezette sporen (`pinned`) staan nu ook in
  de studiostand (gingen bij herladen los).
- **Tijdlijn op canvas** (3-12-2026, 0.38.0, stap 8 van `docs/zware-sessies.md`): `LaneCanvas.tsx` tekent per
  baan regions, golfvormen, fades, drumblokken en het groepsoverzicht op één canvas zo breed als het beeld
  (`.lanecv`, sticky), alleen voor banen in beeld. RegionClip en DrumClipView krijgen `canvas`: alleen een
  doorzichtig klikvlak (`.clip.cv`), alleen voor stukken bij het beeld (gekozen altijd); tijdens slepen tekenen
  ze zichzelf (`useLaneDrag`). Iets nieuws op een region of drumblok tekenen: in `drawRegion`/`drawDrum`, niet
  als HTML. Meters: één gedeelde beeldlus (`onMeterFrame` in MeterFader), buiten beeld geen schrijfwerk.
  Meten: `.qa-out/site/heavyregions.mjs <basis> 150 60` (statische build, `serve-studio.mjs`). Headless: zonder
  `--autoplay-policy=no-user-gesture-required` tekent de browser na herladen geen golfvormen (geluidscontext).
- **Golfvormen uit de motor** (3-12-2026, 0.30.1, stap 4): `rangePeaks` (`src/lib/wavePeaks.ts`) vraagt in de app
  `engine_take_peaks` (take, monster van/tot, aantal stapjes = pixels): de motor rekent per bestand één keer een
  peaktabel (`DiskSource::peaks`, hop 256, grootste uitslag; bij een verse opname meteen uit het geheugen,
  `load_disk_with_peaks`) en leest bij ver inzoomen de monsters zelf (`disk::peak_range`). Heeft de motor de take
  nog niet, dan `loadFile` (kost niets). Anders (browser, oude app) zoals vroeger `peaksFor` over de hele take.
  RegionClip, VerticalEdit en de takebanen gebruiken het; de golfvorm is dus scherp op elk zoomniveau.
- **Afspelen van schijf** (3-12-2026, 0.30.0, stap 3 van `docs/zware-sessies.md`): een take uit een projectmap
  (`engine_load_file`, `engine_take_to_project`) is een `Sample::from_disk` (`engine/src/disk.rs`): alleen de
  blokken (32768 monsters) van de komende 4 s staan in het geheugen. Leesthread `ohmydaw-disk` met een
  `Prefetcher` (laadt dichtstbij eerst, gooit de rest weg, weggegooide blokken 2 s in `grave` zodat de audiothread
  nooit vrijgeeft); `play_range` en `seek` laden de eerste seconde vooraf (`prefetch_at`). De audiothread leest via
  `Tap` (laatste blok onthouden; niet geladen = stil plus `MISSES`). Export (`BounceJob`, `sync_disk`) leest zelf,
  in een eigen blok, niet in de gedeelde cache. Status `diskMisses`/`diskMb`; het scherm meldt `diskSlow`. Een wav
  die `DiskSource` niet leest (ander formaat, andere samplerate) gaat zoals vroeger in het geheugen. Klank:
  `DISK=1 pnpm verify:parity` moet gelijk zijn aan zonder; meetlat `--example orchestra` (`MEM=1` ter vergelijking).
- **Opnemen via de motor** (native stand, 30-11-2026): scherpstellen opent de
  ingang van de motor, niet de browsermicrofoon (geen "ohmydaw.com wants to use
  your microphones" meer). Meters lezen de pieken uit `watchEngine` (één lezer:
  de motor zet pieken bij elke statusvraag terug). Aftellen doet de motor
  (`Player::count_in`); de klok rekent het aftellen mee zodat `startFrame`
  klopt. **Per kanaal** (3-12-2026, 0.29.0, stap 1 van `docs/zware-sessies.md`): een opname is een map
  `takes/take-<stamp>` met per ingang een mono 32-bit-float wav (`inNNN.wav`, `engine/src/recfile.rs`),
  een `order`-bestand (de ingangen in de volgorde van het scherm) en per bestand een `.peaks` (hop 256,
  i16 min/max, voor stap 4). Boven 4 GB wordt een bestand RF64 (JUNK wordt ds64); de kop wordt elke ~5 s
  bijgewerkt, dus na een crash is hij nog leesbaar. `extract` leest bij een map alleen de gevraagde
  kanalen; oude enkele wavs blijven werken. `remove_recording` ruimt beide op. `MAX_CHANNELS` en
  `MAX_MONITORS` 256, `raise_file_limit` voor de open bestanden. Meetlat zonder kaart:
  `cargo run --release -p ohmydaw-engine --example orchestra` (`OfflineRecorder`). Eerder gingen alle
  ingangen in één wav (vol na 2,9 min bij 128 kanalen); na het stoppen
  knipt `saveNativeTakes` takes op maatgrenzen (per ronde in een lus) via
  `engine_take_from_recording`, dat het geluid meteen in de motor zet en een
  wav aan het scherm geeft voor IndexedDB. Daarna gaat het bestand weg.
- **De browserversie is weg** (Jasper, 30-11-2026: "de browser versie kan nu
  toch weg"). `AppOnly.tsx` in de studio-layout: een gewone browser op
  ohmydaw.com krijgt een downloadscherm; de app (hasEngine) en dev, mini en
  localhost krijgen de studio (ontwikkelen en de headless tests). De site
  praat alleen nog over downloaden. Nog via webaudio in de app: meters tijdens
  native afspelen, stemapparaat, voorluisteren van pads, takes en samples.
- **De browserstudio krijgt geen nieuwe geluidsfuncties meer** (Jasper,
  30-11-2026, "ja" op het voorstel): alles nieuw gaat in de motor. De site wordt
  de plek voor downloaden; de studio in de browser gaat weg zodra de motor alles
  kan. Tot dan blijft hij staan zoals hij is.
- **Drums in de motor** (de kit, `kitStem`) gaan als "stem": per spoor vooraf uitgerekend met de code
  van de export (`renderStem` in bounce.ts), vóór inserts, fader en pan, en als één
  region (`raw`, niet afgerond) in de motor, na de eigen regions van het spoor. Opnieuw alleen als dat spoor verandert
  (`stemKey`). De inserts rekent de motor zelf (`fx` in `buildSpec`, `engineFx()`,
  `FX_MIN_VERSION` 0.24.0, stems dan `dry`). Een app van voor 0.24.0 krijgt het oude:
  sporen met effecten en groepen met effecten als stem met de effecten erin, geen
  effecten op de master (`verify:parity` variant "oud").
  De motor volgt de afronding en fades van `scheduleRegion` punt voor punt.
- **Elk geluid moet door twee controles** (Jasper, 30-11-2026: "zorg dat dit
  soort dingen zonder mijn testen voorkomen kunnen worden"):
  `pnpm verify:native` (elk spoor en geluid krijgt een plek in de motor; een
  nieuwe spoorsoort weigert de compiler tot `playedAs` in nativeSpec.ts hem
  kent) en `pnpm verify:parity` (rekent een proefproject via de export én via
  de motor, offline, en vergelijkt; moet onder -50 dB blijven, haalt nu -125).
  `ONLY=<spoor>` vergelijkt één spoor. Beide draaien in CI.
- **Testronde in de echte app** (3-12-2026, MacBook Air van Jasper, 0.58.0): bijwerken, menubalk, template Band, afspelen,
  MIDI, freeze en workspaces werkten. Opgelost uit die ronde: een bewaarde in- of uitgang die er niet is (kaart niet
  aangesloten) valt terug op de standaard van het systeem (`open_streams`), het veld toont "Not connected"; de plug-inscan
  geeft elk bestand hooguit 15 s (`scan_limit`, `OHMYDAW_PLUGSCAN_MS`; iLok/PACE-plug-ins wachtten eindeloos op een
  licentievenster) en slaat in een volgende ronde over wat al klaar is; foutmeldingen uit Rust zijn Engels (de app is
  Engels); kortere teksten in Audio en het systeemmenu (`appMenu.short`). Proef: `--example scantime`.
- **Testronde 2** (3-12-2026): export met luidheidsdoel haalt het doel nu ook met harde pieken (`limitPeaks` in
  bounce.ts: 5 ms vooruitkijken, onder het plafond min 0,3 dB, daarna meten en bijstellen); de stemketen vervangt
  eigen effecten van dezelfde soort (`withVoiceChain`); `src-tauri/Info.plist` met `NSMicrophoneUsageDescription`
  (zonder vraagt macOS nooit om de microfoon en krijgt de motor geen ingang); in de app nooit de browseringang
  (`micDeniedApp`); rechtsklik op een region gaf geen menu omdat de tijdlijn (`onDown`) ook de rechterknop vastpakte
  (alleen links nu). Test: `.qa-out/site/regionmenu.mjs`.
- **Plug-in-kiezer** (3-12-2026, testronde: honderden UADx-plug-ins in een menu dat niet scrolde): het insertmenu en het
  instrumentmenu hebben één regel "Plugins…" / "Instrument plug-ins…" die `PluginPicker.tsx` opent (los venster, zoeken,
  per maker, één regel per plug-in met zijn formaten als knopjes; klik neemt CLAP, dan VST3, dan AU via `groupPlugins`;
  pijltjes en Enter). Tijdens het zoeken voortgang en Stop: `plugins_scan_progress`/`plugins_scan_cancel` (vanaf 0.62.0;
  `scan_progress`/`scan_cancel` in bridge.rs, de scanner meldt eerst `total`). Elk `.ctxmenu` scrolt als het hoger is dan
  het scherm. Test: `.qa-out/site/plugpick.mjs`.
- **Plug-ins zoeken** (22-12-2026, app 0.270.0, docs/plugins.md): nieuwe plug-ins komen vanzelf in de lijst (`checkPlugins`,
  `useFreshPlugins`: bij openen van de Browser-plek of de kiezer en terug in het venster, alleen nieuwe bestanden), Rescan opent
  alles (`scanPlugins`), venster Plug-in folders (`PluginFolders.tsx`, `openPluginFolders`, eigen mappen in `plugin-roots.json`
  via `src-tauri/src/pluginfolders.rs`). Test: `tests/e2e/pluginscan.mjs`, `cargo test -p ohmydaw-plugins --test scan`.
- **Testronde 3** (3-12-2026): het venster van een net toegevoegde plug-in opent pas als de motor hem geladen heeft
  (`pendingEditor` wacht op `name` of `error`), en `openInsert` probeert het een paar keer voor hij op ons eigen
  effectvenster terugvalt. Bijwerken (`install` in UpdateCheck.tsx) kijkt vlak voor het installeren opnieuw wat het
  nieuwst is (anders ging het soms in twee stappen) en probeert het bij een fout één keer opnieuw.
- **Setup > Audio** (`EngineSettings.tsx`): in de app de motor (driver, met
  ASIO voorop op Windows; interface; samplerate; buffer), per computer bewaard
  in `ohmydaw-engine-config` en gebruikt door `ensureEngine`. In de browser de
  oude browserinstellingen. De eigen motor staat in de app standaard aan.
- **Windows-formaat**: WASAPI neemt alleen het eigen formaat van een apparaat
  aan; `open_streams` probeert dat eerst, dan de rest, en zo nodig de
  samplerate van de ingang (FM9 van Jasper gaf eerst AUDCLNT_E_UNSUPPORTED_FORMAT).
- **Opnemen via de motor bepaalt het begin op twee manieren** (30-11-2026, na
  een take van Jasper die op Windows halverwege ophield): tijdstempels van de
  driver (`start_clock`) en de positie van de afspeelkop (`start_position`).
  Meer dan 0,25 s uit elkaar: de positie geldt (`aligned_by`). De motor telt
  ook wat er had moeten binnenkomen (`frames_expected`) en wat wegviel; het
  scherm meldt een tekort in de statusbalk. Ruwe opnames blijven 14 dagen in
  de map `takes` van de app (`prune_recordings`), ook na het knippen.
- **Opslaan gaat via `PATCH /api/songs/[id]`** (3-12-2026, alleen de wijziging; eerder PUT met het hele
  project, dat blijft als terugval), geen server action: een venster van voor een deploy kon zijn action
  niet meer vinden, opslaan bleef hangen en het herladen na 10 s gooide wijzigingen weg. Mislukt opslaan
  wordt herhaald en staat in de statusbalk; de update-melding herlaadt alleen na opslaan en vraagt het anders.
  **Hoe**: `songs.version` (drizzle/0007) telt elke opslag. `src/lib/songPatch.ts`: `diff` (zetten of
  weghalen per pad; een korter geworden lijst gaat heel) en `apply` (gooit bij een pad dat niet bestaat),
  in `verify:theory` met 300 willekeurige rondes. `serverBackend` (projectStore.ts) onthoudt per project de
  laatst aangekomen stand en versie (`opened`, uit EditWindow), stuurt één opslag tegelijk, en bij 409
  (ander venster of computer) haalt hij de server-stand, verplaatst toevoegingen achteraan een lijst
  (`rebase`) en stuurt opnieuw; past dat niet, of meer dan 5000 bewerkingen, dan PUT (dit venster wint).
  Server: tot 64 bewerkingen in Postgres zelf (`ohmydaw_patch`, drizzle/0008, zelfde regels, gooit
  P0001), meer in Node (`for update`); zonder de functie vanzelf Node. Gemeten met 10.000 regions
  (`.qa-out/site/bigproject.mjs`): hele project 1,9 MB, wijziging ~100 B, server 137 ms (Node) naar 36 ms.
  **Herladen of sluiten binnen de 700 ms**: `pagehide` stuurt de wijziging meteen (`flush`, keepalive,
  `force`) en zet hem in sessionStorage (`saveRescue.ts`); de nieuwe pagina zet hem er weer op en slaat op
  (zetten is dubbel doen zonder schade). "Bezig" (`__makemusicSaving`) gaat pas uit als er geen opslag
  meer onderweg is (`inflight`). Test: `.qa-out/site/savepatch.mjs` (meten, twee vensters, herladen, trage
  server). **Projectmappen**: nog steeds het hele bestand (atomisch: tijdelijk bestand, fsync, hernoemen),
  maar als ruwe bytes (`project_write_raw`, app 0.45.0; oudere apps `project_write`) en `check_json` zonder
  boom: 12 naar 8 ms bij 1,9 MB (`cargo run --release -p ohmydaw-project --example writebench -- <json>`).
  Test: `.qa-out/site/folder-save.mjs`.
- **Meeluisteren via de motor** (`engine/src/monitor.rs`): elk spoor met I aan
  tegelijk, met zijn fader, pan en demp/solo en de master erover. De ingangsthread
  mengt naar een stereopaar (vaste plekken met atomics, `MAX_MONITORS` 256); de
  pan-wetten zijn die van `arrange.rs`, nagerekend in de tests. Apps van voor
  0.9.0 kennen alleen `engine_set_monitor_pair` (het eerste spoor).
- **Herladen tijdens afspelen** (3-12-2026, Jasper: playhead stond stil, Play uit, maar het geluid liep door): een
  herlaad (update van de site, assetGuard, server-guard) laat de motor doorspelen. `rememberNativeRun` zet song,
  from en looping in sessionStorage (`ohmydaw-native-run`); bij het openen neemt `adoptRef` een lopende motor van
  hetzelfde project over (`runningSampleRate`, `watchNativeRun`). Test: `.qa-out/site/adopt.mjs`.
- **Opnemen begint pas als de uitgang de start zag** (`rolling` in engine.rs,
  30-11-2026, 0.10.2): daarvoor las de ingang de oude plek zonder aftellen en
  kwam een take seconden te laat (Jaspers take van 21:03 stond 3 s stilte plus
  zijn spel te laat; klok en positie waren even fout en dus "eens").
- **Opnemen vanaf de playhead** (native): precies op de cursor of de selectie, niet
  op de maatgrens. Aftellen en **pre-roll** (Record-menu, 0/1/2 maten) staan
  verborgen in de take; de region naar links uitrekken laat ze zien.
- **Opnamestand** (`StudioState.recMode`, Record-menu): `takes` (standaard) of `replace`:
  dan worden takes die klonken en nu helemaal onder de nieuwe liggen verborgen
  (`hiddenTakes`), nooit weggegooid (`placeFresh`).
- **Meter van een scherp spoor**: ingang bij stilstand en opnemen, afspelen tijdens
  afspelen; meeluisteren toont altijd de ingang (`trackMeter`).
- **Meters in de native stand** komen uit de motor (`track_peaks`,
  `master_peaks` in de status; `engineTrackSources`). Een stereospoor heeft
  twee balken (L, R), ook bij scherpstellen en meeluisteren.
- **Klikken tijdens het afspelen** stopt het geluid niet (`clickWhilePlaying`
  in de Play-menu): daarheen springen (de motor springt zonder stop) of alleen
  de cursor zetten (standaard sinds 1-12-2026; knippert, volgende play begint daar).
- **Takes en comps** (30-11-2026): "N takes" in de spoorkop klapt de takes
  open. Bovenaan een comp-balk: meerdere comps per spoor (`src/lib/comps.ts`,
  `SongData.comps`; de actieve staat in `regions`), nieuw als kopie, wisselen,
  hernoemen (dubbelklik), weggooien. Takes verbergen zonder weggooien
  (`TrackSpec.hiddenTakes`, oogje), "Show n hidden" toont ze doorgestreept.
  Rekenwerk in `verify:native`.
- **Muis** (30-11-2026, Jasper: "kan je de muis ook normaal maken"): standaard die van
  het systeem. Setup > Preferences > For nerds koos System of OhMyDAW; sinds 1-12-2026
  voorlopig weg (`CURSOR_PICKER = false`, Jasper: "haal voor nerds met andere muis ook maar
  ff weg voor nu"), dus iedereen heeft de systeemmuis (`src/lib/cursor.ts`,
  `CursorPicker.tsx`, per computer in `ohmydaw-cursor`, `data-cursor` op html,
  al gezet door een inlinescript in de root-layout). Plaatjes uit
  `brand/cursors.py` naar `public/cursors/<set>/`. Elke CSS-regel gebruikt
  `var(--cur-*)`; schrijf nooit meer `cursor: pointer` kaal. De ganzenveer is weg.
- **Linialen** aan en uit met de rechtermuisknop op hun naam
  (`StudioState.rulers`); Bars|Beats blijft altijd.
- **Lusbalk (cycle)** in Bars|Beats: slepen zet `loopRange` en Loop aan, klik
  op de balk zet de lus aan of uit, rechts klikken haalt hem weg. Met Loop aan
  speelt en neemt de studio de lus, los van de selectie; opnemen in een lus
  geeft per ronde een take.
- **Click en Count In** tonen een rood REC-label als ze alleen bij opnemen
  gelden.
- **Eén balk bovenin in de app** (vanaf 0.8.0): Windows en Linux zonder rand
  van het systeem (`set_decorations(false)` in setup), de appbalk is sleepbaar
  (`data-tauri-drag-region`) met eigen knoppen (`WindowChrome.tsx`); Mac met
  `titleBarStyle: Overlay`, de bolletjes zweven links over de balk.
- **Remote-adressen** in `src-tauri/capabilities/default.json`: de app mag de
  motor en de updater alleen aanroepen vanaf de adressen die daar staan. Na de
  hernoeming stonden alleen de makemusic-adressen erin, dus 0.3.0 kan vanaf
  ohmydaw.com zichzelf niet bijwerken (opnieuw downloaden).
- **De app-schil** (`src-tauri/`) zet de motor om in commando's; de webkant
  praat ermee via `src/lib/engine.ts`. Het tabblad Motor verschijnt alleen in
  de app.
- **Bouwen voor Windows, Linux en Mac** via `.github/workflows/desktop.yml`,
  alleen met de hand te starten. Apple Silicon vanaf macOS 11, Intel-Macs vanaf
  10.15 (x86_64-build met `MACOSX_DEPLOYMENT_TARGET=10.15`), Windows 10 en hoger.
- **Altijd meeopnemen / Capture** (1-12-2026, 0.17.0, Jasper: zoals zijn oude REAPER-script).
  De ingangsthread kopieert bij `capture_on` alle ingangen naar een eigen rtrb; de schrijfthread
  geeft ze aan `engine/src/capture.rs`: de gekozen kanalen (unie van de ingangen van de
  audiosporen) als wav-segmenten van een minuut in `takes/capture` van de app, de laatste N
  seconden bewaard, plus een piek per 10 ms (u8, wortel) voor het scherm. Tijd = eigen teller
  sinds het aanzetten. Commando's `engine_capture_set/peaks/take`; een stuk wordt een opname in
  `takes` en gaat dan als elke opname naar een take (`placeCapture` in EditWindow, 2 s extra
  ervoor als offset). Strook: `CaptureStrip.tsx` (10x per seconde nieuwe pieken; tekenen per
  requestAnimationFrame vanaf een tape-canvas met een kolom per pixel, alleen nieuwe kolommen
  bijtekenen, één drawImage op een fractionele x; "nu" geschat met performance.now() en de
  samplerate, zacht bijgestuurd per pakketje, 250 ms achter; 0,2 ms per frame gemeten; zet
  capture opnieuw aan na een herstart van de motor; verdwijnt bij een app zonder de commando's).
  Instelling per computer: `ohmydaw-capture` (`captureSettings.ts`, standaard 10 min, zichtbaar).
  Headless testen met een nagebootste `__TAURI_INTERNALS__` (`.qa-out/site/capture.mjs`, app-versie
  0.14.0 zodat een lokaal project opent).
- **Always recording is een spoor** (2-12-2026, Jasper: "als speciale track tonen"): `CaptureStrip`
  tekent een vaste baan onder Click (`.caplane`, kop via `TrackHeadBody` met naam, rood bolletje en
  de minuten; rechtsklik kiest de minuten). De baan loopt in echte tijd, niet in maten: het canvas
  is sticky (`left: var(--hdl)`), zo breed als het zichtbare deel van de tijdlijn, met "nu" aan de
  rechterrand; scrollen van de tijdlijn verschuift hem niet. Hoogte via `pseudoHeights.__capture`,
  verbergen via `captureSettings.visible` (oogje, H toont hem gedimd); het meeopnemen loopt ook
  verborgen door (de component blijft gemount, `show` bepaalt alleen het spoor).
  **Systeemspoor en terugluisteren** (2-12-2026, 0.20.0): klassen `lane trk special special-capture`
  (Click: `special-click`; de kop en gestreepte rand komen van `.special`), rode rand en een pulserend lampje (`cap-pulse`). Spatie of
  het knopje op de keuze (`.capplay`) luistert terug: `engine_capture_audition(from,to,channels)` leest
  het stuk (`Capture::read`, max 5 min) en de uitgang mengt het erbovenop (`Audition::render`, 4 ms
  fades, los van het project); `engine_capture_audition_stop`. Waar het is komt mee in de pieken
  (`audition`, null = stil; ontbreekt bij apps van voor 0.20.0, dan geen knopje). Wiel schuift door de
  tijd (Shift fijner, stopPropagation zodat de tijdlijn niet meescrolt), boven de keuze `--cur-grab`.
  Test: `.qa-out/site/capture-hear.mjs`.
- **Tape-stand (varispeed)** (2-12-2026, 0.19.0, Jasper: "lage bpm opnemen dan bpm verhogen en dan
  speelt die het gewoon sneller af zoals tape machine"): `SongData.tape`, rechtsklik op het tempo
  (`.tempowrap`), oranje TAPE-label ernaast zolang hij aan staat (klik zet uit). Een region speelt dan
  met snelheid `tempo op zijn begin / Take.bpm` (`rateOf`, begrensd 0,25 tot 4) en blijft op zijn maten. `offset`,
  `length` en fades blijven seconden in het bestand; alles in `regions.ts` rekent met een `RegionTime`
  (tempokaart plus snelheid per region, `regionTime`; `fileSec`/`barAfterFile` rekenen om). Geef dus nooit
  kaal `bpm` aan regionfuncties maar `rtime`/`rtimeOf(d)` (EditWindow); de compiler dwingt het af.
  Resamplen: één gevensterde sinc (Kaiser, 16 doorgangen, smaller bij versnellen), gelijk in
  `src/lib/varispeed.ts` (export, stems, webafspelen: `scheduleRegion` met `rate` rekent zelf, geen
  `playbackRate`) en `engine/src/varispeed.rs` (`RegionSpec.rate`, tabel vooraf, geen allocatie).
  `verify:parity` draait een tweede proefproject met tape-stand (`?tape=1`), haalt -127 dB.
- **Tempo- en maatsoortwisselingen** (3-12-2026, app 0.51.0, alles in `docs/tempo.md`): `SongData.tempos`
  (`bar`, `bpm`, `ramp`: geleidelijk vanaf het vorige punt, rechtlijnig per kwartnoot) en `SongData.meters`
  (`bar`, `num`, `den`, hele maten); `bpm` blijft het tempo op maat 0. Rekenwerk in `src/lib/tempoMap.ts`
  (`TimeMap`, `timeMap(song)`: `sec`, `bar`, `secBetween`, `barAfter`, `bpmAt`, `meterAt`, `snap`, `bbt`), in
  `verify:theory`; dezelfde formules in `engine/src/tempo.rs` (`tempos` naast `sections`, ramps, klik en
  aftellen in het tempo van waar je begint). Zonder wisselingen precies als vroeger (`TimeMap.constant`).
  **Nergens meer `240 / bpm`**: vensters van afspelen, export en automation hebben `map` in plaats van `barDur`,
  regionfuncties een `RegionTime`, `snap` een kaart, `formatMinSec` een kaart. De tijdlijn blijft lineair in
  maten (elke maat even breed). Drums en MIDI in kwartnoten (een 16-stappenpatroon beslaat in 3/4 4/3 maat,
  `contentShift` voor `offset`). Scherm: linialen Tempo en Time signature (`TempoRulers.tsx`, aan via
  rechtsklik op een liniaal of het tempo in de balk), raster per maatsoort (`meterGrid`), tempoveld toont het
  tempo op de cursor en zet het punt dat daar geldt (`setTempoAtCursor`, ook TAP). Templates bewaren ze.
  De export van de browser legt region-begin en offset op hele monsters, zoals de motor. Testen:
  `verify:parity` variant `tempo` (-96 dB), `.qa-out/site/tempo.mjs`.
  **Tempo tijdens afspelen** (12-12-2026, Jasper: "bpm aan kunnen passen terwijl je afspeelt en dan moet metronome ook
  aanpassen"): elke nieuwe tempokaart (`tmap`: tempoveld, TAP, tempopunten, Link) gaat terwijl de motor speelt via
  `engine_set_tempo_live` naar de motor (plek in kwartnoten vast, klik en regions meteen in het nieuwe tempo), daarna een
  nieuw arrangement; vroeger alleen met Link. Niet tijdens opnemen. Test: `tests/e2e/livetempo.mjs`.
- **Time-stretch en transponeren** (3-12-2026, app 0.59.0, alles in `docs/stretch.md`; zoals Elastic Audio, Flex en
  Warp). `Region.elastic` (`bpm`: tellen per minuut in het bestand, `mode: "rhythmic"` voor drums) en `Region.pitch`
  (halve tonen, cents als breuk, -24 tot 24). Elastisch ligt in tellen: `fileSec`/`barAfterFile` rekenen dan via
  `quartersBetween`/`barOfQ`, dus tempo, tempokaart en ramps veranderen de lengte, niet de toon; tape-stand blijft apart
  (elastisch wint). Regionmenu blok ELASTIC (`elasticItems` in EditWindow, teksten `src/i18n/stretch.ts`): Follow tempo
  (`setElastic`, verschuift niets), Conform to take tempo, Algorithm, Transpose (rij en `parseSemitones`), op alle gekozen
  regions in een undo-stap. **TCE**: Cmd/Ctrl op een rand (`withStretch`, zone `stretchStart`/`stretchEnd`, `stretchTo`).
  Motor: `nativeSpec` stuurt `elastic: { warp, pitch, mode }` (`elasticWarp`: punten tijdlijn tegen bestand) in plaats van
  `rate`; `engine/src/stretch.rs` rekent vooraf uit (`prepare` over alle kernen in `set_arrangement` en `BounceJob`, cache
  met `Weak`, boven 5 s als float-wav in `<app cache>/stretch` en van schijf gespeeld), daarna gewone monsters: afspelen,
  export, freeze gelijk. Algoritme: crate `stretch/` (Signalsmith Stretch, MIT, header-only C++ via `cc`, vaste seed);
  transponeren is stretchen plus de sinc van de tape-stand (Signalsmith zelf zat tot 11 cent ernaast); Rhythmic knipt op
  aanslagen (`render_slices`). Export van een project met elastische regions gaat via de motor (`usesStretch`). Een
  nieuwe versie van het rekenwerk: `VERSION` in stretch.rs ophogen. Testen: `cargo test -p ohmydaw-stretch`, `stretch::`,
  `verify:theory`, `verify:parity` variant `stretch`, `--example stretch`, `ELASTIC=1` bij `orchestra`/`plugin_load`,
  `.qa-out/site/stretch.mjs`.
- **Audio kwantiseren, transiënten, warp-markers** (4-12-2026, alles in `docs/quantize.md`; zoals Elastic Audio, Flex
  Time en Warp). Motor: `engine/src/transients.rs` (spectrale flux met HFC-weging, begin uit de omhullende van het
  verschilsignaal; gemeten op 0,02 ms gemiddeld, `--example transients`), één keer per take, bewaard als `<wav>.onsets`
  of in `<app cache>/onsets`; commando `engine_take_transients` (seconde f64, sterkte f32), scherm `src/lib/transients.ts`.
  Warp-markers: `Region.elastic.markers` (paren bestand, "zoals het klinkt" in seconden), alle regionfuncties gaan erdoor
  (`fileAtQ`/`qOfFile` in regions.ts), `elasticWarp` zet een punt per marker; de motor had al per-stuk-stretchen.
  Kwantiseren: `src/lib/audioQuantize.ts` (raster, sterkte, swing, venster, gekoppeld: één verschuiving voor alle
  regions, aanslagen binnen 15 ms tellen als één; altijd vanaf het origineel), venster `QuantizeWindow.tsx` met
  voorbeeld zonder undo-stap (`previewQuantize`, `commitQuantize` is één stap), regionmenu ELASTIC en commando
  `quantizeAudio`. Groepsleden doen vanzelf mee (`quantizeTargets`). Streepjes: `drawMarks` in LaneCanvas,
  `StudioState.transients`. Testen: `cargo test -p ohmydaw-engine transients`, `verify:theory`
  (`scripts/verify-quantize.ts`), `verify:parity` variant `warp`, `.qa-out/site/quantize.mjs`.
- **Audio-editor** (8-12-2026, app 0.250.0, alles in `docs/audioeditor.md`; Jasper: dubbelklik op audio deed niets, "met markers
  audio warpen", "bij meerdere tracks tegelijk ... drum editing"): dubbelklik op een region (of regionmenu "Audio editor…")
  opent `AudioEditor.tsx` (`audioeditor.css`, teksten `src/i18n/audioEditor.ts`) op de plek van de piano roll, zelfde
  `midiFloat`, één van de twee tegelijk. Gekozen regions (`multi`, `lastMulti` onthoudt de keuze van voor de dubbelklik) of
  de partners uit `editPartners` staan onder elkaar op één tijdas. Rekenwerk `src/lib/audioEditor.ts` (`markerPlaces`,
  `transientPlaces`, `addMarker` met ankers, `moveRange`, `moveMarker` fasevast, `removeMarker`; `verify-audioeditor.ts`):
  dezelfde `Region.elastic.markers` als kwantiseren, dus de motor hoeft niets nieuws. Aanslag slepen zet en verschuift een
  marker, dubbelklik zet of haalt weg, kop met raster, Q (`openQuantize`), Follow tempo, algoritme, Transpose, Gain, Edit
  pitch, Edit spectrum. EditWindow: `openAudioEditor`, `audioRows`, `editAudioRows`. Test: `tests/e2e/audioeditor.mjs`.
- **Low Latency Mode** (2-12-2026, 0.21.0, Jasper: "moeten we niet ook een extra low latency mode
  inbouwen?"): zoals in Logic. Schakelaar in het Record-menu (rechtsklik), Setup > Audio
  (`LowLatencySwitch`) en commando `lowLatency` (Mod+Alt+L, TEMPLATE_REV 7). Per computer in
  `ohmydaw-engine-config` (`EngineChoice.lowLatency`), niet in het project. Aan: `open_streams` probeert
  `low_latency_buffers(min, max)` (nooit onder 32, kleinste eerst; in- en uitgang samen via `buffer_range`)
  en valt anders terug op de gewone buffer met `RunningInfo.lowLatencyRefused` (LL omlijnd, melding).
  Meeluisteren loopt dan hooguit één buffer plus 32 frames achter (`monitor_backlog`) in plaats van twee.
  Meeluisteren gaat nooit door inserts (fader, pan, master; test `meeluisteren_voegt_geen_vertraging_toe`):
  komen er effecten of plug-ins op het meeluister-pad, sla die met vertraging dan over in deze stand.
  Omzetten start de motor opnieuw (`restartEngine`, tijdens afspelen pas bij de volgende start);
  `useEngineEpoch` laat EditWindow meeluisteren, ingangen en gains opnieuw sturen. `Status.bufferFrames` is
  de echte callbackgrootte. cpal kent geen WASAPI-exclusief: op Windows is ASIO de weg naar kleine buffers.
  Test: `.qa-out/site/lowlatency.mjs`; `cargo run -p ohmydaw-engine --example probe` (Mini: 32 frames, 2,9 ms uit).
  Sinds 0.230.0 (testronde op Jaspers MacBook) zijn schakelaar en LL-label onder Tools > Audio blauw (`--blue71`, zoals de
  bliksem), nooit oranje. Tools > Audio, Remote en de triad-trainer zijn `SetupWindow` in StudioMenus.tsx: te verslepen
  aan de kop (`useDragWindow("setup-<venster>")`, plek bewaard), labels niet selecteerbaar (`.win .wb` user-select none,
  invoer en `.selectable` wel), een klik ernaast sluit. Customize > Preferences heeft een knop "Audio…" (`openAudioSetup`
  in customize.ts, event `studio:audio`: Customize dicht, Audio open); één venster voor audio. Test: `tests/e2e/setupwin.mjs`.
- **Kanaalnamen van de kaart** (6-12-2026, app 0.239.0, alles in `docs/channelnames.md`; testronde met een UAD van 32 in):
  `engine/src/chnames.rs` leest op de Mac per kanaal `kAudioObjectPropertyElementName` (eigen FFI, apparaat via de UID),
  bij ASIO (app 0.257.0) `ASIOGetChannelInfo` van de geladen driver (symbool van de SDK met zijn MSVC-naam; CI-job
  `engine-windows` linkt het), bij WASAPI (`dwChannelMask`) en ALSA (`snd_pcm_query_chmaps`) alleen speakerposities en
  alleen bij meer dan twee kanalen; `says_nothing` gooit "1" en "Input 3" op kanaal 3 weg.
  `RunningInfo.inputNames`/`outputNames` (leeg = geen naam). Scherm: `src/lib/channelNames.ts`
  (`channelText`, `pairName` "Monitor L/R", `groupChannels` per stam), `ChannelChoices.tsx` (`inputChoices`: nummer klein
  ervoor `.chn`, `optgroup` per stam), `Select searchable` vanaf 17 kanalen, `outLabel(ch, names)`. **Opgeslagen blijft het
  kanaalnummer.** Een nieuwe plek die een kanaal toont: `channelText`/`channelLabel` met de namen. Proef `--example
  channames`; test `verify-channelnames.ts`, `tests/e2e/channelnames.mjs` (`OLD=1` zonder namen).
- **Ableton Link** (3-12-2026, app 0.71.0, alles in `docs/link.md`): tempo, maat (phase) en start/stop delen met
  andere apps op het netwerk. SDK via crate `rusty_link` (GPL-2.0-or-later, onder GPL-3.0 samen met onze AGPL; CMake en
  libclang nodig bij het bouwen; `target` staat in de exclude van tsconfig, want CMake legt daar `compiler_depend.ts`).
  Eén sessie per proces (`engine/src/link.rs`, overleeft een herstart van de motor), commando's in `src-tauri/src/link.rs`.
  De uitgang zet per buffer neer wanneer zijn eerste monster klinkt (klok van Link plus de uitgangsvertraging,
  `Feed::publish`/`Shared::heard_at`); de rekenthread wacht bij een start in stilte tot de maat van de sessie
  (`wait_frames`, telt als aftellen) en schuift per blok bij (`step`/`nudge`: tot 4 monsters, boven 20 ms springen).
  Quantum = de maat in kwartnoten. Zolang Link aan staat speelt het stuk in het tempo van de sessie zonder tempopunten
  (`linkBpm`/`linked()` in EditWindow; het project verandert niet, export gebruikt de eigen kaart); tempo tijdens
  spelen via `engine_set_tempo_live` (plek in kwartnoten vast, `tempo_gen`). Eigen tempo gaat naar de sessie.
  Start/Stop Sync (standaard aan): niet tijdens opnemen. Scherm: blok `link` in de balk (LINK met aantal apps,
  rechtsklik), `src/lib/link.ts` (poll 10/s, `ohmydaw-link`). Meten: `--example link_sync` (twee processen, ~0,03 ms).
  Test: `.qa-out/site/link.mjs`.
- **Automation** (2-12-2026, 0.23.0): `src/lib/automation.ts`. Per spoor `TrackSpec.automation`, master
  `mix.masterAutomation`: sleutel `volume`, `pan` of `fx:<effect-id>:<param>`, punten `{ at, v }` in maten
  (volgen het tempo, net als regions). Rechte lijn tussen punten; volume in dB (dus exponentieel in
  versterking, `exponentialRampToValueAtTime`), de rest lineair; voor het eerste en na het laatste punt
  vlak. Een lijn zonder punten doet niets (dan de fader/knop). Galm `size` en `tone` niet (`auto: false` in
  `EFFECTS`). Effecten hebben `Built.targets(key)` en `update(e, skip)`: een geautomatiseerde parameter wordt
  niet door `update` gezet. Paden: mixer (`auto`-GainNode na de fader, `play(window)` per ronde, `hold(bar)`
  bij stilstand), export en stems (`channelIn` in bounce.ts), motor (`Curve` in arrange.rs per monster,
  `volumeAuto`/`panAuto`/`masterAuto` in seconden; effectlijnen zitten in de stem, `stemKey` kent ze).
  UI: rechtsklik spoorkop of master "Show automation" (`StudioState.autoLanes`), `AutomationLane.tsx` (SVG,
  tekent zelf tijdens slepen, één `update` bij loslaten). `verify:parity` heeft een derde proefproject
  (`?auto=1`, haalt -138 dB); `verify:native` controleert de spec. Test: `.qa-out/site/automation.mjs`.
  Effectlijnen op de master gaan via `insertSpecs(masterInserts, masterAutomation)` ook de motor in (sinds 0.24.0;
  `verify:parity` variant "effecten" heeft een lijn op de limiter-gain van de master).
  **Volgen en opnemen** (3-12-2026, 0.46.0): `src/lib/autoLive.ts` is per venster de plek met lijnen, modus, playhead
  (`setAutoBar` in `showPos`) en of er gespeeld wordt. Een knop meldt zich met `useAutoValue(id, waarde, apply)`
  (id `<spoor>|<parameter>`) en tekent buiten React om (MeterFader, Knob, `AutoNum`, SendSlot, `FxParam` in FxWindow).
  `touchStart/Move/End`: `touchMove` geeft true als de beweging bij de lijn blijft (er is een lijn, of er wordt
  geschreven); dan zet de knop het project niet. Modus per spoor `TrackSpec.autoMode`, master `mix.masterAutoMode`
  (zonder: Read); menu `autoModeItem` (autoModeMenu.ts) in de spoorkop, de baan (`button.am`) en de strook (`.automode`
  in `sec io`). Schrijven: `AutoWriter` (`src/lib/autoWrite.ts`): Touch schrijft zolang je vasthoudt en glijdt in
  `GLIDE_S` terug, Latch tot Stop, Write vanaf Play (volume, pan en elke lijn die er is) en wordt daarna Latch;
  stilstaan plus een knop met een lijn (niet Read) zet een punt op de cursor. Tijdens de pas gaan voorlopige lijnen
  (`passRef`, `autoPass`, `withLanes`) naar mixer en motor (je hoort wat je doet); bij Stop alles in één `update`
  (één undo). Uitdunnen `thinPoints` (1,5% van de baanhoogte), invoegen `writeSegment`, `placePoint`: in
  `verify:theory`, met de schrijver als geheel. Het losse Mix-venster krijgt `lanes`/`autoMode` per strook en `at`
  in de meters, en stuurt `touch`/`autoMode` terug. Test: `.qa-out/site/autowrite.mjs`, `autowrite-native.mjs`.
  **Trim en Off** (app 0.185.0, alles in `docs/automation-modes.md`): Trim schrijft een verschil bovenop de lijn
  (`trimPoints`, stilstaand schuift de hele lijn: `shiftPoints`; zonder lijn doet hij niets), Off laat de lijn staan maar
  niemand leest hem (`autoOff` vooraan in `withModulators`, `setLiveLanes` slaat hem over). Test: `verify-autotrim.ts`,
  `.qa-out/site/autotrim.mjs` (`DEVLOG=1`).
  **Plug-ins van anderen** (app 0.186.0, `docs/automation-modes.md`): lijnen `fx:<insert>:<parameter-id>` (getal, 0..1).
  Parameters uit de host (`engine_plugin_params`, cache `src/lib/pluginParams.ts`, `paramsOf` toont ze), de motor stuurt
  per buffer de waarden (`FxPlan.pcurves`, shm VERSION 9 `set_params`/`take_params`, hooguit 64 per insert); gebaren uit
  het plug-in-venster (CLAP gesture, VST3 begin/endEdit, AU listener; beweging telt alleen binnen een gebaar) via
  `engine_plugin_touches` naar `touchStart/Move/End` (poller 25/s in EditWindow), dus Touch/Latch/Write/Trim werken.
  Vastgehouden parameters slaat de host over. Test: `verify-pluginauto.ts`, `.qa-out/site/pluginauto.mjs`, proeven
  `--example params` en `au_gesture` (plugins).
  Nog niet: alleen bepaalde parameters schrijven, automation van instrument-plug-ins.
- **Audiothreads**: geen slot, geen allocatie, geen bestanden in de callbacks.
  Alleen atomics en ringbuffers; wav schrijven gebeurt in een eigen thread.
- **Geen commando op de hoofdthread** (4-12-2026, Setup > Audio liet de app vastlopen: een gewoon
  `#[tauri::command] fn` draait op de hoofdthread, en een geluidskaart of slot dat niet antwoordt zet
  dan de hele app stil). Elk commando is `async fn` of `#[tauri::command(async)]`;
  `scripts/verify-commands.ts` (in `verify:native`, dus CI) weigert anders. `src/lib/hangWatch.ts`
  (in `HotkeysProvider`) meldt een commando boven 4 s als `SlowCommand` en een stilstaand scherm als
  `Freeze` (met wat er liep) in de client-error-log; een commando dat terecht lang duurt: in `SLOW_OK`.
- **Foutmeldingen uit het scherm** (bugjacht 4-12-2026): `/api/client-error` schrijft ook in de tabel
  `client_errors` (drizzle/0009; de containerlog is weg na elke deploy). Lezen op iam-main: `SELECT at, kind,
  app, message FROM client_errors ORDER BY at DESC LIMIT 50`. `installErrorWatch` (hangWatch.ts) meldt elke
  onafgevangen fout en promise zonder catch (`Uncaught`, `Unhandled`). `scripts/verify-invoke.ts` (verify:native)
  weigert een `call("x_y")`/`invoke` naar een commando dat niet in `generate_handler!` staat. Rooktest over de
  hele studio: `.qa-out/site/sweep.mjs` (elk menu-item in Edit en Mix, rechtsklik geeft een menu en een tweede
  sluit het, Esc sluit elk venster, geen paginafouten; `ENGINE=webkit` voor het venster van de Mac-app).
  **Eén handeling, één naam** (0.206.0): `scripts/verify-labels.ts` (verify:theory) weigert twee commando's met dezelfde of
  bijna dezelfde naam (behalve cijfers en tegenstellingen; echte uitzonderingen in `ALLOW` met de reden), een id twee keer
  in het macOS-menu, en een menu-item dat heet als een commando zonder dat commando te zijn.
  **Esc sluit een zwevend venster** (0.205.0): `useEscClose(onClose)` (`studio/useEscClose.ts`, één stapel, het bovenste gaat
  dicht; niet in een tekstveld, niet als er een menu of vraag open is). FxWindow (ook de EQ), Analyzer en Sampler
  gebruiken het; een nieuw zwevend venster ook. Meldingen rechtsboven sluiten met hun ×: `tests/e2e/toasts.mjs`.
  **Menu's boven zwevende vensters** (7-12-2026): `.studio` is `position: fixed` en dus een eigen stapel; zwevende
  vensters (Customize, plug-in-kiezer, Undo History) hebben daar z 1400, menu's (`.appbar .drop`, `.side .ph .drop`,
  `.ctxmenu`, `.colorpick`) 1460. Een nieuw menu of venster in `.studio`: menu boven 1400, venster eronder. Vragen
  (`.askover`) en keuzelijsten (`.selmenu`) hangen aan body en liggen daar al boven. Test: `tests/e2e/customize.mjs`.
  **Kwaliteitsronde 5-12-2026** (0.225.0): `appInit` in `tests/e2e/lib.mjs` kent ook Remote (`window.__remote`) en samplemappen
  op schijf (`window.__samples`, `samples_*`). `browser.mjs` draait in WebKit als bevroren app (mappen via +, Show in Finder,
  weghalen met Undo), `toolbar-app.mjs` doet stemapparaat en Remote-knop. `themesweep.mjs` (nog niet in run.mjs) wisselt elk
  ingebouwd thema in de bevroren app en meet het contrast van alle zichtbare tekst in Edit, Mix, stemapparaat, Remote en een
  menu: onder 2:1 is een fout, `LIST=1` toont alles onder 3:1. **Tekst in een kleur leesbaar op elk thema**: neem een
  familie (`--green`), niet het accent (`--hl` is in sommige thema's oranje), en meng met de tekstkleur
  (`color-mix(in srgb, var(--green) 45%, var(--ink))`); op een mid-grijze balk liever het vak kleuren dan de tekst.
- **Stemapparaat in de app via de motor** (0.109.0): `engine/src/tap.rs` takt een ingang af, commando
  `engine_input_tap`; buiten de app `getUserMedia`. Test: `.qa-out/site/tunerengine.mjs`.
- **Stemapparaat in de balk** (0.216.0, Jasper: "zonder tuner te openen ook gewoon kan tunen", zoals de FM9): het blok
  `tuner` in de gereedschapsbalk is `InlineTuner` (`TunerViews.tsx`, `tuner.css`, teksten `src/i18n/tuner.ts`) en luistert
  altijd: noot met ♯/♭ en octaaf, strook met naald of strobe, groen binnen `IN_TUNE` (2 cent), rood vanaf 15. Klik opent
  `TunerWindow`: zwevend, te verslepen (`useDragWindow("tuner")`), Esc sluit, nooit modaal (StudioMenus rendert hem buiten
  `.win-overlay`). Ingang, A4 (`REFS`), weergave, ♯/♭ ook via rechtsklik (`tunerMenu`); per computer in `ohmydaw-tuner`.
  Rekenwerk `src/lib/tuner.ts`: `detectTone` (YIN grof op ~12 kHz, dan precies op de volle samplerate, controle op
  subharmonischen), `ToneTracker` (octaafsprongen negeren, mediaan, glijden, 700 ms vasthouden). `src/lib/tunerFeed.ts`
  is één lus voor alle kijkers (50 ms, `engine.inputTap`), EditWindow zegt de ingang (`setTunerTrackChannel`: gekozen
  spoor, anders het eerste scherpe). Alleen DOM, geen React per meting. Test: `scripts/verify-tuner.ts` (in
  `verify:theory`, B0 tot C6 op 44,1 en 48 kHz, hoogstens 0,5 cent schoon), `.qa-out/site/tunerbar.mjs` (`SHOT=<map>`).

## Voor je muziektheorie aanraakt

Draai `pnpm verify:theory`. Dat vergelijkt de code met een met de hand
ingetypte waarheid: de hele hals, alle 24 toonsoorten met hun spelling en
voortekens, de CAGED-ketens, de open grepen, de triads en de trapanalyse.
Lees eerst `.claude/skills/muziektheorie/SKILL.md`. Belangrijkste regel: schrijf
de verwachte waarde eerst zelf uit, nooit overtypen van wat de code produceert.

## Hoe het in elkaar zit

| Pad | Wat |
|---|---|
| `src/lib/theory.ts` | pitch classes, akkoord-parser, toonsoorten, trapanalyse, transponeren, spelling per toonsoort |
| `src/lib/chords.ts` | hele akkoordgrepen met vingerzetting (open, E-vorm, A-vorm, verminderd) |
| `src/lib/fretboard.ts` | triad-grepen per omkering en snarenset |
| `src/lib/caged.ts` | halsnoten en de vijf CAGED-posities |
| `src/lib/keyfacts.ts` | voortekens, verwante toonsoorten, open akkoorden, capo-tip |
| `src/lib/constraints.ts` | de eisen van een challenge en de controle daarop |
| `src/lib/audio.ts` | afspelen: snaren, klik, referentietoon |
| `src/lib/pluckSynth.ts` | de snaarklank, in JavaScript uitgerekend zodat hij op toon staat |
| `src/lib/pitch.ts` | toonhoogte herkennen (YIN) voor het stemapparaat |
| `src/lib/tunings.ts` | stemmingen voor gitaar, bas en ukelele |
| `src/components/Tuner.tsx` | stemapparaat: microfoon plus referentietonen |
| `src/components/TriadTrainer.tsx` | drieklanken op de hals: bekijken en quiz |
| `docs/inventaris.md` | wat er nodig is en in welke volgorde |
| `docs/architectuur.md` | de ombouw naar desktop-DAW met notatie en tab |
| `docs/zware-sessies.md` | plan (3-12-2026): 100+ mics en plug-ins soepel (per kanaal opnemen, streamen, alle kernen, plug-ins per keten) en de studio in de app; stappen 0 tot 9 |
| `docs/voice.md` | luidheid (EBU R128), export met doel, de-esser, gate, ruisonderdrukking en de stemketen |
| `docs/amp.md` | gitaarversterker: karakters, toonstack, uitgerekende kasten, oversampling, het venster, testen |
| `docs/embed.md` | de insluitbare opnemer: insluiten, partners, veiligheid (frame-ancestors, postMessage), opnemen in elke browser, het bestand |
| `docs/multiband.md` | multiband-compressor: LR4-wissels met vlakke som, compressor per band, solo en bypass, het venster, testen |
| `docs/spectral.md` | spectraal bewerken: spectrogram uit de motor, kiezen met rechthoek en penseel, dempen, weghalen en heal via het verschil |
| `docs/saturate.md` | saturatie en distortie: soorten, oversampling (Kaiser-FIR, polyfase), vertraging, testen |
| `docs/presets.md` | presets voor effecten: wat erin zit, KEEP, herkennen, opslag en samenvoegen, testen |
| `docs/automation-modes.md` | automation Trim (verschil bovenop de lijn), Off (lijn bewaard, niet gelezen) en parameters van plug-ins van anderen |
| `docs/cue.md` | cue-mixen: een spoor of send naar een uitgangspaar van de kaart, meeluisteren, wat niet in de export gaat |
| `docs/palette.md` | command palette: alle commando's doorzoeken en uitvoeren, hoe het zoekt en ordent |
| `docs/folders.md` | track folders: sporen in een map zonder bus, demp en solo, wat wel en niet als groep telt |
| `docs/layers.md` | instrumentlagen en slepen uit de browser: doelen, label, keuzemenu, lagen in de motor als sub-sporen |
| `docs/vca.md` | VCA-faders: volume van leden zonder bus, lijnen optellen in dB, demp en solo |
| `docs/tempodetect.md` | tempo uit audio: tellen en maatstrepen uit een opname, tempokaart zetten of de region laten volgen |
| `docs/comping.md` | comping per stuk: vegen over takes los van maatgrenzen, crossfades op de naden, samensmelten |
| `docs/versions.md` | versies van een projectmap in het scherm: lijst, terugzetten met undo, wat wel en niet meegaat |
| `docs/videoexport.md` | video-export: beeld ongewijzigd plus de mix als PCM in een .mov, waarom geen AAC of ffmpeg, de muxer |
| `docs/strippresets.md` | strook-presets: wat erin zit, sends en sidechains op naam, opslag naast de effectpresets |
| `docs/markers.md` | markers: nummers, liniaal, lijst, sneltoetsen per set, mee met tijd en arranger, DAWproject |
| `docs/punch.md` | punch in/out: balk, auto en quick punch, pre- en post-roll, monster-exact knippen |
| `docs/modfx.md` | chorus, flanger en phaser: parameters, de rekensom (LFO, vertraging, allpass), testen |
| `docs/analyzer.md` | de analyzer: bron, spectrum, goniometer, correlatie en breedte, ballistiek |
| `docs/eq.md` | de EQ met acht banden: parameters, rekenen in browser en motor, oude projecten omzetten, spectrum uit de motor |
| `docs/vensters.md` | meer vensters: Edit en Mix los en meerdere tegelijk, het hoofdvenster als baas, de gemeten kosten |
| `docs/offline.md` | freeze, bounce in place en audio bewerken (AudioSuite): hoe en waar |
| `docs/dawproject.md` | DAWproject importeren en exporteren: schema, wat wel en niet meegaat, testen, licentie |
| `docs/chords.md` | piano roll op de toonsoort en akkoorden herkennen uit audio: hoe, metingen, grenzen |
| `docs/export.md` | het exportvenster: doelen, bereik, formaten, naam en map, hoe het rekent, waarom geen AAC |
| `docs/notes.md` | het Notes-paneel: editor, blokken aan een plek, teleprompter, emoji overal, plakken, DAWproject |
| `docs/remote.md` | telefoon en tablet: server in de app, koppelen, het protocol (berichten en meterframe), testen zonder app |
| `docs/browser.md` | de browser als eigen paneel: plekken, mappen (ook van schijf in de app), slepen, toetsen |
| `docs/tablet.md` | aanraken in Edit (knijpen, twee vingers, lang drukken) en de tablet-pagina als extra venster over Remote |
| `docs/link.md` | Ableton Link: licentie, hoe de motor meeloopt, tempowisselingen, metingen |
| `docs/stretch.md` | time-stretch en transponeren: elastische regions, TCE, het algoritme, metingen |
| `stretch/` | crate `ohmydaw-stretch`: Signalsmith Stretch (vendor/) achter een C-schil, ritmisch knippen |
| `docs/projectmappen.md` | plan: projecten als map op schijf in plaats van browseropslag en server (1-12-2026) |
| `project/` | crate `ohmydaw-project`: projectmappen lezen, atomisch schrijven, versies, slot, gekozen mappen (`Roots`) |
| `src-tauri/src/projects.rs` | commando's `project_*` voor het scherm; vensters opent de app zelf, de pagina kiest nooit een pad |
| `engine/src/tempo.rs` | tempo- en maatsoortkaart, waar de klik valt |
| `src/lib/tempoMap.ts` | dezelfde kaart voor het scherm: maten, kwartnoten en seconden, ramps, raster in de maatsoort |
| `engine/src/engine.rs` | de draaiende motor: klik, meeluisteren, opnemen |
| `engine/src/midiin.rs` | MIDI-invoer: ingangen, live spelen, sustain, opnemen naar noten |
| `engine/src/align.rs` | een opname op de goede plek op de tijdbalk |
| `engine/src/recfile.rs` | opnemen per kanaal: mono wav, RF64 boven 4 GB, peakbestanden, lezen van een opnamemap |
| `src-tauri/src/lib.rs` | de commando's van de desktop-app |
| `src/lib/useRecorder.ts` | alle kanalen van de geluidskaart tegelijk, knippen per ronde |
| `src/lib/comp.ts` | samenstellen: per maat een take kiezen en dat afspelen |
| `src/lib/timeline.ts` | tellers, comp per spoor, kiezen en weggooien van takes |
| `src/lib/mixer.ts` | het mengpaneel en de fadercurve |
| `src/lib/keys.ts` | de 24 toonsoorten met hun gangbare spelling |
| `src/content/challenges.ts` | de challenges, los van toonsoort |
| `src/components/studio/` | Dashboard, Edit- en Mix-venster, panelen, menu's |

## Beslissingen die al genomen zijn

- **Challenges staan los van toonsoort.** Je kiest bij het beginnen een
  toonsoort; challenges met `keySlots: 2` laten je er twee kiezen (van, naar).
- **De figuurtjes zijn weg** (28-11-2026). Komen ze terug, dan staan de 24
  karakters, hun 3D-opbouw en het gedeelde WebGL-venster in de git-geschiedenis
  vóór de commit "De app wordt een DAW". Twee lessen daaruit: een browser geeft
  maar een handvol WebGL-contexten (dus één gedeeld canvas met scissor), en
  react-three-fiber liet onder deze React-versie niets zien (dus kaal three.js).
- **Opnames staan lokaal, in de browser van de computer waarop gespeeld is**
  (IndexedDB, zie `src/lib/takeStore.ts`). Naar de server gaan alleen de
  gegevens, geen byte geluid: dat scheelt opslag en het is ook eerlijker. De
  prijs is dat opnames niet meeverhuizen; een opname van elders staat er wel
  maar klinkt niet, en zegt dat ook. Oudere opnames met `storage: "server"`
  staan nog op schijf onder `MAKEMUSIC_DATA` en blijven werken.
- **Wat je opneemt speelt meteen mee.** De maten van een verse opname worden
  in de comp gezet; kiezen is er voor als er meerdere rondes over dezelfde
  maten liggen, niet om je opname überhaupt hoorbaar te maken.
- **Elk spoor heeft een gain in decibel** die voor de meter zit, dus hij geldt
  meteen voor je meter, je golfvorm, het meeluisteren en wat er opgenomen wordt.
  De meter zegt in cijfers hoe hard het hoogste stukje was, rood boven nul.
- **De rondgang wordt gemeten, niet geschat.** Bij Instellingen speelt de app
  tikjes uit je uitgang en zoekt ze terug op de klok van de geluidscontext
  (`public/latency-probe.js` plus `src/lib/latency.ts`). Dat getal blijft in de
  geluidsinstellingen staan en geldt voor al je opnames. Zonder meting valt hij
  terug op wat de browser en je kaart zeggen, en die kaart meldt vaak nul.
- **Een opname wordt teruggeschoven met de rondgang.** Wat je speelt komt
  vertraagd binnen en de klik waar je op speelt kwam ook al vertraagd uit je
  uitgang; samen staat je spel dus te laat in het bestand. Bij het opnemen
  wordt die tijd gemeten en als `offsetMs` bewaard, en het afspelen slaat dat
  stukje over. Op het blok kun je het met de hand bijstellen, want de meting is
  een schatting en verschilt per opstelling.
- **Een opname weet hoe lang hij echt is**, niet hoe lang het bereik was waarin
  je opnam. Anders ligt er een blok van acht maten waar je er twee speelde.
- **De speler plant vooruit in stukjes** in plaats van alles in één keer, want
  anders kan een lus niet eindeloos doorlopen.
- **Bij loop-opnemen wordt de opname per ronde doorgeknipt.** De nieuwe opname
  begint vóór de oude stopt, zodat er geen gaatje in je spel valt. De eerste
  knip gooit het aftellen weg. Een take weet zijn eigen tempo en maatbereik,
  anders kun je hem later niet op zijn plek leggen.
- **Het scherm houdt zijn eigen lijst opnames bij** en haalt die op via
  `/api/takes?songId=`. Het questscherm kent nog geen stuk, dus wat de server
  meegeeft is daar altijd leeg.
- **De ingang van een spoor is één keuze**: kanaal 1, of het paar 1-2 als je in
  stereo wil. Geen los knopje voor mono of stereo ernaast. Het aantal kanalen
  moet bij het aanmaken van de bestemming vaststaan; achteraf zetten laat de
  stroom gewoon tweekanaals.
- **Een opname tekent een baan per kanaal**, dus je ziet aan het blokje of het
  mono of stereo is.
- **De stopknop van het transport maakt ook je opname af.** Deed hij dat niet,
  dan bleef de recorder lopen en verdween je spel zonder ooit bewaard te worden.
- **De comp is niet meer dan een lijstje maatnummers** in de songgegevens; de
  opnames zelf blijven onaangeraakt. Afspelen speelt ze mee op hun plek, dus er
  is geen aparte knop om je comp te horen.
- **Sporen staan in de songgegevens**, elk met zijn eigen kanaal. Scherpstellen
  zet de ingang open; er is geen verbind-knop in het arrangement.
- **Meeluisteren via de browser loopt altijd achter** en dat is niet op te
  lossen; de app vraagt om de kleinste buffer en zegt erbij hoeveel het is.
  Wie een kaart met eigen meeluisteren heeft moet dat daar aanzetten.
- **Meeluisteren wordt niet bewaard en heeft geen pad zolang het uit staat.**
  Het is geen instelling in je stuk maar een keuze voor nu, en de verbinding
  naar de uitgang wordt pas gelegd als je hem aanzet. Een node met het volume
  op nul die wel aan de uitgang hing heeft twee keer voor rondzingen gezorgd.
- **Een akkoord is een lijst intervallen** (`KINDS` in `theory.ts`). Een
  achtervoegsel dat er niet in staat wordt niet geraden: `parseChord` geeft
  dan null. Hoofdletter-M is betekenisvol (CM7 is maj7, Cm7 is mineur).
- **Een greep die alleen de drieklank is heet `partial`** en het scherm zegt
  dat erbij. Controle 13 eist dat elke andere greep precies het akkoord laat
  klinken.
- **De snaarklank wordt niet met een DelayNode-lus gemaakt.** Zo'n lus kan in
  Web Audio niet korter dan 128 monsters, dus alles boven ongeveer 375 Hz klonk
  te laag. `pluckSynth.ts` rekent hem uit; controle 17 meet de toonhoogte na.
- **Spotify geeft geen toonsoort of geluid** aan nieuwe apps (audio features
  dicht sinds nov 2024, ontwikkelmodus vanaf feb 2026 alleen Premium en vijf
  testgebruikers). Het is een extra ingang, nooit de enige. Zie
  `docs/inventaris.md`.
- **Alles in de tijdbalk hangt aan `BAR_W`** uit `Arranger.tsx`. Verander je die,
  dan schuift ook de playhead mee.
- **De playhead en de meters gaan buiten React om.** Zestig keer per seconde de
  staat verzetten laat de hele werkplek hertekenen.

## Waar we gebleven waren

Werkend: quests, de werkplek met drie kolommen, akkoorden slepen of kiezen bij
hover, toonsoortenscherm met 3D-figuur, CAGED-hals en de hals vanuit de speler,
tweetaligheid, afspelen met tempo en klik, tekst per deel, opnemen met keuze
van ingang, een lus over een deel of maatbereik, elke ronde een eigen take, per
maat kiezen welke take je houdt, en een arranger met een lopende playhead en
meerdere sporen tegelijk.

Daarnaast onder Oefenen: een stemapparaat (microfoon en referentietonen, tien
gitaarstemmingen, bas, ukelele) en een triad-trainer met quiz.

Nog te doen, in deze volgorde (details in `docs/inventaris.md`):
1. **Liedjesspeurtocht**: titel plus artiest, tekst via LRCLIB, en stap voor
   stap zelf de toonsoort, akkoorden en grepen vinden.
2. **Spotify koppelen**: bibliotheek, afspelen en een stuk in lus.
3. **GetSongBPM** als hint voor toonsoort en tempo.
4. **Meer klanken en een zangspoor** voor covers.
5. **Uitrusting vrijspelen**: de slots staan er al, leeg.
6. **Gehoor-quests**: fragmenten herkennen (toonsoort, progressie).
