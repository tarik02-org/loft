//! macOS: rules for its own sandbox.

use std::collections::BTreeSet;
use std::io;
use std::net::{Ipv4Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::Command;

use loft_resident::problem::{Problem, Result};

use crate::unix::{self, environment, folder_of};
use crate::{Access, Folder, Sandbox};

const SEEN: [&str; 13] = [
    "/usr",
    "/bin",
    "/sbin",
    "/opt",
    "/nix",
    "/System",
    "/Library",
    "/private/etc",
    "/private/var/select",
    "/private/var/db/dyld",
    "/private/var/db/timezone",
    "/private/var/db/xcode_select_link",
    "/Applications/Xcode.app",
];

/// The services of the system that programs ask by themselves. None of them opens a file, starts a program or has secrets.
const SERVICES: [&str; 8] = [
    "com.apple.system.opendirectoryd.libinfo",
    "com.apple.system.opendirectoryd.membership",
    "com.apple.system.logger",
    "com.apple.system.notification_center",
    "com.apple.logd",
    "com.apple.bsd.dirhelper",
    "com.apple.FSEvents",
    "com.apple.trustd",
];

/// There is one network for all on macOS, so it has to be a port that nobody else has.
pub fn proxy_port() -> Result<u16> {
    Ok(TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?.local_addr()?.port())
}

pub fn tmp_inside(sandbox: &Sandbox<'_>) -> PathBuf {
    sandbox.tmp.into()
}

/// The sandbox is a part of macOS.
pub fn check() -> Result<()> {
    Ok(())
}

pub fn closed(sandbox: &Sandbox<'_>, port: u16) -> Result<Command> {
    by(sandbox, Some(port), sandbox.home)
}

/// macOS has no layers, so there it can write in its `tmp` alone.
pub fn traceless(sandbox: &Sandbox<'_>, begins_in: &Path, terminal: &str) -> Result<Command> {
    let mut command = by(sandbox, None, begins_in)?;
    command.env("TERM", terminal);
    Ok(command)
}

/// Without a port it reaches no network and keeps nothing.
fn by(sandbox: &Sandbox<'_>, port: Option<u16>, begins_in: &Path) -> Result<Command> {
    let mut command = Command::new("/usr/bin/sandbox-exec");
    command
        .arg("-p")
        .arg(profile(sandbox, port)?)
        .current_dir(begins_in)
        .env_clear()
        .envs(environment(sandbox, sandbox.tmp, port, "en_US.UTF-8"));
    Ok(command)
}

pub fn not_started(error: io::Error) -> Problem {
    Problem::said(format!("sandbox-exec: {error}"))
}

/// `mktemp` of macOS makes its files here, whatever `TMPDIR` says. The folder also has files of all other programs, so it
/// cannot be listed, and what `mktemp` has made is only found by who knows its random name.
///
/// `xcrun`, which is behind `git` and `cc`, notes there which tool is where. It may be read, or each command complains, and
/// never written: a person's own `xcrun` believes it, and would start what it names outside.
fn shared_tmp(keeps: bool) -> Result<String> {
    let done = Command::new("/usr/bin/getconf").arg("DARWIN_USER_TEMP_DIR").output()?;
    let folder = std::fs::canonicalize(String::from_utf8_lossy(&done.stdout).trim())?;
    let above = named("literal", folder.ancestors())?;
    let is_plain = |one: char| one.is_ascii_alphanumeric() || one == '/' || one == '_';
    let folder: String = folder
        .to_string_lossy()
        .chars()
        .map(|one| if is_plain(one) { one } else { '.' })
        .collect();
    let made = format!(r##"(allow file-read* file-write* (regex #"^{folder}/tmp\.[A-Za-z0-9]+(/|$)"))"##);
    Ok(format!(
        r##"(allow file-read-metadata{above}){}(allow file-read* (regex #"^{folder}/xcrun_db$"))"##,
        if keeps { made.as_str() } else { "" }
    ))
}

/// Closed, and then what is named. The later rule counts.
fn profile(sandbox: &Sandbox<'_>, port: Option<u16>) -> Result<String> {
    let keeps = port.is_some();
    let real = |path: &Path| std::fs::canonicalize(path).map_err(|error| Problem::at(path, error));
    let out = real(folder_of(sandbox.out)?)?;
    let tmp = real(sandbox.tmp)?;
    let system = SEEN.map(PathBuf::from).into_iter().filter(|path| path.exists());

    let mut open: Vec<PathBuf> = system.clone().collect();
    let mut write = Vec::new();
    let mut places = String::new();
    // One that is closed may not be there yet, and is closed as soon as it is.
    let mut chosen: Vec<_> = unix::places(sandbox)?
        .into_iter()
        .filter_map(|Folder { path, access }| match real(path) {
            Ok(path) => Some((path, access)),
            Err(_) => (access == Access::None).then(|| (path.to_owned(), access)),
        })
        .collect();
    chosen.push((tmp.clone(), Access::Write));
    // By where they really are, as the rules go by that.
    chosen.sort_by(|(one, _), (other, _)| one.cmp(other));
    for (path, access) in chosen {
        let what = match access {
            Access::None => "deny file-read* file-write*",
            Access::Write if keeps || path == tmp => "allow file-read* file-write*",
            Access::Write | Access::Read => "allow file-read*",
        };
        places.push_str(&format!("({what}{})", named("subpath", [path.as_path()].into_iter())?));
        if access != Access::None {
            open.push(path.clone());
        }
        if access == Access::Write && (keeps || path == tmp) {
            write.push(path);
        }
    }

    // Whoever opens a file by its path has to pass the folders above it. They see of them that they are there, not more.
    let above: BTreeSet<&Path> = open.iter().flat_map(|path| path.ancestors().skip(1)).collect();

    // One for each: of several folders in one filter, only the first counts.
    let mut sockets = Vec::new();
    for path in &write {
        let one = named("subpath", [path.as_path()].into_iter())?;
        sockets.push(format!(
            "(allow network-bind (local unix-socket{one}))(allow network-outbound (remote unix-socket{one}))"
        ));
    }

    let system: Vec<_> = system.collect();
    // On any port and any address: the rules of macOS tell no address of this computer from another one. They let nobody
    // in there reach a port, so what listens is reached through the proxy.
    let network = match port {
        Some(port) => [
            format!(
                "(allow network-outbound (remote unix-socket{}))",
                named("subpath", [out.as_path()].into_iter())?
            ),
            format!("(allow network-bind network-inbound (local ip \"localhost:{port}\"))"),
            format!("(allow network-outbound (remote ip \"localhost:{port}\"))"),
            r#"(allow network-bind network-inbound (local tcp "localhost:*"))"#.to_owned(),
        ]
        .concat(),
        None => String::new(),
    };

    Ok([
        "(version 1)".to_owned(),
        "(deny default)".to_owned(),
        "(allow process-exec process-fork)".to_owned(),
        "(allow signal process-info* mach-priv-task-port (target same-sandbox))".to_owned(),
        "(allow sysctl-read)".to_owned(),
        "(allow system-socket)".to_owned(),
        "(allow ipc-posix-sem)".to_owned(),
        format!("(allow mach-lookup{})", SERVICES.map(|name| format!(" (global-name \"{name}\")")).concat()),
        format!("(allow file-read*{})", named("subpath", system.iter().map(PathBuf::as_path))?),
        // From wide to narrow.
        places,
        r#"(allow file-read* (literal "/") (literal "/tmp") (literal "/var") (literal "/etc") (literal "/dev"))"#.into(),
        format!("(allow file-read-metadata{})", named("literal", above.into_iter())?),
        shared_tmp(keeps)?,
        r#"(allow file-read* (literal "/dev/random") (literal "/dev/urandom") (subpath "/dev/fd"))"#.into(),
        r#"(allow file-read* file-write* file-ioctl (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/ptmx") (literal "/dev/dtracehelper"))"#.into(),
        // Terminals that were made in here. By the regular expression alone they could be read and written that a person has open.
        "(allow pseudo-tty)".to_owned(),
        r#"(allow file-read* file-write* file-ioctl (require-all (regex #"^/dev/ttys[0-9]+$") (extension "com.apple.sandbox.pty")))"#.into(),
        r#"(allow file-ioctl (regex #"^/dev/ttys[0-9]+$"))"#.into(),
        sockets.concat(),
        network,
    ]
    .join("\n"))
}

fn named<'a>(what: &str, paths: impl Iterator<Item = &'a Path>) -> Result<String> {
    let mut all = String::new();
    for path in paths {
        // The profile's texts are written as those of JSON.
        all.push_str(&format!(" ({what} {})", serde_json::to_string(path)?));
    }
    Ok(all)
}
