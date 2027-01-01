//! What macOS and Linux have in common.

use std::fs::File;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};

use loft_resident::problem::{Problem, Result};

use crate::{Access, Folder, HAS_OWN_NETWORK, Inside, Run, Sandbox, own};

/// Starts the program with these arguments and this as its standard input. What it says of its troubles is in the log.
pub fn start(
    sandbox: &Sandbox<'_>,
    inside: &Inside,
    arguments: &[&str],
    stdin: impl Into<Stdio>,
    log: &Path,
) -> Result<Child> {
    let mut command = own::closed(sandbox, inside.port)?;
    command
        .arg(sandbox.program)
        .args(arguments)
        .stdin(stdin)
        .stdout(Stdio::null())
        .stderr(File::create(log).map_err(|error| Problem::at(log, error))?)
        .process_group(0);
    command.spawn().map_err(own::not_started)
}

/// Whether the sandbox can be given access to this, and why not. Here it needs no rights of its own.
pub fn can_give(_path: &Path) -> Result<()> {
    Ok(())
}

/// Which folders a sandbox does without, as it could not be given them, by its log.
pub fn left_out(_log: &Path) -> Vec<String> {
    Vec::new()
}

/// What a program is started by that is to leave nothing, beside a sandbox that keeps what is written: it sees the same, and
/// reaches no network. What it writes is gone with it, or where the system cannot do that, it can write in its `tmp` alone.
/// Who starts it takes a `tmp` for it and throws that away.
pub fn traceless(sandbox: &Sandbox<'_>, begins_in: &Path, terminal: &str) -> Result<Command> {
    own::traceless(sandbox, begins_in, terminal)
}

/// Builds a sandboxed command to run directly, inheriting stdio and returning the wrapped command's exit status.
pub fn direct(spec: &Run<'_>) -> Result<Command> {
    own::direct(spec)
}

/// Maps a spawn failure of the underlying OS sandbox binary into a clear problem.
pub fn not_started(error: std::io::Error) -> Problem {
    own::not_started(error)
}

/// All that is named but `tmp`, and what the program itself needs among it. The wider ones are first, so that the later one
/// counts.
pub fn places<'a>(sandbox: &'a Sandbox<'_>) -> Result<Vec<Folder<'a>>> {
    let mut all = sandbox.folders.clone();
    all.extend([
        Folder {
            path: sandbox.home,
            access: Access::Write,
        },
        Folder {
            path: sandbox.program,
            access: Access::Read,
        },
        Folder {
            path: sandbox.programs,
            access: Access::Read,
        },
        Folder {
            path: folder_of(sandbox.out)?,
            access: Access::Read,
        },
    ]);
    all.sort_by(|one, other| one.path.cmp(other.path));
    Ok(all)
}

/// The folder that a socket is in.
pub fn folder_of(socket: &Path) -> Result<&Path> {
    socket
        .parent()
        .ok_or_else(|| Problem::said(format!("{} is in no folder", socket.display())))
}

/// What all commands in the sandbox have in their environment, and nothing else of this process.
/// Without a port there is no network.
pub fn environment(
    sandbox: &Sandbox<'_>,
    tmp: &Path,
    port: Option<u16>,
    language: &str,
) -> Vec<(&'static str, String)> {
    let mut all = vec![
        ("PATH", sandbox.path.to_owned()),
        ("HOME", sandbox.home.display().to_string()),
        ("TMPDIR", tmp.display().to_string()),
        ("LANG", language.to_owned()),
    ];
    let Some(port) = port else { return all };
    let proxy = format!("http://127.0.0.1:{port}");
    // Node has the other ones only if it is told so.
    all.push(("NODE_USE_ENV_PROXY", "1".to_owned()));
    if HAS_OWN_NETWORK {
        all.extend(["NO_PROXY", "no_proxy"].map(|name| (name, "localhost,127.0.0.1,::1".to_owned())));
    }
    all.extend(["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"].map(|name| (name, proxy.clone())));
    all
}
