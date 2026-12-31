//! Holds the rights of the sandbox for as long as the program in it runs.

use std::collections::BTreeSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use loft_resident::problem::{Problem, Result};
use serde::{Deserialize, Serialize};
use srt_win::SRT_WIN_DISPATCH_ARG1;

use super::system::{hide, show};
use super::{verify, who};
use crate::refused::refused;
use crate::{Access, Inside, Run, Sandbox};

/// The first word for a holder, and behind it what to hold.
pub const HOLDER: &str = "--loft-sandbox-holder";
/// Before what it says of a folder that the sandbox does without.
pub const LEFT_OUT: &str = "left out: ";

#[derive(Serialize, Deserialize)]
pub struct Held {
    program: PathBuf,
    arguments: Vec<String>,
    home: PathBuf,
    environment: Vec<(String, String)>,
    /// Without these there is no sandbox.
    own: Rights,
    /// What the person chose.
    chosen: Rights,
    mark: PathBuf,
}

#[derive(Clone, Serialize, Deserialize)]
struct Rights {
    read: Vec<PathBuf>,
    write: Vec<PathBuf>,
}

impl Held {
    pub fn of(sandbox: &Sandbox<'_>, inside: &Inside, arguments: &[&str], mark: &Path) -> Self {
        let there = |access: Access| {
            let of_person = sandbox.folders.iter().filter(move |one| one.access == access);
            let there = of_person.map(|one| one.path.to_owned()).filter(|path| path.exists());
            there.collect()
        };
        Self {
            program: sandbox.program.into(),
            arguments: arguments.iter().map(ToString::to_string).collect(),
            home: sandbox.home.into(),
            environment: environment(sandbox, inside.port),
            own: Rights {
                read: vec![sandbox.program.into(), sandbox.programs.into()],
                write: vec![sandbox.home.into(), sandbox.tmp.into()],
            },
            chosen: Rights {
                read: there(Access::Read),
                write: there(Access::Write),
            },
            mark: mark.into(),
        }
    }
}

impl Rights {
    /// Each path by itself.
    fn each(&self) -> impl Iterator<Item = Self> {
        let read = self.read.iter().map(|path| Self {
            read: vec![path.clone()],
            write: Vec::new(),
        });
        let write = self.write.iter().map(|path| Self {
            read: Vec::new(),
            write: vec![path.clone()],
        });
        read.chain(write)
    }

    fn add(&mut self, more: Self) {
        self.read.extend(more.read);
        self.write.extend(more.write);
    }
}

/// What all in the sandbox have beside what Windows gives its user.
fn environment(sandbox: &Sandbox<'_>, port: u16) -> Vec<(String, String)> {
    let proxy = format!("http://127.0.0.1:{port}");
    let tmp = sandbox.tmp.display().to_string();
    [
        ("PATH", sandbox.path.to_owned()),
        ("HOME", sandbox.home.display().to_string()),
        ("TEMP", tmp.clone()),
        ("TMP", tmp.clone()),
        ("TMPDIR", tmp),
        // Node has the other ones only if it is told so. Names are the same in large and small letters here.
        ("NODE_USE_ENV_PROXY", "1".to_owned()),
        ("HTTP_PROXY", proxy.clone()),
        ("HTTPS_PROXY", proxy),
    ]
    .map(|(name, value)| (name.to_owned(), value))
    .into()
}

pub fn hold(held: &str) -> i32 {
    let run = || -> Result<i32> {
        let held: Held = serde_json::from_str(held)?;
        let mut mark = marked(&held.mark)?;
        // What a holder has left that was ended before it could take its rights back.
        srt(&["acl", "recover"], "")?;
        with(&held.own, |own, who| {
            // Somebody may have taken away since what holds the sandbox back.
            verify()?;
            let rights = give_chosen(&held, own, who);
            let seen = see_above(&rights, &mut mark, who)?;
            let ended = run_in(&held, own);
            for folder in seen {
                let _ = hide(&folder, who);
            }
            let _ = mark.set_len(0);
            ended
        })
    };
    run().unwrap_or_else(|error| {
        eprintln!("{error}");
        1
    })
}

/// Tries whether the sandbox holds, without one.
pub fn try_it() -> Result<()> {
    // It is started as the user of the sandbox, and is in a folder of the person.
    let rights = Rights {
        read: vec![std::env::current_exe()?],
        write: Vec::new(),
    };
    with(&rights, |_, _| verify())
}

/// Does something while the user of the sandbox has these rights, which this process holds.
fn with<A>(rights: &Rights, run: impl FnOnce(&str, &str) -> Result<A>) -> Result<A> {
    let (own, who) = (std::process::id().to_string(), who()?);
    give(rights, &own, &who)?;
    let done = run(&own, &who);
    srt(&["acl", "revoke", "--holder-pid", &own, "--sandbox-user-sid", &who], "")?;
    done
}

/// All of these, or none.
fn give(rights: &Rights, own: &str, who: &str) -> Result<()> {
    srt(
        &["acl", "grant", "--holder-pid", own, "--sandbox-user-sid", who],
        &serde_json::to_string(rights)?,
    )
}

/// All that the sandbox has once it was given what the person chose. It does without a folder that it can't be given:
/// nothing can be closed here, so it only ever sees less by that.
fn give_chosen(held: &Held, own: &str, who: &str) -> Rights {
    let mut rights = held.own.clone();
    for one in held.chosen.each() {
        match give(&one, own, who) {
            Ok(()) => rights.add(one),
            Err(problem) => eprintln!("{LEFT_OUT}{problem}"),
        }
    }
    rights
}

/// Has the sandbox see of the folders above its own that they are there, and no more: `git` and Node look at each on the
/// way. They are noted, as nobody else takes this back if the holder is killed.
fn see_above(rights: &Rights, mark: &mut File, who: &str) -> Result<Vec<PathBuf>> {
    let mut noted = String::new();
    let _ = mark.read_to_string(&mut noted);
    for left in serde_json::from_str::<Vec<PathBuf>>(&noted).unwrap_or_default() {
        let _ = hide(&left, who);
    }
    let above = above(rights);
    mark.set_len(0)?;
    mark.seek(SeekFrom::Start(0))?;
    serde_json::to_writer(&mut *mark, &above)?;
    // Of those that are not the person's to change, everybody sees that they are there.
    let is_shown = |folder: &PathBuf| show(folder, who).is_ok();
    Ok(above.into_iter().filter(is_shown).collect())
}

/// Not the drive, nor what is right on it: that all users of the computer see.
fn above(rights: &Rights) -> Vec<PathBuf> {
    let own: Vec<_> = rights.read.iter().chain(&rights.write).collect();
    let is_below_first = |path: &Path| path.components().count() > 3;
    let all: BTreeSet<_> = own.iter().flat_map(|path| path.ancestors().skip(1)).collect();
    let outside = all
        .into_iter()
        .filter(|path| !own.iter().any(|one| path.starts_with(one)));
    outside
        .filter(|path| is_below_first(path))
        .map(Path::to_owned)
        .collect()
}

/// Windows lets nobody open a file that somebody has for themselves, and closes it with them, however they end.
const IN_USE: i32 = 32;
const PATIENCE: Duration = Duration::from_secs(5);

fn marked(mark: &Path) -> Result<File> {
    let until = Instant::now() + PATIENCE;
    loop {
        let mut options = File::options();
        options
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .share_mode(0);
        match options.open(mark) {
            Ok(file) => return Ok(file),
            // Somebody just looks whether it is held.
            Err(error) if error.raw_os_error() == Some(IN_USE) && Instant::now() < until => {
                thread::sleep(Duration::from_millis(1));
            }
            Err(error) => return Err(Problem::at(mark, error)),
        }
    }
}

/// Whether a sandbox with this mark is there. It is until it has taken its rights back.
pub fn is_held(mark: &Path) -> bool {
    File::open(mark).is_err_and(|error| error.raw_os_error() == Some(IN_USE))
}

/// Runs a single command directly inside the Windows sandbox, inheriting stdio and returning its exit code.
pub fn run(spec: &Run<'_>, proxy_port: Option<u16>, argv: &[String], mark: &Path) -> Result<i32> {
    let (program, arguments) = argv
        .split_first()
        .ok_or_else(|| Problem::said("No command was given"))?;
    let mut read = Vec::new();
    let mut write = Vec::new();
    for one in &spec.folders {
        if !one.path.exists() {
            continue;
        }
        match one.access {
            Access::Read => read.push(one.path.to_path_buf()),
            Access::Write if spec.read_only => read.push(one.path.to_path_buf()),
            Access::Write => write.push(one.path.to_path_buf()),
            Access::None => {}
        }
    }
    let tmp = spec.tmp.display().to_string();
    let mut env: Vec<(String, String)> = spec
        .env
        .iter()
        .filter(|(name, _)| {
            !matches!(
                name.to_ascii_uppercase().as_str(),
                "TEMP" | "TMP" | "TMPDIR" | "HTTP_PROXY" | "HTTPS_PROXY" | "NODE_USE_ENV_PROXY"
            )
        })
        .cloned()
        .collect();
    env.extend([
        ("TEMP".into(), tmp.clone()),
        ("TMP".into(), tmp.clone()),
        ("TMPDIR".into(), tmp),
    ]);
    if let Some(port) = proxy_port {
        let proxy = format!("http://127.0.0.1:{port}");
        env.extend([
            ("NODE_USE_ENV_PROXY".into(), "1".into()),
            ("HTTP_PROXY".into(), proxy.clone()),
            ("HTTPS_PROXY".into(), proxy),
        ]);
    }
    let held = Held {
        program: PathBuf::from(program),
        arguments: arguments.to_vec(),
        home: spec.cwd.to_path_buf(),
        environment: env,
        own: Rights {
            read: vec![spec.program.to_path_buf()],
            write: vec![spec.tmp.to_path_buf()],
        },
        chosen: Rights { read, write },
        mark: mark.to_path_buf(),
    };
    let mut mark = marked(&held.mark)?;
    srt(&["acl", "recover"], "")?;
    with(&held.own, |own, who| {
        verify()?;
        let rights = give_chosen(&held, own, who);
        let seen = see_above(&rights, &mut mark, who)?;
        let ended = run_in_stdio(&held, own, Stdio::inherit());
        for folder in seen {
            let _ = hide(&folder, who);
        }
        let _ = mark.set_len(0);
        ended
    })
}

/// Has the program run in the sandbox until it ends, or this process does.
fn run_in(held: &Held, own: &str) -> Result<i32> {
    run_in_stdio(held, own, Stdio::null())
}

fn run_in_stdio(held: &Held, own: &str, stdin: Stdio) -> Result<i32> {
    let mut command = Command::new(std::env::current_exe()?);
    command.args([SRT_WIN_DISPATCH_ARG1, "exec", "--quiet", "--write-restricted-token"]);
    command.args(["--held-by", own]);
    for (name, value) in &held.environment {
        command.args(["--env", &format!("{name}={value}")]);
    }
    let ended = command
        .arg("--")
        .arg(&held.program)
        .args(&held.arguments)
        .current_dir(existing(&held.home)?)
        .stdin(stdin)
        .status()?;
    Ok(ended.code().unwrap_or(1))
}

fn existing(path: &Path) -> Result<&Path> {
    if path.is_dir() {
        Ok(path)
    } else {
        Err(Problem::said(format!("{} no longer exists", path.display())))
    }
}

/// Has `srt-win` do something in a process of its own, as it ends the one that it is in.
fn srt(words: &[&str], input: &str) -> Result<()> {
    let mut child = Command::new(std::env::current_exe()?)
        .arg(SRT_WIN_DISPATCH_ARG1)
        .args(words)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input.as_bytes())?;
    }
    let done = child.wait_with_output()?;
    if done.status.success() {
        Ok(())
    } else {
        let said = String::from_utf8_lossy(&done.stderr);
        Err(Problem::said(
            refused(&said).unwrap_or_else(|| super::last_line(&done.stderr)),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_what_is_above_its_folders_and_not_within_them() {
        let paths = |all: &[&str]| all.iter().map(PathBuf::from).collect::<Vec<_>>();
        let rights = Rights {
            read: paths(&[r"C:\Users\kim\books"]),
            write: paths(&[r"C:\Users\kim\work\site", r"C:\Users\kim\work\site\inner", r"D:\data"]),
        };
        assert_eq!(above(&rights), paths(&[r"C:\Users\kim", r"C:\Users\kim\work"]));
    }
}
