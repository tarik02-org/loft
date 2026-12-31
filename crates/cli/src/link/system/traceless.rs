//! A command that is to leave nothing. What runs in the sandbox can begin no other one inside, so it asks the keeper: it
//! hands over what it reads and writes, waits, and ends as the command has. The keeper starts that in a sandbox beside the
//! first, which sees the same, reaches no network and keeps nothing.

use std::io::{self, BufRead, BufReader, ErrorKind, IoSlice, IoSliceMut, Write};
use std::mem::MaybeUninit;
use std::os::fd::{AsFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::os::unix::process::ExitStatusExt;
use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use loft_resident::files::{gone, private_folder};
use loft_resident::problem::{Problem, Result};
use rustix::cmsg_space;
use rustix::io::{FdFlags, fcntl_setfd};
use rustix::net::{
    RecvAncillaryBuffer, RecvAncillaryMessage, RecvFlags, SendAncillaryBuffer, SendAncillaryMessage, SendFlags,
    recvmsg, sendmsg,
};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, Interest};
use tokio::process::Command;
use tokio::time::sleep;

use super::unix::{Stream, listen, sandbox_of};
use crate::link::keeper::Keeper;

/// What it reads, what it prints, and what it says of problems.
type Ends = [OwnedFd; 3];

/// More than a system lets a program be started with.
const LONGEST: u64 = 4 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Asked {
    line: Vec<String>,
    begins_in: PathBuf,
    terminal: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Ended {
    Code(i32),
    Problem(String),
}

/// What stands before a command in the sandbox that is to leave nothing.
pub fn before(keeper: &Keeper) -> Option<Vec<String>> {
    let at = keeper.place.traceless();
    let words = [keeper.program.to_str()?, "link", "traceless", at.to_str()?, "--"];
    Some(words.map(str::to_owned).into())
}

/// In the sandbox: has the keeper run it, and answers with what it ended with. If this is ended, so is that.
pub fn ask(at: &Path, line: Vec<String>) -> Result<i32> {
    let asked = Asked {
        line,
        begins_in: std::env::current_dir()?,
        terminal: std::env::var("TERM").unwrap_or_default(),
    };
    let mut keeper = UnixStream::connect(at)
        .map_err(|error| Problem::said(format!("Loft Link can't start commands here now: {error}")))?;
    let (stdin, stdout, stderr) = (io::stdin(), io::stdout(), io::stderr());
    let ends = [stdin.as_fd(), stdout.as_fd(), stderr.as_fd()];
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(3))];
    let mut more = SendAncillaryBuffer::new(&mut space);
    more.push(SendAncillaryMessage::ScmRights(&ends));
    sendmsg(&keeper, &[IoSlice::new(b"\n")], &mut more, SendFlags::empty()).map_err(io::Error::from)?;
    let mut said = serde_json::to_vec(&asked)?;
    said.push(b'\n');
    keeper.write_all(&said)?;
    let mut answer = String::new();
    BufReader::new(keeper).read_line(&mut answer)?;
    if answer.is_empty() {
        return Err(Problem::said(
            "Loft Link restarted while this was running, so it was stopped",
        ));
    }
    match serde_json::from_str(&answer)? {
        Ended::Code(code) => Ok(code),
        Ended::Problem(words) => Err(Problem::said(words)),
    }
}

/// Outside: takes all that ask, for as long as the keeper is there.
pub async fn serve(keeper: Arc<Keeper>) -> Result<()> {
    let (at, tmp) = (keeper.place.traceless(), keeper.place.traceless_tmp());
    // What was left by one that was ended before it could throw it away.
    gone(std::fs::remove_dir_all(&tmp)).map_err(|error| Problem::at(&tmp, error))?;
    let listening = listen(&at).map_err(|error| Problem::at(&at, error))?;
    loop {
        match listening.accept().await {
            Ok((mut one, _)) => {
                let keeper = keeper.clone();
                tokio::spawn(async move {
                    let ended = match run(&mut one, &keeper).await {
                        Ok(Some(status)) => Ended::Code(code_of(status)),
                        Ok(None) => return,
                        Err(problem) => Ended::Problem(problem.to_string()),
                    };
                    if let Ok(mut line) = serde_json::to_vec(&ended) {
                        line.push(b'\n');
                        let _ = one.write_all(&line).await;
                    }
                });
            }
            // Such as too many open files, which pass.
            Err(_) => sleep(Duration::from_millis(100)).await,
        }
    }
}

/// A `tmp` for one of them.
fn new_tmp(keeper: &Keeper) -> Result<PathBuf> {
    static LAST: AtomicU64 = AtomicU64::new(0);

    let own = keeper.place.traceless_tmp();
    let tmp = own.join(LAST.fetch_add(1, Ordering::Relaxed).to_string());
    for path in [&own, &tmp] {
        private_folder(path).map_err(|error| Problem::at(path, error))?;
    }
    Ok(tmp)
}

/// Such a sandbox, which is of the rules as they are now.
fn beside(keeper: &Keeper, tmp: &Path, begins_in: &Path, terminal: &str) -> Result<Command> {
    let command = keeper.closing(|closing| {
        sandbox_of(closing, tmp, |sandbox| {
            loft_sandbox::traceless(sandbox, begins_in, terminal)
        })
    })?;
    let command = Command::from(command);
    #[cfg(target_os = "macos")]
    let command = {
        let mut command = command;
        command.arg(&keeper.program).args(["link", "within", "--"]);
        command
    };
    Ok(command)
}

/// A pi-env in one of them, for what was given after the first sandbox began. It ends with its connection.
pub fn reader(keeper: &Keeper, program: &str, token: &str) -> Result<Stream> {
    let (own, its) = UnixStream::pair()?;
    own.set_nonblocking(true)?;
    let tmp = new_tmp(keeper)?;
    let mut child = beside(keeper, &tmp, &keeper.place.home(), "dumb")?
        .arg(keeper.place.program(program))
        .args(["serve", "--token", token])
        .stdin(Stdio::from(OwnedFd::from(its.try_clone()?)))
        .stdout(Stdio::from(OwnedFd::from(its)))
        .spawn()?;
    tokio::spawn(async move {
        let _ = child.wait().await;
        let _ = std::fs::remove_dir_all(&tmp);
    });
    Ok(Stream::from_std(own)?)
}

/// Nothing if whoever asked has gone: then it was ended.
async fn run(one: &mut Stream, keeper: &Keeper) -> Result<Option<ExitStatus>> {
    let [stdin, stdout, stderr] = ends_from(one).await?;
    let mut line = String::new();
    let mut from = tokio::io::BufReader::new(one);
    (&mut from).take(LONGEST).read_line(&mut line).await?;
    let Asked {
        line,
        begins_in,
        terminal,
    } = serde_json::from_str(&line)?;
    if keeper.config().paused.is_some() {
        return Err(Problem::said("A person has paused this computer"));
    }
    let tmp = new_tmp(keeper)?;
    let ended = async {
        let mut command = beside(keeper, &tmp, &begins_in, &terminal)?;
        let mut child = command
            .args(line)
            .stdin(Stdio::from(stdin))
            .stdout(Stdio::from(stdout))
            .stderr(Stdio::from(stderr))
            .spawn()?;
        // It holds the ends too, and whoever reads them waits until nobody does.
        drop(command);
        tokio::select! {
            status = child.wait() => Ok(Some(status?)),
            _ = from.read_u8() => {
                end(&mut child).await;
                Ok(None)
            }
        }
    }
    .await;
    let _ = std::fs::remove_dir_all(&tmp);
    ended
}

/// bubblewrap takes all in the sandbox with it.
#[cfg(target_os = "linux")]
async fn end(child: &mut tokio::process::Child) {
    let _ = child.kill().await;
}

/// `within` ends all others, and then itself.
#[cfg(target_os = "macos")]
async fn end(child: &mut tokio::process::Child) {
    use rustix::process::{Pid, Signal, kill_process};

    if let Some(pid) = child.id().and_then(|id| Pid::from_raw(id.cast_signed())) {
        let _ = kill_process(pid, Signal::TERM);
    }
    let _ = child.wait().await;
}

/// They come with the first byte.
async fn ends_from(one: &Stream) -> Result<Ends> {
    let took = loop {
        one.readable().await?;
        match one.try_io(Interest::READABLE, || take_ends(one)) {
            Err(error) if error.kind() == ErrorKind::WouldBlock => {}
            took => break took?,
        }
    };
    took.try_into()
        .map_err(|_| Problem::said("Somebody asked for a command and handed over nothing to print to"))
}

fn take_ends(one: &Stream) -> io::Result<Vec<OwnedFd>> {
    let mut byte = [0];
    let mut space = [MaybeUninit::uninit(); cmsg_space!(ScmRights(3))];
    let mut more = RecvAncillaryBuffer::new(&mut space);
    recvmsg(one, &mut [IoSliceMut::new(&mut byte)], &mut more, RecvFlags::empty())?;
    let mut all = Vec::new();
    for message in more.drain() {
        if let RecvAncillaryMessage::ScmRights(ends) = message {
            all.extend(ends);
        }
    }
    for end in &all {
        // What else is started meanwhile is not to hold them open.
        fcntl_setfd(end, FdFlags::CLOEXEC)?;
    }
    Ok(all)
}

/// As a shell says it of one that was ended by a signal.
fn code_of(status: ExitStatus) -> i32 {
    status.code().unwrap_or_else(|| 128 + status.signal().unwrap_or(0))
}

/// On macOS nothing ends together with all in a sandbox, so this is the first in it: it starts the command, and ends all
/// that this has left.
#[cfg(target_os = "macos")]
pub fn within(line: &[String]) -> Result<i32> {
    use super::door::ending;

    ending::prepare()?;
    let (program, words) = line
        .split_first()
        .ok_or_else(|| Problem::said("No command was given"))?;
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let ended = runtime.block_on(async {
        // Before anything runs that would have to be ended.
        let mut asked = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
        let mut child = Command::new(program)
            .args(words)
            .spawn()
            .map_err(|error| Problem::said(format!("{program}: {error}")))?;
        tokio::select! {
            status = child.wait() => Ok(code_of(status?)),
            _ = asked.recv() => Ok(1),
        }
    });
    ending::end_all();
    ended
}
