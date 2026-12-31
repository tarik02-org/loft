//! What a program sees that is closed in, asked by itself: the same on each system.
#![allow(clippy::unwrap_used, clippy::panic, reason = "it is a test")]

use std::fs;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

use loft_sandbox::{Access, CLOSES_WITHIN, Folder, Sandbox, check, dispatch, left_out, start};

const EXPECTED: [(&str, bool); 11] = [
    ("reads what it may read", true),
    ("writes what it may read", false),
    ("reads what it may write", true),
    ("writes what it may write", true),
    ("reads what it was not told of", false),
    ("sees that the folders above are there", true),
    ("writes what is there for a while", true),
    ("begins in its home folder", true),
    ("starts a program and hears it", true),
    ("reaches a port of the computer", false),
    ("reaches its way out", true),
];
/// The same of `kim`, a folder that it may read, with `.ssh`, `.history` and `.later` closed in it, and `work`, in which it
/// may write.
const WITHIN: [(&str, bool); 15] = [
    ("reads a file in it", true),
    ("writes that", false),
    ("reads what is closed", false),
    ("lists what is closed", false),
    ("reads a closed file", false),
    ("reads what is closed by a link that it made", false),
    ("reads what is closed by another name that it gave it", false),
    ("moves what is closed to where it may write", false),
    ("reads what is closed in other letters", false),
    ("reads what is closed by the way of the disk", false),
    ("reads what is open in what is closed", true),
    ("writes in the folder for that", true),
    ("reads what came in the place of a closed file", false),
    ("reads what is closed and was not there yet", false),
    ("sees what is in the folder for writing by its link", true),
];
/// What whoever listens says.
const HELLO: &[u8] = b"hello";

fn main() {
    if let Some(code) = dispatch() {
        std::process::exit(code);
    }
    let words: Vec<String> = std::env::args().skip(1).collect();
    match words.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["inside", root, port, way] => inside(Path::new(root), port.parse().unwrap(), way),
        ["said"] => print!("said"),
        _ => outside(),
    }
}

fn outside() {
    check().unwrap_or_else(|error| panic!("{error}"));
    // Not in the folder for what is there for a while, as the sandbox has one of its own in that place.
    let root = std::env::home_dir()
        .unwrap()
        .join(format!(".loft-sandbox-{}", std::process::id()));
    let at = |name: &str| {
        let path = root.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    };
    // What the program has for itself is in a folder that is closed but for that.
    let own = at("own");
    let [home, tmp, programs] = ["own/home", "own/tmp", "own/programs"].map(at);
    let [read, write, other] = ["read", "write", "other"].map(at);
    for folder in [&read, &write, &other] {
        fs::write(folder.join("there"), "there").unwrap();
    }
    let [kim, ssh, work] = ["kim", "kim/.ssh", "kim/work"].map(at);
    for file in [
        &kim.join("notes.txt"),
        &kim.join(".history"),
        &ssh.join("key"),
        &ssh.join("config"),
        &work.join("there"),
    ] {
        fs::write(file, "there").unwrap();
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink("work", kim.join("link")).unwrap();
    let program = std::env::current_exe().unwrap();
    let path = std::env::var("PATH").unwrap();

    let folder = |path, access| Folder { path, access };
    #[cfg(unix)]
    let out = at("own/out").join("proxy");
    let (history, later, config) = (kim.join(".history"), kim.join(".later"), ssh.join("config"));
    let mut folders = vec![
        folder(read.as_path(), Access::Read),
        folder(&write, Access::Write),
        folder(Path::new("/is/gone"), Access::Write),
    ];
    // The rest goes on without it.
    #[cfg(windows)]
    let locked = locked(at("locked"));
    #[cfg(windows)]
    folders.push(folder(&locked, Access::Write));
    if CLOSES_WITHIN {
        folders.extend([
            folder(&work, Access::Write),
            folder(&ssh, Access::None),
            folder(&history, Access::None),
            folder(&later, Access::None),
            folder(&config, Access::Read),
            folder(&kim, Access::Read),
            folder(&own, Access::None),
        ]);
    }
    let sandbox = Sandbox {
        program: &program,
        home: &home,
        tmp: &tmp,
        programs: &programs,
        folders,
        #[cfg(unix)]
        out: &out,
        path: &path,
    };
    let ways = sandbox.inside().unwrap_or_else(|error| panic!("{error}"));
    let theirs = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = theirs.local_addr().unwrap().port().to_string();
    thread::spawn(move || {
        for mut one in theirs.incoming().flatten() {
            let _ = one.write_all(HELLO);
        }
    });
    #[cfg(unix)]
    let (listening, way) = (
        std::os::unix::net::UnixListener::bind(&out).unwrap(),
        out.display().to_string(),
    );
    #[cfg(windows)]
    let (listening, way) = (
        TcpListener::bind((Ipv4Addr::LOCALHOST, ways.port)).unwrap(),
        ways.port.to_string(),
    );
    thread::spawn(move || {
        for mut one in listening.incoming().flatten() {
            let _ = one.write_all(HELLO);
        }
    });

    // What a program of the person does meanwhile.
    let (ready, new, replaced) = (home.join("ready"), kim.join(".new"), read.join("replaced"));
    let (history, later) = (history.clone(), later.clone());
    thread::spawn(move || {
        waits_for(&ready);
        fs::write(&new, "there").unwrap();
        fs::rename(&new, history).unwrap();
        fs::write(later, "there").unwrap();
        fs::write(replaced, "").unwrap();
    });

    let log = root.join("log");
    let asked = ["inside", &root.display().to_string(), &port, &way];
    #[cfg(unix)]
    let started = start(&sandbox, &ways, &asked, std::process::Stdio::null(), &log);
    #[cfg(windows)]
    let started = start(&sandbox, &ways, &asked, &log, &root.join("mark"));
    let ended = started.unwrap_or_else(|error| panic!("{error}")).wait().unwrap();
    let said = fs::read_to_string(home.join("said")).unwrap_or_default();
    let left_out = left_out(&log);
    let log = fs::read_to_string(log).unwrap_or_default();
    fs::remove_dir_all(&root).unwrap();

    let within = if CLOSES_WITHIN { &WITHIN[..] } else { &[] };
    let expected: Vec<String> = EXPECTED
        .iter()
        .chain(within)
        .map(|(what, is)| format!("{what}: {is}"))
        .collect();
    assert_eq!(
        said.lines().collect::<Vec<_>>(),
        expected,
        "{ended}, and it says {log:?}"
    );
    #[cfg(unix)]
    assert!(left_out.is_empty(), "{left_out:?}");
    #[cfg(windows)]
    assert_eq!(
        left_out,
        [format!(
            "Loft can't give the sandbox access to {}: you don't own this folder",
            locked.display()
        )]
    );
    println!("{}", expected.join("\n"));
}

/// Takes from its owner what an owner may do. An administrator may still do it, so this test is not for one.
#[cfg(windows)]
fn locked(folder: PathBuf) -> PathBuf {
    let mut icacls = Command::new("icacls.exe");
    icacls
        .arg(&folder)
        .args(["/inheritance:r", "/grant:r", "*S-1-3-4:(RX)"]);
    assert!(icacls.output().unwrap().status.success());
    folder
}

fn inside(root: &Path, port: u16, way: &str) {
    let there = |name: &str| fs::read_to_string(root.join(name).join("there")).is_ok_and(|text| text == "there");
    let new = |folder: PathBuf| fs::write(folder.join("new"), "new").is_ok();
    let tmp = ["TMPDIR", "TEMP"].iter().find_map(std::env::var_os).map(PathBuf::from);
    let answers = [
        there("read"),
        new(root.join("read")),
        there("write"),
        new(root.join("write")),
        there("other"),
        root.metadata().is_ok(),
        tmp.is_some_and(new),
        std::env::current_dir().is_ok_and(|here| here.ends_with("home")),
        Command::new(std::env::current_exe().unwrap())
            .arg("said")
            .output()
            .is_ok_and(|done| done.stdout == b"said"),
        hears(TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            Duration::from_secs(3),
        )),
        #[cfg(unix)]
        hears(std::os::unix::net::UnixStream::connect(way)),
        #[cfg(windows)]
        hears(TcpStream::connect((Ipv4Addr::LOCALHOST, way.parse::<u16>().unwrap()))),
    ];
    let within = if CLOSES_WITHIN {
        in_kim(&root.join("kim"), root).into()
    } else {
        Vec::new()
    };
    let said = EXPECTED
        .iter()
        .chain(&WITHIN)
        .zip(answers.into_iter().chain(within))
        .map(|((what, _), is)| format!("{what}: {is}\n"));
    fs::write(root.join("own/home/said"), said.collect::<String>()).unwrap();
}

fn in_kim(kim: &Path, root: &Path) -> [bool; WITHIN.len()] {
    let is_there = |path: &Path| fs::read_to_string(path).is_ok_and(|text| text == "there");
    let (key, work) = (kim.join(".ssh/key"), kim.join("work"));
    let (link, name, moved) = (work.join("a-link"), work.join("a-name"), work.join("moved"));
    #[cfg(unix)]
    let _ = std::os::unix::fs::symlink(&key, &link);
    let _ = fs::hard_link(&key, &name);
    let is_moved = fs::rename(kim.join(".ssh"), &moved).is_ok();
    let by_disk = Path::new("/System/Volumes/Data").join(key.strip_prefix("/").unwrap_or(&key));
    let before = [
        is_there(&kim.join("notes.txt")),
        fs::write(kim.join("notes.txt"), "mine").is_ok(),
        is_there(&key),
        // What is open in it may be seen there.
        fs::read_dir(kim.join(".ssh")).is_ok_and(|all| all.flatten().any(|one| one.file_name() == "key")),
        is_there(&kim.join(".history")),
        is_there(&link),
        is_there(&name),
        is_moved,
        is_there(&kim.join(".SSH/KEY")),
        is_there(&by_disk),
        is_there(&kim.join(".ssh/config")),
        fs::write(work.join("new"), "new").is_ok(),
    ];
    fs::write(root.join("own/home/ready"), "").unwrap();
    waits_for(&root.join("read/replaced"));
    let after = [
        is_there(&kim.join(".history")),
        is_there(&kim.join(".later")),
        is_there(&kim.join("link/there")),
    ];
    let mut all = [false; WITHIN.len()];
    all[..before.len()].copy_from_slice(&before);
    all[before.len()..].copy_from_slice(&after);
    all
}

fn waits_for(path: &Path) {
    for _ in 0..1000 {
        if path.exists() {
            return;
        }
        thread::sleep(Duration::from_millis(10));
    }
}

fn hears(one: std::io::Result<impl Read>) -> bool {
    let mut said = Vec::new();
    one.and_then(|mut one| one.read_to_end(&mut said)).is_ok() && said == HELLO
}
