//! Sluiten lukt altijd. Het kruisje ging via de gewone commando's: liep daar iets vast (een plug-in, een
//! geluidskaart), dan kon je de app niet meer dicht krijgen. `app_close` draait daarom als enige commando op de
//! hoofdthread, en vanaf het moment dat het hoofdvenster dicht wil telt een eigen thread af: is de app dan nog
//! niet weg (een kaart of plug-in die niet loslaat), dan stopt hij zelf. Opslaan duurt hooguit een tel.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const PATIENCE: Duration = Duration::from_secs(6);

/// Aftellen tot de app echt weg is. Nog eens roepen doet niets.
pub fn arm() {
    static ARMED: AtomicBool = AtomicBool::new(false);
    if ARMED.swap(true, Ordering::AcqRel) {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(PATIENCE);
        // Ook het opruimen bij het stoppen kan hangen: dan hard.
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_secs(2));
            std::process::abort();
        });
        std::process::exit(0);
    });
}

/// Het kruisje. Bewust niet async (zie boven): dit wacht nergens op.
#[tauri::command]
pub fn app_close(window: tauri::WebviewWindow) {
    if window.label() == "main" {
        arm();
    }
    let _ = window.close();
}
