//! VST3-plug-ins in het hostproces, met de kale bindings van de `vst3`-crate
//! (MIT/Apache; de VST3 SDK zelf is MIT sinds 3.8). Wat hier zelf geschreven
//! is: een module laden (bundleEntry/InitDll/ModuleEntry), de fabriek lezen,
//! component en controller maken en verbinden, de toestand van beide in één
//! blok, parameterwijzigingen uit het venster naar de audiothread (via
//! `performEdit`, zoals de SDK dat wil), en het venster (`IPlugView`).
//!
//! Een VST3 heeft vaak een los "component" (geluid) en "controller" (knoppen
//! en venster). Draai je aan een knop in het venster, dan meldt de controller
//! dat aan de host (`performEdit`) en moet de host die waarde bij de volgende
//! `process` aan het component geven (`inputParameterChanges`).

use std::cell::{Cell, RefCell, UnsafeCell};
use std::ffi::{c_char, c_void};
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use vst3::Steinberg::Vst::*;
use vst3::Steinberg::Vst::BusDirections_::{kInput, kOutput};
use vst3::Steinberg::Vst::ControllerNumbers_::{kAfterTouch, kCtrlProgramChange, kPitchBend};
use vst3::Steinberg::Vst::MediaTypes_::kAudio;
use vst3::Steinberg::Vst::NoteExpressionTypeIDs_::{kBrightnessTypeID, kExpressionTypeID, kTuningTypeID};
use vst3::Steinberg::Vst::ProcessModes_::kRealtime;
use vst3::Steinberg::Vst::RestartFlags_::kLatencyChanged;
use vst3::Steinberg::Vst::SymbolicSampleSizes_::kSample32;
use vst3::Steinberg::*;
use vst3::Steinberg::Linux::{IEventHandlerTrait, ITimerHandlerTrait};
use vst3::{Class, ComPtr, ComWrapper, Interface};

use crate::proto::PluginInfo;
use crate::proto::{ParamInfo, GESTURE_BEGIN, GESTURE_END, GESTURE_MOVE};
use crate::shm::{Shm, Touched, MAX_FRAMES};

// ------------------------------------------------------------ module

type GetFactory = unsafe extern "system" fn() -> *mut IPluginFactory;

pub struct Module {
    factory: Option<ComPtr<IPluginFactory>>,
    lib: Option<libloading::Library>,
    #[cfg(target_os = "macos")]
    bundle: *const c_void,
}

#[cfg(target_os = "macos")]
mod cf {
    use std::ffi::c_void;
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        pub fn CFURLCreateFromFileSystemRepresentation(a: *const c_void, buf: *const u8, len: isize, dir: u8) -> *const c_void;
        pub fn CFBundleCreate(a: *const c_void, url: *const c_void) -> *const c_void;
        pub fn CFRelease(x: *const c_void);
    }
}

/// Het bestand met de code in een .vst3 (een bundel op de Mac en meestal ook elders).
fn binary_of(path: &Path) -> Option<PathBuf> {
    if path.is_file() {
        return Some(path.to_path_buf());
    }
    let stem = path.file_stem()?.to_owned();
    #[cfg(target_os = "macos")]
    let p = path.join("Contents/MacOS").join(&stem);
    #[cfg(target_os = "windows")]
    let p = path.join("Contents/x86_64-win").join(path.file_name()?);
    #[cfg(all(unix, not(target_os = "macos")))]
    let p = path.join("Contents/x86_64-linux").join(format!("{}.so", stem.to_string_lossy()));
    let _ = &stem;
    p.exists().then_some(p)
}

impl Module {
    pub fn load(path: &Path) -> Result<Module, String> {
        let bin = binary_of(path).ok_or("no code in this VST3")?;
        let lib = unsafe { libloading::Library::new(&bin) }.map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        let bundle = unsafe {
            let bytes = path.to_string_lossy().into_owned();
            let url = cf::CFURLCreateFromFileSystemRepresentation(ptr::null(), bytes.as_ptr(), bytes.len() as isize, 1);
            let b = cf::CFBundleCreate(ptr::null(), url);
            cf::CFRelease(url);
            if let Ok(entry) = lib.get::<unsafe extern "C" fn(*const c_void) -> bool>(b"bundleEntry") {
                if !entry(b) {
                    return Err("bundleEntry weigerde".into());
                }
            }
            b
        };
        #[cfg(target_os = "windows")]
        unsafe {
            if let Ok(init) = lib.get::<unsafe extern "system" fn() -> bool>(b"InitDll") {
                init();
            }
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        unsafe {
            if let Ok(entry) = lib.get::<unsafe extern "C" fn(*mut c_void) -> bool>(b"ModuleEntry") {
                entry(ptr::null_mut());
            }
        }
        let get: libloading::Symbol<GetFactory> = unsafe { lib.get(b"GetPluginFactory") }.map_err(|e| e.to_string())?;
        let raw = unsafe { get() };
        let factory = unsafe { ComPtr::from_raw(raw) }.ok_or("no factory")?;
        Ok(Module {
            factory: Some(factory),
            lib: Some(lib),
            #[cfg(target_os = "macos")]
            bundle,
        })
    }
}

impl Module {
    fn factory(&self) -> Result<&ComPtr<IPluginFactory>, String> {
        self.factory.as_ref().ok_or_else(|| "geen fabriek".to_string())
    }
}

impl Drop for Module {
    fn drop(&mut self) {
        // De fabriek eerst los, dan de module afsluiten.
        drop(self.factory.take());
        if let Some(lib) = self.lib.take() {
            unsafe {
                #[cfg(target_os = "macos")]
                {
                    if let Ok(exit) = lib.get::<unsafe extern "C" fn() -> bool>(b"bundleExit") {
                        exit();
                    }
                    if !self.bundle.is_null() {
                        cf::CFRelease(self.bundle);
                    }
                }
                #[cfg(target_os = "windows")]
                if let Ok(exit) = lib.get::<unsafe extern "system" fn() -> bool>(b"ExitDll") {
                    exit();
                }
                #[cfg(all(unix, not(target_os = "macos")))]
                if let Ok(exit) = lib.get::<unsafe extern "C" fn() -> bool>(b"ModuleExit") {
                    exit();
                }
            }
            // De bibliotheek zelf blijft geladen: sommige plug-ins houden draden aan.
            std::mem::forget(lib);
        }
    }
}

fn cstr(b: &[c_char]) -> String {
    let bytes: Vec<u8> = b.iter().take_while(|c| **c != 0).map(|c| *c as u8).collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

fn iid(g: [u8; 16]) -> TUID {
    g.map(|b| b as c_char)
}

fn hex(cid: &TUID) -> String {
    cid.iter().map(|b| format!("{:02X}", *b as u8)).collect()
}

fn unhex(s: &str) -> Option<TUID> {
    if s.len() != 32 {
        return None;
    }
    let mut out: TUID = [0; 16];
    for (i, o) in out.iter_mut().enumerate() {
        *o = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()? as c_char;
    }
    Some(out)
}

const AUDIO_EFFECT_CLASS: &str = "Audio Module Class";

/// De effecten (en instrumenten) in een .vst3.
pub fn describe(path: &Path) -> Result<Vec<PluginInfo>, String> {
    let m = Module::load(path)?;
    let f = m.factory()?;
    let mut finfo: PFactoryInfo = unsafe { std::mem::zeroed() };
    unsafe { f.getFactoryInfo(&mut finfo) };
    let factory_vendor = cstr(&finfo.vendor);
    let f2 = f.cast::<IPluginFactory2>();
    let n = unsafe { f.countClasses() };
    let ara = has_ara(f);
    let mut out = vec![];
    for i in 0..n {
        let mut ci: PClassInfo = unsafe { std::mem::zeroed() };
        if unsafe { f.getClassInfo(i, &mut ci) } != kResultOk {
            continue;
        }
        if cstr(&ci.category) != AUDIO_EFFECT_CLASS {
            continue;
        }
        let (mut vendor, mut version, mut subs) = (factory_vendor.clone(), String::new(), String::new());
        if let Some(f2) = &f2 {
            let mut c2: PClassInfo2 = unsafe { std::mem::zeroed() };
            if unsafe { f2.getClassInfo2(i, &mut c2) } == kResultOk {
                if !cstr(&c2.vendor).is_empty() {
                    vendor = cstr(&c2.vendor);
                }
                version = cstr(&c2.version);
                subs = cstr(&c2.subCategories);
            }
        }
        // VST3-categorieën ("Fx|Reverb", "Instrument|Synth") naar die van CLAP.
        let mut features: Vec<String> = subs.split('|').filter(|s| !s.is_empty()).map(|s| s.to_lowercase()).collect();
        if !features.iter().any(|s| s == "instrument") {
            features.push("audio-effect".into());
        }
        // ARA (docs/ara.md): de module heeft een ARA-fabriek.
        if ara && !features.iter().any(|s| s == "instrument") {
            features.push("ara:supported".into());
        }
        out.push(PluginInfo { format: "vst3".into(), path: path.to_string_lossy().into_owned(), id: hex(&ci.cid), name: cstr(&ci.name), vendor, version, features });
    }
    Ok(out)
}

/// De standaardmappen voor VST3 op dit systeem.
pub fn dirs() -> Vec<PathBuf> {
    let mut out = vec![];
    let home = std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    {
        if let Some(h) = &home {
            out.push(h.join("Library/Audio/Plug-Ins/VST3"));
        }
        out.push(PathBuf::from("/Library/Audio/Plug-Ins/VST3"));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(c) = std::env::var_os("COMMONPROGRAMFILES") {
            out.push(PathBuf::from(c).join("VST3"));
        }
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            out.push(PathBuf::from(l).join("Programs").join("Common").join("VST3"));
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(h) = &home {
            out.push(h.join(".vst3"));
        }
        out.push(PathBuf::from("/usr/lib/vst3"));
        out.push(PathBuf::from("/usr/local/lib/vst3"));
    }
    let _ = home;
    out
}

// ------------------------------------------------------------ wat de host aanbiedt

/// De host voor de plug-in (naam, en het maken van berichten die we niet kennen).
struct HostApp;
impl Class for HostApp {
    type Interfaces = (IHostApplication,);
}
impl IHostApplicationTrait for HostApp {
    unsafe fn getName(&self, name: *mut String128) -> tresult {
        let n = &mut *name;
        for (i, c) in "OhMyDAW".encode_utf16().chain(Some(0)).enumerate() {
            n[i] = c as TChar;
        }
        kResultOk
    }
    unsafe fn createInstance(&self, _cid: *mut TUID, _iid: *mut TUID, obj: *mut *mut c_void) -> tresult {
        *obj = ptr::null_mut();
        kResultFalse
    }
}

/// Wat de controller (het venster) meldt: knopwijzigingen en "begin opnieuw".
pub struct Handler {
    edits: Arc<Mutex<Vec<(ParamID, ParamValue)>>>,
    /// Voor automation (docs/automation-modes.md): begin, waarde en eind van een knop (GESTURE_*), de host stuurt ze door.
    gestures: Arc<Mutex<Vec<(ParamID, f64, u8)>>>,
    touched: Arc<Touched>,
    dirty: Arc<AtomicBool>,
    latency: Arc<AtomicBool>,
}
impl Class for Handler {
    type Interfaces = (IComponentHandler,);
}
impl IComponentHandlerTrait for Handler {
    unsafe fn beginEdit(&self, id: ParamID) -> tresult {
        self.touched.set(id, true);
        if let Ok(mut g) = self.gestures.lock() {
            g.push((id, f64::NAN, GESTURE_BEGIN));
        }
        kResultOk
    }
    unsafe fn performEdit(&self, id: ParamID, value: ParamValue) -> tresult {
        if let Ok(mut e) = self.edits.lock() {
            e.push((id, value));
        }
        // Alleen tussen beginEdit en endEdit: anders is het geen hand aan de knop.
        if self.touched.has(id) {
            if let Ok(mut g) = self.gestures.lock() {
                g.push((id, value, GESTURE_MOVE));
            }
        }
        self.dirty.store(true, Ordering::Release);
        kResultOk
    }
    unsafe fn endEdit(&self, id: ParamID) -> tresult {
        self.touched.set(id, false);
        if let Ok(mut g) = self.gestures.lock() {
            g.push((id, f64::NAN, GESTURE_END));
        }
        self.dirty.store(true, Ordering::Release);
        kResultOk
    }
    unsafe fn restartComponent(&self, flags: int32) -> tresult {
        if flags & (kLatencyChanged as int32) != 0 {
            self.latency.store(true, Ordering::Release);
        }
        self.dirty.store(true, Ordering::Release);
        kResultOk
    }
}

/// Een blok bytes als stroom (voor de toestand).
struct Stream {
    data: RefCell<Vec<u8>>,
    pos: Cell<usize>,
}
impl Class for Stream {
    type Interfaces = (IBStream,);
}
impl IBStreamTrait for Stream {
    unsafe fn read(&self, buffer: *mut c_void, n: int32, read: *mut int32) -> tresult {
        let d = self.data.borrow();
        let p = self.pos.get().min(d.len());
        let k = (n.max(0) as usize).min(d.len() - p);
        ptr::copy_nonoverlapping(d.as_ptr().add(p), buffer as *mut u8, k);
        self.pos.set(p + k);
        if !read.is_null() {
            *read = k as int32;
        }
        kResultOk
    }
    unsafe fn write(&self, buffer: *mut c_void, n: int32, written: *mut int32) -> tresult {
        let mut d = self.data.borrow_mut();
        let p = self.pos.get();
        let n = n.max(0) as usize;
        if d.len() < p + n {
            d.resize(p + n, 0);
        }
        ptr::copy_nonoverlapping(buffer as *const u8, d.as_mut_ptr().add(p), n);
        self.pos.set(p + n);
        if !written.is_null() {
            *written = n as int32;
        }
        kResultOk
    }
    unsafe fn seek(&self, pos: int64, mode: int32, result: *mut int64) -> tresult {
        let len = self.data.borrow().len() as i64;
        let base = match mode {
            1 => self.pos.get() as i64,
            2 => len,
            _ => 0,
        };
        let p = (base + pos).clamp(0, len) as usize;
        self.pos.set(p);
        if !result.is_null() {
            *result = p as int64;
        }
        kResultOk
    }
    unsafe fn tell(&self, pos: *mut int64) -> tresult {
        if !pos.is_null() {
            *pos = self.pos.get() as int64;
        }
        kResultOk
    }
}

fn stream(bytes: Vec<u8>) -> ComWrapper<Stream> {
    ComWrapper::new(Stream { data: RefCell::new(bytes), pos: Cell::new(0) })
}

/// Eén parameter met één waarde op het begin van het blok.
struct Queue {
    id: Cell<ParamID>,
    value: Cell<ParamValue>,
    points: Cell<i32>,
}
impl Class for Queue {
    type Interfaces = (IParamValueQueue,);
}
impl IParamValueQueueTrait for Queue {
    unsafe fn getParameterId(&self) -> ParamID {
        self.id.get()
    }
    unsafe fn getPointCount(&self) -> int32 {
        self.points.get()
    }
    unsafe fn getPoint(&self, index: int32, offset: *mut int32, value: *mut ParamValue) -> tresult {
        if index != 0 || self.points.get() == 0 {
            return kResultFalse;
        }
        *offset = 0;
        *value = self.value.get();
        kResultOk
    }
    unsafe fn addPoint(&self, _offset: int32, value: ParamValue, index: *mut int32) -> tresult {
        self.value.set(value);
        self.points.set(1);
        if !index.is_null() {
            *index = 0;
        }
        kResultOk
    }
}

const MAX_CHANGES: usize = 128;

/// De parameterwijzigingen van één blok (vooraf gemaakt, niets alloceren bij het rekenen).
/// De noten van één buffer voor een VST3-instrument (vooraf gemaakt, geen allocatie bij rekenen).
struct Events {
    list: UnsafeCell<Vec<Event>>,
    count: Cell<usize>,
}
impl Class for Events {
    type Interfaces = (IEventList,);
}
impl Events {
    fn new() -> Events {
        // SAFETY: Event is een C-struct; nul is een geldige waarde.
        Events { list: UnsafeCell::new((0..crate::shm::MAX_EVENTS).map(|_| unsafe { std::mem::zeroed() }).collect()), count: Cell::new(0) }
    }
    fn push(&self, e: Event) {
        let n = self.count.get();
        // SAFETY: alleen de audiothread van deze plug-in komt erbij, en de plug-in leest alleen tijdens process.
        let list = unsafe { &mut *self.list.get() };
        if n < list.len() {
            list[n] = e;
            self.count.set(n + 1);
        }
    }
}
impl IEventListTrait for Events {
    unsafe fn getEventCount(&self) -> int32 {
        self.count.get() as int32
    }
    unsafe fn getEvent(&self, index: int32, e: *mut Event) -> tresult {
        let list = &*self.list.get();
        if index < 0 || index as usize >= self.count.get() || e.is_null() {
            return kInvalidArgument;
        }
        *e = list[index as usize];
        kResultOk
    }
    unsafe fn addEvent(&self, _e: *mut Event) -> tresult {
        kResultFalse
    }
}

struct Changes {
    queues: Vec<ComWrapper<Queue>>,
    count: Cell<usize>,
}
impl Class for Changes {
    type Interfaces = (IParameterChanges,);
}
impl Changes {
    fn new() -> Changes {
        Changes { queues: (0..MAX_CHANGES).map(|_| ComWrapper::new(Queue { id: Cell::new(0), value: Cell::new(0.0), points: Cell::new(0) })).collect(), count: Cell::new(0) }
    }
    fn set(&self, id: ParamID, value: ParamValue) {
        let n = self.count.get();
        if let Some(q) = (0..n).map(|i| &self.queues[i]).find(|q| q.id.get() == id) {
            q.value.set(value);
            return;
        }
        if n < MAX_CHANGES {
            let q = &self.queues[n];
            q.id.set(id);
            q.value.set(value);
            q.points.set(1);
            self.count.set(n + 1);
        }
    }
}
impl IParameterChangesTrait for Changes {
    unsafe fn getParameterCount(&self) -> int32 {
        self.count.get() as int32
    }
    unsafe fn getParameterData(&self, index: int32) -> *mut IParamValueQueue {
        match self.queues.get(index as usize) {
            Some(q) if (index as usize) < self.count.get() => q.as_com_ref::<IParamValueQueue>().map(|r| r.as_ptr()).unwrap_or(ptr::null_mut()),
            _ => ptr::null_mut(),
        }
    }
    unsafe fn addParameterData(&self, id: *const ParamID, index: *mut int32) -> *mut IParamValueQueue {
        let n = self.count.get();
        if n >= MAX_CHANGES {
            return ptr::null_mut();
        }
        let q = &self.queues[n];
        q.id.set(*id);
        q.points.set(0);
        self.count.set(n + 1);
        if !index.is_null() {
            *index = n as int32;
        }
        q.as_com_ref::<IParamValueQueue>().map(|r| r.as_ptr()).unwrap_or(ptr::null_mut())
    }
}

/// De runloop die een VST3 op Linux bij het kader vraagt (`Linux::IRunLoop`): zijn
/// bestanden (meestal de X11-verbinding) en timers. Zonder dit tekent een
/// VST3-venster op Linux niets en reageert het niet. De host roept `tick` aan in
/// zijn eigen lus (elke paar ms); handlers worden daar op de hoofdthread geroepen,
/// zoals de SDK dat wil. Op andere systemen vraagt niemand erom en blijft hij leeg.
#[derive(Default)]
pub struct RunLoop {
    fds: Mutex<Vec<(ComPtr<Linux::IEventHandler>, i32)>>,
    timers: Mutex<Vec<(ComPtr<Linux::ITimerHandler>, u64, std::time::Instant)>>,
}

impl RunLoop {
    /// Bestanden die iets te lezen hebben en verlopen timers afhandelen. Geeft
    /// terug of er iets geregistreerd is (dan wil de host vaker kijken).
    pub fn tick(&self) -> bool {
        // Eerst een kopie: een handler mag zichzelf in zijn eigen aanroep afmelden.
        let fds: Vec<(ComPtr<Linux::IEventHandler>, i32)> = self.fds.lock().unwrap().clone();
        let ready = ready_fds(&fds.iter().map(|(_, fd)| *fd).collect::<Vec<_>>());
        for (h, fd) in &fds {
            if ready.contains(fd) && self.fds.lock().unwrap().iter().any(|(x, f)| x.as_ptr() == h.as_ptr() && f == fd) {
                unsafe { h.onFDIsSet(*fd) };
            }
        }
        let now = std::time::Instant::now();
        let due: Vec<ComPtr<Linux::ITimerHandler>> = {
            let mut t = self.timers.lock().unwrap();
            t.iter_mut()
                .filter(|(_, ms, last)| now.duration_since(*last).as_millis() as u64 >= *ms)
                .map(|(h, _, last)| {
                    *last = now;
                    h.clone()
                })
                .collect()
        };
        for h in due {
            if self.timers.lock().unwrap().iter().any(|(x, _, _)| x.as_ptr() == h.as_ptr()) {
                unsafe { h.onTimer() };
            }
        }
        !fds.is_empty() || !self.timers.lock().unwrap().is_empty()
    }

    /// Alles los (venster dicht): een plug-in die vergeet af te melden, krijgt geen
    /// aanroepen meer op een view die al weg is.
    pub fn clear(&self) {
        let fds = std::mem::take(&mut *self.fds.lock().unwrap());
        let timers = std::mem::take(&mut *self.timers.lock().unwrap());
        drop(fds);
        drop(timers);
    }

    pub fn counts(&self) -> (usize, usize) {
        (self.fds.lock().unwrap().len(), self.timers.lock().unwrap().len())
    }
}

/// Welke van deze bestanden iets te lezen hebben (of een fout), zonder te wachten.
#[cfg(unix)]
pub fn ready_fds(fds: &[i32]) -> Vec<i32> {
    if fds.is_empty() {
        return vec![];
    }
    let mut p: Vec<libc::pollfd> = fds.iter().map(|fd| libc::pollfd { fd: *fd, events: libc::POLLIN, revents: 0 }).collect();
    let n = unsafe { libc::poll(p.as_mut_ptr(), p.len() as libc::nfds_t, 0) };
    if n <= 0 {
        return vec![];
    }
    p.iter().filter(|x| x.revents != 0).map(|x| x.fd).collect()
}
#[cfg(not(unix))]
pub fn ready_fds(_fds: &[i32]) -> Vec<i32> {
    vec![]
}

/// Het kader rond het venster van de plug-in: hij vraagt hier een andere maat, en op
/// Linux zijn runloop.
pub struct Frame {
    pub resize: Arc<Mutex<Option<(i32, i32)>>>,
    pub run: Arc<RunLoop>,
}
impl Class for Frame {
    type Interfaces = (IPlugFrame, Linux::IRunLoop);
}
impl Linux::IRunLoopTrait for Frame {
    unsafe fn registerEventHandler(&self, handler: *mut Linux::IEventHandler, fd: Linux::FileDescriptor) -> tresult {
        let Some(h) = vst3::ComRef::from_raw(handler) else { return kInvalidArgument };
        self.run.fds.lock().unwrap().push((h.to_com_ptr(), fd));
        eprintln!("plughost: IRunLoop: fd {fd} aangemeld");
        kResultOk
    }
    unsafe fn unregisterEventHandler(&self, handler: *mut Linux::IEventHandler) -> tresult {
        // Buiten het slot loslaten: de laatste Release kan terugroepen.
        let gone: Vec<_> = {
            let mut f = self.run.fds.lock().unwrap();
            let (out, keep): (Vec<_>, Vec<_>) = std::mem::take(&mut *f).into_iter().partition(|(h, _)| h.as_ptr() == handler);
            *f = keep;
            out
        };
        drop(gone);
        kResultOk
    }
    unsafe fn registerTimer(&self, handler: *mut Linux::ITimerHandler, ms: Linux::TimerInterval) -> tresult {
        let Some(h) = vst3::ComRef::from_raw(handler) else { return kInvalidArgument };
        self.run.timers.lock().unwrap().push((h.to_com_ptr(), ms.max(1), std::time::Instant::now()));
        eprintln!("plughost: IRunLoop: timer van {ms} ms aangemeld");
        kResultOk
    }
    unsafe fn unregisterTimer(&self, handler: *mut Linux::ITimerHandler) -> tresult {
        let gone: Vec<_> = {
            let mut t = self.run.timers.lock().unwrap();
            let (out, keep): (Vec<_>, Vec<_>) = std::mem::take(&mut *t).into_iter().partition(|(h, _, _)| h.as_ptr() == handler);
            *t = keep;
            out
        };
        drop(gone);
        kResultOk
    }
}
impl IPlugFrameTrait for Frame {
    unsafe fn resizeView(&self, view: *mut IPlugView, size: *mut ViewRect) -> tresult {
        let r = &*size;
        *self.resize.lock().unwrap() = Some((r.right - r.left, r.bottom - r.top));
        if let Some(v) = ComPtr::<IPlugView>::from_raw(view) {
            v.onSize(size);
            std::mem::forget(v);
        }
        kResultOk
    }
}

// ------------------------------------------------------------ een geladen plug-in

pub struct Inst {
    _module: Arc<Module>,
    component: ComPtr<IComponent>,
    controller: Option<ComPtr<IEditController>>,
    connection: Option<(ComPtr<IConnectionPoint>, ComPtr<IConnectionPoint>)>,
    _host: ComWrapper<HostApp>,
    _handler: ComWrapper<Handler>,
    pub dirty: Arc<AtomicBool>,
    pub latency_changed: Arc<AtomicBool>,
    processor: ComPtr<IAudioProcessor>,
    pub view: Option<(ComPtr<IPlugView>, ComWrapper<Frame>)>,
    pub resize: Arc<Mutex<Option<(i32, i32)>>>,
    /// Knoppen in het venster (zie Handler) en waarden die de automation zette (voor de controller).
    gestures: Arc<Mutex<Vec<(ParamID, f64, u8)>>>,
    applied: Arc<Mutex<Vec<(ParamID, f64)>>>,
    /// Bestanden en timers van zijn venster (Linux).
    pub run: Arc<RunLoop>,
    /// ARA (docs/ara.md): het document en de binding. Staat achteraan: gaat pas weg na het component.
    pub ara: Option<crate::ara::Bound>,
}

/// Wat de audiothread van een VST3 heeft.
pub struct Proc {
    processor: ComPtr<IAudioProcessor>,
    pub in_ch: usize,
    pub out_ch: usize,
    /// Kanalen van de sidechain-bus (ingangsbus 1), 0 als er geen is.
    pub sc_ch: usize,
    edits: Arc<Mutex<Vec<(ParamID, ParamValue)>>>,
    input: ComWrapper<Changes>,
    output: ComWrapper<Changes>,
    context: UnsafeCell<ProcessContext>,
    sample_rate: f64,
    /// Een instrument: de noten van deze buffer, en welke toetsen nu klinken.
    events: ComWrapper<Events>,
    held: crate::shm::Held,
    /// Controllers van de piano roll (IMidiMapping, kanaal 0): per controllernummer (0..127, 128
    /// aftertouch, 129 pitch bend, 130 program change) de parameter en zijn aantal stappen.
    midi_map: Box<[Option<(ParamID, i32)>; 131]>,
    /// Automation: wat de gebruiker vasthoudt, en wat de automation zette (de hoofdthread geeft het aan de controller,
    /// zodat het venster meebeweegt). `last` onthoudt de laatste waarde per parameter, om alleen verschillen te melden.
    touched: Arc<Touched>,
    applied: Arc<Mutex<Vec<(ParamID, f64)>>>,
    last: [(ParamID, f32); 64],
}

// De processor mag volgens VST3 vanaf een andere thread rekenen dan waar hij gemaakt is.
unsafe impl Send for Proc {}

/// De parameters die een plug-in aan MIDI-controllers hangt (kanaal 0, bus 0), met het aantal
/// stappen van elk (voor program change). Eén keer bij het laden, op de hoofdthread.
fn midi_mapping(controller: Option<&ComPtr<IEditController>>) -> [Option<(ParamID, i32)>; 131] {
    let mut out = [None; 131];
    let Some(c) = controller else { return out };
    let Some(m) = c.cast::<IMidiMapping>() else { return out };
    let count = unsafe { c.getParameterCount() };
    for (num, slot) in out.iter_mut().enumerate() {
        let mut id: ParamID = 0;
        if unsafe { m.getMidiControllerAssignment(0, 0, num as CtrlNumber, &mut id) } != kResultOk {
            continue;
        }
        let mut steps = 0;
        for i in 0..count {
            // SAFETY: ParameterInfo is een C-struct; nul is een geldige waarde.
            let mut info: ParameterInfo = unsafe { std::mem::zeroed() };
            if unsafe { c.getParameterInfo(i, &mut info) } == kResultOk && info.id == id {
                steps = info.stepCount;
                break;
            }
        }
        *slot = Some((id, steps));
    }
    out
}

const MAGIC: &[u8; 4] = b"OMV3";

impl Inst {
    pub fn load(module: Arc<Module>, id: &str, sample_rate: u32, max_frames: u32, state: Option<&[u8]>, ara: Option<&crate::proto::AraLoad>) -> Result<(Inst, Proc, String), String> {
        let cid = unhex(id).ok_or("no VST3 id")?;
        let f = module.factory()?;
        let mut name = String::new();
        for i in 0..unsafe { f.countClasses() } {
            let mut ci: PClassInfo = unsafe { std::mem::zeroed() };
            if unsafe { f.getClassInfo(i, &mut ci) } == kResultOk && ci.cid == cid {
                name = cstr(&ci.name);
            }
        }
        let host = ComWrapper::new(HostApp);
        let host_ptr = host.as_com_ref::<FUnknown>().map(|r| r.as_ptr()).ok_or("host")?;
        let create = |c: &TUID, iid: &TUID| -> *mut c_void {
            let mut obj: *mut c_void = ptr::null_mut();
            unsafe { f.createInstance(c.as_ptr(), iid.as_ptr(), &mut obj) };
            obj
        };
        let component = unsafe { ComPtr::<IComponent>::from_raw(create(&cid, &iid(IComponent::IID)) as *mut IComponent) }.ok_or("the plug-in makes no component")?;
        if unsafe { component.initialize(host_ptr) } != kResultOk {
            return Err("the component doesn't start".into());
        }
        // ARA: binden direct na initialize, vóór de bussen en setActive (ARAVST3.h).
        let ara = match ara {
            Some(a) => {
                let factory = ara_factory(&module, &name).ok_or("this plug-in has no ARA")?;
                let comp = component.as_ptr() as *mut c_void;
                Some(unsafe { crate::ara::Bound::new(factory, a, |doc| bind_ara(comp, doc)) }?)
            }
            None => None,
        };
        let mut ctrl_cid: TUID = [0; 16];
        let controller = if unsafe { component.getControllerClassId(&mut ctrl_cid) } == kResultOk && ctrl_cid != [0; 16] && ctrl_cid != cid {
            let c = unsafe { ComPtr::<IEditController>::from_raw(create(&ctrl_cid, &iid(IEditController::IID)) as *mut IEditController) };
            if let Some(c) = &c {
                unsafe { c.initialize(host_ptr) };
            }
            c
        } else {
            component.cast::<IEditController>()
        };
        let edits = Arc::new(Mutex::new(vec![]));
        let dirty = Arc::new(AtomicBool::new(false));
        let latency_changed = Arc::new(AtomicBool::new(false));
        let gestures = Arc::new(Mutex::new(vec![]));
        let applied = Arc::new(Mutex::new(Vec::with_capacity(256)));
        let touched = Arc::new(Touched::default());
        let handler = ComWrapper::new(Handler { edits: edits.clone(), gestures: gestures.clone(), touched: touched.clone(), dirty: dirty.clone(), latency: latency_changed.clone() });
        let mut connection = None;
        if let Some(c) = &controller {
            if let Some(h) = handler.as_com_ref::<IComponentHandler>() {
                unsafe { c.setComponentHandler(h.as_ptr()) };
            }
            if let (Some(a), Some(b)) = (component.cast::<IConnectionPoint>(), c.cast::<IConnectionPoint>()) {
                if a.as_ptr() as usize != b.as_ptr() as usize {
                    unsafe {
                        a.connect(b.as_ptr());
                        b.connect(a.as_ptr());
                    }
                    connection = Some((a, b));
                }
            }
        }
        let processor = component.cast::<IAudioProcessor>().ok_or("no audio in this plug-in")?;
        // Bussen: de eerste in en uit aan, stereo waar het kan.
        let ins = unsafe { component.getBusCount(kAudio as MediaType, kInput as BusDirection) };
        let outs = unsafe { component.getBusCount(kAudio as MediaType, kOutput as BusDirection) };
        let stereo: SpeakerArrangement = 0x3;
        let mono: SpeakerArrangement = 1 << 19;
        // Bus 1 is de sidechain (een aux-bus): ook stereo als hij er is.
        let mut in_arr: Vec<SpeakerArrangement> = (0..ins).map(|i| if i <= 1 { stereo } else { 0 }).collect();
        let mut out_arr: Vec<SpeakerArrangement> = (0..outs).map(|i| if i == 0 { stereo } else { 0 }).collect();
        unsafe {
            if processor.setBusArrangements(in_arr.as_mut_ptr(), ins, out_arr.as_mut_ptr(), outs) != kResultTrue {
                // Wat de plug-in zelf wil.
                for i in 0..ins.min(2) {
                    processor.getBusArrangement(kInput as BusDirection, i, &mut in_arr[i as usize]);
                }
                if outs > 0 {
                    processor.getBusArrangement(kOutput as BusDirection, 0, &mut out_arr[0]);
                }
            }
            for i in 0..ins {
                component.activateBus(kAudio as MediaType, kInput as BusDirection, i, (i <= 1) as TBool);
            }
            for i in 0..outs {
                component.activateBus(kAudio as MediaType, kOutput as BusDirection, i, (i == 0) as TBool);
            }
            // Een instrument: de eerste event-ingang aan (daar komen de noten binnen).
            if component.getBusCount(MediaTypes_::kEvent as MediaType, kInput as BusDirection) > 0 {
                component.activateBus(MediaTypes_::kEvent as MediaType, kInput as BusDirection, 0, 1);
            }
        }
        let chans = |a: SpeakerArrangement| if a == mono { 1 } else { a.count_ones().clamp(1, 2) as usize };
        let in_ch = if ins > 0 { chans(in_arr[0]) } else { 0 };
        let sc_ch = if ins > 1 && in_arr[1] != 0 { chans(in_arr[1]) } else { 0 };
        let out_ch = if outs > 0 { chans(out_arr[0]) } else { 1 };
        let mut setup = ProcessSetup { processMode: kRealtime as int32, symbolicSampleSize: kSample32 as int32, maxSamplesPerBlock: max_frames.min(MAX_FRAMES as u32) as int32, sampleRate: sample_rate as f64 };
        unsafe { processor.setupProcessing(&mut setup) };
        let inst = Inst {
            _module: module.clone(),
            component,
            controller,
            connection,
            _host: host,
            _handler: handler,
            dirty,
            latency_changed,
            processor: processor.clone(),
            view: None,
            resize: Arc::new(Mutex::new(None)),
            gestures,
            applied: applied.clone(),
            run: Arc::new(RunLoop::default()),
            ara,
        };
        if let Some(s) = state {
            inst.set_state(s);
        } else if let Some(c) = &inst.controller {
            // De controller begint met de toestand van het component.
            let st = stream(vec![]);
            if let Some(p) = st.as_com_ref::<IBStream>() {
                unsafe {
                    inst.component.getState(p.as_ptr());
                    st.pos.set(0);
                    c.setComponentState(p.as_ptr());
                }
            }
        }
        unsafe {
            inst.component.setActive(1);
            processor.setProcessing(1);
        }
        let mut context: ProcessContext = unsafe { std::mem::zeroed() };
        context.sampleRate = sample_rate as f64;
        context.tempo = 120.0;
        context.timeSigNumerator = 4;
        context.timeSigDenominator = 4;
        let midi_map = Box::new(midi_mapping(inst.controller.as_ref()));
        let proc = Proc { processor, in_ch, out_ch, sc_ch, edits, input: ComWrapper::new(Changes::new()), output: ComWrapper::new(Changes::new()), events: ComWrapper::new(Events::new()), held: Default::default(), context: UnsafeCell::new(context), sample_rate: sample_rate as f64, midi_map, touched, applied, last: [(u32::MAX, f32::NAN); 64] };
        Ok((inst, proc, name))
    }

    pub fn latency(&self) -> u32 {
        unsafe { self.processor.getLatencySamples() }
    }

    /// De parameters die automation kunnen hebben (niet verborgen, niet alleen-lezen), genormaliseerd zoals VST3 ze al heeft.
    pub fn params(&self) -> Vec<ParamInfo> {
        use vst3::Steinberg::Vst::ParameterInfo_::ParameterFlags_::{kCanAutomate, kIsHidden, kIsReadOnly};
        let Some(c) = &self.controller else { return vec![] };
        let count = unsafe { c.getParameterCount() }.clamp(0, 4096);
        let mut out = vec![];
        for i in 0..count {
            // SAFETY: ParameterInfo is een C-struct; nul is een geldige waarde.
            let mut info: ParameterInfo = unsafe { std::mem::zeroed() };
            if unsafe { c.getParameterInfo(i, &mut info) } != kResultOk {
                continue;
            }
            let flags = info.flags;
            if flags & kCanAutomate as int32 == 0 || flags & (kIsHidden | kIsReadOnly) as int32 != 0 {
                continue;
            }
            let end = info.title.iter().position(|&c| c == 0).unwrap_or(info.title.len());
            let name = String::from_utf16_lossy(&info.title[..end].iter().map(|&c| c as u16).collect::<Vec<_>>()).trim().to_string();
            let value = unsafe { c.getParamNormalized(info.id) };
            out.push(ParamInfo { id: info.id, name, def: info.defaultNormalizedValue.clamp(0.0, 1.0), value: value.clamp(0.0, 1.0), steps: info.stepCount.max(0) as u32 });
        }
        out.sort_by_key(|p| p.id);
        out
    }

    /// Knoppen in het venster sinds de vorige keer (parameter, waarde 0 tot 1, GESTURE_*), en de controller bijwerken
    /// met wat de automation zette. Op de hoofdthread.
    pub fn take_gestures(&self) -> Vec<(ParamID, f64, u8)> {
        let mut out = self.gestures.lock().map(|mut g| std::mem::take(&mut *g)).unwrap_or_default();
        if let Some(c) = &self.controller {
            for g in &mut out {
                if !g.1.is_finite() {
                    g.1 = unsafe { c.getParamNormalized(g.0) };
                }
            }
            // Een nieuwe lijst met ruimte (de audiothread vraagt nooit geheugen), alleen als er iets in stond.
            let applied = self.applied.lock().map(|mut a| if a.is_empty() { vec![] } else { std::mem::replace(&mut *a, Vec::with_capacity(256)) }).unwrap_or_default();
            // Alleen de laatste waarde per parameter.
            let mut seen = std::collections::HashMap::new();
            for (id, v) in applied {
                seen.insert(id, v);
            }
            for (id, v) in seen {
                unsafe { c.setParamNormalized(id, v) };
            }
        }
        out
    }

    /// Toestand van component en controller in één blok.
    pub fn get_state(&self) -> Option<Vec<u8>> {
        let a = stream(vec![]);
        let pa = a.as_com_ref::<IBStream>()?;
        if unsafe { self.component.getState(pa.as_ptr()) } != kResultOk {
            return None;
        }
        let b = stream(vec![]);
        if let (Some(c), Some(pb)) = (&self.controller, b.as_com_ref::<IBStream>()) {
            unsafe { c.getState(pb.as_ptr()) };
        }
        let (a, b) = (a.data.borrow().clone(), b.data.borrow().clone());
        let mut out = MAGIC.to_vec();
        out.extend((a.len() as u32).to_le_bytes());
        out.extend(&a);
        out.extend((b.len() as u32).to_le_bytes());
        out.extend(&b);
        Some(out)
    }

    pub fn set_state(&self, bytes: &[u8]) -> bool {
        if bytes.len() < 8 || &bytes[..4] != MAGIC {
            return false;
        }
        let n = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        let Some(a) = bytes.get(8..8 + n) else { return false };
        let rest = &bytes[8 + n..];
        let b = if rest.len() >= 4 { rest.get(4..4 + u32::from_le_bytes(rest[..4].try_into().unwrap()) as usize).unwrap_or(&[]) } else { &[] };
        let sa = stream(a.to_vec());
        let Some(pa) = sa.as_com_ref::<IBStream>() else { return false };
        let ok = unsafe { self.component.setState(pa.as_ptr()) } == kResultOk;
        if let Some(c) = &self.controller {
            sa.pos.set(0);
            unsafe { c.setComponentState(pa.as_ptr()) };
            if !b.is_empty() {
                let sb = stream(b.to_vec());
                if let Some(pb) = sb.as_com_ref::<IBStream>() {
                    unsafe { c.setState(pb.as_ptr()) };
                }
            }
        }
        ok
    }

    /// Het venster van de plug-in maken en in `parent` hangen. Geeft de maat (breedte, hoogte).
    pub fn create_view(&mut self) -> Result<(ComPtr<IPlugView>, i32, i32, bool), String> {
        let c = self.controller.as_ref().ok_or("this plug-in has no window")?;
        let view = unsafe { ComPtr::from_raw(c.createView(b"editor\0".as_ptr() as FIDString)) }.ok_or("this plug-in has no window")?;
        #[cfg(target_os = "macos")]
        let kind = kPlatformTypeNSView;
        #[cfg(target_os = "windows")]
        let kind = kPlatformTypeHWND;
        #[cfg(all(unix, not(target_os = "macos")))]
        let kind = kPlatformTypeX11EmbedWindowID;
        if unsafe { view.isPlatformTypeSupported(kind) } != kResultTrue {
            return Err("no window for this system".into());
        }
        let mut r = ViewRect { left: 0, top: 0, right: 640, bottom: 480 };
        unsafe { view.getSize(&mut r) };
        let resizable = unsafe { view.canResize() } == kResultTrue;
        Ok((view, (r.right - r.left).max(1), (r.bottom - r.top).max(1), resizable))
    }

    /// # Safety
    /// `parent` is een geldig NSView/HWND/X11-venster dat blijft bestaan tot `close_view`.
    pub unsafe fn attach_view(&mut self, view: ComPtr<IPlugView>, parent: *mut c_void) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        let kind = kPlatformTypeNSView;
        #[cfg(target_os = "windows")]
        let kind = kPlatformTypeHWND;
        #[cfg(all(unix, not(target_os = "macos")))]
        let kind = kPlatformTypeX11EmbedWindowID;
        let frame = ComWrapper::new(Frame { resize: self.resize.clone(), run: self.run.clone() });
        if let Some(fp) = frame.as_com_ref::<IPlugFrame>() {
            view.setFrame(fp.as_ptr());
        }
        if view.attached(parent, kind) != kResultOk {
            view.setFrame(ptr::null_mut());
            self.run.clear();
            return Err("the window didn't open".into());
        }
        self.view = Some((view, frame));
        Ok(())
    }

    pub fn close_view(&mut self) {
        if let Some((v, _f)) = self.view.take() {
            unsafe {
                v.removed();
                v.setFrame(ptr::null_mut());
            }
        }
        self.run.clear();
    }

    /// Nieuwe maat van het venster (de gebruiker trok eraan).
    pub fn view_resized(&self, w: i32, h: i32) {
        if let Some((v, _)) = &self.view {
            let mut r = ViewRect { left: 0, top: 0, right: w, bottom: h };
            unsafe {
                // Past de maat niet, dan geeft de plug-in in `r` de dichtstbijzijnde die wel past.
                v.checkSizeConstraint(&mut r);
                v.onSize(&mut r);
            }
        }
    }
}

impl Drop for Inst {
    fn drop(&mut self) {
        // ARA: eerst de regions van de renderer af (het document gaat pas na het component weg).
        if let Some(a) = self.ara.as_mut() {
            a.detach();
        }
        self.close_view();
        unsafe {
            self.processor.setProcessing(0);
            self.component.setActive(0);
            if let Some((a, b)) = self.connection.take() {
                a.disconnect(b.as_ptr());
                b.disconnect(a.as_ptr());
            }
            if let Some(c) = self.controller.take() {
                if c.as_ptr() as usize != self.component.as_ptr() as usize {
                    c.terminate();
                }
            }
            self.component.terminate();
        }
    }
}

impl Inst {
    /// ARA: renderen aan of uit (setProcessing en setActive); regions wisselen mag alleen als het uit staat.
    pub fn set_rendering(&self, on: bool) {
        unsafe {
            if on {
                self.component.setActive(1);
                self.processor.setProcessing(1);
            } else {
                self.processor.setProcessing(0);
                self.component.setActive(0);
            }
        }
    }
}

// ARA in VST3 (ARAVST3.h): de fabriek is een eigen klasse in de module, de binding een interface op het component.
const ARA_MAIN_FACTORY_CLASS: &str = "ARA Main Factory Class";
const IMAIN_FACTORY: TUID = vst3::uid(0xDB2A1669, 0xFAFD42A5, 0xA82F864F, 0x7B6872EA);
const IPLUGIN_ENTRY2: TUID = vst3::uid(0xCD9A5913, 0xC9EB46D7, 0x96CA53AD, 0xD1DB89F5);
/// FUnknown plus één methode (IMainFactory::getFactory of IPlugInEntryPoint2::bindToDocumentControllerWithRoles).
#[repr(C)]
struct MainFactoryVtbl {
    query: unsafe extern "system" fn(*mut c_void, *const c_char, *mut *mut c_void) -> tresult,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    get_factory: unsafe extern "system" fn(*mut c_void) -> *const crate::ara::api::ARAFactory,
}
#[repr(C)]
struct Entry2Vtbl {
    query: unsafe extern "system" fn(*mut c_void, *const c_char, *mut *mut c_void) -> tresult,
    add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
    release: unsafe extern "system" fn(*mut c_void) -> u32,
    bind: unsafe extern "system" fn(*mut c_void, crate::ara::api::Ref, i32, i32) -> *const crate::ara::api::ARAPlugInExtensionInstance,
}

/// Heeft deze module een ARA-fabriek? (Voor de scan: geen instantie nodig.)
fn has_ara(f: &ComPtr<IPluginFactory>) -> bool {
    (0..unsafe { f.countClasses() }).any(|i| {
        let mut ci: PClassInfo = unsafe { std::mem::zeroed() };
        (unsafe { f.getClassInfo(i, &mut ci) }) == kResultOk && cstr(&ci.category) == ARA_MAIN_FACTORY_CLASS
    })
}

/// De ARA-fabriek van een module: die met de naam van de plug-in, anders de eerste.
pub fn ara_factory(m: &Module, name: &str) -> Option<*const crate::ara::api::ARAFactory> {
    let f = m.factory().ok()?;
    let mut first = None;
    for i in 0..unsafe { f.countClasses() } {
        let mut ci: PClassInfo = unsafe { std::mem::zeroed() };
        if unsafe { f.getClassInfo(i, &mut ci) } != kResultOk || cstr(&ci.category) != ARA_MAIN_FACTORY_CLASS {
            continue;
        }
        let mut obj: *mut c_void = ptr::null_mut();
        unsafe { f.createInstance(ci.cid.as_ptr(), IMAIN_FACTORY.as_ptr(), &mut obj) };
        if obj.is_null() {
            continue;
        }
        // SAFETY: een IMainFactory: FUnknown plus getFactory. De fabriek blijft geldig zolang de module geladen is.
        let vt = unsafe { &**(obj as *const *const MainFactoryVtbl) };
        let fac = unsafe { (vt.get_factory)(obj) };
        unsafe { (vt.release)(obj) };
        if fac.is_null() {
            continue;
        }
        let pname = unsafe { std::ffi::CStr::from_ptr((*fac).plugInName) }.to_string_lossy().into_owned();
        if pname == name {
            return Some(fac);
        }
        first.get_or_insert(fac);
    }
    first
}

/// Het component aan het document binden (IPlugInEntryPoint2); null als het dat niet kan.
fn bind_ara(component: *mut c_void, doc: &crate::ara::Document) -> *const crate::ara::api::ARAPlugInExtensionInstance {
    let mut obj: *mut c_void = ptr::null_mut();
    // SAFETY: elk VST3-object begint met de FUnknown-tabel.
    let unk = unsafe { &**(component as *const *const Entry2Vtbl) };
    if unsafe { (unk.query)(component, IPLUGIN_ENTRY2.as_ptr(), &mut obj) } != kResultOk || obj.is_null() {
        return ptr::null();
    }
    let vt = unsafe { &**(obj as *const *const Entry2Vtbl) };
    let ext = unsafe { (vt.bind)(obj, doc.controller(), crate::ara::api::ROLES_ALL, crate::ara::api::ROLES_ALL) };
    unsafe { (vt.release)(obj) };
    ext
}

impl Proc {
    pub fn reset(&mut self) {
        // VST3 kent geen reset: even uit en aan.
        unsafe {
            self.processor.setProcessing(0);
            self.processor.setProcessing(1);
        }
    }

    pub fn process(&mut self, shm: &Shm, slot: usize, frames: usize) {
        if shm.reset(slot).swap(0, Ordering::AcqRel) == 1 {
            self.reset();
        }
        let given = shm.in_channels(slot).load(Ordering::Acquire).clamp(1, 2) as usize;
        // Knoppen uit het venster naar het geluid.
        self.input.count.set(0);
        self.output.count.set(0);
        if let Ok(mut e) = self.edits.try_lock() {
            for (id, v) in e.drain(..) {
                self.input.set(id, v);
            }
        }
        // Automation (docs/automation-modes.md): de waarden bij het begin van de buffer, behalve wat de gebruiker vasthoudt.
        {
            let (input, touched, last, applied) = (&self.input, &self.touched, &mut self.last, &self.applied);
            shm.take_params(slot, |id, v| {
                if touched.has(id) {
                    return;
                }
                input.set(id, v as f64);
                let i = (id as usize) % last.len();
                if last[i] != (id, v) {
                    last[i] = (id, v);
                    if let Ok(mut a) = applied.try_lock() {
                        if a.len() < a.capacity() {
                            a.push((id, v as f64));
                        }
                    }
                }
            });
        }
        let (il, ir, ol, or) = unsafe { (shm.audio(slot, 0), shm.audio(slot, 1), shm.audio(slot, 2), shm.audio(slot, 3)) };
        if given == 1 && self.in_ch == 2 {
            ir[..frames].copy_from_slice(&il[..frames]);
        }
        let (kl, kr) = unsafe { (shm.audio(slot, 4), shm.audio(slot, 5)) };
        if self.sc_ch > 0 && shm.key_channels(slot).load(Ordering::Acquire) == 0 {
            // Zonder sleutel bij dit verzoek: stilte op de sidechain.
            kl[..frames].fill(0.0);
            kr[..frames].fill(0.0);
        }
        let mut in_ptrs = [il.as_mut_ptr(), ir.as_mut_ptr()];
        let mut key_ptrs = [kl.as_mut_ptr(), kr.as_mut_ptr()];
        let mut out_ptrs = [ol.as_mut_ptr(), or.as_mut_ptr()];
        // Bus 0 de ingang, bus 1 de sidechain (aaneengesloten, zoals ProcessData ze verwacht).
        let mut inputs = [
            AudioBusBuffers { numChannels: self.in_ch as int32, silenceFlags: 0, __field0: AudioBusBuffers__type0 { channelBuffers32: in_ptrs.as_mut_ptr() } },
            AudioBusBuffers { numChannels: self.sc_ch as int32, silenceFlags: 0, __field0: AudioBusBuffers__type0 { channelBuffers32: key_ptrs.as_mut_ptr() } },
        ];
        let mut outputs = AudioBusBuffers { numChannels: self.out_ch as int32, silenceFlags: 0, __field0: AudioBusBuffers__type0 { channelBuffers32: out_ptrs.as_mut_ptr() } };
        let ctx = self.context.get();
        unsafe { (*ctx).sampleRate = self.sample_rate };
        // Het transport van de motor (docs/ara.md stap 2): plek, tempo, maatsoort, speelt. Een ARA-renderer
        // (Melodyne op Windows) speelt zijn regions op projectTimeSamples.
        if let Some(t) = shm.transport() {
            use vst3::Steinberg::Vst::ProcessContext_::StatesAndFlags_::{kPlaying, kProjectTimeMusicValid, kTempoValid, kTimeSigValid};
            unsafe {
                (*ctx).projectTimeSamples = (t.seconds * self.sample_rate).round() as i64;
                (*ctx).projectTimeMusic = t.quarters;
                (*ctx).tempo = t.bpm;
                (*ctx).timeSigNumerator = t.num as i32;
                (*ctx).timeSigDenominator = t.den as i32;
                (*ctx).state = (kProjectTimeMusicValid | kTempoValid | kTimeSigValid | if t.playing { kPlaying } else { 0 }) as u32;
            }
        }
        // Een instrument: de noten van deze buffer.
        self.events.count.set(0);
        let evs = &self.events;
        let (map, input) = (&self.midi_map, &self.input);
        shm.events_for(slot, frames, &mut self.held, |e, ch| {
            // MPE (docs/pianoroll.md stap 7): een noot op een eigen kanaal krijgt dat kanaal als noteId, zodat
            // de controllers van dat kanaal note expression voor die ene noot worden.
            let note_id = if ch > 0 { ch as int32 } else { -1 };
            // SAFETY: Event is een C-struct; nul is een geldige waarde.
            let mut ev: Event = unsafe { std::mem::zeroed() };
            match e {
                crate::shm::NoteEvent::On { frame, key, vel } => {
                    ev.sampleOffset = frame as int32;
                    ev.r#type = Event_::EventTypes_::kNoteOnEvent as uint16;
                    ev.__field0.noteOn = NoteOnEvent { channel: ch as int16, pitch: key as int16, tuning: 0.0, velocity: vel as f32 / 127.0, length: 0, noteId: note_id };
                }
                crate::shm::NoteEvent::Off { frame, key, vel } => {
                    ev.sampleOffset = frame as int32;
                    ev.r#type = Event_::EventTypes_::kNoteOffEvent as uint16;
                    ev.__field0.noteOff = NoteOffEvent { channel: ch as int16, pitch: key as int16, velocity: vel as f32 / 127.0, noteId: note_id, tuning: 0.0 };
                }
                crate::shm::NoteEvent::AllOff { .. } => return,
                // VST3 kent geen MIDI-controllers als events: via IMidiMapping naar een parameter
                // (aan het begin van de buffer, zoals de knoppen uit het venster).
                // Per noot (MPE): pitch bend (MPE-bereik 48 halve tonen) wordt Tuning, aftertouch Expression,
                // CC 74 Brightness; de rest van een ledenkanaal (RPN) doet hier niets.
                // Aftertouch per toets: het VST3-event daarvoor (PolyPressureEvent), op het kanaal en de noteId van de noot.
                crate::shm::NoteEvent::Ctl { frame, kind: crate::shm::CTL_POLY, a, b } => {
                    ev.sampleOffset = frame as int32;
                    ev.r#type = Event_::EventTypes_::kPolyPressureEvent as uint16;
                    ev.__field0.polyPressure = PolyPressureEvent { channel: ch as int16, pitch: a as int16, pressure: b as f32 / 127.0, noteId: note_id };
                }
                crate::shm::NoteEvent::Ctl { frame, kind, a, b } if ch > 0 => {
                    let (type_id, value) = match kind {
                        crate::shm::CTL_BEND => (kTuningTypeID, 0.5 + (((b as u32) << 7 | a as u32) as f64 - 8192.0) / 8192.0 * 48.0 / 240.0),
                        crate::shm::CTL_PRESSURE => (kExpressionTypeID, a as f64 / 127.0),
                        crate::shm::CTL_CC if a == 74 => (kBrightnessTypeID, b as f64 / 127.0),
                        _ => return,
                    };
                    ev.sampleOffset = frame as int32;
                    ev.r#type = Event_::EventTypes_::kNoteExpressionValueEvent as uint16;
                    ev.__field0.noteExpressionValue = NoteExpressionValueEvent { typeId: type_id as NoteExpressionTypeID, noteId: note_id, value: value.clamp(0.0, 1.0) };
                }
                crate::shm::NoteEvent::Ctl { kind, a, b, .. } => {
                    let (num, v) = match kind {
                        crate::shm::CTL_CC => (a as usize, b as f64 / 127.0),
                        crate::shm::CTL_BEND => (kPitchBend as usize, ((b as u32) << 7 | a as u32) as f64 / 16383.0),
                        crate::shm::CTL_PRESSURE => (kAfterTouch as usize, a as f64 / 127.0),
                        _ => (kCtrlProgramChange as usize, a as f64),
                    };
                    if let Some(Some((id, steps))) = map.get(num) {
                        let v = if num == kCtrlProgramChange as usize { if *steps > 0 { (v / *steps as f64).min(1.0) } else { 0.0 } } else { v };
                        input.set(*id, v);
                    }
                    return;
                }
            }
            evs.push(ev);
        });
        let in_events = if self.events.count.get() > 0 { self.events.as_com_ref::<IEventList>().map(|r| r.as_ptr()).unwrap_or(ptr::null_mut()) } else { ptr::null_mut() };
        let mut data = ProcessData {
            processMode: kRealtime as int32,
            symbolicSampleSize: kSample32 as int32,
            numSamples: frames as int32,
            numInputs: if self.in_ch == 0 { 0 } else if self.sc_ch > 0 { 2 } else { 1 },
            numOutputs: 1,
            inputs: if self.in_ch > 0 { inputs.as_mut_ptr() } else { ptr::null_mut() },
            outputs: &mut outputs,
            inputParameterChanges: self.input.as_com_ref::<IParameterChanges>().map(|r| r.as_ptr()).unwrap_or(ptr::null_mut()),
            outputParameterChanges: self.output.as_com_ref::<IParameterChanges>().map(|r| r.as_ptr()).unwrap_or(ptr::null_mut()),
            inputEvents: in_events,
            outputEvents: ptr::null_mut(),
            processContext: ctx,
        };
        let ok = unsafe { self.processor.process(&mut data) } == kResultOk;
        if ok {
            shm.out_channels(slot).store(self.out_ch.clamp(1, 2) as u32, Ordering::Release);
        } else {
            ol[..frames].copy_from_slice(&il[..frames]);
            or[..frames].copy_from_slice(&ir[..frames]);
            shm.out_channels(slot).store(given as u32, Ordering::Release);
        }
    }
}


#[cfg(all(test, unix))]
mod runloop_tests {
    use super::*;
    use std::sync::atomic::AtomicU32;
    use vst3::Steinberg::Linux::IRunLoopTrait;

    struct Fd(Arc<AtomicU32>, i32);
    impl Class for Fd {
        type Interfaces = (Linux::IEventHandler,);
    }
    impl Linux::IEventHandlerTrait for Fd {
        unsafe fn onFDIsSet(&self, fd: Linux::FileDescriptor) {
            assert_eq!(fd, self.1);
            // Leeslezen zodat hij niet meer klaarstaat.
            let mut b = [0u8; 16];
            libc::read(fd, b.as_mut_ptr() as *mut c_void, b.len());
            self.0.fetch_add(1, Ordering::Relaxed);
        }
    }
    struct Tick(Arc<AtomicU32>);
    impl Class for Tick {
        type Interfaces = (Linux::ITimerHandler,);
    }
    impl Linux::ITimerHandlerTrait for Tick {
        unsafe fn onTimer(&self) {
            self.0.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Zoals een plug-in het doet: het kader om `IRunLoop` vragen, een bestand en een timer
    /// aanmelden, en de host roept ze in zijn lus.
    #[test]
    fn runloop_roept_bestanden_en_timers() {
        let run = Arc::new(RunLoop::default());
        let frame = ComWrapper::new(Frame { resize: Arc::new(Mutex::new(None)), run: run.clone() });
        let pf = frame.as_com_ref::<IPlugFrame>().unwrap();
        let rl = pf.cast::<Linux::IRunLoop>().expect("kader geeft IRunLoop");
        let mut p = [0i32; 2];
        assert_eq!(unsafe { libc::pipe(p.as_mut_ptr()) }, 0);
        let hits = Arc::new(AtomicU32::new(0));
        let ticks = Arc::new(AtomicU32::new(0));
        let fd = ComWrapper::new(Fd(hits.clone(), p[0]));
        let tm = ComWrapper::new(Tick(ticks.clone()));
        let fdp = fd.as_com_ref::<Linux::IEventHandler>().unwrap().as_ptr();
        let tmp = tm.as_com_ref::<Linux::ITimerHandler>().unwrap().as_ptr();
        unsafe {
            assert_eq!(rl.registerEventHandler(fdp, p[0]), kResultOk);
            assert_eq!(rl.registerTimer(tmp, 5), kResultOk);
        }
        assert_eq!(run.counts(), (1, 1));
        // Niets te lezen: geen aanroep.
        run.tick();
        assert_eq!(hits.load(Ordering::Relaxed), 0);
        unsafe { libc::write(p[1], b"x".as_ptr() as *const c_void, 1) };
        run.tick();
        assert_eq!(hits.load(Ordering::Relaxed), 1);
        run.tick();
        assert_eq!(hits.load(Ordering::Relaxed), 1, "na lezen niet nog eens");
        std::thread::sleep(std::time::Duration::from_millis(12));
        run.tick();
        assert!(ticks.load(Ordering::Relaxed) >= 1);
        unsafe {
            assert_eq!(rl.unregisterEventHandler(fdp), kResultOk);
            assert_eq!(rl.unregisterTimer(tmp), kResultOk);
        }
        assert_eq!(run.counts(), (0, 0));
        // De host hield een verwijzing vast en liet die weer los: alleen de onze is er nog.
        drop(rl);
        unsafe {
            libc::close(p[0]);
            libc::close(p[1]);
        }
        // Vergeten af te melden: `clear` (venster dicht) laat alles los.
        unsafe { rl_register_again(&frame, fdp) };
        run.clear();
        assert_eq!(run.counts(), (0, 0));
    }

    unsafe fn rl_register_again(frame: &ComWrapper<Frame>, h: *mut Linux::IEventHandler) {
        let rl = frame.as_com_ref::<IPlugFrame>().unwrap().cast::<Linux::IRunLoop>().unwrap();
        rl.registerEventHandler(h, 99);
    }
}
