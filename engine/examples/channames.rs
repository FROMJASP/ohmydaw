//! Print de kanaalnamen van elke geluidskaart, zoals de motor ze aan het scherm geeft.
//! `cargo run -p ohmydaw-engine --example channames`

use ohmydaw_engine::{chnames::channel_names, devices};

fn main() {
    for d in devices::list() {
        println!("{} [{}] {} in / {} out", d.name, d.id, d.input_channels, d.output_channels);
        for (input, count) in [(true, d.input_channels), (false, d.output_channels)] {
            let names = channel_names(&d.id, input, count);
            for (i, n) in names.iter().enumerate() {
                let n = if n.is_empty() { "(geen naam)" } else { n.as_str() };
                println!("  {} {:>3}  {n}", if input { "in " } else { "out" }, i + 1);
            }
        }
    }
}
