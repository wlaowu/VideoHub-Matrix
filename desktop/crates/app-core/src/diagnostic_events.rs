//! Diagnostic events emitted by core operations. The desktop host owns persistence and redaction.
use serde_json::Value;
use std::{cell::RefCell, sync::OnceLock, time::Instant};

pub struct Event {
    pub module: &'static str,
    pub name: &'static str,
    pub elapsed_ms: Option<u64>,
    pub error_code: Option<String>,
    pub diagnostic: Option<String>,
    pub correlation_id: Option<String>,
    pub warning: bool,
    pub data: Value,
}

impl Event {
    pub fn new(module: &'static str, name: &'static str) -> Self {
        Self {
            module,
            name,
            elapsed_ms: None,
            error_code: None,
            diagnostic: None,
            correlation_id: None,
            warning: false,
            data: Value::Null,
        }
    }

    pub fn elapsed(&mut self, started: Instant) {
        self.elapsed_ms = Some(started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64);
    }

    pub fn failure(&mut self, code: impl Into<String>, diagnostic: Option<String>) {
        self.error_code = Some(code.into());
        self.diagnostic = diagnostic;
    }
}

static SINK: OnceLock<fn(Event)> = OnceLock::new();

pub fn set_sink(sink: fn(Event)) {
    let _ = SINK.set(sink);
}

thread_local! {
    static TASK_ID: RefCell<Option<String>> = const { RefCell::new(None) };
}

pub(crate) fn in_task<T>(task_id: &str, run: impl FnOnce() -> T) -> T {
    struct Restore(Option<String>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TASK_ID.with(|id| id.replace(self.0.take()));
        }
    }
    let _restore = Restore(TASK_ID.with(|id| id.replace(Some(task_id.to_owned()))));
    run()
}

pub fn emit(mut event: Event) {
    if let Some(sink) = SINK.get() {
        if event.correlation_id.is_none() {
            event.correlation_id = TASK_ID.with(|id| id.borrow().clone());
        }
        sink(event);
    }
}
