//! What a person types behind `loft link`, and what the service is started with.

use std::fs::File;
use std::io::{self, ErrorKind, IsTerminal};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use clap::{Args, Subcommand, ValueHint};
use loft_resident::problem::{Problem, Result};
use loft_resident::service::Service;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::time::{Instant, sleep, timeout};

use crate::address::{is_open, server_of};
use crate::command::{print, print_done, run_to_end, say_to_program};
use crate::link::config::{Access, Change, Config, Network, Rules, chosen};
use crate::link::control::{Answer, Ask, Shown, answer, control};
use crate::link::keeper::{Keeper, Link, found};
use crate::link::place::Place;
use crate::link::proxy::proxy;
use crate::link::relay::relay;
use crate::link::system::{self, Stream};
use crate::link::words::PROTOCOL;
use crate::look::{Look, Standing};
use crate::program::Program;

#[derive(Subcommand)]
pub enum What {
    /// Connect this computer to your Loft
    Connect(Connect),
    /// Show what agents may do here, and what is running
    Status(Status),
    /// Allow agents to work in a folder, or to reach a site
    Allow(Allow),
    /// Stop allowing a folder, a file or a site
    Deny(Deny),
    /// Choose what agents can reach: no sites, only allowed ones, or all
    Network(Reach),
    /// Stop agents from starting anything here. Running commands continue
    Pause,
    /// Let agents work here again
    Resume,
    /// Stop all running commands, and pause
    Stop,
    /// Disconnect this computer and stop all running commands. Your folders stay
    Remove(Remove),
    /// Run Loft Link in this terminal instead of as a service
    Run {
        /// It is the service, and nobody sees what it says
        #[arg(long, hide = true)]
        service: bool,
    },
    /// Set all rules at once, for programs
    #[command(hide = true)]
    Rules(SetRules),
    /// Have agents read a file or a folder that somebody dropped into a conversation, for programs
    #[command(hide = true)]
    Give(Give),
    /// Take that away again, for programs
    #[command(hide = true)]
    TakeBack(TakeBack),
    /// Say what rules a folder begins with as somebody chooses it, for programs
    #[command(hide = true)]
    Chosen(Chosen),
    /// Say whether others could be on the way to a Loft, for programs
    #[command(hide = true)]
    Way(Way),
    /// What stands at the entrance of the sandbox
    #[command(hide = true)]
    Door { about: String },
    /// Has a command run that is to leave nothing
    #[cfg(unix)]
    #[command(hide = true)]
    Traceless {
        at: PathBuf,
        #[arg(last = true, required = true)]
        line: Vec<String>,
    },
    /// Runs it, as the first in its sandbox
    #[cfg(target_os = "macos")]
    #[command(hide = true)]
    Within {
        #[arg(last = true, required = true)]
        line: Vec<String>,
    },
}

#[derive(Args)]
pub struct Connect {
    /// The address of your Loft server, such as loft.example.com
    #[arg(value_hint = ValueHint::Url)]
    address: String,
    /// The name of this computer in Loft. Default: its own name
    #[arg(long)]
    name: Option<String>,
    /// Don't install the service. Start Loft Link yourself with: loft link run
    #[arg(long, conflicts_with = "json")]
    no_service: bool,
    /// The code from the command that Loft shows, which identifies this computer
    #[arg(long, value_name = "WORD")]
    invitation: Option<String>,
    /// The key hash of a server without a certificate, from the command that Loft shows. Only that server is trusted
    #[arg(long, value_name = "HASH")]
    pin: Option<String>,
    /// Connect even though anyone on the network path could run commands on this computer
    #[arg(long)]
    without_https: bool,
    /// All rules at once, in the format of status --json
    #[arg(long, value_name = "JSON", value_parser = rules_in)]
    rules: Option<Rules>,
    #[command(flatten)]
    may: MayEnd,
    /// Print lines of JSON, for programs
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
pub struct Status {
    /// Print a line of JSON, for programs
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
pub struct Allow {
    /// A folder, or a site such as github.com or *.npmjs.org
    #[arg(value_name = "FOLDER|SITE", value_hint = ValueHint::DirPath)]
    what: String,
    /// Allow reading only
    #[arg(long)]
    read: bool,
    #[command(flatten)]
    may: MayEnd,
}

#[derive(Args)]
pub struct Deny {
    /// A folder, a file or a site
    #[arg(value_name = "PATH|SITE", value_hint = ValueHint::AnyPath)]
    what: String,
    #[command(flatten)]
    may: MayEnd,
}

#[derive(Args)]
pub struct Reach {
    #[arg(value_name = "off|list|on")]
    network: Network,
    #[command(flatten)]
    may: MayEnd,
}

#[derive(Args)]
pub struct Remove {
    /// Print a line of JSON, for programs
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
pub struct SetRules {
    /// All rules, as status --json shows them
    #[arg(long, value_name = "JSON", value_parser = rules_in)]
    rules: Rules,
    #[command(flatten)]
    may: MayEnd,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    json: bool,
}

#[derive(Args)]
pub struct Give {
    path: PathBuf,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    json: bool,
}

#[derive(Args)]
pub struct TakeBack {
    path: PathBuf,
    #[command(flatten)]
    may: MayEnd,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    json: bool,
}

#[derive(Args)]
pub struct Chosen {
    path: PathBuf,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    json: bool,
}

#[derive(Args)]
pub struct Way {
    address: String,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    json: bool,
}

#[derive(Args)]
pub struct MayEnd {
    /// Stop running commands that this affects, without asking
    #[arg(long = "yes")]
    end: bool,
}

fn rules_in(text: &str) -> serde_json::Result<Rules> {
    serde_json::from_str(text)
}

const STARTS: Duration = Duration::from_secs(20);

const OPEN_WAY: &str = "Without HTTPS, anyone on the network path could run commands on this computer";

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

async fn run(place: Place, is_service: bool) -> Result<()> {
    // Before the folder is made for the lock.
    kept(&place)?;
    let until = Instant::now() + STARTS;
    let _lock = loop {
        if let Some(lock) = lock(&place)? {
            break lock;
        }
        // A command has it too, for as long as it changes something while nobody runs.
        if reach(&place).await?.is_some() || Instant::now() > until {
            return Err(Problem::said("Loft Link is already running"));
        }
        sleep(Duration::from_millis(20)).await;
    };
    if is_service {
        // Not before it is the only one, or it would clear what that has said.
        system::keep_log(&place)?;
    }
    let config = kept(&place)?;
    let keeper = Keeper::new(place, config)?;
    let mut calls = tokio::spawn(relay(keeper.clone()));
    let mut state = keeper.state.subscribe();
    tokio::select! {
        ended = control(keeper.clone()) => ended?,
        ended = proxy(keeper.clone()) => ended?,
        ended = system::serve_traceless(keeper.clone()) => ended?,
        // What runs in the sandbox goes on, and the next one finds it.
        ended = system::asked_to_end() => return Ok(ended?),
        () = keeper.end.notified() => {
            // Who asked for it is to hear of it.
            sleep(Duration::from_millis(100)).await;
            return Ok(());
        }
        _ = state.wait_for(|state| state.is_removed) => {}
    }
    // Loft and who asked for it are to hear of it.
    let _ = timeout(Duration::from_secs(3), &mut calls).await;
    sleep(Duration::from_millis(100)).await;
    if service_of(&keeper.place).is_there()? {
        service_of(&keeper.place).remove()
    } else {
        Ok(())
    }
}

/// Another folder is another Loft Link, and its service must not take the place of the first.
fn service_of(place: &Place) -> Service {
    let name = if cfg!(target_os = "macos") {
        "loft.link"
    } else {
        "loft-link"
    };
    Service {
        title: "Loft Link",
        name: format!("{name}{}", place.suffix()),
        program: place.loft.bin(),
        args: &["link", "run", "--service"],
        environment: vec![("LOFT_HOME".into(), place.loft.root().display().to_string())],
        gives_way: false,
        log: place.log(),
    }
}

fn kept(place: &Place) -> Result<Config> {
    let none =
        || Problem::said("This computer isn't connected. Connect it with: loft link connect <address of your Loft>");
    Config::read(&place.config())?.ok_or_else(none)
}

/// The keeper that runs, or none.
async fn reach(place: &Place) -> Result<Option<Stream>> {
    match system::connect(&place.control()).await {
        Ok(one) => Ok(Some(one)),
        Err(error) if [ErrorKind::NotFound, ErrorKind::ConnectionRefused].contains(&error.kind()) => Ok(None),
        Err(error) => Err(Problem::at(&place.control(), error)),
    }
}

async fn say(one: Stream, ask: &Ask) -> Result<Lines<BufReader<Stream>>> {
    let mut one = one;
    let mut line = serde_json::to_vec(ask)?;
    line.push(b'\n');
    one.write_all(&line).await?;
    Ok(BufReader::new(one).lines())
}

async fn heard(lines: &mut Lines<BufReader<Stream>>) -> Result<Answer> {
    let line = lines
        .next_line()
        .await?
        .ok_or_else(|| Problem::said("Loft Link has stopped"))?;
    match serde_json::from_str(&line)? {
        Answer::Problem { words } => Err(Problem::said(words)),
        answer => Ok(answer),
    }
}

/// Without a keeper that runs, the same is done here: what is kept on the disk is all that there is. The lock is held
/// for that long, or one that is just starting would have read what was there before, and go by it.
async fn asked(place: &Place, ask: Ask) -> Result<Answer> {
    let until = Instant::now() + STARTS;
    while Instant::now() < until {
        if let Some(one) = reach(place).await? {
            return heard(&mut say(one, &ask).await?).await;
        }
        // Before the folder is made for the lock.
        kept(place)?;
        if let Some(_lock) = lock(place)? {
            return answer(ask, &*Keeper::new(place.clone(), kept(place)?)?).await;
        }
        sleep(Duration::from_millis(20)).await;
    }
    Err(Problem::said("Loft Link is running but isn't responding"))
}

/// Only one at a time goes by what is on the disk. Nothing if another one does.
fn lock(place: &Place) -> Result<Option<File>> {
    place.make()?;
    let path = place.lock();
    let lock = File::create(&path).map_err(|error| Problem::at(&path, error))?;
    Ok(lock.try_lock().is_ok().then_some(lock))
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

/// Answers with a line for each state, until Loft has said yes or no.
async fn connect_for_program(place: &Place, asks: Connect) -> Result<()> {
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

pub fn is_service(place: &Place) -> bool {
    service_of(place).is_there().unwrap_or(false)
}

/// Has the service run by the program that is in its place now, which has this version. What runs in the sandbox goes on.
/// Answers with what is left to say.
pub async fn start_anew(place: &Place, version: &str) -> Result<&'static str> {
    if !service_of(place).is_there()? {
        return Ok(if reach(place).await?.is_some() {
            ". Loft Link was started by hand. Stop it, then start it again with: loft link run"
        } else {
            ""
        });
    }
    end_on_windows(place).await?;
    service_of(place).install()?;
    let is_up = async {
        loop {
            // The one before may still be there for a moment.
            if let Some(one) = reach(place).await.ok().flatten()
                && let Ok(mut lines) = say(one, &Ask::Follow).await
                && let Ok(Answer::State(now)) = heard(&mut lines).await
                && now.version == version
            {
                return;
            }
            sleep(Duration::from_millis(100)).await;
        }
    };
    timeout(STARTS, is_up)
        .await
        .map(|()| "")
        .map_err(|_| Problem::said("Loft Link doesn't start with this version"))
}

/// Windows ends a task alone, and not the program that it has started.
async fn end_on_windows(place: &Place) -> Result<()> {
    if cfg!(windows) && reach(place).await?.is_some() {
        asked(place, Ask::End).await?;
        while reach(place).await?.is_some() {
            sleep(Duration::from_millis(20)).await;
        }
    }
    Ok(())
}

/// Has this computer belong to a Loft, and the service run. Says whether that is so: nothing runs if nobody wants a
/// service.
async fn begin(place: &Place, asks: Connect, path: String) -> Result<bool> {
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

async fn follow_until_connected(place: &Place) -> Result<()> {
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

async fn status(place: &Place) -> Result<String> {
    let (shown, runs) = shown_now(place).await?;
    Ok(told(&shown, runs, Look::of_output()))
}

/// How it is, and whether it runs.
async fn shown_now(place: &Place) -> Result<(Shown, bool)> {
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
