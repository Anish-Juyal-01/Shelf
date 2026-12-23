//! Launcher readers. Each reads one launcher's local install data; they never log in, call store APIs or touch game
//! folders beyond checking they exist.

pub mod epic;
pub mod file_stores;
pub mod installed_apps;
pub mod registry_stores;
pub mod steam;
pub mod uninstall;

use crate::model::{SourceKind, SourceResult};
use crate::platform::SystemContext;

pub trait SourceReader: Send + Sync {
    fn kind(&self) -> SourceKind;
    fn read(&self, ctx: &SystemContext) -> SourceResult;
}

/// Every launcher reader, in the order the UI lists them.
pub fn all() -> Vec<Box<dyn SourceReader>> {
    use registry_stores::*;
    vec![
        Box::new(steam::SteamReader),
        Box::new(epic::EpicReader),
        Box::new(GogReader),
        Box::new(EaReader),
        Box::new(UbisoftReader),
        Box::new(RockstarReader),
        Box::new(BattleNetReader),
        Box::new(RiotReader),
        Box::new(HoYoPlayReader),
        Box::new(file_stores::XboxReader),
        Box::new(file_stores::ItchReader),
        Box::new(file_stores::AmazonReader),
        Box::new(installed_apps::InstalledAppsReader),
    ]
}

const READER_THREAD: &str = "launcher reader";

/// Call once at startup. A crash ends the program, as it would leave Shelf half working (tracking dead, a scan that never
/// finishes) — except in a launcher reader, which only costs that launcher (see [`read_with`]).
pub fn exit_on_crash_outside_readers() {
    let report = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |crash| {
        report(crash);
        if std::thread::current().name() != Some(READER_THREAD) {
            std::process::abort();
        }
    }));
}

/// Every launcher's games (see [`read_with`]).
pub fn read_all(ctx: &SystemContext) -> Vec<SourceResult> {
    read_with(&all(), ctx)
}

/// Runs the readers in parallel; one that panics is reported as unreadable instead of breaking the rest.
pub fn read_with(readers: &[Box<dyn SourceReader>], ctx: &SystemContext) -> Vec<SourceResult> {
    std::thread::scope(|s| {
        let read = |r| std::thread::Builder::new().name(READER_THREAD.into()).spawn_scoped(s, move || SourceReader::read(r, ctx)).expect("reader thread");
        let handles: Vec<_> = readers.iter().map(|r| (r.kind(), read(r.as_ref()))).collect();
        handles
            .into_iter()
            .map(|(kind, h)| h.join().unwrap_or_else(|_| SourceResult::unreadable(kind, "Couldn't read: the reader failed")))
            .collect()
    })
}
