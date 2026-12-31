//! Has the system start a program when its user signs in, and again whenever it ends.

#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod own;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod own;
#[cfg(windows)]
#[path = "windows.rs"]
mod own;

use std::path::PathBuf;

use crate::problem::Result;

pub struct Service {
    /// As a person reads it: `Loft Link`.
    pub title: &'static str,
    /// Of the unit of systemd, or the label of launchd. Another one of the same program has another name.
    pub name: String,
    /// What is started, with these arguments, which are plain words.
    pub program: PathBuf,
    pub args: &'static [&'static str],
    pub environment: Vec<(String, String)>,
    /// Whether it gives way to all that a person does, with all that it starts. Linux isn't told so.
    pub gives_way: bool,
    /// Where macOS puts what it says of problems. systemd has a place of its own for that, and on Windows the program writes
    /// there itself.
    pub log: PathBuf,
}

impl Service {
    /// Whether one of this name starts this program. There may be one of another folder, which is none of ours.
    pub fn is_there(&self) -> Result<bool> {
        own::is_there(self)
    }

    /// Puts it in the place of one that is there, and starts it. What the one before has started goes on.
    pub fn install(&self) -> Result<()> {
        own::install(self)
    }

    /// Ends this process too, if it is the service.
    pub fn remove(&self) -> Result<()> {
        own::remove(self)
    }
}

/// Runs a tool of the system to its end.
fn tool(command: &mut std::process::Command) -> Result<()> {
    use crate::problem::Problem;

    let name = command.get_program().to_string_lossy().into_owned();
    let done = command
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| Problem::said(format!("{name}: {error}")))?;
    if done.status.success() {
        return Ok(());
    }
    Err(Problem::said(format!(
        "{name}: {}",
        String::from_utf8_lossy(&done.stderr).trim()
    )))
}
