use std::time::Duration;

use futures_util::{Sink, SinkExt, Stream, StreamExt};
use loft_resident::problem::{Problem, Result};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::{Error, Message};

use crate::link::words::{ProgramWord, ServerWord};

/// So long without a word from the server, not even an answer to a beat, and the connection is taken for dead.
const SILENCE: Duration = Duration::from_secs(15);

pub(super) type Said = std::result::Result<Message, Error>;

pub(super) enum Heard {
    Word(ServerWord),
    Bytes(Vec<u8>),
}

pub(super) async fn next(from: &mut (impl Stream<Item = Said> + Unpin)) -> Result<Heard> {
    loop {
        let got = timeout(SILENCE, from.next()).await;
        match got.map_err(|_| Problem::said("Loft is no longer responding"))? {
            Some(Ok(Message::Text(text))) => return Ok(Heard::Word(serde_json::from_str(&text)?)),
            Some(Ok(Message::Binary(all))) => return Ok(Heard::Bytes(all.into())),
            Some(Ok(Message::Close(_))) | None => return Err(Problem::said("Loft ended the connection")),
            Some(Ok(_)) => {}
            Some(Err(error)) => return Err(lost(error)),
        }
    }
}

pub(super) async fn next_word(from: &mut (impl Stream<Item = Said> + Unpin)) -> Result<ServerWord> {
    loop {
        if let Heard::Word(word) = next(from).await? {
            return Ok(word);
        }
    }
}

pub(super) fn message(word: &ProgramWord) -> Result<Message> {
    Ok(Message::text(serde_json::to_string(word)?))
}

pub(super) async fn say(to: &mut (impl Sink<Message, Error = Error> + Unpin), word: &ProgramWord) -> Result<()> {
    to.send(message(word)?).await.map_err(lost)
}

pub(super) fn lost(error: Error) -> Problem {
    Problem::said(format!("The connection was lost: {error}"))
}
