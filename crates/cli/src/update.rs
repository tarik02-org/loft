//! Has a newer program take the place of this one: as a person asks for it here, or as somebody does in Loft. A person here
//! gets what their Loft has. What Loft sends by itself has to be signed with a key of Loft, or whoever has that server would
//! have this computer too.

use std::collections::HashMap;
use std::process::Stdio;

use clap::Args;
use data_encoding::HEXLOWER;
use loft_resident::files::{gone, write_private};
use loft_resident::problem::{Problem, Result};
use loft_resident::update::{Places, Sent, begins, take, version_in};
use ring::digest::{SHA256, digest};
use semver::Version;
use serde::Deserialize;
use tokio::process::Command;

use crate::command::print;
use crate::link;
use crate::link::config::Config;
use crate::link::place::Place;
use crate::login::kept::Login;
use crate::login::server::Server;
use crate::program::{Program, VERSION};

#[derive(Args)]
pub struct Update {
    /// Only check for a newer version
    #[arg(long)]
    check: bool,
    /// Put the one in place that Loft has sent, for the service
    #[arg(long, hide = true, conflicts_with = "check")]
    put: bool,
}

/// What Loft says of the programs that it gives out.
#[derive(Deserialize)]
struct Given {
    /// Nothing if nobody has written it down, as in a checkout.
    version: Option<String>,
    /// With their SHA-256.
    files: HashMap<String, String>,
}
const GIVEN: &str = "loft-cli.json";

/// As Loft calls the one for this system: `PROGRAMS` in the server.
fn file() -> Option<&'static str> {
    Some(match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => "loft-cli-linux-x64",
        ("linux", "aarch64") => "loft-cli-linux-arm64",
        ("macos", "aarch64") => "loft-cli-macos-arm64",
        ("macos", "x86_64") => "loft-cli-macos-x64",
        ("windows", _) => "loft-cli-windows-x64.exe",
        _ => return None,
    })
}

pub async fn update(Update { check, put }: Update) -> Result<()> {
    let program = Program::find()?;
    let place = Place::of(program.clone());
    if put {
        let done = put_in_place(&place, |problem| note(&place, problem)).await.map(drop);
        // Whatever kept it from being tried at all.
        if let Err(problem) = &done
            && noted(&place).is_none()
        {
            note(&place, problem)?;
        }
        return done;
    }
    if !program.is_this() {
        return Err(Problem::said(format!(
            "{} was installed with the desktop app or a package manager. Update it there instead",
            std::env::current_exe()?.display()
        )));
    }
    let loft = match Config::loft_in(&place.config())? {
        Some(loft) => loft,
        None => Login::read(&program)?.map(|login| login.loft()).ok_or_else(|| {
            Problem::said("This computer isn't connected to a Loft that it can update from. Sign in with: loft login <address of your Loft>")
        })?,
    };
    let (server, address) = (Server::new(loft.clone())?, loft.address);
    let none = || Problem::said(format!("{address} has no version of loft for this computer"));
    let given: Given = serde_json::from_slice(&server.file(GIVEN).await?.ok_or_else(none)?)?;
    let name = file().ok_or_else(none)?;
    let sha256 = given.files.get(name).ok_or_else(none)?;
    let own = std::fs::read(program.bin()).map_err(|error| Problem::at(&program.bin(), error))?;
    let version = given.version.as_deref().and_then(|text| text.parse::<Version>().ok());
    if HEXLOWER.encode(digest(&SHA256, &own).as_ref()) == *sha256 {
        return print(&format!("loft {VERSION} is already the newest version on {address}"));
    }
    if version.is_some() && version < version_in(VERSION) {
        return print(&format!(
            "This computer has loft {VERSION}, which is newer than the version on {address}. Nothing was changed"
        ));
    }
    if check {
        let newer = version.map_or_else(
            || "a different version of loft".into(),
            |version| format!("loft {version}"),
        );
        return print(&format!(
            "{address} has {newer}, and this computer has {VERSION}. Update with: loft update"
        ));
    }
    let bytes = server.file(name).await?.ok_or_else(none)?;
    take(&bytes, sha256, &program.next())?;
    let to = begins(&program.next()).await?;
    let words = put_in_place(&place, |_| Ok(())).await?;
    print(&format!("Updated loft from {VERSION} to {to}{words}"))
}

/// Has the one that is beside it take the place of this program, and Loft Link start anew by it. If that does not come
/// up, the one before is put back, once `failed` was told why. Answers with what is left to say.
async fn put_in_place(place: &Place, failed: impl Fn(&Problem) -> Result<()>) -> Result<&'static str> {
    let program = &place.loft;
    let places = Places {
        now: program.bin(),
        next: program.next(),
        before: program.before(),
    };
    let start = async |version: &str| link::command::start_anew(place, version).await;
    places.put_in_place("loft", VERSION, start, failed).await
}

/// Leaves why it did not work for the service, which tells Loft.
fn note(place: &Place, problem: &Problem) -> Result<()> {
    write_private(&place.not_updated(), problem.to_string().as_bytes(), 0o600)
}

/// Why the last one that Loft sent did not come up, until Loft has been told.
pub fn noted(place: &Place) -> Option<String> {
    let words = std::fs::read_to_string(place.not_updated()).ok()?;
    // Loft reads no first word that is long.
    Some(words.chars().take(500).collect())
}

pub fn told(place: &Place) -> Result<()> {
    let file = place.not_updated();
    gone(std::fs::remove_file(&file)).map_err(|error| Problem::at(&file, error))
}

/// Whether Loft can have another program take the place of this one: whoever has started it by hand does that by hand.
pub fn from_afar(place: &Place) -> bool {
    place.loft.is_this() && link::command::is_service(place)
}

/// Takes a program that Loft has sent, if it is signed with a key of Loft and newer than this one. Another process of this
/// program puts it in place, as this one ends by that. If it does not, why not.
pub async fn take_signed(place: &Place, bytes: &[u8], sha256: &str, signature: &str) -> Result<()> {
    let sent = Sent {
        bytes,
        sha256,
        signature,
    };
    sent.take(VERSION, &place.loft.next()).await?;
    let mut putting = Command::new(place.loft.bin());
    putting
        .args(["update", "--put"])
        .env("LOFT_HOME", place.loft.root())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    putting.process_group(0);
    if putting.spawn()?.wait().await?.success() {
        return Ok(());
    }
    // Loft hears it from here, as this one runs still.
    let why = noted(place).unwrap_or_else(|| "Couldn't replace the program with the new version".into());
    told(place)?;
    Err(Problem::said(why))
}
