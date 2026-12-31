//! This program itself on the computer: where it stays, and by what name a person calls it.

use std::path::{Path, PathBuf};

use loft_resident::files::gone;
use loft_resident::problem::{Problem, Result};
use loft_resident::update::bring;

/// By which a newer program is known. A nightly is given one as it is built.
pub const VERSION: &str = match option_env!("LOFT_CLI_VERSION") {
    Some(version) if !version.is_empty() => version,
    _ => env!("CARGO_PKG_VERSION"),
};

/// By its folder, which has all that is its own.
#[derive(Debug, Clone)]
pub struct Program {
    root: PathBuf,
}

impl Program {
    pub fn find() -> Result<Self> {
        let root = match std::env::var_os("LOFT_HOME") {
            Some(path) => std::path::absolute(path)?,
            None => usual().ok_or_else(|| Problem::said("This user has no home folder"))?,
        };
        Ok(Self { root })
    }

    #[cfg(all(test, unix))]
    pub fn at(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Whether it is that of a person who has said nothing else. Another folder is another one, with a service of its own.
    pub fn is_usual(&self) -> bool {
        usual().is_some_and(|usual| usual == self.root)
    }

    /// Whoever brought it along may move or delete theirs.
    pub fn bin(&self) -> PathBuf {
        self.root
            .join("bin")
            .join(format!("loft{}", std::env::consts::EXE_SUFFIX))
    }

    /// Whether it is the one there that runs, and not one that something else has brought along.
    pub fn is_this(&self) -> bool {
        let real = |path: std::io::Result<PathBuf>| path.and_then(std::fs::canonicalize).ok();
        let own = real(std::env::current_exe());
        own.is_some() && own == real(Ok(self.bin()))
    }

    /// Where a newer one is, until it takes the place of this one.
    pub fn next(&self) -> PathBuf {
        self.beside("next")
    }

    /// Where this one is, until it is known that the newer one comes up.
    pub fn before(&self) -> PathBuf {
        self.beside("before")
    }

    fn beside(&self, name: &str) -> PathBuf {
        self.bin()
            .with_file_name(format!("loft-{name}{}", std::env::consts::EXE_SUFFIX))
    }

    /// Puts this one there, unless a newer one is there. Says whether it did.
    pub fn bring(&self) -> Result<bool> {
        bring(VERSION, &self.bin())
    }

    /// Where people have programs of their own, for a link to this one.
    fn links(&self) -> [PathBuf; 2] {
        let home = std::env::home_dir().unwrap_or_default();
        [".local/bin", "bin"].map(|folder| home.join(folder).join("loft"))
    }

    fn is_ours(&self, link: &Path) -> bool {
        std::fs::read_link(link).is_ok_and(|to| to == self.bin())
    }

    /// How a person calls it from now on: by its name, where their shell looks for programs of their own.
    pub fn named(&self) -> String {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let folders: Vec<PathBuf> = std::env::split_paths(&path).collect();
        for link in self.links() {
            let is_looked_in = link
                .parent()
                .is_some_and(|folder| folder.is_dir() && folders.iter().any(|one| one == folder));
            // Whatever has that name already is somebody else's.
            if is_looked_in && (self.is_ours(&link) || symlink(self.bin().as_path(), &link).is_ok()) {
                return "loft".into();
            }
        }
        self.bin().display().to_string()
    }

    /// Who is signed in, if anybody is.
    pub fn login(&self) -> PathBuf {
        self.root.join("login.json")
    }

    /// How `ssh` gets to environments.
    pub fn ssh_config(&self) -> PathBuf {
        self.root.join("ssh_config")
    }

    /// Held by the one that renews the tokens.
    pub fn login_lock(&self) -> PathBuf {
        self.root.join("login.lock")
    }

    /// Takes the program away, and the folder if there is nothing else in it. It may be the one that runs. Whoever is signed
    /// in needs it still.
    pub fn remove(&self) -> Result<()> {
        if self.login().exists() {
            return Ok(());
        }
        for link in self.links().iter().filter(|link| self.is_ours(link)) {
            std::fs::remove_file(link).map_err(|error| Problem::at(link, error))?;
        }
        let bin = self.bin();
        #[cfg(windows)]
        if bin.exists() {
            loft_resident::files::put_away(&bin).map_err(|error| Problem::at(&bin, error))?;
        }
        gone(std::fs::remove_file(&bin)).map_err(|error| Problem::at(&bin, error))?;
        for path in [self.next(), self.before(), self.login_lock(), self.ssh_config()] {
            gone(std::fs::remove_file(&path)).map_err(|error| Problem::at(&path, error))?;
        }
        for folder in bin.ancestors().skip(1).take(2) {
            let _ = std::fs::remove_dir(folder);
        }
        Ok(())
    }
}

/// Short, as a Unix socket's path has room for 103 bytes on macOS, and without a space, which many tools do not take in
/// the path of a home folder.
fn usual() -> Option<PathBuf> {
    std::env::home_dir().map(|home| home.join(".loft"))
}

#[cfg(unix)]
use std::os::unix::fs::symlink;
/// It takes an administrator to make a link on Windows.
#[cfg(windows)]
fn symlink(_to: &Path, _at: &Path) -> std::io::Result<()> {
    Err(std::io::ErrorKind::Unsupported.into())
}
