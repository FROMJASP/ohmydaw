//! Het hostproces: hier draaien de plug-ins van anderen, los van de app. Crasht
//! er een, dan gaat alleen dit proces neer; de motor merkt het en start het
//! opnieuw.
//!
//! - De hoofdthread leest opdrachten (JSON-regels op de standaardinvoer),
//!   laadt plug-ins, haalt hun toestand op en handelt hun verzoeken af.
//! - Een eigen audiothread wacht op een seintje van de motor, rekent het vak
//!   uit het verzoek door de plug-in en zet `done`.
//!
//! Starten: `<app> --plughost <gedeeld-geheugen> <seinnaam>`, scannen:
//! `<app> --plugscan <map>...` (elk bestand een regel, zodat een crash bij het
//! scannen aanwijst welk bestand het was).

use std::collections::HashMap;
use std::ffi::CString;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use clack_extensions::audio_ports::{AudioPortInfoBuffer, PluginAudioPorts};
use clack_extensions::latency::{HostLatency, HostLatencyImpl, PluginLatency};
use clack_extensions::log::{HostLog, HostLogImpl, LogSeverity};
use clack_extensions::gui::{GuiApiType, GuiConfiguration, GuiSize, HostGui, HostGuiImpl, PluginGui, Window as ClapWindow};
use clack_extensions::params::{HostParams, HostParamsImplMainThread, HostParamsImplShared, ParamClearFlags, ParamInfoBuffer, ParamInfoFlags, ParamRescanFlags, PluginParams};
use clack_extensions::state::{HostState, HostStateImpl, PluginState};
use clack_extensions::timer::{HostTimer, HostTimerImpl, PluginTimer, TimerId};
#[cfg(unix)]
use clack_extensions::posix_fd::{FdFlags, HostPosixFd, HostPosixFdImpl, PluginPosixFd};
use winit::application::ApplicationHandler;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use clack_host::prelude::*;

use crate::places::{self, Place};
use crate::proto::{b64, Command, ParamInfo, PluginInfo, Reply, GESTURE_BEGIN, GESTURE_END, GESTURE_MOVE};
use crate::shm::{unpack, Shm, Touched, BATCH, MAX_FRAMES, MAX_SLOTS};
use crate::signal::Signal;
use crate::vst3host;

// ------------------------------------------------------------ de host-kant van CLAP

#[derive(Default)]
struct Shared {
    callback: AtomicBool,
    dirty: AtomicBool,
    latency_changed: AtomicBool,
    state: OnceLock<Option<PluginState>>,
    latency: OnceLock<Option<PluginLatency>>,
    ports: OnceLock<Option<PluginAudioPorts>>,
    gui: OnceLock<Option<PluginGui>>,
    timer: OnceLock<Option<PluginTimer>>,
    params: OnceLock<Option<PluginParams>>,
    /// De plug-in vroeg om een flush van zijn parameters (een knop in zijn venster terwijl er niet gerekend wordt).
    flush: AtomicBool,
    /// Het venster van de plug-in wil een andere maat.
    resize: std::sync::Mutex<Option<GuiSize>>,
    /// Het zwevende venster van de plug-in ging dicht.
    gui_closed: AtomicBool,
    /// Timers van de plug-in: (id, periode in ms, laatste keer).
    timers: std::sync::Mutex<Vec<(u32, u32, std::time::Instant)>>,
    /// Bestanden die de plug-in in onze lus wil (posix-fd, op Linux meestal zijn
    /// X11-verbinding): (fd, CLAP-vlaggen). Zonder dit tekent een CLAP-venster op Linux niet.
    #[cfg_attr(not(unix), allow(dead_code))]
    fds: std::sync::Mutex<Vec<(i32, u32)>>,
    #[cfg(unix)]
    posix_fd: OnceLock<Option<PluginPosixFd>>,
}

impl<'a> SharedHandler<'a> for Shared {
    fn initializing(&self, instance: InitializingPluginHandle<'a>) {
        let _ = self.state.set(instance.get_extension());
        let _ = self.latency.set(instance.get_extension());
        let _ = self.ports.set(instance.get_extension());
        let _ = self.gui.set(instance.get_extension());
        let _ = self.timer.set(instance.get_extension());
        let _ = self.params.set(instance.get_extension());
        #[cfg(unix)]
        let _ = self.posix_fd.set(instance.get_extension());
    }
    fn request_restart(&self) {}
    fn request_process(&self) {}
    fn request_callback(&self) {
        self.callback.store(true, Ordering::Release);
    }
}

impl HostLogImpl for Shared {
    fn log(&self, _severity: LogSeverity, _message: &str) {}
}

struct Main<'a> {
    shared: &'a Shared,
}

impl<'a> MainThreadHandler<'a> for Main<'a> {}

impl HostStateImpl for Main<'_> {
    fn mark_dirty(&self) {
        self.shared.dirty.store(true, Ordering::Release);
    }
}

impl HostGuiImpl for Shared {
    fn resize_hints_changed(&self) {}
    fn request_resize(&self, new_size: GuiSize) -> Result<(), HostError> {
        *self.resize.lock().unwrap() = Some(new_size);
        Ok(())
    }
    fn request_show(&self) -> Result<(), HostError> {
        Ok(())
    }
    fn request_hide(&self) -> Result<(), HostError> {
        Ok(())
    }
    fn closed(&self, _was_destroyed: bool) {
        self.gui_closed.store(true, Ordering::Release);
    }
}

impl HostTimerImpl for Main<'_> {
    fn register_timer(&self, period_ms: u32) -> Result<TimerId, HostError> {
        let mut t = self.shared.timers.lock().unwrap();
        let id = t.iter().map(|x| x.0 + 1).max().unwrap_or(1);
        // Niet sneller dan 60 keer per seconde.
        t.push((id, period_ms.max(16), std::time::Instant::now()));
        Ok(TimerId(id))
    }
    fn unregister_timer(&self, timer_id: TimerId) -> Result<(), HostError> {
        self.shared.timers.lock().unwrap().retain(|x| x.0 != timer_id.0);
        Ok(())
    }
}

#[cfg(unix)]
impl HostPosixFdImpl for Main<'_> {
    fn register_fd(&self, fd: std::os::unix::io::RawFd, flags: FdFlags) -> Result<(), HostError> {
        let mut f = self.shared.fds.lock().unwrap();
        if f.iter().any(|x| x.0 == fd) {
            return Err(HostError::Message("fd staat er al"));
        }
        f.push((fd, flags.bits()));
        log(&format!("posix-fd: fd {fd} aangemeld ({:?})", flags));
        Ok(())
    }
    fn modify_fd(&self, fd: std::os::unix::io::RawFd, flags: FdFlags) -> Result<(), HostError> {
        let mut f = self.shared.fds.lock().unwrap();
        let x = f.iter_mut().find(|x| x.0 == fd).ok_or(HostError::Message("onbekende fd"))?;
        x.1 = flags.bits();
        Ok(())
    }
    fn unregister_fd(&self, fd: std::os::unix::io::RawFd) -> Result<(), HostError> {
        self.shared.fds.lock().unwrap().retain(|x| x.0 != fd);
        Ok(())
    }
}

/// Welke bestanden iets hebben (zonder te wachten): (fd, CLAP-vlaggen die gebeurden).
#[cfg(unix)]
fn poll_fds(fds: &[(i32, u32)]) -> Vec<(i32, u32)> {
    if fds.is_empty() {
        return vec![];
    }
    let read = FdFlags::READ.bits();
    let write = FdFlags::WRITE.bits();
    let mut p: Vec<libc::pollfd> = fds
        .iter()
        .map(|&(fd, fl)| libc::pollfd { fd, events: (if fl & read != 0 { libc::POLLIN } else { 0 }) | (if fl & write != 0 { libc::POLLOUT } else { 0 }), revents: 0 })
        .collect();
    if unsafe { libc::poll(p.as_mut_ptr(), p.len() as libc::nfds_t, 0) } <= 0 {
        return vec![];
    }
    p.iter()
        .filter(|x| x.revents != 0)
        .map(|x| {
            let mut f = 0;
            if x.revents & libc::POLLIN != 0 {
                f |= read;
            }
            if x.revents & libc::POLLOUT != 0 {
                f |= write;
            }
            if x.revents & (libc::POLLERR | libc::POLLHUP | libc::POLLNVAL) != 0 {
                f |= FdFlags::ERROR.bits();
            }
            (x.fd, f)
        })
        .collect()
}

impl HostParamsImplShared for Shared {
    fn request_flush(&self) {
        self.flush.store(true, Ordering::Release);
    }
}

impl HostParamsImplMainThread for Main<'_> {
    fn rescan(&self, _flags: ParamRescanFlags) {}
    fn clear(&self, _param_id: ClapId, _flags: ParamClearFlags) {}
}

impl HostLatencyImpl for Main<'_> {
    fn changed(&self) {
        self.shared.latency_changed.store(true, Ordering::Release);
    }
}

struct Omd;

impl HostHandlers for Omd {
    type Shared<'a> = Shared;
    type MainThread<'a> = Main<'a>;
    type AudioProcessor<'a> = ();

    fn declare_extensions(builder: &mut HostExtensions<Self>, _shared: &Self::Shared<'_>) {
        builder.register::<HostLog>().register::<HostState>().register::<HostLatency>().register::<HostGui>().register::<HostTimer>().register::<HostParams>();
        #[cfg(unix)]
        builder.register::<HostPosixFd>();
    }
}

/// Base64 lezen (ook voor ara::Bound).
pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    b64::decode(s)
}

fn host_info() -> HostInfo {
    HostInfo::new("OhMyDAW", "OhMyDAW", "https://ohmydaw.com", env!("CARGO_PKG_VERSION")).expect("host-info")
}

// ------------------------------------------------------------ één plug-in

/// Wat de audiothread van een plug-in heeft.
struct AudioUnit {
    proc: StartedPluginAudioProcessor<Omd>,
    in_ports: AudioPorts,
    out_ports: AudioPorts,
    in_ch: usize,
    out_ch: usize,
    /// Kanalen van de sidechain (ingangspoort 1), 0 als er geen is.
    sc_ch: usize,
    ev_in: EventBuffer,
    ev_out: EventBuffer,
    /// Stilte als ingang voor een plug-in zonder geluid in (een instrument).
    silence: Vec<f32>,
    /// Een instrument: welke toetsen nu klinken (voor "alles uit").
    held: crate::shm::Held,
    /// Automation (docs/automation-modes.md): per parameter (id, min, max, waarde nu 0 tot 1), op id gesorteerd.
    ranges: Vec<(u32, f64, f64, f64)>,
    /// Knoppen die de gebruiker nu in het venster vasthoudt (id + 1): daar gaat de automation niet overheen.
    held_params: Touched,
}

/// Wat de audiothread over knoppen in vensters meldt (vak, parameter, waarde 0 tot 1, GESTURE_*); de hoofdthread
/// stuurt het door naar de motor. Vaste ruimte: vol is vol (dan valt een melding weg, nooit wachten).
static TOUCH_TX: OnceLock<mpsc::SyncSender<(u32, u32, f64, u8)>> = OnceLock::new();

/// Een knop in een venster melden. Mag in de audiothread (nooit wachten).
pub fn tell_touch(slot: usize, id: u32, value: f64, phase: u8) {
    if let Some(tx) = TOUCH_TX.get() {
        let _ = tx.try_send((slot as u32, id, value.clamp(0.0, 1.0), phase));
    }
}

impl AudioUnit {
    fn range(&mut self, id: u32) -> Option<&mut (u32, f64, f64, f64)> {
        let i = self.ranges.binary_search_by_key(&id, |r| r.0).ok()?;
        self.ranges.get_mut(i)
    }

    /// Wat de plug-in in zijn uitgang zette: begin, waarde en eind van een knop in zijn venster.
    fn report(&mut self, slot: usize) {
        use clack_host::events::event_types::{ParamGestureBeginEvent, ParamGestureEndEvent, ParamValueEvent};
        let mut seen: [(u32, f64, u8); 32] = [(0, 0.0, 0); 32];
        let mut n = 0;
        for e in self.ev_out.iter() {
            let item = if let Some(g) = e.as_event::<ParamGestureBeginEvent>() {
                g.param_id().map(|id| (id.get(), None, GESTURE_BEGIN))
            } else if let Some(g) = e.as_event::<ParamGestureEndEvent>() {
                g.param_id().map(|id| (id.get(), None, GESTURE_END))
            } else if let Some(v) = e.as_event::<ParamValueEvent>() {
                v.param_id().map(|id| (id.get(), Some(v.value()), GESTURE_MOVE))
            } else {
                None
            };
            if let Some((id, plain, phase)) = item {
                if n < seen.len() {
                    seen[n] = (id, plain.unwrap_or(f64::NAN), phase);
                    n += 1;
                }
            }
        }
        for &(id, plain, phase) in &seen[..n] {
            let Some(r) = self.range(id) else { continue };
            if plain.is_finite() {
                r.3 = if r.2 > r.1 { ((plain - r.1) / (r.2 - r.1)).clamp(0.0, 1.0) } else { 0.0 };
            }
            let v = r.3;
            match phase {
                GESTURE_BEGIN => self.held_params.set(id, true),
                GESTURE_END => self.held_params.set(id, false),
                // Een waarde buiten een gebaar is geen hand aan de knop (vaak de plug-in die onze automation terugmeldt).
                _ if !self.held_params.has(id) => continue,
                _ => {}
            }
            tell_touch(slot, id, v, phase);
        }
    }

    /// De plug-in vroeg om een flush (een knop terwijl er niets gerekend wordt): hier, op de audiothread.
    fn flush(&mut self, slot: usize) {
        if !self.proc.access_shared_handler(|s| s.flush.swap(false, Ordering::AcqRel)) {
            return;
        }
        let Some(params) = self.proc.access_shared_handler(|s| s.params.get().copied().flatten()) else { return };
        self.ev_in.clear();
        self.ev_out.clear();
        params.flush_active(&mut self.proc.plugin_handle(), &InputEvents::from_buffer(&self.ev_in), &mut OutputEvents::from_buffer(&mut self.ev_out));
        self.report(slot);
    }

    fn process(&mut self, shm: &Shm, slot: usize, frames: usize) {
        if shm.reset(slot).swap(0, Ordering::AcqRel) == 1 {
            self.proc.reset();
        }
        // Wat de plug-in zou flushen komt nu uit process.
        self.proc.access_shared_handler(|s| s.flush.store(false, Ordering::Release));
        let given = shm.in_channels(slot).load(Ordering::Acquire).clamp(1, 2) as usize;
        // SAFETY: tijdens een verzoek is de host aan de beurt voor dit vak.
        let (il, ir, ol, or) = unsafe { (shm.audio(slot, 0), shm.audio(slot, 1), shm.audio(slot, 2), shm.audio(slot, 3)) };
        if given == 1 && self.in_ch == 2 {
            ir[..frames].copy_from_slice(&il[..frames]);
        }
        let ins: Vec<&mut [f32]> = match self.in_ch {
            0 => vec![],
            1 => vec![&mut il[..frames]],
            _ => vec![&mut il[..frames], &mut ir[..frames]],
        };
        let _ = &self.silence;
        // De sidechain op poort 1: de sleutel, of stilte als dit verzoek er geen heeft.
        let (kl, kr) = unsafe { (shm.audio(slot, 4), shm.audio(slot, 5)) };
        if self.sc_ch > 0 && shm.key_channels(slot).load(Ordering::Acquire) == 0 {
            kl[..frames].fill(0.0);
            kr[..frames].fill(0.0);
        }
        let keys: Vec<&mut [f32]> = match self.sc_ch {
            0 => vec![],
            1 => vec![&mut kl[..frames]],
            _ => vec![&mut kl[..frames], &mut kr[..frames]],
        };
        let ports = [ins, keys];
        let used = if self.sc_ch > 0 { 2 } else { 1 };
        let input = self.in_ports.with_input_buffers(ports.into_iter().take(used).map(|ch| AudioPortBuffer {
            latency: 0,
            channels: AudioPortBufferType::f32_input_only(ch.into_iter().map(InputChannel::variable)),
        }));
        let outs: Vec<&mut [f32]> = if self.out_ch >= 2 { vec![&mut ol[..frames], &mut or[..frames]] } else { vec![&mut ol[..frames]] };
        let mut output = self.out_ports.with_output_buffers([AudioPortBuffer { latency: 0, channels: AudioPortBufferType::f32_output_only(outs.into_iter()) }]);
        self.ev_in.clear();
        self.ev_out.clear();
        // Automation: de waarden bij het begin van de buffer, behalve wat de gebruiker nu vasthoudt.
        {
            use clack_host::events::event_types::ParamValueEvent;
            let (ranges, held, ev) = (&mut self.ranges, &self.held_params, &mut self.ev_in);
            shm.take_params(slot, |id, v| {
                if held.has(id) {
                    return;
                }
                let Ok(i) = ranges.binary_search_by_key(&id, |r| r.0) else { return };
                let r = &mut ranges[i];
                r.3 = v as f64;
                if let Some(cid) = ClapId::from_raw(id) {
                    ev.push(&ParamValueEvent::new(0, cid, Pckn::match_all(), r.1 + v as f64 * (r.2 - r.1)));
                }
            });
        }
        // Een instrument: de noten van deze buffer, op het monster (gesorteerd door de motor).
        let ev = &mut self.ev_in;
        shm.events_for(slot, frames, &mut self.held, |e, ch| {
            use clack_host::events::event_types::{MidiEvent, NoteOffEvent, NoteOnEvent};
            use clack_host::events::Match;
            match e {
                crate::shm::NoteEvent::On { frame, key, vel } => ev.push(&NoteOnEvent::new(frame, Pckn::new(0u16, ch as u16, key as u16, Match::All), vel as f64 / 127.0)),
                // Release velocity: 0 is niet gezet, dan de helft zoals MIDI 1.0 (64) het bedoelt.
                crate::shm::NoteEvent::Off { frame, key, vel } => {
                    ev.push(&NoteOffEvent::new(frame, Pckn::new(0u16, ch as u16, key as u16, Match::All), if vel == 0 { 0.5 } else { vel as f64 / 127.0 }))
                }
                crate::shm::NoteEvent::AllOff { .. } => {}
                // Controllers als MIDI 1.0 op de eerste note-poort, op hun kanaal (MPE: per noot).
                c @ crate::shm::NoteEvent::Ctl { frame, .. } => {
                    let (data, _) = c.midi(ch);
                    ev.push(&MidiEvent::new(frame, 0, data));
                }
            }
        });
        // Het transport van de motor (docs/ara.md stap 2): een ARA-renderer speelt op deze plek.
        let transport = shm.transport().map(|t| crate::ara::clap_transport(t.seconds, t.quarters, t.bpm, (t.num, t.den), t.playing));
        let ok = self
            .proc
            .process(&input, &mut output, &InputEvents::from_buffer(&self.ev_in), &mut OutputEvents::from_buffer(&mut self.ev_out), None, transport.as_ref())
            .is_ok();
        self.report(slot);
        if !ok {
            // Een plug-in die weigert: het geluid ongemoeid door.
            let (il, ir, ol, or) = unsafe { (shm.audio(slot, 0), shm.audio(slot, 1), shm.audio(slot, 2), shm.audio(slot, 3)) };
            ol[..frames].copy_from_slice(&il[..frames]);
            or[..frames].copy_from_slice(&ir[..frames]);
            shm.out_channels(slot).store(given as u32, Ordering::Release);
        } else {
            shm.out_channels(slot).store(self.out_ch.clamp(1, 2) as u32, Ordering::Release);
        }
    }
}

struct Inst {
    instance: PluginInstance<Omd>,
    /// De id van de plug-in (om de plek van zijn venster te onthouden).
    plugin_id: String,
    /// ARA (docs/ara.md): het document en de binding. Gaat na de instantie weg (zie Drop).
    ara: Option<crate::ara::Bound>,
    sample_rate: u32,
    max_frames: u32,
}

impl Drop for Inst {
    /// Eerst de regions van de renderer af; dan gaat de instantie weg, en daarna pas het document (de spec eist die
    /// volgorde: velden gaan weg in de volgorde waarin ze staan).
    fn drop(&mut self) {
        if let Some(a) = self.ara.as_mut() {
            a.detach();
        }
    }
}

/// Het hoofdkanaal in en uit (aantal kanalen), uit de audio-ports-uitbreiding.
fn main_ports(instance: &mut PluginInstance<Omd>) -> (usize, usize) {
    let ext = instance.access_shared_handler(|s| s.ports.get().copied().flatten());
    let Some(ext) = ext else { return (2, 2) };
    let mut h = instance.plugin_handle();
    let mut buf = AudioPortInfoBuffer::new();
    let mut ch = |input: bool| {
        if ext.count(&mut h, input) == 0 {
            return 0usize;
        }
        ext.get(&mut h, 0, input, &mut buf).map(|p| p.channel_count as usize).unwrap_or(2)
    };
    let i = ch(true);
    let o = ch(false);
    (i.min(2), o.clamp(1, 2))
}

/// De sidechain-ingang (poort 1 als die er is): aantal kanalen, 0 zonder.
fn side_port(instance: &mut PluginInstance<Omd>) -> usize {
    let Some(ext) = instance.access_shared_handler(|s| s.ports.get().copied().flatten()) else { return 0 };
    let mut h = instance.plugin_handle();
    if ext.count(&mut h, true) < 2 {
        return 0;
    }
    let mut buf = AudioPortInfoBuffer::new();
    ext.get(&mut h, 1, true, &mut buf).map(|p| (p.channel_count as usize).min(2)).unwrap_or(0)
}

/// De parameters van een CLAP die automation kunnen hebben: (info, min, max). Niet verborgen, niet alleen-lezen.
fn clap_params(instance: &mut PluginInstance<Omd>) -> Vec<(ParamInfo, f64, f64)> {
    let Some(ext) = instance.access_shared_handler(|s| s.params.get().copied().flatten()) else { return vec![] };
    let h = instance.plugin_handle();
    let mut buf = ParamInfoBuffer::new();
    let mut out = vec![];
    for i in 0..ext.count(&h).min(4096) {
        let Some(p) = ext.get_info(&h, i, &mut buf) else { continue };
        if p.flags.intersects(ParamInfoFlags::IS_HIDDEN | ParamInfoFlags::IS_READONLY) || !p.flags.contains(ParamInfoFlags::IS_AUTOMATABLE) {
            continue;
        }
        let (min, max) = (p.min_value, p.max_value);
        let norm = |x: f64| if max > min && x.is_finite() { ((x - min) / (max - min)).clamp(0.0, 1.0) } else { 0.0 };
        let id = p.id.get();
        let mut name = String::from_utf8_lossy(p.name).trim().to_string();
        let module = String::from_utf8_lossy(p.module).trim().to_string();
        if !module.is_empty() {
            name = format!("{module}/{name}");
        }
        let steps = if p.flags.contains(ParamInfoFlags::IS_STEPPED) && max > min { (max - min).round().min(1e6) as u32 } else { 0 };
        let def = norm(p.default_value);
        let value = ext.get_value(&h, p.id).map(norm).unwrap_or(def);
        out.push((ParamInfo { id, name, def, value, steps }, min, max));
    }
    out.sort_by_key(|(p, _, _)| p.id);
    out
}

fn latency_of(instance: &mut PluginInstance<Omd>) -> u32 {
    let ext = instance.access_shared_handler(|s| s.latency.get().copied().flatten());
    match ext {
        Some(l) => l.get(&mut instance.plugin_handle()),
        None => 0,
    }
}

fn save_state(instance: &mut PluginInstance<Omd>) -> Option<Vec<u8>> {
    let ext = instance.access_shared_handler(|s| s.state.get().copied().flatten())?;
    let mut out = vec![];
    ext.save(&mut instance.plugin_handle(), &mut out).ok()?;
    Some(out)
}

fn load_state(instance: &mut PluginInstance<Omd>, bytes: &[u8]) -> bool {
    let Some(ext) = instance.access_shared_handler(|s| s.state.get().copied().flatten()) else { return false };
    let mut r = bytes;
    ext.load(&mut instance.plugin_handle(), &mut r).is_ok()
}

// ------------------------------------------------------------ het proces

/// Naar de foutuitvoer, alleen met OHMYDAW_PLUGHOST_LOG (de motor laat die dan door).
fn log(m: &str) {
    eprintln!("plughost: {m}");
}

fn send(r: &Reply) {
    let mut out = std::io::stdout().lock();
    let _ = serde_json::to_writer(&mut out, r);
    let _ = out.write_all(b"\n");
    let _ = out.flush();
}

/// Wat de audiothread rekent: een CLAP of een VST3.
enum Unit {
    Clap(Box<AudioUnit>),
    Vst3(Box<vst3host::Proc>),
    #[cfg(target_os = "macos")]
    Au(Box<crate::auhost::Proc>),
}

impl Unit {
    fn process(&mut self, shm: &Shm, slot: usize, frames: usize) {
        match self {
            Unit::Clap(u) => u.process(shm, slot, frames),
            Unit::Vst3(u) => u.process(shm, slot, frames),
            #[cfg(target_os = "macos")]
            Unit::Au(u) => u.process(shm, slot, frames),
        }
    }
}

enum ToAudio {
    Put(usize, Unit),
    Take(usize),
}

/// Wat de hoofdthread binnenkrijgt: een opdracht van de motor, of: de motor is weg.
enum HostEvent {
    Cmd(Command),
    Gone,
}

/// Het eigen venster van een plug-in.
struct Editor {
    /// Ingebed in een venster van ons; bij een zwevend venster maakt de plug-in het zelf.
    window: Option<winit::window::Window>,
    /// CLAP: de gui-uitbreiding. VST3: None (het venster hangt aan `vsts`).
    gui: Option<PluginGui>,
}

struct Rack {
    slots: Vec<usize>,
    vertical: bool,
    expect: HashMap<usize, (i32, i32)>,
}

struct App {
    shm: Arc<Shm>,
    signal: Arc<Signal>,
    to_audio: mpsc::Sender<ToAudio>,
    back: mpsc::Receiver<(usize, Unit)>,
    entries: std::cell::RefCell<HashMap<String, PluginEntry>>,
    insts: HashMap<usize, Inst>,
    /// VST3-plug-ins per vak, en hun geladen modules.
    vsts: HashMap<usize, vst3host::Inst>,
    vst_ids: HashMap<usize, String>,
    modules: HashMap<String, Arc<vst3host::Module>>,
    /// Audio Units per vak (alleen op de Mac).
    #[cfg(target_os = "macos")]
    aus: HashMap<usize, crate::auhost::Inst>,
    editors: HashMap<usize, Editor>,
    /// Het gekoppelde rack: de vakken op volgorde, de richting, en de plekken die we zelf zetten
    /// (een `Moved` daarvan is geen sleep van de gebruiker).
    rack: Option<Rack>,
    /// Waar een venster van een plug-in (per id) het laatst stond en hoe groot het was,
    /// ook over herstarts heen (`places.rs`). `order`: laatst gebruikt achteraan.
    places: HashMap<String, Place>,
    order: Vec<String>,
    /// Er is iets veranderd dat nog op schijf moet (hooguit eens per seconde).
    places_dirty: Option<std::time::Instant>,
    /// Knoppen in vensters (zie `tell_touch`), door te sturen naar de motor.
    touches: mpsc::Receiver<(u32, u32, f64, u8)>,
    quit: bool,
}

/// Het icoon van de app voor een plug-in-venster. Op Windows staat het in het programma zelf (de host is de
/// app; tauri-build geeft het nummer 32512), in alle maten. De Mac kent geen icoon op een venster.
#[cfg(windows)]
fn window_icon(size: u32) -> Option<winit::window::Icon> {
    use winit::platform::windows::IconExtWindows;
    winit::window::Icon::from_resource(32512, Some(winit::dpi::PhysicalSize::new(size, size))).ok()
}
#[cfg(not(any(windows, target_os = "macos")))]
fn window_icon(_size: u32) -> Option<winit::window::Icon> {
    // 64 x 64 RGBA van src-tauri/icons/64x64.png (brand/make.py).
    winit::window::Icon::from_rgba(include_bytes!("../icon-64.rgba").to_vec(), 64, 64).ok()
}
#[cfg(target_os = "macos")]
fn window_icon(_size: u32) -> Option<winit::window::Icon> {
    None
}

/// Windows heeft voor de taakbalk een eigen, groter icoon.
fn with_taskbar_icon(attrs: winit::window::WindowAttributes) -> winit::window::WindowAttributes {
    #[cfg(windows)]
    let attrs = {
        use winit::platform::windows::WindowAttributesExtWindows;
        attrs.with_taskbar_icon(window_icon(32))
    };
    attrs
}

impl App {
    fn plugin_id(&self, slot: usize) -> Option<String> {
        self.insts.get(&slot).map(|i| i.plugin_id.clone()).or_else(|| self.vst_ids.get(&slot).cloned())
    }

    /// Plek en maat van het venster van `slot` onthouden (bewegen, slepen, sluiten).
    fn remember(&mut self, slot: usize) {
        let Some(pid) = self.plugin_id(slot) else { return };
        let Some(Some(w)) = self.editors.get(&slot).map(|e| &e.window) else { return };
        // Op de Mac zet `with_position` de plek van de inhoud, niet van de rand: met
        // `outer_position` schoof het venster na elke herstart een titelbalk omhoog.
        let pos = if cfg!(target_os = "macos") { w.inner_position() } else { w.outer_position() };
        let Ok(pos) = pos else { return };
        let size = w.inner_size().to_logical::<f64>(w.scale_factor());
        let p = Place { x: pos.x, y: pos.y, w: Some(size.width), h: Some(size.height) };
        if self.places.get(&pid) != Some(&p) {
            self.places.insert(pid.clone(), p);
            self.order.retain(|x| x != &pid);
            self.order.push(pid);
            self.places_dirty.get_or_insert_with(std::time::Instant::now);
        }
    }

    fn save_places(&mut self) {
        if self.places_dirty.take().is_some() {
            places::save(&self.places, &self.order);
        }
    }

    /// Eigenschappen van een nieuw venster: de bewaarde plek, als die nog op een scherm ligt.
    fn placed(&self, el: &ActiveEventLoop, pid: &str, attrs: winit::window::WindowAttributes) -> winit::window::WindowAttributes {
        let Some(p) = self.places.get(pid) else { return attrs };
        let screens: Vec<(i32, i32, u32, u32)> = el
            .available_monitors()
            .map(|m| {
                let (o, s) = (m.position(), m.size());
                (o.x, o.y, s.width, s.height)
            })
            .collect();
        // Geen schermen bekend (komt voor onder sommige X11-opstellingen): de plek gewoon proberen.
        if screens.is_empty() || places::on_screen(p, &screens) {
            attrs.with_position(winit::dpi::PhysicalPosition::new(p.x, p.y))
        } else {
            attrs
        }
    }

    /// De bewaarde maat terugzetten, als de plug-in van maat mag veranderen. Het venster
    /// meldt de nieuwe maat met `Resized`, en daar krijgt de plug-in hem.
    fn restore_size(&self, pid: &str, w: &winit::window::Window, resizable: bool) {
        if !resizable {
            return;
        }
        if let Some(Place { w: Some(width), h: Some(height), .. }) = self.places.get(pid) {
            let _ = w.request_inner_size(winit::dpi::LogicalSize::new(*width, *height));
        }
    }

    fn close_editor(&mut self, slot: usize, tell: bool) {
        self.remember(slot);
        self.save_places();
        let Some(ed) = self.editors.remove(&slot) else { return };
        if let Some(r) = &mut self.rack {
            if r.slots.contains(&slot) {
                r.slots.retain(|s| *s != slot);
                r.expect.remove(&slot);
                self.layout_rack(None);
            }
        }
        match (&ed.gui, self.insts.get_mut(&slot)) {
            (Some(gui), Some(inst)) => gui.destroy(&mut inst.instance.plugin_handle()),
            _ => {
                if let Some(v) = self.vsts.get_mut(&slot) {
                    v.close_view();
                }
                #[cfg(target_os = "macos")]
                if let Some(a) = self.aus.get_mut(&slot) {
                    a.close_view();
                }
            }
        }
        drop(ed.window);
        if tell {
            send(&Reply::EditorClosed { slot: slot as u32 });
        }
    }

    /// Het gekoppelde rack (docs/rack.md): elk vak openen, dan op volgorde schikken vanaf het eerste.
    fn open_rack(&mut self, el: &ActiveEventLoop, slots: &[u32], titles: &[String], vertical: bool) {
        if slots.is_empty() {
            self.rack = None;
            return;
        }
        let mut list = vec![];
        for (i, s) in slots.iter().enumerate() {
            let slot = *s as usize;
            let title = titles.get(i).map(String::as_str).unwrap_or("");
            match self.open_editor(el, slot, title) {
                Ok(()) => list.push(slot),
                Err(e) => log(&format!("rack: vak {slot} geen venster: {e}")),
            }
        }
        self.rack = Some(Rack { slots: list, vertical, expect: HashMap::new() });
        self.layout_rack(None);
        // Allemaal naar voren, het eerste bovenop.
        if let Some(r) = &self.rack {
            for s in r.slots.iter().rev() {
                if let Some(Some(w)) = self.editors.get(s).map(|e| &e.window) {
                    w.focus_window();
                }
            }
        }
    }

    /// De vensters van het rack met een eigen venster (zwevende CLAP-gui's schikken we niet), op volgorde.
    fn rack_windows(&self) -> Vec<(usize, &winit::window::Window)> {
        let Some(r) = &self.rack else { return vec![] };
        r.slots.iter().filter_map(|s| self.editors.get(s).and_then(|e| e.window.as_ref()).map(|w| (*s, w))).collect()
    }

    /// Opnieuw schikken. `moved`: het venster dat de gebruiker versleepte en waar het nu staat;
    /// zonder blijft het eerste venster staan.
    fn layout_rack(&mut self, moved: Option<(usize, (i32, i32))>) {
        let wins = self.rack_windows();
        let Some((_, first)) = wins.first() else { return };
        let vertical = self.rack.as_ref().is_some_and(|r| r.vertical);
        let sizes: Vec<(u32, u32)> = wins.iter().map(|(_, w)| { let s = w.outer_size(); (s.width, s.height) }).collect();
        let screen = first.current_monitor().map(|m| m.size());
        let limit = screen.map(|s| if vertical { s.height } else { s.width });
        let origin = match moved.and_then(|(slot, pos)| wins.iter().position(|(s, _)| *s == slot).map(|k| (k, pos))) {
            Some((k, pos)) => crate::rack::origin_from(&sizes, vertical, limit, k, pos),
            None => match first.outer_position() {
                Ok(p) => (p.x, p.y),
                Err(_) => return,
            },
        };
        let spots = crate::rack::place(&sizes, vertical, limit, origin);
        let mut expect = HashMap::new();
        for ((slot, w), (x, y)) in wins.iter().zip(spots) {
            let here = w.outer_position().map(|p| (p.x, p.y)).ok();
            if here.is_some_and(|h| crate::rack::is_expected((x, y), h)) {
                continue;
            }
            w.set_outer_position(winit::dpi::PhysicalPosition::new(x, y));
            expect.insert(*slot, (x, y));
        }
        if let Some(r) = &mut self.rack {
            r.expect.extend(expect);
        }
    }

    /// Een venster van het rack bewoog: was dat ons eigen schikken, dan niets; anders gaat de rest mee.
    fn rack_moved(&mut self, slot: usize, pos: (i32, i32)) {
        let Some(r) = &mut self.rack else { return };
        if !r.slots.contains(&slot) {
            return;
        }
        if let Some(want) = r.expect.get(&slot).copied() {
            if crate::rack::is_expected(want, pos) {
                r.expect.remove(&slot);
                return;
            }
        }
        r.expect.remove(&slot);
        self.layout_rack(Some((slot, pos)));
    }

    fn open_editor(&mut self, el: &ActiveEventLoop, slot: usize, title: &str) -> Result<(), String> {
        if let Some(ed) = self.editors.get(&slot) {
            if let Some(w) = &ed.window {
                w.focus_window();
            }
            return Ok(());
        }
        if self.vsts.contains_key(&slot) {
            return self.open_vst_editor(el, slot, title);
        }
        #[cfg(target_os = "macos")]
        if self.aus.contains_key(&slot) {
            return self.open_au_editor(el, slot, title);
        }
        let inst = self.insts.get_mut(&slot).ok_or("no plug-in in this slot")?;
        let gui = inst.instance.access_shared_handler(|s| s.gui.get().copied().flatten()).ok_or("this plug-in has no window of its own")?;
        let mut h = inst.instance.plugin_handle();
        let api = GuiApiType::default_for_current_platform().ok_or("no window type on this system")?;
        let embedded = gui.is_api_supported(&mut h, GuiConfiguration { api_type: api, is_floating: false });
        log(&format!("venster {slot}: ingebed {embedded}"));
        if !embedded {
            // Alleen zwevend: de plug-in maakt zijn eigen venster.
            if !gui.is_api_supported(&mut h, GuiConfiguration { api_type: api, is_floating: true }) {
                return Err("this plug-in has no window for this system".into());
            }
            gui.create(&mut h, GuiConfiguration { api_type: api, is_floating: true }).map_err(|e| format!("{e:?}"))?;
            if let Ok(t) = CString::new(title) {
                gui.suggest_title(&mut h, &t);
            }
            gui.show(&mut h).map_err(|e| format!("{e:?}"))?;
            self.editors.insert(slot, Editor { window: None, gui: Some(gui) });
            return Ok(());
        }
        gui.create(&mut h, GuiConfiguration { api_type: api, is_floating: false }).map_err(|e| format!("{e:?}"))?;
        let size = gui.get_size(&mut h).unwrap_or(GuiSize { width: 640, height: 480 });
        let resizable = gui.can_resize(&mut h);
        let inner: winit::dpi::Size = if api.uses_logical_size() {
            winit::dpi::LogicalSize::new(size.width, size.height).into()
        } else {
            winit::dpi::PhysicalSize::new(size.width, size.height).into()
        };
        let attrs = winit::window::Window::default_attributes()
            .with_title(title)
            .with_inner_size(inner)
            .with_resizable(resizable)
            .with_window_level(winit::window::WindowLevel::AlwaysOnTop)
            .with_window_icon(window_icon(16));
        let attrs = with_taskbar_icon(attrs);
        let pid = inst.plugin_id.clone();
        let attrs = self.placed(el, &pid, attrs);
        let window = el.create_window(attrs).map_err(|e| e.to_string())?;
        let inst = self.insts.get_mut(&slot).ok_or("no plug-in in this slot")?;
        let mut h = inst.instance.plugin_handle();
        log(&format!("venster {slot}: {}x{} {:?}", size.width, size.height, window.inner_size()));
        if !api.uses_logical_size() {
            let _ = gui.set_scale(&mut h, window.scale_factor());
        }
        let parent = ClapWindow::from_window(&window).ok_or("no window")?;
        // SAFETY: het venster leeft tot `destroy` (close_editor ruimt eerst de gui op).
        unsafe { gui.set_parent(&mut h, parent) }.map_err(|e| format!("{e:?}"))?;
        let _ = gui.show(&mut h);
        window.focus_window();
        self.restore_size(&pid, &window, resizable);
        self.editors.insert(slot, Editor { window: Some(window), gui: Some(gui) });
        Ok(())
    }

    /// Het venster van een Audio Unit: zijn Cocoa-view in een venster van ons.
    #[cfg(target_os = "macos")]
    fn open_au_editor(&mut self, el: &ActiveEventLoop, slot: usize, title: &str) -> Result<(), String> {
        let pid = self.vst_ids.get(&slot).cloned().unwrap_or_default();
        let attrs = winit::window::Window::default_attributes()
            .with_title(title)
            .with_inner_size(winit::dpi::LogicalSize::new(480u32, 320u32))
            .with_resizable(false)
            .with_window_level(winit::window::WindowLevel::AlwaysOnTop)
            .with_window_icon(window_icon(16));
        let attrs = with_taskbar_icon(attrs);
        let attrs = self.placed(el, &pid, attrs);
        let window = el.create_window(attrs).map_err(|e| e.to_string())?;
        let content = native_parent(&window).ok_or("no window")?;
        let a = self.aus.get_mut(&slot).ok_or("no plug-in in this slot")?;
        // SAFETY: content is de view van een open venster, en we zijn op de hoofdthread.
        let (w, h) = unsafe { a.open_view(content) }?;
        let _ = window.request_inner_size(winit::dpi::LogicalSize::new(w, h));
        window.focus_window();
        self.editors.insert(slot, Editor { window: Some(window), gui: None });
        Ok(())
    }

    /// Het venster van een VST3: een venster van ons met zijn `IPlugView` erin.
    fn open_vst_editor(&mut self, el: &ActiveEventLoop, slot: usize, title: &str) -> Result<(), String> {
        let pid = self.vst_ids.get(&slot).cloned().unwrap_or_default();
        let v = self.vsts.get_mut(&slot).ok_or("no plug-in in this slot")?;
        let (view, w, h, resizable) = v.create_view()?;
        // Op de Mac rekent een VST3 in punten, elders in pixels.
        let inner: winit::dpi::Size = if cfg!(target_os = "macos") {
            winit::dpi::LogicalSize::new(w as u32, h as u32).into()
        } else {
            winit::dpi::PhysicalSize::new(w as u32, h as u32).into()
        };
        let attrs = winit::window::Window::default_attributes()
            .with_title(title)
            .with_inner_size(inner)
            .with_resizable(resizable)
            .with_window_level(winit::window::WindowLevel::AlwaysOnTop)
            .with_window_icon(window_icon(16));
        let attrs = with_taskbar_icon(attrs);
        let attrs = self.placed(el, &pid, attrs);
        let window = el.create_window(attrs).map_err(|e| e.to_string())?;
        // Op Linux moet het X11-venster bestaan voor de plug-in er zijn eigen venster in hangt.
        #[cfg(all(unix, not(target_os = "macos")))]
        window.set_visible(true);
        let parent = native_parent(&window).ok_or("no window")?;
        let v = self.vsts.get_mut(&slot).ok_or("no plug-in in this slot")?;
        // SAFETY: het venster leeft tot close_editor (die eerst de view loskoppelt).
        unsafe { v.attach_view(view, parent) }?;
        window.focus_window();
        self.restore_size(&pid, &window, resizable);
        self.editors.insert(slot, Editor { window: Some(window), gui: None });
        Ok(())
    }

    /// Een processor die terugkwam na Unload: venster dicht, stoppen en uitzetten.
    fn retire(&mut self, slot: usize, u: Unit) {
        self.close_editor(slot, false);
        match u {
            Unit::Clap(u) => {
                if let Some(mut inst) = self.insts.remove(&slot) {
                    let stopped = u.proc.stop_processing();
                    inst.instance.deactivate(stopped);
                }
            }
            Unit::Vst3(p) => {
                drop(p);
                self.vsts.remove(&slot);
                self.vst_ids.remove(&slot);
            }
            #[cfg(target_os = "macos")]
            Unit::Au(p) => {
                drop(p);
                self.aus.remove(&slot);
                self.vst_ids.remove(&slot);
            }
        }
    }

    /// Het ARA-document van een vak (CLAP, VST3 of AU).
    fn ara_of(&mut self, slot: usize) -> Option<&mut crate::ara::Bound> {
        if let Some(i) = self.insts.get_mut(&slot) {
            return i.ara.as_mut();
        }
        if let Some(v) = self.vsts.get_mut(&slot) {
            return v.ara.as_mut();
        }
        #[cfg(target_os = "macos")]
        if let Some(a) = self.aus.get_mut(&slot) {
            return a.ara.as_mut();
        }
        None
    }

    /// ARA: een nieuw model. Regions wisselen mag alleen als de plug-in niet rendert, dus: het vak uit (de motor laat
    /// het geluid dan ongemoeid), de processor terug van de audiothread, uitzetten, bijwerken, weer aan.
    fn ara_update(&mut self, slot: usize, model: &crate::ara::Model) -> Result<(), String> {
        if self.ara_of(slot).is_none() {
            return Err("no ARA plug-in in this slot".into());
        }
        self.shm.ready(slot).store(0, Ordering::Release);
        let _ = self.to_audio.send(ToAudio::Take(slot));
        self.signal.post();
        let end = std::time::Instant::now() + Duration::from_secs(3);
        let unit = loop {
            match self.back.recv_timeout(Duration::from_millis(10)) {
                Ok((s, u)) if s == slot => break Some(u),
                Ok((s, u)) => self.retire(s, u),
                Err(_) if std::time::Instant::now() > end => break None,
                Err(_) => self.signal.post(),
            }
        };
        let res;
        let unit = match unit {
            Some(Unit::Clap(u)) => {
                let inst = self.insts.get_mut(&slot).unwrap();
                inst.instance.deactivate(u.proc.stop_processing());
                res = inst.ara.as_mut().unwrap().doc.update(model);
                let unit = start_unit(&mut inst.instance, inst.sample_rate, inst.max_frames)?;
                let latency = latency_of(&mut inst.instance);
                self.shm.latency(slot).store(latency, Ordering::Release);
                Unit::Clap(unit)
            }
            Some(Unit::Vst3(p)) => {
                let v = self.vsts.get_mut(&slot).unwrap();
                v.set_rendering(false);
                res = v.ara.as_mut().unwrap().doc.update(model);
                v.set_rendering(true);
                Unit::Vst3(p)
            }
            #[cfg(target_os = "macos")]
            Some(Unit::Au(p)) => {
                let a = self.aus.get_mut(&slot).unwrap();
                a.set_rendering(false);
                res = a.ara.as_mut().unwrap().doc.update(model);
                a.set_rendering(true);
                Unit::Au(p)
            }
            None => return Err("the plug-in did not stop".into()),
        };
        self.shm.ready(slot).store(1, Ordering::Release);
        let _ = self.to_audio.send(ToAudio::Put(slot, unit));
        self.signal.post();
        res
    }

    /// Wat elke 15 ms gebeurt: plug-ins hun verzoeken, timers, gewijzigde toestand.
    fn tick(&mut self) {
        self.shm.alive().fetch_add(1, Ordering::Relaxed);
        if self.shm.quit().load(Ordering::Acquire) == 1 {
            self.quit = true;
        }
        // Knoppen in vensters van plug-ins: naar de motor (automation).
        while let Ok((slot, id, value, phase)) = self.touches.try_recv() {
            send(&Reply::Param { slot, id, value, phase });
        }
        // VST3: knoppen uit de controller (en de controller bijwerken met wat de automation zette).
        for (slot, v) in &self.vsts {
            for (id, value, phase) in v.take_gestures() {
                send(&Reply::Param { slot: *slot as u32, id, value: value.clamp(0.0, 1.0), phase });
            }
        }
        #[cfg(target_os = "macos")]
        for (slot, a) in &self.aus {
            for (id, value, phase) in a.take_gestures() {
                send(&Reply::Param { slot: *slot as u32, id, value, phase });
            }
        }
        // CLAP: een plug-in wil flushen; de audiothread doet dat als hij wakker wordt.
        if self.insts.values().any(|i| i.instance.access_shared_handler(|s| s.flush.load(Ordering::Acquire))) {
            self.signal.post();
        }
        // Teruggekomen processors (na Unload): venster dicht, stoppen en uitzetten.
        while let Ok((slot, u)) = self.back.try_recv() {
            self.retire(slot, u);
        }
        // ARA: de plug-in meldde een bewerking (een noot verschoven): de motor haalt het archief op.
        let mut slots: Vec<usize> = self.insts.keys().chain(self.vsts.keys()).copied().collect();
        #[cfg(target_os = "macos")]
        slots.extend(self.aus.keys().copied());
        for slot in slots {
            if let Some(a) = self.ara_of(slot) {
                let (_, changed) = a.doc.counters();
                if changed != a.seen {
                    a.seen = changed;
                    send(&Reply::Dirty { slot: slot as u32 });
                }
            }
        }
        // VST3: bestanden en timers van zijn venster (Linux, `IRunLoop`).
        for v in self.vsts.values() {
            v.run.tick();
        }
        // VST3: gewijzigde toestand, vertraging, een andere maat voor het venster.
        let mut vresize = vec![];
        for (slot, v) in self.vsts.iter() {
            if v.dirty.swap(false, Ordering::AcqRel) {
                send(&Reply::Dirty { slot: *slot as u32 });
            }
            if v.latency_changed.swap(false, Ordering::AcqRel) {
                let frames = v.latency();
                self.shm.latency(*slot).store(frames, Ordering::Release);
                send(&Reply::Latency { slot: *slot as u32, frames });
            }
            if let Some(size) = v.resize.lock().unwrap().take() {
                vresize.push((*slot, size));
            }
        }
        for (slot, (w, h)) in vresize {
            if let Some(Some(win)) = self.editors.get(&slot).map(|e| &e.window) {
                let s: winit::dpi::Size = if cfg!(target_os = "macos") { winit::dpi::LogicalSize::new(w as u32, h as u32).into() } else { winit::dpi::PhysicalSize::new(w as u32, h as u32).into() };
                let _ = win.request_inner_size(s);
            }
        }
        // AUv3: zijn view kwam later (buiten ons proces): het venster op zijn maat.
        #[cfg(target_os = "macos")]
        for (slot, a) in self.aus.iter() {
            if let Some((w, h)) = a.resize.borrow_mut().take() {
                if let Some(Some(win)) = self.editors.get(slot).map(|e| &e.window) {
                    let _ = win.request_inner_size(winit::dpi::LogicalSize::new(w, h));
                }
            }
        }
        let now = std::time::Instant::now();
        let mut closed = vec![];
        for (slot, inst) in self.insts.iter_mut() {
            let (cb, dirty, lat, resize, gone) = inst.instance.access_shared_handler(|s| {
                (
                    s.callback.swap(false, Ordering::AcqRel),
                    s.dirty.swap(false, Ordering::AcqRel),
                    s.latency_changed.swap(false, Ordering::AcqRel),
                    s.resize.lock().unwrap().take(),
                    s.gui_closed.swap(false, Ordering::AcqRel),
                )
            });
            if cb {
                inst.instance.call_on_main_thread_callback();
            }
            // Bestanden van de plug-in (posix-fd): wat iets te lezen of te schrijven heeft.
            #[cfg(unix)]
            {
                let fds = inst.instance.access_shared_handler(|s| s.fds.lock().unwrap().clone());
                let hits = poll_fds(&fds);
                if !hits.is_empty() {
                    if let Some(pfd) = inst.instance.access_shared_handler(|s| s.posix_fd.get().copied().flatten()) {
                        let h = inst.instance.plugin_handle();
                        for (fd, fl) in hits {
                            pfd.on_fd(&h, fd, FdFlags::from_bits_truncate(fl));
                        }
                    }
                }
            }
            // Timers van de plug-in (veel vensters tekenen daarmee).
            let due: Vec<u32> = inst.instance.access_shared_handler(|s| {
                let mut t = s.timers.lock().unwrap();
                t.iter_mut()
                    .filter(|(_, period, last)| now.duration_since(*last).as_millis() as u32 >= *period)
                    .map(|(id, _, last)| {
                        *last = now;
                        *id
                    })
                    .collect()
            });
            if !due.is_empty() {
                if let Some(timer) = inst.instance.access_shared_handler(|s| s.timer.get().copied().flatten()) {
                    let mut h = inst.instance.plugin_handle();
                    for id in due {
                        timer.on_timer(&mut h, TimerId(id));
                    }
                }
            }
            if dirty {
                send(&Reply::Dirty { slot: *slot as u32 });
            }
            if lat {
                let frames = latency_of(&mut inst.instance);
                self.shm.latency(*slot).store(frames, Ordering::Release);
                send(&Reply::Latency { slot: *slot as u32, frames });
            }
            if let (Some(size), Some(ed)) = (resize, self.editors.get(slot)) {
                if let Some(w) = &ed.window {
                    let api = GuiApiType::default_for_current_platform();
                    let s: winit::dpi::Size = if api.is_some_and(|a| a.uses_logical_size()) {
                        winit::dpi::LogicalSize::new(size.width, size.height).into()
                    } else {
                        winit::dpi::PhysicalSize::new(size.width, size.height).into()
                    };
                    let _ = w.request_inner_size(s);
                }
            }
            if gone {
                closed.push(*slot);
            }
        }
        for slot in closed {
            self.close_editor(slot, true);
        }
        if self.places_dirty.is_some_and(|t| t.elapsed() >= Duration::from_secs(1)) {
            self.save_places();
        }
    }

    #[cfg(target_os = "macos")]
    fn load_au(&mut self, req: u64, slot: usize, id: &str, sample_rate: u32, max_frames: u32, state: Option<&str>, ara: Option<&crate::proto::AraLoad>) {
        let bytes = state.and_then(b64::decode);
        match crate::auhost::Inst::load(id, sample_rate, max_frames, bytes.as_deref(), ara) {
            Ok((inst, proc, name)) => {
                let bound = inst.ara.is_some();
                let (ins, outs, latency, sc) = (proc.in_ch as u32, proc.out_ch as u32, inst.latency(), proc.sc_ch as u32);
                self.shm.latency(slot).store(latency, Ordering::Release);
                self.shm.ready(slot).store(1, Ordering::Release);
                let _ = self.to_audio.send(ToAudio::Put(slot, Unit::Au(Box::new(proc))));
                self.signal.post();
                self.aus.insert(slot, inst);
                self.vst_ids.insert(slot, id.to_string());
                send(&Reply::Loaded { req, slot: slot as u32, name, inputs: ins, outputs: outs, latency, sidechain: sc, ara: bound });
            }
            Err(message) => send(&Reply::Error { req, message }),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn load_vst3(&mut self, req: u64, slot: usize, path: &str, id: &str, sample_rate: u32, max_frames: u32, state: Option<&str>, ara: Option<&crate::proto::AraLoad>) {
        let module = match self.modules.get(path) {
            Some(m) => m.clone(),
            None => match vst3host::Module::load(Path::new(path)) {
                Ok(m) => {
                    let m = Arc::new(m);
                    self.modules.insert(path.to_string(), m.clone());
                    m
                }
                Err(message) => return send(&Reply::Error { req, message }),
            },
        };
        let bytes = state.and_then(b64::decode);
        match vst3host::Inst::load(module, id, sample_rate, max_frames, bytes.as_deref(), ara) {
            Ok((inst, proc, name)) => {
                let bound = inst.ara.is_some();
                let (ins, outs, latency, sc) = (proc.in_ch as u32, proc.out_ch as u32, inst.latency(), proc.sc_ch as u32);
                self.shm.latency(slot).store(latency, Ordering::Release);
                self.shm.ready(slot).store(1, Ordering::Release);
                let _ = self.to_audio.send(ToAudio::Put(slot, Unit::Vst3(Box::new(proc))));
                self.signal.post();
                self.vsts.insert(slot, inst);
                self.vst_ids.insert(slot, id.to_string());
                send(&Reply::Loaded { req, slot: slot as u32, name, inputs: ins, outputs: outs, latency, sidechain: sc, ara: bound });
            }
            Err(message) => send(&Reply::Error { req, message }),
        }
    }

    #[cfg(target_os = "macos")]
    fn au_state(&self, slot: usize) -> Option<Vec<u8>> {
        self.aus.get(&slot).and_then(|a| a.get_state())
    }
    #[cfg(not(target_os = "macos"))]
    fn au_params(&self, _slot: usize) -> Vec<ParamInfo> {
        vec![]
    }
    #[cfg(target_os = "macos")]
    fn au_params(&self, slot: usize) -> Vec<ParamInfo> {
        self.aus.get(&slot).map(|a| a.params()).unwrap_or_default()
    }
    #[cfg(not(target_os = "macos"))]
    fn au_state(&self, _slot: usize) -> Option<Vec<u8>> {
        None
    }
    #[cfg(target_os = "macos")]
    fn au_set_state(&self, slot: usize, bytes: &[u8]) -> bool {
        self.aus.get(&slot).is_some_and(|a| a.set_state(bytes))
    }
    #[cfg(not(target_os = "macos"))]
    fn au_set_state(&self, _slot: usize, _bytes: &[u8]) -> bool {
        false
    }

    fn command(&mut self, el: &ActiveEventLoop, cmd: Command) {
        match cmd {
            Command::Quit => self.quit = true,
            Command::Ping { req } => send(&Reply::Done { req }),
            Command::Scan { req, paths } => {
                let mut plugins = vec![];
                let mut failed = vec![];
                for f in plugin_files(&paths) {
                    match describe_any(&f) {
                        Ok(mut list) => plugins.append(&mut list),
                        Err(_) => failed.push(f.to_string_lossy().into_owned()),
                    }
                }
                plugins.extend(crate::auhost::scan());
                send(&Reply::Plugins { req, plugins, failed });
            }
            Command::Load { req, slot, format, path, id, sample_rate, max_frames, state, ara } => {
                let slot = slot as usize;
                if slot >= MAX_SLOTS || self.insts.contains_key(&slot) {
                    return send(&Reply::Error { req, message: format!("vak {slot} is bezet") });
                }
                #[cfg(target_os = "macos")]
                if format == "au" {
                    return self.load_au(req, slot, &id, sample_rate, max_frames, state.as_deref(), ara.as_ref());
                }
                if format == "vst3" {
                    return self.load_vst3(req, slot, &path, &id, sample_rate, max_frames, state.as_deref(), ara.as_ref());
                }
                if format != "clap" {
                    return send(&Reply::Error { req, message: format!("{format} is not supported yet") });
                }
                match load(&self.entries, &path, &id, sample_rate, max_frames, state.as_deref(), ara.as_ref()) {
                    Ok((mut instance, unit, name, ara)) => {
                        let (ins, outs, latency, sc) = (unit.in_ch as u32, unit.out_ch as u32, latency_of(&mut instance), unit.sc_ch as u32);
                        self.shm.latency(slot).store(latency, Ordering::Release);
                        self.shm.ready(slot).store(1, Ordering::Release);
                        let _ = self.to_audio.send(ToAudio::Put(slot, Unit::Clap(unit)));
                        self.signal.post();
                        let bound = ara.is_some();
                        self.insts.insert(slot, Inst { instance, plugin_id: id, ara, sample_rate, max_frames });
                        send(&Reply::Loaded { req, slot: slot as u32, name, inputs: ins, outputs: outs, latency, sidechain: sc, ara: bound });
                    }
                    Err(message) => send(&Reply::Error { req, message }),
                }
            }
            Command::Unload { req, slot } => {
                let slot = slot as usize;
                if slot < MAX_SLOTS {
                    self.close_editor(slot, false);
                    self.shm.ready(slot).store(0, Ordering::Release);
                    let _ = self.to_audio.send(ToAudio::Take(slot));
                    self.signal.post();
                }
                send(&Reply::Done { req });
            }
            Command::GetState { req, slot } => match self.insts.get_mut(&(slot as usize)).and_then(|i| save_state(&mut i.instance)).or_else(|| self.vsts.get(&(slot as usize)).and_then(|v| v.get_state())).or_else(|| self.au_state(slot as usize)) {
                Some(bytes) => send(&Reply::State { req, state: b64::encode(&bytes) }),
                None => send(&Reply::Error { req, message: "geen toestand".into() }),
            },
            Command::SetState { req, slot, state } => {
                let ok = match (self.insts.get_mut(&(slot as usize)), self.vsts.get(&(slot as usize)), b64::decode(&state)) {
                    (Some(i), _, Some(bytes)) => load_state(&mut i.instance, &bytes),
                    (_, Some(v), Some(bytes)) => v.set_state(&bytes),
                    (_, _, Some(bytes)) => self.au_set_state(slot as usize, &bytes),
                    _ => false,
                };
                send(&if ok { Reply::Done { req } } else { Reply::Error { req, message: "toestand niet gezet".into() } });
            }
            Command::Rack { req, slots, titles, vertical } => {
                self.open_rack(el, &slots, &titles, vertical);
                send(&Reply::Done { req });
            }
            Command::OpenEditor { req, slot, title } => match self.open_editor(el, slot as usize, &title) {
                Ok(()) => send(&Reply::Done { req }),
                Err(message) => send(&Reply::Error { req, message }),
            },
            Command::AraUpdate { req, slot, model } => match self.ara_update(slot as usize, &model) {
                Ok(()) => send(&Reply::Done { req }),
                Err(message) => send(&Reply::Error { req, message }),
            },
            Command::AraStore { req, slot } => match self.ara_of(slot as usize).map(|a| a.doc.store()) {
                Some(Ok(bytes)) => send(&Reply::State { req, state: b64::encode(&bytes) }),
                Some(Err(message)) => send(&Reply::Error { req, message }),
                None => send(&Reply::Error { req, message: "no ARA plug-in in this slot".into() }),
            },
            Command::AraSelect { req, slot, region } => {
                if let Some(a) = self.ara_of(slot as usize) {
                    a.doc.select(&region);
                }
                send(&Reply::Done { req });
            }
            Command::Params { req, slot } => {
                let slot = slot as usize;
                let params = if let Some(i) = self.insts.get_mut(&slot) {
                    clap_params(&mut i.instance).into_iter().map(|(p, _, _)| p).collect()
                } else if let Some(v) = self.vsts.get(&slot) {
                    v.params()
                } else {
                    self.au_params(slot)
                };
                send(&Reply::Params { req, params });
            }
            Command::CloseEditor { req, slot } => {
                self.close_editor(slot as usize, false);
                send(&Reply::Done { req });
            }
        }
    }
}

impl ApplicationHandler<HostEvent> for App {
    fn resumed(&mut self, _el: &ActiveEventLoop) {}

    fn user_event(&mut self, el: &ActiveEventLoop, ev: HostEvent) {
        match ev {
            HostEvent::Cmd(c) => self.command(el, c),
            HostEvent::Gone => self.quit = true,
        }
        if self.quit {
            el.exit();
        }
    }

    fn window_event(&mut self, _el: &ActiveEventLoop, id: winit::window::WindowId, ev: WindowEvent) {
        let Some(slot) = self.editors.iter().find(|(_, e)| e.window.as_ref().is_some_and(|w| w.id() == id)).map(|(s, _)| *s) else { return };
        if matches!(ev, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
            // Ook onthouden als de host later crasht en het venster nooit netjes dichtgaat.
            self.remember(slot);
        }
        match &ev {
            WindowEvent::Moved(p) => self.rack_moved(slot, (p.x, p.y)),
            WindowEvent::Resized(_) => {
                if self.rack.as_ref().is_some_and(|r| r.slots.contains(&slot)) {
                    self.layout_rack(None);
                }
            }
            _ => {}
        }
        match ev {
            WindowEvent::CloseRequested => self.close_editor(slot, true),
            WindowEvent::Resized(size) => {
                if let (Some(v), Some(ed)) = (self.vsts.get(&slot), self.editors.get(&slot)) {
                    if cfg!(target_os = "macos") {
                        let scale = ed.window.as_ref().map(|w| w.scale_factor()).unwrap_or(1.0);
                        let l = size.to_logical::<i32>(scale);
                        v.view_resized(l.width, l.height);
                    } else {
                        v.view_resized(size.width as i32, size.height as i32);
                    }
                    return;
                }
                let (Some(ed), Some(inst)) = (self.editors.get(&slot), self.insts.get_mut(&slot)) else { return };
                let mut h = inst.instance.plugin_handle();
                let Some(gui) = &ed.gui else { return };
                if !gui.can_resize(&mut h) {
                    return;
                }
                let logical = GuiApiType::default_for_current_platform().is_some_and(|a| a.uses_logical_size());
                let want = if logical {
                    let scale = ed.window.as_ref().map(|w| w.scale_factor()).unwrap_or(1.0);
                    let l = size.to_logical::<u32>(scale);
                    GuiSize { width: l.width, height: l.height }
                } else {
                    GuiSize { width: size.width, height: size.height }
                };
                let got = gui.adjust_size(&mut h, want).unwrap_or(want);
                let _ = gui.set_size(&mut h, got);
            }
            _ => {}
        }
    }

    fn about_to_wait(&mut self, el: &ActiveEventLoop) {
        self.tick();
        if self.quit {
            el.exit();
            return;
        }
        // Met een venster open vaker: plug-ins die op Linux via onze lus tekenen (posix-fd,
        // IRunLoop) lopen anders schokkerig.
        let every = if self.editors.is_empty() { 15 } else { 8 };
        el.set_control_flow(ControlFlow::WaitUntil(std::time::Instant::now() + Duration::from_millis(every)));
    }
}

/// Eén keten in de host: vanaf `slot` elk vak, met de uitgang als ingang van het volgende
/// (stap 6b). Draait in de audiothread van de host.
fn run_chain(shm: &Shm, units: &mut [Option<Unit>], mut slot: usize, frames: usize) {
    if slot >= MAX_SLOTS {
        return;
    }
    // Een keten: na dit vak het volgende, met de uitgang als ingang (stap 6b).
    for _ in 0..MAX_SLOTS {
        match units.get_mut(slot).and_then(|u| u.as_mut()) {
            Some(u) => u.process(shm, slot, frames),
            None => {
                // Nog niet geladen: ongemoeid door.
                let (il, ir, ol, or) = unsafe { (shm.audio(slot, 0), shm.audio(slot, 1), shm.audio(slot, 2), shm.audio(slot, 3)) };
                ol[..frames].copy_from_slice(&il[..frames]);
                or[..frames].copy_from_slice(&ir[..frames]);
                shm.out_channels(slot).store(shm.in_channels(slot).load(Ordering::Acquire), Ordering::Release);
            }
        }
        let next = shm.next(slot).load(Ordering::Acquire) as usize;
        if next == 0 || next > MAX_SLOTS {
            break;
        }
        let to = next - 1;
        // SAFETY: de host is aan de beurt tot hij `done` zet; elk vak heeft eigen geheugen.
        unsafe {
            let (ol, or) = (shm.audio(slot, 2), shm.audio(slot, 3));
            shm.audio(to, 0)[..frames].copy_from_slice(&ol[..frames]);
            shm.audio(to, 1)[..frames].copy_from_slice(&or[..frames]);
        }
        shm.in_channels(to).store(shm.out_channels(slot).load(Ordering::Acquire), Ordering::Release);
        slot = to;
    }
}

/// Hoeveel helperthreads een host krijgt om de ketens van een bundel tegelijk te rekenen:
/// `OHMYDAW_HOST_THREADS=<n>`, anders 1 als de computer 8 kernen of meer heeft (er zijn
/// vaak al meerdere hosts, één per 32 plug-ins), anders 0.
fn helper_count() -> usize {
    if let Some(n) = std::env::var("OHMYDAW_HOST_THREADS").ok().and_then(|v| v.parse::<usize>().ok()) {
        return n.min(15);
    }
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
    usize::from(cores >= 8)
}

/// De helpers van een host (restpunt van stap 6): per bundel pakken zij en de audiothread
/// om de beurt een keten (compare-and-swap op `ticket`: ronde << 32 | volgende), tot ze op
/// zijn. Elke keten heeft eigen vakken, dus eigen plug-ins en eigen geheugen. Geen slot,
/// geen allocatie per bundel.
struct Helpers {
    shared: Arc<HelperShared>,
    threads: Vec<std::thread::JoinHandle<()>>,
    round: u32,
}

struct HelperShared {
    shm: std::sync::atomic::AtomicPtr<Shm>,
    units: std::sync::atomic::AtomicPtr<Option<Unit>>,
    frames: std::sync::atomic::AtomicUsize,
    count: std::sync::atomic::AtomicUsize,
    ticket: std::sync::atomic::AtomicU64,
    done: std::sync::atomic::AtomicUsize,
    quit: std::sync::atomic::AtomicBool,
}

impl Helpers {
    fn new(n: usize) -> Helpers {
        use std::sync::atomic::*;
        let shared = Arc::new(HelperShared {
            shm: AtomicPtr::new(std::ptr::null_mut()),
            units: AtomicPtr::new(std::ptr::null_mut()),
            frames: AtomicUsize::new(0),
            count: AtomicUsize::new(0),
            ticket: AtomicU64::new(0),
            done: AtomicUsize::new(0),
            quit: AtomicBool::new(false),
        });
        let threads = (0..n)
            .filter_map(|i| {
                let sh = shared.clone();
                std::thread::Builder::new()
                    .name(format!("ohmydaw-plughost-helper-{i}"))
                    .spawn(move || {
                        crate::rt::promote(std::time::Duration::from_millis(8), std::time::Duration::from_millis(4));
                        let mut seen = 0u32;
                        loop {
                            if sh.quit.load(Ordering::Acquire) {
                                return;
                            }
                            let round = (sh.ticket.load(Ordering::Acquire) >> 32) as u32;
                            if round == seen {
                                std::thread::park_timeout(std::time::Duration::from_millis(50));
                                continue;
                            }
                            seen = round;
                            Helpers::work(&sh, round);
                        }
                    })
                    .ok()
            })
            .collect();
        Helpers { shared, threads, round: 0 }
    }

    fn active(&self) -> bool {
        !self.threads.is_empty()
    }

    fn claim(sh: &HelperShared, round: u32) -> Option<usize> {
        let count = sh.count.load(Ordering::Acquire) as u64;
        let mut t = sh.ticket.load(Ordering::Acquire);
        loop {
            if (t >> 32) as u32 != round || (t & 0xffff_ffff) >= count {
                return None;
            }
            match sh.ticket.compare_exchange_weak(t, t + 1, Ordering::AcqRel, Ordering::Acquire) {
                Ok(_) => return Some((t & 0xffff_ffff) as usize),
                Err(now) => t = now,
            }
        }
    }

    fn work(sh: &HelperShared, round: u32) {
        while let Some(i) = Helpers::claim(sh, round) {
            // SAFETY: de audiothread wacht tot `done` alle ketens telt; shm en vakken leven
            // zo lang, en elke keten raakt alleen zijn eigen vakken.
            unsafe {
                let shm = &*sh.shm.load(Ordering::Acquire);
                let units = std::slice::from_raw_parts_mut(sh.units.load(Ordering::Acquire), MAX_SLOTS);
                let first = shm.batch(i).load(Ordering::Acquire) as usize;
                run_chain(shm, units, first, sh.frames.load(Ordering::Acquire));
            }
            sh.done.fetch_add(1, Ordering::AcqRel);
        }
    }

    fn run(&mut self, shm: &Shm, units: &mut [Option<Unit>], frames: usize, count: usize) {
        let sh = &*self.shared;
        self.round = self.round.wrapping_add(1).max(1);
        sh.shm.store(shm as *const Shm as *mut Shm, Ordering::Release);
        sh.units.store(units.as_mut_ptr(), Ordering::Release);
        sh.frames.store(frames, Ordering::Release);
        sh.count.store(count, Ordering::Release);
        sh.done.store(0, Ordering::Release);
        sh.ticket.store((self.round as u64) << 32, Ordering::Release);
        for t in &self.threads {
            t.thread().unpark();
        }
        Helpers::work(sh, self.round);
        let mut spins = 0u32;
        while sh.done.load(Ordering::Acquire) < count {
            spins += 1;
            if spins < 4000 {
                std::hint::spin_loop();
            } else {
                std::thread::yield_now();
            }
        }
    }
}

impl Drop for Helpers {
    fn drop(&mut self) {
        self.shared.quit.store(true, Ordering::Release);
        for t in self.threads.drain(..) {
            t.thread().unpark();
            let _ = t.join();
        }
    }
}

/// Het hostproces. Komt terug als de motor stopt (of weg is).
pub fn run(shm_path: &Path, signal_name: &str) -> i32 {
    let shm = match Shm::open(shm_path) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            eprintln!("plughost: {e}");
            return 2;
        }
    };
    let signal = match Signal::open(signal_name) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            eprintln!("plughost: {e}");
            return 2;
        }
    };

    // De audiothread.
    let (to_audio, from_main) = mpsc::channel::<ToAudio>();
    let (to_main, back) = mpsc::channel::<(usize, Unit)>();
    {
        let shm = shm.clone();
        let signal = signal.clone();
        std::thread::Builder::new()
            .name("ohmydaw-plughost-audio".into())
            .spawn(move || {
                // Realtime-voorrang (stap 7): zonder duwt een gewone taak de host weg terwijl de
                // motor wacht, en klinkt het blok zonder zijn plug-ins. Een blok van de motor is
                // rond 8 ms; de host rekent er een deel van.
                crate::rt::promote(std::time::Duration::from_millis(8), std::time::Duration::from_millis(4));
                let mut units: Vec<Option<Unit>> = (0..MAX_SLOTS).map(|_| None).collect();
                let mut helpers = Helpers::new(helper_count());
                let mut last = shm.done().load(Ordering::Acquire);
                loop {
                    signal.wait();
                    if shm.quit().load(Ordering::Acquire) == 1 {
                        break;
                    }
                    while let Ok(m) = from_main.try_recv() {
                        match m {
                            ToAudio::Put(s, u) => units[s] = Some(u),
                            ToAudio::Take(s) => {
                                if let Some(u) = units[s].take() {
                                    let _ = to_main.send((s, u));
                                }
                            }
                        }
                    }
                    // CLAP: een plug-in die om een flush vroeg (een knop in zijn venster terwijl de motor stilstaat).
                    for (slot, u) in units.iter_mut().enumerate() {
                        if let Some(Unit::Clap(a)) = u {
                            a.flush(slot);
                        }
                    }
                    let (gen, head, frames) = unpack(shm.request().load(Ordering::Acquire));
                    if gen == last {
                        continue;
                    }
                    last = gen;
                    let frames = (frames as usize).min(MAX_FRAMES);
                    if head & BATCH != 0 {
                        // Een bundel (stap 6c): elke keten uit de lijst, dan één keer klaar.
                        // Met helpers (restpunt van stap 6) rekenen ze de ketens tegelijk.
                        let count = ((head & !BATCH) as usize).min(MAX_SLOTS);
                        if helpers.active() && count >= 2 {
                            helpers.run(&shm, &mut units, frames, count);
                        } else {
                            for i in 0..count {
                                let first = shm.batch(i).load(Ordering::Acquire) as usize;
                                run_chain(&shm, &mut units, first, frames);
                            }
                        }
                    } else {
                        run_chain(&shm, &mut units, head as usize, frames);
                    }
                    shm.done().store(gen, Ordering::Release);
                }
            })
            .expect("audiothread");
    }

    // De hoofdthread is een venster-eventloop (plug-ins tekenen hun venster op de hoofdthread).
    let (touch_tx, touch_rx) = mpsc::sync_channel(1024);
    let _ = TOUCH_TX.set(touch_tx);
    let mut builder = EventLoop::<HostEvent>::with_user_event();
    #[cfg(target_os = "macos")]
    {
        use winit::platform::macos::{ActivationPolicy, EventLoopBuilderExtMacOS};
        // Geen eigen icoon in het Dock: dit proces hoort bij OhMyDAW.
        builder.with_activation_policy(ActivationPolicy::Accessory);
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        // Plug-ins kennen op Linux alleen X11 (onder Wayland via XWayland).
        use winit::platform::x11::EventLoopBuilderExtX11;
        builder.with_x11();
    }
    let event_loop = match builder.build() {
        Ok(e) => e,
        Err(e) => {
            eprintln!("plughost: {e}");
            return 2;
        }
    };
    let proxy = event_loop.create_proxy();
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() {
            let Ok(line) = line else { break };
            match serde_json::from_str::<Command>(&line) {
                Ok(c) => {
                    if proxy.send_event(HostEvent::Cmd(c)).is_err() {
                        break;
                    }
                }
                Err(e) => send(&Reply::Log { message: format!("onbekende opdracht: {e}") }),
            }
        }
        let _ = proxy.send_event(HostEvent::Gone);
        // De motor is weg (app dicht of gecrasht). Normaal stopt de lus nu; hangt de
        // hoofdthread in een plug-in, dan blijven anders proces en vensters achter.
        std::thread::sleep(Duration::from_secs(3));
        eprintln!("plughost: hoofdthread hangt, stoppen");
        std::process::exit(0);
    });
    let mut app = App {
        shm: shm.clone(),
        signal: signal.clone(),
        to_audio,
        back,
        entries: Default::default(),
        insts: HashMap::new(),
        vsts: HashMap::new(),
        vst_ids: HashMap::new(),
        modules: HashMap::new(),
        #[cfg(target_os = "macos")]
        aus: HashMap::new(),
        editors: HashMap::new(),
        rack: None,
        places: places::load(),
        order: vec![],
        places_dirty: None,
        touches: touch_rx,
        quit: false,
    };
    let _ = event_loop.run_app(&mut app);
    app.save_places();
    shm.quit().store(1, Ordering::Release);
    signal.post();
    0
}

type Loaded = (PluginInstance<Omd>, Box<AudioUnit>, String, Option<crate::ara::Bound>);

/// ARA: het document van het spoor maken en de instantie eraan binden (vóór activate), stereo vragen.
fn bind_ara(entry: &PluginEntry, instance: &mut PluginInstance<Omd>, id: &str, a: &crate::proto::AraLoad) -> Result<crate::ara::Bound, String> {
    let gf = entry.raw_entry().get_factory.ok_or("no factory")?;
    // SAFETY: dezelfde functie, met de C-typen van ARACLAP.h.
    let gf: unsafe extern "C" fn(*const std::ffi::c_char) -> *const std::ffi::c_void = unsafe { std::mem::transmute(gf) };
    let factory = unsafe { crate::ara::clap_factory(gf, id) }.ok_or("this plug-in has no ARA")?;
    let raw = instance.raw_instance() as *const _ as *const std::ffi::c_void;
    let ge = instance.raw_instance().get_extension.ok_or("no extensions")?;
    let ge: unsafe extern "C" fn(*const std::ffi::c_void, *const std::ffi::c_char) -> *const std::ffi::c_void = unsafe { std::mem::transmute(ge) };
    let bound = unsafe { crate::ara::Bound::new(factory, a, |doc| crate::ara::bind_clap(raw, ge, doc, crate::ara::api::ROLES_ALL)) }?;
    unsafe { crate::ara::clap_configure_ports(raw, ge, 2) };
    Ok(bound)
}

/// Activeren en de processor klaarzetten (ook opnieuw na een ARA-modelwijziging).
fn start_unit(instance: &mut PluginInstance<Omd>, sample_rate: u32, max_frames: u32) -> Result<Box<AudioUnit>, String> {
    let (in_ch, out_ch) = main_ports(instance);
    let sc_ch = if in_ch > 0 { side_port(instance) } else { 0 };
    let max = max_frames.clamp(1, MAX_FRAMES as u32);
    let cfg = PluginAudioConfiguration { sample_rate: sample_rate as f64, min_frames_count: 1, max_frames_count: max };
    let ranges = clap_params(instance).into_iter().map(|(p, min, max)| (p.id, min, max, p.value)).collect();
    let stopped = instance.activate(|_, _| (), cfg).map_err(|e| format!("{e}"))?;
    let proc = stopped.start_processing().map_err(|e| format!("{e:?}"))?;
    Ok(Box::new(AudioUnit {
        proc,
        in_ports: AudioPorts::with_capacity(in_ch.max(1) + sc_ch, 2),
        out_ports: AudioPorts::with_capacity(out_ch, 1),
        in_ch,
        out_ch,
        sc_ch,
        ev_in: EventBuffer::with_capacity(64),
        ev_out: EventBuffer::with_capacity(64),
        silence: vec![0.0; MAX_FRAMES],
        held: Default::default(),
        ranges,
        held_params: Touched::default(),
    }))
}

fn load(entries: &std::cell::RefCell<HashMap<String, PluginEntry>>, path: &str, id: &str, sample_rate: u32, max_frames: u32, state: Option<&str>, ara: Option<&crate::proto::AraLoad>) -> Result<Loaded, String> {
    let entry = {
        let mut map = entries.borrow_mut();
        if !map.contains_key(path) {
            let e = unsafe { PluginEntry::load(path) }.map_err(|e| format!("{path}: {e}"))?;
            map.insert(path.to_string(), e);
        }
        map[path].clone()
    };
    let factory = entry.get_plugin_factory().ok_or("no plug-ins in this file")?;
    let desc = factory.plugin_descriptors().find(|d| d.id().map(|x| x.to_bytes() == id.as_bytes()).unwrap_or(false)).ok_or(format!("{id} not found"))?;
    let name = desc.name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| id.to_string());
    let cid = CString::new(id).map_err(|e| e.to_string())?;
    let mut instance = PluginInstance::<Omd>::new(|_| Shared::default(), |shared| Main { shared }, &entry, &cid, &host_info()).map_err(|e| format!("{e}"))?;
    // ARA: binden vóór de toestand en vóór activate (de toestand van de plug-in kan naar het document verwijzen).
    let ara = match ara {
        Some(a) => Some(bind_ara(&entry, &mut instance, id, a)?),
        None => None,
    };
    if let Some(s) = state.and_then(b64::decode) {
        load_state(&mut instance, &s);
    }
    let unit = start_unit(&mut instance, sample_rate, max_frames)?;
    Ok((instance, unit, name, ara))
}

// ------------------------------------------------------------ zoeken

/// De standaardmappen voor CLAP op dit systeem, plus `CLAP_PATH`.
pub fn clap_dirs() -> Vec<PathBuf> {
    let mut out = vec![];
    if let Some(p) = std::env::var_os("CLAP_PATH") {
        out.extend(std::env::split_paths(&p));
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    {
        if let Some(h) = &home {
            out.push(h.join("Library/Audio/Plug-Ins/CLAP"));
        }
        out.push(PathBuf::from("/Library/Audio/Plug-Ins/CLAP"));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(c) = std::env::var_os("COMMONPROGRAMFILES") {
            out.push(PathBuf::from(c).join("CLAP"));
        }
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            out.push(PathBuf::from(l).join("Programs").join("Common").join("CLAP"));
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(h) = &home {
            out.push(h.join(".clap"));
        }
        out.push(PathBuf::from("/usr/lib/clap"));
        out.push(PathBuf::from("/usr/local/lib/clap"));
    }
    let _ = home;
    out
}

/// Alle .clap-bestanden (of -bundels) in deze mappen, ook in submappen.
pub fn clap_files(extra: &[String]) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = clap_dirs();
    dirs.extend(extra.iter().map(PathBuf::from));
    let mut out = vec![];
    fn walk(d: &Path, out: &mut Vec<PathBuf>, depth: usize) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("clap")) {
                out.push(p);
            } else if p.is_dir() && depth < 6 {
                walk(&p, out, depth + 1);
            }
        }
    }
    for d in dirs {
        walk(&d, &mut out, 0);
    }
    out.sort();
    out.dedup();
    out
}

/// CLAP- en VST3-bestanden in de standaardmappen en `extra`.
pub fn plugin_files(extra: &[String]) -> Vec<PathBuf> {
    let mut out = clap_files(extra);
    let mut dirs = vst3host::dirs();
    dirs.extend(extra.iter().map(PathBuf::from));
    fn walk(d: &Path, out: &mut Vec<PathBuf>, depth: usize) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("vst3")) {
                out.push(p);
            } else if p.is_dir() && depth < 6 {
                walk(&p, out, depth + 1);
            }
        }
    }
    for d in dirs {
        walk(&d, &mut out, 0);
    }
    out.sort();
    out.dedup();
    out
}

/// Wat er in één bestand zit, CLAP of VST3.
pub fn describe_any(path: &Path) -> Result<Vec<PluginInfo>, String> {
    if path.extension().is_some_and(|x| x.eq_ignore_ascii_case("vst3")) {
        vst3host::describe(path)
    } else {
        describe(path)
    }
}

/// Het venster onder een winit-venster zoals een plug-in het wil (NSView, HWND, X11).
fn native_parent(w: &winit::window::Window) -> Option<*mut std::ffi::c_void> {
    use winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
    match w.window_handle().ok()?.as_raw() {
        RawWindowHandle::AppKit(h) => Some(h.ns_view.as_ptr()),
        RawWindowHandle::Win32(h) => Some(h.hwnd.get() as *mut std::ffi::c_void),
        RawWindowHandle::Xlib(h) => Some(h.window as *mut std::ffi::c_void),
        RawWindowHandle::Xcb(h) => Some(h.window.get() as usize as *mut std::ffi::c_void),
        _ => None,
    }
}

/// Wat er in één bestand zit.
pub fn describe(path: &Path) -> Result<Vec<PluginInfo>, String> {
    let p = path.to_string_lossy().into_owned();
    let entry = unsafe { PluginEntry::load(&p) }.map_err(|e| e.to_string())?;
    let factory = entry.get_plugin_factory().ok_or("no factory")?;
    let s = |c: Option<&std::ffi::CStr>| c.map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(factory
        .plugin_descriptors()
        .map(|d| PluginInfo {
            format: "clap".into(),
            path: p.clone(),
            id: s(d.id()),
            name: s(d.name()),
            vendor: s(d.vendor()),
            version: s(d.version()),
            features: d.features().map(|f| f.to_string_lossy().into_owned()).collect(),
        })
        .collect())
}

/// Het scanproces: per bestand eerst "scanning", dan wat erin zat. Crasht een
/// plug-in, dan weet de motor welk bestand het was.
pub fn run_scan(args: &[String]) -> i32 {
    let skip: std::collections::HashSet<PathBuf> = args
        .iter()
        .find_map(|a| a.strip_prefix("--skipfile="))
        .and_then(|f| std::fs::read(f).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let extra: Vec<String> = args.iter().filter(|a| !a.starts_with("--")).cloned().collect();
    let mut out = std::io::stdout().lock();
    let files: Vec<PathBuf> = plugin_files(&extra).into_iter().filter(|f| !skip.contains(f)).collect();
    let au = !skip.contains(Path::new("au"));
    // Hoeveel er te doen is (voor de voortgang op het scherm).
    let _ = writeln!(out, "{}", serde_json::json!({ "total": files.len() + usize::from(au) }));
    let _ = out.flush();
    for f in files {
        let _ = writeln!(out, "{}", serde_json::json!({ "scanning": f.to_string_lossy() }));
        let _ = out.flush();
        let line = match describe_any(&f) {
            Ok(list) => serde_json::json!({ "found": list }),
            Err(e) => serde_json::json!({ "failed": f.to_string_lossy(), "error": e }),
        };
        let _ = writeln!(out, "{line}");
        let _ = out.flush();
    }
    // Audio Units vraagt het systeem op (geen bestanden): in één keer.
    if au {
        let _ = writeln!(out, "{}", serde_json::json!({ "scanning": "au" }));
        let _ = out.flush();
        let _ = writeln!(out, "{}", serde_json::json!({ "found": crate::auhost::scan() }));
    }
    let _ = writeln!(out, "{}", serde_json::json!({ "end": true }));
    0
}
