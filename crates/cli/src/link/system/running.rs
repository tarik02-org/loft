//! What goes on in the sandbox without a connection.

use std::io::ErrorKind;
use std::path::Path;

use serde::Deserialize;

/// What of such a file counts here.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Note {
    exit_code: Option<i64>,
}

/// By the files in which pi-env notes the terminals that go on without a connection. One that cannot be read counts too:
/// somebody is asked before it is ended.
pub fn running(tmp: &Path) -> usize {
    let below = |folder: &Path| {
        std::fs::read_dir(folder)
            .into_iter()
            .flatten()
            .flatten()
            .map(|one| one.path())
    };
    below(tmp)
        .filter(|path| {
            path.file_name()
                .is_some_and(|name| name.to_string_lossy().starts_with("pi-env-"))
        })
        .flat_map(|path| below(&path).collect::<Vec<_>>())
        .flat_map(|scope| below(&scope).collect::<Vec<_>>())
        .filter(|path| path.extension().is_some_and(|name| name == "json") && path.is_file())
        .filter(|path| match std::fs::read(path) {
            Ok(text) => match serde_json::from_slice::<Note>(&text) {
                Ok(note) => note.exit_code.is_none(),
                Err(_) => true,
            },
            Err(error) => error.kind() != ErrorKind::NotFound,
        })
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_what_runs_and_what_cannot_be_read() {
        let tmp = tempfile::tempdir().unwrap();
        let scope = tmp.path().join("pi-env-1/loft");
        std::fs::create_dir_all(&scope).unwrap();
        assert_eq!(running(tmp.path()), 0);
        for (name, text) in [
            ("ended.json", r#"{"exitCode":0}"#),
            ("runs.json", r#"{"exitCode":null}"#),
            ("half.json", r#"{"exit"#),
            ("other.log", ""),
        ] {
            std::fs::write(scope.join(name), text).unwrap();
        }
        assert_eq!(running(tmp.path()), 2);
    }
}
