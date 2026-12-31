//! All that is not the same on each system. The rest of the program asks for it here, and names no system.

#[cfg(unix)]
mod door;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
mod running;
#[cfg(unix)]
mod traceless;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

use std::io::{self, ErrorKind};
use std::path::Path;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::link::config::{Access, Rules};
use crate::link::place::Place;
use crate::link::words::Closed;

#[cfg(target_os = "linux")]
pub use linux::reach;
#[cfg(windows)]
pub use windows::{
    Stream, asked_to_end, before_traceless, connect, door, keep_log, listen, name, prepare, proxy, reach, reader,
    refuse_root, serve_traceless, start, take_down, to_door,
};
#[cfg(unix)]
pub use {
    door::door,
    traceless::{ask as ask_traceless, before as before_traceless, reader, serve as serve_traceless},
    unix::{
        Stream, asked_to_end, connect, keep_log, listen, name, prepare, proxy, refuse_root, start, take_down, to_door,
    },
};
#[cfg(target_os = "macos")]
pub use {macos::reach, traceless::within};

pub use loft_sandbox::{HAS_OWN_NETWORK, check};

/// Whether there can be a `reader`.
pub const READS_BESIDE: bool = cfg!(unix);

/// Whether what listens in the sandbox can be reached.
pub const PORTS: bool = true;

/// Both ways, as bytes.
pub trait Connection: AsyncRead + AsyncWrite + Unpin + Send {}
impl<One: AsyncRead + AsyncWrite + Unpin + Send> Connection for One {}

/// Says one line at the door and hears one. What comes after that is of whom the door leads to.
pub async fn ask_door(place: &Place, words: &str) -> std::result::Result<(Stream, String), Closed> {
    let asking = async {
        let mut one = to_door(place).await?;
        one.write_all(format!("{words}\n").as_bytes()).await?;
        let mut line = Vec::new();
        while !line.ends_with(b"\n") && line.len() < 16 {
            line.push(one.read_u8().await?);
        }
        Ok((one, String::from_utf8_lossy(&line).trim_end().to_owned()))
    };
    asking.await.map_err(|error| {
        if is_shut(&error) {
            Closed::Nobody
        } else {
            // Also the door of a version before this one, which does not know the word.
            Closed::Trouble
        }
    })
}

/// Whether there is no sandbox behind a door.
pub fn is_shut(error: &io::Error) -> bool {
    [ErrorKind::NotFound, ErrorKind::ConnectionRefused].contains(&error.kind())
}

/// What a sandbox is made of.
pub struct Closing<'a> {
    pub program: &'a Path,
    pub place: &'a Place,
    /// Of the folders, those that are what they were when they were chosen.
    pub rules: &'a Rules,
    pub path: &'a str,
    /// Says which rules it was made by, but for tickets.
    pub digest: &'a str,
    /// Says which tickets it has. They are among the folders of the rules.
    pub tickets: &'a str,
}

fn folders_of<'a>(closing: &'a Closing<'_>) -> impl Iterator<Item = loft_sandbox::Folder<'a>> {
    closing.rules.folders.iter().map(|one| loft_sandbox::Folder {
        path: &one.path,
        access: match one.access {
            Access::Write => loft_sandbox::Access::Write,
            Access::Read => loft_sandbox::Access::Read,
            Access::None => loft_sandbox::Access::None,
        },
    })
}

/// What the door is told when it starts, and says to who asks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Inside {
    pub digest: String,
    pub tickets: String,
    /// The commands that go on without a connection.
    pub running: usize,
}
