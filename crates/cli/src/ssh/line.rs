//! The connection to an environment, through Loft. `ssh` starts it, and speaks with the server there over its stdin and
//! stdout: so whatever is for a person goes to stderr.

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use loft_resident::call::{Socket, call_as};
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::time::{Instant, interval, sleep};
use tokio_tungstenite::tungstenite::{Bytes, Message};

use crate::login;
use crate::program::Program;

/// What Loft says beside the bytes.
#[derive(Deserialize)]
#[serde(tag = "_tag")]
enum Word {
    /// Of what goes on until the server there answers, or of what it cannot do.
    Said { words: String },
    /// Nothing comes after it.
    Refused { words: String },
}

/// Proxies hang up where nothing is said for a while, as when a machine takes long to wake.
const BEAT: Duration = Duration::from_secs(15);
/// Loft answers each beat.
const SILENCE: Duration = Duration::from_secs(50);

/// While Loft is updated it is away for some seconds. An editor whose connection broke by that tries once, and gives up.
const COMES_BACK: Duration = Duration::from_secs(12);
const LOOKS: Duration = Duration::from_millis(500);

async fn connected(program: &Program, name: &str) -> Result<(Loft, Socket)> {
    let (loft, token) = login::command::token(program).await?;
    let path = format!("/api/cli/ssh/{}", encoded(name));
    let (socket, _) = call_as(&loft, &path, Some(&token)).await?;
    Ok((loft, socket))
}

/// Whether it did not work as Loft was away, and Loft is there now.
async fn is_back(program: &Program) -> Result<bool> {
    let Some(server) = login::command::server(program)? else {
        return Ok(false);
    };
    let until = Instant::now() + COMES_BACK;
    let mut was_away = false;
    while !server.answers().await {
        if Instant::now() > until {
            return Ok(false);
        }
        was_away = true;
        sleep(LOOKS).await;
    }
    Ok(was_away)
}

pub async fn lead(program: &Program, name: &str) -> Result<()> {
    let (loft, socket) = match connected(program, name).await {
        Err(problem) if !is_back(program).await? => return Err(problem),
        Err(_) => connected(program, name).await?,
        Ok(connected) => connected,
    };
    let (mut to, mut from) = socket.split();
    let (mut typed, mut shown) = (tokio::io::stdin(), tokio::io::stdout());
    let mut some = vec![0; 32 * 1024];
    let mut is_open = true;
    let mut beats = interval(BEAT);
    let mut heard = Instant::now();
    let lost = |error: tokio_tungstenite::tungstenite::Error| Problem::said(format!("{}: {error}", loft.address));
    loop {
        tokio::select! {
            read = typed.read(&mut some), if is_open => match read? {
                // `ssh` has ended.
                0 => is_open = false,
                read => to.send(Message::Binary(Bytes::copy_from_slice(&some[..read]))).await.map_err(lost)?,
            },
            word = from.next() => {
                heard = Instant::now();
                match word.transpose().map_err(lost)? {
                    Some(Message::Binary(bytes)) => {
                        shown.write_all(&bytes).await?;
                        shown.flush().await?;
                    }
                    Some(Message::Text(text)) => match serde_json::from_str(&text)? {
                        Word::Said { words } => eprintln!("{words}"),
                        Word::Refused { words } => return Err(Problem::said(words)),
                    },
                    Some(Message::Close(_)) | None => return Ok(()),
                    Some(_) => {}
                }
            },
            _ = beats.tick() => {
                if heard.elapsed() > SILENCE {
                    return Err(Problem::said(format!("{} is no longer responding", loft.address)));
                }
                to.send(Message::Ping(Bytes::new())).await.map_err(lost)?;
            },
        }
        if !is_open {
            let _ = to.close().await;
            return Ok(());
        }
    }
}

/// Whatever somebody types, it is one part of the path.
fn encoded(name: &str) -> String {
    oauth2::url::form_urlencoded::byte_serialize(name.as_bytes()).collect()
}

pub async fn names(program: &Program) -> Result<Vec<String>> {
    let (loft, token) = login::command::token(program).await?;
    login::server::Server::new(loft)?.environments(&token).await
}
