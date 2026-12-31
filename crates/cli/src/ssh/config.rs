//! What `ssh` has to know to get to environments. It is in a file of our own, and the person's has one line that leads to it.

use std::path::PathBuf;

use loft_resident::files::{private_folder, real, text_of, write_private};
use loft_resident::problem::{Problem, Result};

use crate::command::{print, print_done};
use crate::program::Program;

/// Behind the name of an environment, so that it is no other host.
pub const ENDING: &str = ".loft";

/// Loft lets in who is signed in, so there is nothing to ask for. That it is the right host, TLS to Loft says, and what
/// Loft knows of it: so its own key is a new one each time.
fn text(program: &Program) -> String {
    let bin = program.bin();
    // An editor starts `ssh` without the variables of a shell.
    let home = if program.is_usual() || cfg!(windows) {
        String::new()
    } else {
        format!("env LOFT_HOME=\"{}\" ", program.root().display())
    };
    format!(
        "# Written by loft. It is written anew, so what you change here does not stay.
Host *{ENDING}
  ProxyCommand {home}\"{}\" ssh lead %n
  User loft
  PreferredAuthentications none
  StrictHostKeyChecking no
  UserKnownHostsFile /dev/null
  GlobalKnownHostsFile /dev/null
  LogLevel ERROR
  ServerAliveInterval 15
",
        bin.display()
    )
}

/// Also the program, which `ssh` starts from there.
pub fn write(program: &Program) -> Result<()> {
    private_folder(program.root()).map_err(|error| Problem::at(program.root(), error))?;
    program.bring()?;
    write_private(&program.ssh_config(), text(program).as_bytes(), 0o600)
}

fn line(program: &Program) -> String {
    if program.is_usual() {
        "Include ~/.loft/ssh_config".into()
    } else {
        format!("Include \"{}\"", program.ssh_config().display())
    }
}

/// The file that has the line: the person's own, or one of theirs that this includes.
struct Theirs {
    /// As the person knows it.
    called: String,
    path: PathBuf,
    is_chosen: bool,
}

impl Theirs {
    fn of(chosen: Option<PathBuf>) -> Result<Self> {
        let home = || std::env::home_dir().ok_or_else(|| Problem::said("This user has no home folder"));
        Ok(match chosen {
            // The shell has done it, unless the word was in quotes or behind a sign.
            Some(path) => Self {
                called: path.display().to_string(),
                path: match path.strip_prefix("~") {
                    Ok(rest) => home()?.join(rest),
                    Err(_) => std::path::absolute(path)?,
                },
                is_chosen: true,
            },
            None => Self {
                called: "~/.ssh/config".into(),
                path: home()?.join(".ssh/config"),
                is_chosen: false,
            },
        })
    }

    /// As it is on the disk: some have a link in its place.
    fn real(&self) -> PathBuf {
        real(&self.path).unwrap_or_else(|_| self.path.clone())
    }

    fn text(&self) -> Result<String> {
        Ok(text_of(&self.real())?.unwrap_or_default())
    }

    /// `then` is what the person can do by hand, where something else writes the file.
    fn write(&self, text: &str, then: impl FnOnce() -> String) -> Result<()> {
        let file = self.real();
        let written = match file.parent().filter(|folder| !folder.is_dir()) {
            Some(folder) => private_folder(folder).map_err(|error| Problem::at(folder, error)),
            None => Ok(()),
        };
        written
            .and_then(|()| write_private(&file, text.as_bytes(), 0o600))
            .map_err(|problem| {
                // Behind the path, which the person may never have seen.
                let words = problem.to_string();
                let why = words.rsplit_once(": ").map_or(words.as_str(), |(_, why)| why);
                Problem::said(format!("Couldn't write {}: {why}\n\n{}", self.called, then()))
            })
    }
}

/// Before all else, as behind a `Host` it would be for that alone.
fn with(text: &str, line: &str) -> Option<String> {
    let is_there = text.lines().any(|one| one.trim() == line);
    (!is_there).then(|| {
        if text.is_empty() {
            format!("{line}\n")
        } else {
            format!("{line}\n\n{text}")
        }
    })
}

fn without(text: &str, line: &str) -> Option<String> {
    if let Some(rest) = text.strip_prefix(&format!("{line}\n")) {
        return Some(rest.strip_prefix('\n').unwrap_or(rest).to_owned());
    }
    let left: Vec<&str> = text.split_inclusive('\n').filter(|one| one.trim() != line).collect();
    let left = left.concat();
    (left != text).then_some(left)
}

pub fn set_up(program: &Program, chosen: Option<PathBuf>) -> Result<()> {
    write(program)?;
    let (theirs, line) = (Theirs::of(chosen)?, line(program));
    let said = match with(&theirs.text()?, &line) {
        Some(text) => {
            theirs.write(&text, || {
                let by_hand = format!("Add this line to the file yourself, before the first Host:\n\n  {line}");
                if theirs.is_chosen {
                    by_hand
                } else {
                    format!(
                        "{by_hand}\n\nIf that file includes a folder of other files, the line can go into one of those:\n\n  loft ssh setup --config <file>"
                    )
                }
            })?;
            format!("Added one line to {}:\n\n  {line}", theirs.called)
        }
        None => format!("{} already contains this line:\n\n  {line}", theirs.called),
    };
    print_done(&format!(
        "{said}\n\nYou can now use your environments in ssh, scp and editors as <name>{ENDING}"
    ))
}

pub fn remove(program: &Program, chosen: Option<PathBuf>) -> Result<()> {
    let (theirs, line) = (Theirs::of(chosen)?, line(program));
    match without(&theirs.text()?, &line) {
        Some(text) => {
            if theirs.is_chosen && text.trim().is_empty() {
                std::fs::remove_file(&theirs.path)
                    .map_err(|error| Problem::said(format!("Couldn't remove {}: {error}", theirs.called)))?;
            } else {
                theirs.write(&text, || {
                    format!("Remove this line from the file yourself:\n\n  {line}")
                })?;
            }
            print_done(&format!("Removed this line from {}:\n\n  {line}", theirs.called))
        }
        None => print(&format!("{} doesn't contain the line", theirs.called)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINE: &str = "Include ~/.loft/ssh_config";

    #[test]
    fn puts_its_line_before_all_others_and_takes_nothing_else_away() {
        for text in [
            "",
            "Host nas\n  User kim\n",
            "\n# mine\nInclude other\nHost *\n  User kim",
            "Host a\r\n  User b\r\n",
        ] {
            let set_up = with(text, LINE).unwrap();
            assert!(set_up.starts_with(&format!("{LINE}\n")), "{set_up}");
            assert_eq!(with(&set_up, LINE), None);
            assert_eq!(without(&set_up, LINE).as_deref(), Some(text));
        }
        assert_eq!(without("Host nas\n", LINE), None);
    }

    #[test]
    fn finds_the_line_wherever_somebody_has_moved_it() {
        let moved = "Include other\n  Include ~/.loft/ssh_config\nHost nas\n";
        assert_eq!(with(moved, LINE), None);
        assert_eq!(without(moved, LINE).as_deref(), Some("Include other\nHost nas\n"));
    }
}
