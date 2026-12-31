//! Closes a program in, with all that it starts: it sees the system and what is named, writes only where that is said, and
//! has one way to the network. It lives on when the process ends that started it. How it is found again, and
//! ended, is a matter of the program itself.

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
compile_error!("There is no sandbox for this system");

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(any(windows, test))]
mod refused;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

use std::path::{Path, PathBuf};

use loft_resident::problem::Result;

#[cfg(target_os = "linux")]
use linux as own;
#[cfg(target_os = "macos")]
use macos as own;
#[cfg(windows)]
use windows as own;

/// Whether something can be closed within what may be read.
pub const CLOSES_WITHIN: bool = cfg!(unix);

pub use own::check;
#[cfg(unix)]
pub use unix::{can_give, direct, left_out, not_started, start, traceless};
#[cfg(windows)]
pub use windows::{
    Listening, call, can_give, is_held, is_in_here, left_out, listening, pipe, proxy_port, say_into, set_up, start,
    take_down, who,
};

/// Whether the ports in the sandbox are its own, and not among all others of the computer.
pub const HAS_OWN_NETWORK: bool = cfg!(target_os = "linux");

/// What is closed in, and what it is shown beside the system.
pub struct Sandbox<'a> {
    /// What is started. On Windows it is this same program or a copy of it, and cannot be replaced meanwhile.
    pub program: &'a Path,
    /// Its home folder, where it begins and may write.
    pub home: &'a Path,
    /// A folder for what is there for a while, where it may write too.
    pub tmp: &'a Path,
    /// A folder of programs that it may start.
    pub programs: &'a Path,
    /// Those of the person, and files. Of several that hold a path the narrowest counts, and of two that are the same the
    /// later one. One that is gone is left out.
    pub folders: Vec<Folder<'a>>,
    /// The socket by which it reaches the network. It may call whoever listens in the same folder, so that has nothing else.
    #[cfg(unix)]
    pub out: &'a Path,
    /// Where it looks for programs.
    pub path: &'a str,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Folder<'a> {
    pub path: &'a Path,
    pub access: Access,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Access {
    Write,
    Read,
    /// It is closed, though something wider is not. Not within a folder where it may write: there it could be moved to where
    /// it is open. Windows has no such thing.
    None,
}

/// How a direct sandboxed command reaches the network.
#[cfg(unix)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Network {
    /// No network access at all.
    None,
    /// The computer's own network.
    Open,
}

/// A single command run directly inside the OS sandbox.
#[cfg(unix)]
pub struct Run<'a> {
    /// This program itself, used for sandbox process cleanup on macOS.
    pub program: &'a Path,
    /// Where the command begins.
    pub cwd: &'a Path,
    /// Temporary folder where the command may write.
    pub tmp: &'a Path,
    /// Folders and files with their access rules. The narrowest rule counts.
    pub folders: Vec<Folder<'a>>,
    /// Specific Unix domain sockets prepared by Loft (SSH, SOPS, GPG, Git signing) that may be connected to.
    pub extra_sockets: Vec<PathBuf>,
    pub network: Network,
    /// When true, writes inside writable folders are discarded (overlay on Linux, read-only elsewhere).
    pub read_only: bool,
    /// Environment variables passed to the command.
    pub env: Vec<(String, String)>,
}

/// What the program has to know of where it is.
pub struct Inside {
    /// Where its `tmp` is in there.
    pub tmp: PathBuf,
    /// The port at which all in there look for a proxy. The program listens on it, and leads to `out`. On Windows it is
    /// the proxy itself that listens there, outside: then this is one that it may have.
    pub port: u16,
}

/// To be called before all else by a program that has a sandbox: on Windows it is started for some of that itself. Answers
/// what to end with then.
pub fn dispatch() -> Option<i32> {
    #[cfg(windows)]
    return windows::dispatch();
    #[cfg(unix)]
    None
}

impl Sandbox<'_> {
    pub fn inside(&self) -> Result<Inside> {
        Ok(Inside {
            tmp: own::tmp_inside(self),
            port: own::proxy_port()?,
        })
    }
}
