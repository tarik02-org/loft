//! Runs a single command inside Loft's OS sandbox (`crates/sandbox`) for local-mode.

use std::path::PathBuf;

use clap::{Args, Subcommand};
use loft_resident::problem::Result;

#[cfg(unix)]
use crate::link::config::KEYS;
#[cfg(unix)]
use loft_resident::files::{private_folder, real};
#[cfg(unix)]
use loft_resident::problem::Problem;
#[cfg(unix)]
use loft_sandbox::{Access, Folder, Network, Run};
#[cfg(unix)]
use std::path::Path;

/// Server-internal variables that sandboxed agent commands have no reason to see.
#[cfg(unix)]
const STRIPPED_ENV: [&str; 7] = [
    "LOFT_SERVICE_DIR",
    "LOFT_DATA_DIR",
    "LOFT_DATABASE_URL",
    "LOFT_SECRET_KEY",
    "LOFT_LINK_DIR",
    "LOFT_WEB_DIR",
    "LOFT_PLUGINS_DIR",
];

#[cfg(windows)]
const WINDOWS_UNSUPPORTED: &str =
    "Per-command sandboxing isn't supported on Windows yet. Use Loft Link for a Windows sandbox";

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
    #[cfg(windows)]
    {
        let _ = what;
        return Err(loft_resident::problem::Problem::said(WINDOWS_UNSUPPORTED));
    }
    #[cfg(unix)]
    match what {
        What::Check => loft_sandbox::check(),
        What::Run(cmd) => std::process::exit(run(cmd)?),
        #[cfg(target_os = "macos")]
        What::Within { line } => std::process::exit(crate::link::system::within(&line)?),
    }
}

#[cfg(unix)]
struct OwnedFolder {
    path: PathBuf,
    access: Access,
}

#[cfg(unix)]
#[derive(Debug, Default, PartialEq, Eq)]
struct KeyResources {
    read_dirs: Vec<PathBuf>,
    write_dirs: Vec<PathBuf>,
    sockets: Vec<PathBuf>,
}

#[cfg(unix)]
fn is_stripped(name: &str) -> bool {
    STRIPPED_ENV.iter().any(|one| name.eq_ignore_ascii_case(one))
}

#[cfg(unix)]
fn filtered_env(vars: impl IntoIterator<Item = (String, String)>) -> Vec<(String, String)> {
    vars.into_iter().filter(|(name, _)| !is_stripped(name)).collect()
}

/// Resolves `dir` if it is a canonical `loft-*` directory directly inside `temp_dir` (as created by `KeyForwarding`).
#[cfg(unix)]
fn loft_key_dir(dir: &Path, temp_dir: &Path) -> Option<PathBuf> {
    let resolved = real(dir).ok()?;
    let base = real(temp_dir).unwrap_or_else(|_| temp_dir.to_path_buf());
    (resolved.is_dir()
        && resolved.parent() == Some(base.as_path())
        && resolved
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("loft-")))
    .then_some(resolved)
}

/// Collects ONLY Loft-prepared signing and key-forwarding directories/sockets (SSH, SOPS, GPG, Git commit signing),
/// never arbitrary inherited host sockets such as a system SSH agent.
#[cfg(unix)]
fn loft_key_resources(env: &[(String, String)], temp_dir: &Path) -> KeyResources {
    let mut resources = KeyResources::default();
    let get = |key: &str| {
        env.iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.as_str())
    };

    if let Some(sock) = get("SSH_AUTH_SOCK") {
        let sock_path = Path::new(sock);
        if let Some(parent) = sock_path.parent().and_then(|dir| loft_key_dir(dir, temp_dir)) {
            resources
                .sockets
                .push(parent.join(sock_path.file_name().unwrap_or_default()));
            resources.read_dirs.push(parent);
        }
    }
    if let Some(sops) = get("SOPS_KEYSERVICE").and_then(|value| value.strip_prefix("unix://")) {
        let sock_path = Path::new(sops);
        if let Some(parent) = sock_path.parent().and_then(|dir| loft_key_dir(dir, temp_dir)) {
            resources
                .sockets
                .push(parent.join(sock_path.file_name().unwrap_or_default()));
            resources.read_dirs.push(parent);
        }
    }
    if let Some(gnupg) = get("GNUPGHOME") {
        let home_path = Path::new(gnupg);
        if let Some(parent) = home_path.parent().and_then(|dir| loft_key_dir(dir, temp_dir)) {
            // GPG writes lock/socket files inside `GNUPGHOME` and connects to `agent.sock` beside it.
            resources.sockets.push(parent.join("agent.sock"));
            resources.write_dirs.push(parent);
        }
    }
    if let Some(count) = get("GIT_CONFIG_COUNT").and_then(|value| value.parse::<usize>().ok()) {
        for index in 0..count {
            let key_name = format!("GIT_CONFIG_KEY_{index}");
            let val_name = format!("GIT_CONFIG_VALUE_{index}");
            if let Some(key) = get(&key_name)
                && matches!(key, "gpg.ssh.program" | "gpg.program")
                && let Some(program) = get(&val_name)
                && let Some(parent) = Path::new(program).parent().and_then(|dir| loft_key_dir(dir, temp_dir))
            {
                resources.sockets.push(parent.join("agent.sock"));
                resources.read_dirs.push(parent);
            }
        }
    }
    resources
}

/// Builds the deduplicated, canonicalized folder rule list for a sandboxed command.
/// Never turns `cwd` into a grant, and never grants write access to a parent of any denied path.
#[cfg(unix)]
fn build_folders(
    write: &[PathBuf],
    read: &[PathBuf],
    deny: &[PathBuf],
    home: Option<&Path>,
    home_secrets: bool,
    keys: &KeyResources,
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
    if home_secrets && let Some(home) = home {
        let base = real(home).unwrap_or_else(|_| home.to_path_buf());
        push_denied(&base.join(".loft"));
        for rel in KEYS {
            push_denied(&base.join(rel));
        }
    }

    let is_denied = |path: &Path| denied.iter().any(|closed| path == closed || path.starts_with(closed));
    // A writable folder containing a closed path would let a process move that closed path out of protection.
    let contains_denied = |path: &Path| denied.iter().any(|closed| closed.starts_with(path));
    let mut entries: Vec<OwnedFolder> = Vec::new();

    for path in write.iter().chain(&keys.write_dirs) {
        if let Ok(resolved) = real(path)
            && !is_denied(&resolved)
        {
            let access = if contains_denied(&resolved) {
                Access::Read
            } else {
                Access::Write
            };
            entries.push(OwnedFolder { path: resolved, access });
        }
    }
    for path in read.iter().chain(&keys.read_dirs) {
        if let Ok(resolved) = real(path)
            && !is_denied(&resolved)
        {
            entries.push(OwnedFolder {
                path: resolved,
                access: Access::Read,
            });
        }
    }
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
            earlier.access = later.access;
            true
        } else {
            false
        }
    });
    entries
}

#[cfg(unix)]
struct EphemeralDir(Option<PathBuf>);

#[cfg(unix)]
impl Drop for EphemeralDir {
    fn drop(&mut self) {
        if let Some(dir) = self.0.take() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

#[cfg(unix)]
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

#[cfg(unix)]
fn run(cmd: RunCommand) -> Result<i32> {
    let program = std::env::current_exe()?;
    let env = filtered_env(std::env::vars());
    let cwd = match &cmd.cwd {
        Some(path) => real(path).unwrap_or_else(|_| path.clone()),
        None => std::env::current_dir()?,
    };
    let (tmp, _cleanup) = prepare_tmp(cmd.read_only, cmd.tmp.as_deref())?;
    let network = if cmd.read_only { Network::None } else { Network::Open };
    let keys = if cmd.read_only {
        KeyResources::default()
    } else {
        loft_key_resources(&env, &std::env::temp_dir())
    };
    let home = std::env::home_dir();
    let owned = build_folders(
        &cmd.write,
        &cmd.read,
        &cmd.deny,
        home.as_deref(),
        cmd.home_secrets,
        &keys,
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
        extra_sockets: keys.sockets,
        network,
        read_only: cmd.read_only,
        env,
    };

    run_unix(&spec, &cmd.line)
}

#[cfg(unix)]
fn run_unix(spec: &Run<'_>, line: &[String]) -> Result<i32> {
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

#[cfg(all(test, unix))]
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
            &KeyResources::default(),
        );
        let access_of = |path: &Path| {
            let target = real(path).unwrap_or_else(|_| path.to_path_buf());
            entries.iter().find(|one| one.path == target).map(|one| one.access)
        };
        assert_eq!(access_of(&work), Some(Access::Write));
        assert_eq!(access_of(&home), Some(Access::Read));
        assert_eq!(access_of(&loft_data), Some(Access::None));
        assert_eq!(access_of(&ssh), Some(Access::None));
        assert_eq!(access_of(&home.join(".loft")), Some(Access::None));
    }

    #[test]
    fn writable_parent_containing_denied_secret_is_not_writable() {
        let top = tempfile::tempdir().unwrap();
        let home = top.path().join("home");
        let config = home.join(".config");
        let gh = config.join("gh");
        std::fs::create_dir_all(&gh).unwrap();

        let entries = build_folders(
            std::slice::from_ref(&config),
            std::slice::from_ref(&home),
            &[],
            Some(&home),
            true,
            &KeyResources::default(),
        );
        let access_of = |path: &Path| {
            let target = real(path).unwrap_or_else(|_| path.to_path_buf());
            entries.iter().find(|one| one.path == target).map(|one| one.access)
        };
        assert_eq!(access_of(&config), Some(Access::Read));
        assert_eq!(access_of(&gh), Some(Access::None));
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
            &KeyResources::default(),
        );
        let target = real(&secret).unwrap();
        assert_eq!(
            entries.iter().find(|one| one.path == target).map(|one| one.access),
            Some(Access::None)
        );
    }

    #[test]
    fn exposes_only_loft_prepared_key_resources() {
        let top = tempfile::tempdir().unwrap();
        let ssh_dir = top.path().join("loft-ssh1");
        let sops_dir = top.path().join("loft-sops1");
        let gpg_dir = top.path().join("loft-gpg1");
        let git_dir = top.path().join("loft-git1");
        let system_dir = top.path().join("user-1000");
        for dir in [&ssh_dir, &sops_dir, &gpg_dir.join("home"), &git_dir, &system_dir] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let loft_env = vec![
            ("SSH_AUTH_SOCK".into(), ssh_dir.join("agent.sock").display().to_string()),
            (
                "SOPS_KEYSERVICE".into(),
                format!("unix://{}", sops_dir.join("agent.sock").display()),
            ),
            ("GNUPGHOME".into(), gpg_dir.join("home").display().to_string()),
            ("GIT_CONFIG_COUNT".into(), "1".into()),
            ("GIT_CONFIG_KEY_0".into(), "gpg.ssh.program".into()),
            ("GIT_CONFIG_VALUE_0".into(), git_dir.join("sign").display().to_string()),
        ];
        let found = loft_key_resources(&loft_env, top.path());
        assert!(found.read_dirs.contains(&real(&ssh_dir).unwrap()));
        assert!(found.read_dirs.contains(&real(&sops_dir).unwrap()));
        assert!(found.read_dirs.contains(&real(&git_dir).unwrap()));
        assert!(found.write_dirs.contains(&real(&gpg_dir).unwrap()));
        assert_eq!(found.sockets.len(), 4);

        // An inherited host agent outside a `loft-*` directory, or an unrelated `loft-*` directory outside `temp_dir`,
        // must not be exposed.
        let elsewhere = tempfile::tempdir().unwrap();
        let unrelated = elsewhere.path().join("loft-other");
        std::fs::create_dir_all(unrelated.join("home")).unwrap();
        let host_env = vec![
            (
                "SSH_AUTH_SOCK".into(),
                system_dir.join("ssh-agent.sock").display().to_string(),
            ),
            ("GNUPGHOME".into(), unrelated.join("home").display().to_string()),
        ];
        assert_eq!(loft_key_resources(&host_env, top.path()), KeyResources::default());
    }

    #[test]
    fn runs_real_sandbox_when_platform_supports_it() {
        if let Err(problem) = loft_sandbox::check() {
            assert_ne!(
                std::env::var("CI").as_deref(),
                Ok("true"),
                "sandbox check must succeed on provisioned CI runners: {problem}"
            );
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
            &KeyResources::default(),
        );
        let folders: Vec<Folder<'_>> = entries
            .iter()
            .map(|one| Folder {
                path: one.path.as_path(),
                access: one.access,
            })
            .collect();
        let env = filtered_env(std::env::vars());

        // 1. Folder-scoped normal mode: can write inside `work`, cannot write in `outside`, cannot read `.ssh`,
        //    and can write to `$TMPDIR`.
        let scoped = Run {
            program: &program,
            cwd: &work,
            tmp: tmp.path(),
            folders: folders.clone(),
            extra_sockets: Vec::new(),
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
                    "echo ok > {w}/created.txt && echo tmp > \"$TMPDIR/probe\" && ! (echo bad > {o}/bad.txt 2>/dev/null) && ! cat {s}/id_ed25519 2>/dev/null",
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

        // 2. Read-only mode: command actually runs and reads `existing.txt`, writes are discarded/refused,
        //    and the host file stays unchanged.
        let ro_tmp = tempfile::tempdir().unwrap();
        let ro = Run {
            program: &program,
            cwd: &work,
            tmp: ro_tmp.path(),
            folders,
            extra_sockets: Vec::new(),
            network: Network::None,
            read_only: true,
            env,
        };
        let mut cmd = loft_sandbox::direct(&ro).unwrap();
        let ro_out = cmd
            .args([
                "sh",
                "-c",
                &format!(
                    "cat {w}/existing.txt && (echo mutated > {w}/existing.txt 2>/dev/null || true)",
                    w = work.display()
                ),
            ])
            .output()
            .unwrap();
        assert!(
            ro_out.status.success(),
            "stderr: {}",
            String::from_utf8_lossy(&ro_out.stderr)
        );
        assert_eq!(String::from_utf8_lossy(&ro_out.stdout), "before\n");
        assert_eq!(std::fs::read_to_string(work.join("existing.txt")).unwrap(), "before\n");
    }
}
