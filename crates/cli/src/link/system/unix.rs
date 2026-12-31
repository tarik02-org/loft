//! What macOS and Linux have in common.

use std::io;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::Child;

use loft_resident::files::{gone, real};
use loft_resident::problem::{Problem, Result};
use loft_sandbox::{Access, Folder, Sandbox};
use serde::{Deserialize, Serialize};
use tokio::signal::unix::{SignalKind, signal};

use super::{Closing, folders_of};
use crate::link::place::Place;

pub type Stream = tokio::net::UnixStream;

/// What the door needs to know, as its one argument.
#[derive(Serialize, Deserialize)]
pub struct Door {
    pub digest: String,
    pub tickets: String,
    pub home: PathBuf,
    pub tmp: PathBuf,
    pub programs: PathBuf,
    /// Where the proxy outside listens, and the port by which it is reached inside.
    pub out: PathBuf,
    pub port: u16,
}

/// What the computer calls itself, as the first name for it in Loft.
pub fn name() -> String {
    let name = rustix::system::uname().nodename().to_string_lossy().into_owned();
    name.strip_suffix(".local").unwrap_or(&name).to_owned()
}

/// systemd and launchd write down what a service says.
pub fn keep_log(_place: &Place) -> Result<()> {
    Ok(())
}

pub fn refuse_root() -> Result<()> {
    if rustix::process::geteuid().is_root() {
        return Err(Problem::said("Loft Link can't run as root. Run it as a normal user"));
    }
    Ok(())
}

pub fn listen(path: &Path) -> io::Result<tokio::net::UnixListener> {
    gone(std::fs::remove_file(path))?;
    tokio::net::UnixListener::bind(path)
}

pub async fn connect(path: &Path) -> io::Result<Stream> {
    Stream::connect(path).await
}

pub async fn to_door(place: &Place) -> io::Result<Stream> {
    connect(&place.door()).await
}

/// Where the proxy waits for what is in the sandbox.
pub fn proxy(place: &Place) -> Result<tokio::net::UnixListener> {
    let path = place.out();
    listen(&path).map_err(|error| Problem::at(&path, error))
}

/// Has the sandbox be possible here, or says what a person can do for that.
pub fn prepare() -> Result<()> {
    loft_sandbox::check()
}

/// What `prepare` did to the computer.
pub fn take_down() -> Result<()> {
    Ok(())
}

pub async fn asked_to_end() -> io::Result<()> {
    let (mut end, mut interrupt) = (signal(SignalKind::terminate())?, signal(SignalKind::interrupt())?);
    tokio::select! {
        _ = end.recv() => {}
        _ = interrupt.recv() => {}
    }
    Ok(())
}

/// Does something with the sandbox that these rules make.
pub fn sandbox_of<A>(closing: &Closing<'_>, tmp: &Path, make: impl FnOnce(&Sandbox<'_>) -> Result<A>) -> Result<A> {
    let place = closing.place;
    // Nobody sees what is its own, but for what the sandbox has of it. Where a link leads there, that too.
    let root = place.loft.root();
    let own = [root.to_owned(), real(root).unwrap_or_else(|_| root.to_owned())];
    let folders = folders_of(closing).chain(own.iter().map(|path| Folder {
        path,
        access: Access::None,
    }));
    make(&Sandbox {
        program: closing.program,
        home: &place.home(),
        tmp,
        programs: &place.programs(),
        folders: folders.collect(),
        out: &place.out(),
        path: closing.path,
    })
}

/// Starts a sandbox with its door, which lives on when this process ends.
pub fn start(closing: &Closing<'_>) -> Result<(Child, PathBuf)> {
    let place = closing.place;
    let door = place.door();
    gone(std::fs::remove_file(&door)).map_err(|error| Problem::at(&door, error))?;
    let tmp = place.tmp();
    let log = tmp.join("door.log");
    let listening = UnixListener::bind(&door).map_err(|error| Problem::at(&door, error))?;
    // It is opened out here and handed in, so nothing in there can put another one in its place. This process has to let
    // go of it: both would take who comes, and only the door answers.
    let child = sandbox_of(closing, &tmp, |sandbox| {
        let inside = sandbox.inside()?;
        let about = serde_json::to_string(&Door {
            digest: closing.digest.into(),
            tickets: closing.tickets.into(),
            home: place.home(),
            tmp: inside.tmp.clone(),
            programs: place.programs(),
            out: place.out(),
            port: inside.port,
        })?;
        loft_sandbox::start(
            sandbox,
            &inside,
            &["link", "door", &about],
            OwnedFd::from(listening),
            &log,
        )
    })?;
    Ok((child, log))
}
