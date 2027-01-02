//! A server with KVM and systemd.

use std::fs::File;
use std::io::ErrorKind;
use std::path::Path;

use loft_resident::problem::Result;
use rustix::fs::{AtFlags, CWD, StatxFlags, getxattr_query, statfs, statx};
use rustix::io::Errno;

use super::Held;
pub use super::unix::*;
use crate::protocol::Together;

/// Of the path of its folder, as sockets of machines are below it and their paths have less than 108 bytes.
pub const LONGEST_FOLDER: usize = 58;
/// What `msb` reads of its environment here beside its home.
pub const ENVIRONMENT: &[(&str, &str)] = &[];
/// Nobody sits at a server, so its machines may have all of it.
pub const KEEPS_FREE: Option<u64> = None;

const EXT4: u64 = 0xef53;
const XFS: u64 = 0x5846_5342;
const BTRFS: u64 = 0x9123_683e;
const ZFS: u64 = 0x2fc1_2fc1;

/// Nothing of a drive that is not known here.
pub fn compresses(folder: &Path) -> Option<bool> {
    match statfs(folder).map(|drive| u64::try_from(drive.f_type)) {
        Ok(Ok(EXT4 | XFS)) => Some(false),
        Ok(Ok(BTRFS)) => btrfs_compresses(folder),
        // Unless somebody has turned that off, which only its own tools tell.
        Ok(Ok(ZFS)) => Some(true),
        _ => None,
    }
}

/// By how it is mounted, or by a property of the folder that new files in it get.
fn btrfs_compresses(folder: &Path) -> Option<bool> {
    let about = statx(CWD, folder, AtFlags::empty(), StatxFlags::MNT_ID).ok()?;
    // Linux before 5.8 does not say it.
    if about.stx_mask & StatxFlags::MNT_ID.bits() == 0 {
        return None;
    }
    let mounts = std::fs::read_to_string("/proc/self/mountinfo").ok()?;
    if is_mounted_compressing(&mounts, about.stx_mnt_id)? {
        return Some(true);
    }
    match getxattr_query(folder, "btrfs.compression") {
        Ok(_) => Some(true),
        Err(Errno::NODATA) => Some(false),
        Err(_) => None,
    }
}

fn is_mounted_compressing(mounts: &str, id: u64) -> Option<bool> {
    let id = id.to_string();
    let mount = mounts.lines().find(|mount| mount.split(' ').next() == Some(&id))?;
    let options = mount.rsplit(' ').next()?;
    Some(options.split(',').any(|option| option.starts_with("compress")))
}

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_by_the_mount_whether_btrfs_compresses() {
        let mounts = "\
5 28 0:49 / /a rw,relatime shared:255 - btrfs /dev/loop0 rw,ssd,space_cache=v2,subvol=/
53 28 0:49 / /b\\040c rw,relatime shared:255 - btrfs /dev/loop0 rw,compress=zstd:1,ssd,subvol=/
54 28 0:50 / /d rw,relatime - btrfs /dev/loop1 rw,compress-force=lzo,subvol=/
";
        let said = [5, 53, 54, 3].map(|id| is_mounted_compressing(mounts, id));
        assert_eq!(said, [Some(false), Some(true), Some(true), None]);
    }

    #[test]
    fn says_nothing_of_a_drive_that_it_does_not_know() {
        assert_eq!(compresses(Path::new("/proc")), None);
        assert_eq!(compresses(Path::new("/none/such")), None);
    }
}
