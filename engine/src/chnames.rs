//! De namen die een geluidskaart zelf aan zijn kanalen geeft ("Mic/Line 1", "ADAT 3", "Monitor L").
//!
//! Pro Tools, Logic en Cubase tonen die in de ingangs- en uitgangskeuze; cpal geeft ze niet. Dus vragen we ze
//! hier zelf, één keer bij het starten van de motor (nooit op een audiothread). Uitleg in docs/channelnames.md.
//!
//! - macOS: CoreAudio `kAudioObjectPropertyElementName` per kanaal (element = kanaal + 1) op het in- of
//!   uitgangsbereik van het apparaat. Het apparaat vinden we via zijn UID (de id van cpal na "coreaudio:").
//! - ASIO (Windows, feature `asio`): `ASIOGetChannelInfo` van de driver die cpal al geladen heeft. Daar zit bij
//!   een UAD, RME of Focusrite de echte naam. asio-sys houdt de functie privé, dus we roepen het symbool van de
//!   meegelinkte SDK zelf aan (C++-naam van MSVC, x86_64).
//! - WASAPI (Windows): een endpoint heeft geen kanaalnamen, alleen speakerposities (`dwChannelMask` van het
//!   mixformaat). Die tonen we bij meer dan twee kanalen ("Center", "LFE", "Side Left"); bij stereo zegt
//!   "Front Left" niets meer dan het nummer.
//! - Linux (ALSA): ook alleen posities (`snd_pcm_query_chmaps`), met dezelfde regel. Lukt het openen niet (een
//!   hw-apparaat dat de motor al open heeft), dan geen namen.
//!
//! Een lege tekst betekent altijd "geen naam": het scherm valt dan terug op "In 3" of "Out 5". Een naam die
//! alleen het nummer herhaalt ("1", "Input 3" op kanaal 3) telt ook als geen naam.

/// De namen van `count` kanalen van het apparaat met cpal-id `device_id` ("coreaudio:<uid>", "asio:<driver>",
/// "wasapi:<endpoint>", "alsa:<pcm>"). Altijd precies `count` stuks; onbekend is een lege tekst.
pub fn channel_names(device_id: &str, input: bool, count: u16) -> Vec<String> {
    let mut names = vec![String::new(); count as usize];
    let (host, id) = device_id.split_once(':').unwrap_or(("", device_id));
    match host {
        #[cfg(target_os = "macos")]
        "coreaudio" => mac::fill(id, input, &mut names),
        #[cfg(all(windows, target_arch = "x86_64", feature = "asio"))]
        "asio" => asio::fill(input, &mut names),
        #[cfg(windows)]
        "wasapi" => {
            if let Some(mask) = wasapi::channel_mask(id) {
                fill_positions(&mut names, &mask_positions(mask));
            }
        }
        #[cfg(target_os = "linux")]
        "alsa" => {
            if let Some(map) = linux::chmap(id, input, count) {
                fill_positions(&mut names, &chmap_positions(&map));
            }
        }
        _ => {}
    }
    // Niet elk platform gebruikt beide (Windows zonder ASIO kent `input` niet).
    let _ = (id, input);
    for (ch, n) in names.iter_mut().enumerate() {
        *n = clean(n);
        if says_nothing(n, ch) {
            n.clear();
        }
    }
    names
}

/// Een naam zoals we hem tonen: zonder witruimte eromheen en zonder stuurtekens, hooguit 48 tekens.
pub fn clean(name: &str) -> String {
    let s: String = name.chars().filter(|c| !c.is_control()).collect();
    let s = s.trim();
    if s.chars().count() > 48 {
        s.chars().take(48).collect::<String>().trim_end().to_string()
    } else {
        s.to_string()
    }
}

/// Of een naam niets zegt naast het nummer: alleen cijfers ("1", zo noemt de Mac zijn speakers), of het nummer
/// van dit kanaal met een algemeen woord ervoor ("Input 3", "IN 3", "Ch 3", "Out 3" op kanaal 3, vanaf 0 geteld).
pub fn says_nothing(name: &str, ch: usize) -> bool {
    if name.chars().all(|c| c.is_ascii_digit()) {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    let digits = lower.trim_start_matches(|c: char| c.is_ascii_alphabetic()).trim_start_matches([' ', '.', '_', '-', '#']);
    let word = lower[..lower.len() - lower.trim_start_matches(|c: char| c.is_ascii_alphabetic()).len()].to_string();
    // Niet "Analog": naast "ADAT 1" zegt "Analog 1" wel iets.
    const WORDS: [&str; 7] = ["in", "input", "out", "output", "ch", "chan", "channel"];
    WORDS.contains(&word.as_str())
        && !digits.is_empty()
        && digits.chars().all(|c| c.is_ascii_digit())
        && digits.parse::<usize>().ok() == Some(ch + 1)
}

/// De naam uit een `ASIOChannelInfo.name` (32 bytes, tot de eerste nul). Geen geldige UTF-8: Windows-1252 zoals
/// de meeste drivers hem schrijven (Latijn-1 is daar voor letters gelijk aan).
pub fn asio_name(raw: &[u8]) -> String {
    let end = raw.iter().position(|&b| b == 0).unwrap_or(raw.len());
    let bytes = &raw[..end];
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| char::from(b)).collect(),
    }
}

/// Speakerposities, in de korte namen van ALSA ("FL", "FC", "LFE").
const POSITION_NAMES: [(&str, &str); 34] = [
    ("FL", "Front Left"),
    ("FR", "Front Right"),
    ("FC", "Center"),
    ("LFE", "LFE"),
    ("RL", "Rear Left"),
    ("RR", "Rear Right"),
    ("RC", "Rear Center"),
    ("SL", "Side Left"),
    ("SR", "Side Right"),
    ("FLC", "Front Left Center"),
    ("FRC", "Front Right Center"),
    ("RLC", "Rear Left Center"),
    ("RRC", "Rear Right Center"),
    ("FLW", "Front Left Wide"),
    ("FRW", "Front Right Wide"),
    ("FLH", "Front Left High"),
    ("FCH", "Front Center High"),
    ("FRH", "Front Right High"),
    ("TC", "Top Center"),
    ("TFL", "Top Front Left"),
    ("TFR", "Top Front Right"),
    ("TFC", "Top Front Center"),
    ("TRL", "Top Rear Left"),
    ("TRR", "Top Rear Right"),
    ("TRC", "Top Rear Center"),
    ("TFLC", "Top Front Left Center"),
    ("TFRC", "Top Front Right Center"),
    ("TSL", "Top Side Left"),
    ("TSR", "Top Side Right"),
    ("LLFE", "LFE Left"),
    ("RLFE", "LFE Right"),
    ("BC", "Bottom Center"),
    ("BLC", "Bottom Left Center"),
    ("BRC", "Bottom Right Center"),
];

/// De lange naam van een positie ("FL" wordt "Front Left"), of "" (onbekend, NA, MONO, een driver-eigen nummer).
pub fn position_name(short: &str) -> &'static str {
    POSITION_NAMES.iter().find(|(s, _)| *s == short).map(|(_, l)| *l).unwrap_or("")
}

/// De bits van `dwChannelMask` (WAVEFORMATEXTENSIBLE) in volgorde: elk kanaal krijgt de volgende gezette bit.
const MASK_BITS: [&str; 18] =
    ["FL", "FR", "FC", "LFE", "RL", "RR", "FLC", "FRC", "RC", "SL", "SR", "TC", "TFL", "TFC", "TFR", "TRL", "TRC", "TRR"];

/// De posities uit een kanaalmasker van Windows, in kanaalvolgorde.
pub fn mask_positions(mask: u32) -> Vec<&'static str> {
    MASK_BITS.iter().enumerate().filter(|(bit, _)| mask & (1 << bit) != 0).map(|(_, s)| *s).collect()
}

/// De posities uit een kanaalkaart van ALSA zoals `snd_pcm_chmap_print` hem schrijft ("FL FR FC LFE"; een
/// omgekeerde fase als "[INV]" erachter, een driver-eigen positie als getal).
pub fn chmap_positions(text: &str) -> Vec<&'static str> {
    text.split_whitespace()
        .map(|t| {
            let t = t.split('[').next().unwrap_or("");
            POSITION_NAMES.iter().find(|(s, _)| *s == t).map(|(s, _)| *s).unwrap_or("")
        })
        .collect()
}

/// Zet posities als namen, maar alleen bij meer dan twee kanalen en als er minstens één bekend is: bij stereo
/// zegt "Front Left" niets meer dan "In 1".
pub fn fill_positions(names: &mut [String], positions: &[&str]) {
    if names.len() <= 2 {
        return;
    }
    for (n, p) in names.iter_mut().zip(positions) {
        *n = position_name(p).to_string();
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::c_void;

    type OSStatus = i32;
    type AudioObjectID = u32;
    type CFStringRef = *const c_void;

    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }

    const fn code(s: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*s)
    }
    const SYSTEM_OBJECT: AudioObjectID = 1;
    const TRANSLATE_UID: u32 = code(b"uidd");
    const ELEMENT_NAME: u32 = code(b"lchn");
    const SCOPE_GLOBAL: u32 = code(b"glob");
    const SCOPE_INPUT: u32 = code(b"inpt");
    const SCOPE_OUTPUT: u32 = code(b"outp");
    const UTF8: u32 = 0x0800_0100;

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyData(
            id: AudioObjectID,
            address: *const Address,
            qualifier_size: u32,
            qualifier: *const c_void,
            data_size: *mut u32,
            data: *mut c_void,
        ) -> OSStatus;
        fn AudioObjectHasProperty(id: AudioObjectID, address: *const Address) -> u8;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithBytes(alloc: *const c_void, bytes: *const u8, len: isize, encoding: u32, external: u8) -> CFStringRef;
        fn CFStringGetLength(s: CFStringRef) -> isize;
        fn CFStringGetMaximumSizeForEncoding(len: isize, encoding: u32) -> isize;
        fn CFStringGetCString(s: CFStringRef, buf: *mut u8, size: isize, encoding: u32) -> u8;
        fn CFRelease(obj: *const c_void);
    }

    fn to_string(s: CFStringRef) -> Option<String> {
        if s.is_null() {
            return None;
        }
        // SAFETY: s is een geldige CFString; de buffer is groot genoeg voor de UTF-8-vorm plus de nul.
        unsafe {
            let size = CFStringGetMaximumSizeForEncoding(CFStringGetLength(s), UTF8) + 1;
            let mut buf = vec![0u8; size.max(1) as usize];
            if CFStringGetCString(s, buf.as_mut_ptr(), size, UTF8) == 0 {
                return None;
            }
            let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
            Some(String::from_utf8_lossy(&buf[..end]).into_owned())
        }
    }

    fn device_of(uid: &str) -> Option<AudioObjectID> {
        // SAFETY: we maken een CFString, geven hem als qualifier mee en geven hem daarna weer vrij.
        unsafe {
            let cf = CFStringCreateWithBytes(std::ptr::null(), uid.as_ptr(), uid.len() as isize, UTF8, 0);
            if cf.is_null() {
                return None;
            }
            let addr = Address { selector: TRANSLATE_UID, scope: SCOPE_GLOBAL, element: 0 };
            let mut dev: AudioObjectID = 0;
            let mut size = std::mem::size_of::<AudioObjectID>() as u32;
            let status = AudioObjectGetPropertyData(
                SYSTEM_OBJECT,
                &addr,
                std::mem::size_of::<CFStringRef>() as u32,
                &cf as *const CFStringRef as *const c_void,
                &mut size,
                &mut dev as *mut AudioObjectID as *mut c_void,
            );
            CFRelease(cf);
            (status == 0 && dev != 0).then_some(dev)
        }
    }

    pub fn fill(uid: &str, input: bool, names: &mut [String]) {
        let Some(dev) = device_of(uid) else { return };
        let scope = if input { SCOPE_INPUT } else { SCOPE_OUTPUT };
        for (i, name) in names.iter_mut().enumerate() {
            let addr = Address { selector: ELEMENT_NAME, scope, element: i as u32 + 1 };
            // SAFETY: de eigenschap geeft een CFString volgens de create-regel; we geven hem vrij na het lezen.
            unsafe {
                if AudioObjectHasProperty(dev, &addr) == 0 {
                    continue;
                }
                let mut s: CFStringRef = std::ptr::null();
                let mut size = std::mem::size_of::<CFStringRef>() as u32;
                let status = AudioObjectGetPropertyData(dev, &addr, 0, std::ptr::null(), &mut size, &mut s as *mut CFStringRef as *mut c_void);
                if status != 0 || s.is_null() {
                    continue;
                }
                if let Some(t) = to_string(s) {
                    *name = t;
                }
                CFRelease(s);
            }
        }
    }
}

#[cfg(all(windows, target_arch = "x86_64", feature = "asio"))]
mod asio {
    /// `ASIOChannelInfo` uit asio.h: vijf `long` (32 bits op Windows) en een naam van 32 tekens.
    #[repr(C)]
    struct ChannelInfo {
        channel: i32,
        is_input: i32,
        is_active: i32,
        channel_group: i32,
        sample_type: i32,
        name: [u8; 32],
    }

    // De SDK (host/asio.cpp) is C++ en wordt door asio-sys met MSVC meegebouwd en gelinkt; de functie heeft dus
    // de C++-naam van MSVC (nagerekend met clang --target=x86_64-pc-windows-msvc). Ze praat met de driver die cpal
    // geladen heeft (`theAsioDriver`); zonder driver geeft ze ASE_NotPresent.
    extern "C" {
        #[link_name = "?ASIOGetChannelInfo@@YAJPEAUASIOChannelInfo@@@Z"]
        fn asio_get_channel_info(info: *mut ChannelInfo) -> i32;
    }

    pub fn fill(input: bool, names: &mut [String]) {
        for (i, name) in names.iter_mut().enumerate() {
            let mut info = ChannelInfo {
                channel: i as i32,
                is_input: input as i32,
                is_active: 0,
                channel_group: 0,
                sample_type: 0,
                name: [0; 32],
            };
            // SAFETY: info is een geldige ASIOChannelInfo; de SDK schrijft alleen daarin. Aangeroepen buiten de
            // audiothread, na het openen van de streams (de driver is dan geladen en geïnitialiseerd).
            if unsafe { asio_get_channel_info(&mut info) } == 0 {
                *name = super::asio_name(&info.name);
            }
        }
    }
}

#[cfg(windows)]
mod wasapi {
    use windows::core::HSTRING;
    use windows::Win32::Media::Audio::{IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator, WAVEFORMATEXTENSIBLE};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED};

    const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;

    /// Het kanaalmasker van het mixformaat van een endpoint (id zoals `IMMDevice::GetId`), of None.
    pub fn channel_mask(id: &str) -> Option<u32> {
        // SAFETY: COM-aanroepen volgens de regels: eigen initialisatie (alleen terug als die van ons was), het
        // formaat van GetMixFormat met CoTaskMemFree vrijgegeven, packed velden alleen als waarde gelezen.
        unsafe {
            let ours = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let mask = (|| -> windows::core::Result<Option<u32>> {
                let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                let dev = en.GetDevice(&HSTRING::from(id))?;
                let client: IAudioClient = dev.Activate(CLSCTX_ALL, None)?;
                let fmt = client.GetMixFormat()?;
                if fmt.is_null() {
                    return Ok(None);
                }
                let tag = { (*fmt).wFormatTag };
                let extra = { (*fmt).cbSize };
                let mask = if tag == WAVE_FORMAT_EXTENSIBLE && extra >= 22 {
                    let ext = fmt as *const WAVEFORMATEXTENSIBLE;
                    let mask = (*ext).dwChannelMask;
                    Some(mask)
                } else {
                    None
                };
                CoTaskMemFree(Some(fmt as *const std::ffi::c_void));
                Ok(mask)
            })();
            if ours {
                CoUninitialize();
            }
            mask.ok().flatten()
        }
    }
}

#[cfg(target_os = "linux")]
mod linux {
    /// De kanaalkaart (als tekst, "FL FR FC LFE") met precies `count` kanalen die het apparaat opgeeft, of None.
    /// Opent het apparaat even niet-blokkerend; is het bezet (een hw-apparaat dat de motor al open heeft), dan None.
    pub fn chmap(pcm_id: &str, input: bool, count: u16) -> Option<String> {
        let dir = if input { alsa::Direction::Capture } else { alsa::Direction::Playback };
        let pcm = alsa::PCM::new(pcm_id, dir, true).ok()?;
        let maps = pcm.query_chmaps();
        for (_kind, map) in maps {
            let text = map.to_string();
            if text.split_whitespace().count() == count as usize {
                return Some(text);
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn onbekend_apparaat_geeft_lege_namen() {
        let n = channel_names("coreaudio:bestaat-niet-12345", true, 4);
        assert_eq!(n, vec![String::new(); 4]);
        assert_eq!(channel_names("wasapi:{x}", false, 2).len(), 2);
    }

    #[test]
    fn schoonmaken() {
        assert_eq!(clean("  Mic/Line 1\n"), "Mic/Line 1");
        assert_eq!(clean(&"x".repeat(80)).chars().count(), 48);
    }

    #[test]
    fn namen_die_niets_zeggen() {
        assert!(says_nothing("1", 0));
        assert!(says_nothing("Input 3", 2));
        assert!(says_nothing("IN 3", 2));
        assert!(says_nothing("Out 12", 11));
        assert!(says_nothing("Ch.5", 4));
        assert!(!says_nothing("Analog 1", 0));
        // Een ander nummer dan het kanaal zegt wel iets (de kaart telt anders).
        assert!(!says_nothing("Input 3", 4));
        assert!(!says_nothing("Mic/Line 1", 0));
        assert!(!says_nothing("ADAT 1", 8));
        assert!(!says_nothing("Monitor L", 0));
        assert!(!says_nothing("Input", 0));
    }

    #[test]
    fn asio_namen() {
        let mut raw = [0u8; 32];
        raw[..10].copy_from_slice(b"Mic/Line 1");
        assert_eq!(asio_name(&raw), "Mic/Line 1");
        // Rommel na de nul telt niet.
        raw[11..14].copy_from_slice(b"xyz");
        assert_eq!(asio_name(&raw), "Mic/Line 1");
        // Windows-1252 / Latijn-1.
        assert_eq!(asio_name(b"Ausg\xe4nge 1\0"), "Ausg\u{e4}nge 1");
        // Geen nul: alle 32 bytes.
        assert_eq!(asio_name(&[b'A'; 32]).len(), 32);
        // Vol met spaties (sommige drivers): leeg na clean.
        assert_eq!(clean(&asio_name(b"        \0")), "");
    }

    #[test]
    fn masker_naar_posities() {
        // KSAUDIO_SPEAKER_7POINT1_SURROUND: FL FR FC LFE BL BR SL SR.
        assert_eq!(mask_positions(0x63f), ["FL", "FR", "FC", "LFE", "RL", "RR", "SL", "SR"]);
        assert_eq!(mask_positions(0x3), ["FL", "FR"]);
        assert_eq!(mask_positions(0), Vec::<&str>::new());
        let mut n = vec![String::new(); 8];
        fill_positions(&mut n, &mask_positions(0x63f));
        assert_eq!(n, ["Front Left", "Front Right", "Center", "LFE", "Rear Left", "Rear Right", "Side Left", "Side Right"]);
        // Stereo: geen namen.
        let mut s = vec![String::new(); 2];
        fill_positions(&mut s, &mask_positions(0x3));
        assert_eq!(s, ["", ""]);
        // Meer kanalen dan bits: de rest zonder naam.
        let mut m = vec![String::new(); 4];
        fill_positions(&mut m, &mask_positions(0x7));
        assert_eq!(m, ["Front Left", "Front Right", "Center", ""]);
    }

    #[test]
    fn alsa_kaart_naar_posities() {
        assert_eq!(chmap_positions("FL FR FC LFE RL RR"), ["FL", "FR", "FC", "LFE", "RL", "RR"]);
        assert_eq!(chmap_positions("FL[INV] FR"), ["FL", "FR"]);
        assert_eq!(chmap_positions("UNKNOWN NA MONO 7"), ["", "", "", ""]);
        let mut n = vec![String::new(); 4];
        fill_positions(&mut n, &chmap_positions("FL FR UNKNOWN LFE"));
        assert_eq!(n, ["Front Left", "Front Right", "", "LFE"]);
    }
}
