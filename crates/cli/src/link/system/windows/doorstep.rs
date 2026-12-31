//! Where the door waits to be spoken to. What is in the sandbox can make no pipe that one may trust, so they are made out
//! here, and the door calls: it always has some calls open, on which nobody has said anything yet.

use std::io::{self, ErrorKind};
use std::mem::replace;
use std::sync::OnceLock;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use loft_sandbox::{is_held, pipe, who};
use tokio::net::windows::named_pipe::NamedPipeServer;
use tokio::sync::{Mutex, mpsc};
use tokio::time::{sleep, timeout};

use super::{Stream, name_of};
use crate::link::place::Place;

static WAITING: OnceLock<Mutex<mpsc::Receiver<NamedPipeServer>>> = OnceLock::new();

/// More than the door has open.
const MOST: usize = 16;

/// For the one place that a process has.
fn waiting(place: &Place) -> Result<&'static Mutex<mpsc::Receiver<NamedPipeServer>>> {
    if let Some(waiting) = WAITING.get() {
        return Ok(waiting);
    }
    let (name, who) = (name_of(&place.door()), who()?);
    let mut next = pipe(&name, true, Some(&who)).map_err(|error| Problem::said(format!("The door: {error}")))?;
    let (tell, told) = mpsc::channel(MOST);
    tokio::spawn(async move {
        loop {
            let has_come = next.connect().await.is_ok();
            let another = loop {
                match pipe(&name, false, Some(&who)) {
                    Ok(another) => break another,
                    // Such as too many of something, which passes.
                    Err(_) => sleep(Duration::from_millis(100)).await,
                }
            };
            let one = replace(&mut next, another);
            if has_come && tell.send(one).await.is_err() {
                return;
            }
        }
    });
    Ok(WAITING.get_or_init(|| Mutex::new(told)))
}

/// Forgets those of a door that has ended.
pub fn clear(place: &Place) -> Result<()> {
    if let Ok(mut waiting) = waiting(place)?.try_lock() {
        while waiting.try_recv().is_ok() {}
    }
    Ok(())
}

/// A call of the door, for as long as there is a sandbox.
pub async fn to_door(place: &Place) -> io::Result<Stream> {
    loop {
        if !is_held(&place.mark()) {
            return Err(ErrorKind::NotFound.into());
        }
        let waiting = waiting(place).map_err(|error| io::Error::other(error.to_string()))?;
        // It may end meanwhile.
        let next = async { waiting.lock().await.recv().await };
        if let Ok(Some(one)) = timeout(Duration::from_millis(100), next).await {
            return Ok(Box::new(one));
        }
    }
}
