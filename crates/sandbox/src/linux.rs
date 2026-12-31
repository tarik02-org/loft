//! Linux: bubblewrap.

use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

use loft_resident::problem::{Problem, Result};

use crate::unix::{environment, folder_of, places};
use crate::{Access, Folder, Network, Run, Sandbox};

const APART_SHARED: [&str; 7] = [
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    "--disable-userns",
    "--new-session",
];

const APART: [&str; 8] = [
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-net",
    "--unshare-cgroup-try",
    "--disable-userns",
    "--new-session",
];

/// Ubuntu lets no program make namespaces that it has no profile for. Newer ones bring that for bubblewrap in its place,
/// and 24.04 has it lying beside.
const ALLOW: &str = "Ubuntu does not let bubblewrap close anything in yet. This allows it:

  sudo apt install apparmor-profiles
  sudo install -m 644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
  sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict";

/// Whether there can be a sandbox here, and what to do if not.
pub fn check() -> Result<()> {
    let mut command = Command::new("bwrap");
    command.args(APART).args([
        "--ro-bind",
        "/",
        "/",
        "--proc",
        "/proc",
        "--dev",
        "/dev",
        "--",
        "/usr/bin/env",
        "true",
    ]);
    let done = command.output().map_err(not_started)?;
    if done.status.success() {
        return Ok(());
    }
    let is_restricted = std::fs::read_to_string("/proc/sys/kernel/apparmor_restrict_unprivileged_userns");
    if is_restricted.is_ok_and(|text| text.trim() != "0") {
        return Err(Problem::said(ALLOW));
    }
    Err(Problem::said(format!(
        "This system can't run a sandbox: {}",
        String::from_utf8_lossy(&done.stderr).trim()
    )))
}

/// The sandbox has a network of its own, so any port is free.
pub fn proxy_port() -> Result<u16> {
    Ok(3128)
}

pub fn tmp_inside(_sandbox: &Sandbox<'_>) -> PathBuf {
    "/tmp".into()
}

/// The system, and nothing else of the computer.
fn apart(network: Network) -> Command {
    let mut command = Command::new("bwrap");
    match network {
        Network::None => {
            command.args(APART);
        }
        Network::Open => {
            command.args(APART_SHARED);
        }
    }
    for path in ["/usr", "/etc"] {
        show(&mut command, "--ro-bind", Path::new(path));
    }
    // `/run` is masked so host daemons such as Docker cannot be reached.
    command.args(["--tmpfs", "/run"]);
    for path in ["/opt", "/nix", "/run/current-system"] {
        show(&mut command, "--ro-bind-try", Path::new(path));
    }
    // systemd-resolved links `/etc/resolv.conf` into `/run`; expose only that target when network is open.
    if network == Network::Open
        && let Ok(target) = std::fs::canonicalize("/etc/resolv.conf")
        && target.starts_with("/run")
    {
        show(&mut command, "--ro-bind-try", &target);
    }
    for path in ["/bin", "/sbin", "/lib", "/lib32", "/lib64"].map(Path::new) {
        match std::fs::read_link(path) {
            Ok(to) => _ = command.arg("--symlink").arg(to).arg(path),
            Err(_) => show(&mut command, "--ro-bind-try", path),
        }
    }
    command.args(["--proc", "/proc", "--dev", "/dev"]);
    command
}

fn show(command: &mut Command, how: &str, path: &Path) {
    command.arg(how).arg(path).arg(path);
}

fn set<K: AsRef<OsStr>, V: AsRef<OsStr>>(command: &mut Command, all: impl IntoIterator<Item = (K, V)>) {
    command.arg("--clearenv");
    for (name, value) in all {
        command.arg("--setenv").arg(name).arg(value);
    }
}

/// How a folder is shown where the program may write.
#[derive(Clone, Copy, PartialEq)]
enum Writes {
    Here,
    /// Into a layer that is gone with the sandbox.
    InLayer,
    Nowhere,
}

/// Shows what is named, each in its place.
fn show_all(command: &mut Command, places: &[Folder<'_>], writes: Writes) {
    let closed: Vec<&Path> = places
        .iter()
        .filter(|one| one.access == Access::None)
        .map(|one| one.path)
        .collect();
    let mut made = vec![PathBuf::from("/")];
    let mut layers: Vec<&Path> = Vec::new();
    for Folder { path, access } in places {
        // What is within a layer is in it already, and one on top of another does not start.
        if *access == Access::None || !path.exists() || layers.iter().any(|layer| path.starts_with(layer)) {
            continue;
        }
        match (access, writes) {
            (Access::Write, Writes::Here) => show(command, "--bind-try", path),
            (Access::Write, Writes::InLayer) => {
                command.arg("--overlay-src").arg(path).arg("--tmp-overlay").arg(path);
                layers.push(path);
            }
            _ => show_open(command, path, &closed, &mut made),
        }
    }
    // What is made up around the folders is not to be written: a file there would seem to be kept, and be gone with the
    // sandbox.
    for path in made {
        command.arg("--remount-ro").arg(path);
    }
}

/// Shows it to be read, without what is closed in it. That is never there, instead of something that lies over it: whoever
/// puts another file in the place of one outside, as shells do with their history, takes away what lies over it in here.
fn show_open(command: &mut Command, path: &Path, closed: &[&Path], made: &mut Vec<PathBuf>) {
    if !closed.iter().any(|one| *one != path && one.starts_with(path)) {
        return show(command, "--ro-bind-try", path);
    }
    command.arg("--tmpfs").arg(path);
    made.push(path.into());
    for one in std::fs::read_dir(path).into_iter().flatten().flatten() {
        let one = one.path();
        if closed.contains(&one.as_path()) {
            continue;
        }
        match std::fs::read_link(&one) {
            Ok(to) => _ = command.arg("--symlink").arg(to).arg(one),
            Err(_) => show_open(command, &one, closed, made),
        }
    }
}

/// Nothing is there but what is named.
pub fn closed(sandbox: &Sandbox<'_>, port: u16) -> Result<Command> {
    let mut command = apart(Network::None);
    command.arg("--as-pid-1").arg("--bind").arg(sandbox.tmp).arg("/tmp");
    show_all(&mut command, &places(sandbox)?, Writes::Here);
    set(
        &mut command,
        environment(sandbox, Path::new("/tmp"), Some(port), "C.UTF-8"),
    );
    command.arg("--chdir").arg(sandbox.home).arg("--");
    Ok(command)
}

/// What is written goes into a layer that is gone with the sandbox. Before 0.11 bubblewrap has none, and not every disk
/// takes one: there nothing can be written.
pub fn traceless(sandbox: &Sandbox<'_>, begins_in: &Path, terminal: &str) -> Result<Command> {
    let own = [sandbox.program, folder_of(sandbox.out)?];
    // It is started by nobody in here, and reaches no network.
    let places: Vec<_> = places(sandbox)?
        .into_iter()
        .filter(|one| !own.contains(&one.path))
        .collect();
    let with = |writes| {
        let mut command = apart(Network::None);
        command
            .args(["--die-with-parent", "--bind"])
            .arg(sandbox.tmp)
            .arg("/tmp");
        show_all(&mut command, &places, writes);
        let mut all = environment(sandbox, Path::new("/tmp"), None, "C.UTF-8");
        all.push(("TERM", terminal.to_owned()));
        set(&mut command, all);
        command.arg("--chdir").arg(begins_in).arg("--");
        command
    };
    let is_there = with(Writes::InLayer)
        .args(["/usr/bin/env", "true"])
        .output()
        .map_err(not_started)?;
    Ok(with(if is_there.status.success() {
        Writes::InLayer
    } else {
        Writes::Nowhere
    }))
}

fn direct_command(spec: &Run<'_>, places: &[Folder<'_>], writes: Writes) -> Command {
    let mut command = apart(spec.network);
    command.args(["--die-with-parent", "--bind"]).arg(spec.tmp).arg("/tmp");
    show_all(&mut command, places, writes);
    // Pass environment via process envp rather than `--setenv` argv so credentials never appear in `/proc/<pid>/cmdline`.
    command.env_clear();
    for (name, value) in &spec.env {
        if name != "TMPDIR" {
            command.env(name, value);
        }
    }
    command.env("TMPDIR", "/tmp");
    command.arg("--chdir").arg(spec.cwd).arg("--");
    command
}

/// Runs a single command directly in bubblewrap, with folder scoping and optional read-only isolation.
pub fn direct(spec: &Run<'_>) -> Result<Command> {
    let mut places = spec.folders.clone();
    places.sort_by(|one, other| one.path.cmp(other.path));
    if !spec.read_only {
        return Ok(direct_command(spec, &places, Writes::Here));
    }
    let is_there = direct_command(spec, &places, Writes::InLayer)
        .args(["/usr/bin/env", "true"])
        .output()
        .map_err(not_started)?;
    Ok(direct_command(
        spec,
        &places,
        if is_there.status.success() {
            Writes::InLayer
        } else {
            Writes::Nowhere
        },
    ))
}

pub fn not_started(error: io::Error) -> Problem {
    match error.kind() {
        io::ErrorKind::NotFound => {
            Problem::said("Install bubblewrap first. Loft Link needs it to run agents in a sandbox")
        }
        _ => Problem::said(format!("bwrap: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(top: &Path, name: &str) -> PathBuf {
        let path = top.join(name);
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    fn words(places: &[Folder<'_>], writes: Writes) -> Vec<String> {
        let mut command = Command::new("bwrap");
        show_all(&mut command, places, writes);
        command
            .get_args()
            .map(|one| one.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn has_one_layer_for_folders_within_each_other() {
        let top = tempfile::tempdir().unwrap();
        let [books, site, inner] = ["books", "books/site", "books/site/inner"].map(|name| at(top.path(), name));
        let gone = top.path().join("gone");
        let folder = |path, access| Folder { path, access };
        let places = [
            folder(books.as_path(), Access::Read),
            folder(&site, Access::Write),
            folder(&inner, Access::Read),
            folder(&gone, Access::Write),
        ];
        let [books, site] = [&books, &site].map(|path| path.display().to_string());
        assert_eq!(
            words(&places, Writes::InLayer),
            [
                "--ro-bind-try",
                &books,
                &books,
                "--overlay-src",
                &site,
                "--tmp-overlay",
                &site,
                "--remount-ro",
                "/"
            ]
        );
    }

    #[test]
    fn leaves_out_what_is_closed_and_makes_only_the_folders_above_it_anew() {
        let top = tempfile::tempdir().unwrap();
        let [home, config, gh, site] =
            ["home", "home/config", "home/config/gh", "home/site"].map(|name| at(top.path(), name));
        let later = home.join("later");
        std::os::unix::fs::symlink("site", home.join("link")).unwrap();
        let folder = |path, access| Folder { path, access };
        let places = [
            folder(home.as_path(), Access::Read),
            folder(&gh, Access::None),
            folder(&later, Access::None),
        ];
        let said = words(&places, Writes::Here);
        let has = |all: &[&str]| said.windows(all.len()).any(|some| some == all);
        let [home, config, gh, site] = [&home, &config, &gh, &site].map(|path| path.display().to_string());
        assert!(has(&["--tmpfs", &home]) && has(&["--tmpfs", &config]));
        assert!(has(&["--ro-bind-try", &site, &site]));
        assert!(has(&["--symlink", "site", &format!("{home}/link")]));
        assert!(has(&["--remount-ro", &home]) && has(&["--remount-ro", &config]));
        assert!(!said.contains(&gh), "{said:?}");
    }

    #[test]
    fn direct_command_toggles_network_and_overrides_tmpdir() {
        let top = tempfile::tempdir().unwrap();
        let [home, work, secret, tmp] = ["home", "home/work", "home/.ssh", "tmp"].map(|name| at(top.path(), name));
        let mut places = vec![
            Folder {
                path: &home,
                access: Access::Read,
            },
            Folder {
                path: &secret,
                access: Access::None,
            },
            Folder {
                path: &work,
                access: Access::Write,
            },
        ];
        places.sort_by(|one, other| one.path.cmp(other.path));
        let open = Run {
            program: Path::new("/bin/true"),
            cwd: &work,
            tmp: &tmp,
            folders: places.clone(),
            extra_sockets: Vec::new(),
            network: Network::Open,
            read_only: false,
            env: vec![
                ("PATH".into(), "/usr/bin".into()),
                ("GITHUB_TOKEN".into(), "secret-token-value".into()),
                ("TMPDIR".into(), "/host/tmp".into()),
            ],
        };
        let args =
            |cmd: &Command| -> Vec<String> { cmd.get_args().map(|one| one.to_string_lossy().into_owned()).collect() };
        let open_cmd = direct_command(&open, &places, Writes::Here);
        let open_args = args(&open_cmd);
        assert!(!open_args.contains(&"--unshare-net".to_owned()), "{open_args:?}");
        assert!(open_args.windows(2).any(|w| w == ["--tmpfs", "/run"]));
        assert!(
            open_args
                .windows(3)
                .any(|w| w == ["--bind-try", &work.display().to_string(), &work.display().to_string()])
        );
        assert!(!open_args.contains(&secret.display().to_string()));
        // Credentials must live in envp, never in command-line arguments.
        assert!(!open_args.contains(&"secret-token-value".to_owned()), "{open_args:?}");
        assert!(!open_args.contains(&"--setenv".to_owned()), "{open_args:?}");
        let envs: Vec<(String, Option<String>)> = open_cmd
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|v| v.to_string_lossy().into_owned()),
                )
            })
            .collect();
        assert!(envs.contains(&("GITHUB_TOKEN".into(), Some("secret-token-value".into()))));
        assert!(envs.contains(&("TMPDIR".into(), Some("/tmp".into()))));
        assert!(!envs.contains(&("TMPDIR".into(), Some("/host/tmp".into()))));

        let ro = Run {
            network: Network::None,
            read_only: true,
            ..open
        };
        let ro_cmd = direct_command(&ro, &places, Writes::InLayer);
        let ro_args = args(&ro_cmd);
        assert!(ro_args.contains(&"--unshare-net".to_owned()), "{ro_args:?}");
        assert!(ro_args.windows(4).any(|w| {
            let p = work.display().to_string();
            w == ["--overlay-src", &p, "--tmp-overlay", &p]
        }));
    }
}
