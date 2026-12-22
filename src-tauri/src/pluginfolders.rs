//! Plug-ins zoeken en de mappen waarin dat gebeurt (Jasper, 22-12-2026: "gebruikers hebben geen idee
//! welke map wordt gescand"). De vaste mappen van het systeem (VST3, CLAP) staan er altijd bij; eigen
//! mappen kiest de app zelf in een systeemvenster en onthoudt hij in `plugin-roots.json`, net als de
//! samplemappen: de pagina verzint nooit een pad. Uitleg in docs/plugins.md.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use ohmydaw_project::Roots;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct PluginFolders {
    own: Mutex<Roots>,
    file: PathBuf,
}

#[derive(Serialize)]
pub struct Folder {
    path: String,
    /// "vst3" of "clap" voor een vaste map; een eigen map kent ze allebei (null).
    format: Option<&'static str>,
    exists: bool,
}

#[derive(Serialize)]
pub struct Folders {
    folders: Vec<Folder>,
    /// Elk plug-in-bestand dat er nu staat (nog niets geopend).
    files: Vec<String>,
    /// Audio Units meldt macOS zelf, zonder map.
    au: bool,
}

impl PluginFolders {
    pub fn new(app: &AppHandle) -> Result<PluginFolders, String> {
        let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        let file = data.join("plugin-roots.json");
        Ok(PluginFolders { own: Mutex::new(Roots::load(&file)), file })
    }

    fn own(&self) -> Result<Vec<PathBuf>, String> {
        Ok(self.own.lock().map_err(|_| "locked")?.roots.clone())
    }

    fn extra(&self) -> Result<Vec<String>, String> {
        Ok(self.own()?.iter().map(|p| p.to_string_lossy().into_owned()).collect())
    }
}

/// Plug-ins zoeken, in een eigen proces. `known` slaat hij over (die staan al in de lijst).
#[tauri::command]
pub async fn plugins_scan(s: State<'_, PluginFolders>, known: Option<Vec<String>>) -> Result<serde_json::Value, String> {
    let extra = s.extra()?;
    let r = tauri::async_runtime::spawn_blocking(move || ohmydaw_engine::fx::scan_new_plugins(&extra, &known.unwrap_or_default())).await.map_err(|e| e.to_string())??;
    Ok(serde_json::json!({ "plugins": r.plugins, "failed": r.failed, "files": r.files }))
}

/// De mappen die we doorzoeken en welke plug-in-bestanden er nu staan.
#[tauri::command(async)]
pub fn plugins_folders(s: State<PluginFolders>) -> Result<Folders, String> {
    let folder = |p: PathBuf, format| Folder { exists: p.is_dir(), path: p.to_string_lossy().into_owned(), format };
    let mut folders: Vec<Folder> = ohmydaw_plugins::vst3host::dirs().into_iter().map(|p| folder(p, Some("vst3"))).collect();
    folders.extend(ohmydaw_plugins::host::clap_dirs().into_iter().map(|p| folder(p, Some("clap"))));
    folders.extend(s.own()?.into_iter().map(|p| folder(p, None)));
    let files = ohmydaw_plugins::host::plugin_files(&s.extra()?).iter().map(|p| p.to_string_lossy().into_owned()).collect();
    Ok(Folders { folders, files, au: cfg!(target_os = "macos") })
}

/// Een eigen map kiezen in een venster van het systeem. Null als je annuleert.
#[tauri::command]
pub async fn plugins_folder_pick(app: AppHandle, s: State<'_, PluginFolders>, title: String) -> Result<Option<String>, String> {
    let dir = app.dialog().file().set_title(title).blocking_pick_folder().and_then(|f| f.into_path().ok());
    let Some(dir) = dir else { return Ok(None) };
    // Het pad zoals gekozen: canonicalize geeft op Windows \\?\C:\..., en dat pad komt in projecten terecht.
    let mut r = s.own.lock().map_err(|_| "locked")?;
    if !r.roots.contains(&dir) {
        r.roots.push(dir.clone());
        r.save(&s.file).map_err(|e| e.to_string())?;
    }
    Ok(Some(dir.to_string_lossy().into_owned()))
}

/// Een eigen map uit de lijst (de map zelf blijft staan).
#[tauri::command(async)]
pub fn plugins_folder_forget(s: State<PluginFolders>, path: String) -> Result<(), String> {
    let mut r = s.own.lock().map_err(|_| "locked")?;
    r.roots.retain(|x| x != Path::new(&path));
    r.save(&s.file).map_err(|e| e.to_string())
}

/// Een van deze mappen tonen in Finder of Explorer.
#[tauri::command(async)]
pub fn plugins_folder_reveal(app: AppHandle, s: State<PluginFolders>, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let p = PathBuf::from(path);
    let known = ohmydaw_plugins::vst3host::dirs().contains(&p) || ohmydaw_plugins::host::clap_dirs().contains(&p) || s.own()?.contains(&p);
    if !known {
        return Err("not a plug-in folder".into());
    }
    app.opener().reveal_item_in_dir(&p).map_err(|e| e.to_string())
}
