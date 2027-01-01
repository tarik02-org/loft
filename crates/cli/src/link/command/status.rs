use std::sync::Arc;

use loft_resident::problem::{Problem, Result};

use crate::link::config::{Access, Config, Network};
use crate::link::control::{Answer, Ask, Shown};
use crate::link::keeper::{Keeper, Link};
use crate::link::place::Place;
use crate::link::words::PROTOCOL;
use crate::look::{Look, Standing};
use crate::program::Program;

use super::service::{heard, kept, reach, say};

/// For who asks about all of the program: as it is told to programs, and to a person.
pub async fn standing(program: Program, look: Look) -> Result<(Answer, String)> {
    let place = Place::of(program);
    if Config::read(&place.config())?.is_none() {
        let words = look.leading(
            "Agents can't work on this computer yet. Connect it with: loft link connect <address of your Loft>",
        );
        return Ok((Answer::None { protocol: PROTOCOL }, look.dotted(Standing::None, &words)));
    }
    let (shown, runs) = shown_now(&place).await?;
    let words = told(&shown, runs, look);
    Ok((Answer::State(Box::new(shown)), words))
}

pub(super) async fn status(place: &Place) -> Result<String> {
    let (shown, runs) = shown_now(place).await?;
    Ok(told(&shown, runs, Look::of_output()))
}

/// How it is, and whether it runs.
pub(super) async fn shown_now(place: &Place) -> Result<(Shown, bool)> {
    let now = match reach(place).await? {
        Some(one) => match heard(&mut say(one, &Ask::Follow).await?).await? {
            Answer::State(shown) => (*shown, true),
            _ => return Err(Problem::said("Loft Link didn't return its status")),
        },
        None => {
            let keeper: Arc<Keeper> = Keeper::new(place.clone(), kept(place)?)?;
            let state = keeper.state.borrow().clone();
            (crate::link::control::shown(&keeper, &state), false)
        }
    };
    Ok(now)
}

fn how(shown: &Shown, runs: bool) -> Standing {
    match &shown.link {
        _ if !runs => Standing::Unsure,
        Link::Denied => Standing::Wrong,
        _ if shown.trouble.is_some() => Standing::Wrong,
        Link::Connected if !shown.paused => Standing::Good,
        _ => Standing::Unsure,
    }
}

fn told(shown: &Shown, runs: bool, look: Look) -> String {
    let (name, server) = (look.strong(&shown.name), &shown.server);
    let state = match &shown.link {
        _ if !runs => format!("Loft Link isn't running. “{name}” belongs to {server}"),
        Link::Connected => format!("“{name}” is connected to {server}"),
        Link::Away { trouble: Some(trouble) } => format!("Not connected: {trouble}"),
        Link::Away { trouble: None } => format!("Connecting to {server}"),
        Link::Pairing { code } => format!("Waiting to be allowed in Loft, with the code {}", look.strong(code)),
        Link::Denied => format!("This computer was declined at {server}"),
    };
    let mut first = vec![look.dotted(how(shown, runs), &state)];
    if shown.paused {
        first.push(look.unsure("Paused: agents can't start anything here"));
    }
    first.extend(shown.trouble.clone());
    let mut folders = Vec::new();
    if shown.rules.folders.is_empty() {
        folders.push("No folders".into());
    }
    for (access, name) in [
        (Access::Write, "Read and write"),
        (Access::Read, "Read only"),
        (Access::None, "No access"),
    ] {
        let these = shown.rules.folders.iter().filter(|one| one.access == access);
        for (nth, folder) in these.enumerate() {
            if nth == 0 {
                folders.push(look.heading(name));
            }
            let gone = if folder.path.exists() {
                String::new()
            } else {
                look.unsure(", missing")
            };
            folders.push(format!("  {}{gone}", folder.path.display()));
        }
    }
    let mut groups = vec![first, folders];
    if !shown.tickets.is_empty() {
        let heading = look.heading("Shared in threads");
        let mut dropped = vec![format!("{heading}{}", look.quiet(", read only"))];
        dropped.extend(shown.tickets.iter().map(|one| format!("  {}", one.path.display())));
        groups.push(dropped);
    }
    let network = look.heading("Network");
    groups.push(match shown.rules.network {
        Network::Off => vec![format!("{network}: off")],
        Network::On => vec![format!(
            "{network}: everything except this computer and its own network"
        )],
        Network::List => {
            let sites = shown.rules.sites.iter().map(|site| format!("  {site}"));
            std::iter::once(format!("{network}: only these sites"))
                .chain(sites)
                .collect()
        }
    });
    if !shown.running.is_empty() {
        let running = shown
            .running
            .iter()
            .map(|one| format!("  {}  {}", one.command, look.quiet(&format!("— {}", one.thread))));
        groups.push(std::iter::once(look.heading("Running now")).chain(running).collect());
    }
    look.grouped(&groups)
}
