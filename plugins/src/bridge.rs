//! De kant van de motor: het hostproces starten en in de gaten houden,
//! opdrachten sturen en op antwoord wachten, en in de audiothread een buffer
//! door een plug-in halen (`process`).
//!
//! Crasht de host, dan merkt de bewaker dat, start hem opnieuw en laadt elke
//! plug-in weer met zijn laatst bekende toestand. Tot dan gaat het geluid
//! ongemoeid langs de plug-ins.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command as Proc, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::proto::{Command, PluginInfo, Reply};
use crate::shm::{pack, Shm, BATCH, MAX_FRAMES, MAX_SLOTS};
use crate::signal::Signal;

/// Wat nodig is om een plug-in (opnieuw) te laden.
#[derive(Clone, Debug)]
pub struct LoadSpec {
    pub format: String,
    pub path: String,
    pub id: String,
    pub state: Option<String>,
    /// ARA (docs/ara.md): het model van het spoor en het archief. Na een crash laadt de host het laatst bekende.
    pub ara: Option<crate::proto::AraLoad>,
}

#[derive(Clone, Debug)]
pub struct Loaded {
    pub slot: usize,
    pub name: String,
    pub inputs: u32,
    pub outputs: u32,
    pub latency: u32,
    /// Kanalen van de sidechain-ingang (0: geen).
    pub sidechain: u32,
    /// De plug-in hangt als ARA aan het model.
    pub ara: bool,
}

/// Iets dat de host uit zichzelf meldt, voor het scherm.
#[derive(Clone, Debug)]
pub enum Event {
    Dirty(usize),
    Latency(usize, u32),
    Restarted,
    Crashed,
    /// De gebruiker sloot het venster van de plug-in.
    EditorClosed(usize),
}

struct Proc_ {
    child: Child,
    stdin: ChildStdin,
}

/// Een bit per vak.
struct OpenBits([AtomicU64; MAX_SLOTS / 64]);

impl Default for OpenBits {
    fn default() -> OpenBits {
        OpenBits(std::array::from_fn(|_| AtomicU64::new(0)))
    }
}

impl OpenBits {
    fn set(&self, slot: usize, on: bool) {
        let Some(w) = self.0.get(slot / 64) else { return };
        let bit = 1u64 << (slot % 64);
        if on {
            w.fetch_or(bit, Ordering::Release);
        } else {
            w.fetch_and(!bit, Ordering::Release);
        }
    }

    fn get(&self, slot: usize) -> bool {
        self.0.get(slot / 64).is_some_and(|w| w.load(Ordering::Acquire) >> (slot % 64) & 1 == 1)
    }
}

pub struct Bridge {
    exe: PathBuf,
    sample_rate: u32,
    max_frames: u32,
    shm: Arc<Shm>,
    signal: Arc<Signal>,
    shm_path: PathBuf,
    signal_name: String,
    proc: Mutex<Option<Proc_>>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<Reply>>>>,
    events: Arc<Mutex<Vec<Event>>>,
    /// Knoppen die de gebruiker in een venster van een plug-in aanraakte (vak, parameter, waarde, GESTURE_*), voor
    /// automation. Een eigen rij: de status leest de andere eens per seconde, deze gaat sneller.
    touches: Arc<Mutex<Vec<(usize, u32, f64, u8)>>>,
    next_req: AtomicU64,
    /// Welke vakken bezet zijn en wat erin hoort (voor na een crash).
    slots: Mutex<HashMap<usize, LoadSpec>>,
    /// Welke vensters open staan (vak, titel): na een crash gaan die weer open, op hun
    /// bewaarde plek. De host meldt zelf als de gebruiker er een sluit.
    editors: Arc<Mutex<HashMap<usize, String>>>,
    /// Dezelfde vakken als bits, zodat de rekenthread ze zonder slot leest (`window_open`).
    open: Arc<OpenBits>,
    /// Het gekoppelde rack (docs/rack.md), om het na een crash terug te zetten.
    racked: Mutex<Option<(Vec<(usize, String)>, bool)>>,
    /// De host is weg of start opnieuw: niet wachten, geluid ongemoeid door.
    down: AtomicBool,
    closing: AtomicBool,
    /// Volgnummer van verzoeken (alleen de audiothread telt).
    gen: AtomicU32,
    /// De bundel van deze buffer (stap 6c, alleen de audiothread): zoveel ketens staan
    /// klaar, met zoveel monsters, en het volgnummer waarmee hij verstuurd is (0 = geen).
    queued: AtomicU32,
    queued_frames: AtomicU32,
    sent: AtomicU32,
    /// Hoe vaak de host te laat was.
    pub late: AtomicU64,
    pub crashes: AtomicU64,
}

impl Bridge {
    /// Maakt het gedeelde geheugen en start de host (`exe --plughost ...`).
    pub fn start(exe: &Path, sample_rate: u32, max_frames: u32) -> std::io::Result<Arc<Bridge>> {
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let shm_path = std::env::temp_dir().join(format!("ohmydaw-plug-{pid}-{n}.shm"));
        let signal_name = format!("/omd{pid}-{n}");
        let shm = Arc::new(Shm::create(&shm_path)?);
        let signal = Arc::new(Signal::create(&signal_name)?);
        let b = Arc::new(Bridge {
            exe: exe.to_path_buf(),
            sample_rate,
            max_frames: max_frames.clamp(1, MAX_FRAMES as u32),
            shm,
            signal,
            shm_path,
            signal_name,
            proc: Mutex::new(None),
            pending: Arc::new(Mutex::new(HashMap::new())),
            events: Arc::new(Mutex::new(vec![])),
            touches: Arc::new(Mutex::new(vec![])),
            next_req: AtomicU64::new(1),
            slots: Mutex::new(HashMap::new()),
            editors: Arc::new(Mutex::new(HashMap::new())),
            open: Arc::new(OpenBits::default()),
            racked: Mutex::new(None),
            down: AtomicBool::new(true),
            closing: AtomicBool::new(false),
            gen: AtomicU32::new(0),
            queued: AtomicU32::new(0),
            queued_frames: AtomicU32::new(0),
            sent: AtomicU32::new(0),
            late: AtomicU64::new(0),
            crashes: AtomicU64::new(0),
        });
        b.spawn()?;
        // De bewaker: is de host weg, dan opnieuw. Hangt hij (zijn hoofdthread tikt niet meer,
        // terwijl er niets gevraagd wordt), dan stoppen we hem: anders blijven zijn vensters
        // bevroren staan en komt er nooit een nieuwe.
        let weak = Arc::downgrade(&b);
        let mut stalled = (0u32, Instant::now());
        std::thread::Builder::new().name("ohmydaw-plughost-watch".into()).spawn(move || loop {
            std::thread::sleep(Duration::from_millis(200));
            let Some(b) = weak.upgrade() else { break };
            if b.closing.load(Ordering::Acquire) {
                break;
            }
            let alive = b.shm.alive().load(Ordering::Relaxed);
            if alive != stalled.0 {
                stalled = (alive, Instant::now());
            }
            // Loopt er een vraag (laden, toestand), dan ruimer, maar nooit eindeloos: het scherm vraagt
            // elke seconde iets, dus wachten tot er niets meer loopt betekende nooit ingrijpen (23-12-2026).
            let asking = !b.pending.lock().unwrap().is_empty();
            let gone = match b.proc.lock().unwrap().as_mut() {
                Some(p) => {
                    if hung(stalled.1.elapsed(), asking, hang_limit()) {
                        let _ = p.child.kill();
                        stalled = (alive, Instant::now());
                    }
                    !matches!(p.child.try_wait(), Ok(None))
                }
                None => true,
            };
            if gone {
                b.down.store(true, Ordering::Release);
                b.crashes.fetch_add(1, Ordering::Relaxed);
                b.events.lock().unwrap().push(Event::Crashed);
                // Wat nog wachtte krijgt geen antwoord meer.
                b.pending.lock().unwrap().clear();
                if b.spawn().is_ok() {
                    let list: Vec<(usize, LoadSpec)> = b.slots.lock().unwrap().iter().map(|(k, v)| (*k, v.clone())).collect();
                    for (slot, spec) in list {
                        b.shm.ready(slot).store(0, Ordering::Release);
                        let _ = b.load_into(slot, &spec);
                    }
                    // De vensters die open stonden weer open (de host weet hun plek nog).
                    let open: Vec<(usize, String)> = b.editors.lock().unwrap().iter().map(|(k, v)| (*k, v.clone())).collect();
                    for (slot, title) in open {
                        if b.open_editor(slot, &title).is_err() {
                            b.editors.lock().unwrap().remove(&slot);
                            b.open.set(slot, false);
                            b.events.lock().unwrap().push(Event::EditorClosed(slot));
                        }
                    }
                    // En het rack weer vast, met wat er nog open is.
                    let racked = b.racked.lock().unwrap().clone();
                    if let Some((list, vertical)) = racked {
                        let open = b.editors.lock().unwrap().clone();
                        let list: Vec<(usize, String)> = list.into_iter().filter(|(s, _)| open.contains_key(s)).collect();
                        let _ = b.rack(&list, vertical);
                    }
                    b.events.lock().unwrap().push(Event::Restarted);
                }
            }
        })?;
        Ok(b)
    }

    fn spawn(&self) -> std::io::Result<()> {
        self.shm.quit().store(0, Ordering::Release);
        let mut child = Proc::new(&self.exe)
            .arg("--plughost")
            .arg(&self.shm_path)
            .arg(&self.signal_name)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // OHMYDAW_PLUGHOST_LOG=1: wat de host (en de plug-ins) zeggen, in de eigen uitvoer.
            .stderr(if std::env::var_os("OHMYDAW_PLUGHOST_LOG").is_some() { Stdio::inherit() } else { Stdio::null() })
            .spawn()?;
        let stdin = child.stdin.take().expect("stdin");
        let stdout = child.stdout.take().expect("stdout");
        let pending = self.pending.clone();
        let events = self.events.clone();
        let touches = self.touches.clone();
        let editors = self.editors.clone();
        let open = self.open.clone();
        std::thread::Builder::new().name("ohmydaw-plughost-read".into()).spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let Ok(r) = serde_json::from_str::<Reply>(&line) else { continue };
                match r.req() {
                    Some(req) => {
                        if let Some(tx) = pending.lock().unwrap().remove(&req) {
                            let _ = tx.send(r);
                        }
                    }
                    None => match r {
                        Reply::Dirty { slot } => events.lock().unwrap().push(Event::Dirty(slot as usize)),
                        Reply::Param { slot, id, value, phase } => {
                            let mut t = touches.lock().unwrap();
                            // Niemand leest (geen scherm): niet eindeloos groeien.
                            if t.len() < 4096 {
                                t.push((slot as usize, id, value, phase));
                            }
                        }
                        Reply::Latency { slot, frames } => events.lock().unwrap().push(Event::Latency(slot as usize, frames)),
                        Reply::EditorClosed { slot } => {
                            editors.lock().unwrap().remove(&(slot as usize));
                            open.set(slot as usize, false);
                            events.lock().unwrap().push(Event::EditorClosed(slot as usize))
                        }
                        _ => {}
                    },
                }
            }
        })?;
        *self.proc.lock().unwrap() = Some(Proc_ { child, stdin });
        self.down.store(false, Ordering::Release);
        Ok(())
    }

    /// Een opdracht sturen en op het antwoord wachten (niet in de audiothread).
    fn ask(&self, make: impl FnOnce(u64) -> Command, timeout: Duration) -> Result<Reply, String> {
        let req = self.next_req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap().insert(req, tx);
        {
            let mut p = self.proc.lock().unwrap();
            let p = p.as_mut().ok_or("the plug-in host is not running")?;
            let mut line = serde_json::to_vec(&make(req)).map_err(|e| e.to_string())?;
            line.push(b'\n');
            p.stdin.write_all(&line).and_then(|_| p.stdin.flush()).map_err(|e| e.to_string())?;
        }
        let r = rx.recv_timeout(timeout).map_err(|_| "de plug-in-host antwoordt niet".to_string());
        self.pending.lock().unwrap().remove(&req);
        match r? {
            Reply::Error { message, .. } => Err(message),
            r => Ok(r),
        }
    }

    fn load_into(&self, slot: usize, spec: &LoadSpec) -> Result<Loaded, String> {
        let r = self.ask(
            |req| Command::Load {
                req,
                slot: slot as u32,
                format: spec.format.clone(),
                path: spec.path.clone(),
                id: spec.id.clone(),
                sample_rate: self.sample_rate,
                max_frames: self.max_frames,
                state: spec.state.clone(),
                ara: spec.ara.clone(),
            },
            Duration::from_secs(30),
        )?;
        match r {
            Reply::Loaded { slot, name, inputs, outputs, latency, sidechain, ara, .. } => Ok(Loaded { slot: slot as usize, name, inputs, outputs, latency, sidechain, ara }),
            _ => Err("onverwacht antwoord".into()),
        }
    }

    /// Een plug-in laden in een vrij vak.
    /// Hoeveel plug-ins deze host nu heeft.
    pub fn count(&self) -> usize {
        self.slots.lock().unwrap().len()
    }

    pub fn load(&self, spec: LoadSpec) -> Result<Loaded, String> {
        let slot = {
            let mut slots = self.slots.lock().unwrap();
            let slot = (0..MAX_SLOTS).find(|s| !slots.contains_key(s)).ok_or("te veel plug-ins")?;
            slots.insert(slot, spec.clone());
            slot
        };
        let r = self.load_into(slot, &spec);
        if r.is_err() {
            self.slots.lock().unwrap().remove(&slot);
        }
        r
    }

    pub fn unload(&self, slot: usize) {
        self.slots.lock().unwrap().remove(&slot);
        self.editors.lock().unwrap().remove(&slot);
        self.open.set(slot, false);
        self.shm.ready(slot).store(0, Ordering::Release);
        let _ = self.ask(|req| Command::Unload { req, slot: slot as u32 }, Duration::from_secs(5));
    }

    /// De toestand van een plug-in (base64). Bewaart hem ook voor na een crash.
    pub fn get_state(&self, slot: usize) -> Option<String> {
        match self.ask(|req| Command::GetState { req, slot: slot as u32 }, Duration::from_secs(10)).ok()? {
            Reply::State { state, .. } => {
                if let Some(s) = self.slots.lock().unwrap().get_mut(&slot) {
                    s.state = Some(state.clone());
                }
                Some(state)
            }
            _ => None,
        }
    }

    pub fn set_state(&self, slot: usize, state: &str) -> bool {
        let ok = self.ask(|req| Command::SetState { req, slot: slot as u32, state: state.to_string() }, Duration::from_secs(10)).is_ok();
        if ok {
            if let Some(s) = self.slots.lock().unwrap().get_mut(&slot) {
                s.state = Some(state.to_string());
            }
        }
        ok
    }

    /// De parameters van een plug-in die automation kunnen hebben (genormaliseerd).
    pub fn params(&self, slot: usize) -> Result<Vec<crate::proto::ParamInfo>, String> {
        match self.ask(|req| Command::Params { req, slot: slot as u32 }, Duration::from_secs(10))? {
            Reply::Params { params, .. } => Ok(params),
            _ => Err("no parameters".into()),
        }
    }

    /// Wat de gebruiker sinds de vorige keer in vensters van plug-ins aanraakte (zie `touches`).
    pub fn take_touches(&self) -> Vec<(usize, u32, f64, u8)> {
        std::mem::take(&mut *self.touches.lock().unwrap())
    }

    /// Automation: de waarden voor het volgende verzoek van dit vak (0 tot 1). Mag in de audiothread: alleen atomics.
    pub fn set_params(&self, slot: usize, params: &[(u32, f32)]) {
        self.shm.set_params(slot, params);
    }

    /// ARA: een nieuw model voor de plug-in in `slot` (niet op de audiothread: de host zet de plug-in even uit).
    pub fn ara_update(&self, slot: usize, model: &crate::ara::Model) -> Result<(), String> {
        self.ask(|req| Command::AraUpdate { req, slot: slot as u32, model: model.clone() }, Duration::from_secs(30))?;
        if let Some(Some(a)) = self.slots.lock().unwrap().get_mut(&slot).map(|s| s.ara.as_mut()) {
            a.model = model.clone();
        }
        Ok(())
    }
    /// ARA: de bewerkingen van de plug-in (base64). Bewaart ze ook voor na een crash.
    pub fn ara_store(&self, slot: usize) -> Option<String> {
        match self.ask(|req| Command::AraStore { req, slot: slot as u32 }, Duration::from_secs(30)).ok()? {
            Reply::State { state, .. } => {
                if let Some(Some(a)) = self.slots.lock().unwrap().get_mut(&slot).map(|s| s.ara.as_mut()) {
                    a.archive = Some(state.clone());
                }
                Some(state)
            }
            _ => None,
        }
    }
    /// ARA: een region tonen in het venster van de plug-in.
    pub fn ara_select(&self, slot: usize, region: &str) {
        let _ = self.ask(|req| Command::AraSelect { req, slot: slot as u32, region: region.to_string() }, Duration::from_secs(5));
    }

    /// Het eigen venster van de plug-in openen (of naar voren halen).
    pub fn open_editor(&self, slot: usize, title: &str) -> Result<(), String> {
        self.ask(|req| Command::OpenEditor { req, slot: slot as u32, title: title.to_string() }, Duration::from_secs(15))?;
        self.editors.lock().unwrap().insert(slot, title.to_string());
        self.open.set(slot, true);
        Ok(())
    }

    /// Het gekoppelde rack (docs/rack.md): deze vensters openen en naast (of onder) elkaar vastzetten.
    /// Een lege lijst laat het rack los.
    pub fn rack(&self, list: &[(usize, String)], vertical: bool) -> Result<(), String> {
        let slots = list.iter().map(|(s, _)| *s as u32).collect();
        let titles = list.iter().map(|(_, t)| t.clone()).collect();
        self.ask(|req| Command::Rack { req, slots, titles, vertical }, Duration::from_secs(30))?;
        *self.racked.lock().unwrap() = if list.is_empty() { None } else { Some((list.to_vec(), vertical)) };
        let mut eds = self.editors.lock().unwrap();
        for (s, t) in list {
            eds.insert(*s, t.clone());
            self.open.set(*s, true);
        }
        Ok(())
    }

    /// Of het venster van dit vak open staat. Mag in de audiothread: alleen atomics.
    pub fn window_open(&self, slot: usize) -> bool {
        self.open.get(slot)
    }

    /// Hoeveel verzoeken er naar de host gingen (voor proeven).
    pub fn requests(&self) -> u32 {
        self.gen.load(Ordering::Relaxed)
    }

    /// Het transport dat de plug-ins nu zien (voor proeven).
    pub fn transport(&self) -> Option<crate::shm::Transport> {
        self.shm.transport()
    }

    /// Welke vensters nu open staan (vakken).
    pub fn open_editors(&self) -> Vec<usize> {
        let mut v: Vec<usize> = self.editors.lock().unwrap().keys().copied().collect();
        v.sort();
        v
    }

    pub fn close_editor(&self, slot: usize) {
        self.editors.lock().unwrap().remove(&slot);
        self.open.set(slot, false);
        let _ = self.ask(|req| Command::CloseEditor { req, slot: slot as u32 }, Duration::from_secs(5));
    }

    pub fn latency(&self, slot: usize) -> u32 {
        self.shm.latency(slot).load(Ordering::Acquire)
    }

    pub fn take_events(&self) -> Vec<Event> {
        std::mem::take(&mut *self.events.lock().unwrap())
    }

    /// Bij het starten van afspelen: de plug-in begint stil. Mag in de audiothread.
    /// De note-events van een instrument voor de volgende buffer (gepakt met `NoteEvent::pack`,
    /// monsters vanaf het begin van de buffer). Mag in de audiothread: alleen atomics.
    pub fn set_events(&self, slot: usize, events: &[u32]) {
        if slot >= MAX_SLOTS {
            return;
        }
        let n = events.len().min(crate::shm::MAX_EVENTS);
        for (i, e) in events[..n].iter().enumerate() {
            self.shm.event(slot, i).store(*e, Ordering::Relaxed);
        }
        self.shm.event_base(slot).store(0, Ordering::Relaxed);
        self.shm.event_count(slot).store(n as u32, Ordering::Release);
    }

    /// Het transport voor de volgende buffer, voor alle plug-ins van deze host. Mag in de audiothread.
    pub fn set_transport(&self, t: crate::shm::Transport) {
        self.shm.set_transport(t);
    }

    pub fn reset(&self, slot: usize) {
        self.shm.reset(slot).store(1, Ordering::Release);
    }

    /// Een buffer door de plug-in in `slot`, in plaats. Mag in de audiothread:
    /// alleen atomics, een seintje en kort wachten tot hooguit `budget`. Geeft
    /// of het daarna stereo is, of None als het geluid ongemoeid bleef (host
    /// weg, nog niet geladen, of te laat).
    pub fn process(&self, slot: usize, l: &mut [f32], r: &mut [f32], stereo: bool, budget: Duration) -> Option<bool> {
        self.process_inner(slot, l, r, stereo, None, budget)
    }

    /// Zoals `process`, met een sidechain-sleutel (links en rechts, even lang als `l`) voor
    /// de tweede ingangsbus van de plug-in. Een plug-in zonder zo'n bus hoort hem niet.
    pub fn process_keyed(&self, slot: usize, l: &mut [f32], r: &mut [f32], stereo: bool, key: (&[f32], &[f32]), budget: Duration) -> Option<bool> {
        self.process_inner(slot, l, r, stereo, Some(key), budget)
    }

    fn process_inner(&self, slot: usize, l: &mut [f32], r: &mut [f32], stereo: bool, key: Option<(&[f32], &[f32])>, budget: Duration) -> Option<bool> {
        if slot >= MAX_SLOTS || self.down.load(Ordering::Acquire) || self.shm.ready(slot).load(Ordering::Acquire) == 0 {
            return None;
        }
        if budget.is_zero() {
            // De wachtgrens van deze buffer is al op: niet nog een verzoek erachteraan.
            self.late.fetch_add(1, Ordering::Relaxed);
            return None;
        }
        let start = Instant::now();
        if !self.settle(start + budget) {
            return None;
        }
        let mut out_stereo = stereo;
        let mut at = 0;
        while at < l.len() {
            let n = (l.len() - at).min(MAX_FRAMES);
            // SAFETY: de motor is aan de beurt tot hij het verzoek schrijft.
            unsafe {
                self.shm.audio(slot, 0)[..n].copy_from_slice(&l[at..at + n]);
                if stereo {
                    self.shm.audio(slot, 1)[..n].copy_from_slice(&r[at..at + n]);
                } else {
                    self.shm.audio(slot, 1)[..n].copy_from_slice(&l[at..at + n]);
                }
                if let Some((kl, kr)) = key {
                    self.shm.audio(slot, 4)[..n].copy_from_slice(&kl[at..at + n]);
                    self.shm.audio(slot, 5)[..n].copy_from_slice(&kr[at..at + n]);
                }
            }
            self.shm.key_channels(slot).store(if key.is_some() { 2 } else { 0 }, Ordering::Release);
            self.shm.in_channels(slot).store(if stereo { 2 } else { 1 }, Ordering::Release);
            self.shm.next(slot).store(0, Ordering::Release);
            self.shm.event_base(slot).store(at as u32, Ordering::Release);
            let gen = self.gen.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
            self.shm.request().store(pack(gen, slot as u16, n as u16), Ordering::Release);
            self.signal.post();
            loop {
                if self.shm.done().load(Ordering::Acquire) == gen {
                    break;
                }
                if start.elapsed() > budget {
                    self.late.fetch_add(1, Ordering::Relaxed);
                    return None;
                }
                std::hint::spin_loop();
            }
            let ch = self.shm.out_channels(slot).load(Ordering::Acquire);
            out_stereo = ch >= 2;
            unsafe {
                l[at..at + n].copy_from_slice(&self.shm.audio(slot, 2)[..n]);
                if out_stereo {
                    r[at..at + n].copy_from_slice(&self.shm.audio(slot, 3)[..n]);
                }
            }
            at += n;
        }
        Some(out_stereo)
    }
}

impl Bridge {
    /// Een rij plug-ins in deze host in één verzoek (stap 6b van docs/zware-sessies.md):
    /// de host geeft de uitgang van de een als ingang aan de volgende, en wordt maar één
    /// keer gewekt. Mag in de audiothread. Zoals `process`: None = ongemoeid (dan rekent
    /// de motor ze los, of niet).
    pub fn process_chain(&self, slots: &[usize], l: &mut [f32], r: &mut [f32], stereo: bool, budget: Duration) -> Option<bool> {
        let (&first, &last) = (slots.first()?, slots.last()?);
        if self.down.load(Ordering::Acquire) || slots.iter().any(|&s| s >= MAX_SLOTS || self.shm.ready(s).load(Ordering::Acquire) == 0) {
            return None;
        }
        if budget.is_zero() {
            self.late.fetch_add(1, Ordering::Relaxed);
            return None;
        }
        let start = Instant::now();
        if !self.settle(start + budget) {
            return None;
        }
        for w in slots.windows(2) {
            self.shm.next(w[0]).store(w[1] as u32 + 1, Ordering::Release);
        }
        self.shm.next(last).store(0, Ordering::Release);
        let mut out_stereo = stereo;
        let mut at = 0;
        while at < l.len() {
            let n = (l.len() - at).min(MAX_FRAMES);
            // SAFETY: de motor is aan de beurt tot hij het verzoek schrijft.
            unsafe {
                self.shm.audio(first, 0)[..n].copy_from_slice(&l[at..at + n]);
                self.shm.audio(first, 1)[..n].copy_from_slice(if stereo { &r[at..at + n] } else { &l[at..at + n] });
            }
            self.shm.in_channels(first).store(if stereo { 2 } else { 1 }, Ordering::Release);
            for &s in slots {
                self.shm.key_channels(s).store(0, Ordering::Release);
            }
            self.shm.event_base(first).store(at as u32, Ordering::Release);
            let gen = self.gen.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
            self.shm.request().store(pack(gen, first as u16, n as u16), Ordering::Release);
            self.signal.post();
            loop {
                if self.shm.done().load(Ordering::Acquire) == gen {
                    break;
                }
                if start.elapsed() > budget {
                    self.late.fetch_add(1, Ordering::Relaxed);
                    return None;
                }
                std::hint::spin_loop();
            }
            out_stereo = self.shm.out_channels(last).load(Ordering::Acquire) >= 2;
            unsafe {
                l[at..at + n].copy_from_slice(&self.shm.audio(last, 2)[..n]);
                if out_stereo {
                    r[at..at + n].copy_from_slice(&self.shm.audio(last, 3)[..n]);
                }
            }
            at += n;
        }
        Some(out_stereo)
    }
}

/// Alle hosts tegelijk (stap 6c van docs/zware-sessies.md). Per buffer zet de motor elke
/// keten klaar (`queue`), wekt elke host één keer (`kick`) en haalt de uitkomsten pas op
/// als hij ze nodig heeft (`collect`), met één wachtgrens voor de hele buffer. Terwijl de
/// hosts rekenen, mengt de motor de sporen zonder plug-ins. Alles mag in de audiothread.
impl Bridge {
    /// Een rij plug-ins (in deze host) klaarzetten voor de bundel van deze buffer: het
    /// geluid gaat naar het eerste vak. Geeft false als het niet kan (host weg, een vak
    /// nog niet geladen, buffer te groot, of een andere lengte dan de rest van de bundel);
    /// dan rekent de motor de keten zoals vroeger.
    pub fn queue(&self, slots: &[usize], l: &[f32], r: &[f32], stereo: bool) -> bool {
        let (Some(&first), Some(&last)) = (slots.first(), slots.last()) else { return false };
        let n = l.len();
        if n == 0 || n > MAX_FRAMES || slots.iter().any(|&s| s >= MAX_SLOTS) {
            return false;
        }
        // Het geluid gaat altijd naar het eerste vak: komt de keten niet in de bundel,
        // dan haalt `collect` het daar ongemoeid terug.
        // SAFETY: de motor is aan de beurt tot hij het verzoek schrijft.
        unsafe {
            self.shm.audio(first, 0)[..n].copy_from_slice(l);
            self.shm.audio(first, 1)[..n].copy_from_slice(if stereo { &r[..n] } else { l });
        }
        if self.down.load(Ordering::Acquire) || slots.iter().any(|&s| self.shm.ready(s).load(Ordering::Acquire) == 0) {
            return false;
        }
        let count = self.queued.load(Ordering::Relaxed) as usize;
        if count >= MAX_SLOTS || (count > 0 && self.queued_frames.load(Ordering::Relaxed) as usize != n) {
            return false;
        }
        for w in slots.windows(2) {
            self.shm.next(w[0]).store(w[1] as u32 + 1, Ordering::Release);
        }
        self.shm.next(last).store(0, Ordering::Release);
        self.shm.in_channels(first).store(if stereo { 2 } else { 1 }, Ordering::Release);
        for &s in slots {
            self.shm.key_channels(s).store(0, Ordering::Release);
        }
        self.shm.batch(count).store(first as u32, Ordering::Release);
        self.queued.store(count as u32 + 1, Ordering::Relaxed);
        self.queued_frames.store(n as u32, Ordering::Relaxed);
        true
    }

    /// Of de host verzoek `gen` (of een later) af heeft.
    fn reached(&self, gen: u32) -> bool {
        (self.shm.done().load(Ordering::Acquire).wrapping_sub(gen) as i32) >= 0
    }

    /// Ligt er nog een bundel bij de host, dan eerst wachten tot hij af is (hooguit tot
    /// `until`): een los verzoek erachteraan zou het bundelverzoek overschrijven. False =
    /// te laat (de bundel telt dan als te laat, de rest van de buffer gaat ongemoeid).
    fn settle(&self, until: Instant) -> bool {
        let gen = self.sent.load(Ordering::Relaxed);
        if gen == 0 {
            return true;
        }
        while !self.reached(gen) {
            if Instant::now() >= until {
                self.sent.store(0, Ordering::Relaxed);
                self.late.fetch_add(1, Ordering::Relaxed);
                return false;
            }
            std::hint::spin_loop();
        }
        true
    }

    /// De bundel versturen: één verzoek en één seintje. Niets klaar = niets.
    pub fn kick(&self) {
        let count = self.queued.swap(0, Ordering::Relaxed);
        if count == 0 {
            return;
        }
        let n = self.queued_frames.load(Ordering::Relaxed);
        let gen = self.gen.fetch_add(1, Ordering::Relaxed).wrapping_add(1).max(1);
        self.gen.store(gen, Ordering::Relaxed);
        self.sent.store(gen, Ordering::Relaxed);
        self.shm.request().store(pack(gen, BATCH | count as u16, n as u16), Ordering::Release);
        self.signal.post();
    }

    /// De uitkomst van een keten uit de verstuurde bundel in `l` (en `r`). Wacht tot de
    /// host de hele bundel af heeft, of tot `deadline` (None: de keten zat niet in de
    /// bundel). None = te laat, host weg of niet in de bundel: dan krijgt `l`/`r` het
    /// geluid van vóór de plug-ins terug (ongemoeid door).
    pub fn collect(&self, slots: &[usize], l: &mut [f32], r: &mut [f32], stereo: bool, deadline: Option<Instant>) -> Option<bool> {
        let (&first, &last) = (slots.first()?, slots.last()?);
        let n = l.len().min(MAX_FRAMES);
        let (l, r) = (&mut l[..n], &mut r[..n]);
        let gen = self.sent.load(Ordering::Relaxed);
        let mut ok = deadline.is_some() && gen != 0 && !self.down.load(Ordering::Acquire);
        let deadline = deadline.unwrap_or_else(Instant::now);
        while ok && !self.reached(gen) {
            if Instant::now() >= deadline {
                // Eén keer tellen per bundel, niet per spoor.
                if self.sent.swap(0, Ordering::Relaxed) != 0 {
                    self.late.fetch_add(1, Ordering::Relaxed);
                }
                ok = false;
                break;
            }
            std::hint::spin_loop();
        }
        // SAFETY: de host is klaar met de bundel (done), of we lezen alleen de ingang van
        // het eerste vak, waar de host nooit in schrijft.
        unsafe {
            if !ok {
                l.copy_from_slice(&self.shm.audio(first, 0)[..n]);
                if stereo {
                    r.copy_from_slice(&self.shm.audio(first, 1)[..n]);
                }
                return None;
            }
            let out_stereo = self.shm.out_channels(last).load(Ordering::Acquire) >= 2;
            l.copy_from_slice(&self.shm.audio(last, 2)[..n]);
            if out_stereo {
                r.copy_from_slice(&self.shm.audio(last, 3)[..n]);
            }
            Some(out_stereo)
        }
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::Release);
        self.shm.quit().store(1, Ordering::Release);
        self.signal.post();
        if let Some(mut p) = self.proc.lock().unwrap().take() {
            let _ = p.stdin.write_all(b"{\"cmd\":\"quit\"}\n");
            let t = Instant::now();
            while t.elapsed() < Duration::from_millis(500) {
                if matches!(p.child.try_wait(), Ok(Some(_))) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            let _ = p.child.kill();
            let _ = p.child.wait();
        }
        let _ = std::fs::remove_file(&self.shm_path);
    }
}

/// Zo lang mag de hoofdthread van de host stilstaan (zonder lopend verzoek) voor we hem
/// stoppen. Ruim: een plug-in met een eigen dialoog (bestand kiezen) houdt hem soms even
/// vast. `OHMYDAW_PLUGHOST_HANG_MS` voor testen.
fn hung(still: Duration, asking: bool, limit: Duration) -> bool {
    still > if asking { limit * 3 } else { limit }
}

fn hang_limit() -> Duration {
    std::env::var("OHMYDAW_PLUGHOST_HANG_MS").ok().and_then(|v| v.parse().ok()).map(Duration::from_millis).unwrap_or(Duration::from_secs(30))
}

/// Hoe ver het zoeken is: klaar, totaal (bestanden plus de AU-lijst) en het bestand van nu.
static SCAN_DONE: AtomicU32 = AtomicU32::new(0);
static SCAN_TOTAL: AtomicU32 = AtomicU32::new(0);
static SCAN_CURRENT: Mutex<String> = Mutex::new(String::new());
static SCAN_CANCEL: AtomicBool = AtomicBool::new(false);

/// De voortgang van het zoeken dat nu loopt: (klaar, totaal, bestand van nu).
pub fn scan_progress() -> (u32, u32, String) {
    let cur = SCAN_CURRENT.lock().map(|c| c.clone()).unwrap_or_default();
    (SCAN_DONE.load(Ordering::Relaxed), SCAN_TOTAL.load(Ordering::Relaxed), cur)
}

/// Het zoeken stoppen; wat al gevonden is, blijft.
pub fn scan_cancel() {
    SCAN_CANCEL.store(true, Ordering::Relaxed);
}

/// Zo lang mag het openen van één plug-in duren bij het zoeken. Een plug-in met een
/// licentiecontrole (iLok/PACE) wacht soms op een venster dat niemand beantwoordt; dan
/// slaan we hem over in plaats van eindeloos te wachten. `OHMYDAW_PLUGSCAN_MS` voor testen.
fn scan_limit() -> Duration {
    std::env::var("OHMYDAW_PLUGSCAN_MS").ok().and_then(|v| v.parse().ok()).map(Duration::from_millis).unwrap_or(Duration::from_secs(15))
}

/// Plug-ins zoeken, in een eigen proces (`exe --plugscan`). Crasht er een bij het openen,
/// of duurt één bestand langer dan `scan_limit`, dan staat die bij `failed` en gaat het
/// zoeken verder zonder hem; wat al gevonden was blijft en wordt niet opnieuw geopend.
pub fn scan(exe: &Path, extra: &[String]) -> (Vec<PluginInfo>, Vec<String>) {
    scan_with(exe, extra, &[]).map(|s| (s.plugins, s.failed)).unwrap_or_default()
}

/// Wat het zoeken gaf. `files`: elk bestand dat aan de beurt was (ook mislukt); wat er na
/// Stop niet in staat, is de volgende keer nog nieuw.
pub struct Scan {
    pub plugins: Vec<PluginInfo>,
    pub failed: Vec<String>,
    pub files: Vec<String>,
}

/// De lijst met bestanden om over te slaan gaat via een bestand: honderden paden passen op
/// Windows niet op een opdrachtregel (32 KB).
struct SkipFile(std::path::PathBuf);
impl Drop for SkipFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Zoals `scan`, maar slaat `known` over (bestanden die al in de lijst staan). Een fout als
/// het zoekproces niet wil starten.
pub fn scan_with(exe: &Path, extra: &[String], known: &[String]) -> Result<Scan, String> {
    static RUN: AtomicU32 = AtomicU32::new(0);
    let skip_file = SkipFile(std::env::temp_dir().join(format!("ohmydaw-scan-{}-{}.json", std::process::id(), RUN.fetch_add(1, Ordering::Relaxed))));
    let mut found: Vec<PluginInfo> = vec![];
    let mut failed: Vec<String> = vec![];
    // Bestanden die al klaar zijn (gevonden of mislukt): de volgende ronde slaat ze over.
    let mut done: Vec<String> = vec![];
    let limit = scan_limit();
    SCAN_DONE.store(0, Ordering::Relaxed);
    SCAN_TOTAL.store(0, Ordering::Relaxed);
    SCAN_CANCEL.store(false, Ordering::Relaxed);
    let mut cancelled = false;
    for _ in 0..256 {
        let mut cmd = Proc::new(exe);
        let skip: Vec<&String> = known.iter().chain(failed.iter()).chain(done.iter()).collect();
        std::fs::write(&skip_file.0, serde_json::to_vec(&skip).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        cmd.arg("--plugscan").arg(format!("--skipfile={}", skip_file.0.to_string_lossy())).args(extra);
        let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::null()).stdin(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let stdout = child.stdout.take().expect("stdout");
        // Lezen in een eigen thread, zodat we op een hangend bestand kunnen wachten met een grens.
        let (tx, rx) = mpsc::channel::<String>();
        let reader = std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let mut current: Option<String> = None;
        let mut ended = false;
        let mut last = Instant::now();
        loop {
            // Kort wachten, zodat stoppen meteen werkt; de grens per bestand telt vanaf het laatste bericht.
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(line) => {
                    last = Instant::now();
                    let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                    if let Some(n) = v.get("total").and_then(|x| x.as_u64()) {
                        // De eerste ronde kent het totaal; latere rondes slaan over wat al klaar is.
                        if SCAN_TOTAL.load(Ordering::Relaxed) == 0 {
                            SCAN_TOTAL.store(n as u32, Ordering::Relaxed);
                        }
                    } else if let Some(p) = v.get("scanning").and_then(|x| x.as_str()) {
                        current = Some(p.to_string());
                        if let Ok(mut c) = SCAN_CURRENT.lock() {
                            *c = p.to_string();
                        }
                    } else if let Some(list) = v.get("found") {
                        if let Ok(mut l) = serde_json::from_value::<Vec<PluginInfo>>(list.clone()) {
                            found.append(&mut l);
                        }
                        if let Some(p) = current.take() {
                            done.push(p);
                        }
                        SCAN_DONE.fetch_add(1, Ordering::Relaxed);
                    } else if let Some(p) = v.get("failed").and_then(|x| x.as_str()) {
                        failed.push(p.to_string());
                        current = None;
                        SCAN_DONE.fetch_add(1, Ordering::Relaxed);
                    } else if v.get("end").is_some() {
                        ended = true;
                    }
                }
                // Het proces is klaar (of gecrasht): de lezer stopt.
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if SCAN_CANCEL.load(Ordering::Relaxed) {
                        cancelled = true;
                        let _ = child.kill();
                        break;
                    }
                    // Eén bestand duurt te lang: stoppen en dat bestand overslaan.
                    // (Zonder bestand is hij nog mappen aan het doorlopen: dat mag duren.)
                    if current.is_some() && last.elapsed() > limit {
                        let _ = child.kill();
                        break;
                    }
                }
            }
        }
        let _ = child.wait();
        let _ = reader.join();
        if ended || cancelled {
            break;
        }
        match current {
            // Gecrasht of te traag bij dit bestand: overslaan en verder.
            Some(p) => {
                failed.push(p);
                SCAN_DONE.fetch_add(1, Ordering::Relaxed);
            }
            None => break,
        }
    }
    found.sort_by(|a, b| a.vendor.cmp(&b.vendor).then(a.name.cmp(&b.name)));
    found.dedup_by(|a, b| a.path == b.path && a.id == b.id);
    let files = done.into_iter().chain(failed.iter().cloned()).collect();
    Ok(Scan { plugins: found, failed, files })
}

#[cfg(test)]
mod hang_tests {
    use super::*;

    #[test]
    fn een_hangende_host_stopt_ook_als_er_vragen_lopen() {
        let l = Duration::from_secs(30);
        assert!(!hung(Duration::from_secs(29), false, l));
        assert!(hung(Duration::from_secs(31), false, l));
        // Laden mag 30 s duren (load_into), dus met een vraag ruimer.
        assert!(!hung(Duration::from_secs(60), true, l));
        assert!(hung(Duration::from_secs(91), true, l), "vragen mogen hem niet eindeloos in leven houden");
    }
}
