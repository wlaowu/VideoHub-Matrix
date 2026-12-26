//! The host handles core lifecycle notices. Accept only static labels, never
//! arbitrary payloads, credentials or local paths.
use std::sync::OnceLock;

pub struct Event {
    pub module: &'static str,
    pub name: &'static str,
}

impl Event {
    pub fn new(module: &'static str, name: &'static str) -> Self {
        Self { module, name }
    }
}

static SINK: OnceLock<fn(Event)> = OnceLock::new();

pub fn set_sink(sink: fn(Event)) {
    let _ = SINK.set(sink);
}

pub fn emit(event: Event) {
    if let Some(sink) = SINK.get() {
        sink(event);
    }
}
