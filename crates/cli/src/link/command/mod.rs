//! What a person types behind `loft link`, and what the service is started with.

mod args;
mod connect;
mod service;
mod status;

use std::io::{self, IsTerminal};
use std::path::{Path, PathBuf};

use loft_resident::problem::{Problem, Result};

use crate::address::{is_open, server_of};
use crate::command::{print, print_done, run_to_end, say_to_program};
use crate::link::config::{Access, Change, Config, chosen};
use crate::link::control::{Answer, Ask};
use crate::link::place::Place;
use crate::link::system;
use crate::link::words::PROTOCOL;
use crate::look::Look;

pub use args::What;
pub use service::{is_service, start_anew};
pub use status::standing;

use args::{Allow, Chosen, Deny, Give, Reach, Remove, SetRules, Status, TakeBack, Way};

use connect::{OPEN_WAY, begin, connect_for_program, follow_until_connected};
use service::{asked, reach, run, service_of};
use status::{shown_now, status};

pub fn done_as_asked(what: What) -> Result<()> {
    match what {
        What::Door { about } => return system::door(&about),
        #[cfg(unix)]
        What::Traceless { at, line } => std::process::exit(system::ask_traceless(&at, line)?),
        #[cfg(target_os = "macos")]
        What::Within { line } => std::process::exit(system::within(&line)?),
        What::Way(Way { address, .. }) => {
            return say_to_program(&if is_open(&server_of(&address)?) {
                Answer::Open { words: OPEN_WAY.into() }
            } else {
                Answer::Done
            });
        }
        _ => {}
    }
    system::refuse_root()?;
    let place = Place::find()?;
    if let What::Chosen(Chosen { path, .. }) = &what {
        let home = std::env::home_dir().unwrap_or_default();
        let folders = chosen(&absolute(path)?, &home, place.loft.root());
        return say_to_program(&folders.map(|folders| Answer::Chosen { folders })?);
    }
    let doing = async {
        match what {
            What::Connect(asks) if asks.json => connect_for_program(&place, asks).await,
            What::Connect(asks) => {
                let path = std::env::var("PATH").unwrap_or_default();
                if begin(&place, asks, path).await? {
                    return follow_until_connected(&place).await;
                }
                print(&Look::of_output().leading("Now start Loft Link with: loft link run"))
            }
            What::Status(Status { json: true }) if Config::read(&place.config())?.is_none() => {
                say_to_program(&Answer::None { protocol: PROTOCOL })
            }
            What::Status(Status { json: true }) => say_to_program(&Answer::State(Box::new(shown_now(&place).await?.0))),
            What::Status(_) => print(&status(&place).await?),
            What::Allow(Allow { what, read, may }) => change(&place, allowed(what, read)?, may.end).await,
            What::Deny(Deny { what, may }) => change(&place, denied(what)?, may.end).await,
            What::Network(Reach { network, may }) => change(&place, Change::Network { network }, may.end).await,
            What::Rules(SetRules { rules, may, .. }) => {
                let ask = Ask::Change {
                    change: Change::Rules { rules },
                    may_end: may.end,
                };
                say_to_program(&asked(&place, ask).await?)
            }
            What::Give(Give { path, .. }) => {
                let path = absolute(&path)?;
                say_to_program(&asked(&place, Ask::Give { path }).await?)
            }
            What::TakeBack(TakeBack { path, may, .. }) => {
                let ask = Ask::Change {
                    change: Change::NoTicket { path: absolute(&path)? },
                    may_end: may.end,
                };
                say_to_program(&asked(&place, ask).await?)
            }
            What::Pause => done(&place, Ask::Pause, "Paused. Running commands continue").await,
            What::Resume => done(&place, Ask::Resume, "Agents can work here again").await,
            What::Stop => done(&place, Ask::Stop, "All commands are stopped, and Loft Link is paused").await,
            What::Remove(Remove { json }) => {
                take_away(&place).await?;
                if json {
                    say_to_program(&Answer::Done)
                } else {
                    print_done("Loft Link is removed. Your folders haven't changed")
                }
            }
            What::Run { service } => run(place, service).await,
            What::Door { .. } | What::Way(_) | What::Chosen(_) => Ok(()),
            #[cfg(unix)]
            What::Traceless { .. } => Ok(()),
            #[cfg(target_os = "macos")]
            What::Within { .. } => Ok(()),
        }
    };
    run_to_end(doing)
}

fn allowed(what: String, is_read: bool) -> Result<Change> {
    match folder_in(&what) {
        Some(path) => Ok(Change::Folder {
            path: absolute(&path)?,
            access: if is_read { Access::Read } else { Access::Write },
        }),
        None if is_read => Err(Problem::said(format!("The folder {what} doesn't exist"))),
        None => Ok(Change::Site { site: what }),
    }
}

fn denied(what: String) -> Result<Change> {
    Ok(match folder_in(&what) {
        Some(path) => Change::NoFolder { path: absolute(&path)? },
        None => Change::NoSite { site: what },
    })
}

async fn done(place: &Place, ask: Ask, words: &str) -> Result<()> {
    asked(place, ask).await?;
    print_done(words)
}

async fn change(place: &Place, change: Change, may_end: bool) -> Result<()> {
    let ask = |may_end| Ask::Change {
        change: change.clone(),
        may_end,
    };
    if let Answer::WouldEnd { commands } = asked(place, ask(may_end)).await? {
        let what = if commands == 1 {
            "a running command".into()
        } else {
            format!("{commands} running commands")
        };
        if !io::stdin().is_terminal() {
            return Err(Problem::said(format!("This stops {what}. To do it anyway, add --yes")));
        }
        eprint!("This stops {what}. Continue? [y/N] ");
        let mut line = String::new();
        io::stdin().read_line(&mut line)?;
        if !["y", "yes"].contains(&line.trim().to_lowercase().as_str()) {
            return Err(Problem::said("Nothing was changed"));
        }
        asked(place, ask(true)).await?;
    }
    print(&status(place).await?)
}

async fn take_away(place: &Place) -> Result<()> {
    let is_running = reach(place).await?.is_some();
    // Before the folder that it is known by is gone.
    let is_service = service_of(place).is_there()?;
    if Config::is_unreadable(&place.config())? {
        if is_service {
            service_of(place).remove()?;
        }
        return place.remove();
    }
    asked(place, Ask::Remove).await?;
    if is_service && !is_running {
        service_of(place).remove()?;
    }
    // Others of this computer may be of other folders.
    if place.suffix().is_empty() {
        system::take_down()?;
    }
    Ok(())
}

/// Both folders and sites are allowed with one word, and `github.com` could be the name of either.
fn folder_in(text: &str) -> Option<PathBuf> {
    let is_path =
        text.starts_with(['.', '/', '~']) || text.contains('\\') || (!text.contains("://") && text.contains('/'));
    if text == "~" {
        return std::env::home_dir();
    }
    let path = match text.strip_prefix("~/") {
        // The shell has done it, unless the word was in quotes.
        Some(rest) => std::env::home_dir()?.join(rest),
        None => PathBuf::from(text),
    };
    (is_path || (!text.contains('.') && path.is_dir())).then_some(path)
}

/// A folder that is gone can still be taken from the list.
fn absolute(path: &Path) -> Result<PathBuf> {
    Ok(std::path::absolute(path)?)
}
