//! Windows: a user of its own for the sandbox, whom the firewall lets reach nothing but the proxy, by `srt-win`. An
//! administrator has to make that user once.
//!
//! What is started is not the program but a holder, which is this same program once more: it gives the user their rights
//! on the folders, has the program started, and takes the rights back when that has ended. So nobody else has to live on.

mod holder;
mod system;

use std::fs::File;
use std::net::{Ipv4Addr, TcpListener};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use srt_win::{SRT_WIN_DISPATCH_ARG1, install, user, wfp};
use windows::Win32::System::Threading::{CREATE_BREAKAWAY_FROM_JOB, CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW};

use crate::refused::cannot_give;
use crate::{Inside, Sandbox};
use holder::{HOLDER, Held, LEFT_OUT};

pub use holder::{is_held, run};
pub use system::{Listening, call, is_in_here, listening, pipe, say_into};

/// What `srt-win` ends with if the person did not let an administrator do it.
const REFUSED: i32 = 10;

/// To be called before all else: does what this program was started for by itself, and answers what to end with.
pub fn dispatch() -> Option<i32> {
    let words: Vec<_> = std::env::args_os().skip(1).take(2).collect();
    match words.first()?.to_str()? {
        SRT_WIN_DISPATCH_ARG1 => Some(srt_win::run_from_args(std::env::args_os())),
        HOLDER => Some(holder::hold(words.get(1)?.to_str()?)),
        _ => None,
    }
}

/// Makes the user and what holds them back. Windows asks the person for an administrator.
pub fn set_up() -> Result<()> {
    as_administrator("install")?;
    // The first program of a new user waits for half a minute, until Windows has made their folders.
    check()
}

/// Takes all of that away again.
pub fn take_down() -> Result<()> {
    as_administrator("uninstall")
}

fn as_administrator(what: &str) -> Result<()> {
    let done = own_command()?.args([SRT_WIN_DISPATCH_ARG1, what]).output()?;
    match done.status.code() {
        Some(0) => Ok(()),
        Some(REFUSED) => Err(Problem::said("The change to this computer wasn't approved in Windows")),
        _ => Err(Problem::said(last_line(&done.stderr))),
    }
}

fn own_command() -> Result<Command> {
    let mut command = Command::new(std::env::current_exe()?);
    command.stdin(Stdio::null()).creation_flags(CREATE_NO_WINDOW.0);
    Ok(command)
}

fn last_line(said: &[u8]) -> String {
    let said = String::from_utf8_lossy(said);
    said.trim()
        .lines()
        .last()
        .unwrap_or("Windows gave no details")
        .to_owned()
}

/// Whether there can be a sandbox here, and what to do if not.
pub fn check() -> Result<()> {
    let is_there = install::require_current_setup().is_ok()
        && user::status(user::SANDBOX_USER).is_ok_and(|user| user.exists && user.in_sandbox_group);
    if !is_there {
        return Err(Problem::said("The sandbox isn't set up on this computer yet"));
    }
    holder::try_it()
}

/// Whether the user of the sandbox, who has to have a right on this program, is held back. Only an administrator may read
/// what the firewall lets through, so they try to reach somebody who listens where they may not.
fn verify() -> Result<()> {
    let listening = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let target = listening.local_addr()?.to_string();
    let done = own_command()?
        .args([SRT_WIN_DISPATCH_ARG1, "wfp", "verify", "--write-restricted-token"])
        .args(["--target", &target])
        .output()?;
    if done.status.success() {
        Ok(())
    } else {
        Err(Problem::said(format!(
            "Windows doesn't restrict the sandbox: {}",
            last_line(&done.stderr)
        )))
    }
}

/// One of the ports that the sandbox may reach, on which nobody listens.
pub fn proxy_port() -> Result<u16> {
    let (first, last) = wfp::DEFAULT_PROXY_PORT_RANGE;
    (first..=last)
        .find(|port| TcpListener::bind((Ipv4Addr::LOCALHOST, *port)).is_ok())
        .ok_or_else(|| Problem::said(format!("Other programs use all ports from {first} to {last}")))
}

pub fn tmp_inside(sandbox: &Sandbox<'_>) -> PathBuf {
    sandbox.tmp.into()
}

/// Whether the sandbox can be given access to this, and why not.
pub fn can_give(path: &Path) -> Result<()> {
    system::may_change_rights(path).map_err(|error| Problem::said(cannot_give(path, &error)))
}

/// Which folders a sandbox does without, as it could not be given them, by its log.
pub fn left_out(log: &Path) -> Vec<String> {
    let said = std::fs::read_to_string(log).unwrap_or_default();
    let all = said.lines().filter_map(|line| line.strip_prefix(LEFT_OUT));
    all.map(ToOwned::to_owned).collect()
}

/// The user that all in the sandbox runs as, for the rights of a pipe.
pub fn who() -> Result<String> {
    let setup = install::require_current_setup().map_err(|error| Problem::said(format!("{error:#}")))?;
    Ok(setup.sandbox_user_sid)
}

/// Starts the program with these arguments. It has no input: whoever wants to speak with it makes a `pipe`, and it calls
/// there. What it says of its troubles is in the log. The mark is a file by which one knows whether it is there: `is_held`.
pub fn start(sandbox: &Sandbox<'_>, inside: &Inside, arguments: &[&str], log: &Path, mark: &Path) -> Result<Child> {
    let held = serde_json::to_string(&Held::of(sandbox, inside, arguments, mark))?;
    let log = File::create(log).map_err(|error| Problem::at(log, error))?;
    let started = |more: u32| -> Result<std::io::Result<Child>> {
        let mut command = Command::new(sandbox.program);
        command
            .args([HOLDER, &held])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(log.try_clone()?)
            .creation_flags(CREATE_NO_WINDOW.0 | CREATE_NEW_PROCESS_GROUP.0 | more);
        Ok(command.spawn())
    };
    // A task of Windows ends all that it has started, unless that leaves its job. Not every job lets it.
    let child = match started(CREATE_BREAKAWAY_FROM_JOB.0)? {
        Ok(child) => Ok(child),
        Err(_) => started(0)?,
    };
    let mut child = child.map_err(|error| Problem::said(format!("Couldn't start the sandbox: {error}")))?;
    // Whoever asks now whether it is there has to hear that it is.
    while !is_held(mark) && child.try_wait()?.is_none() {
        thread::sleep(Duration::from_millis(5));
    }
    Ok(child)
}
