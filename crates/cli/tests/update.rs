//! `loft update`: gets the program of the Loft that this computer belongs to, and puts it in the place of the one that runs.
#![cfg(unix)]
// In a workspace, `clippy.toml` allows them only in the tests themselves, and not in what helps those.
#![allow(clippy::unwrap_used)]

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use data_encoding::HEXLOWER;
use ring::digest::{SHA256, digest};
use serde_json::json;
use tempfile::TempDir;

const OWN: &str = env!("CARGO_BIN_EXE_loft");
const LIST: &str = "loft-cli.json";
/// How Loft begins to say that it couldn't get a file.
const REFUSAL: &[u8] = b"Your Loft couldn't";

/// As Loft calls the one for the system that this runs on.
fn file() -> String {
    let system = std::env::consts::OS;
    let arch = if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" };
    format!("loft-cli-{system}-{arch}")
}

/// Stands for a program of that version, which says it as this one does.
fn program(version: &str) -> Vec<u8> {
    format!("#!/bin/sh\necho loft {version}\n").into_bytes()
}

fn hash(bytes: &[u8]) -> String {
    HEXLOWER.encode(digest(&SHA256, bytes).as_ref())
}

/// A Loft that gives out these files, until the test is over.
fn loft(files: HashMap<String, Vec<u8>>) -> String {
    let listening = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listening.local_addr().unwrap());
    std::thread::spawn(move || {
        for one in listening.incoming() {
            let mut one = one.unwrap();
            let mut lines = BufReader::new(one.try_clone().unwrap()).lines();
            let asked = lines.next().unwrap().unwrap();
            while lines.next().is_some_and(|line| line.is_ok_and(|line| !line.is_empty())) {}
            let path = asked.split(' ').nth(1).unwrap();
            let found = path.strip_prefix("/link/files/").and_then(|name| files.get(name));
            let status = match found {
                None => "404 Not Found",
                Some(said) if said.starts_with(REFUSAL) => "503 Service Unavailable\r\ncontent-type: text/plain",
                Some(_) => "200 OK",
            };
            let bytes = found.cloned().unwrap_or_default();
            let head = format!(
                "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                bytes.len()
            );
            let _ = one.write_all(&[head.as_bytes(), &bytes].concat());
        }
    });
    address
}

/// One that says of the program what is true of `named`, and gives out `given`.
fn loft_with(version: Option<&str>, named: &[u8], given: &[u8]) -> String {
    let list = json!({ "version": version, "files": { file(): hash(named) } });
    loft(HashMap::from([
        (LIST.into(), list.to_string().into_bytes()),
        (file(), given.into()),
    ]))
}

struct Computer {
    folder: TempDir,
}

impl Computer {
    /// Has the program in its place, and belongs to that Loft. `more` is what else is in `link.json`.
    fn of(address: &str, more: serde_json::Value) -> Self {
        let computer = Self {
            folder: tempfile::tempdir().unwrap(),
        };
        for folder in ["bin", "link"] {
            std::fs::create_dir(computer.folder.path().join(folder)).unwrap();
        }
        std::fs::copy(OWN, computer.bin()).unwrap();
        let mut config = json!({ "server": address });
        config
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        std::fs::write(computer.folder.path().join("link/link.json"), config.to_string()).unwrap();
        computer
    }

    fn bin(&self) -> PathBuf {
        self.folder.path().join("bin/loft")
    }

    fn runs(&self, program: &Path, words: &[&str]) -> Output {
        let mut command = Command::new(program);
        command
            .env("LOFT_HOME", self.folder.path())
            .args(words)
            .output()
            .unwrap()
    }

    /// What `loft update` says, and whether it did as it was asked.
    fn updates(&self, words: &[&str]) -> (String, bool) {
        let done = self.runs(&self.bin(), &[&["update"], words].concat());
        let said = if done.status.success() {
            done.stdout
        } else {
            done.stderr
        };
        (String::from_utf8(said).unwrap(), done.status.success())
    }

    fn is_as_it_was(&self) -> bool {
        let beside = std::fs::read_dir(self.folder.path().join("bin")).unwrap().count();
        std::fs::read(self.bin()).unwrap() == std::fs::read(OWN).unwrap() && beside == 1
    }
}

fn own_version() -> String {
    let said = Command::new(OWN).arg("--version").output().unwrap().stdout;
    String::from_utf8(said)
        .unwrap()
        .trim()
        .trim_start_matches("loft ")
        .into()
}

#[test]
fn takes_the_place_of_the_one_before_and_says_both_versions() {
    let newer = program("99.0.0");
    let computer = Computer::of(&loft_with(Some("99.0.0"), &newer, &newer), json!({ "name": "test" }));

    let (said, is_done) = computer.updates(&["--check"]);
    assert!(
        is_done && said.contains("99.0.0") && said.contains(&own_version()),
        "{said}"
    );
    assert!(computer.is_as_it_was());

    let (said, is_done) = computer.updates(&[]);
    assert!(is_done, "{said}");
    assert_eq!(said, format!("Updated loft from {} to 99.0.0\n", own_version()));
    assert_eq!(std::fs::read(computer.bin()).unwrap(), newer);
}

#[test]
fn takes_one_also_where_it_cannot_read_what_another_version_has_kept() {
    let newer = program("99.0.0");
    let address = loft_with(Some("99.0.0"), &newer, &newer);
    let computer = Computer::of(&address, json!({ "name": ["test"], "rules": "all" }));
    let said = computer.runs(&computer.bin(), &["link", "pause"]).stderr;
    let said = String::from_utf8(said).unwrap();
    assert!(said.contains(&format!("loft link connect {address}")), "{said}");
    assert!(computer.updates(&[]).1);
    assert_eq!(std::fs::read(computer.bin()).unwrap(), newer);
}

#[test]
fn changes_nothing_where_there_is_nothing_better() {
    let own = std::fs::read(OWN).unwrap();
    let (newer, older) = (program("99.0.0"), program("0.0.0-before"));
    let broken = b"#!/bin/sh\necho no such library >&2\nexit 1\n".to_vec();
    for (address, words, is_fine) in [
        (loft_with(Some(&own_version()), &own, &own), "newest", true),
        (
            loft_with(Some("0.0.0-before"), &older, &older),
            "newer than the version on",
            true,
        ),
        // It broke on the way, or somebody has changed it.
        (
            loft_with(Some("99.0.0"), &newer, &program("99.0.1")),
            "a different program",
            false,
        ),
        (loft_with(Some("99.0.0"), &broken, &broken), "no such library", false),
        (loft(HashMap::new()), "no version of loft for this computer", false),
        (
            loft_with(Some("99.0.0"), &newer, &[REFUSAL, b" download it"].concat()),
            "Your Loft couldn't download it",
            false,
        ),
    ] {
        let computer = Computer::of(&address, json!({ "name": "test" }));
        let (said, is_done) = computer.updates(&[]);
        assert!(is_done == is_fine && said.contains(words), "{said}");
        assert!(computer.is_as_it_was(), "{words}");
    }
}

#[test]
fn leaves_one_alone_that_something_else_has_brought() {
    let newer = program("99.0.0");
    let computer = Computer::of(&loft_with(Some("99.0.0"), &newer, &newer), json!({ "name": "test" }));
    let brought = computer.folder.path().join("loft");
    std::fs::copy(OWN, &brought).unwrap();
    let done = computer.runs(&brought, &["update"]);
    let said = String::from_utf8(done.stderr).unwrap();
    assert!(!done.status.success() && said.contains("desktop app"), "{said}");
    assert!(computer.is_as_it_was());
}
