//! Linux: bubblewrap.

use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

use loft_resident::problem::{Problem, Result};

use crate::unix::{environment, folder_of, places};
use crate::{Access, Folder, Sandbox};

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
fn apart() -> Command {
    let mut command = Command::new("bwrap");
    command.args(APART);
    for path in ["/usr", "/etc"] {
        show(&mut command, "--ro-bind", Path::new(path));
    }
    for path in ["/opt", "/nix", "/run/current-system"] {
        show(&mut command, "--ro-bind-try", Path::new(path));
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

fn set(command: &mut Command, all: Vec<(&'static str, String)>) {
    command.arg("--clearenv");
    for (name, value) in all {
        command.args(["--setenv", name, &value]);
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
    let mut command = apart();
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
        let mut command = apart();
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
}
