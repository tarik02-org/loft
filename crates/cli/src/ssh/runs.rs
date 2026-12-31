//! Commands and shells that somebody runs over SSH, with a terminal or without.

use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use russh::server::{Handle, Msg};
use russh::{Channel, ChannelMsg, ChannelReadHalf};
use tokio::io::{AsyncWrite, AsyncWriteExt, copy};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio::time::timeout;

#[derive(Default)]
pub struct Asked {
    pub env: Vec<(String, String)>,
    /// With one it runs in a terminal.
    pub screen: Option<Size>,
}

#[derive(Clone, Copy)]
pub struct Size {
    cols: u16,
    rows: u16,
}

impl Size {
    pub fn of(cols: u32, rows: u32) -> Self {
        // Who has no window says nothing.
        let or = |one: u32, usual: u16| match u16::try_from(one) {
            Ok(0) => usual,
            size => size.unwrap_or(u16::MAX),
        };
        Self {
            cols: or(cols, 80),
            rows: or(rows, 24),
        }
    }

    fn of_pty(self) -> PtySize {
        PtySize {
            cols: self.cols,
            rows: self.rows,
            ..PtySize::default()
        }
    }
}

/// The terminal ends with it.
pub struct Screen(Box<dyn MasterPty + Send>);

impl Screen {
    pub fn resize(&self, size: Size) {
        let _ = self.0.resize(size.of_pty());
    }
}

/// What a command has printed as it ends is waited for this long, as what it left running may hold its output.
const LAST_WORDS: Duration = Duration::from_secs(1);

/// Runs a line, or a shell without one, until it ends or nobody listens any more.
pub fn run(channel: Channel<Msg>, asked: Asked, line: Option<String>, handle: Handle) -> Result<Option<Screen>> {
    match asked.screen {
        Some(size) => in_terminal(channel, &asked.env, size, line, handle).map(Some),
        None => with_pipes(channel, asked.env, line, handle).map(|()| None),
    }
}

fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_else(std::env::temp_dir)
}

/// That of the user, if the environment says so. A machine from an image may say nothing.
fn shell() -> OsString {
    let known = std::env::var_os("SHELL").filter(|shell| !shell.is_empty());
    let there = |path: &&str| std::path::Path::new(path).exists();
    known.unwrap_or_else(|| {
        if cfg!(windows) {
            return "powershell.exe".into();
        }
        ["/bin/bash", "/usr/bin/bash"]
            .iter()
            .find(|path| there(path))
            .unwrap_or(&"/bin/sh")
            .into()
    })
}

/// How the shell is told to run a line: PowerShell and all others take the same.
const RUNS: &str = "-c";

pub async fn end(handle: &Handle, id: russh::ChannelId, code: u32) {
    let _ = handle.exit_status_request(id, code).await;
    let _ = handle.eof(id).await;
    let _ = handle.close(id).await;
}

/// The shell, with a line or as at a sign-in, in a session of its own. All that is in the one of this program is ended with
/// it, and an editor's server is to outlive a connection that broke.
#[cfg(unix)]
fn apart(line: Option<String>) -> Result<Command> {
    let mut command = Command::new(std::env::current_exe()?);
    command.args(["ssh", "begin"]);
    if let Some(line) = line {
        command.arg("--line").arg(line);
    }
    Ok(command)
}
#[cfg(windows)]
fn apart(line: Option<String>) -> Result<Command> {
    let mut command = Command::new(shell());
    if let Some(line) = line {
        command.arg(RUNS).arg(line);
    }
    Ok(command)
}

/// Becomes that shell. Rust itself starts nothing in another session yet.
#[cfg(unix)]
pub fn begin(line: Option<String>) -> Problem {
    use std::os::unix::process::CommandExt;

    if let Err(error) = rustix::process::setsid() {
        return Problem::said(error.to_string());
    }
    let shell = shell();
    let mut command = std::process::Command::new(&shell);
    match line {
        Some(line) => command.arg(RUNS).arg(line),
        // With this before its name it reads what the user has set up for a sign-in.
        None => command.arg0(format!(
            "-{}",
            PathBuf::from(&shell).file_name().unwrap_or_default().display()
        )),
    };
    Problem::said(format!("Couldn't start {}: {}", shell.display(), command.exec()))
}

fn with_pipes(channel: Channel<Msg>, env: Vec<(String, String)>, line: Option<String>, handle: Handle) -> Result<()> {
    let mut command = apart(line)?;
    let mut child = command
        .envs(env)
        .current_dir(home())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| Problem::said(format!("Couldn't start anything here: {error}")))?;
    let (Some(stdin), Some(mut out), Some(mut err)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(Problem::said("The command has no pipes"));
    };
    let id = channel.id();
    let (from, to) = channel.split();
    let (mut to_out, mut to_err) = (to.make_writer(), to.make_writer_ext(Some(1)));
    tokio::spawn(async move {
        let printed = async { tokio::join!(copy(&mut out, &mut to_out), copy(&mut err, &mut to_err)) };
        tokio::pin!(printed);
        let typing = tokio::spawn(typed(from, stdin));
        // Whoever closes its output may go on for long.
        let status = tokio::select! {
            status = child.wait() => {
                let _ = timeout(LAST_WORDS, &mut printed).await;
                status
            }
            _ = &mut printed => child.wait().await,
        };
        typing.abort();
        end(&handle, id, status.map_or(255, code_of)).await;
    });
    Ok(())
}

fn code_of(status: std::process::ExitStatus) -> u32 {
    #[cfg(unix)]
    let signal = std::os::unix::process::ExitStatusExt::signal(&status);
    #[cfg(windows)]
    let signal: Option<i32> = None;
    // As a shell says it.
    let code = status.code().or(signal.map(|signal| 128 + signal));
    code.and_then(|code| u32::try_from(code).ok()).unwrap_or(255)
}

/// Hands on what comes, until all has come.
async fn typed(mut from: ChannelReadHalf, mut to: impl AsyncWrite + Unpin) {
    while let Some(word) = from.wait().await {
        match word {
            ChannelMsg::Data { data } => {
                if to.write_all(&data).await.is_err() || to.flush().await.is_err() {
                    break;
                }
            }
            ChannelMsg::Eof | ChannelMsg::Close => break,
            _ => {}
        }
    }
}

fn in_terminal(
    channel: Channel<Msg>,
    env: &[(String, String)],
    size: Size,
    line: Option<String>,
    handle: Handle,
) -> Result<Screen> {
    let wrong = |error: String| Problem::said(format!("Couldn't open a terminal: {error}"));
    let pair = native_pty_system()
        .openpty(size.of_pty())
        .map_err(|error| wrong(error.to_string()))?;
    let mut command = match line {
        Some(line) => {
            let mut command = CommandBuilder::new(shell());
            command.args([RUNS, &line]);
            command
        }
        // The user's own, as at a sign-in.
        None => CommandBuilder::new_default_prog(),
    };
    command.env("SHELL", shell());
    for (name, value) in env {
        command.env(name, value);
    }
    command.cwd(home());
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| wrong(error.to_string()))?;
    drop(pair.slave);
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| wrong(error.to_string()))?;
    let mut writer = pair.master.take_writer().map_err(|error| wrong(error.to_string()))?;

    let id = channel.id();
    let (mut from, to) = channel.split();
    let mut to = to.make_writer();
    // A terminal is read and written by threads of its own.
    let (say, mut said) = mpsc::channel::<Vec<u8>>(16);
    std::thread::spawn(move || {
        let mut some = vec![0; 16 * 1024];
        while let Ok(read) = reader.read(&mut some) {
            if read == 0 || say.blocking_send(some[..read].to_vec()).is_err() {
                break;
            }
        }
    });
    let (keys, mut pressed) = mpsc::channel::<Vec<u8>>(16);
    std::thread::spawn(move || {
        while let Some(bytes) = pressed.blocking_recv() {
            if writer.write_all(&bytes).and_then(|()| writer.flush()).is_err() {
                break;
            }
        }
    });
    let killer = Arc::new(std::sync::Mutex::new(child.clone_killer()));
    let typing = tokio::spawn(async move {
        while let Some(word) = from.wait().await {
            if let ChannelMsg::Data { data } = word
                && keys.send(data.to_vec()).await.is_err()
            {
                break;
            }
        }
        // Whoever has typed is gone.
        if let Ok(mut killer) = killer.lock() {
            let _ = killer.kill();
        }
    });
    let mut ended = tokio::task::spawn_blocking(move || child.wait());
    tokio::spawn(async move {
        let printed = async {
            while let Some(bytes) = said.recv().await {
                if to.write_all(&bytes).await.is_err() {
                    break;
                }
            }
        };
        tokio::pin!(printed);
        let status = tokio::select! {
            status = &mut ended => {
                let _ = timeout(LAST_WORDS, &mut printed).await;
                status
            }
            () = &mut printed => ended.await,
        };
        typing.abort();
        end(
            &handle,
            id,
            status
                .ok()
                .and_then(std::result::Result::ok)
                .map_or(255, |status| status.exit_code()),
        )
        .await;
    });
    Ok(Screen(pair.master))
}
