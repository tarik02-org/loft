//! The SSH server that Loft starts in an environment, against the `ssh` of the system, and the connection to it.
// In a workspace, `clippy.toml` allows them only in the tests themselves, and not in what helps those.
#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]
// Windows has no shell that all of this could be said to.
#![cfg(unix)]

use std::io::{Read, Write};
use std::net::TcpListener;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use tempfile::TempDir;

const PROGRAM: &str = env!("CARGO_BIN_EXE_loft");

/// An environment, which the `ssh` of this computer gets to without a Loft in between.
struct There {
    root: TempDir,
}

impl There {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("home")).unwrap();
        let there = Self { root };
        let config = format!(
            "Host *\n  ProxyCommand env HOME={} SHELL=/bin/sh {PROGRAM} ssh serve\n  User x\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  LogLevel ERROR\n",
            there.home().display()
        );
        std::fs::write(there.config(), config).unwrap();
        there
    }

    fn home(&self) -> PathBuf {
        loft_resident::files::real(&self.root.path().join("home")).unwrap()
    }

    fn config(&self) -> PathBuf {
        self.root.path().join("config")
    }

    fn command(&self, program: &str, words: &[&str]) -> Command {
        let mut command = Command::new(program);
        command.arg("-F").arg(self.config()).args(words).stdin(Stdio::null());
        command
    }

    fn says(&self, words: &[&str]) -> Output {
        self.command("ssh", words).output().unwrap()
    }
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace('\r', "")
}

fn wait_for<A>(what: &str, look: impl Fn() -> Option<A>) -> A {
    let until = Instant::now() + Duration::from_secs(20);
    loop {
        if let Some(found) = look() {
            return found;
        }
        assert!(Instant::now() < until, "waited too long: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn runs_a_line_with_what_it_reads_and_both_that_it_prints_and_says_how_it_ended() {
    let there = There::new();
    let mut child = there
        .command("ssh", &["a", "pwd; cat; echo wrong >&2; exit 7"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(b"typed").unwrap();
    let done = child.wait_with_output().unwrap();
    assert_eq!(text(&done.stdout), format!("{}\ntyped", there.home().display()));
    assert_eq!((text(&done.stderr).as_str(), done.status.code()), ("wrong\n", Some(7)));
    assert_eq!(there.says(&["a", "kill -TERM $$"]).status.code(), Some(143));
    // Far more than is on the way at once.
    let much = there.says(&["a", "head -c 20000000 /dev/zero"]);
    assert_eq!(much.stdout.len(), 20_000_000);
}

#[test]
fn has_a_terminal_for_who_wants_one() {
    let there = There::new();
    let done = there.says(&["-tt", "a", "tty; stty size; exit 3"]);
    let said = text(&done.stdout);
    assert!(said.contains("/dev/") && said.contains("24 80"), "{said}");
    assert_eq!(done.status.code(), Some(3));
    assert!(text(&there.says(&["-T", "a", "tty"]).stdout).contains("not a tty"));
}

#[test]
fn moves_files_both_ways() {
    let there = There::new();
    let bytes: Vec<u8> = (0..3_000_000_u32).map(|one| (one % 251) as u8).collect();
    let own = there.root.path().join("own");
    std::fs::write(&own, &bytes).unwrap();
    std::fs::write(there.home().join("sub"), "of another").unwrap();
    let copy = |from: &str, to: &str| {
        let done = there.command("scp", &["-q", "-s", "-p", from, to]).output().unwrap();
        assert!(done.status.success(), "{}", text(&done.stderr));
    };
    copy(own.to_str().unwrap(), "a:sub");
    assert!(std::fs::read(there.home().join("sub")).unwrap() == bytes);
    let back = there.root.path().join("back");
    copy("a:sub", back.to_str().unwrap());
    assert!(std::fs::read(back).unwrap() == bytes);

    let batch = there.root.path().join("batch");
    std::fs::write(
        &batch,
        "mkdir d\nrename sub d/one\nchmod 600 d/one\nln -s one d/link\nls -l d\nrm d/link\npwd\n",
    )
    .unwrap();
    let done = there
        .command("sftp", &["-q", "-b", batch.to_str().unwrap(), "a"])
        .output()
        .unwrap();
    let said = text(&done.stdout);
    assert!(done.status.success(), "{}", text(&done.stderr));
    assert!(
        said.lines().any(|line| line.starts_with('l') && line.contains("link")),
        "{said}"
    );
    assert!(said.contains(&there.home().display().to_string()), "{said}");
    let mode = std::fs::metadata(there.home().join("d/one"))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
}

#[test]
fn leads_to_ports_there_and_says_no_where_nobody_listens() {
    let there = There::new();
    let listening = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listening.local_addr().unwrap().port().to_string();
    std::thread::spawn(move || {
        while let Ok((mut one, _)) = listening.accept() {
            let _ = one.write_all(b"from there");
        }
    });
    let done = there.says(&["-W", &format!("127.0.0.1:{port}"), "a"]);
    assert_eq!(text(&done.stdout), "from there");
    let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    assert!(!there.says(&["-W", &format!("127.0.0.1:{free}"), "a"]).status.success());
}

/// Says back whatever it is told, once that is all.
fn answers_at(path: &std::path::Path) {
    let listening = UnixListener::bind(path).unwrap();
    std::thread::spawn(move || {
        while let Ok((mut one, _)) = listening.accept() {
            std::thread::spawn(move || {
                let mut told = Vec::new();
                let _ = one.read_to_end(&mut told);
                let _ = one.write_all(&told);
            });
        }
    });
}

fn asks_at(path: &std::path::Path, words: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut one = UnixStream::connect(path)?;
    one.write_all(words)?;
    one.shutdown(std::net::Shutdown::Write)?;
    let mut said = Vec::new();
    one.read_to_end(&mut said)?;
    Ok(said)
}

/// As the agent for SSH keys, which stays with Loft.
#[test]
fn leads_from_a_socket_there_to_one_here_for_as_long_as_somebody_is_connected() {
    let there = There::new();
    let (own, socket) = (there.root.path().join("own"), there.home().join("agent.sock"));
    answers_at(&own);
    let forward = format!("{}:{}", socket.display(), own.display());
    let words = ["-N", "-o", "ExitOnForwardFailure=yes", "-R", &forward, "a"];
    let mut ssh = there.command("ssh", &words).spawn().unwrap();
    wait_for("the socket", || socket.exists().then_some(()));
    let mode = std::fs::metadata(&socket).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    let much: Vec<u8> = (0..5_000_000_u32).map(|one| (one % 251) as u8).collect();
    std::thread::scope(|scope| {
        let many: Vec<_> = (0..8)
            .map(|_| scope.spawn(|| asks_at(&socket, &much).unwrap() == much))
            .collect();
        assert!(many.into_iter().all(|one| one.join().unwrap()));
    });
    // What is there already is nobody's to take.
    let taken = there.command("ssh", &words).output().unwrap();
    assert!(!taken.status.success());
    assert_eq!(asks_at(&socket, b"still").unwrap(), b"still");

    ssh.kill().unwrap();
    ssh.wait().unwrap();
    wait_for("nobody to listen there", || {
        UnixStream::connect(&socket).is_err().then_some(())
    });
}

/// As the server of an editor, which goes on until somebody connects again.
#[test]
fn leaves_what_was_started_to_stay_when_the_connection_breaks() {
    let there = There::new();
    let mut ssh = there
        .command(
            "ssh",
            &[
                "a",
                "nohup sh -c 'sleep 2; echo lived > lived' > /dev/null 2>&1 & echo begun; sleep 60",
            ],
        )
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut said = [0; 6];
    ssh.stdout.as_mut().unwrap().read_exact(&mut said).unwrap();
    assert_eq!(&said, b"begun\n");
    ssh.kill().unwrap();
    ssh.wait().unwrap();
    wait_for("what goes on", || {
        std::fs::read_to_string(there.home().join("lived")).ok()
    });
}

#[test]
fn ends_when_the_other_end_has_gone() {
    let there = There::new();
    let mut server = Command::new(PROGRAM)
        .args(["ssh", "serve"])
        .env("HOME", there.home())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut said = [0; 8];
    server.stdout.as_mut().unwrap().read_exact(&mut said).unwrap();
    assert_eq!(&said, b"SSH-2.0-");
    drop(server.stdin.take());
    let until = Instant::now() + Duration::from_secs(20);
    while server.try_wait().unwrap().is_none() {
        assert!(Instant::now() < until, "it goes on");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn knows_whether_it_came_whole() {
    let there = There::new();
    let own = std::fs::read(PROGRAM).unwrap();
    let hash = data_encoding::HEXLOWER.encode(ring::digest::digest(&ring::digest::SHA256, &own).as_ref());
    let is_whole = |sha256: &str| {
        let mut asking = Command::new(PROGRAM);
        asking
            .args(["ssh", "serve", "--check", sha256])
            .env("HOME", there.home());
        asking.output().unwrap().status.success()
    };
    assert!(is_whole(&hash));
    assert!(!is_whole(&"0".repeat(64)));
}

/// A person with a home folder, who sets `ssh` up.
struct Person {
    home: tempfile::TempDir,
}

const LINE: &str = "Include ~/.loft/ssh_config\n";

impl Person {
    fn new() -> Self {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir(home.path().join(".ssh")).unwrap();
        Self { home }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.home.path().join(name)
    }

    /// What it says, or why it did not.
    fn sets_up(&self, words: &[&str]) -> Result<String, String> {
        let done = Command::new(PROGRAM)
            .args(["ssh", "setup"])
            .args(words)
            .env("HOME", self.home.path())
            .env_remove("LOFT_HOME")
            .output()
            .unwrap();
        if done.status.success() {
            Ok(text(&done.stdout))
        } else {
            Err(text(&done.stderr))
        }
    }

    fn says(&self, name: &str) -> Option<String> {
        std::fs::read_to_string(self.path(name)).ok()
    }
}

#[test]
fn puts_the_line_into_the_file_that_is_named_and_takes_it_out_again() {
    let person = Person::new();
    let config = "Include config.d/*\n";
    std::fs::write(person.path(".ssh/config"), config).unwrap();
    let file = ".ssh/config.d/50-loft";
    for named in [person.path(file).display().to_string(), format!("~/{file}")] {
        let said = person.sets_up(&["--config", &named]).unwrap();
        assert!(said.starts_with(&format!("Added one line to {named}")), "{said}");
        assert_eq!(person.says(file).as_deref(), Some(LINE));
        assert!(person.sets_up(&["--config", &named]).unwrap().contains("already"));
        person.sets_up(&["--remove", "--config", &named]).unwrap();
        assert_eq!(person.says(file), None);
        assert!(person.path(".ssh/config.d").is_dir());
    }
    let mine = "Host nas\n  User kim\n";
    std::fs::write(person.path(file), mine).unwrap();
    let named = person.path(file).display().to_string();
    person.sets_up(&["--config", &named]).unwrap();
    assert_eq!(person.says(file), Some(format!("{LINE}\n{mine}")));
    person.sets_up(&["--remove", "--config", &named]).unwrap();
    assert_eq!(person.says(file).as_deref(), Some(mine));
    assert_eq!(person.says(".ssh/config").as_deref(), Some(config));
}

#[test]
fn says_what_to_do_where_something_else_writes_the_config() {
    use std::os::unix::fs::{PermissionsExt, symlink};
    let person = Person::new();
    let store = person.path("store");
    std::fs::create_dir(&store).unwrap();
    let kept = store.join("hm_config");
    std::fs::write(&kept, "Host nas\n").unwrap();
    symlink(&kept, person.path(".ssh/config")).unwrap();
    let closed = |mode| std::fs::set_permissions(&store, std::fs::Permissions::from_mode(mode)).unwrap();
    closed(0o500);
    let done = person.sets_up(&[]);
    closed(0o700);
    let said = done.unwrap_err();
    assert!(
        said.starts_with("Couldn't write ~/.ssh/config: Permission denied"),
        "{said}"
    );
    assert!(
        said.contains(LINE.trim()) && said.contains("loft ssh setup --config <file>"),
        "{said}"
    );
    assert!(!said.contains("hm_"), "{said}");
    assert_eq!(std::fs::read_to_string(&kept).unwrap(), "Host nas\n");
    // Without a file of its own, all is as it was before.
    std::fs::remove_file(person.path(".ssh/config")).unwrap();
    person.sets_up(&[]).unwrap();
    assert_eq!(person.says(".ssh/config").as_deref(), Some(LINE));
    person.sets_up(&["--remove"]).unwrap();
    assert_eq!(person.says(".ssh/config").as_deref(), Some(""));
}
