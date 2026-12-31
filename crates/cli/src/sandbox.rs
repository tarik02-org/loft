//! Runs a single command inside Loft's OS sandbox (`crates/sandbox`) for local-mode.

use std::path::{Path, PathBuf};

use clap::{Args, Subcommand};
use loft_resident::files::{private_folder, real};
use loft_resident::problem::{Problem, Result};
use loft_sandbox::{Access, Folder, Network, Run};

#[cfg(unix)]
use crate::link::config::KEYS;

/// Server-internal variables that sandboxed agent commands have no reason to see.
const STRIPPED_ENV: [&str; 7] = [
    "LOFT_SERVICE_DIR",
    "LOFT_DATA_DIR",
    "LOFT_DATABASE_URL",
    "LOFT_SECRET_KEY",
    "LOFT_LINK_DIR",
    "LOFT_WEB_DIR",
    "LOFT_PLUGINS_DIR",
];

#[derive(Subcommand)]
pub enum What {
    /// Check whether the OS sandbox is available on this computer
    Check,
    /// Run a command inside the OS sandbox
    Run(RunCommand),
    /// Runs a command as the first process inside a macOS Seatbelt sandbox
    #[cfg(target_os = "macos")]
    #[command(hide = true)]
    Within {
        #[arg(last = true, required = true)]
        line: Vec<String>,
    },
}

#[derive(Args)]
pub struct RunCommand {
    /// Read-only isolation: no network, writes discarded
    #[arg(long)]
    read_only: bool,
    /// Deny Loft's standard home secret locations (~/.ssh, ~/.aws, ~/.loft, etc.)
    #[arg(long)]
    home_secrets: bool,
    /// Folders where the command may write (or overlay in --read-only)
    #[arg(long = "write", value_name = "PATH")]
    write: Vec<PathBuf>,
    /// Folders where the command may read
    #[arg(long = "read", value_name = "PATH")]
    read: Vec<PathBuf>,
    /// Paths closed inside readable folders
    #[arg(long = "deny", value_name = "PATH")]
    deny: Vec<PathBuf>,
    /// Working directory for the command (defaults to current directory)
    #[arg(long, value_name = "PATH")]
    cwd: Option<PathBuf>,
    /// Persistent temporary directory for non-read-only runs
    #[arg(long, value_name = "PATH")]
    tmp: Option<PathBuf>,
    /// The command and its arguments
    #[arg(last = true, required = true)]
    line: Vec<String>,
}

pub fn done_as_asked(what: What) -> Result<()> {
    match what {
        What::Check => loft_sandbox::check(),
        What::Run(cmd) => std::process::exit(run(cmd)?),
        #[cfg(target_os = "macos")]
        What::Within { line } => std::process::exit(crate::link::system::within(&line)?),
    }
}

struct OwnedFolder {
    path: PathBuf,
    access: Access,
}

fn is_stripped(name: &str) -> bool {
    STRIPPED_ENV.iter().any(|one| name.eq_ignore_ascii_case(one))
}

fn filtered_env(vars: impl IntoIterator<Item = (String, String)>) -> Vec<(String, String)> {
    vars.into_iter().filter(|(name, _)| !is_stripped(name)).collect()
}

/// Builds the deduplicated, canonicalized folder rule list for a sandboxed command.
fn build_folders(
    write: &[PathBuf],
    read: &[PathBuf],
    deny: &[PathBuf],
    home: Option<&Path>,
    home_secrets: bool,
    cwd: &Path,
    extra_write: Option<&Path>,
) -> Vec<OwnedFolder> {
    let mut denied: Vec<PathBuf> = Vec::new();
    let mut push_denied = |path: &Path| {
        denied.push(path.to_path_buf());
        if let Ok(resolved) = real(path)
            && resolved != path
        {
            denied.push(resolved);
        }
    };
    for path in deny {
        push_denied(path);
    }
    #[cfg(unix)]
    if home_secrets && let Some(home) = home {
        let base = real(home).unwrap_or_else(|_| home.to_path_buf());
        push_denied(&base.join(".loft"));
        for rel in KEYS {
            push_denied(&base.join(rel));
        }
    }
    #[cfg(not(unix))]
    let _ = (home, home_secrets);

    let is_denied = |path: &Path| denied.iter().any(|closed| path == closed || path.starts_with(closed));
    let mut entries: Vec<OwnedFolder> = Vec::new();
    let mut writable: Vec<PathBuf> = Vec::new();
    let mut readable: Vec<PathBuf> = Vec::new();

    for path in write.iter().map(PathBuf::as_path).chain(extra_write) {
        if let Ok(resolved) = real(path)
            && !is_denied(&resolved)
        {
            writable.push(resolved.clone());
            entries.push(OwnedFolder {
                path: resolved,
                access: Access::Write,
            });
        }
    }
    for path in read {
        if let Ok(resolved) = real(path)
            && !is_denied(&resolved)
        {
            readable.push(resolved.clone());
            entries.push(OwnedFolder {
                path: resolved,
                access: Access::Read,
            });
        }
    }
    // On Unix, expose `cwd` read-only if it lies outside any already-mounted folder and is neither denied nor an
    // ancestor of a denied path (such as `/`), so `bwrap --chdir` and Seatbelt can enter it.
    #[cfg(unix)]
    if cwd != Path::new("/")
        && !is_denied(cwd)
        && !denied.iter().any(|closed| closed.starts_with(cwd))
        && !writable.iter().chain(&readable).any(|open| cwd.starts_with(open))
        && cwd.is_dir()
    {
        entries.push(OwnedFolder {
            path: cwd.to_path_buf(),
            access: Access::Read,
        });
    }
    #[cfg(not(unix))]
    let _ = (cwd, &writable, &readable);

    for path in denied {
        entries.push(OwnedFolder {
            path,
            access: Access::None,
        });
    }

    // Wide-to-narrow; on identical paths, `Access::None` wins over `Access::Read` over `Access::Write`.
    let rank = |access: Access| match access {
        Access::Write => 0_u8,
        Access::Read => 1_u8,
        Access::None => 2_u8,
    };
    entries.sort_by(|one, other| {
        one.path
            .cmp(&other.path)
            .then_with(|| rank(one.access).cmp(&rank(other.access)))
    });
    entries.dedup_by(|later, earlier| {
        if later.path == earlier.path {
            // Keep the stricter rule (later has >= rank).
            earlier.access = later.access;
            true
        } else {
            false
        }
    });
    entries
}

struct EphemeralDir(Option<PathBuf>);

impl Drop for EphemeralDir {
    fn drop(&mut self) {
        if let Some(dir) = self.0.take() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

fn prepare_tmp(read_only: bool, persistent: Option<&Path>) -> Result<(PathBuf, EphemeralDir)> {
    if !read_only && let Some(dir) = persistent {
        private_folder(dir).map_err(|error| Problem::at(dir, error))?;
        return Ok((dir.to_path_buf(), EphemeralDir(None)));
    }
    let name = format!("loft-sandbox-{}-{:016x}", std::process::id(), rand::random::<u64>());
    let dir = std::env::temp_dir().join(name);
    private_folder(&dir).map_err(|error| Problem::at(&dir, error))?;
    Ok((dir.clone(), EphemeralDir(Some(dir))))
}

fn run(cmd: RunCommand) -> Result<i32> {
    let program = std::env::current_exe()?;
    let env = filtered_env(std::env::vars());
    let cwd = match &cmd.cwd {
        Some(path) => real(path).unwrap_or_else(|_| path.clone()),
        None => std::env::current_dir()?,
    };
    let (tmp, _cleanup) = prepare_tmp(cmd.read_only, cmd.tmp.as_deref())?;
    let network = if cmd.read_only { Network::None } else { Network::Open };

    // On Linux, if SSH key forwarding is active in normal mode, expose the agent socket directory.
    #[cfg(target_os = "linux")]
    let ssh_sock_dir = (!cmd.read_only)
        .then(|| {
            env.iter()
                .find(|(name, _)| name == "SSH_AUTH_SOCK")
                .and_then(|(_, sock)| Path::new(sock).parent().map(Path::to_path_buf))
                .filter(|dir| dir.is_dir())
        })
        .flatten();
    #[cfg(not(target_os = "linux"))]
    let ssh_sock_dir: Option<PathBuf> = None;

    let home = std::env::home_dir();
    let owned = build_folders(
        &cmd.write,
        &cmd.read,
        &cmd.deny,
        home.as_deref(),
        cmd.home_secrets,
        &cwd,
        ssh_sock_dir.as_deref(),
    );
    let folders: Vec<Folder<'_>> = owned
        .iter()
        .map(|one| Folder {
            path: one.path.as_path(),
            access: one.access,
        })
        .collect();
    let spec = Run {
        program: &program,
        cwd: &cwd,
        tmp: &tmp,
        folders,
        network,
        read_only: cmd.read_only,
        env,
    };

    run_platform(&spec, &cmd.line)
}

#[cfg(unix)]
fn run_platform(spec: &Run<'_>, line: &[String]) -> Result<i32> {
    use std::os::unix::process::ExitStatusExt;
    use tokio::signal::unix::{SignalKind, signal};

    let mut std_cmd = loft_sandbox::direct(spec)?;
    #[cfg(target_os = "macos")]
    std_cmd.arg(spec.program).args(["sandbox", "within", "--"]).args(line);
    #[cfg(target_os = "linux")]
    std_cmd.args(line);

    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    runtime.block_on(async {
        let mut term = signal(SignalKind::terminate())?;
        let mut int = signal(SignalKind::interrupt())?;
        let mut child = tokio::process::Command::from(std_cmd)
            .spawn()
            .map_err(loft_sandbox::not_started)?;
        let status = tokio::select! {
            status = child.wait() => status?,
            _ = term.recv() => {
                end_child(&mut child).await;
                return Ok(143);
            }
            _ = int.recv() => {
                end_child(&mut child).await;
                return Ok(130);
            }
        };
        Ok(status.code().unwrap_or_else(|| 128 + status.signal().unwrap_or(0)))
    })
}

#[cfg(target_os = "linux")]
async fn end_child(child: &mut tokio::process::Child) {
    let _ = child.kill().await;
}

#[cfg(target_os = "macos")]
async fn end_child(child: &mut tokio::process::Child) {
    use rustix::process::{Pid, Signal, kill_process};

    if let Some(pid) = child.id().and_then(|id| Pid::from_raw(id.cast_signed())) {
        let _ = kill_process(pid, Signal::TERM);
    }
    let _ = child.wait().await;
}

#[cfg(windows)]
fn run_platform(spec: &Run<'_>, line: &[String]) -> Result<i32> {
    let mark = std::env::temp_dir().join("loft-local-sandbox.mark");
    if spec.network == Network::None {
        return loft_sandbox::run(spec, None, line, &mark);
    }
    let port = loft_sandbox::proxy_port()?;
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
    let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port))?;
    listener.set_nonblocking(true)?;
    let proxy = std::thread::spawn(move || {
        let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else {
            return;
        };
        runtime.block_on(windows_proxy::serve(listener, stop_rx));
    });
    let result = loft_sandbox::run(spec, Some(port), line, &mark);
    let _ = stop_tx.send(());
    let _ = proxy.join();
    result
}

/// Lightweight localhost pass-through HTTP/CONNECT proxy so Windows `srt-win` commands with `Network::Open`
/// can reach the network through the WFP proxy port.
#[cfg(windows)]
mod windows_proxy {
    use std::io;
    use std::net::TcpListener as StdTcpListener;
    use std::time::Duration;

    use httparse::{EMPTY_HEADER, Request, Status};
    use tokio::io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional};
    use tokio::net::{TcpListener, TcpStream};
    use tokio::sync::oneshot;
    use tokio::time::timeout;

    const HEAD: usize = 64 * 1024;
    const FIELDS: usize = 128;
    const PATIENCE: Duration = Duration::from_secs(20);

    pub async fn serve(std_listener: StdTcpListener, mut stop: oneshot::Receiver<()>) {
        let Ok(listener) = TcpListener::from_std(std_listener) else {
            return;
        };
        loop {
            tokio::select! {
                _ = &mut stop => break,
                accepted = listener.accept() => {
                    if let Ok((stream, _)) = accepted {
                        tokio::spawn(async move {
                            let _ = handle(stream).await;
                        });
                    }
                }
            }
        }
    }

    async fn handle(mut client: TcpStream) -> io::Result<()> {
        let mut buf = Vec::new();
        let (method, target, head_end) = match timeout(PATIENCE, read_head(&mut client, &mut buf)).await {
            Ok(Ok(Some(parsed))) => parsed,
            _ => return Ok(()),
        };
        let is_connect = method.eq_ignore_ascii_case("CONNECT");
        let Some((host, port, path)) = parse_target(&target, is_connect) else {
            return Ok(());
        };
        let Ok(mut upstream) = TcpStream::connect((host.as_str(), port)).await else {
            let _ = client
                .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await;
            return Ok(());
        };
        if is_connect {
            client.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await?;
            if head_end < buf.len() {
                upstream.write_all(&buf[head_end..]).await?;
            }
        } else {
            let rewritten = rewrite_request(&method, &path, &buf, head_end);
            upstream.write_all(&rewritten).await?;
        }
        let _ = copy_bidirectional(&mut client, &mut upstream).await;
        Ok(())
    }

    async fn read_head(client: &mut TcpStream, buf: &mut Vec<u8>) -> io::Result<Option<(String, String, usize)>> {
        loop {
            if buf.len() > HEAD || client.read_buf(buf).await? == 0 {
                return Ok(None);
            }
            let mut headers = [EMPTY_HEADER; FIELDS];
            let mut req = Request::new(&mut headers);
            match req.parse(buf) {
                Ok(Status::Complete(end)) => {
                    let Some(method) = req.method else { return Ok(None) };
                    let Some(path) = req.path else { return Ok(None) };
                    return Ok(Some((method.to_owned(), path.to_owned(), end)));
                }
                Ok(Status::Partial) => {}
                Err(_) => return Ok(None),
            }
        }
    }

    fn parse_target(target: &str, is_connect: bool) -> Option<(String, u16, String)> {
        if is_connect {
            let (host, port) = target.rsplit_once(':')?;
            let host = host.trim_start_matches('[').trim_end_matches(']');
            return Some((host.to_owned(), port.parse().ok()?, String::new()));
        }
        let rest = target.strip_prefix("http://")?;
        let (authority, path) = match rest.find('/') {
            Some(idx) => (&rest[..idx], &rest[idx..]),
            None => (rest, "/"),
        };
        let (host, port) = match authority.rsplit_once(':') {
            Some((h, p)) if !h.contains(']') => (h, p.parse().ok()?),
            _ => (authority, 80),
        };
        Some((
            host.trim_start_matches('[').trim_end_matches(']').to_owned(),
            port,
            path.to_owned(),
        ))
    }

    fn rewrite_request(method: &str, path: &str, raw: &[u8], head_end: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(raw.len());
        let first_end = raw[..head_end]
            .windows(2)
            .position(|w| w == b"\r\n")
            .unwrap_or(head_end);
        out.extend_from_slice(format!("{method} {path} HTTP/1.1").as_bytes());
        out.extend_from_slice(&raw[first_end..]);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_loft_internal_env_vars_and_keeps_developer_vars() {
        let kept = filtered_env([
            ("PATH".into(), "/usr/local/bin:/usr/bin".into()),
            ("GITHUB_TOKEN".into(), "tok".into()),
            ("LOFT_SERVICE_DIR".into(), "/home/kim/.local/share/loft".into()),
            ("LOFT_DATA_DIR".into(), "/home/kim/.local/share/loft/data".into()),
            ("LOFT_DATABASE_URL".into(), "postgres://...".into()),
            ("LOFT_SECRET_KEY".into(), "secret".into()),
        ]);
        assert_eq!(
            kept,
            vec![
                ("PATH".into(), "/usr/local/bin:/usr/bin".into()),
                ("GITHUB_TOKEN".into(), "tok".into()),
            ]
        );
    }

    #[test]
    fn denies_explicit_paths_and_home_secrets_over_readable_home() {
        let top = tempfile::tempdir().unwrap();
        let home = top.path().join("home");
        let work = home.join("work");
        let ssh = home.join(".ssh");
        let loft_data = top.path().join("loft-data");
        for dir in [&home, &work, &ssh, &loft_data] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let entries = build_folders(
            std::slice::from_ref(&work),
            std::slice::from_ref(&home),
            std::slice::from_ref(&loft_data),
            Some(&home),
            true,
            &work,
            None,
        );
        let access_of = |path: &Path| {
            let target = real(path).unwrap_or_else(|_| path.to_path_buf());
            entries.iter().find(|one| one.path == target).map(|one| one.access)
        };
        assert_eq!(access_of(&work), Some(Access::Write));
        assert_eq!(access_of(&home), Some(Access::Read));
        assert_eq!(access_of(&loft_data), Some(Access::None));
        #[cfg(unix)]
        {
            assert_eq!(access_of(&ssh), Some(Access::None));
            assert_eq!(access_of(&home.join(".loft")), Some(Access::None));
        }
    }

    #[test]
    fn explicit_deny_overrides_write_on_same_path() {
        let top = tempfile::tempdir().unwrap();
        let secret = top.path().join("secret");
        std::fs::create_dir_all(&secret).unwrap();
        let entries = build_folders(
            std::slice::from_ref(&secret),
            &[],
            std::slice::from_ref(&secret),
            None,
            false,
            top.path(),
            None,
        );
        let target = real(&secret).unwrap();
        assert_eq!(
            entries.iter().find(|one| one.path == target).map(|one| one.access),
            Some(Access::None)
        );
    }

    #[cfg(unix)]
    #[test]
    fn runs_real_sandbox_when_platform_supports_it() {
        if loft_sandbox::check().is_err() {
            return;
        }
        let top = tempfile::tempdir().unwrap();
        let home = top.path().join("home");
        let work = home.join("work");
        let outside = home.join("outside");
        let secret = home.join(".ssh");
        for dir in [&home, &work, &outside, &secret] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(work.join("existing.txt"), "before\n").unwrap();
        std::fs::write(outside.join("note.txt"), "outside\n").unwrap();
        std::fs::write(secret.join("id_ed25519"), "TOP_SECRET\n").unwrap();

        let home = real(&home).unwrap();
        let work = real(&work).unwrap();
        let outside = real(&outside).unwrap();
        let secret = real(&secret).unwrap();

        let program = std::env::current_exe().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let entries = build_folders(
            std::slice::from_ref(&work),
            std::slice::from_ref(&home),
            &[],
            Some(&home),
            true,
            &work,
            None,
        );
        let folders: Vec<Folder<'_>> = entries
            .iter()
            .map(|one| Folder {
                path: one.path.as_path(),
                access: one.access,
            })
            .collect();
        let env = filtered_env(std::env::vars());

        // 1. Folder-scoped normal mode: can write inside `work`, cannot write in `outside`, cannot read `.ssh`.
        let scoped = Run {
            program: &program,
            cwd: &work,
            tmp: tmp.path(),
            folders: folders.clone(),
            network: Network::Open,
            read_only: false,
            env: env.clone(),
        };
        let mut cmd = loft_sandbox::direct(&scoped).unwrap();
        let out = cmd
            .args([
                "sh",
                "-c",
                &format!(
                    "echo ok > {w}/created.txt && ! (echo bad > {o}/bad.txt 2>/dev/null) && ! cat {s}/id_ed25519 2>/dev/null",
                    w = work.display(),
                    o = outside.display(),
                    s = secret.display()
                ),
            ])
            .output()
            .unwrap();
        assert!(out.status.success(), "stderr: {}", String::from_utf8_lossy(&out.stderr));
        assert_eq!(std::fs::read_to_string(work.join("created.txt")).unwrap(), "ok\n");
        assert!(!outside.join("bad.txt").exists());

        // 2. Read-only mode: writes inside `work` are discarded (or refused), original file unchanged.
        let ro_tmp = tempfile::tempdir().unwrap();
        let ro = Run {
            program: &program,
            cwd: &work,
            tmp: ro_tmp.path(),
            folders,
            network: Network::None,
            read_only: true,
            env,
        };
        let mut cmd = loft_sandbox::direct(&ro).unwrap();
        let _ = cmd
            .args([
                "sh",
                "-c",
                &format!("echo mutated > {w}/existing.txt; true", w = work.display()),
            ])
            .output()
            .unwrap();
        assert_eq!(std::fs::read_to_string(work.join("existing.txt")).unwrap(), "before\n");
    }
}
