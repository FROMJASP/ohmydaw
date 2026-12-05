//! Nood-updater (docs/nood-updater.md). De gewone update-melding zit in het scherm
//! (UpdateCheck.tsx). Loopt het scherm vast (0.130.0: elk scherm in de Mac-app crashte), dan
//! komt die melding nooit en kan zo'n versie zichzelf niet vervangen. Daarom kijkt de app hier
//! zelf, los van de webview: het scherm meldt zich gezond (`app_alive`) of kapot
//! (`app_broken`, vanaf ErrorScreen). Geen gezond-signaal binnen `WAIT` of een kapot-signaal,
//! en er is een nieuwere versie: dan een venster van het systeem met Install en Later.
//! Is het scherm gezond, dan doet dit niets (de melding in het scherm is de enige).
//!
//! Alles draait op een eigen thread; nooit iets dat op het scherm wacht.

use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

/// Zo lang krijgt het scherm om zich gezond te melden.
const WAIT: Duration = Duration::from_secs(15);
/// Hooguit zo vaak opnieuw zoeken na een volgende foutmelding.
const RECHECK: Duration = Duration::from_secs(5 * 60);
const SITE: &str = "https://ohmydaw.com/#download";

#[derive(Default)]
struct Health {
    alive: bool,
    /// Een foutmelding van het scherm die nog niet behandeld is.
    broken: Option<String>,
}

#[derive(Default)]
pub struct Rescue {
    h: Mutex<Health>,
    cv: Condvar,
}

impl Rescue {
    fn set(&self, f: impl FnOnce(&mut Health)) {
        if let Ok(mut h) = self.h.lock() {
            f(&mut h);
        }
        self.cv.notify_all();
    }
}

/// Het scherm staat (studio of Projects gerenderd).
#[tauri::command(async)]
pub fn app_alive(rescue: State<Rescue>) {
    if test_mode().as_deref() == Some("blank") {
        return; // de proef doet alsof het scherm nooit opkomt
    }
    rescue.set(|h| h.alive = true);
}

/// Het foutscherm (ErrorScreen) staat: het scherm is kapot.
#[tauri::command(async)]
pub fn app_broken(rescue: State<Rescue>, message: Option<String>) {
    let m = message.unwrap_or_default();
    rescue.set(|h| h.broken = Some(m));
}

/// Moet de nood-updater iets aanbieden? Alleen als het scherm kapot is of nooit opkwam.
pub fn should_offer(alive: bool, broken: bool) -> bool {
    broken || !alive
}

/// Proefstand (`OHMYDAW_RESCUE_TEST`): `blank` (het scherm komt nooit op) of `crash`
/// (het scherm gooit een fout en toont ErrorScreen). Zet de nood-updater ook aan in een debug-build.
fn test_mode() -> Option<String> {
    std::env::var("OHMYDAW_RESCUE_TEST").ok().filter(|s| !s.is_empty())
}

/// Init-script voor de proefstand `crash`: de studio gooit dan bij het tekenen (AppAlive.tsx).
pub fn test_script() -> Option<&'static str> {
    match test_mode().as_deref() {
        Some("crash") => Some("window.__ohmydawCrashTest = true;"),
        _ => None,
    }
}

/// Start de wachter. Roep aan in `setup`.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    // In een debug-build (pnpm desktop) is de versie 0.1.0: dan zou elke foutmelding om een
    // update vragen. Alleen met de proefstand aan.
    if cfg!(debug_assertions) && test_mode().is_none() {
        return;
    }
    if test_mode().as_deref() == Some("blank") {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(800));
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.eval("document.documentElement.replaceChildren(); window.stop();");
            }
        });
    }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("ohmydaw-rescue".into()).spawn(move || watch(app));
}

fn wait_ms() -> Duration {
    std::env::var("OHMYDAW_RESCUE_WAIT_MS").ok().and_then(|s| s.parse().ok()).map(Duration::from_millis).unwrap_or(WAIT)
}

fn watch<R: Runtime>(app: AppHandle<R>) {
    let rescue = app.state::<Rescue>();
    let mut first = true;
    let mut last_check: Option<Instant> = None;
    loop {
        // Wachten op een reden: de eerste keer ook "niet op tijd gezond", daarna alleen een foutmelding.
        let reason = {
            let Ok(h) = rescue.h.lock() else { return };
            let h = if first {
                let (h, _) = rescue.cv.wait_timeout_while(h, wait_ms(), |h| !h.alive && h.broken.is_none()).unwrap_or_else(|e| e.into_inner());
                if !should_offer(h.alive, h.broken.is_some()) {
                    rescue.cv.wait_while(h, |h| h.broken.is_none()).unwrap_or_else(|e| e.into_inner())
                } else {
                    h
                }
            } else {
                rescue.cv.wait_while(h, |h| h.broken.is_none()).unwrap_or_else(|e| e.into_inner())
            };
            let mut h = h;
            match h.broken.take() {
                Some(m) => format!("error screen: {m}"),
                None => "the screen did not come up".into(),
            }
        };
        first = false;
        if last_check.is_some_and(|t| t.elapsed() < RECHECK) {
            continue;
        }
        last_check = Some(Instant::now());
        eprintln!("nood-updater: {reason}, zoek naar een update");
        let Some(update) = find(&app) else { continue };
        // Kwam het scherm intussen toch op (trage computer), dan meldt het scherm het zelf.
        if let Ok(h) = rescue.h.lock() {
            if !should_offer(h.alive, h.broken.is_some()) && !reason.starts_with("error screen") {
                continue;
            }
        }
        let yes = app
            .dialog()
            .message(format!("A new version of OhMyDAW is available ({}). Install and restart?", update.version))
            .title("OhMyDAW")
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom("Install".into(), "Later".into()))
            .blocking_show();
        if !yes {
            return; // Later: deze keer niet meer vragen
        }
        match install(&app, update) {
            Ok(()) => {
                show_busy(&app, "Restarting OhMyDAW…");
                app.restart();
            }
            Err(e) => {
                eprintln!("nood-updater: bijwerken mislukt: {e}");
                let open = app
                    .dialog()
                    .message("The update didn't work. You can download the latest version from ohmydaw.com.")
                    .title("OhMyDAW")
                    .kind(MessageDialogKind::Warning)
                    .buttons(MessageDialogButtons::OkCancelCustom("Open ohmydaw.com".into(), "Close".into()))
                    .blocking_show();
                if open {
                    use tauri_plugin_opener::OpenerExt;
                    let _ = app.opener().open_url(SITE, None::<&str>);
                }
                return;
            }
        }
    }
}

/// Zelfde bron en ondertekening als het scherm (tauri.conf.json); `OHMYDAW_UPDATE_URL` voor de proef.
/// Alleen een nieuwere gewone versie, nooit een proefversie.
fn updater<R: Runtime>(app: &AppHandle<R>) -> Result<tauri_plugin_updater::Updater, String> {
    let mut b = app.updater_builder().version_comparator(|cur, rel| rel.version > cur && rel.version.pre.is_empty());
    if let Ok(u) = std::env::var("OHMYDAW_UPDATE_URL") {
        let url = u.parse().map_err(|e| format!("{e}"))?;
        b = b.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    b.build().map_err(|e| e.to_string())
}

fn find<R: Runtime>(app: &AppHandle<R>) -> Option<tauri_plugin_updater::Update> {
    for attempt in 0..3 {
        let res = updater(app).and_then(|u| tauri::async_runtime::block_on(u.check()).map_err(|e| e.to_string()));
        match res {
            Ok(u) => return u,
            Err(e) => eprintln!("nood-updater: zoeken mislukt ({e})"),
        }
        if attempt < 2 {
            std::thread::sleep(Duration::from_secs(10));
        }
    }
    None
}

/// Downloaden en installeren met voortgang over het venster; één keer opnieuw bij een fout,
/// met wat er dan het nieuwst is.
fn install<R: Runtime>(app: &AppHandle<R>, update: tauri_plugin_updater::Update) -> Result<(), String> {
    let mut update = update;
    for attempt in 0..2 {
        let version = update.version.clone();
        show_busy(app, &format!("Updating OhMyDAW to {version}…"));
        let mut got = 0usize;
        let mut shown = u64::MAX;
        let res = tauri::async_runtime::block_on(update.download_and_install(
            |chunk, total| {
                got += chunk;
                if let Some(t) = total.filter(|t| *t > 0) {
                    let pct = (got as u64 * 100 / t).min(100);
                    if pct != shown {
                        shown = pct;
                        show_busy(app, &format!("Updating OhMyDAW to {version}… {pct}%"));
                    }
                }
            },
            || {},
        ));
        match res {
            Ok(()) => return Ok(()),
            Err(e) if attempt == 0 => {
                eprintln!("nood-updater: {e}, nog een keer");
                if let Some(u) = find(app) {
                    update = u;
                }
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("update failed".into())
}

/// Een bezig-scherm over het hoofdvenster. `eval` werkt ook als de pagina zelf kapot of leeg is.
fn show_busy<R: Runtime>(app: &AppHandle<R>, text: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval(&busy_js(text));
    }
}

pub fn busy_js(text: &str) -> String {
    let t = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
    format!(
        r#"(function(){{var d=document.getElementById("ohmydaw-rescue");if(!d){{d=document.createElement("div");d.id="ohmydaw-rescue";d.setAttribute("data-ohmydaw","");d.style.cssText="position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:#1c1c1d;color:#e4e4e4;font:600 15px/1.5 system-ui,sans-serif";document.documentElement.appendChild(d);}}d.textContent={t};}})();"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rescue_alleen_als_het_scherm_niet_gezond_is() {
        assert!(!should_offer(true, false));
        assert!(should_offer(false, false));
        assert!(should_offer(true, true));
        assert!(should_offer(false, true));
    }

    #[test]
    fn rescue_bezig_tekst_is_veilig_ingepakt() {
        let js = busy_js("a\"b</script>");
        assert!(js.contains(r#"d.textContent="a\"b</script>";"#));
    }
}
