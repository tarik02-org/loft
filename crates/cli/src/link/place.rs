//! Where the program keeps what is its own.

use std::fs::File;
use std::io::ErrorKind;
use std::path::PathBuf;

use data_encoding::HEXLOWER;
use loft_resident::files::{gone, private_folder};
use loft_resident::key::next_to;
use loft_resident::problem::{Problem, Result};
use ring::digest::{SHA256, digest};

use crate::program::Program;

#[derive(Debug, Clone)]
pub struct Place {
    root: PathBuf,
    /// The program that the service starts, whose folder this one is in.
    pub loft: Program,
}

impl Place {
    pub fn find() -> Result<Self> {
        Ok(Self::of(Program::find()?))
    }

    pub fn of(loft: Program) -> Self {
        Self {
            root: loft.root().join("link"),
            loft,
        }
    }

    /// Whether all in it may be cleared and removed: the usual folder, one that has been this before, or one with nothing in
    /// it. Whoever names another one may have a `link` of their own there.
    fn is_own(&self) -> Result<bool> {
        if self.loft.is_usual() || self.lock().exists() || self.config().exists() {
            return Ok(true);
        }
        match std::fs::read_dir(&self.root) {
            Ok(mut there) => Ok(there.next().is_none()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(true),
            Err(error) => Err(Problem::at(&self.root, error)),
        }
    }

    pub fn make(&self) -> Result<()> {
        if !self.is_own()? {
            return Err(Problem::said(format!(
                "{} contains other files, and Loft Link clears its folder. Set LOFT_HOME to an empty folder",
                self.root.display()
            )));
        }
        private_folder(&self.root).map_err(|error| Problem::at(&self.root, error))?;
        // The first in it, as all else in it is known to be its own by this.
        File::options()
            .create(true)
            .append(true)
            .open(self.lock())
            .map_err(|error| Problem::at(&self.lock(), error))?;
        for path in [self.run(), self.out_folder(), self.home(), self.tmp(), self.programs()] {
            private_folder(&path).map_err(|error| Problem::at(&path, error))?;
        }
        Ok(())
    }

    /// What the service of this one is called beside others: nothing for the usual folder. Another folder is another Loft
    /// Link, and its service must not take the place of the first.
    pub fn suffix(&self) -> String {
        if self.loft.is_usual() {
            return String::new();
        }
        let digest = digest(&SHA256, self.loft.root().as_os_str().as_encoded_bytes());
        format!("-{}", HEXLOWER.encode(&digest.as_ref()[..4]))
    }

    pub fn config(&self) -> PathBuf {
        self.root.join("link.json")
    }

    pub fn key(&self) -> PathBuf {
        self.root.join("key")
    }

    pub fn lock(&self) -> PathBuf {
        self.root.join("lock")
    }

    fn run(&self) -> PathBuf {
        self.root.join("run")
    }

    pub fn log(&self) -> PathBuf {
        self.run().join("log")
    }

    /// Why the last program that Loft sent did not come up, until Loft is told.
    pub fn not_updated(&self) -> PathBuf {
        self.run().join("not-updated")
    }

    pub fn control(&self) -> PathBuf {
        self.run().join("control")
    }

    /// Leads into the sandbox. What runs in there does not see it.
    pub fn door(&self) -> PathBuf {
        self.run().join("door")
    }

    /// A copy of the program, of which this is the hash, that a sandbox runs from on Windows.
    #[cfg(windows)]
    pub fn copy(&self, sha256: &str) -> PathBuf {
        self.root.join("bin").join(format!("sandbox-{sha256}.exe"))
    }

    /// By it one knows on Windows whether the sandbox is there.
    #[cfg(windows)]
    pub fn mark(&self) -> PathBuf {
        self.run().join("mark")
    }

    /// In a folder by itself, which is all of this that the sandbox is shown: the sockets in it are others each time.
    pub fn out_folder(&self) -> PathBuf {
        self.root.join("out")
    }

    pub fn out(&self) -> PathBuf {
        self.out_folder().join("proxy")
    }

    /// Where a command in the sandbox asks for another one, which keeps nothing.
    #[cfg(unix)]
    pub fn traceless(&self) -> PathBuf {
        self.out_folder().join("traceless")
    }

    /// Has a folder for each command that keeps nothing, for as long as it runs.
    #[cfg(unix)]
    pub fn traceless_tmp(&self) -> PathBuf {
        self.run().join("traceless")
    }

    /// The home folder of what runs in the sandbox.
    pub fn home(&self) -> PathBuf {
        self.root.join("home")
    }

    pub fn tmp(&self) -> PathBuf {
        self.root.join("tmp")
    }

    pub fn programs(&self) -> PathBuf {
        self.root.join("programs")
    }

    pub fn program(&self, sha256: &str) -> PathBuf {
        self.programs()
            .join(sha256)
            .join(format!("pi-env{}", std::env::consts::EXE_SUFFIX))
    }

    /// Only what the program has made, as somebody may have named a folder that has other things in it.
    pub fn remove(&self) -> Result<()> {
        // One that runs may have this done.
        #[cfg(windows)]
        for program in std::fs::read_dir(self.root.join("bin")).into_iter().flatten().flatten() {
            let program = program.path();
            loft_resident::files::put_away(&program).map_err(|error| Problem::at(&program, error))?;
        }
        for path in [
            self.run(),
            self.out_folder(),
            self.home(),
            self.tmp(),
            self.programs(),
            self.root.join("bin"),
        ] {
            gone(std::fs::remove_dir_all(&path)).map_err(|error| Problem::at(&path, error))?;
        }
        // Last, so that it can be tried again if one of the others could not be removed.
        for path in [next_to(&self.key()), self.key(), self.config(), self.lock()] {
            gone(std::fs::remove_file(&path)).map_err(|error| Problem::at(&path, error))?;
        }
        // It stays if there is something else in it.
        let _ = std::fs::remove_dir(&self.root);
        self.loft.remove()
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn takes_no_folder_that_has_other_things_in_it() {
        let home = tempfile::tempdir().unwrap();
        let theirs = home.path().join("tmp/note");
        std::fs::create_dir(home.path().join("tmp")).unwrap();
        std::fs::write(&theirs, "DECOY").unwrap();
        let place = |path: &str| Place {
            root: home.path().join(path),
            loft: Program::at(home.path().join("program")),
        };
        assert!(place("").make().is_err());
        assert!(theirs.exists() && !home.path().join("lock").exists());

        // One that is not there yet, one with nothing in it, and again once it is its own.
        std::fs::create_dir(home.path().join("empty")).unwrap();
        for path in ["new/one", "empty"] {
            let own = place(path);
            own.make().unwrap();
            std::fs::write(own.tmp().join("a"), "").unwrap();
            own.make().unwrap();
            own.remove().unwrap();
            assert!(!own.root.exists());
        }
        assert!(theirs.exists());
    }
}
