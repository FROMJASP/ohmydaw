//! De desktop-app: hetzelfde scherm als de website, plus een geluidsmotor die
//! rechtstreeks met je geluidskaart praat. Het scherm roept de motor aan via
//! deze commando's; zie `src/lib/engine.ts` aan de webkant.

use std::path::PathBuf;
use std::sync::Mutex;

use ohmydaw_engine::arrange::ArrangementSpec;
use ohmydaw_engine::devices::{self, DeviceInfo};
use ohmydaw_engine::monitor::MonitorSpec;
use ohmydaw_engine::tempo::TempoMap;
use ohmydaw_engine::{Engine, EngineConfig, Recording, RunningInfo, Status};
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, State};

mod auth;
mod closing;
mod link;
mod projects;
mod remote;
mod rescue;
mod pluginfolders;
mod samples;
mod peakreaders;
mod statusbin;
mod stt;
mod print;
use projects::Projects;

#[derive(Default)]
struct Audio(Mutex<Option<Engine>>);

fn with<T>(audio: &State<Audio>, f: impl FnOnce(&Engine) -> Result<T, String>) -> Result<T, String> {
    waiting(|| {
        let guard = audio.0.lock().map_err(|_| "motor op slot".to_string())?;
        let engine = guard.as_ref().ok_or("the audio engine is off")?;
        f(engine)
    })
}

/// Alles wat op het slot van de motor (of op een plug-in) wacht gaat hierdoor. De commando's draaien op een
/// handvol gedeelde threads; wachten die allemaal, dan doet ook de rest het niet meer: geen update, geen
/// venster dicht (23-12-2026, Jasper: "loopt vast op downloaden en ik kan de app ook niet afsluiten").
/// `block_in_place` zet voor elke wachter een andere thread klaar. `verify-commands` bewaakt dit.
fn waiting<T>(f: impl FnOnce() -> T) -> T {
    tokio::task::block_in_place(f)
}

/// Een vraag aan een plug-in, zonder het slot van de motor vast te houden terwijl hij nadenkt.
fn ask_plugin<T>(audio: &State<Audio>, id: &str, f: impl FnOnce(ohmydaw_engine::engine::PluginRef) -> T) -> Result<Option<T>, String> {
    let p = with(audio, |e| Ok(e.plugin_ref(id)))?;
    Ok(waiting(|| p.map(f)))
}

// Geluidskaarten en MIDI-poorten opvragen kan op de Mac seconden duren of blijven
// hangen (een virtueel apparaat dat niet antwoordt). Een gewoon commando draait op de
// hoofdthread en zet dan de hele app stil; deze lopen daarom op een eigen thread.
#[tauri::command]
async fn engine_devices() -> Vec<DeviceInfo> {
    tauri::async_runtime::spawn_blocking(devices::list).await.unwrap_or_default()
}

fn off_main<T: Send + 'static>(app: tauri::AppHandle, f: impl FnOnce(&Engine) -> Result<T, String> + Send + 'static) -> impl std::future::Future<Output = Result<T, String>> {
    async move {
        tauri::async_runtime::spawn_blocking(move || {
            let audio = app.state::<Audio>();
            with(&audio, f)
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

#[tauri::command(async)]
fn engine_start(audio: State<Audio>, config: EngineConfig) -> Result<RunningInfo, String> {
    waiting(move || {
        let mut guard = audio.0.lock().map_err(|_| "motor op slot".to_string())?;
        // Eerst de oude dicht, anders houdt hij de kaart vast.
        *guard = None;
        let engine = Engine::start(config)?;
        let info = engine.info().clone();
        *guard = Some(engine);
        Ok(info)
    })
}

/// De motor aanzetten als hij nog uit staat; staat hij al aan (bijvoorbeeld
/// vanuit het Motor-paneel), dan blijft hij zoals hij is. Alleen als er een
/// ingang nodig is en hij zonder draait, start hij opnieuw met ingang.
#[tauri::command(async)]
fn engine_ensure(audio: State<Audio>, config: EngineConfig) -> Result<RunningInfo, String> {
    waiting(move || {
        let mut guard = audio.0.lock().map_err(|_| "motor op slot".to_string())?;
        if let Some(e) = guard.as_ref() {
            if !config.use_input || e.info().input_channels > 0 {
                return Ok(e.info().clone());
            }
            *guard = None;
        }
        let engine = Engine::start(config)?;
        let info = engine.info().clone();
        *guard = Some(engine);
        Ok(info)
    })
}

/// Het geluid van een take, als ruwe bytes: per kanaal na elkaar, 32-bit float
/// little-endian, al op de samplerate van de motor. De take en het aantal
/// kanalen staan in de headers `x-take` en `x-channels`.
#[tauri::command(async)]
fn engine_load_sample(audio: State<Audio>, request: Request) -> Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("verwacht ruwe bytes".into()) };
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(str::to_string);
    let id = header("x-take").ok_or("x-take ontbreekt")?;
    let channels: usize = header("x-channels").and_then(|v| v.parse().ok()).filter(|n| (1..=8).contains(n)).ok_or("x-channels is not valid")?;
    if bytes.len() % (4 * channels) != 0 {
        return Err("length doesn't match the number of channels".into());
    }
    let frames = bytes.len() / 4 / channels;
    let data: Vec<Vec<f32>> = (0..channels)
        .map(|c| {
            bytes[c * frames * 4..(c + 1) * frames * 4]
                .chunks_exact(4)
                .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect()
        })
        .collect();
    with(&audio, |e| e.load_sample(id, data))
}

#[tauri::command(async)]
fn engine_missing_samples(audio: State<Audio>, ids: Vec<String>) -> Result<Vec<String>, String> {
    with(&audio, |e| Ok(e.missing_samples(&ids)))
}

#[tauri::command(async)]
fn engine_keep_samples(audio: State<Audio>, ids: Vec<String>) -> Result<(), String> {
    with(&audio, |e| {
        e.keep_samples(&ids);
        Ok(())
    })
}

/// Hoe ver het zoeken naar plug-ins is.
#[tauri::command(async)]
fn plugins_scan_progress() -> serde_json::Value {
    let (done, total, current) = ohmydaw_engine::fx::scan_progress();
    serde_json::json!({ "done": done, "total": total, "current": current })
}

/// Het zoeken naar plug-ins stoppen.
#[tauri::command(async)]
fn plugins_scan_cancel() {
    ohmydaw_engine::fx::scan_cancel();
}

/// De toestand van de plug-in achter een insert (base64).
#[tauri::command(async)]
fn engine_plugin_state(audio: State<Audio>, id: String) -> Result<Option<String>, String> {
    Ok(ask_plugin(&audio, &id, |p| p.state())?.flatten())
}

/// ARA (docs/ara.md): de bewerkingen van de ARA-plug-in achter een insert (base64), of null.
#[tauri::command(async)]
fn engine_ara_archive(audio: State<Audio>, id: String) -> Result<Option<String>, String> {
    Ok(ask_plugin(&audio, &id, |p| p.ara_archive())?.flatten())
}

/// ARA: een region tonen in het venster van de plug-in.
#[tauri::command(async)]
fn engine_ara_select(audio: State<Audio>, id: String, region: String) -> Result<(), String> {
    ask_plugin(&audio, &id, |p| p.ara_select(&region)).map(|_| ())
}

/// Het stuk offline uitrekenen via de motor (met plug-ins), van monster `from`,
/// `frames` lang. Geeft links en dan rechts als 32-bit floats. De motor blijft
/// vrij terwijl dit rekent.
#[tauri::command]
async fn engine_bounce(audio: State<'_, Audio>, spec: ArrangementSpec, from: u64, frames: u64, click: bool) -> Result<tauri::ipc::Response, String> {
    let job = with(&audio, |e| Ok(e.bounce_job(spec, from, frames, click)))?;
    let out = tauri::async_runtime::spawn_blocking(move || job.run()).await.map_err(|e| e.to_string())?;
    let bytes: Vec<u8> = out.iter().flat_map(|v| v.to_le_bytes()).collect();
    Ok(tauri::ipc::Response::new(bytes))
}

/// Scrubben (engine/src/scrub.rs): een stuk mix van monster `from`, `frames` lang, vooruit rekenen (buiten het
/// motorslot) en klaarzetten voor de leeskop.
#[tauri::command]
async fn engine_scrub_prepare(audio: State<'_, Audio>, spec: ArrangementSpec, from: u64, frames: u64) -> Result<(), String> {
    let job = with(&audio, |e| Ok(e.bounce_job(spec, from, frames, false)))?;
    let out = tauri::async_runtime::spawn_blocking(move || job.run()).await.map_err(|e| e.to_string())?;
    with(&audio, |e| {
        e.scrub_load(from, out);
        Ok(())
    })
}

/// Scrubben: de leeskop naar monster `frame` laten lopen (achteruit als het ervoor ligt); `active` uit stopt.
#[tauri::command(async)]
fn engine_scrub(audio: State<Audio>, frame: f64, active: bool) -> Result<(), String> {
    with(&audio, |e| {
        e.scrub_set(frame, active);
        Ok(())
    })
}

/// De golfvorm van een take zoals de motor hem heeft, van monster `from` tot `to` in
/// `buckets` stapjes: per kanaal na elkaar als 32-bit floats (grootste uitslag).
/// Leest van schijf (de eerste keer de peaktabel), dus buiten het motorslot.
#[tauri::command]
async fn engine_take_peaks(audio: State<'_, Audio>, take: String, from: i64, to: i64, buckets: usize) -> Result<tauri::ipc::Response, String> {
    let sample = with(&audio, |e| e.sample(&take).ok_or_else(|| "die take heeft de motor niet".to_string()))?;
    let buckets = buckets.clamp(1, 20_000);
    let out = tauri::async_runtime::spawn_blocking(move || sample.peak_range(from, to, buckets)).await.map_err(|e| e.to_string())?;
    let bytes: Vec<u8> = out.iter().flatten().flat_map(|v| v.to_le_bytes()).collect();
    Ok(tauri::ipc::Response::new(bytes))
}

/// De aanslagen van een take (audio kwantiseren, docs/quantize.md): per aanslag de seconde in
/// het bestand (f64) en de sterkte (f32), na elkaar. De eerste keer gezocht (een paar honderd keer
/// sneller dan realtime) en naast het bestand bewaard, daarna meteen.
#[tauri::command]
async fn engine_take_transients(audio: State<'_, Audio>, take: String) -> Result<tauri::ipc::Response, String> {
    let (sample, sr) = with(&audio, |e| Ok((e.sample(&take).ok_or_else(|| "the engine does not have that take".to_string())?, e.info().sample_rate)))?;
    let list = tauri::async_runtime::spawn_blocking(move || ohmydaw_engine::transients::get(&take, &sample, sr)).await.map_err(|e| e.to_string())?;
    let mut bytes = Vec::with_capacity(list.len() * 12);
    for o in list.iter() {
        bytes.extend_from_slice(&(o.frame as f64 / sr as f64).to_le_bytes());
        bytes.extend_from_slice(&o.strength.to_le_bytes());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

/// Het eigen venster van een plug-in openen of sluiten.
#[tauri::command(async)]
fn engine_plugin_editor(audio: State<Audio>, id: String, open: bool, title: String) -> Result<(), String> {
    ask_plugin(&audio, &id, |p| p.editor(open, &title))?.ok_or("this plug-in is not loaded")?
}

/// Het gekoppelde rack (docs/rack.md): `list` is [insert-id, titel] op volgorde; leeg laat los.
#[tauri::command(async)]
fn engine_plugin_rack(audio: State<Audio>, list: Vec<(String, String)>, vertical: bool) -> Result<(), String> {
    with(&audio, |e| e.plugin_rack(&list, vertical))
}

#[tauri::command(async)]
fn engine_plugin_set_state(audio: State<Audio>, id: String, state: String) -> Result<bool, String> {
    Ok(ask_plugin(&audio, &id, |p| p.set_state(&state))?.unwrap_or(false))
}

/// De parameters van een plug-in die automation kunnen hebben (docs/automation-modes.md).
#[tauri::command(async)]
fn engine_plugin_params(audio: State<Audio>, id: String) -> Result<Vec<ohmydaw_engine::PluginParam>, String> {
    ask_plugin(&audio, &id, |p| p.params())?.ok_or("this plug-in is not loaded")?
}

/// Knoppen die de gebruiker in vensters van plug-ins aanraakte (automation opnemen).
#[tauri::command(async)]
fn engine_plugin_touches(audio: State<Audio>) -> Result<Vec<ohmydaw_engine::engine::PluginTouch>, String> {
    with(&audio, |e| Ok(e.plugin_touches()))
}

#[tauri::command(async)]
fn engine_plugin_status(audio: State<Audio>) -> Result<ohmydaw_engine::engine::PluginStatus, String> {
    with(&audio, |e| Ok(e.plugin_status()))
}

#[tauri::command(async)]
fn engine_set_arrangement(audio: State<Audio>, spec: ArrangementSpec) -> Result<(), String> {
    with(&audio, |e| {
        e.set_arrangement(&spec);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_play_range(audio: State<Audio>, start: u64, end: Option<u64>, loop_start: Option<u64>, loop_end: Option<u64>, count_in: Option<u64>) -> Result<(), String> {
    with(&audio, |e| {
        e.play_range(start, end, loop_start.zip(loop_end), count_in.unwrap_or(0));
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_set_input_gain(audio: State<Audio>, channel: u16, db: f32) -> Result<(), String> {
    with(&audio, |e| {
        e.set_input_gain(channel, db);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_set_monitor_pair(audio: State<Audio>, channel: Option<u16>, right: Option<u16>, gain: f32) -> Result<(), String> {
    with(&audio, |e| {
        e.set_monitor_pair(channel, right, gain);
        Ok(())
    })
}

/// Meeluisteren naar alle sporen in de lijst, elk met fader en pan.
#[tauri::command(async)]
fn engine_set_monitors(audio: State<Audio>, list: Vec<MonitorSpec>, master_db: f64) -> Result<(), String> {
    with(&audio, |e| {
        e.set_monitors(&list, master_db);
        Ok(())
    })
}

/// Het punch-venster voor auto input (docs/punch.md), in monsters van de tijdbalk; null is geen grens. `closed` houdt
/// de ingang dicht tijdens het opnemen (quick punch voor het punch-in).
#[tauri::command(async)]
fn engine_monitor_gate(audio: State<Audio>, from: Option<u64>, to: Option<u64>, closed: Option<bool>) -> Result<(), String> {
    use ohmydaw_engine::monitor::GATE_NONE;
    with(&audio, |e| {
        e.set_monitor_gate(if closed.unwrap_or(false) { GATE_NONE } else { from.unwrap_or(0) }, to.unwrap_or(GATE_NONE));
        Ok(())
    })
}

/// Ruwe opnames blijven 14 dagen staan, ook als er takes uit geknipt zijn: ging
/// er bij het knippen iets mis, dan is je spel nog terug te halen.
fn prune_recordings(dir: &std::path::Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let limit = std::time::Duration::from_secs(14 * 24 * 3600);
    for e in entries.flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > limit);
        if old {
            let _ = remove_recording(&e.path());
        }
    }
}

/// Een ruwe opname weg: een oude wav, of een map van nu (per ingang een bestand).
/// Geeft de vrijgekomen bytes; de map `capture` en andere dingen blijven staan.
fn remove_recording(p: &std::path::Path) -> Option<u64> {
    let name = p.file_name()?.to_string_lossy().into_owned();
    if p.is_file() && p.extension().is_some_and(|x| x == "wav") {
        let len = p.metadata().ok()?.len();
        return std::fs::remove_file(p).ok().map(|_| len);
    }
    if p.is_dir() && name.starts_with("take-") && p.join("order").is_file() {
        let len: u64 = std::fs::read_dir(p).ok()?.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum();
        return std::fs::remove_dir_all(p).ok().map(|_| len);
    }
    None
}

/// Ruwe opnames van de app nu weggooien (opruimen), behalve een die nog loopt.
/// Geeft de vrijgekomen bytes terug.
#[tauri::command(async)]
fn recordings_clear(app: tauri::AppHandle, audio: State<Audio>) -> Result<u64, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("takes");
    let busy = with(&audio, |e| Ok(e.status().recording)).unwrap_or(false);
    if busy {
        return Err("er wordt opgenomen".into());
    }
    let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(0) };
    let mut freed = 0;
    for e in entries.flatten() {
        freed += remove_recording(&e.path()).unwrap_or(0);
    }
    Ok(freed)
}

/// Alleen opnames uit de eigen map van de app; het scherm kiest geen paden op je schijf.
fn take_path(app: &tauri::AppHandle, path: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("takes");
    let p = PathBuf::from(path).canonicalize().map_err(|e| e.to_string())?;
    let d = dir.canonicalize().map_err(|e| e.to_string())?;
    if !p.starts_with(&d) {
        return Err("that recording is not from the app".into());
    }
    Ok(p)
}

/// Een take uit een opname: kanalen `channels` van het bestand, van monster
/// `from` tot `to` (mag voor het begin, dan stil). De motor houdt het geluid
/// meteen onder `take` om af te spelen; het scherm krijgt een wav om te bewaren.
#[tauri::command(async)]
fn engine_take_from_recording(
    app: tauri::AppHandle,
    audio: State<Audio>,
    path: String,
    channels: Vec<usize>,
    from: i64,
    to: i64,
    take: String,
) -> Result<tauri::ipc::Response, String> {
    let p = take_path(&app, &path)?;
    let data = ohmydaw_engine::engine::extract(&p, &channels, from, to)?;
    let rate = with(&audio, |e| Ok(e.info().sample_rate))?;
    let bytes = ohmydaw_engine::engine::wav_bytes(&data, rate)?;
    with(&audio, |e| e.load_sample(take, data))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Als `engine_take_from_recording`, maar de take komt als wav in `Audio Files`
/// van het project (docs/projectmappen.md). Het scherm krijgt alleen het pad
/// binnen het project, niet het hele bestand.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
fn engine_take_to_project(
    app: tauri::AppHandle,
    audio: State<Audio>,
    projects: State<Projects>,
    path: String,
    channels: Vec<usize>,
    from: i64,
    to: i64,
    take: String,
    dir: String,
    name: String,
) -> Result<String, String> {
    let p = take_path(&app, &path)?;
    let d = PathBuf::from(dir);
    projects::check_dir(&projects, &d)?;
    let data = ohmydaw_engine::engine::extract(&p, &channels, from, to)?;
    let rate = with(&audio, |e| Ok(e.info().sample_rate))?;
    let bytes = ohmydaw_engine::engine::wav_bytes(&data, rate)?;
    let rel = ohmydaw_project::audio_write(&d, ohmydaw_project::AUDIO, &name, "wav", &bytes)?;
    drop(bytes);
    // De motor leest de take van schijf (stap 3 van docs/zware-sessies.md); lukt dat
    // niet, dan zoals vroeger uit het geheugen.
    let file = ohmydaw_project::inside(&d, &rel)?;
    with(&audio, |e| e.load_disk_with_peaks(take.clone(), &file, &data).or_else(|_| e.load_sample(take, data)))?;
    Ok(rel)
}

/// Een take uit de projectmap rechtstreeks in de motor, zonder dat het scherm het
/// bestand leest en uitpakt. Alleen een wav op de samplerate van de motor; anders
/// een fout en doet het scherm het zoals vroeger (omrekenen in de browser).
#[tauri::command(async)]
fn engine_load_file(audio: State<Audio>, projects: State<Projects>, take: String, dir: String, rel: String) -> Result<(), String> {
    let d = PathBuf::from(dir);
    projects::check_dir(&projects, &d)?;
    let path = ohmydaw_project::inside(&d, &rel)?;
    // Van schijf afspelen: alleen de komende seconden staan in het geheugen. Een wav
    // die we zo niet lezen (een ander formaat) gaat zoals vroeger helemaal in het geheugen.
    if with(&audio, |e| e.load_disk(take.clone(), &path)).is_ok() {
        return Ok(());
    }
    let rate = with(&audio, |e| Ok(e.info().sample_rate))?;
    let data = ohmydaw_engine::engine::read_wav(&path, rate)?;
    with(&audio, |e| e.load_sample(take, data))
}

/// Nieuw geluid van de motor (freeze, bounce in place, bewerken) als take: in de motor en
/// bewaard. Met `dir` als wav in `Audio Files` van het project (de motor leest hem van
/// schijf), anders krijgt het scherm de wav voor zijn eigen opslag. Vooraan altijd 8 bytes:
/// het aantal monsters en kanalen (u32, little-endian); daarna de wav of het pad in het project.
fn deliver(audio: &State<'_, Audio>, projects: &State<'_, Projects>, take: String, data: Vec<Vec<f32>>, dir: Option<String>, name: Option<String>) -> Result<tauri::ipc::Response, String> {
    let rate = with(audio, |e| Ok(e.info().sample_rate))?;
    let frames = data.first().map(|c| c.len()).unwrap_or(0) as u32;
    let mut out = Vec::with_capacity(8);
    out.extend_from_slice(&frames.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    let bytes = ohmydaw_engine::edit::wav_float(&data, rate)?;
    match dir {
        Some(dir) => {
            let d = PathBuf::from(dir);
            projects::check_dir(projects, &d)?;
            let rel = ohmydaw_project::audio_write(&d, ohmydaw_project::AUDIO, name.as_deref().unwrap_or("Bounce"), "wav", &bytes)?;
            drop(bytes);
            let file = ohmydaw_project::inside(&d, &rel)?;
            with(audio, |e| e.load_disk_with_peaks(take.clone(), &file, &data).or_else(|_| e.load_sample(take, data)))?;
            out.extend_from_slice(rel.as_bytes());
        }
        None => {
            with(audio, |e| e.load_sample(take, data))?;
            out.extend_from_slice(&bytes);
        }
    }
    Ok(tauri::ipc::Response::new(out))
}

/// Freeze en bounce in place: spoor `track` uit `spec` offline uitgerekend, na zijn inserts en
/// instrument en vóór fader en pan, van monster `from`, `frames` lang (met `keep` zonder de
/// stilte achteraan, maar minstens `keep` monsters). Wordt take `take` (zie `deliver`).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn engine_render_take(
    audio: State<'_, Audio>,
    projects: State<'_, Projects>,
    spec: ArrangementSpec,
    from: u64,
    frames: u64,
    track: String,
    keep: Option<u64>,
    take: String,
    dir: Option<String>,
    name: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let job = with(&audio, |e| Ok(e.bounce_job(spec, from, frames, false)))?;
    let data = tauri::async_runtime::spawn_blocking(move || {
        job.run_tap(&track).map(|mut d| {
            if let Some(k) = keep {
                ohmydaw_engine::edit::trim_tail(&mut d, k.max(1) as usize);
            }
            d
        })
    })
    .await
    .map_err(|e| e.to_string())?
    .ok_or("that track is not in the song")?;
    deliver(&audio, &projects, take, data, dir, name)
}

/// Bewerken zoals AudioSuite: monster `from` tot `to` van take `source`, met `ops` op volgorde
/// (edit.rs). Het origineel blijft; de uitkomst wordt take `take` (zie `deliver`).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn engine_edit_take(
    audio: State<'_, Audio>,
    projects: State<'_, Projects>,
    source: String,
    from: i64,
    to: i64,
    ops: Vec<ohmydaw_engine::edit::EditOp>,
    take: String,
    dir: Option<String>,
    name: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let (sample, rate) = with(&audio, |e| Ok((e.sample(&source).ok_or_else(|| "die take heeft de motor niet".to_string())?, e.info().sample_rate)))?;
    if to <= from || to - from > rate as i64 * 3600 {
        return Err("that range is not valid".into());
    }
    let data = tauri::async_runtime::spawn_blocking(move || {
        let mut d = ohmydaw_engine::edit::read(&sample, from, to);
        ohmydaw_engine::edit::apply(&mut d, &ops, rate);
        d
    })
    .await
    .map_err(|e| e.to_string())?;
    deliver(&audio, &projects, take, data, dir, name)
}

/// Stilte weghalen: de stukken met geluid in monster `from` tot `to` van een take, als
/// (van, tot) in monsters van de take (edit::sound_parts).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn engine_take_sound_parts(audio: State<'_, Audio>, take: String, from: i64, to: i64, threshold_db: f64, min_silence: f64, min_sound: f64, pad: f64) -> Result<Vec<(i64, i64)>, String> {
    let (sample, rate) = with(&audio, |e| Ok((e.sample(&take).ok_or_else(|| "die take heeft de motor niet".to_string())?, e.info().sample_rate)))?;
    if to <= from || to - from > rate as i64 * 3600 {
        return Err("that range is not valid".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let d = ohmydaw_engine::edit::read(&sample, from, to);
        ohmydaw_engine::edit::sound_parts(&d, rate, threshold_db, min_silence, min_sound, pad).into_iter().map(|(a, b)| (from + a as i64, from + b as i64)).collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Toonhoogte per noot (engine/src/pitchedit.rs): de toon van monster `from` tot `to` van een take, per stap. Antwoord:
/// de stap in seconden (f32), dan per stap Hz (f32, 0 is geen toon).
#[tauri::command]
async fn engine_take_pitch(audio: State<'_, Audio>, take: String, from: i64, to: i64) -> Result<tauri::ipc::Response, String> {
    let (sample, rate) = with(&audio, |e| Ok((e.sample(&take).ok_or_else(|| "the engine does not have that take".to_string())?, e.info().sample_rate)))?;
    if to <= from || to - from > rate as i64 * 3600 {
        return Err("that range is not valid".into());
    }
    let (hop, track) = tauri::async_runtime::spawn_blocking(move || ohmydaw_engine::pitchedit::pitch_track(&ohmydaw_engine::edit::read(&sample, from, to), rate))
        .await
        .map_err(|e| e.to_string())?;
    let mut bytes = (hop as f32).to_le_bytes().to_vec();
    bytes.extend(track.iter().flat_map(|v| v.to_le_bytes()));
    Ok(tauri::ipc::Response::new(bytes))
}

/// Spectraal bewerken (engine/src/spectral.rs): het spectrogram van monster `from` tot `to` van een take in `cols`
/// kolommen. Eén keer per take uitgerekend en bewaard (`.spec`); antwoord zie `spectral::pack`.
#[tauri::command]
async fn engine_take_spectrum(audio: State<'_, Audio>, take: String, from: i64, to: i64, cols: u32) -> Result<tauri::ipc::Response, String> {
    let (sample, rate) = with(&audio, |e| Ok((e.sample(&take).ok_or_else(|| "the engine does not have that take".to_string())?, e.info().sample_rate)))?;
    if to <= from {
        return Err("that range is not valid".into());
    }
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let s = ohmydaw_engine::spectral::get(&take, &sample, rate);
        ohmydaw_engine::spectral::pack(&s, from, to, cols as usize)
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Een opname weggooien als alle takes eruit zijn.
#[tauri::command(async)]
fn engine_discard_recording(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = take_path(&app, &path)?;
    remove_recording(&p).map(|_| ()).ok_or_else(|| "die opname kan niet weg".to_string())
}

#[tauri::command(async)]
fn engine_shutdown(audio: State<Audio>) -> Result<(), String> {
    waiting(|| {
        *audio.0.lock().map_err(|_| "motor op slot".to_string())? = None;
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_status(window: tauri::Window, audio: State<Audio>, readers: State<peakreaders::PeakReaders>) -> Result<Status, String> {
    with(&audio, |e| Ok(readers.read(window.label(), e.status())))
}

/// Hetzelfde als `engine_status`, maar als vaste binaire indeling (`statusbin.rs`): het
/// scherm leest elk beeld zo de meters van alle sporen zonder JSON. Oudere apps kennen
/// dit commando niet; het scherm valt dan terug op `engine_status`.
#[tauri::command(async)]
fn engine_status_bin(window: tauri::Window, audio: State<Audio>, readers: State<peakreaders::PeakReaders>) -> Result<tauri::ipc::Response, String> {
    // Elk venster zijn eigen pieken (meer vensters, docs/vensters.md).
    with(&audio, |e| Ok(tauri::ipc::Response::new(statusbin::pack(&readers.read(window.label(), e.status())))))
}

#[tauri::command(async)]
fn engine_play(audio: State<Audio>) -> Result<(), String> {
    with(&audio, |e| {
        e.play();
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_stop(audio: State<Audio>) -> Result<Option<Recording>, String> {
    with(&audio, |e| Ok(e.stop()))
}

#[tauri::command(async)]
fn engine_seek(audio: State<Audio>, frame: u64) -> Result<(), String> {
    with(&audio, |e| {
        e.seek(frame);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_set_tempo(audio: State<Audio>, map: TempoMap) -> Result<(), String> {
    with(&audio, |e| e.set_tempo(map))
}

#[tauri::command(async)]
fn engine_set_click(audio: State<Audio>, on: bool) -> Result<(), String> {
    with(&audio, |e| {
        e.set_click(on);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_set_monitor(audio: State<Audio>, channel: Option<u16>, gain: f32) -> Result<(), String> {
    with(&audio, |e| {
        e.set_monitor(channel, gain);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_set_extra_latency(audio: State<Audio>, frames: i64) -> Result<(), String> {
    with(&audio, |e| {
        e.set_extra_latency(frames);
        Ok(())
    })
}

/// Opnames gaan naar de app-map van de gebruiker, niet waar het scherm wil:
/// een webpagina hoort niet zelf paden op je schijf te kiezen.
#[tauri::command(async)]
fn engine_record_start(app: tauri::AppHandle, audio: State<Audio>, channels: Vec<u16>) -> Result<String, String> {
    let dir: PathBuf = app.path().app_data_dir().map_err(|e| e.to_string())?.join("takes");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    prune_recordings(&dir);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    // Een map met per ingang een eigen bestand (engine/src/recfile.rs).
    let path = dir.join(format!("take-{stamp}"));
    with(&audio, |e| e.record_start(path.clone(), channels))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Altijd meeopnemen: deze ingangskanalen, zoveel seconden terug (0 = uit).
/// De segmenten staan in `takes/capture` van de app en verdwijnen vanzelf.
#[tauri::command(async)]
fn engine_capture_set(app: tauri::AppHandle, audio: State<Audio>, channels: Vec<u16>, seconds: u32) -> Result<bool, String> {
    let dir: PathBuf = app.path().app_data_dir().map_err(|e| e.to_string())?.join("takes").join("capture");
    with(&audio, |e| e.capture_set(&dir, channels, seconds))
}

/// Luidheid (EBU R128): de master en de gegeven sporen (index in het arrangement, hooguit 4).
/// `reset` begint een nieuwe meting. Vanaf app 0.57.0.
#[tauri::command(async)]
fn engine_loudness(audio: State<Audio>, tracks: Vec<usize>, reset: bool) -> Result<Vec<ohmydaw_engine::loudness::Reading>, String> {
    with(&audio, |e| Ok(e.loudness(&tracks, reset)))
}

/// Het stemapparaat in de app (engine/src/tap.rs): voorop de samplerate (u32), dan de laatste
/// `frames` monsters van ingang `channel` (f32, na elkaar; geen monsters als die ingang er niet is).
/// `channel` onder 0 zet de aftakking uit. Vanaf app 0.109.0.
#[tauri::command(async)]
fn engine_input_tap(audio: State<Audio>, channel: i32, frames: u32) -> Result<tauri::ipc::Response, String> {
    let (sr, data) = with(&audio, |e| Ok((e.info().sample_rate, e.input_tap(usize::try_from(channel).ok(), frames as usize))))?;
    let mut out = Vec::with_capacity(4 + data.len() * 4);
    out.extend_from_slice(&sr.to_le_bytes());
    for v in data {
        out.extend_from_slice(&v.to_le_bytes());
    }
    Ok(tauri::ipc::Response::new(out))
}

/// Hardware-insert (engine/src/hwinsert.rs, app 0.198.0): de rondgang meten. Een tik op uitgang `out` (eerste kanaal,
/// vanaf 0), luisteren op ingang `input`; de uitkomst met `engine_hw_ping_result`.
#[tauri::command(async)]
fn engine_hw_ping(audio: State<Audio>, out: u32, input: u32) -> Result<(), String> {
    with(&audio, |_| Ok(()))?;
    ohmydaw_engine::hwinsert::BANK.ping(out, input);
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct HwPing {
    frames: u64,
    level: f32,
    sample_rate: u32,
}

/// De uitkomst van de laatste meting (null: nog bezig).
#[tauri::command(async)]
fn engine_hw_ping_result(audio: State<Audio>) -> Result<Option<HwPing>, String> {
    let sr = with(&audio, |e| Ok(e.info().sample_rate))?;
    Ok(ohmydaw_engine::hwinsert::BANK.ping_result().map(|p| HwPing { frames: p.frames, level: p.level, sample_rate: sr }))
}

/// Spectrum en analyzer (engine/src/scope.rs, app 0.176.0): zet de aftakkingen op `targets` (0 uit, 1 de master,
/// 2 + i spoor i van het arrangement; hooguit vier) en geef voorop de samplerate (u32), dan per doel een teller (u64,
/// hoeveel monsters er ooit in kwamen) en de laatste `frames` monsters links en rechts (f32).
#[tauri::command(async)]
fn engine_scope(audio: State<Audio>, targets: Vec<u32>, frames: u32) -> Result<tauri::ipc::Response, String> {
    use ohmydaw_engine::scope;
    let sr = with(&audio, |e| Ok(e.info().sample_rate))?;
    for k in 0..scope::SLOTS {
        scope::set(k, targets.get(k).copied().unwrap_or(scope::OFF));
    }
    let n = (frames as usize).min(scope::LEN);
    let mut out = Vec::with_capacity(4 + targets.len().min(scope::SLOTS) * (8 + n * 8));
    out.extend_from_slice(&sr.to_le_bytes());
    for k in 0..targets.len().min(scope::SLOTS) {
        let (w, l, r) = scope::last(k, n);
        out.extend_from_slice(&w.to_le_bytes());
        for v in l.iter().chain(r.iter()) {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    Ok(tauri::ipc::Response::new(out))
}

/// Meters van effecten (engine/src/fxmeter.rs, app 0.252.0): de multiband-compressor meldt per band zijn gain reduction.
/// Zet de vakken op de insert-id's `ids` (hooguit acht, de rest uit) en geef per id een teller (u64, hoe vaak de motor
/// schreef) en vier waarden (f32, dB indrukking per band).
#[tauri::command(async)]
fn engine_fx_meter(ids: Vec<String>) -> Result<tauri::ipc::Response, String> {
    use ohmydaw_engine::fxmeter;
    let n = ids.len().min(fxmeter::SLOTS);
    for k in 0..fxmeter::SLOTS {
        fxmeter::set(k, ids.get(k).filter(|_| k < n).map_or(fxmeter::OFF, |id| fxmeter::id_hash(id)));
    }
    let mut out = Vec::with_capacity(n * (8 + fxmeter::VALUES * 4));
    for k in 0..n {
        let (g, v) = fxmeter::read(k);
        out.extend_from_slice(&g.to_le_bytes());
        for x in v {
            out.extend_from_slice(&x.to_le_bytes());
        }
    }
    Ok(tauri::ipc::Response::new(out))
}

#[tauri::command(async)]
fn engine_capture_peaks(audio: State<Audio>, since: u64) -> Result<ohmydaw_engine::capture::CapturePeaks, String> {
    with(&audio, |e| Ok(e.capture_peaks(since)))
}

/// Een stuk uit wat er meeliep als losse opname in `takes`; daarna gaat het als
/// elke opname naar een take (engine_take_to_project of engine_take_from_recording).
#[tauri::command(async)]
fn engine_capture_take(app: tauri::AppHandle, audio: State<Audio>, from: u64, to: u64, channels: Vec<u16>) -> Result<ohmydaw_engine::capture::CaptureExport, String> {
    let dir: PathBuf = app.path().app_data_dir().map_err(|e| e.to_string())?.join("takes");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let path = dir.join(format!("capture-take-{stamp}.wav"));
    with(&audio, |e| e.capture_export(from, to, &channels, &path))
}

/// Een stuk uit wat er meeliep terugluisteren, los van het project.
#[tauri::command(async)]
fn engine_capture_audition(audio: State<Audio>, from: u64, to: u64, channels: Vec<u16>) -> Result<ohmydaw_engine::capture::CaptureExport, String> {
    with(&audio, |e| e.capture_audition(from, to, &channels))
}

#[tauri::command(async)]
fn engine_capture_audition_stop(audio: State<Audio>) -> Result<(), String> {
    with(&audio, |e| {
        e.capture_audition_stop();
        Ok(())
    })
}

/// MIDI-invoer (stap 4 van docs/midi.md): de ingangen van nu.
#[tauri::command]
async fn engine_midi_ports(app: tauri::AppHandle) -> Result<Vec<ohmydaw_engine::midiin::PortInfo>, String> {
    off_main(app, |e| Ok(e.midi_ports())).await
}

/// Welke sporen live noten krijgen (scherp of meeluisteren, met een instrument).
#[tauri::command(async)]
fn engine_midi_targets(audio: State<Audio>, list: Vec<ohmydaw_engine::engine::MidiTarget>) -> Result<(), String> {
    with(&audio, |e| {
        e.set_midi_targets(list);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_midi_record(audio: State<Audio>, on: bool) -> Result<(), String> {
    with(&audio, |e| {
        e.midi_record(on);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_midi_take(audio: State<Audio>) -> Result<ohmydaw_engine::engine::MidiTake, String> {
    with(&audio, |e| Ok(e.midi_take()))
}

/// Capture MIDI: wat er in de laatste afspeelronde gespeeld is, ook zonder opnemen.
#[tauri::command(async)]
fn engine_midi_capture(audio: State<Audio>) -> Result<ohmydaw_engine::engine::MidiTake, String> {
    with(&audio, |e| Ok(e.midi_capture()))
}

/// Een MIDI-bericht alsof het van een ingang kwam (toetsenbord op het scherm, proeven).
#[tauri::command(async)]
fn engine_midi_inject(audio: State<Audio>, port: Option<String>, bytes: Vec<u8>) -> Result<bool, String> {
    with(&audio, |e| Ok(e.midi_inject(port.as_deref(), &bytes)))
}

/// Bediening (MIDI learn, Mackie Control, HUI): wat er binnenkwam, plus klok en MTC per ingang.
#[tauri::command(async)]
fn engine_midi_poll(audio: State<Audio>) -> Result<ohmydaw_engine::engine::MidiPoll, String> {
    with(&audio, |e| Ok(e.midi_poll()))
}

/// De MIDI-uitgangen van nu (nieuw aangesloten gaan open).
#[tauri::command]
async fn engine_midi_outputs(app: tauri::AppHandle) -> Result<Vec<ohmydaw_engine::midictl::OutInfo>, String> {
    off_main(app, |e| Ok(e.midi_outputs())).await
}

#[tauri::command(async)]
fn engine_midi_send(audio: State<Audio>, port: String, bytes: Vec<u8>) -> Result<bool, String> {
    with(&audio, |e| Ok(e.midi_send(&port, &bytes)))
}

#[tauri::command(async)]
fn engine_midi_control(audio: State<Audio>, swallow: Vec<ohmydaw_engine::midictl::Swallow>, control_ports: Vec<String>, learning: bool) -> Result<(), String> {
    with(&audio, |e| {
        e.midi_control(&swallow, &control_ports, learning);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_midi_out_config(audio: State<Audio>, config: ohmydaw_engine::midictl::OutConfig) -> Result<(), String> {
    with(&audio, |e| {
        e.midi_out_config(config);
        Ok(())
    })
}

#[tauri::command(async)]
fn engine_midi_activity(audio: State<Audio>) -> Result<u64, String> {
    with(&audio, |e| Ok(e.midi_activity()))
}

#[tauri::command(async)]
fn engine_position(audio: State<Audio>, frame: f64) -> Result<ohmydaw_engine::tempo::Position, String> {
    with(&audio, |e| Ok(e.position_of(frame)))
}

#[tauri::command(async)]
fn engine_record_stop(audio: State<Audio>) -> Result<Option<Recording>, String> {
    with(&audio, |e| e.record_stop())
}

/// Draait bij het laden van elke pagina. Een proxyfout is een kale tekstpagina
/// ("Gateway Timeout", "Bad Gateway", ...): die vervangen we door een rustig scherm
/// in de stijl van de app en we laden opnieuw tot de server er weer is.
const SERVER_GUARD: &str = r##"(function () {
  function check() {
    var b = document.body;
    if (!b || document.querySelector("[data-ohmydaw]")) return;
    var t = (b.innerText || "").trim();
    if (t.length > 80 || !/^(gateway time-?out|bad gateway|service unavailable|no available server|502|503|504)/i.test(t)) return;
    var tries = Number(sessionStorage.getItem("ohmydaw-retry") || "0");
    sessionStorage.setItem("ohmydaw-retry", String(tries + 1));
    document.documentElement.style.background = "#1c1c1d";
    b.innerHTML = '<div data-ohmydaw style="position:fixed;inset:0;display:grid;place-items:center;background:#1c1c1d;color:#e4e4e4;font:500 14px/1.5 system-ui,sans-serif">' +
      '<div style="text-align:center"><div style="font-weight:700;font-size:16px;margin-bottom:6px">OhMyDAW wordt bijgewerkt</div>' +
      '<div style="color:#9a9aa0">Een moment, we proberen het vanzelf opnieuw.</div></div></div>';
    setTimeout(function () { location.reload(); }, Math.min(10000, 1500 + tries * 1000));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", check);
  else check();
  window.addEventListener("load", function () {
    if (!document.querySelector("[data-ohmydaw]")) sessionStorage.removeItem("ohmydaw-retry");
    check();
  });
})();"##;

pub fn run() {
    let mut builder = tauri::Builder::default();
    // Proefstand van de nood-updater (docs/nood-updater.md): het scherm gooit een fout.
    if let Some(js) = rescue::test_script() {
        builder = builder.plugin(tauri::plugin::Builder::<tauri::Wry, ()>::new("rescue-test").js_init_script(js.to_string()).build());
    }
    builder
        // Eén app tegelijk: een tweede start (dubbelklik op een projectbestand terwijl
        // de app al open is) geeft zijn bestand aan het open venster.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| projects::open_from_args(app, &args)))
        // Geeft de server even een foutpagina (bijvoorbeeld tijdens een deploy), dan
        // nooit die kale tekst maar ons eigen scherm, en vanzelf opnieuw proberen.
        .plugin(tauri::plugin::Builder::<tauri::Wry, ()>::new("server-guard").js_init_script(SERVER_GUARD).build())
        // Bijwerken: de app zoekt in de nieuwste GitHub-release naar latest.json en
        // neemt alleen een versie aan die met onze sleutel ondertekend is.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Herstarten na het bijwerken.
        .plugin(tauri_plugin_process::init())
        // Inloggen met Google of Discord gaat via de browser van het systeem (passkeys, bewaarde sessie).
        .plugin(tauri_plugin_opener::init())
        // Open- en opslaan-vensters voor projectmappen; alleen de app roept ze aan, niet de pagina.
        .plugin(tauri_plugin_dialog::init())
        .manage(Audio::default())
        .manage(rescue::Rescue::default())
        .manage(peakreaders::PeakReaders::default())
        // Eén balk bovenin: op Windows en Linux tekent het scherm zelf de
        // titelbalk met de vensterknoppen; op de Mac zweven de drie bolletjes
        // over de balk van het scherm (titleBarStyle Overlay in tauri.conf.json).
        .setup(|app| {
            #[cfg(not(target_os = "macos"))]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_decorations(false);
            }
            // Elastische regions (docs/stretch.md): uitgerekend geluid in de cachemap, van schijf gespeeld.
            if let Ok(d) = app.path().app_cache_dir() {
                ohmydaw_engine::stretch::set_cache_dir(d.join("stretch"));
                ohmydaw_engine::transients::set_cache_dir(d.join("onsets"));
                ohmydaw_engine::spectral::set_cache_dir(d.join("spectra"));
            }
            // Lukt dat niet (rare schijf, geen rechten), dan start de app toch; alleen
            // de project-commando's geven dan een fout.
            match Projects::new(app.handle()) {
                Ok(p) => {
                    app.manage(p);
                }
                Err(e) => eprintln!("projectmappen niet beschikbaar: {e}"),
            }
            // Samplemappen voor de browser (gekozen in een venster van de app, onthouden in de app).
            match samples::Samples::new(app.handle()) {
                Ok(x) => {
                    app.manage(x);
                }
                Err(e) => eprintln!("samplemappen niet beschikbaar: {e}"),
            }
            // Plug-in-mappen (de vaste van het systeem en eigen gekozen mappen).
            match pluginfolders::PluginFolders::new(app.handle()) {
                Ok(x) => {
                    app.manage(x);
                }
                Err(e) => eprintln!("plug-in-mappen niet beschikbaar: {e}"),
            }
            // Geopend met een projectbestand (Windows en Linux geven het als argument).
            let args: Vec<String> = std::env::args().collect();
            projects::open_from_args(app.handle(), &args);
            // Telefoon en tablet (docs/remote.md): stond Remote aan, dan weer aan.
            app.manage(remote::Remote::new());
            remote::boot(app.handle());
            // Nood-updater: bijwerken ook als het scherm niet opkomt (docs/nood-updater.md).
            rescue::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            plugins_scan_progress,
            plugins_scan_cancel,
            closing::app_close,
            rescue::app_alive,
            rescue::app_broken,
            auth::auth_token_get,
            auth::auth_token_set,
            remote::remote_get,
            remote::remote_set,
            remote::remote_pair,
            remote::remote_revoke,
            remote::remote_send,
            remote::remote_send_bin,
            pluginfolders::plugins_scan,
            pluginfolders::plugins_folders,
            pluginfolders::plugins_folder_pick,
            pluginfolders::plugins_folder_forget,
            pluginfolders::plugins_folder_reveal,
            engine_plugin_state,
            engine_ara_archive,
            engine_ara_select,
            engine_plugin_set_state,
            engine_plugin_editor,
            engine_plugin_rack,
            engine_bounce,
            engine_plugin_status,
            engine_plugin_params,
            engine_plugin_touches,
            engine_midi_ports,
            engine_midi_targets,
            engine_midi_record,
            engine_midi_take,
            engine_midi_capture,
            engine_midi_inject,
            engine_midi_activity,
            engine_midi_poll,
            engine_midi_outputs,
            engine_midi_send,
            engine_midi_control,
            engine_midi_out_config,
            engine_devices,
            engine_start,
            engine_ensure,
            engine_load_sample,
            engine_missing_samples,
            engine_keep_samples,
            engine_set_arrangement,
            engine_play_range,
            engine_set_input_gain,
            engine_set_monitor_pair,
            engine_set_monitors,
            engine_monitor_gate,
            engine_capture_set,
            engine_capture_peaks,
            engine_loudness,
            engine_capture_take,
            engine_capture_audition,
            engine_capture_audition_stop,
            engine_scrub_prepare,
            engine_take_pitch,
            engine_take_spectrum,
            print::print_window,
            stt::stt_status,
            stt::stt_progress,
            stt::stt_cancel,
            stt::stt_download,
            stt::stt_transcribe,
            engine_scrub,
            engine_take_from_recording,
            engine_take_to_project,
            engine_load_file,
            engine_render_take,
            engine_edit_take,
            engine_take_sound_parts,
            engine_discard_recording,
            engine_shutdown,
            engine_status,
            engine_status_bin,
            engine_input_tap,
            engine_hw_ping,
            engine_hw_ping_result,
            engine_scope,
            engine_fx_meter,
            engine_play,
            engine_stop,
            engine_seek,
            engine_set_tempo,
            link::engine_link_set,
            link::engine_link_status,
            link::engine_link_tempo,
            link::engine_set_tempo_live,
            engine_set_click,
            engine_set_monitor,
            engine_set_extra_latency,
            engine_record_start,
            engine_take_peaks,
            engine_take_transients,
            engine_record_stop,
            engine_position,
            projects::project_default_dir,
            projects::project_pick_folder,
            projects::project_pick_file,
            projects::project_create,
            projects::project_read,
            projects::project_write,
            projects::project_write_raw,
            projects::project_audio_write,
            projects::project_audio_read,
            projects::project_missing,
            projects::project_audio_delete,
            recordings_clear,
            projects::project_exists,
            projects::project_lock_state,
            projects::project_lock,
            projects::project_unlock,
            projects::project_reveal,
            projects::project_versions,
            projects::project_version_read,
            projects::project_backup_now,
            projects::project_video_export,
            samples::samples_roots,
            samples::samples_pick,
            samples::samples_forget,
            samples::samples_reveal,
            samples::samples_list,
            samples::samples_read,
            projects::export_pick_folder,
            projects::export_write,
            projects::dawproject_open,
        ])
        .build(tauri::generate_context!())
        .expect("OhMyDAW kon niet starten")
        .run(|app, event| {
            // Op de Mac komt een geopend projectbestand als gebeurtenis, ook bij de start.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                if let Some(path) = urls.iter().find_map(|u| u.to_file_path().ok()) {
                    projects::open_from_system(app, &path);
                }
            }
            // Het hoofdvenster gaat dicht: dan stopt de app ook echt (closing.rs).
            if let tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::CloseRequested { .. }, .. } = &event {
                if label == "main" {
                    closing::arm();
                }
            }
            // Afsluiten (Cmd+Q, laatste venster dicht), niet het herstarten na een update.
            if let tauri::RunEvent::ExitRequested { code: None, .. } = &event {
                closing::arm();
            }
            let _ = (app, event);
        });
}

#[cfg(test)]
mod waiting_tests {
    use super::waiting;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// Houdt iets het slot van de motor vast terwijl het scherm blijft vragen, dan moet de rest (updaten,
    /// venster dicht) gewoon doorgaan.
    #[test]
    fn wachters_houden_de_andere_commandos_niet_op() {
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).build().unwrap();
        let slot = Arc::new(Mutex::new(()));
        let held = slot.lock().unwrap();
        for _ in 0..40 {
            let slot = slot.clone();
            rt.spawn(async move { waiting(|| drop(slot.lock())) });
        }
        std::thread::sleep(Duration::from_millis(200));
        let (tx, rx) = std::sync::mpsc::channel();
        rt.spawn(async move { tx.send(()).unwrap() });
        assert!(rx.recv_timeout(Duration::from_secs(5)).is_ok(), "een ander commando kwam niet aan de beurt");
        drop(held);
        rt.shutdown_timeout(Duration::from_secs(5));
    }
}
