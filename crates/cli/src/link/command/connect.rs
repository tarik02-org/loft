use std::process::Stdio;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use tokio::io::{BufReader, Lines};
use tokio::time::{sleep, timeout};

use crate::address::{is_open, server_of};
use crate::command::{print, print_done, say_to_program};
use crate::link::config::{Change, Config, Rules};
use crate::link::control::{Answer, Ask};
use crate::link::keeper::{Link, found};
use crate::link::place::Place;
use crate::link::system::{self, Stream};
use crate::look::Look;

use super::args::Connect;
use super::service::{STARTS, asked, end_on_windows, heard, reach, say, service_of};

pub(super) const OPEN_WAY: &str = "Without HTTPS, anyone on the network path could run commands on this computer";

/// Answers with a line for each state, until Loft has said yes or no.
pub(super) async fn connect_for_program(place: &Place, asks: Connect) -> Result<()> {
    begin(place, asks, path_of_shell().await).await?;
    let mut lines = follow(place).await?;
    loop {
        let answer = heard(&mut lines).await?;
        say_to_program(&answer)?;
        if let Answer::State(now) = answer
            && matches!(now.link, Link::Connected | Link::Denied)
        {
            return Ok(());
        }
    }
}

/// Where the person's own shell looks for programs. An app that was not started from one does not know it.
async fn path_of_shell() -> String {
    let own = std::env::var("PATH").unwrap_or_default();
    let Some(shell) = std::env::var_os("SHELL") else {
        return own;
    };
    // What it says of itself as it starts stands around it.
    let mut asking = tokio::process::Command::new(shell);
    asking
        .args(["-ilc", "printf '\\n<PATH>%s</PATH>\\n' \"$PATH\""])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        // Also one that never ends, or that leaves something behind which holds its output.
        .kill_on_drop(true);
    let Ok(Ok(done)) = timeout(Duration::from_secs(5), asking.output()).await else {
        return own;
    };
    let said = String::from_utf8_lossy(&done.stdout);
    let path = said
        .rsplit_once("<PATH>")
        .and_then(|(_, rest)| rest.split_once("</PATH>"))
        .map(|(path, _)| path.to_owned());
    path.filter(|path| !path.is_empty()).unwrap_or(own)
}

/// Has this computer belong to a Loft, and the service run. Says whether that is so: nothing runs if nobody wants a
/// service.
pub(super) async fn begin(place: &Place, asks: Connect, path: String) -> Result<bool> {
    let Connect {
        address,
        name,
        no_service,
        invitation,
        pin,
        without_https,
        rules,
        may,
        ..
    } = asks;
    let server = server_of(&address)?;
    // Whoever connects it anew says all of it again. Loft still knows it by its key.
    let known = if Config::is_unreadable(&place.config())? {
        None
    } else {
        Config::read(&place.config())?
    };
    let is_pinned = pin.is_some()
        || known
            .as_ref()
            .is_some_and(|known| known.server == server && known.pin.is_some());
    if is_open(&server) && !is_pinned && !without_https {
        return Err(Problem::said(format!(
            "{OPEN_WAY}. To connect anyway, add --without-https"
        )));
    }
    system::prepare()?;
    let change = |rules: Rules| Change::Rules { rules };
    let ask = Ask::Connect {
        server: server.clone(),
        name: name.clone(),
        invitation: invitation.clone(),
        pin: pin.clone(),
        path: path.clone(),
    };
    let is_running = reach(place).await?.is_some();
    if is_running || known.is_some() {
        asked(place, ask).await?;
        if let Some(rules) = rules {
            let ask = Ask::Change {
                change: change(rules),
                may_end: may.end,
            };
            if let Answer::WouldEnd { commands } = asked(place, ask).await? {
                return Err(Problem::said(format!(
                    "These rules stop running commands ({commands}). To do it anyway, add --yes"
                )));
            }
        }
    } else {
        place.make()?;
        let none = Rules::default();
        let rules = match rules {
            Some(rules) => none.with(&found(&change(rules), |_| false, place.loft.root())?)?,
            None => none,
        };
        let name = name.unwrap_or_else(system::name);
        let config = Config {
            server,
            pin,
            invitation,
            paired: None,
            name,
            rules,
            tickets: Vec::new(),
            paused: None,
            path,
        };
        config.write(&place.config())?;
    }
    if no_service {
        return Ok(is_running);
    }
    // Also where somebody has started it by hand: people are told to call it by its place there.
    let is_new = place.loft.bring()?;
    if is_running && !service_of(place).is_there()? {
        return Ok(true);
    }
    if is_new || !service_of(place).is_there()? || !is_running {
        end_on_windows(place).await?;
        service_of(place).install()?;
    }
    Ok(true)
}

async fn follow(place: &Place) -> Result<Lines<BufReader<Stream>>> {
    let starts = async {
        loop {
            if let Some(one) = reach(place).await? {
                return say(one, &Ask::Follow).await;
            }
            sleep(Duration::from_millis(100)).await;
        }
    };
    timeout(STARTS, starts)
        .await
        .map_err(|_| Problem::said("Loft Link doesn't start"))?
}

pub(super) async fn follow_until_connected(place: &Place) -> Result<()> {
    let look = Look::of_output();
    let mut lines = follow(place).await?;
    let mut last = None;
    loop {
        let Answer::State(now) = heard(&mut lines).await? else {
            continue;
        };
        if last.as_ref() == Some(&now.link) {
            continue;
        }
        match &now.link {
            Link::Away { trouble: None } => {}
            Link::Away { trouble: Some(trouble) } => eprintln!("{trouble}. Trying again"),
            Link::Pairing { code } => {
                print(&format!(
                    "In Loft, open Environments and connect “{}” if it shows this code:\n\n  {}\n",
                    look.strong(&now.name),
                    look.strong(code)
                ))?;
            }
            Link::Connected if now.rules.folders.is_empty() => {
                let program = place.loft.named();
                let connected = format!("Connected to {} as “{}”", now.server, look.strong(&now.name));
                let allow = look.command(&format!("{program} link allow <folder>"));
                return print_done(&format!(
                    "{connected}\n\nAgents can't see any folders yet. Allow one with:\n\n  {allow}\n"
                ));
            }
            Link::Connected => {
                return print_done(&format!("Connected to {} as “{}”", now.server, look.strong(&now.name)));
            }
            Link::Denied => return Err(Problem::said("This computer was declined in Loft")),
        }
        last = Some(now.link);
    }
}
