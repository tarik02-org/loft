//! A newer program in the place of this one, as somebody asks for it in Loft.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use loft_resident::files::{gone, text_of, write_private};
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use loft_resident::update::{Places, Sent};
use tokio::process::Command;
use tokio::time::{sleep, timeout};

use crate::given::get;
use crate::system;

/// So long a newer one may take until Loft has let it in.
const STARTS: Duration = Duration::from_secs(60);

pub fn places(home: &Path) -> Places {
    let program = home.join(format!("loft-microsandbox{}", std::env::consts::EXE_SUFFIX));
    // Windows starts only what is called so.
    let beside = |name: &str| home.join(format!("loft-microsandbox.{name}{}", std::env::consts::EXE_SUFFIX));
    Places {
        next: beside("next"),
        before: beside("before"),
        now: program,
    }
}

/// Deletes programs from before, which Windows only lets have another name while they run. One that still runs goes the next
/// time.
pub fn tidy(home: &Path) {
    for file in std::fs::read_dir(home).into_iter().flatten().flatten() {
        let name = file.file_name().to_string_lossy().into_owned();
        if name.starts_with("loft-microsandbox.") && name.ends_with(".old") {
            let _ = std::fs::remove_file(file.path());
        }
    }
}

/// Has the version that Loft let in last.
fn up(home: &Path) -> PathBuf {
    home.join("up")
}

fn not_updated(home: &Path) -> PathBuf {
    home.join("not-updated")
}

fn forget(file: &Path) -> Result<()> {
    gone(std::fs::remove_file(file)).map_err(|error| Problem::at(file, error))
}

/// Leaves for the one that is back why the newer one did not come up.
pub fn note(home: &Path, problem: &Problem) -> Result<()> {
    write_private(&not_updated(home), problem.to_string().as_bytes(), 0o600)
}

pub fn noted(home: &Path) -> Option<String> {
    text_of(&not_updated(home)).ok().flatten()
}

/// Loft has let in this version, and knows by then what was noted.
pub fn welcomed(home: &Path, version: &str) -> Result<()> {
    forget(&not_updated(home))?;
    write_private(&up(home), version.as_bytes(), 0o600)
}

/// Has a version start, and waits until Loft has let it in.
pub async fn come_up(home: &Path, version: &str, start: impl FnOnce() -> Result<()>) -> Result<()> {
    let up = up(home);
    forget(&up)?;
    start()?;
    let is_up = async {
        while text_of(&up)?.as_deref() != Some(version) {
            sleep(Duration::from_millis(100)).await;
        }
        Ok(())
    };
    timeout(STARTS, is_up)
        .await
        .unwrap_or_else(|_| Err(Problem::said("It didn't connect to Loft within a minute")))
}

/// Gets the program from Loft, and has another process put it in place, as this one ends by that. So it answers only if
/// that does not go.
pub async fn take(home: &Path, loft: &Loft, version: &str, file: &str, sha256: &str, signature: &str) -> Result<()> {
    let places = places(home);
    let bytes = &get(loft, file).await.map_err(Problem::said)?;
    let sent = Sent {
        bytes,
        sha256,
        signature,
    };
    sent.take(version, &places.next).await?;
    let mut putting = Command::new(&places.now);
    putting.arg("put").stdin(Stdio::null());
    system::set_apart(&mut putting);
    if putting.spawn()?.wait().await?.success() {
        return Ok(());
    }
    let why = noted(home).unwrap_or_else(|| "Couldn't replace the program with the new version".into());
    forget(&not_updated(home))?;
    Err(Problem::said(why))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn is_up_once_loft_has_let_in_that_version() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        welcomed(home, "1.0.0").unwrap();
        come_up(home, "2.0.0", || welcomed(home, "2.0.0")).await.unwrap();
        // What was there before says nothing of now.
        assert!(come_up(home, "2.0.0", || Ok(())).await.is_err());
        assert!(come_up(home, "3.0.0", || welcomed(home, "2.0.0")).await.is_err());
    }

    #[test]
    fn keeps_no_program_from_before_and_all_else() {
        let home = tempfile::tempdir().unwrap();
        let program = format!("loft-microsandbox{}", std::env::consts::EXE_SUFFIX);
        for name in [
            &program,
            "loft-microsandbox.17.old",
            "loft-microsandbox.18.old",
            "disk.old",
        ] {
            std::fs::write(home.path().join(name), "").unwrap();
        }
        tidy(home.path());
        let all = std::fs::read_dir(home.path()).unwrap();
        let mut left: Vec<String> = all.map(|one| one.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["disk.old".into(), program]);
    }

    #[test]
    fn tells_loft_once_why_it_is_back() {
        let home = tempfile::tempdir().unwrap();
        note(home.path(), &Problem::said("It is back")).unwrap();
        assert_eq!(noted(home.path()).as_deref(), Some("It is back"));
        welcomed(home.path(), "1.0.0").unwrap();
        assert_eq!(noted(home.path()), None);
    }
}
