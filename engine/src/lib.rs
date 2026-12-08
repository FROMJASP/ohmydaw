//! De geluidsmotor van makemusic.
//!
//! Rekenwerk (tempo, klik, uitlijning) staat los van het geluidsapparaat, zodat
//! het met gewone tests te controleren is zonder dat er iets klinkt.

pub mod align;
pub mod ara;
pub mod arrange;
pub mod capture;
pub mod chnames;
pub mod click;
pub mod devices;
pub mod disk;
pub mod edit;
pub mod engine;
pub mod fx;
pub mod fxmeter;
pub mod instrument;
pub mod link;
pub mod loudness;
pub mod midictl;
pub mod midifx;
pub mod midiin;
pub mod monitor;
pub mod pitchedit;
pub mod playback;
pub mod pool;
pub mod recfile;
pub mod sampler;
pub mod hwinsert;
pub mod scope;
pub mod scrub;
pub mod spectral;
pub use ohmydaw_plugins::rt;
/// Een parameter van een plug-in van anderen voor automation (docs/automation-modes.md).
pub use ohmydaw_plugins::proto::ParamInfo as PluginParam;
pub mod synth;
pub mod tap;
pub mod tempo;
pub mod stretch;
pub mod transients;
pub mod varispeed;

pub use engine::{Engine, EngineConfig, Recording, RunningInfo, Status};
