//! How the command and the app on this computer talk to the keeper: a line of JSON each way, over a socket that only this
//! user can open. The sandbox does not see it.

use std::io;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader, split};
use tokio::time::sleep;

use crate::link::config::{By, Change, Folder, Rules, Ticket};
use crate::link::keeper::{Keeper, Link, State};
use crate::link::system::{self, Stream};
use crate::link::words::{PROTOCOL, Running};
use crate::program::VERSION;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Ask {
    /// The state now, and again each time that something of it changes, until who asks goes away.
    Follow,
    Connect {
        server: String,
        name: Option<String>,
        #[serde(default)]
        invitation: Option<String>,
        #[serde(default)]
        pin: Option<String>,
        path: String,
    },
    Change {
        change: Change,
        may_end: bool,
    },
    /// Something was dropped into a conversation, and agents are to read it.
    Give {
        path: PathBuf,
    },
    Pause,
    Resume,
    Stop,
    /// The program itself is to end, and what runs goes on.
    End,
    Remove,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Answer {
    State(Box<Shown>),
    /// This computer belongs to no Loft.
    None {
        protocol: u32,
    },
    Done,
    /// Agents may read it now, and this is where it really is.
    Given {
        path: PathBuf,
    },
    /// What a person gets as they choose a folder: that, and what is closed in it at first.
    Chosen {
        folders: Vec<Folder>,
    },
    /// Nothing was changed, as it would end so many commands.
    WouldEnd {
        commands: usize,
    },
    /// Others could be on the way to that Loft.
    Open {
        words: String,
    },
    Problem {
        words: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    /// What it speaks with Loft.
    pub protocol: u32,
    pub version: String,
    pub server: String,
    pub name: String,
    /// By it the app finds this computer among those that wait for a word in Loft.
    pub key: String,
    pub link: Link,
    pub trouble: Option<String>,
    pub paused: bool,
    pub rules: Rules,
    pub tickets: Vec<Ticket>,
    pub running: Vec<Running>,
}

pub async fn control(keeper: Arc<Keeper>) -> Result<()> {
    let path = keeper.place.control();
    let listening = system::listen(&path).map_err(|error| Problem::at(&path, error))?;
    loop {
        match listening.accept().await {
            Ok((one, _)) => {
                let keeper = keeper.clone();
                tokio::spawn(async move { serve(one, &keeper).await });
            }
            Err(_) => sleep(Duration::from_millis(100)).await,
        }
    }
}

async fn serve(one: Stream, keeper: &Keeper) -> io::Result<()> {
    let (from, mut to) = split(one);
    let mut line = String::new();
    let mut from = BufReader::new(from);
    (&mut from).take(64 * 1024).read_line(&mut line).await?;
    let ask = match serde_json::from_str(&line) {
        Ok(ask) => ask,
        Err(error) => {
            return say(
                &mut to,
                &Answer::Problem {
                    words: error.to_string(),
                },
            )
            .await;
        }
    };
    if matches!(ask, Ask::Follow) {
        return tokio::select! {
            done = follow(&mut to, keeper) => done,
            // Nothing more is asked by it, so this is its end.
            _ = from.read_u8() => Ok(()),
        };
    }
    let answer = answer(ask, keeper).await.unwrap_or_else(|problem| Answer::Problem {
        words: problem.to_string(),
    });
    say(&mut to, &answer).await
}

async fn follow(to: &mut (impl AsyncWrite + Unpin), keeper: &Keeper) -> io::Result<()> {
    let mut state = keeper.state.subscribe();
    let mut said = None;
    loop {
        let now = shown(keeper, &state.borrow_and_update());
        if said.as_ref() != Some(&now) {
            say(to, &Answer::State(Box::new(now.clone()))).await?;
            said = Some(now);
        }
        if state.changed().await.is_err() {
            return Ok(());
        }
    }
}

pub async fn answer(ask: Ask, keeper: &Keeper) -> Result<Answer> {
    match ask {
        Ask::Follow => {}
        Ask::Connect {
            server,
            name,
            invitation,
            pin,
            path,
        } => {
            let now = keeper.config();
            if now.paired.is_some() && now.server != server {
                return Err(Problem::said(format!(
                    "This computer is connected to {}. Remove it there first, with: loft link remove",
                    now.server
                )));
            }
            keeper.set(|config| {
                // Once it has the key of its Loft, it does not go back to none.
                let known = config.pin.take().filter(|_| config.server == server);
                config.pin = pin.or(known);
                config.server = server;
                config.name = name.unwrap_or_else(|| config.name.clone());
                config.path = path;
                config.invitation = invitation;
            })?;
            keeper.tell(|state| {
                if state.link == Link::Denied {
                    state.link = Link::Away { trouble: None };
                }
            });
            keeper.call.notify_one();
        }
        Ask::Change { change, may_end } => {
            let commands = keeper.change(&change, may_end).await?;
            if commands > 0 {
                return Ok(Answer::WouldEnd { commands });
            }
        }
        Ask::Give { path } => {
            return Ok(match keeper.give(&path).await? {
                Ok(path) => Answer::Given { path },
                Err(commands) => Answer::WouldEnd { commands },
            });
        }
        Ask::Pause => keeper.pause(By::Here)?,
        Ask::Resume => keeper.resume(By::Here)?,
        Ask::Stop => keeper.stop(By::Here).await?,
        Ask::End => keeper.end.notify_one(),
        Ask::Remove => keeper.remove().await?,
    }
    Ok(Answer::Done)
}

pub fn shown(keeper: &Keeper, state: &State) -> Shown {
    Shown {
        protocol: PROTOCOL,
        version: VERSION.into(),
        server: state.config.server.clone(),
        name: state.config.name.clone(),
        key: keeper.keys().public(),
        link: state.link.clone(),
        trouble: state.trouble(),
        paused: state.config.paused.is_some(),
        rules: state.config.rules.clone(),
        tickets: state.config.tickets.clone(),
        running: state.running.clone(),
    }
}

async fn say(to: &mut (impl AsyncWrite + Unpin), answer: &Answer) -> io::Result<()> {
    let mut line = serde_json::to_vec(answer)?;
    line.push(b'\n');
    to.write_all(&line).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_programs_as_the_examples_say() {
        let examples: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../protocol/answers.json")).unwrap();
        for one in examples {
            let answer: Answer = serde_json::from_value(one.clone()).unwrap();
            assert_eq!(serde_json::to_value(&answer).unwrap(), one);
        }
    }
}
