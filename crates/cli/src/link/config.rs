//! What a person decided here: which Loft, which folders, what of the network. It is kept on this computer alone, and
//! Loft is only told of it.

use std::path::{Path, PathBuf};

use clap::ValueEnum;
use loft_resident::files::{real, text_of, write_private};
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use loft_sandbox::{CLOSES_WITHIN, can_give};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    /// Such as `https://loft.example.com`.
    pub server: String,
    /// The hash of the key by which it is known that this is it, where nobody vouches for its certificate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pin: Option<String>,
    /// A word that Loft gave to somebody who is adding this computer. It is good for once, and gone after that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invitation: Option<String>,
    /// The one that allowed this computer. Another one at the same address gets nothing.
    #[serde(default)]
    pub paired: Option<String>,
    pub name: String,
    #[serde(default)]
    pub rules: Rules,
    /// What somebody dropped into a conversation, beside the folders.
    #[serde(default)]
    pub tickets: Vec<Ticket>,
    #[serde(default)]
    pub paused: Option<By>,
    /// Where programs were found by the shell of who added this computer, as a service has nothing of it.
    #[serde(default)]
    pub path: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub folders: Vec<Folder>,
    pub network: Network,
    /// What is let through with `Network::List`: `github.com`, or `*.github.com` for all below it.
    pub sites: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Folder {
    pub path: PathBuf,
    pub access: Access,
}

/// What agents may do in a folder. The narrowest one that holds a path counts.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    Write,
    Read,
    /// It is closed, and may also be a file. It stands only within something that is read, as all else is closed anyway.
    None,
}

/// A file, or a folder with all in it, that agents may read for as long as a conversation needs it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ticket {
    pub path: PathBuf,
    /// The sandbox was there before it, and could not be ended. A `reader` beside it sees it.
    pub waits: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, ValueEnum)]
#[serde(rename_all = "camelCase")]
pub enum Network {
    /// No site
    #[default]
    Off,
    /// Those that you allowed
    List,
    /// All, but for this computer and those beside it
    On,
}

/// Loft can end only a pause of its own: a server that somebody took over does not start what a person here has stopped.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum By {
    Here,
    Loft,
}

/// One thing that a person changes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "what", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Change {
    Folder {
        path: PathBuf,
        access: Access,
    },
    /// Agents see nothing of it any more: a wider folder that they read has it closed.
    NoFolder {
        path: PathBuf,
    },
    /// What was dropped into a conversation is not needed there any more.
    NoTicket {
        path: PathBuf,
    },
    Site {
        site: String,
    },
    NoSite {
        site: String,
    },
    Network {
        network: Network,
    },
    /// All at once, as a window has them.
    Rules {
        rules: Rules,
    },
}

impl Config {
    pub fn loft(&self) -> Loft {
        Loft {
            address: self.server.clone(),
            pin: self.pin.clone(),
        }
    }

    pub fn read(file: &Path) -> Result<Option<Self>> {
        let Some(text) = text_of(file)? else {
            return Ok(None);
        };
        serde_json::from_str(&text).map(Some).map_err(|error| {
            let address = Self::loft_in(file).ok().flatten();
            let address = address.map_or_else(|| "<address of your Loft>".into(), |loft| loft.address);
            Problem::said(format!(
                "This version of Loft Link can't read {} ({error}). Choose the folders of this computer again after connecting it with: loft link connect {address}",
                file.display()
            ))
        })
    }

    /// Whether something is there that another version has written, and that this one cannot read.
    pub fn is_unreadable(file: &Path) -> Result<bool> {
        Ok(text_of(file)?.is_some_and(|text| serde_json::from_str::<Self>(&text).is_err()))
    }

    /// The Loft that this computer belongs to, also where another version has written the rest.
    pub fn loft_in(file: &Path) -> Result<Option<Loft>> {
        #[derive(Deserialize)]
        struct Known {
            server: String,
            #[serde(default)]
            pin: Option<String>,
        }
        let known = text_of(file)?.and_then(|text| serde_json::from_str(&text).ok());
        Ok(known.map(|Known { server, pin }| Loft { address: server, pin }))
    }

    pub fn write(&self, file: &Path) -> Result<()> {
        write_private(file, &serde_json::to_vec_pretty(self)?, 0o600)
    }

    /// Whether agents may read this, by the rules or by a ticket.
    pub fn shows(&self, path: &Path) -> bool {
        let tickets = self.tickets.iter().map(|one| (one.path.as_path(), Access::Read));
        let folders = self.rules.folders.iter().map(|one| (one.path.as_path(), one.access));
        is_open(narrowest(folders.chain(tickets), path))
    }
}

impl Rules {
    /// Whether agents may read this.
    pub fn show(&self, path: &Path) -> bool {
        is_open(narrowest(
            self.folders.iter().map(|one| (one.path.as_path(), one.access)),
            path,
        ))
    }

    /// What counts for a path without a rule of its own.
    fn around(&self, path: &Path) -> Option<&Folder> {
        let wider = self.folders.iter().filter(|one| one.path != path);
        wider
            .filter(|one| path.starts_with(&one.path))
            .max_by_key(|one| one.path.components().count())
    }

    /// Has agents see nothing of a file or a folder.
    fn close(&mut self, path: &Path) -> Result<()> {
        let has_own = self.folders.iter().any(|one| one.path == path);
        self.folders.retain(|one| one.path != path);
        match self.around(path) {
            Some(around) if around.access == Access::Write => {
                return Err(Problem::said(format!(
                    "Agents can write in {}, so they could move {} to get access. Let them only read that folder first",
                    around.path.display(),
                    path.display()
                )));
            }
            Some(around) if around.access == Access::Read => self.folders.push(Folder {
                path: path.into(),
                access: Access::None,
            }),
            _ if has_own => {}
            _ => {
                return Err(Problem::said(format!(
                    "Agents have no access to {} already",
                    path.display()
                )));
            }
        }
        Ok(())
    }

    /// The rules with a change, which are the same if there is nothing to change.
    pub fn with(&self, change: &Change) -> Result<Self> {
        let mut rules = self.clone();
        match change {
            Change::Folder {
                path,
                access: Access::None,
            }
            | Change::NoFolder { path } => rules.close(path)?,
            Change::NoTicket { path } => {
                return Err(Problem::said(format!("{} isn't a dropped file", path.display())));
            }
            Change::Folder { path, access } => {
                // On macOS the rules go by paths, so whoever may write around a folder could move it to where it is not
                // protected. The narrower rule would be a promise that is not kept.
                let around = rules
                    .folders
                    .iter()
                    .find(|one| one.access == Access::Write && one.path != *path && path.starts_with(&one.path));
                if let Some(around) = around {
                    return Err(Problem::said(format!(
                        "Agents can already write in {}",
                        around.path.display()
                    )));
                }
                let is_write = *access == Access::Write;
                let mut within = rules
                    .folders
                    .iter()
                    .filter(|one| is_write && one.path != *path && one.path.starts_with(path));
                // Nor is it opened without a word.
                if let Some(closed) = within.find(|one| one.access == Access::None) {
                    return Err(Problem::said(format!(
                        "Agents have no access to {}, and could move it if they can write here. Allow access to it first",
                        closed.path.display()
                    )));
                }
                rules
                    .folders
                    .retain(|one| one.path != *path && !(is_write && one.path.starts_with(path)));
                rules.folders.push(Folder {
                    path: path.clone(),
                    access: *access,
                });
            }
            Change::Site { site } => {
                let site = site_of(site)?;
                if !rules.sites.contains(&site) {
                    rules.sites.push(site);
                    rules.sites.sort();
                }
                if rules.network == Network::Off {
                    rules.network = Network::List;
                }
            }
            Change::NoSite { site } => {
                let site = site_of(site)?;
                if !rules.sites.contains(&site) {
                    return Err(Problem::said(format!("{site} isn't an allowed site")));
                }
                rules.sites.retain(|one| *one != site);
            }
            Change::Network { network } => rules.network = *network,
            Change::Rules { rules: wanted } => {
                rules = Rules::default();
                let mut folders = wanted.folders.clone();
                // What is closed within another one needs that first.
                folders.sort_by(|one, other| one.path.cmp(&other.path));
                for Folder { path, access } in folders {
                    rules = rules.with(&Change::Folder { path, access })?;
                }
                for site in &wanted.sites {
                    rules = rules.with(&Change::Site { site: site.clone() })?;
                }
                rules.network = wanted.network;
            }
        }
        rules.folders.sort_by(|one, other| one.path.cmp(&other.path));
        // With what they were closed in, all of it is closed again.
        let is_needed = |one: &Folder| {
            one.access != Access::None
                || rules
                    .around(&one.path)
                    .is_some_and(|around| around.access == Access::Read)
        };
        let folders = rules.folders.iter().filter(|one| is_needed(one)).cloned().collect();
        Ok(Self { folders, ..rules })
    }
}

/// What the narrowest of these says of a path, and the last one of two that are the same.
fn narrowest<'a>(all: impl Iterator<Item = (&'a Path, Access)>, path: &Path) -> Option<Access> {
    let holding = all.filter(|(one, _)| path.starts_with(one));
    holding
        .max_by_key(|(one, _)| one.components().count())
        .map(|(_, access)| access)
}

fn is_open(access: Option<Access>) -> bool {
    access.is_some_and(|access| access != Access::None)
}

/// The name of a site as a person writes it, or copies it from a browser.
fn site_of(text: &str) -> Result<String> {
    let name = text.trim().trim_start_matches("https://").trim_start_matches("http://");
    let name = name
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_lowercase();
    let labels = name.strip_prefix("*.").unwrap_or(&name);
    let is_name = labels.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && label
                .chars()
                .all(|one| one.is_ascii_alphanumeric() || one == '-' || one == '_')
    });
    if is_name {
        Ok(name)
    } else {
        Err(Problem::said(format!("“{text}” isn't the name of a site")))
    }
}

/// Where people and their programs keep keys, sign-ins and what they typed, in their home folder. Whoever lets agents read
/// that has these closed at first, as far as they are there.
pub(crate) const KEYS: [&str; 30] = [
    ".ssh",
    ".gnupg",
    ".password-store",
    ".aws",
    ".azure",
    ".kube",
    ".docker",
    ".config/gcloud",
    ".config/gh",
    ".config/glab-cli",
    ".netrc",
    ".git-credentials",
    ".npmrc",
    ".pypirc",
    ".cargo/credentials.toml",
    ".bash_history",
    ".zsh_history",
    ".zsh_sessions",
    ".local/share/fish/fish_history",
    ".claude.json",
    ".claude/.credentials.json",
    ".codex/auth.json",
    ".gemini",
    ".local/share/opencode/auth.json",
    // Of the system itself, with what browsers keep.
    "Library",
    ".local/share/keyrings",
    ".mozilla",
    ".config/google-chrome",
    ".config/chromium",
    ".config/BraveSoftware",
];

/// What a person gets as they choose a folder: that, or to read their home folder without the places of their keys.
pub fn chosen(text: &Path, home: &Path, own: &Path) -> Result<Vec<Folder>> {
    let folder = |path, access| Folder { path, access };
    let known = real(home).unwrap_or_else(|_| home.into());
    if !real(text).is_ok_and(|path| path == known) {
        return Ok(vec![folder(folder_of(text, Access::Write, home, own)?, Access::Write)]);
    }
    let mut all = vec![folder(folder_of(text, Access::Read, home, own)?, Access::Read)];
    // One that leads out of it is not in what they read.
    let keys = KEYS.iter().filter_map(|name| real(&known.join(name)).ok());
    for path in keys.filter(|path| path.starts_with(&known) && *path != known) {
        if !all.iter().any(|one| one.path == path) {
            all.push(folder(path, Access::None));
        }
    }
    Ok(all)
}

/// A folder as it is on the disk, unless it holds more than anybody would want to give away.
pub fn folder_of(text: &Path, access: Access, home: &Path, own: &Path) -> Result<PathBuf> {
    let known = real(home).unwrap_or_else(|_| home.into());
    if CLOSES_WITHIN && real(text).is_ok_and(|path| path == known) {
        if access != Access::Read {
            return Err(Problem::said(
                "Agents can only read your home folder. Files in it start programs outside the sandbox",
            ));
        }
        return Ok(known);
    }
    let path = given_of(text, home, own)?;
    if !path.is_dir() {
        return Err(Problem::said(format!("{} isn't a folder", path.display())));
    }
    can_give(&path).map_err(|problem| Problem::said(format!("{problem}. {}", instead_of(&path))))?;
    Ok(path)
}

/// What to do about a folder that the sandbox can't be given.
fn instead_of(path: &Path) -> &'static str {
    if path.parent().is_none() {
        "Allow a folder on this drive that you own instead"
    } else {
        "Allow a folder that you own instead"
    }
}

/// A file or a folder that is to be closed, which may be gone or not there yet.
pub fn closed_of(text: &Path, own: &Path) -> Result<PathBuf> {
    if !CLOSES_WITHIN {
        return Err(Problem::said("You can't block access inside a folder on Windows"));
    }
    let path = real(text).or_else(|_| match (text.parent(), text.file_name()) {
        (Some(above), Some(name)) => real(above).map(|above| above.join(name)),
        _ => Ok(text.into()),
    });
    let path = named(path.unwrap_or_else(|_| text.into()))?;
    if path.starts_with(real(own).unwrap_or_else(|_| own.into())) {
        return Err(Problem::said(
            "Loft Link keeps its own files there. Agents never have access to them",
        ));
    }
    Ok(path)
}

fn named(path: PathBuf) -> Result<PathBuf> {
    if path.to_str().is_none_or(|text| text.contains(char::is_control)) {
        return Err(Problem::said(
            "This name contains characters that Loft Link can't handle",
        ));
    }
    Ok(path)
}

/// The same of a file or a folder.
pub fn given_of(text: &Path, home: &Path, own: &Path) -> Result<PathBuf> {
    let path = named(real(text).map_err(|error| Problem::at(text, error))?)?;
    if !path.is_dir() && !path.is_file() {
        return Err(Problem::said(format!(
            "{} is neither a file nor a folder",
            path.display()
        )));
    }
    let known = |one: &Path| real(one).unwrap_or_else(|_| one.to_path_buf());
    if known(home).starts_with(&path) {
        return Err(Problem::said(
            "Your home folder contains your keys and sign-ins. Choose folders inside it instead",
        ));
    }
    if known(own).starts_with(&path) || path.starts_with(known(own)) {
        return Err(Problem::said("Loft Link keeps its own files in this folder"));
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::Access::{Read, Write};
    use super::*;

    #[test]
    fn takes_a_site_as_a_person_writes_it() {
        for (text, name) in [
            ("github.com", "github.com"),
            ("https://GitHub.com/a/b?c", "github.com"),
            ("*.npmjs.org", "*.npmjs.org"),
            ("nas", "nas"),
        ] {
            assert_eq!(site_of(text).unwrap(), name);
        }
        for text in ["", "*", "a b", "github.com:22", "*.*.com", "..", "-\u{e9}.com"] {
            assert!(site_of(text).is_err(), "{text}");
        }
    }

    #[test]
    fn turns_the_network_on_for_the_first_site_and_leaves_it_as_a_person_set_it() {
        let site = |name: &str| Change::Site { site: name.into() };
        let rules = Rules::default()
            .with(&site("b.com"))
            .unwrap()
            .with(&site("a.com"))
            .unwrap();
        assert_eq!(
            (rules.network, rules.sites.clone()),
            (Network::List, vec!["a.com".into(), "b.com".into()])
        );
        assert_eq!(rules.with(&site("a.com")).unwrap(), rules);
        let on = rules.with(&Change::Network { network: Network::On }).unwrap();
        assert_eq!(on.with(&site("c.com")).unwrap().network, Network::On);
        assert!(rules.with(&Change::NoSite { site: "c.com".into() }).is_err());
    }

    fn folder(path: &str, access: Access) -> Folder {
        Folder {
            path: path.into(),
            access,
        }
    }

    fn of(folders: &[Folder]) -> Rules {
        let rules = Rules {
            folders: folders.to_vec(),
            ..Rules::default()
        };
        Rules::default().with(&Change::Rules { rules }).unwrap()
    }

    fn set(path: &str, access: Access) -> Change {
        Change::Folder {
            path: path.into(),
            access,
        }
    }

    #[test]
    fn takes_all_rules_at_once_as_one_after_the_other() {
        let wanted = Rules {
            folders: vec![folder("/b", Write), folder("/a/c", Access::None), folder("/a", Read)],
            network: Network::Off,
            sites: vec!["https://GitHub.com/a".into()],
        };
        let rules = Rules::default().with(&Change::Rules { rules: wanted.clone() }).unwrap();
        assert_eq!(
            rules.folders,
            [folder("/a", Read), folder("/a/c", Access::None), folder("/b", Write)]
        );
        assert_eq!(
            (rules.network, rules.sites),
            (Network::Off, vec!["github.com".to_owned()])
        );
        for within in [Read, Access::None] {
            let folders = vec![folder("/a/b", within), folder("/a", Write)];
            let rules = Rules {
                folders,
                ..wanted.clone()
            };
            assert!(Rules::default().with(&Change::Rules { rules }).is_err());
        }
    }

    #[test]
    fn has_no_folder_twice_and_none_that_seems_protected_and_is_not() {
        let rules = of(&[folder("/a/b", Read), folder("/a/b/c", Write)]);
        assert!(rules.with(&set("/a/b/c/d", Read)).is_err());
        assert!(rules.with(&set("/a/b/c/d", Access::None)).is_err());
        assert_eq!(
            rules.with(&set("/a/b/c", Read)).unwrap().folders,
            [folder("/a/b", Read), folder("/a/b/c", Read)]
        );
        assert_eq!(rules.with(&set("/a", Write)).unwrap().folders, [folder("/a", Write)]);
        assert_eq!(rules.with(&set("/a/bc", Write)).unwrap().folders.len(), 3);
        assert!(rules.with(&Change::NoFolder { path: "/a".into() }).is_err());
    }

    #[test]
    fn closes_what_is_within_a_folder_that_is_read_and_takes_away_what_is_not() {
        let no = |path: &str| Change::NoFolder { path: path.into() };
        let home = of(&[folder("/kim", Read), folder("/kim/work", Write)]);
        let closed = home.with(&no("/kim/.ssh")).unwrap().with(&no("/kim/work")).unwrap();
        assert_eq!(
            closed.folders,
            [
                folder("/kim", Read),
                folder("/kim/.ssh", Access::None),
                folder("/kim/work", Access::None)
            ]
        );
        assert_eq!(closed.with(&no("/kim/.ssh")).unwrap(), closed);
        let opened = closed.with(&set("/kim/work", Write)).unwrap();
        let shown = ["/kim/notes", "/kim/.ssh", "/kim/.ssh/key", "/kim/work/a", "/else"]
            .map(|path| opened.show(Path::new(path)));
        assert_eq!(shown, [true, false, false, true, false]);
        // With the folder that it was closed in, it has no more to say.
        assert_eq!(opened.with(&no("/kim")).unwrap().folders, [folder("/kim/work", Write)]);
        assert!(opened.with(&no("/else")).is_err());
        // What is closed is not opened by the way, nor left where it could be moved.
        let around = of(&[folder("/a", Read), folder("/a/b", Read), folder("/a/b/c", Access::None)]);
        assert!(around.with(&set("/a/b", Write)).is_err());
    }

    #[test]
    fn shows_what_was_dropped_from_a_folder_that_is_closed() {
        let config = Config {
            server: String::new(),
            pin: None,
            invitation: None,
            paired: None,
            name: String::new(),
            rules: of(&[folder("/kim", Read), folder("/kim/.ssh", Access::None)]),
            tickets: vec![Ticket {
                path: "/kim/.ssh/config".into(),
                waits: false,
            }],
            paused: None,
            path: String::new(),
        };
        let shown = ["/kim/a", "/kim/.ssh/config", "/kim/.ssh/key"].map(|path| config.shows(Path::new(path)));
        assert_eq!(shown, [true, true, false]);
    }

    #[test]
    fn lets_a_person_choose_a_folder_and_their_home_folder_only_to_read() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        let own = home.join("data/link");
        let work = home.join("work");
        for path in [&own, &work, &home.join(".ssh"), &home.join(".config/gh")] {
            std::fs::create_dir_all(path).unwrap();
        }
        let of = |path: &Path, access| folder_of(path, access, &home, &own);
        assert_eq!(of(&work, Write).unwrap(), real(&work).unwrap());
        for path in [root.path(), &home.join("data"), &own, &home.join("none")] {
            for access in [Read, Write] {
                assert!(of(path, access).is_err(), "{}", path.display());
            }
            assert!(given_of(path, &home, &own).is_err(), "{}", path.display());
        }
        assert!(of(&home, Write).is_err());
        assert!(given_of(&home, &home, &own).is_err());
        assert_eq!(of(&home, Read).is_ok(), CLOSES_WITHIN);
        #[cfg(unix)]
        {
            let link = root.path().join("link");
            std::os::unix::fs::symlink(&home, &link).unwrap();
            assert!(of(&link, Write).is_err());
            // One that leads out of it is closed anyway.
            std::fs::write(root.path().join("npmrc"), "").unwrap();
            std::os::unix::fs::symlink(root.path().join("npmrc"), home.join(".npmrc")).unwrap();
            let known = real(&home).unwrap();
            let closed = [".ssh", ".config/gh"].map(|name| Folder {
                path: known.join(name),
                access: Access::None,
            });
            let begins = Folder {
                path: known.clone(),
                access: Read,
            };
            assert_eq!(chosen(&link, &home, &own).unwrap(), [&[begins], &closed[..]].concat());
            assert_eq!(closed_of(&home.join(".later"), &own).unwrap(), known.join(".later"));
            assert!(closed_of(&own.join("key"), &own).is_err());
        }
        assert_eq!(
            chosen(&work, &home, &own).unwrap(),
            [Folder {
                path: real(&work).unwrap(),
                access: Write
            }]
        );
        let [film, key] = [work.join("film.mov"), own.join("key")];
        for file in [&film, &key] {
            std::fs::write(file, "").unwrap();
        }
        assert!(of(&film, Read).is_err());
        assert_eq!(given_of(&film, &home, &own).unwrap(), real(&film).unwrap());
        assert!(given_of(&key, &home, &own).is_err());
    }
}
