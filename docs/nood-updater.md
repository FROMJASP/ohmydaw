# Nood-updater

Vanaf app 0.229.0. Aanleiding: 0.130.0 liep op Jaspers MacBook bij het openen vast op het foutscherm
("TypeError: Attempted to assign to readonly property"). De updater zat alleen in het scherm
(`UpdateCheck.tsx`, de knop op `ErrorScreen`), dus zo'n versie kreeg nooit een update.

## Hoe het werkt

- `src-tauri/src/rescue.rs` start bij `setup` een eigen thread (`ohmydaw-rescue`). Die wacht nooit op het
  scherm: hij wacht hooguit 15 s op een gezond-signaal.
- Het scherm meldt zich gezond met het commando `app_alive` (`AppAlive.tsx` in de studio-layouts, 2,5 s na
  het tekenen en alleen als er geen `[data-error-screen]` staat) en kapot met `app_broken` (in `ErrorScreen`).
  Beide via `src/lib/appHealth.ts`, zonder imports, zodat het ook in een half kapot scherm werkt.
- Geen gezond-signaal binnen 15 s, of een kapot-signaal: de thread zoekt via tauri-plugin-updater vanuit
  Rust (zelfde `latest.json` en sleutel als het scherm, alleen een nieuwere gewone versie, nooit een
  proefversie). Is er een, dan een venster van het systeem (tauri-plugin-dialog): "A new version of
  OhMyDAW is available (x.y.z). Install and restart?" met Install en Later.
- Install: downloaden en installeren met de voortgang als vlak over het hoofdvenster (via `eval`, werkt ook
  op een lege of kapotte pagina), dan opnieuw starten. Mislukt het twee keer, dan een venster met een link
  naar ohmydaw.com.
- Later: deze keer niet meer vragen. Na een volgende foutmelding hooguit eens per 5 min opnieuw zoeken.
- Is het scherm gezond, dan gebeurt er niets: de melding in het scherm (`UpdateNotice`) is de enige.
  Kwam het scherm na 15 s toch nog op (trage computer) voor er een update gevonden is, dan ook niets.
- In een debug-build (`pnpm desktop`, versie 0.1.0) staat het uit, behalve in de proefstand.

## Vastlopen tijdens bijwerken (23-12-2026)

Jasper: "hij loopt vast op downloaden en ik kan de app ook niet afsluiten". De commando's draaien op een handvol gedeelde
threads. Een plug-in die niet antwoordde hield het slot van de motor vast, het scherm bleef elke seconde vragen, en alle
threads wachtten: dan antwoordt ook de updater en `window.close()` niet meer. Sindsdien:

- `waiting()` in lib.rs (`block_in_place`) om alles wat op de motor wacht; `verify-commands` weigert `audio.0.lock()` erbuiten.
- Vragen aan een plug-in (`PluginRef`) houden het slot van de motor niet meer vast.
- De bewaker van de plug-in-host grijpt ook in als er vragen lopen (`hung` in bridge.rs, drie keer de gewone tijd).
- Een download die 45 s stilvalt wordt een melding met Try again en de site (`UpdateCheck.tsx`).
- Sluiten gaat via `app_close` (closing.rs, hoofdthread); 6 s later stopt de app zelf.
- Een commando zonder antwoord meldt zich na 20 s als `Stuck` in `client_errors` (hangWatch.ts).

Test: `tests/e2e/update.mjs`, `wachters_houden_de_andere_commandos_niet_op`, `--example proefrit`.

## Nabootsen

Omgevingsvariabelen bij het starten van de app (debug of release):

| Variabele | Wat |
|---|---|
| `OHMYDAW_RESCUE_TEST=crash` | het scherm gooit een fout bij het tekenen (`AppAlive`), dus ErrorScreen en `app_broken` |
| `OHMYDAW_RESCUE_TEST=blank` | het hoofdvenster wordt leeg gemaakt en `app_alive` telt niet: na 15 s het venster |
| `OHMYDAW_UPDATE_URL=<url>` | een andere `latest.json`, bijvoorbeeld een nep-versie op localhost |
| `OHMYDAW_RESCUE_WAIT_MS=<ms>` | korter wachten op het gezond-signaal |

Voorbeeld met een nep-`latest.json` (versie 9.9.9; installeren faalt op de handtekening, dan zie je de
foutmelding met de link naar de site):

```sh
mkdir -p /tmp/fakeupd && cat > /tmp/fakeupd/latest.json <<'J'
{"version":"9.9.9","notes":"test","pub_date":"2026-12-05T00:00:00Z","platforms":{
 "darwin-aarch64":{"signature":"x","url":"http://localhost:8799/x.tar.gz"},
 "darwin-x86_64":{"signature":"x","url":"http://localhost:8799/x.tar.gz"}}}
J
(cd /tmp/fakeupd && python3 -m http.server 8799 &)
OHMYDAW_RESCUE_TEST=blank OHMYDAW_UPDATE_URL=http://localhost:8799/latest.json pnpm desktop
```

Een echte rondgang (installeren en herstarten): een oudere release-build installeren en zonder
`OHMYDAW_UPDATE_URL` starten met `OHMYDAW_RESCUE_TEST=crash`; hij vindt dan de echte nieuwste versie.

Testen zonder app: `cargo test -p ohmydaw-desktop --lib rescue` (de beslisregel en het bezig-vlak).
`verify:native` controleert dat beide commando's async zijn en in `generate_handler!` staan.
