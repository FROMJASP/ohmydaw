//! Print de kanaalnamen van elke geluidskaart, zoals de motor ze aan het scherm geeft (docs/channelnames.md).
//! `cargo run -p ohmydaw-engine --example channames` (Windows met ASIO: `--features asio`). Draait ook in CI;
//! zonder kaart (de runners) print hij alleen de hosts.

use cpal::traits::{DeviceTrait, HostTrait};
use ohmydaw_engine::chnames::channel_names;

fn main() {
    for host_id in cpal::available_hosts() {
        println!("host {}", host_id.name());
        let Ok(host) = cpal::host_from_id(host_id) else { continue };
        let Ok(devices) = host.devices() else { continue };
        for d in devices {
            let Ok(id) = d.id() else { continue };
            let name = d.description().map(|x| x.name().to_string()).unwrap_or_default();
            // De standaardformaten vragen laadt bij ASIO de driver; pas daarna kent de SDK de kanalen.
            let ins = d.default_input_config().map(|c| c.channels()).unwrap_or(0);
            let outs = d.default_output_config().map(|c| c.channels()).unwrap_or(0);
            println!("  {name} [{id}] {ins} in / {outs} out");
            for (input, count) in [(true, ins), (false, outs)] {
                for (i, n) in channel_names(&id.to_string(), input, count).iter().enumerate() {
                    let n = if n.is_empty() { "(no name)" } else { n.as_str() };
                    println!("    {} {:>3}  {n}", if input { "in " } else { "out" }, i + 1);
                }
            }
        }
    }
}
