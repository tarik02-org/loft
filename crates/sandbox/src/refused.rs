//! What Windows has against giving the sandbox access to something, in words for a person.

use std::io;
use std::path::Path;

/// Only the owner may change the rights of something, and whoever has all rights on it.
const DENIED: i32 = 5;

/// What `srt-win` could not give, out of all that it says. Its last line has only the number of these.
pub fn refused(said: &str) -> Option<String> {
    let all: Vec<_> = said.lines().filter_map(refusal).collect();
    // It says other things of a path in the same way, but only a refusal has a code of Windows.
    let (path, why) = all.iter().find(|(_, why)| code_in(why).is_some()).or(all.last())?;
    let path = Path::new(path);
    Some(match code_in(why) {
        Some(code) => cannot_give(path, &io::Error::from_raw_os_error(code)),
        None => because(path, why),
    })
}

pub fn cannot_give(path: &Path, error: &io::Error) -> String {
    match error.raw_os_error() {
        Some(DENIED) if path.is_file() => because(path, "you don't own this file"),
        Some(DENIED) => because(path, "you don't own this folder"),
        _ => because(path, &error.to_string()),
    }
}

fn because(path: &Path, why: &str) -> String {
    format!("Loft can't give the sandbox access to {}: {why}", path.display())
}

/// A path, and what is wrong with it. No name on Windows has a colon in it.
fn refusal(line: &str) -> Option<(String, &str)> {
    let rest = ["srt-win: grant '", "srt-win: skipped: '"]
        .iter()
        .find_map(|start| line.strip_prefix(start))?;
    let (path, why) = rest.split_once("': ")?;
    let path = match path.strip_prefix(r"\\?\UNC\") {
        Some(share) => format!(r"\\{share}"),
        None => path.strip_prefix(r"\\?\").unwrap_or(path).to_owned(),
    };
    Some((path, why))
}

/// The number of an error, which it writes as such or as an `HRESULT`.
fn code_in(why: &str) -> Option<i32> {
    let (_, code) = why.rsplit_once("0x")?;
    let code = u32::from_str_radix(code.get(..8)?, 16).ok()?;
    matches!(code >> 16, 0 | 0x8007).then_some((code & 0xffff).cast_signed())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_which_folder_and_why() {
        let said = r"srt-win: grant '\\?\C:\old': path and file_id both gone; dropping row
srt-win: grant '\\?\D:\': recompose '\\?\D:\' (SbAceSet { grant: Some(Modify) }): recompose '\\?\D:\': SetNamedSecurityInfoW('\\?\D:\'): WIN32_ERROR=0x00000005
srt-win: acl grant — 5 path(s) (4 fresh, 0 already held, 1 FAILED — rolled back); recovery pruned 0 dead broker(s), revoked 0 orphan ACE(s)
srt-win: error: 1 of 5 path(s) could not be granted; batch rolled back";
        assert_eq!(
            refused(said).unwrap(),
            r"Loft can't give the sandbox access to D:\: you don't own this folder"
        );
        let hresult = r"srt-win: grant '\\?\UNC\nas\it's': capture file_id+links: Zugriff verweigert (0x80070005)";
        assert_eq!(
            refused(hresult).unwrap(),
            r"Loft can't give the sandbox access to \\nas\it's: you don't own this folder"
        );
    }

    #[test]
    fn hands_on_what_has_no_code_of_windows() {
        let said = r"srt-win: grant '\\?\D:\a': '\\?\D:\a': file_id changed since prior grant — path was substituted (refusing)";
        assert!(refused(said).unwrap().ends_with(r"path was substituted (refusing)"));
        assert_eq!(refused("srt-win: error: the database is locked"), None);
    }
}
