//! All that each system does in its own way.

#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod own;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod own;
#[cfg(windows)]
#[path = "windows.rs"]
mod own;
#[cfg(unix)]
mod unix;

pub use own::*;

/// Shows others that this is the one that runs, or that it is replaced, for as long as somebody has it.
pub struct Held(#[expect(dead_code, reason = "it only has to stay open")] Option<std::fs::File>);

/// Whether a disk may grow while its machine runs, and memory may be there later that takes nothing until then.
pub const GROWS_LIVE: bool = cfg!(not(windows));

/// Of the drive that the machines of a person's own computer are on, in bytes. The person needs the rest.
#[cfg(not(target_os = "linux"))]
const KEEPS_FREE_FOR_A_PERSON: u64 = 20 * 1024 * 1024 * 1024;

/// Half of a computer, as somebody works at it.
#[cfg(not(target_os = "linux"))]
fn half() -> crate::protocol::Together {
    let threads = std::thread::available_parallelism().map_or(2, usize::from);
    let half_of_memory = loft_resident::vitals::memory() / 2 / (1024 * 1024 * 1024) * 1024;
    crate::protocol::Together {
        cpus: Some(i64::try_from(threads.div_ceil(2)).unwrap_or(1)),
        memory_mb: i64::try_from(half_of_memory).ok(),
        disk_gb: None,
    }
}
