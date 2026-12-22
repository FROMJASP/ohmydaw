//! Zoeken naar plug-ins met de echte host: een nieuwe plug-in in een eigen map wordt gevonden, wat al
//! bekend is gaat niet opnieuw open, ook met duizenden paden (die pasten op Windows niet op de opdrachtregel).
use ohmydaw_plugins::{bridge::scan_with, host::plugin_files};
use std::path::Path;

#[test]
fn eigen_map_en_overslaan() {
    let exe = Path::new(env!("CARGO_BIN_EXE_ohmydaw-plughost"));
    let dir = std::env::temp_dir().join(format!("omd-scan-test-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("Maker")).unwrap();
    let bad = dir.join("Maker").join("Nep.clap");
    std::fs::write(&bad, b"geen plug-in").unwrap();
    let bad = bad.to_string_lossy().into_owned();
    let mut known: Vec<String> = plugin_files(&[]).iter().map(|p| p.to_string_lossy().into_owned()).collect();
    known.push("au".into());
    known.extend((0..5000).map(|i| format!("/nergens/een/heel/lang/pad/naar/een/plug-in/nummer-{i}.vst3")));
    let extra = [dir.to_string_lossy().into_owned()];
    let r = scan_with(exe, &extra, &known).unwrap();
    assert!(r.plugins.is_empty());
    assert_eq!(r.failed, vec![bad.clone()]);
    assert_eq!(r.files, vec![bad.clone()]);
    known.push(bad);
    assert!(scan_with(exe, &extra, &known).unwrap().files.is_empty());
    assert!(scan_with(Path::new("/bestaat/niet"), &[], &[]).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}
