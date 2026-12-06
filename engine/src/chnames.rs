//! De namen die een geluidskaart zelf aan zijn kanalen geeft ("Mic/Line 1", "ADAT 3", "Monitor L").
//!
//! Pro Tools, Logic en Cubase tonen die in de ingangs- en uitgangskeuze; cpal geeft ze niet. Dus vragen we ze
//! hier zelf, één keer bij het starten van de motor (nooit op een audiothread).
//!
//! - macOS: CoreAudio `kAudioObjectPropertyElementName` per kanaal (element = kanaal + 1) op het in- of
//!   uitgangsbereik van het apparaat. Het apparaat vinden we via zijn UID (de id van cpal na "coreaudio:").
//! - Windows (ASIO en WASAPI) en Linux: nog niet. `ASIOGetChannelInfo` zit in asio-sys achter een C++-naam die
//!   we niet kunnen aanroepen, en cpal geeft het ASIO-object niet vrij. Dan lege namen, en het scherm toont
//!   het nummer, zoals vroeger.
//!
//! Een lege tekst betekent altijd "geen naam": het scherm valt dan terug op "In 3" of "Out 5".

/// De namen van `count` kanalen van het apparaat met cpal-id `device_id` ("coreaudio:<uid>").
/// Altijd precies `count` stuks; onbekend is een lege tekst.
pub fn channel_names(device_id: &str, input: bool, count: u16) -> Vec<String> {
    let mut names = vec![String::new(); count as usize];
    #[cfg(target_os = "macos")]
    if let Some(uid) = device_id.strip_prefix("coreaudio:") {
        mac::fill(uid, input, &mut names);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (device_id, input);
    for n in &mut names {
        *n = clean(n);
        // Sommige kaarten (de speakers van de Mac) noemen een kanaal "1": dat is geen naam.
        if n.chars().all(|c| c.is_ascii_digit()) {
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
}
