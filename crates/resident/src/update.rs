//! Programs that come to their place: this one itself, where its service starts it, and those that Loft sends. What Loft
//! sends by itself has to be signed with a key of Loft, or whoever has that server would have this machine too.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use data_encoding::HEXLOWER;
use ring::digest::{SHA256, digest};
use semver::Version;
use ssh_key::{PublicKey, SshSig};
use tokio::time::timeout;

use crate::files::{private_folder, replace, write_private};
use crate::problem::{Problem, Result};

/// The public halves of the keys of Loft, as `LOFT_KEYS` in `packages/domain` has them.
const KEYS: &str = include_str!("../../cli/protocol/keys.json");
/// What the signature is for, so that none of something else is good for it.
const PURPOSE: &str = "loft-program";

/// Puts this program, which has this version, at a path. A newer one that is there already stays. Says whether it did.
pub fn bring(version: &str, to: &Path) -> Result<bool> {
    let own = std::env::current_exe()?;
    if std::fs::canonicalize(&own).ok() == std::fs::canonicalize(to).ok() {
        return Ok(false);
    }
    let there = Command::new(to).arg("--version").output().ok();
    let there = there.and_then(|done| version_in(&String::from_utf8_lossy(&done.stdout)));
    if there > version_in(version) {
        return Ok(false);
    }
    put(to)?;
    Ok(true)
}

/// Puts this program at a path, whatever is there. What runs of the one before goes on.
pub fn put(to: &Path) -> Result<()> {
    let own = std::env::current_exe()?;
    if std::fs::canonicalize(&own).ok() == std::fs::canonicalize(to).ok() {
        return Ok(());
    }
    if let Some(folder) = to.parent() {
        private_folder(folder).map_err(|error| Problem::at(folder, error))?;
    }
    let beside = to.with_extension("new");
    std::fs::copy(&own, &beside).map_err(|error| Problem::at(&beside, error))?;
    replace(&beside, to).map_err(|error| Problem::at(to, error))
}

/// Puts a program that Loft sent at a path, if it is the one that Loft named. What runs of the one before goes on.
pub fn take(bytes: &[u8], sha256: &str, to: &Path) -> Result<()> {
    if HEXLOWER.encode(digest(&SHA256, bytes).as_ref()) != sha256 {
        return Err(Problem::said("Loft sent a different program than announced"));
    }
    if let Some(folder) = to.parent() {
        private_folder(folder).map_err(|error| Problem::at(folder, error))?;
    }
    write_private(to, bytes, 0o700)
}

/// Of what a program answers to `--version`, or a version alone.
pub fn version_in(text: &str) -> Option<Version> {
    text.trim().rsplit(' ').next()?.parse().ok()
}

/// A program that Loft sent by itself.
pub struct Sent<'a> {
    pub bytes: &'a [u8],
    pub sha256: &'a str,
    pub signature: &'a str,
}

impl Sent<'_> {
    /// Puts it at a path, if it is signed with a key of Loft and newer than this version.
    pub async fn take(&self, version: &str, to: &Path) -> Result<()> {
        self.take_by(KEYS, version, to).await
    }

    async fn take_by(&self, keys: &str, version: &str, to: &Path) -> Result<()> {
        if !self.is_signed(keys) {
            return Err(Problem::said(
                "The version that Loft sent isn't signed with Loft's key, so it wasn't installed",
            ));
        }
        take(self.bytes, self.sha256, to)?;
        // An older one with a fault that is known would be signed too.
        if Some(begins(to).await?) <= version_in(version) {
            let _ = std::fs::remove_file(to);
            return Err(Problem::said(
                "The version that Loft sent isn't newer than this one, so it wasn't installed",
            ));
        }
        Ok(())
    }

    fn is_signed(&self, keys: &str) -> bool {
        let keys: Vec<String> = serde_json::from_str(keys).unwrap_or_default();
        let Ok(signature) = SshSig::from_pem(self.signature) else {
            return false;
        };
        let mut keys = keys.iter().filter_map(|key| PublicKey::from_openssh(key).ok());
        keys.any(|key| key.verify(PURPOSE, self.bytes, &signature).is_ok())
    }
}

/// The version that a program says, which shows that it starts here.
pub async fn begins(program: &Path) -> Result<Version> {
    let mut asking = tokio::process::Command::new(program);
    asking.arg("--version").stdin(Stdio::null()).kill_on_drop(true);
    let why = match timeout(Duration::from_secs(20), asking.output()).await {
        Ok(Ok(done)) => match version_in(&String::from_utf8_lossy(&done.stdout)) {
            Some(version) if done.status.success() => return Ok(version),
            _ => String::from_utf8_lossy(&done.stderr).trim().to_owned(),
        },
        Ok(Err(error)) => error.to_string(),
        Err(_) => "It doesn't respond".into(),
    };
    let _ = std::fs::remove_file(program);
    Err(Problem::said(format!(
        "The new version doesn't start on this computer, so nothing was changed. {why}"
    )))
}

/// Where a program is, the newer one, and the one before until it is known that the newer one comes up.
pub struct Places {
    pub now: PathBuf,
    pub next: PathBuf,
    pub before: PathBuf,
}

impl Places {
    /// Has the next one take the place of the one of this version. `start` has the program run that is there now, and
    /// answers once it does by the version that it is told. If that fails, the one before is put back and started, once
    /// `failed` was told why.
    pub async fn put_in_place<T>(
        &self,
        title: &str,
        version: &str,
        start: impl AsyncFn(&str) -> Result<T>,
        failed: impl Fn(&Problem) -> Result<()>,
    ) -> Result<T> {
        let Self { now, next, before } = self;
        let to = begins(next).await?.to_string();
        std::fs::copy(now, before).map_err(|error| Problem::at(before, error))?;
        let put = |from: &Path| replace(from, now).map_err(|error| Problem::at(now, error));
        put(next)?;
        match start(&to).await {
            Ok(done) => {
                let _ = std::fs::remove_file(before);
                Ok(done)
            }
            Err(problem) => {
                put(before)?;
                let back = Problem::said(format!("{title} {to} didn't start, so {version} is back. {problem}"));
                // Before that one calls Loft, which would send the same again.
                failed(&back)?;
                Err(match start(version).await {
                    Ok(_) => back,
                    Err(problem) => Problem::said(format!("{back}. That version doesn't start either: {problem}")),
                })
            }
        }
    }
}

#[cfg(test)]
#[cfg(unix)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use ssh_key::private::Ed25519Keypair;
    use ssh_key::{Algorithm, HashAlg, LineEnding, PrivateKey};

    use super::*;

    const VERSION: &str = "1.0.0";

    #[test]
    fn takes_only_the_program_that_was_named() {
        let folder = tempfile::tempdir().unwrap();
        let place = folder.path().join("bin/program");
        // By `printf new | sha256sum`.
        let named = "11507a0e2f5e69d5dfa40a62a1bd7b6ee57e6bcd85c67c9b8431b36fff21c437";
        take(b"new", named, &place).unwrap();
        assert!(take(b"newer", named, &place).is_err());
        assert_eq!(std::fs::read(&place).unwrap(), b"new");
        assert_eq!(std::fs::metadata(&place).unwrap().permissions().mode() & 0o777, 0o700);
    }

    /// Of a program that is replaced: what the one in its place says, and what was told of a failure.
    async fn replaced(starts: bool) -> (Result<()>, Vec<u8>, Option<String>) {
        let folder = tempfile::tempdir().unwrap();
        let at = |name: &str| folder.path().join(name);
        let places = Places {
            now: at("now"),
            next: at("next"),
            before: at("before"),
        };
        write_private(&places.now, &program("echo loft 1.0.0"), 0o700).unwrap();
        write_private(&places.next, &program("echo loft 2.0.0"), 0o700).unwrap();
        let told = std::cell::RefCell::new(None);
        let start = async |version: &str| {
            assert_eq!(begins(&places.now).await.unwrap().to_string(), version);
            if starts || version == VERSION {
                Ok(())
            } else {
                Err(Problem::said("It is silent"))
            }
        };
        let failed = |problem: &Problem| {
            *told.borrow_mut() = Some(problem.to_string());
            Ok(())
        };
        let done = places.put_in_place("loft", VERSION, start, failed).await;
        assert!(!places.next.exists() && !places.before.exists());
        (done, std::fs::read(&places.now).unwrap(), told.take())
    }

    #[tokio::test]
    async fn puts_the_one_before_back_if_the_newer_one_does_not_come_up() {
        let (done, now, told) = replaced(true).await;
        done.unwrap();
        assert_eq!((now, told), (program("echo loft 2.0.0"), None));

        let (done, now, told) = replaced(false).await;
        let why = "loft 2.0.0 didn't start, so 1.0.0 is back. It is silent";
        assert_eq!(done.unwrap_err().to_string(), why);
        assert_eq!((now, told.as_deref()), (program("echo loft 1.0.0"), Some(why)));
    }

    /// One that anybody can make: what it signs is good for nothing but this test.
    fn key(seed: u8) -> PrivateKey {
        Ed25519Keypair::from_seed(&[seed; 32]).into()
    }

    fn signed(key: &PrivateKey, purpose: &str, bytes: &[u8]) -> String {
        let signature = SshSig::sign(key, purpose, HashAlg::Sha512, bytes).unwrap();
        signature.to_pem(LineEnding::LF).unwrap()
    }

    fn known(key: &PrivateKey) -> String {
        serde_json::to_string(&[key.public_key().to_openssh().unwrap()]).unwrap()
    }

    /// Stands for a program of that version.
    fn program(says: &str) -> Vec<u8> {
        format!("#!/bin/sh\n{says}\n").into_bytes()
    }

    async fn taken(keys: &str, bytes: &[u8], signature: &str) -> (Result<()>, bool) {
        let folder = tempfile::tempdir().unwrap();
        let next = folder.path().join("next");
        let sent = Sent {
            bytes,
            sha256: &HEXLOWER.encode(digest(&SHA256, bytes).as_ref()),
            signature,
        };
        (sent.take_by(keys, VERSION, &next).await, next.exists())
    }

    #[tokio::test]
    async fn takes_only_a_newer_program_that_a_key_of_loft_has_signed() {
        let (loft, other) = (key(1), key(2));
        let newer = program("echo loft 99.0.0");
        let good = signed(&loft, PURPOSE, &newer);
        let (done, is_there) = taken(&known(&loft), &newer, &good).await;
        done.unwrap();
        assert!(is_there);

        let older = program(&format!("echo loft {VERSION}"));
        let broken = program("exit 3");
        for (bytes, signature) in [
            // Something of it was changed.
            (&program("echo loft 99.0.1"), good.clone()),
            (&newer, signed(&other, PURPOSE, &newer)),
            // The bundle and plugins are signed by the same key.
            (&newer, signed(&loft, "loft-bundle", &newer)),
            (&newer, String::new()),
            (&older, signed(&loft, PURPOSE, &older)),
            (&broken, signed(&loft, PURPOSE, &broken)),
        ] {
            let (done, is_there) = taken(&known(&loft), bytes, &signature).await;
            assert!(done.is_err() && !is_there, "{}", String::from_utf8_lossy(bytes));
        }
    }

    #[test]
    fn knows_the_keys_of_loft() {
        let keys: Vec<String> = serde_json::from_str(KEYS).unwrap();
        assert!(!keys.is_empty());
        for key in keys {
            assert_eq!(PublicKey::from_openssh(&key).unwrap().algorithm(), Algorithm::Ed25519);
        }
    }

    /// Made by `ssh-keygen -Y sign -n loft-program`, as CI does it.
    #[test]
    fn reads_what_ssh_keygen_has_signed() {
        let of = |name: &str| std::fs::read_to_string(format!("{}/tests/signed/{name}", env!("CARGO_MANIFEST_DIR")));
        let keys = serde_json::to_string(&[of("key.pub").unwrap()]).unwrap();
        let signature = of("program.sig").unwrap();
        let is_signed = |bytes: &[u8]| {
            let signature = &signature;
            Sent {
                bytes,
                sha256: "",
                signature,
            }
            .is_signed(&keys)
        };
        assert!(is_signed(of("program").unwrap().as_bytes()));
        assert!(!is_signed(b"another"));
    }
}
