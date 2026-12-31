//! A server with KVM and systemd.

use std::fs::File;
use std::io::ErrorKind;
use std::path::Path;

use loft_resident::problem::Result;

use super::Held;
pub use super::unix::*;
use crate::protocol::Together;

/// Of the path of its folder, as sockets of machines are below it and their paths have less than 108 bytes.
pub const LONGEST_FOLDER: usize = 58;
/// What `msb` reads of its environment here beside its home.
pub const ENVIRONMENT: &[(&str, &str)] = &[];
/// Nobody sits at a server, so its machines may have all of it.
pub const KEEPS_FREE: Option<u64> = None;

/// Why no machine can run here.
pub fn problem() -> Option<String> {
    let error = File::options().read(true).write(true).open("/dev/kvm").err()?;
    Some(match error.kind() {
        ErrorKind::PermissionDenied => {
            "This user isn't allowed to use /dev/kvm. Ask an administrator to add them to the group kvm".into()
        }
        _ => "This server has no /dev/kvm, so it can't run virtual machines".into(),
    })
}

pub fn name() -> String {
    rustix::system::uname().nodename().to_string_lossy().into_owned()
}

pub fn usual() -> Option<Together> {
    None
}

/// systemd never starts a second one, and ends the first.
pub fn hold(_home: &Path) -> Result<Held> {
    Ok(Held(None))
}

pub fn end_other(_home: &Path) -> Result<Held> {
    Ok(Held(None))
}

/// systemd lets the machines end by themselves.
pub fn before_shutdown(_home: &Path, _does: impl Fn(bool) + Send + Sync + 'static) -> Result<()> {
    Ok(())
}
