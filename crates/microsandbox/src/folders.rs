//! Where all of this program is. What takes much room may be elsewhere, if a person has said so as they connected it.
//! None of these has to be on one drive with another one: microsandbox copies a machine that goes to sleep or wakes, and
//! links files only within `sandboxes` and within `cache`.

use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf, Prefix};

use clap::Args;
use loft_resident::files::{gone, private_folder, text_of, write_private};
use loft_resident::problem::{Problem, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::system;

/// As a person gave them. In each is a folder of this program's own, by the name of its home.
#[derive(Args, Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Elsewhere {
    /// Where the disks of sandboxes go that are awake or stopped
    #[arg(long, value_name = "FOLDER", env = "LOFT_SANDBOXES")]
    sandboxes: Option<PathBuf>,
    /// Where the disks and the memory of sleeping sandboxes go
    #[arg(long, value_name = "FOLDER", env = "LOFT_ASLEEP")]
    asleep: Option<PathBuf>,
    /// Where the images that sandboxes are made from go
    #[arg(long, value_name = "FOLDER", env = "LOFT_IMAGES")]
    images: Option<PathBuf>,
}

/// The full path of what a person gave.
pub fn full(folder: &Path) -> Result<PathBuf> {
    let found = match (folder.strip_prefix("~"), std::env::home_dir()) {
        (Ok(rest), Some(home)) => home.join(rest),
        _ => folder.to_owned(),
    };
    let is_here = match found.components().next() {
        Some(Component::Prefix(drive)) => matches!(drive.kind(), Prefix::Disk(_)),
        _ => true,
    };
    if !found.is_absolute() || !is_here {
        let why = format!("{} isn't the full path of a folder on this computer", folder.display());
        return Err(Problem::said(why));
    }
    Ok(found)
}

/// Fails for one that is there, though it is empty: two servers of one Loft call theirs the same, and may share a drive.
pub fn check_new(folder: &Path) -> Result<()> {
    match folder.symlink_metadata() {
        Ok(_) => Err(Problem::said(format!(
            "{} is there already, and may be of another server. Choose another folder, or delete it if nobody needs it",
            folder.display()
        ))),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(Problem::at(folder, error)),
    }
}

impl Elsewhere {
    fn full(self) -> Result<Self> {
        let full = |folder: Option<PathBuf>| folder.as_deref().map(full).transpose();
        Ok(Self {
            sandboxes: full(self.sandboxes)?,
            asleep: full(self.asleep)?,
            images: full(self.images)?,
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Folders {
    /// Of this program and all that is small. Sockets are in there, whose paths have to be short.
    pub home: PathBuf,
    pub sandboxes: PathBuf,
    pub asleep: PathBuf,
    pub cache: PathBuf,
}

impl From<&Path> for Folders {
    fn from(home: &Path) -> Self {
        Self::of(home, &Elsewhere::default())
    }
}

fn note(home: &Path) -> PathBuf {
    home.join("folders.json")
}

impl Folders {
    fn of(
        home: &Path,
        Elsewhere {
            sandboxes,
            asleep,
            images,
        }: &Elsewhere,
    ) -> Self {
        let place = |folder: &Option<PathBuf>, name: &str| match (folder, home.file_name()) {
            (Some(folder), Some(own)) => folder.join(own).join(name),
            _ => home.join(name),
        };
        Self {
            home: home.into(),
            sandboxes: place(sandboxes, "sandboxes"),
            asleep: place(asleep, "asleep"),
            cache: place(images, "cache"),
        }
    }

    fn said(home: &Path) -> Result<Option<Elsewhere>> {
        let text = text_of(&note(home))?;
        Ok(text.map(|text| serde_json::from_str(&text)).transpose()?)
    }

    /// Those that were chosen for this home.
    pub fn at(home: &Path) -> Result<Self> {
        Ok(Self::of(home, &Self::said(home)?.unwrap_or_default()))
    }

    /// Makes them where a person wants them, for good: what is in there cannot go elsewhere. What they say nothing of stays
    /// where it is.
    pub fn choose(home: &Path, wanted: Elsewhere, is_connected: bool) -> Result<()> {
        let wanted = wanted.full()?;
        let said = Self::said(home)?;
        if is_connected {
            let now = Self::at(home)?;
            let new = Self::of(home, &wanted);
            for (folder, now, new) in [
                (&wanted.sandboxes, &now.sandboxes, &new.sandboxes),
                (&wanted.asleep, &now.asleep, &new.asleep),
                (&wanted.images, &now.cache, &new.cache),
            ] {
                if folder.is_some() && now != new {
                    return Err(Problem::said(format!(
                        "This server has {} already, and that can't move to {}. Run the command again without that folder",
                        now.display(),
                        new.display()
                    )));
                }
            }
            return Ok(());
        }
        // This program starts itself anew in the middle of that.
        let all = Self::of(home, &wanted);
        if said.as_ref() == Some(&wanted) && all.away().is_none() {
            return Ok(());
        }
        // Of a try that was cut off.
        Self::at(home)?.delete_elsewhere()?;
        for folder in all.elsewhere() {
            if folder.as_os_str().len() > system::LONGEST_ELSEWHERE {
                return Err(Problem::said(format!("The path {} is too long", folder.display())));
            }
            check_new(folder)?;
        }
        let said = serde_json::to_vec(&wanted)?;
        write_private(&home.join("config.json"), all.config().to_string().as_bytes(), 0o600)?;
        write_private(&note(home), &said, 0o600)?;
        for folder in all.elsewhere() {
            if let Some(own) = folder.parent() {
                private_folder(own).map_err(|error| Problem::at(own, error))?;
                system::make_private(own)?;
            }
            private_folder(folder).map_err(|error| Problem::at(folder, error))?;
        }
        Ok(())
    }

    /// As microsandbox reads it.
    fn config(&self) -> serde_json::Value {
        json!({ "paths": { "sandboxes": self.sandboxes, "cache": self.cache } })
    }

    fn elsewhere(&self) -> impl Iterator<Item = &Path> {
        [&self.sandboxes, &self.asleep, &self.cache]
            .into_iter()
            .map(PathBuf::as_path)
            .filter(|folder| !folder.starts_with(&self.home))
    }

    /// All of them, each once.
    pub fn all(&self) -> impl Iterator<Item = &Path> {
        std::iter::once(self.home.as_path()).chain(self.elsewhere())
    }

    /// One that is elsewhere and not there: its drive is away. Nobody makes it anew then, as all in it would seem to be gone.
    pub fn away(&self) -> Option<&Path> {
        self.elsewhere().find(|folder| !folder.is_dir())
    }

    /// Those that are not in the home, with what is in them.
    pub fn delete_elsewhere(&self) -> Result<()> {
        for folder in self.elsewhere() {
            if folder.exists() {
                system::delete(folder)?;
            }
            // Another one may be in there still.
            let _ = folder.parent().map(std::fs::remove_dir);
        }
        gone(std::fs::remove_file(note(&self.home))).map_err(|error| Problem::at(&self.home, error))
    }
}

#[cfg(test)]
mod tests {
    use microsandbox::config::GlobalConfig;

    use super::*;

    /// A home, and a drive beside it.
    fn places() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let (home, drive) = (root.path().join("home/ab12"), root.path().join("a drive's"));
        std::fs::create_dir_all(&home).unwrap();
        (root, home, drive)
    }

    fn in_(folder: &Path) -> Elsewhere {
        Elsewhere {
            sandboxes: Some(folder.into()),
            asleep: Some(folder.into()),
            images: None,
        }
    }

    #[test]
    fn are_all_in_the_home_where_nobody_says_more() {
        let (_root, home, _) = places();
        Folders::choose(&home, Elsewhere::default(), false).unwrap();
        assert_eq!(Folders::at(&home).unwrap(), Folders::from(home.as_path()));
        assert_eq!(Folders::at(&home).unwrap().away(), None);
    }

    #[test]
    fn stay_where_they_were_chosen_without_being_said_again_and_go_nowhere_else() {
        let (_root, home, drive) = places();
        Folders::choose(&home, in_(&drive), false).unwrap();
        let chosen = Folders::at(&home).unwrap();
        assert_eq!(chosen.sandboxes, drive.join("ab12/sandboxes"));
        assert_eq!(chosen.asleep, drive.join("ab12/asleep"));
        assert_eq!(chosen.cache, home.join("cache"));
        assert_eq!(chosen.away(), None);
        for same in [Elsewhere::default(), in_(&drive), in_(&drive.join(""))] {
            Folders::choose(&home, same, true).unwrap();
        }
        assert!(Folders::choose(&home, in_(&home), true).is_err());
        assert_eq!(Folders::at(&home).unwrap(), chosen);
    }

    #[test]
    fn are_where_microsandbox_looks_too() {
        let (_root, home, drive) = places();
        Folders::choose(&home, in_(&drive), false).unwrap();
        let config: GlobalConfig =
            serde_json::from_str(&std::fs::read_to_string(home.join("config.json")).unwrap()).unwrap();
        assert_eq!(config.sandboxes_dir(), drive.join("ab12/sandboxes"));
        assert_eq!(config.cache_dir(), home.join("cache"));
    }

    #[test]
    fn take_nothing_of_another_server_on_the_same_drive_and_leave_it() {
        let (root, home, drive) = places();
        Folders::choose(&home, in_(&drive), false).unwrap();
        let theirs = Folders::at(&home).unwrap();
        let other = root.path().join("other/ab12");
        std::fs::create_dir_all(&other).unwrap();
        // They have none that sleep yet.
        assert!(Folders::choose(&other, in_(&drive), false).is_err());
        Folders::at(&other).unwrap().delete_elsewhere().unwrap();
        assert_eq!(theirs.away(), None);
    }

    #[test]
    fn are_full_paths() {
        let (_root, home, _) = places();
        for wrong in ["drive", "./drive", r"\\nas\drive"] {
            assert!(Folders::choose(&home, in_(Path::new(wrong)), false).is_err(), "{wrong}");
        }
        assert_eq!(full(Path::new("~/x")).unwrap(), std::env::home_dir().unwrap().join("x"));
    }

    #[test]
    fn go_with_all_in_them_and_leave_the_drive() {
        let (_root, home, drive) = places();
        std::fs::create_dir_all(&drive).unwrap();
        Folders::choose(&home, in_(&drive), false).unwrap();
        let chosen = Folders::at(&home).unwrap();
        std::fs::write(chosen.asleep.join("loft-1.msb"), "").unwrap();
        chosen.delete_elsewhere().unwrap();
        assert_eq!(std::fs::read_dir(&drive).unwrap().count(), 0);
    }

    #[test]
    fn are_not_made_anew_while_their_drive_is_away() {
        let (_root, home, drive) = places();
        Folders::choose(&home, in_(&drive), false).unwrap();
        std::fs::remove_dir_all(&drive).unwrap();
        Folders::choose(&home, in_(&drive), true).unwrap();
        let chosen = Folders::at(&home).unwrap();
        assert_eq!(chosen.away(), Some(chosen.sandboxes.as_path()));
    }
}
