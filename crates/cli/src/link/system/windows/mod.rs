//! Windows: named pipes, for whoever is at the computer and for the door.

mod door;
mod doorstep;

use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::Arc;
use std::time::Duration;

use data_encoding::HEXLOWER;
use loft_resident::problem::{Problem, Result};
use loft_resident::update::take;
use loft_sandbox::{Listening, Sandbox, is_held, listening, pipe};
use ring::digest::{SHA256, digest};
use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeServer};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Mutex;
use tokio::time::sleep;

use super::{Closing, Connection, ask_door, folders_of};
use crate::link::keeper::Keeper;
use crate::link::place::Place;
use crate::link::words::Closed;
use door::Door;

pub use door::door;
pub use doorstep::to_door;

pub type Stream = Box<dyn Connection>;

/// All that wait at a pipe are led in by now.
const BUSY: i32 = 231;

/// Pipes are in no folder, so each has the path in its name at which others have their socket.
fn name_of(path: &Path) -> String {
    let digest = digest(&SHA256, path.as_os_str().as_encoded_bytes());
    format!(r"\\.\pipe\loft-link-{}", HEXLOWER.encode(&digest.as_ref()[..12]))
}

pub fn name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows".into())
}

/// Has all that this process says of problems go to the log. A task has nobody who would write it down.
pub fn keep_log(place: &Place) -> Result<()> {
    loft_sandbox::say_into(&place.log()).map_err(|error| Problem::at(&place.log(), error))
}

pub fn refuse_root() -> Result<()> {
    Ok(())
}

/// Has the sandbox be possible here. Windows asks the person for an administrator, if that was not so.
pub fn prepare() -> Result<()> {
    loft_sandbox::check().or_else(|_| loft_sandbox::set_up())
}

/// What `prepare` did to the computer.
pub fn take_down() -> Result<()> {
    loft_sandbox::take_down()
}

/// Nobody can have it leave nothing here: the user of the sandbox writes where the folders let them, and for all at once.
pub fn before_traceless(_keeper: &Keeper) -> Option<Vec<String>> {
    None
}

pub async fn serve_traceless(_keeper: Arc<Keeper>) -> Result<()> {
    std::future::pending().await
}

/// The sandbox has one user here, so what one of two may read the other one may too.
pub fn reader(_keeper: &Keeper, _program: &str, _token: &str) -> Result<Stream> {
    Err(Problem::said("Files outside the sandbox can't be read on Windows"))
}

pub struct Listener {
    name: String,
    /// The pipe to which the next one comes.
    next: Mutex<Option<NamedPipeServer>>,
}

/// For this user alone.
pub fn listen(path: &Path) -> io::Result<Listener> {
    let name = name_of(path);
    let next = Mutex::new(Some(pipe(&name, true, None)?));
    Ok(Listener { name, next })
}

impl Listener {
    pub async fn accept(&self) -> io::Result<(Stream, ())> {
        let mut next = self.next.lock().await;
        let one = match next.take() {
            Some(one) => one,
            None => pipe(&self.name, false, None)?,
        };
        one.connect().await?;
        *next = pipe(&self.name, false, None).ok();
        Ok((Box::new(one), ()))
    }
}

pub async fn connect(path: &Path) -> io::Result<Stream> {
    let name = name_of(path);
    loop {
        match ClientOptions::new().open(&name) {
            Ok(one) => return Ok(Box::new(one)),
            Err(error) if error.raw_os_error() == Some(BUSY) => sleep(Duration::from_millis(10)).await,
            Err(error) => return Err(error),
        }
    }
}

/// Where the proxy waits for what is in the sandbox: on a port that a sandbox from before goes on to know.
pub fn proxy(place: &Place) -> Result<TcpListener> {
    let path = place.out();
    let at = |port: u16| {
        let listening = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, port))?;
        listening.set_nonblocking(true)?;
        TcpListener::from_std(listening)
    };
    if let Some(port) = port_of(&path) {
        match at(port) {
            Ok(listening) => return Ok(listening),
            Err(error) if is_held(&place.mark()) => {
                return Err(Problem::said(format!("The port {port} for the network: {error}")));
            }
            Err(_) => {}
        }
    }
    let port = loft_sandbox::proxy_port()?;
    let listening = at(port)?;
    std::fs::write(&path, port.to_string()).map_err(|error| Problem::at(&path, error))?;
    Ok(listening)
}

fn port_of(path: &Path) -> Option<u16> {
    std::fs::read_to_string(path).ok()?.trim().parse().ok()
}

pub async fn asked_to_end() -> io::Result<()> {
    tokio::signal::ctrl_c().await
}

/// As long as a sandbox is there, nobody can put another file in the place of the one that it runs from. So it has one of
/// its own, and a newer program can come while commands run.
fn copy_of(program: &Path, place: &Place) -> Result<PathBuf> {
    let bytes = std::fs::read(program).map_err(|error| Problem::at(program, error))?;
    let sha256 = HEXLOWER.encode(digest(&SHA256, &bytes).as_ref());
    let copy = place.copy(&sha256);
    if !copy.exists() {
        take(&bytes, &sha256, &copy)?;
    }
    let all = copy
        .parent()
        .into_iter()
        .flat_map(std::fs::read_dir)
        .flatten()
        .flatten();
    for other in all.filter(|one| one.file_name().to_string_lossy().starts_with("sandbox-")) {
        if other.path() != copy {
            // Windows keeps one that still runs.
            let _ = std::fs::remove_file(other.path());
        }
    }
    Ok(copy)
}

/// Starts a sandbox with its door, which lives on when this process ends.
pub fn start(closing: &Closing<'_>) -> Result<(Child, PathBuf)> {
    let place = closing.place;
    let (home, tmp, programs) = (place.home(), place.tmp(), place.programs());
    let program = copy_of(closing.program, place)?;
    let sandbox = Sandbox {
        program: &program,
        home: &home,
        tmp: &tmp,
        programs: &programs,
        folders: folders_of(closing).collect(),
        path: closing.path,
    };
    let port = port_of(&place.out()).ok_or_else(|| Problem::said("The way to the network is not there yet"))?;
    let inside = loft_sandbox::Inside { tmp: tmp.clone(), port };
    let about = serde_json::to_string(&Door {
        digest: closing.digest.into(),
        tickets: closing.tickets.into(),
        home: home.clone(),
        tmp: tmp.clone(),
        programs: programs.clone(),
        pipe: name_of(&place.door()),
    })?;
    // Those that wait are of a door from before.
    doorstep::clear(place)?;
    let log = tmp.join("door.log");
    let child = loft_sandbox::start(&sandbox, &inside, &["link", "door", &about], &log, &place.mark())?;
    Ok((child, log))
}

/// Its ports are among those of all others here, so only one is reached at which somebody listens who is in there.
pub async fn reach(place: &Place, port: u16) -> std::result::Result<Box<dyn Connection>, Closed> {
    let found = listening(port).map_err(|_| Closed::Trouble)?;
    for to in [IpAddr::from(Ipv4Addr::LOCALHOST), Ipv6Addr::LOCALHOST.into()] {
        let Some(process) = answering(&found, to) else { continue };
        let (_, said) = ask_door(place, &format!("owns {process}")).await?;
        if said == "yes"
            && let Ok(one) = TcpStream::connect((to, port)).await
        {
            return Ok(Box::new(one));
        }
    }
    Err(Closed::Nobody)
}

/// To whom Windows leads one who calls this address: to who listens there and nowhere else, before one who listens on
/// all.
fn answering(found: &[Listening], to: IpAddr) -> Option<u32> {
    let exact = found.iter().find(|one| one.at == to);
    let of_all = || {
        found
            .iter()
            .find(|one| one.at.is_unspecified() && one.at.is_ipv4() == to.is_ipv4())
    };
    exact.or_else(of_all).map(|one| one.process)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_whom_an_address_leads_to() {
        let on = |at: &str, process| Listening {
            at: at.parse().unwrap(),
            process,
        };
        let four = IpAddr::from(Ipv4Addr::LOCALHOST);
        let all = [on("0.0.0.0", 1), on("127.0.0.1", 2), on("::", 3)];
        assert_eq!(answering(&all, four), Some(2));
        assert_eq!(answering(&all[..1], four), Some(1));
        assert_eq!(answering(&all, Ipv6Addr::LOCALHOST.into()), Some(3));
        assert_eq!(answering(&all[2..], four), None);
    }
}
