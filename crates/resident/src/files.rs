//! Files that are for nobody else.

use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};

use crate::problem::{Problem, Result};

pub fn private_folder(path: &Path) -> io::Result<()> {
    // The folder of a user is for nobody else on Windows.
    #[cfg(windows)]
    return std::fs::create_dir_all(path);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(path)?;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))
    }
}

/// A path as it is on the disk, with no link in it. Windows has a form of it that few programs take, so not in that.
pub fn real(path: &Path) -> io::Result<PathBuf> {
    dunce::canonicalize(path)
}

/// Whole or not at all, and for nobody else to read.
pub fn write_private(file: &Path, bytes: &[u8], mode: u32) -> Result<()> {
    let beside = file.with_extension("new");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, mode);
    #[cfg(windows)]
    let _ = mode;
    let mut open = options.open(&beside).map_err(|error| Problem::at(&beside, error))?;
    open.write_all(bytes)
        .and_then(|()| open.sync_all())
        .map_err(|error| Problem::at(&beside, error))?;
    replace(&beside, file).map_err(|error| Problem::at(file, error))
}

/// Puts a file in the place of another one, which may be a program that runs.
pub fn replace(new: &Path, to: &Path) -> io::Result<()> {
    #[cfg(windows)]
    if std::fs::rename(new, to).is_err() {
        put_away(to)?;
    } else {
        return Ok(());
    }
    std::fs::rename(new, to)
}

/// Windows deletes no program that runs, but lets it have another name: so it goes to what Windows clears by itself, or
/// stays beside, if that is on another drive.
#[cfg(windows)]
pub fn put_away(program: &Path) -> io::Result<()> {
    let now = std::time::SystemTime::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_nanos();
    std::fs::rename(program, std::env::temp_dir().join(format!("loft-{now}.old")))
        .or_else(|_| std::fs::rename(program, program.with_extension(format!("{now}.old"))))
}

/// What is not there does not have to be removed.
pub fn gone(done: io::Result<()>) -> io::Result<()> {
    match done {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        done => done,
    }
}

/// What a file says, or nothing if there is none. One that cannot be read is not taken for one that is not there.
pub fn text_of(path: &Path) -> Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(Problem::at(path, error)),
    }
}
