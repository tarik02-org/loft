//! Calls Loft and passes bytes between it and what is in the sandbox. Loft never calls this computer, so it may be behind
//! any router.

mod channels;
mod programs;
mod wire;

use std::sync::Arc;
use std::time::Duration;

use futures_util::{Sink, SinkExt, Stream, StreamExt};
use loft_resident::call::{PATIENCE, Tries, call};
use loft_resident::key::code;
use loft_resident::problem::{Problem, Result};
use loft_resident::vitals::{Named, home, measure};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{MissedTickBehavior, interval, sleep, timeout};
use tokio_tungstenite::tungstenite::{Error, Message};

use crate::link::config::{Access, By, Config};
use crate::link::keeper::{Keeper, Link, State};
use crate::link::system;
use crate::link::words::{Able, Asked, FILE, ProgramWord, Refusal, ServerWord, hello, next_key, unframed};
use crate::update;

use channels::{Channels, PortEnd, Wanted, channel, reach};
use programs::{Newer, Programs, renew};
use wire::{Heard, Said, lost, message, next, next_word, say};

const PATH: &str = "/api/link";
const BEAT: Duration = Duration::from_secs(5);

enum End {
    Lost(Problem),
    Refused(Refusal),
    Removed,
    /// It is called in another way from now on.
    Moved,
}

/// Until this computer is removed.
pub async fn relay(keeper: Arc<Keeper>) {
    let mut tries = Tries::default();
    loop {
        let (welcome, mut is_welcome) = oneshot::channel();
        let (another, mut wants_another) = oneshot::channel();
        let from = keeper.clone();
        let mut call = tokio::spawn(async move {
            let mut call = Call {
                keeper: &from,
                welcome: Some(welcome),
                another: Some(another),
            };
            call.run().await.unwrap_or_else(End::Lost)
        });
        let ended = tokio::select! {
            ended = &mut call => ended.unwrap_or_else(|error| End::Lost(Problem::said(error.to_string()))),
            // The one before goes on by itself until its server ends it.
            Ok(()) = &mut wants_another => {
                tries.begin_anew();
                sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        if is_welcome.try_recv().is_ok() {
            tries.begin_anew();
        }
        let link = match ended {
            End::Removed => return,
            End::Moved => continue,
            End::Lost(problem) => Link::Away {
                trouble: Some(problem.to_string()),
            },
            End::Refused(Refusal::Denied) => Link::Denied,
            End::Refused(Refusal::Removed) => match keeper.remove().await {
                Ok(()) => return,
                // It is told so again when it calls again.
                Err(problem) => Link::Away {
                    trouble: Some(problem.to_string()),
                },
            },
            End::Refused(Refusal::Outdated) => Link::Away {
                trouble: Some(
                    "This version of Loft Link is too old for your Loft. Download the new one from Loft".into(),
                ),
            },
            End::Refused(Refusal::Unknown) => Link::Away {
                trouble: Some("Loft doesn't accept this computer".into()),
            },
        };
        let is_denied = link == Link::Denied;
        keeper.tell(|state| (state.link, state.running) = (link, Vec::new()));
        tokio::select! {
            () = sleep(tries.next_wait()), if !is_denied => {}
            () = keeper.call.notified() => {}
            () = removed(&keeper) => return,
        }
    }
}

async fn removed(keeper: &Keeper) {
    let _ = keeper.state.subscribe().wait_for(|state| state.is_removed).await;
}

/// One connection, from the first word to its end.
struct Call<'a> {
    keeper: &'a Arc<Keeper>,
    welcome: Option<oneshot::Sender<()>>,
    another: Option<oneshot::Sender<()>>,
}

impl Call<'_> {
    async fn run(&mut self) -> Result<End> {
        let keeper = self.keeper;
        // All of one moment: whoever connects to another Loft meanwhile brings an invitation that is not for this one.
        let config = keeper.config();
        let (loft, server) = (config.loft(), config.server.clone());
        let silent = |_| Problem::said(format!("{server} isn't responding"));
        let (socket, loft) = call(&loft, PATH).await?;
        // The key of Loft has changed. The one before is good for nothing any more, whoever has it.
        if loft.pin != config.pin {
            keeper.set(|config| config.pin = loft.pin.clone())?;
        }
        let (mut to, mut from) = socket.split();

        let first = timeout(PATIENCE, next_word(&mut from)).await.map_err(silent)??;
        let ServerWord::Hello {
            server: id, challenge, ..
        } = first
        else {
            return Err(Problem::said(format!("{server} responds, but it isn't a Loft server")));
        };
        if config.paired.as_ref().is_some_and(|paired| *paired != id) {
            return Err(Problem::said(format!(
                "A different Loft than before responds at {server}"
            )));
        }
        let asked = Asked {
            origin: loft.signed(),
            server: id,
            challenge,
        };
        let (word, public) = {
            let keys = keeper.keys();
            let able = Able {
                traceless: system::before_traceless(keeper),
                updates: update::from_afar(&keeper.place),
                not_updated: update::noted(&keeper.place),
            };
            let word = hello(&keys, &asked, &config, able);
            (word, keys.public())
        };
        say(&mut to, &word).await?;

        // It may take the person a while to allow this computer, and the connection is looked after as later on.
        let (words, mut to_say) = mpsc::channel(32);
        let code = code("loft-link", &public, &asked.server, &asked.challenge);
        let (is_on, on) = watch::channel(false);
        tokio::select! {
            ended = self.hear(&mut from, words, is_on, &code, &asked) => ended,
            ended = speak(keeper, &config, &mut to, &mut to_say, on) => ended,
        }
    }

    async fn hear(
        &mut self,
        from: &mut (impl Stream<Item = Said> + Unpin),
        words: mpsc::Sender<Message>,
        is_on: watch::Sender<bool>,
        code: &str,
        asked: &Asked,
    ) -> Result<End> {
        let keeper = self.keeper;
        let mut channels = Channels::default();
        let mut programs = Programs::new();
        loop {
            let word = match next(from).await? {
                Heard::Word(word) => word,
                Heard::Bytes(all) => {
                    match unframed(&all) {
                        Some((FILE, bytes)) => {
                            if let Some((newer, bytes)) = programs.take(keeper, bytes)? {
                                tokio::spawn(renew(keeper.clone(), newer, bytes, words.clone()));
                            }
                        }
                        Some((id, bytes)) => channels.pass(id, bytes).await,
                        None => {}
                    }
                    continue;
                }
            };
            let is_of_pairing = matches!(
                word,
                ServerWord::Pair | ServerWord::Welcome | ServerWord::Refused { .. }
            );
            if !*is_on.borrow() && !is_of_pairing {
                continue;
            }
            match word {
                ServerWord::Pair => {
                    // The word was not good any more, so a person has to look.
                    keeper.set(|config| config.invitation = None)?;
                    keeper.tell(|state| state.link = Link::Pairing { code: code.into() });
                }
                ServerWord::Welcome => {
                    keeper.set(|config| (config.paired, config.invitation) = (Some(asked.server.clone()), None))?;
                    keeper.tell(|state| state.link = Link::Connected);
                    is_on.send_replace(true);
                    update::told(&keeper.place)?;
                    if let Some(welcome) = self.welcome.take() {
                        let _ = welcome.send(());
                    }
                }
                ServerWord::Pin { pin } => {
                    let mut loft = keeper.config().loft();
                    // One that has a key already takes no other from who only says so.
                    if loft.pin.is_none() {
                        loft.pin = Some(pin);
                        // What is on the way may let no TLS through, and with a key it would not go back.
                        if call(&loft, PATH).await.is_ok() {
                            keeper.set(|config| config.pin = loft.pin)?;
                            return Ok(End::Moved);
                        }
                    }
                }
                ServerWord::Refused { reason } => return Ok(End::Refused(reason)),
                ServerWord::Open {
                    id,
                    token,
                    program,
                    beside,
                } => {
                    if !is_program(&program) || !is_token(&token) || id == FILE {
                        return Err(Problem::said("Loft sent an invalid request"));
                    }
                    if programs.lacks(keeper, &program) {
                        let sha256 = program.clone();
                        let _ = words.send(message(&ProgramWord::Need { sha256 })?).await;
                    }
                    let (bytes, comes) = (channels.open_pi_env(id), programs.came.subscribe());
                    let (keeper, words) = (keeper.clone(), words.clone());
                    let wanted = Wanted { program, token, beside };
                    tokio::spawn(async move {
                        let reason = channel(&keeper, id, &wanted, bytes, &words, comes).await.err();
                        if let Ok(word) = message(&ProgramWord::Closed { id, reason }) {
                            let _ = words.send(word).await;
                        }
                    });
                }
                word @ (ServerWord::Port { id, .. } | ServerWord::Reach { id, .. }) => {
                    if id == FILE {
                        return Err(Problem::said("Loft sent an invalid request"));
                    }
                    let PortEnd { says, room, gone } = channels.open_port(id);
                    let (keeper, words) = (keeper.clone(), words.clone());
                    tokio::spawn(async move {
                        let ended = tokio::select! {
                            ended = reach(&keeper, id, word, says, &room, &words) => ended,
                            _ = gone => return,
                        };
                        if let Err(reason) = ended
                            && let Ok(word) = message(&ProgramWord::Closed { id, reason })
                        {
                            let _ = words.send(word).await;
                        }
                    });
                }
                ServerWord::Update { sha256, signature } => {
                    let is_new = programs.asked.insert(sha256.clone());
                    programs.newer = Some(Newer {
                        sha256: sha256.clone(),
                        signature,
                    });
                    if is_new {
                        let _ = words.send(message(&ProgramWord::Need { sha256 })?).await;
                    }
                }
                ServerWord::Measure => {
                    let (folders, words) = (shown_folders(keeper), words.clone());
                    tokio::spawn(async move {
                        let vitals = measure(folders).await;
                        if let Ok(word) = message(&ProgramWord::Measured { vitals }) {
                            let _ = words.send(word).await;
                        }
                    });
                }
                ServerWord::GiveBack { path } => {
                    if let Err(problem) = keeper.give_back(&path).await {
                        keeper.tell(|state| state.trouble = Some(problem.to_string()));
                    }
                }
                ServerWord::Close { id } => channels.close(id),
                ServerWord::Ended { id } => channels.end(id),
                ServerWord::Taken { id, bytes } => channels.make_room(id, bytes),
                ServerWord::File { sha256, size } => programs.begin(sha256, size)?,
                ServerWord::Another => {
                    if let Some(another) = self.another.take() {
                        let _ = another.send(());
                    }
                }
                ServerWord::Pause => keeper.pause(By::Loft)?,
                ServerWord::Resume => keeper.resume(By::Loft)?,
                ServerWord::Stop => {
                    let stopped = keeper.stop(By::Loft).await;
                    keeper.tell(|state| state.trouble = stopped.err().map(|problem| problem.to_string()));
                }
                ServerWord::Remove => {
                    keeper.remove().await?;
                    return Ok(End::Removed);
                }
                ServerWord::Running { commands } => keeper.tell(|state| state.running = commands),
                ServerWord::KeyTaken { key } => keeper.has_taken(&key)?,
                // It answers each beat, so this is also how the time is watched.
                ServerWord::Beat if !keeper.keys().is_due() => {}
                ServerWord::Beat | ServerWord::NewKey => {
                    let word = {
                        let mut keys = keeper.keys();
                        keys.make_next()?;
                        next_key(&keys, asked)
                    };
                    if let Some(word) = word {
                        let _ = words.send(message(&ProgramWord::NextKey(word))?).await;
                    }
                }
                ServerWord::Hello { .. } | ServerWord::Unknown => {}
            }
        }
    }
}

/// Those that Loft hears of the room of: the home folder, and what this person lets agents see.
fn shown_folders(keeper: &Keeper) -> Vec<Named> {
    let folders = keeper.config().rules.folders.into_iter();
    let chosen = folders.filter(|one| one.access != Access::None);
    home()
        .into_iter()
        .chain(chosen.map(|folder| (folder.path.display().to_string(), folder.path)))
        .collect()
}

/// Says all that is to be said, and that this side is still there.
async fn speak(
    keeper: &Keeper,
    called: &Config,
    to: &mut (impl Sink<Message, Error = Error> + Unpin),
    words: &mut mpsc::Receiver<Message>,
    mut on: watch::Receiver<bool>,
) -> Result<End> {
    let mut state = keeper.state.subscribe();
    let mut said = None;
    let mut beat = interval(BEAT);
    beat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        let now = state.borrow_and_update().clone();
        if now.is_removed {
            say(to, &ProgramWord::Removed).await?;
            let _ = timeout(PATIENCE, to.close()).await;
            return Ok(End::Removed);
        }
        let is_invited = now.config.invitation.is_some() && now.config.invitation != called.invitation;
        if now.config.server != called.server || is_invited {
            return Err(Problem::said("This computer was connected again"));
        }
        let word = state_word(now);
        if *on.borrow_and_update() && said.as_ref() != Some(&word) {
            say(to, &word).await?;
            said = Some(word);
        }
        tokio::select! {
            _ = beat.tick() => say(to, &ProgramWord::Beat).await?,
            Some(word) = words.recv() => to.send(word).await.map_err(lost)?,
            Ok(()) = state.changed() => {}
            Ok(()) = on.changed() => {}
        }
    }
}

fn state_word(state: State) -> ProgramWord {
    ProgramWord::State {
        paused: state.config.paused,
        trouble: state.trouble(),
        rules: state.config.rules,
        tickets: state.config.tickets,
    }
}

/// It becomes the name of a folder.
fn is_program(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|one| matches!(one, b'0'..=b'9' | b'a'..=b'f'))
}

/// It becomes a word in a line, and an argument.
fn is_token(text: &str) -> bool {
    let is_sign = |one: u8| one.is_ascii_alphanumeric() || one == b'-' || one == b'_';
    (1..=200).contains(&text.len()) && !text.starts_with('-') && text.bytes().all(is_sign)
}
