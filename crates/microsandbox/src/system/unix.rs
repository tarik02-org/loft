//! What a server with Linux and a Mac do in the same way.

use std::path::Path;
use std::process::Command;

use loft_resident::files::gone;
use loft_resident::problem::{Problem, Result};
use rustix::io::Errno;
use rustix::shm;

/// Of the path of a folder with nothing in it but files.
pub const LONGEST_ELSEWHERE: usize = 800;

/// Has another program take the place of this process. Answers only if that does not go.
pub fn become_(command: &mut Command) -> Problem {
    std::os::unix::process::CommandExt::exec(command).into()
}

/// Has a program go on when this one ends.
pub fn set_apart(command: &mut tokio::process::Command) {
    command.process_group(0);
}

/// systemd has a place for what this program says, and launchd is told of one.
pub fn keep_log(_log: &Path) -> Result<()> {
    Ok(())
}

/// Only who may write in the home folder of this user may do so here.
pub fn make_private(_folder: &Path) -> Result<()> {
    Ok(())
}

pub fn delete(home: &Path) -> Result<()> {
    gone(std::fs::remove_dir_all(home)).map_err(|error| Problem::at(home, error))
}

/// Takes away the shared memory with how busy the machines are.
pub fn forget(name: &str) -> Result<()> {
    match shm::unlink(name) {
        // No machine was ever there.
        Err(Errno::NOENT) => Ok(()),
        done => Ok(done.map_err(std::io::Error::from)?),
    }
}

/// How much of the disk a file takes, in bytes. Most of a disk of a machine is not written.
pub fn taken(file: &Path) -> std::io::Result<u64> {
    use std::os::unix::fs::MetadataExt;
    Ok(std::fs::symlink_metadata(file)?.blocks() * 512)
}
