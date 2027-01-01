use std::fs::File;
use std::io::ErrorKind;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use loft_resident::service::Service;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::time::{Instant, sleep, timeout};

use crate::link::config::Config;
use crate::link::control::{Answer, Ask, answer, control};
use crate::link::keeper::Keeper;
use crate::link::place::Place;
use crate::link::proxy::proxy;
use crate::link::relay::relay;
use crate::link::system::{self, Stream};

pub(super) const STARTS: Duration = Duration::from_secs(20);

pub(super) async fn run(place: Place, is_service: bool) -> Result<()> {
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
pub(super) fn service_of(place: &Place) -> Service {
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

pub(super) fn kept(place: &Place) -> Result<Config> {
    let none =
        || Problem::said("This computer isn't connected. Connect it with: loft link connect <address of your Loft>");
    Config::read(&place.config())?.ok_or_else(none)
}

/// The keeper that runs, or none.
pub(super) async fn reach(place: &Place) -> Result<Option<Stream>> {
    match system::connect(&place.control()).await {
        Ok(one) => Ok(Some(one)),
        Err(error) if [ErrorKind::NotFound, ErrorKind::ConnectionRefused].contains(&error.kind()) => Ok(None),
        Err(error) => Err(Problem::at(&place.control(), error)),
    }
}

pub(super) async fn say(one: Stream, ask: &Ask) -> Result<Lines<BufReader<Stream>>> {
    let mut one = one;
    let mut line = serde_json::to_vec(ask)?;
    line.push(b'\n');
    one.write_all(&line).await?;
    Ok(BufReader::new(one).lines())
}

pub(super) async fn heard(lines: &mut Lines<BufReader<Stream>>) -> Result<Answer> {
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
pub(super) async fn asked(place: &Place, ask: Ask) -> Result<Answer> {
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
pub(super) async fn end_on_windows(place: &Place) -> Result<()> {
    if cfg!(windows) && reach(place).await?.is_some() {
        asked(place, Ask::End).await?;
        while reach(place).await?.is_some() {
            sleep(Duration::from_millis(20)).await;
        }
    }
    Ok(())
}
