//! This program as Loft has brought it into an environment: `loft-<sha256>`, one for each version, beside others.

use std::path::Path;
use std::time::{Duration, SystemTime};

use data_encoding::HEXLOWER;
use loft_resident::problem::{Problem, Result};
use ring::digest::{SHA256, digest};

/// Several Lofts may work in one environment, and an older one may be there until it was replaced.
const UNUSED: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// Whether it came whole. It is marked as used, and those go that were not for long.
pub fn check(sha256: &str) -> Result<()> {
    let own = std::env::current_exe()?;
    let bytes = std::fs::read(&own).map_err(|error| Problem::at(&own, error))?;
    if HEXLOWER.encode(digest(&SHA256, &bytes).as_ref()) != sha256 {
        return Err(Problem::said("The program didn't arrive completely"));
    }
    let now = SystemTime::now();
    mark(&own, now);
    if let Some(folder) = own.parent() {
        clear(folder, &own, now);
    }
    Ok(())
}

/// Without the right to do so it is brought again some day.
fn mark(own: &Path, now: SystemTime) {
    let _ = std::fs::File::open(own).and_then(|file| file.set_modified(now));
}

/// Marks it again and again, as somebody may be connected for weeks.
pub async fn stay() {
    let Ok(own) = std::env::current_exe() else {
        return;
    };
    let mut days = tokio::time::interval(Duration::from_secs(24 * 60 * 60));
    loop {
        days.tick().await;
        if is_copy(&own) {
            mark(&own, SystemTime::now());
        }
    }
}

fn is_copy(path: &Path) -> bool {
    let hash = path
        .file_stem()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("loft-"));
    hash.is_some_and(|hash| hash.len() == 64 && hash.bytes().all(|one| one.is_ascii_hexdigit()))
}

/// One that runs may stay on Windows, until the next time.
fn clear(folder: &Path, own: &Path, now: SystemTime) {
    for one in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = one.path();
        let used = one.metadata().and_then(|found| found.modified());
        let is_old = used.is_ok_and(|used| now.duration_since(used).is_ok_and(|ago| ago > UNUSED));
        if path != own && is_old && is_copy(&path) {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clears_away_copies_that_nobody_uses_and_nothing_else() {
        let folder = tempfile::tempdir().unwrap();
        let now = SystemTime::now();
        let make = |name: &str, days: u64| {
            let path = folder.path().join(name);
            let file = std::fs::File::create(&path).unwrap();
            file.set_modified(now - Duration::from_secs(days * 24 * 60 * 60))
                .unwrap();
            path
        };
        let copy = |one: char| format!("loft-{}", one.to_string().repeat(64));
        let own = make(&copy('a'), 30);
        let old = [make(&copy('b'), 8), make(&format!("{}.exe", copy('c')), 8)];
        let staying = [make(&copy('d'), 6), make("loft-notes", 30), make("pi-env-1", 30)];
        clear(folder.path(), &own, now);
        assert!(own.exists() && staying.iter().all(|path| path.exists()));
        assert!(old.iter().all(|path| !path.exists()));
    }
}
