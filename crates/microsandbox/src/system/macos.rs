//! Somebody's own Mac, with Apple's hypervisor and launchd.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use loft_resident::problem::{Problem, Result};
use tokio::signal::unix::{SignalKind, signal};

pub use super::unix::*;
use super::{Held, KEEPS_FREE_FOR_A_PERSON, half};
use crate::protocol::Together;

/// Less than on Linux, as a path of a socket has 104 bytes here.
pub const LONGEST_FOLDER: usize = 54;
pub const ENVIRONMENT: &[(&str, &str)] = &[];
pub const KEEPS_FREE: Option<u64> = Some(KEEPS_FREE_FOR_A_PERSON);

/// What Apple's own systems compress, they do only for who asks for it.
pub fn compresses(folder: &Path) -> Option<bool> {
    let drive = rustix::fs::statfs(folder).ok()?;
    let name = drive.f_fstypename.map(i8::cast_unsigned);
    (name.starts_with(b"apfs\0") || name.starts_with(b"hfs\0")).then_some(false)
}

/// Why no machine can run here.
pub fn problem() -> Option<String> {
    let mut asked = Command::new("/usr/sbin/sysctl");
    let said = asked.args(["-n", "kern.hv_support"]).stdin(Stdio::null()).output();
    let can = said.is_ok_and(|said| said.stdout.trim_ascii() == b"1");
    (!can).then(|| "This Mac can't run virtual machines".into())
}

pub fn name() -> String {
    let name = rustix::system::uname().nodename().to_string_lossy().into_owned();
    name.strip_suffix(".local").map(str::to_owned).unwrap_or(name)
}

/// Somebody works at it. What a machine has once used it keeps until it sleeps or stops.
pub fn usual() -> Option<Together> {
    Some(half())
}

/// Locked by who has another one take the place of the one that runs. A lock is gone with its process, however that ends.
fn replacing(home: &Path) -> PathBuf {
    home.join("replacing")
}

/// launchd never starts a second one.
pub fn hold(_home: &Path) -> Result<Held> {
    Ok(Held(None))
}

/// launchd ends the one that runs, which lets its machines go on for as long as somebody has this.
pub fn end_other(home: &Path) -> Result<Held> {
    let mark = replacing(home);
    let file = File::create(&mark).and_then(|file| file.lock().map(|()| file));
    Ok(Held(Some(file.map_err(|error| Problem::at(&mark, error))?)))
}

/// Calls this with `true` before this process ends as the person signs out or the Mac shuts down, and ends then. macOS
/// ends the machines at once, and what they have not written to their disks yet would be lost.
pub fn before_shutdown(home: &Path, does: impl Fn(bool) + Send + Sync + 'static) -> Result<()> {
    let mut told = signal(SignalKind::terminate())?;
    let home = home.to_owned();
    tokio::spawn(async move {
        told.recv().await;
        let is_replaced = File::open(replacing(&home)).is_ok_and(|file| file.try_lock_shared().is_err());
        // Without its folder it was removed, with its machines.
        if home.exists() && !is_replaced {
            let _ = tokio::task::spawn_blocking(move || does(true)).await;
        }
        std::process::exit(0);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_a_drive_that_does_not_compress() {
        assert_eq!(compresses(&std::env::temp_dir()), Some(false));
        assert_eq!(compresses(Path::new("/dev")), None);
    }
}
